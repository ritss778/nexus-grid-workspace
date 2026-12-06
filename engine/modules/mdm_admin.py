# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Windows Device MDM backend: Fleet (free tier) + MeshCentral, for the your organisation portal (admins only).

Fleet:  an API-only service account (token from nexus-setup)
Mesh:   a service user, authenticated with the server login key (mesh-loginkey.hex), rights only on
        the device groups it was added to (not a MeshCentral server admin).
Both secrets reach this process through systemd LoadCredential (root-only files on disk).

Only Fleet *Free* features are exposed (Premium endpoints like teams, lock/wipe, per-host profiles, software
installers return 402 and are left out). Devices are matched between the two systems by computer name.
"""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import base64, json, os, re, secrets, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

import websocket
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

CRED_DIR = os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials")
MESH_WS = _NS.url("windows-mdm", "MESH_URL").replace("https://", "wss://").replace("http://", "ws://") + "/control.ashx"
MESH_PUBLIC = _NS.url("windows-mdm", "MESH_URL")
MESH_USER = _NS.get("windows-mdm", "MESH_USER", "nexus-workspace")
FLEET_PUBLIC = _NS.url("windows-mdm", "FLEET_URL")

_lock = threading.Lock()
_cache = {}
audit_cb = None   # set by the portal: audit_cb(actor, ip, action, target, **details)


class MDMError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def _env():
    return dict(_NS.mod("windows-mdm"))


# --------------------------------------------------------------------------- Fleet
class Fleet:
    _token = None

    def __init__(self):
        e = _env()
        self.url, self.email, self.pw = e["FLEET_URL"].rstrip("/"), e["FLEET_EMAIL"], e["FLEET_PASSWORD"]
        if Fleet._token is None:
            Fleet._token = e.get("FLEET_TOKEN")

    def _login(self):
        r = self._raw("POST", "/api/v1/fleet/login", {"email": self.email, "password": self.pw}, auth=False)
        Fleet._token = r["token"]

    def _raw(self, method, path, body=None, auth=True, raw_body=None, ctype=None, timeout=30):
        h = {"Accept": "application/json"}
        if auth:
            h["Authorization"] = "Bearer " + (Fleet._token or "")
        data = None
        if raw_body is not None:
            data, h["Content-Type"] = raw_body, ctype
        elif body is not None:
            data, h["Content-Type"] = json.dumps(body).encode(), "application/json"
        req = urllib.request.Request(self.url + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                b = r.read()
                return json.loads(b) if b.strip() else {}
        except urllib.error.HTTPError as e:
            b = e.read()
            try:
                j = json.loads(b)
                msg = "; ".join(x.get("reason", "") for x in j.get("errors", [])) or j.get("message") or str(e)
            except Exception:
                msg = b.decode(errors="replace")[:200] or str(e)
            if e.code == 402:
                raise MDMError("This needs Fleet Premium, which isn't licensed here.", 402)
            raise MDMError(f"Fleet: {msg}", e.code if e.code in (400, 401, 403, 404, 409, 422) else 502)
        except urllib.error.URLError as e:
            raise MDMError(f"Fleet is unreachable ({e.reason}).", 503)

    def api(self, method, path, body=None, v1=False, **kw):
        base = "/api/v1/fleet" if v1 else "/api/latest/fleet"      # global policies only exist on the v1 path
        try:
            return self._raw(method, base + path, body, **kw)
        except MDMError as e:
            if e.code != 401:
                raise
            self._login()
            return self._raw(method, base + path, body, **kw)

    def get(self, path, **q):
        q = {k: v for k, v in q.items() if v not in (None, "")}
        return self.api("GET", path + ("?" + urllib.parse.urlencode(q) if q else ""))

    def hosts(self):
        out, page = [], 0
        while True:
            r = self.get("/hosts", per_page=500, page=page, order_key="hostname")
            out += r.get("hosts") or []
            if len(r.get("hosts") or []) < 500:
                return out
            page += 1


# --------------------------------------------------------------------------- MeshCentral
def _mesh_cookie():
    key = bytes.fromhex(open(os.path.join(CRED_DIR, "mesh-loginkey.hex")).read().strip())[:32]
    iv = secrets.token_bytes(12)
    doc = json.dumps({"userid": f"user//{MESH_USER}", "domainid": "", "time": int(time.time())}).encode()
    ct = AESGCM(key).encrypt(iv, doc, None)
    return base64.b64encode(iv + ct[-16:] + ct[:-16]).decode().replace("+", "@").replace("/", "$")


def _mesh_web_cookie():
    """Login cookie for MeshCentral's web UI (?login=…): {a: 3, u: user id}, valid 60 min server-side."""
    key = bytes.fromhex(open(os.path.join(CRED_DIR, "mesh-loginkey.hex")).read().strip())[:32]
    iv = secrets.token_bytes(12)
    doc = json.dumps({"a": 3, "u": f"user//{MESH_USER}", "time": int(time.time())}).encode()
    ct = AESGCM(key).encrypt(iv, doc, None)
    return base64.b64encode(iv + ct[-16:] + ct[:-16]).decode().replace("+", "@").replace("/", "$")


class Mesh:
    def __init__(self, timeout=15):
        try:
            self.ws = websocket.create_connection(MESH_WS + "?auth=" + _mesh_cookie(), timeout=timeout, suppress_origin=True)
        except Exception as e:
            raise MDMError(f"MeshCentral is unreachable ({type(e).__name__}).", 503)
        self.n = 0

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass

    def send(self, action, **kw):
        self.n += 1
        rid = f"gaa{self.n}{secrets.token_hex(3)}"
        self.ws.send(json.dumps({"action": action, "responseid": rid, **kw}))
        return rid

    def wait(self, pred, timeout=20):
        end = time.time() + timeout
        while time.time() < end:
            self.ws.settimeout(max(0.3, end - time.time()))
            try:
                raw = self.ws.recv()
            except websocket.WebSocketTimeoutException:
                break
            except Exception:
                raise MDMError("MeshCentral closed the connection.", 502)
            try:
                m = json.loads(raw)
            except Exception:
                continue
            if m.get("action") == "close":
                raise MDMError(f"MeshCentral refused the session ({m.get('cause')}).", 502)
            if pred(m):
                return m
        return None

    def call(self, action, match=None, timeout=20, **kw):
        rid = self.send(action, **kw)
        m = self.wait(lambda m: m.get("responseid") == rid or (match and m.get("action") == match), timeout)
        if m is None:
            raise MDMError(f"MeshCentral didn't answer '{action}'.", 504)
        return m


def with_mesh(fn):
    m = Mesh()
    try:
        return fn(m)
    finally:
        m.close()


# --------------------------------------------------------------------------- helpers
def _cached(key, ttl, fn):
    now = time.time()
    with _lock:
        c = _cache.get(key)
        if c and now - c[0] < ttl:
            return c[1]
    v = fn()
    with _lock:
        _cache[key] = (now, v)
    return v


def _bust(*keys):
    with _lock:
        for k in keys or list(_cache):
            _cache.pop(k, None)


def norm(name):
    # Windows computer (NetBIOS) names are max 15 chars; Fleet often reports that, MeshCentral the full host name.
    return (name or "").strip().upper().split(".")[0][:15]


