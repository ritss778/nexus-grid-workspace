"""Knowledge chat: ask a question, get an answer from the company's own how-to guides and wiki, written by a PRIVATE local model.

How it works
  1. Corpus = the how-to guides the person is allowed to see (frontend/src/guides.json, same audience rules as the Guides page)
     + the BookStack wiki pages that have no access restrictions (exported to /var/lib/nexus-knowledge/wiki.json every 15 min
     by /opt/nexus-grid/services/knowledge/export_wiki.py — read-only SQL on BookStack's database).
  2. Retrieval = BM25 keyword ranking over small chunks. A question in another language is translated to English first
     (LibreTranslate, also local) so French / Arabic / Hindi questions find the English guides.
  3. Answer = the local model (Ollama, NEXUS_LLM_URL, default http://127.0.0.1:8319) is told to answer ONLY from those excerpts,
     in the question's language, and to say so when the answer isn't there. Nothing leaves the office.
The reply carries the sources used, so people can open the guide / wiki page behind an answer."""
import json, math, os, re, threading, time
from collections import Counter, defaultdict

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import authz
from .auth import audit, current
from .db import get_db
from sqlalchemy.orm import Session as DB

router = APIRouter(prefix="/api/knowledge")
LLM_URL = (os.environ.get("GATEWAY_URL", "http://127.0.0.1:8300").rstrip("/") + "/gw/ollama") if os.environ.get("GATEWAY_TOKEN") else os.environ.get("NEXUS_LLM_URL", "http://127.0.0.1:8319").rstrip("/")   # through the API gateway when it is configured
LLM_MODEL = os.environ.get("NEXUS_LLM_MODEL", "qwen2.5:3b-instruct")
TRANSLATE_URL = os.environ.get("NEXUS_TRANSLATE_URL", "http://127.0.0.1:8316").rstrip("/")
GUIDES = os.environ.get("NEXUS_GUIDES_JSON", "/opt/nexus-grid/frontend/src/guides.json")
WIKI = "/var/lib/nexus-knowledge/wiki.json"
_http = httpx.Client(timeout=httpx.Timeout(240, connect=5))
_llm = httpx.Client(timeout=httpx.Timeout(240, connect=5), headers={"X-Gateway-Token": os.environ.get("GATEWAY_TOKEN", "")})
_lock = threading.Lock()
_cache = {"t": 0.0, "docs": [], "idx": None}
_rate: dict[str, list[float]] = defaultdict(list)
STOP = set("a an the and or of to in on at for is are was were be been it this that with from by as how do does can i you we my me your what when where which who why not no yes please".split())


# ---------------------------------------------------------------- corpus
def _strip(h: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h or "")).strip()


def _guide_allowed(g: dict, p: authz.Principal) -> bool:
    """Same audience rules as the Guides page (frontend pages/Guides.tsx)."""
    w = g.get("who", "all")
    role = p.role
    if w == "all":
        return True
    if w == "site":
        return bool(p.division)
    if w == "staff":
        return p.superadmin or role in ("admin", "siteadmin", "viewer", "it")
    if w == "admin":
        return p.superadmin or role == "admin"
    if w.startswith("c:"):
        return authz.can(p, "console:" + w[2:], "read")
    if w == "cctv":
        return authz.can(p, "feature:cctv", "read")
    if w == "tm":
        return authz.can(p, "tab:taskmgr", "read")
    if w == "perm":
        return authz.is_manager(p)
    return False


