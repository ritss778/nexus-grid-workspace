"""Admin consoles: permission check, password unlock, audit, then the console engine (nexus-consoles on :8201).

Every control centre asks for the person's AD password once; it stays unlocked for 30 minutes of activity (4 hours at most).
The password is sealed with AES-GCM: the database keeps the ciphertext, the browser keeps the key (HttpOnly cookie on the
console API path only), so neither a database dump nor a stolen cookie alone reveals it. The AD console binds as the
person with it, so the domain controller itself enforces their rights."""
import base64, json, secrets, time
from datetime import datetime, timedelta, timezone

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import ad, authz, config
from .auth import audit, client_ip, current
from .db import get_db

router = APIRouter(prefix="/api/console")
UNLOCK_IDLE, UNLOCK_MAX = 30 * 60, 4 * 3600
KEY_COOKIE = "nexus_ck"
KEY_PATHS = ("/api/console", "/api/emp-update", "/api/ad-bulk")   # only the routes that act on AD with the unlocked password
ENGINE = "http://127.0.0.1:8201"
_engine = httpx.Client(timeout=httpx.Timeout(120, connect=5))
_fails = {}
ACCESS = {"read": "ro", "modify": "rm", "full": "rw"}
READ_ONLY_DENY = {("apps", "inspect"), ("ad", "attrs"), ("ad", "query"), ("ad", "deleted")}                       # reads that can reveal secrets stay for full access only
SUPERADMIN_ROUTES = {("ad", "attr/set"), ("ad", "restore"), ("amapi", "connect"), ("amapi", "signup"), ("amapi", "finish"), ("amapi", "device_wipe"), ("amapi", "webtoken"), ("mdm", "mesh/fs"), ("wifi", "connect"), ("wifi", "ssid"), ("authentik", "mfa_policy")}                      # browsing PCs' files: Ritesh only, whatever the console level
def ad_delegates():
    """directory group (lower case) -> the OU its members may manage in the AD console (settings.json divisions: delegate_groups + ou_dn)."""
    return {g.lower(): d["ou_dn"] for d in S.structure.get("divisions", []) if d.get("ou_dn") for g in d.get("delegate_groups", [])}


def _now():
    return datetime.now(timezone.utc)


def _seal(pw):
    key = AESGCM.generate_key(256)
    nonce = secrets.token_bytes(12)
    return base64.urlsafe_b64encode(key).decode(), nonce + AESGCM(key).encrypt(nonce, pw.encode(), b"nexus-console")


def _unseal(key_b64, blob):
    try:
        return AESGCM(base64.urlsafe_b64decode(key_b64)).decrypt(blob[:12], blob[12:], b"nexus-console").decode()
    except Exception:
        return None


def _unlocked_pw(req: Request):
    s = req.state.session
    if not s.unlock_blob or not s.unlock_at or not s.unlock_t0:
        return None
    now = _now()
    if now - s.unlock_at > timedelta(seconds=UNLOCK_IDLE) or now - s.unlock_t0 > timedelta(seconds=UNLOCK_MAX):
        return None
    return _unseal(req.cookies.get(KEY_COOKIE, ""), s.unlock_blob)


def ad_scope(p: authz.Principal):
    """None = whole directory; a list of OU DNs for OU delegates."""
    if p.role in ("admin", "viewer", "siteadmin") or p.superadmin:
        return None
    return [ou for g, ou in ad_delegates().items() if g in p.groups]


@router.get("/{area}/state")
def state(area: str, req: Request, p: authz.Principal = Depends(current)):
    lv = authz.level(p, f"console:{area}")
    if lv == "none":
        raise HTTPException(403, "Your account doesn't have access to this console.")
    s = req.state.session
    left = 0
    if _unlocked_pw(req):
        left = int(min(UNLOCK_IDLE - (_now() - s.unlock_at).total_seconds(), UNLOCK_MAX - (_now() - s.unlock_t0).total_seconds()))
    return {"area": area, "label": authz.CONSOLES.get(area, area), "level": lv, "access": ACCESS[lv], "unlocked": left > 0,
            "seconds_left": max(0, left), "idle": UNLOCK_IDLE, "user": p.username, "scope": ad_scope(p) if area == "ad" else None}


class UnlockIn(BaseModel):
    password: str


