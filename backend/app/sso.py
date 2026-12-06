"""SSO overview — a read-only picture of single sign-on (Authentik, container 130): who signs in, to what, what failed, and whether the sources are healthy.
Uses its own view-only Authentik account (group nexus-dashboard-readonly, token AUTHENTIK_RO_TOKEN) — it can read, it cannot change anything.
IT staff and superadmins only. Answers are cached for 30 s so the page can refresh without hammering the SSO server."""
import time
from collections import Counter
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException

from . import authz, gw
from .auth import current

router = APIRouter(prefix="/api/sso")
_http = httpx.Client(timeout=20)
_cache = {"t": 0, "v": None}
_NAMES = {"login": "Signed in", "login_failed": "Failed sign-in", "logout": "Signed out", "authorize_application": "Opened an app", "suspicious_request": "Suspicious request",
          "password_set": "Password changed", "model_created": "Created", "model_updated": "Changed", "model_deleted": "Deleted", "impersonation_started": "Impersonation", "system_exception": "Error", "configuration_error": "Configuration error"}


def _guard(p):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")


def _get(path, **params):
    r = gw.call("sso", "GET", "/" + path, params=params)
    if r.status_code != 200:
        raise HTTPException(502, f"The SSO server said {r.status_code}.")
    return r.json()


def _all(path, pages=5, **params):
    """Authentik caps a page at 100 rows: walk the pages (default up to 500 rows)."""
    out, pg = [], 1
    while pg and pg <= pages:
        d = _get(path, page=pg, page_size=100, **params)
        out += d["results"]
        pg = d["pagination"]["next"] or 0
    return out


def _ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception:
        return None


def _who(e):
    u = e.get("user") or {}
    return u.get("username") or (u.get("authenticated_as") or {}).get("username") or ""


# What is NOT an Authentik application but still sits behind the dashboard's SSO sign-in, and what can only use its own login (no SSO support, or no web address to sign in from).
BEHIND = [("n8n workflows", "Dashboard gate (superadmins) + n8n's own owner login"), ("Server admin (Cockpit)", "Dashboard gate (Servers & ERP) + AD account"), ("File converter", "Dashboard gate — direct visits are blocked"),
          ("IP addresses (NetBox)", "Dashboard gate, role passed on by header"), ("Logs, Wiki, Translate, Assistant", "Dashboard pages — need a dashboard session"), ("Phone alerts (ntfy)", "Per-person topics and tokens made by the dashboard"),
          ("Scheduled jobs (Healthchecks)", "Only through the dashboard console and API")]
OWN = [("Omada Wi-Fi controller", "No SSO support — keep the admin password safe"), ("TrueNAS", "No SSO support"), ("OPNsense firewall", "Own login (Cloudflare Access in front)"), ("Grandstream phone system", "Own login (Cloudflare Access in front)"),
       ("Uptime Kuma", "Own login (no SSO support)"), ("Kasm Workspaces", "Own login — SSO needs its own web address"), ("PairDrop", "No login (LAN file sharing)"), ("OnlyOffice document server", "Service only, no sign-in page")]


@router.get("/overview")
def overview(p=Depends(current)):
    _guard(p)
    if time.time() - _cache["t"] < 30 and _cache["v"]:
        return _cache["v"]
    now = datetime.now(timezone.utc)
    ver = _get("admin/version/")
    users = _all("core/users/", 4, ordering="-last_login")
    real = [u for u in users if u.get("type") == "internal"]
    d1, d7, d30 = (now - timedelta(days=n) for n in (1, 7, 30))
    ll = [(_ts(u["last_login"]) if u.get("last_login") else None) for u in real]
    kpi = {"users": len(real), "active": sum(1 for u in real if u.get("is_active")), "d1": sum(1 for t in ll if t and t > d1), "d7": sum(1 for t in ll if t and t > d7),
           "d30": sum(1 for t in ll if t and t > d30), "never": sum(1 for t in ll if not t)}
    evs = _all("events/events/", 5, ordering="-created")
    ev7 = [e for e in evs if (_ts(e["created"]) or now) > d7]
    c24 = Counter(e["action"] for e in evs if (_ts(e["created"]) or now) > d1)
    per_app = Counter()
    for e in ev7:
        if e["action"] == "authorize_application":
            per_app[((e.get("context") or {}).get("authorized_application") or {}).get("name", "")] += 1
    fails = Counter(_who(e) or "unknown" for e in ev7 if e["action"] == "login_failed")
    apps = []     # providers carry their application (the application list itself is filtered by who may open an app, so it is not used)
    for a in _all("providers/all/", 2, ordering="name"):
        nm = a.get("assigned_application_name") or a.get("name", "")
        apps.append({"name": nm, "slug": a.get("assigned_application_slug") or "", "group": "", "provider": (a.get("verbose_name") or a.get("component", "")).replace("Provider", "").strip(),
                     "url": "", "opens7": per_app.get(nm, 0), "linked": bool(a.get("assigned_application_slug"))})
    apps.sort(key=lambda x: (-x["opens7"], x["name"].lower()))
    sources = []
    for s in _get("sources/all/")["results"]:
        row = {"name": s["name"], "kind": s.get("verbose_name", ""), "enabled": s.get("enabled", True), "synced": None, "sync": ""}
        if "LDAP" in row["kind"]:
            try:
                st = _get(f"sources/ldap/{s['slug']}/sync/status/")
                row["synced"] = st.get("last_successful_sync"); row["sync"] = "running" if st.get("is_running") else (st.get("last_sync_status") or "")
            except HTTPException:
                row["sync"] = "unknown"
        sources.append(row)
    recent = [{"t": e["created"], "action": _NAMES.get(e["action"], e["action"].replace("_", " ")), "raw": e["action"], "user": _who(e), "ip": e.get("client_ip") or "",
               "app": ((e.get("context") or {}).get("authorized_application") or {}).get("name", "")} for e in evs[:40]]
    out = {"version": ver.get("version_current", ""), "outdated": bool(ver.get("outdated")), "kpi": kpi,
           "events24": {"login": c24.get("login", 0), "failed": c24.get("login_failed", 0), "apps": c24.get("authorize_application", 0), "suspicious": c24.get("suspicious_request", 0)},
           "fails7": fails.most_common(6), "apps": apps, "sources": sources, "recent": recent, "behind": [{"name": n, "how": h} for n, h in BEHIND], "own": [{"name": n, "how": h} for n, h in OWN], "at": now.isoformat()}
    _cache.update(t=time.time(), v=out)
    return out
