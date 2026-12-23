"""People 360 — one person across every service: AD account and groups, Windows PCs (MeshCentral sign-ins), Android tablets,
VPN devices, PBX extension, company SIM and bills, Snipe-IT equipment, tickets and asset confirmation forms.

Each service is a separate "source" that answers on its own (in parallel, with a time limit); a service that is down shows
as unavailable in its own section and never blanks the rest — modular, but joined on the person.
Who may look: superadmins, administrators and owners see anyone; everyone else sees only themselves."""
import re, time
from concurrent.futures import ThreadPoolExecutor, wait

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import authz, config
from .auth import current
from .db import SessionLocal, get_db
from .models import AssetRequest, BillEntry, BillLine, BillMonth, User

router = APIRouter(prefix="/api")
_http = httpx.Client(timeout=25)
_cache: dict = {}


def _eng(area, route, params=None):
    r = _http.get(f"http://127.0.0.1:8201/{area}/{route}", params=params,
                  headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": "nexus-people", "X-Nexus-IP": "127.0.0.1"})
    if r.status_code >= 400:
        raise RuntimeError((r.json() if r.headers.get("content-type", "").startswith("application/json") else {}).get("error") or f"HTTP {r.status_code}")
    return r.json()


def _cached(key, ttl, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    v = fn()
    _cache[key] = (time.time(), v)
    return v


def _toks(s):
    return {t for t in re.sub(r"[^a-z ]", " ", (s or "").lower()).split() if len(t) > 1}


def _same_person(name: str, u: User):
    """A sign-in name like 'APP-SERVER\\Alex Morgan' or 'CORP\\amorgan' belongs to this person?"""
    n = name.split("\\")[-1].strip().lower()
    if n == u.username.lower():
        return True
    want = _toks(u.display_name)
    got = _toks(n)
    return len(want) >= 2 and len(got) >= 2 and len(want & got) >= 2


# ---------------------------------------------------------------- sources (each returns a dict; raising marks it unavailable)
def src_pcs(u: User):
    devs = _cached("mdm", 90, lambda: _eng("mdm", "devices")["devices"])
    out = []
    for d in devs:
        m, f = d.get("mesh") or {}, d.get("fleet") or {}
        users = m.get("users") or []
        mine = [x for x in users if _same_person(x, u)]
        if not mine:
            continue
        out.append({"name": d.get("name"), "key": d.get("key"), "online": d.get("online"), "kind": "server" if len(users) > 3 else "pc",
                    "os": f.get("os") or m.get("os"), "model": f.get("model"), "serial": f.get("serial"), "ip": f.get("ip") or m.get("ip"),
                    "seen": f.get("seen"), "disk_free_pct": f.get("disk_free_pct"), "as": mine[0]})
    return {"items": sorted(out, key=lambda x: (x["kind"] != "pc", not x["online"], x["name"] or ""))}


def src_tablets(u: User):
    devs = _cached("android", 90, lambda: _eng("android", "devices")["devices"])
    out = [{"name": d.get("description") or d.get("number"), "number": d.get("number"), "online": d.get("online"), "model": d.get("model"),
            "battery": d.get("battery"), "android": d.get("android"), "phone": d.get("phone"), "last": d.get("last")}
           for d in devs if _same_person(d.get("description") or "", u) or u.username.lower() in (d.get("description") or "").lower().split()]
    return {"items": out}


def src_vpn(u: User):
    nodes = _cached("vpn", 90, lambda: _eng("vpn", "nodes")["nodes"])
    out = [{"id": n.get("id"), "name": n.get("name"), "online": n.get("online"), "ips": n.get("ips"), "seen": n.get("seen"), "kind": n.get("kind"), "expired": n.get("expired")}
           for n in nodes if (n.get("user") or "").lower() in (u.username.lower(), (u.email or "").lower().split("@")[0])]
    return {"items": out}


def src_phone(u: User):
    exts = _cached("pbx", 120, lambda: _eng("pbx", "extensions")["extensions"])
    out = []
    for e in exts:
        ad = e.get("ad") or {}
        adu = (ad.get("login") or ad.get("username") if isinstance(ad, dict) else ad) or ""
        if str(adu).lower() == u.username.lower() or _same_person(e.get("name") or "", u):
            out.append({"ext": e.get("ext"), "name": e.get("name"), "online": e.get("online"), "status": e.get("status"), "voicemail": e.get("vm_new", 0), "type": e.get("type")})
    return {"items": out}


def src_assets(u: User, p: authz.Principal | None = None):
    """Equipment from Snipe-IT through the scoped asset console (matching by login, e-mail or name; 22 Dec 2026)."""
    from . import assets_io
    return assets_io.holdings_for(u, p)


def src_tickets(u: User, p: authz.Principal | None = None):
    if p is not None and not authz.can(p, "tab:tickets"):
        return {"items": [], "open": 0}
    who = p.username if p else u.username
    wname = (p.name.encode("ascii", "ignore").decode() or p.username) if p else (u.display_name or u.username)
    wrole = ("admin" if p.superadmin or p.role == "admin" else p.role) if p else "general"
    r = _http.get("http://127.0.0.1:8098/tickets/api/list", params={"scope": "all", "q": u.username},
                  headers={"X-Dash-User": who, "X-Dash-Name": wname, "X-Dash-Role": wrole})
    if r.status_code >= 400:
        raise RuntimeError(f"ticket system answered {r.status_code}")
    d = r.json()
    rows = d.get("tickets") if isinstance(d, dict) else d
    mine = [t for t in rows or [] if (t.get("customer") or "").lower() == u.username.lower() or (t.get("owner") or "").lower() in (u.username.lower(), (u.display_name or "").lower())]
    return {"items": [{"id": t["id"], "number": t.get("number"), "title": t.get("title"), "state": t.get("state"), "updated": t.get("updated"), "group": t.get("group")} for t in mine[:25]],
            "open": sum(1 for t in mine if t.get("state") not in ("closed", "merged", "removed"))}


def src_sim(u: User):
    with SessionLocal() as db:
        lines = db.scalars(select(BillLine).where(BillLine.username == u.username.lower())).all()
        pub = {m.month for m in db.scalars(select(BillMonth).where(BillMonth.status == "published"))}
        ids = [l.id for l in lines]
        es = db.scalars(select(BillEntry).where(BillEntry.line_id.in_(ids))).all() if ids else []
        return {"items": [{"id": l.id, "number": l.number, "operator": l.operator, "plan": l.plan, "price_vat": round(l.price * 1.05, 2), "data_pack": l.data_pack,
                           "bills": sorted([{"month": e.month, "amount": e.amount, "published": e.month in pub} for e in es if e.line_id == l.id], key=lambda x: x["month"])[-12:]}
                          for l in lines]}


def src_forms(u: User):
    with SessionLocal() as db:
        rs = db.scalars(select(AssetRequest).where(AssetRequest.username == u.username.lower(), AssetRequest.status != "cancelled").order_by(AssetRequest.created_at.desc()).limit(5)).all()
        return {"items": [{"id": r.id, "status": r.status, "created_at": r.created_at.isoformat(), "count": len((r.expected or {}).get("items") or []),
                           "issues": sum(1 for x in (r.response or {}).get("items") or [] if x.get("have") in ("no", "different")) + len((r.response or {}).get("extra") or [])} for r in rs]}


SOURCES = {"pcs": src_pcs, "tablets": src_tablets, "vpn": src_vpn, "phone": src_phone, "assets": src_assets, "tickets": src_tickets, "sim": src_sim, "forms": src_forms}
_pool = ThreadPoolExecutor(16, thread_name_prefix="people")


def _may_view(p: authz.Principal, username: str):
    return p.superadmin or p.role in ("admin", "viewer", "siteadmin") or p.username.lower() == username.lower()


def _org(db: DB) -> tuple[dict, dict]:
    """Everyone in the directory as {username: card} and the line-manager map (HR record first, then AD manager)."""
    from . import hr, photos
    pv = photos.versions(db)
    nodes = {u.username: {"username": u.username, "name": u.display_name or u.username, "title": u.title,
                          "department": u.department.name if u.department else "", "photo": pv.get(u.username)}
             for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True))) if not authz.SERVICE_ACCOUNT.search(u.username)}
    mgr = {k: v for k, v in hr.lm_map(db).items() if k in nodes and v in nodes and k != v}
    return nodes, mgr


