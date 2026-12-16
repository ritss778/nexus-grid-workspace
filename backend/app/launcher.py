"""Android Launcher & Kiosk Quick Settings permissions — per-device policy registry and APK distribution."""
import copy, hashlib, hmac, math, os, re, secrets, time
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB
from sqlalchemy.orm.attributes import flag_modified

from . import authz
from .auth import audit, current
from .db import get_db
from .models import Setting

router = APIRouter(prefix="/api/launcher")
KEY = "launcher_devices"
APK_V2_PATH = "/opt/nexus-grid/deploy/nexus-workspace-v2.apk"
APK_HMDM_PATH = "/opt/nexus-grid/deploy/nexus-workspace-hmdm.apk"

DEFAULT_POLICY = {
    "kiosk_mode": False,
    "admin_pin": "2468",
    "permissions": {
        "allow_wifi": True,
        "allow_bluetooth": True,
        "allow_brightness": True,
        "allow_volume": True,
        "allow_rotation": True,
        "allow_flashlight": True,
        "allow_apps": True,
        "allow_settings": False,
        "allow_hotspot": False,
        "allow_location": True,
        "block_system_panel": False,
    },
}


def _viewer(p: authz.Principal = Depends(current)):
    """Read-only look (owners are view-only everywhere); changing things stays with IT admins."""
    if not (p.superadmin or p.role in ("admin", "siteadmin", "viewer")):
        raise HTTPException(403, "Launcher management is for IT admins.")
    return p


def _staff(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "Launcher management is for IT admins.")
    return p


def _get(db: DB, lock: bool = False) -> dict[str, Any]:
    row = db.scalar(select(Setting).where(Setting.key == KEY).with_for_update()) if lock else db.get(Setting, KEY)
    if row is None:
        v = {"defaults": copy.deepcopy(DEFAULT_POLICY), "devices": {}}
        db.add(Setting(key=KEY, value=v))
        db.commit()
        return v
    v = dict(row.value or {})
    if "defaults" not in v:
        v["defaults"] = copy.deepcopy(DEFAULT_POLICY)
    if "devices" not in v:
        v["devices"] = {}
    return v


def _save(db: DB, v: dict[str, Any]):
    row = db.get(Setting, KEY)
    if row is None:
        db.add(Setting(key=KEY, value=v))
    else:
        row.value = v
        flag_modified(row, "value")
    db.commit()


class RegisterReq(BaseModel):
    device_id: str = Field(..., min_length=3, max_length=120)
    manufacturer: str = ""
    model: str = ""
    os_version: str = ""
    app_version: str = ""
    battery: int = -1
    wifi_ssid: str = ""
    is_device_owner: bool = False
    is_default_launcher: bool = False
    mdm: str = ""                            # nexus | headwind | nexus+headwind
    apps: list[dict] | None = None          # installed-app inventory (sent when it changes)
    location: dict | None = None            # {lat, lon, acc, t} when location sharing is on


APP_STATES = {"show", "hide", "block", "remove"}

