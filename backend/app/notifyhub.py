"""Notifications on every device: one hub for calls, meetings, chat messages, personal notices and estate alerts.

Where they go
  * browsers (Chrome, Edge, Firefox, Brave, Safari; also with the page closed): web push. The text is encrypted here for that one browser
    (RFC 8291), the browser maker's delivery service only carries it and cannot read it.
  * the KILO-Workspace app on Android: a WebSocket the app keeps open (/api/launcher/v2/notify), with a token of its own that can do nothing else than
    receive notifications and decline a call.
  * KILO-Shell on Windows, signed in as the person: GET /api/notify/wait (long poll).
  * calls also go to the ntfy app of people who set that up (push.py keeps sending notices and alerts there).

Who gets what: a call or message goes only to the members of that chat, which are already kept apart by division (chatapp.py, Synapse);
notices are personal; alerts go only to people who may see the bell. Each person's own settings (quiet hours, how serious) apply."""
import asyncio
import base64
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, Integer, String, Text, delete, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S

from . import authz, chat, push, teams
from .auth import audit, client_ip, current
from .crypt import EncText
from .db import Base, SessionLocal, get_db, session_scope
from .models import Notice, Setting, User, UserPrefs, now

log = logging.getLogger("nexus.notify")
router = APIRouter(prefix="/api")
TZ = teams.tz()
RING_S = 50                                                       # an unanswered call stops ringing after this
_out = ThreadPoolExecutor(8, thread_name_prefix="notify")
_http = httpx.Client(timeout=10, follow_redirects=False)


class NotifyDevice(Base):
    """A place that receives this person's notifications: a browser (web push) or a phone with the KILO-Workspace app."""
    __tablename__ = "notify_devices"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    kind: Mapped[str] = mapped_column(String(12))                      # web · android
    key: Mapped[str] = mapped_column(String(64), unique=True)          # sha256 of the push address or of the phone's token
    name: Mapped[str] = mapped_column(String(120), default="")
    address: Mapped[str] = mapped_column(EncText, default="")          # web: {"endpoint", "p256dh", "auth"}
    fails: Mapped[int] = mapped_column(Integer, default=0)
    created: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NotifyKey(Base):
    __tablename__ = "notify_keys"
    id: Mapped[int] = mapped_column(primary_key=True)
    private: Mapped[str] = mapped_column(EncText)


# ------------------------------------------------------------------ web push (RFC 8291 / 8188 / 8292), without a new dependency
def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _d64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


_vapid, _vapid_l = {"key": None}, threading.Lock()


def vapid():
    with _vapid_l:                                                 # eight senders start at once: only one may make the key
        if _vapid["key"] is None:
            with session_scope() as db:
                k = db.get(NotifyKey, 1)
                if not k:
                    pem = ec.generate_private_key(ec.SECP256R1()).private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
                    k = NotifyKey(id=1, private=pem)
                    db.add(k)
                _vapid["key"] = serialization.load_pem_private_key(k.private.encode(), None)
    return _vapid["key"]


def _pub(k) -> bytes:
    return k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def _hk(salt, ikm, info, n):
    return HKDF(algorithm=hashes.SHA256(), length=n, salt=salt, info=info).derive(ikm)


def encrypt(p256dh: str, auth: str, text: bytes) -> bytes:
    """One aes128gcm record only that browser can open."""
    theirs = _d64(p256dh)
    mine, salt = ec.generate_private_key(ec.SECP256R1()), os.urandom(16)
    me = _pub(mine)
    shared = mine.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))
    ikm = _hk(_d64(auth), shared, b"WebPush: info\0" + theirs + me, 32)
    cek, nonce = _hk(salt, ikm, b"Content-Encoding: aes128gcm\0", 16), _hk(salt, ikm, b"Content-Encoding: nonce\0", 12)
    return salt + (4096).to_bytes(4, "big") + bytes([len(me)]) + me + AESGCM(cek).encrypt(nonce, text + b"\x02", None)


def _jwt(origin: str) -> str:
    head = _b64(json.dumps({"typ": "JWT", "alg": "ES256"}).encode())
    body = _b64(json.dumps({"aud": origin, "exp": int(time.time()) + 12 * 3600, "sub": S.home_url or "https://home.example.com"}).encode())
    r, s = decode_dss_signature(vapid().sign(f"{head}.{body}".encode(), ec.ECDSA(hashes.SHA256())))
    return f"{head}.{body}." + _b64(r.to_bytes(32, "big") + s.to_bytes(32, "big"))


