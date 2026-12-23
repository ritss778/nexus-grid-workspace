"""IT operations: the on-call rota and change requests (22 Dec 2026).

On-call: IT plans who is on call each week (and a backup). Everyone signed in can see who is on call right now and their
extension, so urgent IT problems reach a person. Only IT (dashboard admins and site administrators) edits the rota.

Change requests: before IT changes a system (firewall, server, network, a big update) it writes down what, when, how risky
and how to undo it. Dashboard admins approve; the calendar shows what is planned. Visible to IT only."""
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Date, DateTime, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/itops")
TZ = teams.tz()
RISKS = ("low", "medium", "high")
STATES = ("draft", "pending", "approved", "rejected", "done", "failed", "cancelled")


class OnCall(Base):
    __tablename__ = "it_oncall"
    __table_args__ = (UniqueConstraint("week"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    week: Mapped[date] = mapped_column(Date, index=True)               # the Monday the week starts
    primary: Mapped[str] = mapped_column(String(128))
    backup: Mapped[str] = mapped_column(String(128), default="")
    note: Mapped[str] = mapped_column(String(200), default="")
    by: Mapped[str] = mapped_column(String(128), default="")


class Change(Base):
    __tablename__ = "it_changes"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    systems: Mapped[str] = mapped_column(String(300), default="")
    risk: Mapped[str] = mapped_column(String(8), default="low")
    start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    plan: Mapped[str] = mapped_column(Text, default="")
    rollback: Mapped[str] = mapped_column(Text, default="")
    impact: Mapped[str] = mapped_column(Text, default="")
    state: Mapped[str] = mapped_column(String(12), default="pending")
    requester: Mapped[str] = mapped_column(String(128))
    approver: Mapped[str] = mapped_column(String(128), default="")
    outcome: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


def _it(p) -> bool:
    return p.superadmin or p.role in ("admin", "siteadmin")


def _approver(p) -> bool:
    return p.superadmin or p.role == "admin"


def _need_it(p):
    if not _it(p):
        raise HTTPException(403, "This is for IT.")


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _people(db, names) -> dict:
    from . import modules
    ph = modules.get("phone")                    # extensions are a nice extra: without the phone module the rota still works
    try:
        ext = ph.lines(db) if ph else {}
    except Exception:                            # noqa: BLE001
        ext = {}
    rows = db.execute(select(func.lower(User.username), User.display_name).where(func.lower(User.username).in_(set(names) or {""}))
                      .execution_options(all_divisions=True)).all()
    return {u: {"username": u, "name": n or u, "ext": ext.get(u, "")} for u, n in rows}


# ------------------------------------------------------------------ on-call
@router.get("/oncall/now")
def oncall_now(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """For everyone: who to call for urgent IT problems this week (IT staff names are not private)."""
    wk = _monday(datetime.now(TZ).date())
    r = db.scalar(select(OnCall).where(OnCall.week == wk))
    if not r:
        return {"week": wk.isoformat(), "primary": None, "backup": None}
    ppl = _people(db, {r.primary, r.backup} - {""})
    return {"week": wk.isoformat(), "primary": ppl.get(r.primary), "backup": ppl.get(r.backup) if r.backup else None, "note": r.note}


@router.get("/oncall")
def rota(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    wk = _monday(datetime.now(TZ).date())
    rows = db.scalars(select(OnCall).where(OnCall.week >= wk - timedelta(weeks=4)).order_by(OnCall.week).limit(40)).all()
    ppl = _people(db, {x for r in rows for x in (r.primary, r.backup) if x})
    it_people = db.execute(select(func.lower(User.username), User.display_name).where(User.enabled.is_(True), User.in_ad.is_(True),
                           func.lower(User.ou_path).like("%it department%")).execution_options(all_divisions=True).order_by(User.display_name)).all()
    return {"this_week": wk.isoformat(), "can_edit": _it(p),
            "weeks": [{"week": r.week.isoformat(), "primary": ppl.get(r.primary, {"username": r.primary, "name": r.primary, "ext": ""}),
                       "backup": ppl.get(r.backup) if r.backup else None, "note": r.note} for r in rows],
            "it_people": [{"username": u, "name": n or u} for u, n in it_people]}


class WeekIn(BaseModel):
    week: date
    primary: str = Field(min_length=2, max_length=128)
    backup: str = Field("", max_length=128)
    note: str = Field("", max_length=200)


@router.put("/oncall")
def set_week(b: WeekIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    wk = _monday(b.week)
    names = {b.primary.lower(), b.backup.lower()} - {""}
    found = set(db.scalars(select(func.lower(User.username)).where(func.lower(User.username).in_(names), User.enabled.is_(True)).execution_options(all_divisions=True)))
    if names - found:
        raise HTTPException(404, "Unknown person.")
    r = db.scalar(select(OnCall).where(OnCall.week == wk)) or OnCall(week=wk)
    r.primary, r.backup, r.note, r.by = b.primary.lower(), b.backup.lower(), b.note.strip(), p.username
    db.add(r)
    audit(db, p.username, "itops.oncall", wk.isoformat(), {"primary": r.primary, "backup": r.backup}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/oncall/{week}")
def clear_week(week: date, p=Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    r = db.scalar(select(OnCall).where(OnCall.week == _monday(week)))
    if r:
        db.delete(r)
        db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ change requests
def _chg(c: Change, names: dict) -> dict:
    return {"id": c.id, "title": c.title, "systems": c.systems, "risk": c.risk, "start": c.start.isoformat(), "end": c.end.isoformat(),
            "plan": c.plan, "rollback": c.rollback, "impact": c.impact, "state": c.state, "outcome": c.outcome,
            "requester": c.requester, "requester_name": names.get(c.requester, c.requester), "approver": c.approver,
            "approver_name": names.get(c.approver, c.approver) if c.approver else ""}


@router.get("/changes")
def changes(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    rows = db.scalars(select(Change).where(Change.end > now() - timedelta(days=60)).order_by(Change.start).limit(300)).all()
    names = {k: v["name"] for k, v in _people(db, {x for c in rows for x in (c.requester, c.approver) if x}).items()}
    return {"items": [_chg(c, names) for c in rows], "can_approve": _approver(p), "me": p.username.lower(), "risks": RISKS, "states": STATES}


class ChangeIn(BaseModel):
    title: str = Field(min_length=3, max_length=160)
    systems: str = Field("", max_length=300)
    risk: str = Field("low", pattern="^(low|medium|high)$")
    start: datetime
    end: datetime
    plan: str = Field("", max_length=6000)
    rollback: str = Field(min_length=3, max_length=6000)          # no undo plan, no change
    impact: str = Field("", max_length=3000)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=TZ)


@router.post("/changes")
def add_change(b: ChangeIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    s, e = _aware(b.start), _aware(b.end)
    if e <= s:
        raise HTTPException(400, "The end must be after the start.")
    c = Change(title=b.title.strip(), systems=b.systems.strip(), risk=b.risk, start=s.astimezone(timezone.utc), end=e.astimezone(timezone.utc),
               plan=b.plan.strip(), rollback=b.rollback.strip(), impact=b.impact.strip(), requester=p.username.lower(), state="pending")
    db.add(c)
    db.flush()
    audit(db, p.username, "itops.change_add", c.title, {"risk": c.risk}, client_ip(req))
    db.commit()
    return {"ok": True, "id": c.id}


class StateIn(BaseModel):
    state: str = Field(pattern="^(approved|rejected|done|failed|cancelled)$")
    outcome: str = Field("", max_length=3000)


@router.post("/changes/{cid}/state")
def set_state(cid: int, b: StateIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need_it(p)
    c = db.get(Change, cid)
    if not c:
        raise HTTPException(404, "Not found.")
    me = p.username.lower()
    if b.state in ("approved", "rejected"):
        if not _approver(p):
            raise HTTPException(403, "Only dashboard administrators approve changes.")
        if c.requester == me and not p.superadmin:
            raise HTTPException(403, "Someone else must approve your own change.")
        if c.state != "pending":
            raise HTTPException(409, "Only a pending change can be approved or rejected.")
        c.approver = me
    elif b.state == "cancelled":
        if c.requester != me and not _approver(p):
            raise HTTPException(403, "Only the requester or an administrator can cancel.")
        if c.state not in ("pending", "approved", "draft"):
            raise HTTPException(409, "This change is already finished.")
    else:                                          # done / failed
        if c.state != "approved":
            raise HTTPException(409, "Only an approved change can be marked done or failed.")
        if c.requester != me and not _approver(p):
            raise HTTPException(403, "Only the requester or an administrator can close it.")
    c.state, c.outcome = b.state, (b.outcome.strip() or c.outcome)
    audit(db, p.username, f"itops.change_{b.state}", c.title, None, client_ip(req))
    db.commit()
    return {"ok": True}