# ---- what people may see and change on a device (Hide / View / Change; system rules are Block / Allow) ----
# (key, label, group, levels, default, old permission key it replaces)
CONTROLS = [
    ("qs_panel", "Phone quick settings panel", "Quick settings", "hvc", "c", None),
    ("qs_wifi", "Internet / Wi-Fi", "Quick settings", "hvc", "c", "allow_wifi"),
    ("qs_bluetooth", "Bluetooth", "Quick settings", "hvc", "c", "allow_bluetooth"),
    ("qs_torch", "Torch", "Quick settings", "hvc", "c", "allow_flashlight"),
    ("qs_rotate", "Auto-rotate", "Quick settings", "hvc", "c", "allow_rotation"),
    ("qs_dnd", "Do not disturb", "Quick settings", "hvc", "c", None),
    ("qs_location", "Location switch", "Quick settings", "hvc", "c", "allow_location"),
    ("qs_saver", "Battery saver", "Quick settings", "hvc", "c", None),
    ("qs_airplane", "Aeroplane mode", "Quick settings", "hvc", "v", None),
    ("qs_hotspot", "Hotspot", "Quick settings", "hvc", "h", "allow_hotspot"),
    ("qs_cast", "Cast screen", "Quick settings", "hvc", "c", None),
    ("qs_lock", "Lock screen button", "Quick settings", "hvc", "c", None),
    ("qs_brightness", "Screen brightness", "Quick settings", "hvc", "c", "allow_brightness"),
    ("qs_volume", "Media volume", "Quick settings", "hvc", "c", "allow_volume"),
    ("qs_media", "Media controls", "Quick settings", "hvc", "c", None),
    ("phone_settings", "Android Settings app & app-info screens", "Settings & launcher", "hvc", "h", "allow_settings"),
    ("cc_appearance", "Dashboard appearance (themes, wallpaper, effects)", "Settings & launcher", "hvc", "c", None),
    ("files_save", "Save files from the dashboard (exports, reports) to Downloads", "Settings & launcher", "hc", "c", None),
    ("exit_launcher", "Exit / switch launcher (hidden = admin PIN needed)", "Settings & launcher", "hc", "c", None),
    ("apps_page", "Android apps page (View = list only, Change = open apps)", "Apps", "hvc", "c", "allow_apps"),
    ("app_requests", "Install / remove buttons for apps IT requests", "Apps", "hc", "c", None),
    ("app_install", "Install apps (Play Store, APK files)", "Apps", "ba", "a", None),
    ("app_uninstall", "Uninstall apps", "Apps", "ba", "a", None),
    ("app_control", "Force-stop / clear data of apps", "Apps", "ba", "a", None),
    ("sys_config_wifi", "Change Wi-Fi networks", "System (managed devices)", "ba", "a", None),
    ("sys_config_bluetooth", "Pair Bluetooth devices", "System (managed devices)", "ba", "a", None),
    ("sys_config_location", "Turn location off", "System (managed devices)", "ba", "a", None),
    ("sys_config_tethering", "Hotspot & tethering", "System (managed devices)", "ba", "a", None),
    ("sys_config_mobile", "Mobile network settings", "System (managed devices)", "ba", "a", None),
    ("sys_config_vpn", "VPN settings", "System (managed devices)", "ba", "a", None),
    ("sys_config_datetime", "Date & time", "System (managed devices)", "ba", "a", None),
    ("sys_config_brightness", "Brightness in Android settings", "System (managed devices)", "ba", "a", None),
    ("sys_adjust_volume", "Volume buttons", "System (managed devices)", "ba", "a", None),
    ("sys_camera", "Camera", "System (managed devices)", "ba", "a", None),
    ("sys_screen_capture", "Screenshots & screen recording", "System (managed devices)", "ba", "a", None),
    ("sys_usb_files", "USB file transfer", "System (managed devices)", "ba", "a", None),
    ("sys_external_media", "SD cards & USB drives", "System (managed devices)", "ba", "a", None),
    ("sys_debugging", "Developer options & USB debugging", "System (managed devices)", "ba", "b", None),
    ("sys_factory_reset", "Factory reset from Settings", "System (managed devices)", "ba", "b", None),
    ("sys_safe_boot", "Safe mode boot", "System (managed devices)", "ba", "b", None),
    ("sys_add_user", "Add users / guest", "System (managed devices)", "ba", "b", None),
    ("sys_accounts", "Add or remove accounts", "System (managed devices)", "ba", "a", None),
    ("sys_calls", "Outgoing calls", "System (managed devices)", "ba", "a", None),
    ("sys_sms", "SMS", "System (managed devices)", "ba", "a", None),
]
LEVEL_NAMES = {"h": "hide", "v": "view", "c": "change", "b": "block", "a": "allow"}
CONTROL_KEYS = {k: (lv, LEVEL_NAMES[d], old) for k, _l, _g, lv, d, old in CONTROLS}


def _effective_controls(cur: dict, defs: dict) -> dict:
    """Catalogue default -> old allow_* switches -> default policy -> this device."""
    perms = {**DEFAULT_POLICY["permissions"], **(defs.get("permissions") or {}), **(cur.get("permissions") or {})}
    out = {}
    for k, (lv, dflt, old) in CONTROL_KEYS.items():
        v = dflt
        if old and old in perms and not (defs.get("controls") or {}).get(k) and not (cur.get("controls") or {}).get(k):
            v = "change" if perms[old] else "hide"
        v = (defs.get("controls") or {}).get(k, v)
        v = (cur.get("controls") or {}).get(k, v)
        out[k] = v
    return out


