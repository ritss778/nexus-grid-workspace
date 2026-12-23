"""Search by meaning for KILO, over what is written down: how-to guides, company pages, wiki, policies, the document archive.

ACCESS FIRST: the list of passages is always built with the reader's own rights, and only then compared with the question. A passage the
reader may not open is never scored, never sent to the AI model and never named. Archive documents are checked once more against the
archive itself right before their text is used.
Vectors (from the company's own AI server) are stored under the hash of the text; the text itself is never copied: it is read from its source."""
import hashlib
import logging
import math
import re
import threading
import time
from array import array

from fastapi import HTTPException
from sqlalchemy import Integer, LargeBinary, String, delete, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import culture, documents_hub, knowledge
from .db import Base, session_scope

log = logging.getLogger("nexus.kilosearch")
MODEL, PART, ENOUGH = "nomic-embed-text", 1100, 0.62
_vec: dict[str, array] = {}
_lock = threading.Lock()


class KiloVector(Base):
    __tablename__ = "kilo_vectors"
    sha: Mapped[str] = mapped_column(String(64), primary_key=True)
    vec: Mapped[bytes] = mapped_column(LargeBinary)


class KiloDocPart(Base):
    """Which part of which archive document a vector belongs to. No text."""
    __tablename__ = "kilo_doc_parts"
    id: Mapped[int] = mapped_column(primary_key=True)
    doc_id: Mapped[int] = mapped_column(Integer, index=True)
    start: Mapped[int] = mapped_column(Integer)
    sha: Mapped[str] = mapped_column(String(64), index=True)
    modified: Mapped[str] = mapped_column(String(40), default="")


def _sha(t):
    return hashlib.sha256(t.encode()).hexdigest()


def _flat(t):
    return re.sub(r"\s+", " ", t or "").strip()


def _parts(t):
    t = _flat(t)
    return [(i, t[i:i + PART]) for i in range(0, min(len(t), 60 * PART), PART - 150)] if t else []


def _embed(texts: list[str], kind: str) -> list[array]:
    r = knowledge._llm.post(knowledge.LLM_URL + "/api/embed", json={"model": MODEL, "input": [f"search_{kind}: {t}" for t in texts], "keep_alive": "30m", "options": {"num_thread": 16}}, timeout=60 if kind == "document" else 6)
    r.raise_for_status()
    out = []
    for v in r.json()["embeddings"]:
        n = math.sqrt(math.sumprod(v, v)) or 1.0
        out.append(array("f", (x / n for x in v)))
    return out


def _policy_parts(items):
    return [{"kind": "policy", "title": x["title"], "text": t, "url": f"/policies?p={x['id']}"} for x in items if x["active"] for _, t in _parts(f"{x['title']}. {x['summary']} {x['body']}")]


def _written(p, db) -> list[dict]:
    """Every passage this person may read, except the archive."""
    out = [{"kind": d["kind"], "title": d["title"], "text": d["text"], "url": d["url"]} for d in knowledge.readable(p)]
    return out + _policy_parts(culture.policies(p, db)["items"])


def find(p, db: DB, q: str, k: int = 3) -> list[dict]:
    """The best passages for a question. Falls back to word search when the AI server is away."""
    rows = _written(p, db)
    words = knowledge.search(q, p, k=k)
    try:
        qv = _embed([q[:500]], "query")[0]
    except Exception:
        return [{"kind": d["kind"], "title": d["title"], "text": d["text"][:PART], "url": d["url"]} for d in words]
    exact = {(d["title"], d["text"]) for d in words}
    scored = []
    for d in rows:
        v = _vec.get(_sha(d["text"]))
        s = math.sumprod(qv, v) if v is not None else 0.0
        if (d["title"], d["text"]) in exact:
            s = s + 0.05 if v is not None else ENOUGH            # the words match too (or: not learned yet, so the words decide)
        if s >= ENOUGH:
            scored.append((s, d))
    if p.role != "none" or p.superadmin:
        scored += _archive(p, db, qv, k)
    scored.sort(key=lambda x: -x[0])
    out, seen = [], set()
    for s, d in scored:
        base = re.sub(r" \(\d+\)$", "", d["title"])
        if base in seen or s < scored[0][0] - 0.06:             # only what is nearly as good as the best
            continue
        seen.add(base)
        out.append({**d, "text": d["text"][:PART], "score": round(s, 3)})
        if len(out) == k:
            break
    return out


