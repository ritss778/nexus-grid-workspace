"""Calls in the dashboard: a softphone in the browser that signs in to the company phone system (Grandstream UCM6304A, WebRTC).

* One person, one extension. Everybody in AD gets one (ensure()): the number AD already has for them, or the next free one of their division.
  A name that merely looks alike never gives anybody a line, because a line means answering that person's calls.
* Divisions stay apart: gate() tells the relay (phone_relay.py) which numbers this person may dial; it refuses every other one.
* The browser never gets the extension's password. It gets HA1 (a digest that only works for signing in to this PBX), computed in the
  engine, only for the person's own line, never cached.
* The signalling socket is /app/pbx/ws: nginx asks gate() first (signed in, has a line, our own origin), then the relay passes it to the PBX. Sound goes
  directly between the browser and the PBX (encrypted, DTLS-SRTP), so it needs the office network or the VPN."""
import logging
import threading
import time
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S
from . import authz, divs, live, lockout, teams
from .auth import audit, client_ip, current
from .db import Base, get_db, session_scope
from .models import User, now

router = APIRouter(prefix="/api/phone")
DOMAIN, REALM = S.get("phones", "SIP_DOMAIN", "pbx.example.com"), S.get("phones", "SIP_REALM", "grandstream")
ORIGINS = teams.LiveMap(lambda: {S.public_url: 1, "https://127.0.0.1": 1})
FIRST = teams.LiveMap(lambda: {k: int(v) for k, v in teams.division_opt("phone_first").items()})      # everybody else (common staff): 1001
NOT_PEOPLE = ("svc-", "svc_", "administrator", "guest", "krbtgt")
_told: dict[str, float] = {}
_busy = threading.Lock()
log = logging.getLogger("nexus.phone")


class PhoneLine(Base):
    __tablename__ = "phone_lines"
    ext: Mapped[str] = mapped_column(String(8), primary_key=True)
    username: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    set_by: Mapped[str] = mapped_column(String(128), default="")
    set_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), default=now)


def lines(db: DB) -> dict:
    """{username: extension}"""
    return dict(db.execute(select(PhoneLine.username, PhoneLine.ext)).all())


def line_of(db: DB, username: str) -> str:
    return db.scalar(select(PhoneLine.ext).where(PhoneLine.username == username.lower())) or ""


def extensions(p) -> list:
    return live.cached(("pbx-ext",), 30, lambda: lockout._eng("GET", "pbx", "extensions", p)["extensions"])


