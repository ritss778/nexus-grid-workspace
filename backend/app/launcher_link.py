"""Live link between NEXUS-GRID phones and the dashboard (our own, no MQTT / extra ports: one WebSocket over HTTPS, works through Cloudflare).

Phone side:  WS /api/launcher/v2/link            — header X-Device-Token + X-Device-Id. Stays open; pings every 25 s (Cloudflare drops idle
                                                   sockets after 100 s). Server → phone commands are JSON text; phone → server screen frames
                                                   are binary (1 byte channel + JPEG).
Admin side:  WS /api/launcher/screen/{device}    — signed-in IT admin (session cookie, same-origin only). Opening it asks the phone to start
                                                   a screen share; the phone shows Android's own "start recording/casting" prompt and a
                                                   permanent "IT is viewing your screen" notification. Taps/keys are sent only if the phone
                                                   has the NEXUS-GRID remote-control service switched on.
Commands:    POST /api/launcher/devices/{id}/command {op: sync|ring|lock|locate|reboot|message} for the devices page.
Every session start/stop and command is written to the audit log.
"""
import asyncio, hashlib, hmac, json, logging, secrets, time

from nexus_settings import S
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from . import authz
from .auth import _resolve_session, audit, current
from .db import session_scope

log = logging.getLogger("nexus.link")
router = APIRouter(prefix="/api/launcher")
FRAME = 1


class Hub:
    def __init__(self):
        self.devices: dict[str, WebSocket] = {}
        self.info: dict[str, dict] = {}
        self.viewers: dict[str, set[WebSocket]] = {}
        self.pending: dict[str, asyncio.Future] = {}


HUB = Hub()


def _check_device(device_id: str, token: str) -> dict | None:
    from . import launcher as L
    with session_scope() as db:
        cur = L._get(db)["devices"].get(device_id)
        if not cur or not cur.get("token_hash") or not token:
            return None
        if not hmac.compare_digest(hashlib.sha256(token.encode()).hexdigest(), cur["token_hash"]):
            return None
        return {"label": cur.get("label") or device_id}


def _audit(actor: str, action: str, target: str, detail: dict | None = None):
    try:
        with session_scope() as db:
            audit(db, actor, action, target, detail or {})
    except Exception:
        log.exception("audit")


WANTED: dict[str, float] = {}       # device -> until when IT is waiting for it (told to the phone at its next sync)


def want(device_id: str, secs: int = 90):
    WANTED[device_id] = time.time() + secs


def wanted(device_id: str) -> bool:
    return WANTED.get(device_id, 0) > time.time()


async def send(device_id: str, msg: dict, wait: float = 20) -> bool:
    ws = HUB.devices.get(device_id)
    if not ws and wait:                  # phone asleep: ask it (via its next sync) to reconnect, and wait a little
        want(device_id)
        end = time.time() + wait
        while not ws and time.time() < end:
            await asyncio.sleep(0.5)
            ws = HUB.devices.get(device_id)
    if not ws:
        return False
    try:
        await ws.send_text(json.dumps(msg))
        return True
    except Exception:
        return False


async def _to_viewers(device_id: str, text: str | None = None, data: bytes | None = None):
    for v in list(HUB.viewers.get(device_id, ())):
        try:
            if data is not None:
                await v.send_bytes(data)
            else:
                await v.send_text(text)
        except Exception:
            HUB.viewers.get(device_id, set()).discard(v)


@router.websocket("/v2/link")
async def device_link(ws: WebSocket):
    did, tok = ws.headers.get("x-device-id", ""), ws.headers.get("x-device-token", "")
    info = await asyncio.to_thread(_check_device, did, tok)
    if not info:
        await ws.close(code=4401)
        return
    await ws.accept()
    old = HUB.devices.get(did)
    HUB.devices[did], HUB.info[did] = ws, {**info, "since": int(time.time())}
    if old:
        try:
            await old.close(code=4000)
        except Exception:
            pass
    try:
        if HUB.viewers.get(did):                          # an admin was already waiting (phone reconnected): restart the share
            await ws.send_text(json.dumps({"op": "screen.start"}))
        while True:
            m = await ws.receive()
            if m.get("type") == "websocket.disconnect":
                break
            if m.get("bytes"):
                b = m["bytes"]
                if b[:1] == bytes([FRAME]) and len(b) < 2_000_000:
                    await _to_viewers(did, data=b[1:])
            elif m.get("text"):
                try:
                    o = json.loads(m["text"])
                except ValueError:
                    continue
                op = o.get("op")
                if op == "ping":
                    await ws.send_text('{"op":"pong"}')
                elif op in ("screen.state", "screen.info", "control.state"):
                    await _to_viewers(did, text=json.dumps(o))
                elif op == "reply" and o.get("id") in HUB.pending:
                    f = HUB.pending.pop(o["id"])
                    if not f.done():
                        f.set_result(o)
    except WebSocketDisconnect:
        pass
    except Exception:
        log.exception("device link %s", did)
    finally:
        if HUB.devices.get(did) is ws:
            HUB.devices.pop(did, None)
            await _to_viewers(did, text=json.dumps({"op": "screen.state", "state": "offline"}))


