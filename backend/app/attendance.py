"""Attendance — one daily record per person, built from every source, with corrections only by the attendance editors.

Sources, strongest first:
  1. Correction by an attendance editor (Setting `att_editors`, default: the superadmins). Superadmin rights
     alone do NOT allow corrections. The original record stays visible next to it; every change is audited and kept in
     the correction's history.
  2. Approved leave (Leave planner), public holidays and weekly days off (the terminal's working-time settings).
  3. Punches: a time-clock terminal (optional bridge, NEXUS_TIMECLOCK_URL) and "Check in / Check out" from the phone or browser
     (with the location when the person allows it) — for field staff and people away from the terminal.
Employees can ask for a correction ("Attendance correction" request); an editor approves it and the correction is applied.
The rest of the dashboard (My HR, My team, HR analytics) reads attendance through rows() here.
"""
import io, logging
from datetime import date, datetime, time as dtime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Date, DateTime, Float, Index, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import config, hr, teams, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import LeaveRequest, Setting, User, now

log = logging.getLogger("nexus.att")
router = APIRouter(prefix="/api/att")
TZ = teams.tz()
DEFAULT_EDITORS: list = []           # empty = the superadmins
CODES = {"present": "Present", "late": "Late", "remote": "Worked remotely", "trip": "Business trip", "half_day": "Half day",
         "absent": "Absent", "leave": "On leave", "off": "Day off / holiday", "none": ""}
WORKED = {"present": 1, "late": 1, "remote": 1, "trip": 1, "half_day": 0.5}
FIX_REASONS = {"Forgot to punch": "present", "The terminal did not recognise me": "present", "Worked remotely": "remote",
               "Business trip / site visit": "trip", "Half day": "half_day", "Other": "present"}