def _clean_controls(target: dict, patch: dict[str, str] | None):
    if patch is None:
        return
    c = dict(target.get("controls") or {})
    for k, v in patch.items():
        spec = CONTROL_KEYS.get(k)
        if not spec:
            continue
        allowed = {LEVEL_NAMES[x] for x in spec[0]}
        if v in allowed:
            c[k] = v
        else:
            c.pop(k, None)              # "" / "inherit" = back to the default
    target["controls"] = c
PKG = re.compile(r"^[A-Za-z0-9_.]{2,160}$")


class RequiredApp(BaseModel):
    pkg: str = Field(..., pattern=r"^[A-Za-z0-9_.]{2,160}$")
    name: str = ""
    url: str = ""                           # optional https APK link (Device Owner installs it silently), else Play Store


class DeviceUpdate(BaseModel):
    label: str | None = None
    kiosk_mode: bool | None = None
    admin_pin: str | None = None
    permissions: dict[str, bool] | None = None
    app_mode: str | None = Field(default=None, pattern="^(all|allowlist|inherit)$")
    controls: dict[str, str] | None = None
    app_rules: dict[str, str] | None = None         # pkg -> show|hide|block|remove ("" removes the rule)
    required_apps: list[RequiredApp] | None = None
    track_location: bool | None = None
    location_interval: int | None = Field(default=None, ge=5, le=1440)


class DefaultsUpdate(BaseModel):
    kiosk_mode: bool | None = None
    admin_pin: str | None = None
    permissions: dict[str, bool] | None = None
    app_mode: str | None = Field(default=None, pattern="^(all|allowlist)$")
    controls: dict[str, str] | None = None
    app_rules: dict[str, str] | None = None
    required_apps: list[RequiredApp] | None = None
    track_location: bool | None = None
    location_interval: int | None = Field(default=None, ge=5, le=1440)


def _apply_apps(target: dict, body) -> dict:
    """Shared by device and default updates: app rules, required apps and location sharing."""
    if body.app_mode is not None:
        if body.app_mode == "inherit":
            target.pop("app_mode", None)
        else:
            target["app_mode"] = body.app_mode
    if body.app_rules is not None:
        rules = dict(target.get("app_rules") or {})
        for pkg, st in body.app_rules.items():
            if not PKG.match(pkg):
                continue
            if st in APP_STATES:
                rules[pkg] = st
            else:
                rules.pop(pkg, None)
        target["app_rules"] = rules
    if body.required_apps is not None:
        for r in body.required_apps:
            if r.url and not r.url.startswith("https://"):
                raise HTTPException(400, "APK links must be https://")
        target["required_apps"] = [r.model_dump() for r in body.required_apps][:100]
    _clean_controls(target, body.controls)
    if body.track_location is not None:
        target["track_location"] = bool(body.track_location)
    if body.location_interval is not None:
        target["location_interval"] = int(body.location_interval)
    return target


DEVICE_ID = re.compile(r"^[A-Za-z0-9._:@-]{3,120}$")
MAX_DEVICES = 1000


@router.post("/register")
def register_device(req: RegisterReq):
    """Retired 28 Nov 2026: the 1.x launcher registered without signing in and got the kiosk PIN back in clear.
    Every device now enrols with /v2/enrol (signed-in person, per-device token, PIN only as a salted hash)."""
    raise HTTPException(410, "This launcher version is retired. Install the current NEXUS-GRID app from the dashboard (Android apps page).")


# ---------------------------------------------------------------- v2: session-authenticated enrolment + per-device token
def _pin_hash(device_id: str, pin: str) -> dict:
    salt = hashlib.sha256(("nexus-pin:" + device_id).encode()).digest()[:16]
    return {"pin_salt": salt.hex(), "pin_iter": 120000,
            "pin_hash": hashlib.pbkdf2_hmac("sha256", str(pin).encode(), salt, 120000).hex()}


