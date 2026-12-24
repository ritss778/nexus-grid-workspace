"""Windows devices: the KILO-Shell agent, device policies, remote commands and the device file bridge (23 Dec 2026).

How it fits together
  * Every managed Windows PC runs NexusAgentService (SYSTEM, installed by NexusShell.msi). It enrols once with an enrolment
    token that IT made in the dashboard (the token fixes the device's division), gets a device id + secret, then keeps one
    WebSocket open to /api/winctl/agent/ws (LAN or VPN, TLS, the server key is pinned by the agent).
  * Policies: default → division → AD group → user → device, merged in that order. The agent applies the hardware and
    security parts as SYSTEM; KILO-Shell reads the dock and its restrictions from the agent over a local pipe.
  * Commands (process list / end process / refresh inventory / lock) go over the same socket and are answered within seconds.
  * File bridge: the dashboard's file manager can open "My PC" folders. Staff reach only the PC they are signed in to right now
    and only their own Desktop / Documents / Downloads / Pictures / Music / Videos (the agent does those operations with the
    user's own Windows token). IT admins (Unified MDM, full) reach the same user folders on PCs in their divisions. The C: root,
    Windows and Program Files are never reachable. Every file operation is audited.
  * Emergency exit PIN: only a salted PBKDF2-SHA256 hash is stored (here and on the PC, in a key only SYSTEM can read); the
    agent checks the PIN locally and reports each use, which lands in the audit log.

Who: IT admins with Unified MDM (console:mdm) see and manage PCs in their divisions (divs.scope); "full" is needed for
changes. The default policy and the exit PIN are for dashboard admins and the superadmin only."""
import asyncio
import base64
import hashlib
import hmac
import json
import logging
import mimetypes
import os
import posixpath
import re
import secrets
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S
from . import authz, divs, teams
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import User, now

log = logging.getLogger("nexus.winctl")
router = APIRouter(prefix="/api/winctl")
ROOTS = ("desktop", "documents", "downloads", "pictures", "music", "videos")
MAX_FILE = 100 * 1024 * 1024          # per download / upload through the bridge
CHUNK = 512 * 1024
AGENT_TIMEOUT = 20.0
EXIT_ITER = 600_000


# ------------------------------------------------------------------------------------------------------------------ tables
class WinDevice(Base):
    __tablename__ = "win_devices"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    machine_id: Mapped[str] = mapped_column(String(80), default="", index=True)
    hostname: Mapped[str] = mapped_column(String(64), default="")
    domain: Mapped[str] = mapped_column(String(128), default="")
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    os: Mapped[str] = mapped_column(String(160), default="")
    agent_ver: Mapped[str] = mapped_column(String(32), default="")
    shell_ver: Mapped[str] = mapped_column(String(32), default="")
    user: Mapped[str] = mapped_column(String(128), default="")          # signed in at the console now (sAMAccountName, lower case)
    status: Mapped[str] = mapped_column(String(12), default="active")    # active | revoked
    secret_hash: Mapped[str] = mapped_column(String(64), default="")
    info: Mapped[dict] = mapped_column(JSON, default=dict)               # cpu, ram, disks, ips, gpu, model, serial
    hw: Mapped[dict] = mapped_column(JSON, default=dict)                 # live state: wifi, bluetooth, volume, brightness, usb …
    apps: Mapped[list] = mapped_column(JSON, default=list)               # installed apps [{name, version, publisher}]
    applied: Mapped[dict] = mapped_column(JSON, default=dict)            # last policy the agent reported as applied {ver, at, errors}
    enrolled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WinPolicy(Base):
    __tablename__ = "win_policies"
    __table_args__ = (UniqueConstraint("scope", "key", name="uq_win_policy_scope_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    scope: Mapped[str] = mapped_column(String(12))                       # default | division | group | user | device
    key: Mapped[str] = mapped_column(String(160), default="")
    division: Mapped[str] = mapped_column(String(24), default="", index=True)   # whose policy (for the division guard)
    body: Mapped[dict] = mapped_column(JSON, default=dict)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WinEnroll(Base):
    __tablename__ = "win_enroll_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    label: Mapped[str] = mapped_column(String(120), default="")
    max_uses: Mapped[int] = mapped_column(Integer, default=50)
    uses: Mapped[int] = mapped_column(Integer, default=0)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WinCommand(Base):
    __tablename__ = "win_commands"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), index=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    kind: Mapped[str] = mapped_column(String(32))
    args: Mapped[dict] = mapped_column(JSON, default=dict)
    state: Mapped[str] = mapped_column(String(12), default="sent")      # sent | done | failed
    result: Mapped[str] = mapped_column(Text, default="")
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(WinDevice, division=WinDevice.division)
divs.guard(WinPolicy, division=WinPolicy.division, company=True)
divs.guard(WinEnroll, division=WinEnroll.division)
divs.guard(WinCommand, division=WinCommand.division)


# ------------------------------------------------------------------------------------------------------------------ policy schema
HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,252}(:\d{1,5})?$")
SAFE_ARGS = re.compile(r'^[^"\r\n\x00`|&;<>^%]*$')


