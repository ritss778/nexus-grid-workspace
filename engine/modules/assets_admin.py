# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Assets — Snipe-IT through its REST API, linked to the managed devices:
Windows PCs (Fleet/MeshCentral), Android tablets (Headwind) and VPN devices (Headscale), matched by serial number or name."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import datetime as dt, html as _html, re, time, urllib.parse
from consoles import ConsoleError, Cache, env_file, http, need

CFG = env_file("snipeit-api.env")
BASE = CFG.get("SNIPE_URL", "").rstrip("/")
WEB = CFG.get("SNIPE_PUBLIC_URL") or BASE
cache = Cache(45)


def sn(method, path, body=None, q=None, timeout=30):
    if not CFG.get("SNIPE_TOKEN"):
        raise ConsoleError("Snipe-IT API token is missing (/etc/nexus-grid/credentials/snipeit-api.env).", 503)
    url = BASE + "/api/v1/" + path + ("?" + urllib.parse.urlencode(q) if q else "")
    r = http(method, url, body, {"Authorization": "Bearer " + CFG["SNIPE_TOKEN"], "Host": CFG.get("SNIPE_HOST") or (__import__("urllib.parse").parse.urlparse(BASE).hostname or "")},
             what="Snipe-IT", timeout=timeout)
    r = _unesc(r)
    if isinstance(r, dict) and r.get("status") == "error":
        msg = r.get("messages")
        raise ConsoleError("Snipe-IT: " + (msg if isinstance(msg, str) else "; ".join(f"{k}: {', '.join(v) if isinstance(v, list) else v}" for k, v in (msg or {}).items())))
    return r


def _unesc(v):
    """Snipe-IT returns HTML-escaped text (&amp;); the dashboard escapes on output itself."""
    if isinstance(v, str):
        return _html.unescape(v)
    if isinstance(v, list):
        return [_unesc(x) for x in v]
    if isinstance(v, dict):
        return {k: _unesc(x) for k, x in v.items()}
    return v


def _all(path, q=None, cap=5000):
    rows, off = [], 0
    while True:
        r = sn("GET", path, q={**(q or {}), "limit": 500, "offset": off})
        rows += r.get("rows", [])
        off += 500
        if off >= min(r.get("total", 0), cap):
            return rows


def _d(v):
    if isinstance(v, dict):
        return v.get("datetime") or v.get("date") or v.get("formatted")
    return v


def _ser(s):
    return re.sub(r"[^A-Z0-9]", "", (s or "").upper())


def _devices():
    """Managed devices from the other consoles, indexed by serial and by short name."""
    out = []
    try:
        import mdm_admin
        for d in mdm_admin.devices()["devices"]:
            f = d.get("fleet") or {}
            out.append({"kind": "windows", "key": d["key"], "name": d["name"], "serial": f.get("serial"), "online": d.get("online"),
                        "public_ip": f.get("public_ip") or (d.get("mesh") or {}).get("ip"),
                        "model": f.get("model"), "user": ((d.get("mesh") or {}).get("users") or [""])[0], "href": "/admin/mdm#devices"})
    except Exception:
        pass
    try:
        import android_admin
        for d in android_admin._all()[0]:
            out.append({"kind": "android", "key": d["number"], "name": d["description"] or d["number"], "serial": d["serial"], "online": d["online"],
                        "model": d["model"], "imei": d["imei"], "public_ip": d.get("public_ip"), "href": "/admin/android#devices"})
    except Exception:
        pass
    return out


