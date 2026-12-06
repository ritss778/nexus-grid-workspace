# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Documents console — Paperless-ngx, the scanned-paper archive with OCR and full-text search.
Through the REST API with the dashboard's own Paperless account (token in /etc/nexus-grid/credentials/paperless.env: PAPERLESS_URL,
PAPERLESS_TOKEN — from nexus-setup). Read: statistics, inbox, documents (full-text search), tags, correspondents,
document types, storage paths, processing tasks. Change: title / correspondent / type / tags / date, mark inbox items done,
upload a file. View / download a document through the dashboard (the file is passed through, never stored here)."""
import base64, json, re, urllib.error, urllib.parse, urllib.request, uuid
from consoles import ConsoleError, Cache, env_file, need

cache = Cache(60)
MAX_FILE = 30 * 2**20


def _cfg():
    e = env_file("paperless.env")
    if not e.get("PAPERLESS_TOKEN"):
        raise ConsoleError("Paperless isn't connected yet — add it in nexus-setup (Document archive).", 503)
    return e.get("PAPERLESS_URL", "").rstrip("/"), e["PAPERLESS_TOKEN"]


def _api(method, path, body=None, raw=False, timeout=30, ctype=None):
    url, tok = _cfg()
    data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
    req = urllib.request.Request(url + "/api/" + path.lstrip("/"), data=data, method=method,
                                 headers={"Authorization": "Token " + tok, "Accept": "application/json; version=9",
                                          **({"Content-Type": ctype or "application/json"} if data is not None else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = r.read()
            return (out, r.headers.get("Content-Type", ""), r.headers.get("Content-Disposition", "")) if raw else (json.loads(out) if out else None)
    except urllib.error.HTTPError as e:
        msg = e.read().decode("utf-8", "replace")[:300]
        if e.code in (401, 403):
            raise ConsoleError("Paperless refused the dashboard's token (re-run the connect script).", 502)
        raise ConsoleError(f"Paperless said {e.code}: {msg}", 400 if e.code < 500 else 502)
    except (urllib.error.URLError, OSError) as e:
        raise ConsoleError(f"Paperless didn't answer ({getattr(e, 'reason', e)}).", 503)


def _all(path, limit=1000):
    out, page = [], 1
    while len(out) < limit:
        d = _api("GET", f"{path}{'&' if '?' in path else '?'}page={page}&page_size=250")
        out += d.get("results", [])
        if not d.get("next"):
            break
        page += 1
    return out


def _lookups():
    def load():
        return {k: {x["id"]: x for x in _all(f"{k}/?ordering=name")} for k in ("tags", "correspondents", "document_types", "storage_paths")}
    return cache.get("lookups", load)


def _doc(d, L):
    return {"id": d["id"], "title": d.get("title") or f"Document {d['id']}", "created": d.get("created"), "added": d.get("added"),
            "correspondent": (L["correspondents"].get(d.get("correspondent")) or {}).get("name", ""), "correspondent_id": d.get("correspondent"),
            "type": (L["document_types"].get(d.get("document_type")) or {}).get("name", ""), "type_id": d.get("document_type"),
            "tags": [(L["tags"].get(t) or {}).get("name", str(t)) for t in d.get("tags", [])], "tag_ids": d.get("tags", []),
            "inbox": any((L["tags"].get(t) or {}).get("is_inbox_tag") for t in d.get("tags", [])),
            "path": (L["storage_paths"].get(d.get("storage_path")) or {}).get("name", ""), "asn": d.get("archive_serial_number"),
            "pages": d.get("page_count"), "file": d.get("original_file_name") or "", "snippet": ((d.get("__search_hit__") or {}).get("highlights") or "")[:300],
            "notes": len(d.get("notes") or []), "mime": d.get("mime_type") or ""}


def overview(q=None):
    def load():
        st = _api("GET", "statistics/") or {}
        L = _lookups()
        recent = _api("GET", "documents/?ordering=-added&page_size=60&truncate_content=true").get("results", [])
        inbox_ids = [t for t, v in L["tags"].items() if v.get("is_inbox_tag")]
        inbox = _api("GET", f"documents/?tags__id__in={','.join(map(str, inbox_ids))}&page_size=100&ordering=-added&truncate_content=true").get("results", []) if inbox_ids else []
        tasks = (_api("GET", "tasks/?acknowledged=false") or [])
        tasks = tasks.get("results", tasks) if isinstance(tasks, dict) else tasks
        try:
            ver = _api("GET", "remote_version/") or {}
        except ConsoleError:
            ver = {}
        return {"stats": {"documents": st.get("documents_total"), "inbox": st.get("documents_inbox"), "characters": st.get("character_count"),
                          "tags": len(L["tags"]), "correspondents": len(L["correspondents"]), "types": len(L["document_types"]),
                          "files_by_type": st.get("document_file_type_counts") or []},
                "recent": [_doc(d, L) for d in recent], "inbox": [_doc(d, L) for d in inbox],
                "tags": [{"id": t["id"], "name": t["name"], "count": t.get("document_count", 0), "color": t.get("color"), "inbox": t.get("is_inbox_tag")} for t in L["tags"].values()],
                "correspondents": [{"id": c["id"], "name": c["name"], "count": c.get("document_count", 0), "last": c.get("last_correspondence")} for c in L["correspondents"].values()],
                "types": [{"id": c["id"], "name": c["name"], "count": c.get("document_count", 0)} for c in L["document_types"].values()],
                "paths": [{"id": c["id"], "name": c["name"], "path": c.get("path"), "count": c.get("document_count", 0)} for c in L["storage_paths"].values()],
                "tasks": [{"id": t.get("id"), "file": t.get("task_file_name") or "", "status": t.get("status"), "result": (t.get("result") or "")[:300],
                           "created": t.get("date_created"), "doc": t.get("related_document")} for t in (tasks or [])[:100]],
                "web": "", "update": ver.get("update_available") and ver.get("version")}
    return cache.get("ov", load)


def search(q):
    text = ((q or {}).get("q", [""]) if isinstance((q or {}).get("q"), list) else [(q or {}).get("q", "")])[0].strip()[:200]
    L = _lookups()
    path = f"documents/?query={urllib.parse.quote(text)}&page_size=100" if text else "documents/?ordering=-created&page_size=100"
    docs = []
    for page in range(1, 4):                 # newest 750 — the card list filters them as you type
        r = _api("GET", f"{path}&truncate_content=true&page={page}".replace("page_size=100", "page_size=250"))
        docs += r.get("results", [])
        if not r.get("next"):
            break
    return {"documents": [_doc(d, L) for d in docs], "q": text, "tags": [{"id": t["id"], "name": t["name"], "inbox": t.get("is_inbox_tag")} for t in L["tags"].values()]}


def options(q=None):
    L = _lookups()
    return {k: [[str(i), v["name"]] for i, v in sorted(L[k].items(), key=lambda kv: kv[1]["name"].lower())] for k in L}


def file(q):
    """{id, kind: preview|download|thumb} → the file, base64 (the web app turns it back into a download / inline view)."""
    g = lambda k, d="": ((q or {}).get(k, [d]) if isinstance((q or {}).get(k), list) else [(q or {}).get(k, d)])[0]
    did = int(g("id") or 0)
    kind = g("kind", "preview")
    if kind not in ("preview", "download", "thumb"):
        raise ConsoleError("Bad file kind.")
    data, ct, cd = _api("GET", f"documents/{did}/{kind}/", raw=True, timeout=60)
    if len(data) > MAX_FILE:
        raise ConsoleError("That file is too big to open here — use Paperless itself.", 413)
    name = (re.search(r'filename="?([^";]+)', cd or "") or [None, f"document-{did}"])[1]
    return {"__raw__": base64.b64encode(data).decode(), "ct": ct or "application/octet-stream", "name": name, "inline": kind != "download"}


GET_ROUTES = {"overview": overview, "search": search, "options": options, "file": file}


def edit(ctx, b):
    did = int(need(b, "id")[0])
    ch = {}
    if b.get("title"):
        ch["title"] = str(b["title"]).strip()[:128]
    for k, f in (("correspondent", "correspondent"), ("type", "document_type")):
        if k in b:
            ch[f] = int(b[k]) if str(b[k]).isdigit() else None
    if b.get("created") and re.match(r"^\d{4}-\d{2}-\d{2}$", str(b["created"])):
        ch["created"] = str(b["created"])
    if "tags" in b and isinstance(b["tags"], list):
        ch["tags"] = [int(t) for t in b["tags"] if str(t).isdigit()]
    if not ch:
        raise ConsoleError("Nothing to change.")
    _api("PATCH", f"documents/{did}/", ch)
    ctx.audit("paperless.edit", did, fields=sorted(ch))
    cache.clear()
    return {"ok": True}


def add_tag(ctx, b):
    did, tag = int(need(b, "id")[0]), int(need(b, "tag")[0])
    _api("POST", "documents/bulk_edit/", {"documents": [did], "method": "add_tag", "parameters": {"tag": tag}})
    ctx.audit("paperless.tag", did, tag=tag)
    cache.clear()
    return {"ok": True}


def inbox_done(ctx, b):
    """Take the inbox tag(s) off — the document has been checked."""
    ids = [int(i) for i in (b.get("ids") or [b.get("id")]) if str(i).isdigit()]
    if not ids:
        raise ConsoleError("Pick a document.")
    L = _lookups()
    for t in [t for t, v in L["tags"].items() if v.get("is_inbox_tag")]:
        _api("POST", "documents/bulk_edit/", {"documents": ids, "method": "remove_tag", "parameters": {"tag": t}})
    ctx.audit("paperless.inbox_done", ",".join(map(str, ids)))
    cache.clear()
    return {"ok": True}


def ack_task(ctx, b):
    ids = [int(i) for i in (b.get("ids") or [b.get("id")]) if str(i).isdigit()]
    _api("POST", "tasks/acknowledge/", {"tasks": ids})
    cache.clear()
    return {"ok": True}


def upload(ctx, b):
    """{name, data(base64), title?} → Paperless consumes it (OCR, matching rules) and it appears in the inbox."""
    name = re.sub(r'[\r\n"\\/]', "_", str(need(b, "name")[0]))[:200]
    try:
        data = base64.b64decode(str(need(b, "data")[0]), validate=True)
    except ValueError:
        raise ConsoleError("The file didn't upload properly.")
    if len(data) > MAX_FILE:
        raise ConsoleError("Files up to 30 MB.")
    bd = uuid.uuid4().hex
    parts = [f'--{bd}\r\nContent-Disposition: form-data; name="document"; filename="{name}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode() + data + b"\r\n"]
    if b.get("title"):
        parts.append(f'--{bd}\r\nContent-Disposition: form-data; name="title"\r\n\r\n{str(b["title"])[:128]}\r\n'.encode())
    body = b"".join(parts) + f"--{bd}--\r\n".encode()
    task = _api("POST", "documents/post_document/", body, ctype=f"multipart/form-data; boundary={bd}", timeout=120)
    ctx.audit("paperless.upload", name, size=len(data))
    cache.clear()
    return {"ok": True, "task": task, "message": f"{name} sent to Paperless — it shows up in the inbox after OCR (usually under a minute)."}


POST_ROUTES = {"edit": edit, "add_tag": add_tag, "inbox_done": inbox_done, "ack_task": ack_task, "upload": upload,
               "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