class DockApp(BaseModel):
    id: str = Field(..., pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")
    name: str = Field(..., min_length=1, max_length=40)
    kind: Literal["exe", "rdp", "url", "shell"]
    target: str = Field(..., min_length=1, max_length=400)    # exe: path (env vars allowed); rdp: host[:port]; url: https://…; shell: files|settings|dashboard
    args: str = Field("", max_length=200)
    icon: str = Field("", max_length=40)
    remove: bool = False                  # in a division/group/user/PC policy: take this app off the dock

    @field_validator("target")
    @classmethod
    def _target(cls, v, info):
        kind = info.data.get("kind")
        if kind == "rdp" and not HOST_RE.match(v):
            raise ValueError("RDP target must be a host name or address, optionally with :port")
        if kind == "url" and not re.match(r"^https://[A-Za-z0-9.-]+(:\d+)?(/[^\s\"'<>]*)?$", v):
            raise ValueError("Links must start with https://")
        if kind == "exe" and (not re.match(r"^(%[A-Za-z0-9()_]+%|[A-Za-z]:)\\", v) or not v.lower().endswith(".exe") or '"' in v or ".." in v):
            raise ValueError("Programs need a full path ending in .exe (for example %ProgramFiles%\\Microsoft Office\\root\\Office16\\WINWORD.EXE)")
        if kind == "shell" and v not in ("files", "settings", "dashboard", "snip"):
            raise ValueError("Built-in items are files, settings, dashboard or snip")
        return v

    @field_validator("args")
    @classmethod
    def _args(cls, v):
        if not SAFE_ARGS.match(v):
            raise ValueError("Arguments may not contain quotes, pipes, ampersands, percent signs or new lines")
        return v


class Dock(BaseModel):
    apps: list[DockApp] = Field(default_factory=list, max_length=40)
    allow_unlisted: bool = False          # False: only dock apps (and the essentials Windows needs) may start


class Hardware(BaseModel):
    wifi: Literal["user", "on", "off"] = "user"
    wifi_allowed_ssids: list[str] = Field(default_factory=list, max_length=20)
    bluetooth: Literal["user", "on", "off"] = "user"
    bluetooth_pairing: Literal["allowed", "locked"] = "allowed"
    usb_storage: Literal["allowed", "readonly", "blocked"] = "allowed"
    camera: Literal["allowed", "blocked"] = "allowed"
    microphone: Literal["allowed", "blocked"] = "allowed"
    max_volume: int = Field(100, ge=0, le=100)
    mute_lock: bool = False
    brightness: Literal["user", "fixed"] = "user"
    brightness_value: int = Field(80, ge=10, le=100)
    sleep_minutes: int = Field(30, ge=0, le=600)          # 0 = never
    screen_off_minutes: int = Field(10, ge=0, le=600)
    printers: Literal["allowed", "blocked"] = "allowed"

    @field_validator("wifi_allowed_ssids")
    @classmethod
    def _ssids(cls, v):
        for s in v:
            if not (1 <= len(s) <= 32) or any(c in s for c in '"\r\n\x00'):
                raise ValueError("Each network name: 1–32 characters, no quotes")
        return v


class Software(BaseModel):
    kiosk: Literal["off", "standard", "strict"] = "standard"   # standard: dock + allowed apps; strict: also no file manager outside user folders
    hide_os_drive: bool = True
    block_task_manager: bool = True
    block_run: bool = True
    block_cmd: bool = True
    block_registry: bool = True
    block_settings: bool = True
    update_ring: Literal["default", "fast", "deferred-30", "deferred-90", "paused"] = "default"
    allow_power: list[Literal["lock", "signout", "sleep", "restart", "shutdown"]] = Field(default_factory=lambda: ["lock", "signout", "sleep", "restart", "shutdown"])


class Policy(BaseModel):
    """A partial policy: only the parts that are set override the levels before it."""
    dock: Dock | None = None
    hardware: dict | None = None
    software: dict | None = None
    rdp_profiles: dict | None = None
    note: str = Field("", max_length=300)

    @field_validator("hardware")
    @classmethod
    def _hw(cls, v):
        if v is not None:
            Hardware(**{**Hardware().model_dump(), **v})     # every given key must be valid
            unknown = set(v) - set(Hardware.model_fields)
            if unknown:
                raise ValueError(f"Unknown hardware settings: {', '.join(sorted(unknown))}")
        return v

    @field_validator("software")
    @classmethod
    def _sw(cls, v):
        if v is not None:
            Software(**{**Software().model_dump(), **v})
            unknown = set(v) - set(Software.model_fields)
            if unknown:
                raise ValueError(f"Unknown software settings: {', '.join(sorted(unknown))}")
        return v


OFFICE = r"%ProgramFiles%\Microsoft Office\root\Office16"
DEFAULT_POLICY: dict = {
    "dock": {"allow_unlisted": False, "apps": [
        {"id": "files", "name": "Files", "kind": "shell", "target": "files", "icon": "folder"},
        {"id": "snip", "name": "Snipping tool", "kind": "shell", "target": "snip", "icon": "scissors"},
        {"id": "brave", "name": "Brave", "kind": "exe", "target": r"%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe", "icon": "globe"},
        {"id": "firefox", "name": "Firefox", "kind": "exe", "target": r"%ProgramFiles%\Mozilla Firefox\firefox.exe", "icon": "flame"},
        {"id": "dashboard", "name": "NEXUS-GRID", "kind": "url", "target": S.home_url + "/", "icon": "home"},
        {"id": "word", "name": "Word", "kind": "exe", "target": OFFICE + r"\WINWORD.EXE", "icon": "file-text"},
        {"id": "excel", "name": "Excel", "kind": "exe", "target": OFFICE + r"\EXCEL.EXE", "icon": "table"},
        {"id": "powerpoint", "name": "PowerPoint", "kind": "exe", "target": OFFICE + r"\POWERPNT.EXE", "icon": "presentation"},
        {"id": "outlook", "name": "Outlook", "kind": "exe", "target": OFFICE + r"\OUTLOOK.EXE", "icon": "mail"},
        {"id": "teams", "name": "Teams", "kind": "exe", "target": r"%LOCALAPPDATA%\Microsoft\WindowsApps\ms-teams.exe", "icon": "users"},
        {"id": "pdf", "name": "ONLYOFFICE & PDF", "kind": "exe", "target": r"%ProgramFiles%\ONLYOFFICE\DesktopEditors\DesktopEditors.exe", "icon": "file-pen"},
        {"id": "vlc", "name": "VLC", "kind": "exe", "target": r"%ProgramFiles%\VideoLAN\VLC\vlc.exe", "icon": "play"},
        {"id": "imageglass", "name": "ImageGlass", "kind": "exe", "target": r"%LOCALAPPDATA%\Microsoft\WindowsApps\ImageGlass.exe", "icon": "image"},
        {"id": "obs", "name": "OBS Studio", "kind": "exe", "target": r"%ProgramFiles%\obs-studio\bin\64bit\obs64.exe", "icon": "video"},
        {"id": "settings", "name": "Settings", "kind": "shell", "target": "settings", "icon": "sliders"},
    ]},
    "hardware": Hardware().model_dump(),
    "software": Software().model_dump(),
    "rdp_profiles": {},
    "note": "Office template: Files, browser, the dashboard and Microsoft Office. Each division adds its own ERP connection.",
}
# Each division sees only its own ERP server (divisions are kept apart).
DIVISION_ERP = teams.LiveMap(lambda: {k: (e.get("id", "erp"), e.get("name", "ERP"), e["address"]) for k, e in teams.division_opt("erp").items() if e.get("address")})


def _deep_merge(base: dict, over: dict) -> dict:
    out = dict(base)
    for k, v in (over or {}).items():
        if k == "dock" and isinstance(v, dict):
            d = dict(out.get("dock") or {})
            if "allow_unlisted" in v:
                d["allow_unlisted"] = v["allow_unlisted"]
            if "apps" in v:                      # dock apps add up by id; an app with "remove": true takes one away
                cur = {a["id"]: a for a in d.get("apps", [])}
                for a in v["apps"]:
                    if a.get("remove"):
                        cur.pop(a["id"], None)
                    else:
                        cur[a["id"]] = a
                d["apps"] = list(cur.values())
            out["dock"] = d
        elif isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        elif v is not None:
            out[k] = v
    return out


def effective(db: DB, dev: WinDevice) -> dict:
    """Merged policy for one PC and whoever is signed in to it now."""
    rows = {(r.scope, r.key): r.body for r in db.scalars(select(WinPolicy).execution_options(all_divisions=True))}
    pol = _deep_merge(DEFAULT_POLICY, rows.get(("default", ""), {}))
    erp = DIVISION_ERP.get(dev.division)
    if erp:
        pol = _deep_merge(pol, {"dock": {"apps": [{"id": erp[0], "name": erp[1], "kind": "rdp", "target": erp[2], "icon": "server"}]}})
    pol = _deep_merge(pol, rows.get(("division", dev.division), {}))
    if dev.user:
        u = db.scalar(select(User).where(User.username == dev.user).execution_options(all_divisions=True))
        for g in sorted({g.name.lower() for g in (u.groups if u else [])}):
            if ("group", g) in rows:
                pol = _deep_merge(pol, rows[("group", g)])
        pol = _deep_merge(pol, rows.get(("user", dev.user), {}))
    pol = _deep_merge(pol, rows.get(("device", dev.device_id), {}))
    from . import winupdates
    pol["updates"] = winupdates._updates_policy_for_device(db, dev)
    exit_row = rows.get(("exit", ""), {})
    pol["exit"] = {"pin_hash": exit_row.get("pin_hash", ""), "rotated_at": exit_row.get("rotated_at", "")}
    pol["ver"] = hashlib.sha256(json.dumps(pol, sort_keys=True).encode()).hexdigest()[:16]
    return pol


# ------------------------------------------------------------------------------------------------------------------ helpers
def _h(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def _norm_user(u: str) -> str:
    u = (u or "").strip().lower()
    if "\\" in u:
        u = u.split("\\", 1)[1]
    if "@" in u:
        u = u.split("@", 1)[0]
    return u if re.fullmatch(r"[a-z0-9._$-]{1,64}", u) else ""


def _mdm(p, need="read") -> bool:
    return authz.can(p, "console:mdm", need)


def _need_mdm(p, need="read"):
    if not _mdm(p, need):
        raise HTTPException(403, "Windows device management is for IT admins.")


def _top_admin(p) -> bool:
    return p.superadmin or p.role == "admin"


def _may_div(p, division: str) -> bool:
    s = divs.scope(p)
    return s is None or division in s


def _online(dev: WinDevice) -> bool:
    return dev.device_id in HUB.conns


def _dev_out(d: WinDevice, full=False) -> dict:
    o = {"device_id": d.device_id, "hostname": d.hostname, "domain": d.domain, "division": d.division, "os": d.os,
         "agent_ver": d.agent_ver, "shell_ver": d.shell_ver, "user": d.user, "status": d.status, "online": _online(d),
         "last_seen": d.last_seen.isoformat() if d.last_seen else None, "enrolled_at": d.enrolled_at.isoformat() if d.enrolled_at else None,
         "applied": d.applied or {}, "hw": d.hw or {}, "model": (d.info or {}).get("model", ""), "ip": ((d.info or {}).get("ips") or [""])[0]}
    if full:
        o.update({"info": d.info or {}, "apps": d.apps or []})
    return o


def _device(db: DB, device_id: str) -> WinDevice:
    d = db.scalar(select(WinDevice).where(WinDevice.device_id == device_id))      # guarded: other divisions' PCs are not found
    if not d:
        raise HTTPException(404, "Device not found")
    return d


def pin_hash(pin: str, salt: bytes | None = None, it: int = EXIT_ITER) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, it)
    return f"pbkdf2-sha256${it}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def pin_ok(pin: str, stored: str) -> bool:
    try:
        alg, it, salt, dk = stored.split("$")
        if alg != "pbkdf2-sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", pin.encode(), base64.b64decode(salt), int(it))
        return hmac.compare_digest(got, base64.b64decode(dk))
    except Exception:
        return False


