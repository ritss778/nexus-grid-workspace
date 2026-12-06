# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Android Device MDM — Headwind MDM through its REST API, as the user set in nexus-setup."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import hashlib, threading, time
from consoles import ConsoleError, Cache, env_file, http, need

CFG = env_file("hmdm-api.env")
BASE = CFG.get("HMDM_URL", "").rstrip("/")
_tok = {"v": None, "t": 0}
_tl = threading.Lock()
cache = Cache(20)
PUSH_TYPES = {"configUpdated": "Sync configuration", "runApp": "Open an app", "exitKiosk": "Exit kiosk mode",
              "clearDownloadHistory": "Retry failed downloads", "reboot": "Restart device"}


def token(force=False):
    with _tl:
        if _tok["v"] and not force and time.time() - _tok["t"] < 1800:
            return _tok["v"]
        if not CFG.get("HMDM_PASS"):
            raise ConsoleError("Headwind MDM API credentials are missing (/etc/nexus-grid/credentials/hmdm-api.env).", 503)
        md5 = hashlib.md5(CFG["HMDM_PASS"].encode()).hexdigest().upper()
        r = http("POST", BASE + "/rest/public/jwt/login", {"login": CFG.get("HMDM_USER"), "password": md5}, what="Headwind MDM")
        if not isinstance(r, dict) or not r.get("id_token"):
            raise ConsoleError("Headwind MDM rejected the dashboard's API login.", 503)
        _tok.update(v=r["id_token"], t=time.time())
        return _tok["v"]


def hw(method, path, body=None):
    for attempt in (0, 1):
        try:
            r = http(method, BASE + path, body, {"Authorization": "Bearer " + token(attempt == 1)}, what="Headwind MDM")
            break
        except ConsoleError as e:
            # a stale token (e.g. after Headwind restarted) is answered with 401 or 403 — log in again once
            if e.code in (401, 403, 502) and attempt == 0 and any(c in str(e) for c in ("401", "403")):
                continue
            raise
    if isinstance(r, dict) and "status" in r:
        if r["status"] != "OK":
            raise ConsoleError("Headwind MDM: " + str(r.get("message") or r["status"]), 400)
        return r.get("data")
    return r


# ------------------------------------------------------------------ reads
def _norm(d, cfgs):
    inf = d.get("info") or {}
    age = (time.time() * 1000 - (d.get("lastUpdate") or 0)) / 1000
    apps = inf.get("applications") or []
    perms = inf.get("permissions") or []
    return {
        "id": d["id"], "number": d["number"], "description": d.get("description") or "", "status": d.get("statusCode") or "red",
        "online": d.get("statusCode") == "green", "last": d.get("lastUpdate"), "age_s": age if d.get("lastUpdate") else None,
        "config_id": d.get("configurationId"), "config": (cfgs.get(d.get("configurationId")) or {}).get("name", ""),
        "groups": [g.get("name") for g in d.get("groups") or []], "group_ids": [g.get("id") for g in d.get("groups") or []],
        "model": inf.get("model") or "", "android": inf.get("androidVersion") or d.get("androidVersion") or "",
        "battery": inf.get("batteryLevel"), "imei": inf.get("imei") or d.get("imei") or "", "phone": inf.get("phone") or d.get("phone") or "",
        "serial": inf.get("serial") or d.get("serial") or "", "public_ip": d.get("publicIp") or "", "mdm": bool(inf.get("mdmMode", d.get("mdmMode"))),
        "kiosk": bool(inf.get("kioskMode", d.get("kioskMode"))), "launcher": d.get("launcherVersion") or "", "default_launcher": inf.get("defaultLauncher"),
        "enrolled": d.get("enrollTime"), "apps": len(apps), "files": len(inf.get("files") or []),
        "perms": {"admin": bool(perms[0]) if len(perms) > 0 else None, "overlay": bool(perms[1]) if len(perms) > 1 else None,
                  "history": bool(perms[2]) if len(perms) > 2 else None, "accessibility": bool(perms[3]) if len(perms) > 3 else None},
    }


