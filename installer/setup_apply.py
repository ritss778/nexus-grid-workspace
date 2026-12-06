"""NEXUS-GRID WORKSPACE — turns the answers of the setup wizard into a working installation.

Every step is safe to run again (re-configuration): existing secrets are kept unless a new value is given,
the database and the administrator are created only when missing, files are replaced atomically.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import grp
import ipaddress
import json
import os
import pwd
import re
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.request

ETC = os.environ.get("NEXUS_ETC", "/etc/nexus-grid")
SHARE = os.environ.get("NEXUS_SHARE", "/opt/nexus-grid")
CRED = os.path.join(ETC, "credentials")
TLS = os.path.join(ETC, "tls")
VENV_PY = os.path.join(SHARE, "venv", "bin", "python")
USER = "nexus"
CORE_UNITS = ["nexus-app", "nexus-engine"]
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")


class ApplyError(Exception):
    pass


def catalog():
    with open(os.path.join(SHARE, "catalog", "modules.json"), encoding="utf-8") as f:
        return {m["id"]: m for m in json.load(f)["modules"]}


def read_env(path):
    out = {}
    try:
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.rstrip("\n").split("=", 1)
                out[k.strip()] = v
    except OSError:
        pass
    return out


def _write(path, text, mode=0o640, group=USER):
    """Atomic write with owner root and the given group/mode (secrets never sit world-readable, not even briefly)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-")
    try:
        os.fchmod(fd, mode)
        try:
            os.fchown(fd, 0, grp.getgrnam(group).gr_gid)
        except (KeyError, PermissionError):
            pass
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _env_text(d, title):
    lines = [f"# {title} — written by nexus-setup on {time.strftime('%Y-%m-%d %H:%M')}. Change it with: nexus-setup"]
    for k, v in d.items():
        if "\n" in str(v):
            raise ApplyError(f"{k}: line breaks are not allowed in a value")
        lines.append(f"{k}={v}")
    return "\n".join(lines) + "\n"


def run(cmd, log, input=None, check=True, env=None, cwd=None):
    log("  $ " + " ".join(c if not c.startswith("PASSWORD") else "***" for c in cmd))
    r = subprocess.run(cmd, input=input, capture_output=True, text=True, env=env, cwd=cwd, timeout=600)
    out = (r.stdout + r.stderr).strip()
    if out:
        for line in out.splitlines()[-12:]:
            log("    " + line)
    if check and r.returncode:
        raise ApplyError(f"'{cmd[0]} {cmd[1] if len(cmd) > 1 else ''}' failed (exit {r.returncode})")
    return r


# ====================================================================== validation
def validate(cfg):
    cat = catalog()
    errs = []
    org = cfg.get("org") or {}
    if not (org.get("name") or "").strip():
        errs.append("Organisation name is required.")
    a = cfg.get("admin") or {}
    installed = os.path.exists(os.path.join(ETC, "installed"))
    if not installed or a.get("password"):
        if not NAME_RE.match((a.get("username") or "").lower()):
            errs.append("Administrator user name: 2–64 lower-case letters, digits, dot, dash or underscore.")
        if len(a.get("password") or "") < 10:
            errs.append("Administrator password: at least 10 characters.")
    host = (cfg.get("hostname") or "").strip()
    if host and not re.match(r"^[A-Za-z0-9.-]{1,253}$", host):
        errs.append("Web address (host name) may contain letters, digits, dots and dashes only.")
    for mid, m in (cfg.get("modules") or {}).items():
        if mid not in cat:
            errs.append(f"Unknown module {mid}.")
            continue
        if not m.get("enabled"):
            continue
        if cat[mid].get("status") == "preview":
            errs.append(f"{cat[mid]['name']} is not available in this release yet — switch it off.")
            continue
        prov = next((p for p in cat[mid]["providers"] if p["id"] == m.get("provider")), None)
        if not prov:
            errs.append(f"{cat[mid]['name']}: choose which app you use.")
            continue
        have = read_env(os.path.join(CRED, f"{mid}.env"))
        for f in prov["settings"]:
            v = (m.get("values") or {}).get(f["key"], "")
            if f["required"] and not str(v).strip() and not have.get(f["key"]):
                errs.append(f"{cat[mid]['name']} → {f['label']} is required.")
            if v and f["type"] == "url" and not re.match(r"^https?://[^\s]+$", str(v)):
                errs.append(f"{cat[mid]['name']} → {f['label']} must start with http:// or https://")
            if v and f["type"] == "cidr":
                for part in str(v).replace(" ", "").split(","):
                    try:
                        ipaddress.ip_network(part, strict=False)
                    except ValueError:
                        errs.append(f"{cat[mid]['name']} → {f['label']}: '{part}' is not a network like 192.168.1.0/24")
    for mid, m in cat.items():                   # what a module needs must be on too
        if (cfg.get("modules") or {}).get(mid, {}).get("enabled"):
            for n in m["needs"]:
                if n not in ("core", "signin") and not (cfg.get("modules") or {}).get(n, {}).get("enabled"):
                    errs.append(f"{m['name']} needs {cat[n]['name']} — switch that on too, or switch {m['name']} off.")
    return errs


