"""Asset manager — Snipe-IT (inventory.example.com) inside the dashboard, scoped by company from AD.

Office IT people create, edit, assign and return equipment here without opening Snipe-IT. Every call goes to Snipe-IT's REST API
with the service token; this module is the gate, so nothing outside a person's companies is listed, changed or assigned.

Who sees which companies (from AD, like the AD delegation):
* superadmin and dashboard admins: every company;
* a division's delegate groups: every company of that division (names that start with the division's company_prefix);
* IT department site admins: the head-office company (shared, IT and spare kit);
* owners (SG-Owners): their own division's companies, read-only.
What they may do comes from the Assets console permission console:assets (read / modify / full); delete needs full.
Shared catalogue (models, categories, makers, suppliers, locations) can be added with modify and is deleted only by superadmins."""
import html as _html, logging, os, re, threading, time, unicodedata
from datetime import date

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, teams
from .auth import audit, client_ip, current
from .db import get_db

log = logging.getLogger("nexus.assets")
router = APIRouter(prefix="/api/assets")
AREA = "console:assets"          # the Assets console permission (read / modify / full)
HEAD_OFFICE = 1
DIV_PREFIX = teams.LiveMap(lambda: {str(d["key"]).lower(): _fold(d.get("company_prefix") or d.get("label") or d["key"]) for d in teams.divisions()})
TAG = " (via NEXUS-GRID dashboard, {u})"


CFG = S.mod("assets")
BASE = CFG.get("SNIPE_URL", "http://127.0.0.1:8080").rstrip("/")
HOST = CFG.get("SNIPE_HOST", "inventory.example.com")
_http = httpx.Client(timeout=30, verify=False)
_cache: dict = {}
_lock = threading.Lock()


# ------------------------------------------------------------------ Snipe-IT
def _unesc(v):
    if isinstance(v, str):
        return _html.unescape(v)
    if isinstance(v, list):
        return [_unesc(x) for x in v]
    if isinstance(v, dict):
        return {k: _unesc(x) for k, x in v.items()}
    return v


def sn(method, path, body=None, q=None):
    if not CFG.get("SNIPE_TOKEN"):
        raise HTTPException(503, "The Snipe-IT connection isn't set up on the server.")
    for attempt in range(4):
        try:
            r = _http.request(method, f"{BASE}/api/v1/{path}", params=q, json=body,
                              headers={"Authorization": "Bearer " + CFG["SNIPE_TOKEN"], "Accept": "application/json", "Host": HOST})
        except httpx.HTTPError:
            raise HTTPException(502, "Snipe-IT isn't answering right now. Try again in a minute.")
        if r.status_code != 429 or attempt == 3:
            break
        time.sleep(4 + attempt * 4)           # Snipe-IT allows ~120 calls a minute; wait and try again
    if r.status_code == 429:
        raise HTTPException(429, "Snipe-IT is busy (too many changes at once). Wait a few seconds and try again.")
    try:
        d = _unesc(r.json())
    except ValueError:
        raise HTTPException(502, f"Snipe-IT answered with an error (HTTP {r.status_code}).")
    if r.status_code == 404:
        raise HTTPException(404, "Not found in Snipe-IT.")
    if isinstance(d, dict) and d.get("status") == "error":
        m = d.get("messages")
        msg = m if isinstance(m, str) else "; ".join(f"{k}: {', '.join(v) if isinstance(v, list) else v}" for k, v in (m or {}).items())
        raise HTTPException(400, "Snipe-IT: " + (msg or "refused the change."))
    if r.status_code >= 400:
        raise HTTPException(502, f"Snipe-IT answered with an error (HTTP {r.status_code}).")
    return d


def _all(path, q=None, cap=5000):
    rows, off = [], 0
    while True:
        r = sn("GET", path, q={**(q or {}), "limit": 500, "offset": off})
        rows += r.get("rows", [])
        off += 500
        if off >= min(r.get("total", 0), cap):
            return rows