def _policy_v2(cur: dict, defs: dict | None = None) -> dict:
    defs = defs or {}
    req = {r["pkg"]: r for r in (defs.get("required_apps") or [])}
    req.update({r["pkg"]: r for r in (cur.get("required_apps") or [])})
    return {"device_id": cur["device_id"], "label": cur.get("label", ""), "kiosk_mode": bool(cur.get("kiosk_mode", False)),
            **_pin_hash(cur["device_id"], str(cur.get("admin_pin", "2468"))),
            "permissions": {**DEFAULT_POLICY["permissions"], **(cur.get("permissions") or {})},
            "app_mode": cur.get("app_mode") or defs.get("app_mode") or "all",
            "app_rules": {**(defs.get("app_rules") or {}), **(cur.get("app_rules") or {})},
            "required_apps": list(req.values()),
            "controls": _effective_controls(cur, defs),
            "track_location": bool(cur.get("track_location", defs.get("track_location", False))),
            "location_interval": int(cur.get("location_interval", defs.get("location_interval", 15))),
            "server_time": int(time.time())}


def _store_report(db: DB, cur: dict, req: "RegisterReq"):
    if req.apps is not None:
        inv = []
        for a in req.apps[:600]:
            pkg = str(a.get("pkg", ""))
            if PKG.match(pkg):
                inv.append({"pkg": pkg, "label": str(a.get("label", ""))[:80], "version": str(a.get("version", ""))[:40], "system": bool(a.get("system"))})
        cur["inventory"], cur["inventory_at"] = inv, int(time.time())
    loc = req.location or {}
    now = time.time()
    try:
        lat, lon = float(loc.get("lat")), float(loc.get("lon"))
        acc = float(loc.get("acc") or 0)
        ts = float(loc.get("t")) if loc.get("t") is not None else now
    except (TypeError, ValueError, OverflowError):
        return
    if not (math.isfinite(lat) and math.isfinite(lon) and math.isfinite(acc) and math.isfinite(ts)) or not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return
    ts = max(now - 86400, min(now + 86400, ts))
    point = {"lat": round(lat, 6), "lon": round(lon, 6), "acc": round(acc, 1), "t": int(ts)}
    cur["last_location"] = point
    key = f"launcher_loc:{cur['device_id']}"
    row = db.get(Setting, key)
    hist = list((row.value or {}).get("points", [])) if row else []
    if not hist or hist[-1].get("t") != point["t"]:
        hist = (hist + [point])[-2000:]                   # about a week at 5-minute reports
    if row is None:
        db.add(Setting(key=key, value={"points": hist}))
    else:
        row.value = {"points": hist}
        flag_modified(row, "value")


def _telemetry(cur: dict, req: "RegisterReq"):
    cur.update({"manufacturer": req.manufacturer[:80], "model": req.model[:80], "os_version": req.os_version[:40], "app_version": req.app_version[:30],
                "battery": req.battery, "wifi_ssid": req.wifi_ssid[:80], "is_device_owner": req.is_device_owner,
                "is_default_launcher": req.is_default_launcher, "mdm": req.mdm[:20], "last_seen": int(time.time())})


@router.post("/v2/enrol")
def enrol_v2(req: RegisterReq, p: authz.Principal = Depends(current), db: DB = Depends(get_db),
             x_device_token: str | None = Header(default=None)):
    """A signed-in person enrols this device. The token is shown once; the server keeps only its hash.
    Re-enrolling a device that already has a token needs that token, or an IT admin."""
    if not DEVICE_ID.match(req.device_id):
        raise HTTPException(400, "Bad device id")
    data = _get(db, lock=True)
    devices, defs = data["devices"], data["defaults"]
    cur = devices.get(req.device_id)
    if cur is None:
        if len(devices) >= MAX_DEVICES:
            raise HTTPException(429, "Too many devices registered")
        if not (p.superadmin or p.role in ("admin", "siteadmin")):
            mine = sum(1 for d in devices.values() if d.get("enrolled_by") == p.username)
            if mine >= 20:
                raise HTTPException(429, "Per-user device enrolment limit reached")
        cur = {"device_id": req.device_id, "label": f"{req.manufacturer} {req.model}".strip() or req.device_id,
               "kiosk_mode": bool(defs.get("kiosk_mode", False)), "admin_pin": str(defs.get("admin_pin", "2468")),
               "permissions": copy.deepcopy(defs.get("permissions", DEFAULT_POLICY["permissions"])), "first_seen": int(time.time())}
    elif cur.get("token_hash"):
        have = hashlib.sha256((x_device_token or "").encode()).hexdigest()
        if not hmac.compare_digest(have, cur["token_hash"]) and not (p.superadmin or p.role in ("admin", "siteadmin")):
            raise HTTPException(403, "This device is already enrolled; ask IT to re-enrol it.")
    token = secrets.token_urlsafe(32)
    cur["token_hash"] = hashlib.sha256(token.encode()).hexdigest()
    cur["enrolled_by"] = p.username
    _telemetry(cur, req)
    _store_report(db, cur, req)
    devices[req.device_id] = cur
    _save(db, data)
    audit(db, p.username, "launcher.device.enrol", req.device_id, {"model": req.model})
    return {"device_token": token, **_policy_v2(cur, defs)}


