"""Fleet & drivers — company cars, buses and trucks at every site, the people who drive them, and every trip.

* Transport desk (permission feature:fleet_admin) keeps the vehicles and drivers, assigns trips and sees everything.
* Drivers (a person registered here as a driver) see "My trips": start a trip (odometer + pre-trip check), end it (odometer),
  log fuel with the receipt, and report defects. A failed pre-trip item or a critical defect takes the vehicle off the road.
* Requests & approvals feed in: an approved "Vehicle / trip request" becomes a trip when the desk assigns a vehicle and driver
  (hook fleet_trip), an approved fuel request becomes a fuel entry (fleet_fuel), a defect report becomes a defect (fleet_defect).
* loop(): once a day the desk hears about insurance / registration / permit / licence expiring within 30 days and services due.
"""
import logging, re, time
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import Setting, User, now

log = logging.getLogger("nexus.fleet")
router = APIRouter(prefix="/api/fleet")
AREA = "feature:fleet_admin"
CHECK_ITEMS = ["Tyres & wheel nuts", "Brakes", "Lights & indicators", "Horn", "Mirrors & windscreen", "Wipers", "Seat belts",
               "Engine oil & coolant", "Fuel level", "Fire extinguisher", "First-aid kit", "Warning triangle", "Documents in the vehicle", "Body damage", "Clean inside"]


class Vehicle(Base):
    __tablename__ = "fleet_vehicles"
    id: Mapped[int] = mapped_column(primary_key=True)
    plate: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(128), default="")         # "Toyota Hiace 2021"
    kind: Mapped[str] = mapped_column(String(16), default="car")        # car · bus · van · truck · pickup · motorbike · other
    seats: Mapped[int] = mapped_column(Integer, default=4)
    site: Mapped[str] = mapped_column(String(32), default="")           # a site key (Sites & plants)
    division: Mapped[str] = mapped_column(String(32), default="")
    status: Mapped[str] = mapped_column(String(16), default="available")  # available · on_trip · off_road · retired
    odometer: Mapped[int] = mapped_column(Integer, default=0)
    fuel: Mapped[str] = mapped_column(String(16), default="diesel")
    insurance_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    registration_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    permit_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    service_every_km: Mapped[int] = mapped_column(Integer, default=10000)
    last_service_km: Mapped[int] = mapped_column(Integer, default=0)
    last_service_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    default_driver: Mapped[str] = mapped_column(String(128), default="")
    traccar_id: Mapped[str] = mapped_column(String(32), default="")      # GPS tracker in Traccar, if fitted
    notes: Mapped[str] = mapped_column(Text, default="")


