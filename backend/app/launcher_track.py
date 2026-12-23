"""Our own device location engine (no Traccar): history, live map, routes, stops, trips and geofence alerts for NEXUS-GRID phones.

The phone records fixes itself (often while moving, rarely while still), keeps them while offline and uploads batches to
POST /api/launcher/v2/locations with its device token. Everything is stored here (device_points, 180 days) and computed here:
- live map: the newest fix of every phone, with state live / today / old fix;
- track: a cleaned route (bad fixes, impossible jumps and standing-still jitter removed) with stops (stayed within 60 m for 5 min+)
  and trips (movement of 300 m+ between stops) — the same shape the dashboard's playback screens already draw;
- geofences: circles on the map; entering or leaving one creates a GeoEvent and alerts the chosen people (dashboard notice +
  phone push through the usual notices pipeline). Hysteresis stops a phone at the edge from flapping in and out.
Tracking only runs when IT turns it on for the device, and the phone always shows a "Location shared with IT" notification.
"""
import logging, math, time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db, session_scope
from .models import DevicePoint, GeoEvent, Geofence, GeoState, Notice

log = logging.getLogger("nexus.track")
router = APIRouter(prefix="/api/launcher")
KEEP_DAYS = 180
STOP_RADIUS_M, STOP_MIN_S, TRIP_MIN_M = 60.0, 300, 300.0


def _it(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "Device locations are for IT admins.")
    from .launcher import gate
    return gate(req, p, db)


def hav(a_lat, a_lon, b_lat, b_lon) -> float:
    R = 6371000.0
    la1, la2 = math.radians(a_lat), math.radians(b_lat)
    d = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(math.radians(b_lon - a_lon) / 2) ** 2
    return 2 * R * math.asin(min(1.0, math.sqrt(d)))


# ------------------------------------------------------------------------------------------------ upload from the phone
class Pt(BaseModel):
    t: float                                  # epoch seconds
    lat: float
    lon: float
    acc: float | None = None
    spd: float | None = None                  # m/s as Android reports it
    brg: float | None = None
    alt: float | None = None
    batt: int | None = None
    chg: bool | None = None
    prov: str = ""
    mock: bool = False


class Batch(BaseModel):
    device_id: str = Field(..., min_length=3, max_length=120)
    points: list[Pt] = Field(default_factory=list, max_length=500)


def _fin(*v):
    return all(x is None or (isinstance(x, (int, float)) and math.isfinite(x)) for x in v)


def device_auth(db: DB, device_id: str, token: str | None) -> tuple[dict, dict]:
    from . import launcher as L
    import hashlib, hmac
    data = L._get(db)
    cur = data["devices"].get(device_id)
    if not cur or not cur.get("token_hash") or not token or not hmac.compare_digest(hashlib.sha256(token.encode()).hexdigest(), cur["token_hash"]):
        raise HTTPException(401, "Device not enrolled")
    return cur, data["defaults"]


def tracking_on(cur: dict, defs: dict) -> bool:
    return bool(cur.get("track_location", defs.get("track_location", False)))


def add_point(db: DB, device_id: str, p: Pt, now: float) -> DevicePoint | None:
    if not _fin(p.t, p.lat, p.lon, p.acc, p.spd, p.brg, p.alt) or not (-90 <= p.lat <= 90 and -180 <= p.lon <= 180):
        return None
    if (p.lat == 0 and p.lon == 0) or (p.acc is not None and p.acc > 5000):
        return None
    t = int(p.t)
    if t < now - 31 * 86400 or t > now + 3600:
        return None
    r = DevicePoint(device_id=device_id, t=t, lat=round(p.lat, 6), lon=round(p.lon, 6), acc=None if p.acc is None else round(p.acc, 1),
                    spd=None if p.spd is None else round(max(0.0, p.spd) * 3.6, 1), brg=None if p.brg is None else round(p.brg % 360, 1),
                    alt=None if p.alt is None else round(p.alt, 1), batt=p.batt if p.batt is not None and 0 <= p.batt <= 100 else None,
                    chg=p.chg, prov=(p.prov or "")[:12], mock=bool(p.mock), fwd=True)
    db.add(r)
    return r