def mesh_conn(n):
    c = n.get("conn") or 0
    return {"agent": bool(c & 1), "amt": bool(c & 2), "relay": bool(c & 4)}


def _int(v, lo=1, hi=2 ** 31):
    try:
        v = int(v)
    except Exception:
        raise MDMError("Invalid id.")
    if not lo <= v <= hi:
        raise MDMError("Invalid id.")
    return v


def _nodeid(v):
    if not isinstance(v, str) or not re.fullmatch(r"node//[A-Za-z0-9@$_-]{20,100}", v):
        raise MDMError("Invalid device id.")
    return v


def _text(v, field, n=4096, required=True):
    v = (v or "").strip() if isinstance(v, str) else ""
    if required and not v:
        raise MDMError(f"{field} is required.")
    if len(v) > n or "\0" in v:
        raise MDMError(f"{field} is too long.")
    return v


# --------------------------------------------------------------------------- reads
def _mesh_snapshot():
    def go(m):
        meshes = m.call("meshes", match="meshes")["meshes"]
        nodes = m.call("nodes", match="nodes")["nodes"]
        return meshes, nodes
    return with_mesh(go)


def devices():
    def build():
        with ThreadPoolExecutor(2) as ex:
            fh = ex.submit(lambda: Fleet().hosts())
            mn = ex.submit(_mesh_snapshot)
            ferr = merr = None
            try:
                hosts = fh.result()
            except MDMError as e:
                hosts, ferr = [], str(e)
            try:
                meshes, nodes = mn.result()
            except MDMError as e:
                meshes, nodes, merr = [], {}, str(e)
        gname = {g["_id"]: g["name"] for g in meshes}
        rows = {}
        for h in hosts:
            k = norm(h.get("computer_name") or h.get("hostname"))
            if k in rows and rows[k].get("fleet"):      # duplicate Fleet enrolment with the same PC name: keep both
                k = f"{k}#{h['id']}"
            vendor, model = (h.get("hardware_vendor") or "").strip(), (h.get("hardware_model") or "").strip()
            if vendor and model.lower().startswith(vendor.split()[0].lower()):
                vendor = ""
            rows.setdefault(k, {"key": k})["fleet"] = {
                "id": h["id"], "name": h.get("display_name") or h.get("computer_name"), "status": h.get("status"),
                "os": h.get("os_version"), "ip": h.get("primary_ip"), "public_ip": h.get("public_ip"),
                "model": " ".join(x for x in (vendor, model) if x),
                "serial": h.get("hardware_serial"), "seen": h.get("seen_time"), "disk_free_pct": h.get("percent_disk_space_available"),
                "disk_free_gb": h.get("gigs_disk_space_available"), "memory": h.get("memory"), "cpu": h.get("cpu_brand"),
                "issues": (h.get("issues") or {}).get("total_issues_count", 0),
                "failing_policies": (h.get("issues") or {}).get("failing_policies_count", 0),
                "mdm": (h.get("mdm") or {}).get("enrollment_status"), "uptime_s": (h.get("uptime") or 0) // 10 ** 9,
                "enrolled": h.get("last_enrolled_at")}
        for gid, lst in nodes.items():
            for n in lst:
                k = norm(n.get("rname") or n.get("name"))
                c = mesh_conn(n)
                av = n.get("av") or []
                rows.setdefault(k, {"key": k})["mesh"] = {
                    "id": n["_id"], "name": n.get("name"), "group": gname.get(gid, gid), "groupid": gid,
                    "online": c["agent"], "pwr": n.get("pwr"), "ip": n.get("ip"), "os": n.get("osdesc"),
                    "users": n.get("users") or [], "lastboot": n.get("lastbootuptime"), "desc": n.get("desc"),
                    "tags": n.get("tags") or [], "av": [{"name": a.get("product"), "on": a.get("enabled"), "updated": a.get("updated")} for a in av],
                    "windows": (n.get("agent") or {}).get("id", 0) in (1, 2, 3, 4, 42, 43),
                    "links": {k: f"{MESH_PUBLIC}/?viewmode={v}&gotonode={urllib.parse.quote(n['_id'].split('/')[-1])}"
                              for k, v in (("desktop", 11), ("terminal", 12), ("files", 13))}}
        out = []
        for r in rows.values():
            f, m = r.get("fleet"), r.get("mesh")
            r["name"] = (f or {}).get("name") or (m or {}).get("name") or r["key"]
            if "#" in r["key"]:
                r["name"] += f"  (duplicate · Fleet #{f['id']})"
            r["online"] = bool((f and f["status"] == "online") or (m and m["online"]))
            out.append(r)
        out.sort(key=lambda r: (not r["online"], r["name"].lower()))
        return {"devices": out, "fleet_error": ferr, "mesh_error": merr,
                "groups": [{"id": g["_id"], "name": g["name"], "desc": g.get("desc")} for g in meshes]}
    return _cached("devices", 20, build)


def overview():
    d = devices()
    f = Fleet()
    def safe(fn, default=None):
        try:
            return fn()
        except MDMError:
            return default
    with ThreadPoolExecutor(4) as ex:
        summ = ex.submit(safe, lambda: f.get("/host_summary"), {})
        osv = ex.submit(safe, lambda: f.get("/os_versions", per_page=8, order_key="hosts_count", order_direction="desc"), {})
        vul = ex.submit(safe, lambda: f.get("/software/titles", per_page=1, vulnerable="true"), {})
        act = ex.submit(safe, lambda: f.get("/activities", per_page=12, order_key="created_at", order_direction="desc"), {})
        summ, osv, vul, act = summ.result(), osv.result(), vul.result(), act.result()
    devs = d["devices"]
    return {
        "counts": {"total": len(devs), "online": sum(1 for x in devs if x["online"]),
                   "fleet": sum(1 for x in devs if x.get("fleet")), "fleet_online": summ.get("online_count"),
                   "mesh": sum(1 for x in devs if x.get("mesh")), "mesh_online": sum(1 for x in devs if x.get("mesh") and x["mesh"]["online"]),
                   "both": sum(1 for x in devs if x.get("mesh") and x.get("fleet")),
                   "mdm_on": sum(1 for x in devs if x.get("fleet") and (x["fleet"]["mdm"] or "").startswith("On")),
                   "issues": sum(1 for x in devs if x.get("fleet") and x["fleet"]["issues"]),
                   "low_disk": sum(1 for x in devs if x.get("fleet") and (x["fleet"]["disk_free_pct"] or 100) < 15),
                   "vulnerable_software": vul.get("count", 0)},
        "os_versions": [{"name": o.get("name"), "hosts": o.get("hosts_count")} for o in (osv.get("os_versions") or [])][:8],
        "activities": [{"at": a.get("created_at"), "actor": a.get("actor_full_name") or a.get("actor_email") or "Fleet",
                        "type": a.get("type"), "details": a.get("details")} for a in (act.get("activities") or [])],
        "fleet_error": d["fleet_error"], "mesh_error": d["mesh_error"]}