# ====================================================================== steps
def write_settings(cfg, log):
    cat = catalog()
    mods = {"core": {"enabled": True, "provider": "nexus"}}
    for mid, m in (cfg.get("modules") or {}).items():
        if mid in cat:
            mods[mid] = {"enabled": bool(m.get("enabled")), "provider": m.get("provider") or ""}
    mods.setdefault("signin", {"enabled": True, "provider": "local"})
    mods["signin"]["enabled"] = True
    host = (cfg.get("hostname") or "").strip().lower()
    settings = {
        "org": {k: str((cfg.get("org") or {}).get(k, "")).strip()[:120] for k in ("name", "short", "timezone", "country")},
        "public_url": f"https://{host}" if host else "",
        "hostname": host,
        "modules": mods,
        "structure": cfg.get("structure") or {"divisions": [], "departments": []},
        "roles": {**{"admin_groups": [], "siteadmin_groups": [], "viewer_groups": [], "staff_groups": [], "superadmins": []},
                  **(cfg.get("roles") or {})},
    }
    _write(os.path.join(ETC, "settings.json"), json.dumps(settings, indent=1, ensure_ascii=False) + "\n", 0o644)
    log(f"settings.json written: {sum(1 for m in mods.values() if m['enabled'])} modules on")
    for mid, m in (cfg.get("modules") or {}).items():
        if mid not in cat or not m.get("enabled"):
            continue                              # switched-off modules: their saved settings (if any) are left alone
        prov = next((p for p in cat[mid]["providers"] if p["id"] == m.get("provider")), None)
        if not prov or not prov["settings"]:
            continue
        path = os.path.join(CRED, f"{mid}.env")
        have = read_env(path)
        vals = {}
        for f in prov["settings"]:
            v = str((m.get("values") or {}).get(f["key"], "")).strip()
            vals[f["key"]] = v if v else have.get(f["key"], f.get("default", ""))   # empty secret on re-run: keep the old one
        _write(path, _env_text(vals, f"{cat[mid]['name']} ({prov['name']})"), 0o640)
    log("module credentials written (readable by root and the workspace only)")


def ensure_user(log):
    try:
        pwd.getpwnam(USER)
    except KeyError:
        run(["useradd", "--system", "--home-dir", "/var/lib/nexus-grid", "--shell", "/usr/sbin/nologin", USER], log)
    for d, mode in ((ETC, 0o755), (CRED, 0o750), (TLS, 0o750), ("/var/lib/nexus-grid", 0o750), ("/var/log/nexus-grid", 0o750)):
        os.makedirs(d, exist_ok=True)
        os.chmod(d, mode)
        os.chown(d, 0 if d.startswith(ETC) else pwd.getpwnam(USER).pw_uid, grp.getgrnam(USER).gr_gid)


