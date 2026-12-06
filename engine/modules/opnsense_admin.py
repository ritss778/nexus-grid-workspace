# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Firewall console (OPNsense API, key + secret in /etc/nexus-grid/credentials/opnsense-api.env: OPN_URL, OPN_KEY, OPN_SECRET).

Read:   status, firewall rules, port forwards (NAT), aliases, DHCP leases and reservations, gateways, interfaces, the live firewall log.
Change: switch a rule / port forward on or off, add / remove an address in an alias (a block-list), reserve / free a DHCP address,
        save a copy of the firewall configuration.
Every rule change is applied with OPNsense's own safety net: a savepoint is taken first and the firewall rolls the change back by itself after
60 s unless this console confirms the firewall (and the dashboard) are still reachable. Nothing here edits or deletes a rule's definition,
and no change is made without being written to the audit log."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import base64, ipaddress, json, os, re, ssl, time, urllib.error, urllib.request
from consoles import ConsoleError, Cache, env_file, need

cache = Cache(20)
_CTX = ssl.create_default_context()
_CTX.check_hostname = False
_CTX.verify_mode = ssl.CERT_NONE                    # the firewall's own certificate; this is the LAN address
BACKUP_DIR = os.path.join((os.environ.get("STATE_DIRECTORY") or "/var/lib/dash-portal").split(":")[0], "firewall-config-backups")      # inside the engine's own writable state folder
BLOCK_ALIAS = "GA_Blocklist"
MAC_RE = re.compile(r"^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$")
NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,63}$")


def _cfg():
    e = env_file("opnsense-api.env")
    if not (e.get("OPN_KEY") and e.get("OPN_SECRET")):
        raise ConsoleError("The firewall is not connected yet. Run  python3 /home/ga-firewall-connect.py  in a terminal and paste the API key and secret.", 503)
    return e


def _call(method, path, body=None, timeout=20, raw=False):
    e = _cfg()
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(e["OPN_URL"].rstrip("/") + path, data=data, method=method, headers={
        "Authorization": "Basic " + base64.b64encode((e["OPN_KEY"] + ":" + e["OPN_SECRET"]).encode()).decode(),
        "Accept": "application/json", **({"Content-Type": "application/json"} if data is not None else {})})
    try:
        with urllib.request.urlopen(req, context=_CTX, timeout=timeout) as r:
            txt = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as ex:
        code = ex.code
        why = {401: "The firewall rejected the API key (401). Run  python3 /home/ga-firewall-connect.py  again with a new key.",
               403: "The firewall key is valid but not allowed to do this (403). Give its user the missing privilege in OPNsense (System > Access > Users).",
               404: "This firewall version does not offer that function (404)."}.get(code, f"The firewall answered {code}.")
        raise ConsoleError(why, 503 if code in (401, 403) else 404 if code == 404 else 502)
    except (urllib.error.URLError, TimeoutError, OSError) as ex:
        raise ConsoleError(f"The firewall is not reachable ({getattr(ex, 'reason', ex)}).", 503)
    if raw:
        return txt
    try:
        return json.loads(txt) if txt.strip() else {}
    except ValueError:
        raise ConsoleError("The firewall sent an answer this console does not understand.", 502)


def _try(method, path, body=None):
    """Like _call, but a missing function (404) or missing permission (403) gives None instead of an error."""
    try:
        return _call(method, path, body)
    except ConsoleError as ex:
        if ex.code in (404, 403):
            return None
        raise


def _rows(path, extra=None):
    d = _try("POST", path, {"current": 1, "rowCount": -1, "searchPhrase": "", **(extra or {})})
    return None if d is None else (d.get("rows") or [])


def _b(v):
    return str(v) in ("1", "true", "True")


# ------------------------------------------------------------------ overview
def overview(q=None):
    def build():
        fw = _call("GET", "/api/core/firmware/status")
        res = _try("GET", "/api/diagnostics/system/system_resources") or {}
        info = _try("GET", "/api/diagnostics/system/system_information") or {}
        tm = _try("GET", "/api/diagnostics/system/system_time") or {}
        gws = (_try("GET", "/api/routes/gateway/status") or {}).get("items") or []
        rules = _rows("/api/firewall/filter/search_rule") or _rows("/api/firewall/filter/searchRule") or []
        nat = _rows("/api/firewall/d_nat/search_rule") or []
        aliases = _rows("/api/firewall/alias/search_item") or _rows("/api/firewall/alias/searchItem") or []
        st = _try("GET", "/api/diagnostics/firewall/pf_states") or {}
        up = [g for g in gws if str(g.get("status", "")).lower() in ("online", "none", "")]
        prod = fw.get("product") if isinstance(fw.get("product"), dict) else {}
        ver = prod.get("product_version") or fw.get("product_version") or ""
        return {"version": ver, "name": info.get("name") or "", "uptime": tm.get("uptime", ""), "loadavg": tm.get("loadavg", ""),
                "needs_reboot": str(fw.get("needs_reboot", "0")) == "1", "updates": int(fw.get("updates", 0) or 0) if str(fw.get("updates", "")).isdigit() else len(fw.get("upgrade_packages", []) or []),
                "gateways": [{"name": g.get("name"), "address": g.get("address"), "status": g.get("status_translated") or g.get("status"), "delay": g.get("delay"), "loss": g.get("loss")} for g in gws],
                "counts": {"gateways": len(gws), "gateways_up": len(up), "rules": len(rules), "rules_on": sum(1 for r in rules if _shape_rule(r, "rule")["on"]),
                           "nat": len(nat), "nat_on": sum(1 for r in nat if _shape_rule(r, "nat")["on"]), "aliases": len(aliases),
                           "states": int(st.get("current", 0) or 0) if isinstance(st, dict) else 0},
                "memory": res.get("memory", {}), "dhcp": _dhcp_kind()}
    return cache.get("overview", build)


