#!/usr/bin/python3 -I
"""NEXUS-GRID API gateway — the one door between the dashboard and the apps' APIs.

The dashboard no longer holds the apps' API keys: they live only in this service (root-only file, loaded as a systemd credential). A caller shows a
gateway token, names a service (/gw/<service>/…), and the gateway checks the call against that service's allow-list (method + path), applies a per-caller
rate limit, adds the app's credentials, forwards it, and records the call (who, what, result, how long). Anything not on the list is refused and logged.
Listens on 127.0.0.1 only."""
import asyncio, collections, hmac, json, os, posixpath, re, threading, time
from urllib.parse import unquote

import httpx
import uvicorn
from fastapi import FastAPI, Request, Response
from fastapi.responses import StreamingResponse

CRED = os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials")
CFG = json.load(open(os.path.join(CRED, "gateway.json")))
STATE = os.environ.get("STATE_DIRECTORY", "/var/lib/nexus-gateway")
LOG = os.path.join(STATE, "access.log")
SERVICES = {k: {**v, "_allow": [(re.compile("^(?:" + m + ")$"), re.compile(p)) for m, p in v["allow"]]} for k, v in CFG["services"].items()}
CONSUMERS = {v: k for k, v in CFG["consumers"].items()}
ADMINS = set(CFG.get("admins", []))
RECENT = collections.deque(maxlen=400)
EVENTS = collections.deque(maxlen=60000)          # (t, service, consumer, status, ms, outcome)
RATE = collections.defaultdict(collections.deque)
LOCK = threading.Lock()
HOP = {"connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding", "host", "authorization", "x-gateway-token", "x-forward-authorization", "cookie"}
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
clients = {}


SESSIONS = {}          # service -> (token, expires)
SESSION_LOCKS = {}


def _consumer(tok: str):
    if not tok:
        return None
    for secret, name in CONSUMERS.items():
        if hmac.compare_digest(tok, secret):
            return name
    return None


async def session_token(svc, s):
    """Services whose API wants a login first (Kasm admin API): log in with the stored account, keep the token for a few minutes."""
    sa = s["session_auth"]
    t = SESSIONS.get(svc)
    if t and t[1] > time.time():
        return t[0]
    lock = SESSION_LOCKS.setdefault(svc, asyncio.Lock())
    async with lock:
        t = SESSIONS.get(svc)
        if t and t[1] > time.time():
            return t[0]
        try:
            r = await client(svc).post(s["base"] + sa["login_path"], json=sa["login_body"])
            data = r.json() if r.status_code == 200 else {}
        except Exception:
            return None
        if r.status_code != 200 or not isinstance(data, dict) or sa["token_field"] not in data:
            return None
        SESSIONS[svc] = (data[sa["token_field"]], time.time() + sa.get("ttl", 600))
        return SESSIONS[svc][0]


def client(svc):
    if svc not in clients:
        clients[svc] = httpx.AsyncClient(verify=SERVICES[svc].get("verify", True), timeout=SERVICES[svc].get("timeout", 30), follow_redirects=False)
    return clients[svc]


def record(svc, who, method, path, status, ms, outcome):
    row = {"t": time.time(), "svc": svc, "who": who, "m": method, "p": path[:160], "s": status, "ms": ms, "o": outcome}
    with LOCK:
        RECENT.appendleft(row)
        EVENTS.append((row["t"], svc, who, status, ms, outcome))
    try:
        if os.path.exists(LOG) and os.path.getsize(LOG) > 20_000_000:
            os.replace(LOG, LOG + ".1")
        with open(LOG, "a") as f:
            f.write(json.dumps(row) + "\n")
    except OSError:
        pass


def load_history():
    try:
        cut = time.time() - 86400
        for line in open(LOG):
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if r["t"] > cut:
                EVENTS.append((r["t"], r["svc"], r["who"], r["s"], r["ms"], r["o"]))
                RECENT.appendleft(r)
    except OSError:
        pass


def limited(who, svc, per_min):
    q, now = RATE[(who, svc)], time.time()
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= per_min:
        return True
    q.append(now)
    return False


@app.get("/gw/_health")
async def health():
    return {"ok": True, "services": list(SERVICES)}


@app.get("/gw/_stats")
async def stats(req: Request):
    who = _consumer(req.headers.get("x-gateway-token", ""))
    if not who or who not in ADMINS:
        return Response(status_code=403)
    now = time.time()
    with LOCK:
        ev = list(EVENTS)
        recent = list(RECENT)[:80]
    out = {}
    for svc in SERVICES:
        e = [x for x in ev if x[1] == svc]
        h1, d1 = [x for x in e if now - x[0] < 3600], [x for x in e if now - x[0] < 86400]
        out[svc] = {"calls_1h": len(h1), "calls_24h": len(d1), "errors_24h": sum(1 for x in d1 if x[3] >= 500 or x[3] == 0), "blocked_24h": sum(1 for x in d1 if x[5] in ("denied", "rate", "badtoken")),
                    "avg_ms": round(sum(x[4] for x in d1) / len(d1)) if d1 else 0, "last": max((x[0] for x in e), default=0), "rate_per_min": SERVICES[svc].get("rate", 120),
                    "rules": [f"{m} {p}" for m, p in SERVICES[svc]["allow"]], "secret": "injected" if (SERVICES[svc].get("auth") or SERVICES[svc].get("body_auth") or SERVICES[svc].get("session_auth")) else ("caller's own token" if SERVICES[svc].get("forward_authorization") else "none"),
                    "target": re.sub(r"//[^/@]*@", "//", SERVICES[svc]["base"])}
    who24 = collections.Counter(x[2] for x in ev if now - x[0] < 86400)
    return {"services": out, "consumers": dict(who24), "recent": recent, "since": min((x[0] for x in ev), default=now)}


