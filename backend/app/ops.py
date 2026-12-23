"""War room (the 13 sites on a globe) and wallboard (full-screen panels for a TV). Read only.

Numbers of a site come from the people who work there: AD says division and country, and a computer or VPN device counts for the site of
the person it belongs to. Whatever cannot be tied to a person is reported as "not placed", never guessed. A site without anybody on
record says "no data" (None), which is not the same as 0.

Everything is counted only over the divisions the viewer may see. The wallboard shows no names of people."""
import re
from collections import defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import authz, divs, live, teams
from .auth import current
from .db import get_db
from .models import User

router = APIRouter(prefix="/api/ops")
TZ = teams.tz()
# A site (Settings, "sites") may say which division it belongs to ("division"; empty = the whole group), which folders under a division
# work there ("folders": ["sales / london"]) and whether it is the head office ("main").
ERP = teams.LiveMap(lambda: {e["host"]: (k, e.get("name", "ERP"), e.get("probe", "")) for k, e in teams.division_opt("erp").items() if e.get("host")})


def _sites_info(db):
    """(main site key, {site key: division}, {(division, folder): site key})"""
    lst = live._sites(db)
    main = next((s["key"] for s in lst if s.get("main")), lst[0]["key"] if lst else "")
    folders = {}
    for s in lst:
        for f in s.get("folders") or []:
            a, _, b = str(f).lower().partition("/")
            folders[(a.strip(), b.strip())] = s["key"]
    return main, {s["key"]: s.get("division") or "" for s in lst}, folders


def _may(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in ("admin", "siteadmin", "viewer") or bool(teams.owner_of(p.groups))):
        raise HTTPException(403, "This is for IT and the owners.")
    return p


def _home(u: User, info) -> str:
    """The site a person works at, "" when the directory doesn't say. People without a division belong to the head office."""
    main, _, folders = info
    parts = [x.strip().lower() for x in (u.ou_path or "").split(" / ")]
    if not u.division:
        return main
    return next((folders[(u.division, c)] for c in parts if (u.division, c) in folders), "")


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")


def _devices(users):
    """{username: [{kind, online, vpn, seen}]} for devices that belong to exactly one known person, and how many could not be placed."""
    from . import devices as D
    d, errs = D._load()
    by_dev = D._index(d)[1]
    names = {u.username.lower(): u for u in users}
    slugs = defaultdict(set)
    for u in users:
        if len(_slug(u.display_name)) >= 6:
            slugs[_slug(u.display_name)].add(u.username.lower())
    out, lost = defaultdict(list), 0
    for w in d["win"]:
        m = w.get("mesh") or {}
        who = {str((by_dev.get(("windows", str(w["key"]))) or {}).get("assigned_user") or "").lower()} & set(names) or {str(x).split("\\")[-1].lower() for x in m.get("users") or []} & set(names)
        if len(who) == 1:
            out[next(iter(who))].append({"vpn": False, "online": bool(w.get("online")), "seen": None})
        else:
            lost += 1
    for n in d["vpn"]:
        if n.get("kind") in ("router", "server") or n.get("routes_approved"):
            continue
        s = _slug(n.get("name"))
        who = {next(iter(v)) for k, v in slugs.items() if len(v) == 1 and (s == k or s.startswith(k + "-"))}
        if len(who) == 1:
            out[next(iter(who))].append({"vpn": True, "online": bool(n.get("online")), "seen": n.get("seen")})
        else:
            lost += 1
    return out, lost, bool(errs)


@router.get("/war-room")
def war_room(p=Depends(_may), db: DB = Depends(get_db)):
    from . import attendance, workflows as wf
    scope = divs.scope(p)
    everyone = db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True))).all()
    mine = [u for u in everyone if not authz.SERVICE_ACCOUNT.search(u.username) and (scope is None or (u.division or "") in scope)]
    dev, lost, partial = live.cached(("ops-dev",), 60, lambda: _devices(everyone))
    info = _sites_info(db)
    main = info[0]
    at = defaultdict(list)
    for u in mine:
        at[_home(u, info)].append(u)
    today = datetime.now(TZ).date()
    seen = set(attendance.viewable(db, p, "all"))
    here = [u.username.lower() for u in at.get(main, []) if u.username.lower() in seen]
    cx = wf._Ctx(db, p)
    reqs = [r for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.status == "open").limit(2000)) if wf.can_view(db, p, r, cx)]
    sites = []
    for s in live._sites(db):
        d = info[1].get(s["key"], "")
        ok = scope is None or not d or d in scope
        x = {k: s.get(k) for k in ("key", "name", "country", "tz", "lat", "lon", "hours", "days", "kind", "company", "approx")} | {"division": d, "visible": ok, "stats": None}
        us = at.get(s["key"], []) if ok else []
        if us:
            mydev = [y for u in us for y in dev.get(u.username.lower(), [])]
            vpn, pcs, names = [y for y in mydev if y["vpn"]], [y for y in mydev if not y["vpn"]], {u.username.lower() for u in us}
            x["stats"] = {"people": len(us), "pcs": len(pcs), "pcs_online": sum(y["online"] for y in pcs), "vpn": len(vpn), "vpn_online": sum(y["online"] for y in vpn),
                          "last_seen": max((y["seen"] for y in vpn if y["seen"]), default=None), "requests": sum(1 for r in reqs if r.requester in names), "attendance": None}
            if s["key"] == main and here:                  # the only site with a face terminal
                a = attendance.summary(attendance.rows(db, today, today, set(here)) or [])
                x["stats"]["attendance"] = {"in": a["present"], "late": a["late"], "expected": a["expected"], "leave": a["leave"]}
        if ok and s["key"] == main:
            x["cameras"] = authz.can(p, "feature:cctv")
        sites.append(x)
    arcs = [{"from": main, "to": s["key"], "online": s["stats"]["vpn_online"], "total": s["stats"]["vpn"]} for s in sites if s["key"] != main and s["stats"] and s["stats"]["vpn"]]
    return {"sites": sites, "arcs": arcs, "not_placed": {"devices": lost if scope is None else None, "people": len(at.get("", []))}, "partial": partial, "at": datetime.now(TZ).isoformat()}