def _norm_asset(a):
    at = a.get("assigned_to") or {}
    return {"id": a["id"], "tag": a.get("asset_tag"), "name": a.get("name") or "", "serial": a.get("serial") or "",
            "category": (a.get("category") or {}).get("name", ""), "model": (a.get("model") or {}).get("name", ""),
            "model_number": a.get("model_number") or "", "manufacturer": (a.get("manufacturer") or {}).get("name", ""),
            "status": (a.get("status_label") or {}).get("name", ""), "status_meta": (a.get("status_label") or {}).get("status_meta", ""),
            "assigned": at.get("name") or "", "assigned_type": at.get("type") or "", "assigned_id": at.get("id"), "assigned_user": at.get("username") or "",
            "location": (a.get("location") or {}).get("name", "") or (a.get("rtd_location") or {}).get("name", ""),
            "company": (a.get("company") or {}).get("name", ""), "purchase_date": _d(a.get("purchase_date")), "purchase_cost": a.get("purchase_cost"),
            "warranty_expires": _d(a.get("warranty_expires")), "eol": _d(a.get("asset_eol_date")), "next_audit": _d(a.get("next_audit_date")),
            "last_audit": _d(a.get("last_audit_date")), "last_checkout": _d(a.get("last_checkout")), "notes": re.sub(r"<[^>]+>", "", a.get("notes") or ""),
            "image": a.get("image"), "checkout_ok": (a.get("available_actions") or {}).get("checkout"), "checkin_ok": (a.get("available_actions") or {}).get("checkin"),
            "age": a.get("age"), "book_value": a.get("book_value"), "updated": _d(a.get("updated_at")), "url": f"{WEB}/hardware/{a['id']}"}


def _assets():
    def load():
        rows = [_norm_asset(a) for a in _all("hardware", {"sort": "asset_tag", "order": "asc"})]
        devs = _devices()
        by_ser = {_ser(d["serial"]): d for d in devs if len(_ser(d["serial"])) >= 5}
        by_name = {(d["name"] or "").upper()[:15]: d for d in devs if d.get("name")}
        used = set()
        for a in rows:
            d = by_ser.get(_ser(a["serial"])) if len(_ser(a["serial"])) >= 5 else None
            how = "serial"
            if not d and a["name"]:
                d, how = by_name.get(a["name"].upper()[:15]), "name"
            a["device"] = {**d, "matched_by": how} if d else None
            if d:
                used.add((d["kind"], d["key"]))
        unreg = [d for d in devs if (d["kind"], d["key"]) not in used]
        return rows, unreg
    return cache.get("assets", load)


def overview(q):
    rows, unreg = _assets()
    today = dt.date.today()
    def days(v):
        try:
            return (dt.date.fromisoformat(str(v)[:10]) - today).days
        except (TypeError, ValueError):
            return None
    by = lambda k: sorted(({} | {r[k] or "—": sum(1 for x in rows if (x[k] or "—") == (r[k] or "—")) for r in rows}).items(), key=lambda x: -x[1])
    lic = [{"name": l.get("name"), "seats": l.get("seats"), "free": l.get("free_seats_count"), "expires": _d(l.get("expiration_date")),
            "product_key": bool(l.get("product_key"))} for l in sn("GET", "licenses", q={"limit": 100}).get("rows", [])]
    act = sn("GET", "reports/activity", q={"limit": 30, "sort": "created_at", "order": "desc"}).get("rows", [])
    return {"counts": {"assets": len(rows), "deployed": sum(1 for r in rows if r["assigned"]), "ready": sum(1 for r in rows if not r["assigned"] and r["status_meta"] in ("deployable", "deployed")),
                       "linked": sum(1 for r in rows if r["device"]), "unregistered": len(unreg),
                       "warranty_90": sum(1 for r in rows if (days(r["warranty_expires"]) is not None and 0 <= days(r["warranty_expires"]) <= 90)),
                       "audit_due": sum(1 for r in rows if (days(r["next_audit"]) is not None and days(r["next_audit"]) <= 0)),
                       "value": round(sum(float(str(r["book_value"] or r["purchase_cost"] or 0).replace(",", "") or 0) for r in rows))},
            "categories": by("category"), "statuses": by("status"), "locations": by("location")[:8], "licenses": lic,
            "activity": [{"at": _d(a.get("created_at")), "action": a.get("action_type"), "item": (a.get("item") or {}).get("name"), "target": (a.get("target") or {}).get("name"),
                          "by": (a.get("admin") or a.get("created_by") or {}).get("name"), "note": a.get("note")} for a in act], "web": WEB}


def assets(q):
    rows, unreg = _assets()
    return {"assets": rows, "unregistered": unreg, "web": WEB}


def people(q):
    users = _all("users", {"sort": "name"}, cap=2000)
    return {"people": [{"id": u["id"], "name": u.get("name"), "username": u.get("username"), "email": u.get("email"), "title": u.get("jobtitle"),
                        "department": (u.get("department") or {}).get("name", ""), "location": (u.get("location") or {}).get("name", ""),
                        "assets": u.get("assets_count", 0), "licenses": u.get("licenses_count", 0), "accessories": u.get("accessories_count", 0),
                        "activated": u.get("activated")} for u in users if u.get("username") != _NS.get("assets", "SNIPE_SERVICE_USER", "nexus-workspace")]}