# the delivery services of the browser makers; any other address is refused, so nobody can make the server call an address of their choice
PUSH_HOSTS = re.compile(r"^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$")


def _host_ok(url: str) -> bool:
    u = urlsplit(url)
    return u.scheme == "https" and u.port in (None, 443) and not u.username and bool(PUSH_HOSTS.match(u.hostname or ""))


def _web(did: int, address: str, ev: dict):
    """In the pool: one browser. A browser that is gone (404/410) is forgotten, so is one that failed 20 times in a row."""
    a = json.loads(address)
    call = ev["kind"].startswith("call")
    code = 0
    try:
        o = urlsplit(a["endpoint"])
        r = _http.post(a["endpoint"], content=encrypt(a["p256dh"], a["auth"], json.dumps(ev).encode()[:3500]),
                       headers={"Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": str(RING_S if call else 86400), "Urgency": "high" if call or ev.get("sev") == "critical" else "normal",
                                "Authorization": f"vapid t={_jwt(f'{o.scheme}://{o.netloc}')}, k={_b64(_pub(vapid()))}"})
        code = r.status_code
    except httpx.HTTPError as e:
        log.info("web push: %s", type(e).__name__)
    with session_scope() as db:
        d = db.get(NotifyDevice, did)
        if not d:
            return
        if code in (404, 410) or (not 200 <= code < 300 and d.fails >= 20):
            db.delete(d)
        elif 200 <= code < 300:
            d.fails, d.seen = 0, now()
        else:
            d.fails += 1
            log.warning("web push for %s: HTTP %s", d.username, code)


# ------------------------------------------------------------------ the hub
class Hub:
    """Live listeners in this process (there is one worker). Everything on the event loop; other threads go through publish()."""
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.n = int(time.time() * 1000)
        self.lock = threading.Lock()
        self.last: dict[str, deque] = defaultdict(lambda: deque(maxlen=40))
        self.wake: dict[str, set[asyncio.Event]] = defaultdict(set)
        self.phones: dict[str, set[WebSocket]] = defaultdict(set)

    def put(self, users, ev):
        with self.lock:
            self.n += 1
            ev = {**ev, "id": self.n, "at": int(time.time() * 1000)}
            for u in users:
                self.last[u].append(ev)
        if self.loop:
            self.loop.call_soon_threadsafe(self._tell, list(users), ev)
        return ev

    def _tell(self, users, ev):
        for u in users:
            for w in list(self.wake.get(u, ())):
                w.set()
            for ws in list(self.phones.get(u, ())):
                asyncio.ensure_future(self._send(u, ws, ev))

    async def _send(self, u, ws, ev):
        try:
            await asyncio.wait_for(ws.send_text(json.dumps(ev)), 10)
        except Exception:                                       # the phone reconnects by itself and asks for what it missed
            self.phones[u].discard(ws)

    def since(self, u, n):
        with self.lock:
            return [e for e in self.last.get(u, ()) if e["id"] > n]


HUB = Hub()


def prefs_of(data: dict | None) -> dict:
    d = data or {}
    return {**push.DEFAULTS, **(d.get("push") or {}), **(d.get("notify") or {})}


def publish(users, ev: dict, ntfy=False):
    """Send one event to these people, on all their devices. Safe from any thread; never raises (a notification must not break the action)."""
    try:
        users = sorted({u.lower() for u in users if u})
        if not users:
            return
        call = ev["kind"].startswith("call")
        with SessionLocal() as db:
            rows = db.execute(select(User.username, UserPrefs.data).join(UserPrefs, UserPrefs.user_id == User.id, isouter=True)
                              .where(func.lower(User.username).in_(users), User.enabled.is_(True))).all()
            pr = {u.lower(): prefs_of(d) for u, d in rows}
            to = [u for u, x in pr.items() if x.get("enabled", True) and (call or not push._quiet(x) or (x.get("crit_through", True) and ev.get("sev") == "critical"))]
            ev = HUB.put(to, ev)
            webs = db.execute(select(NotifyDevice.id, NotifyDevice.address).where(NotifyDevice.username.in_(to), NotifyDevice.kind == "web")).all() if to else []
        for did, address in webs:
            _out.submit(_web, did, address, ev)
        if ntfy:
            for u in to:
                if pr[u].get("topic"):
                    _out.submit(_ntfy, pr[u]["topic"], ev)
    except Exception:
        log.exception("publish %s", ev.get("kind"))


