"""People lifecycle: joiners, movers and leavers.

* A person who appears in AD (however the account was made) gets the joiner steps; a department move gets the mover steps;
  an account that gets disabled in AD gets the leaver clean-up in the other systems (AD itself is left as the admin made it).
* HR can also run a planned departure from the Leaving page: last day, hand-over, checklist; on that day (or at once) the account
  is switched off everywhere. Nothing is ever deleted.
* The work in other systems (AD, Authentik, Snipe-IT, Zammad, Vault, tasks, NAS folders) is done by ga-lifecycle-runner (root,
  every minute) which claims queued jobs here over localhost; the dashboard's own data (sessions, phone alerts, bookings, leave,
  visitors) is cleaned here when the job finishes.
"""
import hmac, logging, re, threading, time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config, divs
from .auth import audit, current
from .db import get_db, session_scope
from .models import Booking, LeaveRequest, LifecycleJob, OffboardCase, Session, User, Visitor
from .personal import notify

log = logging.getLogger("nexus.lifecycle")
router = APIRouter(prefix="/api")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
REASONS = {"resignation": "Resignation", "termination": "Termination", "end_of_contract": "End of contract", "retirement": "Retirement", "transfer": "Transfer out of the group", "other": "Other"}
DEFAULT_CHECKLIST = ["Exit interview done", "Hand-over notes received from the person", "Equipment returned (laptop, phone, accessories)", "ID card and door access card returned",
                     "Final settlement / leave encashment prepared", "Experience letter prepared", "Company SIM and desk-phone extension handled", "Mailbox hand-over arranged"]
SKIP_USERS = re.compile(r"^(svc[-_.]|snipeit|krbtgt$|guest$|administrator$|test$)", re.I)
_lock = threading.Lock()


divs.guard(OffboardCase, who=OffboardCase.username, own=(OffboardCase.requested_by, OffboardCase.manager))
divs.guard(LifecycleJob, who=LifecycleJob.username)


def _today() -> date:
    return datetime.now(TZ).date()


def _now():
    return datetime.now(timezone.utc)


def _can(p: authz.Principal) -> bool:
    return authz.can(p, "feature:offboard", "full")


def _people_to_tell(db: DB, who: str = "", extra=()):
    """HR, the superadmins and anyone given the Leaving feature."""
    out = set(config.SUPERADMINS) | {x.lower() for x in extra if x}
    from . import hr
    div = hr.division_of(who) if who else ""
    for u in db.scalars(select(User).where(User.enabled)):
        gs = {g.name.lower() for g in u.groups}
        if hr.hr_for(gs, div):
            out.add(u.username.lower())
    out.discard(who.lower())
    return sorted(out)


# ---------------------------------------------------------------- queueing
def _active_job(db: DB, kind: str, username: str, source: str | None = None):
    q = select(LifecycleJob).where(LifecycleJob.kind == kind, LifecycleJob.username == username, LifecycleJob.status.in_(("queued", "running")), LifecycleJob.dry_run.is_(False))
    return db.scalar(q)


def _queue(db: DB, kind: str, user: str, name: str, source: str, payload: dict, case_id: int | None = None, dry: bool = False) -> LifecycleJob:
    j = LifecycleJob(kind=kind, username=user, name=name, source=source, case_id=case_id, payload=payload, dry_run=dry)
    db.add(j); db.flush()
    return j


def _leaver_payload(c: OffboardCase, by: str, by_name: str, ad: bool) -> dict:
    return {"name": c.name, "email": c.email, "manager": c.manager, "by": by, "by_name": by_name, "last_day": c.last_day.isoformat() if c.last_day else "", "reason": c.reason,
            "ad": ad, "description": f"Left {c.last_day.isoformat() if c.last_day else _today().isoformat()} ({REASONS.get(c.reason, c.reason)}) — switched off by {by_name or by} via the dashboard"}


def start_case(db: DB, c: OffboardCase, by: str, by_name: str):
    """Queue the real clean-up for this case (AD + the other systems)."""
    if c.status not in ("draft", "scheduled", "failed", "issues"):
        raise HTTPException(409, "This one is already running or finished.")
    j = _queue(db, "leaver", c.username, c.name, "hr", _leaver_payload(c, by, by_name, True), c.id)
    c.status, c.job_id = "running", j.id
    audit(db, by, "offboard.start", c.username, {"case": c.id, "last_day": c.last_day.isoformat() if c.last_day else ""})
    notify(db, _people_to_tell(db, by, [c.manager]), "info", f"Leaving process started: {c.name}", "Access is being switched off now.", "/offboarding")