def _all():
    def load():
        data = hw("POST", "/rest/private/devices/search", {"pageSize": 1000, "pageNum": 1})
        cfgs = {c["id"]: c for c in (data.get("configurations") or {}).values()} if isinstance(data.get("configurations"), dict) else {}
        if not cfgs:
            cfgs = {c["id"]: c for c in hw("GET", "/rest/private/configurations/search") or []}
        return [_norm(d, cfgs) for d in data["devices"]["items"]], cfgs
    return cache.get("devices", load)


def devices(q):
    devs, cfgs = _all()
    return {"devices": devs, "configs": [{"id": c["id"], "name": c["name"]} for c in cfgs.values()],
            "groups": [{"id": g["id"], "name": g["name"]} for g in hw("GET", "/rest/private/groups/search") or []], "base": BASE}


def overview(q):
    devs, cfgs = _all()
    summ = cache.get("summary", lambda: hw("GET", "/rest/private/summary/devices")) or {}
    logs = cache.get("errlogs", lambda: (hw("POST", "/rest/plugins/devicelog/log/private/search", {"pageNum": 1, "pageSize": 200}) or {}).get("items", []))
    vers, conf = {}, {}
    for d in devs:
        vers[d["android"] or "?"] = vers.get(d["android"] or "?", 0) + 1
        conf[d["config"] or "—"] = conf.get(d["config"] or "—", 0) + 1
    inst = {x["stringAttr"]: x["number"] for x in summ.get("installSummary", [])}
    return {
        "counts": {"total": len(devs), "online": sum(d["online"] for d in devs), "stale": sum(d["status"] == "yellow" for d in devs),
                   "offline": sum(d["status"] == "red" for d in devs), "low_battery": sum(1 for d in devs if d["battery"] is not None and d["battery"] < 20),
                   "kiosk": sum(d["kiosk"] for d in devs), "mdm": sum(d["mdm"] for d in devs), "configs": len(cfgs),
                   "install_ok": inst.get("SUCCESS", 0), "install_fail": inst.get("FAILURE", 0), "install_mismatch": inst.get("VERSION_MISMATCH", 0),
                   "enrolled_month": summ.get("devicesEnrolledLastMonth", 0)},
        "android": sorted(([k, v] for k, v in vers.items()), key=lambda x: -x[1]), "configs": sorted(([k, v] for k, v in conf.items()), key=lambda x: -x[1]),
        "monthly": [[m["stringAttr"], m["number"]] for m in summ.get("devicesEnrolledMonthly", [])],
        "problems": [l for l in logs if l.get("severity") in ("ERROR", "WARN", "WARNING")][:25],
        "base": BASE,
    }


def device(q):
    did = int(need(q, "id")[0])
    devs, _ = _all()
    d = next((x for x in devs if x["id"] == did), None)
    if not d:
        raise ConsoleError("Device not found.", 404)
    info = hw("GET", f"/rest/plugins/deviceinfo/deviceinfo/private/{d['number']}") or {}
    logs = (hw("POST", "/rest/plugins/devicelog/log/private/search", {"pageNum": 1, "pageSize": 80, "deviceFilter": d["number"]}) or {}).get("items", [])
    logs = [l for l in logs if l.get("deviceNumber") == d["number"]][:80]
    return {"device": d, "info": info, "logs": logs, "base": BASE}


def configs(q):
    out = []
    for c in hw("GET", "/rest/private/configurations/search") or []:
        out.append({k: c.get(k) for k in ("id", "name", "description", "type", "kioskMode", "mainAppId", "gps", "bluetooth", "wifi", "mobileData",
                                            "usbStorage", "blockStatusBar", "autoUpdate", "systemUpdateType", "appPermissions", "pushOptions",
                                            "requestUpdates", "disableLocation", "lockSafeSettings", "useDefaultDesignSettings", "qrCodeKey",
                                            "backgroundColor", "textColor", "iconSize", "timeZone", "keepaliveTime", "passwordMode", "orientation")})
        out[-1]["apps"] = len(c.get("applications") or [])
    devs, _ = _all()
    for c in out:
        c["devices"] = sum(1 for d in devs if d["config_id"] == c["id"])
        c["qr"] = f"{BASE}/rest/public/qr/{c['qrCodeKey']}" if c.get("qrCodeKey") else ""
    return {"configs": out, "base": BASE}


