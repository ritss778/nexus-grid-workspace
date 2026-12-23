"""Office — open and edit Word, Excel and PowerPoint files from "My files" and make new ones, inside the dashboard.
The editors are the company's own document server (OnlyOffice, container 141) behind the dashboard at /office/: same sign-in, no extra login, nothing leaves the office.
View-first: files open read-only; "Edit" re-opens the same file for editing (only where the person may write to that folder). Saves go straight back to the file on the NAS.
Security: the editor configuration is signed (JWT) with a secret only this back end and the document server know; the document server reads and writes the file through
short-lived signed links that carry the person's identity, so it can only ever touch the one file the person opened, with that person's rights."""
import base64, hashlib, hmac, json, os, posixpath, re, time, urllib.parse

import anyio
import httpx
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel, Field

from nexus_settings import S
from . import authz
from .api import OLD_ROLE
from .auth import audit, current
from .db import SessionLocal, get_db
from .models import User
from sqlalchemy.orm import Session as DB

router = APIRouter(prefix="/api/office")
FILES = "http://127.0.0.1:8094/files/api"
INTERNAL = os.environ.get("OFFICE_INTERNAL_URL") or S.get("office", "OFFICE_INTERNAL_URL") or S.public_url   # how the document server reaches this back end
TEMPLATES = "/opt/nexus-grid/office-templates"
_http = httpx.Client(timeout=httpx.Timeout(120, connect=5))
WORD = {"docx", "doc", "odt", "rtf", "txt", "dotx", "docm", "md", "html"}
CELL = {"xlsx", "xls", "ods", "csv", "xlsm", "xltx"}
SLIDE = {"pptx", "ppt", "odp", "ppsx", "potx", "pptm"}
PDF = {"pdf"}
EDITABLE = {"docx", "xlsx", "pptx", "odt", "ods", "odp", "txt", "csv", "rtf"}
KIND = {"word": "docx", "excel": "xlsx", "powerpoint": "pptx"}


def _sec(name):
    return os.environ.get(name, "")


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def jwt_sign(payload):
    sec = _sec("OFFICE_JWT_SECRET")
    if not sec:
        raise HTTPException(503, "OnlyOffice is not configured yet.")
    h = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode()); p = _b64(json.dumps(payload, separators=(",", ":")).encode())
    return f"{h}.{p}." + _b64(hmac.new(sec.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())


def jwt_check(tok):
    sec = _sec("OFFICE_JWT_SECRET")
    if not sec:
        return None
    try:
        h, p, s = tok.split(".")
        if not hmac.compare_digest(s, _b64(hmac.new(sec.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())):
            return None
        return json.loads(_unb64(p))
    except Exception:
        return None


def _link_token(user, role, place, path, mode, ttl):
    """Signed, expiring pointer to ONE file for ONE person: user|role|place|path|mode|expiry."""
    sec = _sec("FILES_OFFICE_SECRET")
    if not sec:
        raise HTTPException(503, "OnlyOffice is not configured yet.")
    body = _b64(json.dumps([user, role, place, path, mode, int(time.time() + ttl)]).encode())
    return body + "." + hmac.new(sec.encode(), body.encode(), hashlib.sha256).hexdigest()[:40]


def _link_open(tok):
    sec = _sec("FILES_OFFICE_SECRET")
    if not sec:
        return None
    try:
        body, sig = tok.rsplit(".", 1)
        if not hmac.compare_digest(sig, hmac.new(sec.encode(), body.encode(), hashlib.sha256).hexdigest()[:40]):
            return None
        u, r, place, path, mode, exp = json.loads(_unb64(body))
        return (u, r, place, path, mode) if exp > time.time() else None
    except Exception:
        return None


def _files_hdr(user, role):
    sec = _sec("FILES_OFFICE_SECRET")
    if not sec:
        raise HTTPException(503, "OnlyOffice is not configured yet.")
    exp = str(time.time() + 120)
    return {"X-GA-Files": "1", "X-Office-Token": f"{user}|{role}|{exp}|" + hmac.new(sec.encode(), f"{user}|{role}|{exp}".encode(), hashlib.sha256).hexdigest()}


def _kind(ext):
    return "word" if ext in WORD else "cell" if ext in CELL else "slide" if ext in SLIDE else "pdf" if ext in PDF else ""


def _entry(user, role, place, path):
    """(entry dict, writable) for the file, through the file service with the person's own rights."""
    folder, name = posixpath.split(path.strip("/"))
    r = _http.get(FILES + "/list", params={"place": place, "path": folder}, headers=_files_hdr(user, role))
    if r.status_code != 200:
        raise HTTPException(404, "That file isn't available to you.")
    j = r.json()
    e = next((x for x in j.get("items", []) if x["name"] == name and not x["dir"]), None)
    if not e:
        raise HTTPException(404, "That file isn't available to you.")
    return e, bool(j.get("writable"))


# ---- files on a Windows PC (NEXUS-GRID Shell agent): every read and save re-checks the person's current rights to that PC folder
def _is_pc(place):
    return place.startswith("pc:")


def _principal_of(user):
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == user))
        return authz.principal(db, u) if u is not None and u.enabled else None