def lookups(q):
    return {"models": [{"id": m["id"], "name": m["name"], "category": (m.get("category") or {}).get("name", "")} for m in _all("models")],
            "statuses": [{"id": s["id"], "name": s["name"], "type": s.get("type")} for s in sn("GET", "statuslabels", q={"limit": 100}).get("rows", [])],
            "locations": [{"id": l["id"], "name": l["name"]} for l in sn("GET", "locations", q={"limit": 200}).get("rows", [])]}


def history(q):
    aid = int(need(q, "id")[0])
    rows = sn("GET", "reports/activity", q={"item_type": "asset", "item_id": aid, "limit": 50, "sort": "created_at", "order": "desc"}).get("rows", [])
    return {"items": [{"at": _d(a.get("created_at")), "action": a.get("action_type"), "target": (a.get("target") or {}).get("name"),
                       "by": (a.get("admin") or a.get("created_by") or {}).get("name"), "note": a.get("note")} for a in rows]}


GET_ROUTES = {"overview": overview, "assets": assets, "people": people, "lookups": lookups, "history": history}


def checkout(ctx, body):
    aid, uid = int(need(body, "id")[0]), int(need(body, "user_id")[0])
    sn("POST", f"hardware/{aid}/checkout", {"checkout_to_type": "user", "assigned_user": uid, "note": str(body.get("note") or "")[:500] + " (via NEXUS-GRID WORKSPACE (Ritesh Vyas))"})
    ctx.audit("assets.checkout", aid, user=uid)
    cache.clear()
    return {"ok": True}


def checkin(ctx, body):
    aid = int(need(body, "id")[0])
    sn("POST", f"hardware/{aid}/checkin", {"note": str(body.get("note") or "")[:500] + " (via NEXUS-GRID WORKSPACE (Ritesh Vyas))"})
    ctx.audit("assets.checkin", aid)
    cache.clear()
    return {"ok": True}


def audit(ctx, body):
    aid = int(need(body, "id")[0])
    a = sn("GET", f"hardware/{aid}")
    sn("POST", "hardware/audit", {"asset_tag": a["asset_tag"], "note": str(body.get("note") or "Audited from the dashboard")[:500]})
    ctx.audit("assets.audit", a["asset_tag"])
    cache.clear()
    return {"ok": True}


def update(ctx, body):
    aid = int(need(body, "id")[0])
    upd = {k: str(body[k])[:500] for k in ("name", "notes", "serial") if k in body}
    if body.get("status_id"):
        upd["status_id"] = int(body["status_id"])
    if body.get("location_id"):
        upd["rtd_location_id"] = int(body["location_id"])
    sn("PATCH", f"hardware/{aid}", upd)
    ctx.audit("assets.update", aid, fields=",".join(upd))
    cache.clear()
    return {"ok": True}


def register(ctx, body):
    """Add a managed device (Windows PC / Android tablet) to Snipe-IT as a new asset."""
    kind, key, model_id, status_id = need(body, "kind", "key", "model_id", "status_id")
    d = next((x for x in _assets()[1] if x["kind"] == kind and x["key"] == key), None)
    if not d:
        raise ConsoleError("Device not found or already in Snipe-IT.", 404)
    note = f"Registered from the NEXUS-GRID WORKSPACE (Ritesh Vyas) ({'Windows MDM' if kind == 'windows' else 'Android MDM'}: {d['key']})"
    r = sn("POST", "hardware", {"model_id": int(model_id), "status_id": int(status_id), "name": d["name"], "serial": d.get("serial") or "",
                                "asset_tag": str(body.get("asset_tag") or "").strip() or None, "notes": note})
    ctx.audit("assets.register", d["name"], kind=kind)
    cache.clear()
    return {"ok": True, "id": (r.get("payload") or {}).get("id")}


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"checkout": checkout, "checkin": checkin, "audit": audit, "update": update, "register": register, "refresh": refresh}


# ------------------------------------------------------------------ more of Snipe-IT: licences, accessories, consumables, components,
# maintenance, locations, what a person holds, and the confirmation helpers used by the asset confirmation form
def _n(v, k="name"):
    return (v or {}).get(k, "") if isinstance(v, dict) else (v or "")