def apps(q):
    lst = hw("GET", "/rest/private/applications/search") or []
    show_sys = q.get("system") == "1"
    return {"apps": [{"id": a["id"], "name": a.get("name"), "pkg": a.get("pkg"), "version": a.get("version"), "type": a.get("type"),
                      "system": a.get("system"), "url": a.get("url"), "configs": len(a.get("configurations") or []), "kiosk": a.get("useKiosk"),
                      "icon": a.get("showIcon")} for a in lst if show_sys or not a.get("system")], "total": len(lst), "base": BASE}


def logs(q):
    body = {"pageNum": 1, "pageSize": min(int(q.get("n") or 300), 1000)}
    if q.get("device"):
        body["deviceFilter"] = q["device"]
    items = (hw("POST", "/rest/plugins/devicelog/log/private/search", body) or {}).get("items", [])
    sev = q.get("severity")
    if sev:
        items = [i for i in items if (i.get("severity") or "").startswith(sev)]
    return {"items": items}


def audit(q):
    return {"items": (hw("POST", "/rest/plugins/audit/private/log/search", {"pageNum": 1, "pageSize": 150}) or {}).get("items", [])}


def messages(q):
    return {"items": (hw("POST", "/rest/plugins/messaging/private/search", {"pageNum": 1, "pageSize": 100}) or {}).get("items", [])}


GET_ROUTES = {"devices": devices, "overview": overview, "device": device, "configs": configs, "apps": apps, "logs": logs,
              "hwaudit": audit, "messages": messages}


# ------------------------------------------------------------------ actions
def _targets(body):
    nums = body.get("numbers") or []
    known = {d["number"] for d in _all()[0]}
    nums = [n for n in nums if n in known]
    if not nums:
        raise ConsoleError("Pick at least one device.")
    return nums


def message(ctx, body):
    nums, text = _targets(body), (body.get("text") or "").strip()
    if not text or len(text) > 1000:
        raise ConsoleError("Type a message (up to 1000 characters).")
    for n in nums:
        hw("POST", "/rest/plugins/messaging/private/send", {"scope": "device", "deviceNumber": n, "message": text})
    ctx.audit("android.message", ",".join(nums)[:300], count=len(nums))
    return {"ok": True, "sent": len(nums)}


def push(ctx, body):
    nums, kind = _targets(body), body.get("type")
    if kind not in PUSH_TYPES:
        raise ConsoleError("Unknown command.")
    payload = (body.get("payload") or "").strip()
    if kind == "runApp":
        if not payload or len(payload) > 200:
            raise ConsoleError("Enter the app's package name, e.g. com.android.chrome.")
        payload = '{"pkg":"%s"}' % payload.replace('"', "")
    for n in nums:
        hw("POST", "/rest/plugins/push/private/send", {"scope": "device", "deviceNumber": n, "messageType": kind, "payload": payload or None})
    ctx.audit("android.push." + kind, ",".join(nums)[:300], count=len(nums))
    cache.clear()
    return {"ok": True, "sent": len(nums), "what": PUSH_TYPES[kind]}


def update_device(ctx, body):
    did = int(need(body, "id")[0])
    cur = next((d for d in hw("POST", "/rest/private/devices/search", {"pageSize": 1000, "pageNum": 1})["devices"]["items"] if d["id"] == did), None)
    if not cur:
        raise ConsoleError("Device not found.", 404)
    groups = {g["id"]: g for g in hw("GET", "/rest/private/groups/search") or []}
    upd = {k: cur.get(k) for k in ("id", "number", "description", "configurationId", "imei", "phone", "custom1", "custom2", "custom3", "groups")}
    if "description" in body:
        upd["description"] = str(body["description"])[:250]
    if body.get("configurationId"):
        upd["configurationId"] = int(body["configurationId"])
    if "groupIds" in body:
        upd["groups"] = [{"id": g, "name": groups[g]["name"]} for g in map(int, body["groupIds"] or []) if g in groups]
    hw("PUT", "/rest/private/devices", upd)
    ctx.audit("android.device.update", cur["number"], fields=",".join(k for k in ("description", "configurationId", "groupIds") if k in body))
    cache.clear()
    return {"ok": True}