def _chain(u: str, mgr: dict) -> list:
    """Line managers above a person, nearest first (stops at a loop)."""
    out, seen = [], {u}
    while (m := mgr.get(u)) and m not in seen and len(out) < 12:
        out.append(m); seen.add(m); u = m
    return out


@router.get("/org-chart")
def org_chart(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Reporting lines for the Directory's org chart. Staff roles see everyone. Everyone else sees their own division plus
    the company-wide people (no division) and their own reporting line — never another division (bug #1, 21 Dec 2026)."""
    nodes, mgr = _org(db)
    if not (p.superadmin or p.role in ("admin", "viewer", "siteadmin")):
        me = p.username.lower()
        div = {u.username: (u.division or "") for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True)))}
        mine = div.get(me) or div.get(p.username) or ""
        keep = {me, *_chain(me, mgr), *[k for k, v in mgr.items() if v == me]}
        keep |= {k for k in nodes if div.get(k, "") == "" or (mine and div.get(k) == mine)}
        nodes = {k: v for k, v in nodes.items() if k in keep}
    return {"people": [{**n, "manager": mgr.get(k) if mgr.get(k) in nodes else None} for k, n in nodes.items()], "me": p.username.lower()}


@router.get("/people/{username}")
def person(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from . import photos
    username = username.lower()[:128]
    if not _may_view(p, username):
        raise HTTPException(403, "You can only see your own profile.")
    u = db.scalar(select(User).where(func.lower(User.username) == username))
    if not u:
        raise HTTPException(404, "No such person.")
    t0 = time.time()
    futs = {k: _pool.submit(fn, u, p) if k in ("tickets", "assets") else _pool.submit(fn, u) for k, fn in SOURCES.items()}
    wait(list(futs.values()), timeout=20)
    sources = {}
    for k, f in futs.items():
        if not f.done():
            sources[k] = {"ok": False, "error": "took too long"}
            continue
        try:
            sources[k] = {"ok": True, **f.result()}
        except Exception as e:
            sources[k] = {"ok": False, "error": str(e)[:200]}
    groups = sorted(g.name for g in u.groups)
    try:
        nodes, mgr = _org(db)
        org = {"chain": [nodes[m] for m in _chain(u.username, mgr)],
               "reports": sorted((nodes[k] for k, v in mgr.items() if v == u.username), key=lambda n: n["name"].lower())}
        for r in org["reports"]:
            r["count"] = sum(1 for v in mgr.values() if v == r["username"])
    except Exception:
        org = {"chain": [], "reports": []}
    return {"user": {"username": u.username, "name": u.display_name or u.username, "first_name": u.first_name, "email": u.email, "title": u.title,
                     "department": u.department.name if u.department else "", "division": u.division, "ou": u.ou_path, "enabled": u.enabled,
                     "photo": photos.versions(db).get(u.username), "in_ad": u.in_ad, "last_login": u.last_login.isoformat() if u.last_login else None, "groups": groups,
                     "role": authz.role_label(authz.principal(db, u))},
            "org": org, "sources": sources, "ms": int((time.time() - t0) * 1000), "is_me": p.username.lower() == username}


@router.get("/people")
def people(q: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """The people directory for the People page (staff roles only); everyone else gets just themselves."""
    if not (p.superadmin or p.role in ("admin", "viewer", "siteadmin")):
        return {"people": [], "me": p.username}
    stmt = select(User).where(User.enabled.is_(True), User.in_ad.is_(True))
    if q.strip():
        like = f"%{q.strip().lower()[:60]}%"
        stmt = stmt.where(func.lower(User.username).like(like) | func.lower(User.display_name).like(like) | func.lower(User.title).like(like) | func.lower(User.ou_path).like(like))
    rows = db.scalars(stmt.order_by(User.display_name).limit(400)).all()
    sims = {l.username for l in db.scalars(select(BillLine)) if l.username}
    from . import photos
    _photo_v = photos.versions(db)
    return {"people": [{"username": u.username, "name": u.display_name or u.username, "title": u.title, "ou": u.ou_path, "division": u.division,
                        "department": u.department.name if u.department else "", "sim": u.username in sims,
                        "last_login": u.last_login.isoformat() if u.last_login else None, "photo": _photo_v.get(u.username)} for u in rows if not authz.SERVICE_ACCOUNT.search(u.username)], "me": p.username}