def _days(v):
    try:
        return (dt.date.fromisoformat(str(v)[:10]) - dt.date.today()).days
    except (TypeError, ValueError):
        return None


def licenses(q):
    def load():
        return [{"id": l["id"], "name": l.get("name"), "seats": l.get("seats") or 0, "free": l.get("free_seats_count") or 0,
                 "used": (l.get("seats") or 0) - (l.get("free_seats_count") or 0), "manufacturer": _n(l.get("manufacturer")),
                 "category": _n(l.get("category")), "expires": _d(l.get("expiration_date")), "days_left": _days(_d(l.get("expiration_date"))),
                 "licensed_to": l.get("license_name") or "", "email": l.get("license_email") or "", "order": l.get("order_number") or "",
                 "cost": l.get("purchase_cost"), "has_key": bool(l.get("product_key")), "notes": re.sub(r"<[^>]+>", "", l.get("notes") or ""),
                 "url": f"{WEB}/licenses/{l['id']}"} for l in _all("licenses")]
    return {"licenses": cache.get("licenses", load), "web": WEB}


def license_seats(q):
    lid = int(need(q, "id")[0])
    rows = _all(f"licenses/{lid}/seats", cap=1000)
    return {"items": [{"seat": s.get("id"), "name": s.get("name"), "user": _n(s.get("assigned_user")), "asset": _n(s.get("assigned_asset")),
                       "location": _n(s.get("location")), "free": not (s.get("assigned_user") or s.get("assigned_asset"))} for s in rows]}


def accessories(q):
    def load():
        return [{"id": a["id"], "name": a.get("name"), "category": _n(a.get("category")), "manufacturer": _n(a.get("manufacturer")),
                 "location": _n(a.get("location")), "qty": a.get("qty") or 0, "remaining": a.get("remaining_qty", a.get("remaining")) or 0,
                 "min": a.get("min_qty") or 0, "model_number": a.get("model_number") or "", "cost": a.get("purchase_cost"),
                 "low": (a.get("min_qty") or 0) and (a.get("remaining_qty", a.get("remaining")) or 0) <= (a.get("min_qty") or 0),
                 "url": f"{WEB}/accessories/{a['id']}"} for a in _all("accessories")]
    return {"accessories": cache.get("accessories", load), "web": WEB}


def consumables(q):
    def load():
        return [{"id": c["id"], "name": c.get("name"), "category": _n(c.get("category")), "manufacturer": _n(c.get("manufacturer")),
                 "location": _n(c.get("location")), "qty": c.get("qty") or 0, "remaining": c.get("remaining") or 0, "min": c.get("min_amt") or 0,
                 "item_no": c.get("item_no") or "", "model_number": c.get("model_number") or "", "cost": c.get("purchase_cost"),
                 "low": (c.get("min_amt") or 0) and (c.get("remaining") or 0) <= (c.get("min_amt") or 0),
                 "url": f"{WEB}/consumables/{c['id']}"} for c in _all("consumables")]
    return {"consumables": cache.get("consumables", load), "web": WEB}


def components(q):
    def load():
        return [{"id": c["id"], "name": c.get("name"), "category": _n(c.get("category")), "location": _n(c.get("location")),
                 "qty": c.get("qty") or 0, "remaining": c.get("remaining") or 0, "min": c.get("min_amt") or 0, "serial": c.get("serial") or "",
                 "cost": c.get("purchase_cost"), "url": f"{WEB}/components/{c['id']}"} for c in _all("components")]
    return {"components": cache.get("components", load), "web": WEB}


