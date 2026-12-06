"""Company calendar: public holidays (fixed-date ones are seeded; moon-based ones such as Eid are added by HR when announced),
company events and deadlines."""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz
from .auth import audit, current
from .db import get_db, session_scope
from .models import CalEvent

router = APIRouter(prefix="/api")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
KINDS = ("holiday", "event", "deadline")
SITES = ("All",) + tuple(S.structure.get("locations", []))
# (month, day, title, site) — only dates that never move
FIXED = [(1, 1, "New Year's Day", "All")]          # HR adds the organisation's own public holidays on the calendar page


def seed():
    with session_scope() as db:
        if db.scalar(select(CalEvent.id).where(CalEvent.seeded.is_(True)).limit(1)):
            return
        for yr in (date.today().year, date.today().year + 1):
            for m, d, t, s in FIXED:
                db.add(CalEvent(title=t, day=date(yr, m, d), kind="holiday", site=s, seeded=True, note="Fixed-date holiday. Moon-based holidays (Eid etc.) are added by HR once announced."))


def _poster(p):
    return authz.can(p, "feature:announce", "full")


class EventIn(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    day: date
    end_day: date | None = None
    kind: str = "event"
    site: str = "All"
    note: str = Field("", max_length=400)


def _view(e: CalEvent):
    return {"id": e.id, "title": e.title, "day": e.day.isoformat(), "end": (e.end_day or e.day).isoformat(), "kind": e.kind, "site": e.site, "note": e.note, "seeded": e.seeded}


@router.get("/calendar")
def events(frm: str | None = None, to: str | None = None, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    today = datetime.now(TZ).date()
    a = date.fromisoformat(frm) if frm else today.replace(day=1)
    b = date.fromisoformat(to) if to else a + timedelta(days=42)
    if (b - a).days > 400:
        raise HTTPException(422, "Ask for at most a year at a time.")
    rows = db.scalars(select(CalEvent).where(CalEvent.day <= b, or_(CalEvent.end_day >= a, (CalEvent.end_day.is_(None)) & (CalEvent.day >= a))).order_by(CalEvent.day, CalEvent.id)).all()
    return {"poster": _poster(p), "today": today.isoformat(), "items": [_view(e) for e in rows], "kinds": KINDS, "sites": SITES}


def upcoming(db: DB, n: int = 4, days: int = 45):
    today = datetime.now(TZ).date()
    rows = db.scalars(select(CalEvent).where(CalEvent.day >= today, CalEvent.day <= today + timedelta(days=days)).order_by(CalEvent.day, CalEvent.id).limit(n)).all()
    return [{**_view(e), "in_days": (e.day - today).days} for e in rows]


@router.post("/calendar")
def add_event(body: EventIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't add calendar events.")
    if body.kind not in KINDS or body.site not in SITES:
        raise HTTPException(422, "Unknown kind or site.")
    if body.end_day and body.end_day < body.day:
        raise HTTPException(422, "The end can't be before the start.")
    e = CalEvent(title=body.title.strip(), day=body.day, end_day=body.end_day, kind=body.kind, site=body.site, note=body.note, created_by=p.username)
    db.add(e); audit(db, p.username, "calendar.add", e.title); db.commit()
    return _view(e)


@router.delete("/calendar/{eid}")
def del_event(eid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't remove calendar events.")
    e = db.get(CalEvent, eid)
    if not e:
        raise HTTPException(404, "Not found.")
    audit(db, p.username, "calendar.delete", e.title); db.delete(e); db.commit()
    return {"ok": True}
