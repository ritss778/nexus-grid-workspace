# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Cloudflare console (API v4 with a scoped API token in /etc/nexus-grid/credentials/cloudflare-api.env):
zones & DNS records (add / edit / delete, proxied on/off), Zero Trust tunnels (status, connectors, public hostnames add / remove),
Zero Trust Access applications (list, add a self-hosted app with an allow policy, delete), zone SSL mode.
The token needs: Zone:Read, DNS:Edit, Zone Settings:Read, Account: Cloudflare Tunnel:Edit, Access: Apps and Policies:Edit."""
import ipaddress, json, re, urllib.error, urllib.parse, urllib.request
from consoles import ConsoleError, Cache, env_file, need

API = "https://api.cloudflare.com/client/v4/"
cache = Cache(60)
TYPES = ["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA", "NS"]
HOST_RE = re.compile(r"^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$|^@$", re.I)
SERVICE_RE = re.compile(r"^(https?|tcp|ssh|rdp|smb|unix)://[\w.\-:\[\]/]+$|^http_status:\d{3}$")


def _cfg():
    e = env_file("cloudflare-api.env")
    if not e.get("CF_API_TOKEN"):
        raise ConsoleError("No Cloudflare API token yet. Create one (see “Setup”) and save it to /etc/nexus-grid/credentials/cloudflare-api.env.", 503)
    return e


def _api(method, path, body=None, params=None):
    e = _cfg()
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + e["CF_API_TOKEN"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            j = json.loads(r.read())
    except urllib.error.HTTPError as er:
        try:
            j = json.loads(er.read())
        except Exception:
            raise ConsoleError(f"Cloudflare said {er.code}.", 502)
    except (urllib.error.URLError, OSError) as er:
        raise ConsoleError(f"Cloudflare unreachable: {er}", 503)
    if not j.get("success"):
        msg = "; ".join(f"{x.get('code')}: {x.get('message')}" for x in (j.get("errors") or [])) or "unknown error"
        raise ConsoleError("Cloudflare: " + msg, 502)
    return j


def _all(path, params=None):
    out, page = [], 1
    while True:
        j = _api("GET", path, params={**(params or {}), "page": page, "per_page": 100 if "dns_records" in path or "zones" in path else 50})
        out += j.get("result") or []
        ri = j.get("result_info") or {}
        if not ri or page >= (ri.get("total_pages") or 1):
            return out
        page += 1


def _account():
    e = _cfg()
    if e.get("CF_ACCOUNT_ID"):
        return e["CF_ACCOUNT_ID"]
    try:
        accs = _api("GET", "accounts").get("result") or []
    except ConsoleError:
        accs = []
    if accs:
        return accs[0]["id"]
    acc = next((z["account"] for z in _zones() if z.get("account")), None)     # token without Account Settings:Read
    if not acc:
        raise ConsoleError("The token can't see any Cloudflare account (add Account permissions).", 403)
    return acc


def _zones():
    return cache.get("zones", lambda: [{"id": z["id"], "name": z["name"], "status": z["status"], "plan": (z.get("plan") or {}).get("name"),
                                        "ns": z.get("name_servers"), "paused": z.get("paused"),
                                        "account": (z.get("account") or {}).get("id")} for z in _all("zones")])


def _zone(zid):
    z = next((x for x in _zones() if x["id"] == zid), None)
    if not z:
        raise ConsoleError("Unknown zone.", 404)
    return z


def overview(q=None):
    zones = _zones()
    try:
        acc = _account()
        tunnels = cache.get("tunnels", lambda: _all(f"accounts/{acc}/cfd_tunnel", {"is_deleted": "false"}))
        apps = cache.get("apps", lambda: _all(f"accounts/{acc}/access/apps"))
        zt_err = None
    except ConsoleError as er:
        tunnels, apps, zt_err = [], [], str(er)
    return {"zones": zones, "counts": {"zones": len(zones), "tunnels": len(tunnels), "tunnels_up": sum(1 for t in tunnels if t.get("status") == "healthy"),
                                       "apps": len(apps)}, "zero_trust_error": zt_err}


def dns(q):
    zid, = need(q, "zone")
    z = _zone(zid)
    recs = cache.get("dns:" + zid, lambda: _all(f"zones/{zid}/dns_records"))
    try:
        ssl = _api("GET", f"zones/{zid}/settings/ssl")["result"]["value"]
    except ConsoleError:
        ssl = None
    return {"zone": z, "ssl": ssl, "types": TYPES, "records": sorted([{"id": r["id"], "type": r["type"], "name": r["name"], "content": r["content"],
            "proxied": r.get("proxied"), "proxiable": r.get("proxiable"), "ttl": r.get("ttl"), "priority": r.get("priority"), "comment": r.get("comment"),
            "modified": r.get("modified_on")} for r in recs], key=lambda r: (r["name"].count("."), r["name"], r["type"]))}


def tunnels(q=None):
    acc = _account()
    ts = cache.get("tunnels", lambda: _all(f"accounts/{acc}/cfd_tunnel", {"is_deleted": "false"}))
    out = []
    for t in ts:
        ing = []
        if t.get("remote_config"):
            try:
                cfg = _api("GET", f"accounts/{acc}/cfd_tunnel/{t['id']}/configurations")["result"].get("config") or {}
                ing = [{"hostname": i.get("hostname"), "service": i.get("service"), "path": i.get("path")} for i in cfg.get("ingress") or []]
            except ConsoleError:
                pass
        out.append({"id": t["id"], "name": t["name"], "status": t.get("status"), "created": t.get("created_at"), "remote": t.get("remote_config"),
                    "connections": [{"colo": c.get("colo_name"), "origin_ip": c.get("origin_ip"), "version": c.get("client_version"), "since": c.get("opened_at")}
                                    for c in t.get("connections") or []], "ingress": ing})
    return {"tunnels": out}


def apps(q=None):
    acc = _account()
    a = cache.get("apps", lambda: _all(f"accounts/{acc}/access/apps"))
    return {"apps": [{"id": x["id"], "name": x.get("name"), "domain": x.get("domain"), "type": x.get("type"), "session": x.get("session_duration"),
                      "policies": [p.get("name") for p in x.get("policies") or []], "created": x.get("created_at")} for x in a]}


GET_ROUTES = {"overview": overview, "dns": dns, "tunnels": tunnels, "apps": apps}


def _rec_body(b, zone):
    t = (b.get("type") or "").upper()
    if t not in TYPES:
        raise ConsoleError("Unsupported record type.")
    name = (b.get("name") or "").strip().lower().rstrip(".")
    if not HOST_RE.match(name):
        raise ConsoleError("That name isn't a valid DNS name.")
    if name != "@" and not (name == zone or name.endswith("." + zone)):
        name = f"{name}.{zone}"
    content = (b.get("content") or "").strip()
    if not content:
        raise ConsoleError("Content is required.")
    if t == "A":
        ipaddress.IPv4Address(content)
    if t == "AAAA":
        ipaddress.IPv6Address(content)
    body = {"type": t, "name": zone if name == "@" else name, "content": content, "ttl": int(b.get("ttl") or 1), "comment": (b.get("comment") or "")[:100]}
    if t in ("A", "AAAA", "CNAME"):
        body["proxied"] = bool(b.get("proxied"))
    if t in ("MX", "SRV"):
        body["priority"] = int(b.get("priority") or 10)
    return body


def dns_save(ctx, b):
    zid, = need(b, "zone")
    z = _zone(zid)
    body = _rec_body(b, z["name"])
    if b.get("id"):
        r = _api("PUT", f"zones/{zid}/dns_records/{b['id']}", body)["result"]
        ctx.audit("cloudflare.dns_edit", f"{body['type']} {body['name']}", content=body["content"], proxied=body.get("proxied"))
    else:
        r = _api("POST", f"zones/{zid}/dns_records", body)["result"]
        ctx.audit("cloudflare.dns_add", f"{body['type']} {body['name']}", content=body["content"], proxied=body.get("proxied"))
    cache.clear()
    return {"ok": True, "id": r["id"]}


def dns_delete(ctx, b):
    zid, rid = need(b, "zone", "id")
    _zone(zid)
    rec = next((r for r in dns({"zone": zid})["records"] if r["id"] == rid), None)
    if not rec:
        raise ConsoleError("Unknown record.", 404)
    _api("DELETE", f"zones/{zid}/dns_records/{rid}")
    ctx.audit("cloudflare.dns_delete", f"{rec['type']} {rec['name']}", content=rec["content"])
    cache.clear()
    return {"ok": True}


def _tunnel_cfg(acc, tid):
    return _api("GET", f"accounts/{acc}/cfd_tunnel/{tid}/configurations")["result"].get("config") or {"ingress": [{"service": "http_status:404"}]}


def hostname_add(ctx, b):
    tid, host, service = need(b, "tunnel", "hostname", "service")
    host = host.strip().lower()
    if not HOST_RE.match(host) or "." not in host:
        raise ConsoleError("Enter a full hostname, e.g. app.example.com.")
    if not SERVICE_RE.match(service.strip()):
        raise ConsoleError("Service must look like http://192.168.1.5:8080, https://…, tcp://…, ssh://… or rdp://…")
    zone = next((z for z in _zones() if host == z["name"] or host.endswith("." + z["name"])), None)
    if not zone:
        raise ConsoleError("That hostname isn't in any of your Cloudflare zones.")
    acc = _account()
    cfg = _tunnel_cfg(acc, tid)
    ing = [i for i in cfg.get("ingress") or [] if i.get("hostname") != host]
    rule = {"hostname": host, "service": service.strip(), **({"path": b["path"]} if b.get("path") else {})}
    if b.get("no_tls_verify"):
        rule["originRequest"] = {"noTLSVerify": True}
    catch = [i for i in ing if not i.get("hostname")] or [{"service": "http_status:404"}]
    cfg["ingress"] = [i for i in ing if i.get("hostname")] + [rule] + catch[-1:]
    _api("PUT", f"accounts/{acc}/cfd_tunnel/{tid}/configurations", {"config": cfg})
    # DNS: proxied CNAME to the tunnel (replaces an existing record of the same name only if it already points at a tunnel)
    recs = _all(f"zones/{zone['id']}/dns_records", {"name": host})
    target = f"{tid}.cfargotunnel.com"
    if recs and all(r["content"].endswith(".cfargotunnel.com") for r in recs):
        for r in recs:
            _api("PUT", f"zones/{zone['id']}/dns_records/{r['id']}", {"type": "CNAME", "name": host, "content": target, "proxied": True, "ttl": 1})
    elif not recs:
        _api("POST", f"zones/{zone['id']}/dns_records", {"type": "CNAME", "name": host, "content": target, "proxied": True, "ttl": 1,
                                                       "comment": "Tunnel hostname (NEXUS-GRID dashboard)"})
    else:
        raise ConsoleError(f"{host} already has DNS records that don't point at a tunnel — remove them first in DNS.")
    ctx.audit("cloudflare.tunnel_host_add", host, service=service, tunnel=tid)
    cache.clear()
    return {"ok": True}


def hostname_remove(ctx, b):
    tid, host = need(b, "tunnel", "hostname")
    acc = _account()
    cfg = _tunnel_cfg(acc, tid)
    before = len(cfg.get("ingress") or [])
    cfg["ingress"] = [i for i in cfg.get("ingress") or [] if i.get("hostname") != host]
    if len(cfg["ingress"]) == before:
        raise ConsoleError("That hostname isn't on this tunnel.", 404)
    _api("PUT", f"accounts/{acc}/cfd_tunnel/{tid}/configurations", {"config": cfg})
    if b.get("remove_dns"):
        zone = next((z for z in _zones() if host.endswith(z["name"])), None)
        if zone:
            for r in _all(f"zones/{zone['id']}/dns_records", {"name": host}):
                if r["content"] == f"{tid}.cfargotunnel.com":
                    _api("DELETE", f"zones/{zone['id']}/dns_records/{r['id']}")
    ctx.audit("cloudflare.tunnel_host_remove", host, tunnel=tid)
    cache.clear()
    return {"ok": True}


def app_add(ctx, b):
    name, domain = need(b, "name", "domain")
    emails = [x.strip().lower() for x in re.split(r"[,\s]+", b.get("emails") or "") if x.strip()]
    doms = [x.strip().lower().lstrip("@") for x in re.split(r"[,\s]+", b.get("email_domains") or "") if x.strip()]
    if not emails and not doms:
        raise ConsoleError("Say who may sign in: e-mail addresses and/or e-mail domains.")
    include = [{"email": {"email": e}} for e in emails] + [{"email_domain": {"domain": d}} for d in doms]
    acc = _account()
    r = _api("POST", f"accounts/{acc}/access/apps", {"name": name[:80], "domain": domain.strip().lower(), "type": "self_hosted",
                                                    "session_duration": b.get("session") or "24h", "app_launcher_visible": True,
                                                    "policies": [{"name": "Allow " + ", ".join(emails + doms)[:60], "decision": "allow", "include": include, "precedence": 1}]})
    ctx.audit("cloudflare.access_app_add", domain, name=name, allow=",".join(emails + doms))
    cache.clear()
    return {"ok": True, "id": r["result"]["id"]}


def app_delete(ctx, b):
    aid, = need(b, "id")
    acc = _account()
    a = next((x for x in apps()["apps"] if x["id"] == aid), None)
    if not a:
        raise ConsoleError("Unknown application.", 404)
    _api("DELETE", f"accounts/{acc}/access/apps/{aid}")
    ctx.audit("cloudflare.access_app_delete", a["domain"], name=a["name"])
    cache.clear()
    return {"ok": True}


def refresh(ctx, b):
    cache.clear()
    return {"ok": True}


# ---- zone settings, cache purge and traffic analytics (added for the new dashboard)
SETTINGS = {   # id: (label, kind, help) — kind "onoff" or a list of allowed values
    "development_mode": ("Development mode", "onoff", "Bypass the cache for 3 hours while you change the site"),
    "always_use_https": ("Always use HTTPS", "onoff", "Redirect every http:// request to https://"),
    "automatic_https_rewrites": ("Automatic HTTPS rewrites", "onoff", "Fix mixed-content links on pages"),
    "ssl": ("SSL/TLS mode", ["off", "flexible", "full", "strict"], "How Cloudflare talks to the origin; strict = certificate checked"),
    "min_tls_version": ("Minimum TLS version", ["1.0", "1.1", "1.2", "1.3"], "Oldest TLS version browsers may use"),
    "tls_1_3": ("TLS 1.3", ["on", "off", "zrt"], "Faster, more private TLS"),
    "security_level": ("Security level", ["essentially_off", "low", "medium", "high", "under_attack"], "under_attack = challenge every visitor"),
    "browser_check": ("Browser integrity check", "onoff", "Block requests with suspicious headers"),
    "challenge_ttl": ("Challenge passage", [300, 900, 1800, 2700, 3600, 7200, 10800, 14400, 28800, 57600, 86400], "Seconds a solved challenge lasts"),
    "cache_level": ("Caching level", ["bypass", "basic", "simplified", "aggressive"], "How much of the site Cloudflare caches"),
    "browser_cache_ttl": ("Browser cache TTL", [0, 1800, 3600, 7200, 14400, 28800, 86400, 604800, 2592000], "0 = respect origin headers"),
    "always_online": ("Always Online", "onoff", "Serve cached pages when the origin is down"),
    "brotli": ("Brotli compression", "onoff", "Smaller responses"),
    "http3": ("HTTP/3 (QUIC)", "onoff", "Faster on mobile networks"),
    "0rtt": ("0-RTT resumption", "onoff", "Faster repeat connections"),
    "ipv6": ("IPv6", "onoff", "Answer over IPv6"),
    "websockets": ("WebSockets", "onoff", "Needed by the dashboard, terminal and remote desktop"),
    "opportunistic_encryption": ("Opportunistic encryption", "onoff", ""),
    "email_obfuscation": ("E-mail obfuscation", "onoff", "Hide e-mail addresses from scrapers"),
    "hotlink_protection": ("Hotlink protection", "onoff", "Stop other sites embedding your images"),
    "rocket_loader": ("Rocket Loader", "onoff", "Defers JavaScript — can break apps, keep off for the dashboard"),
}


def settings(q):
    zid = q.get("zone") or _zones()[0]["id"]
    _zone(zid)
    got = {x["id"]: x for x in (_api("GET", f"zones/{zid}/settings").get("result") or [])}
    out = []
    for k, (label, kind, hlp) in SETTINGS.items():
        x = got.get(k)
        if not x:
            continue
        out.append({"id": k, "label": label, "kind": "onoff" if kind == "onoff" else "choice", "choices": None if kind == "onoff" else kind,
                    "value": x.get("value"), "on": x.get("value") == "on", "editable": x.get("editable", True), "help": hlp,
                    "modified": x.get("modified_on"), "time_remaining": x.get("time_remaining"), "zone": zid})
    return {"zone": zid, "settings": out}


def setting_set(ctx, b):
    zid, sid = need(b, "zone", "id")
    _zone(zid)
    if sid not in SETTINGS:
        raise ConsoleError("That setting can't be changed here.")
    kind = SETTINGS[sid][1]
    v = b.get("value")
    if kind == "onoff":
        v = "on" if v in (True, "on", 1, "1", "true") else "off"
    elif v not in kind and str(v) not in [str(x) for x in kind]:
        raise ConsoleError("Pick one of the offered values.")
    elif isinstance(kind[0], int):
        v = int(v)
    _api("PATCH", f"zones/{zid}/settings/{sid}", {"value": v})
    ctx.audit("cloudflare.setting", f"{_zone(zid)['name']}:{sid}", value=v)
    return {"ok": True, "value": v}


def purge(ctx, b):
    zid = need(b, "zone")[0]
    z = _zone(zid)
    files = [u.strip() for u in (b.get("files") or "").replace(",", "\n").splitlines() if u.strip()] if isinstance(b.get("files"), str) else (b.get("files") or [])
    if files:
        if any(not u.startswith(("https://", "http://")) for u in files):
            raise ConsoleError("List full addresses, one per line (https://…).")
        _api("POST", f"zones/{zid}/purge_cache", {"files": files[:30]})
    else:
        _api("POST", f"zones/{zid}/purge_cache", {"purge_everything": True})
    ctx.audit("cloudflare.purge", z["name"], files=len(files) or "everything")
    return {"ok": True}


def analytics(q):
    """Requests, bandwidth, threats and page views per day (GraphQL analytics, last 7 days)."""
    import datetime as dt
    zid = q.get("zone") or _zones()[0]["id"]
    _zone(zid)
    days = max(1, min(int(q.get("days") or 7), 30))
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    gq = {"query": "query($z:String!,$d:Date!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(limit:31,filter:{date_geq:$d},orderBy:[date_ASC]){dimensions{date} sum{requests cachedRequests bytes cachedBytes threats pageViews encryptedRequests countryMap{clientCountryName requests} responseStatusMap{edgeResponseStatus requests}} uniq{uniques}}}}}",
          "variables": {"z": zid, "d": since}}
    e = _cfg()
    req = urllib.request.Request(API + "graphql", method="POST", data=json.dumps(gq).encode(), headers={"Authorization": "Bearer " + e["CF_API_TOKEN"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            j = json.loads(r.read())
    except (urllib.error.URLError, OSError) as er:
        raise ConsoleError(f"Cloudflare analytics unreachable: {er}", 503)
    if j.get("errors"):
        raise ConsoleError("Cloudflare analytics: " + "; ".join(x.get("message", "") for x in j["errors"])[:300] + " (the token needs Zone · Analytics · Read)", 502)
    rows = (((j.get("data") or {}).get("viewer") or {}).get("zones") or [{}])[0].get("httpRequests1dGroups") or []
    countries, status = {}, {}
    days_out = []
    for r in rows:
        sm = r["sum"]
        days_out.append({"date": r["dimensions"]["date"], "requests": sm["requests"], "cached": sm["cachedRequests"], "bytes": sm["bytes"], "cached_bytes": sm["cachedBytes"],
                         "threats": sm["threats"], "page_views": sm["pageViews"], "visitors": (r.get("uniq") or {}).get("uniques")})
        for c in sm.get("countryMap") or []:
            countries[c["clientCountryName"]] = countries.get(c["clientCountryName"], 0) + c["requests"]
        for c in sm.get("responseStatusMap") or []:
            status[str(c["edgeResponseStatus"])] = status.get(str(c["edgeResponseStatus"]), 0) + c["requests"]
    tot = {k: sum(d[k] or 0 for d in days_out) for k in ("requests", "cached", "bytes", "cached_bytes", "threats", "page_views")}
    return {"zone": zid, "days": days_out, "totals": tot, "countries": sorted(countries.items(), key=lambda x: -x[1])[:15], "status": sorted(status.items(), key=lambda x: -x[1])[:12]}


def certificates(q):
    zid = q.get("zone") or _zones()[0]["id"]
    _zone(zid)
    packs = _api("GET", f"zones/{zid}/ssl/certificate_packs", params={"status": "all"}).get("result") or []
    return {"certs": [{"id": p["id"], "type": p.get("type"), "status": p.get("status"), "hosts": p.get("hosts"), "authority": p.get("certificate_authority"),
                       "expires": min([c.get("expires_on") for c in p.get("certificates") or [] if c.get("expires_on")] or [None]),
                       "validity_days": p.get("validity_days")} for p in packs]}


GET_ROUTES.update({"settings": settings, "analytics": analytics, "certificates": certificates})
POST_ROUTES = {"setting": setting_set, "purge": purge, "dns_save": dns_save, "dns_delete": dns_delete, "hostname_add": hostname_add, "hostname_remove": hostname_remove,
               "app_add": app_add, "app_delete": app_delete, "refresh": refresh}