@router.post("/unlock")
def unlock(body: UnlockIn, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """One unlock for every control centre."""
    if not any(authz.level(p, f"console:{a}") != "none" for a in authz.CONSOLES):
        raise HTTPException(403, "You have no consoles.")
    ip, now = client_ip(req), time.time()
    for key in (f"u:{p.username}", f"ip:{ip}"):
        _fails[key] = [t for t in _fails.get(key, []) if now - t < 900]
        if len(_fails[key]) >= (5 if key.startswith("u:") else 20):
            raise HTTPException(429, "Too many failed attempts. Wait 15 minutes.")
    if not ad.check_password(p.username, body.password):
        for key in (f"u:{p.username}", f"ip:{ip}"):
            _fails.setdefault(key, []).append(now)
        audit(db, p.username, "console.unlock_failed", ip=ip)
        db.commit()
        raise HTTPException(401, "Incorrect password.")
    k, blob = _seal(body.password)
    s = req.state.session
    s.unlock_blob, s.unlock_at, s.unlock_t0 = blob, _now(), _now()
    audit(db, p.username, "console.unlock", ip=ip)
    db.commit()
    resp = Response(status_code=204)
    for path in KEY_PATHS:          # the approvals in /api/emp-update also write to AD with the unlocked password (fix 21 Dec 2026)
        resp.set_cookie(KEY_COOKIE, k, httponly=True, secure=True, samesite="strict", path=config.BASE_PATH + path, max_age=UNLOCK_MAX)
    return resp


@router.post("/lock")
def lock(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    s = req.state.session
    s.unlock_blob = s.unlock_at = s.unlock_t0 = None
    audit(db, p.username, "console.lock", ip=client_ip(req))
    db.commit()
    resp = Response(status_code=204)
    for path in KEY_PATHS:
        resp.delete_cookie(KEY_COOKIE, path=config.BASE_PATH + path)
    return resp


@router.api_route("/{area}/{route:path}", methods=["GET", "POST"])
async def call(area: str, route: str, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    import re as _re
    from urllib.parse import unquote
    unq_route = unquote(route)
    if "?" in unq_route or "#" in unq_route:
        raise HTTPException(400, "Invalid console path.")
    norm_route = _re.sub(r"/+", "/", unq_route.replace("\\", "/")).strip("/")
    if ".." in norm_route.split("/") or ".." in unquote(area).split("/"):
        raise HTTPException(403, "Invalid console path.")
    if any(x.startswith("_") for x in norm_route.split("/")):               # engine functions for the dashboard itself, never for a browser
        raise HTTPException(404, "Unknown action.")
    lv = authz.level(p, f"console:{area}")
    if area not in authz.CONSOLES or area == "cctv" or lv == "none":
        raise HTTPException(403, "Your account doesn't have access to this console.")
    if area == "assets" and not (p.superadmin or p.role == "admin"):        # unscoped (every company): the scoped console is /api/assets
        raise HTTPException(403, "Open Consoles → Assets: it shows only your companies.")
    if area == "paperless" and not (p.superadmin or p.role == "admin"):     # the whole archive, every division: staff use /documents
        raise HTTPException(403, "Open Documents: it shows the documents of your own division.")
    if (area, norm_route) in SUPERADMIN_ROUTES and not p.superadmin:
        raise HTTPException(403, "Only superadmins can do that.")
    mscope = None
    if area in ("mdm", "android", "netscan"):                              # by division: own devices only (mdm_scope.py)
        import anyio
        from . import mdm_scope
        mscope = await anyio.to_thread.run_sync(lambda: mdm_scope.for_area(area, p, db))
        try:
            sent = json.loads(await req.body() or b"{}") if req.method == "POST" else {}
        except ValueError:
            raise HTTPException(400, "Invalid request.")
        mscope.check(req.method, norm_route, req.query_params, sent if isinstance(sent, dict) else {})
    acc = ACCESS[lv]
    if acc == "ro" and (area, norm_route) in READ_ONLY_DENY:
        raise HTTPException(403, "That detail is only available to administrators.")
    if req.method == "POST":
        if acc == "ro":
            raise HTTPException(403, "Your access to this console is read-only.")
        if acc == "rm" and authz.DESTRUCTIVE.search(norm_route):
            raise HTTPException(403, "Your access lets you make changes here, but not delete, remove or switch things off.")
    pw = _unlocked_pw(req)
    if not pw:
        raise HTTPException(423, "locked")
    s = req.state.session
    s.unlock_at = _now()
    headers = {"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username, "X-Nexus-IP": client_ip(req)}
    if area == "ad":
        headers["X-Nexus-Pw"] = base64.b64encode(pw.encode()).decode()
        sc = ad_scope(p)
        if sc is not None:
            if not sc:
                raise HTTPException(403, "Your account doesn't have access to this console.")
            headers["X-Nexus-Scope"] = json.dumps(sc)
    body = await req.body() if req.method == "POST" else None
    if req.method == "POST":
        try:
            raw = json.loads(body or b"{}")
            detail = {k: v for k, v in raw.items() if not any(x in k.lower() for x in ("pass", "secret", "token", "_tmp", "contents"))} if isinstance(raw, dict) else {}
        except ValueError:
            detail = {}
        audit(db, p.username, f"console.{area}.{route}", str(detail.get("id") or detail.get("dn") or detail.get("name") or "")[:500],
              {k: (v if len(str(v)) < 200 else str(v)[:200]) for k, v in detail.items()}, client_ip(req))
    db.commit()
    import anyio
    r = await anyio.to_thread.run_sync(lambda: _engine.request(req.method, f"{ENGINE}/{area}/{norm_route}", params=dict(req.query_params),
                                                                  content=body, headers={**headers, "Content-Type": "application/json"}))
    if r.status_code == 423:
        s.unlock_blob = s.unlock_at = s.unlock_t0 = None
        db.commit()
    body = r.content
    if norm_route == "file" and r.status_code == 200 and body[:40].lstrip().startswith(b'{"__raw__"'):     # a document passed through (Paperless)
        import re as _re
        j = json.loads(body)
        ct = j.get("ct") or "application/octet-stream"
        view = j.get("inline") and _re.match(r"^(application/pdf|image/(png|jpeg|gif|webp)|text/plain)", ct)
        safe = _re.sub(r'[^\w.() -]', "_", str(j.get("name") or "document"))[:150]
        return Response(base64.b64decode(j["__raw__"]), media_type=ct.split(";")[0] if view else "application/octet-stream", headers={
            "Content-Disposition": f'{"inline" if view else "attachment"}; filename="{safe}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
            "Content-Security-Policy": "frame-ancestors 'self'" if ct.startswith("application/pdf") else "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'"})
    if mscope and r.status_code == 200:
        body = await anyio.to_thread.run_sync(lambda: mscope.trim(norm_route, body))
    if b"://10." in body or b"://127.0.0.1:" in body:            # links to internal addresses → their published names
        from .live import public
        body = public(body.decode("utf-8", "replace")).encode()
    return Response(body, status_code=r.status_code, media_type="application/json")
