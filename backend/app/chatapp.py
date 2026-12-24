"""The dashboard's own chat, calls, video, screen share and meetings (module "chat"; set-up in docs/CHAT.md).

Synapse stores rooms and messages; LiveKit carries voice, video and screen share. The dashboard talks to Synapse as
each person (a "NEXUS-WEB" device per person, its token kept encrypted in im_sessions), so the browser never holds a
Matrix token. Rooms made here are not end-to-end encrypted (company records, the bot, search). Teams are kept apart
here AND in Synapse (chat.py).

Calls: one LiveKit room per chat room ("g-" + sha256(room id)). Ringing and missed calls travel as "nexus.call"
events in the chat room, so every device of the person rings.
"""
import asyncio, base64, binascii, hashlib, hmac, json, logging, re, secrets, time, urllib.parse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String, Text, func, select
from sqlalchemy.orm import Mapped, mapped_column

from . import chat, config, notifyhub
from .auth import audit, current
from .crypt import dec_text, enc_text
from .db import Base, SessionLocal

log = logging.getLogger("nexus.im")
router = APIRouter(prefix="/api/im")
SERVER = chat.SERVER
LK_URL = chat._c("LIVEKIT_URL", "wss://chat.example.com/livekit/sfu").rstrip("/")            # browsers connect here
LK_API = chat._c("LIVEKIT_API", "http://127.0.0.1:7880").rstrip("/") + "/twirp/livekit.RoomService/"   # this server asks who is in a call
DEVICE = "NEXUS-WEB"
_ac = httpx.AsyncClient(timeout=httpx.Timeout(60, connect=5))
_tok: dict[str, str] = {}
_locks: dict[str, asyncio.Lock] = {}
ROOM_RE = re.compile(r"^![A-Za-z0-9._=\-/+]{5,120}(:" + re.escape(SERVER) + ")?$")   # room v12 ids have no server part
EV_RE = re.compile(r"^\$[A-Za-z0-9._=\-/+]{5,120}$")


class ImSession(Base):
    __tablename__ = "im_sessions"
    username: Mapped[str] = mapped_column(String(64), primary_key=True)
    token: Mapped[str] = mapped_column(Text)                       # encrypted (nexus-data.key)
    updated: Mapped[object] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


# ------------------------------------------------------------------ people (cached)
_ppl = {"t": 0.0, "v": {}, "x": {}}


def _people():
    if time.time() - _ppl["t"] > 120:
        from .models import User
        with SessionLocal() as db:
            ppl = chat.people(db)
            extra = {u.username.lower(): (u.title or "", (u.department.name if u.department else "")) for u in db.scalars(select(User).where(User.enabled.is_(True)))}
        _ppl.update(t=time.time(), v=ppl, x=extra)
    return _ppl["v"], _ppl["x"]


def _name(local):
    return _people()[0].get(local, (local, ""))[0]


def _may(a, b):
    ppl = _people()[0]
    da, db_ = ppl.get(a, (None, ""))[1], ppl.get(b, (None, ""))[1]
    return bool(da and db_) and ("all" in (da, db_) or da == db_)


def _me(p):
    if not chat.S.enabled("chat"):
        raise HTTPException(403, "Chat is not set up on this server.")
    me = p.username.lower()
    if me not in _people()[0]:
        raise HTTPException(403, "Chat is for staff accounts.")
    return me


# ------------------------------------------------------------------ Synapse as the person
def _load(u):
    with SessionLocal() as db:
        s = db.get(ImSession, u)
        return dec_text(s.token) if s else None


def _save(u, t):
    with SessionLocal() as db:
        s = db.get(ImSession, u)
        if s:
            s.token = enc_text(t)
        else:
            db.add(ImSession(username=u, token=enc_text(t)))
        db.commit()


async def _token(u, fresh=False):
    lk = _locks.setdefault(u, asyncio.Lock())
    async with lk:
        if not fresh:
            t = _tok.get(u) or await run_in_threadpool(_load, u)
            if t:
                _tok[u] = t
                return t
        await run_in_threadpool(chat._ensure_user, u, _name(u))
        for _ in range(3):
            r = await _ac.post(chat.HS + "/_matrix/client/v3/login", json={"type": "org.matrix.login.jwt", "token": chat._jwt(u),
                                                                           "device_id": DEVICE, "initial_device_display_name": "NEXUS-GRID dashboard"})
            if r.status_code == 429:
                await asyncio.sleep(min(r.json().get("retry_after_ms", 2000), 5000) / 1000)
                continue
            if r.status_code != 200:
                log.warning("im login %s: %s %s", u, r.status_code, r.text[:200])
                raise HTTPException(503, "Chat is not answering. Try again in a minute.")
            t = r.json()["access_token"]
            _tok[u] = t
            await run_in_threadpool(_save, u, t)
            return t
        raise HTTPException(503, "Chat is busy. Try again in a minute.")


async def mx(u, method, path, raw=False, **kw):
    more = kw.pop("headers", {})
    for attempt in (0, 1):
        t = await _token(u, fresh=attempt == 1)
        try:
            r = await _ac.request(method, chat.HS + path, headers={"Authorization": f"Bearer {t}", **more}, **kw)
        except httpx.TransportError:
            raise HTTPException(503, "Chat server is not answering. Trying again…")
        if r.status_code == 401 and attempt == 0:
            _tok.pop(u, None)
            continue
        break
    if raw:
        return r
    if r.status_code >= 400:
        try:
            j = r.json()
        except ValueError:
            j = {}
        if r.status_code == 403:
            raise HTTPException(403, "Chat did not allow that (people can only chat within their own division, or you are not in this chat).")
        if r.status_code == 404:
            raise HTTPException(404, "That chat was not found.")
        log.warning("im %s %s: %s %s", method, path[:80], r.status_code, str(j)[:200])
        raise HTTPException(502 if r.status_code >= 500 else 400, j.get("error") or "Chat refused the request.")
    return r.json() if r.content else {}


def _q(s):
    return urllib.parse.quote(s, safe="")


def _rid(rid):
    if not ROOM_RE.match(rid or ""):
        raise HTTPException(400, "Bad chat id.")
    return rid


# ------------------------------------------------------------------ events → plain JSON for the page
def _media(mxc, name=""):
    m = re.match(r"^mxc://([A-Za-z0-9.\-]+)/([A-Za-z0-9_\-]+)$", mxc or "")
    if not m:
        return ""
    return f"/api/im/media/{m.group(1)}/{m.group(2)}" + (f"?n={_q(name)}" if name else "")


