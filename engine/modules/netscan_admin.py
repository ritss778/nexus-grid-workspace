# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""IP scanner (Network tab) — nmap from the monitoring server, private ranges only.
Ping/ARP sweep of a subnet (default: the office network from settings) in the background, then per-device history:
first seen, last seen, MAC & vendor, reverse-DNS name, and the label the dashboard already uses for it (blackbox probes,
Proxmox guests). New devices are flagged. A per-host TCP port check (top 200 ports) runs on demand. Nothing is changed on
any device — it only looks."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import ipaddress, json, os, re, subprocess, threading, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from consoles import ConsoleError, need

STATE = "/var/lib/dash-portal/netscan.json"
DEFAULT = (_NS.get("lan-tools", "SCAN_CIDR") or "192.168.1.0/24").split(",")[0].strip()
# only private (RFC 1918) networks may be swept
job = {"state": "idle", "cidr": None, "started": 0, "finished": 0, "error": None, "by": None}
lock = threading.Lock()


def _load():
    try:
        return json.load(open(STATE))
    except Exception:
        return {"hosts": {}, "scans": []}


def _save(d):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(d, fh)
    os.replace(tmp, STATE)


def _cidr(v):
    try:
        n = ipaddress.ip_network((v or DEFAULT).strip(), strict=False)
    except ValueError:
        raise ConsoleError("That isn't a valid network (e.g. 192.168.1.0/24).")
    if n.version != 4 or not n.is_private or n.is_loopback or n.is_link_local:
        raise ConsoleError("Only private office ranges (10.x, 172.16–31.x, 192.168.x) can be scanned.")
    if n.prefixlen < 20:
        raise ConsoleError("Pick a range of at most 4096 addresses (/20 or smaller).")
    return n


def _labels():
    """Names the dashboard already knows: blackbox probe targets and Proxmox guests."""
    out = dict(_NS.data.get("known_devices") or {})          # settings.json: {"192.168.1.1": "Firewall", …}
    try:
        for q in ("pve_guest_info", 'probe_success{device!=""}', "probe_success"):
            with urllib.request.urlopen(_NS.url("monitoring", "PROM_URL", "http://127.0.0.1:9090") + "/api/v1/query?" + urllib.parse.urlencode({"query": q}), timeout=10) as r:
                for x in json.loads(r.read())["data"]["result"]:
                    m = x["metric"]
                    ip = re.search(r"(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})", m.get("instance", "") + " " + m.get("target", ""))
                    name = m.get("device") or m.get("service") or m.get("name")
                    if ip and name:
                        out.setdefault(ip.group(1), name)
    except Exception:
        pass
    try:   # term_targets / known hosts the terminal uses
        for k, v in (_NS.data.get("known_devices") or {}).items():
            out.setdefault(k, v)
    except Exception:
        pass
    return out


def _run_scan(cidr, actor):
    try:
        x = subprocess.run(["nmap", "-sn", "-PR", "-PE", "-PS22,80,443,3389,445", "-T4", "--max-retries", "1", "-oX", "-", str(cidr)],
                           capture_output=True, text=True, timeout=600)
        if x.returncode:
            raise RuntimeError((x.stderr or "nmap failed").strip()[:200])
        root = ET.fromstring(x.stdout)
        now, found = time.time(), {}
        for h in root.findall("host"):
            if h.find("status").get("state") != "up":
                continue
            ip = mac = vendor = name = None
            for a in h.findall("address"):
                if a.get("addrtype") == "ipv4":
                    ip = a.get("addr")
                elif a.get("addrtype") == "mac":
                    mac, vendor = a.get("addr"), a.get("vendor")
            hn = h.find("hostnames/hostname")
            name = hn.get("name") if hn is not None else None
            t = h.find("times")
            found[ip] = {"mac": mac, "vendor": vendor, "dns": name, "rtt": round(int(t.get("srtt")) / 1000, 2) if t is not None and t.get("srtt") else None}
        labels = _labels()
        with lock:
            d = _load()
            new, baseline = [], not d.get("scans")        # the very first sweep is the baseline, not "new devices"
            for ip, info in found.items():
                cur = d["hosts"].get(ip)
                if not cur or (info["mac"] and cur.get("mac") and cur["mac"] != info["mac"]):
                    if not baseline:
                        new.append(ip)
                    cur = {"first": now - (86400 * 2 if baseline else 0)}
                cur.update({k: v for k, v in info.items() if v is not None}, last=now, up=True, label=cur.get("label") if cur.get("manual") else labels.get(ip, cur.get("label")))
                d["hosts"][ip] = cur
            net = ipaddress.ip_network(cidr)
            for ip, cur in d["hosts"].items():
                if ip not in found and ipaddress.ip_address(ip) in net:
                    cur["up"] = False
            d["scans"] = (d.get("scans", []) + [{"t": now, "cidr": str(cidr), "up": len(found), "new": new, "by": actor, "took": round(time.time() - job["started"], 1)}])[-60:]
            _save(d)
        job.update(state="done", finished=time.time(), error=None)
    except Exception as e:
        job.update(state="error", finished=time.time(), error=str(e)[:200])


