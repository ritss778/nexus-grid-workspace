"""Sign-in hand-off for the native Android app (NEXUS-GRID launcher 2.x).

The phone signs in in its real browser (Chrome Custom Tab: Cloudflare Access + company SSO, passkeys and captchas all work there),
then this endpoint mints a separate app session and hands it back to the app through nexusworkspace://signin.
The hand-off is encrypted to a one-time P-256 key the app generated (ECDH + HKDF-SHA256 + AES-256-GCM, bound to the app's random
state), so another app that grabs the redirect learns nothing. The payload also carries the browser's Cloudflare Access token,
which the app needs to get through Cloudflare. Nothing is stored server-side except the normal session row (method "app")."""
import base64, hmac, html, json, os, re, secrets, time
from urllib.parse import parse_qs, quote

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.orm import Session as DB

from . import auth, config
from .auth import _hash, audit, client_ip, current
from .db import get_db
from .models import Session

router = APIRouter()
STATE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _parse_pub(pub: str, state: str):
    if not STATE.match(state) or not (80 <= len(pub) <= 100):
        raise HTTPException(400, "Bad request")
    try:
        return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _b64d(pub))
    except Exception:
        raise HTTPException(400, "Bad key")


@router.get("/api/app-handoff")
def app_handoff(req: Request, pub: str = "", state: str = "", to: str = "", db: DB = Depends(get_db)):
    _parse_pub(pub, state)
    try:
        p = current(req, db)
    except HTTPException:            # not signed in to the dashboard yet: sign in (SSO), then come back here
        back = f"/app/api/app-handoff?pub={quote(pub)}&state={quote(state)}" + ("&to=app" if to == "app" else "")
        return RedirectResponse("/app/auth/login?next=" + quote(back, safe=""), 302)
    csrf = html.escape(req.state.session.csrf, quote=True)
    pub_h = html.escape(pub, quote=True)
    state_h = html.escape(state, quote=True)
    who = html.escape(p.name or p.username)
    page = f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in to KILO-Workspace</title>
<body style="font:16px system-ui;padding:32px;text-align:center"><h2>Continue as {who}?</h2>
<p>Approve sign-in hand-off to the NEXUS-GRID Android app.</p>
<form method="post" action="/app/api/app-handoff">
<input type="hidden" name="pub" value="{pub_h}">
<input type="hidden" name="state" value="{state_h}">
<input type="hidden" name="to" value="{"app" if to == "app" else ""}">
<input type="hidden" name="csrf_token" value="{csrf}">
<button type="submit" style="padding:14px 22px;border:0;border-radius:24px;background:#3b5bff;color:#fff;font:inherit;cursor:pointer">Open the KILO-Workspace app</button>
</form></body>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@router.post("/api/app-handoff")
async def app_handoff_confirm(req: Request, db: DB = Depends(get_db)):
    form = parse_qs((await req.body()).decode("utf-8", "replace"), keep_blank_values=True)
    pub = (form.get("pub") or [""])[0]
    state = (form.get("state") or [""])[0]
    csrf_token = (form.get("csrf_token") or [""])[0]
    app_pub = _parse_pub(pub, state)
    s, p = auth._resolve_session(req, db)
    if not csrf_token or not hmac.compare_digest(csrf_token, s.csrf):
        raise HTTPException(403, "Invalid CSRF token")
    raw = secrets.token_urlsafe(32)
    db.add(Session(id=_hash(raw), user_id=p.id, csrf=secrets.token_urlsafe(24), ip=client_ip(req),
                   user_agent=("KILO-Workspace · " + (req.headers.get("user-agent") or ""))[:500], method="app"))
    audit(db, p.username, "signin", detail={"method": "app"}, ip=client_ip(req))
    db.commit()
    cf = req.headers.get("cf-access-jwt-assertion") or req.cookies.get("CF_Authorization") or ""
    payload = json.dumps({"sid": raw, "cf": cf, "user": p.username, "max_age": config.SESSION_MAX, "t": int(time.time())}).encode()
    eph = ec.generate_private_key(ec.SECP256R1())
    key = HKDF(hashes.SHA256(), 32, salt=state.encode(), info=b"nexus-app-handoff-v1").derive(eph.exchange(ec.ECDH(), app_pub))
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, payload, state.encode())
    epk = eph.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    scheme = "nexusapp" if form.get("to") == ["app"] else "nexusworkspace"        # the normal app, or a launcher build
    url = f"{scheme}://signin?state={state}&epk={_b64e(epk)}&n={_b64e(nonce)}&ct={_b64e(ct)}"
    u = html.escape(url, quote=True)
    page = f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url={u}"><title>Back to NEXUS-GRID</title>
<body style="font:16px system-ui;padding:32px;text-align:center"><h2>You're signed in</h2>
<p>Returning to the KILO-Workspace app…</p><p><a href="{u}" style="display:inline-block;padding:14px 22px;border-radius:24px;background:#3b5bff;color:#fff;text-decoration:none">Open the KILO-Workspace app</a></p>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
