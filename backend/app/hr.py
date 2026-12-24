"""HR self-service — "My HR" for every employee, a team view for line managers, and the HR desk's tools.

* My HR: profile (AD + HR record), line manager, leave balance, attendance (time-clock terminal, when connected),
  payslips, documents (expiry register), open requests. People edit their own contact / emergency details; bank details
  change only through an approved request (workflow `bank_change`, applied by hook `hr_bank_apply`).
* Payslips: HR uploads the month's PDFs in one go; each file is matched to a person by user name or employee number in the
  file name (e.g. krokaya_2026-11.pdf, 1043.pdf). Everyone is told; HR sees who has opened theirs.
* Team: line reports (HR record → AD `manager`), or the whole division for its HR (HR team group templates), or everybody for
  organisation-wide HR / superadmins: today's attendance, who is off, a 30-day calendar, birthdays and leave.
* Line managers also become the "your manager" approver in Requests & approvals (workflows.matches / resolve).
* loop(): AD manager / phone cache, probation-end and work-anniversary notices.
"""
import os, csv, io, logging, re, threading, time
from datetime import date, datetime, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import Date, DateTime, Float, Integer, LargeBinary, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import ad, authz, config, workflows as wf, teams
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import Birthday, LeaveRequest, Setting, User, now
from .crypt import EncBytes, EncJSON, EncText

log = logging.getLogger("nexus.hr")
router = APIRouter(prefix="/api/hr")
ACCESS = os.environ.get("NEXUS_TIMECLOCK_URL", "http://127.0.0.1:8093/access/api")     # optional time-clock bridge
_http = httpx.Client(timeout=20)
SELF_FIELDS = ("phone", "personal_email", "emergency_name", "emergency_phone", "emergency_relation", "address", "blood_group")
HR_FIELDS = ("emp_no", "line_manager", "join_date", "nationality", "site", "annual_days", "sick_days", "carry_over", "probation_months", "bank_name", "iban", "notes")