async def _pc_target(user, place):
    from . import winctl
    pr = await run_in_threadpool(_principal_of, user)
    if pr is None:
        raise HTTPException(403, "Not allowed")
    return await run_in_threadpool(winctl._resolve, pr, place, True)


async def _pc_entry(p, place, path):
    from . import winctl
    t = await run_in_threadpool(winctl._resolve, p, place, True)
    rel = winctl._clean_rel(path)
    st = await winctl.HUB.get(t.dev.device_id).request("fs.stat", t.args(path=rel))
    if not rel or not st or st.get("dir"):
        raise HTTPException(404, "That file isn't available to you.")
    if int(st.get("size") or 0) > winctl.MAX_FILE:
        raise HTTPException(413, "Files over 100 MB can't be opened from a PC.")
    return {"name": posixpath.basename(rel), "size": int(st.get("size") or 0), "mtime": int(st.get("mtime") or 0), "dir": False}, True


def _guard(p):
    if not authz.can(p, "tab:home"):
        raise HTTPException(403, "You don't have access to this.")
    if not (_sec("OFFICE_JWT_SECRET") and _sec("FILES_OFFICE_SECRET")):
        raise HTTPException(503, "Office is not set up yet.")


class Open(BaseModel):
    place: str = Field(min_length=1, max_length=140)
    path: str = Field(min_length=1, max_length=600)
    mode: str = Field(default="view", pattern="^(view|edit)$")