def device(q):
    out = {}
    fid, nid = q.get("fleet"), q.get("mesh")
    if fid:
        fid = _int(fid)
        f = Fleet()
        with ThreadPoolExecutor(4) as ex:
            h = ex.submit(f.get, f"/hosts/{fid}")
            sw = ex.submit(lambda: f.get(f"/hosts/{fid}/software", per_page=500, order_key="name"))
            sc = ex.submit(lambda: f.get(f"/hosts/{fid}/scripts", per_page=100))
            ac = ex.submit(lambda: f.get(f"/hosts/{fid}/activities", per_page=25))
            dm = ex.submit(lambda: f.get(f"/hosts/{fid}/device_mapping"))
            h = h.result()["host"]
            def soft():
                try:
                    return sw.result().get("software") or []
                except MDMError:
                    return []
            sws = soft()
            out["fleet"] = {
                "id": h["id"], "name": h.get("display_name"), "hostname": h.get("hostname"), "status": h.get("status"),
                "os": h.get("os_version"), "build": h.get("build"), "ip": h.get("primary_ip"), "mac": h.get("primary_mac"),
                "public_ip": h.get("public_ip"), "vendor": h.get("hardware_vendor"), "model": h.get("hardware_model"),
                "serial": h.get("hardware_serial"), "cpu": h.get("cpu_brand"), "cores": h.get("cpu_logical_cores"),
                "memory": h.get("memory"), "disk_total": h.get("gigs_total_disk_space"), "disk_free": h.get("gigs_disk_space_available"),
                "disk_free_pct": h.get("percent_disk_space_available"), "uptime_s": (h.get("uptime") or 0) // 10 ** 9,
                "seen": h.get("seen_time"), "enrolled": h.get("last_enrolled_at"), "restarted": h.get("last_restarted_at"),
                "osquery": h.get("osquery_version"), "orbit": h.get("orbit_version"), "desktop": h.get("fleet_desktop_version"),
                "scripts_enabled": h.get("scripts_enabled"), "timezone": h.get("timezone"),
                "mdm": {k: (h.get("mdm") or {}).get(k) for k in ("enrollment_status", "server_url", "device_status", "pending_action", "connected_to_fleet")},
                "labels": [{"id": l["id"], "name": l["name"]} for l in h.get("labels") or []],
                "policies": [{"id": p["id"], "name": p["name"], "response": p.get("response"), "resolution": p.get("resolution")} for p in h.get("policies") or []],
                "users": [{"name": u.get("username"), "type": u.get("type"), "group": u.get("groupname")} for u in h.get("users") or []],
                "batteries": h.get("batteries") or [],
                "emails": [m.get("email") for m in (dm.result().get("device_mapping") or [])] if not dm.exception() else [],
                "software": [{"name": s.get("name"), "version": s.get("version") or ((s.get("installed_versions") or [{}])[0].get("version")),
                              "source": s.get("source"), "vulns": [v.get("cve") for v in (s.get("vulnerabilities") or [])] or
                              [c.get("cve") for iv in (s.get("installed_versions") or []) for c in (iv.get("vulnerabilities") or []) if isinstance(c, dict)] or
                              [c for iv in (s.get("installed_versions") or []) for c in (iv.get("vulnerabilities") or []) if isinstance(c, str)]}
                             for s in sws],
                "scripts": [{"id": s.get("script_id"), "name": s.get("name"), "last": s.get("last_execution")} for s in (sc.result().get("scripts") or [])] if not sc.exception() else [],
                "activities": [{"at": a.get("created_at"), "actor": a.get("actor_full_name") or "Fleet", "type": a.get("type"),
                                "details": a.get("details")} for a in (ac.result().get("activities") or [])] if not ac.exception() else []}
    if nid:
        nid = _nodeid(nid)
        def go(m):
            info = m.call("getDeviceDetails", match="getDeviceDetails", nodeids=[nid], type="json", timeout=12)
            ev = m.call("events", match="events", nodeid=nid, limit=40, timeout=12)
            return info, ev
        try:
            info, ev = with_mesh(go)
        except MDMError as e:
            info, ev = {}, {"events": []}
            out["mesh_error"] = str(e)
        node = next((x.get("mesh") for x in devices()["devices"] if x.get("mesh") and x["mesh"]["id"] == nid), None)
        data = info.get("data")
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except Exception:
                data = None
        item = next((x for x in (data or []) if isinstance(x, dict) and (x.get("node") or {}).get("_id") == nid), None) or {}
        nd = item.get("node") or {}
        det = {"security": nd.get("wsc"), "defender": nd.get("defender"), "logged_in": nd.get("lusers") or [],
               "accounts": sorted(set(nd.get("upnusers") or []))[:20], "pending": nd.get("pr") or [],
               "idle_s": nd.get("idletime"), "first_seen": nd.get("firstconnect"),
               "last_connect": (item.get("lastConnect") or {}).get("time"), "last_addr": (item.get("lastConnect") or {}).get("addr")}
        out["mesh"] = {**(node or {"id": nid}), "details": det,
                       "events": [{"at": e.get("time"), "msg": e.get("msg"), "user": e.get("username")} for e in (ev.get("events") or [])][:40],
                       "links": {k: f"{MESH_PUBLIC}/?viewmode={v}&gotonode={urllib.parse.quote(nid.split('/')[-1])}"
                                 for k, v in (("general", 10), ("desktop", 11), ("terminal", 12), ("files", 13), ("events", 16), ("console", 15))}}
    return out