def _ntfy(topic, ev):
    try:
        push._send(topic, ev["title"], ev.get("body") or "", "critical", ["telephone_receiver"], ev.get("link") or "/")
    except Exception as e:
        log.info("ntfy: %s", type(e).__name__)


# ------------------------------------------------------------------ what other modules report
_muted: dict = {}


async def _awake(users, rid, calls=False):
    """Members of a chat who want to hear from it: not in Do Not Disturb, chat not muted or archived. Kept for 60 s."""
    from . import chat, chatapp as C
    t = time.time()

    async def one(u):
        hit = _muted.get((u, rid))
        if hit and t - hit[0] < 60:
            return hit[1]
        ok = True
        try:
            uid = C._q(chat.mxid(u))
            tags = await C.mx(u, "GET", f"/_matrix/client/v3/user/{uid}/rooms/{C._q(rid)}/tags")
            ok = not ({"u.muted", "u.archived"} & set((tags or {}).get("tags") or {}))
            r = await C.mx(u, "GET", f"/_matrix/client/v3/presence/{uid}/status", raw=True)
            if r.status_code == 200 and str(r.json().get("status_msg") or "").startswith("dnd|"):
                ok = False
        except Exception:
            pass
        _muted[(u, rid)] = (t, ok)
        return ok
    if len(_muted) > 5000:
        _muted.clear()
    got = await asyncio.gather(*(one(u) for u in users))
    return [u for u, ok in zip(users, got) if ok]


_calls: dict = {}                                               # call_id -> {room, media, users}: only these people may decline it by token


async def rang(rid, cid, me, name, media, members, title=""):
    """Somebody calls: it rings on every device of the others. title: the group's name, empty for a call between two."""
    others = [u for u in members if u != me and u != chat.BOT_LOCAL and not u.startswith("livekit")]
    for k in [k for k, v in _calls.items() if time.time() - v["t"] > 300]:
        _calls.pop(k, None)
    users = (await _awake(others, rid)) if len(others) <= 100 else []
    _calls[cid] = {"room": rid, "media": media, "users": set(users), "t": time.time()}
    from urllib.parse import quote
    if title:
        text = f"{name} is starting a {'video ' if media == 'video' else ''}meeting in {title}"
    else:
        text = f"{name} wants to share a screen with you" if media == "screen" else f"{name} is {'video ' if media == 'video' else ''}calling you"
    ev = {"kind": "call", "title": text, "say": text, "body": f"{'Video call' if media == 'video' else 'Screen share' if media == 'screen' else 'Voice call'} in NEXUS-GRID Chat. Tap to answer.",
          "name": name, "from": me, "group": title, "room": rid, "call_id": cid, "media": media, "tag": f"call-{cid}", "link": f"/chat?room={quote(rid)}&answer={cid}&media={media}"}
    await asyncio.to_thread(publish, users, ev, True)


async def stopped(cid, only=None):
    """The call was ended, declined or picked up: stop ringing. only: just this person's devices."""
    c = _calls.get(cid)
    users = [only] if only else sorted(c["users"]) if c else []
    if users:
        await asyncio.to_thread(publish, users, {"kind": "call_end", "call_id": cid, "tag": f"call-{cid}", "title": ""})


async def message(rid, me, name, text, members, title=""):
    others = [u for u in members if u != me and u != chat.BOT_LOCAL and not u.startswith("livekit")]
    if 0 < len(others) <= 60:                                     # company-wide rooms use announcements; a chat line there is not worth 200 pop-ups
        from urllib.parse import quote
        users = await _awake(others, rid)
        await asyncio.to_thread(publish, users, {"kind": "message", "title": f"{name} · {title}" if title else name, "body": " ".join(str(text).split())[:180], "name": name, "room": rid,
                                                 "tag": "chat-" + hashlib.sha256(rid.encode()).hexdigest()[:16], "link": f"/chat?room={quote(rid)}"})


def alerts(fresh, cats):
    """New estate alerts, from push.tick(): to the devices of everybody who may see the bell."""
    with SessionLocal() as db:
        have = {u for u in db.scalars(select(NotifyDevice.username).distinct())}
        rows = db.execute(select(User, UserPrefs.data).join(UserPrefs, UserPrefs.user_id == User.id, isouter=True)
                          .where(func.lower(User.username).in_(have | set(list(HUB.wake))), User.enabled.is_(True))).unique().all()
        who = [(u.username.lower(), prefs_of(d)) for u, d in rows if authz.can(authz.principal(db, u), "feature:alerts")]
    for a in fresh[:12]:
        users = [u for u, x in who if push._wants(x, a)]
        publish(users, {"kind": "alert", "sev": a.get("sev"), "title": a["title"], "body": (a.get("detail") or "")[:300], "cat": a.get("cat") or "", "key": a["key"], "rule": a.get("rule") or "", "tag": "alert-" + str(a["key"])[:80], "link": a.get("link") or "/alerts"})


