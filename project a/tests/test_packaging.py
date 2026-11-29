# tests/test_packaging.py
#
# The pip-package pieces: where files go (paths.py), downloading the
# scanner binaries (tools.py) and the new CLI commands. No network:
# every download is faked.

import hashlib
import io
import json
import os
import stat
import tarfile
from unittest.mock import patch

import pytest

from threatlens import cli, paths, tools


@pytest.fixture
def tl_home(tmp_path, monkeypatch):
    """Point ~/.threatlens at an empty temp folder and run from another one."""
    home = tmp_path / "tlhome"
    monkeypatch.setenv("THREATLENS_HOME", str(home))
    monkeypatch.delenv("THREATLENS_REPORTS_DIR", raising=False)
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.chdir(work)
    return home


def _make_executable(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\necho 1.2.3\n")
    path.chmod(0o755)


# ── paths ────────────────────────────────────────────────────

def test_folders_live_under_threatlens_home(tl_home):
    assert paths.bin_dir() == tl_home / "bin"
    assert paths.reports_dir() == tl_home / "reports"
    assert paths.default_clone_dir() == tl_home / "tmp_repos"


def test_reports_dir_can_be_overridden(tl_home, tmp_path, monkeypatch):
    monkeypatch.setenv("THREATLENS_REPORTS_DIR", str(tmp_path / "elsewhere"))
    assert paths.reports_dir() == tmp_path / "elsewhere"


def test_find_tool_prefers_path_over_bin_dir(tl_home):
    with patch("threatlens.paths.shutil.which", return_value="/usr/bin/gitleaks"):
        assert paths.find_tool("gitleaks") == "/usr/bin/gitleaks"


@pytest.mark.skipif(os.name == "nt", reason="exec bit check is POSIX-only")
def test_find_tool_falls_back_to_bin_dir(tl_home):
    _make_executable(tl_home / "bin" / "gitleaks")
    with patch("threatlens.paths.shutil.which", return_value=None):
        assert paths.find_tool("gitleaks") == str(tl_home / "bin" / "gitleaks")


def test_find_tool_returns_none_when_missing(tl_home):
    with patch("threatlens.paths.shutil.which", return_value=None):
        assert paths.find_tool("gitleaks") is None


# ── tools: pinned assets ─────────────────────────────────────

@pytest.mark.parametrize("table", [tools._GITLEAKS_ASSETS, tools._OSV_ASSETS])
def test_every_supported_platform_has_a_pinned_sha256(table):
    for os_name in ("darwin", "linux", "windows"):
        for cpu in ("amd64", "arm64"):
            asset, sha = table[(os_name, cpu)]
            assert asset
            assert len(sha) == 64 and int(sha, 16) >= 0


def test_unsupported_platform_gives_a_clear_error():
    with patch("threatlens.tools.current_platform", return_value=("plan9", "mips")):
        with pytest.raises(tools.ToolInstallError, match="No prebuilt"):
            tools.install_osv_scanner()


# ── tools: downloads (faked) ─────────────────────────────────

class _FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _tar_gz_with(member: str, content: bytes) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        info = tarfile.TarInfo(member)
        info.size = len(content)
        tf.addfile(info, io.BytesIO(content))
    return buf.getvalue()


def test_checksum_mismatch_installs_nothing(tl_home):
    with patch("threatlens.tools.current_platform", return_value=("linux", "amd64")), \
         patch("threatlens.tools.urllib.request.urlopen",
               return_value=_FakeResponse(b"evil binary")):
        with pytest.raises(tools.ToolInstallError, match="Checksum mismatch"):
            tools.install_osv_scanner()
    assert not (tl_home / "bin" / paths.exe_name("osv-scanner")).exists()


@pytest.mark.skipif(os.name == "nt", reason="exec bit check is POSIX-only")
def test_gitleaks_is_extracted_verified_and_made_executable(tl_home):
    archive = _tar_gz_with("gitleaks", b"fake gitleaks binary")
    fake_table = {("linux", "amd64"): ("linux_x64.tar.gz", hashlib.sha256(archive).hexdigest())}
    with patch("threatlens.tools.current_platform", return_value=("linux", "amd64")), \
         patch.dict(tools._GITLEAKS_ASSETS, fake_table, clear=True), \
         patch("threatlens.tools.urllib.request.urlopen", return_value=_FakeResponse(archive)):
        dest = tools.install_gitleaks()

    assert dest == tl_home / "bin" / "gitleaks"
    assert dest.read_bytes() == b"fake gitleaks binary"
    assert dest.stat().st_mode & stat.S_IXUSR
    assert [p.name for p in dest.parent.iterdir()] == ["gitleaks"]   # no temp files left


def test_download_error_becomes_tool_install_error():
    with patch("threatlens.tools.urllib.request.urlopen", side_effect=OSError("offline")):
        with pytest.raises(tools.ToolInstallError, match="Download failed"):
            tools._download("https://example.invalid/x", "0" * 64)


# ── CLI ──────────────────────────────────────────────────────

def test_version_flag(capsys):
    with pytest.raises(SystemExit) as exc:
        cli.main(["--version"])
    assert exc.value.code == 0
    assert capsys.readouterr().out.startswith("threatlens ")


def test_doctor_json_reports_missing_tools(capsys):
    statuses = [tools.ToolStatus("gitleaks", "/x/gitleaks", "8.18.4"),
                tools.ToolStatus("osv-scanner", None, None),
                tools.ToolStatus("semgrep", "/x/semgrep", "1.0.0")]
    with patch("threatlens.tools.check_tools", return_value=statuses):
        code = cli.main(["doctor", "--json"])
    data = json.loads(capsys.readouterr().out)
    assert code == cli.EXIT_ERROR
    assert data["status"] == "ok"
    assert [t["installed"] for t in data["tools"]] == [True, False, True]


def test_install_tools_skips_what_is_already_installed(capsys):
    with patch("threatlens.paths.find_tool", return_value="/usr/bin/tool"), \
         patch("threatlens.tools.install_gitleaks") as gl, \
         patch("threatlens.tools.install_osv_scanner") as osv:
        assert cli.main(["install-tools"]) == cli.EXIT_OK
    gl.assert_not_called()
    osv.assert_not_called()


def test_install_tools_reports_failure(capsys):
    with patch("threatlens.paths.find_tool", return_value=None), \
         patch("threatlens.tools.install_gitleaks", side_effect=tools.ToolInstallError("boom")), \
         patch("threatlens.tools.install_osv_scanner", return_value="/x/osv"):
        assert cli.main(["install-tools"]) == cli.EXIT_ERROR
    assert "boom" in capsys.readouterr().out


def test_missing_folder_in_json_mode_is_an_error_object(capsys, tmp_path):
    code = cli.main([str(tmp_path / "nope"), "--json"])
    data = json.loads(capsys.readouterr().out)
    assert code == cli.EXIT_ERROR
    assert data["status"] == "error"
