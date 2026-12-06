
# the settings file (a systemd credential) also feeds os.environ, so every module that reads its own setting with os.environ.get(...) sees it (without this only config.py did)
import os as _os


def _load_credential_env():
    path = _os.environ.get("NEXUS_ENV", "/etc/nexus-grid/credentials/nexus.env")
    try:
        for line in open(path):
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.strip().split("=", 1)
                _os.environ.setdefault(k, v)
    except OSError:
        pass


_load_credential_env()