# ------------------------------------------------------------------ the loop: personal notices and "your meeting starts soon"
def _soon(db):
    """Ten minutes before a meeting: tell the organiser and the people invited, once."""
    from . import meetings, personal
    t = datetime.now(timezone.utc)
    for m in db.scalars(select(meetings.Meeting).where(meetings.Meeting.starts > t, meetings.Meeting.starts <= t + timedelta(minutes=10))):
        key = f"meeting-soon:{m.id}:{int(m.starts.timestamp())}"
        if db.get(Setting, key):
            continue
        db.add(Setting(key=key, value={"at": int(time.time())}))
        mins = max(1, round((m.starts - t).total_seconds() / 60))
        personal.notify(db, {m.organiser, *(m.attendees or [])}, "meeting.soon", f"{m.title} starts in {mins} minute{'s' if mins != 1 else ''}",
                        f"{m.starts.astimezone(TZ):%H:%M}" + (f" · {m.location}" if m.location else ""), f"/meetings?m={m.id}")
    db.commit()


def loop():
    time.sleep(15)
    top, tick = None, 0
    while True:
        try:
            with SessionLocal() as db:
                rows = []
                if top is None:
                    top = db.scalar(select(func.max(Notice.id))) or 0
                else:
                    rows = [(n.username, n.kind, n.title, n.body, n.link, n.id) for n in db.scalars(select(Notice).where(Notice.id > top).order_by(Notice.id).limit(500))]
                    top = max([top, *(r[-1] for r in rows)])       # only as far as was read: more than 500 follow in the next round
                if tick % 10 == 0:
                    _soon(db)
                if tick % 28800 == 0:
                    db.execute(delete(Setting).where(Setting.key.like("meeting-soon:%"), Setting.key.not_in(
                        [x.key for x in db.scalars(select(Setting).where(Setting.key.like("meeting-soon:%"))) if (x.value or {}).get("at", 0) > time.time() - 86400])))
                    db.execute(delete(NotifyDevice).where(func.coalesce(NotifyDevice.seen, NotifyDevice.created) < now() - timedelta(days=120)))
                    db.commit()
            same = defaultdict(list)                              # one announcement for 200 people is one event
            for u, *x, nid in rows:
                same[tuple(x)].append((u, nid))
            for (kind, title, body, link), us in same.items():
                ev = {"kind": "notice", "sub": kind, "title": title, "body": (body or "")[:300], "tag": f"notice-{us[0][1]}", "link": link or "/inbox"}
                if kind == "meeting.soon":
                    ev["say"] = "Your meeting: " + title
                with SessionLocal() as db:
                    on = {u.lower() for u, d in db.execute(select(User.username, UserPrefs.data).join(UserPrefs, UserPrefs.user_id == User.id, isouter=True)
                                                           .where(func.lower(User.username).in_([u for u, _ in us]))) if prefs_of(d).get("notices", True)}
                publish(on, ev)
        except Exception:
            log.exception("notify loop")
        tick += 1
        time.sleep(3)


# ------------------------------------------------------------------ settings and devices
def _view(db, p):
    row = db.scalar(select(UserPrefs).join(User, User.id == UserPrefs.user_id).where(func.lower(User.username) == p.username.lower()))
    s = prefs_of(row.data if row else None)
    rows = db.scalars(select(NotifyDevice).where(NotifyDevice.username == p.username.lower()).order_by(NotifyDevice.id.desc())).all()
    return {"key": _b64(_pub(vapid())), "can_alerts": authz.can(p, "feature:alerts"), "settings": {k: s[k] for k in push.DEFAULTS},
            "devices": [{"id": d.id, "kind": d.kind, "name": d.name, "created": d.created.isoformat(), "seen": d.seen.isoformat() if d.seen else None} for d in rows]}


