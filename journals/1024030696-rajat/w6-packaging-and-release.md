# Week 6: Packaging ThreatLens for pip, Scanner Installer & Marketplace-Ready Extension

**Author**: Rajat (1024030696)  
**Collaborators**: Vidhi (1024030700), Yashti (1024030701)  
**Date**: November 2026

---

## 1. Objectives & Overview

By the end of Week 5, ThreatLens worked well, but only for someone who had cloned our repository. To run a scan you had to `cd` into `project a/`, run `python threatlens.py`, and have Gitleaks and OSV-Scanner already set up by hand. The VS Code extension also went looking for `threatlens.py` inside the workspace, which is why we kept hitting path discovery bugs in Week 4.

In Week 6, I worked on **Stage 6: Packaging & Distribution** on the branch `stage6-packaging`. The goal was simple: a new user should be able to install ThreatLens with one `pip install` command, set up the scanners with one more command, and use the VS Code extension without ever cloning our repo.

The main challenges were:
1. Restructuring the whole codebase into a proper Python package without breaking any existing imports or tests.
2. Deciding where reports, temporary clones and scanner binaries should live once the code is inside `site-packages`.
3. Downloading Gitleaks and OSV-Scanner safely for every OS (Windows, macOS, Linux) without asking the user to do it manually.

---

## 2. Key Contributions

### A. Moving the Codebase into a `threatlens` Package
- Moved all modules (`engine/`, `scanners/`, `reporting/`, `github_integration/`) into `project a/src/threatlens/` and turned `threatlens.py` into `threatlens/cli.py` with a `main()` entry point. Also added `__main__.py` so `python -m threatlens` works.
- Rewrote `pyproject.toml` to use **hatchling** as the build backend:
  - Distribution name is `threatlens-scanner`, because `threatlens` on PyPI is already taken by an unrelated project. The command and import name are still `threatlens`.
  - Registered the console script `threatlens = "threatlens.cli:main"`.
  - Moved dependencies (`PyGithub`, `python-dotenv`, `semgrep`) into the package, and put Flask under an optional `webhook` extra since only the webhook server needs it. Added a `dev` extra for pytest, build and twine.
- Updated all imports across the scanners, GitHub integration and tests to the new `threatlens.*` paths.

### B. Per-User Home Folder (`threatlens/paths.py`)
- Earlier, everything (reports, `tmp_repos/`, `.env`, `osv-scanner.exe`) was saved right next to `threatlens.py`. That makes no sense once the code is pip-installed, so I created `paths.py` which puts everything in one folder:
  ```
  ~/.threatlens/          (override with THREATLENS_HOME)
      bin/                Gitleaks + OSV-Scanner
      reports/            HTML reports
      tmp_repos/          temporary GitHub clones
      .env                optional settings like GITHUB_TOKEN
  ```
- Wrote a shared `find_tool()` helper that the Gitleaks and OSV wrappers now use. It checks `PATH` first, then `~/.threatlens/bin/`, then the current folder (so the old habit of keeping `osv-scanner.exe` in the project folder still works).

### C. `install-tools` and `doctor` Commands (`threatlens/tools.py`)
- **`threatlens install-tools`**: Detects the current OS and CPU architecture, then downloads pinned versions of Gitleaks (v8.18.4) and OSV-Scanner (v2.7.0) from their official GitHub releases into `~/.threatlens/bin/`.
  - Every download is checked against a hardcoded **SHA-256 checksum** before it is extracted or saved, so a tampered or corrupted binary is rejected instead of being executed.
- **`threatlens doctor`**: Shows which scanners were found, their versions and paths. It also supports `--json` so the VS Code extension can read the result.
- Added `threatlens --version`.
- Wrote `tests/test_packaging.py` with 15 tests covering home folder overrides, tool lookup order, checksum mismatch handling, platform detection and the `doctor` output.