def fleet_list(kind, q):
    f = Fleet()
    if kind == "policies":
        r = f.api("GET", "/global/policies", v1=True)
        return [{"id": p["id"], "name": p["name"], "query": p.get("query"), "description": p.get("description"),
                 "resolution": p.get("resolution"), "platform": p.get("platform"), "passing": p.get("passing_host_count"),
                 "failing": p.get("failing_host_count"), "updated": p.get("updated_at")} for p in (r.get("policies") or [])]
    if kind == "queries":
        r = f.get("/queries", per_page=500)
        return [{"id": x["id"], "name": x["name"], "query": x.get("query"), "description": x.get("description"),
                 "platform": x.get("platform"), "updated": x.get("updated_at")} for x in (r.get("queries") or [])]
    if kind == "scripts":
        r = f.get("/scripts", per_page=500)
        return [{"id": s["id"], "name": s["name"], "updated": s.get("updated_at")} for s in (r.get("scripts") or [])]
    if kind == "labels":
        r = f.get("/labels")
        return [{"id": l["id"], "name": l["name"], "description": l.get("description"), "type": l.get("label_type"),
                 "membership": l.get("label_membership_type"), "hosts": l.get("host_count"), "query": l.get("query")}
                for l in (r.get("labels") or []) if l.get("host_count") or l.get("label_type") != "builtin"]
    if kind == "software":
        r = f.get("/software/titles", per_page=100, page=_int(q.get("page", 0), 0, 1000), query=q.get("q", "")[:64],
                  vulnerable="true" if q.get("vulnerable") else None, order_key="hosts_count", order_direction="desc")
        return {"count": r.get("count"), "items": [{"id": s["id"], "name": s["name"], "hosts": s.get("hosts_count"), "source": s.get("source"),
                 "versions": [{"version": v.get("version"), "vulns": v.get("vulnerabilities") or []} for v in (s.get("versions") or [])][:6]}
                for s in (r.get("software_titles") or [])]}
    if kind == "vulnerabilities":
        r = f.get("/vulnerabilities", per_page=100, order_key="hosts_count", order_direction="desc", query=q.get("q", "")[:64])
        return {"count": r.get("count"), "items": [{"cve": v["cve"], "hosts": v.get("hosts_count"), "link": v.get("details_link"),
                 "published": v.get("cve_published")} for v in (r.get("vulnerabilities") or [])]}
    if kind == "activities":
        r = f.get("/activities", per_page=100, order_key="created_at", order_direction="desc")
        return [{"at": a.get("created_at"), "actor": a.get("actor_full_name") or a.get("actor_email") or "Fleet",
                 "type": a.get("type"), "details": a.get("details")} for a in (r.get("activities") or [])]
    if kind == "enroll":
        r = f.get("/spec/enroll_secret")
        return {"secrets": [{"secret": s["secret"], "created": s.get("created_at")} for s in (r.get("spec") or {}).get("secrets") or []],
                "fleet_url": FLEET_PUBLIC,
                "mdm_url": f"{FLEET_PUBLIC}/api/mdm/microsoft/discovery"}
    if kind == "script":
        sid = _int(q.get("id"))
        meta = f.get(f"/scripts/{sid}")
        try:
            req = urllib.request.Request(f.url + f"/api/latest/fleet/scripts/{sid}?alt=media",
                                         headers={"Authorization": "Bearer " + Fleet._token})
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read().decode(errors="replace")
        except Exception:
            body = None
        return {"id": sid, "name": meta.get("name"), "contents": body}
    if kind == "script_result":
        eid = q.get("exec", "")
        if not re.fullmatch(r"[0-9a-f-]{36}", eid):
            raise MDMError("Invalid execution id.")
        r = f.get(f"/scripts/results/{eid}")
        return {"exit_code": r.get("exit_code"), "output": r.get("output"), "message": r.get("message"),
                "host": r.get("host_name"), "runtime": r.get("runtime"), "pending": r.get("exit_code") is None}
    if kind == "mesh_agent":
        gid = q.get("group", "")
        if not re.fullmatch(r"mesh//[A-Za-z0-9@$_-]{20,100}", gid):
            raise MDMError("Invalid group.")
        mid = gid.split("/")[-1]
        return {"windows_x64": f"{MESH_PUBLIC}/meshagents?id=4&meshid={urllib.parse.quote(mid)}&installflags=0",
                "windows_x86": f"{MESH_PUBLIC}/meshagents?id=3&meshid={urllib.parse.quote(mid)}&installflags=0",
                "group": mid}
    raise MDMError("Unknown list.", 404)


