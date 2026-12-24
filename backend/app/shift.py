"""Shift handover log — for plants, warehouses and any 24/7 desk (security, IT, transport).

Each entry: site, area (line, warehouse, gate …), shift (A/B/C or day/night), what happened, open problems, safety status,
production numbers (free key → value pairs the site chooses), and the person taking over, who is told and acknowledges it.
Anyone can read their own site's log; writing needs a sign-in (field staff often share a tablet: on_behalf_of names the lead).
"""
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Date, DateTime, Integer, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import teams
from .auth import audit, client_ip, current
from . import divs
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/shift")


class ShiftLog(Base):
    __tablename__ = "shift_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    site: Mapped[str] = mapped_column(String(32), default="", index=True)
    area: Mapped[str] = mapped_column(String(64), default="")
    shift: Mapped[str] = mapped_column(String(16), default="")
    author: Mapped[str] = mapped_column(String(128), default="")
    author_name: Mapped[str] = mapped_column(String(256), default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    issues: Mapped[str] = mapped_column(Text, default="")
    safety: Mapped[str] = mapped_column(String(16), default="ok")       # ok · near_miss · incident
    safety_note: Mapped[str] = mapped_column(Text, default="")
    numbers: Mapped[dict] = mapped_column(JSON, default=dict)          # {"Billets (t)": 42, "Downtime (min)": 15}
    staff_present: Mapped[int | None] = mapped_column(Integer, nullable=True)
    handed_to: Mapped[str] = mapped_column(String(128), default="")
    acked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(ShiftLog, who=ShiftLog.author, own=(ShiftLog.handed_to,))


def _iso(d):
    return d.isoformat() if d else None


def _row(s: ShiftLog):
    return {"id": s.id, "day": _iso(s.day), "site": s.site, "area": s.area, "shift": s.shift, "author": s.author, "author_name": s.author_name,
            "summary": s.summary, "issues": s.issues, "safety": s.safety, "safety_note": s.safety_note, "numbers": s.numbers,
            "staff_present": s.staff_present, "handed_to": s.handed_to, "acked_at": _iso(s.acked_at), "at": _iso(s.at)}


@router.get("/logs")
def logs(site: str = "", area: str = "", days: int = Query(14, le=366), mine: bool = False, p=Depends(current), db: DB = Depends(get_db)):
    q = select(ShiftLog).where(ShiftLog.day >= date.today() - timedelta(days=days)).order_by(ShiftLog.day.desc(), ShiftLog.at.desc())
    if site:
        q = q.where(ShiftLog.site == site)
    if area:
        q = q.where(ShiftLog.area == area)
    if mine:
        u = p.username.lower()
        q = q.where((ShiftLog.author == u) | (ShiftLog.handed_to == u))
    rows = db.scalars(q.limit(500)).all()
    sites = sorted({x for (x,) in db.execute(select(ShiftLog.site).distinct()) if x})
    areas = sorted({x for (x,) in db.execute(select(ShiftLog.area).distinct()) if x})
    pending = db.scalars(select(ShiftLog).where(ShiftLog.handed_to == p.username.lower(), ShiftLog.acked_at.is_(None))).all()
    return {"items": [_row(s) for s in rows], "sites": sites, "areas": areas, "to_ack": [_row(s) for s in pending]}


class LogIn(BaseModel):
    day: str | None = None
    site: str = Field(min_length=1, max_length=32)
    area: str = Field("", max_length=64)
    shift: str = Field("", max_length=16)
    summary: str = Field(min_length=2, max_length=8000)
    issues: str = Field("", max_length=8000)
    safety: str = Field("ok", pattern="^(ok|near_miss|incident)$")
    safety_note: str = Field("", max_length=4000)
    numbers: dict = Field(default_factory=dict)
    staff_present: int | None = Field(None, ge=0, le=5000)
    handed_to: str = ""


@router.post("/logs")
def add(b: LogIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    nums = {str(k)[:60]: v for k, v in list(b.numbers.items())[:30] if isinstance(v, (int, float, str))}
    to = b.handed_to.strip().lower()
    if to and not db.scalar(select(User.id).where(func.lower(User.username) == to)):
        raise HTTPException(400, "Choose the person taking over from the list.")
    divs.check_people(db, p, [to])
    if b.safety != "ok" and not b.safety_note.strip():
        raise HTTPException(400, "Describe the near miss or incident.")
    try:
        day = date.fromisoformat(b.day) if b.day else date.today()
    except ValueError:
        raise HTTPException(400, "The date is not valid.")
    s = ShiftLog(day=day, site=b.site, area=b.area, shift=b.shift, author=p.username.lower(),
                 author_name=p.name, summary=b.summary, issues=b.issues, safety=b.safety, safety_note=b.safety_note, numbers=nums,
                 staff_present=b.staff_present, handed_to=to)
    db.add(s)
    from .personal import notify
    if to:
        notify(db, [to], "shift", f"Shift handover from {p.name}", f"{b.site} {b.area} {b.shift}: {b.summary[:160]}", "/shift")
    if b.safety != "ok":
        from . import workflows as wf
        notify(db, wf.resolve(db, teams.teams("Operations", "Safety", "Management"), wf.WfRequest(division=p.division or "", requester=p.username.lower())), "safety",
               f"{'Incident' if b.safety == 'incident' else 'Near miss'} at {b.site} {b.area}", b.safety_note[:200], "/shift")
    audit(db, p.username, "shift.log", f"{b.site}/{b.area}", {"safety": b.safety}, client_ip(req))
    db.commit()
    return {"ok": True, "id": s.id}


@router.post("/logs/{lid}/ack")
def ack(lid: int, p=Depends(current), db: DB = Depends(get_db)):
    s = db.get(ShiftLog, lid)
    if not s or s.handed_to != p.username.lower():
        raise HTTPException(404)
    s.acked_at = now()
    db.commit()
    return {"ok": True}


@router.get("/summary")
def summary(days: int = Query(30, le=366), p=Depends(current), db: DB = Depends(get_db)):
    """Safety and production at a glance (for management)."""
    rows = db.scalars(select(ShiftLog).where(ShiftLog.day >= date.today() - timedelta(days=days))).all()
    by_site, safety = {}, {"ok": 0, "near_miss": 0, "incident": 0}
    for s in rows:
        safety[s.safety] = safety.get(s.safety, 0) + 1
        b = by_site.setdefault(s.site, {"site": s.site, "logs": 0, "near_miss": 0, "incident": 0, "numbers": {}})
        b["logs"] += 1
        if s.safety != "ok":
            b[s.safety] += 1
        for k, v in (s.numbers or {}).items():
            try:
                b["numbers"][k] = round(b["numbers"].get(k, 0) + float(v), 2)
            except (TypeError, ValueError):
                pass
    last_incident = max((s.day for s in rows if s.safety == "incident"), default=None)
    return {"days": days, "safety": safety, "sites": list(by_site.values()),
            "days_without_incident": (date.today() - last_incident).days if last_incident else days}
