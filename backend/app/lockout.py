"""Emergency lockout — the owner blocks one person everywhere in one step, and can undo it (22 Dec 2026).

Superadmin only. It is not the leaver process: no password is changed, no group removed, nothing deleted, so undo gives back exactly
what was there. Order: (1) the AD account is disabled with the owner's own AD rights (consoles must be unlocked, which means the
password was typed), (2) dashboard sessions end and phone alerts stop, (3) single sign-on closes and its sessions end, (4) chat is locked,
(5) the chosen PCs and phones go to their lock screen, (6) the lifecycle runner does the vault, Microsoft 365, tickets and the chosen
VPN devices within a minute and writes down what it really switched off. Servers are never offered or touched.
While a lockout is active, the dashboard refuses the person whatever AD says (auth._start_session), and lifecycle.detect() does not treat
the disabled account as a leaver."""
import base64
import logging
import re
import unicodedata
import urllib.parse
from datetime import datetime

import httpx
from anyio import from_thread
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, DateTime, String, Text, delete as sa_delete, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, config
from .auth import audit, client_ip, current
from .db import Base, get_db, session_scope
from .models import LifecycleJob, Session, User, now
from .personal import notify

log = logging.getLogger("nexus.lockout")
router = APIRouter(prefix="/api/lockout")
_http = httpx.Client(timeout=40)
SERVICE = re.compile(r"^(svc[-_.]|snipeit|krbtgt$|guest$|administrator$|admin$)|_ldap$", re.I)
BY_HAND = [
    "ERP servers: people sign in there with separate Windows accounts, which this does not block. Disable the person's account on the ERP server itself.",
    "Computers with a local Windows account still open with their own password, and a phone still opens with its PIN. Take them back.",
    "Apps already open in their browser can keep working until that app signs them out, up to 24 hours.",
    "Collect the phone, SIM card, laptop and access card.",
]


class Lockout(Base):
    __tablename__ = "lockouts"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(256), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="active", index=True)      # active / undone
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    steps: Mapped[list] = mapped_column(JSON, default=list)
    off: Mapped[dict] = mapped_column(JSON, default=dict)                              # what was really switched off, for undo
    job_id: Mapped[int | None] = mapped_column(nullable=True)
    undone_by: Mapped[str] = mapped_column(String(128), default="")
    undone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    undo_steps: Mapped[list] = mapped_column(JSON, default=list)
    undo_job_id: Mapped[int | None] = mapped_column(nullable=True)


def active(db: DB, username: str) -> Lockout | None:
    return db.scalar(select(Lockout).where(func.lower(Lockout.username) == username.lower(), Lockout.status == "active"))


