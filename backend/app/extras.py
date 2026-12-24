"""Small built-in apps: internet speed (history from nexus-speedtest), private translation (LibreTranslate on 127.0.0.1:8316)
and room / equipment booking (tables book_resources, bookings)."""
import os
import json, time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx
import hashlib
from collections import OrderedDict
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import String, and_, cast, func, or_, select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config, teams
from .auth import audit, current
from .db import get_db
from .models import Booking, BookResource, LeaveRequest, User, Visitor
from .personal import notify

router = APIRouter(prefix="/api")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
_http = httpx.Client(timeout=60)


def _staff(p: authz.Principal):
    if not p.is_staff:
        raise HTTPException(403, "For IT and the owners.")


def _boss(p: authz.Principal):
    return p.superadmin or p.role == "admin"


# ================================================================ internet speed
HIST, TRIGGER = "/var/lib/nexus-speedtest/history.jsonl", "/var/lib/nexus-speedtest/trigger/run-now"


@router.get("/speed")
def speed(p: authz.Principal = Depends(current)):
    _staff(p)
    rows = []
    try:
        for ln in open(HIST).read().splitlines()[-1000:]:
            try:
                rows.append(json.loads(ln))
            except ValueError:
                pass
    except OSError:
        pass
    ok = [r for r in rows if r.get("ok")]
    now = time.time()

    def avg(k, days):
        v = [r[k] for r in ok if now - r["t"] < days * 86400]
        return round(sum(v) / len(v), 1) if v else None
    try:
        queued = os.path.getmtime(TRIGGER) > now - 300
    except OSError:
        queued = False
    return {"latest": ok[-1] if ok else None, "last_error": next((r for r in reversed(rows) if not r.get("ok")), None), "history": rows[-500:],
            "avg": {k: {"d1": avg(k, 1), "d7": avg(k, 7), "d30": avg(k, 30)} for k in ("down", "up", "ping")},
            "best": max((r["down"] for r in ok), default=None), "worst": min((r["down"] for r in ok), default=None),
            "tests": len(ok), "failures_7d": sum(1 for r in rows if not r.get("ok") and now - r["t"] < 7 * 86400), "running": queued,
            "every": "3 hours", "server": ok[-1]["server"] if ok else ""}


@router.post("/speed/run")
def speed_run(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _staff(p)
    try:
        if os.path.getmtime(TRIGGER) > time.time() - 900:
            raise HTTPException(429, "A test was started in the last 15 minutes — each one uses ~300 MB of data.")
    except OSError:
        pass
    with open(TRIGGER, "w") as f:
        f.write(p.username)
    audit(db, p.username, "speed.run")
    db.commit()
    return {"ok": True, "message": "Speed test started — results in about a minute."}


# ================================================================ translation
LANGS = {"en": "English", "fr": "French", "ar": "Arabic", "hi": "Hindi"}


class TrIn(BaseModel):
    q: str = Field(max_length=20000)
    source: str = "auto"
    target: str = "fr"
    format: str = Field("text", pattern="^(text|html)$")      # html: wiki pages; the browser cleans the result like any other page


_tr_cache: "OrderedDict[str, dict]" = OrderedDict()            # same text, same answer: only a hash of the text is the key
_tr_rate: dict = {}


@router.get("/updates/weekly")
def weekly_updates(p: authz.Principal = Depends(current)):
    """Weekly update status written by /usr/local/sbin/nexus-weekly-update (Sat 03:00; status refresh daily)."""
    _staff(p)
    try:
        d = json.load(open("/var/lib/nexus-app/weekly-update.json"))
    except (OSError, ValueError):
        return {"available": False}
    hist = []
    try:
        for ln in open("/var/lib/nexus-app/weekly-update-history.jsonl").read().splitlines()[-60:]:
            try:
                h = json.loads(ln)
                if h.get("mode") == "update":
                    hist.append(h)
            except ValueError:
                pass
    except OSError:
        pass
    return {"available": True, "schedule": "Saturday 03:00", **d, "history": hist[-8:]}


@router.post("/translate")
def translate(body: TrIn, p: authz.Principal = Depends(current)):
    if body.target not in LANGS or (body.source != "auto" and body.source not in LANGS):
        raise HTTPException(400, "Pick English, French, Arabic or Hindi.")
    if not body.q.strip():
        return {"text": "", "detected": None}
    key = hashlib.sha256(f"{body.source}|{body.target}|{body.format}|{body.q}".encode()).hexdigest()
    hit = _tr_cache.pop(key, None)                                # several people translate at once: one step, so nothing can vanish in between
    if hit:
        _tr_cache[key] = hit
        return hit
    t = time.time()
    mine = [x for x in _tr_rate.get(p.username, []) if t - x < 60]
    if len(mine) >= 40:
        raise HTTPException(429, "That's a lot of translations at once. Please wait a minute.")
    _tr_rate[p.username] = mine + [t]
    try:
        r = _http.post(os.environ.get("NEXUS_TRANSLATE_URL", "http://127.0.0.1:8316").rstrip("/") + "/translate", json={"q": body.q, "source": body.source, "target": body.target, "format": body.format})
    except httpx.HTTPError:
        raise HTTPException(503, "The translator isn't answering — it may still be starting.")
    if r.status_code >= 400:
        raise HTTPException(400, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {}).get("error") or "Couldn't translate that.")
    d = r.json()
    det = d.get("detectedLanguage") or {}
    out = {"text": d.get("translatedText", ""), "detected": det.get("language"), "confidence": det.get("confidence")}
    _tr_cache[key] = out
    while len(_tr_cache) > 1500:
        _tr_cache.popitem(last=False)
    return out


