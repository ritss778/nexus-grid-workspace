"""Asset link wizard — puts managed PCs and tablets that have no Snipe-IT record into the register, under the right company.

Admins only, because it decides which division sees a device. For every unlinked device it suggests a company and says why; nothing
is saved until an admin confirms. The request only names a device and a company: serial, model and maker are read again from MDM
here. Snipe-IT and MDM are then joined by serial number, as for every other device. Each batch can be undone."""
import re
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from . import assets as A, authz, devices
from .auth import audit, client_ip, current
from .db import get_db
from .models import Setting, User

router = APIRouter(prefix="/api/assets/unlinked")
MARK = "Added by the asset link wizard"
MAKERS = {"hewlett-packard": "HP", "hp": "HP", "dell": "Dell", "lenovo": "Lenovo", "asus": "ASUS", "samsung": "Samsung", "acer": "Acer", "microsoft": "Microsoft"}
LAPTOP = re.compile(r"laptop|notebook|thinkpad|ideapad|elitebook|probook|vivobook|zenbook|latitude|x360|yoga", re.I)
VIRTUAL = re.compile(r"qemu|virtual machine|vmware|virtualbox", re.I)


def _admin(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only the dashboard admins can decide which company a device belongs to.")
    return p


def _n(s):
    return re.sub(r"[^a-z0-9]", "", A._fold(str(s or "")))


def _company(division, country=""):
    """The register's company for a division and country, if there is exactly one."""
    pre = A.DIV_PREFIX.get(division)
    hits = [c for c in A._companies() if pre and A._fold(c["name"]).startswith(pre)]
    if country:
        hits = [c for c in hits if A._fold(country) in A._fold(c["name"])] or ([] if len(hits) > 1 else hits)
    return hits[0] if len(hits) == 1 else None


def _people(db):
    out = []
    for u in db.scalars(select(User).where(User.enabled.is_(True))):
        ou = [A._fold(x) for x in (u.ou_path or "").split(" / ")]
        c = _company(u.division or "", next((x for x in ou[1:] if len(x) > 2 and any(x in A._fold(co["name"]) for co in A._companies())), "")) if u.division else None
        name = _n(u.display_name)
        if c and len(name) >= 8:
            out.append((name, u.display_name, c))
    return out


def _state(db):
    s = db.get(Setting, "asset_link")
    return s, dict((s.value if s else None) or {})


def _save(db, s, v):
    if s:
        s.value = v
    else:
        db.add(Setting(key="asset_link", value=v))


def _unlinked(db):
    """Every managed device without a register entry, with the evidence for each suggestion."""
    d, errs = devices._load()
    inv, by_dev, vpn_by_host, *_ = devices._index(d)
    serials = {h["serial"].lower(): h for h in A._rows("hardware") if h["serial"]}
    people = _people(db)
    items, line = [], {}

    def note_line(ip, c):
        if ip and not ip.startswith(("10.", "192.168.", "100.")):
            line.setdefault(ip, set()).add(c["id"])

    cname = {c["id"]: c for c in A._companies()}
    for w in d["win"]:
        f, m = w.get("fleet") or {}, w.get("mesh") or {}
        a = by_dev.get(("windows", str(w["key"])))
        ip = f.get("public_ip") or m.get("ip") or ""
        if a:
            hw = serials.get((a.get("serial") or "").lower())
            if hw and hw["company_id"] in cname:
                note_line(ip, cname[hw["company_id"]])
            continue
        users = m.get("users") or []
        vpn = vpn_by_host.get(devices._host(w.get("name"))) or {}
        ev = []
        if any(str(u).split("\\")[0].lower() in devices._DOMAIN_DIV for u in users):
            c = _company(devices._DOMAIN_DIV[next(str(u).split("\\")[0].lower() for u in users if str(u).split("\\")[0].lower() in devices._DOMAIN_DIV)])
            if c:
                ev.append((3, c, "signs in to that division's own domain"))
        hay = [_n(x) for x in (str(w.get("name")).split("  (")[0], vpn.get("name"), *[str(u).split("\\")[-1] for u in users])]
        who = {n: (dn, c) for n, dn, c in people if any(n in h for h in hay if h)}
        if len(who) == 1:
            dn, c = next(iter(who.values()))
            ev.append((2, c, f"named after {dn}"))
        for s, c, _ in ev:
            if s == 3:
                note_line(ip, c)
        items.append({"kind": "windows", "key": str(w["key"]), "name": w.get("name"), "serial": f.get("serial") or "", "model": f.get("model") or "",
                      "online": bool(w.get("online")), "seen": f.get("seen"), "user": (users[0].split("\\")[-1] if users else ""), "ip": ip, "_ev": ev,
                      "virtual": bool(VIRTUAL.search(f.get("model") or "")), "fleet_id": f.get("id")})
    for t in d["and"]:
        if by_dev.get(("android", str(t.get("number")))):
            continue
        ev = []
        for div in A.DIV_PREFIX:
            if A.DIV_PREFIX[div] in A._fold(t.get("description") or ""):
                c = _company(div)
                if c:
                    ev.append((2, c, "its name says so"))
        items.append({"kind": "android", "key": str(t.get("number")), "name": t.get("description") or t.get("number"), "serial": t.get("serial") or "",
                      "model": ("Samsung " if str(t.get("model") or "").startswith("SM-") else "") + str(t.get("model") or ""), "online": bool(t.get("online")),
                      "seen": t.get("last"), "user": "", "ip": t.get("public_ip") or "", "_ev": ev, "virtual": False, "fleet_id": None})
    for x in items:
        ev = x.pop("_ev")
        shared = line.get(x.pop("ip"), set())
        if len(shared) == 1:
            ev.append((1, cname[next(iter(shared))], "uses the same internet line as devices already placed there"))
        found = {c["id"] for _, c, _ in ev}
        best = max((s for s, *_ in ev), default=0)
        x["reasons"] = [{"company": c["name"], "why": why} for _, c, why in sorted(ev, key=lambda e: -e[0])]
        x["suggest"] = next(iter(found)) if len(found) == 1 else None           # disagreeing evidence: the admin decides
        x["confidence"] = "conflict" if len(found) > 1 else {3: "strong", 2: "likely", 1: "weak"}.get(best, "none")
        x["problem"] = ("A virtual server, not equipment." if x["virtual"] else "MDM reports no serial number, so it can't be matched to a record."
                        if not x["serial"] else "Its serial is already in the register." if x["serial"].lower() in serials else "")
    order = {"strong": 0, "likely": 1, "weak": 2, "conflict": 3, "none": 4}
    return sorted(items, key=lambda x: (bool(x["problem"]), order[x["confidence"]], str(x["name"]).lower())), errs


@router.get("")
def unlinked(p=Depends(_admin), db: DB = Depends(get_db)):
    items, errs = _unlinked(db)
    _, st = _state(db)
    skip = set(st.get("ignored") or [])
    for x in items:
        x["ignored"] = f"{x['kind']}:{x['key']}" in skip
    return {"items": items, "companies": A._companies(), "errors": errs,
            "batches": [{k: b[k] for k in ("id", "at", "by", "count")} for b in reversed(st.get("batches") or [])][:10]}


def _catalogue_id(kind, rows, name, body):
    hit = next((r for r in rows if _n(r["name"]) == _n(name)), None)
    if hit:
        return hit["id"]
    r = A.sn("POST", kind, body)
    iid = (r.get("payload") or {}).get("id")
    rows.append({"id": iid, "name": name})
    return iid


@router.post("/link")
def link(body: dict, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """{items: [{kind, key, company_id}]} — at most 15 at a time, so the page can show progress."""
    want = body.get("items")
    if not isinstance(want, list) or not 0 < len(want) <= 15 or not all(isinstance(x, dict) for x in want):
        raise HTTPException(400, "Choose between 1 and 15 devices.")
    companies = {c["id"]: c for c in A._companies()}
    A._drop("hardware")
    live = {(x["kind"], x["key"]): x for x in _unlinked(db)[0]}
    cats, models, makers = A._all("categories"), A._all("models"), A._all("manufacturers")
    places = A._all("locations")
    out, made = [], []
    for w in want:
        x = live.get((str(w.get("kind")), str(w.get("key"))))
        res = {"kind": w.get("kind"), "key": w.get("key"), "ok": False}
        out.append(res)
        try:
            cid = int(w.get("company_id") or 0)
        except (TypeError, ValueError):
            cid = 0
        if not x or x["problem"] or cid not in companies:
            res["error"] = (x or {}).get("problem") or ("Choose a company." if x else "It is already linked, or MDM no longer lists it.")
            continue
        try:
            first = re.split(r"[\s.]", x["model"].strip() or "Unknown")[0]
            maker = MAKERS.get(first.lower(), first)
            name = "Galaxy Tab A11+" if x["model"].endswith("SM-X236B") else re.sub(rf"^{re.escape(first)}(\s+Inc\.)?\s+", "", x["model"]).strip() or x["model"] or "Unknown model"
            cat = "Tablet" if x["kind"] == "android" else "Laptop" if LAPTOP.search(x["model"]) else "Desktop"
            mk = _catalogue_id("manufacturers", makers, maker, {"name": maker})
            ct = _catalogue_id("categories", cats, cat, {"name": cat, "category_type": "asset"})
            md = _catalogue_id("models", models, name, {"name": name, "category_id": ct, "manufacturer_id": mk,
                                                         "model_number": x["model"].split()[-1] if x["kind"] == "android" else ""})
            b = {"model_id": md, "status_id": 2, "company_id": cid, "name": str(x["name"])[:100], "serial": x["serial"],
                 "notes": f"{MARK} on {datetime.now():%d %b %Y} by {p.username}. In use; holder not recorded yet."}
            loc = next((l["id"] for l in places if A._fold(l["name"]).startswith(A._fold("NEXUS-GRID-" + companies[cid]["name"]))), None)
            if loc:
                b["rtd_location_id"] = loc
            r = A.sn("POST", "hardware", b)
            aid = (r.get("payload") or {}).get("id")
            made.append(aid)
            res.update(ok=True, id=aid, tag=(r.get("payload") or {}).get("asset_tag"), company=companies[cid]["name"])
        except HTTPException as e:
            res["error"] = str(e.detail)
    batch = None
    if made:
        s, st = _state(db)
        batch = f"{int(time.time())}"
        st["batches"] = (st.get("batches") or [])[-19:] + [{"id": batch, "at": datetime.now(timezone.utc).isoformat(), "by": p.username, "count": len(made), "assets": made}]
        _save(db, s, st)
    audit(db, p.username, "assets.link_wizard", batch or "", {"made": made, "failed": sum(1 for r in out if not r["ok"])}, client_ip(req))
    db.commit()
    A._drop()
    devices._forget("assets")
    return {"results": out, "batch": batch}


@router.post("/undo")
def undo(body: dict, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """Remove the records one batch created. Records someone has since assigned or that the wizard didn't make are kept."""
    s, st = _state(db)
    b = next((x for x in st.get("batches") or [] if x["id"] == str(body.get("batch"))), None)
    if not b:
        raise HTTPException(404, "That batch isn't in the list any more.")
    gone, kept = [], []
    for aid in b["assets"]:
        try:
            a = A.sn("GET", f"hardware/{int(aid)}")
            if a.get("assigned_to") or MARK not in (a.get("notes") or ""):
                kept.append(a.get("asset_tag") or aid)
                continue
            A.sn("DELETE", f"hardware/{int(aid)}")
            gone.append(aid)
        except HTTPException as e:
            if e.status_code != 404:
                kept.append(aid)
    st["batches"] = [x for x in st["batches"] if x["id"] != b["id"]]
    _save(db, s, st)
    audit(db, p.username, "assets.link_undo", b["id"], {"removed": gone, "kept": kept}, client_ip(req))
    db.commit()
    A._drop()
    devices._forget("assets")
    return {"removed": len(gone), "kept": kept}


@router.post("/ignore")
def ignore(body: dict, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """Hide a device that isn't company equipment (or show it again)."""
    k = f"{body.get('kind')}:{body.get('key')}"[:200]
    s, st = _state(db)
    cur = set(st.get("ignored") or [])
    cur = cur | {k} if body.get("on", True) else cur - {k}
    st["ignored"] = sorted(cur)[-500:]
    _save(db, s, st)
    audit(db, p.username, "assets.link_ignore", k, {"on": bool(body.get("on", True))}, client_ip(req))
    db.commit()
    return {"ok": True}
