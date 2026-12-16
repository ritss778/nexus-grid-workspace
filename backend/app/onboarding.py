"""Onboarding (the old portal's onboard.py, run by the console engine): /portal/onboard for HR and IT, signed in;
/portal/join/<token> is the joiner's public form (the token is the key, as before)."""
import hmac, json
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

import httpx
from starlette.concurrency import run_in_threadpool
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from . import authz, config
from .auth import COOKIE, _hash, client_ip
from .db import SessionLocal
from .models import Session

router = APIRouter()
_http = httpx.Client(timeout=60)
OLD_ROLE = {"admin": "admin", "siteadmin": "siteadmin", "viewer": "viewer"}


async def _forward(req: Request, path: str, who: dict | None):
    if ".." in unquote(path).replace("\\", "/").split("/"):
        raise HTTPException(403, "Invalid path.")
    h = {"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-IP": client_ip(req), "Content-Type": req.headers.get("content-type", "application/json")}
    if who:
        h.update(who)
    body = await req.body() if req.method == "POST" else None
    r = await run_in_threadpool(_http.request, req.method, "http://127.0.0.1:8201" + path, params=dict(req.query_params), content=body, headers=h)
    keep = {k: v for k, v in r.headers.items() if k.lower() in ("content-type", "content-security-policy", "cache-control", "location", "x-frame-options", "content-disposition")}
    return Response(r.content, status_code=r.status_code, headers=keep)


@router.api_route("/portal/join/{rest:path}", methods=["GET", "POST"])
async def join(rest: str, req: Request):
    from . import leavelinks                      # a leaving-request link is answered here; every other token is an onboarding form
    r = await leavelinks.public(rest, req)
    if r is not None:
        return r
    return await _forward(req, "/portal/join/" + rest, None)


@router.api_route("/portal/onboard{rest:path}", methods=["GET", "POST"])
async def onboard(rest: str, req: Request):
    raw = req.cookies.get(COOKIE)
    db = SessionLocal()
    try:
        s = db.get(Session, _hash(raw)) if raw else None
        now = datetime.now(timezone.utc)
        if s and (now - s.last_seen > timedelta(seconds=config.SESSION_IDLE) or now - s.created > timedelta(seconds=config.SESSION_MAX)):
            db.delete(s); db.commit()
            s = None
        if not s or not s.user.enabled:
            if req.method == "GET" and not rest.startswith("/api"):
                return Response(status_code=302, headers={"Location": "/signin?next=/portal/onboard"})
            raise HTTPException(401, "Sign in again.")
        s.last_seen = now
        db.commit()
        p = authz.principal(db, s.user)
        sent = req.headers.get("x-csrf") or req.headers.get("x-csrf-token") or ""
        ok = req.method == "POST" and bool(sent) and hmac.compare_digest(sent, s.csrf)
        who = {"X-Nexus-User": p.username, "X-Nexus-Name": p.name.encode("ascii", "ignore").decode() or p.username,
               "X-Nexus-Role": OLD_ROLE.get(p.role, p.division or "general") if not p.superadmin else "admin",
               "X-Nexus-Groups": json.dumps(sorted(g for g in {x.name for x in s.user.groups})), "X-Nexus-Csrf": s.csrf, "X-Nexus-Csrf-Ok": "1" if ok else "0"}
    finally:
        db.close()
    return await _forward(req, "/portal/onboard" + rest, who)