def maintenances(q):
    def load():
        rows = _all("maintenances", cap=1000)
        return [{"id": m["id"], "title": m.get("title") or m.get("name") or "", "type": m.get("asset_maintenance_type") or "",
                 "asset": _n(m.get("asset")), "asset_tag": _n(m.get("asset"), "asset_tag"), "asset_id": _n(m.get("asset"), "id"),
                 "supplier": _n(m.get("supplier")), "start": _d(m.get("start_date")), "done": _d(m.get("completion_date")),
                 "days": m.get("asset_maintenance_time"), "cost": m.get("cost"), "warranty": bool(m.get("is_warranty")),
                 "notes": re.sub(r"<[^>]+>", "", m.get("notes") or ""), "by": _n(m.get("user_id") or m.get("created_by"))} for m in rows]
    try:
        return {"maintenances": cache.get("maint", load), "web": WEB}
    except ConsoleError:
        def old():
            rows = _all("hardware/maintenances", cap=1000)
            return [{"id": m["id"], "title": m.get("title") or "", "type": m.get("asset_maintenance_type") or "", "asset": _n(m.get("asset")),
                     "asset_tag": _n(m.get("asset"), "asset_tag"), "asset_id": _n(m.get("asset"), "id"), "supplier": _n(m.get("supplier")),
                     "start": _d(m.get("start_date")), "done": _d(m.get("completion_date")), "days": m.get("asset_maintenance_time"),
                     "cost": m.get("cost"), "warranty": bool(m.get("is_warranty")), "notes": re.sub(r"<[^>]+>", "", m.get("notes") or ""), "by": ""} for m in rows]
        return {"maintenances": cache.get("maint-old", old), "web": WEB}


def locations(q):
    rows, _ = _assets()
    def load():
        return [{"id": l["id"], "name": l.get("name"), "city": l.get("city") or "", "country": l.get("country") or "", "parent": _n(l.get("parent")),
                 "assets": l.get("assets_count") or 0, "assigned": l.get("assigned_assets_count") or 0, "users": l.get("users_count") or 0,
                 "manager": _n(l.get("manager")), "currency": l.get("currency") or "", "url": f"{WEB}/locations/{l['id']}"} for l in _all("locations")]
    return {"locations": cache.get("locations", load), "web": WEB}


def _user_id(username):
    r = sn("GET", "users", q={"username": username, "limit": 5}).get("rows", [])
    r = [u for u in r if (u.get("username") or "").lower() == username.lower()]
    return r[0]["id"] if r else None


def holdings(q):
    """Everything a person holds in Snipe-IT: assets, licences, accessories and consumables. ?id=<snipe id> or ?username=<login>."""
    uid = int(q["id"]) if q.get("id") else _user_id(need(q, "username")[0])
    if not uid:
        return {"user_id": None, "items": []}
    out = []
    for a in sn("GET", f"users/{uid}/assets").get("rows", []):
        n = _norm_asset(a)
        out.append({"kind": "asset", "id": n["id"], "name": n["name"] or n["model"], "tag": n["tag"], "serial": n["serial"], "model": n["model"],
                    "category": n["category"], "manufacturer": n["manufacturer"], "url": n["url"]})
    for kind, path in (("license", "licenses"), ("accessory", "accessories"), ("consumable", "consumables")):
        try:
            for x in sn("GET", f"users/{uid}/{path}").get("rows", []):
                out.append({"kind": kind, "id": x.get("id"), "name": x.get("name"), "tag": "", "serial": x.get("serial") or "",
                            "model": x.get("model_number") or "", "category": _n(x.get("category")), "manufacturer": _n(x.get("manufacturer")),
                            "url": f"{WEB}/{path}/{x.get('id')}"})
        except ConsoleError:
            pass
    return {"user_id": uid, "items": out, "web": WEB}


def find(q):
    """Look an asset up by tag or serial (for the confirmation review and the scan box)."""
    t = str(need(q, "q")[0]).strip()
    hits = []
    try:
        hits.append(_norm_asset(sn("GET", "hardware/bytag/" + urllib.parse.quote(t))))
    except ConsoleError:
        pass
    try:
        r = sn("GET", "hardware/byserial/" + urllib.parse.quote(t))
        for a in (r.get("rows") if isinstance(r, dict) and "rows" in r else [r]):
            if isinstance(a, dict) and a.get("id"):
                hits.append(_norm_asset(a))
    except ConsoleError:
        pass
    if not hits:
        rows, _ = _assets()
        tl = t.lower()
        hits = [r for r in rows if tl in (r["tag"] or "").lower() or tl in (r["serial"] or "").lower() or tl in (r["name"] or "").lower()][:20]
    seen = set()
    return {"assets": [h for h in hits if not (h["id"] in seen or seen.add(h["id"]))]}


