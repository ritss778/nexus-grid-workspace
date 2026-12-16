"""Leaving requests — the mirror of the shared onboarding link.

* HR/IT make a reusable link (Leaving -> "Sharable link"). Anyone with it (a manager, a director) fills in a short form: who is leaving, last day,
  reason, who takes over, what equipment they hold. Nothing is switched off: every submission becomes a REQUEST that HR/IT review and turn into a
  normal leaving process (with the checklist, preview and schedule).
* Administrators can also "Switch off now" for someone a senior person asked them to remove: no form, no second review; who asked and why is kept.
* When a leaving process is scheduled (or started directly) the follow-up task pack is created (hand-over, exit interview, equipment, mailbox, settlement).
The public page lives at /portal/join/<token> (the same public path as the onboarding form, which Cloudflare Access already lets through)."""
import functools, hmac, json, os, re, secrets, time, urllib.request
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config, lifecycle
from .auth import audit, client_ip, current
from .db import SessionLocal, get_db
from .models import OffboardCase, Setting, User
from .personal import notify

router = APIRouter(prefix="/api/offboarding")
HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = "https://home.example.com/portal/join/"
KEY_LINKS, KEY_REQ = "leave_links", "leave_requests"
_hits: dict = {}
_TK = secrets.token_bytes(16)
RETAIN_DAYS = 180                      # a finished request keeps only the name and dates; contact details and notes are wiped after this long


def _stamp() -> str:
    t = str(int(time.time()))
    return t + "." + hmac.new(_TK, t.encode(), "sha256").hexdigest()[:24]


def _stamp_ok(v) -> bool:
    try:
        t, sig = str(v).split(".", 1)
        return hmac.compare_digest(sig, hmac.new(_TK, t.encode(), "sha256").hexdigest()[:24]) and 4 <= time.time() - int(t) <= 6 * 3600
    except Exception:
        return False


def purge_old(db) -> int:
    """Called from the daily lifecycle tick: wipe contact details of old requests."""
    reqs = _kv(db, KEY_REQ); n = 0; now = time.time()
    for r in reqs.values():
        if now - r.get("created", now) > RETAIN_DAYS * 86400 and not r.get("purged"):
            for k in ("by_contact", "notes", "equipment", "takeover", "ip", "match"):
                r[k] = "" if k != "match" else []
            r["purged"] = int(now); n += 1
    if n:
        _kv_put(db, KEY_REQ, reqs)
    return n


def _kv(db: DB, key: str, lock: bool = False) -> dict:
    q = select(Setting).where(Setting.key == key)
    if lock:
        q = q.with_for_update()
    row = db.scalar(q)
    return dict(row.value or {}) if row else {}


def _kv_put(db: DB, key: str, val: dict):
    row = db.get(Setting, key)
    if row:
        row.value = val
    else:
        db.add(Setting(key=key, value=val))
    db.flush()


def _clean(v, n):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", str(v or "")).strip()[:n]


@functools.lru_cache(maxsize=1)
def _page() -> str:
    """The public leave form, read once (it ships with the code)."""
    with open(os.path.join(HERE, "leave.html"), encoding="utf-8") as f:
        return f.read()


def _link_ok(l: dict) -> bool:
    return bool(l) and l.get("active") and l["expires"] > time.time() and l.get("uses", 0) < l.get("max", 50)


def _link_view(l: dict) -> dict:
    return {"id": l["id"], "label": l.get("label", ""), "created": l["created"], "by": l["by"], "expires": l["expires"], "max": l.get("max", 50), "uses": l.get("uses", 0),
            "active": _link_ok(l), "disabled": not l.get("active"), "link": PUBLIC + l["token"]}


