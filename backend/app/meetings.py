"""Meetings & actions — minutes, decisions and the actions that come out of them, followed up until done.

* Anyone signed in can record a meeting; only its organiser and attendees (and superadmins) can see it.
* Publishing the minutes tells every attendee and every action owner (inbox + phone push).
* Each action has one owner and a due date; owners see all their actions in one list (from every meeting, plus
  stand-alone actions someone gave them) and get reminders the day before, on the day and weekly once overdue.
"""
import time, logging
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Date, DateTime, Integer, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from .auth import audit, client_ip, current
from . import divs
from .db import Base, SessionLocal, get_db
from .models import Setting, User, now

log = logging.getLogger("nexus.meetings")
router = APIRouter(prefix="/api/meetings")


class Meeting(Base):
    __tablename__ = "meetings"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(300))
    starts: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    location: Mapped[str] = mapped_column(String(200), default="")
    organiser: Mapped[str] = mapped_column(String(128), index=True)
    organiser_name: Mapped[str] = mapped_column(String(256), default="")
    attendees: Mapped[list] = mapped_column(JSON, default=list)         # usernames (lower case)
    guests: Mapped[str] = mapped_column(String(1000), default="")        # people without an account, free text
    agenda: Mapped[str] = mapped_column(Text, default="")
    minutes: Mapped[str] = mapped_column(Text, default="")
    decisions: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="draft")     # draft · published
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Action(Base):
    __tablename__ = "meeting_actions"
    id: Mapped[int] = mapped_column(primary_key=True)
    meeting_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(500))
    owner: Mapped[str] = mapped_column(String(128), index=True)
    owner_name: Mapped[str] = mapped_column(String(256), default="")
    due: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="open")      # open · done · dropped
    note: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str] = mapped_column(String(128), default="")
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_notice: Mapped[int | None] = mapped_column(Integer, nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


def _iso(d):
    return d.isoformat() if d else None


def _sees(p, m: Meeting) -> bool:
    u = p.username.lower()
    return p.superadmin or m.organiser == u or u in (m.attendees or [])


def _arow(a: Action, mt: str = ""):
    late = a.status == "open" and a.due and a.due < date.today()
    return {"id": a.id, "meeting_id": a.meeting_id, "meeting": mt, "title": a.title, "owner": a.owner, "owner_name": a.owner_name,
            "due": _iso(a.due), "status": a.status, "overdue": bool(late), "note": a.note, "created_by": a.created_by, "done_at": _iso(a.done_at)}


def _names(db, usernames):
    if not usernames:
        return {}
    return {u.username.lower(): u.display_name or u.username for u in
            db.scalars(select(User).where(func.lower(User.username).in_([x.lower() for x in usernames])))}


def _counts(db, ids) -> dict:
    """meeting id -> (open actions, all actions), in one query."""
    out = {}
    for mid, st, n in db.execute(select(Action.meeting_id, Action.status, func.count(Action.id)).where(Action.meeting_id.in_(list(ids) or [0]))
                                 .group_by(Action.meeting_id, Action.status)):
        o, t = out.get(mid, (0, 0))
        out[mid] = (o + (n if st == "open" else 0), t + n)
    return out


def _mrow(db, m: Meeting, full=False, me="", counts=None):
    acts = db.scalars(select(Action).where(Action.meeting_id == m.id).order_by(Action.id)).all() if full else []
    o, t = (counts or {}).get(m.id, (0, 0)) if not full else (sum(1 for a in acts if a.status == "open"), len(acts))
    out = {"id": m.id, "title": m.title, "starts": _iso(m.starts), "location": m.location, "organiser": m.organiser, "organiser_name": m.organiser_name,
           "attendees": m.attendees or [], "status": m.status, "published_at": _iso(m.published_at), "mine": m.organiser == me,
           "actions_open": o, "actions_total": t}
    if full:
        nm = _names(db, m.attendees or [])
        out.update({"attendee_names": [{"username": u, "name": nm.get(u, u)} for u in m.attendees or []], "guests": m.guests,
                    "agenda": m.agenda, "minutes": m.minutes, "decisions": m.decisions, "actions": [_arow(a, m.title) for a in acts]})
    return out


@router.get("")
def meetings(q: str = "", days: int = Query(180, ge=1, le=3650), p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    qq = select(Meeting).where(Meeting.starts >= now() - timedelta(days=days)).order_by(Meeting.starts.desc())
    rows = [m for m in db.scalars(qq.limit(2000)) if _sees(p, m)]
    if q:
        ql = q.lower()
        rows = [m for m in rows if ql in m.title.lower() or ql in (m.agenda or "").lower() or ql in (m.decisions or "").lower()]
    rows = rows[:500]
    cnt = _counts(db, [m.id for m in rows])
    return {"items": [_mrow(db, m, me=u, counts=cnt) for m in rows]}


@router.get("/{mid:int}")
def meeting(mid: int, p=Depends(current), db: DB = Depends(get_db)):
    m = db.get(Meeting, mid)
    if not m or not _sees(p, m):
        raise HTTPException(404)
    return _mrow(db, m, full=True, me=p.username.lower())


class ActIn(BaseModel):
    id: int | None = None
    title: str = Field(min_length=2, max_length=500)
    owner: str = Field(min_length=1, max_length=128)
    due: str | None = None
    status: str = Field("open", pattern="^(open|done|dropped)$")
    note: str = Field("", max_length=4000)


class MeetingIn(BaseModel):
    id: int | None = None
    title: str = Field(min_length=2, max_length=300)
    starts: str
    location: str = Field("", max_length=200)
    attendees: list[str] = Field(default_factory=list, max_length=300)
    guests: str = Field("", max_length=1000)
    agenda: str = Field("", max_length=20000)
    minutes: str = Field("", max_length=100000)
    decisions: str = Field("", max_length=20000)
    actions: list[ActIn] = Field(default_factory=list, max_length=200)


def _date(s):
    try:
        return date.fromisoformat(s[:10]) if s else None
    except ValueError:
        raise HTTPException(400, "Dates must be YYYY-MM-DD.")


def _known(db, names) -> dict:
    want = {x.strip().lower() for x in names if x and x.strip()}
    found = _names(db, want)
    missing = want - set(found)
    if missing:
        raise HTTPException(400, f"Unknown people: {', '.join(sorted(missing)[:5])}. Choose them from the list.")
    return found


@router.put("")
def put_meeting(b: MeetingIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    m = db.get(Meeting, b.id) if b.id else Meeting(organiser=u, organiser_name=p.name)
    if b.id and (not m or not (m.organiser == u or p.superadmin)):
        raise HTTPException(404 if not m or not _sees(p, m) else 403, "Only the organiser can change the minutes.")
    try:
        starts = datetime.fromisoformat(b.starts.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, "Give the meeting's date and time.")
    divs.check_people(db, p, [*b.attendees, *[a.owner for a in b.actions]])
    att = _known(db, b.attendees)
    owners = _known(db, [a.owner for a in b.actions])
    m.title, m.starts, m.location, m.guests = b.title, starts, b.location, b.guests
    m.attendees = sorted(att)
    m.agenda, m.minutes, m.decisions = b.agenda, b.minutes, b.decisions
    db.add(m)
    db.flush()
    keep = set()
    old = {a.id: a for a in db.scalars(select(Action).where(Action.meeting_id == m.id))}
    new_owners = []
    for a_in in b.actions:
        a = old.get(a_in.id) if a_in.id else None
        if a_in.id and not a:
            continue
        if not a:
            a = Action(meeting_id=m.id, created_by=u)
            db.add(a)
        ow = a_in.owner.strip().lower()
        if a.owner != ow:
            new_owners.append(ow)
            a.last_notice = None
        due = _date(a_in.due)
        if due != a.due:
            a.last_notice = None
        a.title, a.owner, a.owner_name, a.due, a.note = a_in.title, ow, owners.get(ow, ow), due, a_in.note
        if a.status != a_in.status:
            a.status = a_in.status
            a.done_at = now() if a_in.status == "done" else None
        db.flush()
        keep.add(a.id)
    for aid, a in old.items():
        if aid not in keep:
            db.delete(a)
    if m.status == "published" and new_owners:
        from .personal import notify
        notify(db, [o for o in new_owners if o != u], "action", f"New action from {m.title}", "See My actions", "/meetings")
    audit(db, p.username, "meeting.save", m.title, {"actions": len(keep)}, client_ip(req))
    db.commit()
    return {"ok": True, "id": m.id}


@router.post("/{mid:int}/publish")
def publish(mid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    m = db.get(Meeting, mid)
    if not m or not (m.organiser == p.username.lower() or p.superadmin):
        raise HTTPException(404)
    from .personal import notify
    acts = db.scalars(select(Action).where(Action.meeting_id == m.id, Action.status == "open")).all()
    first = m.status != "published"
    m.status, m.published_at = "published", now()
    me = p.username.lower()
    notify(db, [x for x in m.attendees or [] if x != me], "meeting", f"Minutes: {m.title}",
           f"{len(acts)} open action{'s' if len(acts) != 1 else ''}" + ("" if first else " · updated"), "/meetings")
    for o in sorted({a.owner for a in acts} - {me}):
        mine = [a.title for a in acts if a.owner == o]
        notify(db, [o], "action", f"{len(mine)} action{'s' if len(mine) != 1 else ''} for you from {m.title}", "; ".join(mine)[:240], "/meetings")
    audit(db, p.username, "meeting.publish", m.title, None, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/{mid:int}")
def delete_meeting(mid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    m = db.get(Meeting, mid)
    if not m or not (m.organiser == p.username.lower() or p.superadmin):
        raise HTTPException(404)
    if m.status == "published" and not p.superadmin:
        raise HTTPException(400, "Published minutes stay on record.")
    for a in db.scalars(select(Action).where(Action.meeting_id == m.id)):
        db.delete(a)
    audit(db, p.username, "meeting.delete", m.title, None, client_ip(req))
    db.delete(m)
    db.commit()
    return {"ok": True}


# ================================================================== actions
@router.get("/actions")
def actions(box: str = Query("mine", pattern="^(mine|given)$"), done: bool = False, p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    q = select(Action).order_by(Action.due.is_(None), Action.due, Action.id)
    q = q.where(Action.owner == u) if box == "mine" else q.where(Action.created_by == u, Action.owner != u)
    q = q.where(Action.status != "open") if done else q.where(Action.status == "open")
    rows = db.scalars(q.limit(1000)).all()
    titles = {m.id: m.title for m in db.scalars(select(Meeting).where(Meeting.id.in_({a.meeting_id for a in rows if a.meeting_id} or {0})))}
    open_mine = db.scalar(select(func.count(Action.id)).where(Action.owner == u, Action.status == "open")) or 0
    late = db.scalar(select(func.count(Action.id)).where(Action.owner == u, Action.status == "open", Action.due < date.today())) or 0
    return {"items": [_arow(a, titles.get(a.meeting_id, "")) for a in rows], "open": open_mine, "overdue": late}


class NewAction(BaseModel):
    title: str = Field(min_length=2, max_length=500)
    owner: str = Field(min_length=1, max_length=128)
    due: str | None = None
    note: str = Field("", max_length=4000)


@router.post("/actions")
def new_action(b: NewAction, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """A stand-alone action (no meeting): give someone a follow-up."""
    divs.check_people(db, p, [b.owner])
    names = _known(db, [b.owner])
    ow = b.owner.strip().lower()
    a = Action(title=b.title, owner=ow, owner_name=names[ow], due=_date(b.due), note=b.note, created_by=p.username.lower())
    db.add(a)
    if ow != p.username.lower():
        from .personal import notify
        notify(db, [ow], "action", f"Action from {p.name}: {b.title[:120]}", f"Due {b.due[:10]}" if b.due else "", "/meetings")
    audit(db, p.username, "action.new", ow, {"title": b.title[:100]}, client_ip(req))
    db.commit()
    return {"ok": True, "id": a.id}


class ActUpd(BaseModel):
    status: str | None = Field(None, pattern="^(open|done|dropped)$")
    note: str | None = Field(None, max_length=4000)
    due: str | None = None


@router.patch("/actions/{aid}")
def update_action(aid: int, b: ActUpd, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    a = db.get(Action, aid)
    u = p.username.lower()
    m = db.get(Meeting, a.meeting_id) if a and a.meeting_id else None
    if not a or not (a.owner == u or a.created_by == u or (m and m.organiser == u) or p.superadmin):
        raise HTTPException(404)
    if b.status and b.status != a.status:
        if b.status == "dropped" and a.owner == u and a.created_by != u and not (m and m.organiser == u):
            raise HTTPException(403, "Ask whoever gave you this action to drop it.")
        a.status = b.status
        a.done_at = now() if b.status == "done" else None
        if b.status == "done":
            boss = (m.organiser if m else a.created_by) or ""
            if boss and boss != u:
                from .personal import notify
                notify(db, [boss], "action", f"{p.name} finished: {a.title[:120]}", m.title if m else "", "/meetings")
    if b.note is not None:
        a.note = b.note
    if "due" in b.model_fields_set:                                # empty or null takes the date away
        a.due, a.last_notice = _date(b.due), None
    audit(db, p.username, "action.update", str(a.id), {"status": a.status}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== reminders
def sweep(db: DB):
    from .personal import notify
    today = date.today()
    for a in db.scalars(select(Action).where(Action.status == "open", Action.due.is_not(None), Action.due <= today + timedelta(days=1))):
        left = (a.due - today).days
        step = left if left in (1, 0) and (a.last_notice is None or a.last_notice > left) else None
        overdue_week = -((-left) // 7) - 1 if left < 0 else None
        if step is None and not (left < 0 and (a.last_notice is None or a.last_notice > overdue_week)):
            continue
        notify(db, [a.owner], "action", f"Action {'overdue by ' + str(-left) + ' days' if left < 0 else 'due today' if left == 0 else 'due tomorrow'}: {a.title[:120]}",
               "Open My actions to update it", "/meetings")
        a.last_notice = step if step is not None else overdue_week
    db.commit()


def loop():
    time.sleep(300)
    while True:
        try:
            with SessionLocal() as db:
                s = db.get(Setting, "actions_last_sweep")
                if not s or (s.value or {}).get("day") != date.today().isoformat():
                    sweep(db)
                    s = s or Setting(key="actions_last_sweep")
                    s.value = {"day": date.today().isoformat()}
                    db.add(s)
                    db.commit()
        except Exception:
            log.exception("actions sweep failed")
        time.sleep(3600)