# --------------------------------------------------------------------------- actions
class Actions:
    def __init__(self, actor, ip):
        self.actor, self.ip = actor, ip
        self.f = None

    @property
    def fleet(self):
        if self.f is None:
            self.f = Fleet()
        return self.f

    def log(self, action, target, **kw):
        if audit_cb:
            audit_cb(self.actor, self.ip, action, target, **kw)

    # ---------------- Fleet hosts
    def refetch(self, d):
        hid = _int(d.get("id"))
        self.fleet.api("POST", f"/hosts/{hid}/refetch")
        self.log("fleet.refetch", f"host {hid}")
        return {"ok": True}

    def delete_host(self, d):
        hid = _int(d.get("id"))
        h = self.fleet.get(f"/hosts/{hid}")["host"]
        if (d.get("confirm") or "").strip() != h.get("display_name"):
            raise MDMError(f"Type '{h.get('display_name')}' exactly to confirm.")
        self.fleet.api("DELETE", f"/hosts/{hid}")
        _bust("devices")
        self.log("fleet.host_delete", h.get("display_name"))
        return {"ok": True}

    def live_query(self, d):
        hid, sql = _int(d.get("id")), _text(d.get("sql"), "Query", 20000)
        end = time.time() + 75          # devices pick up live queries about once a minute; Fleet waits ~25 s per try
        while True:
            r = self.fleet.api("POST", f"/hosts/{hid}/query", {"query": sql}, timeout=70)
            if not (r.get("error") and "timeout" in r["error"]) or time.time() > end - 25:
                break
        self.log("fleet.live_query", f"host {hid}", sql=sql[:200])
        err = r.get("error")
        if err and "timeout" in err:
            err = ("The device didn't answer in time. Fleet devices here check for live queries about once a minute, "
                   "so just run it again. For longer jobs use Run script instead.")
        return {"rows": r.get("rows") or [], "error": err, "status": r.get("status")}

    def run_script(self, d):
        ids = [_int(x) for x in (d.get("host_ids") or [])][:200]
        if not ids:
            raise MDMError("Choose at least one device.")
        body = {}
        if d.get("script_id"):
            body["script_id"] = _int(d["script_id"])
        else:
            body["script_contents"] = _text(d.get("contents"), "Script", 10000)
        out = []
        for hid in ids:
            try:
                r = self.fleet.api("POST", "/scripts/run", {**body, "host_id": hid})
                out.append({"host_id": hid, "exec": r.get("execution_id")})
            except MDMError as e:
                out.append({"host_id": hid, "error": str(e)})
        self.log("fleet.script_run", f"{len(ids)} host(s)", script=body.get("script_id") or "ad-hoc")
        return {"runs": out}

    # ---------------- Fleet library
    def policy_save(self, d):
        body = {"name": _text(d.get("name"), "Name", 255), "query": _text(d.get("query"), "Query", 20000),
                "description": _text(d.get("description"), "Description", 2000, False),
                "resolution": _text(d.get("resolution"), "Resolution", 2000, False), "platform": "windows"}
        if d.get("id"):
            pid = _int(d["id"])
            self.fleet.api("PATCH", f"/global/policies/{pid}", body, v1=True)
            self.log("fleet.policy_update", body["name"])
            return {"id": pid}
        r = self.fleet.api("POST", "/global/policies", body, v1=True)
        self.log("fleet.policy_create", body["name"])
        return {"id": (r.get("policy") or {}).get("id")}

    def policy_delete(self, d):
        pid = _int(d.get("id"))
        self.fleet.api("POST", "/global/policies/delete", {"ids": [pid]}, v1=True)
        self.log("fleet.policy_delete", f"policy {pid}")
        return {"ok": True}

    def query_save(self, d):
        body = {"name": _text(d.get("name"), "Name", 255), "query": _text(d.get("query"), "Query", 20000),
                "description": _text(d.get("description"), "Description", 2000, False), "platform": "windows"}
        if d.get("id"):
            qid = _int(d["id"])
            self.fleet.api("PATCH", f"/queries/{qid}", body)
            self.log("fleet.query_update", body["name"])
            return {"id": qid}
        r = self.fleet.api("POST", "/queries", body)
        self.log("fleet.query_create", body["name"])
        return {"id": (r.get("query") or {}).get("id")}

    def query_delete(self, d):
        qid = _int(d.get("id"))
        self.fleet.api("DELETE", f"/queries/id/{qid}")
        self.log("fleet.query_delete", f"query {qid}")
        return {"ok": True}

    def script_upload(self, d):
        name = _text(d.get("name"), "File name", 120)
        if not re.fullmatch(r"[A-Za-z0-9 ._()-]+\.(ps1|bat|cmd)", name):
            raise MDMError("Script name must end in .ps1 (Windows PowerShell).")
        body = _text(d.get("contents"), "Script", 500000).replace("\r\n", "\n")
        b = "----gaa" + secrets.token_hex(12)
        payload = (f"--{b}\r\nContent-Disposition: form-data; name=\"script\"; filename=\"{name}\"\r\n"
                   f"Content-Type: application/octet-stream\r\n\r\n").encode() + body.encode() + f"\r\n--{b}--\r\n".encode()
        r = self.fleet.api("POST", "/scripts", None, raw_body=payload, ctype=f"multipart/form-data; boundary={b}")
        self.log("fleet.script_upload", name)
        return {"id": r.get("script_id")}

    def script_delete(self, d):
        sid = _int(d.get("id"))
        self.fleet.api("DELETE", f"/scripts/{sid}")
        self.log("fleet.script_delete", f"script {sid}")
        return {"ok": True}

    def label_save(self, d):
        name = _text(d.get("name"), "Name", 255)
        body = {"name": name, "description": _text(d.get("description"), "Description", 2000, False)}
        if d.get("hosts") is not None:          # manual label: list of host ids
            body["host_ids"] = [_int(x) for x in d["hosts"]][:5000]
        else:
            body["query"], body["platform"] = _text(d.get("query"), "Query", 20000), "windows"
        if d.get("id"):
            lid = _int(d["id"])
            body.pop("query", None)
            body.pop("platform", None)
            self.fleet.api("PATCH", f"/labels/{lid}", body)
            self.log("fleet.label_update", name)
            return {"id": lid}
        r = self.fleet.api("POST", "/labels", body)
        self.log("fleet.label_create", name)
        return {"id": (r.get("label") or {}).get("id")}

    def label_delete(self, d):
        lid = _int(d.get("id"))
        self.fleet.api("DELETE", f"/labels/id/{lid}")
        self.log("fleet.label_delete", f"label {lid}")
        return {"ok": True}

    # ---------------- MeshCentral
    def mesh_power(self, d):
        ids = [_nodeid(x) for x in (d.get("nodeids") or [])][:200]
        act = d.get("action")
        if not ids:
            raise MDMError("Choose at least one device.")
        if act not in ("wake", "off", "restart", "sleep"):
            raise MDMError("Unknown power action.")
        if act != "wake" and (d.get("confirm") or "").strip().upper() != act.upper():
            raise MDMError(f"Type {act.upper()} to confirm.")
        def go(m):
            if act == "wake":
                m.send("wakedevices", nodeids=ids)
            else:
                m.send("poweraction", nodeids=ids, actiontype={"off": 2, "restart": 3, "sleep": 4}[act])
            time.sleep(0.5)
        with_mesh(go)
        self.log(f"mesh.power_{act}", f"{len(ids)} device(s)", nodes=[i.split("/")[-1][:12] for i in ids][:20])
        return {"ok": True}

    def mesh_session(self, d):
        """Short-lived MeshCentral link for one device, opened inside the dashboard (desktop / terminal / files).
        Uses the dashboard's MeshCentral account (login cookie, 1 hour max) — only unlocked dashboard admins reach this."""
        nid = _nodeid(d.get("id"))
        mode = d.get("mode") if d.get("mode") in ("desktop", "terminal", "files") else "desktop"
        view = {"desktop": 11, "terminal": 12, "files": 13}[mode]
        path = (f"/?login={urllib.parse.quote(_mesh_web_cookie(), safe='')}&node={urllib.parse.quote(nid.split('/')[-1], safe='')}"
                f"&viewmode={view}&hide=31")
        url = MESH_PUBLIC + path
        self.log("mesh.session." + mode, nid.split("/")[-1][:12], name=str(d.get("name") or "")[:80])
        # node= (not gotonode=): MeshCentral 1.2.5 picks the device server-side from node=, and drops gotonode when
        # the same request signs in with ?login=, which left the terminal with no device ("Connect" did nothing).
        # "path" is opened on the dashboard's own host, port 4443 (nginx → MeshCentral), so the session is same-site
        # with the dashboard and MeshCentral's Lax session cookie works inside the frame. "url" is the public fallback.
        return {"url": url, "path": path, "mode": mode}

    def mesh_toast(self, d):
        ids = [_nodeid(x) for x in (d.get("nodeids") or [])][:500]
        title, msg = _text(d.get("title"), "Title", 120, False) or "IT Department", _text(d.get("msg"), "Message", 1000)
        r = with_mesh(lambda m: m.call("toast", nodeids=ids, title=title, msg=msg, timeout=10))
        self.log("mesh.toast", f"{len(ids)} device(s)", title=title)
        return {"result": r.get("result", "ok")}

    def mesh_run(self, d):
        ids = [_nodeid(x) for x in (d.get("nodeids") or [])][:50]
        if not ids:
            raise MDMError("Choose at least one device.")
        cmds = _text(d.get("cmds"), "Command", 20000)
        typ = {"cmd": 1, "powershell": 2}.get(d.get("shell"), 2)
        def go(m):
            pend = {}
            for nid in ids:
                pend[m.send("runcommands", nodeids=[nid], type=typ, cmds=cmds, runAsUser=0, reply=True)] = nid
            res, end = {}, time.time() + 60
            while pend and time.time() < end:
                msg = m.wait(lambda x: x.get("responseid") in pend, timeout=end - time.time())
                if msg is None:
                    break
                nid = pend.pop(msg["responseid"])
                res[nid] = {"output": msg.get("result")}
            for rid, nid in pend.items():
                res[nid] = {"output": None, "error": "No reply within 60 s (device offline or command still running)."}
            return res
        out = with_mesh(go)
        self.log("mesh.run", f"{len(ids)} device(s)", shell=d.get("shell"), cmd=cmds[:200])
        return {"results": out}

    def mesh_fs(self, d):
        """Files on a PC through its MeshCentral agent (the dashboard's "This device → My PC"). Read-only:
        op "ls"  — drives (path "") or one folder's entries;  op "send" — the agent uploads one file to a one-time dashboard URL.
        The path travels base64-encoded so nothing in it can change the command. as_user=1 runs as the signed-in Windows user."""
        nid = _nodeid(d.get("nodeid"))
        op = d.get("op")
        path = str(d.get("path") or "")[:1024]
        b64 = base64.b64encode(path.encode("utf-8")).decode()
        if op == "ls":
            ps = ("$ErrorActionPreference='Stop'; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "'));"
                  "if(-not $p){ $o=Get-PSDrive -PSProvider FileSystem | ForEach-Object { [pscustomobject]@{n=$_.Root;d=1;s=$_.Used;f=$_.Free;l=$_.Description;t=0} } }"
                  "else { $o=Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Select-Object -First 3000 | ForEach-Object { [pscustomobject]@{n=$_.Name;d=[int]$_.PSIsContainer;s=$(if($_.PSIsContainer){0}else{$_.Length});"
                  "t=[int64](($_.LastWriteTimeUtc - [datetime]'1970-01-01').TotalSeconds);h=[int](($_.Attributes -band 6) -ne 0)} } };"
                  "'NEXUSFS' + (ConvertTo-Json @($o) -Compress -Depth 2)")
        elif op == "read":                        # one piece of a file, base64 (the dashboard asks piece by piece)
            off, ln = max(0, int(d.get("offset") or 0)), min(3 * 2**20, max(1, int(d.get("length") or 2**21)))
            ps = ("$ErrorActionPreference='Stop'; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "'));"
                  "$fs=[IO.File]::Open($p,'Open','Read','ReadWrite'); try { $sz=$fs.Length; [void]$fs.Seek(" + str(off) + ",'Begin'); $buf=New-Object byte[] " + str(ln) + ";"
                  "$n=$fs.Read($buf,0,$buf.Length) } finally { $fs.Close() };"
                  "'NEXUSFS{\"size\":' + $sz + ',\"n\":' + $n + ',\"b\":\"' + [Convert]::ToBase64String($buf,0,$n) + '\"}'")
        elif op == "send":
            url = str(d.get("url") or "")
            if not _NS.public_url or not re.match("^" + re.escape(_NS.public_url) + r"/app/api/mypc/drop/[A-Za-z0-9_-]{30,80}$", url):
                raise MDMError("Bad upload address.")
            ps = ("$ErrorActionPreference='Stop'; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "'));"
                  "$f=Get-Item -LiteralPath $p; if($f.PSIsContainer){ throw 'That is a folder.' }; if($f.Length -gt 95MB){ throw 'Over 95 MB - copy it another way.' };"
                  "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue';"
                  "Invoke-WebRequest -UseBasicParsing -Method Put -Uri '" + url + "' -InFile $p -ContentType 'application/octet-stream' | Out-Null; 'NEXUSFS{\"ok\":1,\"size\":' + $f.Length + '}'")
        else:
            raise MDMError("Unknown file operation.")
        run_as = 2 if d.get("as_user") else 0
        def go(m):
            rid = m.send("runcommands", nodeids=[nid], type=2, cmds=ps, runAsUser=run_as, reply=True)
            return m.wait(lambda x: x.get("responseid") == rid, timeout=120 if op in ("send", "read") else 40)
        r = with_mesh(go)
        if r is None:
            raise MDMError("The PC didn't answer — is it switched on and online?", 504)
        out = str(r.get("result") or "")
        i = out.find("NEXUSFS")
        if i < 0:
            msg = re.sub(r"\s+", " ", out).strip()[:300] or "No answer from the agent."
            raise MDMError(msg.replace("Get-ChildItem : ", "").replace("Get-Item : ", ""), 400)
        try:
            data = json.loads(out[i + 7:].strip() or "[]")
        except ValueError:
            raise MDMError("The PC sent something unexpected.", 502)
        if op != "read" or not int(d.get("offset") or 0):
            self.log("mesh.fs", nid.split("/")[-1][:12], op=op, path=path[:200])
        return {"items": data} if op == "ls" else data

    def mesh_edit(self, d):
        nid = _nodeid(d.get("nodeid"))
        body = {"nodeid": nid}
        if "name" in d:
            body["name"] = _text(d.get("name"), "Name", 64)
        if "desc" in d:
            body["desc"] = _text(d.get("desc"), "Description", 1024, False)
        if "tags" in d:
            body["tags"] = [_text(t, "Tag", 64) for t in (d.get("tags") or []) if str(t).strip()][:20]
        r = with_mesh(lambda m: m.call("changedevice", timeout=10, **body))
        if r.get("result") not in (None, "ok", "OK"):
            raise MDMError(f"MeshCentral: {r.get('result')}")
        _bust("devices")
        self.log("mesh.edit", nid.split("/")[-1][:12], fields=[k for k in body if k != "nodeid"])
        return {"ok": True}

    def mesh_delete(self, d):
        nid = _nodeid(d.get("nodeid"))
        node = next((x.get("mesh") for x in devices()["devices"] if x.get("mesh") and x["mesh"]["id"] == nid), None)
        if not node:
            raise MDMError("Device not found.", 404)
        if (d.get("confirm") or "").strip() != node["name"]:
            raise MDMError(f"Type '{node['name']}' exactly to confirm.")
        with_mesh(lambda m: m.call("removedevices", nodeids=[nid], timeout=10))
        _bust("devices")
        self.log("mesh.delete", node["name"])
        return {"ok": True}

    # ---------------- MeshCentral device tools (changes)
    def mesh_pskill(self, d):
        nid, pid = _nodeid(d.get("nodeid")), _int(d.get("pid"))
        if pid <= 4:
            raise MDMError("That is a core Windows process.")
        name = _text(d.get("name"), "Process", 260, False)
        if name.lower() in ("csrss.exe", "wininit.exe", "winlogon.exe", "lsass.exe", "smss.exe", "services.exe", "meshagent.exe", "system", "registry"):
            raise MDMError(f"{name} is a core Windows process (or the remote agent itself) and can't be ended from here.")
        with_mesh(lambda m: (m.send("msg", type="pskill", nodeid=nid, value=pid), time.sleep(0.4)))
        self.log("mesh.pskill", nid.split("/")[-1][:12], pid=pid, name=name)
        return {"ok": True}

    def mesh_service(self, d):
        nid, name, act = _nodeid(d.get("nodeid")), str(d.get("name") or ""), d.get("do")
        if not _SVC_RE.match(name) or act not in ("start", "stop", "restart"):
            raise MDMError("Bad service request.")
        if name.lower() in ("mesh agent", "meshagent") and act != "start":
            raise MDMError("Stopping the remote agent from here would cut the connection to this device.")
        typ = {"start": "serviceStart", "stop": "serviceStop", "restart": "serviceRestart"}[act]
        with_mesh(lambda m: (m.send("msg", type=typ, nodeid=nid, serviceName=name), time.sleep(0.6)))
        self.log("mesh.service_" + act, nid.split("/")[-1][:12], service=name)
        return {"ok": True}

    def mesh_msgbox(self, d):
        ids = [_nodeid(x) for x in (d.get("nodeids") or [])][:200]
        if not ids:
            raise MDMError("Choose at least one device.")
        title, msg = _text(d.get("title"), "Title", 120, False) or "IT Department", _text(d.get("msg"), "Message", 2000)
        mins = max(1, min(240, _int(d.get("minutes") or 10)))
        def go(m):
            for nid in ids:
                m.send("msg", type="messagebox", nodeid=nid, title=title, msg=msg, timeout=mins * 60000)
            time.sleep(0.4)
        with_mesh(go)
        self.log("mesh.messagebox", f"{len(ids)} device(s)", title=title)
        return {"ok": True}

    def mesh_openurl(self, d):
        nid, url = _nodeid(d.get("nodeid")), _text(d.get("url"), "Address", 2000)
        if not re.match(r"^https?://[^\s]+$", url):
            raise MDMError("Only http:// or https:// addresses.")
        with_mesh(lambda m: (m.send("msg", type="openUrl", nodeid=nid, url=url), time.sleep(0.4)))
        self.log("mesh.openurl", nid.split("/")[-1][:12], url=url[:200])
        return {"ok": True}

    def mesh_notes(self, d):
        nid, notes = _nodeid(d.get("nodeid")), _text(d.get("notes"), "Notes", 20000, False)
        with_mesh(lambda m: (m.send("setNotes", id=nid, notes=urllib.parse.quote(notes, safe="")), time.sleep(0.4)))
        self.log("mesh.notes", nid.split("/")[-1][:12], chars=len(notes))
        return {"ok": True}

    def mesh_share(self, d):
        """Guest link for remote support: one device, one kind of access, limited time, optional consent prompt."""
        nid = _nodeid(d.get("nodeid"))
        guest = _text(d.get("guest"), "Guest name", 64)
        kind = d.get("kind") if d.get("kind") in ("desktop", "terminal", "files") else "desktop"
        hours = max(1, min(168, _int(d.get("hours") or 1)))
        p = {"terminal": 1, "desktop": 2, "files": 4}[kind]
        consent = 0
        if d.get("ask", True):
            consent = {"terminal": 0x02 | 0x10, "desktop": 0x01 | 0x08, "files": 0x04 | 0x20}[kind] | 0x40   # notify + prompt + toolbar
        r = with_mesh(lambda m: m.call("createDeviceShareLink", match="createDeviceShareLink", timeout=15, nodeid=nid, guestname=guest, p=p,
                                       expire=hours * 60, consent=consent, viewOnly=bool(d.get("view_only"))))
        if r.get("result") not in (None, "ok", "OK") and not r.get("url"):
            raise MDMError(f"MeshCentral: {r.get('result')}")
        self.log("mesh.share_create", nid.split("/")[-1][:12], guest=guest, kind=kind, hours=hours, view_only=bool(d.get("view_only")))
        return {"url": r.get("url"), "expire": r.get("expireTime")}

    def mesh_share_remove(self, d):
        nid, pid = _nodeid(d.get("nodeid")), _text(d.get("id"), "Share", 200)
        with_mesh(lambda m: (m.send("removeDeviceShare", nodeid=nid, publicid=pid), time.sleep(0.4)))
        self.log("mesh.share_remove", nid.split("/")[-1][:12], share=pid[:20])
        return {"ok": True}

    def mesh_move(self, d):
        ids = [_nodeid(x) for x in (d.get("nodeids") or [])][:500]
        mid = str(d.get("meshid") or "")
        if not ids or not re.match(r"^mesh//[A-Za-z0-9@$_-]{20,}$", mid):
            raise MDMError("Choose devices and a target group.")
        with_mesh(lambda m: (m.send("changeDeviceMesh", nodeids=ids, meshid=mid), time.sleep(0.8)))
        _bust("devices")
        self.log("mesh.move", f"{len(ids)} device(s)", group=mid.split("/")[-1][:12])
        return {"ok": True}

    def mesh_group_save(self, d):
        name, desc = _text(d.get("name"), "Group name", 64), _text(d.get("desc"), "Description", 1024, False)
        if d.get("id"):
            mid = str(d["id"])
            if not re.match(r"^mesh//[A-Za-z0-9@$_-]{20,}$", mid):
                raise MDMError("Bad group.")
            r = with_mesh(lambda m: m.call("editmesh", timeout=12, meshid=mid, meshname=name, desc=desc))
            self.log("mesh.group_edit", name)
        else:
            r = with_mesh(lambda m: m.call("createmesh", timeout=12, meshname=name, meshtype=2, desc=desc))
            self.log("mesh.group_create", name)
        if r.get("result") not in (None, "ok", "OK"):
            raise MDMError(f"MeshCentral: {r.get('result')}")
        _bust("devices")
        return {"ok": True}

    def mesh_group_delete(self, d):
        mid = str(d.get("id") or "")
        g = next((x for x in mesh_groups({})["groups"] if x["id"] == mid), None)
        if not g:
            raise MDMError("Group not found.", 404)
        if g["devices"]:
            raise MDMError(f"Move or remove the {g['devices']} device(s) in '{g['name']}' first.")
        if (d.get("confirm") or "").strip() != g["name"]:
            raise MDMError(f"Type '{g['name']}' exactly to confirm.")
        with_mesh(lambda m: m.call("deletemesh", timeout=12, meshid=mid, meshname=g["name"]))
        _bust("devices")
        self.log("mesh.group_delete", g["name"])
        return {"ok": True}

    def mesh_invite(self, d):
        mid = str(d.get("meshid") or "")
        if not re.match(r"^mesh//[A-Za-z0-9@$_-]{20,}$", mid):
            raise MDMError("Bad group.")
        hours = max(1, min(720, _int(d.get("hours") or 24)))
        r = with_mesh(lambda m: m.call("createInviteLink", match="createInviteLink", timeout=12, meshid=mid, expire=hours, flags=0, agents=0))
        if not r.get("url"):
            raise MDMError(f"MeshCentral: {r.get('result') or 'no link returned'}")
        self.log("mesh.invite", mid.split("/")[-1][:12], hours=hours)
        return {"url": r["url"], "hours": hours}

    def refresh(self, d):
        _bust()
        return {"ok": True}