class HrProfile(Base):
    __tablename__ = "hr_profiles"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    emp_no: Mapped[str] = mapped_column(String(32), default="", index=True)
    line_manager: Mapped[str] = mapped_column(String(128), default="", index=True)
    join_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    nationality: Mapped[str] = mapped_column(String(64), default="")
    site: Mapped[str] = mapped_column(String(32), default="")
    annual_days: Mapped[float] = mapped_column(Float, default=30)
    sick_days: Mapped[float] = mapped_column(Float, default=15, server_default="15")
    carry_over: Mapped[float] = mapped_column(Float, default=0)
    probation_months: Mapped[int] = mapped_column(Integer, default=6)
    phone: Mapped[str] = mapped_column(EncText, default="")
    personal_email: Mapped[str] = mapped_column(EncText, default="")
    emergency_name: Mapped[str] = mapped_column(EncText, default="")
    emergency_phone: Mapped[str] = mapped_column(EncText, default="")
    emergency_relation: Mapped[str] = mapped_column(EncText, default="")
    address: Mapped[str] = mapped_column(EncText, default="")
    blood_group: Mapped[str] = mapped_column(String(8), default="")
    bank_name: Mapped[str] = mapped_column(EncText, default="")
    iban: Mapped[str] = mapped_column(EncText, default="")
    notes: Mapped[str] = mapped_column(EncText, default="")
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Payslip(Base):
    __tablename__ = "hr_payslips"
    __table_args__ = (UniqueConstraint("username", "month", "kind", name="uq_payslip"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    month: Mapped[str] = mapped_column(String(7), index=True)        # YYYY-MM
    kind: Mapped[str] = mapped_column(String(24), default="Payslip")   # Payslip · Bonus · Final settlement · Tax / contribution statement
    name: Mapped[str] = mapped_column(String(256), default="")
    content: Mapped[bytes] = mapped_column(EncBytes)
    uploaded_by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    viewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ================================================================== who is who
_adc = {"t": 0, "v": {}}
_adlock = threading.Lock()


def ad_info() -> dict:
    """username → {manager, mobile, phone, department} from AD (cached 2 min, so manager edits in the AD console show up quickly)."""
    with _adlock:
        if time.time() - _adc["t"] < 120 and _adc["v"]:
            return _adc["v"]
    out = {}
    try:
        c = ad._conn()
        c.search(config.BASE_DN, "(&(objectClass=user)(objectCategory=person))",
                 attributes=["sAMAccountName", "manager", "mobile", "telephoneNumber", "department", "distinguishedName"], paged_size=1000)
        dn = {str(e.distinguishedName.value).lower(): str(e.sAMAccountName.value).lower() for e in c.entries}
        for e in c.entries:
            out[str(e.sAMAccountName.value).lower()] = {"manager": dn.get(str(e.manager.value or "").lower(), ""), "mobile": str(e.mobile.value or ""),
                                                        "phone": str(e.telephoneNumber.value or ""), "department": str(e.department.value or "")}
    except Exception as ex:
        log.warning("AD manager lookup failed: %s", ex)
        return _adc["v"]
    with _adlock:
        _adc.update(t=time.time(), v=out)
    return out


_lmc = {"t": 0, "v": {}}


def line_managers() -> dict:
    """username → line manager for everybody (HR record first, then AD), cached 5 min — used by the approval engine."""
    if time.time() - _lmc["t"] < 60:
        return _lmc["v"]
    try:
        with SessionLocal() as db:
            v = lm_map(db)
    except Exception:
        v = {u: a["manager"] for u, a in ad_info().items() if a.get("manager")}
    _lmc.update(t=time.time(), v=v)
    return v


def lm_map(db: DB) -> dict:
    """line_manager() for everybody in one query (HR record first, then AD); for loops over many people."""
    v = {u: a["manager"] for u, a in ad_info().items() if a.get("manager")}
    v.update({x.username: x.line_manager for x in db.scalars(select(HrProfile).where(HrProfile.line_manager != ""))})
    return v


def line_manager(db: DB, username: str) -> str:
    u = (username or "").lower()
    pr = db.get(HrProfile, u)
    return (pr.line_manager if pr and pr.line_manager else ad_info().get(u, {}).get("manager", "")) or ""


def hr_scope(p) -> set | None:
    """Divisions whose HR this person is: None = every division; empty set = not HR."""
    if p.superadmin or teams.hr_all(p.groups):     # leave admins approve leave (extras.py); they are not HR
        return None
    return teams.hr_divisions(p.groups)


def division_of(username: str) -> str:
    from .db import SessionLocal
    with SessionLocal() as db:
        u = db.scalar(select(User).where(func.lower(User.username) == (username or "").lower()))
        return (u.division or "").lower() if u else ""


def hr_covers(p, username: str) -> bool:
    """Is this person in p's HR scope (every team, or the person's own team)?"""
    s = hr_scope(p)
    return s is None if not s else division_of(username) in s


def is_hr(p):
    s = hr_scope(p)
    return s is None or bool(s)


def _users(db):
    return {u.username.lower(): u for u in db.scalars(select(User).where(User.enabled.is_(True)))
            if not re.match(r"^(administrator|admin|krbtgt|guest|svc[-_.]|sa[-_.]|.*\$$)", u.username.lower()) and (u.ou_path or "").split(" / ")[0] not in ("Service Accounts", "Disabled")}


def team_of(db: DB, p, scope: str = "auto") -> list[str]:
    """Usernames this person may see as a team."""
    me = p.username.lower()
    us = _users(db)
    lm = lm_map(db)
    reports = {u for u in us if lm.get(u) == me}
    if scope == "reports" or (scope == "auto" and reports and not is_hr(p)):
        return sorted(reports)
    s = hr_scope(p)
    if s is None:
        return sorted(us) if scope != "reports" else sorted(reports)
    if s:
        return sorted({u for u, x in us.items() if (x.division or "").lower() in s} | reports)
    return sorted(reports)


def can_see(db, p, username: str) -> bool:
    u = username.lower()
    if u == p.username.lower():
        return True
    s = hr_scope(p)
    if s is None:
        return True
    usr = db.scalar(select(User).where(func.lower(User.username) == u))
    if usr and s and (usr.division or "").lower() in s:
        return True
    return line_manager(db, u) == p.username.lower()


# ================================================================== attendance (dash-access)
def attendance(d0: date, d1: date, users: set | None = None):
    """Day records with corrections, leave, holidays and phone check-ins (attendance.py)."""
    from .attendance import rows
    return rows(None, d0, d1, users)


def access_settings():
    try:
        r = _http.get(f"{ACCESS}/me", headers={"X-Dash-User": "nexus-app", "X-Dash-Role": "viewer"})
        return (r.json() or {}).get("settings") or {}
    except Exception:
        return {}


def _att_summary(rows):
    """Counts working days only: days off and leave are neither present nor absent."""
    s = {"present": 0, "late": 0, "absent": 0, "left_early": 0, "hours": 0.0, "late_min": 0, "leave": 0, "corrected": 0}
    for x in rows or []:
        code = x.get("code") or ("absent" if str(x.get("status", "")).startswith("Absent") else "late" if str(x.get("status", "")).startswith("Late") else "present")
        s["corrected"] += bool(x.get("corrected"))
        if code == "absent":
            s["absent"] += 1
        elif code in ("leave",):
            s["leave"] += 1
        elif code in ("present", "late", "remote", "trip", "half_day"):
            s["present"] += 1
            s["late"] += code == "late"
            s["left_early"] += bool(x.get("early")) or "left early" in str(x.get("status", ""))
            s["hours"] += x.get("hours") or 0
            s["late_min"] += x.get("late_min") or 0
    s["hours"] = round(s["hours"], 1)
    return s


# ================================================================== leave balance
PAID_DAYS, SICK_DAYS = 30.0, 15.0            # what somebody gets a year until HR sets something else


def days_in_year(r, year) -> float:
    """Working days of one leave that fall in this year (a leave over New Year counts in both)."""
    from .extras import _workdays
    if r.start.year == r.end.year:
        return r.days if r.start.year == year else 0
    a, b = max(r.start, date(year, 1, 1)), min(r.end, date(year, 12, 31))
    return float(_workdays(a, b)) if a <= b else 0


def leave_numbers(pr, rows, year=None) -> dict:
    """Entitled, used, pending and left for paid (annual) and sick leave, from the person's HR record and their leave requests."""
    this = date.today().year
    year = year or this
    out, by = {}, {}
    for r in rows:
        if r.status == "approved" and (n := days_in_year(r, year)):
            by[r.kind] = by.get(r.kind, 0) + n
    for kind, ent in (("annual", (pr.annual_days if pr else PAID_DAYS) + ((pr.carry_over or 0) if pr and year == this else 0)),
                      ("sick", pr.sick_days if pr and pr.sick_days is not None else SICK_DAYS)):
        used = by.get(kind, 0)
        pend = sum(days_in_year(r, year) for r in rows if r.status == "pending" and r.kind == kind)
        out[kind] = {"entitled": ent, "used": used, "pending": pend, "left": round(ent - used - pend, 1)}
    return {**out["annual"], "sick": out["sick"], "by_kind": by, "year": year}


def leave_rows(db, usernames):
    out = {u: [] for u in usernames}
    for r in db.scalars(select(LeaveRequest).where(LeaveRequest.username.in_(list(out)), LeaveRequest.status.in_(["approved", "pending"]))):
        out[r.username].append(r)
    return out


def leave_balance(db, username, year=None):
    u = username.lower()
    rows = leave_rows(db, [u])[u]
    return {**leave_numbers(db.get(HrProfile, u), rows, year),
            "upcoming": [{"start": r.start.isoformat(), "end": r.end.isoformat(), "days": r.days, "kind": r.kind, "status": r.status}
                         for r in rows if r.end >= date.today()]}


def _mask(iban):
    return ("•••• " + iban[-4:]) if iban else ""


def _profile(db, u: User, pr: HrProfile | None, hr_view=False):
    a = ad_info().get(u.username.lower(), {})
    lm = (pr.line_manager if pr and pr.line_manager else a.get("manager", "")) or ""
    lmu = db.scalar(select(User).where(func.lower(User.username) == lm)) if lm else None
    jd = pr.join_date if pr else None
    out = {"username": u.username.lower(), "name": u.display_name, "first_name": u.first_name, "email": u.email, "title": u.title or "",
           "division": u.division or "", "department": u.department.name if u.department else "", "ou": u.ou_path or "",
           "line_manager": lm, "line_manager_name": lmu.display_name if lmu else "", "manager_source": "hr" if pr and pr.line_manager else "ad" if lm else "",
           "emp_no": pr.emp_no if pr else "", "join_date": jd.isoformat() if jd else None,
           "years": round((date.today() - jd).days / 365.25, 1) if jd else None, "site": pr.site if pr else "",
           "nationality": pr.nationality if pr else "", "ad_mobile": a.get("mobile") or a.get("phone") or "",
           **{k: (getattr(pr, k) if pr else "") for k in SELF_FIELDS},
           "bank_name": pr.bank_name if pr else "", "iban": (pr.iban if hr_view else _mask(pr.iban)) if pr else ""}
    if hr_view and pr:
        out.update(annual_days=pr.annual_days, sick_days=pr.sick_days, carry_over=pr.carry_over, probation_months=pr.probation_months, notes=pr.notes)
    return out


# ================================================================== My HR
@router.get("/me")
def me(p=Depends(current), db: DB = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.username) == p.username.lower()))
    if not u:
        raise HTTPException(404)
    pr = db.get(HrProfile, p.username.lower())
    today = date.today()
    d0 = today.replace(day=1)
    att = attendance(d0, today, {p.username.lower()})
    from .registers import ExpiryItem
    docs = db.scalars(select(ExpiryItem).where(ExpiryItem.owner == p.username.lower(), ExpiryItem.archived.is_(False)).order_by(ExpiryItem.expires)).all()
    slips = db.execute(select(Payslip.id, Payslip.month, Payslip.kind, Payslip.name, Payslip.at, Payslip.viewed_at).where(Payslip.username == p.username.lower())
                       .order_by(Payslip.month.desc(), Payslip.id.desc()).limit(36)).all()
    letters = db.scalars(select(wf.WfRequest).where(wf.WfRequest.requester == p.username.lower(), wf.WfRequest.def_key == "hr_letter").order_by(wf.WfRequest.id.desc()).limit(10)).all()
    open_req = db.scalar(select(func.count()).select_from(wf.WfRequest).where(wf.WfRequest.requester == p.username.lower(), wf.WfRequest.status.in_(["open", "returned"]))) or 0
    s = access_settings()
    return {"profile": _profile(db, u, pr), "leave": leave_balance(db, p.username),
            "attendance": {"available": att is not None, "on_terminal": bool(att), "month": d0.strftime("%Y-%m"), "summary": _att_summary(att),
                           "days": sorted(att or [], key=lambda x: x["date"], reverse=True), "hours": {k: s.get(k) for k in ("start", "end", "grace_min")}},
            "holidays": [h for h in (s.get("holidays") or []) if h >= today.isoformat()][:12],
            "payslips": [{"id": x.id, "month": x.month, "kind": x.kind, "name": x.name, "at": x.at.isoformat(), "viewed": bool(x.viewed_at)} for x in slips],
            "documents": [{"id": d.id, "kind": d.kind, "title": d.title, "expires": d.expires.isoformat(), "days_left": (d.expires - today).days} for d in docs],
            "letters": [{"id": r.id, "ref": r.ref, "title": r.title, "status": r.status} for r in letters],
            "open_requests": open_req, "is_hr": is_hr(p), "has_team": bool(team_of(db, p, "reports")) or is_hr(p)}


