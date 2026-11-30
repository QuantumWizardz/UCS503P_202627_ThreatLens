# threatlens/tools.py
#
# `threatlens install-tools` - download Gitleaks and OSV-Scanner into
# ~/.threatlens/bin so a fresh `pip install` works without brew/apt/scoop.
# (Semgrep is a Python package, so pip already installs it.)
#
# Safety:
#   - exact versions are pinned (the same ones CI uses)
#   - every download is checked against a SHA-256 hash written in THIS
#     file, not one fetched from the internet, so a tampered release or
#     mirror cannot slip through
#   - files are downloaded to a temp file and only moved into place
#     after the hash matches

import hashlib
import io
import os
import platform
import re
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

from threatlens import paths

GITLEAKS_VERSION = "8.18.4"
OSV_VERSION = "2.7.0"

_GITLEAKS_URL = ("https://github.com/gitleaks/gitleaks/releases/download/"
                 f"v{GITLEAKS_VERSION}/gitleaks_{GITLEAKS_VERSION}_{{asset}}")
_OSV_URL = ("https://github.com/google/osv-scanner/releases/download/"
            f"v{OSV_VERSION}/osv-scanner_{{asset}}")

# (os, cpu) -> (asset name, sha256). From the official release checksum files.
_GITLEAKS_ASSETS = {
    ("darwin", "arm64"):  ("darwin_arm64.tar.gz", "a480d8593acd8215b22402cf0f3f88b01dcd3610c63b5391db640f7767e62104"),
    ("darwin", "amd64"):  ("darwin_x64.tar.gz",   "1a69e5666b13cd374889cbcb1939ed1573b63b551251283d5d2329a53cf58e2f"),
    ("linux", "amd64"):   ("linux_x64.tar.gz",    "ba6dbb656933921c775ee5a2d1c13a91046e7952e9d919f9bac4cec61d628e7d"),
    ("linux", "arm64"):   ("linux_arm64.tar.gz",  "bf5f7f466ebfade1296c8bd32cf7d3f592c2aa78836aa9980ffbe2cadca7a861"),
    ("windows", "amd64"): ("windows_x64.zip",     "9ba442ca7dda19885a2e569f43a127289feeb2b5fb0dfa251dafd277f4a0ba91"),
    # No Windows ARM build of Gitleaks 8.18.4; Windows on ARM runs x64 binaries.
    ("windows", "arm64"): ("windows_x64.zip",     "9ba442ca7dda19885a2e569f43a127289feeb2b5fb0dfa251dafd277f4a0ba91"),
}
_OSV_ASSETS = {
    ("darwin", "arm64"):  ("darwin_arm64",      "d4926ef8da134332543be276dff157e4c170f99ad91fc48e89448a8816bdf70b"),
    ("darwin", "amd64"):  ("darwin_amd64",      "e82c5df7ab0a42dff29a1cd0660711447b56b4c0483ff66ad8634df10fd81a45"),
    ("linux", "amd64"):   ("linux_amd64",       "160c6253e2922e9e0a6a9771c5c4c40a4b3c6090b34a3cdd5e80c96cc2e4218b"),
    ("linux", "arm64"):   ("linux_arm64",       "4061ef4c021ed3c47f203b818f337e351336cc5cd67c0274fc36bd1dfc728dd7"),
    ("windows", "amd64"): ("windows_amd64.exe", "9964ed64ec9a387391eb4cc006ad5c531154821aef29b793e02c448de4686438"),
    ("windows", "arm64"): ("windows_arm64.exe", "3e630381c1f1fd3c9c4d447e6ff2ef6c737083371722773db8337eead0f97962"),
}

DOWNLOAD_TIMEOUT_SECONDS = 120


class ToolInstallError(RuntimeError):
    """A scanner could not be downloaded or verified."""


@dataclass
class ToolStatus:
    name: str
    path: str | None
    version: str | None

    @property
    def installed(self) -> bool:
        return self.path is not None

    def to_dict(self) -> dict:
        return {"name": self.name, "installed": self.installed,
                "path": self.path, "version": self.version}


