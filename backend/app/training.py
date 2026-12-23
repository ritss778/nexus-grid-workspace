"""Training & certifications — courses, who must take them, completion with certificate, and re-certification.

* A course has a category, an optional validity (months) and an audience (same "who" spec as the approval steps:
  groups, titles, users, areas). Mandatory courses are assigned to their audience automatically every night.
* Each person sees their own training (/training), marks it done with a date, score and certificate; HR (or anyone with
  feature:training_admin) verifies it. Reminders at 14, 7 and 1 days before the due date and weekly once overdue.
* A completed course with a validity is re-assigned 30 days before the certificate lapses.
"""
import re, time, logging
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, Date, DateTime, Integer, LargeBinary, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import Setting, User, now
from .registers import TEAMS

log = logging.getLogger("nexus.training")
router = APIRouter(prefix="/api/training")
ADMIN_AREA = "feature:training_admin"
CATEGORIES = ["Safety", "Compliance", "Induction", "Technical", "IT & security", "Soft skills", "Management", "Quality", "Other"]
STEPS = (14, 7, 1)
MAX_FILE = 12 * 2**20


class Course(Base):
    __tablename__ = "training_courses"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(48), default="Other")
    description: Mapped[str] = mapped_column(Text, default="")
    provider: Mapped[str] = mapped_column(String(200), default="")
    hours: Mapped[int] = mapped_column(Integer, default=0)
    mandatory: Mapped[bool] = mapped_column(Boolean, default=False)
    self_enrol: Mapped[bool] = mapped_column(Boolean, default=True)
    valid_months: Mapped[int] = mapped_column(Integer, default=0)        # 0 = never expires
    due_days: Mapped[int] = mapped_column(Integer, default=30)           # how long people get after being assigned
    audience: Mapped[dict] = mapped_column(JSON, default=dict)           # who spec (groups, titles, users, areas, all)
    material_url: Mapped[str] = mapped_column(String(500), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), default=now)