# ================================================================ room & equipment booking
class ResIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    kind: str = "room"
    site: str = "Main office"
    capacity: int = 0
    features: str = ""
    color: str = "#0a84ff"
    needs_approval: bool = False
    active: bool = True


class BookIn(BaseModel):
    resource_id: int
    title: str = Field(min_length=1, max_length=200)
    start: datetime
    end: datetime
    attendees: list[str] = []
    note: str = ""
    repeat_weeks: int = 0                 # also book the same slot for the next N weeks (max 12)


def _res(r: BookResource):
    return {"id": r.id, "name": r.name, "kind": r.kind, "site": r.site, "capacity": r.capacity, "features": r.features, "color": r.color,
            "needs_approval": r.needs_approval, "active": r.active}


def _bk(b: Booking, me: str):
    return {"id": b.id, "resource_id": b.resource_id, "title": b.title, "username": b.username, "name": b.name, "start": b.start.isoformat(),
            "end": b.end.isoformat(), "attendees": b.attendees or [], "note": b.note, "status": b.status, "mine": b.username == me}


@router.get("/bookings")
def bookings(start: str = "", days: int = 7, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    try:
        s = (lambda d: d.astimezone(TZ) if d.tzinfo else d.replace(tzinfo=TZ))(datetime.fromisoformat(start)) if start else datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    except ValueError:
        raise HTTPException(400, "Bad date.")
    e = s + timedelta(days=max(1, min(days, 42)))
    res = db.scalars(select(BookResource).order_by(BookResource.kind, BookResource.name)).all()
    rows = db.scalars(select(Booking).where(Booking.status != "cancelled", Booking.end > s, Booking.start < e).order_by(Booking.start)).all()
    mine = db.scalars(select(Booking).where(Booking.status != "cancelled", Booking.end > datetime.now(timezone.utc),
                                            or_(Booking.username == p.username.lower(), cast(Booking.attendees, String).contains(f'"{p.username.lower()}"')))
                      .order_by(Booking.start).limit(30)).all()
    return {"resources": [_res(r) for r in res if r.active or _boss(p)], "bookings": [_bk(b, p.username.lower()) for b in rows],
            "mine": [_bk(b, p.username.lower()) for b in mine], "can_manage": _boss(p), "from": s.isoformat(), "to": e.isoformat()}


@router.post("/bookings")
def book(body: BookIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(BookResource, body.resource_id)
    if not r or not r.active:
        raise HTTPException(404, "That room or item isn't bookable.")
    st_in = body.start if body.start.tzinfo else body.start.replace(tzinfo=TZ)
    en_in = body.end if body.end.tzinfo else body.end.replace(tzinfo=TZ)
    st, en = st_in.astimezone(timezone.utc), en_in.astimezone(timezone.utc)
    if en <= st or en - st > timedelta(hours=12):
        raise HTTPException(400, "A booking must end after it starts and last at most 12 hours.")
    if en < datetime.now(timezone.utc):
        raise HTTPException(400, "That time has already passed.")
    made = []
    for w in range(0, max(0, min(body.repeat_weeks, 12)) + 1):
        s2, e2 = st + timedelta(weeks=w), en + timedelta(weeks=w)
        clash = db.scalar(select(Booking).where(Booking.resource_id == r.id, Booking.status != "cancelled", and_(Booking.start < e2, Booking.end > s2)))
        if clash:
            if w == 0:
                raise HTTPException(409, f"{r.name} is already booked then by {clash.name or clash.username} ({clash.title}).")
            continue
        b = Booking(resource_id=r.id, title=body.title.strip(), username=p.username.lower(), name=p.name, start=s2, end=e2,
                    attendees=sorted({a.lower() for a in body.attendees if a})[:50], note=body.note[:2000], status="pending" if r.needs_approval else "booked")
        db.add(b)
        made.append(b)
    db.flush()
    when = made[0].start.astimezone(TZ).strftime("%a %d %b, %H:%M") + "–" + made[0].end.astimezone(TZ).strftime("%H:%M")
    extra = f" (+{len(made) - 1} more weeks)" if len(made) > 1 else ""
    if made[0].attendees:
        notify(db, made[0].attendees, "booking", f"{p.name} invited you: {made[0].title}", f"{r.name} · {when}{extra}", "/bookings")
    if r.needs_approval:
        notify(db, sorted(config.SUPERADMINS), "review", f"Booking to approve: {r.name}", f"{p.name} · {made[0].title} · {when}{extra}", "/bookings")
    audit(db, p.username, "booking.create", r.name, {"when": when, "n": len(made)})
    db.commit()
    return {"ok": True, "ids": [b.id for b in made], "message": f"{r.name} booked {when}{extra}" + (" — waiting for approval" if r.needs_approval else "")}


@router.post("/bookings/{bid}/cancel")
def cancel(bid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    b = db.get(Booking, bid)
    if not b or b.status == "cancelled":
        raise HTTPException(404, "No such booking.")
    if b.username != p.username.lower() and not _boss(p):
        raise HTTPException(403, "Only the person who booked it (or IT) can cancel it.")
    b.status = "cancelled"
    r = db.get(BookResource, b.resource_id)
    if b.attendees:
        notify(db, b.attendees, "booking", f"Cancelled: {b.title}", f"{r.name if r else ''} · {b.start.astimezone(TZ).strftime('%a %d %b, %H:%M')}", "/bookings")
    audit(db, p.username, "booking.cancel", str(bid))
    db.commit()
    return {"ok": True}


@router.post("/bookings/{bid}/approve")
def approve(bid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _boss(p):
        raise HTTPException(403, "Only IT can approve bookings.")
    b = db.get(Booking, bid)
    if not b or b.status != "pending":
        raise HTTPException(404, "Nothing to approve.")
    b.status = "booked"
    notify(db, [b.username], "booking", f"Approved: {b.title}", b.start.astimezone(TZ).strftime("%a %d %b, %H:%M"), "/bookings")
    db.commit()
    return {"ok": True}


@router.post("/bookings/resources")
def res_save(body: ResIn, id: int = 0, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _boss(p):
        raise HTTPException(403, "Only IT can change rooms and equipment.")
    r = db.get(BookResource, id) if id else BookResource()
    if id and not r:
        raise HTTPException(404, "Not found.")
    for k, v in body.model_dump().items():
        setattr(r, k, v)
    db.add(r)
    audit(db, p.username, "booking.resource", body.name)
    db.commit()
    return {"ok": True, "id": r.id}


# ================================================================ leave planner
LEAVE_KINDS = {"annual": "Paid leave", "sick": "Sick leave", "unpaid": "Unpaid leave", "other": "Other"}
FOLDER_STATE = "/var/lib/ga-user-folders/state.json"


def _mgr_group_of(username: str) -> str:
    """The managers' group of this person's department: <manager_group_prefix><Division>-<Department>, lower-case."""
    import re
    try:
        rel = json.load(open(FOLDER_STATE)).get(username.lower(), "")
    except (OSError, ValueError):
        return ""
    parts = rel.split("/")
    if len(parts) != 3 or rel.startswith("_Leavers/"):
        return ""
    if not teams.manager_prefix():
        return ""
    return (teams.manager_prefix() + re.sub(r"[^A-Za-z0-9]+", "-", f"{parts[0]}-{parts[1]}").strip("-")).lower()


def _can_decide(p: authz.Principal, who: str) -> bool:
    """Superadmins, HR, people given 'Approve leave for everyone', and the managers of the requester's department."""
    from . import hr
    if p.superadmin or authz.can(p, "feature:leave_admin", "full"):
        return True
    if hr.is_hr(p) and hr.hr_covers(p, who):
        return True
    g = _mgr_group_of(who)
    return bool(g) and g in p.groups and p.username.lower() != who.lower()


def _hr_for(gs: set, div: str) -> bool:
    from . import hr
    return hr.hr_for(gs, div)


def _approvers_of(db: DB, who: str) -> list[str]:
    """Usernames to notify for a new request: superadmins + the department's managers + HR (when their accounts are known)."""
    from . import hr
    out = set(config.SUPERADMINS)
    g = _mgr_group_of(who)
    div = hr.division_of(who)
    for u in db.scalars(select(User).where(User.enabled)):
        gs = {x.name.lower() for x in getattr(u, "groups", [])} if hasattr(u, "groups") else set()
        if (g and g in gs) or _hr_for(gs, div):
            out.add(u.username.lower())
    out.discard(who.lower())
    return sorted(out)


def _workdays(a: date, b: date) -> int:
    n, d = 0, a
    while d <= b:
        n += d.weekday() < 5            # Mon-Fri (the company weekend is Sat-Sun)
        d += timedelta(days=1)
    return n


class LeaveIn(BaseModel):
    kind: str = "annual"
    start: date
    end: date
    half: bool = False
    note: str = Field(default="", max_length=1000)


def _lv(r: LeaveRequest, me: str):
    return {"id": r.id, "username": r.username, "name": r.name, "kind": r.kind, "kind_label": LEAVE_KINDS.get(r.kind, r.kind), "start": r.start.isoformat(), "end": r.end.isoformat(),
            "days": r.days, "half": r.half, "note": r.note, "status": r.status, "decided_by": r.decided_by, "decided_note": r.decided_note, "mine": r.username == me}


@router.get("/leave")
def leave(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    today = date.today()
    mine = db.scalars(select(LeaveRequest).where(LeaveRequest.username == me, LeaveRequest.status != "cancelled").order_by(LeaveRequest.start.desc()).limit(60)).all()
    out = {"mine": [_lv(r, me) for r in mine], "kinds": LEAVE_KINDS, "year_days": {}, "approver": False, "pending": [], "calendar": []}
    year = [r for r in mine if r.status == "approved" and r.start.year == today.year]
    for k in LEAVE_KINDS:
        out["year_days"][k] = sum(r.days for r in year if r.kind == k)
    managed = set(db.scalars(select(LeaveRequest.username).distinct()))
    seen = [u for u in managed if _can_decide(p, u)]
    from . import hr as _hr
    everyone = p.superadmin or authz.can(p, "feature:leave_admin", "full") or (_hr.is_hr(p) and _hr.hr_scope(p) is None)
    out["balance"], out["hr"] = _hr.leave_balance(db, me), _hr.is_hr(p)
    if everyone or seen:
        out["approver"] = True
        allowed = managed if everyone else set(seen)
        pend = db.scalars(select(LeaveRequest).where(LeaveRequest.status == "pending", LeaveRequest.username.in_(allowed)).order_by(LeaveRequest.start)).all()
        out["pending"] = [_lv(r, me) for r in pend]
        who = {r.username for r in pend}
        prs, rows = {x.username: x for x in db.scalars(select(_hr.HrProfile).where(_hr.HrProfile.username.in_(who)))}, _hr.leave_rows(db, who)
        for x, r in zip(out["pending"], pend):
            n = _hr.leave_numbers(prs.get(r.username), rows[r.username], r.start.year)
            x["left"] = n["left"] if r.kind == "annual" else n["sick"]["left"] if r.kind == "sick" else None      # after this request
        cal = db.scalars(select(LeaveRequest).where(LeaveRequest.status == "approved", LeaveRequest.username.in_(allowed), LeaveRequest.end >= today - timedelta(days=7),
                                                  LeaveRequest.start <= today + timedelta(days=60)).order_by(LeaveRequest.start)).all()
        out["calendar"] = [_lv(r, me) for r in cal]
    return out


@router.post("/leave")
def leave_new(body: LeaveIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if body.kind not in LEAVE_KINDS:
        raise HTTPException(400, "Choose a leave type.")
    if body.end < body.start:
        raise HTTPException(400, "The last day can't be before the first day.")
    if (body.end - body.start).days > 120:
        raise HTTPException(400, "A single request can cover at most 120 days.")
    if body.half and body.start != body.end:
        raise HTTPException(400, "A half day is for a single day.")
    n = _workdays(body.start, body.end)
    if n == 0:
        raise HTTPException(400, "Those dates are all weekend days.")
    me = p.username.lower()
    clash = db.scalar(select(LeaveRequest).where(LeaveRequest.username == me, LeaveRequest.status.in_(("pending", "approved")), LeaveRequest.start <= body.end, LeaveRequest.end >= body.start))
    if clash:
        raise HTTPException(409, f"You already have leave on those days ({clash.start.strftime('%d %b')}–{clash.end.strftime('%d %b')}).")
    r = LeaveRequest(username=me, name=p.name, kind=body.kind, start=body.start, end=body.end, days=0.5 if body.half else float(n), half=body.half, note=body.note.strip())
    if body.kind in ("annual", "sick"):
        from . import hr
        for y in sorted({body.start.year, body.end.year}):
            b, need = hr.leave_balance(db, me, y), hr.days_in_year(r, y)
            left = b["left"] if body.kind == "annual" else b["sick"]["left"]
            if need > left:
                raise HTTPException(400, f"You have {max(left, 0):g} day(s) of {LEAVE_KINDS[body.kind].lower()} left in {y}, and this needs {need:g}. "
                                         "Ask for fewer days, use unpaid leave, or ask HR to change your days.")
    db.add(r); db.flush()
    notify(db, _approvers_of(db, me), "review", f"Leave request: {p.name}", f"{LEAVE_KINDS[body.kind]} · {body.start.strftime('%d %b')}–{body.end.strftime('%d %b')} · {r.days:g} day(s)", "/leave")
    audit(db, p.username, "leave.request", f"{body.start}..{body.end}", {"kind": body.kind, "days": r.days})
    db.commit()
    return {"ok": True, "id": r.id, "message": f"Request sent for {r.days:g} working day(s)."}


@router.get("/leave/balances")
def leave_balances(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """HR: everybody's paid and sick leave this year, worked out from their days and their requests."""
    from . import hr
    if not hr.is_hr(p):
        raise HTTPException(403, "HR only.")
    sc = hr.hr_scope(p)
    us = [u for u in db.scalars(select(User).where(User.enabled.is_(True))) if (sc is None or (u.division or "").lower() in sc)
          and (u.ou_path or "").split(" / ")[0] in ("Staff", "Management", "Common")]
    names = [u.username.lower() for u in us]
    prs, rows = {x.username: x for x in db.scalars(select(hr.HrProfile).where(hr.HrProfile.username.in_(names)))}, hr.leave_rows(db, names)
    out = []
    for u in us:
        k = u.username.lower()
        pr = prs.get(k)
        n = hr.leave_numbers(pr, rows[k])
        out.append({"username": k, "name": u.display_name or k, "title": u.title or "", "division": u.division or "", "department": u.department.name if u.department else "",
                    "annual_days": pr.annual_days if pr else hr.PAID_DAYS, "carry_over": pr.carry_over if pr else 0, "sick_days": pr.sick_days if pr else hr.SICK_DAYS,
                    "annual": {x: n[x] for x in ("entitled", "used", "pending", "left")}, "sick": n["sick"], "unpaid": n["by_kind"].get("unpaid", 0),
                    "own": k == p.username.lower() and not p.superadmin})
    return {"items": sorted(out, key=lambda x: x["name"].lower()), "year": date.today().year}


class LeaveDays(BaseModel):
    usernames: list[str] = Field(min_length=1, max_length=1000)
    annual_days: float | None = Field(None, ge=0, le=60)
    sick_days: float | None = Field(None, ge=0, le=365)
    carry_over: float | None = Field(None, ge=-30, le=60)


@router.put("/leave/balances")
def leave_set_days(body: LeaveDays, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """HR sets how many paid and sick days one or more people get a year. What is left follows by itself."""
    from . import hr
    if not hr.is_hr(p):
        raise HTTPException(403, "HR only.")
    new = {k: v for k, v in body.model_dump(exclude={"usernames"}).items() if v is not None}
    if not new:
        raise HTTPException(400, "Enter the number of days.")
    sc, want = hr.hr_scope(p), {u.strip().lower() for u in body.usernames}
    us = {u.username.lower(): u for u in db.scalars(select(User).where(func.lower(User.username).in_(want)))}
    for w in want:
        if w not in us or not (sc is None or (us[w].division or "").lower() in sc):
            raise HTTPException(403, "Not in your HR scope.")
        if w == p.username.lower() and not p.superadmin:
            raise HTTPException(403, "Your own leave days are set by another HR person.")
    n = 0
    for w in sorted(want):
        pr = db.get(hr.HrProfile, w)
        if pr is None:
            pr = hr.HrProfile(username=w, annual_days=hr.PAID_DAYS, sick_days=hr.SICK_DAYS, carry_over=0)
            db.add(pr)
        ch = {k: [getattr(pr, k), v] for k, v in new.items() if getattr(pr, k) != v}
        if not ch:
            continue
        for k, v in new.items():
            setattr(pr, k, v)
        pr.updated_by, pr.updated_at = p.username, datetime.now(timezone.utc)
        audit(db, p.username, "leave.days", w, ch)
        n += 1
        if len(want) == 1:
            notify(db, [w], "leave", "Your leave days were changed", f"by {p.name}. See your new balance.", "/leave")
    db.commit()
    return {"ok": True, "changed": n}


class LeaveDecision(BaseModel):
    approve: bool
    note: str = Field(default="", max_length=500)


@router.post("/leave/{lid}/decide")
def leave_decide(lid: int, body: LeaveDecision, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(LeaveRequest, lid)
    if not r or r.status != "pending":
        raise HTTPException(404, "Nothing to decide.")
    if not _can_decide(p, r.username):
        raise HTTPException(403, "Only HR, the department's managers and IT can decide this.")
    if r.username == p.username.lower() and not p.superadmin:
        raise HTTPException(403, "You can't approve your own leave.")
    r.status = "approved" if body.approve else "rejected"
    r.decided_by, r.decided_note, r.decided_at = p.username.lower(), body.note.strip(), datetime.now(timezone.utc)
    notify(db, [r.username], "leave", f"Leave {'approved' if body.approve else 'declined'}: {r.start.strftime('%d %b')}–{r.end.strftime('%d %b')}",
           (f"{p.name}: {body.note.strip()}" if body.note.strip() else f"by {p.name}"), "/leave")
    audit(db, p.username, "leave.decide", f"{r.username} {r.start}..{r.end}", {"approve": body.approve})
    db.commit()
    return {"ok": True}


@router.post("/leave/{lid}/cancel")
def leave_cancel(lid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(LeaveRequest, lid)
    if not r or r.status in ("cancelled", "rejected"):
        raise HTTPException(404, "No such request.")
    if r.username != p.username.lower() and not _can_decide(p, r.username):
        raise HTTPException(403, "Only the person who asked (or an approver) can cancel it.")
    was = r.status
    r.status = "cancelled"
    if was == "approved" and r.username != p.username.lower():
        notify(db, [r.username], "leave", f"Leave cancelled by {p.name}", f"{r.start.strftime('%d %b')}–{r.end.strftime('%d %b')}", "/leave")
    audit(db, p.username, "leave.cancel", f"{r.username} {r.start}..{r.end}")
    db.commit()
    return {"ok": True}


# ================================================================ visitor log
def _vis_ok(p: authz.Principal):
    if not authz.can(p, "feature:visitors", "read"):
        raise HTTPException(403, "The visitor log is for reception, IT and the owners.")


class VisitorIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    company: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=64)
    purpose: str = Field(default="", max_length=200)
    host: str = ""                          # username of the person being visited
    badge: str = Field(default="", max_length=32)
    note: str = Field(default="", max_length=1000)


def _vs(v: Visitor):
    return {"id": v.id, "name": v.name, "company": v.company, "phone": v.phone, "purpose": v.purpose, "host": v.host_username, "host_name": v.host_name, "badge": v.badge,
            "note": v.note, "expected": v.expected, "arrived": v.arrived_at.isoformat() if v.arrived_at else None, "left": v.left_at.isoformat() if v.left_at else None, "site": v.site}


@router.get("/visitors")
def visitors(q: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    reception = authz.can(p, "feature:visitors", "read")
    now = datetime.now(timezone.utc)
    day = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    stmt = select(Visitor).order_by(Visitor.arrived_at.desc().nullsfirst(), Visitor.created_at.desc())
    if not reception:                                      # everyone else sees only their own visitors
        stmt = stmt.where(Visitor.host_username == me)
    rows = db.scalars(stmt.where(or_(Visitor.arrived_at >= now - timedelta(days=14), Visitor.expected)).limit(400)).all()
    if q.strip():
        t = q.strip().lower()
        rows = [v for v in rows if t in (v.name + " " + v.company + " " + v.host_name + " " + v.badge).lower()]
    inside = [v for v in rows if v.arrived_at and not v.left_at]
    return {"reception": reception, "inside": [_vs(v) for v in inside], "expected": [_vs(v) for v in rows if v.expected],
            "today": [_vs(v) for v in rows if v.arrived_at and v.arrived_at >= day], "recent": [_vs(v) for v in rows if v.arrived_at][:200],
            "counts": {"inside": len(inside), "today": len([v for v in rows if v.arrived_at and v.arrived_at >= day])}}


def _host(db: DB, username: str):
    u = db.scalar(select(User).where(User.username == username.lower())) if username else None
    return (u.username.lower(), u.display_name or u.username) if u else ("", "")


@router.post("/visitors")
def visitor_in(body: VisitorIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _vis_ok(p)
    hu, hn = _host(db, body.host)
    v = Visitor(name=body.name.strip(), company=body.company.strip(), phone=body.phone.strip(), purpose=body.purpose.strip(), host_username=hu, host_name=hn, badge=body.badge.strip(),
                note=body.note.strip(), arrived_at=datetime.now(timezone.utc), created_by=p.username.lower())
    db.add(v); db.flush()
    if hu:
        notify(db, [hu], "visitor", f"Visitor at reception: {v.name}", " · ".join(x for x in (v.company, v.purpose) if x) or "Waiting for you", "/visitors")
    audit(db, p.username, "visitor.in", v.name, {"host": hu})
    db.commit()
    return {"ok": True, "id": v.id}


class ExpectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    company: str = Field(default="", max_length=200)
    purpose: str = Field(default="", max_length=200)
    when: str = Field(default="", max_length=64)


@router.post("/visitors/expect")
def visitor_expect(body: ExpectIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Anyone can tell reception 'I'm expecting someone' (they become the host)."""
    v = Visitor(name=body.name.strip(), company=body.company.strip(), purpose=body.purpose.strip(), host_username=p.username.lower(), host_name=p.name, note=body.when.strip(),
                expected=True, created_by=p.username.lower())
    db.add(v)
    db.commit()
    return {"ok": True}


@router.post("/visitors/{vid}/arrive")
def visitor_arrive(vid: int, badge: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _vis_ok(p)
    v = db.get(Visitor, vid)
    if not v or not v.expected:
        raise HTTPException(404, "Not an expected visitor.")
    v.expected, v.arrived_at, v.badge = False, datetime.now(timezone.utc), badge[:32]
    if v.host_username:
        notify(db, [v.host_username], "visitor", f"Your visitor has arrived: {v.name}", v.company, "/visitors")
    audit(db, p.username, "visitor.in", v.name, {"host": v.host_username})
    db.commit()
    return {"ok": True}


@router.post("/visitors/{vid}/out")
def visitor_out(vid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _vis_ok(p)
    v = db.get(Visitor, vid)
    if not v or not v.arrived_at or v.left_at:
        raise HTTPException(404, "Not checked in.")
    v.left_at = datetime.now(timezone.utc)
    audit(db, p.username, "visitor.out", v.name)
    db.commit()
    return {"ok": True}


@router.post("/visitors/{vid}/cancel")
def visitor_cancel(vid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    v = db.get(Visitor, vid)
    if not v or not v.expected:
        raise HTTPException(404, "Nothing to cancel.")
    if v.host_username != p.username.lower() and not authz.can(p, "feature:visitors", "read"):
        raise HTTPException(403, "Only the host or reception can remove this.")
    db.delete(v); db.commit()
    return {"ok": True}


# ================================================================ service status (Uptime Kuma)
# Reads the PUBLIC status page that IT creates in Uptime Kuma (Status Pages -> New, slug NEXUS_KUMA_SLUG, default "nexus") —
# no Kuma account or token is needed here, and nothing is exposed beyond what that status page already shows.
KUMA_URL = S.url("uptime")
KUMA_SLUG = os.environ.get("NEXUS_KUMA_SLUG", "nexus")


@router.get("/status")
def service_status(p: authz.Principal = Depends(current)):
    out = {"configured": False, "url": KUMA_URL, "slug": KUMA_SLUG, "groups": [], "up": 0, "down": 0, "incident": None, "title": ""}
    try:
        page = _http.get(f"{KUMA_URL}/api/status-page/{KUMA_SLUG}", timeout=6)
        if page.status_code == 404:
            out["reason"] = "setup" if _http.get(f"{KUMA_URL}/api/entry-page", timeout=6).json().get("type") == "setup-database" else "no-page"
            return out
        beat = _http.get(f"{KUMA_URL}/api/status-page/heartbeat/{KUMA_SLUG}", timeout=6).json()
    except (httpx.HTTPError, ValueError):
        out["reason"] = "unreachable"
        return out
    cfg = page.json()
    out.update(configured=True, title=(cfg.get("config") or {}).get("title", ""), incident=cfg.get("incident"), maintenance=bool(cfg.get("maintenanceList")))
    hb, up = beat.get("heartbeatList", {}), beat.get("uptimeList", {})
    for g in cfg.get("publicGroupList", []):
        mons = []
        for m in g.get("monitorList", []):
            beats = hb.get(str(m["id"]), [])
            last = beats[-1] if beats else {}
            status = {1: "up", 0: "down", 2: "pending", 3: "maintenance"}.get(last.get("status"), "unknown")
            mons.append({"id": m["id"], "name": m["name"], "status": status, "ping": last.get("ping"), "msg": last.get("msg", "") if status == "down" else "",
                         "uptime24": (up.get(f"{m['id']}_24") or 0) * 100, "history": [b.get("status") for b in beats[-40:]]})
            out["up" if status == "up" else "down" if status == "down" else "up"] += 1 if status in ("up", "down") else 0
        out["groups"].append({"name": g.get("name", ""), "monitors": mons})
    return out