class AttPunch(Base):
    __tablename__ = "att_punches"
    __table_args__ = (Index("ix_att_punch_user_at", "username", "at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    kind: Mapped[str] = mapped_column(String(8), default="in")            # in | out
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    acc: Mapped[float | None] = mapped_column(Float, nullable=True)
    ip: Mapped[str] = mapped_column(String(64), default="")
    note: Mapped[str] = mapped_column(Text, default="")


class AttCorrection(Base):
    __tablename__ = "att_corrections"
    __table_args__ = (UniqueConstraint("username", "day", name="uq_att_corr"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    code: Mapped[str] = mapped_column(String(12))
    first_in: Mapped[str] = mapped_column(String(5), default="")
    last_out: Mapped[str] = mapped_column(String(5), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    ref: Mapped[str] = mapped_column(String(32), default="")              # the correction request, when it came from one
    by: Mapped[str] = mapped_column(String(128))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    original: Mapped[dict] = mapped_column(JSON, default=dict)            # what the day showed before the first correction
    history: Mapped[list] = mapped_column(JSON, default=list)             # earlier versions of this correction


# ================================================================== who may do what
def editors(db) -> list[str]:
    s = db.get(Setting, "att_editors")
    v = (s.value or {}).get("users") if s else None
    return [u.lower() for u in (v if isinstance(v, list) and v else (DEFAULT_EDITORS or sorted(config.SUPERADMINS)))]


def is_editor(db, p) -> bool:
    return p.username.lower() in editors(db)


def may_view(db, p, username: str) -> bool:
    return is_editor(db, p) or p.role == "viewer" or hr.can_see(db, p, username)


def viewable(db, p, scope="auto") -> list[str]:
    if is_editor(db, p) or p.role == "viewer":
        return sorted(hr._users(db)) if scope != "reports" else hr.team_of(db, p, "reports")
    return hr.team_of(db, p, scope)


# ================================================================== building the day records
def _settings():
    s = hr.access_settings() or {}
    return {"start": s.get("start") or "10:30", "end": s.get("end") or "19:30", "grace_min": int(s.get("grace_min") or 10),
            "workdays": s.get("workdays") if isinstance(s.get("workdays"), list) else [0, 1, 2, 3, 4, 5], "holidays": s.get("holidays") or []}


def _hm(s):
    try:
        h, m = str(s).split(":")[:2]
        return int(h) * 60 + int(m)
    except (ValueError, AttributeError):
        return None


def _terminal(d0, d1):
    try:
        r = hr._http.get(f"{hr.ACCESS}/attendance", params={"from": d0.isoformat(), "to": d1.isoformat()}, headers={"X-Dash-User": "nexus-app", "X-Dash-Role": "viewer"})
        return [x for x in (r.json().get("rows", []) if r.status_code == 200 else []) if x.get("ad_user")], True
    except Exception:
        return [], False


def rows(db: DB | None, d0: date, d1: date, users: set | None = None, all_days=True):
    """Day records for the people (None = everyone) between d0 and d1. Returns None only if nothing at all could be read."""
    own = db is None
    db = db or SessionLocal()
    try:
        return _rows(db, d0, d1, {u.lower() for u in users} if users is not None else None, all_days)
    finally:
        if own:
            db.close()


def _rows(db, d0, d1, users, all_days):
    st = _settings()
    start, end, grace = _hm(st["start"]) or 630, _hm(st["end"]) or 1170, st["grace_min"]
    today = datetime.now(TZ).date()
    term, ok = _terminal(d0, d1)
    tmap = {(x["ad_user"].lower(), x["date"]): x for x in term if users is None or x["ad_user"].lower() in users}
    on_terminal = {u for (u, _) in tmap}
    t0 = datetime.combine(d0, dtime.min, TZ)
    t1 = datetime.combine(d1 + timedelta(days=1), dtime.min, TZ)
    pq = select(AttPunch).where(AttPunch.at >= t0, AttPunch.at < t1)
    if users is not None:
        pq = pq.where(AttPunch.username.in_(users or {""}))
    app = {}
    for pn in db.scalars(pq.order_by(AttPunch.at)):
        app.setdefault((pn.username, pn.at.astimezone(TZ).date().isoformat()), []).append(pn)
    recent = {u for (u,) in db.execute(select(AttPunch.username).where(AttPunch.at >= now() - timedelta(days=60)).distinct())}
    cq = select(AttCorrection).where(AttCorrection.day >= d0, AttCorrection.day <= d1)
    if users is not None:
        cq = cq.where(AttCorrection.username.in_(users or {""}))
    corr = {(c.username, c.day.isoformat()): c for c in db.scalars(cq)}
    lq = select(LeaveRequest).where(LeaveRequest.status == "approved", LeaveRequest.end >= d0, LeaveRequest.start <= d1)
    if users is not None:
        lq = lq.where(LeaveRequest.username.in_(users or {""}))
    leave = {}
    for l in db.scalars(lq):
        d = max(l.start, d0)
        while d <= min(l.end, d1):
            leave[(l.username, d.isoformat())] = l
            d += timedelta(days=1)
    tracked = on_terminal | (recent if users is None else recent & users) | {u for (u, _) in app} | {u for (u, _) in corr}
    people = tracked | {u for (u, _) in leave}
    names = {u.username.lower(): u for u in db.scalars(select(User).where(func.lower(User.username).in_(people or {""})))}
    out = []
    for u in sorted(people, key=lambda x: (names[x].display_name.lower() if x in names else x)):
        usr = names.get(u)
        d = d0
        while d <= d1:
            k = (u, d.isoformat())
            rec = _day(d, today, st, start, end, grace, tmap.get(k), app.get(k, []), leave.get(k), u in tracked)
            c = corr.get(k)
            if c:
                rec = _apply(rec, c, start, grace)
            if rec["code"] != "none" or all_days:
                rec.update(username=u, ad_user=u, name=usr.display_name if usr else u, division=(usr.division if usr else "") or "",
                           date=d.isoformat(), weekday=d.strftime("%a"), emp=(tmap.get(k) or {}).get("emp", ""))
                rec["status"] = _label(rec)
                if rec["code"] != "none":
                    out.append(rec)
            d += timedelta(days=1)
    return out if (ok or out) else None


def _day(d, today, st, start, end, grace, trow, punches, lv, tracked):
    work = d.weekday() in st["workdays"] and d.isoformat() not in st["holidays"]
    times = []
    if trow and trow.get("punches"):
        times += [x for x in (trow.get("first"), trow.get("last")) if x]
    times += [p.at.astimezone(TZ).strftime("%H:%M") for p in punches]
    times = sorted(t for t in times if t)
    rec = {"code": "none", "first": "", "last": "", "hours": 0, "punches": (trow or {}).get("punches", 0) + len(punches), "late_min": 0, "early": False,
           "source": "", "corrected": False, "leave_kind": "", "work_day": work,
           "app": [{"at": p.at.isoformat(), "kind": p.kind, "lat": p.lat, "lon": p.lon, "acc": p.acc} for p in punches]}
    if times:
        fi, lo = times[0], times[-1]
        fm, lm = _hm(fi), _hm(lo)
        rec.update(first=fi, last=lo if len(times) > 1 else "", hours=round((lm - fm) / 60, 2) if len(times) > 1 else 0,
                   source="terminal" if trow and trow.get("punches") else "app")
        if not work:
            rec["code"] = "present"
        else:
            late = fm > start + grace
            rec.update(code="late" if late else "present", late_min=max(0, fm - start) if late else 0,
                       early=bool(d < today and len(times) > 1 and lm < end))
        if lv:
            rec["leave_kind"] = lv.kind
        return rec
    if lv:
        rec.update(code=("half_day" if lv.half else "leave") if work else "off", source="leave", leave_kind=lv.kind)
        return rec
    if not work:
        rec.update(code="off", source="calendar")
        return rec
    if trow and str(trow.get("status", "")).startswith("Absent"):
        rec.update(code="absent", source="terminal")
    elif tracked and d < today:
        rec.update(code="absent", source="app")
    return rec


def _apply(rec, c: AttCorrection, start, grace):
    orig = {k: rec[k] for k in ("code", "first", "last", "hours")}
    fi, lo = c.first_in or rec["first"], c.last_out or rec["last"]
    if c.code in ("absent", "leave", "off"):
        fi = lo = c.first_in or ""
    hours = round((_hm(lo) - _hm(fi)) / 60, 2) if fi and lo and _hm(lo) is not None and _hm(fi) is not None and _hm(lo) > _hm(fi) else (rec["hours"] if c.code in WORKED else 0)
    late = max(0, _hm(fi) - start) if c.code == "late" and fi else 0
    rec.update(code=c.code, first=fi, last=lo, hours=hours, late_min=late, early=False, corrected=True, source="correction",
               correction={"by": c.by, "at": c.at.isoformat() if c.at else None, "reason": c.reason, "ref": c.ref, "was": c.original or orig})
    return rec


def _label(rec):
    c = rec["code"]
    if c == "leave":
        from .extras import LEAVE_KINDS
        s = LEAVE_KINDS.get(rec.get("leave_kind"), "On leave")
    else:
        s = CODES.get(c, c)
    if c in ("present", "late") and rec.get("early"):
        s += " · left early"
    if c in ("present", "late") and rec["punches"] == 1 and rec["date"] < datetime.now(TZ).date().isoformat():
        s += " · single punch"
    return s


def summary(recs):
    s = {"worked": 0.0, "present": 0, "late": 0, "absent": 0, "leave": 0, "remote": 0, "trip": 0, "half_day": 0, "off": 0,
         "hours": 0.0, "late_min": 0, "corrected": 0, "expected": 0}
    for r in recs or []:
        c = r["code"]
        s["worked"] += WORKED.get(c, 0)
        if c in s:
            s[c] += 1
        s["hours"] += r.get("hours") or 0
        s["late_min"] += r.get("late_min") or 0
        s["corrected"] += bool(r.get("corrected"))
        if c not in ("off", "leave", "none"):
            s["expected"] += 1
    s["present"] += s["late"]          # "present" counts every day the person was in, on time or not
    s["hours"] = round(s["hours"], 1)
    s["rate"] = round(s["worked"] / s["expected"] * 100, 1) if s["expected"] else None
    return s


def _month(m: str):
    try:
        d0 = datetime.strptime(m, "%Y-%m").date() if m else datetime.now(TZ).date().replace(day=1)
    except ValueError:
        raise HTTPException(400, "Month must be YYYY-MM.")
    d1 = (d0.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    return d0, min(d1, datetime.now(TZ).date()) if d0 <= datetime.now(TZ).date() else d1


# ================================================================== endpoints: me
@router.get("/me")
def me(month: str = "", p=Depends(current), db: DB = Depends(get_db)):
    d0, d1 = _month(month)
    u = p.username.lower()
    recs = rows(db, d0, d1, {u}) or []
    today = datetime.now(TZ).date()
    last = db.scalar(select(AttPunch).where(AttPunch.username == u).order_by(AttPunch.at.desc()).limit(1))
    tod = next((r for r in recs if r["date"] == today.isoformat()), None)
    st = _settings()
    return {"month": d0.strftime("%Y-%m"), "days": sorted(recs, key=lambda r: r["date"], reverse=True), "summary": summary(recs),
            "today": {"record": tod, "checked_in": bool(last and last.kind == "in" and last.at.astimezone(TZ).date() == today),
                      "last_punch": {"at": last.at.isoformat(), "kind": last.kind} if last else None},
            "hours": {"start": st["start"], "end": st["end"], "grace_min": st["grace_min"], "workdays": st["workdays"]},
            "holidays": [h for h in st["holidays"] if h >= today.isoformat()][:15], "is_editor": is_editor(db, p),
            "can_team": bool(viewable(db, p)), "reasons": list(FIX_REASONS)}


class PunchIn(BaseModel):
    kind: str = Field(pattern="^(in|out)$")
    lat: float | None = Field(None, ge=-90, le=90)
    lon: float | None = Field(None, ge=-180, le=180)
    acc: float | None = Field(None, ge=0, le=100000)
    note: str = Field("", max_length=500)


@router.post("/punch")
def punch(b: PunchIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    last = db.scalar(select(AttPunch).where(AttPunch.username == u).order_by(AttPunch.at.desc()).limit(1))
    if last and (now() - last.at).total_seconds() < 60:
        raise HTTPException(429, "You just checked in or out — wait a minute.")
    db.add(AttPunch(username=u, kind=b.kind, lat=b.lat, lon=b.lon, acc=b.acc, ip=client_ip(req), note=b.note.strip()))
    audit(db, p.username, f"att.check_{b.kind}", u, {"located": b.lat is not None}, client_ip(req))
    db.commit()
    return {"ok": True, "at": now().isoformat()}


# ================================================================== endpoints: team / HR
@router.get("/sheet")
def sheet(month: str = "", scope: str = Query("auto", pattern="^(auto|reports|all)$"), division: str = "", tracked_only: bool = True,
          p=Depends(current), db: DB = Depends(get_db)):
    people = set(viewable(db, p, scope))
    if not people:
        raise HTTPException(403, "Attendance sheets are for line managers, HR, the owners and the attendance editors.")
    d0, d1 = _month(month)
    us = hr._users(db)
    if division:
        people = {u for u in people if (us.get(u) and (us[u].division or "").lower() == division.lower())}
    recs = rows(db, d0, d1, people) or []
    by = {}
    for r in recs:
        by.setdefault(r["username"], []).append(r)
    names = sorted(people if not tracked_only else set(by), key=lambda u: (us[u].display_name.lower() if u in us else u))
    days = []
    d = d0
    while d <= d1:
        days.append({"date": d.isoformat(), "dow": d.strftime("%a"), "day": d.day})
        d += timedelta(days=1)
    st = _settings()
    return {"month": d0.strftime("%Y-%m"), "days": days, "workdays": st["workdays"], "holidays": st["holidays"],
            "people": [{"username": u, "name": us[u].display_name if u in us else u, "division": (us[u].division if u in us else "") or "",
                        "title": (us[u].title if u in us else "") or "",
                        "cells": {r["date"]: {"code": r["code"], "first": r["first"], "last": r["last"], "hours": r["hours"], "corrected": r["corrected"], "late_min": r["late_min"]}
                                  for r in by.get(u, [])},
                        "summary": summary(by.get(u, []))} for u in names],
            "divisions": sorted({(us[u].division or "") for u in people if u in us} - {""}), "is_editor": is_editor(db, p), "codes": CODES}


@router.get("/day")
def day(user: str, date_: str = Query(..., alias="date"), p=Depends(current), db: DB = Depends(get_db)):
    u = user.lower()
    if not may_view(db, p, u):
        raise HTTPException(403, "Not in your team.")
    try:
        d = date.fromisoformat(date_)
    except ValueError:
        raise HTTPException(400, "Date must be YYYY-MM-DD.")
    rec = (rows(db, d, d, {u}) or [None])[0]
    c = db.scalar(select(AttCorrection).where(AttCorrection.username == u, AttCorrection.day == d))
    return {"record": rec, "correction_history": (c.history or []) + ([{"code": c.code, "first_in": c.first_in, "last_out": c.last_out, "reason": c.reason, "by": c.by,
                                                                        "at": c.at.isoformat(), "ref": c.ref, "current": True}] if c else []),
            "is_editor": is_editor(db, p)}


@router.get("/export.csv")
def export(req: Request, month: str = "", scope: str = Query("auto", pattern="^(auto|reports|all)$"), p=Depends(current), db: DB = Depends(get_db)):
    people = set(viewable(db, p, scope))
    if not people:
        raise HTTPException(403)
    d0, d1 = _month(month)
    recs = rows(db, d0, d1, people) or []
    buf = io.StringIO(); w = wf.SafeCsv(buf)
    w.writerow(["Date", "Day", "Account", "Name", "Division", "Status", "First in", "Last out", "Hours", "Late (min)", "Source", "Corrected by", "Correction reason", "Was"])
    for r in sorted(recs, key=lambda r: (r["name"], r["date"])):
        c = r.get("correction") or {}
        was = c.get("was") or {}
        w.writerow([r["date"], r["weekday"], r["username"], r["name"], r["division"], r["status"], r["first"], r["last"], r["hours"], r["late_min"], r["source"],
                    c.get("by", ""), c.get("reason", ""), CODES.get(was.get("code"), "") if c else ""])
    audit(db, p.username, "att.export", d0.strftime("%Y-%m"), {"rows": len(recs)}, client_ip(req))
    db.commit()
    return Response(buf.getvalue().encode("utf-8-sig"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="attendance_{d0:%Y-%m}.csv"', "Cache-Control": "private, no-store"})


# ================================================================== corrections (attendance editors only)
class CorrIn(BaseModel):
    username: str
    date_from: str
    date_to: str = ""
    code: str = Field(pattern="^(present|late|remote|trip|half_day|absent|leave|off)$")
    first_in: str = Field("", pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")
    last_out: str = Field("", pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")
    reason: str = Field(min_length=3, max_length=1000)
    workdays_only: bool = True


def correct(db, by: str, username: str, d0: date, d1: date, code: str, first_in: str, last_out: str, reason: str, ref="", workdays_only=True):
    if (d1 - d0).days > 92 or d1 < d0:
        raise HTTPException(400, "Pick at most 3 months.")
    if first_in and last_out and _hm(last_out) <= _hm(first_in):
        raise HTTPException(400, "Last out must be after first in.")
    u = username.lower()
    if not db.scalar(select(User.id).where(func.lower(User.username) == u)):
        raise HTTPException(404, f"No account {username}.")
    st = _settings()
    before = {r["date"]: r for r in (rows(db, d0, d1, {u}) or [])}
    n, d = 0, d0
    while d <= d1:
        work = d.weekday() in st["workdays"] and d.isoformat() not in st["holidays"]
        if work or not workdays_only:
            c = db.scalar(select(AttCorrection).where(AttCorrection.username == u, AttCorrection.day == d))
            if c:
                c.history = (c.history or []) + [{"code": c.code, "first_in": c.first_in, "last_out": c.last_out, "reason": c.reason, "by": c.by, "at": c.at.isoformat(), "ref": c.ref}]
            else:
                b = before.get(d.isoformat()) or {}
                c = AttCorrection(username=u, day=d, original={"code": b.get("code", "none"), "first": b.get("first", ""), "last": b.get("last", ""), "hours": b.get("hours", 0)}, history=[])
            c.code, c.first_in, c.last_out, c.reason, c.ref, c.by, c.at = code, first_in, last_out, reason.strip(), ref, by, now()
            db.add(c)
            n += 1
        d += timedelta(days=1)
    audit(db, by, "att.correct", u, {"from": d0.isoformat(), "to": d1.isoformat(), "code": code, "days": n, "ref": ref, "reason": reason[:200]}, "")
    return n


@router.put("/corrections")
def put_correction(b: CorrIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_editor(db, p):
        raise HTTPException(403, "Only the attendance editors can change attendance.")
    try:
        d0 = date.fromisoformat(b.date_from)
        d1 = date.fromisoformat(b.date_to) if b.date_to else d0
    except ValueError:
        raise HTTPException(400, "Dates must be YYYY-MM-DD.")
    n = correct(db, p.username.lower(), b.username, d0, d1, b.code, b.first_in, b.last_out, b.reason, workdays_only=b.workdays_only)
    db.commit()
    return {"ok": True, "days": n}


@router.delete("/corrections")
def del_correction(req: Request, user: str, date_: str = Query(..., alias="date"), reason: str = Query(..., min_length=3), p=Depends(current), db: DB = Depends(get_db)):
    if not is_editor(db, p):
        raise HTTPException(403, "Only the attendance editors can change attendance.")
    c = db.scalar(select(AttCorrection).where(AttCorrection.username == user.lower(), AttCorrection.day == date.fromisoformat(date_)))
    if not c:
        raise HTTPException(404)
    audit(db, p.username, "att.correction_removed", user.lower(), {"date": date_, "was": c.code, "reason": reason[:200]}, client_ip(req))
    db.delete(c)
    db.commit()
    return {"ok": True}


@router.get("/corrections")
def list_corrections(days: int = Query(31, ge=1, le=366), p=Depends(current), db: DB = Depends(get_db)):
    """Every correction made recently — visible to the editors, HR (their scope) and the owners."""
    if not (is_editor(db, p) or p.role == "viewer" or hr.is_hr(p)):
        raise HTTPException(403)
    cs = db.scalars(select(AttCorrection).where(AttCorrection.at >= now() - timedelta(days=days)).order_by(AttCorrection.at.desc()).limit(2000)).all()
    us = hr._users(db)
    return {"items": [{"username": c.username, "name": us[c.username].display_name if c.username in us else c.username, "date": c.day.isoformat(), "code": c.code,
                       "label": CODES.get(c.code), "first_in": c.first_in, "last_out": c.last_out, "reason": c.reason, "by": c.by, "at": c.at.isoformat(), "ref": c.ref,
                       "was": CODES.get((c.original or {}).get("code"), "")} for c in cs if may_view(db, p, c.username)]}


@router.get("/editors")
def get_editors(p=Depends(current), db: DB = Depends(get_db)):
    us = hr._users(db)
    from . import divs
    ed = is_editor(db, p)
    return {"editors": [{"username": u, "name": us[u].display_name if u in us else u} for u in editors(db) if ed or u not in us or divs.sees(p, us[u].division, names=True)], "is_editor": ed}


@router.put("/editors")
def put_editors(b: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_editor(db, p):
        raise HTTPException(403, "Only an attendance editor can change who edits attendance.")
    new = sorted({str(x).strip().lower() for x in (b.get("users") or []) if str(x).strip()})
    if not new:
        raise HTTPException(400, "Keep at least one editor.")
    known = {u for (u,) in db.execute(select(func.lower(User.username)).where(func.lower(User.username).in_(new)))}
    if set(new) - known:
        raise HTTPException(400, "Unknown accounts: " + ", ".join(sorted(set(new) - known)))
    s = db.get(Setting, "att_editors") or Setting(key="att_editors")
    old = editors(db)
    s.value = {"users": new}
    db.add(s)
    _sync_fix_def(db, new)
    audit(db, p.username, "att.editors", ",".join(new), {"was": old}, client_ip(req))
    from .personal import notify
    notify(db, sorted(set(new) | set(old)), "hr", "Attendance editors changed", f"Now: {', '.join(new)} (by {p.name}).", "/attendance")
    db.commit()
    return {"ok": True}


# ================================================================== correction requests (Requests & approvals)
def _fix_spec(eds):
    return {"name": "Attendance correction", "category": "HR", "icon": "calendar-check", "prefix": "ATT",
            "description": "Your attendance shows a day wrong (forgot to punch, worked remotely, business trip…). The attendance editors check and correct it.",
            "fields": [{"key": "date_from", "label": "Date", "type": "date", "required": True}, {"key": "date_to", "label": "Until (for several days)", "type": "date"},
                       {"key": "what", "label": "What happened", "type": "select", "required": True, "options": list(FIX_REASONS)},
                       {"key": "first_in", "label": "Arrived at (HH:MM)", "type": "time"}, {"key": "last_out", "label": "Left at (HH:MM)", "type": "time"},
                       {"key": "reason", "label": "Details", "type": "textarea", "required": True}, {"key": "proof", "label": "Proof (optional)", "type": "file"}],
            "title": "{what}: {date_from}",
            "steps": [{"key": "fix", "name": "Attendance editor checks it", "kind": "approve", "who": {"users": eds, "label": "Attendance editors"}, "sla_hours": 48,
                       "actions": [{"key": "approve", "label": "Correct the attendance", "outcome": "next", "style": "primary", "hook": "att_apply"},
                                   {"key": "back", "label": "Send back", "outcome": "back", "style": "ghost", "comment": "required"},
                                   {"key": "reject", "label": "Reject", "outcome": "reject", "style": "danger", "comment": "required"}]}]}


def _sync_fix_def(db, eds):
    d = db.get(wf.WfDefinition, "attendance_fix")
    spec = _fix_spec(eds)
    if not d:
        wf.check_spec(spec)
        db.add(wf.WfDefinition(key="attendance_fix", spec=spec, enabled=True, builtin=True, updated_by="system"))
    else:
        s = dict(d.spec)
        s["steps"] = [dict(x, who={"users": eds, "label": "Attendance editors"}) if x.get("key") == "fix" else x for x in s.get("steps") or []]
        d.spec = s


@wf.hook("att_apply")
def _hook_apply(db, r, actor):
    if actor.lower() not in editors(db):
        raise HTTPException(403, "Only the attendance editors can correct attendance.")
    data = r.data or {}
    try:
        d0 = date.fromisoformat(str(data.get("date_from"))[:10])
        d1 = date.fromisoformat(str(data.get("date_to"))[:10]) if data.get("date_to") else d0
    except ValueError:
        raise HTTPException(400, "The request has no valid date.")
    fi = str(data.get("first_in") or "")[:5]
    lo = str(data.get("last_out") or "")[:5]
    fi = fi if _hm(fi) is not None else ""
    lo = lo if _hm(lo) is not None else ""
    n = correct(db, actor.lower(), r.requester, d0, d1, FIX_REASONS.get(data.get("what"), "present"), fi, lo,
                f"{data.get('what')}: {data.get('reason', '')}"[:1000], ref=r.ref)
    db.add(wf.WfEvent(request_id=r.id, actor_name="System", action="attendance", label=f"Attendance corrected for {n} day(s)"))


def startup():
    try:
        with SessionLocal() as db:
            _sync_fix_def(db, editors(db))
            db.commit()
    except Exception:
        log.exception("attendance startup failed")