@app.api_route("/gw/{svc}/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def proxy(svc: str, path: str, req: Request):
    t0 = time.time()
    raw_path = unquote("/" + path).replace("\\", "/")
    if "?" in raw_path or "#" in raw_path or any(ord(c) < 32 for c in raw_path) or ".." in raw_path.split("/"):
        record(svc, "unknown", req.method, raw_path, 403, 0, "denied")
        return Response('{"error":"invalid path"}', 403, media_type="application/json")
    raw_path = re.sub(r"^/+", "/", raw_path)
    path = posixpath.normpath(raw_path)
    if raw_path.endswith("/") and path != "/":
        path += "/"
    who = _consumer(req.headers.get("x-gateway-token", ""))
    if not who:
        record(svc, "unknown", req.method, path, 401, 0, "badtoken")
        return Response('{"error":"unauthorised"}', 401, media_type="application/json")
    s = SERVICES.get(svc)
    if not s:
        record(svc, who, req.method, path, 404, 0, "denied")
        return Response('{"error":"no such service"}', 404, media_type="application/json")
    if not any(m.match(req.method) and p.match(path) for m, p in s["_allow"]):
        record(svc, who, req.method, path, 403, 0, "denied")
        return Response('{"error":"not allowed by the gateway"}', 403, media_type="application/json")
    if limited(who, svc, s.get("rate", 120)):
        record(svc, who, req.method, path, 429, 0, "rate")
        return Response('{"error":"too many requests"}', 429, media_type="application/json", headers={"Retry-After": "10"})
    headers = {k: v for k, v in req.headers.items() if k.lower() not in HOP}
    a = s.get("auth")
    if a:
        headers[a["header"]] = a["value"]
    if s.get("forward_authorization") and req.headers.get("x-forward-authorization"):
        headers["Authorization"] = req.headers["x-forward-authorization"]
    body = await req.body()
    if s.get("session_auth"):
        tok = await session_token(svc, s)
        if not tok:
            record(svc, who, req.method, path, 502, int((time.time() - t0) * 1000), "error")
            return Response('{"error":"the service refused the gateway\'s login"}', 502, media_type="application/json")
        try:
            j = json.loads(body or b"{}")
            if not isinstance(j, dict):
                return Response('{"error":"bad json"}', 400, media_type="application/json")
        except ValueError:
            return Response('{"error":"bad json"}', 400, media_type="application/json")
        j.update({k: (tok if v == "{token}" else v) for k, v in s["session_auth"]["inject"].items()})
        body = json.dumps(j).encode()
        headers["Content-Type"] = "application/json"
    if s.get("body_auth"):
        try:
            j = json.loads(body or b"{}")
            if not isinstance(j, dict):
                return Response('{"error":"bad json"}', 400, media_type="application/json")
        except ValueError:
            return Response('{"error":"bad json"}', 400, media_type="application/json")
        j.update(s["body_auth"])
        body = json.dumps(j).encode()
        headers["Content-Type"] = "application/json"
    if s.get("stream"):
        # streamed services (the local AI): pass chunks through as they are produced, and close the upstream request the
        # moment the caller goes away, so an abandoned answer never keeps the AI busy for everyone else
        try:
            up = await client(svc).send(client(svc).build_request(req.method, s["base"] + path, params=req.query_params, content=body or None, headers=headers), stream=True)
        except Exception as e:
            record(svc, who, req.method, path, 0, int((time.time() - t0) * 1000), "error")
            return Response(json.dumps({"error": "the service did not answer", "why": type(e).__name__}), 502, media_type="application/json")

        async def relay():
            try:
                async for chunk in up.aiter_raw():
                    yield chunk
            finally:
                await up.aclose()
                record(svc, who, req.method, path, up.status_code, int((time.time() - t0) * 1000), "ok" if up.status_code < 500 else "error")
        return StreamingResponse(relay(), up.status_code, media_type=up.headers.get("content-type"))
    try:
        r = await client(svc).request(req.method, s["base"] + path, params=req.query_params, content=body or None, headers=headers)
    except Exception as e:
        record(svc, who, req.method, path, 0, int((time.time() - t0) * 1000), "error")
        return Response(json.dumps({"error": "the service did not answer", "why": type(e).__name__}), 502, media_type="application/json")
    ms = int((time.time() - t0) * 1000)
    record(svc, who, req.method, path, r.status_code, ms, "ok" if r.status_code < 500 else "error")
    return Response(r.content, r.status_code, media_type=r.headers.get("content-type"))


if __name__ == "__main__":
    os.makedirs(STATE, exist_ok=True)
    load_history()
    uvicorn.run(app, host="127.0.0.1", port=8300, log_level="warning", access_log=False)