class SelfIn(BaseModel):
    phone: str = Field("", max_length=40)
    personal_email: str = Field("", max_length=200)
    emergency_name: str = Field("", max_length=200)
    emergency_phone: str = Field("", max_length=40)
    emergency_relation: str = Field("", max_length=64)
    address: str = Field("", max_length=2000)
    blood_group: str = Field("", pattern=r"^(|A[+-]|B[+-]|AB[+-]|O[+-])$")


@router.put("/me")
def put_me(b: SelfIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    pr = db.get(HrProfile, p.username.lower()) or HrProfile(username=p.username.lower())
    for k in SELF_FIELDS:
        setattr(pr, k, getattr(b, k).strip())
    pr.updated_by, pr.updated_at = p.username, now()
    db.add(pr)
    audit(db, p.username, "hr.self_update", p.username, {}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/attendance")
def get_attendance(frm: str = Query(..., alias="from"), to: str = Query(...), user: str = "", p=Depends(current), db: DB = Depends(get_db)):
    try:
        d0, d1 = date.fromisoformat(frm), date.fromisoformat(to)
    except ValueError:
        raise HTTPException(400, "Dates must be YYYY-MM-DD.")
    if d1 < d0 or (d1 - d0).days > 92:
        raise HTTPException(400, "Pick at most 3 months.")
    if user:
        if not can_see(db, p, user):
            raise HTTPException(403, "Not in your team.")
        who = {user.lower()}
    else:
        who = set(team_of(db, p)) | {p.username.lower()}
    rows = attendance(d0, d1, who)
    if rows is None:
        raise HTTPException(502, "The attendance terminal service is not answering.")
    return {"rows": rows, "summary": _att_summary(rows)}


# ================================================================== payslips
def _slip_access(db, p, s: Payslip):
    if s.username == p.username.lower():
        return True
    sc = hr_scope(p)
    if sc is None:
        return True
    if sc:
        usr = db.scalar(select(User).where(func.lower(User.username) == s.username))
        return bool(usr and (usr.division or "").lower() in sc)
    return False


@router.get("/payslips/{sid}/file")
def payslip_file(sid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    s = db.get(Payslip, sid)
    if not s or not _slip_access(db, p, s):
        raise HTTPException(404)
    if s.username == p.username.lower() and not s.viewed_at:
        s.viewed_at = now()
    audit(db, p.username, "hr.payslip_view", f"{s.username} {s.month}", {}, client_ip(req))
    db.commit()
    return Response(s.content, media_type="application/pdf", headers=wf.file_headers(f"{s.kind}_{s.month}.pdf", "application/pdf"))


@router.get("/payslips")
def payslips(month: str = "", p=Depends(current), db: DB = Depends(get_db)):
    if not is_hr(p):
        raise HTTPException(403, "HR only.")
    q = select(Payslip.id, Payslip.username, Payslip.month, Payslip.kind, Payslip.name, Payslip.at, Payslip.viewed_at, Payslip.uploaded_by).order_by(Payslip.month.desc(), Payslip.username)
    if month:
        q = q.where(Payslip.month == month)
    sc = hr_scope(p)
    us = _users(db)
    rows = [x for x in db.execute(q.limit(5000)).all() if sc is None or (us.get(x.username) and (us[x.username].division or "").lower() in sc)]
    months = sorted({m for (m,) in db.execute(select(Payslip.month).distinct())}, reverse=True)
    return {"months": months, "items": [{"id": x.id, "username": x.username, "name": us[x.username].display_name if x.username in us else x.username, "month": x.month, "kind": x.kind,
                                          "file": x.name, "at": x.at.isoformat(), "viewed": bool(x.viewed_at), "by": x.uploaded_by} for x in rows]}


class SlipsIn(BaseModel):
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    kind: str = Field("Payslip", max_length=24)
    files: list[dict]
    notify: bool = True
    dry_run: bool = False


def _match(name: str, by_user: dict, by_emp: dict):
    stem = re.sub(r"\.pdf$", "", name, flags=re.I).lower()
    for tok in re.split(r"[^a-z0-9.]+", stem):
        if tok in by_user:
            return tok
        if tok in by_emp:
            return by_emp[tok]
    return None


@router.post("/payslips")
def upload_payslips(b: SlipsIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_hr(p):
        raise HTTPException(403, "HR only.")
    if len(b.files) > 500:
        raise HTTPException(413, "At most 500 files at once.")
    sc = hr_scope(p)
    us = {k: v for k, v in _users(db).items() if sc is None or (v.division or "").lower() in sc}
    by_emp = {pr.emp_no.lower(): pr.username for pr in db.scalars(select(HrProfile).where(HrProfile.emp_no != "")) if pr.username in us}
    matched, unmatched = [], []
    for f in b.files:
        name = str(f.get("name") or "")
        who = (str(f.get("username") or "").lower() or None) if f.get("username") else _match(name, us, by_emp)
        if not who or who not in us:
            unmatched.append(name)
            continue
        try:
            raw = wf.decode_upload(f, 8 * 2**20)[0]
        except HTTPException:
            unmatched.append(name + " (unreadable or over 8 MB)")
            continue
        if not raw.startswith(b"%PDF"):
            unmatched.append(name + " (not a PDF)")
            continue
        if len(raw) > 8 * 2**20:
            unmatched.append(name + " (over 8 MB)")
            continue
        matched.append({"file": name, "username": who, "name": us[who].display_name})
        if b.dry_run:
            continue
        s = db.scalar(select(Payslip).where(Payslip.username == who, Payslip.month == b.month, Payslip.kind == b.kind)) or Payslip(username=who, month=b.month, kind=b.kind)
        s.name, s.content, s.uploaded_by, s.at, s.viewed_at = name[:250], raw, p.username, now(), None
        db.add(s)
        db.flush()                                                  # a second file for the same person replaces the first, it does not break the batch
    if not b.dry_run and matched:
        if b.notify:
            from .personal import notify
            notify(db, [m["username"] for m in matched], "payslip", f"Your {b.kind.lower()} for {datetime.strptime(b.month, '%Y-%m'):%B %Y} is ready", "Open My HR to view it.", "/my-hr")
        audit(db, p.username, "hr.payslips_upload", b.month, {"count": len(matched), "kind": b.kind}, client_ip(req))
        db.commit()
    return {"matched": matched, "unmatched": unmatched, "dry_run": b.dry_run}


@router.delete("/payslips/{sid}")
def del_payslip(sid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    s = db.get(Payslip, sid)
    if not s or not is_hr(p) or not _slip_access(db, p, s):
        raise HTTPException(404)
    db.delete(s)
    audit(db, p.username, "hr.payslip_delete", f"{s.username} {s.month}", {}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== team
@router.get("/team")
def team(scope: str = Query("auto", pattern="^(auto|reports|all)$"), p=Depends(current), db: DB = Depends(get_db)):
    members = team_of(db, p, scope)
    if not members:
        return {"members": [], "calendar": [], "today": None, "scope": scope, "is_hr": is_hr(p)}
    us = _users(db)
    today = date.today()
    att = attendance(today, today, set(members)) or []
    att_by = {x["ad_user"].lower(): x for x in att}
    on_term = bool(att)
    leaves = db.scalars(select(LeaveRequest).where(LeaveRequest.username.in_(members), LeaveRequest.status.in_(["approved", "pending"]),
                                                   LeaveRequest.end >= today, LeaveRequest.start <= today + timedelta(days=45))).all()
    off_today = {l.username for l in leaves if l.status == "approved" and l.start <= today <= l.end}
    bdays = {b.username.lower(): b for b in db.scalars(select(Birthday).where(Birthday.hidden.is_(False)))}
    out, lm = [], lm_map(db)
    for m in members:
        u = us.get(m)
        if not u:
            continue
        a = att_by.get(m)
        st = "On leave" if m in off_today else (a["status"] if a else "")
        nxt = min((l for l in leaves if l.username == m and l.start > today), key=lambda l: l.start, default=None)
        out.append({"username": m, "name": u.display_name, "title": u.title or "", "division": u.division or "", "department": u.department.name if u.department else "",
                    "today": st, "first_in": a["first"] if a else "", "next_leave": {"start": nxt.start.isoformat(), "end": nxt.end.isoformat(), "status": nxt.status} if nxt else None,
                    "line_manager": lm.get(m, "")})
    cal = [{"username": l.username, "name": us[l.username].display_name if l.username in us else l.username, "start": l.start.isoformat(), "end": l.end.isoformat(),
            "kind": l.kind, "status": l.status} for l in sorted(leaves, key=lambda l: l.start)]
    for m, b in bdays.items():
        if m in members:
            for yr in (today.year, today.year + 1):
                try:
                    d = date(yr, b.month, b.day)
                except ValueError:
                    continue
                if today <= d <= today + timedelta(days=45):
                    cal.append({"username": m, "name": us[m].display_name if m in us else m, "start": d.isoformat(), "end": d.isoformat(), "kind": "birthday", "status": "approved"})
    s = access_settings()
    cal += [{"username": "", "name": "Public holiday", "start": h, "end": h, "kind": "holiday", "status": "approved"}
            for h in (s.get("holidays") or []) if today.isoformat() <= h <= (today + timedelta(days=45)).isoformat()]
    counts = {"members": len(out), "on_leave": len(off_today), "present": sum(1 for x in out if x["today"].startswith(("Present", "Late"))),
              "late": sum(1 for x in out if x["today"].startswith("Late")), "absent": sum(1 for x in out if x["today"] == "Absent")}
    return {"members": out, "calendar": sorted(cal, key=lambda x: x["start"]), "today": counts, "on_terminal": on_term, "scope": scope, "is_hr": is_hr(p)}


# ================================================================== HR desk: records & analytics
@router.get("/profiles")
def profiles(p=Depends(current), db: DB = Depends(get_db)):
    if not is_hr(p):
        raise HTTPException(403, "HR only.")
    sc = hr_scope(p)
    prs = {x.username: x for x in db.scalars(select(HrProfile))}
    rows = [_profile(db, u, prs.get(k), True) for k, u in sorted(_users(db).items()) if sc is None or (u.division or "").lower() in sc]
    return {"items": rows, "fields": list(HR_FIELDS)}


class HrIn(BaseModel):
    username: str
    emp_no: str = Field("", max_length=32)
    line_manager: str = ""
    join_date: str | None = None
    nationality: str = Field("", max_length=64)
    site: str = Field("", max_length=32)
    annual_days: float = Field(30, ge=0, le=60)
    sick_days: float | None = Field(None, ge=0, le=365)      # None: an older app that does not know it yet, keep what is stored
    carry_over: float = Field(0, ge=-30, le=60)
    probation_months: int = Field(6, ge=0, le=12)
    bank_name: str = Field("", max_length=128)
    iban: str = Field("", max_length=64)
    notes: str = Field("", max_length=4000)


def _save_hr(db, p, b: HrIn):
    u = b.username.strip().lower()
    if not can_see(db, p, u) or not is_hr(p):
        raise HTTPException(403, "Not in your HR scope.")
    if b.line_manager and not db.scalar(select(User.id).where(func.lower(User.username) == b.line_manager.strip().lower())):
        raise HTTPException(400, f"{b.line_manager}: no such account.")
    if b.line_manager.strip().lower() == u:
        raise HTTPException(400, "Nobody manages themselves.")
    if u == p.username.lower():
        # your own line manager decides your approvals, and your own record holds your salary account: someone else keeps it
        raise HTTPException(403, "Your own HR record is kept by another HR person.")
    pr = db.get(HrProfile, u) or HrProfile(username=u)
    old_bank = (pr.bank_name or "", pr.iban or "")
    new_bank = (b.bank_name.strip(), re.sub(r"\s+", "", b.iban).upper())
    if new_bank != old_bank and not p.superadmin:
        raise HTTPException(403, "Bank details change only through the employee's \"Change my bank details\" request (HR + Accounts approve it).")
    changes = {k: [str(getattr(pr, k) or ""), str(getattr(b, k) or "")] for k in ("line_manager", "annual_days", "sick_days", "carry_over", "join_date", "emp_no")
               if not (k == "sick_days" and b.sick_days is None) and str(getattr(pr, k) or "") != str(getattr(b, k) or "")}
    for k in HR_FIELDS:
        v = getattr(b, k)
        if k == "sick_days" and v is None:
            continue
        if k == "join_date":
            try:
                v = date.fromisoformat(v[:10]) if v else None
            except ValueError:
                raise HTTPException(400, "The joining date is not a valid date.")
        elif k == "line_manager":
            v = v.strip().lower()
        elif k == "iban":
            v = re.sub(r"\s+", "", v).upper()
        setattr(pr, k, v)
    pr.updated_by, pr.updated_at = p.username, now()
    db.add(pr)
    _lmc["t"] = 0
    if new_bank != old_bank:
        _bank_changed(db, u, p.username, new_bank[1])
    return changes


def _bank_changed(db, username, by, iban):
    """Always tell the employee when their salary account changes (catches a change they did not ask for)."""
    from .personal import notify
    notify(db, [username], "hr", "Your salary bank details were changed", f"New account {_mask(iban)} — set by {by}. If you did not ask for this, tell HR at once.", "/my-hr")
    audit(db, by, "hr.bank_change", username, {"iban": _mask(iban)}, "")


@router.put("/profiles")
def put_profile(b: HrIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    changes = _save_hr(db, p, b)
    audit(db, p.username, "hr.profile", b.username, changes, client_ip(req))
    db.commit()
    return {"ok": True}


@router.post("/profiles/import")
def import_profiles(body: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """CSV with a header row: username plus any of emp_no, line_manager, join_date (YYYY-MM-DD), nationality, site, annual_days, sick_days, carry_over, probation_months."""
    if not is_hr(p):
        raise HTTPException(403, "HR only.")
    text = str(body.get("csv") or "")
    if len(text) > 2 * 2**20:
        raise HTTPException(413)
    ok, errors = 0, []
    prs = {x.username: x for x in db.scalars(select(HrProfile))}
    for i, row in enumerate(csv.DictReader(io.StringIO(text.lstrip("﻿"))), start=2):
        row = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
        u = row.get("username", "").lower()
        if not u:
            continue
        cur = prs.get(u)
        base = {k: getattr(cur, k) for k in HR_FIELDS} if cur else {}
        if base.get("join_date"):
            base["join_date"] = base["join_date"].isoformat()
        try:
            _save_hr(db, p, HrIn(username=u, **{**{k: v for k, v in base.items() if v not in (None,)}, **{k: v for k, v in row.items() if k in HR_FIELDS and v != ""}}))
            ok += 1
        except (HTTPException, ValueError) as e:
            errors.append(f"line {i} ({u}): {getattr(e, 'detail', e)}")
    audit(db, p.username, "hr.profiles_import", "csv", {"ok": ok, "errors": len(errors)}, client_ip(req))
    db.commit()
    return {"ok": ok, "errors": errors[:100]}


@router.get("/analytics")
def analytics(days: int = Query(30, ge=7, le=92), p=Depends(current), db: DB = Depends(get_db)):
    if not (is_hr(p) or p.role == "viewer"):
        raise HTTPException(403, "HR and owners only.")
    sc = hr_scope(p) if p.role != "viewer" else None
    us = {k: v for k, v in _users(db).items() if (sc is None or (v.division or "").lower() in sc) and (v.ou_path or "").split(" / ")[0] in ("Staff", "Management", "Common")}
    head = {}
    for u in us.values():
        k = (u.division or "—", u.department.name if u.department else "—")
        head[k] = head.get(k, 0) + 1
    today = date.today()
    att = attendance(today - timedelta(days=days), today, set(us)) or []
    s = _att_summary(att)
    per = {}
    for x in att:
        d = per.setdefault(x["ad_user"].lower(), {"username": x["ad_user"].lower(), "name": x["name"], "late": 0, "absent": 0, "present": 0})
        code = x.get("code", "")
        if code == "absent":
            d["absent"] += 1
        elif code in ("present", "late", "remote", "trip", "half_day"):
            d["present"] += 1
        d["late"] += code == "late"
    year = today.year
    lv = db.scalars(select(LeaveRequest).where(LeaveRequest.status == "approved", LeaveRequest.username.in_(list(us)))).all()
    leave_by = {}
    for l in lv:
        if l.start.year == year:
            leave_by[l.kind] = leave_by.get(l.kind, 0) + l.days
    prs = {x.username: x for x in db.scalars(select(HrProfile)) if x.username in us}
    probation = []
    for x in prs.values():
        if x.join_date and x.probation_months:
            end = x.join_date + timedelta(days=int(x.probation_months * 30.44))
            if today - timedelta(days=7) <= end <= today + timedelta(days=45):
                probation.append({"username": x.username, "name": us[x.username].display_name, "ends": end.isoformat()})
    hr_open = db.scalar(select(func.count()).select_from(wf.WfRequest).where(wf.WfRequest.status.in_(["open", "returned"]), wf.WfRequest.def_key.in_(
        [k for k, d in [(d.key, d) for d in db.scalars(select(wf.WfDefinition))] if (d.spec or {}).get("category") == "HR"]),
        *([func.lower(wf.WfRequest.requester).in_(list(us))] if sc is not None else []))) or 0
    last_month = (today.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    slips = db.execute(select(Payslip.viewed_at).where(Payslip.month == last_month, *([Payslip.username.in_(list(us))] if sc is not None else []))).all()
    return {"headcount": len(us), "by_division": [{"division": d, "department": dep, "count": n} for (d, dep), n in sorted(head.items())],
            "attendance": {"days": days, **s, "rate": round(s["present"] / (s["present"] + s["absent"]) * 100, 1) if (s["present"] + s["absent"]) else None,
                           "most_late": sorted(per.values(), key=lambda x: -x["late"])[:10], "most_absent": sorted(per.values(), key=lambda x: -x["absent"])[:10]},
            "leave_days_this_year": leave_by, "probation_ending": probation, "hr_requests_open": hr_open,
            "payslips_last_month": {"month": last_month, "sent": len(slips), "opened": sum(1 for (v,) in slips if v)},
            "records_missing": {"line_manager": len(us.keys() - lm_map(db).keys()), "join_date": sum(1 for u in us if not (prs.get(u) and prs[u].join_date)),
                                "emergency_contact": sum(1 for u in us if not (prs.get(u) and prs[u].emergency_phone))}}


# ================================================================== bank details change (an approved request, never a direct edit)
def ensure_defs(db):
    if not db.get(wf.WfDefinition, "bank_change"):
        spec = {"name": "Change my bank details", "category": "HR", "icon": "landmark", "prefix": "BANK",
                "description": "New bank or account for your salary. HR checks the bank letter; Accounts confirm before the next payroll.",
                "fields": [{"key": "bank_name", "label": "Bank", "type": "text", "required": True}, {"key": "iban", "label": "IBAN / account number", "type": "text", "required": True},
                           {"key": "letter", "label": "Bank letter or account certificate", "type": "file", "required": True}],
                "title": "New bank: {bank_name}", "viewers": teams.team("Accounts"),
                "steps": [{"key": "hr", "name": "HR checks the bank letter", "kind": "approve", "who": teams.team("HR"), "sla_hours": 48},
                          {"key": "acc", "name": "Accounts update payroll", "kind": "act", "who": teams.team("Accounts"), "sla_hours": 72,
                           "actions": [{"key": "done", "label": "Updated for the next payroll", "outcome": "next", "style": "primary", "hook": "hr_bank_apply"}]}]}
        wf.check_spec(spec)
        db.add(wf.WfDefinition(key="bank_change", spec=spec, enabled=True, builtin=True, updated_by="system"))
        db.commit()


@wf.hook("hr_bank_apply")
def _bank_apply(db, r, actor):
    pr = db.get(HrProfile, r.requester) or HrProfile(username=r.requester)
    pr.bank_name, pr.iban = str(r.data.get("bank_name") or "")[:128], re.sub(r"\s+", "", str(r.data.get("iban") or "")).upper()[:64]
    pr.updated_by, pr.updated_at = actor, now()
    db.add(pr)
    _bank_changed(db, r.requester, actor, pr.iban)


# ================================================================== probation & anniversaries
def daily(db: DB):
    from .personal import notify
    today = date.today()
    for x in db.scalars(select(HrProfile).where(HrProfile.join_date.is_not(None))):
        if x.probation_months:
            end = x.join_date + timedelta(days=int(x.probation_months * 30.44))
            if (end - today).days in (14, 0):
                u = db.scalar(select(User).where(func.lower(User.username) == x.username))
                who = wf.resolve(db, teams.team("HR"), wf.WfRequest(division=u.division if u else "", requester=x.username, data={}))
                lm = line_manager(db, x.username)
                notify(db, who + ([lm] if lm else []), "hr", f"Probation of {u.display_name if u else x.username} ends {end:%d %b}",
                       "Confirm the employment or extend the probation.", "/hr")
        if x.join_date.month == today.month and x.join_date.day == today.day and today.year > x.join_date.year:
            n = today.year - x.join_date.year
            notify(db, [x.username], "hr", f"Happy {n}-year work anniversary! 🎉", "Thank you for being part of the team.", "/my-hr")
    db.commit()


def loop():
    time.sleep(240)
    while True:
        try:
            ad_info()
            with SessionLocal() as db:
                ensure_defs(db)
                s = db.get(Setting, "hr_daily")
                if not s or (s.value or {}).get("day") != date.today().isoformat():
                    daily(db)
                    s = s or Setting(key="hr_daily")
                    s.value = {"day": date.today().isoformat()}
                    db.add(s)
                    db.commit()
        except Exception:
            log.exception("hr loop failed")
        time.sleep(1800)


def hr_for(groups: set, div: str) -> bool:
    """Should this HR person hear about someone in division div? Organisation-wide HR (teams HR groups, or the classic
    sg-dept-hr group when they hold no division HR group) always; division HR only for their own divisions."""
    mine = teams.hr_divisions(groups)
    if teams.hr_all(groups) or ("sg-dept-hr" in groups and not mine):
        return True
    return bool(div) and div in mine