# ------------------------------------------------------------------ rules and port forwards
def _shape_rule(r, kind):
    on = _b(r.get("enabled")) if "enabled" in r else not _b(r.get("disabled"))
    src = r.get("source_net") or r.get("source.address") or r.get("source.network") or r.get("source") or "any"
    dst = r.get("destination_net") or r.get("destination.address") or r.get("destination.network") or r.get("destination") or "any"
    return {"id": r.get("uuid"), "kind": kind, "on": on, "action": (r.get("action") or "pass").lower(),
            "description": r.get("description") or r.get("descr") or "", "interface": r.get("%interface") or r.get("interface") or "",
            "protocol": r.get("%protocol") or r.get("protocol") or "any", "source": src, "source_port": r.get("source_port") or r.get("source.port") or "",
            "destination": dst, "destination_port": r.get("destination_port") or r.get("destination.port") or "",
            "target": r.get("target") or "", "target_port": r.get("local-port") or "",
            "direction": r.get("direction") or "", "sequence": r.get("sequence"), "log": _b(r.get("log"))}


def rules(q=None):
    rows = _rows("/api/firewall/filter/search_rule")
    if rows is None:
        rows = _rows("/api/firewall/filter/searchRule")
    if rows is None:
        raise ConsoleError("This firewall version does not list rules through the API.", 404)
    return {"rules": [_shape_rule(r, "rule") for r in rows]}


def nat(q=None):
    rows = _rows("/api/firewall/d_nat/search_rule")
    return {"available": rows is not None, "rules": [_shape_rule(r, "nat") for r in (rows or [])]}


def _verify():
    """After a change: the firewall must still answer, and so must the dashboard server's own LAN path to it."""
    for _ in range(4):
        try:
            _call("GET", "/api/core/firmware/status", timeout=6)
            return True
        except ConsoleError:
            time.sleep(2)
    return False


def _safe_apply(kind):
    """Apply pending changes with an automatic roll-back that is only cancelled once the firewall still answers."""
    sp = _try("POST", "/api/firewall/filter/savepoint")
    rev = (sp or {}).get("revision")
    if not rev:
        raise ConsoleError("The firewall did not give a savepoint, so the change was not applied (no safe roll-back available).", 502)
    _call("POST", f"/api/firewall/filter/apply/{rev}")
    time.sleep(3)
    if _verify():
        _try("POST", f"/api/firewall/filter/cancel_rollback/{rev}") or _try("POST", f"/api/firewall/filter/cancelRollback/{rev}")
        return True
    return False


def rule_toggle(ctx, b):
    uuid, = need(b, "id")
    kind = "nat" if b.get("kind") == "nat" else "rule"
    on = bool(b.get("on"))
    if not re.match(r"^[0-9a-fA-F-]{20,40}$", str(uuid)):
        raise ConsoleError("Unknown rule.")
    items = (nat() if kind == "nat" else rules())["rules"]
    cur = next((r for r in items if r["id"] == uuid), None)
    if not cur:
        raise ConsoleError("Unknown rule.", 404)
    base = "/api/firewall/d_nat" if kind == "nat" else "/api/firewall/filter"
    res = _try("POST", f"{base}/toggle_rule/{uuid}/{1 if on else 0}") or _try("POST", f"{base}/toggleRule/{uuid}/{1 if on else 0}")
    if res is None:
        raise ConsoleError("The firewall would not switch this rule.", 502)
    ok = _safe_apply(kind)
    ctx.audit("firewall.rule_on" if on else "firewall.rule_off", cur["description"] or uuid, kind=kind, applied=ok)
    cache.clear()
    if not ok:
        raise ConsoleError("The firewall stopped answering after the change, so it will undo the change by itself within a minute. Nothing was kept.", 502)
    return {"ok": True, "message": f"{'Enabled' if on else 'Disabled'}: {cur['description'] or uuid}. Applied and confirmed."}


# ------------------------------------------------------------------ aliases (block-lists)
def aliases(q=None):
    rows = _rows("/api/firewall/alias/search_item")
    if rows is None:
        rows = _rows("/api/firewall/alias/searchItem")
    out = []
    for r in rows or []:
        content = [c.strip() for c in re.split(r"[,\n]", r.get("content") or "") if c.strip()]
        out.append({"id": r.get("uuid"), "name": r.get("name"), "type": r.get("type"), "description": r.get("description") or "", "on": _b(r.get("enabled")),
                    "entries": content, "count": len(content), "editable": r.get("type") in ("host", "network"), "blocklist": r.get("name") == BLOCK_ALIAS})
    return {"aliases": out, "blocklist": BLOCK_ALIAS}


def _alias_get(uuid):
    d = _try("GET", f"/api/firewall/alias/get_item/{uuid}") or _try("GET", f"/api/firewall/alias/getItem/{uuid}")
    a = (d or {}).get("alias")
    if not a:
        raise ConsoleError("Unknown alias.", 404)
    content = a.get("content") or {}
    entries = [k for k, v in content.items() if isinstance(v, dict) and _b(v.get("selected"))] if isinstance(content, dict) else [x for x in str(content).split("\n") if x]
    typ = next((k for k, v in (a.get("type") or {}).items() if isinstance(v, dict) and _b(v.get("selected"))), "")
    return a, typ, entries


def _alias_set(uuid, a, typ, entries):
    body = {"alias": {"enabled": "1" if _b(a.get("enabled")) else "0", "name": a.get("name"), "type": typ, "content": "\n".join(entries),
                      "description": a.get("description") or "", "proto": "", "counters": "1" if _b(a.get("counters")) else "0", "updatefreq": "", "categories": ""}}
    r = _try("POST", f"/api/firewall/alias/set_item/{uuid}", body) or _try("POST", f"/api/firewall/alias/setItem/{uuid}", body)
    if not r or r.get("result") == "failed":
        raise ConsoleError("The firewall refused the alias change: " + json.dumps((r or {}).get("validations", ""))[:200], 502)
    rec = _try("POST", "/api/firewall/alias/reconfigure")
    if rec is None or rec.get("status") not in ("ok", None, "OK"):
        raise ConsoleError("The alias was saved but could not be applied.", 502)


def _addr(v):
    v = (v or "").strip()
    try:
        return str(ipaddress.ip_network(v, strict=False)) if "/" in v else str(ipaddress.ip_address(v))
    except ValueError:
        raise ConsoleError(f"“{v}” is not a valid IP address or network.")