def _ws_admin(ws: WebSocket) -> authz.Principal | None:
    if ws.headers.get("origin", "") not in {S.public_url, "http://127.0.0.1:8200"}:
        return None
    with session_scope() as db:
        try:
            _, p = _resolve_session(ws, db)          # cookie only, same as every page
        except HTTPException:
            return None
        if not (p.superadmin or p.role in ("admin", "siteadmin")) or not _theirs(db, p, ws.path_params.get("device_id")):
            return None
        return p


def _theirs(db, p, device_id) -> bool:
    from . import launcher as L
    return L.mine(p, L._get(db)["devices"].get(device_id))


def _may_reach(p, device_id) -> bool:
    with session_scope() as db:
        return _theirs(db, p, device_id)


@router.websocket("/screen/{device_id}")
async def screen(ws: WebSocket, device_id: str, control: int = 0):
    p = await asyncio.to_thread(_ws_admin, ws)
    if not p:
        await ws.close(code=4403)
        return
    await ws.accept()
    viewers = HUB.viewers.setdefault(device_id, set())
    viewers.add(ws)
    await asyncio.to_thread(_audit, p.username, "launcher.screen.start", device_id, {"control": bool(control)})
    if device_id not in HUB.devices:
        await ws.send_text(json.dumps({"op": "screen.state", "state": "waking"}))
    want(device_id, 900)                  # keep the phone connected while someone watches
    online = await send(device_id, {"op": "screen.start", "by": p.name or p.username, "control": bool(control)}, wait=40)
    await ws.send_text(json.dumps({"op": "screen.state", "state": "asking" if online else "offline"}))
    try:
        while True:
            m = await ws.receive()
            if m.get("type") == "websocket.disconnect":
                break
            if not m.get("text"):
                continue
            try:
                o = json.loads(m["text"])
            except ValueError:
                continue
            op = o.get("op")
            if op in ("tap", "swipe", "key", "text") and control:
                o["op"] = "input." + op
                o["text"] = str(o.get("text", ""))[:500]
                await send(device_id, o, wait=0)
            elif op == "quality":
                await send(device_id, {"op": "screen.quality", "max": int(o.get("max", 720)), "fps": int(o.get("fps", 5))}, wait=0)
            elif op == "retry":
                ok = await send(device_id, {"op": "screen.start", "by": p.name or p.username, "control": bool(control)})
                await ws.send_text(json.dumps({"op": "screen.state", "state": "asking" if ok else "offline"}))
    except WebSocketDisconnect:
        pass
    finally:
        viewers.discard(ws)
        if not viewers:
            HUB.viewers.pop(device_id, None)
            await send(device_id, {"op": "screen.stop"})
        await asyncio.to_thread(_audit, p.username, "launcher.screen.stop", device_id, {})


# ------------------------------------------------------------------------------------------------ one-shot commands
class Cmd(BaseModel):
    op: str = Field(..., pattern="^(sync|ring|ring_stop|lock|locate|reboot|message)$")
    text: str = Field("", max_length=300)


@router.post("/devices/{device_id}/command")
async def command(device_id: str, c: Cmd, p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in ("admin", "siteadmin")):
        raise HTTPException(403, "Device commands are for IT admins.")
    if c.op == "reboot" and not p.superadmin:
        raise HTTPException(403, "Only the superadmin can restart devices remotely.")
    if not await asyncio.to_thread(_may_reach, p, device_id):
        raise HTTPException(404, "Device not found")
    rid = secrets.token_hex(6)
    fut = asyncio.get_running_loop().create_future()
    HUB.pending[rid] = fut
    await asyncio.to_thread(_audit, p.username, f"launcher.command.{c.op}", device_id, {"text": c.text[:80]} if c.text else {})
    if not await send(device_id, {"op": "cmd." + c.op, "id": rid, "text": c.text, "by": p.name or p.username}):
        HUB.pending.pop(rid, None)
        raise HTTPException(409, "The device is not connected right now. It will pick up policy changes at its next sync.")
    try:
        r = await asyncio.wait_for(fut, 12)
        return {"ok": bool(r.get("ok", True)), "message": str(r.get("message", ""))[:300]}
    except asyncio.TimeoutError:
        return {"ok": True, "message": "Sent; the device has not answered yet."}
    finally:
        HUB.pending.pop(rid, None)


@router.get("/link/online")
def online(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role in ("admin", "siteadmin", "viewer")):
        raise HTTPException(403, "Launcher management is for IT admins.")
    with session_scope() as db:
        from . import launcher as L
        ok = L.visible(p, L._get(db)["devices"])
    return {"online": {k: v.get("since") for k, v in HUB.info.items() if k in HUB.devices and k in ok}}