# ------------------------------------------------------------------ public side
async def public(rest: str, req: Request):
    """Called first by the /portal/join/... route. Returns a response when the token is a leaving-request link, otherwise None."""
    m = re.match(r"^([A-Za-z0-9_-]{20,64})(/api)?/?$", rest)
    if not m:
        return None
    token, api = m.group(1), bool(m.group(2))
    db = SessionLocal()
    try:
        links = _kv(db, KEY_LINKS, lock=(req.method == "POST"))
        l = next((x for x in links.values() if hmac.compare_digest(x.get("token", ""), token)), None)
        if l is None:
            return None
        hdr = {"Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
               "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "X-Robots-Tag": "noindex"}
        if not api:
            return HTMLResponse(_page(), status_code=200 if _link_ok(l) else 404, headers=hdr)
        if not _link_ok(l):
            return JSONResponse({"error": "This link isn't valid any more. Ask HR for a new one."}, status_code=404)
        if req.method == "GET":
            return JSONResponse({"label": l.get("label", ""), "by_name": l.get("by_name", ""), "expires": l["expires"], "reasons": lifecycle.REASONS, "t": _stamp()})
        ip, now = client_ip(req), time.time()
        h = [t for t in _hits.get(ip, []) if now - t < 3600]
        if len(h) >= 5:
            return JSONResponse({"error": "Too many requests from this address. Try again later."}, status_code=429)
        try:
            raw = await req.body()
            assert len(raw) <= 9000
            b = json.loads(raw or b"{}")
        except Exception:
            return JSONResponse({"error": "Bad request."}, status_code=400)
        if b.get("website"):                                                     # hidden field: only bots fill it
            return JSONResponse({"ok": True})
        if not _stamp_ok(b.get("t")):
            return JSONResponse({"error": "Please wait a few seconds and press Send again (or reload the page)."}, status_code=400)
        person, by_name, by_contact = _clean(b.get("person"), 120), _clean(b.get("by_name"), 100), _clean(b.get("by_contact"), 120)
        last = _clean(b.get("last_day"), 10)
        if len(person) < 2 or len(by_name) < 2 or not by_contact:
            return JSONResponse({"error": "Please fill in who is leaving, your name and how HR can reach you."}, status_code=400)
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", last):
            return JSONResponse({"error": "Please choose the last working day."}, status_code=400)
        try:
            ld = date.fromisoformat(last)
        except ValueError:
            return JSONResponse({"error": "That date doesn't look right."}, status_code=400)
        if ld < date.today() - timedelta(days=30) or ld > date.today() + timedelta(days=400):
            return JSONResponse({"error": "That last day is too far away. Check the date."}, status_code=400)
        reason = b.get("reason") if b.get("reason") in lifecycle.REASONS else "resignation"
        q = person.lower()
        cands = []
        for u in db.scalars(select(User).where(User.enabled)):
            if q == u.username.lower() or q in (u.display_name or "").lower() or (u.display_name or "").lower() in q:
                cands.append({"username": u.username, "name": u.display_name, "department": u.department.name if u.department else ""})
            if len(cands) >= 4:
                break
        rid = secrets.token_hex(6)
        reqs = _kv(db, KEY_REQ, lock=True)
        reqs[rid] = {"id": rid, "created": int(now), "link": l["id"], "label": l.get("label", ""), "person": person, "last_day": last, "reason": reason, "takeover": _clean(b.get("takeover"), 120),
                     "equipment": _clean(b.get("equipment"), 500), "notes": _clean(b.get("notes"), 1000), "by_name": by_name, "by_contact": by_contact, "match": cands, "status": "new", "ip": ip}
        _kv_put(db, KEY_REQ, reqs)
        links[l["id"]]["uses"] = links[l["id"]].get("uses", 0) + 1
        _kv_put(db, KEY_LINKS, links)
        _hits[ip] = h + [now]
        notify(db, lifecycle._people_to_tell(db), "info", f"Leaving request: {person}", f"Last day {last}, asked by {by_name}. Open Leaving to review it.", "/offboarding")
        audit(db, "-", "offboard.request", person, {"link": l["id"], "by": by_name})
        db.commit()
        return JSONResponse({"ok": True})
    finally:
        db.close()


# ------------------------------------------------------------------ HR / IT side
@router.get("/requests")
def requests_list(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lifecycle._need(p)
    rq = sorted(_kv(db, KEY_REQ).values(), key=lambda r: -r["created"])[:100]
    return {"requests": rq, "links": sorted((_link_view(l) for l in _kv(db, KEY_LINKS).values()), key=lambda l: -l["created"]), "admin": bool(p.superadmin)}


class LinkIn(BaseModel):
    label: str = Field("", max_length=80)
    days: int = 30
    max: int = 50


@router.post("/links")
def link_new(b: LinkIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lifecycle._need(p)
    lid = secrets.token_hex(5)
    l = {"id": lid, "token": secrets.token_urlsafe(32), "label": _clean(b.label, 80) or "Leaving request link", "created": int(time.time()), "by": p.username, "by_name": p.name or p.username,
         "expires": int(time.time()) + max(1, min(180, b.days)) * 86400, "max": max(1, min(500, b.max)), "uses": 0, "active": True}
    links = _kv(db, KEY_LINKS); links[lid] = l; _kv_put(db, KEY_LINKS, links)
    audit(db, p.username, "offboard.link_new", lid, {"label": l["label"]})
    db.commit()
    return _link_view(l)


@router.post("/links/{lid}/toggle")
def link_toggle(lid: str, b: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lifecycle._need(p)
    links = _kv(db, KEY_LINKS)
    if lid not in links:
        raise HTTPException(404, "Link not found.")
    links[lid]["active"] = bool(b.get("on")); _kv_put(db, KEY_LINKS, links); db.commit()
    return {"ok": True}


@router.delete("/links/{lid}")
def link_delete(lid: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lifecycle._need(p)
    links = _kv(db, KEY_LINKS)
    if links.pop(lid, None) is None:
        raise HTTPException(404, "Link not found.")
    _kv_put(db, KEY_LINKS, links)
    audit(db, p.username, "offboard.link_delete", lid)
    db.commit()
    return {"ok": True}


@router.post("/requests/{rid}/status")
def request_status(rid: str, b: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lifecycle._need(p)
    reqs = _kv(db, KEY_REQ)
    if rid not in reqs:
        raise HTTPException(404, "Request not found.")
    st = b.get("status")
    if st not in ("new", "dismissed", "converted"):
        raise HTTPException(422, "Unknown status.")
    reqs[rid]["status"] = st
    if b.get("case_id"):
        reqs[rid]["case_id"] = int(b["case_id"])
    reqs[rid]["handled_by"] = p.username
    _kv_put(db, KEY_REQ, reqs)
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ switch off now (administrators)
class DirectIn(BaseModel):
    username: str = Field(..., max_length=128)
    requested_by: str = Field(..., max_length=100)
    reason: str = "resignation"
    reason_text: str = Field("", max_length=300)
    manager: str = Field("", max_length=128)
    confirm: str = ""


@router.post("/direct")
def direct(b: DirectIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """An administrator switches a person off at once, at the request of someone senior. No form, no second review; the request is recorded."""
    if not p.superadmin:
        raise HTTPException(403, "Only IT administrators can do this without a review.")
    if len(b.requested_by.strip()) < 2:
        raise HTTPException(422, "Say who asked for this (it is kept in the record).")
    if b.reason not in lifecycle.REASONS:
        raise HTTPException(422, "Unknown reason.")
    if b.confirm.strip().lower() != b.username.strip().lower():
        raise HTTPException(422, f"Type {b.username.strip().lower()} to confirm.")
    u = lifecycle._validate_person(db, p, b.username)
    note = f"Switched off directly by {p.name or p.username} at the request of {b.requested_by.strip()}" + (f" — {b.reason_text.strip()}" if b.reason_text.strip() else "") + "."
    c = OffboardCase(username=u.username, name=u.display_name, division=u.division or "", department=u.department.name if u.department else "", title=u.title or "", email=u.email or "",
                     manager=b.manager.lower(), reason=b.reason, last_day=date.today(), disable_now=True, notes=note, requested_by=p.username,
                     checklist=[{"t": t[:200], "done": False} for t in lifecycle.DEFAULT_CHECKLIST], status="draft")
    db.add(c); db.flush()
    audit(db, p.username, "offboard.direct", u.username, {"requested_by": b.requested_by.strip(), "reason": b.reason, "note": b.reason_text.strip()[:200]})
    lifecycle.start_case(db, c, p.username, p.name)
    db.commit()
    task_pack(c, p.username, p.name)
    return lifecycle._case_view(db, c)


# ------------------------------------------------------------------ follow-up task pack
def _task(to: str, title: str, body: str, due: str, by: str, by_name: str):
    req = urllib.request.Request("http://127.0.0.1:8098/tickets/api/task", data=json.dumps({"to": to, "title": title, "body": body, "due": due}).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-GA-Tix": "1", "X-Dash-User": by, "X-Dash-Name": by_name, "X-Dash-Role": ""})
    urllib.request.urlopen(req, timeout=20).read()


def task_pack(c: OffboardCase, by: str, by_name: str) -> int:
    """Dated tasks for the people who each own a part of a departure. Best effort: a failure never blocks the leaving process."""
    if (c.checklist or [{}])[0].get("tasks_made"):
        return 0
    last = c.last_day or date.today()
    sh = lambda n: (last + timedelta(days=n)).isoformat()
    it = S.roles.get("it_assignee") or (sorted(config.SUPERADMINS)[0] if config.SUPERADMINS else by)
    pack = []
    if c.manager:
        pack.append((c.manager, f"Hand-over from {c.name}", "Collect work files, passwords, open items and key contacts before the last day.", sh(-2)))
    pack += [(by, f"Exit interview with {c.name}", "Hold the exit interview and note anything the company should learn.", sh(-3)),
             (it, f"Collect and wipe {c.name}'s equipment", "Laptop, phone, accessories, ID and door card. Update Snipe-IT; remove devices from Fleet / MeshCentral.", sh(0)),
             (it, f"Mailbox and licences for {c.name}", "Convert the mailbox to shared or remove it after the hand-over period; free the Microsoft 365 licence.", sh(1)),
             (by, f"Final settlement and experience letter for {c.name}", "Prepare the final settlement, leave encashment and the experience letter.", sh(1))]
    made = 0
    for to, title, body, due in pack:
        try:
            _task(to, title, body, due, by, by_name); made += 1
        except Exception:
            pass
    if made and c.checklist:
        c.checklist = [{**c.checklist[0], "tasks_made": True}] + list(c.checklist[1:])
    return made