# ---------------------------------------------------------------- what happens after the runner is done
def _finish_dashboard_side(db: DB, c: OffboardCase | None, username: str, ad_done: bool):
    """The dashboard's own data. Safe to repeat."""
    u = db.scalar(select(User).where(User.username == username))
    if u:
        if ad_done:
            u.enabled = False                                  # the next AD sync agrees; this closes the gap
        for s in db.scalars(select(Session).where(Session.user_id == u.id)):
            db.delete(s)                                       # signed out everywhere
        try:
            from . import push
            push._ntfy("DELETE", "/v1/users", {"username": push._nuser(username)})
            push._put(db, u.id, None)
        except Exception as e:                                 # the push server being down must not stop the rest
            log.warning("push cleanup for %s: %s", username, e)
    now = _now()
    for b in db.scalars(select(Booking).where(Booking.username == username, Booking.status != "cancelled", Booking.end > now)):
        b.status = "cancelled"
    for lr in db.scalars(select(LeaveRequest).where(LeaveRequest.username == username, LeaveRequest.status == "pending")):
        lr.status = "cancelled"
    for v in db.scalars(select(Visitor).where(Visitor.host_username == username, Visitor.expected.is_(True), Visitor.arrived_at.is_(None))):
        db.delete(v)


def apply_result(db: DB, job: LifecycleJob, res: dict):
    job.status = res.get("status", "failed") if res.get("status") in ("done", "issues", "failed") else "failed"
    job.steps, job.extra, job.finished_at = res.get("steps") or [], res.get("extra") or {}, _now()
    pl = job.payload or {}
    if job.dry_run or job.kind == "audit":
        return
    if job.kind in ("lock", "unlock"):
        from . import lockout
        return lockout.job_done(db, job)
    case = db.get(OffboardCase, job.case_id) if job.case_id else None
    if job.kind == "leaver":
        steps = {s["name"]: s["ok"] for s in job.steps}
        ad_ok = job.source == "auto" or any(k.startswith("AD account") and v for k, v in steps.items())
        _finish_dashboard_side(db, case, job.username, ad_ok)
        if case:
            case.status = "done" if job.status == "done" else job.status
        bad = [s["name"] for s in job.steps if not s["ok"]]
        extra = ((job.extra or {}).get("assets") or [])
        notify(db, _people_to_tell(db, "", [pl.get("manager", "")]), "info" if not bad else "warning", f"{'Left' if not bad else 'Leaver clean-up needs attention'}: {job.name or job.username}",
               (f"Equipment to collect: {', '.join(extra[:6])}. " if extra else "") + (f"Problems: {', '.join(bad)}." if bad else "All systems are switched off."), "/offboarding")
    elif job.kind in ("joiner", "mover"):
        bad = [s["name"] for s in job.steps if not s["ok"]]
        if job.kind == "joiner":
            notify(db, [job.username], "info", "Welcome to NEXUS-GRID 👋", "Your dashboard is ready. The How-to guides show the basics, and the Ask-the-assistant page answers questions about them.", "/guides")
        notify(db, _people_to_tell(db), "info" if not bad else "warning", f"{'New person' if job.kind == 'joiner' else 'Department change'}: {job.name or job.username}",
               ("Set up in the other systems." if not bad else f"Needs attention: {', '.join(bad)}."), "/offboarding?tab=people")