@router.post("/open")
def open_doc(b: Open, p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    role = OLD_ROLE.get(p.role, "general")
    e, writable = anyio.from_thread.run(_pc_entry, p, b.place, b.path) if _is_pc(b.place) else _entry(p.username, role, b.place, b.path)
    ext = e["name"].rsplit(".", 1)[-1].lower() if "." in e["name"] else ""
    dt = _kind(ext)
    if not dt:
        raise HTTPException(400, "This kind of file can't be opened here.")
    can_edit = writable and ext in EDITABLE
    edit = b.mode == "edit" and can_edit
    if b.mode == "edit" and not can_edit:
        raise HTTPException(403, "You can only read this file." if not writable else "This kind of file can only be viewed here.")
    key = hashlib.sha1(f"{b.place}|{b.path}|{e['mtime']}|{e['size']}".encode()).hexdigest()[:24] + ("e" if edit else "v")
    link = _link_token(p.username, role, b.place, b.path, "edit" if edit else "view", 4 * 3600)
    cfg = {"document": {"fileType": ext, "key": key, "title": e["name"], "url": f"{INTERNAL}/api/office/file/{link}/{urllib.parse.quote(e['name'])}",
                        "permissions": {"edit": edit, "download": True, "print": True, "copy": True, "comment": edit, "review": False, "fillForms": edit, "modifyFilter": edit}},
           "documentType": dt,
           "editorConfig": {"mode": "edit" if edit else "view", "lang": "en", "callbackUrl": f"{INTERNAL}/api/office/callback/{link}", "user": {"id": p.username, "name": p.name or p.username},
                            "customization": {"autosave": True, "forcesave": True, "compactHeader": True, "compactToolbar": False, "feedback": False, "help": False, "about": False, "chat": False,
                                              "comments": edit, "hideRulers": False, "goback": False, "submitForm": False}},
           "height": "100%", "width": "100%"}
    cfg["token"] = jwt_sign(cfg)
    audit(db, p.username, "office.open", f"{b.place}:{b.path}", {"mode": "edit" if edit else "view"}); db.commit()
    return {"config": cfg, "name": e["name"], "ext": ext, "kind": dt, "can_edit": can_edit, "mode": "edit" if edit else "view", "server": "/office"}


@router.get("/file/{link}/{name}")
def file(link: str, name: str):
    """Read by the document server only (the nginx listener on the internal address). The signed link is the credential."""
    t = _link_open(link)
    if not t:
        raise HTTPException(403, "Link expired.")
    user, role, place, path, _ = t
    if _is_pc(place):
        return anyio.from_thread.run(_pc_stream, user, place, path)
    r = _http.build_request("GET", FILES + "/get", params={"place": place, "path": path}, headers=_files_hdr(user, role))
    resp = _http.send(r, stream=True)
    if resp.status_code != 200:
        resp.close()
        raise HTTPException(404, "File not found.")
    hdr = {"Cache-Control": "no-store"}
    if resp.headers.get("content-length"):
        hdr["Content-Length"] = resp.headers["content-length"]
    return StreamingResponse(resp.iter_bytes(1024 * 1024), media_type="application/octet-stream", headers=hdr, background=BackgroundTask(resp.close))


# ------------------------------------------------------------------ policy PDFs (Policies, Compliance & SOPs), view only — 21 Dec 2026
async def _pc_stream(user, place, path):
    from . import winctl
    try:
        tg = await _pc_target(user, place)
    except HTTPException:
        raise HTTPException(404, "File not found.")
    rel = winctl._clean_rel(path)
    conn = winctl.HUB.get(tg.dev.device_id)
    st = await conn.request("fs.stat", tg.args(path=rel))
    size = int((st or {}).get("size") or 0)
    if not st or st.get("dir") or size > winctl.MAX_FILE:
        raise HTTPException(404, "File not found.")

    async def body():
        off = 0
        while off < size:
            d = await conn.request("fs.read", tg.args(path=rel, offset=off, length=min(winctl.CHUNK, size - off)))
            chunk = base64.b64decode((d or {}).get("b64", ""))
            if not chunk:
                break
            off += len(chunk)
            yield chunk
    return StreamingResponse(body(), media_type="application/octet-stream", headers={"Cache-Control": "no-store", "Content-Length": str(size)})


async def _pc_save(user, place, path, data: bytes):
    from . import winctl
    tg = await _pc_target(user, place)
    rel = winctl._clean_rel(path)
    if len(data) > winctl.MAX_FILE:
        raise HTTPException(413, "Too big")
    conn = winctl.HUB.get(tg.dev.device_id)
    up = await conn.request("fs.write_begin", tg.args(path=rel, replace=True, size=len(data)))
    token = (up or {}).get("token", "")
    try:
        for i in range(0, len(data), winctl.CHUNK):
            await conn.request("fs.write_chunk", {"token": token, "b64": base64.b64encode(data[i:i + winctl.CHUNK]).decode()})
        await conn.request("fs.write_end", {"token": token, "commit": True})
    except BaseException:
        try:
            await conn.request("fs.write_end", {"token": token, "commit": False}, timeout=5)
        except Exception:
            pass
        raise
    with SessionLocal() as db:
        audit(db, user, "winctl.file.office_save", tg.dev.device_id, {"host": tg.dev.hostname, "profile": tg.profile, "root": tg.root,
                                                                       "path": rel, "size": len(data), "it": not tg.as_user})
        db.commit()


async def _pc_new(p, place, folder, name, data):
    from . import winctl
    t = await run_in_threadpool(winctl._resolve, p, place, True)
    rel = (winctl._clean_rel(folder) + "/" + winctl._clean_name(name)).strip("/")
    conn = winctl.HUB.get(t.dev.device_id)
    up = await conn.request("fs.write_begin", t.args(path=rel, replace=False, size=len(data)))
    if (up or {}).get("exists"):
        raise HTTPException(409, f"“{name}” already exists there.")
    await conn.request("fs.write_chunk", {"token": up["token"], "b64": base64.b64encode(data).decode()})
    await conn.request("fs.write_end", {"token": up["token"], "commit": True})


def _pol_link(pid, version, ttl=4 * 3600):
    sec = _sec("FILES_OFFICE_SECRET")
    if not sec:
        raise HTTPException(503, "OnlyOffice is not configured yet.")
    body = _b64(json.dumps(["policy", int(pid), int(version), int(time.time() + ttl)]).encode())
    return body + "." + hmac.new(sec.encode(), body.encode(), hashlib.sha256).hexdigest()[:40]


class OpenPolicy(BaseModel):
    id: int


@router.post("/open-policy")
def open_policy(b: OpenPolicy, p=Depends(current), db: DB = Depends(get_db)):
    from . import culture
    from .models import Policy
    if not (_sec("OFFICE_JWT_SECRET") and _sec("FILES_OFFICE_SECRET")):
        raise HTTPException(503, "Office is not set up yet.")
    r = db.get(Policy, b.id)
    if not r or (not r.active and not culture._poster(p)):
        raise HTTPException(404, "Not found.")
    path = culture._pdf_path(r.id, r.version)
    if not os.path.isfile(path):
        raise HTTPException(404, "This policy has no PDF.")
    st = os.stat(path)
    name = (re.sub(r"[^A-Za-z0-9 ._-]", "", r.title)[:80].strip() or "policy") + ".pdf"
    key = hashlib.sha1(f"policy|{r.id}|{r.version}|{st.st_mtime_ns}|{st.st_size}".encode()).hexdigest()[:24] + "p"
    link = _pol_link(r.id, r.version)
    cfg = {"document": {"fileType": "pdf", "key": key, "title": name, "url": f"{INTERNAL}/api/office/policy/{link}/{urllib.parse.quote(name)}",
                        "permissions": {"edit": False, "download": True, "print": True, "copy": True, "comment": False, "review": False, "fillForms": False, "modifyFilter": False}},
           "documentType": "pdf",
           "editorConfig": {"mode": "view", "lang": "en", "user": {"id": p.username, "name": p.name or p.username},
                            "customization": {"compactHeader": True, "feedback": False, "help": False, "about": False, "chat": False, "comments": False, "goback": False}},
           "height": "100%", "width": "100%"}
    cfg["token"] = jwt_sign(cfg)
    audit(db, p.username, "policy.view", r.title); db.commit()
    return {"config": cfg, "name": name, "ext": "pdf", "kind": "pdf", "can_edit": False, "mode": "view", "server": "/office"}


@router.get("/policy/{link}/{name}")
def policy_file(link: str, name: str):
    """Read by the document server only (internal listener). The signed link is the credential."""
    from fastapi.responses import FileResponse
    from . import culture
    sec = _sec("FILES_OFFICE_SECRET")
    try:
        body, sig = link.rsplit(".", 1)
        ok = bool(sec) and hmac.compare_digest(sig, hmac.new(sec.encode(), body.encode(), hashlib.sha256).hexdigest()[:40])
        kind, pid, ver, exp = json.loads(_unb64(body)) if ok else (None, 0, 0, 0)
    except Exception:
        ok = False
    if not ok or kind != "policy" or exp < time.time():
        raise HTTPException(403, "Link expired.")
    path = culture._pdf_path(pid, ver)
    if not os.path.isfile(path):
        raise HTTPException(404, "File not found.")
    return FileResponse(path, media_type="application/pdf", headers={"Cache-Control": "no-store"})


@router.post("/callback/{link}")
async def callback(link: str, req: Request):
    """The document server tells us when a file was saved; we fetch the new version and write it back to the NAS as the person who opened it."""
    t = _link_open(link)
    if not t:
        return {"error": 1}
    user, role, place, path, mode = t
    body = await req.json()
    auth = req.headers.get("authorization", "")
    claims = jwt_check(auth.split(" ", 1)[1]) if auth.lower().startswith("bearer ") else (jwt_check(body.get("token", "")) if body.get("token") else None)
    if claims is None:
        return {"error": 1}
    data = claims.get("payload", claims) if isinstance(claims, dict) else body
    if data.get("status") in (2, 6):                                   # ready to save / force save
        if mode != "edit":
            return {"error": 1}
        src = urllib.parse.urlparse(data.get("url", ""))
        ds = urllib.parse.urlparse(_sec("OFFICE_DS_URL") or S.url("office", "OFFICE_DS_URL"))
        if not src.path:
            return {"error": 1}
        url = f"{ds.scheme}://{ds.netloc}{re.sub(r'^/office', '', src.path)}" + ("?" + src.query if src.query else "")   # always fetch from the document server itself
        got = await run_in_threadpool(_http.get, url, headers={"Authorization": "Bearer " + jwt_sign({"payload": {"url": url}})})
        if got.status_code != 200 or len(got.content) < 100:
            return {"error": 1}
        if _is_pc(place):
            try:
                await _pc_save(user, place, path, got.content)
            except Exception:
                return {"error": 1}
            return {"error": 0}
        folder, name = posixpath.split(path.strip("/"))
        up = await run_in_threadpool(_http.post, FILES + "/upload", params={"place": place, "path": folder, "name": name, "replace": "1"}, content=got.content, headers={**_files_hdr(user, role), "Content-Type": "application/octet-stream"})
        if up.status_code != 200:
            return {"error": 1}
    return {"error": 0}


class New(BaseModel):
    place: str = Field(min_length=1, max_length=140)
    path: str = Field(default="", max_length=600)         # folder
    name: str = Field(min_length=1, max_length=120)
    kind: str = Field(pattern="^(word|excel|powerpoint)$")


@router.post("/new")
def new_doc(b: New, p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    role = OLD_ROLE.get(p.role, "general")
    ext = KIND[b.kind]
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", b.name).strip().rstrip(".")
    if not name or name.startswith("."):
        raise HTTPException(400, "Give the file a name.")
    if not name.lower().endswith("." + ext):
        name += "." + ext
    data = open(f"{TEMPLATES}/new.{ext}", "rb").read()
    if _is_pc(b.place):
        anyio.from_thread.run(_pc_new, p, b.place, b.path, name, data)
        audit(db, p.username, "office.new", f"{b.place}:{b.path}/{name}"); db.commit()
        return {"place": b.place, "path": (b.path.strip("/") + "/" + name).strip("/"), "name": name}
    r = _http.post(FILES + "/upload", params={"place": b.place, "path": b.path.strip("/"), "name": name}, content=data, headers={**_files_hdr(p.username, role), "Content-Type": "application/octet-stream"})
    if r.status_code == 409:
        raise HTTPException(409, f"“{name}” already exists there.")
    if r.status_code != 200:
        raise HTTPException(403 if r.status_code in (401, 403) else 400, (r.json().get("error") if r.headers.get("content-type", "").startswith("application/json") else "") or "That folder is read-only for you.")
    audit(db, p.username, "office.new", f"{b.place}:{b.path}/{name}"); db.commit()
    return {"place": b.place, "path": (b.path.strip("/") + "/" + name).strip("/"), "name": name}