def _never_block():
    """Addresses the office depends on, from the installation's settings: never put them on a block list."""
    import socket, subprocess
    from urllib.parse import urlparse
    hosts = [urlparse(_NS.get("firewall", "OPN_URL")).hostname, _NS.get("directory", "LDAP_HOST"), _NS.get("hypervisor", "PVE_HOST"),
             urlparse(_NS.get("storage", "TRUENAS_URL")).hostname] + list(_NS.data.get("never_block") or [])
    out = set(subprocess.run(["hostname", "-I"], capture_output=True, text=True).stdout.split())
    for h in filter(None, hosts):
        try:
            out.add(socket.gethostbyname(h))
        except OSError:
            pass
    return sorted(a for a in out if ":" not in a)


def _guard_never_block(entry):
    n = ipaddress.ip_network(entry, strict=False)
    for safe in _never_block():                                  # firewall, directory, this server, NAS, hypervisor
        if ipaddress.ip_address(safe) in n:
            raise ConsoleError(f"{entry} contains {safe}, a server the office depends on. Not added.")


def alias_add(ctx, b):
    uuid, addr = need(b, "id", "address")
    a, typ, entries = _alias_get(uuid)
    if typ not in ("host", "network"):
        raise ConsoleError("Only address lists (host / network aliases) can be edited here.")
    addr = _addr(addr)
    if a.get("name") == BLOCK_ALIAS or b.get("guard", True):
        _guard_never_block(addr)
    if addr in entries:
        return {"ok": True, "message": "Already in the list."}
    _alias_set(uuid, a, typ, entries + [addr])
    ctx.audit("firewall.alias_add", a.get("name"), address=addr)
    cache.clear()
    return {"ok": True, "message": f"Added {addr} to {a.get('name')}."}


def alias_remove(ctx, b):
    uuid, addr = need(b, "id", "address")
    a, typ, entries = _alias_get(uuid)
    if typ not in ("host", "network"):
        raise ConsoleError("Only address lists (host / network aliases) can be edited here.")
    if addr not in entries:
        raise ConsoleError("That address is not in the list.", 404)
    _alias_set(uuid, a, typ, [e for e in entries if e != addr])
    ctx.audit("firewall.alias_remove", a.get("name"), address=addr)
    cache.clear()
    return {"ok": True, "message": f"Removed {addr} from {a.get('name')}."}


def block_ip(ctx, b):
    """Add an address to the dashboard's block-list alias, creating the (empty) alias on first use."""
    addr, = need(b, "address")
    addr = _addr(addr); _guard_never_block(addr)
    al = [x for x in aliases()["aliases"] if x["name"] == BLOCK_ALIAS]
    if not al:
        r = _try("POST", "/api/firewall/alias/add_item", {"alias": {"enabled": "1", "name": BLOCK_ALIAS, "type": "host", "content": addr, "description": "Blocked from the dashboard (Firewall console)", "counters": "0"}}) \
            or _try("POST", "/api/firewall/alias/addItem", {"alias": {"enabled": "1", "name": BLOCK_ALIAS, "type": "host", "content": addr, "description": "Blocked from the dashboard (Firewall console)", "counters": "0"}})
        if not r or r.get("result") == "failed":
            raise ConsoleError("The firewall would not create the block-list alias.", 502)
        _try("POST", "/api/firewall/alias/reconfigure")
        ctx.audit("firewall.block", addr, created_alias=True); cache.clear()
        return {"ok": True, "message": f"Created the block-list and added {addr}. It only blocks traffic once a block rule uses it (use “Create the blocking rule”)."}
    alias_add(ctx, {"id": al[0]["id"], "address": addr})
    ctx.audit("firewall.block", addr)
    return {"ok": True, "message": f"Added {addr} to the block-list."}


def blocklist_rule(ctx, b):
    """Create ONE floating block rule for the block-list alias (incoming, quick) — disabled until switched on by hand."""
    have = [r for r in rules()["rules"] if r["source"] == BLOCK_ALIAS]
    if have:
        return {"ok": True, "message": "A rule for the block-list already exists."}
    body = {"rule": {"enabled": "0", "sequence": "1", "action": "block", "quick": "1", "interface": "wan", "direction": "in", "ipprotocol": "inet", "protocol": "any",
                     "source_net": BLOCK_ALIAS, "destination_net": "any", "log": "1", "description": "Block-list from the dashboard (Firewall console) - switch on in the dashboard"}}
    r = _try("POST", "/api/firewall/filter/add_rule", body) or _try("POST", "/api/firewall/filter/addRule", body)
    if not r or r.get("result") == "failed":
        raise ConsoleError("The firewall would not create the rule: " + json.dumps((r or {}).get("validations", ""))[:200], 502)
    ok = _safe_apply("rule")
    ctx.audit("firewall.blocklist_rule", BLOCK_ALIAS, applied=ok); cache.clear()
    return {"ok": True, "message": "Created the block rule on the WAN side, switched OFF. Switch it on in the Rules list when you are ready."}


# ------------------------------------------------------------------ DHCP
def _dhcp_kind():
    """Which DHCP service is actually switched on (Kea or dnsmasq)."""
    def cached():
        k = _try("GET", "/api/kea/dhcpv4/get")
        if k and _b((((k.get("dhcpv4") or {}).get("general") or {}).get("enabled"))):
            return "kea"
        d = _try("GET", "/api/dnsmasq/settings/get")
        if d and _b((d.get("dnsmasq") or {}).get("enable")):
            return "dnsmasq"
        return ""
    return cache.get("dhcpkind", cached)


def dhcp(q=None):
    kind = _dhcp_kind()
    leases, res = [], []
    if kind == "kea":
        for r in _rows("/api/kea/leases4/search") or []:
            leases.append({"ip": r.get("address"), "mac": r.get("hwaddr"), "host": r.get("hostname") or "", "ends": r.get("expire") or ""})
        for r in _rows("/api/kea/dhcpv4/search_reservation") or []:
            res.append({"id": r.get("uuid"), "ip": r.get("ip_address"), "mac": r.get("hw_address"), "host": r.get("hostname") or "", "description": r.get("description") or "", "subnet": r.get("subnet") or ""})
    elif kind == "dnsmasq":
        for r in _rows("/api/dnsmasq/leases/search") or []:
            leases.append({"ip": r.get("address"), "mac": r.get("hwaddr"), "host": r.get("hostname") or "", "ends": r.get("expire") or ""})
        for r in _rows("/api/dnsmasq/settings/search_host") or []:
            res.append({"id": r.get("uuid"), "ip": r.get("ip"), "mac": r.get("hwaddr"), "host": r.get("host") or "", "description": r.get("descr") or "", "subnet": ""})
    reserved_macs = {str(x["mac"]).lower() for x in res}
    items = [{**r, "kind": "reservation", "id": r["id"]} for r in res] + [{**l, "kind": "lease", "id": "lease:" + str(l["ip"]), "reserved": str(l["mac"]).lower() in reserved_macs} for l in leases]
    return {"service": kind, "available": bool(kind), "items": items, "counts": {"leases": len(leases), "reservations": len(res)}}