def reports(q):
    rows, _ = _assets()
    warranty = sorted([r for r in rows if _days(r["warranty_expires"]) is not None and _days(r["warranty_expires"]) <= 120],
                      key=lambda r: _days(r["warranty_expires"]))
    audit_due = sorted([r for r in rows if _days(r["next_audit"]) is not None and _days(r["next_audit"]) <= 14], key=lambda r: _days(r["next_audit"]))
    eol = sorted([r for r in rows if _days(r["eol"]) is not None and _days(r["eol"]) <= 180], key=lambda r: _days(r["eol"]))
    idle = [r for r in rows if not r["assigned"] and r["status_meta"] == "deployable"]
    def money(v):
        try:
            return float(str(v or 0).replace(",", ""))
        except ValueError:
            return 0.0
    by_cat = {}
    for r in rows:
        c = by_cat.setdefault(r["category"] or "—", {"count": 0, "cost": 0.0, "book": 0.0})
        c["count"] += 1; c["cost"] += money(r["purchase_cost"]); c["book"] += money(r["book_value"])
    return {"warranty": warranty, "audit_due": audit_due, "eol": eol, "idle": idle,
            "value_by_category": sorted([{"category": k, **{x: round(y) if isinstance(y, float) else y for x, y in v.items()}} for k, v in by_cat.items()], key=lambda x: -x["cost"])}


GET_ROUTES.update({"licenses": licenses, "license_seats": license_seats, "accessories": accessories, "consumables": consumables,
                   "components": components, "maintenances": maintenances, "locations": locations, "holdings": holdings, "find": find, "reports": reports})


def _note(body):
    return str(body.get("note") or "")[:500] + " (via NEXUS-GRID WORKSPACE (Ritesh Vyas))"


def license_checkout(ctx, body):
    lid, uid = int(need(body, "id")[0]), int(need(body, "user_id")[0])
    seats = [s for s in _all(f"licenses/{lid}/seats", cap=1000) if not (s.get("assigned_user") or s.get("assigned_asset"))]
    if not seats:
        raise ConsoleError("No free seats left on this licence.", 409)
    sn("PATCH", f"licenses/{lid}/seats/{seats[0]['id']}", {"assigned_to": uid, "note": _note(body)})
    ctx.audit("assets.license_checkout", lid, user=uid)
    cache.clear()
    return {"ok": True}


def license_checkin(ctx, body):
    lid, seat = int(need(body, "id")[0]), int(need(body, "seat")[0])
    sn("PATCH", f"licenses/{lid}/seats/{seat}", {"assigned_to": None, "asset_id": None, "note": _note(body)})
    ctx.audit("assets.license_checkin", lid, seat=seat)
    cache.clear()
    return {"ok": True}


def accessory_checkout(ctx, body):
    aid, uid = int(need(body, "id")[0]), int(need(body, "user_id")[0])
    sn("POST", f"accessories/{aid}/checkout", {"assigned_user": uid, "checkout_to_type": "user", "assigned_to": uid, "note": _note(body)})
    ctx.audit("assets.accessory_checkout", aid, user=uid)
    cache.clear()
    return {"ok": True}


def consumable_checkout(ctx, body):
    cid, uid = int(need(body, "id")[0]), int(need(body, "user_id")[0])
    sn("POST", f"consumables/{cid}/checkout", {"assigned_to": uid, "note": _note(body)})
    ctx.audit("assets.consumable_checkout", cid, user=uid)
    cache.clear()
    return {"ok": True}


def maintenance_add(ctx, body):
    aid, title, typ = need(body, "asset_id", "title", "type")
    b = {"asset_id": int(aid), "title": str(title)[:150], "asset_maintenance_type": typ, "start_date": body.get("start") or dt.date.today().isoformat(),
         "notes": _note(body), "is_warranty": 1 if body.get("warranty") else 0}
    if body.get("cost"):
        b["cost"] = str(body["cost"])
    if body.get("done"):
        b["completion_date"] = body["done"]
    try:
        sn("POST", "maintenances", b)
    except ConsoleError:
        sn("POST", "hardware/maintenances", b)
    ctx.audit("assets.maintenance_add", aid, title=title)
    cache.clear()
    return {"ok": True}


