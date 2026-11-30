# Changelog

## 0.2.0

- Works with the pip-installed CLI (`pip install git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0`). You no longer need a clone
  of the ThreatLens repository.
- Finds the `threatlens` command automatically: a workspace virtualenv (trusted workspaces only),
  `PATH`, or the usual pip/pipx install folders.
- New **ThreatLens: Install Scanners** command downloads Gitleaks and OSV-Scanner.
- New **ThreatLens: Check Setup** command shows the CLI version and which scanners were found.
- Clear guidance (copy install command, open guide) when the CLI is missing.
- New `threatlens.executablePath` setting. `threatlens.pythonPath` now means "a Python with
  ThreatLens installed". `threatlens.cliPath` has been removed.
- Restricted mode: in untrusted workspaces, nothing inside the workspace is executed.

## 0.1.0

- First version: workspace and GitHub scans, Problems panel, sidebar, quick fixes, scan on save.
