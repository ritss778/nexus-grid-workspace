# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Wi-Fi & switches console — TP-Link Omada (EAP access points, the JetStream switch) through the Omada Software Controller
(address and Open API keys from nexus-setup).

Everything goes through the controller's Open API (app created in Settings → Platform Integration → Open API, saved here by a
superadmin with "Connect" in /var/lib/dash-portal/omada.json, 0600). Endpoint shapes were taken from the controller's own
API document (/v3/api-docs) for v6.3.

Read: site dashboard (devices, clients, PoE budget, channel use, interference, Wi-Fi standards, SSID spread, 24 h traffic),
devices with health / firmware / uptime, AP radios, switch ports (link, speed, PoE watts, who's plugged in), clients with
signal & traffic + connection history, known (past) clients, SSIDs, LANs / VLANs, alerts & events, rogue APs, topology,
guest vouchers, RF optimisation settings.
Change: reboot / locate (blink) / rename / LED / firmware upgrade / forget / adopt devices; AP radios on-off & power;
switch port on-off, PoE on-off, PoE power-cycle, rename; client rename / block / unblock / reconnect / disconnect / speed limit;
SSID show-hide, guest isolation, password; run RF optimisation, rogue-AP scan; resolve alerts; create guest vouchers.
Gear the controller doesn't manage yet still shows up (from the monitoring) with reachability."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, os, re, ssl, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from consoles import ConsoleError, Cache, need

cache = Cache(30)
CTRL = _NS.url("wifi", "OMADA_URL")
WEB = _NS.url("wifi", "OMADA_URL")
CFG = "/var/lib/dash-portal/omada.json"
_tok = {"t": None, "exp": 0, "cid": None}
_lock = threading.Lock()
MAC_RE = re.compile(r"^[0-9A-Fa-f]{2}([-:][0-9A-Fa-f]{2}){5}$")
ID_RE = re.compile(r"^[0-9a-f]{24}$")
SPEED = {0: "auto", 1: "10M", 2: "100M", 3: "1G", 4: "2.5G", 5: "10G", 6: "5G", 7: "25G", 8: "40G", 9: "100G"}
STATUS = {0: "Disconnected", 1: "Connected", 2: "Pending adoption", 3: "Heartbeat missed", 4: "Isolated"}
POWER = {0: "Low", 1: "Medium", 2: "High", 3: "Custom", 4: "Auto"}


def _ctx():
    c = ssl.create_default_context(); c.check_hostname = False; c.verify_mode = ssl.CERT_NONE   # controller's own self-signed cert, on localhost
    return c


def _cfg():
    try:
        return json.load(open(CFG))
    except (OSError, ValueError):
        return {}


def _http(method, path, body=None, headers=None, timeout=20):
    req = urllib.request.Request(CTRL + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "Accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ctx()) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise ConsoleError(f"Omada controller said HTTP {e.code}.", 502)
    except (urllib.error.URLError, OSError) as e:
        raise ConsoleError(f"The Omada controller isn't answering ({getattr(e, 'reason', e)}).", 503)


def _info():
    return (_http("GET", "/api/info").get("result")) or {}


def _token():
    with _lock:
        if _tok["t"] and _tok["exp"] > time.time() + 60:
            return _tok["t"]
        c = _cfg()
        if not c.get("client_id"):
            raise ConsoleError("not connected", 409)
        cid = _info().get("omadacId")
        r = _http("POST", "/openapi/authorize/token?grant_type=client_credentials", {"omadacId": cid, "client_id": c["client_id"], "client_secret": c["client_secret"]})
        if r.get("errorCode") not in (0, None) or not (r.get("result") or {}).get("accessToken"):
            raise ConsoleError(f"The controller refused the Open API app: {r.get('msg') or r.get('errorCode')}", 502)
        _tok.update(t=r["result"]["accessToken"], exp=time.time() + int(r["result"].get("expiresIn", 7200)), cid=cid)
        return _tok["t"]


def _api(method, path, body=None, v=1, timeout=20):
    t = _token()
    r = _http(method, f"/openapi/v{v}/{_tok['cid']}/{path.lstrip('/')}", body, {"Authorization": f"AccessToken={t}"}, timeout)
    if r.get("errorCode") not in (0, None):
        if r.get("errorCode") in (-44112, -44113, -44106):
            _tok["t"] = None
        raise ConsoleError(f"Omada: {r.get('msg') or r.get('errorCode')}", 400)
    return r.get("result")


def _pages(path, size=1000, cap=5000):
    out, page = [], 1
    while len(out) < cap:
        r = _api("GET", f"{path}{'&' if '?' in path else '?'}page={page}&pageSize={size}") or {}
        data = r.get("data") if isinstance(r, dict) else r
        out += data or []
        if not isinstance(r, dict) or len(out) >= int(r.get("totalRows") or 0) or not data:
            return out
        page += 1
    return out


def _try(fn, default=None):
    try:
        return fn()
    except ConsoleError:
        return default


def _site():
    """The (single) site — cached; the console treats every site the same."""
    def load():
        s = _pages("sites")
        return [{"id": x.get("siteId") or x.get("id"), "name": x.get("name")} for x in s]
    return cache.get("sites", load)


def _mac(v):
    if not MAC_RE.match(str(v or "")):
        raise ConsoleError("Bad MAC address.")
    return str(v).replace(":", "-").upper()


def _sid(b):
    s = str((b or {}).get("site_id") or (_site()[0]["id"] if _site() else ""))
    if not ID_RE.match(s):
        raise ConsoleError("Bad site.")
    return s


def _norm(m):
    return str(m or "").replace(":", "-").upper()


# ================================================================== what the monitoring knows (standalone gear too)
def _known():
    out = {}
    try:
        txt = open("/etc/prometheus/prometheus.yml").read()
        for m in re.finditer(r'targets:\s*\["([0-9.]+)"\]\s*\n\s*labels:\s*\{\s*device:\s*"([^"]+)",\s*kind:\s*"network"', txt):
            if m.group(1) != (__import__("urllib.parse").parse.urlparse(_NS.get("firewall", "OPN_URL")).hostname or ""):
                out[m.group(1)] = {"ip": m.group(1), "name": m.group(2)}
        q = urllib.parse.urlencode({"query": 'probe_success{kind="network"}'})
        with urllib.request.urlopen("http://127.0.0.1:9090/api/v1/query?" + q, timeout=8) as r:
            for s in json.load(r)["data"]["result"]:
                ip = s["metric"].get("instance", "").split(":")[0]
                if ip in out:
                    out[ip]["up"] = s["value"][1] == "1"
    except Exception:
        pass
    try:
        hosts = json.load(open("/var/lib/dash-portal/netscan.json")).get("hosts", {})
        for ip, v in out.items():
            v["mac"] = _norm((hosts.get(ip) or {}).get("mac"))
    except (OSError, ValueError):
        pass
    for v in out.values():
        v["kind"] = "switch" if re.search(r"switch", v["name"], re.I) else "ap"
    return out


# ================================================================== overview: one call, everything the cards need
def overview(q=None):
    def load():
        known = _known()
        ctrl = {"web": WEB, "connected": False, "running": False, "error": None}
        try:
            i = _info(); ctrl.update(running=True, version=i.get("controllerVer"), configured=i.get("configured"))
        except ConsoleError as e:
            ctrl["error"] = str(e)
        out = {"controller": ctrl, "devices": [], "clients": [], "ssids": [], "lans": [], "dash": {}, "errors": [], "sites": []}
        if not (ctrl["running"] and _cfg().get("client_id")):
            return _finish(out, known)
        try:
            sites = _site(); ctrl["connected"] = True; out["sites"] = sites
        except ConsoleError as e:
            ctrl["error"] = str(e)
            return _finish(out, known)
        now = int(time.time())
        for s in sites:
            sid, sname = s["id"], s["name"]
            jobs = {
                "devices": lambda: _pages(f"sites/{sid}/devices"),
                "clients": lambda: _pages(f"sites/{sid}/clients"),
                "card": lambda: _api("GET", f"sites/{sid}/dashboard/card/overview"),
                "channels": lambda: _api("GET", f"sites/{sid}/dashboard/channels"),
                "poe": lambda: _api("GET", f"sites/{sid}/dashboard/poe-usage"),
                "ssid_dist": lambda: _api("GET", f"sites/{sid}/dashboard/client-ssid-distribution"),
                "freq": lambda: _api("GET", f"sites/{sid}/dashboard/client-freq-distribution"),
                "inter": lambda: _api("GET", f"sites/{sid}/dashboard/top-interference"),
                "traffic": lambda: _api("GET", f"sites/{sid}/dashboard/traffic-activities?start={now - 86400}&end={now}"),
                "wlans": lambda: _pages(f"sites/{sid}/wireless-network/wlans"),
                "lans": lambda: _pages(f"sites/{sid}/lan-networks"),
                "alerts": lambda: _api("GET", f"sites/{sid}/logs/alerts?page=1&pageSize=1&filters.timeStart={(now - 7 * 86400) * 1000}&filters.timeEnd={now * 1000}&filters.resolved=false"),
                "rogue": lambda: _api("GET", f"sites/{sid}/insight/rogueaps?page=1&pageSize=1"),
                "ports": lambda: _pages(f"sites/{sid}/switches/ports/overview", 200),
            }
            with ThreadPoolExecutor(8) as ex:
                futs = {k: ex.submit(f) for k, f in jobs.items()}
                R = {}
                for k, f in futs.items():
                    try:
                        R[k] = f.result()
                    except ConsoleError as e:
                        R[k] = None; out["errors"].append(f"{k}: {e}")
            poe = {_norm(x.get("mac")): x for x in (R.get("poe") or [])}
            for d in R.get("devices") or []:
                st = d.get("status"); mac = _norm(d.get("mac"))
                p = poe.get(mac) or {}
                out["devices"].append({"id": mac, "mac": mac, "site": sname, "site_id": sid, "name": d.get("name") or mac, "model": d.get("model") or d.get("showModel") or "",
                    "type": d.get("type") or "", "ip": d.get("ip") or "", "status": STATUS.get(st, str(st)), "up": st == 1, "clients": d.get("clientNum"),
                    "uptime": d.get("uptime"), "cpu": d.get("cpuUtil"), "mem": d.get("memUtil"), "firmware": d.get("firmwareVersion") or "", "sn": d.get("sn") or "",
                    "upgrade": bool(d.get("needUpgrade")), "managed": True, "poe_used": p.get("totalPowerUsed"), "poe_total": p.get("totalPower"), "poe_pct": p.get("totalPercentUsed"),
                    "pending": st == 2})
            names = {d["mac"]: d["name"] for d in out["devices"]}
            for c in R.get("clients") or []:
                out["clients"].append({"id": _norm(c.get("mac")), "mac": _norm(c.get("mac")), "site_id": sid, "name": c.get("name") or c.get("hostName") or c.get("mac"),
                    "host": c.get("hostName") or "", "ip": c.get("ip") or "", "wireless": bool(c.get("wireless")), "ssid": c.get("ssid") or "", "ap": c.get("apName") or names.get(_norm(c.get("apMac")), ""),
                    "switch": c.get("switchName") or names.get(_norm(c.get("switchMac")), ""), "port": c.get("port"), "signal": c.get("signalLevel"), "rssi": c.get("rssi"), "snr": c.get("snr"),
                    "band": {0: "2.4 GHz", 1: "5 GHz", 2: "5 GHz-2", 3: "6 GHz"}.get(c.get("radioId"), ""), "wifi": c.get("wifiMode"), "rx_rate": c.get("rxRate"), "tx_rate": c.get("txRate"),
                    "down": c.get("trafficDown") or 0, "up": c.get("trafficUp") or 0, "activity": c.get("activity") or 0, "uptime": c.get("uptime"), "vendor": c.get("vendor") or "",
                    "category": c.get("deviceCategory") or c.get("deviceType") or "", "os": c.get("osName") or "", "vlan": c.get("vid"), "network": c.get("networkName") or "",
                    "blocked": bool(c.get("blocked")), "guest": bool(c.get("guest")), "health": c.get("healthScore")})
            for w in R.get("wlans") or []:
                wid = w.get("wlanId") or w.get("id")
                for x in _try(lambda: _pages(f"sites/{sid}/wireless-network/wlans/{wid}/ssids"), []) or []:
                    n = next((d.get("totalClientNum") for d in (R.get("ssid_dist") or []) if d.get("ssid") == x.get("name")), 0)
                    out["ssids"].append({"id": x.get("ssidId") or x.get("id"), "wlan": wid, "site_id": sid, "name": x.get("name"), "group": w.get("name"), "enabled": x.get("ssidEnable", True),
                        "band": "+".join(b for bit, b in ((1, "2.4"), (2, "5"), (4, "6")) if (x.get("band") or 0) & bit) + " GHz", "guest": bool(x.get("guestNetEnable")),
                        "hidden": not x.get("broadcast", True), "security": {0: "Open", 2: "WPA Enterprise", 3: "WPA Personal", 4: "PPSK"}.get(x.get("security"), str(x.get("security"))),
                        "vlan": x.get("vlanEnable"), "clients": n})
            for l in R.get("lans") or []:
                dh = l.get("dhcpSettingsVO") or {}
                out["lans"].append({"id": l.get("id"), "name": l.get("name"), "vlan": l.get("vlan"), "subnet": l.get("gatewaySubnet") or "", "dhcp": bool(dh.get("enable")),
                                    "range": f"{dh.get('ipaddrStart', '')}–{dh.get('ipaddrEnd', '')}" if dh.get("enable") else "", "igmp": bool(l.get("igmpSnoopEnable")), "site_id": sid})
            card = {c.get("type"): c for c in (R.get("card") or [])}
            ch = R.get("channels") or {}
            def chans(lst):
                return [{"channel": c["channel"], "aps": c.get("apNum", 0), "clients": c.get("clientNum", 0), "util": c.get("channelUtilization")} for c in (lst or []) if c.get("apNum")]
            tr = R.get("traffic") or {}
            def tsum(key):
                return sum((p.get("txData") or 0) + (p.get("rxData") or 0) for p in (tr.get(key) or []))
            out["dash"] = {"aps": card.get("ap", {}), "switches": card.get("switch", {}), "clients": card.get("clients", {}), "guests": card.get("guests", {}).get("total", 0),
                           "channels2g": chans(ch.get("channels2g")), "channels5g": chans(ch.get("channels5g")), "freq": R.get("freq") or [], "ssid_dist": R.get("ssid_dist") or [],
                           "interference": [{"ap": names.get(_norm(x.get("mac")), x.get("name")), "band": b, "util": x.get("interUtil")} for b, k in (("2.4 GHz", "apInterference2g"), ("5 GHz", "apInterference5g")) for x in ((R.get("inter") or {}).get(k) or [])],
                           "traffic24h": {"ap": tsum("apTrafficActivities"), "switch": tsum("switchTrafficActivities")}, "alerts": (R.get("alerts") or {}).get("totalRows", 0),
                           "rogue": (R.get("rogue") or {}).get("totalRows", 0)}
            byport = {}
            for c in out["clients"]:
                if not c["wireless"] and c["port"]:
                    byport.setdefault((c["switch"], c["port"]), []).append(c["name"])
            for p in R.get("ports") or []:
                ps = p.get("portStatus") or {}
                sw = names.get(_norm(p.get("switchMac")), p.get("switchName"))
                out.setdefault("ports", []).append({"id": f"{_norm(p.get('switchMac'))}/{p.get('port')}", "switch": sw, "switch_mac": _norm(p.get("switchMac")), "site_id": sid,
                    "port": p.get("port"), "name": p.get("portName") or f"Port{p.get('port')}", "up": ps.get("linkStatus") == 1, "speed": SPEED.get(ps.get("linkSpeed"), ""),
                    "duplex": {1: "half", 2: "full"}.get(ps.get("duplex"), ""), "enabled": not p.get("disable"), "poe_capable": bool(p.get("supportPoe")), "poe_on": p.get("poe") == 1,
                    "poe_w": ps.get("poePower"), "rx": ps.get("rx"), "tx": ps.get("tx"), "lag": bool(p.get("lagPort") or p.get("type") == 3), "profile": p.get("profileName") or "",
                    "uplink": p.get("operation") == "uplink" or bool(ps.get("isUplink")), "who": ", ".join(byport.get((sw, p.get("port")), [])[:3])})
        return _finish(out, known)
    return cache.get("ov", load)


def _finish(out, known):
    managed = {d["ip"] for d in out["devices"]} | {d["mac"] for d in out["devices"]}
    for ip, k in known.items():
        if ip in managed or (k.get("mac") and k["mac"] in managed):
            continue
        out["devices"].append({"id": ip, "ip": ip, "mac": k.get("mac") or "", "name": k["name"], "type": k["kind"], "model": "",
                               "status": ("Standalone (not in the controller)" if out["controller"]["connected"] else ("Online" if k.get("up") else "Offline")) if k.get("up") else "Offline",
                               "up": bool(k.get("up")), "clients": None, "managed": False, "web": f"https://{ip}/"})
    d, ap = out["devices"], [x for x in out["devices"] if x["type"] in ("ap", "eap")]
    out["ports"] = out.get("ports") or []
    out["counts"] = {"aps": len(ap), "aps_up": sum(1 for x in ap if x["up"]), "switches": sum(1 for x in d if x["type"] == "switch"),
                     "clients": len(out["clients"]), "wireless": sum(1 for c in out["clients"] if c["wireless"]), "wired": sum(1 for c in out["clients"] if not c["wireless"]),
                     "pending": sum(1 for x in d if x.get("pending")), "unmanaged": sum(1 for x in d if not x["managed"]), "upgrades": sum(1 for x in d if x.get("upgrade")),
                     "ports_up": sum(1 for p in out["ports"] if p["up"]), "ports": len(out["ports"]), "poe_w": sum((x.get("poe_used") or 0) for x in d), "poe_budget": sum((x.get("poe_total") or 0) for x in d),
                     "alerts": (out.get("dash") or {}).get("alerts", 0), "rogue": (out.get("dash") or {}).get("rogue", 0), "ssids": len(out["ssids"])}
    return out


# ================================================================== detail routes (loaded when a card is opened)
def _q(q, k, d=""):
    return str((q or {}).get(k, d))


def radios(q):
    sid, mac = _sid(q), _mac(_q(q, "mac"))
    r = _api("GET", f"sites/{sid}/aps/{mac}/radios") or {}
    cfg = _try(lambda: _api("GET", f"sites/{sid}/aps/{mac}/radio-config"), {}) or {}
    rows = []
    for band, wp, tr, cs in (("2.4 GHz", "wp2g", "radioTraffic2g", "radioSetting2g"), ("5 GHz", "wp5g", "radioTraffic5g", "radioSetting5g"), ("5 GHz-2", "wp5g2", "radioTraffic5g2", "radioSetting5g2"), ("6 GHz", "wp6g", "radioTraffic6g", "radioSetting6g")):
        w, t, c = r.get(wp), r.get(tr) or {}, cfg.get(cs) or {}
        if not w and not c:
            continue
        w = w or {}
        rows.append({"band": band, "on": c.get("radioEnable", True), "channel": str(w.get("actualChannel") or "").replace("  ", " "), "width": w.get("bandWidth"), "power": f"{w.get('txPower')} dBm ({POWER.get(c.get('txPowerLevel'), '?')})",
                     "mode": w.get("rdMode"), "max_rate": w.get("maxTxRate"), "util": f"tx {w.get('txUtil', 0)}% · rx {w.get('rxUtil', 0)}% · interference {w.get('interUtil', 0)}%",
                     "traffic": f"↓{round((t.get('rx') or 0) / 1e6, 1)} MB ↑{round((t.get('tx') or 0) / 1e6, 1)} MB", "errors": (t.get("rxErrPkts") or 0) + (t.get("txErrPkts") or 0)})
    return {"radios": rows}


def ports_of(q):
    mac = _mac(_q(q, "mac"))
    return {"ports": [p for p in (overview().get("ports") or []) if p["switch_mac"] == mac]}


def client_history(q):
    sid, mac = _sid(q), _mac(_q(q, "mac"))
    now = int(time.time())
    r = _try(lambda: _api("GET", f"sites/{sid}/clients/{mac}/client-connection?start={(now - 7 * 86400) * 1000}&end={now * 1000}"), {}) or {}
    fmt = lambda ms: time.strftime("%d %b %H:%M", time.localtime(ms / 1000)) if ms else ""
    rows = [{"when": fmt(c.get("start")), "until": fmt(c.get("end")), "minutes": round((c.get("duration") or 0) / 60000), "event": "Connected", "where": c.get("apName") or c.get("ssid") or ""} for c in (r.get("connections") or [])]
    rows += [{"when": fmt(x.get("time") or x.get("start")), "until": "", "minutes": None, "event": "Roamed", "where": f"{x.get('fromApName') or x.get('from') or ''} → {x.get('toApName') or x.get('to') or ''}"} for x in (r.get("roamings") or [])]
    return {"history": sorted(rows, key=lambda x: x["when"], reverse=True)[:60]}


def logs(q):
    now = int(time.time())
    out = []
    for s in _site():
        for kind in ("alerts", "events"):
            for x in _try(lambda: _api("GET", f"sites/{s['id']}/logs/{kind}?page=1&pageSize=200&filters.timeStart={(now - 7 * 86400) * 1000}&filters.timeEnd={now * 1000}") or {}, {}).get("data", []) or []:
                out.append({"id": x.get("id") or f"{kind}{x.get('time')}", "kind": "Alert" if kind == "alerts" else "Event", "time": (x.get("time") or 0) / 1000, "module": x.get("module") or "",
                            "level": x.get("level") or "", "text": re.sub(r"<[^>]+>", "", x.get("content") or x.get("msg") or "")[:300], "resolved": bool(x.get("resolved")), "site_id": s["id"]})
    out.sort(key=lambda x: -x["time"])
    return {"logs": out[:400]}


def insight(q):
    out = {"known": [], "rogue": []}
    for s in _site():
        for c in _try(lambda: _pages(f"sites/{s['id']}/insight/clients", 1000, 3000), []) or []:
            out["known"].append({"id": _norm(c.get("mac")), "mac": _norm(c.get("mac")), "name": c.get("name"), "wireless": bool(c.get("wireless")), "guest": bool(c.get("guest")),
                                 "down": c.get("download") or 0, "up": c.get("upload") or 0, "duration": c.get("duration"), "last": (c.get("lastSeen") or 0) / 1000, "blocked": bool(c.get("block")), "site_id": s["id"]})
        for r in _try(lambda: _pages(f"sites/{s['id']}/insight/rogueaps", 500, 2000), []) or []:
            out["rogue"].append({"id": _norm(r.get("bssid") or r.get("mac")), "ssid": r.get("ssid") or "(hidden)", "bssid": r.get("bssid") or r.get("mac"), "channel": r.get("channel"),
                                 "signal": r.get("signal") or r.get("rssi"), "security": r.get("security") or "", "vendor": r.get("vendor") or "", "seen": (r.get("lastSeen") or 0) / 1000, "site_id": s["id"]})
    return out


def firmware(q):
    out = []
    for d in [x for x in overview().get("devices", []) if x.get("managed")]:
        f = _try(lambda: _api("GET", f"sites/{d['site_id']}/devices/{d['mac']}/latest-firmware-info"), {}) or {}
        cur, new = f.get("curFwVer") or d.get("firmware"), f.get("lastFwVer")
        out.append({"id": d["mac"], "mac": d["mac"], "name": d["name"], "model": d["model"], "site_id": d["site_id"], "current": cur, "latest": new or cur,
                    "update": bool(new and new != cur), "notes": (f.get("fwReleaseLog") or "")[:1500]})
    return {"firmware": out}


def vouchers(q):
    out = []
    for s in _site():
        for g in _try(lambda: _pages(f"sites/{s['id']}/hotspot/voucher-groups", 100, 500), []) or []:
            out.append({"id": g.get("id"), "name": g.get("name"), "total": g.get("totalCount") or g.get("amount"), "unused": g.get("unusedCount"), "used": g.get("usedCount") or g.get("inUseCount"),
                        "duration": g.get("duration"), "created": (g.get("createdTime") or 0) / 1000, "site_id": s["id"]})
    return {"groups": out}


def voucher_codes(q):
    sid, gid = _sid(q), _q(q, "id")
    if not ID_RE.match(gid):
        raise ConsoleError("Bad group.")
    r = _api("GET", f"sites/{sid}/hotspot/voucher-groups/{gid}/print-unused") or {}
    lst = r.get("vouchers") or r.get("data") or (r if isinstance(r, list) else [])
    return {"codes": [{"code": v.get("code"), "minutes": v.get("duration")} for v in lst[:500]]}


def topology(q):
    out = []
    for s in _site():
        r = _try(lambda: _api("GET", f"sites/{s['id']}/topology", v=2), {}) or {}
        for n in r.get("topologyNodes") or []:
            out.append({"id": _norm(n.get("mac")), "name": n.get("name"), "type": n.get("type"), "model": n.get("model"), "clients": n.get("clientCount")})
        for e in r.get("topologyEdges") or r.get("links") or []:
            out.append({"id": f"{e.get('source') or e.get('from')}→{e.get('target') or e.get('to')}", "edge": True, "from": e.get("source") or e.get("from"), "to": e.get("target") or e.get("to"),
                        "port": e.get("sourcePort") or e.get("port"), "speed": SPEED.get(e.get("linkSpeed"), e.get("linkSpeed"))})
    return {"nodes": out}


def rf(q):
    out = []
    for s in _site():
        r = _try(lambda: _api("GET", f"sites/{s['id']}/rfPlanning"), {}) or {}
        h = _try(lambda: _pages(f"sites/{s['id']}/planningHistory", 20, 20), []) or []
        out.append({"id": s["id"], "site_id": s["id"], "name": s["name"], "auto": bool(r.get("scheduleEnable")), "channels": r.get("channelDeployEnable"), "power": r.get("powerAdjustEnable"),
                    "widths": r.get("channelWidthDeployEnable"), "history": len(h), "last": (h[0].get("time") or h[0].get("createTime") or 0) / 1000 if h else None})
    return {"rf": out}


GET_ROUTES = {"overview": overview, "radios": radios, "ports_of": ports_of, "client_history": client_history, "logs": logs, "insight": insight,
              "firmware": firmware, "vouchers": vouchers, "voucher_codes": voucher_codes, "topology": topology, "rf": rf}


# ================================================================== changes
def _done(ctx, action, target, msg="Done.", **kw):
    ctx.audit(f"wifi.{action}", target, **kw)
    cache.clear()
    return {"ok": True, "message": msg}


def connect(ctx, b):
    cid, sec = [str(x).strip() for x in need(b, "client_id", "client_secret")]
    os.makedirs(os.path.dirname(CFG), exist_ok=True)
    fd = os.open(CFG + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"client_id": cid[:128], "client_secret": sec[:256]}, f)
    os.replace(CFG + ".tmp", CFG)
    _tok["t"] = None
    try:
        _token()
    except ConsoleError as e:
        raise ConsoleError(f"Saved, but the controller refused it: {e}")
    return _done(ctx, "connect", "omada", "Connected to the Omada controller.")


def device(ctx, b):
    """{do: reboot|locate|upgrade|forget|rename|led, site_id, mac, name?, led?}"""
    sid, mac, do = _sid(b), _mac(b.get("mac")), b.get("do")
    if do == "reboot":
        _api("POST", f"sites/{sid}/devices/{mac}/reboot"); return _done(ctx, "device.reboot", mac, "Rebooting — back in about 2 minutes.")
    if do == "locate":
        _api("POST", f"sites/{sid}/devices/{mac}/locate", {"locateEnable": True}); return _done(ctx, "device.locate", mac, "Its LED is blinking for a few minutes.")
    if do == "upgrade":
        _api("POST", f"sites/{sid}/devices/{mac}/start-online-upgrade", {}); return _done(ctx, "device.upgrade", mac, "Upgrading firmware — it reboots by itself (5–10 min).")
    if do == "forget":
        _api("POST", f"sites/{sid}/devices/{mac}/forget", {}); return _done(ctx, "device.forget", mac, "Removed from the controller (it resets to factory settings).")
    kind = "aps" if b.get("type") in ("ap", "eap") else "switches"
    if do == "rename":
        nm = str(need(b, "name")[0]).strip()[:64]
        _api("PATCH", f"sites/{sid}/{kind}/{mac}/general-config", {"name": nm}); return _done(ctx, "device.rename", mac, name=nm)
    if do == "led":
        led = {"on": 1, "off": 0, "site": 2}.get(str(b.get("led")), 2)
        _api("PATCH", f"sites/{sid}/{kind}/{mac}/general-config", {"ledSetting": led}); return _done(ctx, "device.led", mac, led=led)
    raise ConsoleError("Unknown action.")


def adopt(ctx, b):
    sid, mac = _sid(b), _mac(b.get("mac"))
    u, p = need(b, "username", "password")
    _api("POST", f"sites/{sid}/devices/{mac}/start-adopt", {"username": str(u)[:64], "password": str(p)[:64]})
    return _done(ctx, "device.adopt", mac, "Adopting — it shows as connected in a minute or two.")


def radio(ctx, b):
    """AP radios: {site_id, mac, band: 2g|5g, on: bool, power: low|medium|high|auto}"""
    sid, mac = _sid(b), _mac(b.get("mac"))
    key = {"2g": "radioSetting2g", "5g": "radioSetting5g"}.get(b.get("band"))
    if not key:
        raise ConsoleError("Pick 2.4 or 5 GHz.")
    cur = (_api("GET", f"sites/{sid}/aps/{mac}/radio-config") or {}).get(key) or {}
    on = str(b.get("on")).lower() in ("1", "true", "yes", "on")
    new = {**cur, "radioEnable": on}
    lv = {"low": 0, "medium": 1, "high": 2, "auto": 4}.get(str(b.get("power") or "").lower())
    if lv is not None:
        new["txPowerLevel"] = lv
    _api("PATCH", f"sites/{sid}/aps/{mac}/radio-config", {key: new})
    return _done(ctx, "ap.radio", mac, f"{'On' if on else 'Off'}{'' if lv is None else ', power ' + POWER[lv]}.", band=b.get("band"), on=on, power=lv)


def port(ctx, b):
    """{site_id, switch_mac, port, do: on|off|poe_on|poe_off|poe_cycle|rename, name?}"""
    sid, mac = _sid(b), _mac(b.get("switch_mac"))
    pt = int(need(b, "port")[0])
    do = b.get("do")
    if do in ("on", "off"):
        _api("PUT", f"sites/{sid}/switches/{mac}/ports/{pt}/status", {"status": 1 if do == "on" else 0})
    elif do in ("poe_on", "poe_off"):
        _api("PUT", f"sites/{sid}/switches/{mac}/ports/{pt}/poe-mode", {"poeMode": 1 if do == "poe_on" else 0})
    elif do == "poe_cycle":
        _api("POST", f"sites/{sid}/switches/{mac}/multi-ports/poe-recovery", {"ports": [pt]})
    elif do == "rename":
        _api("PUT", f"sites/{sid}/switches/{mac}/ports/{pt}/name", {"name": str(need(b, "name")[0]).strip()[:64]})
    else:
        raise ConsoleError("Unknown action.")
    return _done(ctx, f"port.{do}", f"{mac}/{pt}", {"poe_cycle": "PoE power-cycled — the device restarts.", "off": "Port switched off."}.get(do, "Done."))


def client(ctx, b):
    """{site_id, mac, do: block|unblock|reconnect|disconnect|rename|limit, name?, down?, up?}"""
    sid, mac, do = _sid(b), _mac(b.get("mac")), b.get("do")
    if do in ("block", "unblock", "reconnect", "disconnect"):
        _api("POST", f"sites/{sid}/clients/{mac}/{do}")
    elif do == "rename":
        _api("PATCH", f"sites/{sid}/clients/{mac}/name", {"name": str(need(b, "name")[0]).strip()[:64]})
    elif do == "limit":
        dn, upl = max(0, min(1024, int(b.get("down") or 0))), max(0, min(1024, int(b.get("up") or 0)))   # Mbps
        if dn or upl:
            body = {"mode": 0, "customRateLimit": {"downEnable": bool(dn), "downLimit": dn, "downUnit": 2, "upEnable": bool(upl), "upLimit": upl, "upUnit": 2}}
        else:
            body = {"mode": 0, "customRateLimit": {"downEnable": False, "downLimit": 1, "downUnit": 2, "upEnable": False, "upLimit": 1, "upUnit": 2}}
        _api("PATCH", f"sites/{sid}/clients/{mac}/ratelimit", body)
    else:
        raise ConsoleError("Unknown action.")
    return _done(ctx, f"client.{do}", mac, name=b.get("name"))


def ssid(ctx, b):
    """{site_id, wlan, id, do: hide|show|guest_on|guest_off|password, password?}"""
    sid, wl, si, do = _sid(b), str(b.get("wlan")), str(b.get("id")), b.get("do")
    if not (ID_RE.match(wl) and ID_RE.match(si)):
        raise ConsoleError("Bad SSID.")
    cur = _api("GET", f"sites/{sid}/wireless-network/wlans/{wl}/ssids/{si}") or {}
    body = {k: cur.get(k) for k in ("name", "band", "broadcast", "enable11r", "guestNetEnable", "pmfMode", "security", "vlanEnable", "autoWanAccess", "pskSetting", "vlanSetting") if cur.get(k) is not None}
    body.setdefault("mloEnable", False)
    if do in ("hide", "show"):
        body["broadcast"] = do == "show"
    elif do in ("guest_on", "guest_off"):
        body["guestNetEnable"] = do == "guest_on"
    elif do == "password":
        pw = str(need(b, "password")[0])
        if not 8 <= len(pw) <= 63:
            raise ConsoleError("Wi-Fi passwords are 8–63 characters.")
        if cur.get("security") != 3:
            raise ConsoleError("Only WPA-Personal networks have a single password.")
        body["pskSetting"] = {**(cur.get("pskSetting") or {}), "securityKey": pw}
    else:
        raise ConsoleError("Unknown action.")
    _api("PATCH", f"sites/{sid}/wireless-network/wlans/{wl}/ssids/{si}/update-basic-config", body)
    return _done(ctx, f"ssid.{do}", cur.get("name") or si, "Wi-Fi password changed — every device needs the new one." if do == "password" else "Saved — access points apply it in a few seconds.")


def optimise(ctx, b):
    sid = _sid(b)
    _api("POST", f"sites/{sid}/cmd/rfPlanning/rrmOptimization", {"optimizationStrategy": 0})
    return _done(ctx, "rf.optimise", sid, "WLAN optimisation started — channels and power are re-planned over a few minutes (short Wi-Fi blips possible).")


def rogue_scan(ctx, b):
    sid = _sid(b)
    _api("POST", f"sites/{sid}/cmd/rogueaps/scan", {})
    return _done(ctx, "rogue.scan", sid, "Scanning for other Wi-Fi networks — results in a few minutes (Insight → Rogue APs).")


def resolve_alerts(ctx, b):
    sid = _sid(b)
    now = int(time.time() * 1000)
    ids = [str(i) for i in (b.get("ids") or ([b.get("id")] if b.get("id") else [])) if i]
    body = {"selectType": "include", "logs": ids, "startTime": now - 30 * 86400000, "endTime": now} if ids else {"selectType": "exclude", "logs": [], "startTime": now - 30 * 86400000, "endTime": now}
    _api("POST", f"sites/{sid}/logs/alerts/resolve", body)
    return _done(ctx, "alerts.resolve", sid, "Alerts marked resolved.")


def make_vouchers(ctx, b):
    sid = _sid(b)
    amount = max(1, min(500, int(b.get("amount") or 10)))
    hours = max(1, min(720, int(b.get("hours") or 8)))
    devices = max(1, min(10, int(b.get("devices") or 1)))
    body = {"name": str(b.get("name") or f"Guests {time.strftime('%d %b')}")[:32], "amount": amount, "codeLength": 8, "codeForm": [0], "limitType": 1, "limitNum": devices,
            "durationType": 0, "duration": hours * 60, "timingType": 0, "rateLimit": {"mode": 0, "customRateLimit": {"downLimitEnable": False, "downLimit": 0, "upLimitEnable": False, "upLimit": 0}},
            "trafficLimitEnable": False, "applyToAllPortals": True, "description": "Created from the NEXUS-GRID dashboard"}
    _api("POST", f"sites/{sid}/hotspot/voucher-groups", body)
    return _done(ctx, "vouchers.create", body["name"], f"{amount} guest voucher(s) created — open the group to print the codes. (Guests need a voucher portal on the guest SSID.)")


POST_ROUTES = {"connect": connect, "device": device, "adopt": adopt, "radio": radio, "port": port, "client": client, "ssid": ssid, "optimise": optimise,
               "rogue_scan": rogue_scan, "resolve_alerts": resolve_alerts, "vouchers": make_vouchers, "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
