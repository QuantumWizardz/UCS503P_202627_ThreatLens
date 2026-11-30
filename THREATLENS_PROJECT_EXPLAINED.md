gi# 🛡️ ThreatLens: Complete Project Guide & Architectural Walkthrough

> **AI-Code Security Platform**  
> *Detecting secrets, vulnerable dependencies, and insecure code patterns across the developer workflow.*  
> **Course**: UCS503P Software Engineering (2026–27) | Thapar Institute of Engineering & Technology

---

## 📖 1. What is ThreatLens? (The Elevator Pitch)

Imagine you are building a website or mobile app with an AI coding assistant (like ChatGPT, GitHub Copilot, or Claude). The AI writes 50 lines of code for you in 3 seconds. The code runs and looks great, but under the hood:
1. It accidentally pasted a **hardcoded database password or secret API token**.
2. It imported an **outdated library with a known security vulnerability**.
3. It used an **insecure coding practice** (such as concatenating user input directly into an SQL query, allowing SQL Injection, or opening arbitrary file paths, allowing Path Traversal).

Normally, finding these three bugs requires installing and running three completely different, complicated tools. Even worse, developers often only discover these bugs **after** their website has been hacked or deployed to the public.

**ThreatLens solves this.**  
ThreatLens is an all-in-one security platform that combines the world's best open-source security scanners into a single, seamless pipeline. It catches security bugs **early** — right inside your **VS Code editor** while you write code, and automatically on **GitHub Pull Requests** before code can ever be merged.

---

## 🔍 2. The Real Problem We Solved

### The Incident That Sparked the Idea
The idea for ThreatLens didn't come from a textbook — it happened in real life. While casually testing a web application built by a student peer, we opened the browser's developer network tab and noticed that **raw authorization tokens were exposed directly in client-side API requests**. Using those tokens, anyone could view and query private account data. The developer had no idea because the website "worked fine."

### Why Is This Happening More Than Ever?
With developers relying heavily on AI coding assistants:
- AI models prioritize code that **functions**, not code that is **secure**.
- AI frequently suggests hardcoded dummy keys (e.g. `api_key = "AIzaSy..."`) which developers forget to replace.
- AI often uses old syntax or deprecated packages that have known Common Vulnerabilities and Exposures (CVEs).

### The "Tool Fatigue" Problem
Security scanners already exist in open source:
- **Gitleaks** finds leaked secrets.
- **OSV-Scanner** (by Google) checks vulnerable dependencies.
- **Semgrep** finds dangerous coding patterns (OWASP Top 10).

However, each tool:
- Has completely different installation requirements and CLI commands.
- Outputs completely different formats (different JSON structures, plain text tables, exit codes).
- Reports multiple duplicate errors on the exact same line of code, overwhelming developers with "alert fatigue."
- Requires developers to remember to run them in the terminal.

**Our Goal**: Unify these tools into one single brain, clean up the duplicate noise, and deliver the feedback where developers actually work (VS Code and GitHub PRs).

---

## ✨ 3. What Did We Do That Is Unique?

ThreatLens isn't just a wrapper around three tools. We engineered several unique innovations:

| What Typical Scanners Do | What ThreatLens Does (Our Innovation) |
| :--- | :--- |
| **Disconnected Tools**: You have to run 3 different tools in separate terminal windows. | **Triple-Scanner Fusion**: ThreatLens runs Gitleaks, OSV-Scanner, and Semgrep in parallel through a unified engine with one command. |
| **Alert Fatigue**: 5 different Semgrep rules might trigger on the same line, producing 5 separate alerts. | **Two-Tier Smart Deduplication**: Consolidates multiple alerts on the same line into a single composite finding, retaining the highest severity and unifying fix instructions. |
| **Tokens Leaked in Git Clones**: Scripts clone repos with `https://<token>@github.com`, exposing secrets in logs and `.git/config`. | **Zero-Trace Ephemeral Cloner**: Uses `http.extraHeader` authorization headers and automatic cleanup context managers. Secrets are never saved to disk or URLs. |
| **Late Detection**: Scans happen once a week or after deployment. | **"Shift-Left" VS Code Integration**: Highlights vulnerabilities in your editor's Problems panel and provides lightbulb **Quick-Fix** remediations with 1 click. |
| **Spammy CI Comments**: Every Git commit to a PR posts a brand new comment, filling PRs with 10+ spam comments. | **Single-Thread Sticky PR Comments**: Detects existing ThreatLens comments on the PR and edits them in-place, keeping pull request discussions clean. |