# --------------------------------------------------------------------------- MeshCentral device tools (read)
_SVC_RE = re.compile(r"^[A-Za-z0-9_.$@ -]{1,120}$")


def _agent(m, nid, typ, timeout=25, **kw):
    """Ask one agent something through MeshCentral ("msg" relay) and wait for its answer of the same type."""
    m.send("msg", type=typ, nodeid=nid, **kw)
    r = m.wait(lambda x: x.get("action") == "msg" and x.get("type") == typ and x.get("nodeid") == nid, timeout)
    if r is None:
        raise MDMError("The device didn't answer (offline, or the agent is busy). Try again.", 504)
    v = r.get("value", r.get("data"))
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except Exception:
            pass
    return v


def mesh_ps(q):
    nid = _nodeid((q.get("id") or [""])[0] if isinstance(q.get("id"), list) else q.get("id"))
    v = with_mesh(lambda m: _agent(m, nid, "ps"))
    items = list(v.values()) if isinstance(v, dict) else (v or [])
    out = [{"pid": int(x.get("pid") or 0), "name": x.get("cmd") or "", "path": x.get("path") or "", "user": x.get("user") or ""}
           for x in items if isinstance(x, dict)]
    return {"processes": sorted(out, key=lambda x: x["name"].lower())}


def mesh_services(q):
    nid = _nodeid((q.get("id") or [""])[0] if isinstance(q.get("id"), list) else q.get("id"))
    v = with_mesh(lambda m: _agent(m, nid, "services"))
    out = []
    for x in v or []:
        st = x.get("status") or {}
        out.append({"name": x.get("name"), "display": x.get("displayName") or x.get("name"), "state": (st.get("state") or "").title(),
                    "pid": st.get("pid") or 0, "start": x.get("startType") or "", "user": x.get("user") or "",
                    "can_stop": "SERVICE_ACCEPT_STOP" in (st.get("controlsAccepted") or []) or bool(st.get("pid"))})
    return {"services": sorted(out, key=lambda x: (x["state"] != "Running", (x["display"] or "").lower()))}


