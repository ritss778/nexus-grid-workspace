# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Shared plumbing for the admin consoles (Android MDM, VPN, Arch apps): credentials, HTTP JSON, errors, audit.
Each console module exposes GET_ROUTES {route: fn(query)} and POST_ROUTES {route: fn(ctx, body)}; ctx = Ctx(actor, ip)."""
import json, os, threading, time, urllib.error, urllib.request

import sys as _sys
_sys.path.insert(0, os.environ.get("NEXUS_COMMON", os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "common")))
from nexus_settings import CRED as CRED_DIR, ETC, S, read_env  # noqa: E402

# credential files of the original layout -> the module whose settings now hold the same keys (credentials/<module>.env)
LEGACY_FILES = {"hmdm-api.env": "android-mdm", "traccar-api.env": "android-mdm", "snipeit-api.env": "assets", "certwarden-api.env": "certs",
                "cloudflare-api.env": "cloudflare", "fog-api.env": "imaging", "netbox-api.env": "ipam", "healthchecks-api.env": "jobs",
                "fleet-api.env": "windows-mdm", "opnsense-api.env": "firewall", "paperless.env": "documents", "pbx.env": "phones",
                "print.env": "printers", "authentik-admin.env": "sso-admin", "pve-token.env": "hypervisor", "pve-power.env": "hypervisor",
                "truenas-api.env": "storage", "headscale-api.env": "vpn", "authentik-ldap.env": "directory", "zammad.env": "tickets",
                "ntfy.env": "push", "svc-files.env": "storage"}
audit_cb = None                                    # set by portal.py: fn(actor, ip, action, target, **kw)


class ConsoleError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


class Ctx:
    def __init__(self, actor, ip):
        self.actor, self.ip = actor, ip

    def audit(self, action, target, **kw):
        if audit_cb:
            audit_cb(self.actor, self.ip, action, str(target), **kw)


def cred_path(name):
    return os.path.join(CRED_DIR, name)


def env_file(name):
    """A module's settings by its original file name (see LEGACY_FILES), the workspace's own secrets for 'nexus.env',
    otherwise a file of that name in the credentials folder."""
    if name in LEGACY_FILES:
        return dict(S.mod(LEGACY_FILES[name]))
    if name == "nexus.env":
        return read_env(os.path.join(ETC, "nexus.env"))
    return read_env(cred_path(name))


def http(method, url, body=None, headers=None, timeout=15, what="service"):
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    h = {"Accept": "application/json", **({"Content-Type": "application/json"} if data is not None else {}), **(headers or {})}
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw.strip()[:1] in (b"{", b"[") else raw.decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "replace")[:300]
        try:
            txt = json.loads(txt).get("message") or txt
        except Exception:
            pass
        raise ConsoleError(f"{what} answered {e.code}: {txt}", 502 if e.code >= 500 else e.code if e.code in (400, 404, 409) else 502)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ConsoleError(f"{what} is not reachable ({getattr(e, 'reason', e)})", 503)


class Cache:
    """Tiny TTL cache so a page load that asks for the same data several times only hits the backend once."""
    def __init__(self, ttl):
        self.ttl, self.d, self.l, self.busy = ttl, {}, threading.Lock(), set()

    STALE = 10            # a value up to ttl × STALE old is served at once while a fresh one is fetched in the background

    def get(self, key, fn):
        now = time.time()
        with self.l:
            hit = self.d.get(key)
            if hit and now - hit[0] < self.ttl:
                return hit[1]
            if hit and now - hit[0] < self.ttl * self.STALE:
                if key not in self.busy:
                    self.busy.add(key)
                    threading.Thread(target=self._refresh, args=(key, fn), daemon=True).start()
                return hit[1]
        val = fn()
        with self.l:
            self.d[key] = (time.time(), val)
        return val

    def _refresh(self, key, fn):
        try:
            val = fn()
            with self.l:
                self.d[key] = (time.time(), val)
        except Exception:
            pass
        finally:
            with self.l:
                self.busy.discard(key)

    def clear(self):
        with self.l:
            self.d.clear()


def need(body, *keys):
    for k in keys:
        if body.get(k) in (None, "", []):
            raise ConsoleError(f"Missing {k}.")
    return [body[k] for k in keys]


def directory_conn(timeout=10):
    """A read-only, bound LDAPS connection to the configured directory (settings: module 'directory'), or None."""
    import ssl
    from ldap3 import Connection, Server, SIMPLE, Tls
    d = S.mod("directory")
    if not (d.get("LDAP_HOST") and d.get("LDAP_BIND")):
        return None
    tls = Tls(ca_certs_file=d.get("LDAP_CA") or None, validate=ssl.CERT_REQUIRED, version=ssl.PROTOCOL_TLS_CLIENT)
    c = Connection(Server(d["LDAP_HOST"], port=636, use_ssl=True, tls=tls, connect_timeout=6), user=d["LDAP_BIND"],
                   password=d.get("LDAP_PASS", ""), authentication=SIMPLE, receive_timeout=timeout)
    return c if c.bind() else None


def base_dn():
    return S.get("directory", "BASE_DN")

