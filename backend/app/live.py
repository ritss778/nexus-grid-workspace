"""Live numbers for the shell, Home panels, cards and alerts. Queries are fixed on the server and gated by permissions;
results are cached for a few seconds so 200 people on the dashboard cost the same as one."""
import importlib.util, logging, math, threading, time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config
from .auth import current, need
from .db import get_db
from .models import Card, Setting

log = logging.getLogger("nexus.live")
router = APIRouter(prefix="/api/live")
_cache, _lock = {}, threading.Lock()
_http = httpx.Client(timeout=12)


def cached(key, ttl, fn):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now, val)
    return val


def prom(q):
    def run():
        try:
            r = _http.get(config.PROMETHEUS + "/api/v1/query", params={"query": q}).json()
            return r["data"]["result"] if r.get("status") == "success" else []
        except Exception as ex:
            log.debug("prom %s: %s", q, ex)
            return None
    return cached(("q", q), 15, run)


def one(q):
    r = prom(q)
    if not r:
        return None
    try:
        v = float(r[0]["value"][1])
        return v if math.isfinite(v) else None
    except (KeyError, ValueError, IndexError):
        return None


def series(q, span, step):
    def run():
        end = time.time()
        try:
            r = _http.get(config.PROMETHEUS + "/api/v1/query_range",
                          params={"query": q, "start": end - span, "end": end, "step": step}).json()
            res = r["data"]["result"]
            return [[float(t), float(v)] for t, v in res[0]["values"]] if res else []
        except Exception:
            return []
    return cached(("r", q, span, step), 30, run)


# ---------------------------------------------------------------- alerts (reuses the old portal's rule engine as is)
_notify = None


_notify_lock = threading.Lock()


def notify():
    """The old portal's rule engine, loaded once (under a lock: a half-loaded module must never be used)."""
    global _notify
    with _notify_lock:
        if _notify is None:
            spec = importlib.util.spec_from_file_location("ga_notify", config.OLD_PORTAL_DIR + "/notify.py")
            m = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(m)
            _notify = m
    return _notify


_pub = None
_pub_lock = threading.Lock()


def public(text):
    """Internal addresses → published names (portal/public_urls.py), old /admin/<console> paths → the app's pages."""
    global _pub
    if _pub is None:
        with _pub_lock:
            if _pub is None:
                spec = importlib.util.spec_from_file_location("ga_public_urls", config.OLD_PORTAL_DIR + "/public_urls.py")
                m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); _pub = m.pub
    if not isinstance(text, str):
        return text
    import re as _re
    text = _re.sub(r"^/admin/([a-z]+)(?=/|$|\?)", r"/consoles/\1", text)
    return _pub(text)


def alerts_data():
    try:
        d = notify().evaluate()
        for it in d.get("items", []) + d.get("resolved", []):
            if isinstance(it, dict):
                for k in ("link", "url", "href", "detail"):
                    if k in it:
                        it[k] = public(it[k])
        return d
    except Exception as ex:
        log.warning("alerts: %s", ex)
        return {"items": [], "counts": {"critical": 0, "warning": 0, "info": 0}, "cats": {}, "errors": [str(ex)[:160]], "resolved": []}


# ---------------------------------------------------------------- top bar
STATS = {
    "cpu": ("Host CPU", "max(pve_node_cpu_usage_ratio) * 100", None),
    "mem": ("Host memory", "max(pve_node_memory_usage_bytes / pve_node_memory_size_bytes) * 100", None),
    "wan": ("Internet ↓ / ↑", 'rate(opnsense_interface_receive_bytes_total{interface="pppoe0"}[2m]) * 8 / 1e6',
            'rate(opnsense_interface_transmit_bytes_total{interface="pppoe0"}[2m]) * 8 / 1e6'),
    "svc": ("Services up", "sum(probe_success)", "count(probe_success)"),
    "bk": ("Newest SQL backup", "max(app_erp_backup_age_seconds) / 3600", None),
}