def core_secrets(log):
    path = os.path.join(ETC, "nexus.env")
    have = read_env(path)
    gen = {"DB_PASSWORD": 32, "SESSION_SECRET": 48, "ENGINE_KEY": 40, "GATEWAY_TOKEN": 40, "FILES_OFFICE_SECRET": 32}
    new = {k: have.get(k) or secrets.token_urlsafe(n) for k, n in gen.items()}
    new.update({k: v for k, v in have.items() if k not in new})
    new.setdefault("DB_HOST", "127.0.0.1")
    new.setdefault("DB_PORT", "5432")
    _write(path, _env_text(new, "NEXUS-GRID WORKSPACE secrets"), 0o640)
    log("workspace secrets ready" + (" (kept)" if have else " (generated)"))
    return new


def database(sec, log):
    run(["systemctl", "enable", "--now", "postgresql"], log)
    for _ in range(30):
        if run(["runuser", "-u", "postgres", "--", "pg_isready", "-q"], log, check=False).returncode == 0:
            break
        time.sleep(1)
    # the password goes in through stdin as a psql variable (:'pw' quotes it): never on a command line, never in the log
    pw = sec["DB_PASSWORD"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,}", pw):
        raise ApplyError("DB_PASSWORD in nexus.env must be 16+ letters, digits, '-' or '_'")
    sql = (f"\\set pw {pw}\n"
           "SELECT 'CREATE ROLE nexus LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nexus')\\gexec\n"
           "ALTER ROLE nexus WITH LOGIN PASSWORD :'pw';\n"
           "SELECT 'CREATE DATABASE nexus OWNER nexus' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'nexus')\\gexec\n")
    run(["runuser", "-u", "postgres", "--", "psql", "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"], log, input=sql)
    log("database 'nexus' ready")


def _venv_env():
    return {**os.environ, "NEXUS_ETC": ETC, "NEXUS_SHARE": SHARE,
            "PYTHONPATH": os.pathsep.join([os.path.join(SHARE, "backend"), os.path.join(SHARE, "common")])}


def backend_init(cfg, log):
    be = os.path.join(SHARE, "backend")
    run(["runuser", "-u", USER, "--", VENV_PY, "-m", "app.manage", "init"], log, env=_venv_env(), cwd=be)
    a = cfg.get("admin") or {}
    if a.get("password"):
        run(["runuser", "-u", USER, "--", VENV_PY, "-m", "app.manage", "create-admin", a["username"].lower(), a.get("name") or a["username"],
             a.get("email") or ""], log, input=a["password"] + "\n", env=_venv_env(), cwd=be)


def _lan_ips():
    ips = set()
    try:
        for a in json.loads(subprocess.run(["ip", "-j", "-4", "addr"], capture_output=True, text=True).stdout or "[]"):
            for i in a.get("addr_info", []):
                if a["ifname"] != "lo":
                    ips.add(i["local"])
    except ValueError:
        pass
    return sorted(ips)


def tls(cfg, log):
    crt, key = os.path.join(TLS, "workspace.crt"), os.path.join(TLS, "workspace.key")
    if os.path.exists(crt) and os.path.exists(key):
        log("TLS certificate kept")
        return crt, key
    host = (cfg.get("hostname") or "").strip() or socket.getfqdn()
    san = ",".join([f"DNS:{host}"] + [f"IP:{ip}" for ip in _lan_ips()])
    run(["openssl", "req", "-x509", "-newkey", "rsa:3072", "-sha256", "-days", "825", "-nodes", "-keyout", key, "-out", crt,
         "-subj", f"/CN={host}/O=NEXUS-GRID WORKSPACE", "-addext", f"subjectAltName={san}"], log)
    os.chmod(key, 0o640)
    os.chown(key, 0, grp.getgrnam("www-data").gr_gid if _has_group("www-data") else 0)
    log("self-signed TLS certificate created (replace it with your own any time: " + crt + ")")
    return crt, key


