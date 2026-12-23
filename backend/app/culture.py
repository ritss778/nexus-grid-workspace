"""Policies with read-acknowledgements, and the suggestion box."""
import base64, binascii, os, re
from datetime import datetime, timezone
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import authz, config, divs
from .auth import audit, current
from .db import get_db
from .models import Policy, PolicyAck, Suggestion, User
from .personal import notify

router = APIRouter(prefix="/api")
divs.guard(Suggestion, who=Suggestion.username)


def _poster(p):
    return authz.can(p, "feature:announce", "full")


def _now():
    return datetime.now(timezone.utc)


# ------------------------------------------------------------------ policies
class PolicyIn(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    category: str = Field("General", max_length=64)
    summary: str = Field("", max_length=400)
    body: str = Field("", max_length=20000)
    url: str = Field("", max_length=600)
    requires_ack: bool = True
    new_version: bool = False                     # on edit: the text changed in a way people must read again


def _url(u: str) -> str:
    u = u.strip()
    if not u:
        return ""
    if not urlparse(u).scheme:
        u = "https://" + u
    x = urlparse(u)
    if x.scheme not in ("http", "https") or not x.netloc:
        raise HTTPException(422, "Use a web address that starts with http:// or https://")
    return u


@router.get("/policies")
def policies(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    poster = _poster(p)
    rows = db.scalars(select(Policy).where(Policy.active.is_(True) if not poster else Policy.id > 0).order_by(Policy.category, Policy.title)).all()
    mine = {(a.policy_id, a.version) for a in db.scalars(select(PolicyAck).where(PolicyAck.username == p.username))}
    people = db.scalar(select(func.count()).select_from(User).where(User.enabled.is_(True))) if poster else 0
    counts = {}
    if poster and rows:
        for pid, v, n in db.execute(select(PolicyAck.policy_id, PolicyAck.version, func.count()).group_by(PolicyAck.policy_id, PolicyAck.version)).all():
            counts[(pid, v)] = n
    items = [{"id": r.id, "title": r.title, "category": r.category, "summary": r.summary, "body": r.body, "url": r.url, "version": r.version, "requires_ack": r.requires_ack, "active": r.active,
              "acked": (r.id, r.version) in mine, "updated": r.updated_at.isoformat(), "pdf": os.path.isfile(_pdf_path(r.id, r.version)), **({"acks": counts.get((r.id, r.version), 0)} if poster else {})} for r in rows]
    return {"poster": poster, "people": people, "items": items, "pending": sum(1 for i in items if i["active"] and i["requires_ack"] and not i["acked"])}


@router.post("/policies")
def create_policy(body: PolicyIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't publish policies.")
    r = Policy(title=body.title.strip(), category=body.category.strip() or "General", summary=body.summary, body=body.body, url=_url(body.url), requires_ack=body.requires_ack, created_by=p.username)
    db.add(r); db.flush()
    audit(db, p.username, "policy.create", r.title)
    if r.requires_ack:
        notify(db, [u for (u,) in db.execute(select(User.username).where(User.enabled.is_(True))).all()], "info", f"📄 New policy to read: {r.title}", "Open Policies and confirm you have read it.", "/policies")
    db.commit()
    return {"ok": True, "id": r.id}


@router.put("/policies/{pid}")
def edit_policy(pid: int, body: PolicyIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't edit policies.")
    r = db.get(Policy, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    r.title, r.category, r.summary, r.body, r.url, r.requires_ack = body.title.strip(), body.category.strip() or "General", body.summary, body.body, _url(body.url), body.requires_ack
    if body.new_version:
        r.version += 1
        audit(db, p.username, "policy.new_version", f"{r.title} v{r.version}")
        if r.requires_ack:
            notify(db, [u for (u,) in db.execute(select(User.username).where(User.enabled.is_(True))).all()], "info", f"📄 Policy updated: {r.title}", f"Version {r.version} — please read it again and confirm.", "/policies")
    db.commit()
    return {"ok": True, "version": r.version}


@router.post("/policies/{pid}/ack")
def ack(pid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(Policy, pid)
    if not r or not r.active:
        raise HTTPException(404, "Not found.")
    if not db.scalar(select(PolicyAck.id).where(PolicyAck.policy_id == pid, PolicyAck.username == p.username, PolicyAck.version == r.version)):
        db.add(PolicyAck(policy_id=pid, username=p.username, version=r.version)); db.commit()
    return {"ok": True}


@router.get("/policies/{pid}/pending")
def pending(pid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Who hasn't confirmed the current version yet (posters only)."""
    if not _poster(p):
        raise HTTPException(403, "Only people who publish policies can see this.")
    r = db.get(Policy, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    done = set(db.scalars(select(PolicyAck.username).where(PolicyAck.policy_id == pid, PolicyAck.version == r.version)).all())
    todo = [u for u in db.scalars(select(User).where(User.enabled.is_(True)).order_by(User.display_name)) if u.username not in done and not authz.SERVICE_ACCOUNT.search(u.username)]
    return {"count": len(todo), "people": [{"username": u.username, "name": u.display_name or u.username, "department": u.department.name if u.department else ""} for u in todo[:300]]}


@router.delete("/policies/{pid}")
def retire_policy(pid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't retire policies.")
    r = db.get(Policy, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    r.active = not r.active                       # retire / restore (nothing is deleted: the acknowledgements stay as a record)
    audit(db, p.username, "policy.retire" if not r.active else "policy.restore", r.title); db.commit()
    return {"ok": True, "active": r.active}


# ------------------------------------------------------------------ policy PDFs (Compliance & SOPs, 21 Dec 2026)
PDF_DIR = "/var/lib/nexus-app/policies"


def _pdf_path(pid: int, v: int) -> str:
    return os.path.join(PDF_DIR, str(int(pid)), f"v{int(v)}.pdf")


class PdfIn(BaseModel):
    data: str = Field(..., max_length=36_000_000)          # data:application/pdf;base64,… (≤ 25 MB file)


@router.post("/policies/{pid}/pdf")
def upload_pdf(pid: int, body: PdfIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't upload policy documents.")
    r = db.get(Policy, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    try:
        raw = base64.b64decode(body.data.split(",", 1)[-1], validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(422, "That file couldn't be read.")
    if not raw.startswith(b"%PDF-") or len(raw) > 25 * 1024 * 1024:
        raise HTTPException(422, "Upload a PDF of at most 25 MB.")
    path = _pdf_path(pid, r.version)
    os.makedirs(os.path.dirname(path), mode=0o750, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, path)
    audit(db, p.username, "policy.pdf", f"{r.title} v{r.version}", {"bytes": len(raw)})
    db.commit()
    return {"ok": True, "version": r.version}


@router.get("/policies/{pid}/pdf")
def get_pdf(pid: int, v: int | None = None, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(Policy, pid)
    if not r or (not r.active and not _poster(p)):
        raise HTTPException(404, "Not found.")
    path = _pdf_path(pid, v or r.version)
    if not os.path.isfile(path):
        raise HTTPException(404, "No PDF for this version.")
    name = re.sub(r"[^A-Za-z0-9 ._-]", "", r.title)[:80].strip() or "policy"
    return FileResponse(path, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name} v{v or r.version}.pdf"', "Cache-Control": "private, no-store"})


# ------------------------------------------------------------------ suggestion box
CATS = ("idea", "problem", "praise", "other")
STATUS = ("new", "seen", "planned", "done", "declined")


class SuggIn(BaseModel):
    text: str = Field(..., min_length=5, max_length=3000)
    category: str = "idea"
    anonymous: bool = False


@router.get("/suggestions")
def suggestions(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    poster = _poster(p)
    # (rows are limited to the reader's divisions by divs.guard)
    q = select(Suggestion).order_by(Suggestion.id.desc()).limit(200)
    if not poster:
        q = q.where(Suggestion.username == p.username)
    rows = db.scalars(q).all()
    return {"poster": poster, "cats": CATS, "statuses": STATUS, "items": [{"id": s.id, "text": s.text, "category": s.category, "status": s.status, "reply": s.reply, "at": s.created_at.isoformat(),
            **({"from": s.name or "Anonymous"} if poster else {})} for s in rows], "new": db.scalar(select(func.count()).select_from(Suggestion).where(Suggestion.status == "new")) if poster else 0}


@router.post("/suggestions")
def send_suggestion(body: SuggIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if body.category not in CATS:
        raise HTTPException(422, "Unknown category.")
    recent = db.scalar(select(func.count()).select_from(Suggestion).where(Suggestion.username == p.username, Suggestion.created_at > _now().replace(hour=0, minute=0, second=0))) or 0
    if not body.anonymous and recent >= 10:
        raise HTTPException(429, "That's plenty for today — try again tomorrow.")
    s = Suggestion(text=body.text.strip(), category=body.category, username="" if body.anonymous else p.username, name="" if body.anonymous else p.name)
    db.add(s)
    notify(db, sorted(config.SUPERADMINS), "info", "💬 New message in the suggestion box", body.text.strip()[:200], "/suggestions")
    db.commit()
    return {"ok": True}


@router.post("/suggestions/{sid}")
def update_suggestion(sid: int, body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "Only management can answer suggestions.")
    s = db.get(Suggestion, sid)
    if not s:
        raise HTTPException(404, "Not found.")
    if body.get("status") in STATUS:
        s.status = body["status"]
    if "reply" in body:
        s.reply = str(body["reply"])[:2000]
        if s.username and s.reply:
            notify(db, [s.username], "info", "💬 Management replied to your suggestion", s.reply[:300], "/suggestions")
    audit(db, p.username, "suggestion.update", str(sid), {"status": s.status}); db.commit()
    return {"ok": True}
