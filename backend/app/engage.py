"""Engagement: the Today page (my day at a glance), quick polls and kudos (shout-outs)."""
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, divs
from .auth import audit, current
from .db import get_db
from .models import Announcement, AnnouncementRead, Booking, Kudos, LeaveRequest, Note, Notice, Poll, PollVote, User, Visitor
from .personal import notify
from . import cal

router = APIRouter(prefix="/api")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
BADGES = {"thanks": "🙏 Thank you", "star": "⭐ Star performer", "teamwork": "🤝 Great teamwork", "helper": "🛟 Saved the day", "idea": "💡 Great idea", "fast": "⚡ Super fast"}


def _now():
    return datetime.now(timezone.utc)


def _today() -> date:
    return datetime.now(TZ).date()


# ------------------------------------------------------------------ Today
@router.get("/today")
def today(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    d, now = _today(), _now()
    day0 = datetime.combine(d, datetime.min.time(), TZ).astimezone(timezone.utc)
    day2 = day0 + timedelta(days=2)
    unread_notices = db.scalar(select(func.count()).select_from(Notice).where(Notice.username == p.username.lower(), Notice.read_at.is_(None))) or 0
    read = set(db.scalars(select(AnnouncementRead.ann_id).where(AnnouncementRead.username == p.username)).all())
    anns = db.scalars(select(Announcement).where(or_(Announcement.expires_at.is_(None), Announcement.expires_at > now)).order_by(Announcement.pinned.desc(), Announcement.created_at.desc()).limit(30)).all()
    unread_anns = [a for a in anns if a.id not in read]
    books = [b for b in db.scalars(select(Booking).where(Booking.status != "cancelled", Booking.end > now, Booking.start < day2).order_by(Booking.start).limit(200))
             if b.username == p.username or p.username in (b.attendees or [])][:8]
    mine = db.scalars(select(LeaveRequest).where(LeaveRequest.username == p.username, LeaveRequest.status.in_(("pending", "approved")), LeaveRequest.end >= d).order_by(LeaveRequest.start).limit(5)).all()
    dept = p.department
    out_today = []
    if dept:
        mates = {u.username: u for u in db.scalars(select(User).where(User.enabled, User.department.has(key=dept)))} if hasattr(User, "department") else {}
        for lr in db.scalars(select(LeaveRequest).where(LeaveRequest.status == "approved", LeaveRequest.start <= d, LeaveRequest.end >= d, LeaveRequest.username.in_(list(mates) or [""]))):
            if lr.username != p.username:
                out_today.append({"name": lr.name or lr.username, "until": lr.end.isoformat()})
    visitors = db.scalars(select(Visitor).where(Visitor.host_username == p.username, Visitor.left_at.is_(None), or_(Visitor.expected.is_(True), Visitor.arrived_at >= day0)).order_by(Visitor.id.desc()).limit(5)).all()
    try:
        from . import birthdays as bd
        bds = [x for x in bd.birthdays(p, db)["people"] if x["today"]][:6]
    except Exception:
        bds = []
    open_polls = [r for r in db.scalars(select(Poll).where(Poll.closed.is_(False)).order_by(Poll.id.desc()).limit(20)) if not (r.closes_at and r.closes_at <= now)]
    voted = set(db.scalars(select(PollVote.poll_id).where(PollVote.username == p.username)).all())
    month0 = now - timedelta(days=30)
    kudos_in = db.scalar(select(func.count()).select_from(Kudos).where(Kudos.to_user == p.username, Kudos.created_at >= month0)) or 0
    h = datetime.now(TZ).hour
    return {"name": p.first_name or p.name, "date": d.isoformat(), "greeting": "Good morning" if h < 12 else "Good afternoon" if h < 18 else "Good evening",
            "notices": unread_notices, "announcements": [{"id": a.id, "title": a.title, "level": a.level} for a in unread_anns[:4]], "announcements_unread": len(unread_anns),
            "bookings": [{"id": b.id, "title": b.title, "start": b.start.isoformat(), "end": b.end.isoformat()} for b in books],
            "leave": [{"id": r.id, "kind": r.kind, "start": r.start.isoformat(), "end": r.end.isoformat(), "status": r.status} for r in mine], "team_out": out_today[:8],
            "visitors": [{"name": v.name, "company": v.company, "state": "expected" if v.expected else "here"} for v in visitors],
            "birthdays": [{"name": b["name"], "first": b["first"], "wished": b["wished"], "username": b["username"]} for b in bds],
            "coming_up": cal.upcoming(db), "polls_open": sum(1 for r in open_polls if r.id not in voted), "kudos_month": kudos_in,
            "notes": db.scalar(select(func.count()).select_from(Note).where(Note.username == p.username)) or 0, **_more(p, db)}


def _more(p, db: DB) -> dict:
    """My-day extras: points, goals, pulse, approvals and training waiting, anniversaries, shout-out of the week."""
    from . import grow, training, workflows
    out: dict = {}
    for key, fn in (("points", lambda: (grow.sync_points(db, p), db.commit(), grow.balance(db, p.username))[2]),
                    ("goals", lambda: [g for g in grow.goals_view(db, p)["mine"] + grow.goals_view(db, p)["team"] if not g["done"]][:3]),
                    ("pulse_due", lambda: not grow.pulse_done(db, p.username)),
                    ("featured", lambda: grow.featured(db)),
                    ("anniversaries", lambda: grow.anniversaries(db)),
                    ("approvals", lambda: workflows.counts(p, db)["todo"]),
                    ("training_due", lambda: sum(1 for r in training.my(p, db)["items"] if r.get("status") == "assigned"))):
        try:
            out[key] = fn()
        except Exception:
            db.rollback()
    return out


# ------------------------------------------------------------------ Polls
class PollIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=300)
    options: list[str] = Field(..., min_length=2, max_length=10)
    multi: bool = False
    days: int = Field(7, ge=0, le=90)