---

## 🔄 4. The Big Picture: How ThreatLens Works

Here is the complete end-to-end flow of how ThreatLens inspects code:

```
                          ┌───────────────────────────┐
                          │   Developer Writes Code   │
                          │   (Local or AI-Generated) │
                          └─────────────┬─────────────┘
                                        │
           ┌────────────────────────────┴───────────────────────────┐
           ▼                                                        ▼
┌──────────────────────┐                                 ┌──────────────────────┐
│  Inside VS Code IDE  │                                 │   GitHub PR / Push   │
│  (Real-Time Checks)  │                                 │   (Automated Gate)   │
└──────────┬───────────┘                                 └──────────┬───────────┘
           │ (Spawns CLI with --json)                               │ (Triggered by Action)
           └────────────────────────────┬───────────────────────────┘
                                        │
                                        ▼
           ┌────────────────────────────────────────────────────────┐
           │             ThreatLens Unified Engine Core             │
           │                                                        │
           │   ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │
           │   │   Gitleaks   │  │ OSV-Scanner  │  │   Semgrep    │ │
           │   │ (API Keys &  │  │ (Vulnerable  │  │(SQLi, XSS, & │ │
           │   │   Secrets)   │  │ Dependencies)│  │ Insecure AST)│ │
           │   └──────┬───────┘  └──────┬───────┘  └──────┬───────┘ │
           │          └─────────────────┼─────────────────┘         │
           │                            ▼                           │
           │            [ Common Finding Normalizer ]               │
           │                            ▼                           │
           │            [ Two-Tier Smart Deduplication ]            │
           └────────────────────────────┬───────────────────────────┘
                                        │
         ┌──────────────────────────────┼──────────────────────────────┐
         ▼                              ▼                              ▼
┌──────────────────┐          ┌───────────────────┐          ┌───────────────────┐
│ VS Code Display  │          │   HTML Reports    │          │ GitHub CI/CD Gate │
│ • Problems Panel │          │ • Interactive GUI │          │ • Sticky PR Post  │
│ • Sidebar Tree   │          │ • Color Charts    │          │ • Step Summary    │
│ • 1-Click Fixes  │          │ • Remediation Tab │          │ • Block Insecure  │
└──────────────────┘          └───────────────────┘          └───────────────────┘
```

---

## 🛠️ 5. Deep-Dive: The 5 Engineering Stages

### Stage 1: The Triple-Scanner Fusion
We created modular Python wrapper classes for each tool:
- **`GitleaksScanner`**: Scans files and commit history for entropy patterns matching over 150 known secret formats (AWS keys, GitHub tokens, Slack webhooks, Private RSA keys).
- **`OsvScanner`**: Detects manifest files (`requirements.txt`, `package.json`, `go.mod`, `pom.xml`) and queries Google's Open Source Vulnerabilities database to identify known CVEs.
- **`SemgrepScanner`**: Uses semantic pattern rules to inspect source code for insecure constructs (SQL Injection, Cross-Site Scripting, Path Traversal, Insecure Deserialization, disabled SSL).

### Stage 2: Finding Normalization & Two-Tier Deduplication
Each tool outputs data differently. We created a standardized `Finding` contract:
```python
@dataclass
class Finding:
    file: str           # Relative path to vulnerable file
    start_line: int     # 1-based line number (or None for dependency files)
    start_column: int   # Column coordinate
    severity: Severity  # CRITICAL, HIGH, MEDIUM, LOW, INFO
    category: str       # "Secret", "Dependency Vulnerability", "Path Traversal", etc.
    tool: str           # "Gitleaks", "OSV-Scanner", "Semgrep"
    rule: str           # Specific rule ID
    description: str    # Plain-language explanation of what went wrong
    risk: str           # Why this matters to the business/security
    recommendation: str # Exactly how to fix the issue
```

#### How the Two-Tier Deduplication Works:
1. **Tier 1 (Exact Hash Match)**: Generates an MD5 fingerprint from `tool:rule:file:line`. If a tool re-evaluates the same issue, it is automatically discarded.
2. **Tier 2 (Same-Line Multi-Rule Consolidation)**: If multiple Semgrep rules trigger on the same line (e.g., line 42 has both `sql-format-injection` and `tainted-sql-query`), ThreatLens merges them into a single consolidated finding. It inherits the **highest severity** and aggregates the remediation suggestions so the developer sees one clean card instead of multiple alerts.

