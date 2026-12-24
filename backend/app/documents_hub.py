"""Document archive for everyone — Paperless-ngx (text recognition and full-text search) behind the dashboard's own access rules.

Paperless knows nothing about our divisions, so nobody signs in to it and this module is the only door for staff. Every document
carries exactly ONE access label, a Paperless tag "acl:<division>:<all|managers>":
  * all       everyone in that division (acl:everyone:all = the whole group),
  * managers  that division's site admins, owners and HR, plus whoever uploaded it.
A document without a label, or with two, is visible to the dashboard admins only. The label is checked twice: Paperless is asked only
for allowed labels, and every document is checked again here before anything about it leaves. All calls go through the API gateway,
which holds the Paperless key and has no delete rule."""
import html
import re
import threading
import time
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, Integer, String, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column
from starlette.concurrency import run_in_threadpool

from . import authz, gw, hr, inventory, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/documents")
DIVISIONS = teams.LiveMap(lambda: {**inventory.DIVISIONS, "everyone": "Whole group"})
AUDIENCES = {"all": "Everyone in the division", "managers": "Managers only"}
TYPES = ["Policy", "SOP", "Certificate", "Contract", "Invoice", "Receipt", "Report", "HR document", "Other"]
MAX_FILE = 30 * 2**20
PER_DAY = 60
VIEW = re.compile(r"^(application/pdf|image/(png|jpeg|webp)|text/plain)$")
_cache: dict = {}
_lock = threading.Lock()