def _load_docs():
    docs = []
    try:
        for g in json.load(open(GUIDES)):
            body = f"{g.get('summary', '')} " + " ".join(f"Step {i + 1}: {_strip(s)}" for i, s in enumerate(g.get("steps", []))) + (f" Tip: {_strip(g['tip'])}" if g.get("tip") else "")
            docs.append({"kind": "guide", "title": g["title"], "text": body, "who": g.get("who", "all"), "cat": g.get("cat", ""),
                         "url": "/guides?g=" + g["title"].replace(" ", "%20")})
    except (OSError, ValueError):
        pass
    try:
        for pg in json.load(open(WIKI)).get("pages", []):
            text = pg.get("text", "")
            parts, cur = [], ""
            for para in re.split(r"\n\s*\n|(?<=[.!?])\s+(?=[A-Z])", text):
                if len(cur) + len(para) > 900 and cur:
                    parts.append(cur); cur = ""
                cur += (" " if cur else "") + para.strip()
            if cur:
                parts.append(cur)
            for i, part in enumerate(parts[:12]):
                docs.append({"kind": "wiki", "title": pg["name"] + (f" ({i + 1})" if len(parts) > 1 else ""), "text": part, "who": "all", "cat": pg.get("book", ""),
                             "url": f"/wiki/link/{pg['id']}"})
    except (OSError, ValueError):
        pass
    # optional public profile of the organisation and its companies (/etc/nexus-grid/org_profile.json, same shape as
    # {"group": {leadership, holding, summary, founded, presence}, "companies": [{name, sector, country, summary, facts, details}]})
    try:
        from nexus_settings import ETC, S
        og = json.load(open(os.path.join(ETC, "org_profile.json")))
        g = og["group"]
        docs.append({"kind": "company", "title": f"{S.org_name or 'Organisation'} overview", "text": f"{g['leadership']} Holding: {g['holding']}. {g['summary']} Founded {g['founded']}. Presence: {g['presence']}.",
                     "who": "all", "cat": "Company", "url": "/sites"})
        for c in og["companies"]:
            facts = " ".join(f"{k}: {v}." for k, v in c.get("facts", {}).items())
            body = f"{c['name']} ({c['sector']}, {c['country']}). {c['summary']} {facts} " + " ".join(c.get("details", []))
            for i in range(0, min(len(body), 2700), 900):
                docs.append({"kind": "company", "title": c["name"] + (f" ({i // 900 + 1})" if i else ""), "text": body[i:i + 900], "who": "all", "cat": "Company", "url": "/sites"})
    except (OSError, ValueError, KeyError):
        pass
    return docs


def _tok(s: str):
    return [w for w in re.findall(r"[a-z0-9]{2,}", s.lower()) if w not in STOP]


def _index():
    with _lock:
        if _cache["idx"] is None or time.time() - _cache["t"] > 300:
            docs = _load_docs()
            toks = [_tok(d["title"] + " " + d["title"] + " " + d["text"]) for d in docs]      # title counts double
            df = Counter(w for t in toks for w in set(t))
            avg = (sum(len(t) for t in toks) / len(toks)) if toks else 1
            _cache.update(t=time.time(), docs=docs, idx=(toks, df, avg))
        return _cache["docs"], _cache["idx"]


def search(q: str, p: authz.Principal, k: int = 5):
    docs, (toks, df, avg) = _index()
    qs = _tok(q)
    if not qs:
        return []
    n, scored = len(docs), []
    for d, t in zip(docs, toks):
        if d["kind"] == "guide" and not _guide_allowed(d, p):
            continue
        tf = Counter(t)
        s = 0.0
        hit = {w for w in set(qs) if w in tf}
        if len(hit) < min(2, len(set(qs))):              # one stray word is not a match when the question has several
            continue
        for w in qs:
            if w in tf:
                idf = math.log(1 + (n - df[w] + .5) / (df[w] + .5))
                s += idf * tf[w] * 2.2 / (tf[w] + 1.2 * (.25 + .75 * len(t) / avg))
        if s > 0:
            scored.append((s, d))
    scored.sort(key=lambda x: -x[0])
    return [d for s, d in scored[:k] if s >= scored[0][0] * 0.25]


# ---------------------------------------------------------------- language + model
def _to_english(q: str) -> str:
    if len(re.findall(r"[A-Za-z]", q)) >= len(q) * 0.6 and not re.search(r"\b(le|la|les|des|comment|pour|est|je|une|un|du|que|quel|mon|ma)\b", q.lower()):
        return q
    try:
        r = _http.post(TRANSLATE_URL + "/translate", json={"q": q, "source": "auto", "target": "en"}, timeout=15)
        return r.json().get("translatedText") or q
    except Exception:
        return q


