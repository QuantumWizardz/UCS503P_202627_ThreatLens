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
exports.EngineRunner = exports.CliNotFoundError = exports.UPGRADE_COMMAND = exports.INSTALL_COMMAND = exports.PIP_SOURCE = void 0;
const cp = __importStar(require("child_process"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const vscode = __importStar(require("vscode"));
/**
 * Where pip gets the `threatlens` command. The CLI is not on PyPI yet, so this
 * installs a tagged release straight from GitHub. Once `threatlens-scanner` is
 * published to PyPI, change PIP_SOURCE to 'threatlens-scanner'.
 */
exports.PIP_SOURCE = 'git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0';
exports.INSTALL_COMMAND = `pip install ${exports.PIP_SOURCE}`;
exports.UPGRADE_COMMAND = `pip install -U ${exports.PIP_SOURCE}`;
/** Thrown when the `threatlens` command cannot be found anywhere. */
class CliNotFoundError extends Error {
    constructor() {
        super(`ThreatLens CLI not found. Install it with "${exports.INSTALL_COMMAND}" ` +
            '(or pipx), then run "threatlens install-tools".');
        this.name = 'CliNotFoundError';
    }
}
exports.CliNotFoundError = CliNotFoundError;
const IS_WINDOWS = process.platform === 'win32';
const VENV_NAMES = ['.venv', 'venv', 'env', 'threatlens'];
class EngineRunner {
    outputChannel;
    cached = null;
    constructor(outputChannel) {
        this.outputChannel = outputChannel;
    }
    /** Forget the resolved CLI (settings changed, or the user just installed it). */
    reset() {
        this.cached = null;
    }
    // ── Finding the CLI ────────────────────────────────────────
    /**
     * Work out how to run ThreatLens. In order:
     *   1. threatlens.executablePath setting
     *   2. threatlens.pythonPath setting  ->  <python> -m threatlens
     *   3. a virtualenv in the workspace that has ThreatLens installed (trusted workspaces only)
     *   4. `threatlens` on PATH
     *   5. the usual pip / pipx install folders (VS Code started from the Dock or
     *      Start menu often does not get the shell's PATH)
     */
    resolveCli() {
        if (this.cached) {
            return this.cached;
        }
        const found = this.findCli();
        if (!found) {
            throw new CliNotFoundError();
        }
        this.outputChannel.appendLine(`[ThreatLens] Using CLI (${found.source}): ${found.command} ${found.prefixArgs.join(' ')}`);
        this.cached = found;
        return found;
    }
    findCli() {
        // In untrusted workspaces these two settings only come from the USER's
        // settings (see restrictedConfigurations in package.json), so a cloned
        // repo cannot point them at its own binary.
        const config = vscode.workspace.getConfiguration('threatlens');
        const exe = this.expand(config.get('executablePath', ''));
        if (exe) {
            if (fs.existsSync(exe)) {
                return { command: exe, prefixArgs: [], source: 'threatlens.executablePath setting' };
            }
            this.outputChannel.appendLine(`[ThreatLens] threatlens.executablePath does not exist: ${exe}`);
        }
        const python = this.expand(config.get('pythonPath', ''));
        if (python) {
            if (fs.existsSync(python)) {
                return { command: python, prefixArgs: ['-m', 'threatlens'], source: 'threatlens.pythonPath setting' };
            }
            this.outputChannel.appendLine(`[ThreatLens] threatlens.pythonPath does not exist: ${python}`);
        }
        // A workspace venv is code from the repository - only run it if the user trusts the workspace.
        if (vscode.workspace.isTrusted) {
            const venvCli = this.findWorkspaceVenvCli();
            if (venvCli) {
                return { command: venvCli, prefixArgs: [], source: 'workspace virtualenv' };
            }
        }
        const onPath = this.findOnPath('threatlens');
        if (onPath) {
            return { command: onPath, prefixArgs: [], source: 'PATH' };
        }
        for (const dir of this.wellKnownBinDirs()) {
            const candidate = path.join(dir, IS_WINDOWS ? 'threatlens.exe' : 'threatlens');
            if (this.isExecutable(candidate)) {
                return { command: candidate, prefixArgs: [], source: 'pip/pipx install folder' };
            }
        }
        return null;
    }
    expand(value) {
        let v = (value || '').trim();
        if (!v) {
            return '';
        }
        const folders = vscode.workspace.workspaceFolders;
        if (folders && folders.length > 0) {
            v = v.replace(/\$\{workspaceFolder\}/g, folders[0].uri.fsPath);
        }
        if (v.startsWith('~')) {
            v = path.join(os.homedir(), v.slice(1));
        }
        return v;
    }
    isExecutable(file) {
        try {
            fs.accessSync(file, IS_WINDOWS ? fs.constants.F_OK : fs.constants.X_OK);
            return fs.statSync(file).isFile();
        }
        catch {
            return false;
        }
    }
    /** `threatlens` inside a venv in the workspace root or "project a/" (this repo's layout). */
    findWorkspaceVenvCli() {
        const bin = IS_WINDOWS ? path.join('Scripts', 'threatlens.exe') : path.join('bin', 'threatlens');
        for (const folder of vscode.workspace.workspaceFolders ?? []) {
            const root = folder.uri.fsPath;
            for (const base of [root, path.join(root, 'project a')]) {
                for (const name of VENV_NAMES) {
                    const venv = path.join(base, name);
                    const cli = path.join(venv, bin);
                    if (fs.existsSync(path.join(venv, 'pyvenv.cfg')) && this.isExecutable(cli)) {
                        return cli;
                    }
                }
            }
        }
        return null;
    }
    findOnPath(name) {
        // pip makes threatlens.exe on Windows. (.cmd/.bat would need a shell to spawn.)
        const exts = IS_WINDOWS ? ['.exe'] : [''];
        for (const dir of (process.env.PATH || '').split(path.delimiter)) {
            if (!dir) {
                continue;
            }
            for (const ext of exts) {
                const candidate = path.join(dir, name + ext);
                if (this.isExecutable(candidate)) {
                    return candidate;
                }
            }
        }
        return null;
    }
    wellKnownBinDirs() {
        const home = os.homedir();
        const dirs = [path.join(home, '.local', 'bin')]; // pipx (all OSes), pip --user (Linux)
        const addPythonVersions = (parent, suffix) => {
            try {
                for (const entry of fs.readdirSync(parent)) {
                    if (/^Python\s?3/i.test(entry) || /^3\.\d+$/.test(entry)) {
                        dirs.push(path.join(parent, entry, ...suffix));
                    }
                }
            }
            catch {
                // folder does not exist
            }
        };
        if (IS_WINDOWS) {
            const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
            const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
            addPythonVersions(path.join(appData, 'Python'), ['Scripts']); // pip --user
            addPythonVersions(path.join(localAppData, 'Programs', 'Python'), ['Scripts']); // python.org installer
        }
        else {
            if (process.platform === 'darwin') {
                addPythonVersions(path.join(home, 'Library', 'Python'), ['bin']); // pip --user (macOS)
                dirs.push('/opt/homebrew/bin');
            }
            dirs.push('/usr/local/bin');
        }
        return dirs;
    }
    // ── Running it ─────────────────────────────────────────────
    defaultCwd() {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
    }
    /** `threatlens doctor --json`: version + which scanners are installed. */
    async doctor() {
        return this.runCli(['doctor', '--json'], undefined, this.defaultCwd(), { allowNonZeroExit: true });
    }
    /**
     * Run the CLI as a VS Code task so the user sees the output in a terminal
     * (used for `install-tools`). No shell is involved, so paths with spaces
     * need no quoting. Resolves with the exit code when it finishes.
     */
    async runInTerminal(args, title) {
        const cli = this.resolveCli();
        const task = new vscode.Task({ type: 'threatlens' }, vscode.workspace.workspaceFolders?.[0] ?? vscode.TaskScope.Workspace, title, 'ThreatLens', new vscode.ProcessExecution(cli.command, [...cli.prefixArgs, ...args]));
        task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, clear: true };
        // Subscribe BEFORE starting, so a very fast task can't finish unnoticed.
        let execution;
        let earlyExit = null;
        return new Promise((resolve) => {
            const sub = vscode.tasks.onDidEndTaskProcess((e) => {
                if (!execution) {
                    if (e.execution.task.name === title) {
                        earlyExit = e.exitCode;
                    }
                    return;
                }
                if (e.execution === execution) {
                    sub.dispose();
                    resolve(e.exitCode);
                }
            });
            vscode.tasks.executeTask(task).then((exec) => {
                execution = exec;
                if (earlyExit !== null) {
                    sub.dispose();
                    resolve(earlyExit);
                }
            }, (err) => {
                sub.dispose();
                this.outputChannel.appendLine(`[ThreatLens] Could not start task: ${err}`);
                resolve(undefined);
            });
        });
    }
    async scanLocal(targetPath, token) {
        return this.runCli([targetPath, '--json', '--no-open'], token, targetPath);
    }
    async scanGitHub(repo, branch, token) {
        const args = ['--github', repo, '--json', '--no-open'];
        if (branch) {
            args.push('--branch', branch);
        }
        return this.runCli(args, token, this.defaultCwd());
    }
    async listBranches(repo, token) {
        return this.runCli(['branches', repo, '--json'], token, this.defaultCwd());
    }
    /**
     * Spawn the CLI and parse the single JSON object it prints on stdout.
     * Progress messages arrive on stderr and are streamed to the Output panel.
     */
    runCli(args, token, cwd, opts = {}) {
        const cli = this.resolveCli();
        const fullArgs = [...cli.prefixArgs, ...args];
        return new Promise((resolve, reject) => {
            this.outputChannel.appendLine(`\n[ThreatLens] Command: ${cli.command} ${fullArgs.join(' ')}`);
            this.outputChannel.appendLine(`[ThreatLens] Working Directory: ${cwd}`);
            const env = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
            if (token) {
                env.GITHUB_TOKEN = token;
            }
            const proc = cp.spawn(cli.command, fullArgs, { cwd, env });
            let stdoutData = '';
            let stderrData = '';
            proc.stdout.on('data', (chunk) => {
                stdoutData += chunk.toString();
            });
            proc.stderr.on('data', (chunk) => {
                const text = chunk.toString();
                stderrData += text;
                this.outputChannel.append(text);
            });
            proc.on('error', (err) => {
                this.outputChannel.appendLine(`[ThreatLens Error] Failed to start process: ${err.message}`);
                this.reset(); // maybe it was uninstalled - look again next time
                reject(new Error(`Failed to launch ThreatLens (${cli.command}): ${err.message}`));
            });
            proc.on('close', (code) => {
                this.outputChannel.appendLine(`[ThreatLens] Process completed with exit code: ${code}`);
                if (!stdoutData.trim()) {
                    if (/No module named threatlens/.test(stderrData)) {
                        reject(new Error(`The configured Python has no ThreatLens. Run: ${exports.INSTALL_COMMAND}`));
                        return;
                    }
                    reject(new Error(`ThreatLens CLI returned no output (exit code ${code}). Stderr: ${stderrData}`));
                    return;
                }
                try {
                    const parsed = JSON.parse(stdoutData.trim());
                    if (parsed.status === 'error' && !opts.allowNonZeroExit) {
                        reject(new Error(parsed.message || 'Unknown ThreatLens scan error'));
                        return;
                    }
                    resolve(parsed);
                }
                catch (err) {
                    reject(new Error(`Failed to parse ThreatLens JSON output: ${err.message}\nRaw output: ${stdoutData}`));
                }
            });
        });
    }
}
exports.EngineRunner = EngineRunner;
//# sourceMappingURL=engineRunner.js.map