class HubUpload(Base):
    """Who sent what: gives people their own uploads back, and shows whether text recognition has finished."""
    __tablename__ = "hub_uploads"
    id: Mapped[int] = mapped_column(primary_key=True)
    task: Mapped[str] = mapped_column(String(64), default="")
    doc_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    division: Mapped[str] = mapped_column(String(24), default="")
    audience: Mapped[str] = mapped_column(String(16), default="managers")
    status: Mapped[str] = mapped_column(String(16), default="reading")          # reading / ready / failed
    error: Mapped[str] = mapped_column(String(300), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# ------------------------------------------------------------------ Paperless, through the gateway
def _pl(method, path, **kw):
    r = gw.call("paperless", method, path, **kw)
    if r.status_code == 404:
        raise HTTPException(404, "That document doesn't exist, or it isn't shared with you.")
    if r.status_code >= 400:
        raise HTTPException(502, "The document archive didn't accept that. Try again in a minute.")
    return r


def _named(path, want, body):
    """{name: id} for the entries we need, creating the missing ones once."""
    with _lock:
        hit = _cache.get(path)
        if hit and time.time() - hit[0] < 600 and set(want) <= set(hit[1]):
            return hit[1]
        have, page = {}, 1
        while True:
            d = _pl("GET", path, params={"page": page, "page_size": 200}).json()
            have.update({x["name"]: x["id"] for x in d.get("results", [])})
            if not d.get("next"):
                break
            page += 1
        for n in want:
            if n not in have:
                have[n] = _pl("POST", path, json={"name": n, "matching_algorithm": 0, **body}).json()["id"]      # 0: never set by guessing
        _cache[path] = (time.time(), have)
        return have


def labels() -> dict:
    """{(division, audience): tag id}"""
    want = {f"acl:{d}:{a}": (d, a) for d in DIVISIONS for a in AUDIENCES if (d, a) != ("everyone", "managers")}
    have = _named("/tags/", want, {"is_inbox_tag": False})
    return {v: have[k] for k, v in want.items()}


def types() -> dict:
    have = _named("/document_types/", TYPES, {})
    return {n: have[n] for n in TYPES}


# ------------------------------------------------------------------ who may see what
def managed(p) -> set | None:
    """Divisions whose managers-only documents this person sees and files. None = all (dashboard admins)."""
    if p.superadmin or p.role == "admin":
        return None
    out = set(inventory.divisions_of(p) or {"company"}) if p.role in ("siteadmin", "viewer") else set()
    h = hr.hr_scope(p)
    out |= {p.division or "company"} if h is None else h                    # HR and owners: their own division, never all of them
    return out & set(inventory.DIVISIONS)


def allowed(p) -> set | None:
    """The access labels this person may read. None = everything."""
    m = managed(p)
    if m is None:
        return None
    member = set(inventory.divisions_of(p) or {"company"}) | m
    return {(d, "all") for d in member | {"everyone"}} | {(d, "managers") for d in m}


def _label(d, by_id):
    hits = [by_id[t] for t in d.get("tags") or [] if t in by_id]
    return hits[0] if len(hits) == 1 else None


def _mine(p, db) -> set:
    return set(db.scalars(select(HubUpload.doc_id).where(func.lower(HubUpload.username) == p.username.lower(), HubUpload.doc_id.is_not(None))))


def _sees(p, lab, ok, own) -> bool:
    """own: this person uploaded it. That counts only while it is still filed in their division."""
    if ok is None:
        return True
    return lab is not None and (lab in ok or (own and (lab[0], "all") in ok))


def _staff(p: authz.Principal = Depends(current)):
    if p.role == "none" and not p.superadmin:
        raise HTTPException(403, "Documents are for staff accounts.")
    return p


def _out(p, d, lab, tnames, own):
    m = managed(p)
    hit = (d.get("__search_hit__") or {}).get("highlights") or ""
    return {"id": d["id"], "title": d.get("title") or f"Document {d['id']}", "created": str(d.get("created") or "")[:10], "added": d.get("added"),
            "type": tnames.get(d.get("document_type"), ""), "pages": d.get("page_count"), "mime": d.get("mime_type") or "",
            "file": d.get("original_file_name") or "", "snippet": html.unescape(re.sub(r"<[^>]+>", "", str(hit)))[:300],
            "division": lab[0] if lab else "", "audience": lab[1] if lab else "", "mine": own,
            "can_edit": m is None or bool(lab and lab[0] in m)}


def _find(p, db, text="", page=1, size=24, type_id=None, division="", mine=False, unfiled=False, order="-added"):
    L = labels()
    by_id, ok, own = {v: k for k, v in L.items()}, allowed(p), _mine(p, db)
    q = {"page": page, "page_size": size, "truncate_content": "true"}
    words = re.findall(r"[\w'’-]{2,}", text or "")[:12]
    if words:
        q["query"] = " ".join(words)
    else:
        q["ordering"] = order
    if type_id:
        q["document_type__id"] = int(type_id)
    want = set(L) if ok is None else set(ok)
    if division:
        want = {x for x in want if x[0] == division}
    if mine or (ok is not None and not want):
        ids = sorted(own)[-400:]
        if not mine or not ids:
            return [], 0
        q["id__in"] = ",".join(map(str, ids))
    elif unfiled:
        if ok is not None:
            raise HTTPException(403, "Only the dashboard admins see documents without a label.")
        q["tags__id__none"] = ",".join(str(i) for i in L.values())
    elif ok is not None or division:
        q["tags__id__in"] = ",".join(str(L[x]) for x in sorted(want))
    d = _pl("GET", "/documents/", params=q).json()
    out = []
    for x in d.get("results", []):
        lab = _label(x, by_id)
        if _sees(p, lab, ok, x["id"] in own) and (not division or (lab and lab[0] == division)):
            out.append((x, lab, x["id"] in own))
    return out, d.get("count", len(out))


def _one(p, db, did):
    """The document if this person may see it. A refusal looks the same as "doesn't exist"."""
    d = _pl("GET", f"/documents/{int(did)}/").json()
    lab, own = _label(d, {v: k for k, v in labels().items()}), did in _mine(p, db)
    if not _sees(p, lab, allowed(p), own):
        raise HTTPException(404, "That document doesn't exist, or it isn't shared with you.")
    return d, lab, own


def evidence(p, db, terms, n=4):
    """For KILO: the text of the best matching documents this person may read. Nothing else reaches the AI model."""
    hits, _ = _find(p, db, " ".join(terms), size=max(n * 2, 8))
    out = []
    for x, _, _ in hits[:n]:
        d, _, _ = _one(p, db, x["id"])
        out.append({"id": d["id"], "title": d.get("title") or f"Document {d['id']}", "created": str(d.get("created") or "")[:10], "content": d.get("content") or ""})
    return out


# ------------------------------------------------------------------ reading
@router.get("/meta")
def meta(p=Depends(_staff)):
    m = managed(p)
    member = set(DIVISIONS) if m is None else {d for d, _ in allowed(p)}
    return {"divisions": [{"key": k, "name": v} for k, v in DIVISIONS.items() if k in member],
            "upload_to": [{"key": k, "name": v} for k, v in DIVISIONS.items() if m is None or (k in member and k != "everyone")],
            "manages": [k for k in DIVISIONS if m is None or k in m], "admin": m is None,
            "audiences": [{"key": k, "name": v} for k, v in AUDIENCES.items()], "types": [{"id": i, "name": n} for n, i in types().items()],
            "max_mb": MAX_FILE // 2**20, "accept": ".pdf,.png,.jpg,.jpeg,.webp,.tif,.tiff,.txt"}


@router.get("")
def listing(q: str = "", page: int = 1, type: int | None = None, division: str = "", mine: bool = False, unfiled: bool = False, p=Depends(_staff), db: DB = Depends(get_db)):
    if division and division not in DIVISIONS:
        raise HTTPException(400, "Unknown division.")
    size = 24
    rows, total = _find(p, db, q[:200], max(1, min(page, 500)), size, type, division, mine, unfiled)
    tn = {i: n for n, i in types().items()}
    return {"items": [_out(p, d, lab, tn, own) for d, lab, own in rows], "total": total, "page": page, "size": size}


@router.get("/uploads")
def uploads(p=Depends(_staff), db: DB = Depends(get_db)):
    rows = db.scalars(select(HubUpload).where(func.lower(HubUpload.username) == p.username.lower()).order_by(HubUpload.id.desc()).limit(20)).all()
    for u in [r for r in rows if r.status == "reading"][:8]:
        _refresh(u)
    db.commit()
    return {"items": [{"id": u.id, "doc_id": u.doc_id, "title": u.title, "status": u.status, "error": u.error, "at": u.at.isoformat(), "division": u.division,
                       "audience": u.audience} for u in rows]}


def _refresh(u):
    t = _pl("GET", "/tasks/", params={"task_id": u.task}).json()
    t = (t.get("results") if isinstance(t, dict) else t) or []
    if not t:
        if now() - u.at > timedelta(hours=6):
            u.status, u.error = "failed", "The archive lost track of this file. Please upload it again."
        return
    st = str(t[0].get("status") or "").upper()
    rel = t[0].get("related_document") or next(iter(t[0].get("related_document_ids") or t[0].get("related_documents") or []), None)
    if st == "SUCCESS" and str(rel or "").isdigit():
        u.doc_id, u.status = int(rel), "ready"
    elif st in ("FAILURE", "REVOKED") or (st == "SUCCESS" and not rel):
        # the archive's own text can name an existing document of another division, so it is not passed on
        dup = "duplicate" in str(t[0].get("result") or t[0].get("result_message") or "").lower()
        u.status, u.error = "failed", "The archive already has this exact file." if dup else "The archive couldn't read this file."


@router.get("/{did}")
def detail(did: int, p=Depends(_staff), db: DB = Depends(get_db)):
    d, lab, own = _one(p, db, did)
    return {**_out(p, d, lab, {i: n for n, i in types().items()}, own), "text": (d.get("content") or "")[:20000]}


@router.get("/{did}/{kind}")
def file(did: int, kind: str, req: Request, p=Depends(_staff), db: DB = Depends(get_db)):
    if kind not in ("thumb", "preview", "download"):
        raise HTTPException(404)
    d, _, _ = _one(p, db, did)
    r = _pl("GET", f"/documents/{did}/{kind}/")
    ct = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
    view = kind != "download" and bool(VIEW.match(ct))
    name = re.sub(r"[^\w.() -]", "_", str(d.get("original_file_name") or f"document-{did}"))[:150]
    if kind != "thumb":
        audit(db, p.username, f"documents.{kind}", str(did), {"title": str(d.get("title"))[:120]}, client_ip(req))
        db.commit()
    return Response(r.content, media_type=ct if view else "application/octet-stream", headers={
        "Content-Disposition": f'{"inline" if view else "attachment"}; filename="{name}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
        "Content-Security-Policy": "frame-ancestors 'self'" if ct == "application/pdf" else "sandbox; default-src 'none'; img-src 'self' data:"})


# ------------------------------------------------------------------ writing
def _kind(b: bytes) -> str:
    """The real type, from the bytes. The name and the browser's word are not trusted."""
    if b"%PDF-" in b[:1024]:
        return "pdf"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if b[:3] == b"\xff\xd8\xff":
        return "jpg"
    if b[:4] in (b"II*\0", b"MM\0*"):
        return "tiff"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "webp"
    if b"\0" not in b[:4096]:
        try:
            b.decode("utf-8")
            return "txt"
        except UnicodeDecodeError:
            pass
    return ""


def _may_file(p, division, audience):
    """Ordinary staff hand documents in to their division's managers; managers may publish them to the division; the whole group: admins."""
    m = managed(p)
    if division not in DIVISIONS or audience not in AUDIENCES or (division, audience) == ("everyone", "managers"):
        raise HTTPException(400, "Choose where the document belongs.")
    if m is None:
        return
    if division == "everyone":
        raise HTTPException(403, "Only the dashboard admins can share a document with the whole group.")
    if (division, "all") not in allowed(p):
        raise HTTPException(403, "You can only file documents in your own division.")
    if audience == "all" and division not in m:
        raise HTTPException(403, "Your managers decide what the whole division sees. Send it to them with “Managers only”.")


@router.post("/upload")
async def upload(req: Request, name: str, division: str, audience: str = "managers", type: int | None = None, title: str = "",
                 p=Depends(_staff), db: DB = Depends(get_db)):
    """The file is the request body."""
    _may_file(p, division, audience)
    if (req.headers.get("content-length") or "").isdigit() and int(req.headers["content-length"]) > MAX_FILE:
        raise HTTPException(413, "Files up to 30 MB.")
    data = bytearray()
    async for part in req.stream():
        data += part
        if len(data) > MAX_FILE:
            raise HTTPException(413, "Files up to 30 MB.")
    return await run_in_threadpool(_store, req, bytes(data), name, division, audience, type, title, p, db)


def _store(req, data, name, division, audience, type_id, title, p, db):
    ext = _kind(data) if data else ""
    if not ext:
        raise HTTPException(400, "Upload a PDF, a picture or a text file. Save Word and Excel files as PDF first.")
    if db.scalar(select(func.count()).select_from(HubUpload).where(func.lower(HubUpload.username) == p.username.lower(), HubUpload.at > now() - timedelta(days=1))) >= PER_DAY:
        raise HTTPException(429, f"That's {PER_DAY} documents today. Please continue tomorrow, or ask IT.")
    stem = re.sub(r"\.[A-Za-z0-9]{1,5}$", "", re.sub(r"[^\w.() -]", "_", name.strip()))[:120].strip(" .") or "document"
    title = re.sub(r"\s+", " ", title).strip()[:120] or stem
    fields = [("title", title), ("tags", str(labels()[(division, audience)]))]
    if type_id:
        if type_id not in types().values():
            raise HTTPException(400, "Unknown document type.")
        fields.append(("document_type", str(type_id)))
    bd = uuid.uuid4().hex
    body = b"".join(f'--{bd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields)
    body += f'--{bd}\r\nContent-Disposition: form-data; name="document"; filename="{stem}.{ext}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode()
    body += data + f"\r\n--{bd}--\r\n".encode()
    r = _pl("POST", "/documents/post_document/", content=body, headers={"Content-Type": f"multipart/form-data; boundary={bd}"}).json()
    task = r if isinstance(r, str) else str((r or {}).get("task_id") or "")
    u = HubUpload(task=task[:64], username=p.username, title=title, division=division, audience=audience)
    db.add(u)
    db.flush()
    audit(db, p.username, "documents.upload", title, {"division": division, "audience": audience, "bytes": len(data)}, client_ip(req))
    db.commit()
    return {"ok": True, "id": u.id, "message": "Uploaded. It can be found once its text has been read, usually within a minute."}


class Edit(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=120)
    type: int | None = None
    created: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    division: str | None = None
    audience: str | None = None


@router.put("/{did}")
def edit(did: int, b: Edit, req: Request, p=Depends(_staff), db: DB = Depends(get_db)):
    d, lab, _ = _one(p, db, did)
    m = managed(p)
    if m is not None and (not lab or lab[0] not in m):
        raise HTTPException(403, "Only this division's managers can change its documents.")
    ch = {}
    if b.title:
        ch["title"] = re.sub(r"\s+", " ", b.title).strip()
    if b.type is not None:
        if b.type and b.type not in types().values():
            raise HTTPException(400, "Unknown document type.")
        ch["document_type"] = b.type or None
    if b.created:
        ch["created"] = b.created
    if b.division == "":                                          # "Without a label": only the admins see it from now on
        if m is not None:
            raise HTTPException(403, "Only the dashboard admins can take a document away from its division.")
        new = ("none", "")
        ch["tags"] = [t for t in d.get("tags") or [] if t not in labels().values()]
    elif b.division or b.audience:
        new = (b.division or (lab[0] if lab else ""), b.audience or (lab[1] if lab else "managers"))
        _may_file(p, *new)
        if m is not None and new[0] != lab[0]:
            raise HTTPException(403, "Only the dashboard admins can move a document to another division.")
        L = labels()
        ch["tags"] = [t for t in d.get("tags") or [] if t not in L.values()] + [L[new]]
    if not ch:
        raise HTTPException(400, "Nothing to change.")
    _pl("PATCH", f"/documents/{did}/", json=ch)
    audit(db, p.username, "documents.edit", str(did), {"fields": sorted(ch), "label": ":".join(new) if "tags" in ch else ""}, client_ip(req))
    db.commit()
    return {"ok": True}
