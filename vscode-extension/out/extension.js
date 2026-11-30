"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const diagnostics_1 = require("./diagnostics");
const engineRunner_1 = require("./engineRunner");
const quickFixProvider_1 = require("./quickFixProvider");
const treeView_1 = require("./treeView");
let statusBarItem;
let outputChannel;
let diagnosticsManager;
let treeDataProvider;
let quickFixProvider;
let engineRunner;
// Only one scan at a time. A save during a scan queues ONE follow-up scan.
let scanInProgress = false;
let rescanQueued = false;
let saveTimer;
const SAVE_DEBOUNCE_MS = 1500;
// Checked once per session (and again after "Install Scanners").
let setupChecked = false;
const INSTALL_GUIDE_URL = 'https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens/tree/cli-v0.1.0/vscode-extension#requirements';
function activate(context) {
    outputChannel = vscode.window.createOutputChannel('ThreatLens');
    context.subscriptions.push(outputChannel);
    engineRunner = new engineRunner_1.EngineRunner(outputChannel);
    diagnosticsManager = new diagnostics_1.DiagnosticsManager();
    context.subscriptions.push(diagnosticsManager);
    treeDataProvider = new treeView_1.ThreatLensTreeDataProvider();
    vscode.window.registerTreeDataProvider('threatlens-findings-view', treeDataProvider);
    quickFixProvider = new quickFixProvider_1.ThreatLensQuickFixProvider();
    context.subscriptions.push(vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, quickFixProvider, {
        providedCodeActionKinds: quickFixProvider_1.ThreatLensQuickFixProvider.providedCodeActionKinds,
    }));
    // Status Bar
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBarItem.command = 'threatlens.scanWorkspace';
    statusBarItem.text = '$(shield) ThreatLens';
    statusBarItem.tooltip = 'Click to scan workspace with ThreatLens';
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);
    // Register commands
    context.subscriptions.push(vscode.commands.registerCommand('threatlens.scanWorkspace', () => scanWorkspaceCommand()), vscode.commands.registerCommand('threatlens.scanGitHubRepo', () => scanGitHubRepoCommand()), vscode.commands.registerCommand('threatlens.clearFindings', () => clearFindingsCommand()), vscode.commands.registerCommand('threatlens.showOutput', () => outputChannel.show()), vscode.commands.registerCommand('threatlens.installTools', () => installToolsCommand()), vscode.commands.registerCommand('threatlens.checkSetup', () => checkSetup(true)), vscode.commands.registerCommand('threatlens.showFindingDetails', (diag) => {
        vscode.window.showInformationMessage(diag.message, { modal: true });
    }), vscode.commands.registerCommand('threatlens.copyFixRecommendation', (message) => {
        const fixIndex = message.indexOf('Fix: ');
        const fixText = fixIndex !== -1 ? message.substring(fixIndex + 5) : message;
        vscode.env.clipboard.writeText(fixText);
        vscode.window.showInformationMessage('ThreatLens: Remediation copied to clipboard.');
    }));
    // A changed setting or newly trusted workspace may change which CLI we should use.
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('threatlens.executablePath') || e.affectsConfiguration('threatlens.pythonPath')) {
            engineRunner.reset();
            setupChecked = false;
        }
    }), vscode.workspace.onDidGrantWorkspaceTrust(() => {
        engineRunner.reset();
        setupChecked = false;
    }));
    // Auto scan on save
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(() => {
        const config = vscode.workspace.getConfiguration('threatlens');
        if (!config.get('autoScanOnSave', false)) {
            return;
        }
        // Wait until saving has calmed down ("Save All" fires many events).
        if (saveTimer) {
            clearTimeout(saveTimer);
        }
        saveTimer = setTimeout(() => {
            saveTimer = undefined;
            if (scanInProgress) {
                rescanQueued = true; // scan again once the current one finishes
            }
            else {
                scanWorkspaceCommand(true);
            }
        }, SAVE_DEBOUNCE_MS);
    }), { dispose: () => saveTimer && clearTimeout(saveTimer) });
    outputChannel.appendLine('ThreatLens Extension activated successfully.');
}
async function scanWorkspaceCommand(silent = false) {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
        vscode.window.showWarningMessage('ThreatLens: Please open a workspace folder to scan.');
        return;
    }
    const workspaceRoot = folders[0].uri.fsPath;
    if (scanInProgress) {
        if (!silent) {
            vscode.window.showInformationMessage('ThreatLens: A scan is already running.');
        }
        return;
    }
    scanInProgress = true;
    try {
        await checkSetup(false, silent);
    }
    catch (err) {
        scanInProgress = false;
        reportCliProblem(err, silent);
        return;
    }
    statusBarItem.text = '$(sync~spin) ThreatLens: Scanning...';
    statusBarItem.tooltip = 'ThreatLens scan in progress...';
    try {
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'ThreatLens: Running security scan...',
            cancellable: false,
        }, async (progress) => {
            progress.report({ message: 'Running Gitleaks, OSV-Scanner, and Semgrep...' });
            const result = await engineRunner.scanLocal(workspaceRoot);
            if (result.status === 'ok') {
                handleSuccessfulScan(result, workspaceRoot, silent);
            }
        });
    }
    catch (err) {
        if (err instanceof engineRunner_1.CliNotFoundError) {
            reportCliProblem(err, silent);
            return;
        }
        statusBarItem.text = '$(error) ThreatLens: Error';
        statusBarItem.tooltip = 'Last scan failed. Click to view logs.';
        statusBarItem.command = 'threatlens.showOutput';
        vscode.window.showErrorMessage(`ThreatLens Scan Failed: ${err.message}`, 'View Logs').then((sel) => {
            if (sel === 'View Logs') {
                outputChannel.show();
            }
        });
    }
    finally {
        scanInProgress = false;
        if (rescanQueued) {
            rescanQueued = false;
            scanWorkspaceCommand(true);
        }
    }
}
async function scanGitHubRepoCommand() {
    const repoInput = await vscode.window.showInputBox({
        prompt: 'Enter GitHub repository (e.g. owner/repo or full URL)',
        placeHolder: 'owner/repo',
    });
    if (!repoInput) {
        return;
    }
    try {
        await checkSetup(false);
    }
    catch (err) {
        reportCliProblem(err, false);
        return;
    }
    // Seamless GitHub authentication using VS Code session
    let token;
    try {
        const session = await vscode.authentication.getSession('github', ['repo'], { createIfNone: false });
        if (session) {
            token = session.accessToken;
            outputChannel.appendLine(`[ThreatLens] Using VS Code authenticated GitHub session (${session.account.label})`);
        }
    }
    catch (authErr) {
        outputChannel.appendLine('[ThreatLens] No active VS Code GitHub session found; proceeding without session token.');
    }
    // Branch picker
    let selectedBranch;
    try {
        statusBarItem.text = '$(sync~spin) Fetching branches...';
        const branchRes = await engineRunner.listBranches(repoInput, token);
        if (branchRes.status === 'ok' && branchRes.branches && branchRes.branches.length > 0) {
            const pick = await vscode.window.showQuickPick(branchRes.branches, {
                placeHolder: `Select branch to scan (default: ${branchRes.default_branch})`,
            });
            selectedBranch = pick;
        }
    }
    catch {
        // If listing branches fails, fall back to default branch
    }
    statusBarItem.text = '$(sync~spin) ThreatLens: Scanning GitHub...';
    try {
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `ThreatLens: Scanning ${repoInput}...`,
            cancellable: false,
        }, async (progress) => {
            progress.report({ message: 'Cloning and analyzing repository...' });
            const result = await engineRunner.scanGitHub(repoInput, selectedBranch, token);
            if (result.status === 'ok') {
                handleSuccessfulScan(result, result.scanned_path);
            }
        });
    }
    catch (err) {
        if (err instanceof engineRunner_1.CliNotFoundError) {
            reportCliProblem(err, false);
            return;
        }
        statusBarItem.text = '$(error) ThreatLens: Error';
        vscode.window.showErrorMessage(`ThreatLens Remote Scan Failed: ${err.message}`, 'View Logs').then((sel) => {
            if (sel === 'View Logs') {
                outputChannel.show();
            }
        });
    }
}
function handleSuccessfulScan(result, rootPath, silent = false) {
    diagnosticsManager.updateDiagnostics(result, rootPath);
    treeDataProvider.refresh(result, rootPath);
    quickFixProvider.updateFindings(result.findings, rootPath);
    const total = result.total;
    const critical = result.summary['CRITICAL'] || 0;
    const high = result.summary['HIGH'] || 0;
    const failedScanners = (result.scanners || []).filter((s) => !s.ok);
    const incomplete = result.complete === false || failedScanners.length > 0;
    const failedNames = failedScanners.map((s) => s.name).join(', ') || 'a scanner';
    if (incomplete) {
        for (const s of failedScanners) {
            outputChannel.appendLine(`[ThreatLens] ${s.name} failed: ${s.error ?? 'unknown error'}`);
        }
    }
    if (critical > 0 || high > 0) {
        statusBarItem.text = `$(alert) ThreatLens: ${total} Issues (${critical} Crit, ${high} High)`;
        statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    }
    else if (total > 0) {
        statusBarItem.text = `$(warning) ThreatLens: ${total} Issues`;
        statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
    else if (incomplete) {
        // Nothing found, but a scanner didn't run - this is NOT "clean".
        statusBarItem.text = `$(warning) ThreatLens: Incomplete`;
        statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
    else {
        statusBarItem.text = `$(check) ThreatLens: Clean`;
        statusBarItem.backgroundColor = undefined;
    }
    statusBarItem.tooltip = incomplete
        ? `Scan INCOMPLETE (${failedNames} failed). Total found: ${total}. Click to rescan.`
        : `Scan complete. Total: ${total} issues. Click to rescan.`;
    statusBarItem.command = 'threatlens.scanWorkspace';
    if (incomplete && !silent) {
        vscode.window
            .showWarningMessage(`ThreatLens: Scan incomplete - ${failedNames} failed, so some issues may be missing.`, 'View Logs')
            .then((sel) => {
            if (sel === 'View Logs') {
                outputChannel.show();
            }
        });
    }
    if (!silent) {
        if (total === 0 && incomplete) {
            // warning above already explains it
        }
        else if (total === 0) {
            vscode.window.showInformationMessage('ThreatLens: No security issues detected. Repository is clean!');
        }
        else {
            const msg = `ThreatLens: Found ${total} security issues (${critical} Critical, ${high} High). Check Problems panel.`;
            vscode.window.showWarningMessage(msg, 'View Problems').then((sel) => {
                if (sel === 'View Problems') {
                    vscode.commands.executeCommand('workbench.actions.view.problems');
                }
            });
        }
    }
}
// ── Setup: is the CLI installed, and are its scanners? ──────
/**
 * Make sure the CLI exists (throws CliNotFoundError if not) and, once per
 * session, warn if Gitleaks / OSV-Scanner / Semgrep are missing.
 * `explicit` = the user ran "ThreatLens: Check Setup" and wants an answer.
 */
async function checkSetup(explicit, silent = false) {
    engineRunner.resolveCli(); // throws CliNotFoundError
    if (setupChecked && !explicit) {
        return;
    }
    let doctor;
    try {
        doctor = await engineRunner.doctor();
    }
    catch (err) {
        outputChannel.appendLine(`[ThreatLens] Setup check failed: ${err.message}`);
        if (explicit) {
            vscode.window.showErrorMessage(`ThreatLens: Setup check failed: ${err.message}`, 'View Logs')
                .then((sel) => sel && outputChannel.show());
        }
        return; // don't block the scan; the scan itself will report problems
    }
    setupChecked = true;
    if (!doctor.tools) {
        const msg = `ThreatLens: your CLI is outdated. Run: ${engineRunner_1.UPGRADE_COMMAND}`;
        outputChannel.appendLine(`[ThreatLens] ${msg}`);
        if (!silent) {
            vscode.window.showWarningMessage(msg);
        }
        return;
    }
    outputChannel.appendLine(`[ThreatLens] CLI version ${doctor.version}`);
    for (const t of doctor.tools) {
        outputChannel.appendLine(`[ThreatLens]   ${t.name}: ${t.installed ? `${t.version} (${t.path})` : 'MISSING'}`);
    }
    const missing = doctor.tools.filter((t) => !t.installed).map((t) => t.name);
    if (missing.length === 0) {
        if (explicit) {
            vscode.window.showInformationMessage(`ThreatLens ${doctor.version}: all scanners are installed.`);
        }
        return;
    }
    if (silent && !explicit) {
        return;
    }
    const onlySemgrep = missing.length === 1 && missing[0] === 'semgrep';
    const actions = onlySemgrep ? ['View Logs'] : ['Install Scanners', 'View Logs'];
    vscode.window
        .showWarningMessage(`ThreatLens: ${missing.join(', ')} not installed, so scans will be incomplete.` +
        (onlySemgrep ? ` Reinstall with: ${engineRunner_1.INSTALL_COMMAND}` : ''), ...actions)
        .then((sel) => {
        if (sel === 'Install Scanners') {
            installToolsCommand();
        }
        else if (sel === 'View Logs') {
            outputChannel.show();
        }
    });
}
/** Explain a missing CLI with buttons that fix it. */
function reportCliProblem(err, silent) {
    statusBarItem.text = '$(error) ThreatLens: Not installed';
    statusBarItem.tooltip = err.message;
    statusBarItem.command = 'threatlens.checkSetup';
    if (silent) {
        outputChannel.appendLine(`[ThreatLens] ${err.message}`);
        return;
    }
    if (!(err instanceof engineRunner_1.CliNotFoundError)) {
        vscode.window.showErrorMessage(`ThreatLens: ${err.message}`, 'View Logs').then((sel) => sel && outputChannel.show());
        return;
    }
    vscode.window
        .showErrorMessage(`ThreatLens needs its command-line tool. Install it with "${engineRunner_1.INSTALL_COMMAND}", then run "ThreatLens: Install Scanners".`, 'Copy Install Command', 'Open Install Guide', 'Settings')
        .then((sel) => {
        if (sel === 'Copy Install Command') {
            vscode.env.clipboard.writeText(engineRunner_1.INSTALL_COMMAND);
            vscode.window.showInformationMessage(`Copied "${engineRunner_1.INSTALL_COMMAND}". Run it in a terminal, then scan again.`);
        }
        else if (sel === 'Open Install Guide') {
            vscode.env.openExternal(vscode.Uri.parse(INSTALL_GUIDE_URL));
        }
        else if (sel === 'Settings') {
            vscode.commands.executeCommand('workbench.action.openSettings', 'threatlens');
        }
    });
}
async function installToolsCommand() {
    try {
        engineRunner.resolveCli();
    }
    catch (err) {
        reportCliProblem(err, false);
        return;
    }
    const code = await engineRunner.runInTerminal(['install-tools'], 'Install Scanners');
    setupChecked = false;
    if (code === 0) {
        vscode.window.showInformationMessage('ThreatLens: Scanners installed. You can scan now.', 'Scan Workspace')
            .then((sel) => sel && vscode.commands.executeCommand('threatlens.scanWorkspace'));
    }
    else {
        vscode.window.showErrorMessage('ThreatLens: Installing scanners failed. See the terminal for details.');
    }
}
function clearFindingsCommand() {
    diagnosticsManager.clear();
    treeDataProvider.refresh(null);
    statusBarItem.text = '$(shield) ThreatLens';
    statusBarItem.backgroundColor = undefined;
    statusBarItem.tooltip = 'Click to scan workspace with ThreatLens';
    vscode.window.showInformationMessage('ThreatLens: Findings cleared.');
}
function deactivate() {
    if (statusBarItem) {
        statusBarItem.dispose();
    }
    if (diagnosticsManager) {
        diagnosticsManager.dispose();
    }
}
//# sourceMappingURL=extension.js.map