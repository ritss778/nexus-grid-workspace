"""Device 360 — one device across every service: Windows MDM (Fleet + MeshCentral), Android MDM (Headwind), VPN (Headscale),
inventory (Snipe-IT: record, history, maintenance), the IP scanner (MAC, vendor, first/last seen), its owner (People 360)
and tickets that mention it.

A device is known by an id that says where it was first found: w:<mdm key> (Windows), a:<number> (Android), v:<node id> (VPN),
s:<asset id> (inventory only). Links between services are made by serial number, host name, IP and MAC.
Each service answers on its own; one being down marks only its section unavailable. Staff roles only."""
import re, time
from concurrent.futures import ThreadPoolExecutor, wait

from datetime import datetime
import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from . import authz, config, teams
from .auth import current
from .db import get_db
from .models import User
from .people import _cached, _same_person

router = APIRouter(prefix="/api")
_http = httpx.Client(timeout=30)
_pool = ThreadPoolExecutor(16, thread_name_prefix="devices")


def _eng(area, route, params=None):
    r = _http.get(f"http://127.0.0.1:8201/{area}/{route}", params=params,
                  headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": "nexus-devices", "X-Nexus-IP": "127.0.0.1"})
    if r.status_code >= 400:
        try:
            msg = r.json().get("error")
        except ValueError:
            msg = None
        raise RuntimeError(msg or f"HTTP {r.status_code}")
    return r.json()


def _forget(key):
    """Read this source again next time (after a change made here)."""
    from . import people
    people._cache.pop(key, None)


def _host(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower().split(".")[0])


def _staff(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in ("admin", "viewer", "siteadmin")):
        raise HTTPException(403, "Devices are for IT staff and owners.")
    return p


def _load():
    """Everything, fetched in parallel and cached briefly; each service may be missing."""
    jobs = {"win": lambda: _cached("mdm", 90, lambda: _eng("mdm", "devices")["devices"]),
            "and": lambda: _cached("android", 90, lambda: _eng("android", "devices")["devices"]),
            "vpn": lambda: _cached("vpn", 90, lambda: _eng("vpn", "nodes")["nodes"]),
            "inv": lambda: _cached("assets", 120, lambda: _eng("assets", "assets")),
            "net": lambda: _cached("netscan", 120, lambda: _eng("netscan", "overview").get("hosts") or [])}
    futs = {k: _pool.submit(f) for k, f in jobs.items()}
    wait(list(futs.values()), timeout=25)
    out, errs = {}, {}
    for k, f in futs.items():
        try:
            out[k] = f.result(timeout=0)
        except Exception as e:
            out[k], errs[k] = ([] if k != "inv" else {"assets": [], "unregistered": []}), str(e)[:160]
    return out, errs


# Sign-in domains and server names that tell which division a computer belongs to when it isn't linked in Snipe-IT yet
_DOMAIN_DIV = teams.LiveMap(lambda: {str(x).lower(): k for k, v in teams.division_opt("signin_domains").items() for x in v})
_NAME_DIV = teams.LiveMap(lambda: {str(x).lower(): k for k, v in teams.division_opt("server_names").items() for x in v})


def _scoped(d, p, unplaced_ok=False):
    """Only the devices of the person's divisions / companies (admins: all; 22 Dec 2026).
    A device belongs where its Snipe-IT record's company is; without a record, where its sign-in domain or server name says.
    What can't be placed is never guessed: admins only, until someone links it in Assets. Returns (data, number not placed)."""
    if p.superadmin or p.role == "admin" or not teams.divisions():        # no divisions set up: nothing to split
        return d, 0
    from . import assets as A
    try:
        ids = A.scope(p)[0]
    except HTTPException:
        ids = set()
    try:
        names, hw = {c["id"]: A._fold(c["name"]) for c in A._companies()}, A._rows("hardware")
    except HTTPException:                                          # Snipe-IT is away: only what a name or sign-in domain places
        names, hw = {}, []
    divs = {k for k, pre in A.DIV_PREFIX.items() if any(names.get(i, "").startswith(pre) for i in ids or ())}
    ok = {a["id"] for a in A._mine(ids, hw)} if ids is None or ids else set()
    allinv = (d["inv"] or {}).get("assets") or []
    linked = {((a.get("device") or {}).get("kind"), str((a.get("device") or {}).get("key"))): a["id"] for a in allinv if a.get("device")}
    unplaced = 0

    def mine(kind, key, name="", users=()):
        nonlocal unplaced
        aid = linked.get((kind, str(key)))
        if aid is not None:
            return aid in ok
        div = _NAME_DIV.get(_host(name).replace("-", "")) or next((v for u in users for v in [_DOMAIN_DIV.get(str(u).split("\\")[0].lower())] if v), None)
        if div is None:
            unplaced += 1
            return unplaced_ok
        return div in divs

    win = [w for w in d["win"] if mine("windows", w["key"], w.get("name"), (w.get("mesh") or {}).get("users") or [])]
    tabs = [t for t in d["and"] if mine("android", t.get("number"))]
    hosts = {_host(x) for w in win for x in (w.get("name"), (w.get("fleet") or {}).get("name")) if x}
    ips = {(w.get("fleet") or {}).get("ip") for w in win} - {None, ""}
    vpn = [n for n in d["vpn"] if _host(n.get("name")) in hosts or (n.get("host") and _host(n["host"]) in hosts)]
    return {**d, "win": win, "and": tabs, "vpn": vpn, "net": [h for h in d["net"] if h.get("ip") in ips],
            "inv": {**(d["inv"] or {}), "assets": [a for a in allinv if a.get("id") in ok], "unregistered": []}}, unplaced


def _index(d):
    inv = d["inv"].get("assets") or []
    by_dev = {}
    for a in inv:
        dv = a.get("device") or {}
        if dv.get("kind") and dv.get("key"):
            by_dev[(dv["kind"], str(dv["key"]))] = a
    vpn_by_host = {_host(n.get("name")): n for n in d["vpn"]}
    vpn_by_host.update({_host(n.get("host")): n for n in d["vpn"] if n.get("host")})
    net_by_ip = {h.get("ip"): h for h in d["net"] if h.get("ip")}
    net_by_mac = {(h.get("mac") or "").upper(): h for h in d["net"] if h.get("mac")}
    return inv, by_dev, vpn_by_host, net_by_ip, net_by_mac


def _summary(d):
    inv, by_dev, vpn_by_host, net_by_ip, _ = _index(d)
    items, used_assets, used_vpn = [], set(), set()
    for w in d["win"]:
        f, m = w.get("fleet") or {}, w.get("mesh") or {}
        a = by_dev.get(("windows", str(w["key"])))
        v = vpn_by_host.get(_host(w.get("name"))) or vpn_by_host.get(_host(f.get("name")))
        if a: used_assets.add(a["id"])
        if v: used_vpn.add(v["id"])
        users = m.get("users") or []
        items.append({"id": f"w:{w['key']}", "kind": "windows", "name": w.get("name"), "online": bool(w.get("online")),
                      "model": f.get("model") or "", "serial": f.get("serial") or "", "os": f.get("os") or m.get("os") or "", "ip": f.get("ip") or "",
                      "user": (a or {}).get("assigned") or (users[0].split("\\")[-1] if users else ""), "server": len(users) > 3,
                      "disk_free_pct": f.get("disk_free_pct"), "issues": f.get("issues") or 0, "seen": f.get("seen"),
                      "links": {"mdm": bool(f), "mesh": bool(m), "asset": bool(a), "vpn": bool(v), "net": bool(net_by_ip.get(f.get("ip")))},
                      "asset_tag": (a or {}).get("tag")})
    for t in d["and"]:
        a = by_dev.get(("android", str(t.get("number"))))
        if a: used_assets.add(a["id"])
        items.append({"id": f"a:{t.get('number')}", "kind": "android", "name": t.get("description") or t.get("number"), "online": bool(t.get("online")),
                      "model": t.get("model") or "", "serial": t.get("serial") or "", "os": f"Android {t.get('android')}" if t.get("android") else "", "ip": "",
                      "user": (a or {}).get("assigned") or "", "battery": t.get("battery"), "seen": t.get("last"),
                      "links": {"mdm": True, "asset": bool(a), "vpn": False, "net": False}, "asset_tag": (a or {}).get("tag")})
    for n in d["vpn"]:
        if n["id"] in used_vpn:
            continue
        items.append({"id": f"v:{n['id']}", "kind": "vpn", "name": n.get("name"), "online": bool(n.get("online")), "model": n.get("kind") or "", "serial": "",
                      "os": "", "ip": (n.get("ips") or [""])[0], "user": n.get("user") or "", "seen": n.get("seen"),
                      "links": {"mdm": False, "asset": False, "vpn": True, "net": False}})
    for a in inv:
        if a["id"] in used_assets:
            continue
        items.append({"id": f"s:{a['id']}", "kind": "asset", "name": a.get("name") or a.get("model"), "online": None, "model": a.get("model") or "",
                      "serial": a.get("serial") or "", "os": a.get("category") or "", "ip": "", "user": a.get("assigned") or "", "category": a.get("category"),
                      "links": {"mdm": False, "asset": True, "vpn": False, "net": False}, "asset_tag": a.get("tag"), "status": a.get("status")})
    return items


@router.get("/devices")
def devices(p: authz.Principal = Depends(_staff)):
    t0 = time.time()
    d, errs = _load()
    d, unplaced = _scoped(d, p)
    items = _summary(d)
    return {"devices": items, "unplaced": unplaced, "errors": errs, "ms": int((time.time() - t0) * 1000)}


def _owner(db: DB, names):
    """Resolve names / logins seen on the device to People 360 entries."""
    users = db.scalars(select(User).where(User.enabled.is_(True))).all()
    out = []
    for n in names:
        if not n:
            continue
        hit = next((u for u in users if u.username.lower() == str(n).lower() or (u.display_name or "").lower() == str(n).lower()), None) \
            or next((u for u in users if _same_person(str(n), u)), None)
        if hit and hit.username not in [o["username"] for o in out]:
            out.append({"username": hit.username, "name": hit.display_name or hit.username, "title": hit.title, "seen_as": n})
    return out


@router.get("/devices/stale")
def stale(p: authz.Principal = Depends(_staff)):
    """Windows MDM entries that look left over, for an admin to review. Nothing is removed here: removing one uses the MDM console's
    own action, which needs the exact name typed."""
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only the dashboard admins review old entries.")
    from .live import prom
    d, errs = _load()
    guests = {_host(r["metric"].get("name")) for r in (prom("pve_guest_info") or [])}
    out = []
    for w in d["win"]:
        f = w.get("fleet") or {}
        if not f or w.get("online"):
            continue
        try:
            days = (time.time() - datetime.fromisoformat(str(f.get("seen")).replace("Z", "+00:00")).timestamp()) / 86400
        except ValueError:
            days = None
        if guests and re.search(r"qemu", f.get("model") or "", re.I) and _host(w.get("name")) not in guests:
            why = "The Proxmox server has no virtual machine with this name any more."
        elif days is not None and days >= 30:
            why = f"Not seen for {days:.0f} days."
        else:
            continue
        out.append({"key": str(w["key"]), "name": w.get("name"), "fleet_id": f.get("id"), "confirm": f.get("name"), "seen": f.get("seen"),
                    "days": round(days, 1) if days is not None else None, "model": f.get("model") or "", "why": why})
    return {"items": sorted(out, key=lambda x: -(x["days"] or 0)), "errors": errs}


@router.get("/devices/{did}")
def device(did: str, p: authz.Principal = Depends(_staff), db: DB = Depends(get_db)):
    kind, _, key = did.partition(":")
    if kind not in ("w", "a", "v", "s") or not key:
        raise HTTPException(404, "Unknown device.")
    t0 = time.time()
    d, errs = _load()
    d, _ = _scoped(d, p)
    inv, by_dev, vpn_by_host, net_by_ip, net_by_mac = _index(d)
    base, asset, vpn, names = {}, None, None, []
    win = and_ = None
    if kind == "w":
        win = next((x for x in d["win"] if str(x["key"]) == key), None)
        if not win:
            raise HTTPException(404, "That computer isn't in Windows MDM any more.")
        asset = by_dev.get(("windows", key))
        f, m = win.get("fleet") or {}, win.get("mesh") or {}
        vpn = vpn_by_host.get(_host(win.get("name")))
        names = [(asset or {}).get("assigned_user") or (asset or {}).get("assigned")] + [u.split("\\")[-1] for u in (m.get("users") or [])[:3]]
        base = {"kind": "windows", "name": win.get("name"), "online": win.get("online"), "model": f.get("model"), "serial": f.get("serial"),
                "os": f.get("os") or m.get("os"), "ip": f.get("ip"), "public_ip": f.get("public_ip"), "cpu": f.get("cpu"), "memory": f.get("memory"),
                "disk_free_pct": f.get("disk_free_pct"), "disk_free_gb": f.get("disk_free_gb"), "uptime_s": f.get("uptime_s"), "seen": f.get("seen"),
                "enrolled": f.get("enrolled"), "mdm": f.get("mdm"), "group": m.get("group"), "users": m.get("users") or [], "av": m.get("av") or [],
                "links": m.get("links") or {}, "fleet_id": f.get("id"), "mesh_id": m.get("id"), "failing_policies": f.get("failing_policies") or 0}
    elif kind == "a":
        and_ = next((x for x in d["and"] if str(x.get("number")) == key), None)
        if not and_:
            raise HTTPException(404, "That tablet isn't in Android MDM any more.")
        asset = by_dev.get(("android", key))
        names = [(asset or {}).get("assigned_user") or (asset or {}).get("assigned"), and_.get("description")]
        base = {"kind": "android", "name": and_.get("description") or and_.get("number"), "online": and_.get("online"), "model": and_.get("model"),
                "serial": and_.get("serial"), "os": f"Android {and_.get('android')}", "imei": and_.get("imei"), "phone": and_.get("phone"),
                "battery": and_.get("battery"), "config": and_.get("config"), "seen": and_.get("last"), "apps": and_.get("apps"),
                "public_ip": and_.get("public_ip"), "kiosk": and_.get("kiosk"), "android_id": and_.get("id")}
    elif kind == "v":
        vpn = next((x for x in d["vpn"] if str(x["id"]) == key), None)
        if not vpn:
            raise HTTPException(404, "That VPN device isn't in Headscale any more.")
        names = [vpn.get("user")]
        base = {"kind": "vpn", "name": vpn.get("name"), "online": vpn.get("online"), "model": vpn.get("kind"), "ip": (vpn.get("ips") or [""])[0], "seen": vpn.get("seen")}
    else:
        asset = next((x for x in inv if str(x["id"]) == key), None)
        if not asset:
            raise HTTPException(404, "That asset isn't in Snipe-IT any more.")
        names = [asset.get("assigned_user") or asset.get("assigned")]
        base = {"kind": "asset", "name": asset.get("name") or asset.get("model"), "online": None, "model": asset.get("model"), "serial": asset.get("serial"),
                "os": asset.get("category")}

    ip = base.get("ip")
    net = net_by_ip.get(ip) if ip else None

    # the slower, per-device sources — in parallel, each on its own
    jobs = {}
    if win and (win.get("fleet") or {}).get("id"):
        jobs["fleet"] = lambda: _eng("mdm", "device", {"fleet": win["fleet"]["id"]}).get("fleet") or {}
    if and_:
        jobs["android"] = lambda: _eng("android", "device", {"id": and_.get("id")})
    if asset:
        jobs["history"] = lambda: _eng("assets", "history", {"id": asset["id"]}).get("items") or []
        jobs["maint"] = lambda: [m for m in (_cached("maint", 300, lambda: _eng("assets", "maintenances").get("maintenances") or [])) if str(m.get("asset_id")) == str(asset["id"])]
    jobs["tickets"] = lambda: _tickets(base.get("name") or "", asset.get("tag") if asset else "", p)
    futs = {k: _pool.submit(f) for k, f in jobs.items()}
    wait(list(futs.values()), timeout=25)
    src = {}
    for k, f in futs.items():
        try:
            src[k] = {"ok": True, "data": f.result(timeout=0)}
        except Exception as e:
            src[k] = {"ok": False, "error": str(e)[:200]}

    fl = (src.get("fleet") or {}).get("data") or {}
    if fl:
        if not net and fl.get("mac"):
            net = net_by_mac.get(fl["mac"].upper())
        sw = fl.get("software") or []
        vulns = sorted({c for s in sw for c in (s.get("vulns") or []) if c})
        src["fleet"]["data"] = {k: fl.get(k) for k in ("hostname", "build", "mac", "vendor", "cores", "disk_total", "osquery", "orbit", "timezone", "restarted",
                                                         "labels", "policies", "users", "batteries", "emails", "scripts", "activities")}
        src["fleet"]["data"].update(software_count=len(sw), vulns=vulns[:60], vuln_count=len(vulns),
                                    software=sorted([{"name": s.get("name"), "version": s.get("version"), "vulns": len(s.get("vulns") or [])} for s in sw],
                                                    key=lambda s: (-s["vulns"], (s["name"] or "").lower()))[:80])
        names += [e.split("@")[0] for e in fl.get("emails") or []]
    owners = _owner(db, names)
    return {"id": did, "device": base, "asset": asset, "vpn": vpn, "network": net, "owners": owners, "sources": src,
            "service_errors": errs, "ms": int((time.time() - t0) * 1000)}


def _tickets(name, tag, p: authz.Principal):
    if not authz.can(p, "tab:tickets"):
        return []
    out = []
    hdr = {"X-Dash-User": p.username, "X-Dash-Name": p.name.encode("ascii", "ignore").decode() or p.username,
           "X-Dash-Role": "admin" if p.superadmin or p.role == "admin" else p.role}
    for q in [x for x in (name, tag) if x and len(x) >= 3]:
        r = _http.get("http://127.0.0.1:8098/tickets/api/list", params={"scope": "all", "q": q}, headers=hdr)
        if r.status_code >= 400:
            raise RuntimeError(f"ticket system answered {r.status_code}")
        d = r.json()
        for t in (d.get("tickets") if isinstance(d, dict) else d) or []:
            if t["id"] not in [o["id"] for o in out]:
                out.append({"id": t["id"], "number": t.get("number"), "title": t.get("title"), "state": t.get("state"), "updated": t.get("updated"), "customer": t.get("customer")})
    return out[:20]