@router.get("/notify")
def view(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    return _view(db, p)


class NotifySettings(BaseModel):
    enabled: bool = True
    alerts: bool = True
    notices: bool = True
    min: str = Field("warning", pattern="^(critical|warning|info)$")
    cats: list[str] = Field(default_factory=list, max_length=60)
    rules: list[str] = Field(default_factory=list, max_length=200)
    quiet: dict = Field(default_factory=lambda: dict(push.DEFAULTS["quiet"]))
    crit_through: bool = True


@router.put("/notify/settings")
def save(b: NotifySettings, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.username) == p.username.lower()))
    if not u:
        raise HTTPException(404, "No such account.")
    q = b.quiet
    if any(not re.match(r"^\d\d:\d\d$", str(q.get(k, "00:00"))) for k in ("from", "to")):
        raise HTTPException(400, "Enter the quiet hours as HH:MM.")
    row = db.get(UserPrefs, u.id) or UserPrefs(user_id=u.id, data={})
    row.data = {**(row.data or {}), "notify": {**b.model_dump(), "quiet": {"on": bool(q.get("on")), "from": q.get("from", "22:00"), "to": q.get("to", "07:00")}}}
    db.add(row)
    db.commit()
    return _view(db, p)


class WebIn(BaseModel):
    endpoint: str = Field(max_length=1000)
    p256dh: str = Field(pattern=r"^[A-Za-z0-9_-]{80,100}$")
    auth: str = Field(pattern=r"^[A-Za-z0-9_-]{16,32}$")
    name: str = Field("", max_length=120)


def _add(db, p, kind, key, name, address=""):
    me = p.username.lower()
    d = db.scalar(select(NotifyDevice).where(NotifyDevice.key == key))
    if d and d.username == me:
        d.name, d.address, d.fails = name, address, 0
        db.commit()
        return d
    if d:                                                           # somebody else signed in on this browser: it is theirs now
        db.delete(d)
        db.flush()
    old = db.scalars(select(NotifyDevice).where(NotifyDevice.username == me).order_by(NotifyDevice.id.desc())).all()
    for x in old[11:]:
        db.delete(x)
    d = NotifyDevice(username=me, kind=kind, key=key, name=name or ("Browser" if kind == "web" else "Android phone"), address=address)
    db.add(d)
    db.commit()
    return d


@router.post("/notify/web")
def add_web(b: WebIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _host_ok(b.endpoint):
        raise HTTPException(400, "This browser's push service is not known here.")
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _d64(b.p256dh))
    except ValueError:
        raise HTTPException(400, "Bad key.")
    d = _add(db, p, "web", hashlib.sha256(b.endpoint.encode()).hexdigest(), b.name, json.dumps({"endpoint": b.endpoint, "p256dh": b.p256dh, "auth": b.auth}))
    return {"id": d.id}


class PhoneIn(BaseModel):
    name: str = Field("", max_length=120)
    old: str = Field("", max_length=80)                             # the token this phone had for somebody else


