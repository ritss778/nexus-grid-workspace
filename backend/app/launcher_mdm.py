"""NEXUS-GRID-MDM extras on top of the launcher MDM: named profiles (policies), the phone's files and full device information.

Profiles are stored with the launcher state (Setting "launcher_policy" → "profiles"). Applying one copies its settings onto the
device record, so the phone's sync stays exactly as before; editing a profile re-applies it to every device that uses it.
Files and device information travel over the device's live link (launcher_link): the phone answers, nothing is stored here,
and every look or change is audited. The phone shows a notice whenever IT opens its files. No camera or microphone access.
"""
import asyncio, base64, copy, secrets

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db

router = APIRouter(prefix="/api/launcher")
NAME = r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$"

SEED = {
    "standard": {"description": "Normal phone: all apps, Wi-Fi/Bluetooth/brightness allowed, Settings blocked, location shared every 15 min",
                 "kiosk_mode": False, "app_mode": "all", "hide_status_bar": False, "track_location": True, "location_interval": 15, "remote_control": True,
                 "permissions": {"allow_settings": False, "allow_hotspot": False}},
    "kiosk": {"description": "Locked to NEXUS-GRID and its allowed apps, status bar hidden, PIN to exit, live tracking",
              "kiosk_mode": True, "app_mode": "allowlist", "hide_status_bar": True, "track_location": True, "location_interval": 5, "track_seconds": 30,
              "remote_control": True, "permissions": {"allow_settings": False, "allow_hotspot": False, "allow_apps": False, "block_system_panel": True}},
    "locked-down": {"description": "Strict: kiosk, no Wi-Fi/Bluetooth/hotspot changes, no Settings, status bar hidden",
                    "kiosk_mode": True, "app_mode": "allowlist", "hide_status_bar": True, "track_location": True, "location_interval": 5, "remote_control": True,
                    "permissions": {"allow_wifi": False, "allow_bluetooth": False, "allow_hotspot": False, "allow_settings": False, "allow_apps": False,
                                    "allow_location": False, "block_system_panel": True}},
    "field": {"description": "Drivers / field staff: all apps, live tracking every minute, status bar shown",
              "kiosk_mode": False, "app_mode": "all", "hide_status_bar": False, "track_location": True, "location_interval": 5, "track_seconds": 15,
              "remote_control": True, "permissions": {"allow_settings": False}},
}
FIELDS = ("kiosk_mode", "admin_pin", "permissions", "app_mode", "controls", "app_rules", "required_apps", "track_location",
          "location_interval", "track_seconds", "hide_status_bar", "remote_control")


def _admin(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "NEXUS-GRID-MDM is for IT admins.")
    from .launcher import gate
    return gate(req, p, db)


def _viewer(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role in ("admin", "siteadmin", "viewer")):
        raise HTTPException(403, "NEXUS-GRID-MDM is for IT admins.")
    from .launcher import gate
    return gate(req, p, db)


def profiles_of(data: dict) -> dict:
    if "profiles" not in data:
        data["profiles"] = copy.deepcopy(SEED)
    return data["profiles"]


def apply_profile(dev: dict, prof: dict, name: str) -> dict:
    from . import launcher as L
    body = {k: v for k, v in prof.items() if k in FIELDS and k != "admin_pin"}
    dev["permissions"] = {**L.DEFAULT_POLICY["permissions"], **(body.pop("permissions", None) or {})}
    dev["app_rules"] = {}
    dev.pop("app_mode", None)
    if prof.get("admin_pin"):
        dev["admin_pin"] = str(prof["admin_pin"])[:12]
    L._apply_update(dev, L.DeviceUpdate(**body))
    dev["profile"] = name
    return dev


class ProfileIn(BaseModel):
    name: str = Field(..., pattern=NAME)
    description: str = Field("", max_length=200)
    kiosk_mode: bool = False
    admin_pin: str = Field("", max_length=12, pattern=r"^\d{0,12}$")
    permissions: dict[str, bool] = Field(default_factory=dict)
    app_mode: str = Field("all", pattern="^(all|allowlist)$")
    app_rules: dict[str, str] = Field(default_factory=dict)
    controls: dict[str, str] | None = None
    track_location: bool = True
    location_interval: int = Field(15, ge=5, le=1440)
    track_seconds: int = Field(30, ge=5, le=900)
    hide_status_bar: bool = False
    remote_control: bool = True