### D. CI Workflow Update & PyPI Publish Workflow
- **`threatlens.yml`**: The workflow no longer installs from `requirements.txt` and no longer `curl`s Gitleaks/OSV by hand. It now runs `pip install .` followed by `threatlens install-tools`, so CI uses the exact same pinned versions and checksum checks as any user.
- Added a new **Tests & package build** job that runs on a matrix of `ubuntu-latest`, `windows-latest` and `macos-latest`. It runs pytest, builds the sdist and wheel, and runs `twine check` on them.
- **`publish.yml`**: New workflow that publishes to PyPI whenever a GitHub Release is published. It uses PyPI **Trusted Publishing** (OIDC), so no API token is stored in the repo. Before building, it checks that the release tag matches the version in `pyproject.toml`.

### E. VS Code Extension Using the Installed CLI (v0.2.0)
- Rewrote `engineRunner.ts` so the extension runs the installed `threatlens` command instead of searching for `threatlens.py`. It looks in a workspace virtualenv (only in trusted workspaces), then `PATH`, then the usual pip/pipx install folders.
- Added two new commands:
  - **ThreatLens: Install Scanners**: runs `threatlens install-tools` in a VS Code terminal.
  - **ThreatLens: Check Setup**: calls `threatlens doctor --json` and shows the CLI version and which scanners are missing.
- If the CLI is not installed, the status bar shows "ThreatLens: Not installed" and the user gets a message with a button to copy the install command. If the CLI is outdated, it asks the user to upgrade.
- Added a `threatlens.executablePath` setting and removed the old `threatlens.cliPath`.
- **Restricted mode**: In untrusted workspaces, the extension never executes anything from inside the workspace folder, so a malicious repo can't plant a fake `threatlens` binary in its own `.venv`.

### F. Marketplace Preparation & Install Instructions
- Prepared the extension for the VS Code Marketplace: added a PNG icon, rewrote the extension README, added a `CHANGELOG.md`, filled in the `package.json` metadata, and bumped the version to `0.2.0`.
- Updated the main README, `project a/README.md` and `docs/index.md` with the new pip install steps.
- Since the package is not on PyPI yet, `pip install threatlens-scanner` would fail for anyone who tried it. So I created the tag `cli-v0.1.0` and pointed all install instructions (READMEs, docs and the extension's own messages) at
  `pip install git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0` until we publish.
- Upgraded `@vscode/vsce` to 4.1.1 and pinned fixed `minimatch`/`glob` versions so `npm audit` comes back clean, then rebuilt the extension's `out/` folder.

### G. Project Explainer & Sample Vulnerable App
- Wrote `THREATLENS_PROJECT_EXPLAINED.md`, a single document that walks through the whole project (the problem, architecture, each module, and how the CLI, extension and CI connect) so that anyone reviewing the project can understand it without reading all the code.
- Added `test-repo/vulnerable_app.py`, a small sample with a SQL injection (f-string query passed to `cursor.execute`) and a command injection (`os.system` with string concatenation), to quickly check that Semgrep detection and our same-line deduplication still work after the restructure.

---

## 3. Team Collaboration

- **Building on Yashti's fixes**: Yashti's Week 6 fixes (fail-closed scanners, safer clone cleanup, the hardened webhook, per-file OSV findings) were already merged before I started, so while moving the code into the package I made sure all of them carried over into the new `threatlens.*` modules without changes in behaviour.
- **Shared credit**: All three of us (Vidhi, Yashti and I) are listed as authors in `pyproject.toml`, since the package is the combined result of everyone's modules from Weeks 1–6.

---

## 4. Key Learnings & Outcome

- **Packaging Changes Assumptions**: Moving code into `site-packages` broke a lot of hidden assumptions about the current folder. Putting all user data in a single `~/.threatlens/` folder fixed this in one place instead of patching every module.
- **Verify Every Download**: Since `install-tools` downloads binaries that we then execute, pinning versions and checking SHA-256 hashes was essential and not just a nice-to-have.
- **Don't Document What Doesn't Exist Yet**: Our READMEs briefly told people to `pip install threatlens-scanner` before it was on PyPI. Pointing at a GitHub tag was a quick, honest fix until the publish workflow runs.
- **Outcome**: ThreatLens can now be installed with pip, set up with `threatlens install-tools`, and used from VS Code without cloning the repository. The full test suite now has **52 tests, all passing**. What's left is setting up the PyPI Trusted Publisher and a Marketplace publisher account so we can do the actual releases.
