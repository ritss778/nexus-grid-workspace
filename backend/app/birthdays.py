"""Birthdays: a company birthday calendar, greetings to the person on the day, a "it's X's birthday today" notice to everyone,
and wishes colleagues send. Dates come from the onboarding form (date of birth), from the person themselves, or from HR.
Only the day and month are shown to colleagues; the year (age) only if the person chooses to show it."""
import logging, re, time
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config, divs, hr, teams
from .auth import audit, client_ip, current
from .db import get_db, session_scope
from .models import Birthday, Setting, User, Wish
from .personal import notify

log = logging.getLogger("birthdays")
router = APIRouter(prefix="/api")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")



def _today():
    return datetime.now(TZ).date()


divs.guard(Birthday, who=Birthday.username, company=True)


def _can_edit(p: authz.Principal, username: str):
    return p.superadmin or p.role == "admin" or p.username.lower() == username.lower() or (teams.in_hr(p.groups) and hr.hr_covers(p, username))


def _first(u: User | None, username: str):
    n = (u.display_name if u else "") or username
    return (u.first_name if u and u.first_name else n.split(" ")[0]) or n


def _next(m, d, today):
    for y in (today.year, today.year + 1):
        try:
            x = date(y, m, d)
        except ValueError:                       # 29 Feb in a common year → 28 Feb
            x = date(y, m, 28)
        if x >= today:
            return x
    return today


