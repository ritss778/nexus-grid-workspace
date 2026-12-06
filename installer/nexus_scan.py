#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — auto-scan.

  host     this machine's hardware and software (CPU, memory, disks, OS, virtualisation, network, what is listening)
  network  finds the apps and devices on your network that the workspace can work with, using the fingerprints in
           catalog/modules.json: an open port, and for web apps a page whose text matches the app.

It only connects to ports and reads public pages (no passwords, no changes). Run it as:
  nexus-scan host
  nexus-scan network [192.168.1.0/24 ...]      (default: the networks this machine is on, up to 1024 addresses each)

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import asyncio
import ipaddress
import json
import os
import platform
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time

SHARE = os.environ.get("NEXUS_SHARE", "/opt/nexus-grid")
CATALOG = os.environ.get("NEXUS_CATALOG", os.path.join(SHARE, "catalog", "modules.json"))
MAX_HOSTS = 1024                      # per network: bigger ranges must be split on purpose
ALIVE_PORTS = [22, 80, 443, 445, 3389, 8006, 8080, 8443, 135, 139, 53, 554, 9100, 161]
EXTRA_PORTS = {22: "SSH", 53: "DNS", 135: "Windows RPC", 139: "NetBIOS", 445: "Windows file sharing (SMB)", 3389: "Remote Desktop (RDP)",
               5900: "VNC", 9100: "Printer (raw)", 631: "Printer (IPP)", 161: "SNMP", 554: "Camera / recorder (RTSP)", 25: "Mail (SMTP)",
               3306: "MySQL / MariaDB", 5432: "PostgreSQL", 1433: "Microsoft SQL Server", 6379: "Redis", 2049: "NFS"}
TITLE = re.compile(rb"<title[^>]*>(.*?)</title>", re.I | re.S)