def _has_group(g):
    try:
        grp.getgrnam(g)
        return True
    except KeyError:
        return False


def nginx(cfg, crt, key, log):
    tpl = open(os.path.join(SHARE, "packaging", "nginx", "nexus-grid.conf.tpl"), encoding="utf-8").read()
    host = (cfg.get("hostname") or "").strip() or "_"
    conf = tpl.replace("@SERVER_NAME@", host if host == "_" else f"{host} _").replace("@CERT@", crt).replace("@KEY@", key).replace("@SHARE@", SHARE)
    _write("/etc/nginx/sites-available/nexus-grid", conf, 0o644, "root")
    link = "/etc/nginx/sites-enabled/nexus-grid"
    if not os.path.islink(link):
        os.symlink("/etc/nginx/sites-available/nexus-grid", link)
    dflt = "/etc/nginx/sites-enabled/default"
    if os.path.islink(dflt) and os.path.realpath(dflt) == "/etc/nginx/sites-available/default":
        os.unlink(dflt)                          # Debian's welcome page would take port 80
        log("nginx: Debian's default welcome site switched off")
    run(["nginx", "-t"], log)
    run(["systemctl", "enable", "nginx"], log)
    run(["systemctl", "reload-or-restart", "nginx"], log)


def services(cfg, log):
    run(["systemctl", "daemon-reload"], log)
    for u in CORE_UNITS:
        run(["systemctl", "enable", u], log)
        run(["systemctl", "restart", u], log)


def health(log):
    time.sleep(5)                       # a service that crashes on start shows up as restarts within a few seconds
    r = subprocess.run(["systemctl", "show", "-p", "ActiveState,SubState,NRestarts", "nexus-engine"], capture_output=True, text=True)
    st = dict(l.split("=", 1) for l in r.stdout.split() if "=" in l)
    if (st.get("ActiveState"), st.get("SubState")) != ("active", "running") or st.get("NRestarts", "0") != "0":
        run(["journalctl", "-u", "nexus-engine", "-n", "30", "--no-pager"], log, check=False)
        raise ApplyError("The console engine did not start (see the log above).")
    log("console engine running")
    for i in range(60):
        try:
            with urllib.request.urlopen("http://127.0.0.1:8200/healthz", timeout=3) as r:
                if r.status == 200:
                    log("the workspace answers: healthy")
                    return
        except Exception:
            pass
        time.sleep(1)
    run(["journalctl", "-u", "nexus-app", "-n", "30", "--no-pager"], log, check=False)
    raise ApplyError("The workspace did not start within a minute (see the log above).")


def apply(cfg, log):
    errs = validate(cfg)
    if errs:
        raise ApplyError("\n".join(errs))
    steps = [("Preparing folders and the service account", lambda: ensure_user(log)),
             ("Saving your choices", lambda: write_settings(cfg, log)),
             ("Creating the workspace's secrets", lambda: core_secrets(log)),
             ]
    for title, fn in steps:
        log(f"▶ {title}")
        fn()
    sec = read_env(os.path.join(ETC, "nexus.env"))
    log("▶ Setting up the database")
    database(sec, log)
    log("▶ Creating tables and the administrator")
    backend_init(cfg, log)
    log("▶ Web server and certificate")
    crt, key = tls(cfg, log)
    nginx(cfg, crt, key, log)
    log("▶ Starting the workspace")
    # the services only start on a configured server (ConditionPathExists): mark it configured first
    _write(os.path.join(ETC, "installed"), time.strftime("%Y-%m-%dT%H:%M:%S%z") + "\n", 0o644, "root")
    services(cfg, log)
    health(log)
    host = (cfg.get("hostname") or "").strip()
    urls = [f"https://{host}/"] if host else []
    urls += [f"https://{ip}/" for ip in _lan_ips()]
    log("✔ Done. Open " + " or ".join(urls[:3]))
    return urls
