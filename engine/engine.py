#!/usr/bin/python3 -I
"""NEXUS-GRID console engine — runs the admin-console back ends (AD, Windows/Android MDM, VPN, Proxmox servers, assets, FOG,
terminal targets, TrueNAS, downloads, Cloudflare, Entra, IP scanner, Vault, PBX, Arch apps) for the new web app.

The new app (nexus-app) does sign-in, permissions, the password unlock and auditing, then calls us on 127.0.0.1:8201 with
a shared key. We run as the same sandboxed identity and credentials as the old portal (systemd unit nexus-consoles), and
reuse its modules unchanged from /opt/nexus-grid/engine/modules, so both dashboards behave identically during the move.

Request:  GET|POST /<area>/<route>?query     body: JSON
Headers:  X-Engine-Key, X-Nexus-User, X-Nexus-IP, X-Nexus-Scope (JSON list of OU DNs, AD delegates only),
          X-Nexus-Tenants (JSON list, Entra only, absent = all), X-Nexus-Pw (base64, AD console only)
"""
import base64, hmac, importlib.util, json, os, pty, re, select, shutil, signal, sys, threading, time, traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
PORTAL = os.path.join(HERE, "modules")
sys.path.insert(0, PORTAL)
sys.path.insert(1, HERE)
sys.path.insert(2, os.environ.get("NEXUS_COMMON", os.path.join(os.path.dirname(HERE), "common")))
from nexus_settings import S, core_env  # noqa: E402
KEY = core_env().get("ENGINE_KEY", "")
CA_FILE = S.get("directory", "LDAP_CA") or None          # None: the system's trusted certificates


def _load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(PORTAL, name + ".py"))
    m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m
    spec.loader.exec_module(m)
    return m


