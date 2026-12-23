"""Sign-in: built-in accounts, single sign-on through any OpenID Connect provider (authentik, Keycloak, Authelia,
ZITADEL, Entra ID, Google …) and directory passwords (AD / LDAP). Server-side sessions in PostgreSQL, CSRF.

Sessions survive restarts of the app, so deploying a change does not sign everyone out.

Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import base64, hashlib, logging, secrets, time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

import httpx
from authlib.jose import JsonWebKey, jwt
from authlib.jose.errors import JoseError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DB

from . import ad, authz, config
from .db import get_db
from .models import Audit, Group, Session, User
from nexus_settings import S

log = logging.getLogger("nexus.auth")
router = APIRouter()
COOKIE = "nexus_sid"
signer = URLSafeTimedSerializer(config.SESSION_SECRET, salt="nexus-oidc")
_disc = {"t": 0, "d": None, "jwks": None}
_fails = {}                     # break-glass rate limit: key -> [timestamps]


def _now():
    return datetime.now(timezone.utc)


def _hash(v):
    return hashlib.sha256(v.encode()).hexdigest()


def client_ip(req: Request):
    return req.headers.get("x-real-ip") or (req.client.host if req.client else "")


def audit(db: DB, actor, action, target="", detail=None, ip=""):
    db.add(Audit(actor=actor, action=action, target=target, detail=detail or {}, ip=ip))


# ---------------------------------------------------------------- OIDC
def _internal(url):
    """With OIDC_INTERNAL set (provider running next door), talk to it directly instead of through the public address."""
    return url.replace(config.OIDC_PUBLIC, config.OIDC_INTERNAL) if config.OIDC_INTERNAL and config.OIDC_PUBLIC else url


def _http():
    hdr = {"X-Forwarded-Proto": "https"}
    if config.OIDC_INTERNAL and config.OIDC_PUBLIC:
        hdr["Host"] = config.OIDC_PUBLIC.split("://", 1)[1]
    return httpx.Client(timeout=15, headers=hdr, follow_redirects=False)


def discovery():
    if _disc["d"] and time.time() - _disc["t"] < 3600:
        return _disc["d"]
    with _http() as h:
        d = h.get(_internal(config.OIDC_ISSUER.rstrip("/")) + "/.well-known/openid-configuration").raise_for_status().json()
        _disc["jwks"] = JsonWebKey.import_key_set(h.get(_internal(d["jwks_uri"])).raise_for_status().json())
    _disc.update(t=time.time(), d=d)
    return d


def _origin(req: Request):
    if S.public_url:
        return S.public_url
    host = req.headers.get("x-forwarded-host") or req.headers.get("host") or "localhost"
    return f"https://{host.split(',')[0].strip()}"


def _safe_next(n: str) -> str:
    """Only a path on this site: no scheme-relative '//' or '/\\' (browsers read '\\' as '/'), no control characters."""
    if not n.startswith("/") or n.startswith("//") or "\\" in n or any(ord(c) < 32 for c in n):
        return "/"
    return n


@router.get("/auth/login")
def login(req: Request, next: str = "/"):
    if not config.sso_on():
        return RedirectResponse("/signin?error=nosso", 302)
    d = discovery()
    verifier = secrets.token_urlsafe(48)
    bind = secrets.token_urlsafe(24)
    state = {"n": secrets.token_urlsafe(16), "v": verifier, "next": _safe_next(next),
             "r": _origin(req) + config.BASE_PATH + "/auth/callback", "b": _hash(bind)}
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    q = {"response_type": "code", "client_id": config.OIDC_CLIENT_ID, "redirect_uri": state["r"], "scope": "openid profile email",
         "state": signer.dumps(state), "nonce": state["n"], "code_challenge": challenge, "code_challenge_method": "S256"}
    resp = RedirectResponse(d["authorization_endpoint"] + "?" + urlencode(q), status_code=302)
    resp.set_cookie("nexus_oidc_bind", bind, httponly=True, secure=True, samesite="lax", path=config.BASE_PATH or "/", max_age=600)
    return resp


@router.get("/auth/callback")
def callback(req: Request, code: str = "", state: str = "", error: str = "", db: DB = Depends(get_db)):
    if error:
        return RedirectResponse("/signin?error=" + quote(error[:60], safe=""), 302)
    try:
        st = signer.loads(state, max_age=600)
    except BadSignature:
        return RedirectResponse("/signin?error=expired", 302)
    bind = req.cookies.get("nexus_oidc_bind", "")
    if not bind or not st.get("b") or not secrets.compare_digest(_hash(bind), st["b"]):
        return RedirectResponse("/signin?error=expired", 302)
    d = discovery()
    with _http() as h:
        tok = h.post(_internal(d["token_endpoint"]), data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": st["r"], "code_verifier": st["v"],
            "client_id": config.OIDC_CLIENT_ID, "client_secret": config.OIDC_CLIENT_SECRET})
    if tok.status_code != 200:
        log.warning("token exchange failed: %s %s", tok.status_code, tok.text[:300])
        return RedirectResponse("/signin?error=token", 302)
    try:
        id_tok = tok.json()["id_token"]
    except (KeyError, ValueError, TypeError):
        log.warning("token response missing id_token")
        return RedirectResponse("/signin?error=token", 302)
    try:
        claims = jwt.decode(id_tok, _disc["jwks"],
                            claims_options={"iss": {"essential": True, "value": config.OIDC_ISSUER},
                                            "aud": {"essential": True, "value": config.OIDC_CLIENT_ID}})
        claims.validate(leeway=60)
    except JoseError:
        _disc["t"] = 0
        try:
            discovery()
            claims = jwt.decode(id_tok, _disc["jwks"],
                                claims_options={"iss": {"essential": True, "value": config.OIDC_ISSUER},
                                                "aud": {"essential": True, "value": config.OIDC_CLIENT_ID}})
            claims.validate(leeway=60)
        except Exception as e:
            log.warning("id_token decode failed: %s", e)
            return RedirectResponse("/signin?error=token", 302)
    except Exception as e:
        log.warning("id_token validation failed: %s", e)
        return RedirectResponse("/signin?error=token", 302)
    if claims.get("nonce") != st["n"]:
        return RedirectResponse("/signin?error=nonce", 302)
    username = (claims.get("preferred_username") or claims.get("sub") or "").split("@")[0].split("\\")[-1].lower()
    if not username:
        return RedirectResponse("/signin?error=token", 302)
    if not config.directory_on():
        _provision_from_token(db, username, claims)
    return _start_session(req, db, username, "sso", st["next"])


def _provision_from_token(db: DB, username: str, claims):
    """No directory: the sign-in provider is the source of people. Create/refresh the person from the token, with the
    groups it carries (authentik and Keycloak can send a 'groups' claim) so admin/staff group mapping still works."""
    u = db.scalar(select(User).where(User.username == username))
    if u and u.local:
        return                                           # a built-in account of the same name keeps its own settings
    u = u or User(username=username, in_ad=False)
    u.display_name = str(claims.get("name") or u.display_name or username)[:256]
    u.first_name = str(claims.get("given_name") or u.display_name.split(" ")[0])[:128]
    u.email = str(claims.get("email") or u.email or "")[:256]
    u.enabled = True
    names = [str(g).split("/")[-1][:128] for g in (claims.get("groups") or []) if g][:200]
    if names:
        have = {g.name.lower(): g for g in db.scalars(select(Group).where(Group.name.in_(names)))}
        for n in names:
            if n.lower() not in have:
                g = Group(name=n, dn="", description="from sign-in provider")
                db.add(g)
                have[n.lower()] = g
        u.groups = list(have.values())
    db.add(u)
    db.commit()


def _start_session(req: Request, db: DB, username: str, method: str, nxt: str):
    ad.sync_one(username)
    user = db.scalar(select(User).where(User.username == username))
    from . import switches
    if user and user.enabled and not switches.on("signin", db):
        pu = authz.principal(db, user)
        if not (pu.superadmin or pu.role == "admin"):
            audit(db, username, "signin.refused", detail={"why": "staff sign-in paused", "method": method}, ip=client_ip(req))
            db.commit()
            return RedirectResponse("/signin?error=paused", 302)
    if not user or not user.enabled:
        audit(db, username, "signin.refused", detail={"why": "not in AD or disabled", "method": method}, ip=client_ip(req))
        db.commit()
        return RedirectResponse("/signin?error=disabled", 302)
    from . import lockout
    if lockout.active(db, username):                       # emergency lockout: refused even if AD still says yes
        audit(db, username, "signin.refused", detail={"why": "locked out", "method": method}, ip=client_ip(req))
        db.commit()
        return RedirectResponse("/signin?error=disabled", 302)
    raw = secrets.token_urlsafe(32)
    db.add(Session(id=_hash(raw), user_id=user.id, csrf=secrets.token_urlsafe(24), ip=client_ip(req),
                   user_agent=(req.headers.get("user-agent") or "")[:500], method=method))
    user.last_login = _now()
    audit(db, username, "signin", detail={"method": method}, ip=client_ip(req))
    db.commit()
    # next: a page of the app ("/t/…") or one of the helper pages the app gates ("/files/…", "/howto/…")
    dest = nxt[4:] or "/" if nxt.startswith("/app/") and not nxt.startswith(("/app/api/", "/app/svc/")) else nxt   # pages live at the site root now
    dest = _safe_next(dest)
    resp = RedirectResponse(dest, 302)
    resp.delete_cookie("nexus_oidc_bind", path=config.BASE_PATH or "/")
    resp.delete_cookie(COOKIE, path=config.BASE_PATH)          # sessions before 18 Nov were scoped to /app only
    resp.set_cookie(COOKIE, raw, httponly=True, secure=True, samesite="lax", path="/", max_age=config.SESSION_MAX)
    return resp


# ---------------------------------------------------------------- built-in accounts
def hash_password(pw: str) -> str:
    """scrypt (n=2^15, r=8, p=1), random 16-byte salt."""
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 15, r=8, p=1, maxmem=64 * 2 ** 20, dklen=32)
    return f"scrypt$15$8$1${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        kind, n, r, p_, salt, h = stored.split("$")
        if kind != "scrypt" or not pw or len(pw) > 512:
            return False
        got = hashlib.scrypt(pw.encode(), salt=base64.b64decode(salt), n=2 ** int(n), r=int(r), p=int(p_), maxmem=64 * 2 ** 20, dklen=32)
        return secrets.compare_digest(got, base64.b64decode(h))
    except (ValueError, TypeError):
        return False


class PasswordIn(BaseModel):
    username: str
    password: str


@router.post("/auth/password")
def password_login(body: PasswordIn, req: Request, db: DB = Depends(get_db)):
    """Built-in accounts always; directory (AD/LDAP) passwords only while 'Password sign-in' is switched on
    (an administrator turns it off once single sign-on is in use)."""
    from . import switches
    u = body.username.strip().split("@")[0].split("\\")[-1].lower()
    now = time.time()
    for key in (f"u:{u}", f"ip:{client_ip(req)}"):
        _fails[key] = [t for t in _fails.get(key, []) if now - t < 900]
        if len(_fails[key]) >= (5 if key.startswith("u:") else 20):
            raise HTTPException(429, "Too many attempts. Wait 15 minutes.")
    local = db.scalar(select(User).where(User.username == u, User.local.is_(True)))
    if local:
        ok = local.enabled and verify_password(body.password, local.password_hash)
    elif not switches.on("pwlogin", db):
        raise HTTPException(403, "Password sign-in is off. Use single sign-on.")
    else:
        ok = ad.check_password(u, body.password)
    if not ok:
        for key in (f"u:{u}", f"ip:{client_ip(req)}"):
            _fails.setdefault(key, []).append(now)
        audit(db, u, "signin.failed", detail={"method": "password"}, ip=client_ip(req))
        db.commit()
        raise HTTPException(401, "Wrong user name or password.")
    r = _start_session(req, db, u, "password", "/")
    cookies = {k: v for k, v in r.headers.items() if k.lower() == "set-cookie"}
    if not cookies:
        raise HTTPException(403, "Sign-in is currently paused or disabled.")
    return Response(status_code=204, headers=cookies)


@router.post("/auth/logout")
def logout(req: Request, db: DB = Depends(get_db)):
    raw = req.cookies.get(COOKIE)
    if raw:
        db.execute(delete(Session).where(Session.id == _hash(raw)))
        db.commit()
    resp = Response(status_code=204)
    resp.delete_cookie(COOKIE, path=config.BASE_PATH)
    resp.delete_cookie(COOKIE, path="/")
    return resp


# ---------------------------------------------------------------- per-request
def _resolve_session(req: Request, db: DB) -> tuple[Session, authz.Principal]:
    raw = req.cookies.get(COOKIE)
    if not raw:
        raise HTTPException(401, "Not signed in")
    s = db.get(Session, _hash(raw))
    now = _now()
    if not s or now - s.last_seen > timedelta(seconds=config.SESSION_IDLE) or now - s.created > timedelta(seconds=config.SESSION_MAX) \
            or not s.user.enabled:
        if s:
            db.delete(s)
            db.commit()
        raise HTTPException(401, "Session ended")
    if now - s.last_seen > timedelta(seconds=60):
        s.last_seen = now
        db.commit()
    p = authz.principal(db, s.user)
    req.state.session = s
    req.state.principal = p
    return s, p


def current(req: Request, db: DB = Depends(get_db)) -> authz.Principal:
    s, p = _resolve_session(req, db)
    if req.method not in ("GET", "HEAD", "OPTIONS") and not secrets.compare_digest(req.headers.get("x-csrf-token", ""), s.csrf):
        raise HTTPException(403, "Bad CSRF token")
    from . import divs
    divs.enter(db, p)                       # from here every query on this request sees only this person's divisions
    return p


def need(area: str, lv: str = "read"):
    def dep(p: authz.Principal = Depends(current)):
        if not authz.can(p, area, lv):
            raise HTTPException(403, "You don't have access to this.")
        return p
    return dep


def manager(p: authz.Principal = Depends(current)):
    if not authz.is_manager(p):
        raise HTTPException(403, "Only dashboard managers can do this.")
    return p


def manager_read(p: authz.Principal = Depends(current)):
    """Read-only look at the permission pages: managers, and owners (view-only)."""
    if not authz.can_view_admin(p):
        raise HTTPException(403, "Only dashboard managers can do this.")
    return p


@router.get("/auth/logout-get")
def logout_get(req: Request, db: DB = Depends(get_db)):
    """Sign-out links on older pages (/logout)."""
    sfs = (req.headers.get("sec-fetch-site") or "").lower()
    if sfs == "cross-site":
        raise HTTPException(403, "Cross-site logout blocked.")
    raw = req.cookies.get(COOKIE)
    if raw:
        db.execute(delete(Session).where(Session.id == _hash(raw)))
        db.commit()
    resp = RedirectResponse("/signin?bye=1", 302)
    resp.delete_cookie(COOKIE, path=config.BASE_PATH)
    resp.delete_cookie(COOKIE, path="/")
    return resp