@router.get("/birthdays")
def birthdays(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    today = _today()
    rows = db.scalars(select(Birthday).where(Birthday.hidden.is_(False))).all()
    users = {u.username: u for u in db.scalars(select(User).where(User.username.in_([r.username for r in rows])))}
    mine = db.get(Birthday, p.username.lower())
    sent = {w.to_user for w in db.scalars(select(Wish).where(Wish.from_user == p.username.lower(), Wish.year == today.year))}
    from . import photos as _ph
    _pv = _ph.versions(db)
    out = []
    for r in rows:
        u = users.get(r.username)
        if u is not None and not u.enabled:
            continue
        nx = _next(r.month, r.day, today)
        out.append({"username": r.username, "name": (u.display_name if u else r.username), "first": _first(u, r.username), "title": u.title if u else "",
                    "department": (u.department.name if u and u.department else ""), "month": r.month, "day": r.day,
                    "photo": _pv.get(r.username), "age": (nx.year - r.year) if r.year and r.show_age else None, "today": nx == today, "in_days": (nx - today).days, "wished": r.username in sent})
    out.sort(key=lambda x: x["in_days"])
    can_all = p.superadmin or p.role == "admin" or teams.in_hr(p.groups)
    return {"people": out, "today": today.isoformat(), "can_edit_all": can_all,
            "me": {"set": bool(mine), "month": mine.month if mine else None, "day": mine.day if mine else None, "year": mine.year if mine else None,
                   "show_age": mine.show_age if mine else False, "hidden": mine.hidden if mine else False}}


@router.put("/birthdays/{username}")
def set_birthday(username: str, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    username = username.lower()[:128]
    if not _can_edit(p, username):
        raise HTTPException(403, "Only the person, HR or IT can set a birthday.")
    m = re.fullmatch(r"(?:(\d{4})-)?(\d{1,2})-(\d{1,2})", str(body.get("date") or "").strip())
    if not m:
        raise HTTPException(400, "Give the date as YYYY-MM-DD or MM-DD.")
    y, mo, d = (int(m.group(1)) if m.group(1) else None), int(m.group(2)), int(m.group(3))
    try:
        date(y or 2000, mo, d)
    except ValueError:
        raise HTTPException(400, "That isn't a real date.")
    if y and not (1930 <= y <= _today().year - 14):
        raise HTTPException(400, "Check the year.")
    b = db.get(Birthday, username) or Birthday(username=username, month=mo, day=d)
    b.month, b.day, b.year = mo, d, y
    b.show_age = bool(body.get("show_age")) and bool(y)
    b.hidden = bool(body.get("hidden"))
    b.source = "self" if username == p.username.lower() else "manual"
    b.updated_by = p.username
    db.add(b)
    audit(db, p.username, "birthday.set", username, {"month": mo, "day": d}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/birthdays/{username}")
def del_birthday(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _can_edit(p, username):
        raise HTTPException(403, "Not allowed.")
    b = db.get(Birthday, username.lower())
    if b:
        db.delete(b); db.commit()
    return {"ok": True}


@router.post("/birthdays/{username}/wish")
def wish(username: str, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    username = username.lower()
    if username == p.username.lower():
        raise HTTPException(400, "You can't wish yourself — but happy birthday!")
    b = db.get(Birthday, username)
    today = _today()
    if not b or b.hidden or _next(b.month, b.day, today) != today:
        raise HTTPException(409, "It isn't their birthday today.")
    msg = re.sub(r"\s+", " ", str(body.get("message") or "Happy birthday! 🎉")).strip()[:400]
    if db.scalar(select(Wish).where(Wish.to_user == username, Wish.from_user == p.username.lower(), Wish.year == today.year)):
        raise HTTPException(409, "You already sent your wishes today.")
    db.add(Wish(to_user=username, from_user=p.username.lower(), from_name=p.name, year=today.year, message=msg))
    notify(db, [username], "birthday-wish", f"🎉 {p.name} wished you a happy birthday", msg, "/birthdays?mine=1", {"from": p.username})
    db.commit()
    return {"ok": True}


@router.get("/birthdays/{username}/wishes")
def wishes(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if username.lower() != p.username.lower() and not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only the birthday person can read their wishes.")
    y = _today().year
    return {"wishes": [{"from": w.from_name or w.from_user, "username": w.from_user, "message": w.message, "at": w.at.isoformat()}
                       for w in db.scalars(select(Wish).where(Wish.to_user == username.lower(), Wish.year == y).order_by(Wish.at))]}


# ---------------------------------------------------------------- daily: import from onboarding, then celebrate
def _import_onboarding(db: DB):
    try:
        r = httpx.get("http://127.0.0.1:8201/portal/onboard/api/list", timeout=20,
                      headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": "nexus-birthdays", "X-Nexus-Role": "admin", "X-Nexus-Groups": "[]"})
        items = r.json().get("items") or []
    except Exception as e:
        log.warning("birthday import: %s", e); return 0
    n = 0
    for it in items:
        u = ((it.get("hr") or {}).get("username") or (it.get("job") or {}).get("username") or "").lower()
        dob = (it.get("joiner") or {}).get("date_of_birth") or ""
        m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", dob)
        if not u or not m or it.get("status") not in ("done", "done-with-issues", "final", "running"):
            continue
        if db.get(Birthday, u):
            continue
        db.add(Birthday(username=u, month=int(m.group(2)), day=int(m.group(3)), year=int(m.group(1)), source="onboarding", updated_by="onboarding"))
        n += 1
    return n


def celebrate(db: DB, today: date):
    """Greet everyone whose birthday is today and hasn't been greeted yet (per person, so a birthday added later in the day still counts)."""
    rows = [b for b in db.scalars(select(Birthday).where(Birthday.hidden.is_(False))) if _next(b.month, b.day, today) == today]
    rows = [b for b in rows if not db.get(Setting, f"bday-sent:{today.isoformat()}:{b.username}")]
    if not rows:
        return 0
    everyone = [u for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True))) if not authz.SERVICE_ACCOUNT.search(u.username)]
    by = {u.username: u for u in everyone}
    n = 0
    for b in rows:
        u = by.get(b.username)
        if not u:
            continue
        first = _first(u, b.username)
        age = f" — {today.year - b.year} today" if b.year and b.show_age else ""
        notify(db, [b.username], "birthday-me", f"Happy birthday, {first}! 🎂", f"Everyone at NEXUS-GRID wishes you a wonderful day and a great year ahead{age}.", "/birthdays?mine=1", {"username": b.username})
        mates = [x.username for x in everyone if x.username != b.username and (not u.division or not x.division or x.division == u.division)]      # not the other divisions
        notify(db, mates, "birthday", f"🎂 It's {u.display_name or first}'s birthday today!",
               f"Wish {first} a happy birthday.", f"/birthdays?wish={b.username}", {"username": b.username})
        db.add(Setting(key=f"bday-sent:{today.isoformat()}:{b.username}", value={"at": time.time()}))
        n += 1
    return n


def loop():
    time.sleep(90)
    while True:
        try:
            with session_scope() as db:
                n = _import_onboarding(db)
                if n:
                    log.info("birthdays imported from onboarding: %s", n)
            now = datetime.now(TZ)
            if now.hour >= 7:                           # greetings go out from 07:00 local time
                with session_scope() as db:
                    k = celebrate(db, now.date())
                    if k:
                        log.info("birthday greetings sent for %s people", k)
        except Exception:
            log.exception("birthdays")
        time.sleep(900)
