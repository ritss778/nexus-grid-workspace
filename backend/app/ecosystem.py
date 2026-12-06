"""Ecosystem — every app and service connected to this workspace in one picture: what it does, which product, where it lives,
whether it answers, and where to use it inside the workspace. Built from catalog/modules.json and the installation's settings.

Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException

from . import authz, config
from nexus_settings import S
from .auth import current

router = APIRouter(prefix="/api/ecosystem")
_http = httpx.Client(timeout=10)
_cache = {"t": 0, "v": None}

# where each module lives inside the workspace (module id -> page); modules without a page open their own web address
ROUTES = {"directory": "/consoles/ad", "sso-admin": "/consoles/authentik", "vault": "/consoles/vault", "certs": "/consoles/certs", "vpn": "/consoles/vpn",
          "windows-mdm": "/consoles/mdm", "android-mdm": "/consoles/android", "assets": "/consoles/assets", "imaging": "/consoles/fog",
          "printers": "/consoles/print", "hypervisor": "/consoles/servers", "storage": "/consoles/truenas", "firewall": "/consoles/firewall",
          "wifi": "/consoles/wifi", "ipam": "/consoles/ipam", "cloudflare": "/consoles/cloudflare", "lan-tools": "/consoles/netscan",
          "monitoring": "/infrastructure", "logs": "/logs", "jobs": "/consoles/jobs", "push": "/alerts", "tickets": "/tickets", "documents": "/consoles/paperless",
          "phones": "/consoles/pbx", "cctv": "/cctv", "workplace": "/today", "people-ops": "/onboarding", "operations": "/taskmanager", "billing": "/billing",
          "downloads": "/downloads"}
_health = {"t": 0, "v": {}}


def _up(urls):
    """{url: True/False} — each module's own address answers (any HTTP status below 500), cached a minute."""
    import concurrent.futures as cf
    if time.time() - _health["t"] < 60:
        return _health["v"]
    def one(u):
        try:
            return u, _http.get(u, timeout=4, follow_redirects=False).status_code < 500
        except Exception:
            return u, False
    with cf.ThreadPoolExecutor(8) as ex:
        v = dict(ex.map(one, urls))
    _health.update(t=time.time(), v=v)
    return v


def apps():
    """(id, name, group, what, product, url, route, support) for every enabled module."""
    out = []
    for mid, m in S.catalog.items():
        if mid == "core" or not S.enabled(mid):
            continue
        prov = next((p for p in m["providers"] if p["id"] == S.provider(mid)), m["providers"][0])
        url = S.public_links().get(mid, {}).get("url", "")
        route = ROUTES.get(mid) if S.full(mid) else ("ext:" + url if url else "")
        out.append((mid, m["name"], m["category"], m["description"], prov["name"], url, route, prov["support"]))
    return out


def _status():
    if time.time() - _cache["t"] < 20 and _cache["v"] is not None:
        return _cache["v"]
    out = {}
    try:
        r = _http.get(config.PROMETHEUS + "/api/v1/query", params={"query": "probe_success"}).json()
        for x in r["data"]["result"]:
            n = x["metric"].get("service")
            if n:
                out[n] = max(out.get(n, 0), int(float(x["value"][1])))
    except Exception:
        out = {}
    _cache.update(t=time.time(), v=out)
    return out


FLOWS = []          # how data moves between apps: described per installation in a later release


@router.get("/overview")
def overview(p=Depends(current)):
    if not authz.can(p, "tab:home"):
        raise HTTPException(403, "You don't have access to this.")
    lst = apps()
    health = _up([x[5] for x in lst if x[5]])
    out = []
    for i, n, g, d, prod, url, route, support in lst:
        out.append({"id": i, "name": n, "group": g, "what": d, "where": prod, "up": health.get(url) if url else None, "route": route,
                    "signin": {"full": "Workspace", "signin": "Sign-in", "link": "Its own sign-in"}.get(support, ""), "links": []})
    apps_ = out
    known = [a for a in apps_ if a["up"] is not None]
    return {"apps": apps_, "flows": [{"name": a, "text": b} for a, b in FLOWS], "up": sum(1 for a in known if a["up"]), "checked": len(known), "down": [a["name"] for a in known if not a["up"]]}