### Stage 3: Remote GitHub Scanning Pipeline
To scan any GitHub repository without requiring the user to download it manually:
1. **GitHub API Client**: Uses `PyGithub` to authenticate with a GitHub Personal Access Token (PAT).
2. **Interactive Branch Menu**: `python threatlens.py branches owner/repo` queries the remote API and lists all branches so users can pick what to scan.
3. **Zero-Trace Shallow Cloner**:
   - Executes `git clone --depth 1 --single-branch` for lightning-fast downloads (~85% faster than full git clones).
   - Passes credentials using Git's `http.extraHeader="Authorization: Bearer <token>"` environment variable, ensuring the token never appears in URLs, bash history, or `.git/config`.
4. **Deterministic Cleanup**: Wraps the clone inside Python's `@contextmanager`. Whether the scan finishes cleanly or crashes, the temporary directory is automatically purged from disk.

### Stage 4: VS Code Extension (Shift-Left Security)
We wrote a native VS Code extension in TypeScript (`vscode-extension/`):
- **Problems Panel Diagnostics**: Scans the workspace and flags code with red/yellow squiggly lines. Clicking the problem jumps directly to the file and line.
- **Severity-Grouped Sidebar**: A custom sidebar tree view displaying counts for Critical, High, Medium, Low, and Info issues.
- **Lightbulb Quick Fixes**: Hovering over a flagged line shows a lightbulb icon (`Cmd + .`). Clicking it shows the exact fix advice and links to OWASP security documentation.
- **Upward Directory Traversal**: We solved a common issue where VS Code opens a subfolder (like `vscode-extension/`). The extension automatically walks upward up to 6 directory levels to locate `threatlens.py` and the Python virtual environment.

### Stage 5: GitHub Actions PR Gate & Webhooks
To protect repositories before code gets merged:
- **GitHub Actions Workflow (`.github/workflows/threatlens.yml`)**:
  - Automatically triggers on `pull_request` and `push` to `main`.
  - Automatically downloads and provisions Gitleaks, OSV-Scanner, and Semgrep on Ubuntu runners.
  - Generates HTML and JSON scan reports and saves them as 14-day downloadable artifacts.
- **Sticky PR Commenter (`pr_commenter.py`)**:
  - Posts a formatted Markdown review comment on the Pull Request with status badges (✅ PASSED / ❌ FAILED) and a table of findings.
  - Searches for existing ThreatLens comments (`<!-- threatlens-security-report -->`) and **updates them in-place** on subsequent commits, keeping PR threads clean.
  - Automatically populates the native **GitHub Actions Step Summary**.
  - Enforces the Quality Gate: if findings match or exceed `--fail-on HIGH`, it exits with code 1, automatically blocking the PR from being merged.
- **Flask Webhook Receiver (`webhook_server.py`)**:
  - A standalone server that listens for GitHub webhook events.
  - Verifies HMAC SHA-256 signatures (`X-Hub-Signature-256`) using `GITHUB_WEBHOOK_SECRET` to prevent fake webhook requests.

---

## 🧭 6. The User Journey: How You Experience It

Here is what it looks like from the perspective of a developer using ThreatLens:

### Scenario A: Working Locally in VS Code
1. You generate or write a function in Python or JavaScript that uses raw SQL or hardcodes an API key.
2. You click the **Shield icon** in the bottom status bar (or press `Cmd + Shift + P` → `ThreatLens: Scan Workspace`).
3. Instantly, the **Problems Panel** highlights the line in red.
4. The **ThreatLens Sidebar** opens, showing:
   - `🔴 Critical (1)`
   - `🟠 High (1)`
5. You click the issue, press `Cmd + .`, and the extension tells you: *"Use parameterized queries with prepared statements instead of string formatting."*
6. You fix the issue and re-scan. Everything turns green!

### Scenario B: Creating a GitHub Pull Request
1. You push a branch to GitHub and open a Pull Request.
2. GitHub Actions wakes up and runs `.github/workflows/threatlens.yml`.
3. Within 60 seconds, ThreatLens posts a sticky comment on your PR:
   > ### ❌ **Security Quality Gate: FAILED**
   > **2 blocking vulnerabilities** detected (threshold: `HIGH`).
   > *Summary table listing the leaked token and vulnerable dependency.*
