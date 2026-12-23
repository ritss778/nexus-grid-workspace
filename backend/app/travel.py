"""Travel desk: trip requests, booking by HR / the travel desk, flight search links and live flight tracking.

* Anyone can request a trip for themself; managers and HR see the trips of people they may see (hr.can_see).
* The travel desk (HR, superadmin, or permission feature:travel_admin) approves, books and records flights.
* Live positions come from adsb.lol (free, no key, community ADS-B). Results are cached; the browser never calls it.
* Flight search is a set of deep links to public sites; no prices are scraped or stored.
"""
import logging, re, threading, time
from datetime import date, datetime, timedelta
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Date, DateTime, Float, Integer, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, hr
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import Setting, User, now
from .personal import notify

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/travel", tags=["travel"])
AREA = "feature:travel_admin"
STATUSES = ("requested", "approved", "booked", "completed", "cancelled", "rejected")


class Trip(Base):
    __tablename__ = "travel_trips"
    id: Mapped[int] = mapped_column(primary_key=True)
    ref: Mapped[str] = mapped_column(String(24), default="", index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    division: Mapped[str] = mapped_column(String(32), default="")
    purpose: Mapped[str] = mapped_column(String(300), default="")
    origin: Mapped[str] = mapped_column(String(8), default="")
    dest: Mapped[str] = mapped_column(String(8), default="")
    depart: Mapped[date] = mapped_column(Date, index=True)
    ret: Mapped[date | None] = mapped_column(Date, nullable=True)
    travellers: Mapped[int] = mapped_column(Integer, default=1)
    cabin: Mapped[str] = mapped_column(String(16), default="economy")
    status: Mapped[str] = mapped_column(String(16), default="requested", index=True)
    legs: Mapped[list] = mapped_column(JSON, default=list)        # [{flight, date, from, to, dep, arr}]
    pnr: Mapped[str] = mapped_column(String(16), default="")
    cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="")
    booked_via: Mapped[str] = mapped_column(String(128), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    history: Mapped[list] = mapped_column(JSON, default=list)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# ---------- reference data ----------
AIRPORTS = [("DXB", "Dubai"), ("AUH", "Abu Dhabi"), ("DOH", "Doha"), ("IST", "Istanbul"), ("LHR", "London Heathrow"), ("CDG", "Paris"),
            ("FRA", "Frankfurt"), ("AMS", "Amsterdam"), ("BRU", "Brussels"), ("MAD", "Madrid"), ("FCO", "Rome"), ("JFK", "New York JFK"),
            ("ORD", "Chicago"), ("LAX", "Los Angeles"), ("YYZ", "Toronto"), ("GRU", "São Paulo"), ("JNB", "Johannesburg"), ("NBO", "Nairobi"),
            ("ADD", "Addis Ababa"), ("CAI", "Cairo"), ("CMN", "Casablanca"), ("LOS", "Lagos"), ("ACC", "Accra"), ("JED", "Jeddah"),
            ("RUH", "Riyadh"), ("BOM", "Mumbai"), ("DEL", "Delhi"), ("SIN", "Singapore"), ("HKG", "Hong Kong"), ("NRT", "Tokyo Narita"),
            ("SYD", "Sydney")]
AIRLINES = {"EK": ("UAE", "Emirates", "https://www.emirates.com/"), "FZ": ("FDB", "flydubai", "https://www.flydubai.com/"),
            "G9": ("ABY", "Air Arabia", "https://www.airarabia.com/"), "EY": ("ETD", "Etihad", "https://www.etihad.com/"),
            "AT": ("RAM", "Royal Air Maroc", "https://www.royalairmaroc.com/"), "AF": ("AFR", "Air France", "https://www.airfrance.com/"),
            "SN": ("BEL", "Brussels Airlines", "https://www.brusselsairlines.com/"), "TK": ("THY", "Turkish Airlines", "https://www.turkishairlines.com/"),
            "ET": ("ETH", "Ethiopian", "https://www.ethiopianairlines.com/"), "KQ": ("KQA", "Kenya Airways", "https://www.kenya-airways.com/"), "QR": ("QTR", "Qatar Airways", "https://www.qatarairways.com/"),
            "MS": ("MSR", "EgyptAir", "https://www.egyptair.com/"), "SV": ("SVA", "Saudia", "https://www.saudia.com/"),
            "AI": ("AIC", "Air India", "https://www.airindia.com/"), "6E": ("IGO", "IndiGo", "https://www.goindigo.in/"),
            "WY": ("OMA", "Oman Air", "https://www.omanair.com/"), "GF": ("GFA", "Gulf Air", "https://www.gulfair.com/"),
            "LH": ("DLH", "Lufthansa", "https://www.lufthansa.com/"), "KL": ("KLM", "KLM", "https://www.klm.com/"), "BA": ("BAW", "British Airways", "https://www.britishairways.com/"),
            "3L": ("ADY", "Air Arabia Abu Dhabi", "https://www.airarabia.com/"), "J9": ("JZR", "Jazeera Airways", "https://www.jazeeraairways.com/")}
IATA = re.compile(r"^[A-Z]{3}$")
FLIGHT = re.compile(r"^([A-Z0-9]{2})\s?(\d{1,4}[A-Z]?)$")


divs.guard(Trip, division=Trip.division, own=(Trip.username, Trip.created_by))


def _desk(p) -> bool:
    return p.superadmin or authz.can(p, AREA, "full") or hr.is_hr(p)


def _tells(p, division) -> bool:
    return _desk(p) and divs.sees(p, division)


def _can_view(db: DB, p, t: Trip) -> bool:
    return _desk(p) or t.username == p.username.lower() or hr.can_see(db, p, t.username)


def _iso(d):
    return d.isoformat() if d else None


def _view(t: Trip, desk: bool, me: str) -> dict:
    mine = t.username == me
    return {"id": t.id, "ref": t.ref, "username": t.username, "name": t.name, "division": t.division, "purpose": t.purpose, "origin": t.origin, "dest": t.dest,
            "depart": _iso(t.depart), "ret": _iso(t.ret), "travellers": t.travellers, "cabin": t.cabin, "status": t.status, "legs": t.legs or [],
            "pnr": t.pnr if (desk or mine) else ("•••" if t.pnr else ""), "cost": t.cost if desk else None, "currency": t.currency if desk else "",
            "booked_via": t.booked_via, "notes": t.notes if (desk or mine) else "", "history": (t.history or [])[-30:], "created_by": t.created_by,
            "created_at": _iso(t.created_at), "updated_at": _iso(t.updated_at),
            "can_edit": desk, "can_cancel": (mine and t.status in ("requested", "approved")) or (desk and t.status not in ("completed", "cancelled"))}


def _hist(t: Trip, p, action: str, note: str = ""):
    t.history = [*(t.history or []), {"at": now().isoformat(), "by": p.username.lower(), "action": action, "note": note[:500]}]
    t.updated_at = now()


# ---------- search links ----------
def search_links(o: str, d: str, dep: date, ret: date | None, n: int) -> list[dict]:
    ymd, rymd = dep.isoformat(), (ret.isoformat() if ret else "")
    sky = dep.strftime("%y%m%d"), (ret.strftime("%y%m%d") if ret else "")
    q = f"Flights from {o} to {d} on {ymd}" + (f" returning {rymd}" if ret else " one way") + f" {n} adults"
    mdY = lambda x: x.strftime("%m/%d/%Y")
    exp = (f"https://www.expedia.ae/Flights-Search?trip={'roundtrip' if ret else 'oneway'}&leg1=from:{o},to:{d},departure:{mdY(dep)}TANYT"
           + (f"&leg2=from:{d},to:{o},departure:{mdY(ret)}TANYT" if ret else "") + f"&passengers=adults:{n}&mode=search")
    out = [{"name": "Google Flights", "kind": "compare", "url": "https://www.google.com/travel/flights?q=" + quote(q)},
           {"name": "Skyscanner", "kind": "compare", "url": f"https://www.skyscanner.ae/transport/flights/{o.lower()}/{d.lower()}/{sky[0]}/" + (f"{sky[1]}/" if ret else "") + f"?adultsv2={n}"},
           {"name": "Kayak", "kind": "compare", "url": f"https://www.kayak.ae/flights/{o}-{d}/{ymd}" + (f"/{rymd}" if ret else "") + f"/{n}adults"},
           {"name": "Momondo", "kind": "compare", "url": f"https://www.momondo.ae/flight-search/{o}-{d}/{ymd}" + (f"/{rymd}" if ret else "") + f"/{n}adults"},
           {"name": "Expedia", "kind": "compare", "url": exp},
           {"name": "Trip.com", "kind": "compare", "url": f"https://www.trip.com/flights/showfarefirst?dcity={o.lower()}&acity={d.lower()}&ddate={ymd}" + (f"&rdate={rymd}&triptype=rt" if ret else "&triptype=ow") + f"&quantity={n}"},
           {"name": "Kiwi.com", "kind": "compare", "url": f"https://www.kiwi.com/en/search/results/{o}/{d}/{ymd}/" + (rymd or "no-return")}]
    out += [{"name": v[1], "kind": "airline", "code": k, "url": v[2]} for k, v in AIRLINES.items()]
    return out


def _setting(db: DB, key: str):
    """Optional per-installation settings: travel_airports [[code, city], ...], travel_home {lat, lon}."""
    s = db.get(Setting, key)
    return s.value if s and s.value else None


def _agents(db: DB) -> list:
    s = db.get(Setting, "travel_agents")
    return list((s.value if s else None) or [])


# ---------- live flights (adsb.lol) ----------
_CACHE: dict[str, tuple[float, object]] = {}
_LOCK = threading.Lock()
_LAST_CALL = [0.0]


def _cached(key: str, ttl: float, fn):
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        wait = 1.0 - (time.time() - _LAST_CALL[0])     # at most ~1 upstream call per second
        if wait > 0:
            time.sleep(wait)
        _LAST_CALL[0] = time.time()
    try:
        val = fn()
    except Exception as e:
        log.info("adsb.lol %s failed: %s", key, e)
        if hit:
            return hit[1]
        raise HTTPException(502, "Live flight data is not reachable right now.")
    with _LOCK:
        _CACHE[key] = (time.time(), val)
        if len(_CACHE) > 500:
            for k in sorted(_CACHE, key=lambda k: _CACHE[k][0])[:200]:
                _CACHE.pop(k, None)
    return val


def _ac(a: dict) -> dict:
    alt = a.get("alt_baro")
    return {"callsign": (a.get("flight") or "").strip(), "hex": a.get("hex"), "reg": a.get("r") or "", "type": a.get("t") or "",
            "lat": a.get("lat"), "lon": a.get("lon"), "alt_ft": alt if isinstance(alt, (int, float)) else 0, "on_ground": alt == "ground",
            "speed_kt": a.get("gs"), "track": a.get("track"), "seen_s": a.get("seen_pos", a.get("seen"))}


def _get(url: str) -> list[dict]:
    r = httpx.get(url, timeout=8, headers={"User-Agent": "workspace-travel/1.0"})
    r.raise_for_status()
    return [_ac(a) for a in (r.json().get("ac") or []) if a.get("lat") is not None]


def flight_codes(flight: str) -> dict | None:
    m = FLIGHT.match(flight.strip().upper().replace(" ", ""))
    if not m:
        return None
    al, num = m.group(1), m.group(2)
    icao = AIRLINES.get(al, (None,))[0]
    return {"flight": al + num, "airline": AIRLINES.get(al, (None, al))[1], "callsign": (icao + num) if icao else None,
            "links": [{"name": "Flightradar24", "url": f"https://www.flightradar24.com/data/flights/{(al + num).lower()}"},
                      {"name": "FlightAware", "url": f"https://www.flightaware.com/live/flight/{(icao + num) if icao else al + num}"}]
                     + ([{"name": AIRLINES[al][1], "url": AIRLINES[al][2]}] if al in AIRLINES else [])}


def live_flight(flight: str) -> dict:
    c = flight_codes(flight)
    if not c:
        raise HTTPException(400, "Flight number like EK787 or FZ 1234.")
    pos = None
    if c["callsign"]:
        cs = c["callsign"]
        rows = _cached("cs:" + cs, 45, lambda: _get(f"https://api.adsb.lol/v2/callsign/{cs}"))
        pos = rows[0] if rows else None
    state = "not tracked" if not c["callsign"] else ("on the ground" if pos and pos["on_ground"] else "airborne" if pos else "not airborne now")
    return {**c, "state": state, "position": pos, "checked_at": now().isoformat()}


# ---------- API ----------
class TripIn(BaseModel):
    username: str = ""
    purpose: str = Field("", max_length=300)
    origin: str = Field(..., min_length=3, max_length=3)
    dest: str = Field(..., min_length=3, max_length=3)
    depart: date
    ret: date | None = None
    travellers: int = Field(1, ge=1, le=20)
    cabin: str = Field("economy", pattern="^(economy|premium|business|first)$")
    notes: str = Field("", max_length=2000)


class Leg(BaseModel):
    flight: str = Field(..., max_length=10)
    day: date = Field(..., alias="date")
    origin: str = Field("", max_length=3, alias="from")
    dest: str = Field("", max_length=3, alias="to")
    dep: str = Field("", max_length=5)
    arr: str = Field("", max_length=5)
    model_config = {"populate_by_name": True}


class BookIn(BaseModel):
    legs: list[Leg] | None = Field(None, max_length=12)
    pnr: str | None = Field(None, max_length=16)
    cost: float | None = Field(None, ge=0, le=10_000_000)
    currency: str | None = Field(None, max_length=8)
    booked_via: str | None = Field(None, max_length=128)
    notes: str | None = Field(None, max_length=2000)
    purpose: str | None = Field(None, max_length=300)
    depart: date | None = None
    ret: date | None = None


class StatusIn(BaseModel):
    status: str
    note: str = Field("", max_length=500)


class AgentIn(BaseModel):
    name: str = Field(..., max_length=80)
    url: str = Field("", max_length=300, pattern=r"^(https://\S+)?$")
    phone: str = Field("", max_length=40)
    email: str = Field("", max_length=120)


def _iata(x: str) -> str:
    x = (x or "").strip().upper()
    if not IATA.match(x):
        raise HTTPException(400, "Airport codes are three letters, like DXB.")
    return x


@router.get("/meta")
def meta(p=Depends(current), db: DB = Depends(get_db)):
    return {"desk": _desk(p), "airports": [{"code": c, "city": n} for c, n in (_setting(db, "travel_airports") or AIRPORTS)], "statuses": STATUSES,
            "airlines": [{"code": k, "icao": v[0], "name": v[1], "url": v[2]} for k, v in AIRLINES.items()], "agents": _agents(db),
            "home": _setting(db, "travel_home") or {"lat": 25.25, "lon": 55.36}}


@router.get("/trips")
def trips(scope: str = Query("mine", pattern="^(mine|all|upcoming)$"), p=Depends(current), db: DB = Depends(get_db)):
    me, desk = p.username.lower(), _desk(p)
    sel = select(Trip).order_by(Trip.depart.desc(), Trip.id.desc()).limit(500)
    if scope == "mine":
        rows = db.scalars(sel.where(Trip.username == me)).all()
    else:
        if scope == "upcoming":
            sel = sel.where(Trip.depart >= date.today() - timedelta(days=3), Trip.status.in_(("approved", "booked")))
        rows = db.scalars(sel).all()
        if not desk:
            team = set(hr.team_of(db, p)) | {me}
            rows = [t for t in rows if t.username in team]
    counts = {s: 0 for s in STATUSES}
    for t in rows:
        counts[t.status] = counts.get(t.status, 0) + 1
    return {"desk": desk, "items": [_view(t, desk, me) for t in rows], "counts": counts}


@router.post("/trips")
def create(body: TripIn, request: Request, p=Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    who = (body.username or me).strip().lower()
    if who != me and not _desk(p):
        raise HTTPException(403, "Only the travel desk can request a trip for someone else.")
    u = db.scalar(select(User).where(func.lower(User.username) == who, User.enabled.is_(True)))
    if not u:
        raise HTTPException(404, "No such employee.")
    divs.check_people(db, p, [who])
    if body.ret and body.ret < body.depart:
        raise HTTPException(400, "The return date is before the departure.")
    if body.depart < date.today() - timedelta(days=1):
        raise HTTPException(400, "The departure date is in the past.")
    t = Trip(username=who, name=u.display_name or who, division=u.division or "", purpose=body.purpose.strip(), origin=_iata(body.origin), dest=_iata(body.dest),
             depart=body.depart, ret=body.ret, travellers=body.travellers, cabin=body.cabin, notes=body.notes.strip(), created_by=me)
    _hist(t, p, "requested")
    db.add(t)
    db.flush()
    t.ref = f"TR-{t.id:05d}"
    audit(db, me, "travel.request", t.ref, {"for": who, "route": f"{t.origin}-{t.dest}"}, client_ip(request))
    desk_users = [x.username.lower() for x in db.scalars(select(User).where(User.enabled.is_(True))) if _tells(authz.principal(db, x), t.division)] if who == me else []
    if desk_users:
        notify(db, desk_users[:40], "info", f"Trip request {t.ref}: {t.name}", f"{t.origin} → {t.dest} on {t.depart.isoformat()}", "/travel")
    db.commit()
    return _view(t, _desk(p), me)


def _trip(db, tid, p) -> Trip:
    t = db.get(Trip, tid)
    if not t or not _can_view(db, p, t):
        raise HTTPException(404, "No such trip.")
    return t


@router.get("/trips/{tid}")
def one(tid: int, p=Depends(current), db: DB = Depends(get_db)):
    return _view(_trip(db, tid, p), _desk(p), p.username.lower())


@router.put("/trips/{tid}")
def book(tid: int, body: BookIn, request: Request, p=Depends(current), db: DB = Depends(get_db)):
    t = _trip(db, tid, p)
    if not _desk(p):
        raise HTTPException(403, "Only the travel desk can edit bookings.")
    if body.legs is not None:
        legs = []
        for lg in body.legs:
            c = flight_codes(lg.flight)
            if not c:
                raise HTTPException(400, f"Flight number {lg.flight!r}: use the form EK787.")
            legs.append({"flight": c["flight"], "date": lg.day.isoformat(), "from": lg.origin.upper(), "to": lg.dest.upper(),
                         "dep": re.sub(r"[^0-9:]", "", lg.dep)[:5], "arr": re.sub(r"[^0-9:]", "", lg.arr)[:5]})
        t.legs = legs
    for k in ("pnr", "currency", "booked_via", "notes", "purpose"):
        v = getattr(body, k)
        if v is not None:
            setattr(t, k, v.strip().upper() if k in ("pnr", "currency") else v.strip())
    if body.cost is not None:
        t.cost = body.cost
    if body.depart:
        t.depart = body.depart
    if body.ret is not None:
        t.ret = body.ret
    if t.legs and t.status in ("requested", "approved"):
        t.status = "booked"
        notify(db, [t.username], "info", f"Your trip {t.ref} is booked", " · ".join(f"{x['flight']} {x['date']}" for x in t.legs), "/travel")
    _hist(t, p, "updated")
    audit(db, p.username.lower(), "travel.update", t.ref, {"status": t.status}, client_ip(request))
    db.commit()
    return _view(t, True, p.username.lower())


@router.post("/trips/{tid}/status")
def set_status(tid: int, body: StatusIn, request: Request, p=Depends(current), db: DB = Depends(get_db)):
    t = _trip(db, tid, p)
    me, desk = p.username.lower(), _desk(p)
    if body.status not in STATUSES:
        raise HTTPException(400, "Unknown status.")
    own_cancel = body.status == "cancelled" and t.username == me and t.status in ("requested", "approved")
    if not (desk or own_cancel):
        raise HTTPException(403, "Only the travel desk can change this trip.")
    if t.status in ("cancelled", "completed") and not desk:
        raise HTTPException(400, "This trip is closed.")
    old, t.status = t.status, body.status
    _hist(t, p, body.status, body.note)
    audit(db, me, "travel.status", t.ref, {"from": old, "to": t.status}, client_ip(request))
    if t.username != me:
        notify(db, [t.username], "info", f"Trip {t.ref}: {t.status}", body.note or f"{t.origin} → {t.dest}", "/travel")
    db.commit()
    return _view(t, desk, me)


@router.get("/search")
def search(origin: str, dest: str, depart: date, ret: date | None = None, adults: int = Query(1, ge=1, le=9), p=Depends(current), db: DB = Depends(get_db)):
    o, d = _iata(origin), _iata(dest)
    if ret and ret < depart:
        raise HTTPException(400, "The return date is before the departure.")
    return {"links": search_links(o, d, depart, ret, adults), "agents": _agents(db)}


@router.put("/agents")
def set_agents(body: list[AgentIn], request: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _desk(p):
        raise HTTPException(403, "Only the travel desk can edit travel agents.")
    if len(body) > 30:
        raise HTTPException(400, "Up to 30 agents.")
    s = db.get(Setting, "travel_agents") or Setting(key="travel_agents", value=[])
    s.value = [a.model_dump() for a in body]
    db.merge(s)
    audit(db, p.username.lower(), "travel.agents", "", {"n": len(body)}, client_ip(request))
    db.commit()
    return {"agents": s.value}


@router.get("/flight/{flight}")
def flight(flight: str, p=Depends(current)):
    return live_flight(flight[:10])


@router.get("/live")
def live(p=Depends(current), db: DB = Depends(get_db)):
    """Positions of booked flights flying today or yesterday (that the caller may see)."""
    me, desk = p.username.lower(), _desk(p)
    today = date.today()
    rows = db.scalars(select(Trip).where(Trip.status.in_(("booked", "completed")), Trip.depart >= today - timedelta(days=30))).all()
    team = None if desk else set(hr.team_of(db, p)) | {me}
    out, seen = [], set()
    for t in rows:
        if team is not None and t.username not in team:
            continue
        for lg in t.legs or []:
            if lg.get("date") not in (today.isoformat(), (today - timedelta(days=1)).isoformat()) or lg["flight"] in seen:
                continue
            seen.add(lg["flight"])
            if len(seen) > 25:
                break
            info = live_flight(lg["flight"])
            out.append({**info, "trip": t.ref, "trip_id": t.id, "traveller": t.name, "leg": lg})
    return {"items": out}


@router.get("/nearby")
def nearby(lat: float = Query(25.25, ge=-90, le=90), lon: float = Query(55.36, ge=-180, le=180), radius: int = Query(120, ge=10, le=250), p=Depends(current)):
    """All aircraft around a point, for the live map (cached 30 s per rounded point)."""
    la, lo, r = round(lat, 1), round(lon, 1), radius
    rows = _cached(f"pt:{la}:{lo}:{r}", 30, lambda: _get(f"https://api.adsb.lol/v2/point/{la}/{lo}/{r}"))
    return {"items": rows[:600], "center": {"lat": la, "lon": lo}, "radius_nm": r, "source": "adsb.lol (ODbL)"}