def stock_update(ctx, body):
    """Change the quantity of an accessory / consumable / component (e.g. after a delivery)."""
    kind, iid, qty = need(body, "kind", "id", "qty")
    path = {"accessory": "accessories", "consumable": "consumables", "component": "components"}.get(kind)
    if not path:
        raise ConsoleError("Unknown kind.")
    sn("PATCH", f"{path}/{int(iid)}", {"qty": int(qty)})
    ctx.audit("assets.stock", f"{kind}:{iid}", qty=qty)
    cache.clear()
    return {"ok": True}


def bulk_audit(ctx, body):
    ids = [int(x) for x in (body.get("ids") or [])][:200]
    rows = {r["id"]: r for r in _assets()[0]}
    n = 0
    for i in ids:
        if rows.get(i):
            sn("POST", "hardware/audit", {"asset_tag": rows[i]["tag"], "note": str(body.get("note") or "Audited from the dashboard")[:500]})
            n += 1
    ctx.audit("assets.bulk_audit", f"{n} assets")
    cache.clear()
    return {"ok": True, "audited": n}


def note_add(ctx, body):
    aid, text = int(need(body, "id")[0]), str(need(body, "note")[0])[:1000]
    a = sn("GET", f"hardware/{aid}")
    old = re.sub(r"<[^>]+>", "", a.get("notes") or "")
    sn("PATCH", f"hardware/{aid}", {"notes": (old + "\n" if old else "") + f"[{time.strftime('%Y-%m-%d')} {ctx.actor}] {text}"})
    ctx.audit("assets.note", aid)
    cache.clear()
    return {"ok": True}


def checkout_user(ctx, body):
    """Check an asset out to a person given by login (the asset confirmation review uses this)."""
    aid, username = int(need(body, "id")[0]), str(need(body, "username")[0])
    uid = _user_id(username)
    if not uid:
        raise ConsoleError(f"{username} is not in Snipe-IT yet.", 404)
    a = sn("GET", f"hardware/{aid}")
    if (a.get("assigned_to") or {}).get("id"):
        sn("POST", f"hardware/{aid}/checkin", {"note": _note({"note": f"moving to {username}"})})
    sn("POST", f"hardware/{aid}/checkout", {"checkout_to_type": "user", "assigned_user": uid, "note": _note(body)})
    ctx.audit("assets.checkout", aid, user=username)
    cache.clear()
    return {"ok": True}


POST_ROUTES.update({"license_checkout": license_checkout, "license_checkin": license_checkin, "accessory_checkout": accessory_checkout,
                    "consumable_checkout": consumable_checkout, "maintenance_add": maintenance_add, "stock_update": stock_update,
                    "bulk_audit": bulk_audit, "note_add": note_add, "checkout_user": checkout_user})


# ------------------------------------------------------------------ bulk registration of managed devices (Windows PCs, Android tablets)
# Devices at sites listed as unmanaged in settings are not managed from here: anything whose public IP is in an AfriNIC
# range is left out of bulk registration. Ritesh, 19 Nov 2026: "I don't handle the African assets."
AFRICA_IP = re.compile(r"^(41|102|105|154|156|196|197)\.|^160\.(1[2-5]\d)\.")
def is_africa(d):
    return bool(AFRICA_IP.match(str(d.get("public_ip") or "")))


VIRTUAL = re.compile(r"qemu|virtual|vmware|kvm|hyper-v|sdk_gphone|emulator", re.I)
LAPTOP = re.compile(r"laptop|notebook|thinkpad|ideapad|elitebook|vivobook|probook|latitude|x360|2-in-1|slim", re.I)
MAKERS = [(re.compile(r"^(lenovo)\b", re.I), "Lenovo"), (re.compile(r"^(hewlett-packard|hp)\b", re.I), "HP"), (re.compile(r"^(dell inc\.?|dell)\b", re.I), "Dell"),
          (re.compile(r"^(asustek computer inc\.?|asus)\b", re.I), "ASUS"), (re.compile(r"^(microsoft corporation|microsoft)\b", re.I), "Microsoft")]


def _maker_model(kind, model):
    model = (model or "").strip()
    if kind == "android":
        if model == "SM-X236B":
            return "Samsung", "Galaxy Tab A11+ (SM-X236B)"
        return ("Samsung" if re.match(r"^SM-", model) else "Android"), model
    for rx, name in MAKERS:
        m = rx.match(model)
        if m:
            rest = model[m.end():].strip().lstrip(".,- ").strip()
            rest = re.sub(r"^(hp|lenovo|dell)\s+", "", rest, flags=re.I) or model
            return name, rest
    return (model.split(" ")[0] or "Unknown"), model


