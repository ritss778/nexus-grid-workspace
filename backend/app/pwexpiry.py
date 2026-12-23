"""Password expiry reminders (22 Dec 2026).

The domain expires passwords after maxPwdAge (42 days when this was written). People get a dashboard notice, and a phone push if
they turned push on, 7, 3 and 1 days before and on the day, with a link to Settings → Account, which has the change-password
button. Each person sees their own date there; IT (dashboard admins and site administrators) sees who expires in the next 14 days.

Read-only against AD: it never changes an account. One LDAP read per hour at most; a failed read keeps the last good answer."""
import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Date, DateTime, Integer, String, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, teams
from .auth import current
from .db import Base, SessionLocal, get_db
from .models import User, now

log = logging.getLogger("nexus.pwexpiry")
router = APIRouter(prefix="/api/pwexpiry")
TZ = teams.tz()
THRESHOLDS = (0, 1, 3, 7)                    # days before expiry
DISABLED, DONT_EXPIRE = 0x2, 0x10000
_LOCK = threading.Lock()
CACHE: dict = {"at": 0.0, "rows": {}, "max_age": None, "error": ""}


class PwNotice(Base):
    __tablename__ = "pw_expiry_notices"
    __table_args__ = (UniqueConstraint("username", "expires_on", "threshold"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    expires_on: Mapped[date] = mapped_column(Date)
    threshold: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(PwNotice, who=PwNotice.username)


def _filetime(v) -> datetime | None:
    """pwdLastSet as ldap3 gives it (a datetime, or an int of 100 ns since 1601) → aware datetime; None for 0 / 'must change'."""
    if isinstance(v, datetime):
        return None if v.year < 1700 else (v if v.tzinfo else v.replace(tzinfo=timezone.utc))
    try:
        n = int(v or 0)
    except (TypeError, ValueError):
        return None
    return None if n <= 0 else datetime(1601, 1, 1, tzinfo=timezone.utc) + timedelta(microseconds=n // 10)


def _max_age(v) -> timedelta | None:
    if isinstance(v, timedelta):
        return abs(v) or None
    try:
        n = abs(int(v or 0))
    except (TypeError, ValueError):
        return None
    return timedelta(seconds=n / 1e7) if n and n < 2 ** 62 else None


def refresh(force=False) -> dict:
    """{username: {"expires": datetime|None, "never": bool, "must_change": bool}}, cached for an hour."""
    with _LOCK:
        if not force and CACHE["rows"] and time.time() - CACHE["at"] < 3600:
            return CACHE["rows"]
        try:
            from . import ad, config
            c = ad._conn()
            c.bind()
            c.search(config.BASE_DN, "(objectClass=domain)", attributes=["maxPwdAge"], search_scope="BASE")
            age = _max_age(c.entries[0].maxPwdAge.value) if c.entries else None
            rows = {}
            if age:
                c.search(config.BASE_DN, "(&(objectCategory=person)(objectClass=user))", attributes=["sAMAccountName", "pwdLastSet", "userAccountControl"], paged_size=500)
                for e in c.entries:
                    u = str(e.sAMAccountName.value or "").lower()
                    uac = int(e.userAccountControl.value or 0)
                    if not u or uac & DISABLED or authz.SERVICE_ACCOUNT.search(u):
                        continue
                    last = _filetime(e.pwdLastSet.value)
                    rows[u] = {"never": bool(uac & DONT_EXPIRE), "must_change": last is None, "expires": None if (uac & DONT_EXPIRE or last is None) else last + age}
            c.unbind()
            CACHE.update(at=time.time(), rows=rows, max_age=age, error="")
        except Exception as e:                   # noqa: BLE001 — keep the last good answer
            log.warning("password expiry read failed: %s", e)
            CACHE.update(at=time.time() - 3000, error=str(e)[:200])   # try again in ~10 minutes
        return CACHE["rows"]


def _days(exp: datetime) -> int:
    return (exp.astimezone(TZ).date() - datetime.now(TZ).date()).days


def _view(r: dict | None) -> dict:
    if not r:
        return {"known": False}
    exp = r["expires"]
    return {"known": True, "never": r["never"], "must_change": r["must_change"], "expires": exp.isoformat() if exp else None,
            "days": _days(exp) if exp else None, "max_age_days": CACHE["max_age"].days if CACHE["max_age"] else None}


@router.get("/me")
def mine(p: authz.Principal = Depends(current)):
    return {**_view(refresh().get(p.username.lower())), "change_url": "/portal/password"}


@router.get("")
def upcoming(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """For IT: who expires in the next 14 days, or already has (enabled AD accounts only), within the reader's divisions."""
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "This is for IT.")
    # a password date is a record about a person, so the records scope applies (divs.scope): admins see everyone,
    # a site administrator only the divisions they look after; names-only lookups are wider, this is not one of them
    sc = divs.scope(p)
    visible = {u for u, d in db.execute(select(func.lower(User.username), User.division).execution_options(all_divisions=True))
               if sc is None or (d or "").lower() in sc}
    rows = {u: r for u, r in refresh().items() if u in visible}
    soon = {u: r for u, r in rows.items() if r["expires"] and _days(r["expires"]) <= 14}
    names = dict(db.execute(select(func.lower(User.username), User.display_name).where(func.lower(User.username).in_(list(soon) or [""])).execution_options(all_divisions=True)).all())
    out = sorted(({"username": u, "name": names.get(u, u), "days": _days(r["expires"]), "expires": r["expires"].isoformat()} for u, r in soon.items()), key=lambda x: x["days"])
    return {"items": out, "max_age_days": CACHE["max_age"].days if CACHE["max_age"] else None, "error": CACHE["error"],
            "never_expire": sum(1 for r in rows.values() if r["never"]), "must_change": sum(1 for r in rows.values() if r["must_change"])}


def _text(days: int) -> str:
    return "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"


def sweep_once() -> int:
    rows = refresh(force=True)
    if not rows:
        return 0
    sent = 0
    with SessionLocal() as db:
        known = {u.lower() for u in db.scalars(select(User.username).where(User.enabled.is_(True)).execution_options(all_divisions=True))}
        done = {(n.username, n.expires_on, n.threshold) for n in db.scalars(select(PwNotice).where(PwNotice.at > now() - timedelta(days=60)).execution_options(all_divisions=True))}
        from .personal import notify
        for u, r in rows.items():
            if u not in known or not r["expires"]:
                continue
            d = _days(r["expires"])
            if d < 0 or d > max(THRESHOLDS):
                continue
            t = min(x for x in THRESHOLDS if d <= x)
            key = (u, r["expires"].astimezone(TZ).date(), t)
            if key in done:
                continue
            notify(db, [u], "info", f"🔑 Your password expires {_text(d)}",
                   "Change it before then so email, Wi-Fi and your PC keep working. On an office PC press Ctrl+Alt+Del and choose "
                   "“Change a password”, or use Settings → Account.", "/settings?tab=account")
            db.add(PwNotice(username=u, expires_on=key[1], threshold=t))
            sent += 1
        db.commit()
    return sent


def sweeper():
    time.sleep(120)                              # let the dashboard finish starting
    while True:
        try:
            n = sweep_once()
            if n:
                log.info("password expiry reminders sent: %d", n)
        except Exception as e:                   # noqa: BLE001
            log.warning("password expiry sweep failed: %s", e)
        time.sleep(6 * 3600)