def _run(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


# ====================================================================== host
def host_facts():
    def first(path, key):
        try:
            for line in open(path, encoding="utf-8", errors="replace"):
                if line.startswith(key):
                    return line.split(":", 1)[1].strip()
        except OSError:
            pass
        return ""

    mem = {}
    try:
        for line in open("/proc/meminfo"):
            k, v = line.split(":", 1)
            mem[k] = int(v.split()[0]) * 1024
    except OSError:
        pass
    osr = {}
    try:
        for line in open("/etc/os-release"):
            if "=" in line:
                k, v = line.rstrip().split("=", 1)
                osr[k] = v.strip('"')
    except OSError:
        pass
    disks = []
    for mp in ("/", "/opt", "/var", "/srv"):
        if os.path.ismount(mp) or mp == "/":
            u = shutil.disk_usage(mp)
            disks.append({"mount": mp, "total": u.total, "free": u.free})
    nets = []
    try:
        for a in json.loads(_run(["ip", "-j", "-4", "addr"]) or "[]"):
            if a["ifname"] == "lo" or a["ifname"].startswith(("docker", "br-", "veth", "virbr", "lxcbr", "cni", "flannel", "tailscale", "wg")):
                continue                                  # container bridges and VPN tunnels are not the office network
            for i in a.get("addr_info", []):
                if True:
                    nets.append({"interface": a["ifname"], "address": i["local"], "prefix": i["prefixlen"],
                                 "network": str(ipaddress.ip_interface(f"{i['local']}/{i['prefixlen']}").network)})
    except ValueError:
        pass
    gw = ""
    try:
        r = json.loads(_run(["ip", "-j", "route", "show", "default"]) or "[]")
        gw = r[0].get("gateway", "") if r else ""
    except ValueError:
        pass
    dns = []
    try:
        dns = [l.split()[1] for l in open("/etc/resolv.conf") if l.startswith("nameserver")]
    except OSError:
        pass
    listening = sorted({int(m) for m in re.findall(r":(\d+)\s", _run(["ss", "-ltnH"]))})
    virt = _run(["systemd-detect-virt"]) or "none"
    checks = []
    ver = osr.get("VERSION_ID", "")
    checks.append({"what": "Debian 12 or 13", "ok": osr.get("ID") == "debian" and ver in ("12", "13"), "got": osr.get("PRETTY_NAME", "?")})
    checks.append({"what": "64-bit processor", "ok": platform.machine() in ("x86_64", "aarch64"), "got": platform.machine()})
    checks.append({"what": "2 GB memory or more", "ok": mem.get("MemTotal", 0) >= 1.8 * 2 ** 30, "got": f"{mem.get('MemTotal', 0) / 2 ** 30:.1f} GB"})
    checks.append({"what": "5 GB free disk or more", "ok": disks[0]["free"] >= 5 * 2 ** 30 if disks else False, "got": f"{disks[0]['free'] / 2 ** 30:.0f} GB free" if disks else "?"})
    checks.append({"what": "Port 443 free (web)", "ok": 443 not in listening or bool(_run(["pgrep", "-x", "nginx"])), "got": "in use" if 443 in listening else "free"})
    return {
        "hostname": socket.gethostname(), "fqdn": socket.getfqdn(),
        "os": osr.get("PRETTY_NAME", platform.platform()), "kernel": platform.release(), "arch": platform.machine(),
        "virtualisation": virt, "cpu": first("/proc/cpuinfo", "model name") or platform.processor(), "cores": os.cpu_count(),
        "memory": mem.get("MemTotal", 0), "memory_free": mem.get("MemAvailable", 0), "disks": disks,
        "networks": nets, "gateway": gw, "dns": dns, "listening": listening,
        "software": {k: bool(shutil.which(k)) for k in ("docker", "nginx", "psql", "python3", "git", "curl", "openssl")},
        "checks": checks,
    }


# ====================================================================== network
def load_fingerprints():
    try:
        cat = json.load(open(CATALOG, encoding="utf-8"))
    except (OSError, ValueError):
        return []
    fps = []
    for m in cat["modules"]:
        for p in m["providers"]:
            for d in p.get("detect", []):
                fps.append({"module": m["id"], "module_name": m["name"], "provider": p["id"], "provider_name": p["name"], **d})
    return fps


def default_networks():
    out = []
    for n in host_facts()["networks"]:
        net = ipaddress.ip_network(n["network"])
        if net.num_addresses > MAX_HOSTS:                 # a /16 at home: scan the /22 around this machine
            net = ipaddress.ip_interface(f"{n['address']}/22").network
        out.append(str(net))
    return out or ["192.168.1.0/24"]


async def _probe(ip, port, timeout):
    """'open', 'closed' (host answered: refused) or None (no answer)."""
    try:
        r, w = await asyncio.wait_for(asyncio.open_connection(ip, port), timeout)
        w.close()
        try:
            await w.wait_closed()
        except Exception:
            pass
        return "open"
    except ConnectionRefusedError:
        return "closed"
    except (OSError, asyncio.TimeoutError):
        return None


async def _http(ip, port, path, tls, timeout=4.0):
    """(status line, headers+body bytes) of one GET, or None. Certificates are not checked: this is discovery only."""
    async def get(use_tls):
        ctx = None
        if use_tls:
            ctx = ssl.create_default_context()
            ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        r, w = await asyncio.wait_for(asyncio.open_connection(ip, port, ssl=ctx, server_hostname=ip if use_tls else None), timeout)
        w.write(f"GET {path} HTTP/1.0\r\nHost: {ip}\r\nUser-Agent: nexus-scan\r\nAccept: */*\r\nConnection: close\r\n\r\n".encode())
        await w.drain()
        data = b""
        try:
            while len(data) < 65536:
                chunk = await asyncio.wait_for(r.read(8192), timeout)
                if not chunk:
                    break
                data += chunk
        finally:
            w.close()
        return data
    order = [tls] if tls is not None else ([True, False] if port in (443, 8443, 8006, 9443, 8043, 5001, 8089, 4444, 8007) else [False, True])
    for t in order:
        try:
            data = await get(t)
            if data:
                return t, data
        except Exception:
            continue
    return None


async def scan_networks(cidrs, progress=None, timeout=0.8, concurrency=384):
    fps = load_fingerprints()
    ports = sorted({f["port"] for f in fps} | set(EXTRA_PORTS) | set(ALIVE_PORTS))
    hosts = []
    for c in cidrs:
        net = ipaddress.ip_network(c, strict=False)
        if net.num_addresses > MAX_HOSTS:
            raise ValueError(f"{c} has {net.num_addresses} addresses; split it into ranges of {MAX_HOSTS} or fewer")
        hosts += [str(h) for h in (net.hosts() if net.num_addresses > 2 else net)]
    sem = asyncio.Semaphore(concurrency)
    done = {"n": 0}
    total = len(hosts) * len(ALIVE_PORTS)

    async def probe(ip, port):
        async with sem:
            st = await _probe(ip, port, timeout)
        done["n"] += 1
        if progress and done["n"] % 200 == 0:
            progress("finding devices", done["n"], total)
        return ip, port, st

    # phase 1: who is there
    alive, openp = set(), {}
    for ip, port, st in await asyncio.gather(*(probe(ip, p) for ip in hosts for p in ALIVE_PORTS)):
        if st:
            alive.add(ip)
        if st == "open":
            openp.setdefault(ip, set()).add(port)
    # phase 2: every known port on live hosts
    rest = [(ip, p) for ip in alive for p in ports if p not in ALIVE_PORTS]
    done["n"], total = 0, len(rest)
    for ip, port, st in await asyncio.gather(*(probe(ip, p) for ip, p in rest)):
        if st == "open":
            openp.setdefault(ip, set()).add(port)
    # phase 3: fingerprints on open web ports
    found = []
    web = [(ip, f) for ip, ps in openp.items() for f in fps if f["port"] in ps]
    total, done["n"] = len(web), 0

    async def check(ip, f):
        async with sem:
            res = None
            if f.get("match") or f.get("path", "/") != "/":
                res = await _http(ip, f["port"], f.get("path") or "/", f.get("tls"))
        done["n"] += 1
        if progress and done["n"] % 20 == 0:
            progress("recognising apps", done["n"], total)
        if f.get("match") or f.get("path", "/") != "/":
            # only real answers count: success, redirect, or "sign in first" — never an error page, which often
            # repeats the address we asked for (and so would 'match' the app's name)
            st = re.match(rb"HTTP/\d(?:\.\d)? (\d{3})", res[1]) if res else None
            if not st or not (200 <= int(st.group(1)) < 400 or int(st.group(1)) in (401, 403)):
                return None
            body = res[1].replace((f.get("path") or "/").encode(), b"")
            if f.get("match") and not re.search(f["match"].encode(), body, re.I | re.M):
                return None
        scheme = ("https" if res[0] else "http") if res else ""
        return {"ip": ip, "port": f["port"], "module": f["module"], "module_name": f["module_name"], "provider": f["provider"],
                "provider_name": f["provider_name"], "url": f"{scheme}://{ip}:{f['port']}" if scheme else "",
                "confidence": "high" if f.get("match") else "medium" if f.get("path", "/") != "/" else "low"}
    for r in await asyncio.gather(*(check(ip, f) for ip, f in web)):
        if r:
            found.append(r)
    # one result per (ip, module, provider): keep the most confident
    rank = {"high": 3, "medium": 2, "low": 1}
    best = {}
    for r in found:
        k = (r["ip"], r["module"], r["provider"])
        if k not in best or rank[r["confidence"]] > rank[best[k]["confidence"]]:
            best[k] = r
    out_hosts = []
    for ip in sorted(alive, key=lambda x: ipaddress.ip_address(x)):
        try:
            name = socket.gethostbyaddr(ip)[0]
        except OSError:
            name = ""
        ps = sorted(openp.get(ip, ()))
        out_hosts.append({"ip": ip, "name": name, "ports": ps,
                          "services": [EXTRA_PORTS[p] for p in ps if p in EXTRA_PORTS],
                          "apps": [v for (i, *_), v in best.items() if i == ip and v["confidence"] != "low"]})
    return {"networks": list(cidrs), "scanned": len(hosts), "alive": len(alive), "hosts": out_hosts,
            "matches": sorted((v for v in best.values() if v["confidence"] != "low"), key=lambda r: (r["module"], r["ip"]))}


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "host"
    if what == "host":
        print(json.dumps(host_facts(), indent=1))
    elif what == "network":
        cidrs = sys.argv[2:] or default_networks()
        t = time.time()
        def prog(stage, n, total):
            print(f"\r  {stage}: {n}/{total}   ", end="", file=sys.stderr, flush=True)
        res = asyncio.run(scan_networks(cidrs, prog))
        print(file=sys.stderr)
        if "--json" in sys.argv:
            print(json.dumps(res, indent=1))
            return
        print(f"Scanned {res['scanned']} addresses in {time.time() - t:.0f} s: {res['alive']} devices answered.\n")
        for m in res["matches"]:
            print(f"  {m['module_name']:<38} {m['provider_name']:<28} {m['url'] or m['ip']}  ({m['confidence']})")
        if not res["matches"]:
            print("  No known apps found.")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
