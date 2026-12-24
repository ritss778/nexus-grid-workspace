"""Infrastructure map — one read-only JSON describing the whole estate for the Infrastructure tab: internet → firewall → switching →
Proxmox host → every container/VM, plus services, storage and LAN devices, with live status and metrics from Prometheus.
Nothing sensitive: no passwords, no secrets. Guests listed in settings.json "hidden_guests" are left out.

Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import logging, math, threading, time

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session as DB

from . import authz, config
from nexus_settings import S
from .auth import current
from .db import get_db

log = logging.getLogger("nexus.infra")
router = APIRouter(prefix="/api")
_http = httpx.Client(timeout=15)
_cache = {"t": 0, "d": None}
HIDE = set(S.data.get("hidden_guests", []))        # VM ids or names never shown

GROUPS = [
    {"key": "edge", "name": "Internet & edge", "color": "#ff9f0a", "icon": "globe", "desc": "ISP links, firewall and VPN"},
    {"key": "network", "name": "Network", "color": "#64d2ff", "icon": "network", "desc": "Switches, access points and links"},
    {"key": "compute", "name": "Compute", "color": "#bf5af2", "icon": "server", "desc": "Proxmox host and storage"},
    {"key": "identity", "name": "Identity & security", "color": "#ff453a", "icon": "shield", "desc": "Active Directory, SSO, passwords, VPN"},
    {"key": "business", "name": "Business apps", "color": "#30d158", "icon": "briefcase", "desc": "ERP, documents, tickets, assets"},
    {"key": "endpoint", "name": "Endpoint management", "color": "#5e5ce6", "icon": "laptop", "desc": "MDM, remote management, patching"},
    {"key": "platform", "name": "Platform & monitoring", "color": "#0a84ff", "icon": "chart", "desc": "This dashboard, metrics, automation, status"},
    {"key": "tools", "name": "Tools & lab", "color": "#ffd60a", "icon": "wrench", "desc": "Utilities and test machines"},
    {"key": "cloudflare", "name": "Cloudflare", "color": "#f6821f", "icon": "cloud", "desc": "Public DNS, the tunnel and Zero Trust Access in front of every public site"},
    {"key": "devices", "name": "Office devices", "color": "#ff6a88", "icon": "printer", "desc": "Printers, phones, cameras"},
]
# vmid -> (group, what it does, link, windows?, domain): optional descriptions from settings.json "guests"
CAT = {str(k): (v.get("group", "tools"), v.get("desc", ""), v.get("link"), int(bool(v.get("windows"))), v.get("domain", "n/a"))
       for k, v in (S.data.get("guests") or {}).items()}
# service name (probe) -> vmid it lives on ("host" = the hypervisor): optional, settings.json "service_hosts"
SVC_HOST = dict(S.data.get("service_hosts") or {})
KIND_GROUP = {"network": "network", "wifi": "network", "printer": "devices", "phone": "devices", "cctv": "devices", "storage": "compute", "server": "compute", "other": "devices", "internet": "edge"}


def _q(expr):
    try:
        r = _http.get(config.PROMETHEUS + "/api/v1/query", params={"query": expr}).json()
        return r["data"]["result"] if r.get("status") == "success" else []
    except Exception as ex:
        log.debug("infra q %s: %s", expr, ex)
        return []


def _f(r):
    try:
        v = float(r["value"][1])
        return v if math.isfinite(v) else None
    except Exception:
        return None



# ---------------------------------------------------------------- Cloudflare (read from the console engine; cached a minute)
CF_TARGET = dict(S.data.get("cloudflare_targets") or {})      # public host prefix -> node id, optional
BY_DESIGN = {}
_cf = {"t": 0.0, "d": None}
_cf_lock = threading.Lock()


def _cf_fetch():
    from .devices import _eng, _pool
    try:
        ov, tn, ap = (f.result() for f in [_pool.submit(_eng, "cloudflare", r) for r in ("overview", "tunnels", "apps")])
        zone = (ov.get("zones") or [{}])[0]
        try:
            dn, st = (f.result() for f in [_pool.submit(_eng, "cloudflare", r, {"zone": zone.get("id")}) for r in ("dns", "settings")])
        except Exception:
            dn, st = {}, {}
        _cf["d"] = {"zone": zone, "tunnel": (tn.get("tunnels") or [{}])[0], "apps": ap.get("apps") or [], "dns": dn,
                    "settings": {x["id"]: x for x in st.get("settings", [])}, "counts": ov.get("counts") or {}}
    except Exception as ex:
        log.warning("cloudflare for the map: %s", ex)
    _cf["t"] = time.time()


def _cloudflare():
    """Cloudflare state for the map. Only the very first call waits; after that the last copy is served at once and
    refreshed in the background when it is over a minute old (the five API calls take ~3 s even in parallel pairs)."""
    if _cf["d"] is None:
        with _cf_lock:
            if _cf["d"] is None:
                _cf_fetch()
    elif time.time() - _cf["t"] > 60 and _cf_lock.acquire(blocking=False):
        def run():
            try:
                _cf_fetch()
            finally:
                _cf_lock.release()
        threading.Thread(target=run, daemon=True, name="cf-refresh").start()
    return _cf["d"]


def _add_cloudflare(nodes, edges, fw):
    cf = _cloudflare()
    if not cf:
        return None
    zone, tun, apps, st = cf["zone"], cf["tunnel"], cf["apps"], cf["settings"]
    healthy = tun.get("status") == "healthy"
    conns = tun.get("connections") or []
    colos = sorted({c.get("colo", "") for c in conns if c.get("colo")})
    allow = [a for a in apps if not any("bypass" in (p or "").lower() for p in a.get("policies", []))]
    bypass = [a for a in apps if any("bypass" in (p or "").lower() for p in a.get("policies", []))]
    hostapps = {}
    for a in apps:
        dom = (a.get("domain") or "").split("/")[0]
        if dom:
            hostapps.setdefault(dom, {"main": None, "bypass": [], "guarded": []})
            if "/" in (a.get("domain") or ""):
                (hostapps[dom]["bypass"] if any("bypass" in (p or "").lower() for p in a.get("policies", [])) else hostapps[dom]["guarded"]).append(a["domain"].split("/", 1)[1])
            else:
                hostapps[dom]["main"] = a
    recs = (cf.get("dns") or {}).get("records") or []
    proxied = sum(1 for r in recs if r.get("proxied"))
    val = lambda k: (st.get(k) or {}).get("value", "—")
    nodes.append({"id": "cf:edge", "label": "Cloudflare", "kind": "cloud", "group": "cloudflare", "status": "up" if zone.get("status") == "active" else "down",
                  "desc": f"{zone.get('name', '')} · {zone.get('plan', '')}", "ip": "", "metrics": {}, "link": "https://dash.cloudflare.com/",
                  "meta": {"Zone": zone.get("name", ""), "Plan": zone.get("plan", ""), "Status": zone.get("status", ""), "Name servers": ", ".join(zone.get("ns") or []), "SSL mode": cf["dns"].get("ssl", "—") if cf.get("dns") else "—",
                           "Always HTTPS": val("always_use_https"), "Minimum TLS": str(val("min_tls_version")) + ("  — raise to 1.2" if str(val("min_tls_version")) in ("1.0", "1.1") else ""), "DNS records": f"{len(recs)} ({proxied} proxied)" if recs else "—"}})
    nodes.append({"id": "cf:tunnel", "label": "Tunnel · " + str(tun.get("name", "")), "kind": "tunnel", "group": "cloudflare", "status": "up" if healthy else "down",
                  "desc": f"{len(conns)} connections · {', '.join(colos)}", "ip": "", "metrics": {},
                  "meta": {"Status": tun.get("status", "—"), "Connections": f"{len(conns)} to {', '.join(colos)}", "Connector version": (conns[0].get("version") if conns else "—"), "Runs on": "OPNsense firewall (cloudflared)",
                           "Public hostnames": str(len([i for i in tun.get("ingress", []) if i.get("hostname")])), "Created": str(tun.get("created", ""))[:10]}})
    nodes.append({"id": "cf:access", "label": "Zero Trust Access", "kind": "access", "group": "cloudflare", "status": "up",
                  "desc": f"{len(allow)} sign-in rules · {len(bypass)} machine-API exceptions", "ip": "", "metrics": {}, "link": "https://one.dash.cloudflare.com/",
                  "meta": {"Applications": str(len(apps)), "Sign-in rules (allow)": str(len(allow)), "Machine-API exceptions (bypass)": str(len(bypass)), "Session length": (apps[0].get("session") if apps else "—"),
                           "Note": "Bypassed paths are protected by the app's own login and by the hardening proxy (see Security checks)."}})
    edges += [{"a": "cf:edge", "b": "cf:tunnel", "kind": "cf"}, {"a": "cf:edge", "b": "cf:access", "kind": "cf"}]
    if fw:
        edges.append({"a": "cf:tunnel", "b": fw, "kind": "cf"})
    sites = 0
    for ing in tun.get("ingress", []):
        h = ing.get("hostname")
        if not h:
            continue
        sites += 1
        ha = hostapps.get(h, {"main": None, "bypass": [], "guarded": []})
        design = BY_DESIGN.get(h.split(".")[0])
        who = ", ".join((ha["main"] or {}).get("policies", [])) or (("only " + ", ".join("/" + g for g in ha["guarded"]) + " (admin area)") if ha["guarded"] else "no Access rule")
        nid = "cf:h:" + h
        nodes.append({"id": nid, "label": h, "kind": "site", "group": "cloudflare", "status": "up" if healthy else "down", "desc": (design if (design and not ha["main"]) else "Protected" if ha["main"] else "NOT behind Access") + (f" · {len(ha['bypass'])} exceptions" if ha["bypass"] else ""),
                      "ip": "", "metrics": {}, "link": "https://" + h + "/",
                      "meta": {"Sent to": ing.get("service", ""), "Access rule": who, "Machine-API exceptions": ", ".join("/" + b for b in ha["bypass"]) or "none", **({"Why open": design} if design and not ha["main"] else {})}})
        edges.append({"a": "cf:tunnel", "b": nid, "kind": "cf-site"})
        tgt = CF_TARGET.get(h.split(".")[0])
        if tgt:
            edges.append({"a": nid, "b": tgt, "kind": "cf-site"})
    return {"zone": zone.get("name"), "tunnel": tun.get("status"), "connections": len(conns), "colos": colos, "apps": len(apps), "allow": len(allow), "bypass": len(bypass), "sites": sites,
            "ssl": (cf.get("dns") or {}).get("ssl"), "dns_records": len(recs), "proxied": proxied}


def _wifi() -> dict:
    """{address: access point} straight from the Wi-Fi controller, so names and addresses are always the current ones."""
    from types import SimpleNamespace
    from .lockout import _eng
    try:
        d = _eng("GET", "wifi", "overview", SimpleNamespace(username="system"))
        n = {}
        for c in d.get("clients") or []:
            n[c.get("ap")] = n.get(c.get("ap"), 0) + 1
        return {a["ip"]: {**{k: a.get(k) for k in ("name", "model", "firmware", "uptime", "cpu", "mem", "status")}, "n": n.get(a["name"], 0)} for a in d.get("devices") or [] if a.get("type") == "ap" and a.get("ip")}
    except Exception as ex:
        log.debug("wifi for the map: %s", ex)
        return {}


def _build():
    guests = {}
    for r in _q("pve_guest_info"):
        m = r["metric"]
        if m.get("vmid") in HIDE or m.get("name") in HIDE:
            continue
        guests[m["vmid"]] = {"vmid": m["vmid"], "name": m.get("name"), "type": m.get("type"), "tags": [t for t in (m.get("tags") or "").split(";") if t and t != "community-script"], "node": m.get("node")}

    def by_id(expr):
        out = {}
        for r in _q(expr):
            out[r["metric"].get("vmid", "")] = _f(r)
        return out
    up, cpu, mu, ms, du, ds, upt = (by_id(x) for x in ('pve_up{type=~"lxc|qemu"}', 'pve_cpu_usage_ratio{type=~"lxc|qemu"}', 'pve_memory_usage_bytes{type=~"lxc|qemu"}',
        'pve_memory_size_bytes{type=~"lxc|qemu"}', 'pve_disk_usage_bytes{type=~"lxc|qemu"}', 'pve_disk_size_bytes{type=~"lxc|qemu"}', 'pve_uptime_seconds{type=~"lxc|qemu"}'))
    nodes, edges = [], []
    node_info = (_q("pve_node_info") or [{"metric": {}}])[0]["metric"]
    host_id = "host"
    nz = lambda e: next((_f(x) for x in _q(e)), None)
    cpuh = nz('pve_cpu_usage_ratio{type="node"}') or nz('avg(1 - rate(node_cpu_seconds_total{mode="idle",job="node"}[5m]))')
    mh_u, mh_s = nz('pve_memory_usage_bytes{type="node"}'), nz('pve_memory_size_bytes{type="node"}')
    nodes.append({"id": host_id, "label": node_info.get("node", "hypervisor"), "kind": "host", "group": "compute", "status": "up", "desc": "Proxmox VE host — runs every VM and container",
                  "ip": S.get("hypervisor", "PVE_HOST"), "meta": {"CPU": node_info.get("cpu_model", ""), "Version": node_info.get("version", "")}, "metrics": {"cpu": cpuh, "mem": (mh_u / mh_s if mh_u and mh_s else None)}, "link": (f"https://{S.get('hypervisor', 'PVE_HOST')}:8006/" if S.get("hypervisor", "PVE_HOST") else None)})
    for vmid, g in sorted(guests.items(), key=lambda kv: int(kv[0])):
        grp, desc, link, win, dom = CAT.get(vmid, ("tools", "", None, 0, "n/a"))
        isup = up.get(vmid)
        nodes.append({"id": "g" + vmid, "label": g["name"], "vmid": vmid, "kind": "vm" if g["type"] == "qemu" else "ct", "group": grp, "status": "up" if isup == 1 else "down" if isup == 0 else "unknown",
                      "desc": desc, "tags": g["tags"], "domain": dom, "windows": bool(win), "link": link,
                      "metrics": {"cpu": cpu.get(vmid), "mem": (mu.get(vmid) / ms.get(vmid) if mu.get(vmid) and ms.get(vmid) else None), "disk": (du.get(vmid) / ds.get(vmid) if du.get(vmid) and ds.get(vmid) else None), "uptime": upt.get(vmid)},
                      "meta": {"Type": "Virtual machine" if g["type"] == "qemu" else "Container", "ID": vmid}})
        edges.append({"a": host_id, "b": "g" + vmid, "kind": "runs"})
        dc = S.data.get("directory_guest")          # vmid of the domain controller, when it runs on the hypervisor
        if dc and dom in ("joined", "pending"):
            edges.append({"a": f"g{dc}", "b": "g" + vmid, "kind": "auth" if dom == "joined" else "auth-pending"})
    # probes: devices + internet + services. Everything not answering says since when.
    aps = _wifi()
    seen = {(r["metric"].get("device") or r["metric"].get("service") or ""): _f(r) for r in _q("max_over_time((timestamp(probe_success) and probe_success == 1)[7d:5m])")}
    ids = {n["id"] for n in nodes}
    for r in _q("probe_success"):
        m, ok = r["metric"], _f(r)
        if m.get("device"):
            kind, name = m.get("kind", "other"), m["device"]
            nid = "d:" + name
            if name in set(S.data.get("hide_devices", [])):
                continue                                           # already shown as host / guest
            ip = (m.get("instance") or "").split(":")[0]
            ap = aps.get(ip)
            if kind == "wifi":
                kind, name = "network", (ap or {}).get("name") or name.removeprefix("Wi-Fi ")
            # a printer that is switched off is no fault: "off", not "down"
            st = "up" if ok == 1 else "off" if kind == "printer" else "down"
            nodes.append({"id": nid, "label": name, "kind": "ap" if ap or nid.startswith("d:Wi-Fi") else "net" if kind == "network" else kind, "group": KIND_GROUP.get(kind, "devices"), "status": st, "last_seen": seen.get(m["device"]),
                          "desc": ("Wi-Fi access point" + (f" · {ap['n']} connected" if ap else "")) if nid.startswith("d:Wi-Fi") else {"network": "Network device", "printer": "Printer", "phone": "Phone system", "cctv": "CCTV recorder", "storage": "Storage", "internet": "Internet check", "other": "Device"}.get(kind, "Device"),
                          "ip": ip, "metrics": {"cpu": ap["cpu"] / 100, "mem": ap["mem"] / 100} if ap and ap.get("cpu") is not None and ap.get("mem") is not None else {}, "meta": {"Model": ap["model"], "Firmware": ap["firmware"], "Running for": ap["uptime"], "Connected devices": str(ap["n"])} if ap else {}})
            if name == "Core web switch":
                sw = {k: nz(f"max(omada_switch_{k})") for k in ("cpu_ratio", "memory_ratio")}
                nodes[-1]["metrics"] = {"cpu": sw["cpu_ratio"], "mem": sw["memory_ratio"]}
                ports, watts = nz("sum(omada_switch_port_up)"), nz("sum(omada_switch_port_poe_watts)")
                nodes[-1]["meta"] = {k: v for k, v in {"Ports in use": f"{ports:.0f}" if ports is not None else "", "Power to devices": f"{watts:.0f} W" if watts is not None else ""}.items() if v}
            ids.add(nid)
        elif m.get("service"):
            nid = "s:" + m["service"]
            h = SVC_HOST.get(m["service"])
            hg = "compute" if h == "host" else (CAT.get(h, ("platform",))[0] if h else "platform")
            nodes.append({"id": nid, "label": m["service"], "kind": "svc", "group": hg, "status": "up" if ok == 1 else "down", "last_seen": seen.get(m["service"]), "desc": "Monitored service (" + m.get("job", "").replace("probe_", "") + " check)",
                          "ip": "", "metrics": {}, "meta": {}})
            ids.add(nid)
            edges.append({"a": host_id if h == "host" else ("g" + h if h else host_id), "b": nid, "kind": "serves"})
    byl = {n["label"]: n["id"] for n in nodes}
    fw, core = byl.get("OPNsense firewall"), byl.get("Core web switch")
    wan = [n["id"] for n in nodes if n["group"] == "edge"]
    isp = byl.get("ISP next hop (PPPoE)")
    for w in wan:
        if w != isp and isp:
            edges.append({"a": isp, "b": w, "kind": "wan"})
    if fw and isp:
        edges.append({"a": isp, "b": fw, "kind": "wan"})
    if fw and core:
        edges.append({"a": fw, "b": core, "kind": "lan"})
    elif fw:
        core = fw
    for n in nodes:
        if n["group"] in ("network", "devices") or n["label"] in ("NAS",):
            if n["id"] not in (fw, core) and n["id"].startswith("d:"):
                edges.append({"a": core or fw or host_id, "b": n["id"], "kind": "lan"})
    if core:
        edges.append({"a": core, "b": host_id, "kind": "lan"})
    # storage pools
    pools = []
    sz = {r["metric"]["storage"]: (_f(r), r["metric"].get("plugin")) for r in _q("pve_storage_size_bytes")}
    us = {r["metric"]["storage"]: _f(r) for r in _q("pve_storage_used_bytes")}
    sup = {r["metric"]["storage"]: _f(r) for r in _q("pve_storage_up")}
    for name, (size, plug) in sz.items():
        u = us.get(name)
        pools.append({"name": name, "used": u, "size": size, "plugin": plug, "up": sup.get(name) == 1, "pct": round(100 * u / size, 1) if u is not None and size else None})
        nodes.append({"id": "p:" + name, "label": name, "kind": "pool", "group": "compute", "status": "up" if sup.get(name) == 1 else "down", "desc": "Storage pool (" + str(plug) + ")", "ip": "", "meta": {},
                      "metrics": {"disk": (u / size if u is not None and size else None)}})
        edges.append({"a": host_id, "b": "p:" + name, "kind": "storage"})
    cfinfo = None
    try:
        cfinfo = _add_cloudflare(nodes, edges, fw)
    except Exception as ex:
        log.warning("cloudflare map: %s", ex)
    cnt = {"up": 0, "down": 0, "unknown": 0, "off": 0}
    for n in nodes:
        cnt[n["status"]] = cnt.get(n["status"], 0) + 1
    return {"generated": time.time(), "groups": GROUPS, "nodes": nodes, "edges": edges, "counts": cnt, "pools": pools, "cloudflare": cfinfo,
            "domain": {"name": S.get("directory", "AD_DOMAIN") or S.get("directory", "LDAP_BASE_DN"), "joined": [n["label"] for n in nodes if n.get("domain") == "joined"], "pending": [n["label"] for n in nodes if n.get("domain") == "pending"],
                       "windows": [n["label"] for n in nodes if n.get("windows")]}}


@router.get("/infra")
def infra(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin and not authz.can(p, "feature:estate"):
        from fastapi import HTTPException
        raise HTTPException(403, "You don't have access to this.")
    if time.time() - _cache["t"] > 20 or not _cache["d"]:
        _cache["d"], _cache["t"] = _build(), time.time()
    from . import maintenance
    act = maintenance.active(db)
    if not act:
        return _cache["d"]
    d = dict(_cache["d"])
    d["nodes"] = [{**n, "maint": (maintenance.covers(act, n["id"]) or {}).get("title")} if maintenance.covers(act, n["id"]) else n for n in d["nodes"]]
    return d


def _capacity():
    """Per storage pool: usage now, 30-day history, growth per day and the forecast of days until full (linear trend over 14 days)."""
    size = {r["metric"]["storage"]: _f(r) for r in _q("pve_storage_size_bytes")}
    used = {r["metric"]["storage"]: _f(r) for r in _q("pve_storage_used_bytes")}
    slope = {r["metric"]["storage"]: _f(r) for r in _q("deriv(pve_storage_used_bytes[14d])")}     # bytes per second
    end = time.time()
    hist = {}
    try:
        r = _http.get(config.PROMETHEUS + "/api/v1/query_range", params={"query": "pve_storage_used_bytes", "start": end - 30 * 86400, "end": end, "step": 43200}).json()
        for s in r["data"]["result"]:
            hist[s["metric"]["storage"]] = [[float(t), float(v)] for t, v in s["values"]]
    except Exception as ex:
        log.debug("capacity hist: %s", ex)
    out = []
    for name, sz in size.items():
        u, sl = used.get(name), slope.get(name)
        per_day = sl * 86400 if sl is not None and math.isfinite(sl) else None
        days = round((sz - u) / per_day) if per_day and per_day > 1e6 and u is not None and sz else None
        out.append({"name": name, "size": sz, "used": u, "pct": round(100 * u / sz, 1) if u is not None and sz else None, "per_day": per_day, "days_to_full": days, "history": hist.get(name, [])})
    return sorted(out, key=lambda x: (x["days_to_full"] is None, x["days_to_full"] or 0))


@router.get("/infra/capacity")
def capacity(p: authz.Principal = Depends(current)):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        from fastapi import HTTPException
        raise HTTPException(403, "You don't have access to this.")
    if time.time() - _cache.get("ct", 0) > 120 or not _cache.get("cd"):
        _cache["cd"], _cache["ct"] = {"generated": time.time(), "pools": _capacity()}, time.time()
    return _cache["cd"]