def dhcp_reserve(ctx, b):
    ip, mac = need(b, "ip", "mac")
    ip = str(ipaddress.ip_address(ip.strip())); mac = mac.strip().lower().replace("-", ":")
    if not MAC_RE.match(mac):
        raise ConsoleError("That is not a valid MAC address (like aa:bb:cc:dd:ee:ff).")
    host = (b.get("host") or "").strip()
    if host and not NAME_RE.match(host):
        raise ConsoleError("The name may only use letters, digits, dash, dot and underscore.")
    kind = _dhcp_kind()
    cur = dhcp()["items"]
    for r in cur:
        if r["kind"] == "reservation" and (r["ip"] == ip or str(r["mac"]).lower() == mac):
            raise ConsoleError(f"{'That address' if r['ip'] == ip else 'That device'} already has a reservation ({r['ip']} / {r['mac']}).", 409)
    descr = (b.get("description") or "")[:120]
    if kind == "kea":
        subs = _rows("/api/kea/dhcpv4/search_subnet") or []
        sub = next((s for s in subs if "/" in str(s.get("subnet", "")) and ipaddress.ip_address(ip) in ipaddress.ip_network(s["subnet"], strict=False)), None)
        if not sub:
            raise ConsoleError("No DHCP subnet on the firewall contains that address.")
        r = _try("POST", "/api/kea/dhcpv4/add_reservation", {"reservation": {"subnet": sub["uuid"], "ip_address": ip, "hw_address": mac, "hostname": host, "description": descr}})
        svc = "/api/kea/service/reconfigure"
    elif kind == "dnsmasq":
        r = _try("POST", "/api/dnsmasq/settings/add_host", {"host": {"host": host, "ip": ip, "hwaddr": mac, "descr": descr, "local": "0", "ignore": "0"}})
        svc = "/api/dnsmasq/service/reconfigure"
    else:
        raise ConsoleError("This firewall does not have a DHCP service this console can change (Kea or dnsmasq).", 404)
    if not r or r.get("result") == "failed":
        raise ConsoleError("The firewall refused the reservation: " + json.dumps((r or {}).get("validations", ""))[:200], 502)
    _try("POST", svc)
    ctx.audit("firewall.dhcp_reserve", f"{ip} {mac}", host=host); cache.clear()
    return {"ok": True, "message": f"Reserved {ip} for {mac}{' (' + host + ')' if host else ''}."}


def dhcp_free(ctx, b):
    rid, = need(b, "id")
    kind = _dhcp_kind()
    cur = next((r for r in dhcp()["items"] if r["kind"] == "reservation" and r["id"] == rid), None)
    if not cur:
        raise ConsoleError("Unknown reservation.", 404)
    if kind == "kea":
        r = _try("POST", f"/api/kea/dhcpv4/del_reservation/{rid}"); svc = "/api/kea/service/reconfigure"
    else:
        r = _try("POST", f"/api/dnsmasq/settings/del_host/{rid}"); svc = "/api/dnsmasq/service/reconfigure"
    if not r or r.get("result") not in ("deleted", "ok"):
        raise ConsoleError("The firewall would not remove the reservation.", 502)
    _try("POST", svc)
    ctx.audit("firewall.dhcp_free", f"{cur['ip']} {cur['mac']}"); cache.clear()
    return {"ok": True, "message": f"Reservation {cur['ip']} removed."}


# ------------------------------------------------------------------ log, backup
def log(q=None):
    rows = _try("GET", "/api/diagnostics/firewall/log?limit=200") or []
    if isinstance(rows, dict):
        rows = rows.get("rows") or []
    out = []
    for r in rows[:200]:
        out.append({"id": f"{r.get('__timestamp__', '')}{r.get('rulenr', '')}{r.get('src', '')}{r.get('dst', '')}{len(out)}", "time": r.get("__timestamp__") or "",
                    "action": r.get("action") or "", "interface": r.get("interface") or r.get("interface_name") or "", "src": r.get("src") or "", "srcport": r.get("srcport") or "",
                    "dst": r.get("dst") or "", "dstport": r.get("dstport") or "", "proto": r.get("protoname") or r.get("proto") or "", "label": r.get("label") or ""})
    return {"entries": out}


def backup_config(ctx, b):
    """Save a copy on the dashboard server AND hand the file back so the browser downloads it. The file holds secrets: superadmin action, audited."""
    xml = _call("GET", "/api/core/backup/download/this", raw=True)
    if "<opnsense" not in xml[:400000]:
        raise ConsoleError("The firewall did not return its configuration.", 502)
    name = "opnsense-config-" + time.strftime("%Y%m%d-%H%M%S") + ".xml"
    saved = ""
    try:
        os.makedirs(BACKUP_DIR, mode=0o700, exist_ok=True)
        path = os.path.join(BACKUP_DIR, name)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(xml)
        for old in sorted(os.listdir(BACKUP_DIR))[:-30]:                      # keep the newest 30 copies on the server
            os.remove(os.path.join(BACKUP_DIR, old))
        saved = " A copy is also kept on the dashboard server."
    except OSError:
        saved = ""                                                            # the download still works
    ctx.audit("firewall.backup", name, bytes=len(xml))
    return {"ok": True, "message": f"Configuration downloaded ({len(xml) // 1024} KB). It contains passwords and keys - keep the file private.{saved}",
            "download": {"name": name, "mime": "application/xml", "b64": base64.b64encode(xml.encode("utf-8")).decode()}}


def refresh(ctx, b):
    cache.clear()
    return {"ok": True}



# ================================================================== v2: interfaces, hardware, services, system
_SECRET = re.compile(r"(priv|psk|secret|passw|^crt|^prv|^csr|payload|authorizedkeys|apikey|otp|token|^pass)", re.I)


