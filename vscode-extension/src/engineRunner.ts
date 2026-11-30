import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BranchListResult, DoctorResult, ScanResult } from './types';

/**
 * Where pip gets the `threatlens` command. The CLI is not on PyPI yet, so this
 * installs a tagged release straight from GitHub. Once `threatlens-scanner` is
 * published to PyPI, change PIP_SOURCE to 'threatlens-scanner'.
 */
export const PIP_SOURCE = 'git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0';
export const INSTALL_COMMAND = `pip install ${PIP_SOURCE}`;
export const UPGRADE_COMMAND = `pip install -U ${PIP_SOURCE}`;

/** How to start the ThreatLens CLI: `command ...prefixArgs <our args>`. */
export interface CliInvocation {
  command: string;
  prefixArgs: string[];
  source: string; // human-readable, for the Output panel
}

/** Thrown when the `threatlens` command cannot be found anywhere. */
export class CliNotFoundError extends Error {
  constructor() {
    super(
      `ThreatLens CLI not found. Install it with "${INSTALL_COMMAND}" ` +
        '(or pipx), then run "threatlens install-tools".'
    );
    this.name = 'CliNotFoundError';
  }
}

const IS_WINDOWS = process.platform === 'win32';
const VENV_NAMES = ['.venv', 'venv', 'env', 'threatlens'];

export class EngineRunner {
  private outputChannel: vscode.OutputChannel;
  private cached: CliInvocation | null = null;

  constructor(outputChannel: vscode.OutputChannel) {
    this.outputChannel = outputChannel;
  }

  /** Forget the resolved CLI (settings changed, or the user just installed it). */
  public reset(): void {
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
  public resolveCli(): CliInvocation {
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

  private findCli(): CliInvocation | null {
    // In untrusted workspaces these two settings only come from the USER's
    // settings (see restrictedConfigurations in package.json), so a cloned
    // repo cannot point them at its own binary.
    const config = vscode.workspace.getConfiguration('threatlens');

    const exe = this.expand(config.get<string>('executablePath', ''));
    if (exe) {
      if (fs.existsSync(exe)) {
        return { command: exe, prefixArgs: [], source: 'threatlens.executablePath setting' };
      }
      this.outputChannel.appendLine(`[ThreatLens] threatlens.executablePath does not exist: ${exe}`);
    }

    const python = this.expand(config.get<string>('pythonPath', ''));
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

  private expand(value: string | undefined): string {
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

  private isExecutable(file: string): boolean {
    try {
      fs.accessSync(file, IS_WINDOWS ? fs.constants.F_OK : fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }

  /** `threatlens` inside a venv in the workspace root or "project a/" (this repo's layout). */
  private findWorkspaceVenvCli(): string | null {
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

  private findOnPath(name: string): string | null {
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

  private wellKnownBinDirs(): string[] {
    const home = os.homedir();
    const dirs = [path.join(home, '.local', 'bin')]; // pipx (all OSes), pip --user (Linux)
    const addPythonVersions = (parent: string, suffix: string[]) => {
      try {
        for (const entry of fs.readdirSync(parent)) {
          if (/^Python\s?3/i.test(entry) || /^3\.\d+$/.test(entry)) {
            dirs.push(path.join(parent, entry, ...suffix));
          }
        }
      } catch {
        // folder does not exist
      }
    };
    if (IS_WINDOWS) {
      const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
      addPythonVersions(path.join(appData, 'Python'), ['Scripts']);            // pip --user
      addPythonVersions(path.join(localAppData, 'Programs', 'Python'), ['Scripts']); // python.org installer
    } else {
      if (process.platform === 'darwin') {
        addPythonVersions(path.join(home, 'Library', 'Python'), ['bin']);      // pip --user (macOS)
        dirs.push('/opt/homebrew/bin');
      }
      dirs.push('/usr/local/bin');
    }
    return dirs;
  }

  // ── Running it ─────────────────────────────────────────────

  private defaultCwd(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
  }

  /** `threatlens doctor --json`: version + which scanners are installed. */
  public async doctor(): Promise<DoctorResult> {
    return this.runCli(['doctor', '--json'], undefined, this.defaultCwd(), { allowNonZeroExit: true });
  }

  /**
   * Run the CLI as a VS Code task so the user sees the output in a terminal
   * (used for `install-tools`). No shell is involved, so paths with spaces
   * need no quoting. Resolves with the exit code when it finishes.
   */
  public async runInTerminal(args: string[], title: string): Promise<number | undefined> {
    const cli = this.resolveCli();
    const task = new vscode.Task(
      { type: 'threatlens' },
      vscode.workspace.workspaceFolders?.[0] ?? vscode.TaskScope.Workspace,
      title,
      'ThreatLens',
      new vscode.ProcessExecution(cli.command, [...cli.prefixArgs, ...args])
    );
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, clear: true };

    // Subscribe BEFORE starting, so a very fast task can't finish unnoticed.
    let execution: vscode.TaskExecution | undefined;
    let earlyExit: number | undefined | null = null;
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

  public async scanLocal(targetPath: string, token?: string): Promise<ScanResult> {
    return this.runCli([targetPath, '--json', '--no-open'], token, targetPath);
  }

  public async scanGitHub(repo: string, branch?: string, token?: string): Promise<ScanResult> {
    const args = ['--github', repo, '--json', '--no-open'];
    if (branch) {
      args.push('--branch', branch);
    }
    return this.runCli(args, token, this.defaultCwd());
  }

  public async listBranches(repo: string, token?: string): Promise<BranchListResult> {
    return this.runCli(['branches', repo, '--json'], token, this.defaultCwd());
  }

  /**
   * Spawn the CLI and parse the single JSON object it prints on stdout.
   * Progress messages arrive on stderr and are streamed to the Output panel.
   */
  private runCli(args: string[], token: string | undefined, cwd: string,
                 opts: { allowNonZeroExit?: boolean } = {}): Promise<any> {
    const cli = this.resolveCli();
    const fullArgs = [...cli.prefixArgs, ...args];

    return new Promise((resolve, reject) => {
      this.outputChannel.appendLine(`\n[ThreatLens] Command: ${cli.command} ${fullArgs.join(' ')}`);
      this.outputChannel.appendLine(`[ThreatLens] Working Directory: ${cwd}`);

      const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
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
            reject(new Error(`The configured Python has no ThreatLens. Run: ${INSTALL_COMMAND}`));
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
        } catch (err: any) {
          reject(new Error(`Failed to parse ThreatLens JSON output: ${err.message}\nRaw output: ${stdoutData}`));
        }
      });
    });
  }
}