def log(msg, **kw):
    print(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": msg, **kw}), flush=True)


ad_admin = _load("ad_admin")
import consoles  # noqa: E402  (shared helpers of the old portal)
mdm_admin = _load("mdm_admin")
MODS = {}
# engine area -> module (catalog/modules.json "engine"); consoles still tied to the original deployment stay off
ENGINE_OWNER = {a: mid for mid, m in S.catalog.items() for a in m.get("engine", [])}
NOT_PORTED = {"apps", "hosts", "posture", "ai", "kasm", "automation", "lanwatch", "terminal"}   # next releases
for area, mod, pre in [("android", "android_admin", "android."), ("vpn", "vpn_admin", "vpn."), ("apps", "arch_admin", "arch."),
                       ("servers", "servers_admin", "mesh.session"), ("assets", "assets_admin", "assets."), ("fog", "fog_admin", "fog."),
                       ("terminal", "terminal_admin", "terminal."), ("truenas", "truenas_admin", "truenas."),
                       ("downloads", "downloads_admin", "downloads."), ("cloudflare", "cloudflare_admin", "cloudflare."),
                       ("netscan", "netscan_admin", "netscan."), ("firewall", "opnsense_admin", "firewall."), ("certs", "certs_admin", "certs."), ("vault", "vault_admin", "vault."),
                       ("pbx", "pbx_admin", "pbx."), ("print", "print_admin", "print."), ("paperless", "paperless_admin", "paperless."), ("wifi", "wifi_admin", "wifi."), ("ipam", "ipam_admin", "ipam."), ("jobs", "jobs_admin", "jobs."), ("power", "power_admin", "power."), ("ai", "ai_admin", "ai."), ("automation", "n8n_admin", "automation."), ("lanwatch", "lanwatch_admin", "lanwatch."), ("kasm", "kasm_admin", "kasm."), ("hosts", "hosts_admin", "hosts."), ("authentik", "sso_admin", "authentik."), ("posture", "posture_admin", "posture.")]:
    owner = ENGINE_OWNER.get(area)
    if area in NOT_PORTED or not owner or not S.full(owner):
        continue                                    # module switched off, link-only provider, or not in this release
    try:
        MODS[area] = (__import__(mod), pre)
    except Exception as e:                          # one broken console must not take the others down
        log("engine_module_failed", area=area, error=f"{type(e).__name__}: {e}"[:300])


def _audit(actor, ip, action, target, **kw):
    rec = {"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "actor": actor, "ip": ip, "action": action, "target": target, **kw}
    with ad_admin._alock:
        ad_admin.audit.appendleft(rec)
    log("console_change", **{k: v for k, v in rec.items() if k != "ts"})


mdm_admin.audit_cb = _audit
consoles.audit_cb = _audit


# ---- onboarding (portal/onboard.py, unchanged): HR invites, the joiner's public form, the runner queue
try:
    import onboard
    from ldap3.utils.conv import escape_filter_chars as _esc
    import re as _re

    def _taken(names):
        names = [n for n in names if _re.match(r"^[a-z0-9._-]{1,64}$", n or "")]
        if not names:
            return set()
        c = consoles.directory_conn()
        if c is None:
            raise ValueError("directory_unavailable")
        try:
            f = "".join(f"(sAMAccountName={_esc(n)})(userPrincipalName={_esc(n)}@*)(mail={_esc(n)}@*)(proxyAddresses=smtp:{_esc(n)}@*)" for n in names)
            c.search(consoles.base_dn(), f"(|{f})", attributes=["sAMAccountName", "userPrincipalName", "mail"])
            used = set()
            for e in c.entries:
                for a in ("sAMAccountName", "userPrincipalName", "mail"):
                    v = str(getattr(e, a, "") or "").lower()
                    if v:
                        used.add(v.split("@")[0])
            return {n for n in names if n.lower() in used}
        finally:
            c.unbind()
    onboard.LDAP_TAKEN = _taken

    def _same_person(first, last, display, employee_id, username):
        """People already in AD who look like this joiner (same name either way round, or same employee ID) — the account
        being created (same username) is ignored. Read-only, same bind as _taken."""
        ors = []
        if first and last:
            ors += [f"(&(givenName={_esc(first)})(sn={_esc(last)}))", f"(&(givenName={_esc(last)})(sn={_esc(first)}))"]
        if display:
            ors.append(f"(displayName={_esc(display)})")
        if employee_id:
            ors.append(f"(employeeID={_esc(employee_id)})")
        if not ors:
            return []
        c = consoles.directory_conn()
        if c is None:
            raise ValueError("directory_unavailable")
        try:
            c.search(consoles.base_dn(), f"(&(objectClass=user)(objectCategory=person)(|{''.join(ors)}))",
                     attributes=["sAMAccountName", "displayName", "whenCreated", "userAccountControl"])
            out = []
            for e in c.entries:
                sam = str(e.sAMAccountName)
                if sam.lower() == (username or "").lower():
                    continue
                dis = " — disabled" if int(str(e.userAccountControl or 0) or 0) & 2 else ""
                out.append(f"{e.displayName or sam} ({sam}, created {str(e.whenCreated)[:10]}{dis})")
            return out
        finally:
            c.unbind()
    onboard.LDAP_SAME_PERSON = _same_person
except Exception as _e:   # onboarding must not take the consoles down
    onboard = None
    log("engine_onboard_failed", error=f"{type(_e).__name__}: {_e}"[:300])


class H(BaseHTTPRequestHandler):
    server_version = "nexus-engine"
    sys_version = ""

    def log_message(self, *a):
        pass

    def out(self, code, obj):
        b = json.dumps(obj, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    # what onboard.py expects from the old portal's handler
    def send(self, code, body=b"", ctype=None, headers=()):
        ctype = ctype or ("text/html; charset=utf-8" if (body or b"")[:15].lower().startswith((b"<!doctype", b"<html")) else "text/plain; charset=utf-8")
        self.send_response(code)
        if body or ctype:
            self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body or b"")))
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def ad_json(self, code, obj, headers=()):
        self.send(code, json.dumps(obj, default=str).encode(), "application/json", headers)

    def ip(self):
        return self.headers.get("X-Nexus-IP", "")

    def portal(self, method):
        if not onboard:
            return self.out(503, {"error": "Onboarding is not available."})
        u = urlparse(self.path)
        user = self.headers.get("X-Nexus-User", "")
        sess = None
        if user:
            try:
                groups = json.loads(self.headers.get("X-Nexus-Groups") or "[]")
            except ValueError:
                groups = []
            sess = {"u": user, "n": self.headers.get("X-Nexus-Name", user), "r": self.headers.get("X-Nexus-Role", ""),
                    "g": groups if isinstance(groups, list) else [], "csrf": self.headers.get("X-Nexus-Csrf", "")}
        ok = self.headers.get("X-Nexus-Csrf-Ok") == "1"
        if not onboard.handle(self, method, u.path, parse_qs(u.query), sess, ok, log):
            self.out(404, {"error": "not found"})

    def do_GET(self):
        if self.path.startswith("/portal/"):
            if not KEY or not hmac.compare_digest(self.headers.get("X-Engine-Key", ""), KEY):
                return self.out(403, {"error": "forbidden"})
            return self.portal("GET")
        self.run("GET")

    def do_POST(self):
        if self.path.startswith("/portal/"):
            if not KEY or not hmac.compare_digest(self.headers.get("X-Engine-Key", ""), KEY):
                return self.out(403, {"error": "forbidden"})
            return self.portal("POST")
        self.run("POST")

    def run(self, method):
        if not KEY or not hmac.compare_digest(self.headers.get("X-Engine-Key", ""), KEY):
            return self.out(403, {"error": "forbidden"})
        u = urlparse(self.path)
        parts = u.path.strip("/").split("/", 1)
        if len(parts) != 2:
            return self.out(404, {"error": "Unknown console."})
        area, route = parts
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        body = {}
        if method == "POST":
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                return self.out(400, {"error": "Bad Content-Length."})
            if n < 0 or n > 64 * 1024 * 1024:
                return self.out(413 if n > 64 * 1024 * 1024 else 400, {"error": "Too large." if n > 0 else "Bad Content-Length."})
            raw = self.rfile.read(n) if n else b""
            try:
                body = json.loads(raw or b"{}")
            except ValueError:
                return self.out(400, {"error": "Bad request body."})
        user, ip = self.headers.get("X-Nexus-User", ""), self.headers.get("X-Nexus-IP", "")
        if area == "erp":                         # business-app remote desktops (the app has already checked the site)
            try:
                import erp_rdp
            except ImportError:
                return self.out(404, {"error": "Remote desktops are not part of this release yet."})
            sites = [x for x in q.get("sites", "").split(",") if x in erp_rdp.SITES]
            if route == "catalog":
                return self.out(200, {k: {"label": v["label"], "host": v["host"], "conn": v["conn"],
                                          "apps": [{"key": a[0], "label": a[1], "alias": a[2]} for a in erp_rdp.REMOTEAPPS.get(k, [])]}
                                      for k, v in erp_rdp.SITES.items()})
            if route == "guac" and sites:
                app = q.get("app") or None
                if app and not erp_rdp.remoteapp_find(sites[0], app):
                    return self.out(404, {"error": "Unknown ERP app."})
                return self.out(200, {"blob": erp_rdp.guac_login_blob(user, sites if not app else sites[0], app)})
            if route == "rdp" and len(sites) == 1:
                site, app, variant = sites[0], q.get("app", ""), q.get("variant", "office")
                if app:
                    a = erp_rdp.remoteapp_find(site, app)
                    if not a or variant not in ("office", "remote"):
                        return self.out(404, {"error": "Unknown ERP app."})
                    return self.out(200, {"filename": f"{a[1].replace(' ', '-')}-{variant.title()}.rdp", "content": erp_rdp.remoteapp_rdp(site, app, variant).decode("utf-8")})
                return self.out(200, {"filename": erp_rdp.SITES[site]["conn"] + ".rdp", "content": erp_rdp.rdp_file(site).decode()})
            return self.out(404, {"error": "Unknown action."})
        if area == "userfiles":                   # staff Downloads page: what IT published for this person's audience
            dl = MODS.get("downloads", (None,))[0]
            if not dl:
                return self.out(503, {"error": "Downloads are not available."})
            role = q.get("role", "general")
            if route == "list":
                return self.out(200, {"files": [{k: f.get(k) for k in ("id", "title", "filename", "description", "category", "size", "uploaded")} for f in dl.visible(role)]})
            if route == "file":
                f, path = dl.file_for(q.get("id", ""), role)
                if not f:
                    return self.out(404, {"error": "File not found."})
                dl.note_download(f["id"])
                with open(path, "rb") as fh:              # in pieces: installers are over 100 MB
                    self.send_response(200)
                    for k, v in (("Content-Type", "application/octet-stream"), ("Content-Length", str(os.fstat(fh.fileno()).st_size)), ("X-Filename", f["filename"])):
                        self.send_header(k, v)
                    self.end_headers()
                    try:
                        shutil.copyfileobj(fh, self.wfile, 1 << 18)
                    except (BrokenPipeError, ConnectionResetError):      # the person cancelled the download
                        self.close_connection = True
                return None
            return self.out(404, {"error": "Unknown action."})
        if area == "legacy":                      # the old portal's saved settings, for a one-time copy into the new app
            import re as _re
            state = os.environ.get("STATE_DIRECTORY", "/var/lib/dash-portal")
            if route == "prefs":
                u = q.get("user", "").lower()
                if not _re.fullmatch(r"[a-z0-9._-]{1,64}", u):
                    return self.out(400, {"error": "bad user"})
                f = os.path.join(state, "prefs", u + ".json")
            elif route == "look":
                f = os.path.join(state, "look.json")
            else:
                return self.out(404, {"error": "Unknown action."})
            try:
                return self.out(200, json.load(open(f)))
            except (OSError, ValueError):
                return self.out(200, {})
        if area == "health":
            return self.out(200, {"ok": True, "consoles": sorted(MODS) + [x for x, mid in (("ad", "directory"), ("mdm", "windows-mdm")) if S.full(mid)]})
        try:
            if area == "ad":
                return self.ad(method, route, q, body, user, ip)
            if area == "mdm":
                if method == "GET":
                    if route == "audit":
                        return self.out(200, [a for a in ad_admin.audit if a["action"].startswith(("fleet.", "mesh."))])
                    fn = mdm_admin.GET_ROUTES.get(route)
                    return self.out(200, fn(q)) if fn else self.out(404, {"error": "Unknown action."})
                name = mdm_admin.POST_ROUTES.get(route)
                if not name:
                    return self.out(404, {"error": "Unknown action."})
                return self.out(200, getattr(mdm_admin.Actions(user, ip), name)(body))
            if area not in MODS:
                return self.out(404, {"error": "Unknown console."})
            mod, pre = MODS[area]
            if area == "cloudflare" and method == "POST" and isinstance(body, dict) and not body.get("zone") and route not in ("refresh",):
                zs = (mod.GET_ROUTES["overview"]({}) or {}).get("zones") or []       # one zone: changes go to it
                if zs:
                    body["zone"] = zs[0]["id"]
            if area == "cloudflare" and route == "dns" and not q.get("zone") and method == "GET":
                zs = (mod.GET_ROUTES["overview"]({}) or {}).get("zones") or []       # one zone: use it without asking
                if zs:
                    q["zone"] = zs[0]["id"]
            try:
                if method == "GET":
                    if route == "audit":
                        return self.out(200, [a for a in ad_admin.audit if a["action"].startswith(pre)])
                    fn = mod.GET_ROUTES.get(route)
                    return self.out(200, fn(q)) if fn else self.out(404, {"error": "Unknown action."})
                fn = mod.POST_ROUTES.get(route)
                if not fn:
                    return self.out(404, {"error": "Unknown action."})
                return self.out(200, fn(consoles.Ctx(user, ip), body))
            finally:
                pass
        except (consoles.ConsoleError, mdm_admin.MDMError, ad_admin.ADError) as e:
            if method == "POST":
                log(area + "_change_failed", user=user, ip=ip, action=route, reason=str(e)[:200])
            code = getattr(e, "code", 400)
            if area == "ad" and code == 401:
                return self.out(423, {"error": "locked"})
            return self.out(code if isinstance(code, int) and 400 <= code < 600 else 400, {"error": str(e)})
        except Exception as e:
            log(area + "_error", user=user, ip=ip, action=route, reason=type(e).__name__ + ": " + str(e)[:300],
                tb=traceback.format_exc()[-800:])
            return self.out(500, {"error": "Unexpected error: " + type(e).__name__})

    def ad(self, method, route, q, body, user, ip):
        try:
            scope = json.loads(self.headers.get("X-Nexus-Scope") or "null")
        except ValueError:
            return self.out(400, {"error": "Bad scope header."})
        if scope and route in ad_admin.SCOPED_DENY:
            return self.out(403, {"error": "Only domain administrators can do that."})
        if route == "audit":
            return self.out(200, [a for a in ad_admin.audit if not scope or a.get("actor") == user])
        if method == "GET":
            fn = ad_admin.GET_ROUTES.get(route)
            args = (q,)
        else:
            name = ad_admin.POST_ROUTES.get(route)
            fn = (lambda D, b: getattr(D, name)(b)) if name else None
            args = (body,)
        if not fn:
            return self.out(404, {"error": "Unknown action."})
        try:
            pw = base64.b64decode(self.headers.get("X-Nexus-Pw", "")).decode() if self.headers.get("X-Nexus-Pw") else ""
        except (ValueError, UnicodeDecodeError):
            return self.out(400, {"error": "Bad credential header."})
        if not pw:
            return self.out(423, {"error": "locked"})
        D = None
        try:
            if scope:
                D = ad_admin.ScopedDirectory(user, pw, CA_FILE, ip)
                D.scopes = tuple(scope)
            else:
                D = ad_admin.Directory(user, pw, CA_FILE, ip)
            return self.out(200, fn(D, *args))
        finally:
            if D:
                D.close()