# ---------------------------------------------------------------- detection after every AD sync
def detect(db: DB, prev: dict, seen: set):
    """prev = {username: (enabled, department key)} from before this sync. Creates jobs for what changed."""
    if not prev:
        return                                                  # first ever sync: everybody is "known", nothing is new
    db.flush()
    users = {u.username: u for u in db.scalars(select(User).where(User.username.in_(list(seen))))}
    for sam, u in users.items():
        if SKIP_USERS.match(sam):
            continue
        dept = u.department.key if u.department else ""
        if sam not in prev:
            if u.enabled and not _active_job(db, "joiner", sam):
                _queue(db, "joiner", sam, u.display_name, "auto", {"first": u.first_name, "last": (u.display_name or "").replace(u.first_name or "", "", 1).strip(), "email": u.email, "department": dept})
                log.info("lifecycle: new person %s", sam)
            continue
        was_en, was_dept = prev[sam]
        if was_en and not u.enabled and not _active_job(db, "leaver", sam):
            from . import lockout
            if lockout.active(db, sam):
                continue                                        # an emergency lockout can be undone: it is not a leaver
            case = db.scalar(select(OffboardCase).where(OffboardCase.username == sam, OffboardCase.status.in_(("draft", "scheduled", "running"))))
            if case:
                continue                                        # HR's own process is handling it
            c = OffboardCase(username=sam, name=u.display_name, division=u.division or "", department=u.department.name if u.department else "", title=u.title or "", email=u.email or "",
                             reason="other", last_day=_today(), notes="Account was disabled in AD — the other systems are being switched off automatically.", status="running", requested_by="AD",
                             checklist=[{"t": t, "done": False} for t in DEFAULT_CHECKLIST])
            db.add(c); db.flush()
            j = _queue(db, "leaver", sam, u.display_name, "auto", _leaver_payload(c, "AD", "AD", False), c.id)
            c.job_id = j.id
            log.info("lifecycle: %s disabled in AD", sam)
        elif u.enabled and was_en and was_dept and dept and dept != was_dept and not _active_job(db, "mover", sam):
            _queue(db, "mover", sam, u.display_name, "auto", {"email": u.email, "from": was_dept, "to": dept})
            log.info("lifecycle: %s moved %s -> %s", sam, was_dept, dept)


# ---------------------------------------------------------------- planned departures: the scheduler
def tick():
    with session_scope() as db:
        today = _today()
        if datetime.now().minute == 7:                                 # once an hour is plenty for the retention sweep
            try:
                from . import leavelinks
                leavelinks.purge_old(db)
            except Exception:
                log.exception("leave request retention")
        for c in db.scalars(select(OffboardCase).where(OffboardCase.status == "scheduled")):
            if c.disable_now or (c.last_day and c.last_day <= today):
                start_case(db, c, "scheduler", "the schedule")
            elif c.last_day and c.last_day - today <= timedelta(days=3) and not any(x.get("reminded") for x in c.checklist[:1]):
                notify(db, _people_to_tell(db, "", [c.manager]), "info", f"{c.name} leaves on {c.last_day.strftime('%d %b')}", "Hand-over, equipment and the checklist — open Leaving.", "/offboarding")
                if c.checklist:
                    c.checklist = [{**c.checklist[0], "reminded": True}] + c.checklist[1:]


def loop():
    while True:
        try:
            tick()
        except Exception:
            log.exception("lifecycle tick")
        time.sleep(60)


# ---------------------------------------------------------------- internal API for the runner (engine key, localhost)
def _runner(req: Request):
    if not config.ENGINE_KEY or not hmac.compare_digest(req.headers.get("x-engine-key", ""), config.ENGINE_KEY) or (req.client and req.client.host not in ("127.0.0.1", "::1")):
        raise HTTPException(403)


@router.post("/internal/lifecycle/claim")
def claim(req: Request, db: DB = Depends(get_db)):
    _runner(req)
    with _lock:
        j = db.scalar(select(LifecycleJob).where(LifecycleJob.status == "queued").order_by(LifecycleJob.id).limit(1))
        if not j:
            # a runner that died mid-job leaves it "running": give it back after 15 minutes
            j = db.scalar(select(LifecycleJob).where(LifecycleJob.status == "running", LifecycleJob.claimed_at < _now() - timedelta(minutes=15)).order_by(LifecycleJob.id).limit(1))
        if not j:
            return {"job": None}
        j.status, j.claimed_at = "running", _now()
        db.commit()
        return {"job": {"id": j.id, "kind": j.kind, "username": j.username, "dry_run": j.dry_run, "payload": j.payload}}


@router.post("/internal/lifecycle/{jid}/result")
async def result(jid: int, req: Request, db: DB = Depends(get_db)):
    _runner(req)
    j = db.get(LifecycleJob, jid)
    if not j:
        raise HTTPException(404)
    apply_result(db, j, await req.json())
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- the Leaving page API
class CaseIn(BaseModel):
    username: str = Field(..., max_length=128)
    last_day: date
    reason: str = "resignation"
    manager: str = Field("", max_length=128)
    disable_now: bool = False
    notes: str = Field("", max_length=4000)
    checklist: list[str] | None = None


