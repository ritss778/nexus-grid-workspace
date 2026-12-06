# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""IP addresses console — NetBox IPAM (docker on this server, https://home.example.com/ipam/) as the record of every
subnet and address, side by side with what the network actually shows (the IP scanner's sweeps of the office network and the
names the dashboard already knows). Read: subnets with how full they are, every recorded address, addresses seen on the
network but not recorded, recorded addresses nobody has seen for 30 days, the same MAC on several addresses.
Change: record / edit / reserve the next free address / add a subnet / import everything the scanner found;
delete needs full access. Only NetBox is changed — never a device, DHCP or the firewall.
Token: /etc/nexus-grid/credentials/netbox-api.env (NETBOX_URL, NETBOX_TOKEN)."""
import ipaddress, json, time, urllib.error, urllib.parse, urllib.request
from consoles import ConsoleError, Cache, env_file, need

cache = Cache(60)
SCAN = "/var/lib/dash-portal/netscan.json"
CF = [("mac", "MAC address"), ("vendor", "Vendor"), ("last_seen", "Last seen on the network"), ("source", "Recorded from")]


def _cfg():
    e = env_file("netbox-api.env")
    if not e.get("NETBOX_TOKEN"):
        raise ConsoleError("NetBox isn't connected yet.", 503)
    return e.get("NETBOX_URL", "").rstrip("/"), e["NETBOX_TOKEN"]


def _api(method, path, body=None, timeout=30):
    url, tok = _cfg()
    req = urllib.request.Request(url + "/api/" + path.lstrip("/"), data=None if body is None else json.dumps(body).encode(), method=method,
                                 headers={"Authorization": "Token " + tok, "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = r.read()
            return json.loads(out) if out else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode("utf-8", "replace")[:400]
        if e.code in (401, 403):
            raise ConsoleError("NetBox refused the dashboard's token.", 502)
        raise ConsoleError(f"NetBox said {e.code}: {msg}", 400 if e.code < 500 else 502)
    except (urllib.error.URLError, OSError) as e:
        raise ConsoleError(f"NetBox didn't answer ({getattr(e, 'reason', e)}) — it may still be starting.", 503)


def _all(path):
    out, url = [], f"{path}{'&' if '?' in path else '?'}limit=1000"
    while url:
        d = _api("GET", url)
        out += d.get("results", [])
        nxt = d.get("next")
        url = nxt.split("/api/", 1)[1] if nxt else None
    return out


def _scan():
    try:
        return json.load(open(SCAN)).get("hosts", {})
    except (OSError, ValueError):
        return {}


def _ip(a):
    return a.split("/")[0]


def _ipkey(ip):
    try:
        return int(ipaddress.ip_address(ip))
    except ValueError:
        return 0


def _ensure_fields():
    have = {f["name"] for f in _all("extras/custom-fields/")}
    for name, label in CF:
        if name not in have:
            _api("POST", "extras/custom-fields/", {"name": name, "label": label, "type": "text", "object_types": ["ipam.ipaddress"],
                                                   "group_name": "Seen on the network", "ui_visible": "always", "ui_editable": "yes"})


def overview(q=None):
    def load():
        prefixes = _all("ipam/prefixes/?ordering=prefix")
        ips = _all("ipam/ip-addresses/?ordering=address")
        ranges = _all("ipam/ip-ranges/")
        scan, now = _scan(), time.time()
        rec = {_ip(a["address"]): a for a in ips}
        nets = []
        for p in prefixes:
            n = ipaddress.ip_network(p["prefix"])
            used = sum(1 for ip in rec if ipaddress.ip_address(ip) in n)
            seen = sum(1 for ip, h in scan.items() if h.get("up") and ipaddress.ip_address(ip) in n)
            size = max(1, n.num_addresses - (2 if n.version == 4 and n.prefixlen < 31 else 0))
            nets.append({"id": p["id"], "prefix": p["prefix"], "description": p.get("description") or "", "status": (p.get("status") or {}).get("label", ""),
                         "vlan": (p.get("vlan") or {}).get("name", ""), "depth": p.get("_depth", 0), "size": size, "recorded": used, "seen": seen,
                         "pct": round(100 * used / size, 1), "children": p.get("children", 0), "is_pool": p.get("is_pool"), "web": f"/ipam/ipam/prefixes/{p['id']}/"})
        addrs = []
        for a in ips:
            ip = _ip(a["address"])
            h = scan.get(ip) or {}
            cf = a.get("custom_fields") or {}
            last = h.get("last")
            addrs.append({"id": a["id"], "address": a["address"], "ip": ip, "dns": a.get("dns_name") or "", "description": a.get("description") or "",
                          "status": (a.get("status") or {}).get("value", ""), "status_label": (a.get("status") or {}).get("label", ""),
                          "role": (a.get("role") or {}).get("label", ""), "mac": h.get("mac") or cf.get("mac") or "", "vendor": h.get("vendor") or cf.get("vendor") or "",
                          "up": bool(h.get("up")), "last_seen": last, "days_unseen": round((now - last) / 86400) if last else None,
                          "tags": [t["name"] for t in a.get("tags") or []], "web": f"/ipam/ipam/ip-addresses/{a['id']}/"})
        unrec = [{"ip": ip, "mac": h.get("mac", ""), "vendor": h.get("vendor", ""), "dns": h.get("dns", ""), "label": h.get("label", ""),
                  "up": bool(h.get("up")), "first": h.get("first"), "last": h.get("last")} for ip, h in scan.items() if ip not in rec]
        stale = [a for a in addrs if a["status"] == "active" and (a["days_unseen"] is None or a["days_unseen"] > 30)]
        bymac = {}
        for ip, h in scan.items():
            if h.get("mac") and h.get("up"):
                bymac.setdefault(h["mac"], []).append(ip)
        dup = [{"mac": m, "ips": sorted(v, key=_ipkey), "vendor": (scan[v[0]].get("vendor") or "")} for m, v in bymac.items() if len(v) > 1]
        unrec.sort(key=lambda x: _ipkey(x["ip"]))
        return {"prefixes": nets, "addresses": addrs, "unrecorded": unrec, "stale": stale, "dup_mac": dup,
                "ranges": [{"id": r["id"], "range": f"{r['start_address']} – {r['end_address']}", "description": r.get("description") or "", "size": r.get("size")} for r in ranges],
                "counts": {"prefixes": len(nets), "addresses": len(addrs), "unrecorded": len(unrec), "unrecorded_up": sum(1 for u in unrec if u["up"]),
                           "stale": len(stale), "dup_mac": len(dup), "reserved": sum(1 for a in addrs if a["status"] == "reserved"),
                           "fullest": max((n["pct"] for n in nets if n["depth"] > 0 or len(nets) == 1), default=0)},
                "scan_age_h": round((now - max((h.get("last", 0) for h in scan.values()), default=0)) / 3600, 1) if scan else None,
                "web": "/ipam/"}
    return cache.get("ov", load)


def free(q):
    """The next free addresses in a subnet (not recorded in NetBox and not answering on the network)."""
    pid = int(((q or {}).get("id") or [0])[0] if isinstance((q or {}).get("id"), list) else (q or {}).get("id") or 0)
    if not pid:
        raise ConsoleError("Pick a subnet.")
    scan = _scan()
    out = [a for a in (_api("GET", f"ipam/prefixes/{pid}/available-ips/?limit=60") or []) if not (scan.get(_ip(a["address"])) or {}).get("up")]
    return {"free": [_ip(a["address"]) for a in out[:20]]}


GET_ROUTES = {"overview": overview, "free": free}


def _cf_from_scan(ip):
    h = _scan().get(ip) or {}
    return {"mac": h.get("mac") or None, "vendor": h.get("vendor") or None,
            "last_seen": time.strftime("%Y-%m-%d %H:%M", time.localtime(h["last"])) if h.get("last") else None}


def _addr(ip, mask=None):
    try:
        a = ipaddress.ip_address(str(ip).strip().split("/")[0])
    except ValueError:
        raise ConsoleError("That isn't an IP address.")
    if mask is None:   # take the mask of the smallest recorded subnet that holds it
        best = None
        for p in _all("ipam/prefixes/"):
            n = ipaddress.ip_network(p["prefix"])
            if a in n and (best is None or n.prefixlen > best.prefixlen):
                best = n
        mask = best.prefixlen if best else 32
    return f"{a}/{mask}"


STATUSES = ("active", "reserved", "deprecated", "dhcp", "slaac")


def record(ctx, b):
    """{ip, description?, dns?, status?} → a new address in NetBox (MAC/vendor/last seen filled from the scanner)."""
    ip = need(b, "ip")[0]
    st = b.get("status") or "active"
    if st not in STATUSES:
        raise ConsoleError("Bad status.")
    _ensure_fields()
    body = {"address": _addr(ip), "status": st, "description": str(b.get("description") or "")[:200], "dns_name": str(b.get("dns") or "")[:255],
            "custom_fields": {**_cf_from_scan(_ip(str(ip))), "source": f"dashboard ({ctx.actor})"}}
    r = _api("POST", "ipam/ip-addresses/", body)
    ctx.audit("ipam.record", body["address"])
    cache.clear()
    return {"ok": True, "id": r["id"], "message": f"{body['address']} recorded."}


def edit(ctx, b):
    aid = int(need(b, "id")[0])
    ch = {}
    for k, f in (("description", "description"), ("dns", "dns_name")):
        if k in b:
            ch[f] = str(b[k] or "")[:255]
    if b.get("status"):
        if b["status"] not in STATUSES:
            raise ConsoleError("Bad status.")
        ch["status"] = b["status"]
    if not ch:
        raise ConsoleError("Nothing to change.")
    _api("PATCH", f"ipam/ip-addresses/{aid}/", ch)
    ctx.audit("ipam.edit", aid, fields=sorted(ch))
    cache.clear()
    return {"ok": True}


def reserve(ctx, b):
    """Reserve the next free address in a subnet for something new (a printer, a camera, a server)."""
    pid, what = int(need(b, "id")[0]), str(need(b, "description")[0])[:200]
    scan = _scan()
    cand = [a for a in (_api("GET", f"ipam/prefixes/{pid}/available-ips/?limit=60") or []) if not (scan.get(_ip(a["address"])) or {}).get("up")]
    if not cand:
        raise ConsoleError("No free address left in that subnet.")
    _ensure_fields()
    _api("POST", "ipam/ip-addresses/", {"address": cand[0]["address"], "status": "reserved", "description": what, "custom_fields": {"source": f"reserved by {ctx.actor}"}})
    ctx.audit("ipam.reserve", cand[0]["address"], what=what)
    cache.clear()
    return {"ok": True, "message": f"Reserved {_ip(cand[0]['address'])} for {what}. Set it as a static IP / DHCP reservation on the device or firewall yourself."}


def add_prefix(ctx, b):
    pfx, desc = str(need(b, "prefix")[0]).strip(), str(b.get("description") or "")[:200]
    try:
        n = ipaddress.ip_network(pfx, strict=True)
    except ValueError:
        raise ConsoleError("Write the subnet like 192.168.4.0/24.")
    _api("POST", "ipam/prefixes/", {"prefix": str(n), "description": desc, "status": "active", "is_pool": bool(b.get("pool"))})
    ctx.audit("ipam.add_prefix", str(n))
    cache.clear()
    return {"ok": True}


def import_scan(ctx, b):
    """Record every address the scanner has seen that isn't in NetBox yet (status active, tagged 'discovered')."""
    _ensure_fields()
    tags = {t["slug"]: t for t in _all("extras/tags/")}
    if "discovered" not in tags:
        _api("POST", "extras/tags/", {"name": "discovered", "slug": "discovered", "color": "64d2ff", "description": "Found by the dashboard's IP scanner"})
    have = {_ip(a["address"]) for a in _all("ipam/ip-addresses/")}
    only = set(b.get("ips") or [])
    pf = [ipaddress.ip_network(p["prefix"]) for p in _all("ipam/prefixes/")]

    def mask(ip):
        a = ipaddress.ip_address(ip)
        hits = [n.prefixlen for n in pf if a in n]
        return max(hits) if hits else 32
    rows = []
    for ip, h in _scan().items():
        if ip in have or (only and ip not in only):
            continue
        rows.append({"address": f"{ip}/{mask(ip)}", "status": "active", "description": (h.get("label") or "")[:200], "dns_name": (h.get("dns") or "")[:255],
                     "tags": [{"slug": "discovered"}], "custom_fields": {**_cf_from_scan(ip), "source": "IP scanner"}})
    for i in range(0, len(rows), 100):
        _api("POST", "ipam/ip-addresses/", rows[i:i + 100], timeout=120)
    ctx.audit("ipam.import_scan", f"{len(rows)} addresses")
    cache.clear()
    return {"ok": True, "message": f"Recorded {len(rows)} address(es) from the scanner." if rows else "Nothing new to record."}


def delete(ctx, b):
    aid = int(need(b, "id")[0])
    _api("DELETE", f"ipam/ip-addresses/{aid}/")
    ctx.audit("ipam.delete", aid)
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"record": record, "edit": edit, "reserve": reserve, "add_prefix": add_prefix, "import_scan": import_scan, "delete": delete,
               "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