def current_platform() -> tuple[str, str]:
    """('darwin'|'linux'|'windows', 'amd64'|'arm64')."""
    system = platform.system().lower()
    machine = platform.machine().lower()
    cpu = {"x86_64": "amd64", "amd64": "amd64", "x64": "amd64",
           "arm64": "arm64", "aarch64": "arm64"}.get(machine, machine)
    return system, cpu


def _lookup(table: dict, tool: str) -> tuple[str, str]:
    key = current_platform()
    if key not in table:
        raise ToolInstallError(
            f"No prebuilt {tool} for {key[0]}/{key[1]}. Install it yourself and "
            f"put it on PATH; ThreatLens will find it.")
    return table[key]


def _download(url: str, expected_sha256: str) -> bytes:
    try:
        with urllib.request.urlopen(url, timeout=DOWNLOAD_TIMEOUT_SECONDS) as resp:
            data = resp.read()
    except OSError as exc:
        raise ToolInstallError(f"Download failed: {url} ({exc})") from exc
    actual = hashlib.sha256(data).hexdigest()
    if actual != expected_sha256:
        raise ToolInstallError(
            f"Checksum mismatch for {url}\n  expected {expected_sha256}\n  got      {actual}\n"
            "Refusing to install it.")
    return data


def _extract_member(archive: bytes, archive_name: str, member: str) -> bytes:
    """Pull one file (e.g. 'gitleaks') out of a .tar.gz or .zip held in memory."""
    if archive_name.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(archive)) as zf:
            return zf.read(member)
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tf:
        extracted = tf.extractfile(member)
        if extracted is None:
            raise ToolInstallError(f"{member} not found in {archive_name}")
        return extracted.read()


def _write_executable(data: bytes, dest: Path) -> None:
    """Write to a temp file in the same folder, then rename (atomic)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=f".{dest.name}.")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.chmod(tmp, 0o755)               # mkstemp makes it 0600; scanners must be runnable
        os.replace(tmp, dest)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def install_gitleaks() -> Path:
    asset, sha = _lookup(_GITLEAKS_ASSETS, "Gitleaks")
    archive = _download(_GITLEAKS_URL.format(asset=asset), sha)
    binary = _extract_member(archive, asset, paths.exe_name("gitleaks"))
    dest = paths.bin_dir() / paths.exe_name("gitleaks")
    _write_executable(binary, dest)
    return dest


def install_osv_scanner() -> Path:
    asset, sha = _lookup(_OSV_ASSETS, "OSV-Scanner")
    binary = _download(_OSV_URL.format(asset=asset), sha)
    dest = paths.bin_dir() / paths.exe_name("osv-scanner")
    _write_executable(binary, dest)
    return dest


def _version_of(cmd: str, args: list[str]) -> str | None:
    try:
        result = subprocess.run([cmd, *args], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    # "8.18.4", "osv-scanner version: 2.7.0", "1.187.0" -> just the number
    match = re.search(r"\d+\.\d+(\.\d+)?", result.stdout or result.stderr or "")
    return match.group(0) if match else "unknown"


def _semgrep_cmd() -> str | None:
    # Same lookup SemgrepScanner uses: this Python's own bin/Scripts folder first.
    from threatlens.scanners.semgrep_scanner import SemgrepScanner
    cmd = SemgrepScanner().semgrep_cmd
    return cmd if (os.path.isabs(cmd) and os.path.exists(cmd)) or shutil.which(cmd) else None


def check_tools() -> list[ToolStatus]:
    """Which scanners can ThreatLens find right now, and which versions?"""
    statuses = []
    for name, version_args, finder in (
        ("gitleaks", ["version"], lambda: paths.find_tool("gitleaks")),
        ("osv-scanner", ["--version"], lambda: paths.find_tool("osv-scanner")),
        ("semgrep", ["--version"], _semgrep_cmd),
    ):
        path = finder()
        version = _version_of(path, version_args) if path else None
        statuses.append(ToolStatus(name, path if version else None, version))
    return statuses
