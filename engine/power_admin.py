"""Power manager (superadmins only): every Proxmox container and VM, the Proxmox host, TrueNAS and the Windows PCs.
Guests: start, shutdown (clean), freeze (suspend) / resume, reboot (clean), hard reboot (reset), hard stop.
Reads use the read-only dashboard token; changes use a separate power-only Proxmox token (/etc/nexus-grid/credentials/pve-power.env,
role NexusPower: VM.PowerMgmt + Sys.PowerMgmt + audit). Every change needs the target's name typed back, and is audited."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, ssl, time, urllib.error, urllib.parse, urllib.request
from consoles import Cache, ConsoleError, env_file, need

PVE = _NS.get("hypervisor", "PVE_HOST")
cache = Cache(5)
# guest actions → Proxmox status endpoints. lxc has no reset: a hard reboot is stop + start.
GUEST = {"start": "start", "shutdown": "shutdown", "reboot": "reboot", "freeze": "suspend", "resume": "resume", "reset": "reset", "stop": "stop"}
LABEL = {"start": "Start", "shutdown": "Shut down", "reboot": "Reboot", "freeze": "Freeze", "resume": "Resume", "reset": "Hard reboot", "stop": "Hard stop",
         "wake": "Wake up", "off": "Shut down", "restart": "Reboot", "sleep": "Sleep"}


def _pve(method, path, token="pve-token.env", body=None, timeout=15):
    e = env_file(token)
    if not e.get("PVE_TOKEN_ID"):
        if token == "pve-power.env":
            raise ConsoleError("Power actions aren't set up yet: the dashboard has no Proxmox power token (pve-power.env). Ask Claude/IT to create it.", 503)
        raise ConsoleError("Proxmox token not available.", 503)
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE   # the hypervisor's own self-signed certificate
    data = urllib.parse.urlencode(body or {}).encode() if method == "POST" else None
    req = urllib.request.Request(f"https://{PVE}:8006/api2/json/{path}", data=data, method=method,
                                 headers={"Authorization": f"PVEAPIToken={e['PVE_TOKEN_ID']}={e['PVE_TOKEN_SECRET']}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return json.loads(r.read()).get("data")
    except urllib.error.HTTPError as er:
        raise ConsoleError(f"Proxmox said {er.code}: {er.read().decode('utf-8', 'replace')[:200]}", 502)
    except (urllib.error.URLError, OSError) as er:
        raise ConsoleError(f"Proxmox unreachable: {er}", 503)


def _quarantine():
    try:
        q = json.load(open("/etc/nexus-grid/credentials/quarantine.json"))
        return {int(v) for v in q.get("vmids", [])}
    except (OSError, ValueError):
        return {111}


def overview(q=None):
    def load():
        res = _pve("GET", "cluster/resources")
        qv = _quarantine()
        guests = []
        for g in sorted((r for r in res if r["type"] in ("qemu", "lxc")), key=lambda r: r["vmid"]):
            guests.append({"id": f"{g['type']}/{g['vmid']}", "kind": "vm" if g["type"] == "qemu" else "container", "vmid": g["vmid"], "name": g.get("name", ""),
                           "status": g.get("status"), "paused": g.get("status") == "running" and g.get("qmpstatus") in ("paused", "suspended"),
                           "cpu": round(100 * (g.get("cpu") or 0), 1), "cores": g.get("maxcpu"), "mem": g.get("mem"), "maxmem": g.get("maxmem"),
                           "uptime": g.get("uptime"), "lock": g.get("lock"), "tags": [t for t in (g.get("tags") or "").split(";") if t],
                           "quarantined": g["vmid"] in qv, "node": g.get("node")})
        nodes = [{"id": f"node/{n['node']}", "kind": "host", "name": n["node"], "status": n.get("status"), "cpu": round(100 * (n.get("cpu") or 0), 1),
                  "cores": n.get("maxcpu"), "mem": n.get("mem"), "maxmem": n.get("maxmem"), "uptime": n.get("uptime"),
                  "guests_running": sum(1 for g in guests if g["status"] == "running")} for n in res if n["type"] == "node"]
        # current qemu status (paused or not) needs one call per running VM
        for g in guests:
            if g["kind"] == "vm" and g["status"] == "running":
                try:
                    st = _pve("GET", f"nodes/{g['node']}/qemu/{g['vmid']}/status/current", timeout=5) or {}
                    g["paused"] = st.get("qmpstatus") in ("paused", "suspended", "prelaunch")
                    g["agent"] = bool(st.get("agent"))
                except ConsoleError:
                    pass
        return {"nodes": nodes, "guests": guests}
    out = dict(cache.get("pve", load))
    try:
        env_file("pve-power.env")["PVE_TOKEN_ID"]
        out["ready"] = True
    except Exception:
        out["ready"] = False
    try:                                                    # Windows PCs with the remote-control agent
        import mdm_admin
        pcs = []
        for d in mdm_admin.devices().get("devices", []):
            if d.get("mesh"):
                pcs.append({"id": "pc/" + d["mesh"]["id"], "kind": "pc", "name": d["name"], "status": "running" if d.get("online") else "offline",
                            "os": (d.get("fleet") or {}).get("os") or d["mesh"].get("os"), "ip": (d.get("fleet") or {}).get("ip") or d["mesh"].get("ip"),
                            "users": d["mesh"].get("users") or [], "group": d["mesh"].get("group")})
        out["pcs"] = pcs
    except Exception as e:
        out["pcs"], out["pcs_error"] = [], str(e)[:160]
    try:
        import truenas_admin
        s = truenas_admin.overview()["system"]
        out["nas"] = [{"id": "nas/truenas", "kind": "nas", "name": s.get("hostname") or "TrueNAS", "status": "running", "version": s.get("version"), "uptime": s.get("uptime")}]
    except Exception as e:
        out["nas"], out["nas_error"] = [], str(e)[:160]
    return out


GET_ROUTES = {"overview": overview}


def act(ctx, b):
    tid, action = need(b, "id", "action")
    typed = (b.get("confirm") or "").strip().lower()
    o = overview()
    every = {x["id"]: x for x in o["nodes"] + o["guests"] + o.get("pcs", []) + o.get("nas", [])}
    t = every.get(tid)
    if not t:
        raise ConsoleError("That machine is no longer listed — refresh.", 404)
    if action != "start" and action != "resume" and action != "wake" and typed != str(t["name"]).lower():
        raise ConsoleError(f"Type the name “{t['name']}” to confirm.")
    kind = t["kind"]
    if kind in ("vm", "container"):
        if action not in GUEST:
            raise ConsoleError("Unknown action.")
        typ = "qemu" if kind == "vm" else "lxc"
        base = f"nodes/{t['node']}/{typ}/{t['vmid']}/status/"
        if typ == "lxc" and action == "reset":               # containers can't be reset: hard stop, then start
            _pve("POST", base + "stop", "pve-power.env")
            for _ in range(30):
                time.sleep(1)
                if (_pve("GET", base + "current") or {}).get("status") == "stopped":
                    break
            upid = _pve("POST", base + "start", "pve-power.env")
        else:
            body = {"timeout": 180} if action in ("shutdown", "reboot") else {}
            if action == "freeze" and typ == "qemu":
                body = {"todisk": 0}
            upid = _pve("POST", base + GUEST[action], "pve-power.env", body)
    elif kind == "host":
        if action not in ("reboot", "shutdown"):
            raise ConsoleError("The host can only be rebooted or shut down (all guests stop with it).")
        upid = _pve("POST", f"nodes/{t['name']}/status", "pve-power.env", {"command": action})
    elif kind == "pc":
        import mdm_admin
        m = {"wake": "wake", "shutdown": "off", "stop": "off", "reboot": "restart", "reset": "restart", "freeze": "sleep"}.get(action)
        if not m:
            raise ConsoleError("Unknown action for a PC.")
        mdm_admin.Actions(ctx.actor, ctx.ip).mesh_power({"nodeids": [tid[3:]], "action": m, "confirm": m.upper()})
        upid = None
    elif kind == "nas":
        import truenas_admin
        if action not in ("reboot", "shutdown"):
            raise ConsoleError("TrueNAS can only be rebooted or shut down.")
        upid = truenas_admin._api("POST", "system/" + action, {"reason": f"NEXUS-GRID dashboard ({ctx.actor})"} if action else None)
    else:
        raise ConsoleError("Unknown machine.")
    ctx.audit("power." + action, f"{kind} {t['name']}" + (f" ({t.get('vmid')})" if t.get("vmid") else ""))
    cache.clear()
    return {"ok": True, "task": upid, "message": f"{LABEL.get(action, action)} sent to {t['name']}."}


POST_ROUTES = {"act": act, "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
