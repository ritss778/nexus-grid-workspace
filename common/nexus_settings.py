"""NEXUS-GRID WORKSPACE — shared settings, used by the web app, the console engine, the helper services and the installer.

Everything an installation is made of lives under one folder (default /etc/nexus-grid, override with NEXUS_ETC):

  settings.json            non-secret choices: organisation, addresses, which modules are on and with which provider,
                           organisation structure (divisions, departments), admin groups
  nexus.env                the workspace's own secrets (database password, session key, engine key …)  mode 0640
  credentials/<module>.env one file per module with its addresses and secrets, keys as in catalog/modules.json  0640

Nothing here is specific to any organisation: the installer writes these files.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import json
import os
import threading
import time

ETC = os.environ.get("NEXUS_ETC", "/etc/nexus-grid")
SHARE = os.environ.get("NEXUS_SHARE", "/opt/nexus-grid")
CRED = os.environ.get("CREDENTIALS_DIRECTORY") or os.path.join(ETC, "credentials")
CATALOG = os.path.join(SHARE, "catalog", "modules.json")

PRODUCT = "NEXUS-GRID WORKSPACE"
OWNER = "NEXUS-GRIDS"
AUTHOR = "Ritesh Vyas"
CREDIT = f"{PRODUCT} · Property of {OWNER} · Author: {AUTHOR}"

DEFAULTS = {
    "org": {"name": "Your organisation", "short": "Workspace", "timezone": "UTC", "country": "", "logo": ""},
    "public_url": "",                      # e.g. https://workspace.example.com  (empty: whatever address the browser used)
    "modules": {"core": {"enabled": True, "provider": "nexus"}, "signin": {"enabled": True, "provider": "local"}},
    "structure": {"divisions": [], "departments": []},
    "roles": {"admin_groups": ["NX-Admins"], "siteadmin_groups": ["NX-SiteAdmins"], "viewer_groups": ["NX-Viewers"],
              "staff_groups": [], "superadmins": []},
}


def read_env(path):
    """KEY=value lines; # comments and blank lines ignored; surrounding quotes removed."""
    out = {}
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                v = v.strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                    v = v[1:-1]
                out[k.strip()] = v
    except OSError:
        pass
    return out


def _merge(base, over):
    out = dict(base)
    for k, v in (over or {}).items():
        out[k] = _merge(base[k], v) if isinstance(v, dict) and isinstance(base.get(k), dict) else v
    return out


class Settings:
    """Cached view of the installation's settings; re-read when a file changes (the admin pages can edit them)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._stamp = None
        self._data = DEFAULTS
        self._catalog = None
        self._mods = {}

    # ---------------------------------------------------------------- loading
    def _files_stamp(self):
        st = []
        for p in (os.path.join(ETC, "settings.json"), CATALOG):
            try:
                st.append(os.stat(p).st_mtime_ns)
            except OSError:
                st.append(0)
        return tuple(st)

    def _load(self):
        stamp = self._files_stamp()
        if stamp == self._stamp:
            return
        with self._lock:
            if stamp == self._stamp:
                return
            try:
                with open(os.path.join(ETC, "settings.json"), encoding="utf-8") as f:
                    self._data = _merge(DEFAULTS, json.load(f))
            except (OSError, ValueError):
                self._data = DEFAULTS
            try:
                with open(CATALOG, encoding="utf-8") as f:
                    self._catalog = {m["id"]: m for m in json.load(f)["modules"]}
            except (OSError, ValueError, KeyError):
                self._catalog = {}
            self._mods = {}
            self._stamp = stamp

    @property
    def data(self):
        self._load()
        return self._data

    @property
    def catalog(self):
        self._load()
        return self._catalog or {}

    # ---------------------------------------------------------------- organisation
    @property
    def org_name(self):
        return self.data["org"]["name"]

    @property
    def org_short(self):
        return self.data["org"].get("short") or self.org_name

    @property
    def public_url(self):
        return (self.data.get("public_url") or "").rstrip("/")

    @property
    def home_url(self):
        """The dashboard's address for links in mails, QR codes and phone alerts."""
        return self.public_url or "https://home.example.com"

    @property
    def structure(self):
        return self.data["structure"]

    @property
    def roles(self):
        return self.data["roles"]

    # ---------------------------------------------------------------- modules
    def enabled(self, mid):
        if mid == "core":
            return True
        if (self.catalog.get(mid) or {}).get("status") == "preview":
            return False                       # listed for planning, not part of this release yet
        m = self.data["modules"].get(mid) or {}
        return bool(m.get("enabled"))

    def provider(self, mid):
        m = self.data["modules"].get(mid) or {}
        if m.get("provider"):
            return m["provider"]
        cat = self.catalog.get(mid) or {}
        return next((p["id"] for p in cat.get("providers", []) if p.get("default")), "")

    def support(self, mid):
        """full | signin | link | '' (off) — what the workspace does with the chosen provider."""
        if not self.enabled(mid):
            return ""
        cat = self.catalog.get(mid) or {}
        pid = self.provider(mid)
        return next((p["support"] for p in cat.get("providers", []) if p["id"] == pid), "")

    def full(self, mid):
        """True when this module's own console / integration should run (enabled with a fully supported provider)."""
        return self.support(mid) == "full"

    def mod(self, mid):
        """The module's settings and secrets (credentials/<module>.env), re-read at most every 30 s."""
        self._load()
        hit = self._mods.get(mid)
        if hit and time.monotonic() - hit[0] < 30:
            return hit[1]
        v = read_env(os.path.join(CRED, f"{mid}.env"))
        self._mods[mid] = (time.monotonic(), v)
        return v

    def get(self, mid, key, default=""):
        return self.mod(mid).get(key) or default

    def url(self, mid, key="PUBLIC_URL", default=""):
        """A module's address without the trailing slash."""
        return (self.get(mid, key) or default).rstrip("/")

    def area_module(self):
        """permission area -> module id, from the catalogue."""
        out = {}
        for mid, m in self.catalog.items():
            for a in m.get("areas", []):
                out.setdefault(a, mid)
        return out

    def area_on(self, area):
        """An area is available when the module owning it is on (areas no module claims are always on)."""
        mid = self.area_module().get(area)
        if not mid:
            return True
        if not self.enabled(mid):
            return False
        # consoles need the full integration; tabs/features of a link provider stay (they open the app's own page)
        return self.full(mid) or not area.startswith("console:")

    def public_links(self):
        """Web addresses of enabled modules, for the menus and app tiles."""
        out = {}
        for mid in self.catalog:
            if not self.enabled(mid):
                continue
            m = self.mod(mid)
            u = m.get("PUBLIC_URL") or next((v for k, v in m.items() if k.endswith("_URL") and v.startswith("http")), "")
            if u:
                out[mid] = {"url": u.rstrip("/"), "provider": self.provider(mid), "support": self.support(mid)}
        return out


S = Settings()


def core_env():
    """The workspace's own secrets (nexus.env), with process environment variables taking precedence."""
    return {**read_env(os.path.join(ETC, "nexus.env")), **os.environ}
