# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Downloads: files admins publish to users' dashboards (.rdp, installers, VPN profiles, PDFs, forms …).
Admins manage them in the Downloads console (/admin/downloads, unlocked); every signed-in user sees the files meant for
their dashboard group on /downloads. Files live in the portal's state directory and are always served as attachments."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import hashlib, json, os, re, secrets, tempfile, threading, time
from consoles import ConsoleError, need

STORE = os.path.join(os.environ.get("STATE_DIRECTORY", "/var/lib/dash-portal"), "files")
INDEX = os.path.join(STORE, "index.json")
MAX_BYTES = 250 * 1024 * 1024
AUDIENCES = {"all": "Everyone", "admin": "Administrators", "general": "General", **{d["key"]: d.get("label", d["key"]) for d in _NS.structure.get("divisions", [])}}
BLOCKED_EXT = {".html", ".htm", ".xhtml", ".svg", ".js", ".mjs", ".shtml"}           # never served, even as attachment
CATEGORIES = ["Remote desktop", "VPN", "Software", "Documents", "Forms", "Certificates", "Other"]
_lock = threading.Lock()
os.makedirs(STORE, exist_ok=True)


def _load():
    try:
        with open(INDEX) as f:
            return json.load(f)
    except Exception:
        return []


def _save(items):
    tmp = INDEX + ".tmp"
    with open(tmp, "w") as f:
        json.dump(items, f, indent=1)
    os.replace(tmp, INDEX)


def safe_name(n):
    n = os.path.basename((n or "").replace("\\", "/")).strip()
    n = re.sub(r"[^\w.\- ()+&,@]", "_", n)[:120].strip(" .")
    if not n:
        raise ConsoleError("The file needs a name.")
    if os.path.splitext(n)[1].lower() in BLOCKED_EXT:
        raise ConsoleError("Web pages and scripts that run in a browser (.html, .svg, .js) can't be published.")
    return n


def _clean_aud(a):
    a = [x for x in (a or ["all"]) if x in AUDIENCES]
    return ["all"] if not a or "all" in a else sorted(set(a))


def visible(role):
    return [f for f in _load() if role == "admin" or "all" in f["audience"] or role in f["audience"]]


def file_for(fid, role):
    f = next((x for x in visible(role) if x["id"] == fid), None)
    if not f:
        return None, None
    p = os.path.join(STORE, f["id"])
    return (f, p) if os.path.isfile(p) else (None, None)


def note_download(fid):
    with _lock:
        items = _load()
        for f in items:
            if f["id"] == fid:
                f["downloads"] = f.get("downloads", 0) + 1
        _save(items)


# ---------------------------------------------------------------- admin console
BUILTINS = None     # set by the portal: () -> [generated files] (ERP RemoteApp .rdp), shown read-only in the console


def listing(q=None):
    items = _load()
    gen = []
    try:
        gen = BUILTINS() if BUILTINS else []
    except Exception:
        gen = []
    return {"files": gen + items, "audiences": AUDIENCES, "categories": CATEGORIES, "max_bytes": MAX_BYTES,
            "counts": {"files": len(items), "bytes": sum(f["size"] for f in items), "downloads": sum(f.get("downloads", 0) for f in items)}}


GET_ROUTES = {"list": listing}


def upload(ctx, body):
    tmp = body.get("_tmp")
    tmp_root = os.path.realpath(tempfile.gettempdir())
    if not tmp or not isinstance(tmp, str) or not os.path.realpath(tmp).startswith(tmp_root + os.sep) or os.path.islink(tmp) or not os.path.isfile(tmp):
        raise ConsoleError("No file received.")
    try:
        name = safe_name(body.get("filename"))
        size = os.path.getsize(tmp)
        if size == 0:
            raise ConsoleError("The file is empty.")
        h = hashlib.sha256()
        with open(tmp, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        fid = secrets.token_hex(8)
        cat = body.get("category") if body.get("category") in CATEGORIES else "Other"
        rec = {"id": fid, "filename": name, "title": (body.get("title") or name)[:120], "description": (body.get("description") or "")[:500],
               "category": cat, "audience": _clean_aud(body.get("audience")), "size": size, "sha256": h.hexdigest(),
               "uploaded_by": ctx.actor, "uploaded": int(time.time()), "downloads": 0}
        os.replace(tmp, os.path.join(STORE, fid))
        with _lock:
            items = _load(); items.insert(0, rec); _save(items)
        ctx.audit("downloads.upload", name, audience=",".join(rec["audience"]), size=size)
        return {"ok": True, "file": rec}
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def update(ctx, body):
    fid, = need(body, "id")
    with _lock:
        items = _load()
        f = next((x for x in items if x["id"] == fid), None)
        if not f:
            raise ConsoleError("Unknown file.", 404)
        if "title" in body: f["title"] = (body["title"] or f["filename"])[:120]
        if "description" in body: f["description"] = (body["description"] or "")[:500]
        if "category" in body and body["category"] in CATEGORIES: f["category"] = body["category"]
        if "audience" in body: f["audience"] = _clean_aud(body["audience"])
        _save(items)
    ctx.audit("downloads.edit", f["filename"], audience=",".join(f["audience"]))
    return {"ok": True}


def delete(ctx, body):
    fid, = need(body, "id")
    with _lock:
        items = _load()
        f = next((x for x in items if x["id"] == fid), None)
        if not f:
            raise ConsoleError("Unknown file.", 404)
        _save([x for x in items if x["id"] != fid])
    try:
        os.remove(os.path.join(STORE, fid))
    except FileNotFoundError:
        pass
    ctx.audit("downloads.delete", f["filename"])
    return {"ok": True}


def refresh(ctx, body):
    return {"ok": True}


POST_ROUTES = {"upload": upload, "update": update, "delete": delete, "refresh": refresh}