@router.post("/v2/sync")
def sync_v2(req: RegisterReq, db: DB = Depends(get_db), x_device_token: str | None = Header(default=None)):
    """Background policy sync for an enrolled device: authenticated by its device token only (no PIN is ever sent in clear)."""
    data = _get(db, lock=True)
    cur = data["devices"].get(req.device_id)
    if not cur or not cur.get("token_hash") or not x_device_token:
        raise HTTPException(401, "Device not enrolled")
    if not hmac.compare_digest(hashlib.sha256(x_device_token.encode()).hexdigest(), cur["token_hash"]):
        raise HTTPException(401, "Device not enrolled")
    _telemetry(cur, req)
    _store_report(db, cur, req)
    _save(db, data)
    return _policy_v2(cur, data["defaults"])


@router.get("/devices")
def list_devices(p: authz.Principal = Depends(_viewer), db: DB = Depends(get_db)):
    data = _get(db)
    devs = sorted(data["devices"].values(), key=lambda d: d.get("last_seen", 0), reverse=True)
    defaults = data["defaults"]
    devs = [{k: v for k, v in d.items() if k != "token_hash"} for d in devs]
    if p.role == "viewer" and not p.superadmin:       # owners may look, but never see the kiosk-exit PINs
        devs = [{**{k: v for k, v in d.items() if k != "last_location"}, "admin_pin": "****"} for d in devs]   # nor where people are
        defaults = {**defaults, "admin_pin": "****"}
    return {
        "devices": devs,
        "defaults": defaults,
        "apk_ready": os.path.isfile(APK_V2_PATH),
        "apk_hmdm_ready": os.path.isfile(APK_HMDM_PATH),
    }


@router.put("/devices/{device_id}")
def update_device(device_id: str, body: DeviceUpdate, p: authz.Principal = Depends(_staff), db: DB = Depends(get_db)):
    data = _get(db, lock=True)
    dev = data["devices"].get(device_id)
    if not dev:
        raise HTTPException(404, "Device not found")
    if body.label is not None:
        dev["label"] = body.label.strip()[:100]
    if body.kiosk_mode is not None:
        dev["kiosk_mode"] = bool(body.kiosk_mode)
    if body.admin_pin is not None and body.admin_pin.strip():
        dev["admin_pin"] = body.admin_pin.strip()[:12]
    if body.permissions is not None:
        perms = dict(dev.get("permissions", DEFAULT_POLICY["permissions"]))
        for k, v in body.permissions.items():
            if k in DEFAULT_POLICY["permissions"]:
                perms[k] = bool(v)
        dev["permissions"] = perms
    _apply_apps(dev, body)
    data["devices"][device_id] = dev
    _save(db, data)
    audit(db, p.username, "launcher.device.update", device_id, {"label": dev.get("label"), "kiosk_mode": dev.get("kiosk_mode")})
    return {k: v for k, v in dev.items() if k != "token_hash"}


@router.delete("/devices/{device_id}")
def delete_device(device_id: str, p: authz.Principal = Depends(_staff), db: DB = Depends(get_db)):
    data = _get(db, lock=True)
    if device_id not in data["devices"]:
        raise HTTPException(404, "Device not found")
    del data["devices"][device_id]          # removing the record also revokes the device token
    loc = db.get(Setting, f"launcher_loc:{device_id}")
    if loc is not None:
        db.delete(loc)                       # and forgets where it has been
    _save(db, data)
    audit(db, p.username, "launcher.device.delete", device_id, {})
    return {"ok": True}


