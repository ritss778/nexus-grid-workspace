"""Engagement, part 2: ideas board (vote + credit), weekly pulse check (anonymous), goals (personal + team),
badges (progress against yourself, never a ranking), points and a small rewards shop.

Rules kept on purpose:
* No individual leaderboards, no time-in-app tracking, points never touch pay.
* Pulse answers are stored WITHOUT the username (only a keyed hash to stop double votes); results show only when
  at least 5 people answered, per group.
* Points are derived from real events (idempotent ledger with a unique ref), so they can always be rebuilt.
"""
import hashlib
import hmac
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Date, DateTime, Float, Integer, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, config, divs
from .auth import audit, current
from .db import Base, get_db
from .models import Kudos, User
from .personal import notify

router = APIRouter(prefix="/api")
from . import teams as _teams  # noqa: E402
TZ = _teams.tz()
MIN_GROUP = 5


def _now():
    return datetime.now(timezone.utc)


def _week(d: date | None = None) -> str:
    y, w, _ = (d or datetime.now(TZ).date()).isocalendar()
    return f"{y}-W{w:02d}"


def _mgr(p) -> bool:
    return bool(p.superadmin or authz.can(p, "feature:announce", "full"))


# ------------------------------------------------------------------ tables
class Idea(Base):
    __tablename__ = "ideas"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    text: Mapped[str] = mapped_column(Text, default="")
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    status: Mapped[str] = mapped_column(String(16), default="open")        # open · planned · done · declined
    reply: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class IdeaVote(Base):
    __tablename__ = "idea_votes"
    __table_args__ = (UniqueConstraint("idea_id", "username", name="uq_idea_vote"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    idea_id: Mapped[int] = mapped_column(Integer, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)


class PulseVote(Base):
    """Anonymous: 'voter' is an HMAC of user+week, so nobody (not even an admin with the database) can see who said what."""
    __tablename__ = "pulse_votes"
    __table_args__ = (UniqueConstraint("week", "voter", name="uq_pulse_vote"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    week: Mapped[str] = mapped_column(String(10), index=True)
    voter: Mapped[str] = mapped_column(String(64))
    score: Mapped[int] = mapped_column(Integer)                            # 1 bad · 2 ok · 3 good
    dept: Mapped[str] = mapped_column(String(128), default="")
    comment: Mapped[str] = mapped_column(String(500), default="")


class Goal(Base):
    __tablename__ = "goals"
    id: Mapped[int] = mapped_column(primary_key=True)
    scope: Mapped[str] = mapped_column(String(8), default="me")            # me · team · company
    owner: Mapped[str] = mapped_column(String(128), index=True)            # username (me) · department key (team) · "" (company)
    title: Mapped[str] = mapped_column(String(200))
    target: Mapped[float] = mapped_column(Float, default=100)
    current: Mapped[float] = mapped_column(Float, default=0)
    unit: Mapped[str] = mapped_column(String(24), default="%")
    due: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class PointTx(Base):
    __tablename__ = "point_tx"
    __table_args__ = (UniqueConstraint("username", "ref", name="uq_point_ref"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    points: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(200))
    ref: Mapped[str] = mapped_column(String(96))
    by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class Reward(Base):
    __tablename__ = "rewards"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    text: Mapped[str] = mapped_column(String(500), default="")
    icon: Mapped[str] = mapped_column(String(8), default="🎁")
    cost: Mapped[int] = mapped_column(Integer, default=100)
    stock: Mapped[int] = mapped_column(Integer, default=-1)                # -1 = unlimited
    active: Mapped[bool] = mapped_column(Boolean, default=False)


class Redemption(Base):
    __tablename__ = "redemptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    reward_id: Mapped[int] = mapped_column(Integer, index=True)
    title: Mapped[str] = mapped_column(String(120))
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    cost: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default="pending")     # pending · approved · delivered · rejected
    note: Mapped[str] = mapped_column(String(500), default="")
    decided_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class KudosFeature(Base):
    """Management's 'shout-out of the week' (shown on everyone's Today page)."""
    __tablename__ = "kudos_featured"
    id: Mapped[int] = mapped_column(primary_key=True)
    kudos_id: Mapped[int] = mapped_column(Integer, unique=True)
    by: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


divs.guard(Idea, who=Idea.username, company=True)
divs.guard(Goal, who=Goal.created_by, own=(Goal.owner,), company=True)
divs.guard(Redemption, who=Redemption.username)


SEED_REWARDS = [("🍽️", "Lunch with management", "A lunch with a member of management, your choice of place (within reason).", 300),
                ("🌴", "Half day off", "An extra half day off, booked with your manager like normal leave.", 500),
                ("🎟️", "Shopping voucher", "A voucher for a local shop or online store.", 400),
                ("🍕", "Choose the team lunch", "You pick what the team eats at the next team lunch.", 150)]

# ------------------------------------------------------------------ points
RULES = {"kudos_in": 5, "kudos_out": 1, "training": 20, "idea": 2, "idea_planned": 10, "idea_done": 50, "pulse": 2, "goal": 10, "team_goal": 10}


def _add(db: DB, have: set, user: str, pts: int, reason: str, ref: str):
    if ref not in have:
        db.add(PointTx(username=user, points=pts, reason=reason[:200], ref=ref)); have.add(ref)


def sync_points(db: DB, p) -> None:
    """Award points for anything new since last time. Idempotent: every award has a unique ref."""
    u = p.username.lower()
    have = set(db.scalars(select(PointTx.ref).where(PointTx.username == u)).all())
    seen_in: set = set()
    for k in db.scalars(select(Kudos).where(Kudos.to_user == u).order_by(Kudos.id)):
        key = (k.from_user, _week(k.created_at.astimezone(TZ).date()))       # one shout-out per colleague per week counts
        if key in seen_in:
            continue
        seen_in.add(key); _add(db, have, u, RULES["kudos_in"], f"Shout-out from {k.from_name or k.from_user}", f"kin:{k.id}")
    per_week: dict = {}
    for k in db.scalars(select(Kudos).where(Kudos.from_user == u).order_by(Kudos.id)):
        w = _week(k.created_at.astimezone(TZ).date()); per_week[w] = per_week.get(w, 0) + 1
        if per_week[w] <= 3:
            _add(db, have, u, RULES["kudos_out"], f"You thanked {k.to_name or k.to_user}", f"kout:{k.id}")
    try:
        from .training import Course, Record
        titles = {c.id: c.title for c in db.scalars(select(Course))}
        for r in db.scalars(select(Record).where(Record.username == u, Record.status == "completed")):
            _add(db, have, u, RULES["training"], f"Training completed: {titles.get(r.course_id, 'a course')}", f"train:{r.id}")
    except Exception:
        pass
    for i in db.scalars(select(Idea).where(Idea.username == u)):
        _add(db, have, u, RULES["idea"], f"Idea shared: {i.title}", f"idea:{i.id}")
        if i.status in ("planned", "done"):
            _add(db, have, u, RULES["idea_planned"], f"Idea accepted: {i.title}", f"idea:{i.id}:planned")
        if i.status == "done":
            _add(db, have, u, RULES["idea_done"], f"Idea made real: {i.title}", f"idea:{i.id}:done")
    for g in db.scalars(select(Goal).where(Goal.done_at.is_not(None), Goal.archived.is_(False))):
        if g.scope == "me" and g.owner == u:
            _add(db, have, u, RULES["goal"], f"Goal reached: {g.title}", f"goal:{g.id}")
        elif (g.scope == "team" and p.department and g.owner == p.department) or g.scope == "company":
            _add(db, have, u, RULES["team_goal"], f"Team goal reached: {g.title}", f"goal:{g.id}")
    db.flush()


def balance(db: DB, user: str) -> int:
    return int(db.scalar(select(func.coalesce(func.sum(PointTx.points), 0)).where(PointTx.username == user.lower())) or 0)


# ------------------------------------------------------------------ badges (progress against yourself)
def badges(db: DB, p) -> list[dict]:
    u = p.username.lower()
    kin = db.scalar(select(func.count()).select_from(Kudos).where(Kudos.to_user == u)) or 0
    kout = db.scalar(select(func.count()).select_from(Kudos).where(Kudos.from_user == u)) or 0
    ideas = db.scalar(select(func.count()).select_from(Idea).where(Idea.username == u)) or 0
    adopted = db.scalar(select(func.count()).select_from(Idea).where(Idea.username == u, Idea.status.in_(("planned", "done")))) or 0
    goals = db.scalar(select(func.count()).select_from(Goal).where(Goal.scope == "me", Goal.owner == u, Goal.done_at.is_not(None))) or 0
    pulses = db.scalar(select(func.count()).select_from(PointTx).where(PointTx.username == u, PointTx.ref.like("pulse:%"))) or 0
    trained = db.scalar(select(func.count()).select_from(PointTx).where(PointTx.username == u, PointTx.ref.like("train:%"))) or 0
    years = 0
    try:
        from .hr import HrProfile
        hp = db.get(HrProfile, u)
        if hp and hp.join_date:
            t = datetime.now(TZ).date(); years = t.year - hp.join_date.year - ((t.month, t.day) < (hp.join_date.month, hp.join_date.day))
    except Exception:
        pass
    spec = [("first-thanks", "🙏", "Appreciated", "Receive your first shout-out", kin, 1), ("team-favourite", "💛", "Team favourite", "Receive 10 shout-outs", kin, 10),
            ("legend", "🏆", "Legend", "Receive 50 shout-outs", kin, 50), ("generous", "🤝", "Generous", "Thank colleagues 10 times", kout, 10),
            ("thinker", "💡", "Thinker", "Share your first idea", ideas, 1), ("game-changer", "🚀", "Game changer", "Get an idea adopted", adopted, 1),
            ("learner", "📚", "Learner", "Complete a training course", trained, 1), ("scholar", "🎓", "Scholar", "Complete 5 training courses", trained, 5),
            ("on-target", "🎯", "On target", "Reach a personal goal", goals, 1), ("achiever", "🥇", "Achiever", "Reach 5 personal goals", goals, 5),
            ("voice", "🗣️", "Voice", "Answer the weekly pulse 4 times", pulses, 4),
            ("one-year", "🎂", "One year with us", "Celebrate 1 year at the company", years, 1), ("five-years", "🌟", "Five years", "Celebrate 5 years at the company", years, 5)]
    return [{"key": k, "icon": i, "title": t, "desc": d, "have": min(c, n), "need": n, "earned": c >= n} for k, i, t, d, c, n in spec]


# ------------------------------------------------------------------ progress page
@router.get("/progress")
def progress(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    sync_points(db, p); db.commit()
    u = p.username.lower()
    tx = db.scalars(select(PointTx).where(PointTx.username == u).order_by(PointTx.id.desc()).limit(30)).all()
    month0 = _now() - timedelta(days=30)
    return {"points": balance(db, u), "month": int(db.scalar(select(func.coalesce(func.sum(PointTx.points), 0)).where(PointTx.username == u, PointTx.points > 0, PointTx.created_at >= month0)) or 0),
            "history": [{"points": t.points, "reason": t.reason, "at": t.created_at.isoformat()} for t in tx], "badges": badges(db, p), "rules": RULES, "goals": goals_view(db, p)}


# ------------------------------------------------------------------ goals
class GoalIn(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    scope: str = Field("me", pattern="^(me|team|company)$")
    team: str = Field("", max_length=128)
    target: float = Field(100, gt=0, le=1e9)
    current: float = Field(0, ge=0, le=1e9)
    unit: str = Field("%", max_length=24)
    due: str = ""


def _gview(g: Goal, can_edit: bool):
    return {"id": g.id, "scope": g.scope, "owner": g.owner, "title": g.title, "target": g.target, "current": g.current, "unit": g.unit,
            "pct": max(0, min(100, round(100 * g.current / g.target))) if g.target else 0, "due": g.due.isoformat() if g.due else None,
            "done": g.done_at is not None, "edit": can_edit}


def goals_view(db: DB, p) -> dict:
    u, mgr = p.username.lower(), _mgr(p)
    rows = db.scalars(select(Goal).where(Goal.archived.is_(False)).order_by(Goal.done_at.is_not(None), Goal.due.is_(None), Goal.due, Goal.id.desc()).limit(300)).all()
    mine = [_gview(g, True) for g in rows if g.scope == "me" and g.owner == u]
    team = [_gview(g, mgr) for g in rows if (g.scope == "team" and (mgr or g.owner == p.department)) or g.scope == "company"]
    return {"mine": mine, "team": team, "manager": mgr, "my_team": p.department, "my_team_name": p.department_name}


@router.get("/goals")
def goals(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    return goals_view(db, p)


def _due(s: str):
    try:
        return date.fromisoformat(s[:10]) if s else None
    except ValueError:
        raise HTTPException(422, "Bad due date.")


@router.post("/goals")
def make_goal(b: GoalIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if b.scope != "me" and not _mgr(p):
        raise HTTPException(403, "Only management sets team or company goals.")
    if b.scope == "me" and (db.scalar(select(func.count()).select_from(Goal).where(Goal.scope == "me", Goal.owner == p.username.lower(), Goal.done_at.is_(None), Goal.archived.is_(False))) or 0) >= 20:
        raise HTTPException(422, "You have 20 open goals — finish or remove some first.")
    owner = p.username.lower() if b.scope == "me" else (b.team or p.department or "") if b.scope == "team" else ""
    if b.scope == "team" and not owner:
        raise HTTPException(422, "Pick a team.")
    g = Goal(scope=b.scope, owner=owner, title=b.title.strip(), target=b.target, current=min(b.current, b.target * 10), unit=b.unit.strip() or "%", due=_due(b.due), created_by=p.username)
    if g.current >= g.target:
        g.done_at = _now()
    db.add(g); audit(db, p.username, "goal.create", g.title[:80], {"scope": g.scope}); db.commit()
    return _gview(g, True)


def _goal_for_edit(db: DB, gid: int, p) -> Goal:
    g = db.get(Goal, gid)
    if not g or g.archived:
        raise HTTPException(404, "Not found.")
    if not ((g.scope == "me" and g.owner == p.username.lower()) or (g.scope != "me" and _mgr(p))):
        raise HTTPException(403, "You can't change this goal.")
    return g


@router.post("/goals/{gid}")
def update_goal(gid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    g = _goal_for_edit(db, gid, p)
    try:
        if "current" in body:
            g.current = max(0.0, min(float(body["current"]), 1e9))
        if "target" in body and float(body["target"]) > 0:
            g.target = min(float(body["target"]), 1e9)
    except (TypeError, ValueError):
        raise HTTPException(422, "Numbers only.")
    if "title" in body and 3 <= len(str(body["title"]).strip()) <= 200:
        g.title = str(body["title"]).strip()
    if "due" in body:
        g.due = _due(str(body["due"] or ""))
    was = g.done_at is not None
    g.done_at = (g.done_at or _now()) if g.current >= g.target else None
    if g.done_at and not was and g.scope != "me":
        who = [u for u in db.scalars(select(User.username).where(User.enabled, User.department.has(key=g.owner)))] if g.scope == "team" else []
        if who:
            notify(db, who, "info", f"🎯 Team goal reached: {g.title}", "Well done, everyone!", "/progress")
    db.commit()
    return _gview(g, True)


@router.delete("/goals/{gid}")
def remove_goal(gid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    g = _goal_for_edit(db, gid, p)
    g.archived = True; audit(db, p.username, "goal.remove", g.title[:80]); db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ ideas board
class IdeaIn(BaseModel):
    title: str = Field(..., min_length=5, max_length=160)
    text: str = Field("", max_length=3000)


IDEA_STATUS = ("open", "planned", "done", "declined")


def _iview(i: Idea, votes: int, voted: bool, me: str, mgr: bool):
    return {"id": i.id, "title": i.title, "text": i.text, "by": i.name or i.username, "mine": i.username == me, "status": i.status, "reply": i.reply,
            "votes": votes, "voted": voted, "at": i.created_at.isoformat(), "can_remove": mgr or (i.username == me and i.status == "open")}


@router.get("/ideas")
def ideas(sort: str = Query("top", pattern="^(top|new|done)$"), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me, mgr = p.username.lower(), _mgr(p)
    q = select(Idea)
    q = q.where(Idea.status == "done") if sort == "done" else q.where(Idea.status != "done")
    rows = db.scalars(q.order_by(Idea.id.desc()).limit(200)).all()
    ids = [i.id for i in rows]
    counts = dict(db.execute(select(IdeaVote.idea_id, func.count()).where(IdeaVote.idea_id.in_(ids or [0])).group_by(IdeaVote.idea_id)).all())
    mine = set(db.scalars(select(IdeaVote.idea_id).where(IdeaVote.username == me, IdeaVote.idea_id.in_(ids or [0]))).all())
    items = [_iview(i, counts.get(i.id, 0), i.id in mine, me, mgr) for i in rows]
    if sort == "top":
        items.sort(key=lambda x: (x["status"] == "declined", -x["votes"], -x["id"]))
    return {"manager": mgr, "statuses": IDEA_STATUS, "items": items,
            "done_total": db.scalar(select(func.count()).select_from(Idea).where(Idea.status == "done")) or 0}


@router.post("/ideas")
def add_idea(b: IdeaIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    day0 = _now() - timedelta(hours=24)
    if (db.scalar(select(func.count()).select_from(Idea).where(Idea.username == p.username.lower(), Idea.created_at > day0)) or 0) >= 5:
        raise HTTPException(429, "Five ideas a day is plenty — save the rest for tomorrow.")
    i = Idea(title=b.title.strip(), text=b.text.strip(), username=p.username.lower(), name=p.name)
    db.add(i); db.flush(); db.add(IdeaVote(idea_id=i.id, username=p.username.lower())); db.commit()
    return {"ok": True, "id": i.id}


@router.post("/ideas/{iid}/vote")
def vote_idea(iid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    i = db.get(Idea, iid)
    if not i:
        raise HTTPException(404, "Not found.")
    if i.status in ("done", "declined"):
        raise HTTPException(409, "Voting is closed for this idea.")
    v = db.scalar(select(IdeaVote).where(IdeaVote.idea_id == iid, IdeaVote.username == p.username.lower()))
    if v:
        db.delete(v)
    else:
        db.add(IdeaVote(idea_id=iid, username=p.username.lower()))
    db.commit()
    n = db.scalar(select(func.count()).select_from(IdeaVote).where(IdeaVote.idea_id == iid)) or 0
    return {"votes": n, "voted": not v}


@router.post("/ideas/{iid}/status")
def idea_status(iid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _mgr(p):
        raise HTTPException(403, "Only management can decide on ideas.")
    i = db.get(Idea, iid)
    if not i:
        raise HTTPException(404, "Not found.")
    st = body.get("status")
    if st not in IDEA_STATUS:
        raise HTTPException(422, "Unknown status.")
    i.status, i.reply, i.decided_at = st, str(body.get("reply", i.reply) or "")[:2000], _now()
    msg = {"planned": "💡 Your idea was accepted!", "done": "🚀 Your idea is now real — thank you!", "declined": "Your idea was reviewed", "open": "Your idea was reopened"}[st]
    notify(db, [i.username], "info", f"{msg} · {i.title[:80]}", i.reply[:300], "/ideas")
    audit(db, p.username, "idea.status", str(iid), {"status": st}); db.commit()
    return {"ok": True}


@router.delete("/ideas/{iid}")
def remove_idea(iid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    i = db.get(Idea, iid)
    if not i:
        raise HTTPException(404, "Not found.")
    if not (_mgr(p) or (i.username == p.username.lower() and i.status == "open")):
        raise HTTPException(403, "You can't remove this idea.")
    for v in db.scalars(select(IdeaVote).where(IdeaVote.idea_id == iid)):
        db.delete(v)
    db.delete(i); audit(db, p.username, "idea.remove", str(iid)); db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ weekly pulse
def _voter(user: str, week: str) -> str:
    key = (config.SESSION_SECRET or "nexus-pulse").encode()
    return hmac.new(key, f"pulse|{user.lower()}|{week}".encode(), hashlib.sha256).hexdigest()


def pulse_done(db: DB, user: str) -> bool:
    w = _week()
    return bool(db.scalar(select(PulseVote.id).where(PulseVote.week == w, PulseVote.voter == _voter(user, w)).limit(1)))


class PulseIn(BaseModel):
    score: int = Field(..., ge=1, le=3)
    comment: str = Field("", max_length=500)


def _agg(rows) -> dict | None:
    if len(rows) < MIN_GROUP:
        return None
    n = len(rows)
    return {"n": n, "good": sum(1 for r in rows if r.score == 3), "ok": sum(1 for r in rows if r.score == 2), "bad": sum(1 for r in rows if r.score == 1),
            "score": round(100 * sum(r.score - 1 for r in rows) / (2 * n))}


@router.get("/pulse")
def pulse(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    w, mgr = _week(), _mgr(p)
    weeks = [_week(datetime.now(TZ).date() - timedelta(weeks=i)) for i in range(8)]
    rows = db.scalars(select(PulseVote).where(PulseVote.week.in_(weeks))).all()
    trend = [{"week": wk, **(_agg([r for r in rows if r.week == wk]) or {"n": sum(1 for r in rows if r.week == wk), "score": None})} for wk in reversed(weeks)]
    out = {"week": w, "done": pulse_done(db, p.username), "min_group": MIN_GROUP, "company": trend, "manager": mgr}
    if mgr:
        depts = sorted({r.dept for r in rows if r.week == w and r.dept})
        out["departments"] = [{"dept": d, **(_agg([r for r in rows if r.week == w and r.dept == d]) or {"n": None, "score": None})} for d in depts]
        cur = [r for r in rows if r.week == w]
        out["comments"] = [r.comment for r in cur if r.comment][-50:] if len(cur) >= MIN_GROUP else []
    return out


@router.post("/pulse")
def answer_pulse(b: PulseIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    w = _week()
    if pulse_done(db, p.username):
        raise HTTPException(409, "You already answered this week — thank you!")
    db.add(PulseVote(week=w, voter=_voter(p.username, w), score=b.score, dept=p.department_name or "", comment=b.comment.strip()))
    db.add(PointTx(username=p.username.lower(), points=RULES["pulse"], reason="Answered the weekly pulse", ref=f"pulse:{w}"))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ rewards shop
class RewardIn(BaseModel):
    title: str = Field(..., min_length=3, max_length=120)
    text: str = Field("", max_length=500)
    icon: str = Field("🎁", max_length=8)
    cost: int = Field(100, ge=1, le=100000)
    stock: int = Field(-1, ge=-1, le=100000)
    active: bool = True


def _seed(db: DB):
    if not db.scalar(select(func.count()).select_from(Reward)):
        for ic, t, x, c in SEED_REWARDS:
            db.add(Reward(icon=ic, title=t, text=x, cost=c, active=False))      # drafts: management sets the prices and switches them on
        db.commit()


def _rv(r: Reward):
    return {"id": r.id, "title": r.title, "text": r.text, "icon": r.icon, "cost": r.cost, "stock": r.stock, "active": r.active}


def _red(x: Redemption):
    return {"id": x.id, "title": x.title, "cost": x.cost, "status": x.status, "note": x.note, "name": x.name or x.username, "at": x.created_at.isoformat()}


@router.get("/rewards")
def rewards(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _seed(db); sync_points(db, p); db.commit()
    mgr = _mgr(p)
    rs = db.scalars(select(Reward).order_by(Reward.cost)).all()
    out = {"manager": mgr, "points": balance(db, p.username), "items": [_rv(r) for r in rs if r.active or mgr],
           "mine": [_red(x) for x in db.scalars(select(Redemption).where(Redemption.username == p.username.lower()).order_by(Redemption.id.desc()).limit(30))]}
    if mgr:
        out["queue"] = [_red(x) for x in db.scalars(select(Redemption).where(Redemption.status.in_(("pending", "approved"))).order_by(Redemption.id))]
    return out


@router.post("/rewards")
def save_reward(b: RewardIn, rid: int = 0, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _mgr(p):
        raise HTTPException(403, "Only management manages rewards.")
    r = db.get(Reward, rid) if rid else Reward()
    if not r:
        raise HTTPException(404, "Not found.")
    r.title, r.text, r.icon, r.cost, r.stock, r.active = b.title.strip(), b.text.strip(), b.icon or "🎁", b.cost, b.stock, b.active
    db.add(r); audit(db, p.username, "reward.save", r.title, {"cost": r.cost, "active": r.active}); db.commit()
    return _rv(r)


@router.post("/rewards/{rid}/redeem")
def redeem(rid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    sync_points(db, p)
    r = db.get(Reward, rid)
    if not r or not r.active:
        raise HTTPException(404, "This reward isn't available.")
    if r.stock == 0:
        raise HTTPException(409, "Out of stock, sorry.")
    u = p.username.lower()
    if balance(db, u) < r.cost:
        raise HTTPException(409, "Not enough points yet — keep going!")
    if (db.scalar(select(func.count()).select_from(Redemption).where(Redemption.username == u, Redemption.status == "pending")) or 0) >= 3:
        raise HTTPException(429, "You have 3 requests waiting — wait until they're handled.")
    x = Redemption(reward_id=r.id, title=r.title, username=u, name=p.name, cost=r.cost)
    db.add(x); db.flush()
    db.add(PointTx(username=u, points=-r.cost, reason=f"Reward: {r.title}", ref=f"redeem:{x.id}"))
    if r.stock > 0:
        r.stock -= 1
    mgrs = sorted(config.SUPERADMINS)
    notify(db, mgrs, "info", f"🎁 {p.name} asked for: {r.title}", f"{r.cost} points", "/rewards")
    audit(db, p.username, "reward.redeem", r.title, {"cost": r.cost}); db.commit()
    return {"ok": True, "points": balance(db, u)}


@router.post("/redemptions/{xid}")
def decide(xid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _mgr(p):
        raise HTTPException(403, "Only management handles rewards.")
    x = db.get(Redemption, xid)
    if not x:
        raise HTTPException(404, "Not found.")
    st = body.get("status")
    if st not in ("approved", "delivered", "rejected") or x.status in ("delivered", "rejected"):
        raise HTTPException(409, "That change isn't possible.")
    x.status, x.note, x.decided_by = st, str(body.get("note", "") or "")[:500], p.username
    if st == "rejected":
        db.add(PointTx(username=x.username, points=x.cost, reason=f"Refund: {x.title}", ref=f"redeem:{x.id}:refund", by=p.username))
        r = db.get(Reward, x.reward_id)
        if r and r.stock >= 0:
            r.stock += 1
    notify(db, [x.username], "info", {"approved": "🎁 Reward approved", "delivered": "🎉 Enjoy your reward", "rejected": "Reward request declined (points refunded)"}[st] + f": {x.title}", x.note, "/rewards")
    audit(db, p.username, "reward.decide", str(xid), {"status": st}); db.commit()
    return {"ok": True}


class AwardIn(BaseModel):
    to: str = Field(..., max_length=128)
    points: int = Field(..., ge=1, le=500)
    reason: str = Field(..., min_length=3, max_length=200)


@router.post("/points/award")
def award(b: AwardIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _mgr(p):
        raise HTTPException(403, "Only management can award points.")
    to = db.scalar(select(User).where(User.username == b.to.lower(), User.enabled))
    if not to:
        raise HTTPException(422, "That person isn't an active user.")
    if to.username == p.username.lower():
        raise HTTPException(422, "You can't award points to yourself.")
    db.add(PointTx(username=to.username, points=b.points, reason=b.reason.strip(), ref=f"award:{_now().timestamp():.6f}", by=p.username))
    notify(db, [to.username], "info", f"⭐ +{b.points} points from {p.first_name or p.name}", b.reason.strip(), "/progress")
    audit(db, p.username, "points.award", to.username, {"points": b.points, "reason": b.reason[:100]}); db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ shout-out of the week
@router.post("/kudos/{kid}/feature")
def feature(kid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _mgr(p):
        raise HTTPException(403, "Only management picks the shout-out of the week.")
    k = db.get(Kudos, kid)
    if not k:
        raise HTTPException(404, "Not found.")
    f = db.scalar(select(KudosFeature).where(KudosFeature.kudos_id == kid))
    if f:
        db.delete(f)
    else:
        db.add(KudosFeature(kudos_id=kid, by=p.username))
        notify(db, [k.to_user], "info", "🌟 Your shout-out is the shout-out of the week!", k.message[:200], "/kudos")
    db.commit()
    return {"featured": not f}


def featured(db: DB) -> dict | None:
    f = db.scalar(select(KudosFeature).where(KudosFeature.created_at >= _now() - timedelta(days=14)).order_by(KudosFeature.id.desc()).limit(1))
    k = db.get(Kudos, f.kudos_id) if f else None
    return {"id": k.id, "from": k.from_name or k.from_user, "to": k.to_name or k.to_user, "message": k.message, "badge": k.badge} if k else None


def featured_ids(db: DB) -> list[int]:
    return list(db.scalars(select(KudosFeature.kudos_id)).all())


def anniversaries(db: DB) -> list[dict]:
    try:
        from .hr import HrProfile
    except Exception:
        return []
    t = datetime.now(TZ).date(); out = []
    names = {u.username: (u.display_name or u.username) for u in db.scalars(select(User).where(User.enabled))}
    for hp in db.scalars(select(HrProfile).where(HrProfile.join_date.is_not(None))):
        j = hp.join_date
        if (j.month, j.day) == (t.month, t.day) and t.year > j.year and hp.username in names:
            out.append({"name": names[hp.username], "years": t.year - j.year})
    return out[:10]
