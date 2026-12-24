"""Daily operations: phone board with click-to-dial, safety log, costs in one currency, network details for the map."""
import logging
import time
from collections import defaultdict
from datetime import date, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB
from nexus_settings import S

from . import authz, divs, fleet, live, lockout
from .auth import audit, client_ip, current
from .db import get_db, session_scope
from .models import Setting, User, now

router = APIRouter(prefix="/api/daily")
CUR = {"AED": "UAE dirham", "USD": "US dollar", "EUR": "Euro", "GBP": "Pound sterling", "INR": "Indian rupee", "SAR": "Saudi riyal", "CHF": "Swiss franc", "CAD": "Canadian dollar",
       "AUD": "Australian dollar", "SGD": "Singapore dollar", "JPY": "Japanese yen", "GNF": "Franc (GNF)", "SLE": "Leone (SLE)", "XOF": "West African CFA franc"}
CUR = {k: CUR.get(k, k) for k in (S.data["org"].get("currencies") or CUR)}      # settings.json org.currencies: the ones you use
HOME = (S.data["org"].get("currency") or "AED").upper()                             # settings.json org.currency: costs are added up in it
CUR.setdefault(HOME, HOME)


# ------------------------------------------------------------------ phones
def _login(e) -> str:
    ad = e.get("ad") or ""
    return str((ad.get("login") or ad.get("username") or "") if isinstance(ad, dict) else ad).lower()


def _board(db, p):
    exts = live.cached(("pbx-ext",), 30, lambda: lockout._eng("GET", "pbx", "extensions", p)["extensions"])
    users = {u.username.lower(): u for u in db.scalars(select(User).where(User.enabled.is_(True)))}
    from .phone import lines
    it, out, given = authz.can(p, "console:pbx"), [], {x: u for u, x in lines(db).items()}
    for e in exts:
        u = users.get(given.get(str(e["ext"])) or _login(e))
        if u is None and not it:                       # an extension without a person: only IT knows whose it is
            continue
        if u is not None and not it and not divs.sees(p, u.division, names=True):
            continue
        st = str(e.get("status") or "").lower()
        out.append({"ext": str(e["ext"]), "name": (u.display_name if u else e.get("fullname") or e.get("name")) or "", "username": u.username if u else "", "title": u.title if u else "", "department": u.department.name if u and u.department else "",
                    "state": "offline" if not e.get("online") else "busy" if "use" in st or "busy" in st else "ringing" if "ring" in st else "free", "mine": bool(u) and given.get(str(e["ext"])) == p.username.lower()})
    return sorted(out, key=lambda x: (x["name"].lower(), x["ext"]))


@router.get("/phones")
def phones(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    try:
        items = _board(db, p)
    except RuntimeError:
        raise HTTPException(502, "The phone system is not answering.")
    me = next((x for x in items if x["mine"]), None)
    n = defaultdict(int)
    for x in items:
        n[x["state"]] += 1
    return {"items": items, "my_ext": me["ext"] if me else "", "can_call": bool(me), "counts": {k: n[k] for k in ("free", "busy", "ringing", "offline")},
            "why": "" if me else "You have no phone line yet. Ask IT."}


# ------------------------------------------------------------------ safety
@router.get("/safety")
def safety(days: int = Query(180, ge=7, le=1095), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Near misses and incidents from the shift reports and from the safety form, in one list. Rows are limited to the reader's divisions."""
    from . import workflows as wf
    from .shift import ShiftLog
    since, items = date.today() - timedelta(days=days), []
    for s in db.scalars(select(ShiftLog).where(ShiftLog.safety != "ok", ShiftLog.day >= since)):
        items.append({"id": f"s{s.id}", "source": "shift", "day": s.day.isoformat(), "kind": s.safety, "place": " · ".join(x for x in (s.site, s.area) if x), "text": s.safety_note, "by": s.author_name, "status": "reported", "to": "/shift"})
    cx = wf._Ctx(db, p)
    for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.def_key == "safety_incident", wf.WfRequest.created_at >= now() - timedelta(days=days))):
        if wf.can_view(db, p, r, cx):
            d = r.data or {}
            kind = "near_miss" if "near" in str(d.get("kind") or d.get("type") or d.get("severity") or "").lower() else "incident"
            items.append({"id": f"r{r.id}", "source": "form", "day": r.created_at.date().isoformat(), "kind": kind, "place": str(d.get("site") or d.get("location") or d.get("where") or ""), "text": r.title, "by": r.requester_name, "status": r.status, "to": f"/requests/{r.id}"})
    items.sort(key=lambda x: x["day"], reverse=True)
    months = defaultdict(lambda: {"near_miss": 0, "incident": 0})
    for x in items:
        months[x["day"][:7]][x["kind"]] += 1
    last = next((x["day"] for x in items if x["kind"] == "incident"), None)
    reports = db.scalar(select(ShiftLog.id).where(ShiftLog.day >= since).limit(1)) is not None
    return {"items": items[:500], "months": [{"month": k, **v} for k, v in sorted(months.items())], "counts": {k: sum(x["kind"] == k for x in items) for k in ("near_miss", "incident")},
            "days_without_incident": (date.today() - date.fromisoformat(last)).days if last else None, "has_reports": reports or bool(items), "days": days}