def _clean(x):
    """Remove anything that looks like a key, password or certificate body before it leaves this module."""
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items() if not _SECRET.search(str(k)) or str(k) in ("pubkey", "keepalive", "key_type")}
    if isinstance(x, list):
        return [_clean(v) for v in x]
    return x


def _all(path, meth="POST", extra=None):
    d = _try(meth, path, {"current": 1, "rowCount": -1, "searchPhrase": "", **(extra or {})} if meth == "POST" else None)
    return _clean((d or {}).get("rows") or []) if isinstance(d, dict) else []


def _mb(n):
    try:
        return round(float(n) / 1048576)
    except (TypeError, ValueError):
        return 0


def _iso(ts):
    try:
        return time.strftime("%Y-%m-%d", time.localtime(int(float(ts))))
    except (TypeError, ValueError):
        return ""


def _stats():
    st = (_try("GET", "/api/diagnostics/interface/get_interface_statistics") or {}).get("statistics") or {}
    return {v.get("name"): v for v in st.values() if isinstance(v, dict)}


def interfaces(q=None):
    def build():
        info = (_try("GET", "/api/interfaces/overview/interfaces_info") or {}).get("rows") or []
        st = _stats()
        out = []
        for r in info:
            dev = r.get("device") or ""
            s = st.get(dev, {})
            kind = ("Physical port" if r.get("is_physical") else "VLAN" if r.get("vlan_tag") else "Bridge" if dev.startswith("bridge") else "WAN link (PPPoE)" if r.get("link_type") == "pppoe" or dev.startswith("ppp")
                    else "Loopback" if dev.startswith("lo") else "VPN (WireGuard)" if dev.startswith("wg") else "Tunnel / system" if dev.startswith(("enc", "pflog", "pfsync", "gif", "gre", "tun", "tap", "ovpn")) else "Virtual")
            out.append({"id": dev, "device": dev, "name": r.get("description") if r.get("description") != "Unassigned Interface" else "", "role": r.get("identifier") or "", "kind": kind,
                        "status": r.get("status") or "", "up": r.get("status") in ("up", "associated", "active"), "mac": r.get("macaddr") if r.get("macaddr") != "00:00:00:00:00:00" else "",
                        "mac_hw": r.get("macaddr_hw") or "", "mtu": r.get("mtu"), "media": r.get("media") or "", "vlan": r.get("vlan_tag") or "", "assigned": bool(r.get("identifier")),
                        "ipv4": [x.get("ipaddr") if isinstance(x, dict) else x for x in (r.get("ipv4") or r.get("addr4") or [])] if isinstance(r.get("ipv4") or r.get("addr4"), list) else [str(r.get("addr4") or "")],
                        "ipv6": [x.get("ipaddr") if isinstance(x, dict) else x for x in (r.get("ipv6") or [])] if isinstance(r.get("ipv6"), list) else [],
                        "gateways": r.get("gateways") or [], "flags": r.get("flags") or [], "capabilities": r.get("capabilities") or [], "supported_media": (r.get("supported_media") or [])[:8],
                        "rx_bytes": s.get("received-bytes"), "tx_bytes": s.get("sent-bytes"), "rx_packets": s.get("received-packets"), "tx_packets": s.get("sent-packets"),
                        "rx_errors": s.get("received-errors"), "tx_errors": s.get("send-errors"), "drops": s.get("dropped-packets"), "collisions": s.get("collisions")})
        return {"interfaces": out}
    return cache.get("interfaces", build)


def virtual(q=None):
    out = []
    for kind, path in (("VLAN", "/api/interfaces/vlan_settings/search_item"), ("Bridge", "/api/interfaces/bridge_settings/search_item"), ("LAGG", "/api/interfaces/lagg_settings/search_item"),
                       ("Virtual IP", "/api/interfaces/vip_settings/search_item"), ("GRE", "/api/interfaces/gre_settings/search_item"), ("VXLAN", "/api/interfaces/vxlan_settings/search_item"),
                       ("Loopback", "/api/interfaces/loopback_settings/search_item")):
        for r in _all(path):
            out.append({"id": r.get("uuid"), "kind": kind, "name": r.get("vlanif") or r.get("bridgeif") or r.get("laggif") or r.get("descr") or r.get("subnet") or kind,
                        "detail": r.get("%members") or r.get("%if") or r.get("members") or r.get("subnet") or "", "extra": r.get("proto") or (("tag " + str(r.get("tag"))) if r.get("tag") else ""), "description": r.get("descr") or ""})
    return {"items": out}