@router.get("/me")
def me(req: Request, resp: Response, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """What this browser needs to sign in to the PBX as the person's own line."""
    resp.headers["Cache-Control"] = "no-store"
    ext = line_of(db, p.username)
    if not ext:
        return {"line": "", "why": "You have no phone line yet. Ask IT."}
    if lockout.active(db, p.username):
        raise HTTPException(403, "Your phone line is blocked.")
    try:
        k = lockout._eng("GET", "pbx", "_key", p, params={"ext": ext})
    except RuntimeError:
        raise HTTPException(502, "The phone system is not answering.")
    if k.get("off"):
        return {"line": "", "why": f"Extension {ext} is switched off in the phone system."}
    if time.time() - _told.get(p.username, 0) > 12 * 3600:
        _told[p.username] = time.time()
        audit(db, p.username, "phone.signin", ext, None, client_ip(req))
        db.commit()
    return {"line": ext, "name": p.name or p.username, "ws": "/app/pbx/ws", "domain": DOMAIN, "realm": REALM, "ha1": k["ha1"], "why": ""}


@router.get("/gate")
def gate(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """nginx asks this before it opens the socket to the PBX. The answer's headers tell the relay whose line it is and whom it may dial."""
    ext = line_of(db, p.username)
    if req.headers.get("origin", "") not in ORIGINS or not ext or lockout.active(db, p.username):
        raise HTTPException(403)
    return Response(status_code=204, headers={"X-Phone-Line": ext, "X-Phone-May": ",".join(may_call(db, p))})


def may_call(db: DB, p) -> list[str]:
    """The numbers this person may dial: the people they may look up (own division and common staff; everybody for IT)."""
    rows = db.execute(select(PhoneLine.ext, User.division).join(User, func.lower(User.username) == PhoneLine.username).where(User.enabled.is_(True)))
    return sorted(e for e, d in rows if divs.sees(p, d, names=True))


@router.get("/history")
def history(days: int = Query(14, ge=1, le=14), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """My own calls only."""
    ext = line_of(db, p.username)
    if not ext:
        return {"items": [], "line": ""}
    try:
        rows = live.cached(("pbx-cdr", days), 20, lambda: lockout._eng("GET", "pbx", "history", p, params={"hours": days * 24}))["rows"]
    except RuntimeError:
        raise HTTPException(502, "The phone system is not answering.")
    from .daily import _board
    names = {x["ext"]: x["name"] for x in _board(db, p)}
    out = []
    for r in rows:
        if ext in (r["src"], r["dst"]):
            mine = r["src"] == ext
            peer = r["dst"] if mine else r["src"]
            out.append({"at": r["start"], "out": mine, "peer": peer or "", "name": names.get(peer, ""), "answered": r["billsec"] > 0, "seconds": r["billsec"]})
    return {"items": out[:300], "line": ext}


# ------------------------------------------------------------------ who has which line (administrators)
def _admin(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only administrators give out phone lines.")
    return p


@router.get("/lines")
def all_lines(p=Depends(_admin), db: DB = Depends(get_db)):
    from .daily import _login
    try:
        exts = extensions(p)
    except RuntimeError:
        raise HTTPException(502, "The phone system is not answering.")
    have = {e: u for u, e in lines(db).items()}
    users = {u.username.lower(): u for u in db.scalars(select(User).where(User.enabled.is_(True)))}
    taken, seen, out = set(have.values()), {}, []
    for e in exts:
        s = _login(e)
        seen[s] = seen.get(s, 0) + 1
    for e in exts:
        who, s = users.get(have.get(str(e["ext"]), "")), _login(e)
        ok = who is None and s in users and s not in taken and seen[s] == 1          # a name that fits two extensions is no suggestion
        out.append({"ext": str(e["ext"]), "label": e.get("fullname") or e.get("name") or "", "online": bool(e.get("online")), "username": who.username if who else "", "name": who.display_name if who else "", "division": who.division if who else "",
                    "suggestion": {"username": s, "name": users[s].display_name, "title": users[s].title, "division": users[s].division} if ok else None})
    return {"items": out, "given": len(have), "suggested": sum(1 for x in out if x["suggestion"])}


class LineIn(BaseModel):
    ext: str = Field(pattern=r"^\d{2,6}$")
    username: str = Field("", max_length=128)


def _give(db, p, req, ext, username):
    row, u = db.get(PhoneLine, ext), username.strip().lower()
    if not u:
        if row:
            db.delete(row)
            audit(db, p.username, "phone.line_removed", ext, {"from": row.username}, client_ip(req))
        return
    if not db.scalar(select(User.id).where(func.lower(User.username) == u, User.enabled.is_(True))):
        raise HTTPException(404, "No such person.")
    other = line_of(db, u)
    if other and other != ext:
        raise HTTPException(409, f"This person already has extension {other}.")
    row = row or PhoneLine(ext=ext)
    row.username, row.set_by, row.set_at = u, p.username, now()
    db.add(row)
    audit(db, p.username, "phone.line", ext, {"to": u}, client_ip(req))


@router.put("/lines")
def put_line(b: LineIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    if b.ext not in {str(e["ext"]) for e in extensions(p)}:
        raise HTTPException(404, "This extension doesn't exist in the phone system.")
    _give(db, p, req, b.ext, b.username)
    db.commit()
    return {"ok": True}


class ManyIn(BaseModel):
    items: list[LineIn] = Field(min_length=1, max_length=200)


@router.post("/lines/accept")
def accept(b: ManyIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """Confirm suggestions the administrator has ticked. Only what is still suggested is accepted."""
    good = {(x["ext"], x["suggestion"]["username"]) for x in all_lines(p, db)["items"] if x["suggestion"]}
    n = 0
    for i in b.items:
        if (i.ext, i.username.lower()) in good:
            _give(db, p, req, i.ext, i.username)
            n += 1
    db.commit()
    return {"ok": True, "given": n}


# ------------------------------------------------------------------ a line for everybody, straight from AD
def _is_person(u: User) -> bool:
    return bool(u.enabled and u.in_ad and u.ou_path) and not u.username.lower().startswith(NOT_PEOPLE)


def plan(db: DB, exts: list) -> list[dict]:
    """Who still needs a line, and which number they get. A number AD already has for a person stays theirs."""
    from .daily import _login
    have = lines(db)
    used = set(have.values()) | {str(e["ext"]) for e in exts}
    in_ad = {}
    for e in exts:
        if (e.get("ad") or {}).get("how") == "phone number in AD":
            in_ad.setdefault(_login(e), str(e["ext"]))
    free = {str(e["ext"]) for e in exts} - set(have.values())
    out = []
    people = db.scalars(select(User).where(User.enabled.is_(True)).order_by(User.division, User.display_name, User.username).execution_options(all_divisions=True))
    for u in people:
        name = u.username.lower()
        if name in have or not _is_person(u):
            continue
        ext = in_ad.get(name, "")
        if ext not in free:
            n = FIRST.get((u.division or "").lower(), 1001)
            while str(n) in used:
                n += 1
            ext = str(n)
        free.discard(ext)
        used.add(ext)
        out.append({"ext": ext, "username": name, "name": u.display_name or u.username})
    return out


def ensure(actor=None) -> dict:
    """Create the missing lines (new colleagues get theirs within the hour) and switch off the lines of accounts that were switched off."""
    p = actor or SimpleNamespace(username="system")
    if not _busy.acquire(blocking=False):
        return {"made": 0, "failed": [], "running": True}
    made, failed, off = 0, [], 0
    try:
        with session_scope() as db:
            todo = plan(db, extensions(p))
        for i in range(0, len(todo), 10):
            part = todo[i:i + 10]
            r = {x["ext"]: x for x in lockout._eng("POST", "pbx", "_lines", p, {"items": [{"ext": x["ext"], "name": x["name"]} for x in part]})["items"]}
            with session_scope() as db:
                for x in part:
                    if r.get(x["ext"], {}).get("ok"):
                        db.add(PhoneLine(ext=x["ext"], username=x["username"], set_by=p.username))
                        audit(db, p.username, "phone.line", x["ext"], {"to": x["username"]})
                        made += 1
                    else:
                        failed.append({"ext": x["ext"], "error": r.get(x["ext"], {}).get("error", "no answer")})
        with session_scope() as db:
            for ln, u in db.execute(select(PhoneLine, User).join(User, func.lower(User.username) == PhoneLine.username).where(User.enabled.is_(False)).execution_options(all_divisions=True)).all():
                if lockout.active(db, ln.username):                     # an emergency lockout keeps its own record and undoes it itself
                    continue
                lockout._eng("POST", "pbx", "ext_update", p, {"ext": ln.ext, "out_of_service": True})
                audit(db, p.username, "phone.line_removed", ln.ext, {"from": ln.username, "why": "account switched off"})
                db.delete(ln)
                off += 1
        live._cache.pop(("pbx-ext",), None)
    finally:
        _busy.release()
    return {"made": made, "failed": failed, "off": off}


def loop():
    time.sleep(300)
    while True:
        try:
            r = ensure()
            if r["made"] or r["failed"]:
                log.warning("phone lines: %s made, %s failed", r["made"], len(r["failed"]))
        except Exception as x:                      # the PBX or the engine is away: next hour again
            log.warning("phone lines: %s", type(x).__name__)
        time.sleep(3600)


@router.post("/lines/create")
def create(p=Depends(_admin)):
    try:
        return ensure(p)
    except RuntimeError as x:
        raise HTTPException(502, f"The phone system: {x}")


@router.post("/lines/ad")
def write_ad(req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """Put everybody's number into AD (field "IP phone"), with the administrator's own unlocked sign-in. Only that field, only where it differs."""
    from .consoles import _unlocked_pw
    pw = _unlocked_pw(req)
    if not pw:
        raise HTTPException(423, "locked")
    try:
        exts = {str(e["ext"]): (e.get("ad") or {}) for e in extensions(p)}
        done, failed = 0, []
        for ext, u in db.execute(select(PhoneLine.ext, User).join(User, func.lower(User.username) == PhoneLine.username).where(User.enabled.is_(True))).all():
            a = exts.get(ext, {})
            if not u.dn or (a.get("how") == "phone number in AD" and str(a.get("login", "")).lower() == u.username.lower()):
                continue
            try:
                lockout._eng("POST", "ad", "user/update", p, {"dn": u.dn, "attrs": {"ipPhone": ext}}, pw=pw)
                done += 1
            except RuntimeError as x:
                failed.append({"ext": ext, "error": str(x)[:160]})
    except RuntimeError as x:
        raise HTTPException(502, str(x))
    audit(db, p.username, "phone.ad_numbers", str(done), {"failed": len(failed)}, client_ip(req))
    db.commit()
    live._cache.pop(("pbx-ext",), None)
    return {"done": done, "failed": failed}