def _find_or_create(path, name, extra, cache_key):
    rows = {(r.get("name") or "").lower(): r["id"] for r in _all(path)}
    if name.lower() in rows:
        return rows[name.lower()], False
    r = sn("POST", path, {"name": name, **extra})
    return (r.get("payload") or {}).get("id"), True


def bulk_register(ctx, body):
    """Register every managed device that isn't in Snipe-IT yet. dry_run=true only reports. Skips virtual machines, emulators and
    devices without a usable serial; never touches a device whose serial or name already matches an asset."""
    dry = bool(body.get("dry_run", True))
    status_id = int(body.get("status_id") or 2)
    rows, unreg = _assets()
    want = {(d["kind"], str(d["key"])) for d in body.get("devices") or []} if body.get("devices") else None
    have_ser = {_ser(r["serial"]) for r in rows if len(_ser(r["serial"])) >= 5}
    have_name = {(r["name"] or "").upper() for r in rows if r["name"]}
    nums = [int(m.group(1)) for r in rows for m in [re.match(r"^GL-(\d+)$", r["tag"] or "")] if m]
    nxt = (max(nums) if nums else 0) + 1
    plan, skipped = [], []
    for d in unreg:
        if want is not None and (d["kind"], str(d["key"])) not in want:
            continue
        s, name = _ser(d.get("serial")), re.sub(r"\s*\(duplicate.*$", "", d.get("name") or "").strip()
        why = ("African site (not managed from here)" if is_africa(d) else
               "virtual machine / emulator" if VIRTUAL.search(f"{d.get('model')} {d.get('serial')}") else
               "no serial reported" if len(s) < 5 or s in ("UNKNOWN", "DEFAULTSTRING", "TOBEFILLEDBYOEM") else
               "serial already in Snipe-IT" if s in have_ser else "")
        if why:
            skipped.append({"name": name, "kind": d["kind"], "why": why}); continue
        maker, model = _maker_model(d["kind"], d.get("model"))
        cat = "Tablet" if d["kind"] == "android" else "Laptop" if LAPTOP.search(d.get("model") or "") else "Desktop"
        plan.append({"kind": d["kind"], "key": d["key"], "name": name, "serial": d.get("serial"), "maker": maker, "model": model, "category": cat,
                     "tag": f"GL-{nxt:03d}", "user": d.get("user") or ""})
        have_ser.add(s); nxt += 1
    if dry:
        return {"dry_run": True, "plan": plan, "skipped": skipped}
    cats, makers, models, done, failed = {}, {}, {}, [], []
    known_models = {(m.get("name") or "").lower(): m["id"] for m in _all("models")}
    for p in plan:
        try:
            if p["category"] not in cats:
                cats[p["category"]], _ = _find_or_create("categories", p["category"], {"category_type": "asset"}, "cat")
            if p["maker"] not in makers:
                makers[p["maker"]], _ = _find_or_create("manufacturers", p["maker"], {}, "mk")
            mk = p["model"].lower()
            if mk not in models:
                models[mk] = known_models.get(mk) or (sn("POST", "models", {"name": p["model"], "category_id": cats[p["category"]], "manufacturer_id": makers[p["maker"]],
                                                                         "model_number": p["model"][:60]}).get("payload") or {}).get("id")
                known_models[mk] = models[mk]
            src = "Windows MDM" if p["kind"] == "windows" else "Android MDM"
            r = sn("POST", "hardware", {"model_id": int(models[mk]), "status_id": status_id, "name": p["name"], "serial": p["serial"], "asset_tag": p["tag"],
                                        "notes": f"Registered from the NEXUS-GRID WORKSPACE (Ritesh Vyas) ({src}: {p['key']})" + (f"; signed-in user seen: {p['user']}" if p["user"] else "")})
            done.append({**p, "id": (r.get("payload") or {}).get("id")})
        except ConsoleError as e:
            failed.append({**p, "error": str(e)[:200]})
    ctx.audit("assets.bulk_register", f"{len(done)} devices", failed=len(failed))
    cache.clear()
    return {"dry_run": False, "registered": done, "failed": failed, "skipped": skipped}


POST_ROUTES["bulk_register"] = bulk_register