def _poll_view(db: DB, r: Poll, me: str, show_results: bool, votes=None):
    if votes is None:
        votes = db.scalars(select(PollVote).where(PollVote.poll_id == r.id)).all()
    mine = sorted(v.opt for v in votes if v.username == me)
    counts = [sum(1 for v in votes if v.opt == i) for i in range(len(r.options))]
    closed = r.closed or bool(r.closes_at and r.closes_at <= _now())
    return {"id": r.id, "question": r.question, "options": r.options, "multi": r.multi, "closed": closed, "closes": r.closes_at.isoformat() if r.closes_at else None, "by": r.created_name or r.created_by,
            "mine": mine, "voters": len({v.username for v in votes}), "counts": counts if (mine or closed or show_results) else None, "at": r.created_at.isoformat()}


@router.get("/polls")
def polls(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    maker = authz.can(p, "feature:announce", "full")
    rows = db.scalars(select(Poll).order_by(Poll.id.desc()).limit(40)).all()
    by_poll: dict[int, list] = {r.id: [] for r in rows}
    if rows:
        for v in db.scalars(select(PollVote).where(PollVote.poll_id.in_(list(by_poll)))):
            by_poll[v.poll_id].append(v)
    return {"maker": maker, "items": [_poll_view(db, r, p.username, maker, by_poll[r.id]) for r in rows]}


@router.post("/polls")
def make_poll(body: PollIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "feature:announce", "full"):
        raise HTTPException(403, "You can't create polls.")
    opts = [o.strip()[:120] for o in body.options if o.strip()]
    if len(opts) < 2 or len(set(x.lower() for x in opts)) != len(opts):
        raise HTTPException(422, "Give at least two different options.")
    r = Poll(question=body.question.strip(), options=opts, multi=body.multi, closes_at=_now() + timedelta(days=body.days) if body.days else None, created_by=p.username, created_name=p.name)
    db.add(r); audit(db, p.username, "poll.create", r.question[:80]); db.commit()
    return {"ok": True, "id": r.id}


@router.post("/polls/{pid}/vote")
def vote(pid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(Poll, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    if r.closed or (r.closes_at and r.closes_at <= _now()):
        raise HTTPException(409, "This poll is closed.")
    if db.scalar(select(PollVote.id).where(PollVote.poll_id == pid, PollVote.username == p.username).limit(1)):
        raise HTTPException(409, "You already voted.")
    ch = sorted({int(x) for x in body.get("options", [])})
    if not ch or any(not 0 <= i < len(r.options) for i in ch) or (len(ch) > 1 and not r.multi):
        raise HTTPException(422, "Pick " + ("one or more options." if r.multi else "one option."))
    for i in ch:
        db.add(PollVote(poll_id=pid, username=p.username, opt=i))
    db.commit()
    return _poll_view(db, r, p.username, False)


@router.post("/polls/{pid}/close")
def close_poll(pid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(Poll, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    if not (authz.can(p, "feature:announce", "full") or r.created_by == p.username):
        raise HTTPException(403, "Only the creator or an announcer can close it.")
    r.closed = True; db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ Kudos
class KudosIn(BaseModel):
    to: str = Field(..., max_length=128)
    message: str = Field(..., min_length=3, max_length=500)
    badge: str = "thanks"


divs.guard(Kudos, who=Kudos.to_user, own=(Kudos.from_user,), company=True)


def _kview(k: Kudos):
    return {"id": k.id, "from": k.from_name or k.from_user, "from_user": k.from_user, "to": k.to_name or k.to_user, "to_user": k.to_user, "badge": k.badge, "badge_label": BADGES.get(k.badge, k.badge), "message": k.message, "at": k.created_at.isoformat()}


@router.get("/kudos")
def kudos_board(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(Kudos).order_by(Kudos.id.desc()).limit(60)).all()
    month0 = _now() - timedelta(days=30)
    top = db.execute(select(Kudos.to_user, func.max(Kudos.to_name), func.count()).where(Kudos.created_at >= month0).group_by(Kudos.to_user).order_by(func.count().desc()).limit(5)).all()
    from .grow import _mgr, featured_ids
    fids = set(featured_ids(db))
    return {"badges": BADGES, "manager": _mgr(p), "items": [{**_kview(k), "featured": k.id in fids} for k in rows], "top": [{"user": u, "name": n or u, "count": c} for u, n, c in top],
            "mine": db.scalar(select(func.count()).select_from(Kudos).where(Kudos.to_user == p.username, Kudos.created_at >= month0)) or 0}


@router.post("/kudos")
def give_kudos(body: KudosIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if body.badge not in BADGES:
        raise HTTPException(422, "Unknown badge.")
    to = db.scalar(select(User).where(User.username == body.to.lower(), User.enabled))
    if not to:
        raise HTTPException(422, "That person isn't an active user.")
    if to.username == p.username:
        raise HTTPException(422, "Thank someone else — shout-outs are for colleagues.")
    divs.check_people(db, p, [to.username])
    recent = db.scalar(select(func.count()).select_from(Kudos).where(Kudos.from_user == p.username, Kudos.created_at > _now() - timedelta(hours=24))) or 0
    if recent >= 10:
        raise HTTPException(429, "That's plenty for today — try again tomorrow.")
    k = Kudos(from_user=p.username, from_name=p.name, to_user=to.username, to_name=to.display_name, badge=body.badge, message=body.message.strip())
    db.add(k)
    notify(db, [to.username], "info", f"{BADGES[body.badge]} from {p.first_name or p.name}", body.message.strip()[:300], "/kudos")
    db.commit()
    return _kview(k)


@router.delete("/kudos/{kid}")
def remove_kudos(kid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    k = db.get(Kudos, kid)
    if not k:
        raise HTTPException(404, "Not found.")
    if not (k.from_user == p.username or p.superadmin or authz.can(p, "feature:announce", "full")):
        raise HTTPException(403, "Only the sender or an announcer can remove it.")
    db.delete(k); db.commit()
    return {"ok": True}