class Record(Base):
    __tablename__ = "training_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(Integer, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    division: Mapped[str] = mapped_column(String(32), default="")
    status: Mapped[str] = mapped_column(String(16), default="assigned")   # assigned · completed · waived
    due: Mapped[date | None] = mapped_column(Date, nullable=True)
    completed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    expires: Mapped[date | None] = mapped_column(Date, nullable=True)
    score: Mapped[str] = mapped_column(String(32), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    verified_by: Mapped[str] = mapped_column(String(128), default="")
    file_name: Mapped[str] = mapped_column(String(256), default="")
    file_mime: Mapped[str] = mapped_column(String(128), default="")
    content: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    assigned_by: Mapped[str] = mapped_column(String(128), default="")
    last_notice: Mapped[int | None] = mapped_column(Integer, nullable=True)
    renewed: Mapped[bool] = mapped_column(Boolean, default=False)        # a newer record was opened for re-certification
    at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(Record, who=Record.username)


def _admin(p) -> bool:
    return p.superadmin or authz.can(p, ADMIN_AREA, "full") or wf.matches(p, TEAMS["HR"], None, p.division)


def _iso(d):
    return d.isoformat() if d else None


def _state(r: Record):
    if r.status == "waived":
        return "waived"
    if r.status == "completed":
        if r.expires and r.expires < date.today():
            return "expired"
        if r.expires and (r.expires - date.today()).days <= 30:
            return "expiring"
        return "done" if r.verified_by else "unverified"
    if r.due and r.due < date.today():
        return "overdue"
    return "due"


def _crow(c: Course):
    return {"id": c.id, "title": c.title, "category": c.category, "description": c.description, "provider": c.provider, "hours": c.hours,
            "mandatory": c.mandatory, "self_enrol": c.self_enrol, "valid_months": c.valid_months, "due_days": c.due_days,
            "audience": c.audience or {}, "audience_text": wf._who_desc(c.audience) if c.audience else "Nobody (assign by hand)",
            "material_url": c.material_url, "active": c.active}


def _rrow(r: Record, c: Course | None):
    return {"id": r.id, "course_id": r.course_id, "course": c.title if c else "?", "category": c.category if c else "", "username": r.username,
            "name": r.name, "division": r.division, "status": r.status, "state": _state(r), "due": _iso(r.due), "completed_on": _iso(r.completed_on),
            "expires": _iso(r.expires), "score": r.score, "notes": r.notes, "verified_by": r.verified_by, "certificate": r.file_name or None,
            "mandatory": bool(c and c.mandatory), "material_url": c.material_url if c else ""}


def _courses(db):
    return {c.id: c for c in db.scalars(select(Course))}


def _open(db, course_id, username):
    """The person's current record for this course (not replaced by a re-certification)."""
    return db.scalar(select(Record).where(Record.course_id == course_id, Record.username == username, Record.renewed.is_(False))
                     .order_by(Record.id.desc()).limit(1))


def _add_months(d: date, m: int) -> date:
    y, mo = divmod(d.month - 1 + m, 12)
    import calendar
    nd = date(d.year + y, mo + 1, 1)
    return nd.replace(day=min(d.day, calendar.monthrange(nd.year, nd.month)[1]))


def _assign(db, c: Course, usernames, by: str, due: date | None = None) -> int:
    from .personal import notify
    made = []
    users = {u.username.lower(): u for u in db.scalars(select(User).where(func.lower(User.username).in_([x.lower() for x in usernames])))}
    for un, u in users.items():
        cur = _open(db, c.id, un)
        if cur and _state(cur) not in ("expired", "expiring"):
            continue
        if cur:
            cur.renewed = True
        db.add(Record(course_id=c.id, username=un, name=u.display_name or un, division=u.division or "", assigned_by=by,
                      due=due or date.today() + timedelta(days=max(1, c.due_days or 30))))
        made.append(un)
    if made:
        notify(db, made, "training", f"Training to do: {c.title}", f"{'Mandatory · ' if c.mandatory else ''}{c.category} · see My training", "/training")
    return len(made)


# ================================================================== people
@router.get("/my")
def my(p=Depends(current), db: DB = Depends(get_db)):
    cs = _courses(db)
    rows = db.scalars(select(Record).where(Record.username == p.username.lower(), Record.renewed.is_(False)).order_by(Record.due)).all()
    mine = {r.course_id for r in rows}
    offer = [_crow(c) for c in cs.values() if c.active and c.self_enrol and c.id not in mine]
    return {"items": [_rrow(r, cs.get(r.course_id)) for r in rows], "catalogue": offer, "admin": _admin(p),
            "hours": sum((cs[r.course_id].hours or 0) for r in rows if r.status == "completed" and r.course_id in cs)}


@router.post("/courses/{cid}/enrol")
def enrol(cid: int, p=Depends(current), db: DB = Depends(get_db)):
    c = db.get(Course, cid)
    if not c or not c.active or not c.self_enrol:
        raise HTTPException(404)
    n = _assign(db, c, [p.username], p.username)
    db.commit()
    return {"ok": True, "added": n}


class DoneIn(BaseModel):
    completed_on: str
    score: str = Field("", max_length=32)
    notes: str = Field("", max_length=4000)
    file: dict | None = None


def _rec(db, rid, p, admin_only=False) -> Record:
    r = db.get(Record, rid)
    if not r or not ((not admin_only and r.username == p.username.lower()) or _admin(p)):
        raise HTTPException(404)
    return r


@router.post("/records/{rid}/complete")
def complete(rid: int, b: DoneIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _rec(db, rid, p)
    c = db.get(Course, r.course_id)
    try:
        d = date.fromisoformat(b.completed_on[:10])
    except ValueError:
        raise HTTPException(400, "The date must be YYYY-MM-DD.")
    if d > date.today():
        raise HTTPException(400, "The completion date cannot be in the future.")
    r.status, r.completed_on, r.score, r.notes = "completed", d, b.score, b.notes
    r.expires = _add_months(d, c.valid_months) if c and c.valid_months else None
    r.verified_by = p.username if _admin(p) and r.username != p.username.lower() else ""
    r.last_notice = None
    if b.file and b.file.get("data"):
        r.content, r.file_name, r.file_mime = wf.decode_upload(b.file, MAX_FILE, "certificate")
    if not r.verified_by:
        from .personal import notify
        notify(db, wf.resolve(db, TEAMS["HR"], wf.WfRequest(division=r.division, requester=r.username)), "training", f"{r.name} completed {c.title if c else 'a course'}", "Verify it in Training", "/training")
    audit(db, p.username, "training.complete", f"{r.username} · {c.title if c else r.course_id}", {"on": b.completed_on}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/records/{rid}/certificate")
def certificate(rid: int, p=Depends(current), db: DB = Depends(get_db)):
    r = _rec(db, rid, p)
    if not r.content:
        raise HTTPException(404)
    safe = r.file_mime if re.fullmatch(r"(image/(png|jpeg|webp)|application/pdf)", r.file_mime or "") else "application/octet-stream"
    return Response(r.content, media_type=safe, headers=wf.file_headers(r.file_name, safe))


# ================================================================== HR / training admins
@router.get("/courses")
def courses(p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403)
    cs = _courses(db)
    counts = {}
    for r in db.scalars(select(Record).where(Record.renewed.is_(False))):
        k = counts.setdefault(r.course_id, {"assigned": 0, "done": 0, "overdue": 0})
        st = _state(r)
        k["assigned"] += 1
        k["done"] += st in ("done", "unverified", "expiring")
        k["overdue"] += st in ("overdue", "expired")
    return {"items": [{**_crow(c), **counts.get(c.id, {"assigned": 0, "done": 0, "overdue": 0})} for c in sorted(cs.values(), key=lambda c: c.title.lower())],
            "categories": CATEGORIES}


class CourseIn(BaseModel):
    id: int | None = None
    title: str = Field(min_length=2, max_length=200)
    category: str = "Other"
    description: str = Field("", max_length=8000)
    provider: str = Field("", max_length=200)
    hours: int = Field(0, ge=0, le=2000)
    mandatory: bool = False
    self_enrol: bool = True
    valid_months: int = Field(0, ge=0, le=240)
    due_days: int = Field(30, ge=1, le=730)
    audience: dict = Field(default_factory=dict)
    material_url: str = Field("", max_length=500)
    active: bool = True


@router.put("/courses")
def put_course(b: CourseIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403, "Only HR and training admins manage courses.")
    if b.material_url and not re.match(r"^https?://", b.material_url):
        raise HTTPException(400, "The material link must start with http:// or https://")
    c = db.get(Course, b.id) if b.id else Course()
    if b.id and not c:
        raise HTTPException(404)
    aud = {k: [str(x)[:200] for x in (b.audience.get(k) or [])][:200] for k in ("groups", "titles", "users", "areas", "group_templates")}
    aud = {k: v for k, v in aud.items() if v}
    if b.audience.get("all"):
        aud["all"] = True
    for k in ("title", "description", "provider", "hours", "mandatory", "self_enrol", "valid_months", "due_days", "material_url", "active"):
        setattr(c, k, getattr(b, k))
    c.category = b.category if b.category in CATEGORIES else "Other"
    c.audience, c.updated_by, c.updated_at = aud, p.username, now()
    db.add(c)
    audit(db, p.username, "training.course", c.title, {"mandatory": c.mandatory}, client_ip(req))
    db.commit()
    return {"ok": True, "id": c.id}


class AssignIn(BaseModel):
    users: list[str] = Field(default_factory=list, max_length=2000)
    audience: bool = False          # also everybody in the course's audience
    due: str | None = None


@router.post("/courses/{cid}/assign")
def assign(cid: int, b: AssignIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403)
    c = db.get(Course, cid)
    if not c:
        raise HTTPException(404)
    who = set(x.strip().lower() for x in b.users if x.strip())
    divs.check_people(db, p, who)
    if b.audience and c.audience:
        who |= _inside(db, p, _audience(db, c))
    try:
        due = date.fromisoformat(b.due[:10]) if b.due else None
    except ValueError:
        raise HTTPException(400, "The due date must be YYYY-MM-DD.")
    n = _assign(db, c, sorted(who), p.username, due)
    audit(db, p.username, "training.assign", c.title, {"added": n}, client_ip(req))
    db.commit()
    return {"ok": True, "added": n}


def _inside(db, p, usernames) -> set:
    """Of these people, the ones in this person's divisions."""
    s = divs.scope(p)
    return set(usernames) if s is None else {n for n, d in db.execute(select(func.lower(User.username), User.division).where(func.lower(User.username).in_(list(usernames) or [""]))) if (d or "").lower() in s}


def _audience(db, c: Course):
    if not c.audience:
        return []
    if c.audience.get("all"):
        return [u.username.lower() for u in db.scalars(select(User).where(User.enabled.is_(True)))]
    out = wf.resolve(db, c.audience, None)
    # resolve() falls back to the superadmins when nobody matches; an empty audience must stay empty
    return out if any(c.audience.get(k) for k in ("groups", "titles", "users", "areas", "group_templates")) else []


@router.get("/records")
def records(course: int = 0, state: str = "", q: str = "", p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403)
    cs = _courses(db)
    qq = select(Record).where(Record.renewed.is_(False)).order_by(Record.due)
    if course:
        qq = qq.where(Record.course_id == course)
    rows = [_rrow(r, cs.get(r.course_id)) for r in db.scalars(qq.limit(5000))]
    if state:
        rows = [r for r in rows if r["state"] == state]
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r["name"].lower() or ql in r["username"] or ql in r["course"].lower()]
    return {"items": rows}


@router.post("/records/{rid}/verify")
def verify(rid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _rec(db, rid, p, admin_only=True)
    if r.status != "completed":
        raise HTTPException(400, "Only completed training can be verified.")
    if r.username == p.username.lower() and not p.superadmin:
        raise HTTPException(403, "Someone else must verify your own training.")
    r.verified_by = p.username
    audit(db, p.username, "training.verify", f"{r.username} #{r.course_id}", None, client_ip(req))
    db.commit()
    return {"ok": True}


class WaiveIn(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)


@router.post("/records/{rid}/waive")
def waive(rid: int, b: WaiveIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _rec(db, rid, p, admin_only=True)
    r.status, r.notes = "waived", f"Waived by {p.name}: {b.reason}"
    audit(db, p.username, "training.waive", f"{r.username} #{r.course_id}", {"reason": b.reason}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/records/{rid}")
def delete_record(rid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _rec(db, rid, p, admin_only=True)
    audit(db, p.username, "training.unassign", f"{r.username} #{r.course_id}", None, client_ip(req))
    db.delete(r)
    db.commit()
    return {"ok": True}


@router.get("/matrix")
def matrix(division: str = "", p=Depends(current), db: DB = Depends(get_db)):
    """People × mandatory courses: who is compliant."""
    if not _admin(p):
        raise HTTPException(403)
    cs = [c for c in _courses(db).values() if c.mandatory and c.active]
    recs = {}
    for r in db.scalars(select(Record).where(Record.renewed.is_(False), Record.course_id.in_([c.id for c in cs] or [0]))):
        recs[(r.username, r.course_id)] = _state(r)
    people = {}
    for c in cs:
        for un in _inside(db, p, _audience(db, c)):
            people.setdefault(un, {})[c.id] = recs.get((un, c.id), "missing")
    for (un, cid), st in recs.items():
        people.setdefault(un, {})[cid] = st
    users = {u.username.lower(): u for u in db.scalars(select(User).where(func.lower(User.username).in_(list(people) or [""])))}
    rows = []
    for un, m in people.items():
        u = users.get(un)
        if division and (not u or (u.division or "") != division):
            continue
        ok = sum(1 for s in m.values() if s in ("done", "unverified", "expiring", "waived"))
        rows.append({"username": un, "name": (u.display_name if u else un) or un, "division": (u.division if u else "") or "",
                     "states": {str(k): v for k, v in m.items()}, "compliant": ok == len(m), "score": round(100 * ok / len(m)) if m else 100})
    rows.sort(key=lambda r: (r["compliant"], r["name"].lower()))
    total = len(rows)
    return {"courses": [{"id": c.id, "title": c.title, "category": c.category} for c in cs], "people": rows,
            "compliance": round(100 * sum(1 for r in rows if r["compliant"]) / total) if total else 100}


@router.get("/export.csv")
def export_csv(p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403)
    import csv, io
    cs = _courses(db)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Person", "Username", "Division", "Course", "Category", "Status", "Due", "Completed", "Expires", "Score", "Verified by"])
    for r in db.scalars(select(Record).where(Record.renewed.is_(False)).order_by(Record.name)):
        row = _rrow(r, cs.get(r.course_id))
        w.writerow([_csv(x) for x in (row["name"], row["username"], row["division"], row["course"], row["category"], row["state"], row["due"] or "",
                                      row["completed_on"] or "", row["expires"] or "", row["score"], row["verified_by"])])
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="training.csv"'})


def _csv(v):
    s = str(v or "")
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


# ================================================================== nightly: auto-assign, re-certify, remind
def sweep(db: DB):
    from .personal import notify
    today = date.today()
    cs = _courses(db)
    for c in cs.values():
        if not c.active:
            continue
        if c.mandatory and c.audience:
            _assign(db, c, _audience(db, c), "system")
        if c.valid_months:
            lapsing = db.scalars(select(Record).where(Record.course_id == c.id, Record.status == "completed", Record.renewed.is_(False),
                                                      Record.expires.is_not(None), Record.expires <= today + timedelta(days=30))).all()
            if lapsing:
                _assign(db, c, [r.username for r in lapsing], "system")
    db.flush()
    for r in db.scalars(select(Record).where(Record.status == "assigned", Record.renewed.is_(False), Record.due.is_not(None),
                                             Record.due <= today + timedelta(days=14))):
        left = (r.due - today).days
        step = next((s for s in sorted(STEPS) if left <= s and (r.last_notice is None or r.last_notice > s)), None) if left >= 0 else None
        overdue_week = -((-left) // 7) - 1 if left < 0 else None
        if step is None and not (left < 0 and (r.last_notice is None or r.last_notice > overdue_week)):
            continue
        c = cs.get(r.course_id)
        notify(db, [r.username], "training", f"{c.title if c else 'Training'} {'overdue by ' + str(-left) + ' days' if left < 0 else 'due in ' + str(left) + ' day' + ('s' if left != 1 else '')}",
               "Open My training to mark it done", "/training")
        r.last_notice = step if step is not None else overdue_week
    db.commit()


def loop():
    time.sleep(240)
    while True:
        try:
            with SessionLocal() as db:
                s = db.get(Setting, "training_last_sweep")
                if not s or (s.value or {}).get("day") != date.today().isoformat():
                    sweep(db)
                    s = s or Setting(key="training_last_sweep")
                    s.value = {"day": date.today().isoformat()}
                    db.add(s)
                    db.commit()
        except Exception:
            log.exception("training sweep failed")
        time.sleep(3600)
