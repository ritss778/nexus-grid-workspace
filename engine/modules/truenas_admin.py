# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""TrueNAS console (REST API v2.0, with the API key from nexus-setup):
pools & scrubs, datasets, snapshots, disks & temperatures, SMB shares, users (local + AD), Cloud Sync to OneDrive, alerts.
Actions: run a cloud sync now, take / delete a snapshot, start a scrub, enable / disable an SMB share. No pool or disk changes."""
import json, re, ssl, urllib.error, urllib.parse, urllib.request
from consoles import ConsoleError, Cache, env_file, need, S as _NS

cache = Cache(30)
SNAP_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,80}$")


def _api(method, path, body=None, timeout=20):
    e = env_file("truenas-api.env")
    if not e.get("TRUENAS_KEY"):
        raise ConsoleError("TrueNAS API key not available to the portal.", 503)
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE   # TrueNAS default self-signed cert
    req = urllib.request.Request(e["TRUENAS_URL"] + "/api/v2.0/" + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + e["TRUENAS_KEY"], "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as er:
        msg = er.read().decode("utf-8", "replace")[:300]
        raise ConsoleError(f"TrueNAS said {er.code}: {msg}", 502)
    except (urllib.error.URLError, OSError) as er:
        raise ConsoleError(f"TrueNAS unreachable: {er}", 503)


def _t(v):
    return (v or {}).get("$date") / 1000 if isinstance(v, dict) and v.get("$date") else None


def _p(prop):
    return (prop or {}).get("parsed") if isinstance(prop, dict) else prop


def overview(q=None):
    def load():
        info = _api("GET", "system/info")
        pools = _api("GET", "pool")
        ds = _api("GET", "pool/dataset?extra.flat=true")
        disks = _api("GET", "disk")
        temps = _api("POST", "disk/temperatures", {}) or {}
        shares = _api("GET", "sharing/smb")
        cs = _api("GET", "cloudsync")
        alerts = _api("GET", "alert/list")
        snaps = sorted(_api("GET", "pool/snapshot?limit=1000&extra.properties=used,creation") or [],
                       key=lambda s: -int(((s.get("properties") or {}).get("creation") or {}).get("rawvalue") or 0))
        scrubs = _api("GET", "pool/scrub")
        users = _api("GET", "user?builtin=false&local=true") or []
        dsv = _api("GET", "directoryservices/status") or {}
        disk_pool = {}
        for p in pools:
            for v in p.get("topology", {}).get("data", []):
                for c in v.get("children", []) or [v]:
                    if c.get("disk"):
                        disk_pool[c["disk"]] = (p["name"], v.get("type"), c.get("status"))
        snap_count = {}
        for s in snaps:
            snap_count[s.get("dataset")] = snap_count.get(s.get("dataset"), 0) + 1
        return {
            "system": {"version": info.get("version"), "hostname": info.get("hostname"), "uptime": info.get("uptime_seconds"),
                       "memory": info.get("physmem"), "cores": info.get("cores"), "model": info.get("model"), "loadavg": info.get("loadavg")},
            "pools": [{"id": p["id"], "name": p["name"], "status": p["status"], "healthy": p["healthy"], "size": p.get("size"), "allocated": p.get("allocated"),
                       "free": p.get("free"), "fragmentation": p.get("fragmentation"),
                       "layout": " + ".join(f"{v['type'].lower()} ({len(v.get('children') or [1])} disks)" for v in p.get("topology", {}).get("data", [])),
                       "scan": {"function": (p.get("scan") or {}).get("function"), "state": (p.get("scan") or {}).get("state"),
                                "end": _t((p.get("scan") or {}).get("end_time")), "errors": (p.get("scan") or {}).get("errors"),
                                "pct": (p.get("scan") or {}).get("percentage")},
                       "scrub_schedule": next((s["schedule"] for s in scrubs if s.get("pool") == p["id"]), None)} for p in pools],
            "datasets": sorted([{"id": d["id"], "name": d["name"], "used": _p(d.get("used")), "available": _p(d.get("available")),
                                 "quota": _p(d.get("quota")), "compression": _p(d.get("compression")), "ratio": _p(d.get("compressratio")),
                                 "encrypted": d.get("encrypted"), "snapshots": snap_count.get(d["name"], 0), "type": d.get("type")}
                                for d in ds if not d["name"].split("/")[-1].startswith(".") and "/ix-" not in d["name"] + "/"], key=lambda x: x["name"]),
            "disks": [{"name": d["name"], "model": d.get("model"), "serial": d.get("serial"), "size": d.get("size"), "type": d.get("type"),
                       "temp": temps.get(d["name"]), "pool": (disk_pool.get(d["name"]) or (None,))[0], "vdev": (disk_pool.get(d["name"]) or (None, None))[1],
                       "status": (disk_pool.get(d["name"]) or (None, None, None))[2]} for d in disks],
            "shares": [{"id": s["id"], "name": s["name"], "path": s["path"], "enabled": s.get("enabled"), "comment": s.get("comment"),
                        "readonly": s.get("ro"), "purpose": s.get("purpose")} for s in shares],
            "cloudsync": [{"id": c["id"], "description": c["description"], "path": c["path"], "folder": (c.get("attributes") or {}).get("folder"),
                           "direction": c["direction"], "mode": c["transfer_mode"], "enabled": c["enabled"],
                           "provider": (c.get("credentials") or {}).get("name"), "schedule": c.get("schedule"),
                           "state": (c.get("job") or {}).get("state"), "started": _t((c.get("job") or {}).get("time_started")),
                           "finished": _t((c.get("job") or {}).get("time_finished")),
                           "progress": ((c.get("job") or {}).get("progress") or {}).get("percent"),
                           "detail": ((c.get("job") or {}).get("progress") or {}).get("description"),
                           "error": (c.get("job") or {}).get("error")} for c in cs],
            "alerts": [{"uuid": a.get("uuid"), "level": a.get("level"), "text": a.get("formatted") or a.get("text"), "when": _t(a.get("datetime")), "dismissed": a.get("dismissed"), "klass": a.get("klass")}
                       for a in alerts if not a.get("dismissed")],
            "snapshots": [{"id": s["id"], "dataset": s.get("dataset"), "name": s.get("snapshot_name") or s["id"].split("@", 1)[-1],
                           "created": int(((s.get("properties") or {}).get("creation") or {}).get("rawvalue") or 0) or None,
                           "used": _p((s.get("properties") or {}).get("used"))} for s in snaps[:200]],
            "users": [{"username": u["username"], "full_name": u.get("full_name"), "smb": u.get("smb"), "locked": u.get("locked"),
                       "admin": 544 in [g for g in (u.get("groups") or [])] or u["username"] == "truenas_admin"} for u in users],
            "directory": {"type": dsv.get("type"), "status": dsv.get("status")},
        }
    o = cache.get("nas", load)
    try:
        av = antivirus()
        o["antivirus"] = {"state": (av["app"] or {}).get("state", "MISSING"), **{k: av["counts"][k] for k in ("detections_30d", "suspicious_30d")}}
    except ConsoleError:
        o["antivirus"] = {"state": "UNKNOWN", "detections_30d": 0, "suspicious_30d": 0}
    pool_used = sum(p["allocated"] or 0 for p in o["pools"]); pool_size = sum(p["size"] or 0 for p in o["pools"])
    o["counts"] = {"pools_ok": sum(1 for p in o["pools"] if p["healthy"]), "pools": len(o["pools"]), "used": pool_used, "size": pool_size,
                   "alerts": sum(1 for a in o["alerts"] if a["level"] not in ("INFO", "NOTICE")), "syncs_failed": sum(1 for c in o["cloudsync"] if c["state"] == "FAILED"),
                   "snapshots": len(o["snapshots"]), "hottest": max([d["temp"] or 0 for d in o["disks"]] or [0])}
    return o


def directory(q=None):
    """Active Directory link of the NAS: status and settings (never the credential's secret)."""
    st = _api("GET", "directoryservices/status") or {}
    cfg = _api("GET", "directoryservices") or {}
    cred = cfg.get("credential") or {}
    c = cfg.get("configuration") or {}
    return {"type": st.get("type"), "status": st.get("status"), "message": st.get("status_msg"), "enabled": cfg.get("enable"),
            "domain": c.get("domain"), "hostname": c.get("hostname"), "site": c.get("site"), "realm": cfg.get("kerberos_realm"),
            "credential_type": cred.get("credential_type"), "principal": cred.get("principal") or cred.get("username"),
            "account_cache": cfg.get("enable_account_cache"), "dns_updates": cfg.get("enable_dns_updates"), "timeout": cfg.get("timeout")}


# ---------------------------------------------------------------- antivirus (ClamAV app on the NAS, see tools/truenas/)
# The scans are TrueNAS cron jobs (hourly = new/changed files, nightly = all) that log to syslog -> Loki on this host:
#   clamav-scan "<file>: <virus> FOUND" + scanner errors, clamav-alert ransomware-like names / mass changes, clamav-status one line per run.
LOKI = _NS.url("logs", "LOKI_URL", "http://127.0.0.1:3100") + "/loki/api/v1/query_range?"
AV_FULL_JOB = "ClamAV: nightly full scan"
_FOUND = re.compile(r"^(?:/scandir|/scan)(?P<file>/.*): (?P<threat>\S+) FOUND$")
_STATUS = re.compile(r"mode=(?P<mode>\w+) files=(?P<files>\d+) engine=(?P<engine>.*)$")


def _loki(app, days, limit=500):
    import time
    now = time.time()
    q = {"query": '{app="%s"}' % app, "limit": limit, "direction": "backward",
         "start": str(int((now - days * 86400) * 1e9)), "end": str(int(now * 1e9))}
    try:
        with urllib.request.urlopen(LOKI + urllib.parse.urlencode(q), timeout=15) as r:
            res = json.loads(r.read())["data"]["result"]
    except (OSError, ValueError, KeyError):
        return []
    out = []
    for st in res:
        for ts, line in st["values"]:
            try:
                line = json.loads(line).get("message") or line
            except (ValueError, AttributeError):
                pass
            out.append((int(ts) / 1e9, str(line).strip()))
    return sorted(out, reverse=True)


def antivirus(q=None):
    def load():
        app = next((a for a in (_api("GET", "app") or []) if a.get("name") == "clamav"), None)
        d = {"app": {"state": app.get("state"), "version": app.get("version"),
                     "image": ((app.get("active_workloads") or {}).get("images") or [""])[0]} if app else None,
             "engine": "", "signatures": None, "last_hourly": None, "last_full": None, "detections": [], "suspicious": [], "errors": []}
        for t, l in _loki("clamav-status", 3):
            m = _STATUS.search(l)
            if not m:
                continue
            if not d["engine"]:
                d["engine"] = m["engine"].strip()
                try:   # "ClamAV 1.5.5/28213/Wed Dec 16 06:28:45 2026"
                    import calendar, time as _t
                    d["signatures"] = calendar.timegm(_t.strptime(d["engine"].split("/", 2)[2].strip(), "%a %b %d %H:%M:%S %Y"))
                except (IndexError, ValueError):
                    pass
            k = "last_full" if m["mode"] == "full" else "last_hourly"
            if not d[k]:
                d[k] = {"time": t, "files": int(m["files"])}
        for t, l in _loki("clamav-scan", 30):
            m = _FOUND.match(l)
            if m and m["threat"] != "Eicar-Test-Signature" and "/_antivirus_test/" not in m["file"]:
                d["detections"].append({"id": f"{t:.3f}", "time": t, "file": m["file"], "threat": m["threat"], "action": "Quarantined"})
            elif not m and t > __import__("time").time() - 86400:
                d["errors"].append({"id": f"{t:.3f}", "time": t, "text": l[:300]})
        for t, l in _loki("clamav-alert", 30):
            if "/_antivirus_test/" in l:   # our own detection tests
                continue
            kind = "MASS-CHANGE" if l.startswith("MASS-CHANGE") else "SUSPICIOUS"
            d["suspicious"].append({"id": f"{t:.3f}", "time": t, "kind": kind, "text": l.replace("SUSPICIOUS ", "").replace("MASS-CHANGE ", "")[:300]})
        d["counts"] = {"detections_30d": len(d["detections"]), "suspicious_30d": len(d["suspicious"]), "errors_24h": len(d["errors"])}
        return d
    return cache.get("av", load)


def antivirus_scan(ctx, body):
    job = next((c for c in (_api("GET", "cronjob") or []) if str(c.get("description", "")).startswith(AV_FULL_JOB)), None)
    if not job:
        raise ConsoleError("The nightly antivirus scan job is missing on the NAS.", 404)
    _api("POST", "cronjob/run", {"id": job["id"], "skip_disabled": False})
    ctx.audit("truenas.antivirus_scan", "all user folders")
    cache.clear()
    return {"ok": True, "message": "Full scan started. It takes a while; results appear under Threats."}


GET_ROUTES = {"overview": overview, "directory": directory, "antivirus": antivirus}


def directory_credential(ctx, body):
    """Re-authenticate the NAS to the domain with a domain admin's name and password (e.g. after the Administrator password
    changed). TrueNAS uses them to re-join and then goes back to its own machine account. The password is not stored here."""
    user, pw = need(body, "username", "password")
    if not re.fullmatch(r"[A-Za-z0-9._$-]{1,64}", user):
        raise ConsoleError("Enter a plain user name, e.g. Administrator.")
    cfg = _api("GET", "directoryservices") or {}
    upd = {"service_type": "ACTIVEDIRECTORY", "enable": True, "credential": {"credential_type": "KERBEROS_USER", "username": user, "password": pw},
           "configuration": cfg.get("configuration")}
    job = _api("PUT", "directoryservices", upd, timeout=60)
    ctx.audit("truenas.directory_credential", user)
    cache.clear()
    return {"ok": True, "job": job}


def directory_refresh(ctx, body):
    job = _api("GET", "directoryservices/cache_refresh")
    ctx.audit("truenas.directory_cache_refresh", "nas")
    return {"ok": True, "job": job}


def dismiss_alert(ctx, body):
    uid = need(body, "uuid")[0]
    _api("POST", "alert/dismiss", uid)
    ctx.audit("truenas.alert_dismiss", uid)
    cache.clear()
    return {"ok": True}


def _ds_names():
    return {d["name"] for d in overview()["datasets"]}


def sync_now(ctx, body):
    cid = int(need(body, "id")[0])
    c = next((x for x in overview()["cloudsync"] if x["id"] == cid), None)
    if not c:
        raise ConsoleError("Unknown cloud sync task.", 404)
    job = _api("POST", f"cloudsync/id/{cid}/sync", {})
    ctx.audit("truenas.cloudsync_run", c["description"], job=job)
    cache.clear()
    return {"ok": True, "job": job}


def snapshot_create(ctx, body):
    ds, name = need(body, "dataset", "name")
    if ds not in _ds_names():
        raise ConsoleError("Unknown dataset.", 404)
    if not SNAP_RE.match(name):
        raise ConsoleError("Snapshot names may use letters, digits, . _ : - (max 80).")
    r = _api("POST", "pool/snapshot", {"dataset": ds, "name": name, "recursive": bool(body.get("recursive"))})
    ctx.audit("truenas.snapshot_create", f"{ds}@{name}")
    cache.clear()
    return {"ok": True, "id": (r or {}).get("id")}


def snapshot_delete(ctx, body):
    sid, = need(body, "id")
    if "@" not in sid or sid.split("@", 1)[0] not in _ds_names() and not any(sid.split("@")[0].startswith(n + "/") for n in _ds_names()):
        raise ConsoleError("Unknown snapshot.", 404)
    _api("DELETE", "pool/snapshot/id/" + urllib.parse.quote(sid, safe=""))
    ctx.audit("truenas.snapshot_delete", sid)
    cache.clear()
    return {"ok": True}


def scrub(ctx, body):
    pool, = need(body, "pool")
    if pool not in {p["name"] for p in overview()["pools"]}:
        raise ConsoleError("Unknown pool.", 404)
    job = _api("POST", "pool/scrub/run", {"name": pool, "threshold": 0})
    ctx.audit("truenas.scrub", pool)
    cache.clear()
    return {"ok": True, "job": job}


def share_toggle(ctx, body):
    sid = int(need(body, "id")[0])
    s = next((x for x in overview()["shares"] if x["id"] == sid), None)
    if not s:
        raise ConsoleError("Unknown share.", 404)
    en = bool(body.get("enabled"))
    _api("PUT", f"sharing/smb/id/{sid}", {"enabled": en})
    ctx.audit("truenas.share_" + ("enable" if en else "disable"), s["name"])
    cache.clear()
    return {"ok": True}


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"sync": sync_now, "snapshot_create": snapshot_create, "snapshot_delete": snapshot_delete, "scrub": scrub,
               "share": share_toggle, "refresh": refresh, "directory/credential": directory_credential, "directory/refresh": directory_refresh,
               "alert/dismiss": dismiss_alert, "antivirus/scan": antivirus_scan}