def mesh_info(q):
    """Hardware, OS, TPM, network, power timeline, last connect, notes and active share links of one device."""
    nid = _nodeid((q.get("id") or [""])[0] if isinstance(q.get("id"), list) else q.get("id"))
    def go(m):
        out = {}
        for key, act, kw in (("sys", "getsysinfo", {"nodeid": nid}), ("net", "getnetworkinfo", {"nodeid": nid}),
                             ("last", "lastconnect", {"nodeid": nid}), ("power", "powertimeline", {"nodeid": nid}),
                             ("notes", "getNotes", {"id": nid}), ("shares", "deviceShares", {"nodeid": nid})):
            try:
                out[key] = m.call(act, match=act, timeout=12, **kw)
            except MDMError:
                out[key] = {}
        return out
    r = with_mesh(go)
    hw = (r["sys"].get("hardware") or {})
    win, ids = hw.get("windows") or {}, hw.get("identifiers") or {}
    osi = win.get("osinfo") or {}
    mem = [{"size": int(x.get("Capacity") or 0), "slot": x.get("DeviceLocator") or x.get("BankLabel"), "maker": x.get("Manufacturer"),
            "speed": x.get("Speed") or x.get("ConfiguredClockSpeed")} for x in (win.get("memory") or []) if isinstance(x, dict)]
    cpus = [{"name": x.get("Name"), "cores": x.get("NumberOfCores"), "threads": x.get("NumberOfLogicalProcessors"), "mhz": x.get("MaxClockSpeed")}
            for x in (win.get("cpu") or []) if isinstance(x, dict)]
    gpus = [x.get("Name") for x in (win.get("gpu") or []) if isinstance(x, dict) and x.get("Name")]
    drives = [{"model": x.get("Model") or x.get("Caption"), "size": int(x.get("Size") or 0), "iface": x.get("InterfaceType")}
              for x in (win.get("drives") or []) if isinstance(x, dict)]
    vols = [{"letter": k, "size": int((v or {}).get("size") or 0), "free": int((v or {}).get("sizeremaining") or (v or {}).get("free") or 0),
             "fs": (v or {}).get("type"), "label": (v or {}).get("name"), "bitlocker": (v or {}).get("protectionStatus") or (v or {}).get("volumeStatus")}
            for k, v in (win.get("volumes") or {}).items()] if isinstance(win.get("volumes"), dict) else []
    nets = []
    for ifn, addrs in ((r["net"].get("netif2") or {}).items()):
        if not isinstance(addrs, list) or ifn.lower().startswith("loopback"):
            continue
        v4 = [a.get("address") for a in addrs if a.get("family") == "IPv4"]
        nets.append({"name": ifn, "ipv4": v4, "mac": next((a.get("mac") for a in addrs if a.get("mac") and a.get("mac") != "00:00:00:00:00:00"), ""),
                     "status": next((a.get("status") for a in addrs if a.get("status")), ""), "speed": next((a.get("speed") for a in addrs if a.get("speed")), None),
                     "gateway": next((a.get("gateway") for a in addrs if a.get("gateway")), "")})
    notes = r["notes"].get("notes")
    try:
        notes = urllib.parse.unquote(notes) if isinstance(notes, str) else ""
    except Exception:
        notes = notes or ""
    return {
        "bios": {k: ids.get(k) for k in ("bios_vendor", "bios_version", "bios_date", "bios_mode", "board_vendor", "board_name", "product_name", "product_uuid", "cpu_name")},
        "os": {k: osi.get(k) for k in ("Caption", "Version", "BuildNumber", "OSArchitecture", "InstallDate", "LastBootUpTime", "RegisteredUser", "Organization", "SerialNumber", "Locale")},
        "memory": mem, "cpu": cpus, "gpu": gpus, "drives": drives, "volumes": vols, "tpm": hw.get("tpm") or {}, "dns": (hw.get("network") or {}).get("dns") or [],
        "pending_reboot": r["sys"].get("pendingReboot"), "agent": hw.get("agentvers") or {}, "net": nets,
        "last": {"time": r["last"].get("time"), "addr": r["last"].get("addr")}, "power": r["power"].get("timeline") or [],
        "notes": notes, "shares": [{"id": x.get("publicid") or x.get("_id"), "guest": x.get("guestName"), "url": x.get("url"), "p": x.get("p"),
                                    "start": x.get("startTime"), "expire": x.get("expireTime"), "consent": x.get("consent"), "view_only": x.get("viewOnly")}
                                   for x in (r["shares"].get("deviceShares") or [])]}


