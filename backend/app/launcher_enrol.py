"""QR enrolment: a factory-reset phone becomes a managed NEXUS-GRID device with one scan, no typing, no Google account.

IT creates an enrolment QR (Manage → Android Launcher & Kiosk → Enrolment QR) with a name, optional Wi-Fi and the settings new phones
get (kiosk, location sharing, Android status bar off …). On the phone: factory reset → tap the welcome screen 6 times → scan.
Android downloads the KILO-Workspace app from this server, makes it the device owner, and hands it the QR's enrolment token; the app then
calls POST /api/launcher/v2/provision, receives its own device token and policy, makes itself the home screen and grants itself every
permission. The QR's token is a random secret (only its hash is checked); IT can limit uses, set an expiry, or delete it.
"""
import base64, hashlib, io, secrets, time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz
from .auth import audit, current
from .db import get_db
from .models import EnrolCode

router = APIRouter(prefix="/api/launcher")
PUBLIC = S.home_url
APK_URL = PUBLIC + "/app/api/launcher/apk/v2"
ADMIN = "com.nexusgrid.workspace/.policy.NexusDeviceAdminReceiver"
# SHA-256 of the NEXUS-GRID signing certificate (the key never changes), base64url without padding, as Android's provisioning wants it.
CERT_SHA256 = "ba3c2b198e1e197ae4f1330eefcaba8323b16de0b78fe70ef4008434827c374f"
SIG = base64.urlsafe_b64encode(bytes.fromhex(CERT_SHA256)).decode().rstrip("=")


def _it(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "Enrolment is for IT admins.")
    from .launcher import gate
    return gate(req, p, db)


class Profile(BaseModel):
    label_prefix: str = Field("", max_length=40)
    kiosk_mode: bool = False
    track_location: bool = True
    track_seconds: int = Field(30, ge=5, le=900)
    location_interval: int = Field(15, ge=5, le=1440)
    hide_status_bar: bool = True
    remote_control: bool = False
    admin_pin: str = Field("", max_length=12, pattern=r"^\d{0,12}$")
    policy: str = Field("", max_length=40)        # a NEXUS-GRID-MDM profile applied on enrolment ("" = none)


class CodeIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    profile: Profile = Field(default_factory=Profile)
    wifi_ssid: str = Field("", max_length=64)
    wifi_password: str = Field("", max_length=64)
    wifi_security: str = Field("WPA", pattern="^(WPA|WEP|NONE)$")
    max_uses: int = Field(0, ge=0, le=10000)
    days: int = Field(30, ge=0, le=3650)            # 0 = never expires
    username: str = Field("", max_length=128)       # the phone is for this person…
    division: str = Field("", max_length=24)        # …or only for this division


def _view(c: EnrolCode) -> dict:
    pr = dict(c.profile or {})
    wifi, who = pr.pop("_wifi", None) or {}, pr.pop("_for", None) or {}
    return {"division": who.get("division", ""), "username": who.get("username", ""), "id": c.id, "name": c.name, "profile": {k: v for k, v in pr.items() if k != "admin_pin"}, "pin_set": bool(pr.get("admin_pin")),
            "wifi_ssid": wifi.get("ssid", ""), "uses": c.uses, "max_uses": c.max_uses,
            "expires": c.expires.isoformat() if c.expires else None, "expired": bool(c.expires and c.expires < datetime.now(timezone.utc)),
            "created_by": c.created_by, "created_at": c.created_at.isoformat() if c.created_at else None}


def _theirs(p, c: EnrolCode | None) -> bool:
    from .launcher import mine
    return bool(c) and mine(p, (c.profile or {}).get("_for"))


