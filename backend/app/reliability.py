"""Reliability & backups — one page that answers "are we safe?" for IT and the owners.

Everything comes from Prometheus (already collected): service uptime over 7 / 30 days from the blackbox probes, TLS certificate
expiry, every backup source (Proxmox vzdump per guest + which guests have no job, ERP SQL backups, NAS → OneDrive cloud sync,
NAS snapshots, the dashboard's own nightly backup) and storage capacity incl. thin-pool overcommit. Read-only."""
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException

from nexus_settings import S
from . import authz, config
from .auth import current

router = APIRouter(prefix="/api")
_http = httpx.Client(timeout=20)
_cache = {"t": 0, "d": None}


def _q(expr):
    r = _http.get(config.PROMETHEUS + "/api/v1/query", params={"query": expr}).json()
    return r.get("data", {}).get("result", []) if r.get("status") == "success" else []


def _v(row):
    try:
        return float(row["value"][1])
    except (KeyError, ValueError, TypeError):
        return None


def _build():
    now = time.time()
    # ---------------- uptime (blackbox probes)
    def avg(rng):
        return {(r["metric"].get("service") or r["metric"].get("device") or r["metric"].get("instance")): _v(r)
                for r in _q(f"avg_over_time(probe_success[{rng}])")}
    up7, up30, upnow = avg("7d"), avg("30d"), {(r["metric"].get("service") or r["metric"].get("device") or r["metric"].get("instance")): (_v(r), r["metric"]) for r in _q("probe_success")}
    services = []
    for name, (v, m) in upnow.items():
        a30 = up30.get(name)
        services.append({"name": name, "up": v == 1, "kind": m.get("kind") or m.get("job", "").replace("probe_", ""),
                         "d7": round(100 * up7[name], 3) if up7.get(name) is not None else None, "d30": round(100 * a30, 3) if a30 is not None else None,
                         "down_min_30d": round((1 - a30) * 30 * 1440) if a30 is not None else None})
    services.sort(key=lambda s: (s["up"], s["d30"] if s["d30"] is not None else 101))
    # ---------------- certificates
    certs = sorted(({"name": r["metric"].get("service") or r["metric"].get("instance"), "days": round((_v(r) - now) / 86400, 1),
                     "expires": time.strftime("%Y-%m-%d", time.gmtime(_v(r)))} for r in _q("probe_ssl_earliest_cert_expiry") if _v(r)), key=lambda c: c["days"])
    # ---------------- backups
    sched = {r["metric"]["vmid"]: (r["metric"].get("name"), _v(r)) for r in _q("pve_backup_scheduled")}
    last_ok = {r["metric"]["vmid"]: _v(r) for r in _q("pve_backup_last_success_timestamp")}
    failed = {r["metric"]["vmid"]: _v(r) for r in _q("pve_backup_last_failed")}
    status = {r["metric"]["vmid"]: r["metric"] for r in _q("nexus_pve_guest_in_backup")}
    guests = []
    for vmid, (name, s) in sorted(sched.items(), key=lambda kv: int(kv[0])):
        st = status.get(vmid, {})
        t = last_ok.get(vmid)
        guests.append({"vmid": vmid, "name": name, "kind": st.get("kind", ""), "running": st.get("status", "running") == "running", "scheduled": s == 1,
                       "last_ok": t, "age_h": round((now - t) / 3600, 1) if t else None, "failed": failed.get(vmid) == 1})
    erp = [{"site": r["metric"].get("site"), "age_h": round(_v(r) / 3600, 1)} for r in _q("app_erp_backup_age_seconds")]
    erp_full = {r["metric"].get("site"): round(_v(r) / 3600, 1) for r in _q("app_erp_backup_full_age_seconds")}
    for e in erp:
        e["full_age_h"] = erp_full.get(e["site"])
    cloud = [{"task": r["metric"].get("task"), "ok": _v(r) == 1} for r in _q("app_nas_cloudsync_ok")]
    cage = {r["metric"].get("task"): _v(r) for r in _q("app_nas_cloudsync_age_seconds")}
    clast = {r["metric"].get("task"): _v(r) for r in _q("app_nas_cloudsync_last_success_age_seconds")}
    crun = {r["metric"].get("task"): _v(r) == 1 for r in _q("app_nas_cloudsync_running")}
    cprog = {r["metric"].get("task"): _v(r) for r in _q("app_nas_cloudsync_progress_pct")}
    civ = {r["metric"].get("task"): _v(r) for r in _q("app_nas_cloudsync_interval_seconds")}
    unsynced = {r["metric"].get("task"): _v(r) for r in _q("app_nas_cloudsync_unsynced_bytes")}
    for c in cloud:
        c["age_h"] = round(cage[c["task"]] / 3600, 1) if cage.get(c["task"]) is not None else None
        c["unsynced_bytes"] = unsynced.get(c["task"])
        c["running"] = crun.get(c["task"], False)
        c["progress"] = round(cprog[c["task"]]) if c["running"] and cprog.get(c["task"]) is not None else None
        c["last_ok_h"] = round(clast[c["task"]] / 3600, 1) if clast.get(c["task"]) is not None else None
        c["interval_h"] = round(civ[c["task"]] / 3600, 1) if civ.get(c["task"]) else None
    snaps = _v((_q("app_nas_snapshots") or [{}])[0]) if _q("app_nas_snapshots") else None
    gb = {k: _v((_q(f"nexus_backup_{k}") or [{}])[0]) if _q(f"nexus_backup_{k}") else None for k in ("success", "last_success_timestamp_seconds", "bytes", "disk_free_bytes")}
    # ---------------- capacity
    storage = []
    for r in _q("nexus_pve_storage_used_ratio"):
        n = r["metric"].get("storage")
        oc = _q(f'nexus_pve_storage_overcommit_ratio{{storage="{n}"}}')
        storage.append({"name": n, "type": r["metric"].get("type"), "used_pct": round(100 * _v(r), 1), "overcommit": _v(oc[0]) if oc else None, "source": "Proxmox"})
    for r in _q("app_nas_pool_used_pct"):
        storage.append({"name": "NAS pool " + (r["metric"].get("pool") or ""), "type": "zfs", "used_pct": round(_v(r), 1), "overcommit": None, "source": "TrueNAS"})
    bd = _q('100 * (1 - node_filesystem_avail_bytes{mountpoint="/debian-disk/data"} / node_filesystem_size_bytes{mountpoint="/debian-disk/data"})')
    if bd:
        storage.append({"name": "Dashboard backup disk", "type": "disk", "used_pct": round(_v(bd[0]), 1), "overcommit": None, "source": "This server"})
    odq, odu = _q("app_onedrive_quota_bytes"), _q("sum(app_nas_cloudsync_remote_bytes)")
    if odq and odu and _v(odq[0]):
        storage.append({"name": "OneDrive (SQL backups)", "type": "cloud", "used_pct": round(100 * _v(odu[0]) / _v(odq[0]), 1), "overcommit": None, "source": "OneDrive 1 TB",
                        "used_gb": round(_v(odu[0]) / 1024 ** 3), "size_gb": round(_v(odq[0]) / 1024 ** 3)})
    storage.sort(key=lambda s: -s["used_pct"])
    # ---------------- score & headline risks
    risks = []
    nob = [g for g in guests if not g["scheduled"] and g["running"]]
    if nob:
        risks.append(("crit", f"{len(nob)} running machine(s) have no backup", ", ".join(g["name"] for g in nob), "backups"))
    for g in guests:
        if g["failed"]:
            risks.append(("crit", f"Last backup of {g['name']} failed", "Proxmox vzdump", "backups"))
        elif g["scheduled"] and g["age_h"] and g["age_h"] > 30:
            risks.append(("warn", f"{g['name']}: last good backup {g['age_h']:.0f} h ago", "expected nightly", "backups"))
    for s in storage:
        if s["used_pct"] > 90:
            risks.append(("crit", f"{s['name']} is {s['used_pct']}% full", s["source"], "capacity"))
        elif s["used_pct"] > 85 and s["type"] != "cloud":
            risks.append(("warn", f"{s['name']} is {s['used_pct']}% full", f"{s['source']} · plan space before it reaches 90%", "capacity"))
        elif s["overcommit"] and s["overcommit"] > 1 and s["used_pct"] > 60:
            risks.append(("warn", f"{s['name']}: disks promised {s['overcommit']}× its size, {s['used_pct']}% used", "can fill up and freeze VMs", "capacity"))
    for s in storage:
        if s["type"] == "cloud" and 60 < s["used_pct"] <= 90:
            risks.append(("crit" if s["used_pct"] > 80 else "warn", f"{s['name']} at {s['used_pct']}% of 1 TB", "uploads fail when it is full", "capacity"))
    for c in certs:
        if c["days"] < 21:
            risks.append(("crit" if c["days"] < 7 else "warn", f"Certificate for {c['name']} expires in {c['days']:.0f} days", c["expires"], "certs"))
    for e in erp:          # same thresholds as the bell: copies land hourly; newest on the NAS > 3 h (warn) / > 8 h (critical); last full > 30 h
        if e["age_h"] and e["age_h"] > 3:
            risks.append(("crit" if e["age_h"] > 8 else "warn", f"ERP SQL backup ({e['site']}) on the NAS is {e['age_h']:.0f} h old", "copies normally land every hour", "backups"))
        if e.get("full_age_h") and e["full_age_h"] > 30:
            risks.append(("warn", f"Last full ERP SQL backup ({e['site']}) is {e['full_age_h']:.0f} h old", "expected daily", "backups"))
    files = {r["metric"].get("site"): _v(r) for r in _q("app_erp_backup_files")}
    for site in [d["key"] for d in S.structure.get("divisions", [])]:
        if not files.get(site):
            risks.append(("crit", f"No ERP SQL backups from {site.title()} on the NAS", "nothing in its SQL_Backups folder", "backups"))
    for c in cloud:
        if not c["ok"]:
            risks.append(("crit", f"Cloud copy failing: {c['task']}", "NAS → OneDrive", "backups"))
        elif c["last_ok_h"] is not None and c["last_ok_h"] > 8:
            risks.append(("warn", f"Last good OneDrive upload {c['last_ok_h']:.0f} h ago: {c['task']}", "runs hourly" + (" · uploading now" if c["running"] else ""), "backups"))
    if gb["success"] == 0:
        risks.append(("crit", "Dashboard backup failed last night", "/debian-disk/data/backups", "backups"))
    off = [r["metric"].get("device") or r["metric"].get("instance") for r in _q('max_over_time(probe_success{kind="printer"}[30m]) == 0')]
    if off:
        risks.append(("info", f"{len(off)} printer(s) offline", ", ".join(sorted(off)), "uptime"))
    down = [s for s in services if not s["up"]]
    score = max(0, 100 - 15 * sum(1 for r in risks if r[0] == "crit") - 5 * sum(1 for r in risks if r[0] == "warn") - 2 * len(down))
    covered = sum(1 for g in guests if g["scheduled"])
    return {"generated": int(now), "score": score, "risks": [{"sev": a, "title": b, "detail": c, "section": d} for a, b, c, d in risks],
            "services": services, "certs": certs, "storage": storage,
            "backups": {"guests": guests, "covered": covered, "total": len(guests), "erp": erp, "cloud": cloud, "nas_snapshots": snaps,
                        "dashboard": {"ok": gb["success"] == 1, "last": gb["last_success_timestamp_seconds"], "bytes": gb["bytes"], "free": gb["disk_free_bytes"]}},
            "summary": {"services": len(services), "down": len(down), "avg30": round(sum(s["d30"] for s in services if s["d30"] is not None) / max(1, sum(1 for s in services if s["d30"] is not None)), 3),
                        "certs_soon": sum(1 for c in certs if c["days"] < 30)}}


@router.get("/reliability")
def reliability(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in authz.STAFF_ROLES):
        raise HTTPException(403, "Reliability is for IT and the owners.")
    if not _cache["d"] or time.time() - _cache["t"] > 120:
        _cache.update(t=time.time(), d=_build())
    return _cache["d"]