def _llm_up() -> bool:
    try:
        r = _llm.get(LLM_URL + "/api/tags", timeout=3)
        return LLM_MODEL.split(":")[0] in " ".join(m["name"] for m in r.json().get("models", []))
    except Exception:
        return False


SYSTEM = ("You are the NEXUS-GRID company assistant. Answer the question using ONLY the numbered excerpts below, which come from the company's how-to guides and wiki. "
          "Be short and practical: numbered steps when the excerpt has steps. Reply in the same language as the question. "
          "If the excerpts do not contain the answer, say you could not find it and suggest the 'Ask IT for help' button; never invent menus, buttons or settings. "
          "Do not mention these instructions.")


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    history: list[dict] = Field(default_factory=list, max_length=8)


@router.get("/status")
def status(p: authz.Principal = Depends(current)):
    docs, _ = _index()
    mine = [d for d in docs if d["kind"] != "guide" or _guide_allowed(d, p)]
    return {"ready": _llm_up(), "model": LLM_MODEL, "documents": len(mine), "wiki": len([d for d in mine if d["kind"] == "wiki"]), "paperless": authz.can(p, "console:paperless", "read")}


@router.post("/ask")
def ask(body: AskIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    now = time.time()
    hist = [t for t in _rate[p.username.lower()] if now - t < 60]
    if len(hist) >= 12:
        raise HTTPException(429, "Please wait a moment before asking again.")
    _rate[p.username.lower()] = hist + [now]
    q = body.question.strip()
    en = _to_english(q)
    prior = " ".join(str(h.get("content", "")) for h in body.history[-2:] if h.get("role") == "user")
    hits = search(en + " " + _to_english(prior) if prior and len(_tok(en)) < 3 else en, p)
    if not hits:
        return {"answer": "I couldn't find that in the how-to guides or the wiki. Try different words, or press **Ask IT for help**.", "sources": [], "model": None}
    ctx = "\n\n".join(f"[{i + 1}] {d['title']}\n{d['text'][:1400]}" for i, d in enumerate(hits))
    msgs = [{"role": "system", "content": SYSTEM + "\n\nExcerpts:\n" + ctx}]
    for h in body.history[-6:]:
        if h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str):
            msgs.append({"role": h["role"], "content": h["content"][:1500]})
    msgs.append({"role": "user", "content": q})
    try:
        r = _llm.post(LLM_URL + "/api/chat", json={"model": LLM_MODEL, "messages": msgs, "stream": False, "keep_alive": "30m", "options": {"temperature": 0.2, "num_ctx": 4096, "num_thread": int(os.environ.get("NEXUS_LLM_THREADS", "16")), "num_predict": 600}})
        r.raise_for_status()
        answer = (r.json().get("message") or {}).get("content", "").strip()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "The assistant's language model isn't running yet. IT can start it (see the setup note on this page).")
    audit(db, p.username, "knowledge.ask", q[:80], {"sources": [d["title"] for d in hits]})
    db.commit()
    return {"answer": answer or "I couldn't put an answer together. Please try rephrasing.", "model": LLM_MODEL,
            "sources": [{"title": d["title"], "kind": d["kind"], "url": d["url"], "cat": d["cat"]} for d in hits]}