# ------------------------------------------------------------------------------------------------------------------ live agent hub
class AgentConn:
    def __init__(self, ws: WebSocket, device_id: str):
        self.ws, self.device_id = ws, device_id
        self.pending: dict[int, asyncio.Future] = {}
        self.seq = 0
        self.lock = asyncio.Lock()

    async def send(self, msg: dict):
        async with self.lock:
            await self.ws.send_text(json.dumps(msg, separators=(",", ":")))

    async def request(self, op: str, args: dict, timeout: float = AGENT_TIMEOUT) -> Any:
        self.seq += 1
        rid = self.seq
        fut = asyncio.get_running_loop().create_future()
        self.pending[rid] = fut
        try:
            await self.send({"t": "req", "id": rid, "op": op, "args": args})
            res = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            raise HTTPException(504, "The PC did not answer in time.")
        finally:
            self.pending.pop(rid, None)
        if not res.get("ok"):
            raise HTTPException(res.get("status") or 400, res.get("error") or "The PC refused that.")
        return res.get("data")


class Hub:
    def __init__(self):
        self.conns: dict[str, AgentConn] = {}

    def get(self, device_id: str) -> AgentConn:
        c = self.conns.get(device_id)
        if not c:
            raise HTTPException(409, "That PC is offline right now.")
        return c


HUB = Hub()
_enroll_tries: dict[str, list[float]] = {}


def _rate(ip: str, limit=10, window=600) -> bool:
    t = time.time()
    if len(_enroll_tries) > 5000:
        _enroll_tries.clear()
    lst = [x for x in _enroll_tries.get(ip, []) if t - x < window]
    lst.append(t)
    _enroll_tries[ip] = lst[-50:]
    return len(lst) <= limit


def _agent_auth(db: DB, header: str) -> WinDevice | None:
    m = re.fullmatch(r"NexusDevice ([0-9a-f]{32})\.([A-Za-z0-9_-]{30,80})", header or "")
    if not m:
        return None
    d = db.scalar(select(WinDevice).where(WinDevice.device_id == m.group(1)).execution_options(all_divisions=True))
    if not d or d.status != "active" or not hmac.compare_digest(d.secret_hash, _h(m.group(2))):
        return None
    return d