@router.post("/notify/phone")
def add_phone(b: PhoneIn, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """The KILO-Workspace app after sign-in: a token that can only listen for this person's notifications."""
    if b.old:
        db.execute(delete(NotifyDevice).where(NotifyDevice.key == hashlib.sha256(b.old.encode()).hexdigest(), NotifyDevice.kind == "android"))
    tok = secrets.token_urlsafe(32)
    d = _add(db, p, "android", hashlib.sha256(tok.encode()).hexdigest(), b.name)
    audit(db, p.username, "notify.phone", d.name, {}, client_ip(req))
    db.commit()
    return {"id": d.id, "token": tok}


@router.delete("/notify/device/{did}")
def drop(did: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    d = db.get(NotifyDevice, did)
    if not d or d.username != p.username.lower():
        raise HTTPException(404, "Not found.")
    db.delete(d)
    db.commit()
    return {"ok": True}


_tests: dict[str, float] = {}


@router.post("/notify/test")
def test(call: bool = False, p: authz.Principal = Depends(current)):
    me = p.username.lower()
    if time.time() - _tests.get(me, 0) < 5:
        raise HTTPException(429, "Wait a few seconds before the next test.")
    _tests[me] = time.time()
    if call:
        cid = "test" + secrets.token_hex(6)
        publish([me], {"kind": "call", "test": True, "title": "KILO is calling you", "say": "KILO is calling you. This is only a test.", "body": "A test call. Nobody is on the line.", "name": "KILO", "from": "", "group": "",
                       "room": "", "call_id": cid, "media": "voice", "tag": f"call-{cid}", "link": "/push"})
        t = threading.Timer(12, publish, ([me], {"kind": "call_end", "call_id": cid, "tag": f"call-{cid}", "title": ""}))
        t.daemon = True
        t.start()
    else:
        publish([me], {"kind": "notice", "sub": "test", "title": "Notifications work", "body": "This is a test from the NEXUS-GRID dashboard.", "tag": "ga-test", "link": "/push"})
    return {"ok": True}


# ------------------------------------------------------------------ listeners
def _hello():
    if HUB.loop is None:
        HUB.loop = asyncio.get_running_loop()


@router.get("/notify/wait")
async def wait(since: int = Query(-1, ge=-1), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Long poll for signed-in clients (KILO-Shell). since=-1: only tells where to start, so old events are never shown again."""
    db.close()                                                     # do not keep a database connection for the 25 seconds
    _hello()
    u = p.username.lower()
    if since < 0:
        return {"next": HUB.n, "events": []}
    if since > HUB.n:                                              # the server was restarted
        since = HUB.n
    ev = asyncio.Event()
    HUB.wake[u].add(ev)
    try:
        got = HUB.since(u, since)
        if not got:
            try:
                await asyncio.wait_for(ev.wait(), 25)
            except asyncio.TimeoutError:
                pass
            got = HUB.since(u, since)
    finally:
        HUB.wake[u].discard(ev)
        if not HUB.wake[u]:
            HUB.wake.pop(u, None)
    return {"next": got[-1]["id"] if got else since, "events": got}


def _phone(token: str) -> str | None:
    """The person a phone's token belongs to, if the account is still enabled."""
    if not re.match(r"^[A-Za-z0-9_-]{40,60}$", token or ""):
        return None
    with session_scope() as db:
        d = db.scalar(select(NotifyDevice).where(NotifyDevice.key == hashlib.sha256(token.encode()).hexdigest(), NotifyDevice.kind == "android"))
        if not d or not db.scalar(select(User.id).where(func.lower(User.username) == d.username, User.enabled.is_(True))):
            return None
        d.seen = now()
        return d.username


@router.delete("/launcher/v2/notify")
def bye(req: Request, db: DB = Depends(get_db)):
    """Signed out on the phone: its token ends itself (the session may be gone already)."""
    db.execute(delete(NotifyDevice).where(NotifyDevice.key == hashlib.sha256(req.headers.get("x-notify-token", "").encode()).hexdigest(), NotifyDevice.kind == "android"))
    db.commit()
    return {"ok": True}


@router.websocket("/launcher/v2/notify")
async def phone(ws: WebSocket):
    """The KILO-Workspace app's own line. The phone says {"since": n} first and gets what it missed; {"decline": call_id} declines a call that rang here."""
    tok = ws.headers.get("x-notify-token", "")
    u = await asyncio.to_thread(_phone, tok)
    if not u:
        await ws.close(code=4401)
        return
    _hello()
    await ws.accept()
    if len(HUB.phones[u]) >= 12:
        HUB.phones[u].pop()
    HUB.phones[u].add(ws)
    seen = time.time()
    try:
        while True:
            try:
                o = json.loads(await asyncio.wait_for(ws.receive_text(), 60))
            except asyncio.TimeoutError:
                o = {}
            except ValueError:
                continue
            if time.time() - seen > 300:                             # a locked account or a removed phone stops here
                seen = time.time()
                if await asyncio.to_thread(_phone, tok) != u:
                    await ws.close(code=4401)
                    break
            if not isinstance(o, dict):
                continue
            if isinstance(o.get("since"), int):
                n = o["since"]
                old = [e for e in HUB.since(u, n) if time.time() * 1000 - e["at"] < (RING_S * 1000 if e["kind"] == "call" else 12 * 3600_000)] if 0 < n <= HUB.n else []
                gone = {e["call_id"] for e in old if e["kind"] == "call_end"}
                await ws.send_text(json.dumps({"kind": "hello", "id": HUB.n, "missed": [e for e in old if e.get("call_id") not in gone]}))
            c = _calls.get(str(o.get("decline") or ""))
            if c and u in c["users"]:
                await _decline(u, str(o["decline"]), c)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        HUB.phones[u].discard(ws)
        if not HUB.phones[u]:
            HUB.phones.pop(u, None)


async def _decline(u, cid, c):
    from . import chatapp as C
    try:
        await C.mx(u, "PUT", f"/_matrix/client/v3/rooms/{C._q(c['room'])}/send/nexus.call/{secrets.token_hex(8)}", json={"action": "decline", "call_id": cid, "kind": c["media"]})
    except Exception as e:
        log.info("decline: %s", type(e).__name__)
    await stopped(cid, only=u)
