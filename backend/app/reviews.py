"""Performance reviews (22 Dec 2026). Goals live in My progress (grow.py); this module does not duplicate them.

HR opens a review cycle for a division (or the whole group). Each person writes a self-review; their line manager (hr.lm_map:
HR record first, then AD) adds comments and a rating; HR sees who has finished.

Who sees what, decided here on the server:
* a person: their own reviews;
* their line manager: those of their direct reports (checked against the line-manager map, not trusted from the browser);
* HR: reviews of the divisions they are HR for (hr.hr_scope), read-only, plus opening and closing cycles;
* nobody else. Every table about people is registered with the division guard."""
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, hr, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/reviews")


class ReviewCycle(Base):
    __tablename__ = "review_cycles"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    division: Mapped[str] = mapped_column(String(24), default="", index=True)      # "" = whole group
    due: Mapped[date | None] = mapped_column(Date, nullable=True)
    open: Mapped[bool] = mapped_column(Boolean, default=True)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Review(Base):
    __tablename__ = "reviews"
    __table_args__ = (UniqueConstraint("cycle_id", "username"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    cycle_id: Mapped[int] = mapped_column(ForeignKey("review_cycles.id", ondelete="CASCADE"), index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    achievements: Mapped[str] = mapped_column(Text, default="")
    improve: Mapped[str] = mapped_column(Text, default="")
    next_goals: Mapped[str] = mapped_column(Text, default="")
    self_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    self_done: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    manager: Mapped[str] = mapped_column(String(128), default="")                  # who wrote the manager part
    manager_comments: Mapped[str] = mapped_column(Text, default="")
    manager_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    manager_done: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


divs.guard(ReviewCycle, division=ReviewCycle.division, company=True)
divs.guard(Review, who=Review.username)


# ------------------------------------------------------------------ helpers
def _me(p) -> str:
    return p.username.lower()


def _reports(db, p) -> set[str]:
    me = _me(p)
    return {u.lower() for u, m in hr.lm_map(db).items() if (m or "").lower() == me and u.lower() != me}


def _division_of(db, username: str) -> str:
    return (db.scalar(select(User.division).where(func.lower(User.username) == username.lower()).execution_options(all_divisions=True)) or "").lower()


def _hr_for(p, division: str) -> bool:
    if p.superadmin:
        return True
    s = hr.hr_scope(p)
    return s is None or (division or "") in (s or set())


def _is_hr(p) -> bool:
    return p.superadmin or hr.hr_scope(p) != set()


def _name(db, username: str) -> str:
    return db.scalar(select(User.display_name).where(func.lower(User.username) == username.lower()).execution_options(all_divisions=True)) or username


def _cycles_for(db, division: str):
    """Open cycles that apply to a person of this division (their division's and the group-wide ones)."""
    return db.scalars(select(ReviewCycle).where(ReviewCycle.open.is_(True), ReviewCycle.division.in_(["", division or ""]))
                      .execution_options(all_divisions=True).order_by(ReviewCycle.at.desc())).all()


def _review_view(db, r: Review, cyc: ReviewCycle, *, as_manager=False, as_hr=False, mine=False):
    x = {"id": r.id, "cycle": {"id": cyc.id, "name": cyc.name, "due": cyc.due.isoformat() if cyc.due else None, "open": cyc.open},
         "username": r.username, "name": _name(db, r.username),
         "achievements": r.achievements, "improve": r.improve, "next_goals": r.next_goals, "self_rating": r.self_rating,
         "self_done": r.self_done.isoformat() if r.self_done else None,
         "manager_comments": r.manager_comments, "manager_rating": r.manager_rating,
         "manager_done": r.manager_done.isoformat() if r.manager_done else None, "manager_name": _name(db, r.manager) if r.manager else ""}
    x["can_edit_self"] = mine and cyc.open and not r.self_done
    x["can_edit_manager"] = as_manager and cyc.open and bool(r.self_done) and not r.manager_done
    return x


def _cycle(db, cid: int):
    """Load a cycle by id without the guard; callers check the division themselves (explicitly, below)."""
    return db.scalar(select(ReviewCycle).where(ReviewCycle.id == cid).execution_options(all_divisions=True))


def _ensure_review(db, cycle_id: int, username: str) -> Review:
    r = db.scalar(select(Review).where(Review.cycle_id == cycle_id, Review.username == username).execution_options(all_divisions=True))
    if not r:
        r = Review(cycle_id=cycle_id, username=username)
        db.add(r)
        db.flush()
    return r


# ------------------------------------------------------------------ the person's own page
@router.get("")
def overview(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = _me(p)
    mydiv = _division_of(db, me)
    mine = []
    for c in _cycles_for(db, mydiv):
        r = db.scalar(select(Review).where(Review.cycle_id == c.id, Review.username == me).execution_options(all_divisions=True))
        mine.append(_review_view(db, r, c, mine=True) if r else {"id": None, "cycle": {"id": c.id, "name": c.name, "due": c.due.isoformat() if c.due else None, "open": True},
                                                               "username": me, "self_done": None, "manager_done": None, "can_edit_self": True})
    team = []
    reps = sorted(_reports(db, p))
    for u in reps:
        div = _division_of(db, u)
        for c in _cycles_for(db, div):
            r = db.scalar(select(Review).where(Review.cycle_id == c.id, Review.username == u).execution_options(all_divisions=True))
            team.append(_review_view(db, r, c, as_manager=True) if r else {"id": None, "cycle": {"id": c.id, "name": c.name, "open": True}, "username": u,
                                                                          "name": _name(db, u), "self_done": None, "manager_done": None})
    return {"mine": mine, "team": team, "is_manager": bool(reps), "is_hr": _is_hr(p)}


class SelfIn(BaseModel):
    achievements: str = Field("", max_length=4000)
    improve: str = Field("", max_length=4000)
    next_goals: str = Field("", max_length=4000)
    self_rating: int | None = Field(None, ge=1, le=5)
    submit: bool = False


@router.put("/cycles/{cid}/self")
def save_self(cid: int, b: SelfIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    me = _me(p)
    c = _cycle(db, cid)
    if not c or not c.open or cid not in {x.id for x in _cycles_for(db, _division_of(db, me))}:
        raise HTTPException(404, "This review is not open for you.")
    r = _ensure_review(db, cid, me)
    if r.self_done:
        raise HTTPException(409, "You already submitted this review.")
    r.achievements, r.improve, r.next_goals, r.self_rating = b.achievements.strip(), b.improve.strip(), b.next_goals.strip(), b.self_rating
    if b.submit:
        r.self_done = now()
        audit(db, p.username, "review.self_submit", f"cycle {cid}", None, client_ip(req))
        mgr = hr.line_manager(db, me)
        if mgr:
            try:
                from .personal import notify
                notify(db, [mgr], "info", f"📝 {_name(db, me)} finished their self-review", "Add your comments in Reviews & goals.", "/reviews")
            except Exception:                    # noqa: BLE001 — a notice must not lose the review
                pass
    db.commit()
    return {"ok": True}


class MgrIn(BaseModel):
    manager_comments: str = Field("", max_length=4000)
    manager_rating: int | None = Field(None, ge=1, le=5)
    submit: bool = False


@router.put("/{rid}/manager")
def save_manager(rid: int, b: MgrIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = db.scalar(select(Review).where(Review.id == rid).execution_options(all_divisions=True))
    if not r or r.username not in _reports(db, p):
        raise HTTPException(404, "Not found.")                         # only the person's own line manager
    c = _cycle(db, r.cycle_id)
    if not c or not c.open:
        raise HTTPException(409, "This review cycle is closed.")
    if not r.self_done:
        raise HTTPException(409, "Wait until they submit their self-review.")
    if r.manager_done:
        raise HTTPException(409, "You already submitted your part.")
    r.manager, r.manager_comments, r.manager_rating = _me(p), b.manager_comments.strip(), b.manager_rating
    if b.submit:
        r.manager_done = now()
        audit(db, p.username, "review.manager_submit", f"{r.username} cycle {r.cycle_id}", None, client_ip(req))
        try:
            from .personal import notify
            notify(db, [r.username], "info", "✅ Your review is complete", "Your manager added their comments.", "/reviews")
        except Exception:                        # noqa: BLE001
            pass
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ HR
class CycleIn(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    division: str = Field("", max_length=24)
    due: date | None = None


@router.get("/hr")
def hr_view(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _is_hr(p):
        raise HTTPException(403, "For HR.")
    cycles = [c for c in db.scalars(select(ReviewCycle).execution_options(all_divisions=True).order_by(ReviewCycle.at.desc()).limit(40)) if _hr_for(p, c.division)]
    scope = None if p.superadmin else hr.hr_scope(p)
    out = []
    everyone = db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True)).execution_options(all_divisions=True)).all()
    for c in cycles:
        people = [u for u in everyone if (not c.division or (u.division or "").lower() == c.division) and (scope is None or (u.division or "") in scope)
                  and not authz.SERVICE_ACCOUNT.search(u.username)]
        revs = {r.username: r for r in db.scalars(select(Review).where(Review.cycle_id == c.id).execution_options(all_divisions=True))}
        rows = [{"username": u.username, "name": u.display_name or u.username, "division": u.division,
                 "self_done": bool(revs.get(u.username.lower()) and revs[u.username.lower()].self_done),
                 "manager_done": bool(revs.get(u.username.lower()) and revs[u.username.lower()].manager_done),
                 "review_id": revs[u.username.lower()].id if u.username.lower() in revs else None} for u in people]
        out.append({"id": c.id, "name": c.name, "division": c.division, "due": c.due.isoformat() if c.due else None, "open": c.open,
                    "total": len(rows), "self_done": sum(r["self_done"] for r in rows), "manager_done": sum(r["manager_done"] for r in rows),
                    "people": sorted(rows, key=lambda r: (r["manager_done"], r["self_done"], r["name"]))})
    return {"cycles": out, "divisions": [d for d in teams.division_keys() if _hr_for(p, d)]}


@router.get("/hr/review/{rid}")
def hr_review(rid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.scalar(select(Review).where(Review.id == rid).execution_options(all_divisions=True))
    if not r or not _is_hr(p) or not _hr_for(p, _division_of(db, r.username)):
        raise HTTPException(404, "Not found.")
    return _review_view(db, r, _cycle(db, r.cycle_id), as_hr=True)


@router.post("/hr/cycles")
def open_cycle(b: CycleIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    d = b.division.lower()
    if d not in teams.division_keys() or not _is_hr(p) or not _hr_for(p, d) or (d == "" and not (p.superadmin or hr.hr_scope(p) is None)):
        raise HTTPException(403, "You can open reviews only for the divisions you are HR for.")
    c = ReviewCycle(name=b.name.strip(), division=d, due=b.due, by=p.username)
    db.add(c)
    db.flush()
    audit(db, p.username, "review.cycle_open", c.name, {"division": d}, client_ip(req))
    db.commit()
    return {"ok": True, "id": c.id}


@router.post("/hr/cycles/{cid}/close")
def close_cycle(cid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    c = db.scalar(select(ReviewCycle).where(ReviewCycle.id == cid).execution_options(all_divisions=True))
    if not c or not _is_hr(p) or not _hr_for(p, c.division):
        raise HTTPException(404, "Not found.")
    c.open = False
    audit(db, p.username, "review.cycle_close", c.name, None, client_ip(req))
    db.commit()
    return {"ok": True}
