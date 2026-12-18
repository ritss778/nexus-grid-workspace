#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — guided setup in the browser.

Started by the package (systemd unit nexus-setup) on https://<this server>:9443. Nobody can use it without the
one-time setup code printed on the server's console (and stored in /etc/nexus-grid/setup-code, root only).
It stops by itself once the installation is done; run `nexus-setup` again to change anything later.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import asyncio
import base64
import hmac
import http.server
import json
import os
import secrets
import socket
import ssl
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import nexus_scan  # noqa: E402
import setup_apply  # noqa: E402

ETC = setup_apply.ETC
SHARE = setup_apply.SHARE
PORT = int(os.environ.get("NEXUS_SETUP_PORT", "9443"))
CODE_FILE = os.path.join(ETC, "setup-code")
UI = os.path.join(HERE, "ui")
SESSIONS = {}                                  # token -> expiry
FAILS = {}                                     # ip -> [timestamps]
JOBS = {"scan": {}, "apply": {}}
LOCK = threading.Lock()


def setup_code():
    if not os.path.exists(CODE_FILE):
        os.makedirs(ETC, exist_ok=True)
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"            # no 0/O/1/I: easy to read off a screen
        code = "-".join("".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3))
        fd = os.open(CODE_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(code + "\n")
    return open(CODE_FILE).read().strip()


# ====================================================================== connection tests
def _resolve(tpl, vals):
    """'PUBLIC_URL' -> its value; 'https://{PVE_HOST}:8006' -> filled in."""
    if tpl in vals:
        return vals[tpl]
    try:
        return tpl.format(**vals)
    except (KeyError, IndexError):
        return tpl


def _auth_headers(spec, vals):
    if not spec:
        return {}
    kind, _, rest = spec.partition(":")
    if kind == "bearer":
        return {"Authorization": "Bearer " + vals.get(rest, "")}
    if kind == "token":
        v = vals.get(rest, "")
        return {"Authorization": ("Token token=" + v) if rest == "ZAMMAD_TOKEN" else ("Token " + v)}
    if kind == "basic":
        a, _, b = rest.partition(":")
        return {"Authorization": "Basic " + base64.b64encode(f"{vals.get(a, '')}:{vals.get(b, '')}".encode()).decode()}
    if kind == "header":
        name, _, key = rest.partition(":")
        return {name: vals.get(key, "")}
    if kind == "pve":
        return {"Authorization": f"PVEAPIToken={vals.get('PVE_TOKEN_ID', '')}={vals.get('PVE_TOKEN_SECRET', '')}"}
    return {}


def _get(url, headers, verify=True, timeout=10):
    ctx = ssl.create_default_context()
    if not verify:
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
    req = urllib.request.Request(url, headers={"User-Agent": "nexus-setup", "Accept": "application/json, text/html;q=0.9", **headers})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return r.status, r.read(200000)


def test_connection(module, provider, vals):
    cat = setup_apply.catalog()
    m = cat.get(module) or {}
    p = next((x for x in m.get("providers", []) if x["id"] == provider), None)
    if not p:
        return {"ok": False, "message": "Unknown app."}
    # values left empty on a re-run mean "keep what is saved"
    saved = setup_apply.read_env(os.path.join(setup_apply.CRED, f"{module}.env"))
    vals = {**saved, **{k: v for k, v in vals.items() if str(v).strip()}}
    t = p.get("test")
    if not t:
        return {"ok": True, "message": "Nothing to test for this one."}
    try:
        if t["kind"] == "tcp":
            host, port = vals.get(t["host"], ""), int(t["port"])
            with socket.create_connection((host, port), timeout=5):
                return {"ok": True, "message": f"{host}:{port} answers."}
        if t["kind"] == "ldap":
            sys.path.insert(0, os.path.join(SHARE, "backend"))
            import ldap3
            tls = ldap3.Tls(ca_certs_file=vals.get("LDAP_CA") or None, validate=ssl.CERT_REQUIRED)
            srv = ldap3.Server(vals.get("LDAP_HOST", ""), port=636, use_ssl=True, tls=tls, connect_timeout=6)
            c = ldap3.Connection(srv, vals.get("LDAP_BIND", ""), vals.get("LDAP_PASS", ""), receive_timeout=10)
            if not c.bind():
                return {"ok": False, "message": f"The directory refused the sign-in: {c.result.get('description')}"}
            c.search(vals.get("BASE_DN", ""), "(objectClass=person)", attributes=["cn"], size_limit=5)
            n = len(c.entries)
            c.unbind()
            return {"ok": True, "message": f"Signed in to the directory over LDAPS; people found under the base DN ({n}+)."}
        url = _resolve(t["url"], vals).rstrip("/")
        if not url.startswith(("http://", "https://")):
            return {"ok": False, "message": "Fill in the address first."}
        if t["kind"] == "truenas":            # JSON-RPC over the websocket API (REST /api/v2.0 is gone in TrueNAS 26)
            sys.path.insert(0, os.path.join(SHARE, "engine", "modules"))
            import truenas_rpc
            c = truenas_rpc.Client(url, vals.get(t.get("key", "TRUENAS_KEY"), ""), timeout=10)
            try:
                info = c.call("system.info")
            except truenas_rpc.TrueNASError as e:
                return {"ok": False, "message": str(e)[:300]}
            finally:
                c.close()
            return {"ok": True, "message": f"Connected to TrueNAS {info.get('version', '')} ({info.get('hostname', '')})."}
        if t["kind"] == "oidc":
            url = url + "/.well-known/openid-configuration"
            headers = {}
        else:
            url = url + t.get("path", "")
            headers = _auth_headers(t.get("auth"), vals)
        warn = ""
        try:
            st, body = _get(url, headers)
        except urllib.error.URLError as e:
            if isinstance(e.reason, ssl.SSLError) or "CERTIFICATE" in str(e.reason).upper():
                st, body = _get(url, headers, verify=False)
                warn = " (its certificate is not trusted by this server — fine on a private network, or add your CA)"
            else:
                raise
        if t["kind"] == "oidc":
            d = json.loads(body)
            if not d.get("authorization_endpoint"):
                return {"ok": False, "message": "That address answers, but it is not an OpenID Connect issuer."}
            return {"ok": True, "message": f"Single sign-on found: issuer {d.get('issuer')}" + warn}
        return {"ok": True, "message": f"Connected (HTTP {st})" + warn}
    except urllib.error.HTTPError as e:
        hint = {401: "the token / password was refused", 403: "signed in, but this account lacks permission",
                404: "the address answers but that page does not exist — check the address"}.get(e.code, "")
        return {"ok": False, "message": f"HTTP {e.code}" + (f": {hint}" if hint else "")}
    except Exception as e:                     # noqa: BLE001 - shown to the person installing
        return {"ok": False, "message": f"No connection: {e}"[:300]}


# ====================================================================== jobs
def start_scan(cidrs):
    job = {"state": "running", "stage": "starting", "n": 0, "total": 0, "result": None, "error": "", "started": time.time()}
    JOBS["scan"] = job

    def prog(stage, n, total):
        job.update(stage=stage, n=n, total=total)

    def work():
        try:
            job["result"] = asyncio.run(nexus_scan.scan_networks(cidrs or nexus_scan.default_networks(), prog))
            job["state"] = "done"
        except Exception as e:                 # noqa: BLE001
            job.update(state="error", error=str(e)[:300])
    threading.Thread(target=work, daemon=True).start()


def start_apply(cfg):
    job = {"state": "running", "log": [], "urls": [], "error": ""}
    JOBS["apply"] = job

    def log(line):
        job["log"].append(line)

    def work():
        try:
            job["urls"] = setup_apply.apply(cfg, log)
            job["state"] = "done"
            threading.Timer(60, stop_self).start()          # leave time for the page to show the result
        except setup_apply.ApplyError as e:
            job.update(state="error", error=str(e))
        except Exception as e:                 # noqa: BLE001
            log(traceback.format_exc())
            job.update(state="error", error=f"Unexpected problem: {e}")
    threading.Thread(target=work, daemon=True).start()


def stop_self():
    os.system("systemctl disable --now nexus-setup >/dev/null 2>&1 &")


def current_state():
    st = {"installed": os.path.exists(os.path.join(ETC, "installed")), "host": nexus_scan.host_facts(),
          "default_networks": nexus_scan.default_networks()}
    try:
        st["settings"] = json.load(open(os.path.join(ETC, "settings.json"), encoding="utf-8"))
    except (OSError, ValueError):
        st["settings"] = None
    # which secrets are already saved (names only, never values)
    saved = {}
    if os.path.isdir(setup_apply.CRED):
        for f in os.listdir(setup_apply.CRED):
            if f.endswith(".env"):
                vals = setup_apply.read_env(os.path.join(setup_apply.CRED, f))
                saved[f[:-4]] = {k: (v if k.endswith(("_URL", "HOST", "_ID", "BASE_DN", "REALM", "USER", "BIND")) and "PASS" not in k else bool(v))
                                 for k, v in vals.items()}
    st["saved"] = saved
    return st


# ====================================================================== HTTP
class H(http.server.BaseHTTPRequestHandler):
    server_version = "nexus-setup"
    sys_version = ""

    def log_message(self, fmt, *a):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    def _send(self, code, body, ctype="application/json", headers=()):
        if not isinstance(body, (bytes, bytearray)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'")
        self.send_header("Strict-Transport-Security", "max-age=600")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _authed(self):
        c = self.headers.get("Cookie", "")
        tok = next((p.split("=", 1)[1] for p in c.split("; ") if p.startswith("nx_setup=")), "")
        exp = SESSIONS.get(tok)
        return bool(exp and exp > time.time())

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 2_000_000:
            raise ValueError("too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ("/", "/index.html"):
            return self._send(200, open(os.path.join(UI, "index.html"), "rb").read(), "text/html; charset=utf-8")
        if path.startswith("/ui/"):
            name = os.path.basename(path)
            f = os.path.join(UI, name)
            types = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2"}
            ext = os.path.splitext(name)[1]
            if ext in types and os.path.isfile(f):
                return self._send(200, open(f, "rb").read(), types[ext])
            return self._send(404, {"error": "not found"})
        if path == "/api/hello":
            return self._send(200, {"product": "NEXUS-GRID WORKSPACE", "owner": "NEXUS-GRIDS", "author": "Ritesh Vyas",
                                    "signed_in": self._authed(), "installed": os.path.exists(os.path.join(ETC, "installed"))})
        if not self._authed():
            return self._send(401, {"error": "Enter the setup code first."})
        if path == "/api/catalog":
            return self._send(200, open(os.path.join(SHARE, "catalog", "modules.json"), "rb").read())
        if path == "/api/state":
            return self._send(200, current_state())
        if path == "/api/scan":
            j = dict(JOBS["scan"])
            return self._send(200, j)
        if path == "/api/apply":
            return self._send(200, JOBS["apply"])
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if self.headers.get("Origin") and urllib.parse.urlparse(self.headers["Origin"]).netloc != self.headers.get("Host"):
            return self._send(403, {"error": "cross-site request refused"})
        try:
            body = self._body()
        except ValueError:
            return self._send(400, {"error": "bad request"})
        if path == "/api/login":
            ip = self.client_address[0]
            now = time.time()
            FAILS[ip] = [t for t in FAILS.get(ip, []) if now - t < 600]
            if len(FAILS[ip]) >= 8:
                return self._send(429, {"error": "Too many wrong codes. Wait 10 minutes."})
            given = str(body.get("code", "")).strip().upper().replace(" ", "")
            want = setup_code().replace(" ", "")
            if not hmac.compare_digest(given.replace("-", ""), want.replace("-", "")):
                FAILS[ip].append(now)
                return self._send(403, {"error": "That code is not right. It is shown on the server's screen."})
            tok = secrets.token_urlsafe(32)
            SESSIONS[tok] = now + 4 * 3600
            return self._send(200, {"ok": True}, headers=[("Set-Cookie", f"nx_setup={tok}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=14400")])
        if not self._authed():
            return self._send(401, {"error": "Enter the setup code first."})
        if path == "/api/scan":
            if JOBS["scan"].get("state") == "running":
                return self._send(409, {"error": "A scan is already running."})
            cidrs = [c.strip() for c in body.get("networks", []) if str(c).strip()][:8]
            try:
                for c in cidrs:
                    n = nexus_scan.ipaddress.ip_network(c, strict=False)
                    if n.num_addresses > nexus_scan.MAX_HOSTS:
                        return self._send(400, {"error": f"{c} is too big; use ranges of up to {nexus_scan.MAX_HOSTS} addresses (/22)."})
            except ValueError:
                return self._send(400, {"error": "Networks look like 192.168.1.0/24"})
            start_scan(cidrs)
            return self._send(202, {"ok": True})
        if path == "/api/test":
            return self._send(200, test_connection(body.get("module", ""), body.get("provider", ""), body.get("values") or {}))
        if path == "/api/validate":
            return self._send(200, {"errors": setup_apply.validate(body)})
        if path == "/api/apply":
            if JOBS["apply"].get("state") == "running":
                return self._send(409, {"error": "Already installing."})
            errs = setup_apply.validate(body)
            if errs:
                return self._send(400, {"errors": errs})
            start_apply(body)
            return self._send(202, {"ok": True})
        return self._send(404, {"error": "not found"})


def ensure_cert():
    d = os.path.join(ETC, "tls")
    crt, key = os.path.join(d, "setup.crt"), os.path.join(d, "setup.key")
    if not os.path.exists(crt):
        os.makedirs(d, exist_ok=True)
        import subprocess
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-days", "30", "-nodes", "-keyout", key, "-out", crt,
                        "-subj", "/CN=nexus-setup/O=NEXUS-GRID WORKSPACE"], check=True, capture_output=True)
        os.chmod(key, 0o600)
    return crt, key


def banner():
    ips = setup_apply._lan_ips()
    code = setup_code()
    lines = ["", "  NEXUS-GRID WORKSPACE — setup", "  Property of NEXUS-GRIDS · Author: Ritesh Vyas", "",
             "  Open this address in a browser on any computer of your network:"]
    lines += [f"      https://{ip}:{PORT}" for ip in ips] or [f"      https://<this server>:{PORT}"]
    lines += ["", f"  Setup code:  {code}", "",
              "  (The browser will warn that the certificate is not trusted: that is expected for setup.)", ""]
    return "\n".join(lines)


def main():
    crt, key = ensure_cert()
    srv = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), H)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(crt, key)
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    msg = banner()
    print(msg, flush=True)
    try:                                        # also on the console of the machine / Proxmox console
        with open("/etc/issue.d/nexus-setup.issue", "w") as f:
            f.write(msg.replace("\\", "\\\\") + "\n")
    except OSError:
        pass
    srv.serve_forever()


if __name__ == "__main__":
    main()