@router.get("/topbar")
def topbar(p: authz.Principal = Depends(current)):
    out = {}
    if authz.can(p, "feature:estate"):
        for k, (label, q, q2) in STATS.items():
            out[k] = {"label": label, "v": one(q), "v2": one(q2) if q2 else None}
        out["cpu"]["spark"] = [v for _, v in series(STATS["cpu"][1], 3600, 120)]
        out["wan"]["spark"] = [v for _, v in series(STATS["wan"][1], 3600, 120)]
    if authz.can(p, "feature:alerts"):
        a = alerts_data()
        out["alerts"] = a.get("counts", {})
    return out


def _health():
    up, tot = one("sum(probe_success)"), one("count(probe_success)")
    tdown, ttot = one("count(up == 0) or vector(0)"), one("count(up)")
    fire = one('sum(grafana_alerting_alerts{state="alerting"}) or vector(0)')
    bk = one("max(app_erp_backup_age_seconds) / 3600")
    uns = one("(sum(app_nas_cloudsync_failed) or vector(0)) + (count((app_nas_cloudsync_unsynced_files > 0) and on(task) (app_nas_cloudsync_last_success_age_seconds > 10800)) or vector(0))")
    parts = [["Services", up / tot if up is not None and tot else 0, 40], ["Targets", 1 - (tdown or 0) / ttot if ttot else 0, 15],
             ["Alerts", .5 if fire is None else max(0, 1 - fire / 8), 15],
             ["Backups", .5 if bk is None else 1 if bk <= 3 else .5 if bk <= 8 else 0, 15],
             ["Cloud copy", .5 if uns is None else 1 if uns == 0 else .4, 15]]
    return {"score": round(sum(v * w for _, v, w in parts)), "parts": [{"label": l, "pct": round(v * 100)} for l, v, _ in parts],
            "services_up": up, "services_total": tot, "targets_down": tdown, "grafana_firing": fire, "backup_age_h": bk}


@router.get("/home")
def home(p: authz.Principal = Depends(need("feature:estate"))):
    """One call for the Flutter app's live panels (Home, Control Center, status drawer): host, internet, services and backup in one object."""
    h = cached("health", 20, _health)
    rx, tx = one(STATS["wan"][1]), one(STATS["wan"][2])
    r1 = lambda v: None if v is None else round(v, 1)
    return {"pve": {"cpu_pct": r1(one(STATS["cpu"][1])), "ram_pct": r1(one(STATS["mem"][1]))},
            "wan": {"rx_mbps": r1(rx), "tx_mbps": r1(tx)},
            "services": {"up": h.get("services_up"), "total": h.get("services_total")},
            "backup": {"age_hours": r1(h.get("backup_age_h"))},
            "score": h.get("score"), "targets_down": h.get("targets_down"), "firing": h.get("grafana_firing")}


@router.get("/estate")
def estate(p: authz.Principal = Depends(need("feature:estate"))):
    h = cached("health", 20, _health)
    a = alerts_data() if authz.can(p, "feature:alerts") else {}
    return {**h, "critical": (a.get("counts") or {}).get("critical"), "warnings": (a.get("counts") or {}).get("warning")}


@router.get("/alerts")
def alerts(p: authz.Principal = Depends(need("feature:alerts"))):
    return alerts_data()


@router.get("/alerts/detail")
def alerts_detail(p: authz.Principal = Depends(need("feature:alerts"))):
    """Long-format details for every current notification (recent log lines, metric history, what to check) — the full-screen notification view."""
    try:
        d = notify().detail_all()
        return d
    except Exception as ex:
        log.warning("alert details: %s", ex)
        return {"generated": time.time(), "details": {}, "error": str(ex)[:160]}


@router.get("/pulse")
def pulse(p: authz.Principal = Depends(need("feature:estate"))):
    return {"cpu": series(STATS["cpu"][1], 3600, 60), "now": one(STATS["cpu"][1])}


