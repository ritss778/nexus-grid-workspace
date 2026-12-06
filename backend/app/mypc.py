"""My PC — browse the drives and files of your company PC from the dashboard, through its MeshCentral agent (works from
anywhere while the PC is on). Read-only: list drives/folders, open or download a file (it comes back through the agent connection
in pieces, then your browser fetches it from a private one-time link).

Who may use it: only the superadmins — they can open any company PC. Nobody else, whatever
their role or permission rules. Every access is audited."""
import os, re, secrets, threading, time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session as DB

from . import authz, config
from .auth import audit, client_ip, current
from .db import get_db
from .models import Setting, User
from .people import _cached, _same_person

router = APIRouter(prefix="/api")
_http = httpx.Client(timeout=150)
DROP = "/tmp/mypc-drops"
_drops: dict = {}          # token -> {user, name, path, at, done, size}
_lock = threading.Lock()


def _admin(p: authz.Principal):
    return p.superadmin


def _only_superadmins(p: authz.Principal = Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Browsing PCs' files is only for superadmins.")
    return p


def _eng(route, user, body=None, method="POST", params=None):
    r = _http.request(method, f"http://127.0.0.1:8201/mdm/{route}", json=body, params=params,
                      headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": user, "X-Nexus-IP": "127.0.0.1"})
    try:
        d = r.json()
    except ValueError:
        d = {"error": r.text[:200]}
    if r.status_code >= 400:
        raise HTTPException(r.status_code if r.status_code < 500 else 502, d.get("error") or "The PC didn't answer.")
    return d


def _pcs(p: authz.Principal, db: DB):
    u = db.query(User).filter(User.username == p.username.lower()).first()
    devs = _cached("mdm", 60, lambda: _eng("devices", p.username, method="GET")["devices"])
    mine = (db.get(Setting, f"mypc:{p.username.lower()}") or Setting(value={})).value.get("key")
    out = []
    for d in devs:
        m = d.get("mesh") or {}
        if not m.get("id"):
            continue
        users = m.get("users") or []
        match = bool(u and any(_same_person(x, u) for x in users))
        if not (match or _admin(p)):
            continue
        out.append({"key": d["key"], "name": d.get("name"), "online": bool(m.get("online")), "os": (d.get("fleet") or {}).get("os") or m.get("os") or "",
                    "users": [x.split("\\")[-1] for x in users][:4], "match": match, "mine": d["key"] == mine, "ip": m.get("ip"), "_node": m["id"]})
    out.sort(key=lambda x: (not x["mine"], not x["match"], not x["online"], (x["name"] or "").lower()))
    return out


def _pc(p, db, key):
    pc = next((x for x in _pcs(p, db) if x["key"] == key), None)
    if not pc:
        raise HTTPException(403, "That PC isn't one you can open.")
    if not pc["online"]:
        raise HTTPException(409, f"{pc['name']} is offline — switch it on (or wake it) and try again.")
    return pc


@router.get("/mypc/pcs")
def pcs(p: authz.Principal = Depends(_only_superadmins), db: DB = Depends(get_db)):
    return {"pcs": [{k: v for k, v in x.items() if not k.startswith("_")} for x in _pcs(p, db)], "admin": _admin(p)}


@router.post("/mypc/choose")
def choose(body: dict, p: authz.Principal = Depends(_only_superadmins), db: DB = Depends(get_db)):
    key = str(body.get("key") or "")
    if key and not any(x["key"] == key for x in _pcs(p, db)):
        raise HTTPException(403, "That PC isn't one you can open.")
    s = db.get(Setting, f"mypc:{p.username.lower()}") or Setting(key=f"mypc:{p.username.lower()}", value={})
    s.value = {"key": key}
    db.add(s); db.commit()
    return {"ok": True}


@router.get("/mypc/ls")
def ls(key: str, req: Request, path: str = "", p: authz.Principal = Depends(_only_superadmins), db: DB = Depends(get_db)):
    pc = _pc(p, db, key)
    if ".." in path.replace("\\", "/").split("/"):
        raise HTTPException(400, "Bad path.")
    r = _eng("mesh/fs", p.username, {"nodeid": pc["_node"], "op": "ls", "path": path[:1024], "as_user": not _admin(p)})
    audit(db, p.username, "mypc.ls", pc["name"], {"path": path[:200]}, client_ip(req)); db.commit()
    return {"pc": pc["name"], "path": path, "items": r.get("items") or []}


@router.post("/mypc/get")
def get_file(body: dict, req: Request, p: authz.Principal = Depends(_only_superadmins), db: DB = Depends(get_db)):
    """Bring one file back through the agent connection in 2 MB pieces (nothing new is opened to the internet)."""
    pc = _pc(p, db, str(body.get("key") or ""))
    path = str(body.get("path") or "")[:1024]
    if not path or ".." in path.replace("\\", "/").split("/"):
        raise HTTPException(400, "Bad path.")
    import base64
    tok = secrets.token_urlsafe(32)
    os.makedirs(DROP, mode=0o700, exist_ok=True)
    dest = os.path.join(DROP, tok)
    off, size, piece = 0, None, 2 * 2**20
    try:
        with open(dest, "wb") as f:
            while size is None or off < size:
                r = _eng("mesh/fs", p.username, {"nodeid": pc["_node"], "op": "read", "path": path, "offset": off, "length": piece, "as_user": not _admin(p)})
                size = int(r.get("size") or 0)
                if size > 95 * 2**20:
                    raise HTTPException(413, "That file is over 95 MB — copy it to the NAS another way.")
                data = base64.b64decode(r.get("b") or "")
                if not data and off < size:
                    raise HTTPException(502, "The PC stopped sending the file.")
                f.write(data); off += len(data)
                if size == 0:
                    break
        os.chmod(dest, 0o600)
    except Exception:
        try:
            os.remove(dest)
        except OSError:
            pass
        raise
    with _lock:
        _drops[tok] = {"user": p.username.lower(), "name": re.split(r"[\\/]", path)[-1] or "file", "path": dest, "at": time.time(), "done": True, "size": off}
    audit(db, p.username, "mypc.get", pc["name"], {"path": path[:200], "size": off}, client_ip(req)); db.commit()
    return {"token": tok, "name": _drops[tok]["name"], "size": off}


@router.get("/mypc/file/{tok}")
def file(tok: str, inline: int = 0, p: authz.Principal = Depends(_only_superadmins)):
    d = _drops.get(tok)
    if not d or d["user"] != p.username.lower() or not d["done"] or time.time() - d["at"] > 600:
        raise HTTPException(404, "That link has expired — open the file again.")
    import mimetypes
    mt = mimetypes.guess_type(d["name"])[0] or "application/octet-stream"
    safe = re.sub(r'[^\w.() -]', "_", d["name"])[:150]
    return FileResponse(d["path"], media_type=mt if inline else "application/octet-stream",
                        headers={"Content-Disposition": f'{"inline" if inline else "attachment"}; filename="{safe}"', "X-Content-Type-Options": "nosniff",
                                 "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data: blob:; media-src 'self'; style-src 'unsafe-inline'" if not mt.endswith("pdf") else "frame-ancestors 'self'",
                                 "Cache-Control": "private, no-store"})


def _forget(tok):
    with _lock:
        d = _drops.pop(tok, None)
    if d:
        try:
            os.remove(d["path"])
        except OSError:
            pass


def sweeper():
    while True:
        time.sleep(120)
        try:
            with _lock:
                items = list(_drops.items())
            now = time.time()
            for t, d in items:
                if now - d["at"] > 600:
                    _forget(t)
        except Exception:
            pass