# ---- keep the slow consoles' data hot: refresh their caches in the background, so pages open instantly
def _warm_loop():
    import concurrent.futures as cf
    def jobs():
        out = []
        for area, route, q in (("truenas", "overview", {}), ("truenas", "directory", {}), ("cloudflare", "overview", {}), ("cloudflare", "tunnels", {}), ("cloudflare", "apps", {}),
                               ("android", "overview", {}), ("android", "devices", {}), ("android", "locations", {}), ("vpn", "overview", {}), ("vpn", "nodes", {}),
                               ("assets", "overview", {}), ("assets", "assets", {}), ("pbx", "overview", {}), ("pbx", "extensions", {}), ("netscan", "overview", {}),
                               ("terminal", "overview", {}), ("servers", "overview", {}), ("power", "overview", {})):
            if area in MODS and route in MODS[area][0].GET_ROUTES:
                out.append((f"{area}/{route}", MODS[area][0].GET_ROUTES[route], q))
        try:
            zs = MODS["cloudflare"][0].GET_ROUTES["overview"]({}).get("zones") or []
            if zs:
                out.append(("cloudflare/dns", MODS["cloudflare"][0].GET_ROUTES["dns"], {"zone": zs[0]["id"]}))
        except Exception:
            pass
        if S.full("windows-mdm"):                   # only when Windows device management is connected
            out += [("mdm/overview", lambda q: mdm_admin.overview(), {}), ("mdm/devices", lambda q: mdm_admin.devices(), {})]
        return out
    time.sleep(5)
    with cf.ThreadPoolExecutor(8, thread_name_prefix="warm") as ex:
        while True:
            t0 = time.time()
            futs = {ex.submit(fn, dict(q)): name for name, fn, q in jobs()}
            for f in cf.as_completed(futs):
                try:
                    f.result()
                except Exception as e:                       # a broken console just stays cold
                    log("warm_failed", what=futs[f], error=f"{type(e).__name__}: {e}"[:160])
            time.sleep(max(5, 20 - (time.time() - t0)))

if __name__ == "__main__":
    log("engine_start", consoles=sorted(MODS) + [x for x, mid in (("ad", "directory"), ("mdm", "windows-mdm")) if S.full(mid)])
    threading.Thread(target=_warm_loop, daemon=True, name="warm").start()
    ThreadingHTTPServer(("127.0.0.1", 8201), H).serve_forever()
