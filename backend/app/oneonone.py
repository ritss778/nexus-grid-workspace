"""1:1 meetings between a line manager and a direct report (22 Dec 2026).

A shared, private running agenda: both add topics before the meeting, write notes during it and tick off agreed actions.
Private to the two people: not HR, not admins. Only the person's line manager (hr.lm_map) can start a 1:1 series with them;
after that both may edit. Rows are registered with the division guard (report = the person it is about, manager = also their own)."""
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Date, DateTime, String, Text, func, or_, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, hr
from .auth import current
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/one-on-ones")


class OneOnOne(Base):
    __tablename__ = "one_on_ones"
    id: Mapped[int] = mapped_column(primary_key=True)
    manager: Mapped[str] = mapped_column(String(128), index=True)
    report: Mapped[str] = mapped_column(String(128), index=True)
    day: Mapped[date] = mapped_column(Date)
    agenda: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    actions: Mapped[list] = mapped_column(JSON, default=list)           # [{"text", "owner": "manager"|"report", "done"}]
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(OneOnOne, who=OneOnOne.report, own=(OneOnOne.manager,))


def _me(p) -> str:
    return p.username.lower()


def _name(db, u: str) -> str:
    return db.scalar(select(User.display_name).where(func.lower(User.username) == u).execution_options(all_divisions=True)) or u


def _reports(db, p) -> list[str]:
    me = _me(p)
    return sorted({u.lower() for u, m in hr.lm_map(db).items() if (m or "").lower() == me and u.lower() != me})


def _mine(db, p, oid: int) -> OneOnOne:
    me = _me(p)
    o = db.scalar(select(OneOnOne).where(OneOnOne.id == oid, or_(OneOnOne.manager == me, OneOnOne.report == me)).execution_options(all_divisions=True))
    if not o:
        raise HTTPException(404, "Not found.")
    return o


def _view(db, o: OneOnOne, me: str) -> dict:
    other = o.report if o.manager == me else o.manager
    return {"id": o.id, "day": o.day.isoformat(), "agenda": o.agenda, "notes": o.notes, "actions": o.actions or [],
            "role": "manager" if o.manager == me else "report", "with": other, "with_name": _name(db, other)}


@router.get("")
def listing(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = _me(p)
    rows = db.scalars(select(OneOnOne).where(or_(OneOnOne.manager == me, OneOnOne.report == me)).execution_options(all_divisions=True)
                      .order_by(OneOnOne.day.desc(), OneOnOne.id.desc()).limit(200)).all()
    mgr = hr.line_manager(db, me)
    return {"items": [_view(db, o, me) for o in rows],
            "reports": [{"username": u, "name": _name(db, u)} for u in _reports(db, p)],
            "manager": {"username": mgr.lower(), "name": _name(db, mgr.lower())} if mgr else None}


class NewIn(BaseModel):
    report: str = Field(max_length=128)
    day: date


@router.post("")
def create(b: NewIn, p=Depends(current), db: DB = Depends(get_db)):
    r = b.report.strip().lower()
    if r not in _reports(db, p):
        raise HTTPException(403, "You can start 1:1s only with your direct reports.")
    o = OneOnOne(manager=_me(p), report=r, day=b.day, actions=[])
    # carry over the actions not done yet from the last meeting with this person
    last = db.scalar(select(OneOnOne).where(OneOnOne.manager == _me(p), OneOnOne.report == r).execution_options(all_divisions=True)
                     .order_by(OneOnOne.day.desc(), OneOnOne.id.desc()).limit(1))
    if last:
        o.actions = [a for a in (last.actions or []) if not a.get("done")]
    db.add(o)
    db.commit()
    try:
        from .personal import notify
        notify(db, [r], "info", f"🗓️ 1:1 with {_name(db, _me(p))} on {b.day.isoformat()}", "Add the topics you want to talk about.", "/one-on-ones")
        db.commit()
    except Exception:                            # noqa: BLE001
        pass
    return {"ok": True, "id": o.id}


class Action(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    owner: str = Field("report", pattern="^(manager|report)$")
    done: bool = False


class EditIn(BaseModel):
    day: date | None = None
    agenda: str = Field("", max_length=6000)
    notes: str = Field("", max_length=12000)
    actions: list[Action] = Field(default_factory=list, max_length=40)


@router.put("/{oid}")
def edit(oid: int, b: EditIn, p=Depends(current), db: DB = Depends(get_db)):
    o = _mine(db, p, oid)
    if b.day and o.manager == _me(p):
        o.day = b.day
    o.agenda, o.notes, o.actions = b.agenda, b.notes, [a.model_dump() for a in b.actions]
    db.commit()
    return {"ok": True}


@router.delete("/{oid}")
def remove(oid: int, p=Depends(current), db: DB = Depends(get_db)):
    o = _mine(db, p, oid)
    if o.manager != _me(p):
        raise HTTPException(403, "Only the manager can delete a 1:1.")
    db.delete(o)
    db.commit()
    return {"ok": True}
