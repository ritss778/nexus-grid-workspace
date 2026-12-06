# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Remote Servers — your Windows application servers in one place: live health (Prometheus / windows_exporter), web RDP (Guacamole),
.rdp files, and MeshCentral desktop / terminal / files when the server has a Mesh agent. No power actions."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import urllib.parse
from consoles import ConsoleError, Cache, http, need

PROM = _NS.url("monitoring", "PROM_URL", "http://127.0.0.1:9090") + "/api/v1/query"
cache = Cache(20)
# application servers watched on this page (settings.json "app_servers"):
#   [{"key": "erp", "name": "ERP server", "ip": "192.168.1.25", "metrics": "<windows_exporter label>", "role": "ERP · SQL Server"}]
SERVERS = list(_NS.data.get("app_servers") or [])
KEY_SERVICES = ["MSSQLSERVER", "SQLSERVERAGENT", "SQLBrowser", "SQLWriter", "TermService", "Tally", "TallyPrime", "W32Time", "WinRM",
                "windows_exporter", "Alloy", "Mesh Agent", "WinDefend", "wuauserv", "LanmanServer", "Spooler", "EventLog"]


def pq(q):
    r = http("GET", PROM + "?" + urllib.parse.urlencode({"query": q}), what="Prometheus", timeout=10)
    return r.get("data", {}).get("result", []) if isinstance(r, dict) else []


def _by_host(q, label="host"):
    return {x["metric"].get(label): float(x["value"][1]) for x in pq(q)}


def _mesh():
    try:
        import mdm_admin
        return {mdm_admin.norm(d["name"]): d for d in mdm_admin.devices()["devices"] if d.get("mesh")}
    except Exception:
        return {}


def overview(q=None):
    def load():
        cpu = _by_host('100 * (1 - avg by (host) (rate(windows_cpu_time_seconds_total{mode="idle"}[5m])))')
        mem = _by_host("100 * (1 - windows_memory_physical_free_bytes / windows_memory_physical_total_bytes)")
        memt = _by_host("windows_memory_physical_total_bytes")
        boot = _by_host("windows_system_boot_time_timestamp")
        procs = _by_host("windows_system_processes")
        sql = _by_host("sum by (host) (windows_mssql_genstats_user_connections)")
        fails = _by_host("sum by (host) (windows:logons_failed:5m)")
        logons = _by_host("sum by (host) (windows:logons_ok:5m)")
        netin = _by_host("sum by (host) (rate(windows_net_bytes_received_total[5m])) * 8 / 1e6")
        netout = _by_host("sum by (host) (rate(windows_net_bytes_sent_total[5m])) * 8 / 1e6")
        ntp = _by_host("windows_time_computed_time_offset_seconds")
        rdp = {x["metric"].get("instance", "").split(":")[0]: (float(x["value"][1]), ) for x in pq('probe_success{service=~".*RDP"}')}
        rdpms = {x["metric"].get("instance", "").split(":")[0]: float(x["value"][1]) * 1000 for x in pq('probe_duration_seconds{service=~".*RDP"}')}
        up24 = {x["metric"].get("instance", "").split(":")[0]: float(x["value"][1]) * 100 for x in pq('avg_over_time(probe_success{service=~".*RDP"}[24h])')}
        osi = {x["metric"]["host"]: x["metric"] for x in pq("windows_os_info")}
        disks = {}
        for x in pq('windows_logical_disk_free_bytes{volume=~"[A-Z]:"}'):
            disks.setdefault(x["metric"]["host"], {})[x["metric"]["volume"]] = {"free": float(x["value"][1])}
        for x in pq('windows_logical_disk_size_bytes{volume=~"[A-Z]:"}'):
            disks.setdefault(x["metric"]["host"], {}).setdefault(x["metric"]["volume"], {})["size"] = float(x["value"][1])
        svc = {}
        for x in pq('windows_service_state == 1'):
            m = x["metric"]
            svc.setdefault(m["host"], {})[m["service"]] = m["state"]
        mesh = _mesh()
        out = []
        for s in SERVERS:
            h = s["metrics"]
            o = osi.get(h, {})
            md = mesh.get(s["name"].upper()[:15])
            out.append({**s, "has_metrics": bool(h and h in cpu), "rdp_up": (rdp.get(s["ip"]) or (None,))[0] == 1.0, "rdp_ms": rdpms.get(s["ip"]),
                        "rdp_up24": up24.get(s["ip"]), "cpu": cpu.get(h), "mem": mem.get(h), "mem_total": memt.get(h), "boot": boot.get(h),
                        "processes": procs.get(h), "sql_conns": sql.get(h), "logon_fail_5m": fails.get(h), "logons_5m": logons.get(h),
                        "net_in": netin.get(h), "net_out": netout.get(h), "ntp_offset": ntp.get(h),
                        "os": o.get("product"), "build": (o.get("build_number", "") + "." + o.get("revision", "")).strip("."),
                        "evaluation": "Evaluation" in (o.get("product") or ""),
                        "disks": [{"vol": v, "free": d.get("free"), "size": d.get("size")} for v, d in sorted((disks.get(h) or {}).items())],
                        "services": [{"name": k, "state": (svc.get(h) or {}).get(k, "missing")} for k in KEY_SERVICES if k in (svc.get(h) or {})],
                        "service_counts": {"running": sum(1 for v in (svc.get(h) or {}).values() if v == "running"),
                                           "stopped": sum(1 for v in (svc.get(h) or {}).values() if v == "stopped"), "total": len(svc.get(h) or {})},
                        "mesh": {"id": md["mesh"]["id"], "online": md["mesh"].get("online"), "users": md["mesh"].get("users") or []} if md else None,
                        "web_rdp": f"/portal/web/{s['key']}", "rdp_file": f"/portal/rdp/{s['key']}.rdp"})
        return out
    servers = cache.get("servers", load)
    return {"servers": servers, "counts": {"total": len(servers), "rdp_up": sum(1 for s in servers if s["rdp_up"]),
                                           "mesh": sum(1 for s in servers if s["mesh"]), "evaluation": sum(1 for s in servers if s["evaluation"])}}


def services(q):
    s = next((x for x in SERVERS if x["key"] == need(q, "key")[0]), None)
    if not s or not s["metrics"]:
        raise ConsoleError("No service data for this server (no metrics agent).", 404)
    st = {x["metric"]["service"]: x["metric"]["state"] for x in pq(f'windows_service_state{{host="{s["metrics"]}"}} == 1')}
    mode = {x["metric"]["service"]: x["metric"]["start_mode"] for x in pq(f'windows_service_start_mode{{host="{s["metrics"]}"}} == 1')}
    info = {x["metric"]["service"]: x["metric"] for x in pq(f'windows_service_info{{host="{s["metrics"]}"}}')}
    return {"services": sorted([{"name": k, "display": (info.get(k) or {}).get("display_name", k), "state": v, "start": mode.get(k, ""),
                                 "run_as": (info.get(k) or {}).get("run_as", "")} for k, v in st.items()], key=lambda x: (x["state"] != "running", x["display"].lower()))}


GET_ROUTES = {"overview": overview, "services": services}


def session(ctx, body):
    key, mode = need(body, "key", "mode")
    s = next((x for x in overview()["servers"] if x["key"] == key), None)
    if not s or not s["mesh"]:
        raise ConsoleError("This server has no MeshCentral agent — use Web RDP instead.", 404)
    import mdm_admin
    return mdm_admin.Actions(ctx.actor, ctx.ip).mesh_session({"id": s["mesh"]["id"], "mode": mode, "name": s["name"]})


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"session": session, "refresh": refresh}