def _owner(p: authz.Principal = Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Only the owner can lock a person out.")
    return p


def _eng(method, area, route, p, body=None, pw=None, params=None):
    h = {"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username, "X-Nexus-IP": "127.0.0.1", "Content-Type": "application/json"}
    if pw:
        h["X-Nexus-Pw"] = base64.b64encode(pw.encode()).decode()
    r = _http.request(method, f"http://127.0.0.1:8201/{area}/{route}", params=params, json=body, headers=h)
    try:
        d = r.json()
    except ValueError:
        d = {}
    if r.status_code >= 400:
        raise RuntimeError(str(d.get("error") or f"HTTP {r.status_code}")[:200])
    return d


def _person(db, username):
    u = db.scalar(select(User).where(func.lower(User.username) == username.strip().lower()))
    if not u:
        raise HTTPException(404, "No such person.")
    return u


def _refusal(u, p) -> str:
    if u.username.lower() == p.username.lower():
        return "You can't lock yourself out."
    if u.username.lower() in {x.lower() for x in config.SUPERADMINS}:
        return "An owner account can't be locked out here."
    if SERVICE.search(u.username):
        return "This is a service account. Blocking it would stop systems, not a person."
    return ""


def _norm(s):
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", str(s or "")).lower())        # é = e


def _vpn(u, p):
    """All VPN devices; the ones that seem to be this person's are marked. The owner chooses."""
    d = _eng("GET", "vpn", "nodes", p)
    full, sam = _norm(u.display_name), _norm(u.username)
    out = []
    for n in d.get("nodes") if isinstance(d, dict) else d:
        if n.get("expired") or n.get("kind") in ("router", "server") or n.get("tags") or n.get("routes_approved"):
            continue                                                                   # network equipment and servers are not a person's device
        hay = _norm(n.get("name"))
        mine = _norm(str(n.get("user")).split("@")[0]) == sam or (len(full) >= 6 and full in hay) or (len(sam) >= 4 and hay.startswith(sam))
        out.append({"id": str(n["id"]), "name": n.get("name"), "kind": n.get("kind"), "online": bool(n.get("online")), "suggested": mine})
    return sorted(out, key=lambda x: (not x["suggested"], str(x["name"]).lower()))


def _machines(u, p):
    """PCs this person signs in to and phones in NEXUS-GRID-MDM. Never a server."""
    from . import devices as D, launcher_track
    d, errs = D._load()
    by_dev = D._index(d)[1]
    full, sam, out = _norm(u.display_name), u.username.lower(), []
    for w in d["win"]:
        f, m = w.get("fleet") or {}, w.get("mesh") or {}
        seen = {str(x).split("\\")[-1].lower() for x in m.get("users") or []}
        a = by_dev.get(("windows", str(w["key"]))) or {}
        os_ = f"{f.get('os') or ''} {m.get('os') or ''}".lower()
        if not m.get("id") or "server" in os_ or not os_.strip() or len(seen) > 3:
            continue
        if sam in seen or str(a.get("assigned_user") or "").lower() == sam:
            out.append({"id": f"w:{m['id']}", "name": w.get("name"), "kind": "pc", "online": bool(w.get("online")), "suggested": True})
    with session_scope() as db:
        for k, v in launcher_track._devices(db).items():
            label = v.get("label") or k
            out.append({"id": f"a:{k}", "name": label, "kind": "phone", "online": launcher_track.link_online(k), "suggested": str(v.get("username") or "").lower() == sam or (len(full) >= 6 and full in _norm(label))})
    if "win" in errs:
        raise RuntimeError(errs["win"])
    return sorted(out, key=lambda x: (not x["suggested"], str(x["name"]).lower()))


def _equipment(username):
    from . import assets as A
    return [{"tag": a["tag"], "name": a["name"] or a["model"], "category": a["category"], "serial": a["serial"]}
            for a in A._rows("hardware") if str(a.get("assigned_user") or "").lower() == username.lower()]


def _soft(fn, empty):
    try:
        return fn(), ""
    except Exception as e:
        return empty, str(getattr(e, "detail", e))[:160]


def _view(db, x: Lockout):
    jobs = {j.id: j for j in db.scalars(select(LifecycleJob).where(LifecycleJob.id.in_([i for i in (x.job_id, x.undo_job_id) if i] or [0])))}

    def state(jid):
        j = jobs.get(jid)
        return {"status": j.status, "steps": j.steps or []} if j else None
    return {"id": x.id, "username": x.username, "name": x.name, "reason": x.reason, "status": x.status, "by": x.by, "at": x.at.isoformat(), "steps": x.steps or [],
            "other": state(x.job_id), "undone_by": x.undone_by, "undone_at": x.undone_at.isoformat() if x.undone_at else None, "undo_steps": x.undo_steps or [],
            "undo_other": state(x.undo_job_id), "devices": (x.off or {}).get("devices") or {"status": "", "steps": []}, "by_hand": BY_HAND}


@router.get("")
def listing(p=Depends(_owner), db: DB = Depends(get_db)):
    return {"items": [_view(db, x) for x in db.scalars(select(Lockout).order_by(Lockout.status, Lockout.id.desc()).limit(50))]}


@router.get("/preview/{username}")
def preview(username: str, p=Depends(_owner), db: DB = Depends(get_db)):
    """What would happen. Changes nothing."""
    u = _person(db, username)
    vpn, vpn_err = _soft(lambda: _vpn(u, p), [])
    mach, mach_err = _soft(lambda: _machines(u, p), [])
    eq, eq_err = _soft(lambda: _equipment(u.username), [])
    x = active(db, u.username)
    n = db.scalar(select(func.count()).select_from(Session).where(Session.user_id == u.id)) or 0
    return {"username": u.username, "name": u.display_name or u.username, "title": u.title, "division": u.division, "department": u.department.name if u.department else "",
            "enabled": u.enabled, "refusal": _refusal(u, p), "active": x.id if x else None,
            "is_admin": authz.principal(db, u).role == "admin",
            "will": ["Windows and AD account: disabled", f"Dashboard: signed out ({n} open session{'s' if n != 1 else ''}), phone alerts stopped", "Single sign-on: closed, all sessions ended",
                     "Chat: locked", "Phone line: switched off", "Vault, Microsoft 365 and tickets: blocked within a minute", "Their network folder moves to the leavers' area, and comes back after an undo",
                     "Nothing is deleted. The password and groups stay as they are."],
            "vpn": vpn, "machines": mach, "equipment": eq, "problems": [e for e in (vpn_err and f"VPN list: {vpn_err}", mach_err and f"Computers and phones: {mach_err}", eq_err and f"Equipment list: {eq_err}") if e], "by_hand": BY_HAND}


class LockIn(BaseModel):
    username: str = Field(max_length=128)
    confirm: str = Field(max_length=256)
    reason: str = Field(min_length=3, max_length=500)
    vpn: list[str] = Field(default_factory=list, max_length=20)
    machines: list[str] = Field(default_factory=list, max_length=20)


def _ad(u, on, p, pw):
    if not u.dn:
        raise RuntimeError("The account's place in AD isn't known.")
    _eng("POST", "ad", "user/enable", p, {"dn": u.dn, "enabled": on}, pw=pw)
    return "enabled" if on else "disabled"


def _sso(u, on, p):
    x = next((a for a in _eng("GET", "authentik", "overview", p).get("users", []) if str(a.get("username", "")).lower() == u.username.lower()), None)
    if not x:
        return "no single sign-on account"
    _eng("POST", "authentik", "set_active", p, {"id": x["id"], "active": on})
    if on:
        return "can sign in again"
    _eng("POST", "authentik", "sign_out", p, {"id": x["id"]})
    return "closed, sessions ended"


def _chat(u, on):
    """Synapse can lock an account: every session stops at once, rooms and messages stay."""
    from . import chat
    path = "/_synapse/admin/v2/users/" + urllib.parse.quote(chat.mxid(u.username))
    try:
        cur = chat.mx("GET", path)
    except RuntimeError as e:
        if str(e).startswith("404"):
            return "no chat account"
        raise
    if cur.get("deactivated"):
        return "chat account is closed already"
    if bool(cur.get("locked")) == (not on):
        return "already open" if on else "already locked"
    chat.mx("PUT", path, json={"locked": not on})
    return "open again" if on else "locked"


def _line(db, u, p, on):
    """The phone extension is taken out of service: no calls in or out, also not in Grandstream Wave."""
    from . import phone
    ext = phone.line_of(db, u.username)
    if not ext:
        return "no phone line"
    _eng("POST", "pbx", "ext_update", p, {"ext": ext, "out_of_service": not on})
    return f"extension {ext} {'works again' if on else 'switched off'}"


def _lock_machines(lid: int, chosen: list, p: authz.Principal):
    """After the answer went out: a sleeping phone may take half a minute."""
    from . import launcher_link
    steps = []
    for m in chosen:
        kind, key = m["id"].split(":", 1)
        if kind == "w":
            with session_scope() as db:
                sam = re.sub(r"[^A-Za-z0-9._-]", "", db.get(Lockout, lid).username)
            ps = ("$n=0; quser 2>$null | Select-Object -Skip 1 | ForEach-Object { $c=($_.Trim().TrimStart('>') -split '\\s+'); "
                  f"if ($c[0] -eq '{sam}') {{ $i=$c | Where-Object {{ $_ -match '^\\d+$' }} | Select-Object -First 1; tsdiscon $i; $n++ }} }}; \"locked $n\"")

            def pc():
                r = next(iter(_eng("POST", "mdm", "mesh/run", p, {"nodeids": [key], "cmds": ps, "shell": "powershell"})["results"].values()), {})
                if r.get("error"):
                    raise RuntimeError("the PC did not answer; it is probably switched off")
                return "lock screen shown" if re.search(r"locked [1-9]", str(r.get("output"))) else "nobody with this account is signed in there now"
            _step(steps, m["name"], pc)
        else:
            _step(steps, m["name"], lambda: from_thread.run(launcher_link.command, key, launcher_link.Cmd(op="lock"), p).get("message") or "screen locked")
    with session_scope() as db:
        x = db.scalar(select(Lockout).where(Lockout.id == lid).with_for_update())
        x.off = {**(x.off or {}), "devices": {"status": "done", "steps": steps}}
        audit(db, p.username, "lockout.devices", x.username, {"id": lid, "steps": steps})


def _step(steps, name, fn):
    try:
        steps.append({"name": name, "ok": True, "detail": str(fn())})
        return True
    except Exception as e:
        steps.append({"name": name, "ok": False, "detail": str(getattr(e, "detail", e))[:200]})
        return False


def _password(req):
    from . import consoles
    pw = consoles._unlocked_pw(req)
    if not pw:
        raise HTTPException(423, "locked")
    return pw


def _block(db, x, u, p, pw, vpn):
    """The blocking itself. Safe to repeat: what an earlier try switched off stays on record for the undo."""
    steps, off = [], dict(x.off or {})
    mine = bool(off.get("was_on"))                          # it was open before, so an undo opens it again
    if _step(steps, "Windows and AD account", lambda: _ad(u, False, p, pw)):
        off["ad"] = mine

    def sessions():
        rows = db.scalars(select(Session).where(Session.user_id == u.id)).all()
        for s in rows:
            db.delete(s)
        from .notifyhub import NotifyDevice
        db.execute(sa_delete(NotifyDevice).where(NotifyDevice.username == u.username.lower()))       # no more notifications on their browsers and phones
        u.enabled = False
        return f"signed out of {len(rows)} session(s)"

    def alerts():
        from . import push
        if not push._get(db, u.id)[1]:
            return "no phone alerts set up"
        push._ntfy("DELETE", "/v1/users", {"username": push._nuser(u.username)})
        push._put(db, u.id, None)
        off["push"] = True
        return "stopped"

    def sso():
        t = _sso(u, False, p)
        off["sso"] = off.get("sso") or (t.startswith("closed") and mine)
        return t

    def chat():
        t = _chat(u, False)
        off["chat"] = off.get("chat") or t == "locked"
        return t
    def line():
        t = _line(db, u, p, False)
        off["line"] = off.get("line") or t.endswith("switched off")
        return t
    for name, fn in (("Dashboard", sessions), ("Phone alerts", alerts), ("Single sign-on", sso), ("Chat", chat), ("Phone line", line)):
        _step(steps, name, fn)
    j = LifecycleJob(kind="lock", username=u.username, name=x.name, source="manual", payload={"vpn": vpn, "lockout": x.id, "email": u.email})
    db.add(j)
    db.flush()
    x.steps, x.off, x.job_id = steps, off, j.id
    return steps


@router.post("")
def lock(b: LockIn, req: Request, bg: BackgroundTasks, p=Depends(_owner), db: DB = Depends(get_db)):
    u = _person(db, b.username)
    why = _refusal(u, p)
    if why:
        raise HTTPException(403, why)
    if active(db, u.username):
        raise HTTPException(409, "This person is already locked out.")
    if _norm(b.confirm) != _norm(u.display_name or u.username):
        raise HTTPException(400, f"Type the name exactly: {u.display_name or u.username}")
    pw = _password(req)
    known = {n["id"] for n in _soft(lambda: _vpn(u, p), [])[0]}
    chosen = [m for m in (_soft(lambda: _machines(u, p), [])[0] if b.machines else []) if m["id"] in b.machines]
    x = Lockout(username=u.username, name=u.display_name or u.username, reason=b.reason.strip(), by=p.username,
                off={"was_on": bool(u.enabled), "machines": chosen, "devices": {"status": "working" if chosen else "", "steps": []}})
    db.add(x)
    db.commit()                      # recorded first: from here nothing lets the person back in, and the AD sync doesn't see a leaver
    steps = _block(db, x, u, p, pw, [i for i in b.vpn if i in known])
    bad = [s["name"] for s in steps if not s["ok"]]
    audit(db, p.username, "lockout.on", u.username, {"id": x.id, "reason": x.reason, "steps": steps, "vpn": b.vpn, "machines": [m["name"] for m in chosen]}, client_ip(req))
    notify(db, list(config.SUPERADMINS), "warning" if bad else "info", f"Locked out: {x.name}", ("Needs attention: " + ", ".join(bad) + ". " if bad else "") + "Open the report for what to do by hand.",
           f"/lockout?id={x.id}")
    db.commit()
    if chosen:
        bg.add_task(_lock_machines, x.id, chosen, p)
    return _view(db, x)


@router.post("/{lid}/retry")
def retry(lid: int, req: Request, bg: BackgroundTasks, p=Depends(_owner), db: DB = Depends(get_db)):
    """Something did not answer: do every step again."""
    x = db.scalar(select(Lockout).where(Lockout.id == lid).with_for_update())
    if not x or x.status != "active":
        raise HTTPException(404, "There is no active lockout with this number.")
    j = db.get(LifecycleJob, x.job_id) if x.job_id else None
    if j and j.status in ("queued", "running"):
        raise HTTPException(409, "The lockout is still finishing. Try again in a minute.")
    steps = _block(db, x, _person(db, x.username), p, _password(req), (j.payload or {}).get("vpn") or [] if j else [])
    chosen = (x.off or {}).get("machines") or []
    if chosen:
        x.off = {**x.off, "devices": {"status": "working", "steps": []}}
    audit(db, p.username, "lockout.retry", x.username, {"id": x.id, "steps": steps}, client_ip(req))
    db.commit()
    if chosen:
        bg.add_task(_lock_machines, x.id, chosen, p)
    return _view(db, x)


class UndoIn(BaseModel):
    confirm: str = Field(max_length=256)


@router.post("/{lid}/undo")
def undo(lid: int, b: UndoIn, req: Request, p=Depends(_owner), db: DB = Depends(get_db)):
    x = db.scalar(select(Lockout).where(Lockout.id == lid).with_for_update())
    if not x or x.status != "active":
        raise HTTPException(404, "There is no active lockout with this number.")
    if _norm(b.confirm) != _norm(x.name):
        raise HTTPException(400, f"Type the name exactly: {x.name}")
    j = db.get(LifecycleJob, x.job_id) if x.job_id else None
    if j and j.status in ("queued", "running"):
        raise HTTPException(409, "The lockout is still finishing. Try again in a minute.")
    u, pw, steps = _person(db, x.username), _password(req), []
    if (x.off or {}).get("ad"):
        if not _step(steps, "Windows and AD account", lambda: _ad(u, True, p, pw)):
            raise HTTPException(502, "AD did not accept the change, so nothing was undone: " + steps[0]["detail"])
    if (x.off or {}).get("was_on"):
        u.enabled = True
    if (x.off or {}).get("sso"):
        _step(steps, "Single sign-on", lambda: _sso(u, True, p))
    if (x.off or {}).get("chat"):
        _step(steps, "Chat", lambda: _chat(u, True))
    if (x.off or {}).get("line"):
        _step(steps, "Phone line", lambda: _line(db, u, p, True))
    if (x.off or {}).get("push"):
        steps.append({"name": "Phone alerts", "ok": True, "detail": "the person must scan the code in Settings again"})
    uj = LifecycleJob(kind="unlock", username=x.username, name=x.name, source="manual", payload={"off": x.off or {}, "since": int(x.at.timestamp()), "lockout": x.id})
    db.add(uj)
    db.flush()
    x.status, x.undone_by, x.undone_at, x.undo_steps, x.undo_job_id = "undone", p.username, now(), steps, uj.id
    audit(db, p.username, "lockout.undo", x.username, {"id": x.id, "steps": steps}, client_ip(req))
    db.commit()
    return _view(db, x)


@router.get("/{lid}")
def one(lid: int, p=Depends(_owner), db: DB = Depends(get_db)):
    x = db.get(Lockout, lid)
    if not x:
        raise HTTPException(404)
    return _view(db, x)


def job_done(db: DB, job: LifecycleJob):
    """The runner has finished the other systems (called from lifecycle.apply_result)."""
    x = db.scalar(select(Lockout).where(Lockout.id == int((job.payload or {}).get("lockout") or 0)).with_for_update().execution_options(populate_existing=True))
    if not x:
        return
    if job.kind == "lock":
        old, new = dict(x.off or {}), (job.extra or {}).get("off") or {}
        x.off = {**old, "vault": bool(old.get("vault") or new.get("vault")), "zammad": bool(old.get("zammad") or new.get("zammad")),
                 "m365": sorted(set(old.get("m365") or []) | set(new.get("m365") or []))}
    bad = [s["name"] for s in job.steps or [] if not s["ok"]]
    word = "Lockout" if job.kind == "lock" else "Undo of the lockout"
    if bad:
        notify(db, list(config.SUPERADMINS), "warning", f"{word}: {x.name} needs attention", "Not done: " + ", ".join(bad) + ".", f"/lockout?id={x.id}")
    audit(db, "runner", f"lockout.{job.kind}_finished", x.username, {"id": x.id, "steps": job.steps})