def mesh_groups(q):
    def go(m):
        meshes = m.call("meshes", match="meshes")["meshes"]
        nodes = m.call("nodes", match="nodes")["nodes"]
        return meshes, nodes
    meshes, nodes = with_mesh(go)
    out = []
    for g in meshes:
        lst = nodes.get(g["_id"]) or []
        short = g["_id"].split("/")[-1]
        out.append({"id": g["_id"], "name": g.get("name"), "desc": g.get("desc") or "", "devices": len(lst),
                    "online": sum(1 for n in lst if mesh_conn(n)["agent"]), "users": len([k for k in (g.get("links") or {}) if k.startswith("user/")]),
                    "downloads": {"Windows 64-bit installer (.exe)": f"{MESH_PUBLIC}/meshagents?id=4&meshid={urllib.parse.quote(short, safe='')}&installflags=0",
                                  "Windows 64-bit, background only (no tray icon)": f"{MESH_PUBLIC}/meshagents?id=4&meshid={urllib.parse.quote(short, safe='')}&installflags=2",
                                  "Windows 32-bit installer (.exe)": f"{MESH_PUBLIC}/meshagents?id=3&meshid={urllib.parse.quote(short, safe='')}&installflags=0"}})
    return {"groups": sorted(out, key=lambda x: x["name"].lower())}


def mesh_events(q):
    nid = q.get("id")
    nid = nid[0] if isinstance(nid, list) else nid
    lim = max(10, min(500, _int((q.get("limit") or ["100"])[0] if isinstance(q.get("limit"), list) else q.get("limit") or 100)))
    kw = {"limit": lim}
    if nid:
        kw["nodeid"] = _nodeid(nid)
    r = with_mesh(lambda m: m.call("events", match="events", timeout=15, **kw))
    return {"events": [{"time": e.get("time"), "msg": e.get("msg"), "user": (e.get("username") or e.get("userid") or "").split("/")[-1],
                        "node": (e.get("nodeid") or "").split("/")[-1][:10], "action": e.get("action") or e.get("etype")} for e in (r.get("events") or [])]}


GET_ROUTES = {"overview": lambda q: overview(), "devices": lambda q: devices(), "device": device,
              "list": lambda q: fleet_list(q.get("kind", ""), q),
              "mesh/ps": mesh_ps, "mesh/services": mesh_services, "mesh/info": mesh_info, "mesh/groups": mesh_groups, "mesh/events": mesh_events}
POST_ROUTES = {"fleet/refetch": "refetch", "fleet/delete": "delete_host", "fleet/query": "live_query",
               "fleet/script/run": "run_script", "fleet/policy/save": "policy_save", "fleet/policy/delete": "policy_delete",
               "fleet/savedquery/save": "query_save", "fleet/savedquery/delete": "query_delete",
               "fleet/script/upload": "script_upload", "fleet/script/delete": "script_delete",
               "fleet/label/save": "label_save", "fleet/label/delete": "label_delete",
               "mesh/power": "mesh_power", "mesh/toast": "mesh_toast", "mesh/run": "mesh_run", "mesh/fs": "mesh_fs",
               "mesh/edit": "mesh_edit", "mesh/session": "mesh_session", "mesh/delete": "mesh_delete", "refresh": "refresh",
               "mesh/pskill": "mesh_pskill", "mesh/service": "mesh_service", "mesh/msgbox": "mesh_msgbox", "mesh/openurl": "mesh_openurl",
               "mesh/notes": "mesh_notes", "mesh/share": "mesh_share", "mesh/share/remove": "mesh_share_remove", "mesh/move": "mesh_move",
               "mesh/group/save": "mesh_group_save", "mesh/group/delete": "mesh_group_delete", "mesh/invite": "mesh_invite"}