# ------------------------------------------------------------------ wallboard
def _by(q, label):
    r = live.prom(q)
    return None if r is None else {x["metric"].get(label, ""): float(x["value"][1]) for x in r}


def _pct(a, b, k):
    return round(100 * a[k] / b[k], 1) if a and b and a.get(k) is not None and b.get(k) else None


@router.get("/wallboard")
def wallboard(p=Depends(_may), db: DB = Depends(get_db)):
    """Panels for the TV. A missing value is null and shows as "no data"."""
    scope = divs.scope(p)
    it = p.superadmin or p.role in ("admin", "siteadmin", "viewer")
    free, total = _by("windows_memory_physical_free_bytes", "host"), _by("windows_memory_physical_total_bytes", "host")
    cf, cs = _by('windows_logical_disk_free_bytes{volume="C:"}', "host"), _by('windows_logical_disk_size_bytes{volume="C:"}', "host")
    svc, bk, cloud = _by("probe_success{service!=''}", "service"), _by("app_erp_backup_age_seconds", "site"), _by("app_nas_cloudsync_failed", "site")
    erp = []
    for host, (d, name, probe) in ERP.items():
        if scope is None or d in scope:
            m, c = _pct(free, total, host), _pct(cf, cs, host)
            erp.append({"key": d, "name": name, "up": None if not svc or probe not in svc else svc[probe] == 1, "memory": None if m is None else round(100 - m, 1), "disk": None if c is None else round(100 - c, 1),
                        "backup_hours": round(bk[d] / 3600, 1) if bk and d in bk else None, "cloud_ok": None if not cloud or d not in cloud else cloud[d] == 0})
    seen, clocks = set(), []
    for x in live._sites(db):                               # one clock per time zone, the head office first
        if x.get("tz") and x["tz"] not in seen:
            seen.add(x["tz"])
            clocks.append({"label": x.get("name", ""), "tz": x["tz"], "main": bool(x.get("main"))})
    clocks.sort(key=lambda c: not c["main"])
    out = {"at": datetime.now(TZ).isoformat(), "clocks": clocks[:6], "erp": erp, "server": None, "storage": None, "services": None, "alerts": None, "internet": None, "security": None, "requests": None}
    if it:
        used, size = _by("pve_storage_used_bytes", "storage"), _by("pve_storage_size_bytes", "storage")
        stores = [{"name": k, "used": _pct(used, size, k), "free_tb": round((size[k] - used[k]) / 1e12, 2)} for k in sorted(size or {}) if used and k in used and size[k]]
        nas = _by("app_nas_pool_used_pct", "pool")
        stores += [{"name": k.replace("_", " "), "used": round(v, 1), "free_tb": None} for k, v in (nas or {}).items()]
        down, up = live.one(live.STATS["wan"][1]), live.one(live.STATS["wan"][2])
        out.update(server={"cpu": live.one(live.STATS["cpu"][1]), "memory": live.one(live.STATS["mem"][1]), "spark": [v for _, v in live.series(live.STATS["cpu"][1], 3600, 120)]},
                   storage=stores or None, services=None if not svc else {"up": sum(v == 1 for v in svc.values()), "total": len(svc), "down": sorted(k for k, v in svc.items() if v != 1)[:8]},
                   internet=None if down is None and up is None else {"down": down, "up": up, "spark": [v for _, v in live.series(live.STATS["wan"][1], 3600, 120)]},
                   security={"blocked": live.one("opnsense_crowdsec_decisions"), "attacks_24h": live.one("opnsense_crowdsec_alerts_24h")})
        a = live.alerts_data()
        cats = defaultdict(int)
        for i in a.get("items") or []:                       # kinds and numbers only: a title can hold a person's computer name
            cats[(a.get("cats") or {}).get(i.get("cat"), "Other")] += 1
        out["alerts"] = {"critical": (a.get("counts") or {}).get("critical", 0), "warning": (a.get("counts") or {}).get("warning", 0), "kinds": sorted(({"name": k, "count": v} for k, v in cats.items()), key=lambda x: -x["count"])[:6]}
    from . import workflows as wf
    q = select(func.count()).select_from(wf.WfRequest).where(wf.WfRequest.status == "open")
    out["requests"] = {"open": db.scalar(q if scope is None else q.where(wf.WfRequest.division.in_(sorted(scope)))) or 0}
    return out