class EnrollReq(BaseModel):
    token: str = Field(..., min_length=20, max_length=100)
    hostname: str = Field(..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")
    machine_id: str = Field(..., min_length=8, max_length=80, pattern=r"^[A-Za-z0-9{}-]+$")
    domain: str = Field("", max_length=128)
    os: str = Field("", max_length=160)
    agent_ver: str = Field("", max_length=32)


@router.post("/agent/enroll")
def agent_enroll(body: EnrollReq, req: Request, db: DB = Depends(get_db)):
    """A PC's agent swaps an enrolment token for its own id + secret (the secret is shown once and stored as a hash)."""
    ip = client_ip(req)
    if not _rate(ip):
        raise HTTPException(429, "Too many attempts. Wait ten minutes.")
    tok = db.scalar(select(WinEnroll).where(WinEnroll.token_hash == _h(body.token)).execution_options(all_divisions=True).with_for_update())
    if not tok or tok.revoked or tok.uses >= tok.max_uses or tok.expires_at < datetime.now(timezone.utc):
        audit(db, "agent:" + body.hostname, "winctl.enroll_refused", body.hostname, {"machine_id": body.machine_id}, ip)
        db.commit()
        raise HTTPException(403, "Enrolment token is not valid.")
    secret = secrets.token_urlsafe(36)
    d = db.scalar(select(WinDevice).where(WinDevice.machine_id == body.machine_id).execution_options(all_divisions=True))
    if d and d.division != tok.division:
        raise HTTPException(409, "This PC is enrolled in another division. Ask IT to move it first.")
    if not d:
        d = WinDevice(device_id=secrets.token_hex(16), machine_id=body.machine_id, division=tok.division)
        db.add(d)
    d.hostname, d.domain, d.os, d.agent_ver = body.hostname.upper(), body.domain[:128], body.os[:160], body.agent_ver[:32]
    d.secret_hash, d.status, d.last_seen = _h(secret), "active", now()
    tok.uses += 1
    audit(db, "agent:" + d.hostname, "winctl.enrolled", d.device_id, {"division": d.division, "token": tok.label, "machine_id": body.machine_id}, ip)
    db.commit()
    return {"device_id": d.device_id, "secret": secret, "division": d.division}


def _outside_auth(db: DB, req: Request, what: str = "") -> WinDevice | None:
    """A PC outside the office comes in over the public address. It never sends its secret there: it signs the request (path, time) with a
    key both sides can derive, and the signature is good for ten minutes and for downloading updates only."""
    dev, t, sig = (req.headers.get(k, "") for k in ("x-nexus-pc", "x-nexus-time", "x-nexus-sign"))
    if not (re.fullmatch(r"[0-9a-f]{32}", dev) and re.fullmatch(r"\d{10}", t) and re.fullmatch(r"[0-9a-f]{64}", sig)) or abs(time.time() - int(t)) > 600:
        return None
    d = db.scalar(select(WinDevice).where(WinDevice.device_id == dev).execution_options(all_divisions=True))
    if not d or d.status != "active" or not d.secret_hash:
        return None
    what = what or "update" + (f"/{req.query_params['v']}" if "v" in req.query_params else "")
    want = hmac.new(d.secret_hash.encode(), f"nexus-update|{dev}|{t}|{what}".encode(), hashlib.sha256).hexdigest()
    return d if hmac.compare_digest(want, sig) else None


REPO = os.environ.get("NEXUS_REPO_URL", "").rstrip("/")        # the organisation's update server (tools/repo); empty = no self-updates
_repo_cache: list = [0.0, {}]


def _shell_offer() -> dict:
    """The KILO-Shell version the update server offers now ({} = none, on hold, or the server does not answer); kept for a minute."""
    if REPO and time.time() - _repo_cache[0] > 60:
        try:
            with urllib.request.urlopen(REPO + "/windows/stable.json", timeout=5) as r:
                e = json.loads(r.read(200_000)).get("apps", {}).get("nexus-shell") or {}
            ok = (re.fullmatch(r"\d{1,3}\.\d{1,3}\.\d{1,4}", str(e.get("version"))) and re.fullmatch(r"[0-9a-f]{64}", str(e.get("sha256")))
                  and e.get("file") in (f"nexus-shell/KILO-Shell-{e['version']}.msi", f"nexus-shell/NexusShell-{e['version']}.msi") and not e.get("hold"))
            _repo_cache[:] = [time.time(), {k: e.get(k) for k in ("version", "size", "sha256", "notes", "file")} if ok else {}]
        except Exception:
            _repo_cache[:] = [time.time() - 45, {}]                      # try again in 15 seconds
    return _repo_cache[1]


def _update_file(db: DB, req: Request, d: WinDevice, v: str, where: str) -> Response:
    e = _shell_offer()
    if not e or e["version"] != v:
        raise HTTPException(404, "That version is not offered.")
    audit(db, "agent:" + d.hostname, "winctl.update_download", d.device_id, {"version": v, "from": where}, client_ip(req))
    db.commit()
    return Response(status_code=200, headers={"X-Accel-Redirect": "/_nexus_repo/" + e["file"], "Content-Type": "application/x-msi", "Cache-Control": "private, no-store"})


@router.get("/agent/update")
def agent_update(req: Request, db: DB = Depends(get_db)):
    """The newest KILO-Shell for this PC (its own secret is the key)."""
    if not _agent_auth(db, req.headers.get("authorization", "")):
        raise HTTPException(401, "Unknown PC.")
    return {k: v for k, v in _shell_offer().items() if k != "file"}


@router.get("/agent/update/file")
def agent_update_file(req: Request, v: str, db: DB = Depends(get_db)):
    d = _agent_auth(db, req.headers.get("authorization", ""))
    if not d:
        raise HTTPException(401, "Unknown PC.")
    return _update_file(db, req, d, v, "office")


@router.get("/outside/update")
def outside_update(req: Request, res: Response, db: DB = Depends(get_db)):
    """The same two for a PC outside the office, through the public address (see _outside_auth)."""
    if not _outside_auth(db, req):
        raise HTTPException(401, "Unknown PC.")
    res.headers["Cache-Control"] = "private, no-store"
    return {k: v for k, v in _shell_offer().items() if k != "file"}


@router.get("/outside/update/file")
def outside_update_file(req: Request, v: str, db: DB = Depends(get_db)):
    d = _outside_auth(db, req)
    if not d:
        raise HTTPException(401, "Unknown PC.")
    return _update_file(db, req, d, v, "outside")


# KILO Store on a PC: the agent asks with the PC's own secret (office) or a signed request (outside), and installs. The PC's division decides the list.
@router.get("/agent/store")
def agent_store(req: Request, db: DB = Depends(get_db)):
    from . import appstore
    d = _agent_auth(db, req.headers.get("authorization", ""))
    if not d:
        raise HTTPException(401, "Unknown PC.")
    return appstore.pc_list(db, d.division)


@router.get("/outside/store")
def outside_store(req: Request, res: Response, db: DB = Depends(get_db)):
    from . import appstore
    d = _outside_auth(db, req, "store")
    if not d:
        raise HTTPException(401, "Unknown PC.")
    res.headers["Cache-Control"] = "private, no-store"
    return appstore.pc_list(db, d.division)


def _store_file(db: DB, req: Request, d: WinDevice | None, app: int, where: str) -> Response:
    from . import appstore
    if not d:
        raise HTTPException(401, "Unknown PC.")
    a = appstore.pc_file(db, d.division, app)
    audit(db, "agent:" + d.hostname, "store.pc_download", d.device_id, {"app": a.key, "version": a.version, "from": where, "user": d.user or ""}, client_ip(req))
    db.commit()
    return appstore._send(a)


@router.get("/agent/store/file")
def agent_store_file(req: Request, app: int, db: DB = Depends(get_db)):
    return _store_file(db, req, _agent_auth(db, req.headers.get("authorization", "")), app, "office")


@router.get("/outside/store/file")
def outside_store_file(req: Request, app: int, db: DB = Depends(get_db)):
    return _store_file(db, req, _outside_auth(db, req, f"store/{app}"), app, "outside")


def _ws_auth(header: str) -> str | None:
    with SessionLocal() as db:
        dev = _agent_auth(db, header)
        return dev.device_id if dev else None


def _policy_for(device_id: str) -> dict | None:
    with SessionLocal() as db:
        d = db.scalar(select(WinDevice).where(WinDevice.device_id == device_id).execution_options(all_divisions=True))
        return effective(db, d) if d else None


@router.websocket("/agent/ws")
async def agent_ws(ws: WebSocket):
    device_id = await asyncio.to_thread(_ws_auth, ws.headers.get("authorization", ""))
    if not device_id:
        await ws.close(code=4401)
        return
    await ws.accept()
    conn = AgentConn(ws, device_id)
    old = HUB.conns.get(device_id)
    HUB.conns[device_id] = conn
    if old:
        try:
            await old.ws.close(code=4409)
        except Exception:
            pass
    try:
        pol = await asyncio.to_thread(_policy_for, device_id)
        if pol:
            await conn.send({"t": "policy", "body": pol})
        while True:
            raw = await ws.receive_text()
            if len(raw) > 4 * 1024 * 1024:
                continue
            try:
                m = json.loads(raw)
            except ValueError:
                continue
            t = m.get("t")
            if t == "res":
                fut = conn.pending.get(m.get("id"))
                if fut and not fut.done():
                    fut.set_result(m)
            elif t in ("hello", "hb", "inv"):
                push = await asyncio.to_thread(_agent_state, device_id, m)
                if push:
                    await conn.send({"t": "policy", "body": push})
            elif t == "event":
                await asyncio.to_thread(_agent_event, device_id, m)
    except WebSocketDisconnect:
        pass
    except Exception as e:                                   # one broken PC never takes the module down
        log.warning("winctl agent %s: %s", device_id, e)
    finally:
        if HUB.conns.get(device_id) is conn:
            HUB.conns.pop(device_id, None)
        for f in conn.pending.values():
            if not f.done():
                f.set_result({"ok": False, "status": 409, "error": "The PC went offline."})


def _agent_state(device_id: str, m: dict) -> dict | None:
    """Store what the agent reports; return a new policy if the signed-in user changed (their policy may differ)."""
    with SessionLocal() as db:
        d = db.scalar(select(WinDevice).where(WinDevice.device_id == device_id).execution_options(all_divisions=True))
        if not d:
            return None
        before = d.user
        d.last_seen = now()
        if "user" in m:
            d.user = _norm_user(str(m.get("user") or ""))
        for k, lim in (("os", 160), ("agent_ver", 32), ("shell_ver", 32)):
            if isinstance(m.get(k), str):
                setattr(d, k, m[k][:lim])
        if isinstance(m.get("info"), dict) and len(json.dumps(m["info"])) < 20000:
            d.info = m["info"]
        if isinstance(m.get("hw"), dict) and len(json.dumps(m["hw"])) < 8000:
            d.hw = m["hw"]
        if isinstance(m.get("apps"), list):
            d.apps = [{"name": str(a.get("name", ""))[:160], "version": str(a.get("version", ""))[:40], "publisher": str(a.get("publisher", ""))[:120]}
                      for a in m["apps"][:800] if isinstance(a, dict)]
        if isinstance(m.get("applied"), dict) and len(json.dumps(m["applied"])) < 8000:
            d.applied = {**m["applied"], "at": now().isoformat()}
        changed = d.user != before
        if changed:
            audit(db, "agent:" + d.hostname, "winctl.user", d.device_id, {"from": before, "to": d.user})
        db.commit()
        return effective(db, d) if changed or m.get("t") == "hello" else None


EVENT_KINDS = {"breakglass", "breakglass_failed", "blocked_launch", "policy_error", "shell_start", "shell_crash", "store_app"}


def _agent_event(device_id: str, m: dict):
    kind = str(m.get("kind", ""))
    if kind not in EVENT_KINDS:
        return
    with SessionLocal() as db:
        d = db.scalar(select(WinDevice).where(WinDevice.device_id == device_id).execution_options(all_divisions=True))
        if not d:
            return
        detail = {k: str(v)[:300] for k, v in (m.get("detail") or {}).items()} if isinstance(m.get("detail"), dict) else {}
        audit(db, "agent:" + d.hostname, "winctl." + kind, d.device_id, {**detail, "division": d.division, "user": d.user})
        db.commit()
        if kind in ("breakglass", "breakglass_failed"):
            try:                                             # tell the dashboard admins at once (bell + phone)
                from . import personal
                personal.notify(db, personal._admins(db), "security",
                                f"KILO-Shell emergency exit {'used' if kind == 'breakglass' else 'failed 5 times'} on {d.hostname}",
                                f"Signed-in user: {d.user or 'nobody'}", "/consoles/mdm")
                db.commit()
            except Exception as e:
                log.warning("winctl breakglass notify: %s", e)


async def push_policy(device_ids: list[str] | None = None):
    """Send fresh policies to the PCs that are online (all, or the ones given)."""
    targets = [i for i in (device_ids if device_ids is not None else list(HUB.conns)) if i in HUB.conns]
    if not targets:
        return 0
    def build():
        with SessionLocal() as db:
            out = {}
            for i in targets:
                d = db.scalar(select(WinDevice).where(WinDevice.device_id == i).execution_options(all_divisions=True))
                if d:
                    out[i] = effective(db, d)
            return out
    pols = await asyncio.to_thread(build)
    n = 0
    for i, pol in pols.items():
        c = HUB.conns.get(i)
        if c:
            try:
                await c.send({"t": "policy", "body": pol})
                n += 1
            except Exception:
                pass
    return n


# ------------------------------------------------------------------------------------------------------------------ admin API
@router.get("")
def overview(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p)
    devs = list(db.scalars(select(WinDevice).order_by(WinDevice.hostname)))
    return {"devices": [_dev_out(d) for d in devs], "online": sum(1 for d in devs if _online(d)), "may_edit": _mdm(p, "full"),
            "top_admin": _top_admin(p), "divisions": [d for d in teams.division_keys() if _may_div(p, d)], "exit_pin_set": bool(_exit_row(db).get("pin_hash"))}


@router.get("/devices/{device_id}")
def device(device_id: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p)
    d = _device(db, device_id)
    pol = effective(db, d)
    pol.pop("exit", None)
    cmds = db.scalars(select(WinCommand).where(WinCommand.device_id == device_id).order_by(WinCommand.id.desc()).limit(20))
    return {**_dev_out(d, full=True), "policy": pol, "commands": [{"id": c.id, "kind": c.kind, "state": c.state, "by": c.by, "at": c.at.isoformat(),
                                                                   "result": c.result[:300]} for c in cmds]}


class CommandReq(BaseModel):
    kind: Literal["processes", "kill", "refresh", "lock", "message", "apply"]
    pid: int | None = Field(None, ge=1, le=10_000_000)
    name: str = Field("", max_length=120)
    text: str = Field("", max_length=300)


@router.post("/devices/{device_id}/command")
async def command(device_id: str, body: CommandReq, req: Request, p: authz.Principal = Depends(current)):
    def prep():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_mdm(p, "read" if body.kind in ("processes", "refresh") else "full")
            d = _device(db, device_id)
            c = WinCommand(device_id=device_id, division=d.division, kind=body.kind, args=body.model_dump(exclude_none=True), by=p.username)
            db.add(c)
            audit(db, p.username, "winctl.command." + body.kind, device_id, {"host": d.hostname, **body.model_dump(exclude_none=True)}, client_ip(req))
            db.commit()
            return c.id
    cid = await asyncio.to_thread(prep)
    try:
        if body.kind == "apply":
            n = await push_policy([device_id])
            data: Any = {"pushed": n}
        else:
            data = await HUB.get(device_id).request(body.kind, body.model_dump(exclude_none=True), timeout=30)
        state, res = "done", data
    except HTTPException as e:
        state, res = "failed", {"error": e.detail}
        await asyncio.to_thread(_finish, cid, state, res)
        raise
    await asyncio.to_thread(_finish, cid, state, res)
    return {"ok": True, "data": res}


def _finish(cid: int, state: str, res):
    with SessionLocal() as db:
        c = db.get(WinCommand, cid)
        if c:
            c.state, c.result = state, json.dumps(res, default=str)[:4000]
            db.commit()


class MoveReq(BaseModel):
    division: str


@router.put("/devices/{device_id}/division")
def move_device(device_id: str, body: MoveReq, req: Request, bg: BackgroundTasks, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _top_admin(p):
        raise HTTPException(403, "Only dashboard admins move PCs between divisions.")
    if body.division not in teams.division_keys():
        raise HTTPException(400, "Unknown division")
    d = _device(db, device_id)
    audit(db, p.username, "winctl.move", device_id, {"host": d.hostname, "from": d.division, "to": body.division}, client_ip(req))
    d.division = body.division
    db.commit()
    bg.add_task(push_policy, [device_id])          # the policy of the new division counts at once
    return {"ok": True}


@router.post("/devices/{device_id}/revoke")
async def revoke_device(device_id: str, req: Request, p: authz.Principal = Depends(current)):
    """The PC loses its secret: it must enrol again with a new token. The device record stays for the history."""
    def drop():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_mdm(p, "full")
            d = _device(db, device_id)
            d.status, d.secret_hash = "revoked", ""
            audit(db, p.username, "winctl.revoke", device_id, {"host": d.hostname}, client_ip(req))
            db.commit()
    await asyncio.to_thread(drop)
    c = HUB.conns.pop(device_id, None)
    if c:
        try:
            await c.ws.close(code=4403)
        except Exception:
            pass
    return {"ok": True}


# enrolment tokens
class TokenReq(BaseModel):
    division: str
    label: str = Field(..., min_length=2, max_length=120)
    days: int = Field(7, ge=1, le=90)
    max_uses: int = Field(50, ge=1, le=2000)


@router.get("/enroll-tokens")
def tokens(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p, "full")
    rows = db.scalars(select(WinEnroll).order_by(WinEnroll.id.desc()).limit(50))
    return {"tokens": [{"id": t.id, "division": t.division, "label": t.label, "uses": t.uses, "max_uses": t.max_uses, "by": t.by,
                        "expires_at": t.expires_at.isoformat(), "revoked": t.revoked, "at": t.at.isoformat()} for t in rows]}


@router.post("/enroll-tokens")
def new_token(body: TokenReq, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p, "full")
    if body.division not in teams.division_keys() or not _may_div(p, body.division):
        raise HTTPException(403, "You can only make tokens for your own divisions.")
    raw = "gst_" + secrets.token_urlsafe(32)
    t = WinEnroll(token_hash=_h(raw), division=body.division, label=body.label, max_uses=body.max_uses,
                  expires_at=datetime.now(timezone.utc) + timedelta(days=body.days), by=p.username)
    db.add(t)
    audit(db, p.username, "winctl.token_created", body.label, {"division": body.division, "days": body.days, "max_uses": body.max_uses}, client_ip(req))
    db.commit()
    return {"id": t.id, "token": raw, "note": "Shown once. Put it in the installer: msiexec /i NexusShell.msi ENROLLTOKEN=<token> /qn"}


@router.post("/enroll-tokens/{tid}/revoke")
def revoke_token(tid: int, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p, "full")
    t = db.scalar(select(WinEnroll).where(WinEnroll.id == tid))
    if not t:
        raise HTTPException(404, "Token not found")
    t.revoked = True
    audit(db, p.username, "winctl.token_revoked", t.label, {"division": t.division}, client_ip(req))
    db.commit()
    return {"ok": True}


# policies
SCOPES = ("default", "division", "group", "user", "device")


def _policy_division(db: DB, scope: str, key: str) -> str:
    if scope == "default":
        return ""
    if scope == "division":
        if key not in teams.division_keys():
            raise HTTPException(400, "Unknown division")
        return key
    if scope == "device":
        return _device(db, key).division
    if scope == "user":
        u = db.scalar(select(User).where(User.username == key))      # guarded: only people the reader may see
        if not u:
            raise HTTPException(404, "Person not found")
        return (u.division or "").lower()
    return ""                       # group: company-wide groups; only top admins (checked below)


@router.get("/policies")
def policies(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_mdm(p)
    rows = db.scalars(select(WinPolicy).where(WinPolicy.scope != "exit").order_by(WinPolicy.scope, WinPolicy.key))
    return {"default": DEFAULT_POLICY, "division_erp": {k: {"id": v[0], "name": v[1], "target": v[2]} for k, v in DIVISION_ERP.items() if _may_div(p, k)},
            "policies": [{"scope": r.scope, "key": r.key, "division": r.division, "body": r.body, "by": r.by, "at": r.at.isoformat()} for r in rows],
            "schema": {"hardware": Hardware().model_dump(), "software": Software().model_dump()}}


@router.put("/policies/{scope}")
async def put_policy(scope: str, body: dict, req: Request, key: str = "", p: authz.Principal = Depends(current)):
    if scope not in SCOPES:
        raise HTTPException(400, "Unknown scope")
    try:
        pol = Policy(**body)
    except ValidationError as e:
        raise HTTPException(422, "; ".join(f"{'.'.join(str(x) for x in er['loc'])}: {er['msg']}" for er in e.errors()[:6]))
    def save():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_mdm(p, "full")
            if scope in ("default", "group") and not _top_admin(p):
                raise HTTPException(403, "Only dashboard admins change the default and group policies.")
            k = "" if scope == "default" else (key.lower() if scope in ("user", "group") else key)
            if scope != "default" and not k:
                raise HTTPException(400, "Say which division, group, person or PC")
            division = _policy_division(db, scope, k)
            if not _may_div(p, division):
                raise HTTPException(403, "That belongs to another division.")
            data = pol.model_dump(exclude_none=True, exclude_defaults=False)
            if not data.get("note"):
                data.pop("note", None)
            row = db.scalar(select(WinPolicy).where(WinPolicy.scope == scope, WinPolicy.key == k).execution_options(all_divisions=True))
            if not row:
                row = WinPolicy(scope=scope, key=k, division=division)
                db.add(row)
            row.body, row.by, row.at, row.division = data, p.username, now(), division
            audit(db, p.username, "winctl.policy", f"{scope}:{k}", {"keys": sorted(data)}, client_ip(req))
            db.commit()
    await asyncio.to_thread(save)
    n = await push_policy()
    return {"ok": True, "pushed": n}


@router.delete("/policies/{scope}")
async def del_policy(scope: str, req: Request, key: str = "", p: authz.Principal = Depends(current)):
    def drop():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_mdm(p, "full")
            if scope in ("default", "group", "exit") and not _top_admin(p):
                raise HTTPException(403, "Only dashboard admins change the default and group policies.")
            row = db.scalar(select(WinPolicy).where(WinPolicy.scope == scope, func.lower(WinPolicy.key) == key.lower()))
            if not row:
                raise HTTPException(404, "No such policy")
            db.delete(row)
            audit(db, p.username, "winctl.policy_removed", f"{scope}:{key}", {}, client_ip(req))
            db.commit()
    await asyncio.to_thread(drop)
    return {"ok": True, "pushed": await push_policy()}


def _exit_row(db: DB) -> dict:
    r = db.scalar(select(WinPolicy).where(WinPolicy.scope == "exit", WinPolicy.key == "").execution_options(all_divisions=True))
    return r.body if r else {}


class PinReq(BaseModel):
    pin: str = Field(..., min_length=6, max_length=64)


@router.post("/exit-pin")
async def set_exit_pin(body: PinReq, req: Request, p: authz.Principal = Depends(current)):
    """Rotate the emergency exit PIN. Only its salted hash is kept; the PCs get the new hash at once."""
    if not _top_admin(p):
        raise HTTPException(403, "Only dashboard admins set the emergency exit PIN.")
    if not re.fullmatch(r"[0-9A-Za-z!@#$%*+=._-]{6,64}", body.pin):
        raise HTTPException(400, "Use 6–64 letters, digits or !@#$%*+=._-")
    h = await asyncio.to_thread(pin_hash, body.pin)
    def save():
        with SessionLocal() as db:
            row = db.scalar(select(WinPolicy).where(WinPolicy.scope == "exit", WinPolicy.key == "").execution_options(all_divisions=True))
            if not row:
                row = WinPolicy(scope="exit", key="", division="")
                db.add(row)
            row.body, row.by, row.at = {"pin_hash": h, "rotated_at": now().isoformat(), "length": len(body.pin)}, p.username, now()
            audit(db, p.username, "winctl.exit_pin_rotated", "", {"length": len(body.pin)}, client_ip(req))
            db.commit()
    await asyncio.to_thread(save)
    return {"ok": True, "pushed": await push_policy(), "weak": len(body.pin) < 10}


SHELL_DL = "/opt/nexus-grid/deploy/nexus-shell"
SHELL_MSI = re.compile(r"^(?:KILO-Shell|NexusShell)-\d{1,3}\.\d{1,3}\.\d{1,4}\.msi$")


def _shell_meta() -> dict:
    import os
    try:
        meta = json.load(open(os.path.join(SHELL_DL, "latest.json")))
    except Exception:
        return {}
    return meta if SHELL_MSI.match(str(meta.get("file", ""))) else {}


@router.get("/downloads")
def downloads(p: authz.Principal = Depends(current)):
    _need_mdm(p)
    meta = _shell_meta()
    return {"msi": meta, "url": "/app/api/winctl/downloads/msi" if meta else "",
            "sysvol": S.get("windows-mdm", "SHELL_SHARE", "") if meta else "",
            "install": "msiexec /i %s ENROLLTOKEN=<token> /qn" % meta["file"] if meta else ""}


@router.get("/downloads/msi")
def download_msi(request: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """The KILO-Shell installer, for IT admins only. Every download is in the audit log."""
    import os
    from fastapi.responses import FileResponse
    _need_mdm(p)
    meta = _shell_meta()
    path = os.path.join(SHELL_DL, meta.get("file", "")) if meta else ""
    if not meta or not os.path.isfile(path):
        raise HTTPException(404, "No KILO-Shell installer has been published yet.")
    audit(db, p.username, "winctl.download", meta["file"], {"version": meta.get("version"), "sha256": meta.get("sha256")}, client_ip(request))
    db.commit()
    return FileResponse(path, media_type="application/x-msi", filename=meta["file"],
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


# ------------------------------------------------------------------------------------------------------------------ file bridge
PLACE_RE = re.compile(r"^pc:([0-9a-f]{32}):([a-z0-9._$-]{1,64}):(" + "|".join(ROOTS) + r")$")
BAD_NAME = re.compile(r'[<>:"|?*\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$', re.I)


def _clean_rel(path: str) -> str:
    """A path inside one of the user folders: forward slashes, no '..', no drive letters, no alternate streams."""
    p = (path or "").replace("\\", "/").strip("/")
    if len(p) > 400:
        raise HTTPException(400, "Path too long")
    parts = [x for x in p.split("/") if x not in ("", ".")]
    for x in parts:
        if x == ".." or BAD_NAME.search(x) or x.endswith((" ", ".")):
            raise HTTPException(400, "That path isn't allowed.")
    return "/".join(parts)


def _clean_name(name: str) -> str:
    n = (name or "").strip()
    if not n or len(n) > 200 or "/" in n or "\\" in n or n in (".", "..") or BAD_NAME.search(n) or n.endswith((" ", ".")):
        raise HTTPException(400, "That name isn't allowed.")
    return n


class Target:
    def __init__(self, dev: WinDevice, profile: str, root: str, as_user: bool):
        self.dev, self.profile, self.root, self.as_user = dev, profile, root, as_user

    def args(self, **kw):
        return {"profile": self.profile, "root": self.root, "as_user": self.as_user, **kw}


def _target(db: DB, p, place: str, write=False) -> Target:
    m = PLACE_RE.match(place or "")
    if not m:
        raise HTTPException(404, "That folder isn't available to you.")
    device_id, profile, root = m.groups()
    dev = db.scalar(select(WinDevice).where(WinDevice.device_id == device_id))         # guarded by division
    if not dev or dev.status != "active":
        raise HTTPException(404, "That folder isn't available to you.")
    me = _norm_user(p.username)
    if dev.user == me and profile == me:
        return Target(dev, profile, root, as_user=True)               # my own folders on the PC I'm signed in to
    if _mdm(p, "full") and _may_div(p, dev.division):
        return Target(dev, profile, root, as_user=False)              # IT admin, PC in their divisions
    raise HTTPException(404, "That folder isn't available to you.")


def _audit_file(p, req: Request, t: Target, op: str, detail: dict):
    with SessionLocal() as db:
        audit(db, p.username, "winctl.file." + op, t.dev.device_id, {"host": t.dev.hostname, "division": t.dev.division, "profile": t.profile,
                                                                       "root": t.root, "it": not t.as_user, **detail}, client_ip(req))
        db.commit()


def _resolve(p, place: str, write=False) -> Target:
    with SessionLocal() as db:
        divs.enter(db, p)
        return _target(db, p, place, write)


@router.get("/files/places")
def file_places(device: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """'My PC' folders for the file manager: the PC I'm signed in to now; for IT, the PC asked for (?device=)."""
    me = _norm_user(p.username)
    out = []
    devs = list(db.scalars(select(WinDevice).where(WinDevice.status == "active", WinDevice.user == me))) if me else []
    if device and _mdm(p, "full"):
        d = db.scalar(select(WinDevice).where(WinDevice.device_id == device))
        if d and d.status == "active" and d not in devs:
            devs.append(d)
    for d in devs:
        prof = me if d.user == me and not device else (d.user or "")       # nobody signed in: nothing to open
        for r in ROOTS if prof else ():
            out.append({"key": f"pc:{d.device_id}:{prof}:{r}", "label": f"{d.hostname} · {r.title()}" + ("" if prof == me else f" ({prof})"),
                        "writable": True, "pc": True, "online": _online(d), "host": d.hostname, "folder": r.title(), "device": d.device_id,
                        "profile": prof, "mine": prof == me and d.user == me})
    return {"places": out}


@router.get("/files/pcs")
def file_pcs(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """PCs whose folders this person may open: their own (signed in now); IT also every enrolled PC in their divisions."""
    me = _norm_user(p.username)
    it = _mdm(p, "full")
    q = select(WinDevice).where(WinDevice.status == "active")
    if not it:
        q = q.where(WinDevice.user == (me or "\x00"))
    out = []
    for d in db.scalars(q.order_by(WinDevice.hostname)):
        if it and not _may_div(p, d.division) and d.user != me:
            continue
        out.append({"device": d.device_id, "host": d.hostname, "user": d.user or "", "online": _online(d), "mine": bool(me) and d.user == me,
                    "division": d.division or ""})
    return {"pcs": out, "it": it}


@router.get("/files/list")
async def file_list(place: str, path: str = "", req: Request = None, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    rel = _clean_rel(path)
    data = await HUB.get(t.dev.device_id).request("fs.list", t.args(path=rel))
    items = []
    for e in (data or {}).get("items", [])[:5000]:
        name = str(e.get("name", ""))
        if not name or name.startswith(".") or name.lower() in ("desktop.ini", "thumbs.db"):
            continue
        d = bool(e.get("dir"))
        items.append({"name": name, "dir": d, "size": 0 if d else int(e.get("size") or 0), "mtime": int(e.get("mtime") or 0),
                      "type": "" if d else (mimetypes.guess_type(name)[0] or "")})
    items.sort(key=lambda i: (not i["dir"], i["name"].lower()))
    if not t.as_user:
        await asyncio.to_thread(_audit_file, p, req, t, "list", {"path": rel})
    return {"items": items, "writable": True, "free": int((data or {}).get("free") or 0)}


@router.get("/files/get")
async def file_get(place: str, path: str, req: Request, inline: str = "", p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    rel = _clean_rel(path)
    if not rel:
        raise HTTPException(404, "File not found.")
    conn = HUB.get(t.dev.device_id)
    st = await conn.request("fs.stat", t.args(path=rel))
    size = int((st or {}).get("size") or 0)
    if (st or {}).get("dir"):
        raise HTTPException(400, "That is a folder.")
    if size > MAX_FILE:
        raise HTTPException(413, "Files over 100 MB can't go through the dashboard. Use PairDrop or the NAS.")
    name = posixpath.basename(rel)
    ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
    show = inline == "1" and (ctype.startswith(("image/", "text/", "video/", "audio/")) or ctype == "application/pdf")
    await asyncio.to_thread(_audit_file, p, req, t, "download", {"path": rel, "size": size, "inline": show})

    async def body():
        off = 0
        while off < size:
            d = await conn.request("fs.read", t.args(path=rel, offset=off, length=min(CHUNK, size - off)))
            b = base64.b64decode((d or {}).get("b64", ""))
            if not b:
                break
            off += len(b)
            yield b
    headers = {"Content-Disposition": ("inline" if show else "attachment") + "; filename*=UTF-8''" + urllib.parse.quote(name),
               "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Length": str(size),
               "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"}
    return StreamingResponse(body(), media_type=(ctype + ("; charset=utf-8" if ctype.startswith("text/") else "")) if show else "application/octet-stream",
                             headers=headers)


@router.post("/files/upload")
async def file_upload(place: str, req: Request, path: str = "", name: str = "", replace: str = "", p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place, True)
    folder, nm = _clean_rel(path), _clean_name(name)
    rel = (folder + "/" + nm).strip("/")
    n = int(req.headers.get("content-length") or 0) if (req.headers.get("content-length") or "0").isdigit() else 0
    if n > MAX_FILE:
        raise HTTPException(413, "Files over 100 MB can't go through the dashboard.")
    conn = HUB.get(t.dev.device_id)
    up = await conn.request("fs.write_begin", t.args(path=rel, replace=replace == "1", size=n))
    if (up or {}).get("exists"):
        return Response(json.dumps({"error": f"“{nm}” already exists.", "exists": True}), status_code=409, media_type="application/json")
    token, total, buf = (up or {}).get("token", ""), 0, b""
    try:
        async for chunk in req.stream():
            buf += chunk
            total += len(chunk)
            if total > MAX_FILE:
                raise HTTPException(413, "Too big")
            while len(buf) >= CHUNK:
                await conn.request("fs.write_chunk", {"token": token, "b64": base64.b64encode(buf[:CHUNK]).decode()})
                buf = buf[CHUNK:]
        if buf:
            await conn.request("fs.write_chunk", {"token": token, "b64": base64.b64encode(buf).decode()})
        await conn.request("fs.write_end", {"token": token, "commit": True})
    except BaseException:
        try:
            await conn.request("fs.write_end", {"token": token, "commit": False}, timeout=5)
        except Exception:
            pass
        raise
    await asyncio.to_thread(_audit_file, p, req, t, "upload", {"path": rel, "size": total})
    return {"ok": True}


class FsReq(BaseModel):
    place: str
    path: str = ""
    name: str = ""
    to: str = ""
    paths: list[str] = Field(default_factory=list, max_length=500)
    permanent: bool = False
    text: str | None = Field(None, max_length=2_000_000)


async def _simple(op: str, body: FsReq, req: Request, p):
    t = await asyncio.to_thread(_resolve, p, body.place, True)
    conn = HUB.get(t.dev.device_id)
    if op == "mkdir":
        args = t.args(path=_clean_rel(body.path), name=_clean_name(body.name))
    elif op == "rename":
        args = t.args(path=_clean_rel(body.path), name=_clean_name(body.name))
        if not args["path"]:
            raise HTTPException(400, "Pick something to rename.")
    elif op in ("move", "copy"):
        args = t.args(to=_clean_rel(body.to), paths=[_clean_rel(x) for x in body.paths if _clean_rel(x)])
    elif op == "delete":
        args = t.args(paths=[_clean_rel(x) for x in body.paths if _clean_rel(x)], permanent=body.permanent)
    elif op == "save":
        if body.text is None:
            raise HTTPException(400, "Nothing to save")
        args = t.args(path=_clean_rel(body.path), b64=base64.b64encode(body.text.encode("utf-8")).decode())
    else:
        raise HTTPException(404)
    data = await conn.request("fs." + op, args, timeout=60)
    detail = {k: v for k, v in args.items() if k in ("path", "name", "to", "paths", "permanent")}
    await asyncio.to_thread(_audit_file, p, req, t, op, detail)
    return {"ok": True, **({"trash": []} if op == "delete" else {}), **({"data": data} if isinstance(data, dict) else {})}


for _op in ("mkdir", "rename", "move", "copy", "delete", "save"):
    def _mk(op):
        async def ep(body: FsReq, req: Request, p: authz.Principal = Depends(current)):
            return await _simple(op, body, req, p)
        ep.__name__ = f"file_{op}"
        return ep
    router.add_api_route(f"/files/{_op}", _mk(_op), methods=["POST"])


@router.get("/files/search")
async def file_search(place: str, q: str, path: str = "", req: Request = None, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    if not (1 <= len(q) <= 80):
        raise HTTPException(400, "Type 1–80 characters")
    base = _clean_rel(path)
    data = await HUB.get(t.dev.device_id).request("fs.search", t.args(path=base, q=q), timeout=30)
    items = []
    for e in (data or {}).get("items", [])[:400]:
        full = str(e.get("path", "")).strip("/")
        rel = full[len(base):].lstrip("/") if base and full.lower().startswith(base.lower() + "/") else full
        d = bool(e.get("dir"))
        items.append({"name": str(e.get("name", "")), "rel": rel, "dir": d, "size": 0 if d else int(e.get("size") or 0),
                      "mtime": int(e.get("mtime") or 0), "type": "" if d else (mimetypes.guess_type(full)[0] or "")})
    if not t.as_user:
        await asyncio.to_thread(_audit_file, p, req, t, "search", {"path": base, "q": q})
    return {"items": items}


@router.get("/files/size")
async def file_size(place: str, path: str = "", req: Request = None, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    d = await HUB.get(t.dev.device_id).request("fs.size", t.args(paths=[_clean_rel(path)]), timeout=40)
    return {"bytes": int((d or {}).get("bytes") or 0), "files": int((d or {}).get("files") or 0),
            "folders": max(0, int((d or {}).get("dirs") or 0) - 1), "partial": bool((d or {}).get("partial"))}


async def _walk(conn, t: Target, rel: str, depth: int, acc: list, budget: list):
    """Files under one folder for a zip download: (relative path, size), at most 5000 files and MAX_FILE bytes."""
    if depth > 12:
        return
    data = await conn.request("fs.list", t.args(path=rel))
    for e in (data or {}).get("items", []):
        name = str(e.get("name", ""))
        if not name or name.startswith("."):
            continue
        sub = (rel + "/" + name).strip("/")
        if e.get("dir"):
            acc.append((sub, -1))
            await _walk(conn, t, sub, depth + 1, acc, budget)
        else:
            budget[0] += int(e.get("size") or 0)
            acc.append((sub, int(e.get("size") or 0)))
        if len(acc) > 5000 or budget[0] > MAX_FILE:
            raise HTTPException(413, "That is more than 100 MB or 5,000 files — too much to download as one zip from a PC.")


@router.get("/files/tar")
async def file_zip(place: str, names: str, path: str = "", req: Request = None, p: authz.Principal = Depends(current)):
    """Several items (or a folder) from a PC as one .zip. Built on the server from the agent's reads, never stored."""
    import tempfile
    import zipfile
    t = await asyncio.to_thread(_resolve, p, place)
    folder = _clean_rel(path)
    picked = [_clean_name(n) for n in names.split("\n") if n.strip()][:500]
    if not picked:
        raise HTTPException(400, "Nothing to download.")
    conn = HUB.get(t.dev.device_id)
    acc, budget = [], [0]
    for n in picked:
        rel = (folder + "/" + n).strip("/")
        st = await conn.request("fs.stat", t.args(path=rel))
        if (st or {}).get("dir"):
            acc.append((rel, -1))
            await _walk(conn, t, rel, 1, acc, budget)
        else:
            budget[0] += int((st or {}).get("size") or 0)
            acc.append((rel, int((st or {}).get("size") or 0)))
        if budget[0] > MAX_FILE:
            raise HTTPException(413, "That is more than 100 MB — too much to download as one zip from a PC.")
    tmp = tempfile.SpooledTemporaryFile(max_size=16 * 1024 * 1024)
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for rel, size in acc:
            arc = rel[len(folder):].lstrip("/") if folder else rel
            if size < 0:
                z.writestr(arc + "/", b"")
                continue
            with z.open(arc, "w", force_zip64=size > 2**31) as w:
                off = 0
                while off < size:
                    d = await conn.request("fs.read", t.args(path=rel, offset=off, length=min(CHUNK, size - off)))
                    b = base64.b64decode((d or {}).get("b64", ""))
                    if not b:
                        break
                    w.write(b)
                    off += len(b)
    tmp.seek(0)
    fname = (picked[0] if len(picked) == 1 else (posixpath.basename(folder) or t.root.title())) + ".zip"
    await asyncio.to_thread(_audit_file, p, req, t, "download", {"path": folder, "names": picked[:50], "zip": True, "size": budget[0]})

    def body():
        try:
            while True:
                b = tmp.read(1024 * 1024)
                if not b:
                    break
                yield b
        finally:
            tmp.close()
    return StreamingResponse(body(), media_type="application/zip", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + urllib.parse.quote(fname), "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"})


@router.get("/files/archive/list")
async def file_zip_list(place: str, path: str, req: Request = None, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    rel = _clean_rel(path)
    if not rel.lower().endswith(".zip"):
        raise HTTPException(400, "Only .zip files open like folders on a PC. Copy other archives to the NAS first.")
    d = await HUB.get(t.dev.device_id).request("fs.zip_list", t.args(path=rel), timeout=60)
    ents = []
    for e in (d or {}).get("entries", [])[:5000]:
        pth = str(e.get("path", ""))
        if not pth:
            continue
        isdir = bool(e.get("dir"))
        ents.append({"path": pth, "dir": isdir, "size": 0 if isdir else int(e.get("size") or 0), "mtime": int(e.get("mtime") or 0),
                     "type": "" if isdir else (mimetypes.guess_type(pth)[0] or "")})
    return {"entries": ents, "truncated": bool((d or {}).get("truncated"))}


@router.get("/files/archive/get")
async def file_zip_get(place: str, path: str, entry: str, req: Request, inline: str = "", p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, place)
    rel = _clean_rel(path)
    entry = (entry or "").strip("/")
    if not rel.lower().endswith(".zip") or not entry or "\x00" in entry or len(entry) > 600:
        raise HTTPException(404, "Not found.")
    conn = HUB.get(t.dev.device_id)
    first = await conn.request("fs.zip_read", t.args(path=rel, entry=entry, offset=0, length=CHUNK), timeout=60)
    size = int((first or {}).get("size") or 0)
    name = posixpath.basename(entry)
    ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
    show = inline == "1" and (ctype.startswith(("image/", "text/", "video/", "audio/")) or ctype == "application/pdf")
    await asyncio.to_thread(_audit_file, p, req, t, "download", {"path": rel, "entry": entry, "size": size, "inline": show})

    async def body():
        b = base64.b64decode((first or {}).get("b64", ""))
        off = len(b)
        if b:
            yield b
        while off < size:
            d = await conn.request("fs.zip_read", t.args(path=rel, entry=entry, offset=off, length=min(CHUNK, size - off)), timeout=60)
            b = base64.b64decode((d or {}).get("b64", ""))
            if not b:
                break
            off += len(b)
            yield b
    return StreamingResponse(body(), media_type=(ctype + ("; charset=utf-8" if ctype.startswith("text/") else "")) if show else "application/octet-stream",
                             headers={"Content-Disposition": ("inline" if show else "attachment") + "; filename*=UTF-8''" + urllib.parse.quote(name),
                                      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Length": str(size),
                                      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"})


class RenameItem(BaseModel):
    path: str
    name: str


class BulkReq(BaseModel):
    place: str
    items: list[RenameItem] = Field(default_factory=list, max_length=2000)


@router.post("/files/bulkrename")
async def file_bulkrename(body: BulkReq, req: Request, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, body.place, True)
    pairs = []
    for it in body.items:
        src = _clean_rel(it.path)
        if not src:
            raise HTTPException(400, "Pick something to rename.")
        pairs.append((src, posixpath.join(posixpath.dirname(src), _clean_name(it.name)).strip("/")))
    pairs = [(a, b) for a, b in pairs if a != b]
    dst = [b.lower() for _, b in pairs]
    if len(set(dst)) != len(dst):
        raise HTTPException(400, "Two items would get the same name.")
    srcs = {a.lower() for a, _ in pairs}
    if any(b.lower() in srcs for _, b in pairs):
        raise HTTPException(400, "Swapping names isn't possible on a PC in one step. Rename in two goes.")
    conn = HUB.get(t.dev.device_id)
    done = 0
    for a, b in pairs:
        await conn.request("fs.rename", t.args(path=a, name=posixpath.basename(b)), timeout=30)
        done += 1
    await asyncio.to_thread(_audit_file, p, req, t, "bulkrename", {"count": done, "paths": [a for a, _ in pairs][:50]})
    return {"ok": True}


class ZipReq(BaseModel):
    place: str
    path: str = ""
    names: list[str] = Field(default_factory=list, max_length=500)
    name: str = ""
    format: str = "zip"
    to: str | None = None
    entries: list[str] = Field(default_factory=list, max_length=2000)


@router.post("/files/compress")
async def file_compress(body: ZipReq, req: Request, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, body.place, True)
    if body.format not in ("zip", ""):
        raise HTTPException(400, "A PC can only make .zip files.")
    names = [_clean_name(n) for n in body.names]
    if not names:
        raise HTTPException(400, "Nothing to compress.")
    d = await HUB.get(t.dev.device_id).request("fs.compress", t.args(path=_clean_rel(body.path), names=names,
                                                                     name=_clean_name(body.name) if body.name else ""), timeout=600)
    await asyncio.to_thread(_audit_file, p, req, t, "compress", {"path": _clean_rel(body.path), "names": names[:50], "out": (d or {}).get("name")})
    return {"ok": True, "name": (d or {}).get("name", "")}


@router.post("/files/extract")
async def file_extract(body: ZipReq, req: Request, p: authz.Principal = Depends(current)):
    t = await asyncio.to_thread(_resolve, p, body.place, True)
    rel = _clean_rel(body.path)
    if not rel.lower().endswith(".zip"):
        raise HTTPException(400, "Only .zip files can be unpacked on a PC. Copy other archives to the NAS first.")
    if body.entries:
        raise HTTPException(400, "On a PC the whole zip is unpacked. Open it and copy single files out instead.")
    d = await HUB.get(t.dev.device_id).request("fs.extract", t.args(path=rel), timeout=600)
    await asyncio.to_thread(_audit_file, p, req, t, "extract", {"path": rel, "folder": (d or {}).get("folder")})
    return {"ok": True, "folder": (d or {}).get("folder", "")}


@router.get("/files/{other}")
def file_unsupported(other: str, p: authz.Principal = Depends(current)):
    raise HTTPException(400, "That isn't available for folders on a PC yet. Copy the files to the NAS first.")