@router.get("/profiles")
def list_profiles(p: authz.Principal = Depends(_viewer), db: DB = Depends(get_db)):
    from . import launcher as L
    data = L._get(db)
    profs = profiles_of(data)
    use = {}
    for d in data["devices"].values():
        if d.get("profile"):
            use[d["profile"]] = use.get(d["profile"], 0) + 1
    hide = p.role == "viewer" and not p.superadmin
    return {"profiles": [{"name": k, **{kk: ("****" if kk == "admin_pin" and (hide and vv) else vv) for kk, vv in v.items()}, "pin_set": bool(v.get("admin_pin")),
                          "devices": use.get(k, 0)} for k, v in sorted(profs.items())],
            "permission_keys": list(L.DEFAULT_POLICY["permissions"].keys())}


@router.put("/profiles")
def save_profile(b: ProfileIn, p: authz.Principal = Depends(_admin), db: DB = Depends(get_db)):
    from . import launcher as L
    data = L._get(db, lock=True)
    profs = profiles_of(data)
    old = profs.get(b.name) or {}
    v = b.model_dump(exclude={"name"})
    v["permissions"] = {k: bool(x) for k, x in v["permissions"].items() if k in L.DEFAULT_POLICY["permissions"]}
    v["app_rules"] = {k: x for k, x in v["app_rules"].items() if L.PKG.match(k) and x in L.APP_STATES}
    if not v["admin_pin"]:
        v["admin_pin"] = old.get("admin_pin", "")          # blank = keep
    if v["controls"] is None:
        v.pop("controls")
    profs[b.name] = v
    n = 0
    for d in data["devices"].values():                     # re-apply to every device on it
        if d.get("profile") == b.name:
            apply_profile(d, v, b.name)
            n += 1
    L._save(db, data)
    audit(db, p.username, "launcher.profile.save", b.name, {"devices": n})
    return {"ok": True, "message": f"Profile {b.name} saved" + (f" and applied to {n} device(s); they update at their next sync." if n else ".")}


@router.delete("/profiles/{name}")
def delete_profile(name: str, p: authz.Principal = Depends(_admin), db: DB = Depends(get_db)):
    from . import launcher as L
    data = L._get(db, lock=True)
    profs = profiles_of(data)
    if name not in profs:
        raise HTTPException(404, "No such profile")
    if any(d.get("profile") == name for d in data["devices"].values()):
        raise HTTPException(409, "Devices still use this profile. Move them to another one first.")
    del profs[name]
    L._save(db, data)
    audit(db, p.username, "launcher.profile.delete", name, {})
    return {"ok": True}


class Assign(BaseModel):
    profile: str = Field(..., max_length=40)


@router.post("/devices/{device_id}/profile")
def assign(device_id: str, b: Assign, p: authz.Principal = Depends(_admin), db: DB = Depends(get_db)):
    from . import launcher as L
    data = L._get(db, lock=True)
    dev = data["devices"].get(device_id)
    if not dev:
        raise HTTPException(404, "Device not found")
    profs = profiles_of(data)
    if b.profile not in profs:
        raise HTTPException(404, "No such profile")
    apply_profile(dev, profs[b.profile], b.profile)
    L._save(db, data)
    audit(db, p.username, "launcher.device.profile", device_id, {"profile": b.profile})
    return {"ok": True, "message": f"{dev.get('label') or device_id} moved to {b.profile}. It updates at its next sync (or press Sync now)."}


# ---------------------------------------------------------------------------------------------- live questions to the phone
def _ver(v: str) -> tuple:
    import re
    return tuple(int(x) for x in re.findall(r"\d+", v or "")[:3]) or (0,)