def _cached(key, ttl, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    with _lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        v = fn()
        _cache[key] = (time.time(), v)
        return v


def _drop(*keys):
    for k in keys or list(_cache):
        _cache.pop(k, None)


def _fold(s):
    return re.sub(r"[^a-z0-9 ]", " ", unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()).strip()


def _companies():
    return _cached("companies", 300, lambda: [{"id": c["id"], "name": c["name"]} for c in _all("companies")])


# ------------------------------------------------------------------ who may see what
def scope(p: authz.Principal):
    """(company ids or None for all, can_write_level, divisions) for this person."""
    lv = authz.level(p, AREA)
    if lv == "none":
        raise HTTPException(403, "Your account doesn't have access to the asset manager.")
    if p.superadmin or p.role == "admin" or not teams.divisions():        # no divisions set up: nothing to split
        return None, lv
    divs = {d for g, d in authz.ad_delegates().items() if g in p.groups}
    ids = set()
    if p.role == "siteadmin" and teams.in_it(p.groups):
        ids.add(HEAD_OFFICE)
    if p.role == "viewer":
        if p.division in DIV_PREFIX:
            divs.add(p.division)
        lv = "read"
    for c in _companies():
        f = _fold(c["name"])
        if any(f.startswith(DIV_PREFIX[d]) for d in divs):
            ids.add(c["id"])
    if not ids:
        raise HTTPException(403, "No company is set up for you in the asset manager. Ask IT to add you to your division's delegates group.")
    return ids, lv


def _need(p, lvl):
    ids, lv = scope(p)
    if authz.RANK[lv] < authz.RANK[lvl]:
        raise HTTPException(403, {"modify": "Your access to assets is read-only.", "full": "Only full asset access can delete."}[lvl])
    return ids


def _in(ids, cid):
    return ids is None or (cid is not None and int(cid) in ids)


def _cid(obj):
    return (obj.get("company") or {}).get("id")


def _guard(ids, obj, what="That item"):
    if not _in(ids, _cid(obj)):
        raise HTTPException(403, f"{what} belongs to a company you don't manage.")


def _company_for_new(ids, cid):
    if cid in (None, ""):
        if ids is not None and len(ids) == 1:
            return next(iter(ids))
        if ids is not None:
            raise HTTPException(400, "Choose the company this belongs to.")
        return None
    cid = int(cid)
    if not _in(ids, cid):
        raise HTTPException(403, "You can only add items to your own companies.")
    return cid


# ------------------------------------------------------------------ shapes
def _d(v):
    return (v.get("date") or v.get("datetime") or v.get("formatted")) if isinstance(v, dict) else v


def _n(v):
    return (v or {}).get("name") or ""


def _plain(s):
    return re.sub(r"<[^>]+>", "", s or "")


SIM_CATEGORIES = {"mobile network", "sim", "sim card", "sim cards"}


def _custom(a):
    out = {}
    for name, f in (a.get("custom_fields") or {}).items():
        if isinstance(f, dict):
            out[name] = {"field": f.get("field"), "value": f.get("value") or ""}
    return out


def _asset(a):
    at = a.get("assigned_to") or {}
    cf = _custom(a)
    st = a.get("status_label") or {}
    acts = a.get("available_actions") or {}
    return {"id": a["id"], "tag": a.get("asset_tag") or "", "name": a.get("name") or "", "serial": a.get("serial") or "",
            "model": _n(a.get("model")), "model_id": (a.get("model") or {}).get("id"), "model_number": a.get("model_number") or "",
            "category": _n(a.get("category")), "manufacturer": _n(a.get("manufacturer")),
            "status": st.get("name") or "", "status_id": st.get("id"), "status_meta": st.get("status_meta") or "",
            "company": _n(a.get("company")), "company_id": _cid(a),
            "assigned": at.get("name") or "", "assigned_type": at.get("type") or "", "assigned_id": at.get("id"), "assigned_user": at.get("username") or "",
            "location": _n(a.get("location")) or _n(a.get("rtd_location")), "location_id": (a.get("rtd_location") or {}).get("id"), "home_location": _n(a.get("rtd_location")),
            "supplier": _n(a.get("supplier")), "supplier_id": (a.get("supplier") or {}).get("id"), "order": a.get("order_number") or "",
            "purchase_date": _d(a.get("purchase_date")), "purchase_cost": a.get("purchase_cost"), "book_value": a.get("book_value"),
            "warranty_months": (a.get("warranty_months") or "").split(" ")[0] if isinstance(a.get("warranty_months"), str) else a.get("warranty_months"),
            "warranty_expires": _d(a.get("warranty_expires")), "eol": _d(a.get("asset_eol_date")),
            "next_audit": _d(a.get("next_audit_date")), "last_audit": _d(a.get("last_audit_date")), "last_checkout": _d(a.get("last_checkout")),
            "expected_checkin": _d(a.get("expected_checkin")), "notes": _plain(a.get("notes")), "image": a.get("image"),
            "can_checkout": bool(acts.get("checkout")), "can_checkin": bool(acts.get("checkin")), "updated": _d(a.get("updated_at")),
            "custom": cf, "iccid": (cf.get("ICCID") or {}).get("value", ""), "roaming": (cf.get("Roaming") or {}).get("value", ""),
            "sim": _n(a.get("category")).lower() in SIM_CATEGORIES}


def _stock(kind, x):
    qty = int(x.get("qty") or 0)
    left = x.get("remaining_qty", x.get("remaining", x.get("num_remaining")))
    left = int(left) if left is not None else qty
    return {"id": x["id"], "kind": kind, "name": x.get("name") or "", "category": _n(x.get("category")), "category_id": (x.get("category") or {}).get("id"),
            "manufacturer": _n(x.get("manufacturer")), "manufacturer_id": (x.get("manufacturer") or {}).get("id"),
            "company": _n(x.get("company")), "company_id": _cid(x), "location": _n(x.get("location")), "location_id": (x.get("location") or {}).get("id"),
            "supplier": _n(x.get("supplier")), "supplier_id": (x.get("supplier") or {}).get("id"),
            "qty": qty, "remaining": left, "min": int(x.get("min_amt") or 0), "low": bool(x.get("min_amt")) and left <= int(x.get("min_amt") or 0),
            "model_number": x.get("model_number") or "", "item_no": x.get("item_no") or "", "serial": x.get("serial") or "",
            "order": x.get("order_number") or "", "purchase_date": _d(x.get("purchase_date")), "purchase_cost": x.get("purchase_cost"),
            "notes": _plain(x.get("notes"))}


def _license(x):
    seats, free = int(x.get("seats") or 0), int(x.get("free_seats_count") or 0)
    exp = _d(x.get("expiration_date"))
    try:
        days = (date.fromisoformat(str(exp)[:10]) - date.today()).days if exp else None
    except ValueError:
        days = None
    return {"id": x["id"], "kind": "license", "name": x.get("name") or "", "category": _n(x.get("category")), "category_id": (x.get("category") or {}).get("id"),
            "manufacturer": _n(x.get("manufacturer")), "manufacturer_id": (x.get("manufacturer") or {}).get("id"),
            "company": _n(x.get("company")), "company_id": _cid(x), "seats": seats, "free": free, "used": seats - free,
            "expires": exp, "days_left": days, "licensed_to": x.get("license_name") or "", "license_email": x.get("license_email") or "",
            "order": x.get("order_number") or "", "purchase_date": _d(x.get("purchase_date")), "purchase_cost": x.get("purchase_cost"),
            "supplier": _n(x.get("supplier")), "supplier_id": (x.get("supplier") or {}).get("id"), "notes": _plain(x.get("notes"))}


def _person(u):
    cs = u.get("companies") or ([u["company"]] if u.get("company") else [])
    return {"id": u["id"], "name": u.get("name") or "", "username": u.get("username") or "", "email": u.get("email") or "",
            "department": _n(u.get("department")), "location": _n(u.get("location")), "title": u.get("jobtitle") or "",
            "company_ids": [c["id"] for c in cs if c], "company": ", ".join(c["name"] for c in cs if c),
            "assets": u.get("assets_count") or 0, "licenses": u.get("licenses_count") or 0, "accessories": u.get("accessories_count") or 0,
            "consumables": u.get("consumables_count") or 0, "active": bool(u.get("activated", True)) and not u.get("deleted_at")}


KINDS = {"hardware": ("hardware", _asset), "accessories": ("accessories", lambda x: _stock("accessory", x)),
         "consumables": ("consumables", lambda x: _stock("consumable", x)), "components": ("components", lambda x: _stock("component", x)),
         "licenses": ("licenses", _license)}


def _rows(kind):
    path, f = KINDS[kind]
    return _cached(kind, 45, lambda: [f(x) for x in _all(path, {"sort": "id", "order": "desc"} if kind == "hardware" else None)])


def _people():
    return _cached("people", 120, lambda: [_person(u) for u in _all("users", {"deleted": "false"})])


def _mine(ids, rows):
    return rows if ids is None else [r for r in rows if r.get("company_id") in ids]


def _person_ok(ids, uid):
    u = next((x for x in _people() if x["id"] == int(uid)), None)
    if not u:
        _drop("people")
        u = next((x for x in _people() if x["id"] == int(uid)), None)
    if not u:
        raise HTTPException(404, "That person isn't in Snipe-IT.")
    if ids is not None and not (set(u["company_ids"]) & ids):
        raise HTTPException(403, f"{u['name']} isn't in one of your companies.")
    return u


def _loc_ok(ids, lid, locs=None):
    if lid in (None, ""):
        return None
    lid = int(lid)
    if not any(l["id"] == lid for l in (locs if locs is not None else _locations(ids))):
        raise HTTPException(403, "That location isn't one of yours.")
    return lid


def _locations(ids):
    rows = _cached("locations", 300, lambda: [{"id": l["id"], "name": l.get("name") or "", "parent": _n(l.get("parent")), "city": l.get("city") or "",
                                                "country": l.get("country") or "", "company_id": _cid(l), "assets": l.get("assets_count") or 0,
                                                "assigned": l.get("assigned_assets_count") or 0, "users": l.get("users_count") or 0} for l in _all("locations")])
    if ids is None:
        return rows
    names = {_fold(c["name"]) for c in _companies() if c["id"] in ids}
    mydivs = {d for d, pre in DIV_PREFIX.items() if any(n.startswith(pre) for n in names)}
    out = []
    for l in rows:
        if l["company_id"] is not None:
            if l["company_id"] in ids:
                out.append(l)
            continue
        f = _fold(l["name"] + " " + l["parent"])
        ofs = {d for d, pre in DIV_PREFIX.items() if re.search(rf"\b{re.escape(pre)}\b", f)}
        if not ofs or ofs & mydivs:
            out.append(l)
    return out


def _note(p, body):
    return (str(body.get("note") or "").strip()[:500] + TAG.format(u=p.username)).strip()


def _log(db, p, req, action, target, detail=None):
    audit(db, p.username, f"assets.{action}", str(target)[:200], detail or {}, client_ip(req))
    db.commit()


def _int(v, what):
    try:
        return int(v)
    except (TypeError, ValueError):
        raise HTTPException(400, f"{what} is missing.")


def _clean(body, allowed, ints=()):
    out = {}
    for k in allowed:
        if k in body and body[k] is not None and body[k] != "":
            v = body[k]
            if k in ints:
                v = _int(v, k)
            elif isinstance(v, str):
                v = v.strip()[:1000]
            out[k] = v
    return out


# ------------------------------------------------------------------ reading
@router.get("/meta")
def meta(p: authz.Principal = Depends(current)):
    ids, lv = scope(p)
    comps = [c for c in _companies() if _in(ids, c["id"])]
    look = _cached("lookups", 300, lambda: {
        "models": [{"id": m["id"], "name": m.get("name") or "", "category": _n(m.get("category")), "category_id": (m.get("category") or {}).get("id"),
                    "manufacturer": _n(m.get("manufacturer")), "model_number": m.get("model_number") or ""} for m in _all("models")],
        "categories": [{"id": c["id"], "name": c.get("name") or "", "type": c.get("category_type") or ""} for c in _all("categories")],
        "manufacturers": [{"id": m["id"], "name": m.get("name") or ""} for m in _all("manufacturers")],
        "suppliers": [{"id": s["id"], "name": s.get("name") or ""} for s in _all("suppliers")],
        "statuses": [{"id": s["id"], "name": s.get("name") or "", "type": s.get("type") or "", "meta": s.get("status_meta") or s.get("type") or ""} for s in _all("statuslabels")]})
    return {"level": lv, "all_companies": ids is None, "companies": comps, "locations": _locations(ids), **look,
            "can": {"write": authz.RANK[lv] >= authz.RANK["modify"], "delete": authz.RANK[lv] >= authz.RANK["full"], "catalogue_delete": p.superadmin}}


@router.get("/overview")
def overview(p: authz.Principal = Depends(current)):
    ids, _ = scope(p)
    hw = _mine(ids, _rows("hardware"))
    today = date.today().isoformat()
    soon = date.fromordinal(date.today().toordinal() + 90).isoformat()
    by_cat, by_co = {}, {}
    for a in hw:
        by_cat[a["category"] or "—"] = by_cat.get(a["category"] or "—", 0) + 1
        by_co[a["company"] or "No company"] = by_co.get(a["company"] or "No company", 0) + 1
    acc, con = _mine(ids, _rows("accessories")), _mine(ids, _rows("consumables"))
    lic = _mine(ids, _rows("licenses"))
    return {"counts": {"assets": len(hw), "deployed": sum(a["status_meta"] == "deployed" for a in hw),
                       "ready": sum(a["status_meta"] == "deployable" for a in hw), "broken": sum(a["status_meta"] in ("undeployable", "archived") for a in hw),
                       "audit_due": sum(bool(a["next_audit"]) and str(a["next_audit"]) < today for a in hw),
                       "warranty_90": sum(bool(a["warranty_expires"]) and today <= str(a["warranty_expires"])[:10] <= soon for a in hw),
                       "accessories": len(acc), "consumables": len(con), "licenses": len(lic),
                       "low_stock": sum(x["low"] for x in acc + con), "people": len(_mine_people(ids))},
            "by_category": sorted(by_cat.items(), key=lambda x: -x[1]), "by_company": sorted(by_co.items(), key=lambda x: -x[1])}


def _mine_people(ids):
    ppl = [u for u in _people() if u["active"]]
    return ppl if ids is None else [u for u in ppl if set(u["company_ids"]) & ids]


@router.get("/list/{kind}")
def listing(kind: str, p: authz.Principal = Depends(current)):
    ids, _ = scope(p)
    if kind == "people":
        return {"items": _mine_people(ids)}
    if kind == "locations":
        return {"items": _locations(ids)}
    if kind not in KINDS:
        raise HTTPException(404, "Unknown list.")
    return {"items": _mine(ids, _rows(kind))}


def _get(path, ids, what="That item"):
    x = sn("GET", path)
    _guard(ids, x, what)
    return x


@router.get("/hardware/{aid}")
def asset_detail(aid: int, p: authz.Principal = Depends(current)):
    ids, _ = scope(p)
    a = _get(f"hardware/{aid}", ids, "That asset")
    hist = []
    try:
        for h in sn("GET", "reports/activity", q={"item_type": "asset", "item_id": aid, "limit": 100, "order": "desc"}).get("rows", []):
            hist.append({"at": _d(h.get("created_at")), "action": h.get("action_type") or "", "by": _n(h.get("admin") or h.get("created_by")),
                         "target": _n(h.get("target")), "note": _plain(h.get("note"))})
    except HTTPException:
        pass
    maint = []
    try:
        for m in sn("GET", "maintenances", q={"asset_id": aid, "limit": 50}).get("rows", []):
            maint.append({"id": m["id"], "title": m.get("title") or "", "type": m.get("asset_maintenance_type") or "", "start": _d(m.get("start_date")),
                          "done": _d(m.get("completion_date")), "cost": m.get("cost"), "notes": _plain(m.get("notes"))})
    except HTTPException:
        pass
    return {"asset": _asset(a), "history": hist, "maintenance": maint}


@router.get("/person/{uid}")
def person(uid: int, p: authz.Principal = Depends(current)):
    ids, _ = scope(p)
    u = _person_ok(ids, uid)
    items = []
    for kind, path in (("Asset", f"users/{uid}/assets"), ("Accessory", f"users/{uid}/accessories"), ("Licence", f"users/{uid}/licenses"), ("Consumable", f"users/{uid}/consumables")):
        try:
            for x in sn("GET", path).get("rows", []):
                items.append({"kind": kind, "id": x.get("id"), "name": x.get("name") or _n(x.get("model")), "tag": x.get("asset_tag") or "",
                              "serial": x.get("serial") or "", "category": _n(x.get("category")), "company": _n(x.get("company"))})
        except HTTPException:
            pass
    return {"person": u, "items": items}


@router.get("/license/{lid}/seats")
def license_seats(lid: int, p: authz.Principal = Depends(current)):
    ids, _ = scope(p)
    _get(f"licenses/{lid}", ids, "That licence")
    return {"items": [{"id": s["id"], "name": s.get("name") or "", "user": _n(s.get("assigned_user")), "user_id": (s.get("assigned_user") or {}).get("id"),
                       "asset": _n(s.get("assigned_asset")), "free": not (s.get("assigned_user") or s.get("assigned_asset"))}
                      for s in _all(f"licenses/{lid}/seats", cap=1000)]}


# ------------------------------------------------------------------ hardware: create, edit, assign
HW_FIELDS = ("name", "serial", "asset_tag", "notes", "order_number", "purchase_date", "purchase_cost", "warranty_months", "next_audit_date")
HW_INTS = ("model_id", "status_id", "supplier_id", "rtd_location_id")


def _hw_body(ids, body, new):
    b = _clean(body, HW_FIELDS + HW_INTS, HW_INTS)
    for k, v in body.items():                      # custom fields (ICCID, IMEI, MAC…) by their Snipe-IT column name
        if isinstance(k, str) and re.fullmatch(r"_snipeit_[a-z0-9_]+", k) and v is not None:
            b[k] = str(v).strip()[:255]
    if "rtd_location_id" in b:
        _loc_ok(ids, b["rtd_location_id"])
    if new or "company_id" in body:
        cid = _company_for_new(ids, body.get("company_id"))
        if cid is not None:
            b["company_id"] = cid
    return b


@router.post("/hardware")
def hw_create(body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    b = _hw_body(ids, body, True)
    for k, label in (("model_id", "Model"), ("status_id", "Status")):
        if k not in b:
            raise HTTPException(400, f"{label} is required.")
    n = max(1, min(_int(body.get("count") or 1, "The number of assets"), 50))
    u = _person_ok(ids, body["assign_to"]) if body.get("assign_to") else None          # before anything is made
    made = []
    for i in range(n):
        bb = dict(b)
        if n > 1:
            bb.pop("asset_tag", None)
            bb.pop("serial", None)
        r = sn("POST", "hardware", bb)
        made.append((r.get("payload") or {}).get("id"))
    if u:
        for aid in made:
            sn("POST", f"hardware/{aid}/checkout", {"checkout_to_type": "user", "assigned_user": u["id"], "note": _note(p, body)})
    _drop("hardware", "people")
    _log(db, p, req, "create", ",".join(map(str, made)), {"count": n, "company": b.get("company_id"), "model": b.get("model_id")})
    return {"ok": True, "ids": made}


@router.post("/hardware/{aid}")
def hw_update(aid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    _get(f"hardware/{aid}", ids, "That asset")
    b = _hw_body(ids, body, False)
    if not b:
        raise HTTPException(400, "Nothing to change.")
    sn("PATCH", f"hardware/{aid}", b)
    _drop("hardware")
    _log(db, p, req, "update", aid, {"fields": ",".join(b)})
    return {"ok": True}


@router.post("/hardware/{aid}/delete")
def hw_delete(aid: int, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "full")
    a = _get(f"hardware/{aid}", ids, "That asset")
    if a.get("assigned_to"):
        raise HTTPException(409, "Check it in first — it's still assigned.")
    sn("DELETE", f"hardware/{aid}")
    _drop("hardware")
    _log(db, p, req, "delete", a.get("asset_tag") or aid)
    return {"ok": True}


@router.post("/hardware/{aid}/checkout")
def hw_checkout(aid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    a = _get(f"hardware/{aid}", ids, "That asset")
    to = body.get("to") or "user"
    b = {"checkout_to_type": to, "note": _note(p, body)}
    if body.get("expected_checkin"):
        b["expected_checkin"] = str(body["expected_checkin"])[:10]
    if to == "user":
        b["assigned_user"] = _person_ok(ids, body.get("user_id"))["id"]
    elif to == "location":
        b["assigned_location"] = _loc_ok(ids, _int(body.get("location_id"), "Location"))
    elif to == "asset":
        _get(f"hardware/{_int(body.get('asset_id'), 'Asset')}", ids, "The target asset")
        b["assigned_asset"] = int(body["asset_id"])
    else:
        raise HTTPException(400, "Assign to a person, a location or another asset.")
    if a.get("assigned_to"):
        if not body.get("move"):
            raise HTTPException(409, f"It's assigned to {_n(a['assigned_to'])}. Return it first, or choose Move.")
        sn("POST", f"hardware/{aid}/checkin", {"note": _note(p, {"note": "moving"})})
    sn("POST", f"hardware/{aid}/checkout", b)
    _drop("hardware", "people")
    _sim_sync(db, aid)
    _log(db, p, req, "checkout", a.get("asset_tag") or aid, {"to": to, **{k: v for k, v in b.items() if k.startswith("assigned_")}})
    return {"ok": True}


def _sim_sync(db, aid):
    """A SIM's holder in Snipe-IT is copied to its phone-bill line, so Phone bills and Assets never disagree."""
    try:
        from . import assets_io
        assets_io.sim_to_billing(db, aid)
    except Exception as e:                  # the change in Snipe-IT stands; a failed copy is logged and fixed by the next sync
        log.warning("sim billing sync failed for asset %s: %s", aid, e)


@router.post("/hardware/{aid}/checkin")
def hw_checkin(aid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    a = _get(f"hardware/{aid}", ids, "That asset")
    b = {"note": _note(p, body)}
    if body.get("status_id"):
        b["status_id"] = _int(body["status_id"], "Status")
    if body.get("location_id"):
        b["location_id"] = _loc_ok(ids, body["location_id"])
    sn("POST", f"hardware/{aid}/checkin", b)
    _drop("hardware", "people")
    _sim_sync(db, aid)
    _log(db, p, req, "checkin", a.get("asset_tag") or aid)
    return {"ok": True}


@router.post("/audit")
def hw_audit(body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    mine = {a["id"]: a for a in _mine(ids, _rows("hardware"))}
    done = 0
    for i in [_int(x, "The asset") for x in (body.get("ids") or [])][:200]:
        if i in mine:
            b = {"asset_tag": mine[i]["tag"], "note": _note(p, body)}
            if body.get("location_id"):
                b["location_id"] = _loc_ok(ids, body["location_id"])
            sn("POST", "hardware/audit", b)
            done += 1
    _drop("hardware")
    _log(db, p, req, "audit", f"{done} assets")
    return {"ok": True, "audited": done}


@router.post("/hardware/{aid}/maintenance")
def hw_maint(aid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    _get(f"hardware/{aid}", ids, "That asset")
    if not body.get("title"):
        raise HTTPException(400, "Say what was done.")
    b = {"asset_id": aid, "title": str(body["title"])[:150], "asset_maintenance_type": body.get("type") or "Maintenance",
         "start_date": body.get("start") or date.today().isoformat(), "notes": _note(p, body), "is_warranty": 1 if body.get("warranty") else 0}
    if body.get("cost"):
        b["cost"] = str(body["cost"])
    if body.get("supplier_id"):
        b["supplier_id"] = _int(body["supplier_id"], "Supplier")
    if body.get("done"):
        b["completion_date"] = body["done"]
    try:
        sn("POST", "maintenances", b)
    except HTTPException:
        sn("POST", "hardware/maintenances", b)
    _log(db, p, req, "maintenance", aid, {"title": b["title"]})
    return {"ok": True}


# ------------------------------------------------------------------ accessories, consumables, components, licences
STOCK = {"accessories": ("name", "qty", "min_amt", "model_number", "order_number", "purchase_date", "purchase_cost", "notes"),
         "consumables": ("name", "qty", "min_amt", "model_number", "item_no", "order_number", "purchase_date", "purchase_cost", "notes"),
         "components": ("name", "qty", "min_amt", "serial", "order_number", "purchase_date", "purchase_cost", "notes"),
         "licenses": ("name", "seats", "serial", "license_name", "license_email", "expiration_date", "order_number", "purchase_date", "purchase_cost", "notes", "reassignable", "maintained")}
STOCK_INTS = ("category_id", "manufacturer_id", "supplier_id", "location_id", "qty", "min_amt", "seats")


def _stock_body(ids, kind, body, new):
    b = _clean(body, STOCK[kind] + tuple(k for k in STOCK_INTS if k not in STOCK[kind] and not (kind == "licenses" and k == "location_id")), STOCK_INTS)
    if kind == "licenses" and "serial" in b:
        b["product_key"] = b.pop("serial")
    if "location_id" in b:
        _loc_ok(ids, b["location_id"])
    if new or "company_id" in body:
        cid = _company_for_new(ids, body.get("company_id"))
        if cid is not None:
            b["company_id"] = cid
    return b


@router.post("/stock/{kind}")
def stock_create(kind: str, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in STOCK:
        raise HTTPException(404, "Unknown kind.")
    ids = _need(p, "modify")
    b = _stock_body(ids, kind, body, True)
    if not b.get("name") or not b.get("category_id"):
        raise HTTPException(400, "Name and category are required.")
    if kind != "licenses":
        b.setdefault("qty", 1)
    else:
        b.setdefault("seats", 1)
    r = sn("POST", kind, b)
    _drop(kind)
    _log(db, p, req, f"{kind}.create", b["name"], {"company": b.get("company_id")})
    return {"ok": True, "id": (r.get("payload") or {}).get("id")}


@router.post("/stock/{kind}/{iid}")
def stock_update(kind: str, iid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in STOCK:
        raise HTTPException(404, "Unknown kind.")
    ids = _need(p, "modify")
    _get(f"{kind}/{iid}", ids)
    b = _stock_body(ids, kind, body, False)
    if not b:
        raise HTTPException(400, "Nothing to change.")
    sn("PATCH", f"{kind}/{iid}", b)
    _drop(kind)
    _log(db, p, req, f"{kind}.update", iid, {"fields": ",".join(b)})
    return {"ok": True}


@router.post("/stock/{kind}/{iid}/delete")
def stock_delete(kind: str, iid: int, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in STOCK:
        raise HTTPException(404, "Unknown kind.")
    ids = _need(p, "full")
    x = _get(f"{kind}/{iid}", ids)
    sn("DELETE", f"{kind}/{iid}")
    _drop(kind)
    _log(db, p, req, f"{kind}.delete", x.get("name") or iid)
    return {"ok": True}


@router.post("/stock/{kind}/{iid}/checkout")
def stock_checkout(kind: str, iid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    if kind not in STOCK:
        raise HTTPException(404, "Unknown kind.")
    x = _get(f"{kind}/{iid}", ids)
    note = _note(p, body)
    if kind == "components":
        aid = _int(body.get("asset_id"), "Asset")
        _get(f"hardware/{aid}", ids, "The target asset")
        sn("POST", f"components/{iid}/checkout", {"assigned_to": aid, "assigned_qty": max(1, int(body.get("qty") or 1)), "note": note})
    else:
        uid = _person_ok(ids, body.get("user_id"))["id"]
        if kind == "accessories":
            sn("POST", f"accessories/{iid}/checkout", {"assigned_user": uid, "checkout_to_type": "user", "assigned_to": uid, "checkout_qty": max(1, int(body.get("qty") or 1)), "note": note})
        elif kind == "consumables":
            for _ in range(max(1, min(int(body.get("qty") or 1), 50))):
                sn("POST", f"consumables/{iid}/checkout", {"assigned_to": uid, "note": note})
        else:
            seats = [s for s in _all(f"licenses/{iid}/seats", cap=1000) if not (s.get("assigned_user") or s.get("assigned_asset"))]
            if not seats:
                raise HTTPException(409, "No free seats left on this licence.")
            sn("PATCH", f"licenses/{iid}/seats/{seats[0]['id']}", {"assigned_to": uid, "note": note})
    _drop(kind, "people")
    _log(db, p, req, f"{kind}.checkout", x.get("name") or iid, {k: body.get(k) for k in ("user_id", "asset_id", "qty") if body.get(k)})
    return {"ok": True}


@router.post("/license/{lid}/seats/{seat}/free")
def license_free(lid: int, seat: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = _need(p, "modify")
    _get(f"licenses/{lid}", ids, "That licence")
    sn("PATCH", f"licenses/{lid}/seats/{seat}", {"assigned_to": None, "asset_id": None, "note": _note(p, body)})
    _drop("licenses", "people")
    _log(db, p, req, "licenses.checkin", lid, {"seat": seat})
    return {"ok": True}


# ------------------------------------------------------------------ shared catalogue (models, categories, makers, suppliers, locations)
CAT = {"models": ("name", "model_number", "category_id", "manufacturer_id", "eol", "notes"),
       "categories": ("name", "category_type"),
       "manufacturers": ("name", "url", "support_url", "support_phone", "support_email"),
       "suppliers": ("name", "contact", "phone", "email", "address", "city", "country", "url", "notes"),
       "locations": ("name", "parent_id", "address", "city", "country", "currency")}


@router.post("/catalogue/{kind}")
def cat_create(kind: str, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in CAT:
        raise HTTPException(404, "Unknown kind.")
    ids = _need(p, "modify")
    b = _clean(body, CAT[kind], ("category_id", "manufacturer_id", "parent_id", "eol"))
    if not b.get("name"):
        raise HTTPException(400, "A name is required.")
    if kind == "models" and not b.get("category_id"):
        raise HTTPException(400, "Choose the category for this model.")
    if kind == "categories" and b.get("category_type") not in ("asset", "accessory", "consumable", "component", "license"):
        raise HTTPException(400, "Choose what kind of category this is.")
    if kind == "locations":
        if ids is not None:
            if not b.get("parent_id"):
                raise HTTPException(400, "Put the new location under one of your locations.")
            _loc_ok(ids, b["parent_id"])
    r = sn("POST", kind, b)
    _drop("lookups", "locations")
    _log(db, p, req, f"{kind}.create", b["name"])
    return {"ok": True, "id": (r.get("payload") or {}).get("id")}


@router.post("/catalogue/{kind}/{iid}/delete")
def cat_delete(kind: str, iid: int, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in CAT:
        raise HTTPException(404, "Unknown kind.")
    if not p.superadmin:
        raise HTTPException(403, "Only Ritesh Vyas can delete shared catalogue entries.")
    sn("DELETE", f"{kind}/{iid}")
    _drop("lookups", "locations")
    _log(db, p, req, f"{kind}.delete", iid)
    return {"ok": True}


@router.post("/refresh")
def refresh(p: authz.Principal = Depends(current)):
    scope(p)
    _drop()
    return {"ok": True}