def _case_view(db: DB, c: OffboardCase, with_job=True, jobs=None):
    j = ((jobs.get(c.job_id) if jobs is not None else db.get(LifecycleJob, c.job_id)) if (c.job_id and with_job) else None)
    return {"id": c.id, "username": c.username, "name": c.name, "division": c.division, "department": c.department, "title": c.title, "manager": c.manager, "reason": c.reason,
            "reason_label": REASONS.get(c.reason, c.reason), "last_day": c.last_day.isoformat() if c.last_day else None, "disable_now": c.disable_now, "notes": c.notes, "checklist": c.checklist,
            "status": c.status, "by": c.requested_by, "created": c.created_at.isoformat(), "days_left": (c.last_day - _today()).days if c.last_day else None,
            "job": ({"id": j.id, "status": j.status, "steps": j.steps, "dry_run": j.dry_run, "assets": (j.extra or {}).get("assets", [])} if j else None)}


def _need(p):
    if not _can(p):
        raise HTTPException(403, "Only HR and IT can manage leavers.")


@router.get("/offboarding")
def list_cases(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    rows = db.scalars(select(OffboardCase).order_by(OffboardCase.status.in_(("done", "cancelled")), OffboardCase.last_day.asc().nulls_last(), OffboardCase.id.desc()).limit(300)).all()
    jobs = db.scalars(select(LifecycleJob).where(LifecycleJob.kind.in_(("joiner", "mover"))).order_by(LifecycleJob.id.desc()).limit(40)).all()
    month = _today() - timedelta(days=30)
    ids = [c.job_id for c in rows if c.job_id]
    jmap = {j.id: j for j in db.scalars(select(LifecycleJob).where(LifecycleJob.id.in_(ids)))} if ids else {}
    return {"cases": [_case_view(db, c, jobs=jmap) for c in rows], "reasons": REASONS, "checklist": DEFAULT_CHECKLIST,
            "counts": {"upcoming": sum(1 for c in rows if c.status == "scheduled"), "running": sum(1 for c in rows if c.status == "running"),
                       "done30": sum(1 for c in rows if c.status in ("done", "issues") and c.last_day and c.last_day >= month), "attention": sum(1 for c in rows if c.status in ("issues", "failed"))},
            "people": [{"id": j.id, "kind": j.kind, "user": j.username, "name": j.name, "status": j.status, "at": j.created_at.isoformat(), "steps": j.steps, "source": j.source} for j in jobs]}


def _validate_person(db: DB, p: authz.Principal, username: str) -> User:
    u = db.scalar(select(User).where(User.username == username.lower()))
    if not u or not u.enabled:
        raise HTTPException(422, "That person isn't an active user.")
    if not divs.sees(p, u.division):
        raise HTTPException(403, "This person belongs to another division.")
    target = authz.principal(db, u)
    if target.superadmin or target.role == "admin" or u.username in config.SUPERADMINS or SKIP_USERS.match(u.username):
        raise HTTPException(422, "Administrators and service accounts can't be offboarded here — an administrator does that by hand.")
    if u.username == p.username:
        raise HTTPException(422, "You can't start your own departure.")
    if db.scalar(select(OffboardCase.id).where(OffboardCase.username == u.username, OffboardCase.status.in_(("draft", "scheduled", "running")))):
        raise HTTPException(409, "There is already an open leaving process for this person.")
    return u


@router.post("/offboarding")
def create_case(body: CaseIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    if body.reason not in REASONS:
        raise HTTPException(422, "Unknown reason.")
    u = _validate_person(db, p, body.username)
    if body.last_day < _today() - timedelta(days=7):
        raise HTTPException(422, "The last day can't be more than a week in the past.")
    items = body.checklist if body.checklist is not None else DEFAULT_CHECKLIST
    c = OffboardCase(username=u.username, name=u.display_name, division=u.division or "", department=u.department.name if u.department else "", title=u.title or "", email=u.email or "",
                     manager=body.manager.lower(), reason=body.reason, last_day=body.last_day, disable_now=body.disable_now, notes=body.notes, requested_by=p.username,
                     checklist=[{"t": t[:200], "done": False} for t in items[:30]], status="draft")
    db.add(c); db.flush()
    audit(db, p.username, "offboard.create", u.username, {"last_day": body.last_day.isoformat(), "reason": body.reason})
    db.commit()
    return _case_view(db, c)


def _get(db, cid) -> OffboardCase:
    c = db.get(OffboardCase, cid)
    if not c:
        raise HTTPException(404, "Not found.")
    return c


@router.put("/offboarding/{cid}")
def edit_case(cid: int, body: CaseIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    c = _get(db, cid)
    if c.status not in ("draft", "scheduled"):
        raise HTTPException(409, "Only draft or scheduled ones can be changed.")
    c.last_day, c.reason, c.manager, c.disable_now, c.notes = body.last_day, body.reason, body.manager.lower(), body.disable_now, body.notes
    if body.checklist is not None:
        done = {x["t"] for x in c.checklist if x.get("done")}
        c.checklist = [{"t": t[:200], "done": t in done} for t in body.checklist[:30]]
    db.commit()
    return _case_view(db, c)


@router.post("/offboarding/{cid}/check")
def check_item(cid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    c = _get(db, cid)
    try:
        i = int(body.get("i", -1))
    except (TypeError, ValueError):
        raise HTTPException(422, "Invalid item index.")
    if not 0 <= i < len(c.checklist):
        raise HTTPException(422, "No such item.")
    c.checklist = [({**x, "done": bool(body.get("done"))} if k == i else x) for k, x in enumerate(c.checklist)]
    db.commit()
    return _case_view(db, c)


@router.post("/offboarding/{cid}/schedule")
def schedule(cid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    c = _get(db, cid)
    if c.status != "draft":
        raise HTTPException(409, "Only a draft can be scheduled.")
    c.status = "scheduled"
    audit(db, p.username, "offboard.schedule", c.username, {"last_day": c.last_day.isoformat() if c.last_day else ""})
    notify(db, _people_to_tell(db, p.username, [c.manager]), "info", f"{c.name} is leaving on {c.last_day.strftime('%d %b %Y') if c.last_day else '—'}", f"Reason: {REASONS.get(c.reason, c.reason)}. Open Leaving for the hand-over checklist.", "/offboarding")
    db.commit()
    try:
        from . import leavelinks
        leavelinks.task_pack(c, p.username, p.name); db.commit()          # dated tasks: hand-over, exit interview, equipment, mailbox, settlement
    except Exception:
        log.exception("leaver task pack")
    if c.disable_now or (c.last_day and c.last_day <= _today()):
        start_case(db, c, p.username, p.name); db.commit()
    return _case_view(db, c)


@router.post("/offboarding/{cid}/preview")
def preview(cid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """A dry run: the same lookups the real run does, nothing is changed."""
    _need(p)
    c = _get(db, cid)
    j = _queue(db, "leaver", c.username, c.name, "hr", _leaver_payload(c, p.username, p.name, True), c.id, dry=True)
    db.commit()
    return {"job": j.id}


@router.post("/offboarding/{cid}/run")
def run_now(cid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    c = _get(db, cid)
    if str(body.get("confirm", "")).strip().lower() != c.username:
        raise HTTPException(422, f"Type {c.username} to confirm.")
    start_case(db, c, p.username, p.name); db.commit()
    return _case_view(db, c)


@router.post("/offboarding/{cid}/cancel")
def cancel(cid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    c = _get(db, cid)
    if c.status not in ("draft", "scheduled"):
        raise HTTPException(409, "It already started — it can't be cancelled.")
    c.status = "cancelled"
    audit(db, p.username, "offboard.cancel", c.username)
    db.commit()
    return _case_view(db, c)


@router.get("/lifecycle/jobs/{jid}")
def job(jid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    j = db.get(LifecycleJob, jid)
    if not j:
        raise HTTPException(404, "Not found.")
    return {"id": j.id, "kind": j.kind, "status": j.status, "steps": j.steps, "dry_run": j.dry_run, "assets": (j.extra or {}).get("assets", [])}


@router.post("/lifecycle/audit")
def audit_person(body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Where does this person exist? A read-only check of the connected systems."""
    _need(p)
    u = db.scalar(select(User).where(User.username == str(body.get("username", "")).lower()))
    if not u or not divs.sees(p, u.division):
        raise HTTPException(404, "Unknown person.")
    j = _queue(db, "audit", u.username, u.display_name, "manual", {"email": u.email}, None, dry=True)
    db.commit()
    return {"job": j.id, "dashboard": {"enabled": u.enabled, "in_ad": u.in_ad, "ou": u.ou_path, "groups": len(u.groups), "department": u.department.name if u.department else "", "division": u.division}}