# ------------------------------------------------------------------ money
def _rates(db) -> dict:
    s = db.get(Setting, "fx_rates")
    return dict((s.value or {}) if s else {})


def _aed(rates, amount, cur):
    """In the home currency, or None when nobody has set the rate: a missing rate is never guessed."""
    if cur in ("", HOME):
        return amount
    r = (rates.get("rates") or {}).get(cur)
    return amount * r if r else None


# Live rates: two free public sources, asked once a day. A rate counts only when both agree within 10%; otherwise the last good one stays.
# Nothing about the company is sent. A rate an administrator fixed by hand wins until it is cleared.
SOURCES = {"open.er-api.com": (f"https://open.er-api.com/v6/latest/{HOME}", lambda d: {k.upper(): v for k, v in d["rates"].items()}),
           "currency-api": (f"https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/{HOME.lower()}.min.json", lambda d: {k.upper(): v for k, v in d[HOME.lower()].items()})}


def _market() -> list[dict]:
    out = []
    for name, (url, read) in SOURCES.items():
        try:
            r = httpx.get(url, timeout=15, follow_redirects=False, headers={"User-Agent": "Mozilla/5.0"})
            r.raise_for_status()
            out.append({k: float(v) for k, v in read(r.json()).items() if k in CUR and isinstance(v, (int, float)) and v > 0})
        except Exception as x:
            logging.getLogger("nexus.rates").warning("%s: %s", name, type(x).__name__)
    return out


def _effective(v: dict) -> dict:
    v["rates"] = {**(v.get("auto") or {}), **(v.get("fixed") or {})}
    return v


def refresh_rates(db, sources=None) -> int:
    """Home currency for one unit of each currency. Returns how many were updated."""
    src = _market() if sources is None else sources
    if len(src) < 2:
        return 0
    s = db.get(Setting, "fx_rates") or Setting(key="fx_rates", value={})
    v = dict(s.value or {})
    if "auto" not in v:                                       # rates typed in before there were live ones stay fixed
        v["fixed"] = dict(v.get("rates") or {})
    auto, n = dict(v.get("auto") or {}), 0
    for k in CUR:
        a, b = src[0].get(k), src[1].get(k)
        if k != HOME and a and b and abs(a - b) / a <= 0.10:
            auto[k], n = round(1 / a, 10), n + 1
    if n:
        v.update(auto=auto, auto_at=now().isoformat())
        s.value = _effective(v)
        db.add(s)
    return n


def rates_loop():
    time.sleep(20)
    while True:
        n = 0
        try:
            with session_scope() as db:
                n = refresh_rates(db)
        except Exception as x:
            logging.getLogger("nexus.rates").warning("rates: %s", type(x).__name__)
        time.sleep(12 * 3600 if n else 3600)