def _ev(e):
    t, c, sender = e.get("type"), e.get("content") or {}, (e.get("sender") or "").split(":", 1)[0].lstrip("@")
    base = {"id": e.get("event_id"), "sender": sender, "name": _name(sender), "ts": e.get("origin_server_ts", 0)}
    if (e.get("unsigned") or {}).get("redacted_because") or (t == "m.room.message" and not c):
        return {**base, "kind": "msg", "msgtype": "deleted", "body": "This message was deleted."}
    if t == "m.room.message":
        if (c.get("m.relates_to") or {}).get("rel_type") == "m.replace":
            nc = c.get("m.new_content") or {}
            return {**base, "kind": "edit", "of": c["m.relates_to"].get("event_id"), "body": str(nc.get("body", ""))[:20000]}
        info = c.get("info") or {}
        out = {**base, "kind": "msg", "msgtype": c.get("msgtype", "m.text"), "body": str(c.get("body", ""))[:20000]}
        if c.get("nexus.forwarded"):
            out["fwd"] = str(c["nexus.forwarded"])[:80]
        if isinstance(c.get("nexus.poll"), dict):
            pl = c["nexus.poll"]
            out["poll"] = {"q": str(pl.get("q", ""))[:300], "options": [str(o)[:120] for o in (pl.get("options") or [])][:12], "multi": bool(pl.get("multi")),
                           "anon": bool(pl.get("anon"))}
        if c.get("format") == "org.matrix.custom.html" or c.get("nexus.md"):
            out["md"] = True
        rel = c.get("m.relates_to") or {}
        if rel.get("rel_type") == "m.thread" and rel.get("event_id"):
            out["thread"] = rel["event_id"]
        if c.get("url"):
            out.update(url=_media(c["url"], c.get("filename") or c.get("body") or ""), size=info.get("size"), mime=info.get("mimetype"),
                       w=info.get("w"), h=info.get("h"))
        rep = ((c.get("m.relates_to") or {}).get("m.in_reply_to") or {}).get("event_id")
        if rep:
            out["reply_to"] = rep
            out["body"] = re.sub(r"^(> .*\n)+\n", "", out["body"])
        return out
    if t == "m.reaction":
        r = c.get("m.relates_to") or {}
        if r.get("rel_type") == "m.annotation" and r.get("event_id"):
            return {**base, "kind": "react", "of": r["event_id"], "key": str(r.get("key", ""))[:32]}
        return None
    if t == "m.room.redaction":
        of = e.get("redacts") or c.get("redacts")
        return {**base, "kind": "redact", "of": of} if of else None
    if t == "nexus.call":
        return {**base, "kind": "call", "action": c.get("action"), "call_id": c.get("call_id"), "media": c.get("kind", "voice"),
                "missed": bool(c.get("missed"))}
    if t == "m.room.member":
        who = (e.get("state_key") or "").split(":", 1)[0].lstrip("@")
        m = c.get("membership")
        if m in ("join", "leave") and who != chat.BOT_LOCAL:
            prev = ((e.get("unsigned") or {}).get("prev_content") or {}).get("membership")
            if m == "join" and prev == "join":
                return None
            return {**base, "kind": "notice", "body": f"{_name(who)} {'joined' if m == 'join' else 'left'}"}
    if t == "m.room.create":
        return {**base, "kind": "notice", "body": f"{_name(sender)} created this chat"}
    return None


_DIRECT: dict[str, dict] = {}


def _room(rid, r, me, direct_rev):
    st = {}
    for e in (r.get("state", {}).get("events") or []) + (r.get("timeline", {}).get("events") or []):
        if e.get("state_key") is not None:
            st[(e["type"], e["state_key"])] = e.get("content") or {}
    summ = r.get("summary") or {}
    dm = direct_rev.get(rid)
    heroes = [h.split(":", 1)[0].lstrip("@") for h in summ.get("m.heroes") or []]
    name = (st.get(("m.room.name", "")) or {}).get("name")
    if not dm and not name and len(heroes) == 1 and summ.get("m.joined_member_count", 3) <= 2:
        dm = heroes[0]
    out = {"id": rid, "unread": (r.get("unread_notifications") or {}).get("notification_count", 0),
           "events": [x for x in (_ev(e) for e in r.get("timeline", {}).get("events") or []) if x],
           "limited": bool(r.get("timeline", {}).get("limited")), "prev": r.get("timeline", {}).get("prev_batch")}
    if name or dm or heroes:
        out["name"] = name or (_name(dm) if dm else ", ".join(_name(h) for h in heroes[:4]) or "Chat")
    if dm:
        out["dm"] = dm
    if "m.joined_member_count" in summ:
        out["members"] = summ["m.joined_member_count"]
    if (st.get(("m.room.encryption", "")) or None) is not None:
        out["encrypted"] = True
    topic = (st.get(("m.room.topic", "")) or {}).get("topic")
    if topic:
        out["topic"] = topic
    return out


_TYPES = ["m.room.message", "nexus.call", "m.room.member", "m.room.create", "m.room.name", "m.room.topic", "m.room.encryption", "m.reaction", "m.room.redaction"]
_FILTER = {"room": {"timeline": {"limit": 30, "types": _TYPES},
                    "state": {"lazy_load_members": True, "types": ["m.room.name", "m.room.topic", "m.room.encryption", "m.room.create"]},
                    "ephemeral": {"types": ["m.typing", "m.receipt"]}, "account_data": {"types": ["m.tag"]}},
           "presence": {"types": ["m.presence"]}, "account_data": {"types": ["m.direct"]}}
_FILTER_FIRST = json.loads(json.dumps(_FILTER))
_FILTER_FIRST["room"]["timeline"]["limit"] = 1


