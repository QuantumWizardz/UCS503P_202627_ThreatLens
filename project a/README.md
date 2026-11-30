# ThreatLens: Unified AI-Code Security Platform

ThreatLens is an intelligent, multi-engine security scanning platform designed for modern software repositories. It consolidates three specialized security scanners into a single, unified pipeline with two-tier deduplication, risk scoring, automated remediation advice, VS Code IDE integration, and GitHub Actions PR quality gates.

```
┌────────────────────────────────────────────────────────────────────────┐
│                          ThreatLens Pipeline                           │
├───────────────────┬───────────────────┬────────────────────────────────┤
│     Gitleaks      │    OSV-Scanner    │            Semgrep             │
│ (Hardcoded Secret │  (Vulnerable Deps │   (Insecure Code Patterns /    │
│    Detection)     │    & Licences)    │         OWASP SAST)            │
└─────────┬─────────┴─────────┬─────────┴────────────────┬───────────────┘
          │                   │                          │
          └───────────────────┼──────────────────────────┘
                              ▼
        ┌───────────────────────────────────────────────┐
        │        ThreatLens Unified Engine Core         │
        │   • Cross-Scanner Severity Resolution         │
        │   • Multi-Rule Same-Line Consolidation        │
        │   • Deterministic Fingerprint Deduplication   │
        └──────────────────────┬────────────────────────┘
                               ▼
     ┌─────────────────────────┼─────────────────────────┐
     ▼                         ▼                         ▼
┌──────────────┐      ┌─────────────────┐      ┌─────────────────┐
│ HTML Report  │      │  JSON Contract  │      │ GitHub Actions  │
│ & Terminal   │      │ (VS Code Ext /  │      │  CI/CD Gate &   │
│  Dashboards  │      │   Webhooks)     │      │   PR Comments   │
└──────────────┘      └─────────────────┘      └─────────────────┘
```

---

## 🚀 Key Features

1. **Triple-Scanner Fusion**:
   - **Gitleaks**: High-entropy token, secret, and credential detection.
   - **OSV-Scanner**: Open Source Vulnerabilities scanner inspecting dependency manifests (`requirements.txt`, `package.json`, etc.).
   - **Semgrep**: Fast, semantic static analysis covering OWASP Top 10 vulnerabilities (SQLi, XSS, Path Traversal, SSRF, Insecure Deserialization).

2. **Advanced Deduplication & Severity Normalization**:
   - Consolidates redundant alerts on the same line into a unified composite finding.
   - Retains the highest severity and unifies remediation instructions across all matched rules.

3. **VS Code Extension (ThreatLens - AI Code Security)**:
   - Native editor sidebar tree view of security findings categorized by severity.
   - Interactive Problems panel diagnostics with direct code highlighting.
   - Lightbulb Quick-Fix actions with one-click automated remediation.
   - Status bar trigger and command palette integrations.

4. **GitHub PR Security Gate & CI/CD**:
   - GitHub Actions workflow (`.github/workflows/threatlens.yml`) running on PRs and pushes.
   - Automated sticky PR comments displaying formatted summary metrics and collapsible finding cards.
   - Configurable Quality Gate (`fail_on` parameter) blocking vulnerable PR merges.
   - Webhook server (`webhook_server.py`) for automated event-driven scans.

---

## 🛠️ Installation

```bash
pip install git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0
# or: pipx install git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0
threatlens install-tools            # downloads Gitleaks + OSV-Scanner (SHA-256 verified)
threatlens doctor                   # check that all 3 scanners are found
```

Requires Python 3.10+. Semgrep is installed by pip as a dependency.
`install-tools` puts Gitleaks and OSV-Scanner in `~/.threatlens/bin`. If you
already have them on your `PATH` (e.g. `brew install gitleaks osv-scanner`),
ThreatLens uses those and `install-tools` skips them.

> ThreatLens is not on PyPI yet, so pip installs the tagged release `cli-v0.1.0`
> from GitHub. Once it is published the PyPI name will be `threatlens-scanner`
> (`threatlens` is taken by an unrelated project). The command is `threatlens`.

### Configuration (optional)

Only needed for GitHub scans and the webhook server. Set environment variables,
or put them in a `.env` file in the folder you run from, or in `~/.threatlens/.env`:

