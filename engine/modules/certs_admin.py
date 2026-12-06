# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Certificates console: every certificate the dashboard watches, plus the certificate manager (Cert Warden).

Read:   all watched certificates with days left (from the monitoring probes: public sites, internal web pages, TLS ports), the certificate manager's
        state, and — once the manager is connected (python3 /home/ga-certwarden-connect.py) — the certificates it manages.
Change: nothing. Issuing, renewing and revoking is done in the manager itself (button "Open the certificate manager", superadmin-gated); this console only reads.
The manager's login is kept in /etc/nexus-grid/credentials/certwarden-api.env (CW_URL, CW_USER, CW_PASS)."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, threading, time, urllib.error, urllib.parse, urllib.request
from consoles import ConsoleError, Cache, env_file

cache = Cache(30)
PROM = _NS.url("monitoring", "PROM_URL", "http://127.0.0.1:9090") + "/api/v1/query"
CW_DEFAULT = _NS.url("certs", "CW_URL")
AUTO_WARN, AUTO_CRIT, MAN_WARN, MAN_CRIT = 14, 7, 45, 14      # same thresholds as the alert rules (notify.py)


def _prom(q):
    try:
        with urllib.request.urlopen(PROM + "?" + urllib.parse.urlencode({"query": q}), timeout=10) as r:
            return json.loads(r.read())["data"]["result"]
    except (urllib.error.URLError, OSError, KeyError, ValueError) as e:
        raise ConsoleError("Monitoring (Prometheus) did not answer: %s" % str(e)[:80], 502)


def _level(days, auto):
    if days is None:
        return "unknown"
    if days < 0:
        return "expired"
    crit, warn = (AUTO_CRIT, AUTO_WARN) if auto else (MAN_CRIT, MAN_WARN)
    return "crit" if days < crit else "warn" if days < warn else "ok"


def certs(q=None):
    def build():
        now = time.time()
        ok = {(r["metric"].get("job"), r["metric"].get("instance")): r["value"][1] == "1" for r in _prom("probe_success")}
        items = []
        for r in _prom("probe_ssl_earliest_cert_expiry"):
            m = r["metric"]
            exp = float(r["value"][1])
            if exp <= 0:
                continue
            days = int((exp - now) // 86400)
            auto = m.get("job") == "probe_http"                    # public names behind Caddy / Cloudflare renew themselves
            host = (m.get("instance") or "").split("://")[-1].split("/")[0]
            items.append({"id": "%s|%s" % (m.get("job"), m.get("instance")), "name": m.get("service") or host, "endpoint": host, "days": days,
                          "expires": time.strftime("%Y-%m-%d", time.localtime(exp)), "auto": auto, "level": _level(days, auto),
                          "kind": "Public name (renews itself)" if auto else "Internal / self-signed (manual)", "reachable": ok.get((m.get("job"), m.get("instance")), True)})
        items.sort(key=lambda x: x["days"])
        return {"items": items}
    return cache.get("certs", build)


def _cw_cfg():
    e = env_file("certwarden-api.env")
    e.setdefault("CW_URL", CW_DEFAULT)
    return e


def _cw(method, path, body=None, token=None, timeout=10):
    e = _cw_cfg()
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(e["CW_URL"].rstrip("/") + "/certwarden/api/v1" + path, data=data, method=method,
                                 headers={"Accept": "application/json", **({"Content-Type": "application/json"} if data is not None else {}), **({"Authorization": token} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as ex:
        raise ConsoleError("The certificate manager answered %s." % ex.code, 502 if ex.code >= 500 else 400)
    except (urllib.error.URLError, OSError, ValueError) as ex:
        raise ConsoleError("The certificate manager is not reachable: %s" % str(ex)[:80], 502)


_tok = {"t": None, "at": 0.0}
_tok_lock = threading.Lock()


def _token():
    """Log in to the manager with the saved account; the token is reused for 10 minutes."""
    e = _cw_cfg()
    if not (e.get("CW_USER") and e.get("CW_PASS")):
        return None
    with _tok_lock:
        if _tok["t"] and time.time() - _tok["at"] < 600:
            return _tok["t"]
        res = _cw("POST", "/app/auth/login", {"username": e["CW_USER"], "password": e["CW_PASS"]}) or {}
        tok = (res.get("authorization") or {}).get("access_token") or res.get("access_token")
        _tok["t"], _tok["at"] = tok, time.time()
        return tok


def manager(q=None):
    """Is the certificate manager up, and is the dashboard connected to it?"""
    def build():
        out = {"url": "/certwarden/app/", "host": _cw_cfg()["CW_URL"], "reachable": False, "connected": False, "https": False, "managed": 0, "accounts": 0, "servers": []}
        try:
            _cw("GET", "/app/auth/status")
            out["reachable"] = True
        except ConsoleError as e:
            out["error"] = str(e)
            return out
        tok = None
        try:
            tok = _token()
        except ConsoleError as e:
            out["error"] = "Connected login was refused or failed: %s" % e
        if tok:
            out["connected"] = True
            try:
                cs = _cw("GET", "/certificates", token=tok)
                out["managed"] = len(cs.get("certificates") or cs.get("items") or [])
                out["accounts"] = len(_cw("GET", "/acmeaccounts", token=tok).get("acme_accounts") or [])
            except ConsoleError as e:
                out["error"] = str(e)
        return out
    return cache.get("manager", build)


def managed(q=None):
    tok = _token()
    if not tok:
        return {"items": [], "connected": False}
    rows = _cw("GET", "/certificates", token=tok)
    items = []
    for c in rows.get("certificates") or rows.get("items") or []:
        items.append({"id": str(c.get("id")), "name": c.get("name") or "", "subject": c.get("subject") or "", "alt": c.get("subject_alts") or [], "description": c.get("description") or "",
                      "valid_to": c.get("valid_to") or c.get("expires") or "", "account": (c.get("acme_account") or {}).get("name", ""), "key": (c.get("private_key") or {}).get("name", ""),
                      "status": "valid" if c.get("valid_to") else "waiting for first issue"})
    return {"items": items, "connected": True}


def overview(q=None):
    ce = certs()["items"]
    try:
        mg = manager()
    except ConsoleError:
        mg = {"reachable": False, "connected": False, "managed": 0}
    man = [c for c in ce if not c["auto"]]
    return {"counts": {"total": len(ce), "soon": sum(1 for c in ce if c["level"] in ("warn", "crit", "expired")), "manual": len(man),
                       "manual_soon": sum(1 for c in man if c["level"] in ("warn", "crit", "expired")), "auto": len(ce) - len(man)},
            "next": (ce[0] if ce else None), "manager": mg}


def refresh(ctx, body):
    cache.d.clear()
    _tok["t"] = None
    ctx.audit("certs.refresh", "certificates")
    return {"message": "Refreshed."}


GET_ROUTES = {"overview": overview, "certs": certs, "manager": manager, "managed": managed}
POST_ROUTES = {"refresh": refresh}