def hardware(q=None):
    def build():
        items = []
        cpu = (_try("GET", "/api/diagnostics/cpu_usage/get_c_p_u_type") or [""])
        si = _try("GET", "/api/diagnostics/system/system_information") or {}
        res = ((_try("GET", "/api/diagnostics/system/system_resources") or {}).get("memory")) or {}
        sw = (_try("GET", "/api/diagnostics/system/system_swap") or {}).get("swap") or []
        disks = (_try("GET", "/api/diagnostics/system/system_disk") or {}).get("devices") or []
        temps = _try("GET", "/api/diagnostics/system/system_temperature") or []
        tm = _try("GET", "/api/diagnostics/system/system_time") or {}
        mb = ((_try("GET", "/api/diagnostics/system/system_mbuf") or {}).get("mbuf-statistics")) or {}
        items.append({"id": "cpu", "group": "Processor", "title": cpu[0] if cpu else "CPU", "subtitle": "Processor", "value": "", "pct": None})
        tot, used = _mb(res.get("total")), _mb(res.get("used"))
        items.append({"id": "mem", "group": "Memory", "title": f"Memory: {used} of {tot} MB in use", "subtitle": res.get("arc_txt") or "", "value": f"{round(100 * used / tot) if tot else 0}%", "pct": round(100 * used / tot) if tot else None})
        for i, sx in enumerate(sw):
            t = _mb(float(sx.get("total") or 0) * 1024); u = _mb(float(sx.get("used") or 0) * 1024)
            items.append({"id": f"swap{i}", "group": "Memory", "title": f"Swap {sx.get('device')}", "subtitle": f"{u} of {t} MB used", "value": "", "pct": round(100 * u / t) if t else 0})
        for i, d in enumerate(disks):
            if not d.get("total_bytes"):
                continue
            items.append({"id": f"disk{i}", "group": "Storage", "title": d.get("device"), "subtitle": f"{d.get('type')} · mounted on {d.get('mountpoint')} · {d.get('used')} of {d.get('total')} used", "value": f"{d.get('used_pct')}%", "pct": d.get("used_pct")})
        for i, t in enumerate(temps):
            try:
                v = float(t.get("temperature"))
            except (TypeError, ValueError):
                continue
            items.append({"id": f"temp{i}", "group": "Temperature", "title": f"{t.get('type_translated') or t.get('type')} sensor {t.get('device_seq')}", "subtitle": t.get("device"), "value": f"{v:.0f} °C", "pct": min(100, round(v)), "hot": v >= 75})
        for n in (_try("GET", "/api/interfaces/overview/interfaces_info") or {}).get("rows") or []:
            if n.get("is_physical"):
                items.append({"id": "nic-" + n.get("device", ""), "group": "Network cards", "title": f"{n.get('device')} {('· ' + n['description']) if n.get('description') and n['description'] != 'Unassigned Interface' else '(unused)'}",
                              "subtitle": f"{n.get('media') or 'no link'} · MAC {n.get('macaddr_hw') or n.get('macaddr')}", "value": n.get("status") or "", "pct": None})
        for v in si.get("versions") or []:
            items.append({"id": "sw-" + v, "group": "Software", "title": v, "subtitle": "", "value": "", "pct": None})
        for k, label in (("boottime", "Started"), ("uptime", "Running for"), ("datetime", "Firewall clock"), ("config", "Configuration last changed"), ("loadavg", "Load average")):
            if tm.get(k):
                items.append({"id": "t-" + k, "group": "Software", "title": label, "subtitle": tm.get(k), "value": "", "pct": None})
        if mb:
            items.append({"id": "mbuf", "group": "Memory", "title": "Network buffers (mbufs)", "subtitle": f"{mb.get('mbuf-current', '')} in use of {mb.get('mbuf-total', '')}", "value": "", "pct": None})
        return {"items": items}
    return cache.get("hardware", build)


def routes_(q=None):
    out = []
    for r in _try("GET", "/api/diagnostics/interface/get_routes") or []:
        out.append({"id": r.get("id"), "kind": "Route", "destination": r.get("destination"), "gateway": r.get("gateway"), "iface": r.get("intf_description") or r.get("netif"), "proto": r.get("proto"),
                    "flags": r.get("flags"), "mtu": r.get("mtu")})
    gw = {g.get("name"): g for g in ((_try("GET", "/api/routes/gateway/status") or {}).get("items") or [])}
    for g in _all("/api/routing/settings/search_gateway"):
        s = gw.get(g.get("name"), {})
        out.append({"id": "gw-" + str(g.get("name")), "kind": "Gateway", "destination": g.get("name"), "gateway": g.get("gateway"), "iface": g.get("interface_descr") or g.get("if"), "proto": g.get("ipprotocol"),
                    "flags": "default" if g.get("defaultgw") else "", "mtu": "", "status": s.get("status_translated") or s.get("status") or g.get("status") or "", "delay": s.get("delay"), "loss": s.get("loss")})
    for r in _all("/api/routes/routes/search_route"):
        out.append({"id": r.get("uuid"), "kind": "Static route", "destination": r.get("network"), "gateway": r.get("gateway"), "iface": "", "proto": "", "flags": "", "mtu": "", "description": r.get("descr")})
    return {"items": out}


def arp(q=None):
    rows = _all("/api/diagnostics/interface/search_arp") + [dict(r, ndp=True) for r in _all("/api/diagnostics/interface/search_ndp")]
    return {"items": [{"id": (r.get("ip") or "") + (r.get("mac") or ""), "ip": r.get("ip"), "mac": r.get("mac"), "vendor": r.get("manufacturer") or "", "host": r.get("hostname") or "", "iface": r.get("intf_description") or r.get("intf"),
                       "type": "IPv6 neighbour" if r.get("ndp") else (r.get("type") or ""), "expires": r.get("expires"), "permanent": bool(r.get("permanent"))} for r in rows]}


def dns(q=None):
    out = []
    for r in _all("/api/unbound/settings/search_host_override"):
        out.append({"id": r.get("uuid"), "kind": "Host override", "name": f"{r.get('hostname')}.{r.get('domain')}".strip("."), "target": r.get("server") or r.get("mx") or r.get("txtdata") or "", "type": r.get("rr"), "on": r.get("enabled") == "1", "description": r.get("description") or ""})
    for r in _all("/api/unbound/settings/search_host_alias"):
        out.append({"id": r.get("uuid"), "kind": "Host alias", "name": f"{r.get('hostname')}.{r.get('domain')}".strip("."), "target": r.get("host") or "", "type": "alias", "on": r.get("enabled") == "1", "description": r.get("description") or ""})
    for r in _all("/api/unbound/settings/search_forward"):
        out.append({"id": r.get("uuid"), "kind": "Forward", "name": r.get("domain") or "(everything)", "target": f"{r.get('server')}:{r.get('port') or 53}", "type": "forward", "on": r.get("enabled") == "1", "description": r.get("description") or ""})
    for r in _all("/api/unbound/settings/search_acl"):
        out.append({"id": r.get("uuid"), "kind": "Access list", "name": r.get("name"), "target": r.get("networks") or "", "type": r.get("action"), "on": r.get("enabled") == "1", "description": r.get("description") or ""})
    stats = (_try("GET", "/api/unbound/diagnostics/stats") or {}).get("data") or {}
    return {"items": out, "stats": {k: stats.get(k) for k in ("total.num.queries", "total.num.cachehits", "total.num.cachemiss", "total.num.recursivereplies") if k in stats} if isinstance(stats, dict) else {}}


def natout(q=None):
    out = []
    for kind, path in (("Outbound NAT", "/api/firewall/source_nat/search_rule"), ("1:1 NAT", "/api/firewall/one_to_one/search_rule"), ("NPTv6", "/api/firewall/npt/search_rule")):
        for r in _all(path):
            out.append({"id": r.get("uuid"), "kind": kind, "on": (r.get("enabled") != "0") if "enabled" in r else r.get("disabled") != "1", "interface": r.get("%interface") or r.get("interface") or "", "source": r.get("source_net") or r.get("source") or "any",
                        "destination": r.get("destination_net") or r.get("destination") or "any", "target": r.get("target") or r.get("external") or "", "description": r.get("description") or r.get("descr") or "", "automatic": bool(r.get("is_automatic"))})
    return {"items": out}