@router.get("/enrol-codes")
def codes(p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    return {"items": [_view(c) for c in db.scalars(select(EnrolCode).order_by(EnrolCode.created_at.desc())).all() if _theirs(p, c)],
            "apk_url": APK_URL, "how": "Factory reset the phone, tap the first welcome screen 6 times, connect to Wi-Fi if asked, then scan."}


@router.post("/enrol-codes")
def code_add(b: CodeIn, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    tok = secrets.token_urlsafe(24)
    pr = b.profile.model_dump()
    who = {}
    from . import launcher as L
    L._assign(db, p, who, L.DeviceUpdate(username=b.username or None, division=b.division or None))
    if who:
        pr["_for"] = who
    if b.wifi_ssid:
        pr["_wifi"] = {"ssid": b.wifi_ssid, "password": b.wifi_password, "security": b.wifi_security}
    c = EnrolCode(token_hash=hashlib.sha256(tok.encode()).hexdigest(), token=tok, name=b.name, profile=pr, max_uses=b.max_uses,
                  expires=datetime.now(timezone.utc) + timedelta(days=b.days) if b.days else None, created_by=p.username)
    db.add(c)
    db.flush()
    audit(db, p.username, "launcher.enrolcode.add", str(c.id), {"name": b.name, "wifi": bool(b.wifi_ssid)})
    db.commit()
    return _view(c)


@router.delete("/enrol-codes/{cid}")
def code_delete(cid: int, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    c = db.get(EnrolCode, cid)
    if not _theirs(p, c):
        raise HTTPException(404, "Not found")
    db.delete(c)
    audit(db, p.username, "launcher.enrolcode.delete", str(cid), {"name": c.name})
    db.commit()
    return {"ok": True}


def provisioning_json(c: EnrolCode) -> dict:
    wifi = (c.profile or {}).get("_wifi") or {}
    d = {
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": ADMIN,
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": APK_URL,
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": SIG,
        "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": True,
        "android.app.extra.PROVISIONING_SKIP_EDUCATION_SCREENS": True,

        "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {"nexus_enrol": c.token, "nexus_server": PUBLIC},
    }
    if wifi.get("ssid"):
        # with Wi-Fi in the QR the phone is online by itself, so it may also skip Google's provisioning-helper update (Android 14+),
        # which otherwise ends in "Something went wrong". Without Wi-Fi this flag would make Android skip the network screen: not set.
        d["android.app.extra.PROVISIONING_ALLOW_OFFLINE"] = True
        d["android.app.extra.PROVISIONING_WIFI_SSID"] = wifi["ssid"]
        d["android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE"] = wifi.get("security", "WPA")
        if wifi.get("password"):
            d["android.app.extra.PROVISIONING_WIFI_PASSWORD"] = wifi["password"]
    return d


@router.get("/enrol-codes/{cid}/qr")
def code_qr(cid: int, p: authz.Principal = Depends(_it), db: DB = Depends(get_db)):
    import json, segno
    c = db.get(EnrolCode, cid)
    if not _theirs(p, c):
        raise HTTPException(404, "Not found")
    buf = io.BytesIO()
    segno.make(json.dumps(provisioning_json(c), separators=(",", ":")), error="m").save(buf, kind="png", scale=6, border=3)
    return Response(buf.getvalue(), media_type="image/png", headers={"Cache-Control": "no-store"})


class ProvisionReq(BaseModel):
    enrol: str = Field(..., min_length=10, max_length=100)
    device_id: str = Field(..., min_length=3, max_length=120)
    manufacturer: str = ""
    model: str = ""
    os_version: str = ""
    app_version: str = ""
    serial: str = Field("", max_length=80)
    is_device_owner: bool = False


@router.post("/v2/provision")
def provision(b: ProvisionReq, db: DB = Depends(get_db)):
    """Called by a freshly set-up phone with the token from the QR. Returns its own device token + policy."""
    from . import launcher as L
    c = db.scalar(select(EnrolCode).where(EnrolCode.token_hash == hashlib.sha256(b.enrol.encode()).hexdigest()))
    if not c:
        raise HTTPException(403, "This enrolment QR is not valid any more. Ask IT for a new one.")
    if c.expires and c.expires < datetime.now(timezone.utc):
        raise HTTPException(403, "This enrolment QR has expired. Ask IT for a new one.")
    if c.max_uses and c.uses >= c.max_uses:
        raise HTTPException(403, "This enrolment QR has been used up. Ask IT for a new one.")
    if not L.DEVICE_ID.match(b.device_id):
        raise HTTPException(400, "Bad device id")
    data = L._get(db, lock=True)
    devices = data["devices"]
    if b.device_id not in devices and len(devices) >= L.MAX_DEVICES:
        raise HTTPException(429, "Too many devices registered")
    pr = {k: v for k, v in (c.profile or {}).items() if not k.startswith("_")}
    name = f"{b.manufacturer} {b.model}".strip() or b.device_id
    cur = devices.get(b.device_id) or {"device_id": b.device_id, "first_seen": int(time.time()),
                                        "permissions": dict(data["defaults"].get("permissions", L.DEFAULT_POLICY["permissions"]))}
    cur["label"] = (pr.get("label_prefix", "") + " " + name).strip() if pr.get("label_prefix") else name
    for k in ("kiosk_mode", "track_location", "track_seconds", "location_interval", "hide_status_bar", "remote_control"):
        if k in pr:
            cur[k] = pr[k]
    cur.update((c.profile or {}).get("_for") or {})                      # whose phone it is
    cur["admin_pin"] = pr.get("admin_pin") or str(data["defaults"].get("admin_pin", "2468"))
    if pr.get("policy") and pr["policy"] in (data.get("profiles") or {}):
        from . import launcher_mdm as M
        M.apply_profile(cur, data["profiles"][pr["policy"]], pr["policy"])
    tok = secrets.token_urlsafe(32)
    cur["token_hash"] = hashlib.sha256(tok.encode()).hexdigest()
    cur["enrolled_by"] = f"qr:{c.name}"[:128]
    cur["serial"] = b.serial[:80]
    cur.update({"manufacturer": b.manufacturer[:80], "model": b.model[:80], "os_version": b.os_version[:40], "app_version": b.app_version[:30],
                "is_device_owner": b.is_device_owner, "mdm": "nexus", "last_seen": int(time.time())})
    devices[b.device_id] = cur
    c.uses += 1
    L._save(db, data)
    audit(db, f"qr:{c.name}", "launcher.device.provision", b.device_id, {"model": b.model, "code": c.id})
    db.commit()
    return {"device_token": tok, **L._policy_v2(cur, data["defaults"])}