@router.post("/v2/locations")
def upload(b: Batch, db: DB = Depends(get_db), x_device_token: str | None = Header(default=None)):
    """A batch of fixes from an enrolled phone (device token only). Duplicates (same device and second) are ignored."""
    cur, defs = device_auth(db, b.device_id, x_device_token)
    if not tracking_on(cur, defs):
        return {"stored": 0, "tracking": False}          # IT turned it off: the phone stops and drops its queue
    now = time.time()
    pts = sorted(b.points, key=lambda p: p.t)
    have = set()
    if pts:
        have = set(db.scalars(select(DevicePoint.t).where(DevicePoint.device_id == b.device_id, DevicePoint.t >= int(pts[0].t), DevicePoint.t <= int(pts[-1].t))).all())
    added = []
    for p in pts:
        if int(p.t) in have:
            continue
        r = add_point(db, b.device_id, p, now)
        if r is not None:
            have.add(r.t)
            added.append(r)
    db.flush()
    if added:
        try:
            check_fences(db, b.device_id, cur.get("label") or b.device_id, [(r.t, r.lat, r.lon, r.acc or 0) for r in added])
        except Exception:
            log.exception("geofence check")
    db.commit()
    return {"stored": len(added), "tracking": True, "server_time": int(now)}


def last_points(db: DB) -> dict[str, dict]:
    """Newest fix of every phone, for the devices list."""
    sub = select(DevicePoint.device_id, func.max(DevicePoint.t).label("t")).group_by(DevicePoint.device_id).subquery()
    rows = db.execute(select(DevicePoint).join(sub, (DevicePoint.device_id == sub.c.device_id) & (DevicePoint.t == sub.c.t))).scalars().all()
    return {r.device_id: {"lat": r.lat, "lon": r.lon, "acc": r.acc, "t": r.t, "spd": r.spd, "batt": r.batt, "chg": r.chg} for r in rows}


def history(db: DB, device_id: str, since: int, until: int) -> list[dict]:
    rows = db.scalars(select(DevicePoint).where(DevicePoint.device_id == device_id, DevicePoint.t >= since, DevicePoint.t <= until)
                      .order_by(DevicePoint.t).limit(50000)).all()
    return [{"lat": r.lat, "lon": r.lon, "acc": r.acc, "t": r.t, "spd": r.spd, "brg": r.brg, "batt": r.batt} for r in rows]


def forget(db: DB, device_id: str):
    for m in (DevicePoint, GeoEvent, GeoState):
        db.execute(delete(m).where(m.device_id == device_id))


# ------------------------------------------------------------------------------------------------ live map and tracks
def _devices(db: DB) -> dict:
    from . import launcher as L
    return L._get(db)["devices"]