@router.put("/defaults")
def update_defaults(body: DefaultsUpdate, p: authz.Principal = Depends(_staff), db: DB = Depends(get_db)):
    data = _get(db, lock=True)
    defs = data["defaults"]
    if body.kiosk_mode is not None:
        defs["kiosk_mode"] = bool(body.kiosk_mode)
    if body.admin_pin is not None and body.admin_pin.strip():
        defs["admin_pin"] = body.admin_pin.strip()[:12]
    if body.permissions is not None:
        perms = dict(defs.get("permissions", DEFAULT_POLICY["permissions"]))
        for k, v in body.permissions.items():
            if k in DEFAULT_POLICY["permissions"]:
                perms[k] = bool(v)
        defs["permissions"] = perms
    _apply_apps(defs, body)
    data["defaults"] = defs
    _save(db, data)
    audit(db, p.username, "launcher.defaults.update", "defaults", {})
    return defs


@router.get("/apk")
def download_apk():
    """The old download address: always the current app (the 1.x APK it used to serve is retired)."""
    return download_apk_v2()


@router.get("/apk/v2")
def download_apk_v2():
    """The native Compose launcher (2.x). The 1.x WebView launcher stays at /apk until this one has been tried on a device."""
    if not os.path.isfile(APK_V2_PATH):
        raise HTTPException(404, "Launcher 2 APK not built yet")
    return FileResponse(APK_V2_PATH, media_type="application/vnd.android.package-archive", filename="NexusLauncher2.apk", headers={"Cache-Control": "no-cache"})


@router.get("/devices/{device_id}/locations")
def device_locations(device_id: str, hours: int = 24, p: authz.Principal = Depends(_staff), db: DB = Depends(get_db)):
    """Where a managed device has been (IT admins and superadmins only)."""
    row = db.get(Setting, f"launcher_loc:{device_id}")
    since = time.time() - max(1, min(hours, 24 * 7)) * 3600
    pts = [x for x in ((row.value or {}).get("points", []) if row else []) if x.get("t", 0) >= since]
    audit(db, p.username, "launcher.device.locations", device_id, {"hours": hours, "points": len(pts)})
    db.commit()
    return {"device_id": device_id, "points": pts}


@router.get("/catalog")
def controls_catalog(p: authz.Principal = Depends(_viewer)):
    """The control matrix for the admin page (labels, groups, allowed levels, defaults)."""
    return {"controls": [{"key": k, "label": l, "group": g, "levels": [LEVEL_NAMES[x] for x in lv], "default": LEVEL_NAMES[d]} for k, l, g, lv, d, _o in CONTROLS]}


@router.get("/apk/hmdm")
def download_apk_hmdm():
    """NEXUS-GRID for phones managed by Headwind MDM (package com.nexusgrid.workspace.hmdm; upload it to Headwind > Applications)."""
    if not os.path.isfile(APK_HMDM_PATH):
        raise HTTPException(404, "The Headwind build is not ready yet")
    return FileResponse(APK_HMDM_PATH, media_type="application/vnd.android.package-archive", filename="NexusWorkspace-Headwind.apk", headers={"Cache-Control": "no-cache"})


@router.get("/showcase/{item}")
def download_showcase(item: str, t: str = "", db: DB = Depends(get_db)):
    tok = os.environ.get("NEXUS_SHOWCASE_TOKEN", "")
    exp = int(os.environ.get("NEXUS_SHOWCASE_EXPIRES", "0") or 0)
    if not (tok and t and hmac.compare_digest(t, tok) and time.time() < exp):
        raise HTTPException(401, "Download link expired or invalid")
    files = {
        "pptx": (
            "/opt/nexus-grid/showcase/Nexus_Dashboard_Showcase.pptx",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "Nexus_Dashboard_Showcase.pptx",
        ),
        "md": (
            "/opt/nexus-grid/showcase/NEXUS-GRID_Source_Pack.md",
            "text/markdown; charset=utf-8",
            "NEXUS-GRID_Source_Pack.md",
        ),
        "txt": (
            "/opt/nexus-grid/showcase/Nexus_Complete_IT_Infrastructure_NotebookLM.txt",
            "text/plain; charset=utf-8",
            "Nexus_Complete_IT_Infrastructure_NotebookLM.txt",
        ),
    }
    if item not in files:
        raise HTTPException(404, "Not found")
    path, mime, fname = files[item]
    if not os.path.isfile(path):
        raise HTTPException(404, "File missing")
    return FileResponse(path, media_type=mime, filename=fname, headers={"Cache-Control": "no-store"})