@router.get("/guests")
def guests(metric: str = Query("cpu", pattern="^(cpu|mem)$"), p: authz.Principal = Depends(need("feature:estate"))):
    q = 'topk(9, 100 * pve_memory_usage_bytes{type=~"lxc|qemu"} / pve_memory_size_bytes{type=~"lxc|qemu"})' if metric == "mem" \
        else 'topk(9, 100 * pve_cpu_usage_ratio{type=~"lxc|qemu"})'
    rows = [{"label": r["metric"].get("name") or r["metric"].get("vmid"), "v": float(r["value"][1])} for r in (prom(q) or [])]
    rows = [r for r in rows if math.isfinite(r["v"]) and r["label"] not in set(S.data.get("hidden_guests", []))]
    return sorted(rows, key=lambda r: -r["v"])


@router.get("/traffic")
def traffic(span: str = Query("24h", pattern="^(6h|24h|7d)$"), p: authz.Principal = Depends(need("feature:estate"))):
    s, st = {"6h": (21600, 120), "24h": (86400, 600), "7d": (604800, 3600)}[span]
    return {"down": series(STATS["wan"][1], s, st), "up": series(STATS["wan"][2], s, st)}


# ---------------------------------------------------------------- cards
def _fmt(v, f):
    if v is None:
        return "—"
    f = f or {}
    t = f.get("type", "number")
    digits = (f.get("options") or {}).get("maximumFractionDigits", 0 if abs(v) >= 100 or float(v).is_integer() else 1)
    if t == "percent":
        s = f"{v:.{digits}f}%"
    elif t == "bytes":
        units = ["B", "KB", "MB", "GB", "TB", "PB"]
        i = 0
        while abs(v) >= 1024 and i < len(units) - 1:
            v /= 1024
            i += 1
        s = f"{v:.1f} {units[i]}"
    elif t == "duration":
        s = f"{v / 3600:.1f} h" if v >= 3600 else f"{v / 60:.0f} min"
    else:
        s = f"{v:,.{digits}f}"
    return f"{f.get('prefix', '')}{s}{f.get('suffix', '')}"


def card_values(card: Card):
    w = card.widget or {}
    if w.get("type") != "prometheusmetric":
        return None
    return [{"label": m.get("label", ""), "value": _fmt(one(m["query"]), m.get("format"))} for m in (w.get("metrics") or [])[:6]]