@router.get("/sync")
async def sync(since: str = Query("", max_length=200), p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    _sched_start()
    q = {"timeout": 25000 if since else 0, "filter": json.dumps(_FILTER if since else _FILTER_FIRST), "set_presence": "online"}
    if since:
        q["since"] = since
    else:
        _FILTER_FIRST["room"]["timeline"]["limit"] = 3          # last message + any reactions on it
    j = await mx(me, "GET", "/_matrix/client/v3/sync?" + urllib.parse.urlencode(q), timeout=40)
    for e in (j.get("account_data") or {}).get("events") or []:
        if e.get("type") == "m.direct":
            _DIRECT[me] = {rid: mxid.split(":", 1)[0].lstrip("@") for mxid, rids in (e.get("content") or {}).items() for rid in rids}
    if me not in _DIRECT:
        try:
            d = await mx(me, "GET", f"/_matrix/client/v3/user/{_q(chat.mxid(me))}/account_data/m.direct")
            _DIRECT[me] = {rid: mxid.split(":", 1)[0].lstrip("@") for mxid, rids in d.items() for rid in rids}
        except HTTPException:
            _DIRECT[me] = {}
    rooms = j.get("rooms") or {}
    for rid in (rooms.get("invite") or {}):                     # invites are accepted for you (Synapse already checked divisions)
        try:
            await mx(me, "POST", f"/_matrix/client/v3/rooms/{_q(rid)}/join", json={})
        except HTTPException:
            pass
    out = []
    for rid, r in (rooms.get("join") or {}).items():
        x = _room(rid, r, me, _DIRECT[me])
        typing = [u.split(":", 1)[0].lstrip("@") for e in (r.get("ephemeral", {}).get("events") or []) if e.get("type") == "m.typing"
                  for u in (e.get("content") or {}).get("user_ids", [])]
        if any(e.get("type") == "m.typing" for e in (r.get("ephemeral", {}).get("events") or [])):
            x["typing"] = [_name(u) for u in typing if u != me]
        reads = {}
        for e in (r.get("ephemeral", {}).get("events") or []):
            if e.get("type") == "m.receipt":
                for eid, kinds in (e.get("content") or {}).items():
                    for uid in (kinds.get("m.read") or {}):
                        u = uid.split(":", 1)[0].lstrip("@")
                        if u != me and u != chat.BOT_LOCAL:
                            reads[u] = eid
        if reads:
            x["reads"] = reads
        for e in (r.get("account_data", {}).get("events") or []):
            if e.get("type") == "m.tag":
                tags = (e.get("content") or {}).get("tags") or {}
                x["fav"] = "m.favourite" in tags
                x["muted"] = "u.muted" in tags
                x["archived"] = "u.archived" in tags
        out.append(x)
    left = list((rooms.get("leave") or {}).keys())
    pres = {}
    for e in (j.get("presence") or {}).get("events") or []:
        u = (e.get("sender") or "").split(":", 1)[0].lstrip("@")
        c = e.get("content") or {}
        if u and u != me:
            st, _, tx = str(c.get("status_msg") or "").partition("|")
            pres[u] = {"on": c.get("presence") == "online" or bool(c.get("currently_active")), "ago": c.get("last_active_ago"),
                       "state": st if st in _STATES else "", "text": tx[:100]}
    return {"next": j.get("next_batch"), "initial": not since, "rooms": out, "left": left, "me": me, "presence": pres}


@router.get("/rooms/{rid}/messages")
async def messages(rid: str, frm: str = Query("", alias="from", max_length=200), p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    q = {"dir": "b", "limit": 50, "filter": json.dumps({"types": _TYPES, "lazy_load_members": True})}
    if frm:
        q["from"] = frm
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/messages?" + urllib.parse.urlencode(q))
    ev = [x for x in (_ev(e) for e in reversed(j.get("chunk") or [])) if x]
    return {"events": ev, "end": j.get("end")}


class SendIn(BaseModel):
    body: str = Field(min_length=1, max_length=20000)
    reply_to: str = Field("", max_length=200)
    edit: str = Field("", max_length=200)
    thread: str = Field("", max_length=200)          # reply inside a thread (root event id)


@router.post("/rooms/{rid}/send")
async def send(rid: str, b: SendIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    c = {"msgtype": "m.text", "body": b.body}
    if b.edit and EV_RE.match(b.edit):
        c = {"msgtype": "m.text", "body": "* " + b.body, "m.new_content": {"msgtype": "m.text", "body": b.body},
             "m.relates_to": {"rel_type": "m.replace", "event_id": b.edit}}
    elif b.thread and EV_RE.match(b.thread):
        c["m.relates_to"] = {"rel_type": "m.thread", "event_id": b.thread, "is_falling_back": True,
                             "m.in_reply_to": {"event_id": b.reply_to if EV_RE.match(b.reply_to or "") else b.thread}}
    elif b.reply_to and EV_RE.match(b.reply_to):
        c["m.relates_to"] = {"m.in_reply_to": {"event_id": b.reply_to}}
    j = await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/send/m.room.message/{secrets.token_hex(8)}", json=c)
    if not b.edit:
        _ping(me, rid, b.body)
    return {"id": j.get("event_id")}


@router.delete("/rooms/{rid}/event/{eid}")
async def delete(rid: str, eid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if not EV_RE.match(eid):
        raise HTTPException(400, "Bad message id.")
    await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/redact/{_q(eid)}/{secrets.token_hex(8)}", json={})
    return {"ok": True}


class ReadIn(BaseModel):
    event_id: str = Field(max_length=200)


@router.post("/rooms/{rid}/read")
async def read(rid: str, b: ReadIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if EV_RE.match(b.event_id):
        await mx(me, "POST", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/read_markers", json={"m.fully_read": b.event_id, "m.read": b.event_id})
    return {"ok": True}


class TypingIn(BaseModel):
    on: bool


@router.post("/rooms/{rid}/typing")
async def typing(rid: str, b: TypingIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/typing/{_q(chat.mxid(me))}", json={"typing": b.on, **({"timeout": 8000} if b.on else {})})
    return {"ok": True}


class FileIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    mime: str = Field("application/octet-stream", max_length=100)
    data: str = Field(max_length=36_000_000)


@router.post("/rooms/{rid}/file")
async def upload(rid: str, b: FileIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    try:
        raw = base64.b64decode(b.data, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "The file could not be read.")
    if len(raw) > 25 * 1024 * 1024:
        raise HTTPException(413, "Files up to 25 MB.")
    name = re.sub(r"[\x00-\x1f/\\]", "_", b.name)[:200]
    mime = b.mime if re.match(r"^[a-z]+/[a-z0-9.+\-]+$", b.mime or "") else "application/octet-stream"
    r = await mx(me, "POST", "/_matrix/media/v3/upload?filename=" + _q(name), content=raw, headers={"Content-Type": mime})
    kind = "m.image" if mime in ("image/png", "image/jpeg", "image/gif", "image/webp") else "m.video" if mime.startswith("video/") else "m.audio" if mime.startswith("audio/") else "m.file"
    c = {"msgtype": kind, "body": name, "filename": name, "url": r["content_uri"], "info": {"size": len(raw), "mimetype": mime}}
    j = await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/send/m.room.message/{secrets.token_hex(8)}", json=c)
    _ping(me, rid, {"m.image": "📷 Photo", "m.video": "🎬 Video", "m.audio": "🎤 Voice message"}.get(kind, "📎 " + name))
    return {"id": j.get("event_id")}


_INLINE = re.compile(r"^(image/(png|jpeg|gif|webp)|video/(mp4|webm)|audio/(mpeg|ogg|webm|mp4|wav))$")


@router.get("/media/{server}/{mid}")
async def media(server: str, mid: str, n: str = Query("", max_length=200), p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if server != SERVER or not re.match(r"^[A-Za-z0-9_\-]{5,100}$", mid):
        raise HTTPException(404, "Not found.")
    r = await mx(me, "GET", f"/_matrix/client/v1/media/download/{server}/{mid}", raw=True)
    if r.status_code != 200:
        raise HTTPException(404, "That file is no longer available.")
    ct = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
    inline = bool(_INLINE.match(ct))
    fn = re.sub(r'["\\\r\n]', "_", n or "file")
    return Response(r.content, media_type=ct if inline else "application/octet-stream", headers={
        "Content-Disposition": ("inline" if inline else "attachment") + f"; filename*=UTF-8''{_q(fn)}",
        "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400"})


# ------------------------------------------------------------------ people, direct chats, groups
@router.get("/people")
def people(p=Depends(current)):
    me = _me(p)
    ppl, extra = _people()
    return {"me": me, "people": [{"u": u, "name": n, "division": d, "title": extra.get(u, ("", ""))[0], "dept": extra.get(u, ("", ""))[1]}
                                 for u, (n, d) in sorted(ppl.items(), key=lambda x: x[1][0].lower()) if u != me and _may(me, u)]}


async def _encrypted(me, rid):
    r = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.encryption/", raw=True)
    return r.status_code == 200


class DmIn(BaseModel):
    with_user: str = Field(alias="with", min_length=2, max_length=64)


@router.post("/dm")
async def dm(b: DmIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    other = b.with_user.lower().strip()
    if other == me or other not in _people()[0]:
        raise HTTPException(404, "That person has no chat account.")
    if not _may(me, other):
        raise HTTPException(403, "You can only chat with people in your own division.")
    await run_in_threadpool(chat._ensure_user, other, _name(other))
    me_id, oid = chat.mxid(me), chat.mxid(other)
    try:
        direct = await mx(me, "GET", f"/_matrix/client/v3/user/{_q(me_id)}/account_data/m.direct")
    except HTTPException:
        direct = {}
    direct = {k: list(v) for k, v in direct.items()}
    for rid in direct.get(oid, []):
        try:
            mem = (await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/joined_members"))["joined"]
        except HTTPException:
            continue
        if me_id in mem and not await _encrypted(me, rid):
            if oid not in mem:
                await _force_join(rid, oid)
            return {"room": rid}
    j = await mx(me, "POST", "/_matrix/client/v3/createRoom", json={"preset": "trusted_private_chat", "is_direct": True, "invite": [oid]})
    rid = j["room_id"]
    direct.setdefault(oid, []).insert(0, rid)
    await mx(me, "PUT", f"/_matrix/client/v3/user/{_q(me_id)}/account_data/m.direct", json=direct)
    _DIRECT.setdefault(me, {})[rid] = other
    await _force_join(rid, oid)
    try:                                                         # the other side sees it as a direct chat too
        t = await mx(other, "GET", f"/_matrix/client/v3/user/{_q(oid)}/account_data/m.direct")
        t = {k: list(v) for k, v in t.items()}
    except HTTPException:
        t = {}
    t.setdefault(me_id, []).insert(0, rid)
    await mx(other, "PUT", f"/_matrix/client/v3/user/{_q(oid)}/account_data/m.direct", json=t)
    _DIRECT.setdefault(other, {})[rid] = me
    return {"room": rid}


async def _force_join(rid, uid):
    """Accept the invite as that person (their own dashboard session), so the chat shows up for them at once."""
    try:
        await mx(uid.split(":", 1)[0].lstrip("@"), "POST", f"/_matrix/client/v3/rooms/{_q(rid)}/join", json={})
    except Exception as e:                                       # stays an invite; their next sync accepts it
        log.info("im force join %s %s: %s", rid, uid, e)


class GroupIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    members: list[str] = Field(min_length=1, max_length=100)


@router.post("/group")
async def group(b: GroupIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    mem = sorted({m.lower().strip() for m in b.members} - {me})
    bad = [m for m in mem if m not in _people()[0] or not _may(me, m)]
    if bad:
        raise HTTPException(403, "You can only add people from your own division: " + ", ".join(bad[:5]))
    for m in mem:
        await run_in_threadpool(chat._ensure_user, m, _name(m))
    j = await mx(me, "POST", "/_matrix/client/v3/createRoom", json={"preset": "private_chat", "name": b.name.strip(), "invite": [chat.mxid(m) for m in mem],
                                                                   "initial_state": [{"type": "m.room.history_visibility", "state_key": "", "content": {"history_visibility": "shared"}}]})
    for m in mem:
        await _force_join(j["room_id"], chat.mxid(m))
    await run_in_threadpool(_audit, me, "chat.group", f"{b.name} ({len(mem)})")
    return {"room": j["room_id"]}


class InviteIn(BaseModel):
    user: str = Field(min_length=2, max_length=64)


@router.post("/rooms/{rid}/invite")
async def invite(rid: str, b: InviteIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    u = b.user.lower().strip()
    if u not in _people()[0] or not _may(me, u):
        raise HTTPException(403, "You can only add people from your own division.")
    await run_in_threadpool(chat._ensure_user, u, _name(u))
    await mx(me, "POST", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/invite", json={"user_id": chat.mxid(u)})
    await _force_join(rid, chat.mxid(u))
    return {"ok": True}


@router.post("/rooms/{rid}/leave")
async def leave(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if rid in ((await run_in_threadpool(chat._acct, "nexus.rooms")) or {}).values():
        raise HTTPException(400, "Company and division rooms follow your division; you cannot leave them.")
    await mx(me, "POST", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/leave", json={})
    return {"ok": True}


@router.get("/rooms/{rid}/members")
async def members(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/joined_members")
    ppl, extra = _people()
    out = []
    for mxid in j.get("joined", {}):
        u = mxid.split(":", 1)[0].lstrip("@")
        if u in (chat.BOT_LOCAL,) or u.startswith("livekit"):
            continue
        out.append({"u": u, "name": _name(u), "title": extra.get(u, ("", ""))[0]})
    return {"members": sorted(out, key=lambda x: x["name"].lower())}


def _audit(u, what, detail):
    with SessionLocal() as db:
        audit(db, u, what, detail)
        db.commit()


# ------------------------------------------------------------------ calls (LiveKit)
def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _lk_jwt(grant, identity="", name="", ttl=4 * 3600):
    key, sec = chat._c("LIVEKIT_KEY"), chat._c("LIVEKIT_SECRET")
    if not key or not sec:
        raise HTTPException(503, "Calls are not set up yet.")
    now = int(time.time())
    body = {"iss": key, "nbf": now - 10, "exp": now + ttl, "video": grant}
    if identity:
        body.update(sub=identity, name=name)
    h = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    pl = _b64(json.dumps(body).encode())
    return f"{h}.{pl}." + _b64(hmac.new(sec.encode(), f"{h}.{pl}".encode(), hashlib.sha256).digest())


def _lk_room(rid):
    return "g-" + hashlib.sha256(rid.encode()).hexdigest()[:32]


async def _joined(me, rid):
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/joined_members")
    return [m.split(":", 1)[0].lstrip("@") for m in j.get("joined", {})]


async def _in_call(rid):
    try:
        r = await _ac.post(LK_API + "ListParticipants", json={"room": _lk_room(rid)},
                           headers={"Authorization": "Bearer " + _lk_jwt({"roomAdmin": True, "room": _lk_room(rid)}, ttl=60)}, timeout=8)
        if r.status_code != 200:
            return []
        return [x.get("identity") for x in r.json().get("participants") or []]
    except httpx.HTTPError:
        return []


async def _ensure_room(rid):
    """Create the call's LiveKit room on the server (LiveKit does not auto-create rooms here, so a client joining a room that
    is not there yet failed with "requested room does not exist"). Idempotent: an existing room is returned unchanged."""
    name = _lk_room(rid)
    try:
        r = await _ac.post(LK_API + "CreateRoom", json={"name": name, "empty_timeout": 300, "max_participants": 50},
                           headers={"Authorization": "Bearer " + _lk_jwt({"roomCreate": True, "room": name}, ttl=60)}, timeout=8)
    except httpx.HTTPError:
        raise HTTPException(503, "The call server is not answering. Try again in a minute.")
    if r.status_code != 200:
        log.warning("LiveKit CreateRoom %s: %s %s", name, r.status_code, r.text[:200])
        raise HTTPException(503, "The call server refused to open the call. Try again in a minute.")


@router.get("/rooms/{rid}/call")
async def call_state(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    await _joined(me, rid)
    who = await _in_call(rid)
    return {"in_call": [{"u": u, "name": _name(u)} for u in who]}


class CallIn(BaseModel):
    action: str = Field(pattern="^(start|join|decline|end|cancel)$")
    media: str = Field("voice", pattern="^(voice|video|screen)$")
    call_id: str = Field("", max_length=40)


@router.post("/rooms/{rid}/call")
async def call(rid: str, b: CallIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    mem = await _joined(me, rid)
    if me not in mem:
        raise HTTPException(403, "You are not in this chat.")
    cid = b.call_id if re.match(r"^[a-f0-9]{8,40}$", b.call_id or "") else secrets.token_hex(8)
    send = lambda action, **x: mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(rid)}/send/nexus.call/{secrets.token_hex(8)}",
                                  json={"action": action, "call_id": cid, "kind": b.media, **x})
    if b.action in ("decline", "end", "cancel"):
        missed = b.action == "cancel"
        await send("decline" if b.action == "decline" else "end", **({"missed": True} if missed else {}))
        if b.action != "end" or len(mem) <= 3:                       # in a group one person leaving does not stop it for the others
            await notifyhub.stopped(cid, only=me if b.action == "decline" else None)
        if missed:                                                   # nobody answered: a notice for the others
            others = [u for u in mem if u != me and u != chat.BOT_LOCAL]
            if 0 < len(others) <= 20:
                await run_in_threadpool(_missed, others, me, b.media)
        return {"ok": True}
    if b.action == "start":
        await send("ring")
        await run_in_threadpool(_audit, me, "chat.call", f"{b.media} {rid[:24]}")
        _bg(_ring(me, rid, cid, b.media, mem))
    else:
        await notifyhub.stopped(cid, only=me)                        # picked up here: the person's other devices stop ringing
    await _ensure_room(rid)
    grant = {"room": _lk_room(rid), "roomJoin": True, "canPublish": True, "canSubscribe": True, "canPublishData": True}
    return {"url": LK_URL, "token": _lk_jwt(grant, identity=me, name=_name(me)), "call_id": cid, "room": rid}


_tasks: set = set()


def _bg(co):
    t = asyncio.ensure_future(co)
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)


async def _title(me, rid):
    """The group's name, or "" for a chat between two people."""
    if rid in (_DIRECT.get(me) or {}):
        return ""
    try:
        return str((await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.name"))["name"])[:80]
    except Exception:                                                # noqa: BLE001  no name: a direct chat
        return ""


async def _ring(me, rid, cid, media, mem):
    await notifyhub.rang(rid, cid, me, await run_in_threadpool(_name, me), media, mem, await _title(me, rid))


def _ping(me, rid, text):
    async def go():
        try:
            await notifyhub.message(rid, me, await run_in_threadpool(_name, me), text, await _joined(me, rid), await _title(me, rid))
        except Exception as e:                                       # noqa: BLE001  the message is sent; only the pop-up is missing
            log.info("chat notification: %s", type(e).__name__)
    _bg(go())


def _missed(users, caller, media):
    from . import personal
    with SessionLocal() as db:
        personal.notify(db, users, "chat.missed", f"Missed {'video ' if media == 'video' else ''}call from {_name(caller)}", "", "/chat")
        db.commit()


# ------------------------------------------------------------------ message → ticket / task
class ActIn(BaseModel):
    room: str = Field(max_length=200)
    text: str = Field(min_length=3, max_length=8000)
    kind: str = Field(pattern="^(ticket|task)$")


@router.post("/action")
async def action(b: ActIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    _rid(b.room)
    if b.kind == "ticket":
        msg = await run_in_threadpool(chat._ticket, me, _name(me), b.text, b.room)
    else:
        msg = await run_in_threadpool(chat._task, me, b.text)
    return {"message": msg}


# ------------------------------------------------------------------ reactions, pins, mute, search, forward, group settings, files
class ReactIn(BaseModel):
    event_id: str = Field(max_length=200)
    key: str = Field(min_length=1, max_length=16)


@router.post("/rooms/{rid}/react")
async def react(rid: str, b: ReactIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if not EV_RE.match(b.event_id):
        raise HTTPException(400, "Bad message id.")
    j = await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/send/m.reaction/{secrets.token_hex(8)}",
                 json={"m.relates_to": {"rel_type": "m.annotation", "event_id": b.event_id, "key": b.key}})
    return {"id": j.get("event_id")}


class TagIn(BaseModel):
    tag: str = Field(pattern="^(fav|mute|archive)$")
    on: bool


@router.post("/rooms/{rid}/tag")
async def tag(rid: str, b: TagIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    name = {"fav": "m.favourite", "mute": "u.muted", "archive": "u.archived"}[b.tag]
    path = f"/_matrix/client/v3/user/{_q(chat.mxid(me))}/rooms/{_q(rid)}/tags/{name}"
    await mx(me, "PUT" if b.on else "DELETE", path, **({"json": {"order": 0.5}} if b.on else {}))
    if b.tag == "mute":                                          # no unread counts / pop-ups from a muted chat
        rule = f"/_matrix/client/v3/pushrules/global/room/{_q(rid)}"
        if b.on:
            await mx(me, "PUT", rule, json={"actions": []})
        else:
            r = await mx(me, "DELETE", rule, raw=True)
            if r.status_code not in (200, 404):
                raise HTTPException(502, "Could not unmute.")
    return {"ok": True}


class SearchIn(BaseModel):
    q: str = Field(min_length=2, max_length=200)
    room: str = Field("", max_length=200)


@router.post("/search")
async def search(b: SearchIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    crit = {"search_term": b.q, "order_by": "recent", "keys": ["content.body"], "filter": {"limit": 40}}
    if b.room:
        crit["filter"]["rooms"] = [_rid(b.room)]
    j = await mx(me, "POST", "/_matrix/client/v3/search", json={"search_categories": {"room_events": crit}})
    out = []
    for r in ((j.get("search_categories") or {}).get("room_events") or {}).get("results") or []:
        e = r.get("result") or {}
        x = _ev(e)
        if x and x.get("kind") == "msg":
            out.append({**x, "room": e.get("room_id")})
    return {"results": out}


class FwdIn(BaseModel):
    event_id: str = Field(max_length=200)
    to: list[str] = Field(min_length=1, max_length=10)


@router.post("/rooms/{rid}/forward")
async def forward(rid: str, b: FwdIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    if not EV_RE.match(b.event_id):
        raise HTTPException(400, "Bad message id.")
    e = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/event/{_q(b.event_id)}")
    c = dict(e.get("content") or {})
    if e.get("type") != "m.room.message" or not c:
        raise HTTPException(400, "Only messages can be forwarded.")
    if "m.new_content" in c:
        c = dict(c["m.new_content"])
    c.pop("m.relates_to", None)
    c["nexus.forwarded"] = _name((e.get("sender") or "").split(":", 1)[0].lstrip("@"))
    for to in b.to:
        await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(to))}/send/m.room.message/{secrets.token_hex(8)}", json=c)
    return {"ok": True, "count": len(b.to)}


class RoomSetIn(BaseModel):
    name: str = Field("", max_length=80)
    topic: str = Field("", max_length=300)


@router.post("/rooms/{rid}/settings")
async def settings(rid: str, b: RoomSetIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    if b.name.strip():
        await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.name/", json={"name": b.name.strip()})
    await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.topic/", json={"topic": b.topic.strip()})
    return {"ok": True}


@router.post("/rooms/{rid}/remove")
async def remove(rid: str, b: InviteIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    if rid in ((await run_in_threadpool(chat._acct, "nexus.rooms")) or {}).values():
        raise HTTPException(400, "Company and division rooms follow the division list.")
    await mx(me, "POST", f"/_matrix/client/v3/rooms/{_q(rid)}/kick", json={"user_id": chat.mxid(b.user.lower()), "reason": f"Removed by {_name(me)}"})
    return {"ok": True}


@router.get("/rooms/{rid}/files")
async def files(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    q = {"dir": "b", "limit": 100, "filter": json.dumps({"types": ["m.room.message"], "contains_url": True})}
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/messages?" + urllib.parse.urlencode(q))
    return {"files": [x for x in (_ev(e) for e in j.get("chunk") or []) if x and x.get("url")]}


@router.get("/rooms/{rid}/info")
async def info(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    pl = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.power_levels/")
    mine = (pl.get("users") or {}).get(chat.mxid(me), pl.get("users_default", 0))
    try:                                                         # room v12: creators have power without being listed
        cr = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.create/", params={"format": "event"})
        if cr.get("sender") == chat.mxid(me) or chat.mxid(me) in ((cr.get("content") or {}).get("additional_creators") or []):
            mine = 100
    except HTTPException:
        pass
    fixed = rid in ((await run_in_threadpool(chat._acct, "nexus.rooms")) or {}).values()
    return {"admin": mine >= 50 and not fixed, "fixed": fixed}



# ================================================================== round 3 (21 Dec 2026): polls, pins, saved, status, threads,
# scheduled messages, summaries, room stats
_STATES = {"available", "busy", "dnd", "away", "meeting", "travel"}


class ImVote(Base):
    __tablename__ = "im_votes"
    event_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), primary_key=True)
    room: Mapped[str] = mapped_column(String(200), index=True)
    options: Mapped[str] = mapped_column(Text)                     # JSON list of option indexes
    at: Mapped[object] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ImScheduled(Base):
    __tablename__ = "im_scheduled"
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), index=True)
    room: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)                        # encrypted
    at: Mapped[object] = mapped_column(DateTime(timezone=True), index=True)
    state: Mapped[str] = mapped_column(String(12), default="wait")  # wait | sent | failed
    error: Mapped[str] = mapped_column(String(200), default="")




async def _event(me, rid, eid):
    if not EV_RE.match(eid or ""):
        raise HTTPException(400, "Bad message id.")
    return await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/event/{_q(eid)}")


# ---------------------------------------------------------------- polls
class PollIn(BaseModel):
    q: str = Field(min_length=2, max_length=300)
    options: list[str] = Field(min_length=2, max_length=12)
    multi: bool = False
    anon: bool = False


@router.post("/rooms/{rid}/poll")
async def poll(rid: str, b: PollIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    opts = [o.strip()[:120] for o in b.options if o.strip()]
    if len(opts) < 2:
        raise HTTPException(400, "A poll needs at least two answers.")
    c = {"msgtype": "m.text", "body": "📊 " + b.q.strip() + "\n" + "\n".join(f"{i + 1}. {o}" for i, o in enumerate(opts)),
         "nexus.poll": {"q": b.q.strip(), "options": opts, "multi": b.multi, "anon": b.anon}}
    j = await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/send/m.room.message/{secrets.token_hex(8)}", json=c)
    return {"id": j.get("event_id")}


class VoteIn(BaseModel):
    event_id: str = Field(max_length=200)
    options: list[int] = Field(max_length=12)


@router.post("/rooms/{rid}/vote")
async def vote(rid: str, b: VoteIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    e = await _event(me, rid, b.event_id)                       # proves membership and that it is a poll
    pl = (e.get("content") or {}).get("nexus.poll")
    if not isinstance(pl, dict):
        raise HTTPException(400, "That message is not a poll.")
    n = len(pl.get("options") or [])
    ch = sorted({i for i in b.options if 0 <= i < n})
    if len(ch) > 1 and not pl.get("multi"):
        raise HTTPException(400, "Pick one answer.")

    def save():
        with SessionLocal() as db:
            v = db.get(ImVote, (b.event_id, me))
            if not ch:
                if v:
                    db.delete(v)
            elif v:
                v.options = json.dumps(ch)
            else:
                db.add(ImVote(event_id=b.event_id, username=me, room=rid, options=json.dumps(ch)))
            db.commit()
    await run_in_threadpool(save)
    return await _tally(me, rid, [b.event_id])


async def _tally(me, rid, ids):
    def q():
        with SessionLocal() as db:
            return [(v.event_id, v.username, json.loads(v.options)) for v in db.scalars(select(ImVote).where(ImVote.event_id.in_(ids), ImVote.room == rid))]
    rows = await run_in_threadpool(q)
    out = {i: {"counts": {}, "mine": [], "voters": 0, "who": {}} for i in ids}
    for eid, u, opts in rows:
        o = out[eid]
        o["voters"] += 1
        for k in opts:
            o["counts"][k] = o["counts"].get(k, 0) + 1
            o["who"].setdefault(k, []).append(_name(u))
        if u == me:
            o["mine"] = opts
    return {"polls": out}


@router.get("/rooms/{rid}/polls")
async def polls(rid: str, ids: str = Query(max_length=4000), p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    lst = [i for i in ids.split(",") if EV_RE.match(i)][:40]
    if not lst:
        return {"polls": {}}
    await _joined_or_403(me, rid)
    t = await _tally(me, rid, lst)
    for eid in lst:                                             # anonymous polls: counts only
        try:
            e = await _event(me, rid, eid)
            if ((e.get("content") or {}).get("nexus.poll") or {}).get("anon"):
                t["polls"][eid]["who"] = {}
        except HTTPException:
            t["polls"].pop(eid, None)
    return t


async def _joined_or_403(me, rid):
    j = await mx(me, "GET", "/_matrix/client/v3/joined_rooms")
    if rid not in (j.get("joined_rooms") or []):
        raise HTTPException(403, "You are not in this chat.")


# ---------------------------------------------------------------- pinned messages (per chat, everyone sees them)
@router.get("/rooms/{rid}/pins")
async def pins(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    r = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.pinned_events/", raw=True)
    ids = (r.json().get("pinned") or []) if r.status_code == 200 else []
    out = []
    for eid in ids[-20:]:
        try:
            x = _ev(await _event(me, rid, eid))
            if x and x.get("kind") == "msg" and x.get("msgtype") != "deleted":
                out.append(x)
        except HTTPException:
            pass
    return {"pins": out[::-1]}


class PinIn(BaseModel):
    event_id: str = Field(max_length=200)
    on: bool


@router.post("/rooms/{rid}/pin")
async def pin(rid: str, b: PinIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    await _event(me, rid, b.event_id)
    r = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.pinned_events/", raw=True)
    ids = [i for i in ((r.json().get("pinned") or []) if r.status_code == 200 else []) if i != b.event_id]
    if b.on:
        ids = (ids + [b.event_id])[-20:]
    r = await mx(me, "PUT", f"/_matrix/client/v3/rooms/{_q(rid)}/state/m.room.pinned_events/", raw=True, json={"pinned": ids})
    if r.status_code == 403:
        raise HTTPException(403, "Only the group's admins can pin messages here.")
    if r.status_code >= 400:
        raise HTTPException(502, "Could not pin that.")
    return {"ok": True}


# ---------------------------------------------------------------- saved messages (private to you)
async def _saved(me):
    r = await mx(me, "GET", f"/_matrix/client/v3/user/{_q(chat.mxid(me))}/account_data/nexus.saved", raw=True)
    return (r.json().get("items") or []) if r.status_code == 200 else []


@router.get("/saved")
async def saved(p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    return {"items": await _saved(me)}


class SaveIn(BaseModel):
    room: str = Field(max_length=200)
    event_id: str = Field(max_length=200)
    on: bool


@router.post("/saved")
async def save(b: SaveIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    items = [i for i in await _saved(me) if i.get("id") != b.event_id]
    if b.on:
        x = _ev(await _event(me, b.room, b.event_id))
        if not x or x.get("kind") != "msg":
            raise HTTPException(400, "Only messages can be saved.")
        items.insert(0, {**{k: x.get(k) for k in ("id", "sender", "name", "ts", "body", "msgtype", "url")}, "room": b.room, "saved": int(time.time() * 1000)})
    await mx(me, "PUT", f"/_matrix/client/v3/user/{_q(chat.mxid(me))}/account_data/nexus.saved", json={"items": items[:300]})
    return {"ok": True, "count": len(items[:300])}


# ---------------------------------------------------------------- status (available / busy / dnd / away / meeting / travel + text)
class StatusIn(BaseModel):
    state: str = Field(pattern="^(available|busy|dnd|away|meeting|travel)$")
    text: str = Field("", max_length=100)


@router.get("/status")
async def status_get(p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    r = await mx(me, "GET", f"/_matrix/client/v3/presence/{_q(chat.mxid(me))}/status", raw=True)
    st, _, tx = str((r.json() if r.status_code == 200 else {}).get("status_msg") or "").partition("|")
    return {"state": st if st in _STATES else "available", "text": tx}


@router.post("/status")
async def status_set(b: StatusIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    await mx(me, "PUT", f"/_matrix/client/v3/presence/{_q(chat.mxid(me))}/status",
             json={"presence": "unavailable" if b.state == "away" else "online", "status_msg": f"{b.state}|{b.text.strip()}"})
    return {"ok": True}


# ---------------------------------------------------------------- threads
@router.get("/rooms/{rid}/thread/{eid}")
async def thread(rid: str, eid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    root = _ev(await _event(me, rid, eid))
    j = await mx(me, "GET", f"/_matrix/client/v1/rooms/{_q(rid)}/relations/{_q(eid)}/m.thread?limit=100&dir=f")
    return {"root": root, "events": [x for x in (_ev(e) for e in j.get("chunk") or []) if x]}


# ---------------------------------------------------------------- scheduled messages
class SchedIn(BaseModel):
    body: str = Field(min_length=1, max_length=20000)
    at: int = Field(ge=0, le=4102444800000)                       # epoch ms


@router.post("/rooms/{rid}/schedule")
async def schedule(rid: str, b: SchedIn, p=Depends(current)):
    from datetime import datetime, timezone
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    await _joined_or_403(me, rid)
    when = datetime.fromtimestamp(b.at / 1000, timezone.utc)
    if not 30 <= (when - datetime.now(timezone.utc)).total_seconds() <= 90 * 86400:
        raise HTTPException(400, "Pick a time between one minute and 90 days from now.")

    def add():
        with SessionLocal() as db:
            if db.scalar(select(func.count()).select_from(ImScheduled).where(ImScheduled.username == me, ImScheduled.state == "wait")) >= 50:
                raise HTTPException(400, "You already have 50 messages waiting.")
            x = ImScheduled(username=me, room=rid, body=enc_text(b.body), at=when)
            db.add(x)
            db.commit()
            return x.id
    return {"id": await run_in_threadpool(add)}


@router.get("/scheduled")
def scheduled(p=Depends(current)):
    me = _me(p)
    with SessionLocal() as db:
        rows = db.scalars(select(ImScheduled).where(ImScheduled.username == me, ImScheduled.state != "sent").order_by(ImScheduled.at)).all()
        return {"items": [{"id": x.id, "room": x.room, "body": dec_text(x.body), "at": int(x.at.timestamp() * 1000), "state": x.state, "error": x.error} for x in rows]}


@router.delete("/scheduled/{sid}")
def unschedule(sid: int, p=Depends(current)):
    me = _me(p)
    with SessionLocal() as db:
        x = db.get(ImScheduled, sid)
        if not x or x.username != me:
            raise HTTPException(404, "Not found.")
        db.delete(x)
        db.commit()
    return {"ok": True}


async def _send_due():
    from datetime import datetime, timezone

    def due():
        with SessionLocal() as db:
            return [(x.id, x.username, x.room, dec_text(x.body)) for x in db.scalars(select(ImScheduled).where(
                ImScheduled.state == "wait", ImScheduled.at <= datetime.now(timezone.utc)).limit(50))]
    for sid, u, rid, body in await run_in_threadpool(due):
        st, err = "sent", ""
        try:
            await mx(u, "PUT", f"/_matrix/client/v3/rooms/{_q(rid)}/send/m.room.message/sched{sid}", json={"msgtype": "m.text", "body": body})
        except Exception as e:                                      # noqa: BLE001
            st, err = "failed", str(getattr(e, "detail", e))[:200]

        def mark():
            with SessionLocal() as db:
                x = db.get(ImScheduled, sid)
                if x:
                    x.state, x.error = st, err
                    db.commit()
        await run_in_threadpool(mark)


_sched = {"task": None}


async def _sched_task():
    while True:
        try:
            await _send_due()
        except Exception:                                           # noqa: BLE001
            log.exception("scheduled messages")
        await asyncio.sleep(30)


def _sched_start():
    t = _sched["task"]
    if t is None or t.done():
        _sched["task"] = asyncio.get_running_loop().create_task(_sched_task())


# ---------------------------------------------------------------- AI summary (KILO's private model) and chat stats
class SumIn(BaseModel):
    hours: int = Field(24, ge=1, le=24 * 14)


_sum_rate: dict[str, list] = {}


_jobs: dict[str, dict] = {}                                     # summary jobs (AI box can need minutes; Cloudflare cuts at ~100 s)


@router.post("/rooms/{rid}/summary")
async def summary(rid: str, b: SumIn, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    rid = _rid(rid)
    now = time.time()
    _sum_rate[me] = [t for t in _sum_rate.get(me, []) if now - t < 300]
    if len(_sum_rate[me]) >= 5:
        raise HTTPException(429, "Five summaries per 5 minutes — try again shortly.")
    _sum_rate[me].append(now)
    for k in [k for k, v in _jobs.items() if now - v["at"] > 1800]:
        _jobs.pop(k, None)
    q = {"dir": "b", "limit": 200, "filter": json.dumps({"types": ["m.room.message"]})}
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(rid)}/messages?" + urllib.parse.urlencode(q))
    cut = (now - b.hours * 3600) * 1000
    lines = [f"{x['name']}: {x['body'][:400]}" for x in (_ev(e) for e in reversed(j.get("chunk") or []))
             if x and x.get("kind") == "msg" and x["ts"] >= cut and x.get("msgtype") in ("m.text", "m.notice")]
    job = secrets.token_urlsafe(12)
    _jobs[job] = {"user": me, "at": now, "state": "running", "text": "", "count": len(lines)}
    if not lines:
        _jobs[job].update(state="done", text="No messages in that period.")
    else:
        asyncio.get_running_loop().create_task(_summarise(job, "\n".join(lines)[-5000:]))
    return {"job": job}


@router.get("/summary/{job}")
def summary_job(job: str, p=Depends(current)):
    x = _jobs.get(job)
    if not x or x["user"] != p.username.lower():
        raise HTTPException(404, "That summary has expired.")
    return {k: x[k] for k in ("state", "text", "count")}


async def _summarise(job, text):
    from . import knowledge
    body = {"model": knowledge.LLM_MODEL, "stream": True, "keep_alive": "30m",
            "options": {"temperature": 0.2, "num_ctx": 3072, "num_predict": 200},
            "messages": [{"role": "system", "content": "Summarise this workplace chat in 3-6 short bullet points: decisions, requests, who must do what, open questions. Plain English. Do not invent anything."},
                         {"role": "user", "content": text}]}
    out = ""
    try:                                                          # streamed like KILO's chat: no gateway time-out while the model loads
        async with httpx.AsyncClient(timeout=httpx.Timeout(600, connect=5), headers=dict(knowledge._llm.headers)) as cl, \
                cl.stream("POST", knowledge.LLM_URL + "/api/chat", json=body) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line:
                    continue
                j = json.loads(line)
                out += (j.get("message") or {}).get("content", "")
                if job in _jobs:
                    _jobs[job]["text"] = out
                if j.get("done"):
                    break
        _jobs.get(job, {}).update(state="done", text=out.strip() or "No summary.")
    except Exception as e:                                        # noqa: BLE001
        log.warning("chat summary: %s", e)
        _jobs.get(job, {}).update(state="done" if out else "error", text=out.strip() or "KILO AI is busy. Try again in a few minutes.")


@router.get("/rooms/{rid}/stats")
async def stats(rid: str, p=Depends(current)):
    me = await run_in_threadpool(_me, p)
    q = {"dir": "b", "limit": 500, "filter": json.dumps({"types": ["m.room.message"]})}
    j = await mx(me, "GET", f"/_matrix/client/v3/rooms/{_q(_rid(rid))}/messages?" + urllib.parse.urlencode(q))
    by, days, files = {}, {}, 0
    for x in (_ev(e) for e in j.get("chunk") or []):
        if not x or x.get("kind") != "msg":
            continue
        by[x["name"]] = by.get(x["name"], 0) + 1
        d = time.strftime("%Y-%m-%d", time.gmtime(x["ts"] / 1000))
        days[d] = days.get(d, 0) + 1
        files += 1 if x.get("url") else 0
    return {"messages": sum(by.values()), "files": files, "top": sorted(by.items(), key=lambda kv: -kv[1])[:8],
            "days": sorted(days.items())[-30:]}