```env
GITHUB_TOKEN=github_pat_xxxxxxxxxxxxxxxxxxxx
GITHUB_WEBHOOK_SECRET=your_webhook_secret_here
```

| Variable | Default | Purpose |
|---|---|---|
| `THREATLENS_HOME` | `~/.threatlens` | Where tools, reports and clones live |
| `THREATLENS_REPORTS_DIR` | `~/.threatlens/reports` | HTML reports |
| `THREATLENS_CLONE_DIR` | `~/.threatlens/tmp_repos` | Temporary GitHub clones (always deleted after a scan) |

### Development setup (this repository)

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[dev]"            # run in the repository root
pytest
```

The code lives in `project a/src/threatlens/`.

---

## 💻 CLI Usage

### Local Folder Scan
```bash
# Scan a folder and open the HTML report
threatlens ./path-to-code

# Machine-readable JSON (VS Code extension / CI contract)
threatlens ./path-to-code --json --no-open
```

### Remote GitHub Repository Scan
```bash
threatlens --github owner/repo                 # interactive branch picker
threatlens --github owner/repo --branch main   # specific branch
threatlens branches owner/repo                 # list branches
```

### Other commands
```bash
threatlens install-tools [--force]   # (re)download Gitleaks + OSV-Scanner
threatlens doctor [--json]           # which scanners are found, and their versions
threatlens --version
```

`python -m threatlens ...` works the same as `threatlens ...`.

### Exit Codes
- `0`: Every scanner ran and nothing CRITICAL or HIGH was found.
- `1`: CRITICAL or HIGH security issues were found (even if a scanner failed).
- `2`: Could not complete: fatal error (invalid credentials, repository not found, git error),
  **or** a scanner failed and nothing CRITICAL/HIGH was found, so "clean" can't be trusted.

The JSON output also has `"complete": false` when any scanner failed, and the PR quality
gate fails in that case.

---

## 🤖 GitHub Actions CI/CD & PR Commenting

The repository includes a ready-to-run GitHub Actions workflow located at:
[`.github/workflows/threatlens.yml`](https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens/blob/master/.github/workflows/threatlens.yml)

### Workflow Highlights
- Installs ThreatLens with `pip install .` and the scanners with `threatlens install-tools`.
- Executes `threatlens` against the whole repository (skipping the deliberately vulnerable `test-repo/` fixture).
- Runs `threatlens.github_integration.pr_commenter` to update the PR comment with an interactive security breakdown.
- Fails the job if findings match or exceed the configured `--fail-on` threshold (default: `HIGH`).
- Publishes the JSON scan result as a downloadable artifact.

### Webhook Server
For standalone server deployments receiving GitHub webhook notifications:
```bash
pip install "threatlens-scanner[webhook] @ git+https://github.com/QuantumWizardz/UCS503P_202627_ThreatLens.git@cli-v0.1.0"     # adds Flask
python -m threatlens.github_integration.webhook_server
```
Endpoints:
- `GET /health`: Health check status.
- `POST /webhook`: GitHub webhook endpoint with HMAC-SHA256 signature verification.

Notes:
- `GITHUB_WEBHOOK_SECRET` is required. Requests without a valid signature get `401`.
  For local testing only, set `THREATLENS_ALLOW_UNSIGNED=1` to accept unsigned requests.
- The server replies `202 Accepted` immediately and runs the scan in the background
  (GitHub only waits ~10 seconds). The PR comment appears when the scan finishes.
- For PRs from forks, the fork's branch is scanned and the comment goes on the original PR.

---

## 🧪 Test Suite

Run all unit and integration tests:
```bash
pytest -v        # from the repository root
```

The test suite (52 tests) validates:
- Cross-scanner secret consolidation.
- Multi-rule Semgrep same-line consolidation.
- Fingerprint stability and JSON schema contract adherence.
- PR commenter Markdown formatting and quality gate evaluation (including failing closed on incomplete scans).
- Webhook signature policy, fork-PR handling and background scanning.
- Stale-clone cleanup, Gitleaks exit-code handling and OSV per-file findings.
- Webhook signature verification and pull request event workflows.
- Packaging: scanner lookup order, pinned-checksum downloads, `install-tools` / `doctor`.
