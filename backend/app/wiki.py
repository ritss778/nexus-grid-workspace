"""Wiki — browse, search and read the company wiki (BookStack, container 131) inside the dashboard.
Uses a dedicated BookStack account that can only READ what every signed-in person may read: pages with any access restriction are invisible to it,
so this page never shows more than the wiki itself would. Page HTML is cleaned here (allow-list) before it reaches the browser. Editing opens the wiki itself."""
import html, os, re, subprocess, threading, time
from html.parser import HTMLParser
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query

from nexus_settings import S
from . import authz, gw, teams
from .auth import current

router = APIRouter(prefix="/api/wiki")

ALLOWED = {"p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "a", "strong", "b", "em", "i", "u", "s", "code", "pre", "blockquote", "table", "thead", "tbody", "tr", "th", "td",
           "img", "span", "div", "sub", "sup", "details", "summary", "figure", "figcaption"}
DROP_WITH_CONTENT = {"script", "style", "iframe", "object", "embed", "form", "textarea", "select", "svg", "math", "template", "noscript"}
VOID = {"br", "hr", "img"}


def _wiki_path(u: str) -> str:
    """Make a BookStack address relative to the dashboard (/wiki/...), whatever host BookStack wrote into it."""
    p = urlparse(u)
    path = p.path or "/"
    if p.netloc and p.netloc not in {u.split("://", 1)[-1].split("/")[0] for u in (S.public_url, S.url("wiki")) if u}:
        return u if p.scheme in ("http", "https") else "#"
    return path if path.startswith("/wiki/") else "/wiki" + (path if path.startswith("/") else "/" + path)


