# threatlens/paths.py
#
# Where ThreatLens keeps its files once it is pip-installed.
#
# Before packaging, everything lived next to threatlens.py inside
# "project a/" (reports/, tmp_repos/, .env, osv-scanner.exe). An installed
# package lives in site-packages, which is the wrong place for any of
# that, so everything now goes in ONE per-user folder:
#
#   ~/.threatlens/            (override with THREATLENS_HOME)
#       bin/                  Gitleaks + OSV-Scanner from `threatlens install-tools`
#       reports/              HTML reports  (override with THREATLENS_REPORTS_DIR)
#       tmp_repos/            temporary GitHub clones (override with THREATLENS_CLONE_DIR)
#       .env                  optional settings, e.g. GITHUB_TOKEN=...

import os
import shutil
from pathlib import Path

from dotenv import find_dotenv, load_dotenv


def home() -> Path:
    configured = os.getenv("THREATLENS_HOME", "").strip()
    return Path(configured).expanduser() if configured else Path.home() / ".threatlens"


def bin_dir() -> Path:
    return home() / "bin"


def reports_dir() -> Path:
    configured = os.getenv("THREATLENS_REPORTS_DIR", "").strip()
    return Path(configured).expanduser() if configured else home() / "reports"


def default_clone_dir() -> Path:
    return home() / "tmp_repos"


def exe_name(name: str) -> str:
    """'gitleaks' -> 'gitleaks.exe' on Windows."""
    return f"{name}.exe" if os.name == "nt" else name


def _is_runnable(path: Path) -> bool:
    return path.is_file() and (os.name == "nt" or os.access(path, os.X_OK))


def find_tool(name: str) -> str | None:
    """Find a scanner binary such as 'gitleaks' or 'osv-scanner'.

    Looks in this order:
      1. PATH                       (brew / apt / scoop / manual installs)
      2. ~/.threatlens/bin/         (`threatlens install-tools`)
      3. the current folder         (old habit: osv-scanner.exe in "project a/")

    Returns the full path, or None if it is not installed anywhere.
    """
    on_path = shutil.which(name)
    if on_path:
        return on_path
    for folder in (bin_dir(), Path.cwd()):
        candidate = folder / exe_name(name)
        if _is_runnable(candidate):
            return str(candidate)
    return None


def load_env() -> None:
    """Load settings from .env files into environment variables.

    Real environment variables always win (override=False), which is what
    CI and the VS Code extension rely on when they pass GITHUB_TOKEN.
    A .env in the current folder (or a parent) is read first, then
    ~/.threatlens/.env for settings that should apply everywhere.
    """
    local = find_dotenv(usecwd=True)
    if local:
        load_dotenv(local, override=False)
    load_dotenv(home() / ".env", override=False)