def groups_(q=None):
    return {"items": [{"id": r.get("uuid"), "name": r.get("ifname"), "members": r.get("members") or "", "description": r.get("descr") or ""} for r in _all("/api/firewall/group/search_item")]}


def states(q=None):
    d = _try("POST", "/api/diagnostics/firewall/query_states", {"current": 1, "rowCount": 400, "searchPhrase": (q or {}).get("q", "")}) or {}
    out = []
    for i, r in enumerate(d.get("rows") or []):
        out.append({"id": f"{i}-{r.get('src_addr')}-{r.get('dst_addr')}-{r.get('src_port')}", "proto": r.get("proto"), "src": r.get("src_addr"), "sport": r.get("src_port"), "dst": r.get("dst_addr"), "dport": r.get("dst_port"),
                    "iface": r.get("iface"), "direction": r.get("direction"), "state": r.get("state"), "age": r.get("age"), "expires": r.get("expires"), "rule": (r.get("descr") or "")[:90],
                    "nat": f"{r.get('nat_addr')}:{r.get('nat_port')}" if r.get("nat_addr") else "", "in_bytes": r.get("bytes_in") or r.get("in_bytes"), "out_bytes": r.get("bytes_out") or r.get("out_bytes")})
    return {"items": out, "total": d.get("total", len(out))}


def vpn(q=None):
    out = []
    show = {r.get("ifname"): r for r in _all("/api/wireguard/service/show")}
    for r in _all("/api/wireguard/server/search_server"):
        s = show.get(r.get("name"), {})
        out.append({"id": r.get("uuid"), "kind": "WireGuard server", "name": r.get("name"), "detail": f"{r.get('tunneladdress')} · port {r.get('port')}", "on": r.get("enabled") == "1", "state": s.get("status") or "", "peers": len([x for x in str(r.get("peers") or "").split(",") if x])})
    for r in _all("/api/wireguard/client/search_client"):
        out.append({"id": r.get("uuid"), "kind": "WireGuard peer", "name": r.get("name"), "detail": f"{r.get('tunneladdress')} · server {r.get('%servers') or ''}", "on": r.get("enabled") == "1", "state": "", "peers": 0})
    for r in _all("/api/ipsec/connections/search_connection"):
        out.append({"id": r.get("uuid"), "kind": "IPsec connection", "name": r.get("description") or r.get("name") or "", "detail": r.get("remote_addrs") or "", "on": r.get("enabled") == "1", "state": "", "peers": 0})
    for r in _all("/api/openvpn/instances/search"):
        out.append({"id": r.get("uuid"), "kind": "OpenVPN instance", "name": r.get("description") or "", "detail": f"{r.get('role')} · port {r.get('port')}", "on": r.get("enabled") == "1", "state": "", "peers": 0})
    return {"items": out}


def services(q=None):
    rows = _all("/api/core/service/search", "GET") or _all("/api/core/service/search")
    return {"items": [{"id": r.get("id") or r.get("name"), "name": r.get("name"), "description": r.get("description") or "", "running": bool(r.get("running")), "locked": bool(r.get("locked")), "control": r.get("name") in SERVICE_OK} for r in rows]}


def firmware(q=None):
    def build():
        info = _try("GET", "/api/core/firmware/info") or {}
        st = _try("GET", "/api/core/firmware/status") or {}
        prod = st.get("product") if isinstance(st.get("product"), dict) else {}
        plugins = [p for p in (info.get("plugin") or []) if str(p.get("installed")) == "1"]
        pk = info.get("package") or []
        items = [{"id": "p-" + p.get("name", ""), "kind": "Plugin", "name": p.get("name"), "version": p.get("version"), "description": p.get("comment") or "", "size": p.get("flatsize") or ""} for p in plugins]
        return {"version": info.get("product_version") or prod.get("product_version") or "", "series": prod.get("product_series") or prod.get("CORE_ABI") or "", "arch": prod.get("CORE_ARCH") or "",
                "status": st.get("status") or "", "message": st.get("status_msg") or "", "packages": len(pk), "plugins_available": len(info.get("plugin") or []), "items": items,
                "needs_reboot": str(st.get("needs_reboot", "0")) == "1", "upgrade": int(st.get("updates") or 0) if str(st.get("updates", "0")).isdigit() else 0}
    return cache.get("firmware", build)


def certs(q=None):
    out, now = [], time.time()
    for kind, path in (("Certificate", "/api/trust/cert/search"), ("Authority", "/api/trust/ca/search")):
        for r in _all(path):
            try:
                to = float(r.get("valid_to") or 0)
            except ValueError:
                to = 0
            out.append({"id": r.get("uuid"), "kind": kind, "name": r.get("descr") or r.get("commonname"), "cn": r.get("commonname") or "", "from": _iso(r.get("valid_from")), "to": _iso(to), "days": round((to - now) / 86400) if to else None,
                        "in_use": r.get("in_use") == "1", "purpose": r.get("rfc3280_purpose") or "", "issuer": (r.get("name") or "")[:100]})
    return {"items": out}


def users(q=None):
    out = []
    for r in _all("/api/auth/user/search"):
        out.append({"id": r.get("uuid"), "kind": "User", "name": r.get("name"), "detail": r.get("scope") or "", "on": r.get("disabled") != "1", "extra": r.get("expires") or ""})
    for r in _all("/api/auth/group/search"):
        out.append({"id": r.get("uuid"), "kind": "Group", "name": r.get("name"), "detail": r.get("%priv") or r.get("priv") or "", "on": True, "extra": ("members: " + str(r.get("%member") or "")).strip()})
    return {"items": out}


def backups(q=None):
    out = []
    for r in (_try("GET", "/api/core/backup/backups/this") or {}).get("items") or []:
        out.append({"id": r.get("id"), "kind": "Firewall history", "time": r.get("time_iso"), "description": r.get("description") or "", "user": r.get("username") or "", "size": r.get("filesize")})
    try:
        for f in sorted(os.listdir(BACKUP_DIR), reverse=True):
            out.append({"id": "local-" + f, "kind": "Saved by the dashboard", "time": f.replace("config-", "").replace(".xml", ""), "description": "Full configuration copy on the dashboard server", "user": "dashboard", "size": os.path.getsize(os.path.join(BACKUP_DIR, f))})
    except OSError:
        pass
    return {"items": out}