def overview(q):
    d = _load()
    now = time.time()
    try:
        qips = set(json.load(open(os.path.join(os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials"), "quarantine.json"))).get("ips", []))
    except (OSError, ValueError):
        qips = set()
    hosts = [{"ip": ip, **h, "new": now - h.get("first", 0) < 86400, "quarantined": ip in qips} for ip, h in d["hosts"].items()]
    hosts.sort(key=lambda h: tuple(int(p) for p in h["ip"].split(".")))
    return {"hosts": hosts, "scans": list(reversed(d.get("scans", [])))[:20], "job": job, "default": DEFAULT,
            "counts": {"up": sum(1 for h in hosts if h.get("up")), "known": len(hosts), "new24": sum(1 for h in hosts if h["new"]),
                       "unlabelled": sum(1 for h in hosts if h.get("up") and not h.get("label"))}}


def status(q):
    return {"job": job}


GET_ROUTES = {"overview": overview, "status": status}


def scan(ctx, b):
    cidr = _cidr(b.get("cidr"))
    with lock:
        if job["state"] == "running":
            raise ConsoleError("A scan is already running.", 409)
        job.update(state="running", cidr=str(cidr), started=time.time(), error=None, by=ctx.actor)
    ctx.audit("netscan.scan", str(cidr))
    threading.Thread(target=_run_scan, args=(cidr, ctx.actor), daemon=True).start()
    return {"ok": True, "job": job}


def ports(ctx, b):
    ip = need(b, "ip")[0]
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        raise ConsoleError("Bad IP address.")
    if not (a.is_private and not a.is_loopback and not a.is_link_local):
        raise ConsoleError("Only private office addresses can be checked.")
    ctx.audit("netscan.ports", ip)
    x = subprocess.run(["nmap", "-sT", "-Pn", "-T4", "--top-ports", "200", "--open", "-sV", "--version-light", "--host-timeout", "90s", "-oX", "-", ip], capture_output=True, text=True, timeout=120)
    try:
        root = ET.fromstring(x.stdout)
    except ET.ParseError:
        raise ConsoleError("The port check failed: " + (x.stderr or "")[:160])
    out = []
    for p in root.findall("host/ports/port"):
        if p.find("state").get("state") != "open":
            continue
        s = p.find("service")
        out.append({"port": int(p.get("portid")), "proto": p.get("protocol"), "service": s.get("name") if s is not None else "",
                    "product": " ".join(v for v in [s.get("product"), s.get("version")] if v) if s is not None else ""})
    with lock:
        d = _load()
        if ip in d["hosts"]:
            d["hosts"][ip]["ports"] = out
            d["hosts"][ip]["ports_t"] = time.time()
            _save(d)
    return {"ip": ip, "ports": out}


def label(ctx, b):
    ip, name = need(b, "ip")[0], (b.get("label") or "").strip()[:60]
    with lock:
        d = _load()
        if ip not in d["hosts"]:
            raise ConsoleError("Unknown device.", 404)
        d["hosts"][ip]["label"] = name or None
        d["hosts"][ip]["manual"] = bool(name)
        _save(d)
    ctx.audit("netscan.label", ip, label=name)
    return {"ok": True}


def forget(ctx, b):
    ip = need(b, "ip")[0]
    with lock:
        d = _load()
        d["hosts"].pop(ip, None)
        _save(d)
    ctx.audit("netscan.forget", ip)
    return {"ok": True}


POST_ROUTES = {"scan": scan, "ports": ports, "label": label, "forget": forget, "refresh": lambda ctx, b: {"ok": True}}


def _auto():
    """Sweep the office LAN every 6 h so new devices show up (and alert) without anyone pressing Scan."""
    time.sleep(300)
    while True:
        try:
            last = (_load().get("scans") or [{}])[-1].get("t", 0)
            if time.time() - last > 6 * 3600 - 60 and job["state"] != "running":
                job.update(state="running", cidr=DEFAULT, started=time.time(), error=None, by="schedule")
                _run_scan(ipaddress.ip_network(DEFAULT), "schedule")
        except Exception:
            pass
        time.sleep(600)


threading.Thread(target=_auto, daemon=True).start()
