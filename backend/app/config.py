"""Settings of the NEXUS-GRID WORKSPACE web app.

Everything comes from the installation's own files (written by nexus-setup), never from code:
  /etc/nexus-grid/nexus.env          the workspace's secrets (database, session key, engine key …)
  /etc/nexus-grid/settings.json      organisation, addresses, modules, roles
  /etc/nexus-grid/credentials/*.env  one file per module

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import os
import sys

sys.path.insert(0, os.environ.get("NEXUS_COMMON", "/opt/nexus-grid/common"))
from nexus_settings import CRED, ETC, S, core_env  # noqa: E402

_env = core_env()

DB_URL = _env.get("DATABASE_URL") or f"postgresql+psycopg://nexus:{_env.get('DB_PASSWORD', '')}@{_env.get('DB_HOST', '127.0.0.1')}:{_env.get('DB_PORT', '5432')}/nexus"
SESSION_SECRET = _env.get("SESSION_SECRET", "")
ENGINE_KEY = _env.get("ENGINE_KEY", "")
BASE_PATH = _env.get("BASE_PATH", "/app")              # where nginx mounts the API

# ---- single sign-on (any OpenID Connect provider: authentik, Keycloak, Authelia, ZITADEL, Entra ID, Google …)
_sso = S.mod("signin")
OIDC_ISSUER = _sso.get("OIDC_ISSUER", "")
OIDC_CLIENT_ID = _sso.get("OIDC_CLIENT_ID", "")
OIDC_CLIENT_SECRET = _sso.get("OIDC_CLIENT_SECRET", "")
# when the provider runs next door, the server can talk to it directly (no round trip through the internet)
OIDC_INTERNAL = _sso.get("OIDC_INTERNAL", "")
OIDC_PUBLIC = "/".join(OIDC_ISSUER.split("/")[:3]) if OIDC_ISSUER else ""


def sso_on():
    return S.enabled("signin") and S.provider("signin") != "local" and bool(OIDC_ISSUER and OIDC_CLIENT_ID)


# ---- directory (Active Directory / LDAP), optional
_dir = S.mod("directory")
LDAP_HOST = _dir.get("LDAP_HOST", "")
LDAP_CA = _dir.get("LDAP_CA", "")
LDAP_BIND = _dir.get("LDAP_BIND", "")
LDAP_PASS = _dir.get("LDAP_PASS", "")
BASE_DN = _dir.get("BASE_DN", "")
REALM = _dir.get("REALM", "")


def directory_on():
    return S.enabled("directory") and bool(LDAP_HOST and BASE_DN)


PROMETHEUS = S.url("monitoring", "PROM_URL", "http://127.0.0.1:9090")
OLD_PORTAL_DIR = os.path.join(os.environ.get("NEXUS_SHARE", "/opt/nexus-grid"), "engine", "modules")
CRED_DIR = CRED
ETC_DIR = ETC


class _LiveSet:
    """Behaves like a set of user names, but always reflects settings.json (roles.superadmins) and the built-in
    administrator accounts, so a change on the settings page applies without a restart."""

    def _now(self):
        out = {u.lower() for u in S.roles.get("superadmins", [])}
        try:
            from .db import session_scope
            from .models import User
            from sqlalchemy import select
            with session_scope() as db:
                out |= {u.lower() for u in db.scalars(select(User.username).where(User.local_superadmin.is_(True)))}
        except Exception:                       # database not ready yet (first start): settings only
            pass
        return out

    def __contains__(self, x):
        return isinstance(x, str) and x.lower() in self._now()

    def __iter__(self):
        return iter(sorted(self._now()))

    def __len__(self):
        return len(self._now())

    def __bool__(self):
        return bool(self._now())


SUPERADMINS = _LiveSet()

SESSION_IDLE = int(_env.get("SESSION_IDLE", 8 * 3600))      # sign out after 8 h without activity
SESSION_MAX = int(_env.get("SESSION_MAX", 7 * 86400))       # and after 7 days whatever happens
AD_SYNC_EVERY = 300                                         # seconds