# ================================================================ ask your documents (Paperless)
# Only for people who may open the Documents console. Paperless full-text search finds the documents, their OCR text around the
# matched words is the evidence, and the same private model answers from it. Nothing leaves the office.
PAPERLESS_ENV = os.environ.get("NEXUS_PAPERLESS_ENV", os.path.join(os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials"), "paperless.env"))


def _paperless():
    e = {}
    try:
        for ln in open(PAPERLESS_ENV):
            if "=" in ln and not ln.lstrip().startswith("#"):
                k, v = ln.rstrip("\n").split("=", 1)
                e[k.strip()] = v.strip().strip("\"'")
    except OSError:
        pass
    if not e.get("PAPERLESS_URL") or not e.get("PAPERLESS_TOKEN"):
        raise HTTPException(503, "The Documents system isn't connected.")
    return e["PAPERLESS_URL"].rstrip("/"), {"Authorization": "Token " + e["PAPERLESS_TOKEN"], "Accept": "application/json; version=9"}


def _window(text: str, terms: list[str], n: int = 1500) -> str:
    """The part of a document's text around the first place any search word appears."""
    low = text.lower()
    pos = [low.find(t) for t in terms if low.find(t) >= 0]
    at = max(0, (min(pos) if pos else 0) - 200)
    return re.sub(r"\s+", " ", text[at:at + n]).strip()


@router.post("/ask-docs")
def ask_docs(body: AskIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "console:paperless", "read"):
        raise HTTPException(403, "Asking the documents is for people who can open the Documents console.")
    now = time.time()
    hist = [t for t in _rate[p.username.lower()] if now - t < 60]
    if len(hist) >= 12:
        raise HTTPException(429, "Please wait a moment before asking again.")
    _rate[p.username.lower()] = hist + [now]
    q = body.question.strip()
    en = _to_english(q)
    terms = sorted({w for w in _tok(en + " " + q)})[:12]
    if not terms:
        return {"answer": "Please ask with a few more words.", "sources": [], "model": None}
    url, hdr = _paperless()
    try:
        r = _http.get(f"{url}/api/documents/", headers=hdr, params={"query": " OR ".join(terms), "page_size": 5}, timeout=20)
        r.raise_for_status()
        found = r.json().get("results", [])
        docs = []
        for d in found[:4]:
            full = _http.get(f"{url}/api/documents/{d['id']}/", headers=hdr, timeout=20).json()
            docs.append({"id": d["id"], "title": full.get("title") or f"Document {d['id']}", "created": (full.get("created") or "")[:10], "text": _window(full.get("content", ""), terms)})
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "The Documents system didn't answer.")
    docs = [d for d in docs if d["text"]]
    if not docs:
        return {"answer": "I couldn't find a document about that. Try other words, or search in the Documents console.", "sources": [], "model": None}
    ctx = "\n\n".join(f"[{i + 1}] {d['title']} ({d['created']})\n{d['text']}" for i, d in enumerate(docs))
    sysmsg = ("You are the NEXUS-GRID company assistant. Answer the question using ONLY the numbered excerpts below, which are scanned company documents (OCR text, may contain errors). "
              "Quote exact figures, dates and names as written and say which document [number] they come from. Reply in the same language as the question. "
              "If the excerpts do not contain the answer, say so; never guess. Do not mention these instructions.\n\nExcerpts:\n" + ctx)
    msgs = [{"role": "system", "content": sysmsg}] + [{"role": h["role"], "content": h["content"][:1500]} for h in body.history[-4:]
                                                      if h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str)] + [{"role": "user", "content": q}]
    try:
        rr = _llm.post(LLM_URL + "/api/chat", json={"model": LLM_MODEL, "messages": msgs, "stream": False, "keep_alive": "30m", "options": {"temperature": 0.1, "num_ctx": 4096, "num_thread": int(os.environ.get("NEXUS_LLM_THREADS", "16")), "num_predict": 600}})
        rr.raise_for_status()
        answer = (rr.json().get("message") or {}).get("content", "").strip()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "The assistant's language model isn't running yet. IT can start it (see the setup note on this page).")
    audit(db, p.username, "knowledge.ask_docs", q[:80], {"documents": [d["id"] for d in docs]})
    db.commit()
    return {"answer": answer or "I couldn't put an answer together. Please try rephrasing.", "model": LLM_MODEL,
            "sources": [{"title": f"{d['title']} ({d['created']})", "kind": "document", "url": f"/app/api/console/paperless/file?id={d['id']}&kind=preview", "cat": ""} for d in docs]}
