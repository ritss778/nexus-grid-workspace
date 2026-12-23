"""Knowledge hub: one search over everything written down — policies and SOPs, how-to guides, the document archive, runbooks, the wiki.
Each source is asked through its own function with the reader's own rights, so the hub can never show more than the source would.
Also the list behind the workspace launcher (Kasm)."""
import logging
import re
from concurrent.futures import ThreadPoolExecutor, wait

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session as DB

from . import authz, culture, documents_hub, gw, knowledge, runbooks, wiki
from .auth import current
from .db import SessionLocal, get_db

log = logging.getLogger("nexus.hub")
router = APIRouter(prefix="/api/hub")
_pool = ThreadPoolExecutor(8, thread_name_prefix="hub")
SOURCES = {"policy": "Policies & SOPs", "guide": "How-to guides", "document": "Documents", "wiki": "Wiki", "runbook": "Runbooks"}


def _short(s, n=220):
    s = re.sub(r"\s+", " ", re.sub(r"[#*`>|]", " ", s or "")).strip()
    return s[:n] + ("…" if len(s) > n else "")


def _near(text, words, n=220):
    """The piece of the text around the first word that was searched for."""
    t = re.sub(r"\s+", " ", re.sub(r"[#*`>|]", " ", text or "")).strip()
    at = min((i for i in (t.lower().find(w) for w in words) if i >= 0), default=0)
    a = max(0, at - 60)
    return ("…" if a else "") + _short(t[a:], n)


def _hits(rows, words, title, body):
    """Every word must be there; a word in the title counts five times."""
    out = []
    for r in rows:
        t, b = (title(r) or "").lower(), (body(r) or "").lower()
        if all(w in t or w in b for w in words):
            out.append((sum(5 * t.count(w) + min(b.count(w), 10) for w in words), r))
    return [r for _, r in sorted(out, key=lambda x: -x[0])]


def _guides(p):
    return [d for d in knowledge._load_docs() if d["kind"] == "guide" and knowledge._guide_allowed(d, p)]


def _find(p, words, q):
    def policies():
        with SessionLocal() as db:
            rows = [x for x in culture.policies(p, db)["items"] if x["active"]]
        return [{"id": str(x["id"]), "title": x["title"], "text": _near(f"{x['summary']} {x['body']}", words), "to": f"/policies?p={x['id']}", "tag": x["category"]}
                for x in _hits(rows, words, lambda x: x["title"], lambda x: f"{x['summary']} {x['body']}")]

    def guides():
        return [{"id": d["title"], "title": d["title"], "text": _near(d["text"], words), "to": d["url"], "tag": d["cat"]} for d in _hits(_guides(p), words, lambda d: d["title"], lambda d: d["text"])]

    def documents():
        if not authz.can(p, "tab:home"):
            return []
        with SessionLocal() as db:
            rows, _ = documents_hub._find(p, db, q, size=8)
        return [{"id": str(x["id"]), "title": x.get("title") or f"Document {x['id']}", "text": _short(re.sub(r"<[^>]+>", " ", (x.get("__search_hit__") or {}).get("highlights") or x.get("content") or "")),
                 "to": f"/documents?doc={x['id']}", "tag": documents_hub.DIVISIONS.get(lab[0], "") if lab else "Without a label"} for x, lab, _ in rows]

    def pages():
        return [{"id": str(x["id"]), "title": x["name"], "text": x["preview"], "to": f"/docs?p={x['id']}" if x["type"] == "page" else f"/docs?b={x['id']}", "tag": x["book"]} for x in wiki.search(q, p)["results"]]

    def books():
        if not (p.superadmin or authz.can(p, "feature:estate")):
            return []
        with SessionLocal() as db:
            rows = runbooks._all(db)
        return [{"id": r["id"], "title": r["title"], "text": _near(r["body"], words), "to": f"/runbooks?open={r['id']}", "tag": ", ".join(r.get("tags") or [])[:60]} for r in _hits(rows, words, lambda r: r["title"], lambda r: r["body"] + " " + " ".join(r.get("tags") or []))]
    return {"policy": policies, "guide": guides, "document": documents, "wiki": pages, "runbook": books}


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=120), p: authz.Principal = Depends(current)):
    words = [w for w in re.findall(r"[\w'’-]{2,}", q.lower())][:8]
    if not words:
        return {"groups": [], "missing": []}
    futs = {k: _pool.submit(fn) for k, fn in _find(p, words, q).items()}
    wait(list(futs.values()), timeout=12)
    groups, missing = [], []
    for k, f in futs.items():
        try:
            rows = f.result(timeout=0)
        except Exception as e:                       # one silent source must not hide the others: say which one is missing
            log.info("hub %s: %s", k, getattr(e, "detail", e))
            missing.append(SOURCES[k])
            continue
        if rows:
            groups.append({"key": k, "name": SOURCES[k], "total": len(rows), "items": rows[:8]})
    return {"groups": groups, "missing": missing}


@router.get("")
def home(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    pol = [x for x in culture.policies(p, db)["items"] if x["active"]]
    guides = _guides(p)
    cats = {}
    for d in guides:
        cats[d["cat"] or "Other"] = cats.get(d["cat"] or "Other", 0) + 1
    try:
        rows, total = documents_hub._find(p, db, size=6)
        docs = {"total": total, "items": [{"id": x["id"], "title": x.get("title") or f"Document {x['id']}", "to": f"/documents?doc={x['id']}", "added": str(x.get("added") or "")[:10]} for x, _, _ in rows]}
    except HTTPException:
        docs = {"total": None, "items": []}
    try:
        w = wiki.home(p)
        wk = {"total": len(w["books"]), "items": [{"id": x["id"], "title": x["name"], "to": f"/docs?p={x['id']}", "tag": x["book"]} for x in w["recent"][:6]]}
    except HTTPException:
        wk = {"total": None, "items": []}
    return {"to_read": [{"id": x["id"], "title": x["title"], "to": f"/policies?p={x['id']}"} for x in pol if x["requires_ack"] and not x["acked"]],
            "policies": {"total": len(pol), "categories": sorted({x["category"] for x in pol})}, "guides": {"total": len(guides), "categories": [{"name": k, "count": v} for k, v in sorted(cats.items(), key=lambda x: -x[1])]},
            "documents": docs, "wiki": wk, "runbooks": bool(p.superadmin or authz.can(p, "feature:estate"))}


# ------------------------------------------------------------------ workspaces (Kasm)
@router.get("/workspaces")
def workspaces(p: authz.Principal = Depends(current)):
    """What the launcher shows. Today Kasm has no workspace installed, so the page says so instead of offering a dead button."""
    if not authz.can(p, "console:kasm"):
        raise HTTPException(403, "Workspaces are for IT.")
    r = gw.call("kasm", "POST", "/admin/get_images", json={})
    if r.status_code != 200:
        raise HTTPException(502, "The workspace server is not answering.")
    items = [{"id": i.get("image_id", ""), "name": i.get("friendly_name") or i.get("name", ""), "text": (i.get("description") or "")[:200], "cores": i.get("cores"),
              "memory_gb": round((i.get("memory") or 0) / 1e9, 1)} for i in r.json().get("images", []) if i.get("enabled")]
    return {"items": sorted(items, key=lambda i: i["name"].lower()), "installed": len(items), "manage": "/consoles/kasm"}
