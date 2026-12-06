# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""VPN — Headscale through its REST API (/api/v1)."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import datetime as dt, re, time
from consoles import ConsoleError, Cache, env_file, http, need

CFG = env_file("headscale-api.env")
BASE = CFG.get("HS_URL", "").rstrip("/")
SERVER = _NS.url("vpn", "HS_URL")
cache = Cache(15)
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")


def hs(method, path, body=None):
    if not CFG.get("HS_KEY"):
        raise ConsoleError("Headscale API key is missing (/etc/nexus-grid/credentials/headscale-api.env).", 503)
    return http(method, BASE + "/api/v1" + path, body, {"Authorization": "Bearer " + CFG["HS_KEY"]}, what="Headscale")


def _ts(v):
    if not v or v.startswith("0001-"):
        return None
    try:
        return dt.datetime.fromisoformat(v.replace("Z", "+00:00")[:26] + ("+00:00" if v.endswith("Z") else "")).timestamp() * 1000
    except Exception:
        try:
            return dt.datetime.strptime(v[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=dt.timezone.utc).timestamp() * 1000
        except Exception:
            return None


def kind(name):
    n = name.lower()
    if "router" in n or "gateway" in n or "exit" in n:
        return "router"
    if re.search(r"desktop|laptop|notebook|(^|-)pc(-|\d|$)|store-pc|adminhp|thinkpad|elitebook|optiplex|workstation", n):
        return "pc"
    if re.search(r"tab|tablet|ipad", n):
        return "tablet"
    if re.search(r"galaxy|samsung|poco|redmi|iphone|pixel|oneplus|vivo|oppo|realme|xiaomi|moto|phone|ultra|(^|-)[as]\d{2}(-|$)", n):
        return "phone"
    if re.search(r"server|srv|nas|dc\d?$|proxmox|pve", n):
        return "server"
    return "pc"


def _node(x):
    exp = _ts(x.get("expiry"))
    return {"id": x["id"], "name": x.get("givenName") or x.get("name"), "host": x.get("name"), "user": (x.get("user") or {}).get("name", ""),
            "user_id": (x.get("user") or {}).get("id"), "ips": x.get("ipAddresses") or [], "online": bool(x.get("online")),
            "seen": _ts(x.get("lastSeen")), "created": _ts(x.get("createdAt")), "expiry": exp, "expired": bool(exp and exp < time.time() * 1000),
            "tags": x.get("tags") or [], "routes_available": x.get("availableRoutes") or [], "routes_approved": x.get("approvedRoutes") or [],
            "routes_serving": x.get("subnetRoutes") or [], "method": (x.get("registerMethod") or "").replace("REGISTER_METHOD_", "").lower(),
            "kind": kind(x.get("givenName") or x.get("name") or ""), "key_id": (x.get("preAuthKey") or {}).get("id")}


def _nodes():
    return cache.get("nodes", lambda: [_node(x) for x in hs("GET", "/node").get("nodes", [])])


def nodes(q):
    return {"nodes": _nodes(), "users": users_raw(), "server": SERVER}


def users_raw():
    return cache.get("users", lambda: [{"id": u["id"], "name": u["name"], "display": u.get("displayName") or "", "email": u.get("email") or "",
                                        "created": _ts(u.get("createdAt")), "provider": u.get("provider") or "local"} for u in hs("GET", "/user").get("users", [])])


def users(q):
    ns = _nodes()
    out = []
    for u in users_raw():
        mine = [n for n in ns if n["user"] == u["name"]]
        out.append({**u, "nodes": len(mine), "online": sum(n["online"] for n in mine)})
    return {"users": out}


def keys(q):
    out = []
    for k in hs("GET", "/preauthkey").get("preAuthKeys", []):
        exp = _ts(k.get("expiration"))
        out.append({"id": k["id"], "user": (k.get("user") or {}).get("name", ""), "user_id": (k.get("user") or {}).get("id"),
                    "prefix": k.get("key", ""), "reusable": k.get("reusable"), "ephemeral": k.get("ephemeral"), "used": k.get("used"),
                    "expiry": exp, "expired": bool(exp and exp < time.time() * 1000), "created": _ts(k.get("createdAt")), "tags": k.get("aclTags") or []})
    ns = _nodes()
    for k in out:
        k["nodes"] = sum(1 for n in ns if n["key_id"] == k["id"])
    api = [{"id": a["id"], "prefix": a.get("prefix", ""), "expiry": _ts(a.get("expiration")), "created": _ts(a.get("createdAt")), "last": _ts(a.get("lastSeen"))}
           for a in hs("GET", "/apikey").get("apiKeys", [])]
    return {"keys": sorted(out, key=lambda k: -(k["created"] or 0)), "api": api}


def overview(q):
    ns = _nodes()
    now = time.time() * 1000
    kinds = {}
    for n in ns:
        kinds[n["kind"]] = kinds.get(n["kind"], 0) + 1
    routers = [n for n in ns if n["routes_available"]]
    try:
        health = http("GET", BASE + "/health", what="Headscale")
    except ConsoleError as e:
        health = {"status": str(e)}
    return {
        "counts": {"total": len(ns), "online": sum(n["online"] for n in ns), "offline": sum(not n["online"] for n in ns),
                   "seen_24h": sum(1 for n in ns if n["online"] or (n["seen"] and now - n["seen"] < 864e5)),
                   "stale_30d": sum(1 for n in ns if not n["online"] and (not n["seen"] or now - n["seen"] > 30 * 864e5)),
                   "expired": sum(n["expired"] for n in ns), "users": len(users_raw()), "routers": len(routers),
                   "pending_routes": sum(len(set(n["routes_available"]) - set(n["routes_approved"])) for n in ns)},
        "kinds": kinds, "routers": routers, "recent": sorted([n for n in ns if n["created"]], key=lambda n: -n["created"])[:8],
        "health": health, "server": SERVER, "version": "Headscale",
    }


GET_ROUTES = {"overview": overview, "nodes": nodes, "users": users, "keys": keys}


# ------------------------------------------------------------------ actions
def _get(nid):
    n = next((x for x in _nodes() if str(x["id"]) == str(nid)), None)
    if not n:
        raise ConsoleError("VPN device not found.", 404)
    return n


def rename(ctx, body):
    nid, new = need(body, "id", "name")
    new = str(new).strip().lower()
    if not NAME_RE.match(new):
        raise ConsoleError("Name: lowercase letters, digits and dashes (max 63).")
    n = _get(nid)
    hs("POST", f"/node/{n['id']}/rename/{new}")
    ctx.audit("vpn.node.rename", n["name"], to=new)
    cache.clear()
    return {"ok": True}


def expire(ctx, body):
    n = _get(need(body, "id")[0])
    hs("POST", f"/node/{n['id']}/expire")
    ctx.audit("vpn.node.expire", n["name"])
    cache.clear()
    return {"ok": True}


def delete(ctx, body):
    n = _get(need(body, "id")[0])
    if body.get("confirm") != n["name"]:
        raise ConsoleError("Type the device name exactly to confirm.")
    hs("DELETE", f"/node/{n['id']}")
    ctx.audit("vpn.node.delete", n["name"])
    cache.clear()
    return {"ok": True}


def tags(ctx, body):
    n = _get(need(body, "id")[0])
    tg = [t.strip() for t in body.get("tags") or [] if t.strip()]
    tg = [t if t.startswith("tag:") else "tag:" + t for t in tg]
    if any(not re.match(r"^tag:[a-z0-9-]{1,40}$", t) for t in tg):
        raise ConsoleError("Tags: lowercase letters, digits and dashes.")
    hs("POST", f"/node/{n['id']}/tags", {"tags": tg})
    ctx.audit("vpn.node.tags", n["name"], tags=",".join(tg))
    cache.clear()
    return {"ok": True}


def routes(ctx, body):
    n = _get(need(body, "id")[0])
    want = [r for r in body.get("routes") or [] if r in n["routes_available"]]
    hs("POST", f"/node/{n['id']}/approve_routes", {"routes": want})
    ctx.audit("vpn.node.routes", n["name"], routes=",".join(want) or "none")
    cache.clear()
    return {"ok": True}


def user_add(ctx, body):
    name = str(need(body, "name")[0]).strip().lower()
    if not NAME_RE.match(name):
        raise ConsoleError("User name: lowercase letters, digits and dashes.")
    hs("POST", "/user", {"name": name, "displayName": str(body.get("display") or "")[:80], "email": str(body.get("email") or "")[:120]})
    ctx.audit("vpn.user.add", name)
    cache.clear()
    return {"ok": True}


def user_rename(ctx, body):
    uid, new = need(body, "id", "name")
    new = str(new).strip().lower()
    if not NAME_RE.match(new):
        raise ConsoleError("User name: lowercase letters, digits and dashes.")
    hs("POST", f"/user/{uid}/rename/{new}")
    ctx.audit("vpn.user.rename", uid, to=new)
    cache.clear()
    return {"ok": True}


def user_delete(ctx, body):
    uid = need(body, "id")[0]
    u = next((x for x in users_raw() if str(x["id"]) == str(uid)), None)
    if not u or body.get("confirm") != u["name"]:
        raise ConsoleError("Type the user name exactly to confirm.")
    if any(n["user"] == u["name"] for n in _nodes()):
        raise ConsoleError("This user still has devices. Delete or move them first.")
    hs("DELETE", f"/user/{u['id']}")
    ctx.audit("vpn.user.delete", u["name"])
    cache.clear()
    return {"ok": True}


def key_add(ctx, body):
    uid = need(body, "user_id")[0]
    days = max(1, min(int(body.get("days") or 7), 365))
    exp = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    tg = [t if t.startswith("tag:") else "tag:" + t for t in (body.get("tags") or []) if t]
    r = hs("POST", "/preauthkey", {"user": str(uid), "reusable": bool(body.get("reusable")), "ephemeral": bool(body.get("ephemeral")),
                                    "expiration": exp, "aclTags": tg})
    k = (r or {}).get("preAuthKey") or {}
    ctx.audit("vpn.key.add", k.get("id", "?"), user=uid, days=days, reusable=bool(body.get("reusable")))
    return {"ok": True, "key": k.get("key"), "expiry": exp, "server": SERVER}


def key_expire(ctx, body):
    kid, uid = need(body, "id", "user_id")
    hs("POST", "/preauthkey/expire", {"user": str(uid), "id": str(kid)})
    ctx.audit("vpn.key.expire", kid)
    return {"ok": True}


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"node/rename": rename, "node/expire": expire, "node/delete": delete, "node/tags": tags, "node/routes": routes,
               "user/add": user_add, "user/rename": user_rename, "user/delete": user_delete, "key/add": key_add, "key/expire": key_expire,
               "refresh": refresh}