def bulk_config(ctx, body):
    cid, nums = int(need(body, "configurationId")[0]), _targets(body)
    items = {d["number"]: d for d in hw("POST", "/rest/private/devices/search", {"pageSize": 1000, "pageNum": 1})["devices"]["items"]}
    for n in nums:
        cur = items[n]
        hw("PUT", "/rest/private/devices", {**{k: cur.get(k) for k in ("id", "number", "description", "imei", "phone", "custom1", "custom2", "custom3", "groups")}, "configurationId": cid})
    ctx.audit("android.device.config", ",".join(nums)[:300], configuration=cid)
    cache.clear()
    return {"ok": True, "changed": len(nums)}


def add_device(ctx, body):
    num, cid = need(body, "number", "configurationId")
    num = str(num).strip()
    if not num or len(num) > 100 or any(c in num for c in " /\\\"'"):
        raise ConsoleError("Device ID: letters, digits, dashes, no spaces.")
    hw("PUT", "/rest/private/devices", {"number": num, "description": str(body.get("description") or "")[:250], "configurationId": int(cid), "groups": []})
    ctx.audit("android.device.add", num)
    cache.clear()
    return {"ok": True}


def delete_device(ctx, body):
    did = int(need(body, "id")[0])
    d = next((x for x in _all()[0] if x["id"] == did), None)
    if not d or body.get("confirm") != d["number"]:
        raise ConsoleError("Type the device ID exactly to confirm.")
    hw("DELETE", f"/rest/private/devices/{did}")
    ctx.audit("android.device.delete", d["number"])
    cache.clear()
    return {"ok": True}


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"message": message, "push": push, "device/update": update_device, "device/config": bulk_config,
               "device/add": add_device, "device/delete": delete_device, "refresh": refresh}


# ------------------------------------------------------------------ location tracking (Traccar on the same host, :8082)
import json as _json, math, urllib.error, urllib.parse, urllib.request
from http import cookiejar as _cookiejar
from consoles import ConsoleError as _CE
TC = env_file("traccar-api.env")
TC_URL = TC.get("TRACCAR_URL", "").rstrip("/")
TC_WEB = _NS.url("android-mdm", "TRACCAR_URL") + "/"
_tc = {"op": None, "uid": None}
tcache = Cache(25)


def _tc_login():
    jar = _cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    data = urllib.parse.urlencode({"email": TC.get("TRACCAR_USER", ""), "password": TC.get("TRACCAR_PASS", "")}).encode()
    try:
        with op.open(urllib.request.Request(TC_URL + "/api/session", data=data), timeout=12) as r:
            _tc.update(op=op, uid=_json.loads(r.read())["id"])
    except urllib.error.HTTPError as e:
        raise _CE(f"Traccar rejected the dashboard login ({e.code}).", 503)
    except (urllib.error.URLError, OSError) as e:
        raise _CE(f"Traccar is not reachable ({getattr(e, 'reason', e)}).", 503)


def tc(method, path, body=None, q=None, timeout=40):
    if not TC.get("TRACCAR_PASS"):
        raise _CE("Traccar credentials are missing (/etc/nexus-grid/credentials/traccar-api.env).", 503)
    url = TC_URL + "/api/" + path + ("?" + urllib.parse.urlencode(q, doseq=True) if q else "")
    for attempt in (0, 1):
        if not _tc["op"] or attempt:
            _tc_login()
        req = urllib.request.Request(url, method=method, data=None if body is None else _json.dumps(body).encode(),
                                     headers={"Accept": "application/json", **({"Content-Type": "application/json"} if body is not None else {})})
        try:
            with _tc["op"].open(req, timeout=timeout) as r:
                raw = r.read()
                return _json.loads(raw) if raw.strip() else None
        except urllib.error.HTTPError as e:
            if e.code == 401 and attempt == 0:
                continue
            raise _CE(f"Traccar answered {e.code}: {e.read().decode('utf-8', 'replace')[:200]}", 502)
        except (urllib.error.URLError, OSError) as e:
            raise _CE(f"Traccar is not reachable ({getattr(e, 'reason', e)}).", 503)


def _iso_ms(v):
    import datetime as dt
    if not v:
        return None
    try:
        return dt.datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp() * 1000
    except ValueError:
        return None


def _hav(a, b):
    R = 6371000.0
    la1, la2 = math.radians(a[0]), math.radians(b[0])
    d = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * R * math.asin(min(1, math.sqrt(d)))