def need_version(device_id: str, minimum: str = "2.32.5"):
    from . import launcher as L
    from .db import session_scope
    with session_scope() as db:
        v = (L._get(db)["devices"].get(device_id) or {}).get("app_version", "")
    if v and _ver(v) < _ver(minimum):
        raise HTTPException(409, f"This phone runs NEXUS-GRID {v}. Files and device info need {minimum} or newer: install the latest NEXUS-GRID APK on it (Downloads), then try again.")


async def ask(device_id: str, msg: dict, timeout: float = 25) -> dict:
    from . import launcher_link as K
    rid = secrets.token_hex(6)
    fut = asyncio.get_running_loop().create_future()
    K.HUB.pending[rid] = fut
    try:
        if not await K.send(device_id, {**msg, "id": rid}):
            raise HTTPException(409, "The phone did not connect within 20 seconds (it must be on and online; Xiaomi/Samsung battery savers can delay it). Try again.")
        try:
            r = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            raise HTTPException(504, "The device did not answer in time.")
        if not r.get("ok", True):
            raise HTTPException(400, str(r.get("message") or "The device refused.")[:300])
        return r
    finally:
        K.HUB.pending.pop(rid, None)


@router.get("/devices/{device_id}/info")
async def info(device_id: str, p: authz.Principal = Depends(_admin)):
    await asyncio.to_thread(need_version, device_id)
    r = await ask(device_id, {"op": "cmd.info"})
    return r.get("data") or {}


class FileOp(BaseModel):
    op: str = Field(..., pattern="^(list|read|write|delete|mkdir|rename)$")
    path: str = Field("", max_length=1000)
    to: str = Field("", max_length=1000)
    data: str = Field("", max_length=14_000_000)          # base64, ~10 MB


@router.post("/devices/{device_id}/files")
async def files(device_id: str, b: FileOp, p: authz.Principal = Depends(_admin)):
    if b.op in ("write", "delete", "rename", "mkdir") and not p.superadmin:
        raise HTTPException(403, "Only the superadmin can change files on a phone.")
    if ".." in b.path.split("/") or ".." in b.to.split("/"):
        raise HTTPException(400, "Bad path")
    if b.op == "write":
        try:
            base64.b64decode(b.data, validate=True)
        except Exception:
            raise HTTPException(400, "Bad file data")
    from . import launcher_link as K
    await asyncio.to_thread(need_version, device_id)
    await asyncio.to_thread(K._audit, p.username, f"launcher.files.{b.op}", device_id, {"path": b.path[:200], **({"to": b.to[:200]} if b.to else {})})
    r = await ask(device_id, {"op": "files." + b.op, "path": b.path, "to": b.to, "data": b.data, "by": p.name or p.username},
                  timeout=70 if b.op in ("read", "write") else 25)
    return {"ok": True, "message": str(r.get("message") or ""), **(r.get("data") or {})}


_PLOG: dict[str, list[float]] = {}


class ProvLog(BaseModel):
    stage: str = Field(..., max_length=40)
    model: str = Field("", max_length=80)
    sdk: int = 0
    version: str = Field("", max_length=30)
    error: str = Field("", max_length=2000)


@router.post("/v2/provision-log")
def provision_log(b: ProvLog, request: Request):
    import logging, time as _t
    ip = request.headers.get("x-real-ip") or (request.client.host if request.client else "?")
    hits = [t for t in _PLOG.get(ip, []) if t > _t.time() - 600]
    if len(hits) > 60:
        return {"ok": False}
    _PLOG[ip] = hits + [_t.time()]
    logging.getLogger("nexus.provision").warning("QR setup %s · %s (SDK %s) · app %s · %s%s", b.stage, b.model, b.sdk, b.version, ip,
                                                  (" · " + b.error.replace("\n", " | ")) if b.error else "")
    PROV_STEPS.append({"t": int(_t.time()), "stage": b.stage, "model": b.model, "sdk": b.sdk, "version": b.version, "error": b.error[:600]})
    del PROV_STEPS[:-50]
    return {"ok": True}


PROV_STEPS: list[dict] = []


@router.get("/provision-log")
def provision_steps(p: authz.Principal = Depends(_admin)):
    return {"items": list(reversed(PROV_STEPS))}