4. The PR merge button turns red and is blocked.
5. You remove the secret, push a fix commit, and the comment automatically updates to:
   > ### ✅ **Security Quality Gate: PASSED**
   > No blocking vulnerabilities found above `HIGH` threshold.
6. The PR merge button turns green, and your team safely merges the code!

---

## 🗂️ 7. Architecture & Code Map

Here is the clean layout of the ThreatLens codebase:

```
UCS503P_202627_ThreatLens/
├── .github/
│   └── workflows/
│       ├── mkdocs.yml                  # Documentation deployment
│       └── threatlens.yml              # CI/CD Pull Request Quality Gate
├── project a/                          # Core ThreatLens Engine & CLI
│   ├── engine/
│   │   ├── finding.py                  # Standard Finding & Severity definitions
│   │   └── security_engine.py          # Multi-scanner runner & Two-tier deduplication
│   ├── github_integration/
│   │   ├── client.py                   # Authenticated PyGithub connection
│   │   ├── repos.py & repo_selector.py # Repo validation (>500MB guards)
│   │   ├── branches.py                 # Remote branch listing & selection
│   │   ├── cloner.py                   # Secure shallow cloner with header auth
│   │   ├── cleanup.py                  # Context-managed ephemeral disk cleaner
│   │   ├── pipeline.py                 # Unified scan_github_repo() pipeline
│   │   ├── pr_commenter.py             # Sticky PR commenter & Step Summary
│   │   └── webhook_server.py           # Flask HMAC-SHA256 webhook receiver
│   ├── reporting/
│   │   ├── html_report.py              # Visual browser dashboard
│   │   └── json_report.py              # Schema-versioned JSON contract
│   ├── scanners/
│   │   ├── gitleaks_scanner.py         # Gitleaks wrapper
│   │   ├── osv_scanner.py              # OSV-Scanner wrapper
│   │   └── semgrep_scanner.py          # Semgrep SAST wrapper
│   ├── tests/
│   │   ├── test_engine.py              # Deduplication & resilience tests
│   │   ├── test_github_integration.py  # Repository selection & API tests
│   │   └── test_pr_integration.py      # Quality gate, PR commenter, webhook tests
│   ├── threatlens.py                   # Main CLI entry point
│   └── requirements.txt                # Python dependencies
├── vscode-extension/                   # VS Code Extension (TypeScript)
│   ├── src/
│   │   ├── extension.ts                # Activation, status bar, command registration
│   │   ├── engineRunner.ts             # Subprocess CLI invoker & upward path traversal
│   │   ├── diagnostics.ts              # Problems panel range mapping
│   │   ├── treeView.ts                 # Sidebar severity hierarchy
│   │   └── quickFixProvider.ts         # Lightbulb one-click remediation actions
│   └── package.json                    # Extension manifest
└── journals/                           # Coursework engineering journals (Weeks 1-5)
```

---

## 🚀 8. Future Scope: What Else Can Be Done?

ThreatLens already provides complete security coverage across the local CLI, VS Code, and GitHub PRs. If someone wanted to expand the project even further in the future, here are the most exciting directions:

1. **Module 3: AI Prompt Hardening**:
   - Build a browser extension or proxy that inspects prompts typed into ChatGPT/Copilot and automatically injects security instructions (e.g. *"Ensure all database queries use parameters and credentials use environment variables"*).
2. **Automated Pull Request Code Patching**:
   - Rather than just reporting a finding on a PR, have ThreatLens automatically open a fix PR (e.g. replacing an insecure SQL format string with a prepared query or upgrading an insecure version in `requirements.txt`).
3. **LLM-Powered Custom Explanations**:
   - Use a local or cloud LLM (like Gemma or Claude) to generate customized, context-aware remediation snippets tailored specifically to the user's framework (Django, Flask, FastAPI, Express, React).
4. **Module 4: Scheduled Deep Scans & Organization Dashboard**:
   - A centralized web dashboard showing aggregate security scores across all repositories in a GitHub organization over time.

---

## 🎯 9. Conclusion

ThreatLens takes the three most powerful open-source security tools, eliminates their friction, and weaves them directly into the modern developer's daily workflow. 

By catching leaked tokens, vulnerable packages, and dangerous code patterns **early** — both while coding in VS Code and before merging on GitHub — ThreatLens ensures that AI-accelerated software development remains secure, reliable, and production-ready.