@router.get("/rates")
def rates(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = _rates(db)
    return {"base": HOME, "currencies": [{"code": k, "name": v, "rate": 1 if k == HOME else (r.get("rates") or {}).get(k), "fixed": k in (r.get("fixed") or {})} for k, v in CUR.items()], "live_at": r.get("auto_at", ""), "set_by": r.get("by", ""), "set_at": r.get("at", ""), "can_edit": p.superadmin or p.role == "admin"}


class RatesIn(BaseModel):
    rates: dict[str, float | None]


@router.put("/rates")
def put_rates(b: RatesIn, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only administrators set the exchange rates.")
    s = db.get(Setting, "fx_rates") or Setting(key="fx_rates")
    cur = dict(s.value or {})
    auto, new = cur.get("auto") or {}, {}
    for k, v in b.rates.items():
        if k not in CUR or k == HOME or v is None or (auto.get(k) and abs(v - auto[k]) / auto[k] < 0.001):      # empty or the live value: follow the market
            continue
        if not 0 < v < 1000:
            raise HTTPException(400, f"{k}: enter how many {HOME} one {CUR[k]} is worth.")
        new[k] = v
    old = cur.get("fixed") or cur.get("rates")
    s.value = _effective({**cur, "auto": auto, "fixed": new, "by": p.username, "at": now().isoformat()})
    db.add(s)
    audit(db, p.username, "rates.set", HOME, {"old": old, "new": new}, client_ip(req))
    db.commit()
    return rates(p, db)


@router.get("/costs")
def costs(months: int = Query(6, ge=1, le=24), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Fleet (fuel, repairs) and travel per month in the home currency. Amounts without a rate are listed separately, not added."""
    from . import travel
    see_fleet, see_travel = p.superadmin or fleet._admin(p), travel._desk(p)
    if not (see_fleet or see_travel):
        raise HTTPException(403, "Costs are for the transport desk, the travel desk and administrators.")
    r, first = _rates(db), date.today().replace(day=1)
    for _ in range(months - 1):
        first = (first - timedelta(days=1)).replace(day=1)
    by, missing = defaultdict(lambda: {"fuel": 0.0, "repairs": 0.0, "travel": 0.0}), defaultdict(float)
    veh, km, litres = defaultdict(float), defaultdict(int), defaultdict(float)

    def add(day, what, amount, cur, v=None):
        if not amount:
            return
        cur = (cur or "").strip().upper()
        x = _aed(r, float(amount), cur)
        if x is None:
            missing[cur] += float(amount)
            return
        by[day.isoformat()[:7]][what] += x
        if v is not None:
            veh[v] += x
    if see_fleet:
        for f in db.scalars(select(fleet.FuelLog).where(fleet.FuelLog.at >= first)):
            add(f.at.date(), "fuel", f.cost, f.currency, f.vehicle_id)
            litres[f.vehicle_id] += f.litres or 0
        for d in db.scalars(select(fleet.Defect).where(fleet.Defect.at >= first)):
            add((d.fixed_at or d.at).date(), "repairs", d.cost, "", d.vehicle_id)
        for t in db.scalars(select(fleet.Trip).where(fleet.Trip.ended_at >= first)):
            if t.odo_start and t.odo_end and t.odo_end > t.odo_start:
                km[t.vehicle_id] += t.odo_end - t.odo_start
    if see_travel:
        for t in db.scalars(select(travel.Trip).where(travel.Trip.depart >= first, travel.Trip.status != "cancelled")):
            add(t.depart, "travel", t.cost, t.currency)
    vm = {v.id: v for v in db.scalars(select(fleet.Vehicle))} if see_fleet else {}
    ids = set(veh) | set(km) | set(litres)
    return {"base": HOME, "fleet": see_fleet, "travel": see_travel, "months": [{"month": k, **{a: round(b, 2) for a, b in v.items()}} for k, v in sorted(by.items())],
            "vehicles": sorted(({"plate": vm[i].plate, "name": vm[i].name, "cost": round(veh[i], 2), "km": km[i], "litres": round(litres[i], 1), "per_km": round(veh[i] / km[i], 2) if km[i] and veh[i] else None,
                                 "per_100km": round(100 * litres[i] / km[i], 1) if km[i] and litres[i] else None} for i in ids if i in vm), key=lambda x: -x["cost"])[:50],
            "missing_rates": [{"currency": k or "?", "amount": round(v, 2)} for k, v in sorted(missing.items())]}


# ------------------------------------------------------------------ network details for the infrastructure map
@router.get("/network")
def network(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Address plan, office network and VPN for the map. Device names only for people who may see every division; others get numbers."""
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")
    names, out, missing = divs.scope(p) is None, {}, []

    def ask(key, label, area, route, fn):
        try:
            out[key] = fn(live.cached((f"net-{area}",), 60, lambda: lockout._eng("GET", area, route, p)))
        except Exception:
            out[key] = None
            missing.append(label)
    ask("prefixes", "NetBox", "ipam", "overview", lambda d: [{k: x.get(k) for k in ("prefix", "description", "vlan", "size", "recorded", "seen", "pct", "depth")} for x in d["prefixes"]])
    ask("address_plan", "NetBox", "ipam", "overview", lambda d: {k: d["counts"].get(k) for k in ("addresses", "unrecorded", "unrecorded_up", "stale", "dup_mac")})
    ask("lan", "Network watch", "lanwatch", "overview", lambda d: {"counts": d["counts"], "hosts": [{"name": h["name"] or h["dns"] or h["vendor"] or "?", "ip": h["ip"], "mac": h["mac"], "vendor": h["vendor"], "online": h["online"], "known": h["known"], "first": h["first"]} for h in d["hosts"]] if names else None})

    def vpn(d):
        n = [x for x in d["nodes"] if not x.get("expired")]
        return {"counts": {"all": len(n), "online": sum(bool(x["online"]) for x in n), "routers": sum(bool(x.get("routes_approved")) for x in n)},
                "nodes": [{"name": x["name"], "ip": (x.get("ips") or [""])[0], "kind": x["kind"], "online": bool(x["online"]), "seen": x.get("seen"), "routes": x.get("routes_approved") or []} for x in n] if names else None}
    ask("vpn", "VPN", "vpn", "nodes", vpn)
    lines = {}
    for key, q in {"internet_down": live.STATS["wan"][1], "internet_up": live.STATS["wan"][2], "cpu": live.STATS["cpu"][1], "memory": live.STATS["mem"][1], "firewall_states": "opnsense_pf_states"}.items():
        v = [x for _, x in live.series(q, 6 * 3600, 600)]
        lines[key] = v or None
    return {**out, "trends": lines, "names": names, "terminal": authz.can(p, "console:terminal"), "missing": sorted(set(missing))}
