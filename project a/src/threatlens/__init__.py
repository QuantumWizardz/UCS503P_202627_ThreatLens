"""ThreatLens - unified security scanner (Gitleaks + OSV-Scanner + Semgrep)."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("threatlens-scanner")
except PackageNotFoundError:        # running from a source checkout without installing
    __version__ = "0.0.0+source"