class Driver(Base):
    __tablename__ = "fleet_drivers"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    phone: Mapped[str] = mapped_column(String(40), default="")
    licence_no: Mapped[str] = mapped_column(String(64), default="")
    licence_class: Mapped[str] = mapped_column(String(32), default="")
    licence_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    site: Mapped[str] = mapped_column(String(32), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    auto: Mapped[str] = mapped_column(String(8), default="", server_default="")   # added from the job title: "on" · "off" (we switched it off) · "" = the desk decides


divs.guard(Driver, who=Driver.username, company=True)


class Trip(Base):
    __tablename__ = "fleet_trips"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    vehicle_id: Mapped[int | None] = mapped_column(ForeignKey("fleet_vehicles.id"), nullable=True, index=True)
    driver: Mapped[str] = mapped_column(String(128), default="", index=True)
    purpose: Mapped[str] = mapped_column(String(300), default="")
    origin: Mapped[str] = mapped_column(String(200), default="")
    destination: Mapped[str] = mapped_column(String(300), default="")
    passengers: Mapped[list] = mapped_column(JSON, default=list)
    pax: Mapped[int] = mapped_column(Integer, default=1)
    requested_by: Mapped[str] = mapped_column(String(128), default="")
    start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="scheduled", index=True)   # scheduled · started · done · cancelled
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    odo_start: Mapped[int | None] = mapped_column(Integer, nullable=True)
    odo_end: Mapped[int | None] = mapped_column(Integer, nullable=True)
    recurring: Mapped[str] = mapped_column(String(64), default="")      # e.g. "staff bus Mon-Sat 06:30"
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FuelLog(Base):
    __tablename__ = "fleet_fuel"
    id: Mapped[int] = mapped_column(primary_key=True)
    vehicle_id: Mapped[int] = mapped_column(ForeignKey("fleet_vehicles.id"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    by: Mapped[str] = mapped_column(String(128), default="")
    litres: Mapped[float] = mapped_column(Float, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0)
    currency: Mapped[str] = mapped_column(String(8), default="")
    odometer: Mapped[int | None] = mapped_column(Integer, nullable=True)
    station: Mapped[str] = mapped_column(String(200), default="")
    full_tank: Mapped[bool] = mapped_column(Boolean, default=True)
    request_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    receipt_file: Mapped[int | None] = mapped_column(Integer, nullable=True)   # wf_files.id when it came with a request


class VehicleCheck(Base):
    __tablename__ = "fleet_checks"
    id: Mapped[int] = mapped_column(primary_key=True)
    vehicle_id: Mapped[int] = mapped_column(ForeignKey("fleet_vehicles.id"), index=True)
    trip_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    by: Mapped[str] = mapped_column(String(128), default="")
    items: Mapped[dict] = mapped_column(JSON, default=dict)        # item -> "ok" | "fail" | "na"
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    odometer: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")


class Defect(Base):
    __tablename__ = "fleet_defects"
    id: Mapped[int] = mapped_column(primary_key=True)
    vehicle_id: Mapped[int] = mapped_column(ForeignKey("fleet_vehicles.id"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    by: Mapped[str] = mapped_column(String(128), default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String(16), default="minor")   # minor · major · critical
    status: Mapped[str] = mapped_column(String(16), default="open")      # open · in_repair · fixed
    cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    fixed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    request_id: Mapped[int | None] = mapped_column(Integer, nullable=True)


_V = Vehicle.__table__.c
divs.guard(Vehicle, division=Vehicle.division, company=True)               # head office's cars may be used by everybody
divs.guard(Trip, who=Trip.requested_by, own=(Trip.driver, Trip.created_by), company=True, through=(Trip.vehicle_id, _V.id, _V.division))
for _m in (FuelLog, VehicleCheck, Defect):
    divs.guard(_m, who=_m.by, company=True, through=(_m.vehicle_id, _V.id, _V.division))


# ================================================================== helpers
def _admin(p):
    return p.superadmin or authz.can(p, AREA, "full")


def _need_admin(p=Depends(current)):
    if not _admin(p):
        raise HTTPException(403, "Only the transport desk can do this.")
    return p


def _is_driver(db, p):
    d = db.get(Driver, p.username.lower())
    return bool(d and d.active)


def _iso(d):
    return d.isoformat() if d else None


def _d(s):
    if not s:
        return None
    try:
        return date.fromisoformat(str(s)[:10])
    except ValueError:
        raise HTTPException(400, f"Bad date {s}")


def _dt(s):
    if not s:
        return None
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, f"Bad date/time {s}")
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _veh(v: Vehicle, full=True):
    base = {"id": v.id, "plate": v.plate, "name": v.name, "kind": v.kind, "seats": v.seats, "site": v.site, "division": v.division, "status": v.status}
    if not full:
        return base
    due_km = (v.last_service_km or 0) + (v.service_every_km or 0) if v.service_every_km else None
    return {**base, "odometer": v.odometer, "fuel": v.fuel, "insurance_until": _iso(v.insurance_until), "registration_until": _iso(v.registration_until),
            "permit_until": _iso(v.permit_until), "service_every_km": v.service_every_km, "last_service_km": v.last_service_km,
            "last_service_on": _iso(v.last_service_on), "service_due_km": due_km, "service_overdue": bool(due_km and v.odometer >= due_km),
            "default_driver": v.default_driver, "traccar_id": v.traccar_id, "notes": v.notes}


def _drv(d: Driver):
    return {"username": d.username, "name": d.name, "phone": d.phone, "licence_no": d.licence_no, "licence_class": d.licence_class,
            "licence_until": _iso(d.licence_until), "site": d.site, "active": d.active, "notes": d.notes, "auto": bool(d.auto)}


def _trip(t: Trip, vmap=None):
    v = (vmap or {}).get(t.vehicle_id)
    return {"id": t.id, "request_id": t.request_id, "vehicle_id": t.vehicle_id, "vehicle": f"{v.plate} · {v.name}" if v else "", "driver": t.driver,
            "purpose": t.purpose, "origin": t.origin, "destination": t.destination, "passengers": t.passengers, "pax": t.pax, "requested_by": t.requested_by,
            "start_at": _iso(t.start_at), "end_at": _iso(t.end_at), "status": t.status, "started_at": _iso(t.started_at), "ended_at": _iso(t.ended_at),
            "odo_start": t.odo_start, "odo_end": t.odo_end, "km": (t.odo_end - t.odo_start) if t.odo_end is not None and t.odo_start is not None else None,
            "recurring": t.recurring, "notes": t.notes}


def _vmap(db):
    return {v.id: v for v in db.scalars(select(Vehicle))}


def _desk(db, division=None):
    """Transport desk people (for notices): about one vehicle, only those who may see its division."""
    names = wf.resolve(db, {"areas": [AREA]}, None)
    if division is None or not names:
        return names
    us = db.scalars(select(User).where(func.lower(User.username).in_([n.lower() for n in names]))).unique().all()
    return [u.username.lower() for u in us if divs.sees(authz.principal(db, u), division, names=True)]


def _notify(db, users, title, body="", link="/fleet"):
    from .personal import notify
    notify(db, users, "fleet", title, body, link)


def _clash(db, vehicle_id, driver, start, end, skip=None):
    """Another trip for this vehicle or driver overlapping [start, end]?"""
    if not start:
        return None
    end = end or start + timedelta(hours=2)
    for t in db.scalars(select(Trip).where(Trip.status.in_(["scheduled", "started"])).execution_options(all_divisions=True)):
        if t.id == skip or not t.start_at:
            continue
        te = t.end_at or t.start_at + timedelta(hours=2)
        if t.start_at < end and start < te and ((vehicle_id and t.vehicle_id == vehicle_id) or (driver and t.driver == driver)):
            return t
    return None


# ================================================================== vehicles & drivers
@router.get("/vehicles")
def vehicles(p=Depends(current), db: DB = Depends(get_db)):
    full = _admin(p) or _is_driver(db, p)
    return {"items": [_veh(v, full) for v in db.scalars(select(Vehicle).where(Vehicle.status != "retired").order_by(Vehicle.plate))] if not _admin(p)
            else [_veh(v) for v in db.scalars(select(Vehicle).order_by(Vehicle.plate))], "admin": _admin(p)}


class VehIn(BaseModel):
    id: int | None = None
    plate: str = Field(min_length=1, max_length=32)
    name: str = ""
    kind: str = "car"
    seats: int = Field(4, ge=1, le=90)
    site: str = ""
    division: str = ""
    status: str = "available"
    odometer: int = Field(0, ge=0)
    fuel: str = "diesel"
    insurance_until: str | None = None
    registration_until: str | None = None
    permit_until: str | None = None
    service_every_km: int = Field(10000, ge=0)
    last_service_km: int = Field(0, ge=0)
    last_service_on: str | None = None
    default_driver: str = ""
    traccar_id: str = ""
    notes: str = ""


@router.put("/vehicles")
def put_vehicle(b: VehIn, req: Request, p=Depends(_need_admin), db: DB = Depends(get_db)):
    v = db.get(Vehicle, b.id) if b.id else Vehicle()
    if b.id and not v:
        raise HTTPException(404)
    if b.status not in ("available", "on_trip", "off_road", "retired"):
        raise HTTPException(400, "Unknown status")
    other = db.scalar(select(Vehicle).where(func.upper(Vehicle.plate) == b.plate.strip().upper()).execution_options(all_divisions=True))
    if other and other.id != b.id:
        raise HTTPException(400, "Another vehicle has this plate.")
    if not b.division and not b.id and not divs.sees(p, ""):
        b.division = (p.division or "").lower()                              # a division's own desk adds its own vehicles
    if (b.division or "") != (v.division or "") or not b.id:
        if not divs.sees(p, b.division) or (b.id and not divs.sees(p, v.division)):
            raise HTTPException(403, "You can only register vehicles of your own division.")
    for k, val in b.model_dump(exclude={"id"}).items():
        setattr(v, k, _d(val) if k.endswith(("_until", "_on")) else val)
    v.plate = b.plate.strip().upper()
    if not b.id and not b.last_service_km:
        v.last_service_km = b.odometer          # a new vehicle's service count starts at today's reading
    db.add(v)
    audit(db, p.username, "fleet.vehicle", v.plate, {}, client_ip(req))
    db.commit()
    return {"ok": True, "id": v.id}


_DRIVES = re.compile(r"\b(driver|chauffeur)\b", re.I)
_NOT_DRIVES = re.compile(r"\b(supervisor|manager|coordinator|co-ordinator|trainer|instructor|officer|head)\b", re.I)


def drives(title):
    """Does this job title (AD designation) mean the person drives?"""
    return bool(_DRIVES.search(title or "") and not _NOT_DRIVES.search(title or ""))


def sync_drivers(db):
    """After every AD sync: people whose designation is Driver are drivers here. Somebody who leaves or gets another job is switched off,
    never deleted (trips and licence stay). A driver the desk added or switched by hand is left alone."""
    have, n = {d.username: d for d in db.scalars(select(Driver))}, 0
    for u in db.scalars(select(User)):
        key = u.username.lower()
        d, on = have.get(key), bool(u.enabled and u.in_ad and drives(u.title))
        if d is None and on:
            db.add(Driver(username=key, name=u.display_name or u.username, active=True, auto="on"))
            what = "fleet.driver_auto_add"
        elif d is not None and d.auto == "on" and not on:
            d.active, d.auto, what = False, "off", "fleet.driver_auto_off"
        elif d is not None and d.auto == "off" and on:
            d.active, d.auto, what = True, "on", "fleet.driver_auto_on"
        else:
            continue
        audit(db, "system", what, key, {"title": u.title})
        n += 1
    return n


@router.get("/drivers")
def drivers(p=Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(Driver).order_by(Driver.name)).all()
    if _admin(p):
        return {"items": [_drv(d) for d in rows]}
    return {"items": [{"username": d.username, "name": d.name, "site": d.site, "active": d.active} for d in rows if d.active]}


class DrvIn(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    name: str = ""
    phone: str = ""
    licence_no: str = ""
    licence_class: str = ""
    licence_until: str | None = None
    site: str = ""
    active: bool = True
    notes: str = ""


@router.put("/drivers")
def put_driver(b: DrvIn, req: Request, p=Depends(_need_admin), db: DB = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.username) == b.username.strip().lower()))
    if not u:
        raise HTTPException(404, "No such account in AD — create the driver's account first (or use the joiner request).")
    d = db.get(Driver, u.username.lower()) or Driver(username=u.username.lower())
    if d.auto and b.active != d.active:
        d.auto = ""                             # the desk decided: the job title no longer switches this driver on or off
    for k, val in b.model_dump(exclude={"username"}).items():
        setattr(d, k, _d(val) if k == "licence_until" else val)
    d.name = b.name or u.display_name or u.username
    db.add(d)
    audit(db, p.username, "fleet.driver", d.username, {}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== trips
@router.get("/trips")
def trips(scope: str = Query("mine", pattern="^(mine|all|today|upcoming|vehicle)$"), vehicle_id: int | None = None,
          days: int = Query(30, le=366), p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    q = select(Trip).order_by(Trip.start_at.desc().nullslast(), Trip.id.desc())
    if scope == "mine":
        q = q.where((Trip.driver == u) | (Trip.requested_by == u))
    elif not _admin(p):
        raise HTTPException(403, "Only the transport desk sees every trip.")
    if scope == "today":
        d0 = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        q = q.where(Trip.start_at >= d0 - timedelta(hours=6), Trip.start_at < d0 + timedelta(days=1, hours=6))
    elif scope == "upcoming":
        q = q.where(Trip.status.in_(["scheduled", "started"]))
    elif scope == "vehicle" and vehicle_id:
        q = q.where(Trip.vehicle_id == vehicle_id)
    elif scope in ("all", "mine"):
        q = q.where((Trip.created_at >= now() - timedelta(days=days)) | Trip.status.in_(["scheduled", "started"]))
    vm = _vmap(db)
    return {"items": [_trip(t, vm) for t in db.scalars(q.limit(500))], "is_driver": _is_driver(db, p), "admin": _admin(p)}


class TripIn(BaseModel):
    id: int | None = None
    vehicle_id: int | None = None
    driver: str = ""
    purpose: str = ""
    origin: str = ""
    destination: str = ""
    passengers: list[str] = Field(default_factory=list)
    pax: int = Field(1, ge=0, le=90)
    requested_by: str = ""
    start_at: str | None = None
    end_at: str | None = None
    recurring: str = ""
    notes: str = ""
    force: bool = False


def _make_trip(db, b: TripIn, by: str, request_id=None) -> Trip:
    t = db.get(Trip, b.id) if b.id else Trip(created_by=by, request_id=request_id)
    if b.id and (not t or t.status in ("done", "cancelled")):
        raise HTTPException(400, "That trip can't be changed any more.")
    st, en = _dt(b.start_at), _dt(b.end_at)
    drv = b.driver.strip().lower()
    if drv and not db.get(Driver, drv):
        raise HTTPException(400, f"{drv} is not registered as a driver.")
    v = db.get(Vehicle, b.vehicle_id) if b.vehicle_id else None
    if b.vehicle_id and not v:
        raise HTTPException(400, "No such vehicle.")
    if v and v.status in ("off_road", "retired"):
        raise HTTPException(400, f"{v.plate} is off the road.")
    if v and b.pax > v.seats:
        raise HTTPException(400, f"{v.plate} has {v.seats} seats for {b.pax} people.")
    c = _clash(db, b.vehicle_id, drv, st, en, t.id)
    if c and not b.force:
        seen = db.scalar(select(Trip.id).where(Trip.id == c.id))             # another division's trip: only that the car is taken
        raise HTTPException(409, f"Clashes with {f'trip #{c.id} ({c.destination}, ' if seen else 'another trip ('}{c.start_at:%d %b %H:%M}). Save again with force to double-book.")
    t.vehicle_id, t.driver, t.purpose, t.origin, t.destination = b.vehicle_id, drv, b.purpose[:300], b.origin[:200], b.destination[:300]
    t.passengers, t.pax, t.requested_by, t.start_at, t.end_at, t.recurring, t.notes = b.passengers[:90], b.pax, b.requested_by.lower(), st, en, b.recurring[:64], b.notes
    db.add(t); db.flush()
    if drv:
        _notify(db, [drv], f"Trip: {t.destination or t.purpose}", f"{st:%a %d %b %H:%M} · {v.plate if v else 'vehicle to be assigned'}" if st else (v.plate if v else ""), "/fleet")
    return t


@router.put("/trips")
def put_trip(b: TripIn, req: Request, p=Depends(_need_admin), db: DB = Depends(get_db)):
    t = _make_trip(db, b, p.username)
    audit(db, p.username, "fleet.trip", str(t.id), {}, client_ip(req))
    db.commit()
    return {"ok": True, "id": t.id}


def _my_trip(db, tid, p):
    t = db.get(Trip, tid)
    if not t:
        raise HTTPException(404)
    if not (_admin(p) or t.driver == p.username.lower()):
        raise HTTPException(403, "This is not your trip.")
    return t


class StartIn(BaseModel):
    odometer: int = Field(ge=0)
    checks: dict = Field(default_factory=dict)      # item -> ok|fail|na (the pre-trip check)
    notes: str = ""


def _record_check(db, v: Vehicle, by, items: dict, odo, notes, trip_id=None):
    items = {k: str(val) for k, val in (items or {}).items() if str(val) in ("ok", "fail", "na")}
    fails = [k for k, val in items.items() if val == "fail"]
    c = VehicleCheck(vehicle_id=v.id, trip_id=trip_id, by=by, items=items, ok=not fails, odometer=odo, notes=notes[:2000])
    db.add(c)
    for f in fails:
        crit = f in ("Brakes", "Tyres & wheel nuts", "Seat belts", "Lights & indicators")
        db.add(Defect(vehicle_id=v.id, by=by, title=f"Pre-trip check failed: {f}", detail=notes[:2000], severity="critical" if crit else "minor"))
        if crit:
            v.status = "off_road"
    if fails:
        _notify(db, _desk(db, v.division), f"{v.plate}: pre-trip check failed", ", ".join(fails))
    return c, fails


@router.post("/trips/{tid}/start")
def start_trip(tid: int, b: StartIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    t = _my_trip(db, tid, p)
    if t.status != "scheduled":
        raise HTTPException(400, "This trip has already started or ended.")
    v = db.get(Vehicle, t.vehicle_id) if t.vehicle_id else None
    if not v:
        raise HTTPException(400, "No vehicle assigned yet — ask the transport desk.")
    if v.status == "off_road":
        raise HTTPException(400, f"{v.plate} is off the road.")
    if b.odometer < (v.odometer or 0) - 5:
        raise HTTPException(400, f"The odometer reading is lower than the last one ({v.odometer} km).")
    if b.checks:
        _, fails = _record_check(db, v, p.username.lower(), b.checks, b.odometer, b.notes, t.id)
        if v.status == "off_road":
            db.commit()
            raise HTTPException(400, f"Safety items failed ({', '.join(fails)}). {v.plate} is now off the road; the transport desk has been told.")
    t.status, t.started_at, t.odo_start = "started", now(), b.odometer
    v.status, v.odometer = "on_trip", max(v.odometer or 0, b.odometer)
    audit(db, p.username, "fleet.trip_start", str(t.id), {"odo": b.odometer}, client_ip(req))
    db.commit()
    return {"ok": True}


class EndIn(BaseModel):
    odometer: int = Field(ge=0)
    notes: str = ""


@router.post("/trips/{tid}/end")
def end_trip(tid: int, b: EndIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    t = _my_trip(db, tid, p)
    if t.status != "started":
        raise HTTPException(400, "Start the trip first.")
    if t.odo_start is not None and b.odometer < t.odo_start:
        raise HTTPException(400, f"The end reading must be at least the start reading ({t.odo_start} km).")
    if t.odo_start is not None and b.odometer - t.odo_start > 3000:
        raise HTTPException(400, "More than 3000 km on one trip — please check the reading.")
    t.status, t.ended_at, t.odo_end = "done", now(), b.odometer
    t.notes = (t.notes + "\n" + b.notes).strip()[:4000] if b.notes else t.notes
    v = db.get(Vehicle, t.vehicle_id)
    if v:
        v.odometer = max(v.odometer or 0, b.odometer)
        if v.status == "on_trip":
            v.status = "available"
        if v.service_every_km and v.odometer >= (v.last_service_km or 0) + v.service_every_km:
            _notify(db, _desk(db, v.division), f"{v.plate}: service due", f"{v.odometer} km (service every {v.service_every_km} km)")
    if t.requested_by and t.requested_by != p.username.lower():
        _notify(db, [t.requested_by], "Your trip is complete", f"{t.destination} · {(b.odometer - (t.odo_start or b.odometer))} km")
    audit(db, p.username, "fleet.trip_end", str(t.id), {"odo": b.odometer}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.post("/trips/{tid}/cancel")
def cancel_trip(tid: int, b: dict, req: Request, p=Depends(_need_admin), db: DB = Depends(get_db)):
    t = db.get(Trip, tid)
    if not t or t.status not in ("scheduled", "started"):
        raise HTTPException(400, "This trip can't be cancelled.")
    t.status, t.notes = "cancelled", (t.notes + "\nCancelled: " + str(b.get("reason") or "")).strip()
    v = db.get(Vehicle, t.vehicle_id) if t.vehicle_id else None
    if v and v.status == "on_trip":
        v.status = "available"
    _notify(db, [x for x in (t.driver, t.requested_by) if x], "Trip cancelled", f"{t.destination} · {b.get('reason') or ''}")
    audit(db, p.username, "fleet.trip_cancel", str(t.id), {}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== fuel, checks, defects
@router.get("/fuel")
def fuel(vehicle_id: int | None = None, days: int = Query(90, le=730), p=Depends(current), db: DB = Depends(get_db)):
    q = select(FuelLog).where(FuelLog.at >= now() - timedelta(days=days)).order_by(FuelLog.at.desc())
    if vehicle_id:
        q = q.where(FuelLog.vehicle_id == vehicle_id)
    if not _admin(p):
        q = q.where(FuelLog.by == p.username.lower())
    vm = _vmap(db)
    return {"items": [{"id": f.id, "vehicle_id": f.vehicle_id, "vehicle": vm[f.vehicle_id].plate if f.vehicle_id in vm else "", "at": _iso(f.at), "by": f.by,
                       "litres": f.litres, "cost": f.cost, "currency": f.currency, "odometer": f.odometer, "station": f.station, "full_tank": f.full_tank,
                       "request_id": f.request_id} for f in db.scalars(q.limit(1000))]}


class FuelIn(BaseModel):
    vehicle_id: int
    litres: float = Field(gt=0, le=2000)
    cost: float = Field(0, ge=0)
    currency: str = ""
    odometer: int | None = Field(None, ge=0)
    station: str = ""
    full_tank: bool = True


@router.post("/fuel")
def add_fuel(b: FuelIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not (_admin(p) or _is_driver(db, p)):
        raise HTTPException(403, "Only drivers and the transport desk log fuel.")
    v = db.get(Vehicle, b.vehicle_id)
    if not v:
        raise HTTPException(404, "No such vehicle.")
    db.add(FuelLog(vehicle_id=v.id, by=p.username.lower(), litres=b.litres, cost=b.cost, currency=b.currency[:8], odometer=b.odometer, station=b.station[:200], full_tank=b.full_tank))
    if b.odometer and v.odometer and not (v.odometer - 50 <= b.odometer <= v.odometer + 3000):
        raise HTTPException(400, f"Odometer {b.odometer} km does not fit this vehicle (last known {v.odometer} km). Check the reading.")
    if b.odometer:
        v.odometer = max(v.odometer or 0, b.odometer)
    audit(db, p.username, "fleet.fuel", v.plate, {"l": b.litres}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/checklist")
def checklist(p=Depends(current)):
    return {"items": CHECK_ITEMS}


class CheckIn(BaseModel):
    vehicle_id: int
    items: dict
    odometer: int | None = None
    notes: str = ""


@router.post("/checks")
def add_check(b: CheckIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not (_admin(p) or _is_driver(db, p)):
        raise HTTPException(403, "Only drivers and the transport desk record vehicle checks.")
    v = db.get(Vehicle, b.vehicle_id)
    if not v:
        raise HTTPException(404)
    c, fails = _record_check(db, v, p.username.lower(), b.items, b.odometer, b.notes)
    db.commit()
    return {"ok": True, "failed": fails, "off_road": v.status == "off_road"}


@router.get("/checks")
def checks(vehicle_id: int | None = None, days: int = Query(30, le=366), p=Depends(current), db: DB = Depends(get_db)):
    q = select(VehicleCheck).where(VehicleCheck.at >= now() - timedelta(days=days)).order_by(VehicleCheck.at.desc())
    if vehicle_id:
        q = q.where(VehicleCheck.vehicle_id == vehicle_id)
    if not _admin(p):
        q = q.where(VehicleCheck.by == p.username.lower())
    vm = _vmap(db)
    return {"items": [{"id": c.id, "vehicle": vm[c.vehicle_id].plate if c.vehicle_id in vm else "", "vehicle_id": c.vehicle_id, "at": _iso(c.at), "by": c.by,
                       "ok": c.ok, "items": c.items, "odometer": c.odometer, "notes": c.notes} for c in db.scalars(q.limit(500))]}


@router.get("/defects")
def defects(status: str = "open,in_repair", p=Depends(current), db: DB = Depends(get_db)):
    q = select(Defect).where(Defect.status.in_(status.split(","))).order_by(Defect.at.desc())
    if not _admin(p):
        q = q.where(Defect.by == p.username.lower())
    vm = _vmap(db)
    return {"items": [{"id": d.id, "vehicle_id": d.vehicle_id, "vehicle": vm[d.vehicle_id].plate if d.vehicle_id in vm else "", "at": _iso(d.at), "by": d.by,
                       "title": d.title, "detail": d.detail, "severity": d.severity, "status": d.status, "cost": d.cost, "fixed_at": _iso(d.fixed_at),
                       "request_id": d.request_id} for d in db.scalars(q.limit(500))]}


class DefIn(BaseModel):
    vehicle_id: int
    title: str = Field(min_length=2, max_length=300)
    detail: str = ""
    severity: str = Field("minor", pattern="^(minor|major|critical)$")


@router.post("/defects")
def add_defect(b: DefIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    v = db.get(Vehicle, b.vehicle_id)
    if not v:
        raise HTTPException(404)
    d = Defect(vehicle_id=v.id, by=p.username.lower(), title=b.title, detail=b.detail[:4000], severity=b.severity)
    db.add(d)
    if b.severity == "critical":
        v.status = "off_road"
    _notify(db, _desk(db, v.division), f"{v.plate}: {b.severity} defect", b.title)
    audit(db, p.username, "fleet.defect", v.plate, {"sev": b.severity}, client_ip(req))
    db.commit()
    return {"ok": True, "id": d.id}


@router.put("/defects/{did}")
def put_defect(did: int, b: dict, req: Request, p=Depends(_need_admin), db: DB = Depends(get_db)):
    d = db.get(Defect, did)
    if not d:
        raise HTTPException(404)
    st = str(b.get("status") or d.status)
    if st not in ("open", "in_repair", "fixed"):
        raise HTTPException(400, "Unknown status")
    d.status = st
    if b.get("cost") not in (None, ""):
        try:
            d.cost = max(0.0, float(b["cost"]))
        except (TypeError, ValueError):
            raise HTTPException(400, "The cost must be a number.")
    if st == "fixed":
        d.fixed_at = now()
        v = db.get(Vehicle, d.vehicle_id)
        still = db.scalar(select(Defect.id).where(Defect.vehicle_id == d.vehicle_id, Defect.id != d.id, Defect.severity == "critical", Defect.status != "fixed").limit(1))
        if v and v.status == "off_road" and not still:
            v.status = "available"
        if b.get("service"):
            v.last_service_km, v.last_service_on = v.odometer, date.today()
    audit(db, p.username, "fleet.defect_update", str(did), {"status": st}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== overview
def _expiring(db, within=30):
    today, lim, out = date.today(), date.today() + timedelta(days=within), []
    for v in db.scalars(select(Vehicle).where(Vehicle.status != "retired")):
        for k, lab in (("insurance_until", "Insurance"), ("registration_until", "Registration"), ("permit_until", "Permit")):
            d = getattr(v, k)
            if d and d <= lim:
                out.append({"what": f"{v.plate} · {lab}", "until": d.isoformat(), "days": (d - today).days, "vehicle_id": v.id})
        if v.service_every_km and v.odometer >= (v.last_service_km or 0) + v.service_every_km - 500:
            out.append({"what": f"{v.plate} · Service", "until": None, "days": None, "km_left": (v.last_service_km or 0) + v.service_every_km - v.odometer, "vehicle_id": v.id})
    for d in db.scalars(select(Driver).where(Driver.active.is_(True))):
        if d.licence_until and d.licence_until <= lim:
            out.append({"what": f"{d.name} · Driving licence", "until": d.licence_until.isoformat(), "days": (d.licence_until - today).days, "driver": d.username})
    return sorted(out, key=lambda x: (x.get("days") if x.get("days") is not None else 9999))


@router.get("/overview")
def overview(p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        me = p.username.lower()
        mine = db.scalars(select(Trip).where(Trip.driver == me, Trip.status.in_(["scheduled", "started"])).order_by(Trip.start_at)).all()
        return {"admin": False, "is_driver": _is_driver(db, p), "my_trips": [_trip(t, _vmap(db)) for t in mine]}
    vs = db.scalars(select(Vehicle)).all()
    by = {}
    for v in vs:
        by[v.status] = by.get(v.status, 0) + 1
    month0 = now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    fuel = db.execute(select(FuelLog.vehicle_id, func.sum(FuelLog.litres), func.sum(FuelLog.cost)).where(FuelLog.at >= month0).group_by(FuelLog.vehicle_id)).all()
    km = db.execute(select(Trip.vehicle_id, func.sum(Trip.odo_end - Trip.odo_start)).where(Trip.status == "done", Trip.ended_at >= month0).group_by(Trip.vehicle_id)).all()
    kmd = {k: x or 0 for k, x in km}
    vm = {v.id: v for v in vs}
    d0 = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    today = db.scalars(select(Trip).where(Trip.start_at >= d0, Trip.start_at < d0 + timedelta(days=1)).order_by(Trip.start_at)).all()
    return {"admin": True, "is_driver": _is_driver(db, p), "vehicles": len(vs), "by_status": by,
            "drivers": db.scalar(select(func.count()).select_from(Driver).where(Driver.active.is_(True))) or 0,
            "trips_today": [_trip(t, vm) for t in today],
            "unassigned": db.scalar(select(func.count()).select_from(Trip).where(Trip.status == "scheduled", (Trip.vehicle_id.is_(None)) | (Trip.driver == ""))) or 0,
            "open_defects": db.scalar(select(func.count()).select_from(Defect).where(Defect.status != "fixed")) or 0,
            "expiring": _expiring(db),
            "fuel_month": [{"vehicle": vm[v].plate if v in vm else "", "litres": round(l or 0, 1), "cost": round(c or 0, 2), "km": kmd.get(v, 0),
                            "km_per_litre": round(kmd.get(v, 0) / l, 2) if l and kmd.get(v) else None} for v, l, c in fuel]}


# ================================================================== workflow hooks
@wf.hook("fleet_trip")
def _hook_trip(db, r, actor):
    """Vehicle / trip request: the desk's step fills vehicle + driver → a scheduled trip."""
    d = r.data
    b = TripIn(vehicle_id=int(d["vehicle"]) if str(d.get("vehicle") or "").isdigit() else None, driver=str(d.get("driver") or ""),
               purpose=str(d.get("purpose") or r.title), origin=str(d.get("origin") or ""), destination=str(d.get("destination") or ""),
               passengers=[x for x in str(d.get("passengers") or "").replace("\n", ",").split(",") if x.strip()][:90],
               pax=int(float(d.get("pax") or 1)), requested_by=r.requester, start_at=str(d.get("depart_at") or "") or None,
               end_at=str(d.get("return_at") or "") or None, notes=f"From request {r.ref}", force=True)
    t = _make_trip(db, b, actor, r.id)
    r.data = {**r.data, "trip_id": t.id}


@wf.hook("fleet_fuel")
def _hook_fuel(db, r, actor):
    d = r.data
    if not str(d.get("vehicle") or "").isdigit():
        return
    db.add(FuelLog(vehicle_id=int(d["vehicle"]), by=r.requester, litres=float(d.get("litres") or 0), cost=float(d.get("amount") or 0),
                   currency=str(d.get("currency") or ""), odometer=int(float(d["odometer"])) if d.get("odometer") else None, station=str(d.get("station") or ""), request_id=r.id))


@wf.hook("fleet_defect")
def _hook_defect(db, r, actor):
    d = r.data
    if not str(d.get("vehicle") or "").isdigit():
        return
    v = db.get(Vehicle, int(d["vehicle"]))
    if not v:
        return
    sev = str(d.get("severity") or "minor").lower()
    sev = sev if sev in ("minor", "major", "critical") else "minor"
    db.add(Defect(vehicle_id=v.id, by=r.requester, title=str(d.get("title") or r.title)[:300], detail=str(d.get("detail") or ""), severity=sev, request_id=r.id))
    if sev == "critical":
        v.status = "off_road"
    _notify(db, _desk(db, v.division), f"{v.plate}: {sev} defect reported", str(d.get("title") or r.title))


# ================================================================== daily expiry notices
def loop():
    time.sleep(120)
    while True:
        try:
            with SessionLocal() as db:
                s = db.get(Setting, "fleet_last_notice")
                today = date.today().isoformat()
                if not s or (s.value or {}).get("day") != today:
                    desk = [n.lower() for n in _desk(db)]
                    for u in db.scalars(select(User).where(func.lower(User.username).in_(desk))).unique().all() if desk else []:
                        with divs.as_person(db, authz.principal(db, u)):      # each desk hears about its own division's cars only
                            items = [x for x in _expiring(db) if x.get("days") is None or x["days"] in (30, 14, 7, 3, 1, 0) or x["days"] < 0]
                        if items:
                            _notify(db, [u.username.lower()], f"Fleet: {len(items)} item{'s' if len(items) > 1 else ''} need attention",
                                    "; ".join(f"{x['what']} ({'expired' if (x.get('days') or 0) < 0 else str(x['days']) + ' d' if x.get('days') is not None else str(x.get('km_left')) + ' km left'})" for x in items[:8]))
                    s = s or Setting(key="fleet_last_notice")
                    s.value = {"day": today}
                    db.add(s)
                    db.commit()
        except Exception:
            log.exception("fleet loop failed")
        time.sleep(3600)