class _Clean(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in DROP_WITH_CONTENT:
            self.skip += 1
            return
        if self.skip or tag not in ALLOWED:
            return
        a = dict(attrs)
        keep = []
        if tag == "a":
            href = (a.get("href") or "").strip()
            if href.startswith("#"):
                keep.append(f'href="{html.escape(href, True)}"')
            elif re.match(r"(?i)^(https?:|/|mailto:)", href):
                keep.append(f'href="{html.escape(_wiki_path(href) if not href.lower().startswith("mailto:") else href, True)}"')
            keep.append('target="_blank" rel="noopener noreferrer"')
        elif tag == "img":
            src = (a.get("src") or "").strip()
            if not re.match(r"(?i)^(https://|/)", src):
                return
            keep.append(f'src="{html.escape(_wiki_path(src), True)}" loading="lazy"')
            if a.get("alt"):
                keep.append(f'alt="{html.escape(a["alt"], True)}"')
        elif tag in ("td", "th"):
            for k in ("colspan", "rowspan"):
                if (a.get(k) or "").isdigit() and len(a[k]) < 3:
                    keep.append(f'{k}="{a[k]}"')
        self.out.append("<" + tag + (" " + " ".join(keep) if keep else "") + (" />" if tag in VOID else ">"))

    def handle_endtag(self, tag):
        if tag in DROP_WITH_CONTENT:
            self.skip = max(0, self.skip - 1)
            return
        if not self.skip and tag in ALLOWED and tag not in VOID:
            self.out.append(f"</{tag}>")

    def handle_data(self, data):
        if not self.skip:
            self.out.append(html.escape(data, False))


def clean(h: str) -> str:
    c = _Clean()
    c.feed(h or "")
    c.close()
    return "".join(c.out)


def _get(path, **params):
    r = gw.call("wiki", "GET", "/" + path, params=params)
    if r.status_code == 404:
        raise HTTPException(404, "Not found, or not open to everyone.")
    if r.status_code != 200:
        raise HTTPException(502, f"The wiki said {r.status_code}.")
    return r.json()


_ok = {"t": 0, "pages": set(), "books": set()}
_ok_lock = threading.Lock()
SQL = """SELECT 'p', p.id FROM entities p WHERE p.type='page' AND p.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM entity_permissions x WHERE (x.entity_type='page' AND x.entity_id=p.id) OR (x.entity_type='book' AND x.entity_id=p.book_id) OR (x.entity_type='chapter' AND x.entity_id=p.chapter_id))
UNION ALL SELECT 'b', b.id FROM entities b WHERE b.type='book' AND b.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM entity_permissions x WHERE x.entity_type='book' AND x.entity_id=b.id)"""


def _allowed():
    """Ids of pages and books WITHOUT any access restriction — the same rule the knowledge chat uses (read-only SQL). Anything restricted is hidden here."""
    with _ok_lock:
        if time.time() - _ok["t"] < 30:
            return dict(_ok)
    h, u, pw, db = (os.environ.get(k, "") for k in ("WIKI_RO_HOST", "WIKI_RO_USER", "WIKI_RO_PASSWORD", "WIKI_RO_DB"))
    if not (h and u and pw and db):
        raise HTTPException(503, "The wiki is not connected to the dashboard yet.")
    try:
        r = subprocess.run(["mariadb", "-h" + h, "-u" + u, db, "-N", "-B", "-e", SQL], capture_output=True, text=True, timeout=15, env={"MYSQL_PWD": pw, "PATH": "/usr/bin:/bin"})
    except Exception:
        raise HTTPException(502, "The wiki is not answering.")
    if r.returncode:
        raise HTTPException(502, "The wiki permissions could not be checked, so nothing is shown.")
    pages, books = set(), set()
    for line in r.stdout.splitlines():
        k, _, i = line.partition("\t")
        (pages if k == "p" else books).add(int(i)) if i.isdigit() else None
    with _ok_lock:
        _ok.update(t=time.time(), pages=pages, books=books)
        return dict(_ok)


# ------------------------------------------------------------------ who a book is for
# In the wiki, give a book the tag  for = <division key> | it | hr | managers  (several tags: any of them).
# Books without that tag are for everybody. Access restrictions set in BookStack itself still win: those pages never reach this page.
def _for(tags) -> set:
    return {str(t.get("value") or "").strip().lower() for t in tags or [] if str(t.get("name") or "").strip().lower() == "for"} - {""}


def _audience(p, want: set) -> bool:
    from . import divs, hr
    if not want or p.superadmin or p.role == "admin":
        return True
    s = divs.scope(p)
    return any((w == "it" and (p.role == "siteadmin" or teams.in_it(p.groups))) or (w == "hr" and hr.is_hr(p)) or (w == "managers" and authz.is_manager(p)) or (w != "it" and (s is None or w in s)) for w in want)


def _hidden_books(p) -> set:
    """Books that are meant for somebody else. Asked once every 5 minutes; if the tags can't be read, nothing is shown."""
    with _ok_lock:
        t = dict(_tags)
    if time.time() - t["t"] > 300:
        ids = _allowed()["books"]
        books = {i: _get(f"books/{i}") for i in ids}
        t = {"t": time.time(), "for": {i: _for(b.get("tags")) for i, b in books.items()}, "names": {i: b.get("name", "") for i, b in books.items()}}
        with _ok_lock:
            _tags.update(t)
    return {i for i, want in t["for"].items() if not _audience(p, want)}


def hidden_names(p) -> set:
    """The same for KILO, which knows the wiki by book name."""
    h = _hidden_books(p)
    return {n for i, n in _tags.get("names", {}).items() if i in h}


_tags = {"t": 0.0, "for": {}, "names": {}}


def _guard(p):
    if not authz.can(p, "tab:home"):
        raise HTTPException(403, "You don't have access to this.")


@router.get("/home")
def home(p=Depends(current)):
    _guard(p)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(4) as ex:                    # the wiki answers each call in ~0.25 s: ask all at once
        fb, fs, fr, fo = (ex.submit(_get, "books", count=100, sort="name"), ex.submit(_get, "shelves", count=50, sort="name"),
                          ex.submit(_get, "pages", count=12, sort="-updated_at"), ex.submit(_allowed))
        books, shelves, recent, ok = fb.result()["data"], fs.result()["data"], fr.result()["data"], fo.result()
    hide = _hidden_books(p)
    books = [b for b in books if b["id"] in ok["books"] and b["id"] not in hide]
    recent = [x for x in recent if x["id"] in ok["pages"] and x["book_id"] not in hide]
    bname = {b["id"]: b["name"] for b in books}
    return {"shelves": [{"id": s["id"], "name": s["name"], "description": s.get("description", "")} for s in shelves],
            "books": [{"id": b["id"], "name": b["name"], "slug": b["slug"], "description": b.get("description", ""), "updated": b["updated_at"]} for b in books],
            "recent": [{"id": x["id"], "name": x["name"], "book": bname.get(x["book_id"], ""), "updated": x["updated_at"]} for x in recent]}


@router.get("/book/{bid}")
def book(bid: int, p=Depends(current)):
    _guard(p)
    if bid not in _allowed()["books"] or bid in _hidden_books(p):
        raise HTTPException(404, "Not found, or not open to everyone.")
    b = _get(f"books/{bid}")
    okp = _allowed()["pages"]

    def node(c):
        return {"type": "chapter", "id": c["id"], "name": c["name"], "pages": [node(x) for x in (c.get("pages") or []) if x["id"] in okp]} if c["type"] == "chapter" else {"type": "page", "id": c["id"], "name": c["name"]}
    return {"id": b["id"], "name": b["name"], "description": b.get("description", ""), "slug": b["slug"],
            "contents": [node(c) for c in b.get("contents", []) if c["type"] == "chapter" or c["id"] in okp]}


@router.get("/page/{pid}")
def page(pid: int, p=Depends(current)):
    _guard(p)
    if pid not in _allowed()["pages"]:
        raise HTTPException(404, "Not found, or not open to everyone.")
    d = _get(f"pages/{pid}")
    if d["book_id"] in _hidden_books(p):
        raise HTTPException(404, "Not found, or not open to everyone.")
    bk = _get(f"books/{d['book_id']}")
    return {"id": d["id"], "name": d["name"], "html": clean(d.get("html", "")), "book": {"id": bk["id"], "name": bk["name"]}, "updated": d["updated_at"],
            "updated_by": (d.get("updated_by") or {}).get("name", ""), "tags": [{"name": t["name"], "value": t["value"]} for t in d.get("tags", [])][:20],
            "url": f"/wiki/books/{bk['slug']}/page/{d['slug']}"}


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=120), p=Depends(current)):
    _guard(p)
    r = _get("search", query=q, count=30)
    out, ok, hide = [], _allowed(), _hidden_books(p)
    for x in r.get("data", []):
        if (x["type"] == "page" and x["id"] not in ok["pages"]) or (x["type"] == "book" and x["id"] not in ok["books"]):
            continue
        if (x["id"] if x["type"] == "book" else x.get("book_id") or (x.get("book") or {}).get("id")) in hide:
            continue
        pv = x.get("preview_html") or {}
        out.append({"type": x["type"], "id": x["id"], "name": x["name"], "book": (x.get("book") or {}).get("name", ""),
                    "preview": re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", pv.get("content", ""))))[:240]})
    return {"results": out, "total": len(out)}
