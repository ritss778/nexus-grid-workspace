"""Bug reports (20 Dec 2026): anyone signed in reports a bug / glitch / slowness / improvement idea with screenshots.
Superadmins get a notice, see every report on /bugs, set the status, and hand a report to Claude with "Copy for Claude"
(text with the server paths of the screenshots) or by saying "check bug #N" (CLI: /usr/local/sbin/nexus-bugs)."""
import base64
import os
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import JSON, DateTime, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, config
from .auth import audit, current
from .db import Base, get_db
from .personal import notify

router = APIRouter(prefix="/api")
DIR = "/var/lib/nexus-app/bugs"
KINDS = {"bug": "Bug", "glitch": "Visual glitch", "slow": "Slow / performance", "idea": "Improvement idea"}
STATUSES = ("new", "seen", "working", "fixed", "wontfix")
MAX_FILES, MAX_BYTES = 4, 3 * 1024 * 1024
now = lambda: datetime.now(timezone.utc)


class BugReport(Base):
    __tablename__ = "bug_reports"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    display: Mapped[str] = mapped_column(String(200), default="")
    kind: Mapped[str] = mapped_column(String(16), default="bug")
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    page: Mapped[str] = mapped_column(String(500), default="")
    env: Mapped[dict] = mapped_column(JSON, default=dict)
    files: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)
    note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Shot(BaseModel):
    name: str = Field("", max_length=120)
    data: str = Field(..., max_length=MAX_BYTES * 4 // 3 + 200)     # data:image/...;base64,...


class BugIn(BaseModel):
    kind: str = "bug"
    title: str = Field(..., min_length=3, max_length=200)
    body: str = Field("", max_length=8000)
    page: str = Field("", max_length=500)
    env: dict = Field(default_factory=dict)
    shots: list[Shot] = Field(default_factory=list)


class BugEdit(BaseModel):
    status: str | None = None
    note: str | None = Field(None, max_length=4000)


def _boss(p: authz.Principal):
    return p.superadmin


def _out(b: BugReport, full=False):
    d = {"id": b.id, "username": b.username, "display": b.display, "kind": b.kind, "kind_label": KINDS.get(b.kind, b.kind), "title": b.title,
         "body": b.body, "page": b.page, "status": b.status, "note": b.note, "shots": len(b.files or []),
         "created_at": b.created_at.isoformat() if b.created_at else None, "updated_at": b.updated_at.isoformat() if b.updated_at else None}
    if full:
        d["env"] = b.env or {}
        d["files"] = [f"/app/api/bugs/{b.id}/shot/{i}" for i in range(len(b.files or []))]
    return d


def handover(b: BugReport) -> str:
    """Plain text for Claude: everything about the report plus the server paths of the screenshots."""
    env = b.env or {}
    lines = [f"Bug report #{b.id} — {KINDS.get(b.kind, b.kind)} — status: {b.status}",
             f"Title: {b.title}", f"Reported by: {b.display or b.username} ({b.username}) on {b.created_at:%Y-%m-%d %H:%M} UTC",
             f"Page: {b.page or '-'}",
             f"Device: {env.get('ua', '-')}", f"Screen: {env.get('viewport', '-')} · theme: {env.get('theme', '-')} · build: {env.get('build', '-')}",
             "", "What happened:", b.body or "(no description)"]
    if b.files:
        lines += ["", "Screenshots on the dashboard server:"] + [f"  {os.path.join(DIR, str(b.id), f)}" for f in b.files]
    if b.note:
        lines += ["", "Owner note:", b.note]
    return "\n".join(lines)


@router.get("/bugs")
def list_bugs(mine: int = 0, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    q = select(BugReport).order_by(BugReport.id.desc()).limit(300)
    if mine or not _boss(p):
        q = q.where(BugReport.username == p.username.lower())
    rows = db.scalars(q).all()
    return {"items": [_out(b) for b in rows], "kinds": KINDS, "statuses": STATUSES, "admin": _boss(p)}


@router.get("/bugs/{bid}")
def get_bug(bid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    b = db.get(BugReport, bid)
    if not b or (b.username != p.username.lower() and not _boss(p)):
        raise HTTPException(404, "Not found.")
    d = _out(b, full=True)
    if _boss(p):
        d["handover"] = handover(b)
    return d


@router.get("/bugs/{bid}/shot/{n}")
def shot(bid: int, n: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    b = db.get(BugReport, bid)
    if not b or (b.username != p.username.lower() and not _boss(p)) or not (0 <= n < len(b.files or [])):
        raise HTTPException(404, "Not found.")
    path = os.path.join(DIR, str(b.id), b.files[n])
    if not os.path.isfile(path):
        raise HTTPException(404, "Screenshot missing.")
    return FileResponse(path, headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


DATA_RE = re.compile(r"^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$")
MAGIC = {"png": b"\x89PNG", "jpeg": b"\xff\xd8\xff", "webp": b"RIFF"}


@router.post("/bugs")
def create_bug(body: BugIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    kind = body.kind if body.kind in KINDS else "bug"
    if len(body.shots) > MAX_FILES:
        raise HTTPException(400, f"At most {MAX_FILES} screenshots.")
    blobs = []
    for s in body.shots:
        m = DATA_RE.match(s.data.strip())
        if not m:
            raise HTTPException(400, "Screenshots must be PNG, JPEG or WebP images.")
        raw = base64.b64decode(m.group(2))
        if len(raw) > MAX_BYTES or not raw.startswith(MAGIC[m.group(1)]):
            raise HTTPException(400, "A screenshot is too big or not a real image.")
        blobs.append(("jpg" if m.group(1) == "jpeg" else m.group(1), raw))
    env = {k: str(v)[:300] for k, v in (body.env or {}).items() if k in ("ua", "viewport", "theme", "build", "lang", "dpr", "online", "ref")}
    b = BugReport(username=p.username.lower(), display=(p.name or p.username)[:200], kind=kind, title=body.title.strip(),
                  body=body.body.strip(), page=body.page.strip()[:500], env=env, files=[])
    db.add(b)
    db.flush()
    if blobs:
        d = os.path.join(DIR, str(b.id))
        os.makedirs(d, mode=0o750, exist_ok=True)
        names = []
        for i, (ext, raw) in enumerate(blobs, 1):
            fn = f"{i}.{ext}"
            with open(os.path.join(d, fn), "wb") as f:
                f.write(raw)
            names.append(fn)
        b.files = names
    notify(db, sorted(config.SUPERADMINS), "bug", f"Bug report #{b.id}: {b.title[:120]}",
           f"{KINDS[kind]} from {b.display or b.username}" + (f" · {len(blobs)} screenshot(s)" if blobs else ""), f"/bugs?id={b.id}")
    audit(db, p.username, "bug.report", str(b.id))
    db.commit()
    return {"ok": True, "id": b.id}


@router.post("/bugs/{bid}")
def edit_bug(bid: int, body: BugEdit, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _boss(p):
        raise HTTPException(403, "Only superadmins change a report.")
    b = db.get(BugReport, bid)
    if not b:
        raise HTTPException(404, "Not found.")
    if body.status is not None:
        if body.status not in STATUSES:
            raise HTTPException(400, "Unknown status.")
        if body.status != b.status and body.status in ("fixed", "wontfix") and b.username != p.username.lower():
            notify(db, [b.username], "bug", f"Your bug report #{b.id} was marked {'fixed' if body.status == 'fixed' else 'won’t fix'}",
                   b.title[:200], f"/bugs?id={b.id}")
        b.status = body.status
    if body.note is not None:
        b.note = body.note.strip()
    audit(db, p.username, "bug.edit", f"{b.id}:{b.status}")
    db.commit()
    return _out(b, full=True)