def locations(q):
    def load():
        devs, _ = _all()
        tdevs = tc("GET", "devices", q={"all": "true"}) or []
        pos = {p["deviceId"]: p for p in (tc("GET", "positions") or [])}
        by_uid = {d["uniqueId"]: d for d in tdevs}
        now = time.time() * 1000
        out, seen = [], set()
        for d in devs:
            t = by_uid.get(d["number"])
            seen.add(d["number"])
            out.append(_loc_row(d, t, pos.get(t["id"]) if t else None, now))
        for uid, t in by_uid.items():                       # in Traccar but not in Headwind (e.g. GPS trackers)
            if uid not in seen:
                out.append(_loc_row(None, t, pos.get(t["id"]), now))
        return out
    rows = tcache.get("locations", load)
    c = {"all": len(rows)}
    for k in ("live", "today", "stale", "nogps", "unlinked"):
        c[k] = sum(1 for r in rows if r["state"] == k)
    return {"rows": rows, "counts": c, "traccar": TC_WEB}


def _loc_row(d, t, p, now):
    fix = _iso_ms(p.get("fixTime")) if p else None
    a = (p or {}).get("attributes") or {}
    if not t:
        state = "unlinked"
    elif not p or not p.get("valid", True) and not p.get("latitude"):
        state = "nogps"
    elif fix and now - fix < 15 * 60e3:
        state = "live"
    elif fix and now - fix < 24 * 3600e3:
        state = "today"
    else:
        state = "stale"
    return {"number": d["number"] if d else t["uniqueId"], "name": (d or {}).get("description") or (t or {}).get("name") or "",
            "in_mdm": bool(d), "mdm_online": (d or {}).get("online"), "mdm_last": (d or {}).get("last"), "battery": (d or {}).get("battery") if d else None,
            "model": (d or {}).get("model") or (t or {}).get("model") or "", "config": (d or {}).get("config", ""), "hw_id": (d or {}).get("id"),
            "tc_id": (t or {}).get("id"), "tc_status": (t or {}).get("status"), "state": state,
            "lat": p.get("latitude") if p else None, "lon": p.get("longitude") if p else None, "fix": fix, "speed": round((p or {}).get("speed", 0) * 1.852, 1) if p else None,
            "course": (p or {}).get("course"), "accuracy": (p or {}).get("accuracy"), "altitude": (p or {}).get("altitude"), "address": (p or {}).get("address"),
            "gps_battery": a.get("batteryLevel"), "charging": a.get("charge"), "motion": a.get("motion"), "protocol": (p or {}).get("protocol")}