def _archive(p, db, qv, k):
    ids = db.scalar(select(KiloDocPart.id).limit(1))
    if ids is None:
        return []
    try:
        ok, L, own = documents_hub.allowed(p), documents_hub.labels(), documents_hub._mine(p, db)
        mine: set[int] | None = None
        if ok is not None:
            if not ok:
                return []
            page, mine = 1, set(own)
            while True:                                        # the archive says which documents carry a label this person may read
                r = documents_hub._pl("GET", "/documents/", params={"page": page, "page_size": 500, "fields": "id", "tags__id__in": ",".join(str(L[x]) for x in sorted(ok))}).json()
                mine |= {x["id"] for x in r.get("results", [])}
                if not r.get("next"):
                    break
                page += 1
    except HTTPException:
        return []
    cand = []
    for did, start, sha in db.execute(select(KiloDocPart.doc_id, KiloDocPart.start, KiloDocPart.sha)):
        if (mine is None or did in mine) and (v := _vec.get(sha)) is not None:
            s = math.sumprod(qv, v)
            if s >= ENOUGH:
                cand.append((s, did, start))
    out, seen = [], set()
    for s, did, start in sorted(cand, reverse=True)[:12]:
        if did in seen:
            continue
        seen.add(did)
        try:
            d, _, _ = documents_hub._one(p, db, did)          # may this person read it right now?
        except HTTPException:
            continue
        out.append((s, {"kind": "document", "title": d.get("title") or f"Document {did}", "text": _flat(d.get("content"))[start:start + PART], "url": f"/documents?doc={did}"}))
        if len(out) == k:
            break
    return out


# ------------------------------------------------------------------ keeping the vectors up to date
def _learn(db, texts: list[str]):
    todo = {}
    for t in texts:
        h = _sha(t)
        if h not in _vec:
            todo[h] = t
    items = list(todo.items())
    for i in range(0, len(items), 16):
        for (h, _), v in zip(items[i:i + 16], _embed([t for _, t in items[i:i + 16]], "document")):
            db.merge(KiloVector(sha=h, vec=v.tobytes()))
            _vec[h] = v
        db.commit()
    return len(items)


def refresh() -> int:
    n = 0
    with _lock, session_scope() as db:
        if not _vec:
            for h, b in db.execute(select(KiloVector.sha, KiloVector.vec)):
                a = array("f")
                a.frombytes(b)
                _vec[h] = a
        pol = [{"id": x.id, "title": x.title, "summary": x.summary, "body": x.body, "active": x.active} for x in db.scalars(select(culture.Policy).where(culture.Policy.active.is_(True)))]
        texts = [d["text"] for d in knowledge._load_docs()] + [d["text"] for d in _policy_parts(pol)]
        n += _learn(db, texts)
        have = {}
        for did, m in db.execute(select(KiloDocPart.doc_id, KiloDocPart.modified).distinct()):
            have[did] = m
        seen, page = set(), 1
        while True:
            r = documents_hub._pl("GET", "/documents/", params={"page": page, "page_size": 100, "fields": "id,modified"}).json()
            for x in r.get("results", []):
                seen.add(x["id"])
                if have.get(x["id"]) == str(x.get("modified"))[:40]:
                    continue
                d = documents_hub._pl("GET", f"/documents/{x['id']}/").json()
                parts = _parts(d.get("content"))
                n += _learn(db, [t for _, t in parts])
                db.execute(delete(KiloDocPart).where(KiloDocPart.doc_id == x["id"]))
                db.add_all([KiloDocPart(doc_id=x["id"], start=s, sha=_sha(t), modified=str(x.get("modified"))[:40]) for s, t in parts])
                db.commit()
            if not r.get("next"):
                break
            page += 1
        gone = set(have) - seen
        if gone:
            db.execute(delete(KiloDocPart).where(KiloDocPart.doc_id.in_(gone)))
        keep = {_sha(t) for t in texts} | set(db.scalars(select(KiloDocPart.sha)))
        old = set(_vec) - keep
        if old:
            db.execute(delete(KiloVector).where(KiloVector.sha.in_(old)))
            for h in old:
                _vec.pop(h, None)
    return n


def loop():
    time.sleep(3)
    while True:
        try:
            refresh()
        except Exception as x:                                  # AI server or archive away: word search still works
            log.warning("kilo search: %s", type(x).__name__)
        time.sleep(900)