LOGS = ("system", "resolver", "dhcpd", "gateways", "configd", "firewall", "ppps", "ntpd", "routing", "wireguard", "dnsmasq", "audit", "portalauth", "suricata")


def logs_(q=None):
    name = (q or {}).get("name", "system")
    if name not in LOGS:
        raise ConsoleError("Unknown log.")
    d = _try("POST", f"/api/diagnostics/log/core/{name}", {"current": 1, "rowCount": 200, "searchPhrase": (q or {}).get("q", "")}) or {}
    return {"items": [{"id": f"{r.get('rnum', i)}-{r.get('timestamp', '')}", "time": (r.get("timestamp") or "").replace("T", " "), "process": r.get("process_name") or "", "severity": r.get("severity") or "", "line": (r.get("line") or "").strip()}
                      for i, r in enumerate(d.get("rows") or [])], "name": name}


def traffic(q=None):
    ifs = (_try("GET", "/api/diagnostics/traffic/interface") or {}).get("interfaces") or {}
    out = []
    for key, meta in ifs.items():
        if not re.match(r"^[a-z0-9_]+$", key):
            continue
        t = _try("GET", f"/api/diagnostics/traffic/top/{key}") or {}
        for rec in ((t.get(key) or {}).get("records") or [])[:25]:
            out.append({"id": f"{key}-{rec.get('address')}", "iface": f"{key} ({(meta or {}).get('device', '')})", "address": rec.get("address"), "rate_in": rec.get("rate_bits_in"), "rate_out": rec.get("rate_bits_out"),
                        "rate": rec.get("rate_bits"), "total_in": rec.get("cumulative_bytes_in"), "total_out": rec.get("cumulative_bytes_out"), "tags": rec.get("tags") or [],
                        "peers": [d.get("address") for d in (rec.get("details") or [])[:3]]})
    return {"items": out}


def tunables(q=None):
    return {"items": [{"id": r.get("uuid"), "name": r.get("tunable"), "value": r.get("value"), "default": r.get("default_value"), "description": r.get("descr") or "", "changed": r.get("value") != r.get("default_value")} for r in _all("/api/core/tunables/search_item")]}


def ntp(q=None):
    d = _try("GET", "/api/ntpd/service/status") or {}
    return {"items": [{"id": r.get("server"), "server": r.get("server"), "stratum": r.get("stratum"), "reach": r.get("reach"), "delay": r.get("delay"), "offset": r.get("offset"), "jitter": r.get("jitter"), "status": r.get("status") or ""} for r in d.get("rows") or []]}


SERVICE_OK = {"unbound", "dnsmasq", "ntpd", "crowdsec", "caddy", "cloudflared", "monit", "syslog-ng", "dpinger", "wireguard", "openssh"}


def service_action(ctx, b):
    name, do = need(b, "name", "do")
    if do not in ("start", "stop", "restart"):
        raise ConsoleError("Unknown action.")
    if name not in SERVICE_OK:
        raise ConsoleError("This service is not one the dashboard will control (to avoid cutting the firewall off).", 403)
    if name in ("cloudflared", "caddy", "openssh") and do == "stop":
        raise ConsoleError("Stopping this service would cut off remote access. Use restart.", 403)
    r = _try("POST", f"/api/core/service/{do}/{name}")
    if r is None or r.get("result") not in ("ok", None) and r.get("response") not in ("OK", None):
        raise ConsoleError(f"The firewall would not {do} {name}.", 502)
    ctx.audit("firewall.service_" + do, name); cache.clear()
    return {"ok": True, "message": f"{do.capitalize()} sent to {name}."}


def firmware_check(ctx, b):
    r = _try("POST", "/api/core/firmware/check")
    ctx.audit("firewall.firmware_check", "check for updates"); cache.clear()
    return {"ok": True, "message": "Asked the firewall to check for updates. Reload in a minute."} if r else {"ok": False}


def overview2(q=None):
    """The v1 overview plus hardware and interface totals for the extra tiles."""
    o = dict(overview(q))
    try:
        ifs = interfaces()["interfaces"]
        o["ifaces"] = {"total": len(ifs), "up": sum(1 for i in ifs if i["up"]), "physical": sum(1 for i in ifs if i["kind"] == "Physical port"), "physical_up": sum(1 for i in ifs if i["kind"] == "Physical port" and i["up"])}
        hw = hardware()["items"]
        o["cpu"] = next((x["title"] for x in hw if x["id"] == "cpu"), "")
        o["mem_pct"] = next((x["pct"] for x in hw if x["id"] == "mem"), None)
        temps = [float(x["value"].split()[0]) for x in hw if x["group"] == "Temperature"]
        o["temp_max"] = max(temps) if temps else None
        o["disk_pct"] = next((x["pct"] for x in hw if x["group"] == "Storage"), None)
        fw = firmware(); o["firmware"] = {"version": fw["version"], "plugins": len(fw["items"]), "upgrade": fw["upgrade"]}
        ce = certs()["items"]; o["certs_soon"] = sum(1 for c in ce if c["days"] is not None and c["days"] < 30)
        sv = services()["items"]; o["services"] = {"total": len(sv), "running": sum(1 for s in sv if s["running"])}
    except ConsoleError:
        pass
    return o


GET_ROUTES = {"overview": overview2, "rules": rules, "nat": nat, "aliases": aliases, "dhcp": dhcp, "log": log, "interfaces": interfaces, "virtual": virtual, "hardware": hardware, "routes": routes_, "arp": arp, "dns": dns, "natout": natout,
              "groups": groups_, "states": states, "vpn": vpn, "services": services, "firmware": firmware, "certs": certs, "users": users, "backups": backups, "logs": logs_, "traffic": traffic, "tunables": tunables, "ntp": ntp}
POST_ROUTES = {"rule_toggle": rule_toggle, "alias_add": alias_add, "alias_remove": alias_remove, "block_ip": block_ip, "blocklist_rule": blocklist_rule,
               "dhcp_reserve": dhcp_reserve, "dhcp_free": dhcp_free, "backup": backup_config, "refresh": refresh,
               "service_action": service_action, "firmware_check": firmware_check}