def track(q):
    import datetime as dt
    number = need(q, "number")[0]
    t = next((x for x in tc("GET", "devices", q={"all": "true"}) or [] if x["uniqueId"] == number), None)
    if not t:
        raise _CE("This device is not linked to Traccar yet — use 'Link devices' first.", 404)
    hours = max(1, min(int(q.get("hours") or 24), 24 * 31))
    to = dt.datetime.fromisoformat(q["to"].replace("Z", "+00:00")) if q.get("to") else dt.datetime.now(dt.timezone.utc)
    fr = dt.datetime.fromisoformat(q["from"].replace("Z", "+00:00")) if q.get("from") else to - dt.timedelta(hours=hours)
    if (to - fr).total_seconds() > 31 * 86400:
        raise _CE("Pick at most 31 days.")
    qq = {"deviceId": t["id"], "from": fr.strftime("%Y-%m-%dT%H:%M:%SZ"), "to": to.strftime("%Y-%m-%dT%H:%M:%SZ")}
    key = "track:" + number + ":" + qq["from"][:15] + ":" + qq["to"][:15]
    hit = tcache.get(key, lambda: None)
    if hit:
        return hit
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(3) as ex:                        # the three reports run in parallel (each scans the same positions)
        f_route, f_stops, f_trips = (ex.submit(tc, "GET", "reports/" + r, None, qq, 120) for r in ("route", "stops", "trips"))
        raw, stops_raw, trips_raw = f_route.result() or [], f_stops.result() or [], f_trips.result() or []
    # clean: drop bad fixes, poor accuracy and impossible jumps; collapse GPS jitter while standing still
    pts, last, dist, moving_ms, maxspd, acc = [], None, 0.0, 0, 0.0, []
    for p in raw:
        if not p.get("valid", True) or p.get("latitude") is None:
            continue
        if (p.get("accuracy") or 0) > 80:
            continue
        ts, ll = _iso_ms(p["fixTime"]), (p["latitude"], p["longitude"])
        spd = (p.get("speed") or 0) * 1.852
        if last:
            dd, dtm = _hav(last[0], ll), max(1, (ts - last[1]) / 1000)
            if dd / dtm * 3.6 > 220:                         # teleport — ignore
                continue
            if dd < max(12, (p.get("accuracy") or 0) * 1.2) and ts - last[1] < 15 * 60e3:
                continue                                     # jitter while stationary
            dist += dd
            if dd / dtm * 3.6 > 2.5:
                moving_ms += ts - last[1]
        pts.append([round(ll[0], 6), round(ll[1], 6), int(ts), round(spd, 1), p.get("attributes", {}).get("batteryLevel")])
        last = (ll, ts)
        maxspd = max(maxspd, spd)
        if p.get("accuracy"):
            acc.append(p["accuracy"])
    if len(pts) > 4000:
        step = len(pts) / 4000
        pts = [pts[int(i * step)] for i in range(4000)] + [pts[-1]]
    stops = [s for s in stops_raw if (s.get("duration") or 0) >= 5 * 60e3]
    trips = [x for x in trips_raw if (x.get("distance") or 0) >= 300]
    res = {"device": {"number": number, "name": t["name"], "tc_id": t["id"], "status": t["status"]}, "from": qq["from"], "to": qq["to"],
            "points": pts, "raw_points": len(raw),
            "stats": {"distance_m": round(dist), "moving_s": round(moving_ms / 1000), "max_kmh": round(maxspd, 1), "points": len(pts),
                      "avg_accuracy": round(sum(acc) / len(acc), 1) if acc else None, "first": pts[0][2] if pts else None, "last": pts[-1][2] if pts else None},
            "stops": [{"lat": s.get("latitude"), "lon": s.get("longitude"), "start": _iso_ms(s.get("startTime")), "end": _iso_ms(s.get("endTime")),
                       "duration_s": round((s.get("duration") or 0) / 1000), "address": s.get("address")} for s in stops][:300],
            "trips": [{"start": _iso_ms(x.get("startTime")), "end": _iso_ms(x.get("endTime")), "distance_m": round(x.get("distance") or 0),
                       "max_kmh": round((x.get("maxSpeed") or 0) * 1.852, 1), "avg_kmh": round((x.get("averageSpeed") or 0) * 1.852, 1),
                       "duration_s": round((x.get("duration") or 0) / 1000), "from": [x.get("startLat"), x.get("startLon")], "to": [x.get("endLat"), x.get("endLon")]} for x in trips][:300]}
    with tcache.l:
        tcache.d[key] = (time.time() + 35, res)              # keep a minute
    return res


def link(ctx, body):
    """Make Traccar match Headwind: every MDM device exists in Traccar (uniqueId = Headwind device ID) with the same name,
    model, phone and configuration, and the dashboard user can report on all of them."""
    devs, _ = _all()
    tdevs = {d["uniqueId"]: d for d in tc("GET", "devices", q={"all": "true"}) or []}
    created = updated = 0
    for d in devs:
        want = {"name": d["description"] or d["number"], "model": d["model"] or None, "phone": d["phone"] or None, "contact": d["config"] or None,
                "category": "default"}
        t = tdevs.get(d["number"])
        if not t:
            t = tc("POST", "devices", {"name": want["name"], "uniqueId": d["number"], "model": want["model"], "phone": want["phone"], "contact": want["contact"]})
            created += 1
        elif any((t.get(k) or None) != v for k, v in want.items() if k != "category"):
            t.update({k: v for k, v in want.items() if k != "category"})
            tc("PUT", f"devices/{t['id']}", t)
            updated += 1
    uid = _tc["uid"]
    linked = 0
    for t in tc("GET", "devices", q={"all": "true"}) or []:
        try:
            tc("POST", "permissions", {"userId": uid, "deviceId": t["id"]})
            linked += 1
        except _CE:
            pass                                             # already linked
    ctx.audit("android.track.link", "traccar", created=created, updated=updated)
    tcache.clear()
    return {"ok": True, "created": created, "updated": updated, "linked": linked}


GET_ROUTES.update({"locations": locations, "track": track})
POST_ROUTES.update({"track/link": link})