@router.get("/cards")
def cards(keys: str = Query(..., max_length=6000), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    want = [k for k in keys.split(",") if k][:150]
    out = {}
    for c in db.scalars(select(Card).where(Card.key.in_(want))):
        if c.area and not authz.can(p, c.area):
            continue
        out[c.key] = cached(("card", c.key), 20, lambda c=c: card_values(c))
    return out


# ---------------------------------------------------------------- CCTV (dash-cctv on :8092)
def _cam_names(db):
    s = db.get(Setting, "cctv_names")
    return {str(k): v for k, v in ((s.value if s else {}) or {}).items() if v}


@router.get("/cctv/events")
def cctv_events(p: authz.Principal = Depends(need("feature:cctv")), db: DB = Depends(get_db)):
    return {"events": [], "disabled": True}          # CCTV motion feed switched off for everyone (owner's request)


@router.get("/cctv/cameras")
def cctv_cameras(p: authz.Principal = Depends(need("feature:cctv")), db: DB = Depends(get_db)):
    def run():
        try:
            return _http.get("http://127.0.0.1:8092/cctv/api/cameras").json()
        except Exception as ex:
            return {"cameras": [], "error": str(ex)[:120]}
    d = cached("cctv-cams", 30, run)
    names = _cam_names(db)
    return {**d, "cameras": [{**c, "nvr_name": c.get("name"), "name": names.get(str(c.get("ch")), c.get("name"))} for c in d.get("cameras", [])],
            "can_rename": authz.is_manager(p) or p.role == "admin"}


@router.put("/cctv/names")
def cctv_rename(body: dict, p: authz.Principal = Depends(need("feature:cctv")), db: DB = Depends(get_db)):
    """Display names for the cameras (kept in the app; the recorder keeps its own)."""
    from .auth import audit
    if not (authz.is_manager(p) or p.role == "admin"):
        raise HTTPException(403, "Only IT and dashboard managers can rename cameras.")
    names = {str(int(k)): str(v).strip()[:60] for k, v in (body.get("names") or {}).items() if str(k).isdigit() and 0 < int(k) < 65}
    s = db.get(Setting, "cctv_names") or Setting(key="cctv_names", value={})
    s.value = {k: v for k, v in names.items() if v}
    db.merge(s); db.commit()
    audit(db, p.username, "cctv.rename", detail={"names": s.value})
    return {"ok": True, "names": s.value}


@router.get("/cctv/snap/{ch}")
def cctv_snap(ch: int, p: authz.Principal = Depends(need("feature:cctv"))):
    if not 0 < ch < 65:
        raise HTTPException(404)
    try:
        r = _http.get(f"http://127.0.0.1:8092/cctv/snap/{ch}", timeout=15)
        if r.status_code != 200:
            raise HTTPException(502, "No picture from this camera yet")
        return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"), headers={"Cache-Control": "private, max-age=10"})
    except Exception:
        raise HTTPException(502, "Camera recorder not reachable")


# ---------------------------------------------------------------- Android enrolment QR codes (Headwind serves them on the office network only)
@router.get("/mdm-qr/{key}")
def mdm_qr(key: str, p: authz.Principal = Depends(need("console:android"))):
    import re as _re
    if not _re.fullmatch(r"[A-Za-z0-9]{8,64}", key):
        raise HTTPException(404)
    try:
        r = _http.get(S.url("android-mdm", "HMDM_URL") + f"/rest/public/qr/{key}")
    except Exception:
        raise HTTPException(502, "Headwind MDM not reachable")
    if r.status_code != 200 or not r.content.startswith(b"\x89PNG"):
        raise HTTPException(404, "No QR code for that configuration")
    return Response(r.content, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


# ---------------------------------------------------------------- sites (offices, plants, branches): weather, local time
GROUP = {}                  # optional: {"name", "holding", "web", "note"} of the group the sites belong to (Sites page header)
KINDS = ("office", "plant", "mine", "trading")
DEFAULT_SITES = []          # the organisation's offices and sites are added on the Sites page


def _sites(db):
    s = db.get(Setting, "sites")
    return (s.value or {}).get("sites") if s and (s.value or {}).get("sites") else DEFAULT_SITES


def _weather(lat, lon):
    def run():
        r = _http.get("https://api.open-meteo.com/v1/forecast", params={"latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 4,
                      "current": "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,is_day",
                      "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset,uv_index_max"}, timeout=10)
        return r.json()
    try:
        return cached(("wx", round(lat, 2), round(lon, 2)), 900, run)
    except Exception as ex:
        return {"error": str(ex)[:120]}


_OMI: dict = {}


def _omi() -> dict:
    """Public company profiles (app/data/omi_group.json) for the expandable site cards; photos are cached WebP files."""
    if not _OMI:
        import json, os
        try:
            _OMI.update(json.load(open(os.path.join(os.path.dirname(__file__), "data", "omi_group.json"))))
        except (OSError, ValueError):
            _OMI.update(companies=[], sites={}, site_images={})
    return _OMI


def _profile(key: str, company: str) -> dict | None:
    og = _omi()
    by = {c["slug"]: c for c in og.get("companies", [])}
    c = by.get(og.get("sites", {}).get(key, "")) or next((x for x in by.values() if company and x["name"].split(" (")[0].lower() in company.lower()), None)
    if not c:
        return None
    return {"company": c["name"], "sector": c["sector"], "country": c["country"], "icon": c.get("icon", ""), "summary": c["summary"], "details": c.get("details", []),
            "facts": c.get("facts", {}), "url": c.get("url", ""), "image": f"/app/assets/sites/{og.get('site_images', {}).get(key) or c.get('image', 'hq')}.webp"}


@router.get("/sites")
def sites(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from concurrent.futures import ThreadPoolExecutor
    lst = _sites(db)
    with ThreadPoolExecutor(8) as ex:
        wx = list(ex.map(lambda s: _weather(s["lat"], s["lon"]), lst))
    og = _omi()
    return {"sites": [{**s, "weather": w, "profile": _profile(s["key"], s.get("company", ""))} for s, w in zip(lst, wx)], "can_edit": authz.is_manager(p), "group": GROUP, "kinds": KINDS,
            "companies": [{k: c.get(k) for k in ("slug", "name", "sector", "country", "summary", "icon", "url")} | {"image": f"/app/assets/sites/{c.get('image', 'hq')}.webp"} for c in og.get("companies", [])]}


@router.put("/sites")
def sites_save(body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from .auth import audit
    if not authz.is_manager(p):
        raise HTTPException(403, "Only dashboard managers can change the sites.")
    out = []
    for i, s in enumerate((body.get("sites") or [])[:30]):
        try:
            out.append({"key": str(s.get("key") or f"site{i}")[:40], "name": str(s.get("name") or "Site")[:80], "country": str(s.get("country") or "")[:60],
                        "tz": str(s.get("tz") or "UTC")[:60], "lat": float(s["lat"]), "lon": float(s["lon"]), "hours": str(s.get("hours") or "08:00-17:00")[:20],
                        "days": str(s.get("days") or "Mon-Fri")[:20], "kind": s.get("kind") if s.get("kind") in KINDS else "office", "note": str(s.get("note") or "")[:400],
                        "company": str(s.get("company") or "")[:120], "business": str(s.get("business") or "")[:160], "products": str(s.get("products") or "")[:240],
                        "approx": bool(s.get("approx"))})
        except (KeyError, TypeError, ValueError):
            raise HTTPException(400, f"Site {i + 1}: latitude and longitude must be numbers.")
    st = db.get(Setting, "sites") or Setting(key="sites", value={})
    st.value = {"sites": out}; db.merge(st); db.commit()
    audit(db, p.username, "sites.save", detail={"n": len(out)})
    return {"ok": True}


# ---------------------------------------------------------------- Windows script library (shared by the IT team, Windows MDM → Scripts)
@router.get("/snippets")
def snippets(p: authz.Principal = Depends(need("console:mdm")), db: DB = Depends(get_db)):
    s = db.get(Setting, "mdm_snippets")
    return {"snippets": (s.value or {}).get("items", []) if s else []}


@router.put("/snippets")
def snippets_save(body: dict, p: authz.Principal = Depends(need("console:mdm", "modify")), db: DB = Depends(get_db)):
    from .auth import audit
    items = []
    for x in (body.get("snippets") or [])[:300]:
        lang = "batch" if x.get("lang") == "batch" else "powershell"
        name, code = str(x.get("name") or "").strip()[:120], str(x.get("code") or "")[:20000]
        if name and code:
            items.append({"id": str(x.get("id") or secrets_token())[:40], "name": name, "lang": lang, "code": code, "note": str(x.get("note") or "")[:300],
                          "by": str(x.get("by") or p.username)[:60], "at": int(x.get("at") or time.time())})
    s = db.get(Setting, "mdm_snippets") or Setting(key="mdm_snippets", value={})
    s.value = {"items": items}; db.merge(s); db.commit()
    audit(db, p.username, "mdm.snippets_save", detail={"n": len(items)})
    return {"ok": True, "snippets": items}


def secrets_token():
    import secrets as _s
    return _s.token_hex(6)
