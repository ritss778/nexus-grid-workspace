# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Scheduled jobs console — Healthchecks watches every job that must run on time: SQL backups,
OneDrive copies, Proxmox/AD backups, the dashboard's own backup, the speed test, and anything else you add. A job checks in
by calling its ping URL (HC_PING in nexus-setup); a missed or failed check-in turns the bell red
and reaches phones. Evidence-based checks are pinged by /opt/nexus-grid/services/healthchecks/bridge.py.
API key: /etc/nexus-grid/credentials/healthchecks-api.env."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, urllib.error, urllib.parse, urllib.request
from consoles import ConsoleError, Cache, env_file, need

cache = Cache(30)


def _cfg():
    e = env_file("healthchecks-api.env")
    if not e.get("HC_API_KEY"):
        raise ConsoleError("Healthchecks isn't connected yet.", 503)
    return e


def _api(method, path, body=None):
    e = _cfg()
    req = urllib.request.Request(e.get("HC_URL", "http://127.0.0.1:8312") + "/api/v3/" + path.lstrip("/"), method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"X-Api-Key": e["HC_API_KEY"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            out = r.read()
            return json.loads(out) if out else {}
    except urllib.error.HTTPError as x:
        raise ConsoleError(f"Healthchecks said {x.code}: {x.read().decode('utf-8', 'replace')[:300]}", 400 if x.code < 500 else 502)
    except (urllib.error.URLError, OSError) as x:
        raise ConsoleError(f"Healthchecks didn't answer ({getattr(x, 'reason', x)}).", 503)


def _uuid(c):
    return (c.get("ping_url") or "").rstrip("/").rsplit("/", 1)[-1]


def _check(c):
    ping = (c.get("ping_url") or "")
    return {"id": _uuid(c), "name": c["name"], "slug": c.get("slug") or "", "desc": c.get("desc") or "", "tags": (c.get("tags") or "").split(),
            "status": c.get("status"), "last_ping": c.get("last_ping"), "next_ping": c.get("next_ping"), "n_pings": c.get("n_pings", 0),
            "schedule": c.get("schedule") or "", "tz": c.get("tz") or "", "timeout_h": round((c.get("timeout") or 0) / 3600, 1),
            "grace_h": round((c.get("grace") or 0) / 3600, 1), "manual_resume": c.get("manual_resume"), "ping_url": ping,
            "every": f"cron {c['schedule']} ({c.get('tz')})" if c.get("schedule") else f"every {round((c.get('timeout') or 0) / 3600, 1)} h",
            "ps": f'Invoke-WebRequest -UseBasicParsing -Method Post -Uri "{ping}" | Out-Null' if ping else "",
            "curl": f"curl -fsS -m 10 --retry 3 {ping}" if ping else ""}


def overview(q=None):
    def load():
        checks = [_check(c) for c in _api("GET", "checks/").get("checks", [])]
        order = {"down": 0, "grace": 1, "started": 2, "up": 3, "new": 4, "paused": 5}
        checks.sort(key=lambda c: (order.get(c["status"], 9), c["name"]))
        cnt = lambda s: sum(1 for c in checks if c["status"] == s)
        return {"checks": checks, "counts": {"total": len(checks), "down": cnt("down"), "late": cnt("grace"), "up": cnt("up"), "new": cnt("new"), "paused": cnt("paused")},
                "ping_base": _cfg().get("HC_PING") or (_cfg().get("HC_URL", "").rstrip("/") + "/ping/")}
    return cache.get("ov", load)


def pings(q):
    cid = ((q or {}).get("id") or [""])[0] if isinstance((q or {}).get("id"), list) else (q or {}).get("id", "")
    if not cid:
        raise ConsoleError("Pick a job.")
    rows = _api("GET", f"checks/{urllib.parse.quote(cid)}/pings/").get("pings", [])[:50]
    return {"pings": [{"n": p.get("n"), "type": p.get("type"), "date": p.get("date"), "scheme": p.get("scheme"), "ip": p.get("remote_addr"),
                       "ua": (p.get("ua") or "")[:80], "duration": p.get("duration")} for p in rows]}


GET_ROUTES = {"overview": overview, "pings": pings}


def _body(b):
    out = {}
    if b.get("name"):
        out["name"] = str(b["name"])[:100]
    if "desc" in b:
        out["desc"] = str(b.get("desc") or "")[:500]
    if "tags" in b:
        out["tags"] = " ".join(str(b.get("tags") or "").replace(",", " ").split())[:200]
    if b.get("schedule"):
        out["schedule"], out["tz"] = str(b["schedule"]).strip(), b.get("tz") or _NS.data["org"].get("timezone") or "UTC"
    elif b.get("every_h"):
        try:
            out["timeout"] = int(float(b["every_h"]) * 3600)
        except ValueError:
            raise ConsoleError("“Every” must be a number of hours.")
    if b.get("grace_h"):
        try:
            out["grace"] = max(60, int(float(b["grace_h"]) * 3600))
        except ValueError:
            raise ConsoleError("Grace must be a number of hours.")
    return out


def create(ctx, b):
    body = {**_body(b), "unique": ["name"]}
    if not body.get("name"):
        raise ConsoleError("Give the job a name.")
    c = _api("POST", "checks/", body)
    ctx.audit("jobs.create", body["name"])
    cache.clear()
    return {"ok": True, "message": f"Created. Add this to the end of the job so it checks in: {c.get('ping_url')}"}


def edit(ctx, b):
    cid = need(b, "id")[0]
    _api("POST", f"checks/{urllib.parse.quote(cid)}", _body(b))
    ctx.audit("jobs.edit", cid)
    cache.clear()
    return {"ok": True}


def pause(ctx, b):
    cid = need(b, "id")[0]
    _api("POST", f"checks/{urllib.parse.quote(cid)}/pause")
    ctx.audit("jobs.pause", cid)
    cache.clear()
    return {"ok": True}


def resume(ctx, b):
    cid = need(b, "id")[0]
    _api("POST", f"checks/{urllib.parse.quote(cid)}/resume")
    ctx.audit("jobs.resume", cid)
    cache.clear()
    return {"ok": True}


def mark_ok(ctx, b):
    """Record a successful run by hand (e.g. after running a backup manually)."""
    cid = need(b, "id")[0]
    e = _cfg()
    urllib.request.urlopen(urllib.request.Request(e.get("HC_URL", "http://127.0.0.1:8312") + f"/ping/{urllib.parse.quote(cid)}",
                                                  data=f"marked OK by {ctx.actor} in the dashboard".encode(), method="POST"), timeout=15).read()
    ctx.audit("jobs.mark_ok", cid)
    cache.clear()
    return {"ok": True}


def delete(ctx, b):
    cid = need(b, "id")[0]
    _api("DELETE", f"checks/{urllib.parse.quote(cid)}")
    ctx.audit("jobs.delete", cid)
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"create": create, "edit": edit, "pause": pause, "resume": resume, "mark_ok": mark_ok, "delete": delete,
               "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