@router.get("/geo/locations")
def locations(p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    """Every NEXUS-GRID device with its newest fix (same row shape as the old Android MDM live map, so the same screens draw it)."""
    from .launcher import visible
    devs, lastp, now = visible(p, _devices(db)), last_points(db), time.time()
    rows = []
    for did, d in devs.items():
        lp = lastp.get(did)
        on = bool(d.get("track_location"))
        if lp:
            age = now - lp["t"]
            state = "live" if age < 15 * 60 else "today" if age < 86400 else "stale"
        else:
            state = "nogps" if on else "off"
        rows.append({"number": did, "name": d.get("label") or did, "model": f"{d.get('manufacturer', '')} {d.get('model', '')}".strip(), "state": state,
                     "tracking": on, "lat": lp["lat"] if lp else None, "lon": lp["lon"] if lp else None, "fix": lp["t"] * 1000 if lp else None,
                     "speed": lp["spd"] if lp else None, "accuracy": lp["acc"] if lp else None, "battery": (lp or {}).get("batt") if lp and lp.get("batt") is not None else d.get("battery"),
                     "charging": (lp or {}).get("chg"), "last_seen": d.get("last_seen"), "online": link_online(did), "address": "", "in_mdm": True})
    rows.sort(key=lambda r: -(r["fix"] or 0))
    c = {"all": len(rows)}
    for k in ("live", "today", "stale", "nogps", "off"):
        c[k] = sum(1 for r in rows if r["state"] == k)
    audit(db, p.username, "launcher.geo.map", "all", {"devices": len(rows)})
    db.commit()
    return {"rows": rows, "counts": c}


def compute_track(raw: list[dict]) -> dict:
    """Clean a list of fixes and find stops and trips (Traccar-style reports, computed here)."""
    pts, last, dist, moving_s, maxspd, accs = [], None, 0.0, 0, 0.0, []
    for p in raw:
        if (p.get("acc") or 0) > 80:
            continue
        ts, lat, lon = p["t"], p["lat"], p["lon"]
        spd = p.get("spd")
        if last:
            dd, dt = hav(last["lat"], last["lon"], lat, lon), max(1, ts - last["t"])
            if dd / dt * 3.6 > 220:                         # impossible jump: a bad fix
                continue
            if dd < max(12, (p.get("acc") or 0) * 1.2) and dt < 15 * 60:
                continue                                    # jitter while standing still
            dist += dd
            if spd is None:
                spd = dd / dt * 3.6
            if dd / dt * 3.6 > 2.5:
                moving_s += dt
        spd = spd or 0.0
        pts.append({"lat": lat, "lon": lon, "t": ts, "spd": round(spd, 1), "batt": p.get("batt"), "acc": p.get("acc")})
        maxspd = max(maxspd, spd)
        if p.get("acc"):
            accs.append(p["acc"])
        last = p
    # stops: a run of fixes that stays within STOP_RADIUS_M of its first fix for STOP_MIN_S or more (uses every raw fix, not the thinned route)
    stops, i, good = [], 0, [p for p in raw if (p.get("acc") or 0) <= 150]
    while i < len(good):
        j, a = i, good[i]
        while j + 1 < len(good) and hav(a["lat"], a["lon"], good[j + 1]["lat"], good[j + 1]["lon"]) <= STOP_RADIUS_M:
            j += 1
        if good[j]["t"] - a["t"] >= STOP_MIN_S:
            run = good[i:j + 1]
            stops.append({"lat": round(sum(x["lat"] for x in run) / len(run), 6), "lon": round(sum(x["lon"] for x in run) / len(run), 6),
                          "start": a["t"] * 1000, "end": good[j]["t"] * 1000, "duration_s": good[j]["t"] - a["t"], "address": ""})
            i = j + 1
        else:
            i += 1
    # trips: the movement between consecutive stops (and before the first / after the last)
    bounds = [(None, None)] + [(s["start"] // 1000, s["end"] // 1000) for s in stops] + [(None, None)]
    trips = []
    for k in range(len(bounds) - 1):
        t0 = bounds[k][1] if bounds[k][1] is not None else (pts[0]["t"] if pts else None)
        t1 = bounds[k + 1][0] if bounds[k + 1][0] is not None else (pts[-1]["t"] if pts else None)
        if t0 is None or t1 is None or t1 <= t0:
            continue
        seg = [x for x in pts if t0 <= x["t"] <= t1]
        if len(seg) < 2:
            continue
        d = sum(hav(seg[n]["lat"], seg[n]["lon"], seg[n + 1]["lat"], seg[n + 1]["lon"]) for n in range(len(seg) - 1))
        if d < TRIP_MIN_M:
            continue
        dur = max(1, seg[-1]["t"] - seg[0]["t"])
        trips.append({"start": seg[0]["t"] * 1000, "end": seg[-1]["t"] * 1000, "distance_m": round(d), "duration_s": dur,
                      "max_kmh": round(max(x["spd"] for x in seg), 1), "avg_kmh": round(d / dur * 3.6, 1),
                      "from": [seg[0]["lat"], seg[0]["lon"]], "to": [seg[-1]["lat"], seg[-1]["lon"]]})
    if len(pts) > 4000:
        step = len(pts) / 4000
        pts = [pts[int(n * step)] for n in range(4000)] + [pts[-1]]
    return {"points": [[x["lat"], x["lon"], x["t"] * 1000, x["spd"], x["batt"]] for x in pts], "raw_points": len(raw),
            "stats": {"distance_m": round(dist), "moving_s": moving_s, "max_kmh": round(maxspd, 1), "points": len(pts),
                      "avg_accuracy": round(sum(accs) / len(accs), 1) if accs else None,
                      "first": pts[0]["t"] * 1000 if pts else None, "last": pts[-1]["t"] * 1000 if pts else None,
                      "stops": len(stops), "trips": len(trips)},
            "stops": stops[:300], "trips": trips[:300]}


def _when(v: str | None) -> int | None:
    if not v:
        return None
    try:
        return int(datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp())
    except ValueError:
        raise HTTPException(400, "Bad date")


@router.get("/geo/track")
def track(number: str, hours: int = 24, start: str | None = Query(None, alias="from"), end: str | None = Query(None, alias="to"),
          p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    """Route, stops and trips of one device for the last N hours (1 h – 31 days) or a from/to range."""
    if number not in _devices(db):
        raise HTTPException(404, "Device not found")
    now = int(time.time())
    t1 = _when(end) or now
    t0 = _when(start) or t1 - max(1, min(hours, 744)) * 3600
    if t1 - t0 > 31 * 86400 + 3600 or t1 <= t0:
        raise HTTPException(400, "Pick a range of up to 31 days")
    out = compute_track(history(db, number, t0, t1))
    out["events"] = [{"kind": e.kind, "fence": e.fence_name, "t": e.t * 1000, "lat": e.lat, "lon": e.lon}
                     for e in db.scalars(select(GeoEvent).where(GeoEvent.device_id == number, GeoEvent.t >= t0, GeoEvent.t <= t1).order_by(GeoEvent.t)).all()]
    audit(db, p.username, "launcher.geo.track", number, {"from": t0, "to": t1})
    db.commit()
    return out


@router.get("/geo/devices")
def geo_devices(p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    from .launcher import visible
    return {"devices": [{"id": k, "name": v.get("label") or k} for k, v in visible(p, _devices(db)).items()]}


# ------------------------------------------------------------------------------------------------ geofences
class FenceIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    radius_m: int = Field(200, ge=30, le=50000)
    devices: list[str] = Field(default_factory=list, max_length=500)
    notify: list[str] = Field(default_factory=list, max_length=50)
    on_enter: bool = True
    on_exit: bool = True
    active: bool = True


def _fence(f: Geofence) -> dict:
    return {"id": f.id, "name": f.name, "lat": f.lat, "lon": f.lon, "radius_m": f.radius_m, "devices": f.devices or [], "notify": f.notify or [],
            "on_enter": f.on_enter, "on_exit": f.on_exit, "active": f.active, "created_by": f.created_by,
            "created_at": f.created_at.isoformat() if f.created_at else None}


@router.get("/geo/fences")
def fences(p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    rows = db.scalars(select(Geofence).order_by(Geofence.name)).all()
    inside = {}
    for s in db.scalars(select(GeoState).where(GeoState.inside.is_(True))).all():
        inside.setdefault(s.fence_id, []).append(s.device_id)
    from .launcher import visible
    names = {k: v.get("label") or k for k, v in visible(p, _devices(db)).items()}
    return {"items": [{**_fence(f), "inside": [{"id": d, "name": names.get(d, d)} for d in inside.get(f.id, []) if d in names]} for f in rows]}


@router.post("/geo/fences")
def fence_add(b: FenceIn, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    f = Geofence(**b.model_dump(), created_by=p.username)
    if not f.notify:
        f.notify = [p.username]
    db.add(f)
    db.flush()
    audit(db, p.username, "launcher.geofence.add", str(f.id), {"name": f.name})
    db.commit()
    return _fence(f)


@router.put("/geo/fences/{fid}")
def fence_edit(fid: int, b: FenceIn, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    f = db.get(Geofence, fid)
    if not f:
        raise HTTPException(404, "Geofence not found")
    for k, v in b.model_dump().items():
        setattr(f, k, v)
    db.execute(delete(GeoState).where(GeoState.fence_id == fid))     # re-learn who is inside (no alert for the first fix after an edit)
    audit(db, p.username, "launcher.geofence.edit", str(fid), {"name": f.name})
    db.commit()
    return _fence(f)


@router.delete("/geo/fences/{fid}")
def fence_delete(fid: int, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    f = db.get(Geofence, fid)
    if not f:
        raise HTTPException(404, "Geofence not found")
    db.execute(delete(GeoState).where(GeoState.fence_id == fid))
    db.delete(f)
    audit(db, p.username, "launcher.geofence.delete", str(fid), {})
    db.commit()
    return {"ok": True}


@router.get("/geo/events")
def events(hours: int = 168, device: str | None = None, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    since = int(time.time()) - max(1, min(hours, 24 * 180)) * 3600
    q = select(GeoEvent).where(GeoEvent.t >= since)
    if device:
        q = q.where(GeoEvent.device_id == device)
    from .launcher import visible
    devs = _devices(db)
    names, hidden = {k: v.get("label") or k for k, v in devs.items()}, set(devs) - set(visible(p, devs))
    rows = db.scalars(q.order_by(GeoEvent.t.desc()).limit(1000)).all()
    return {"items": [{"id": e.id, "device_id": e.device_id, "device": names.get(e.device_id, e.device_id), "fence_id": e.fence_id, "fence": e.fence_name,
                       "kind": e.kind, "t": e.t, "lat": e.lat, "lon": e.lon} for e in rows if e.device_id not in hidden]}


def check_fences(db: DB, device_id: str, label: str, fixes: list[tuple[int, float, float, float]]):
    """Walk the new fixes in time order; an enter or exit is a change of side, with hysteresis at the edge."""
    fs = [f for f in db.scalars(select(Geofence).where(Geofence.active.is_(True))).all() if not f.devices or device_id in (f.devices or [])]
    if not fs:
        return
    states = {s.fence_id: s for s in db.scalars(select(GeoState).where(GeoState.device_id == device_id)).all()}
    for t, lat, lon, acc in fixes:
        if acc > 150:
            continue                                          # too vague to decide a side
        for f in fs:
            d = hav(f.lat, f.lon, lat, lon)
            s = states.get(f.id)
            if s is None:                                     # first fix for this fence: learn the side quietly
                s = GeoState(device_id=device_id, fence_id=f.id, inside=d <= f.radius_m, since=t)
                db.add(s)
                states[f.id] = s
                continue
            margin = max(25.0, min(acc, 100.0))
            if not s.inside and d <= f.radius_m - min(margin, f.radius_m * 0.3):
                kind = "enter"
            elif s.inside and d >= f.radius_m + margin:
                kind = "exit"
            else:
                continue
            s.inside, s.since = kind == "enter", t
            db.add(GeoEvent(device_id=device_id, fence_id=f.id, fence_name=f.name, kind=kind, t=t, lat=lat, lon=lon))
            if (kind == "enter" and f.on_enter) or (kind == "exit" and f.on_exit):
                when = datetime.fromtimestamp(t, timezone.utc).astimezone().strftime("%H:%M")
                for u in f.notify or []:
                    db.add(Notice(username=u, kind="geofence", title=f"{label} {'arrived at' if kind == 'enter' else 'left'} {f.name}",
                                  body=f"At {when}. Tap to see it on the map.", link=f"/manage/launcher-map?tab=history&device={device_id}",
                                  data={"device_id": device_id, "fence_id": f.id, "kind": kind, "t": t}))


# ------------------------------------------------------------------------------------------------ device link status (filled by launcher_link)
def link_online(device_id: str) -> bool:
    try:
        from . import launcher_link
        return device_id in launcher_link.HUB.devices
    except Exception:
        return False


def _prune():
    with session_scope() as db:
        cut = int(time.time()) - KEEP_DAYS * 86400
        db.execute(delete(DevicePoint).where(DevicePoint.t < cut))
        db.execute(delete(GeoEvent).where(GeoEvent.t < cut))


def loop():
    while True:
        try:
            _prune()
        except Exception:
            log.exception("location prune")
        time.sleep(3600)
