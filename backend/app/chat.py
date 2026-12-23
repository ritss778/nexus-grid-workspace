"""Chat engine helpers + NEXUS-GRID Bot for the dashboard's own chat & calls app (chatapp.py, /api/im).

Module "chat" (catalog/modules.json; credentials/chat.env): a Matrix Synapse server holds rooms and messages and a
LiveKit server carries voice, video and screen share. The dashboard signs people in to Synapse with a short JWT
(JWT_SECRET, shared with Synapse's jwt_config), so the browser never holds a Matrix token and Synapse itself does not
need to be reachable from the internet — only LiveKit's call signalling is (LIVEKIT_URL). Set-up: docs/CHAT.md.

Teams are kept apart when settings.json "structure.divisions" lists them: people only start chats inside their own
team; administrators, people without a team and the users in chat.EVERYONE_USERS reach everyone. Synapse enforces the
same rule with tools/chat/nexus_divisions.py, from the map NEXUS-GRID Bot keeps.

NEXUS-GRID Bot (background thread in this process):
  · keeps chat accounts, names and the team map in step with the directory (every 5 minutes)
  · keeps rooms: one per team, "Everyone" (announcements, only administrators post) and "IT Help"
  · "!ticket <text>" files a help-desk ticket as the sender; "!task <text>" adds a task to the sender's inbox.
  · posts ticket status changes back into the chat where the ticket was made.
"""
import base64, hashlib, hmac, json, logging, re, threading, time, urllib.parse
from types import SimpleNamespace

import httpx
from fastapi import HTTPException
from sqlalchemy import select

from . import config

from .db import SessionLocal
from .models import User
from sqlalchemy.orm import Session as DB

log = logging.getLogger("nexus.chat")

from nexus_settings import S


def _c(key, default=""):
    return S.get("chat", key, default)


HS = _c("SYNAPSE_URL", "http://127.0.0.1:8008").rstrip("/")          # Synapse client API as this server reaches it
SERVER = _c("SERVER_NAME") or urllib.parse.urlparse(_c("LIVEKIT_URL", "wss://chat.example.com")).hostname or "chat.example.com"
BOT_LOCAL = (_c("BOT_USER", "nexusbot") or "nexusbot").lower()
BOT = f"@{BOT_LOCAL}:{SERVER}"
TIX = _c("TICKETS_API", "http://127.0.0.1:8098/tickets/api").rstrip("/")
SKIP = re.compile(r"^(svc-|administrator$|qa-|krbtgt$|guest$)|_ldap$", re.I)


def _admins():
    from . import authz
    return authz.superadmins() | {u.lower() for u in S.roles.get("junior_admins", [])}


def _everyone_users():
    return _admins() | {u.strip().lower() for u in str(_c("EVERYONE_USERS", "")).split(",") if u.strip()}


def _rooms():
    out = {str(d["key"]).lower(): d.get("name") or d.get("label") or d["key"] for d in S.structure.get("divisions", []) if d.get("key")}
    out.update({"everyone": f"{S.org_short or S.org_name or 'Company'} — Everyone", "it-help": "IT Help"})
    return out
_http = httpx.Client(timeout=httpx.Timeout(40, connect=5))


def _secret():
    s = _c("JWT_SECRET")
    if not s:
        raise HTTPException(503, "Chat is not set up yet.")
    return s


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _jwt(sub):
    h = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    p = _b64(json.dumps({"sub": sub, "iss": "nexus-dashboard", "iat": int(time.time()), "exp": int(time.time()) + 60}).encode())
    return f"{h}.{p}." + _b64(hmac.new(_secret().encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())


def mxid(u):
    return f"@{u.lower()}:{SERVER}"


ADMIN = (_c("SYNAPSE_ADMIN_URL") or HS).rstrip("/")                   # Synapse admin API (keep it closed to everyone but this server)


def mx(method, path, token=None, **kw):
    r = _http.request(method, (ADMIN if path.startswith("/_synapse/admin/") else HS) + path, headers={"Authorization": f"Bearer {token or _c('BOT_TOKEN')}"}, **kw)
    if r.status_code >= 400:
        raise RuntimeError(f"{r.status_code} {r.text[:200]}")
    return r.json() if r.content else {}


# ------------------------------------------------------------------ who may talk to whom
def division(u: User) -> str:
    """The person's team key, or "all" (reaches everyone): administrators, chat.EVERYONE_USERS and people without a team."""
    keys = {str(d.get("key", "")).lower() for d in S.structure.get("divisions", [])}
    d = (u.division or "").lower()
    if u.username.lower() in _everyone_users() or d not in keys:
        return "all"
    return d


def people(db):
    """Enabled staff accounts that get chat: {username: (display name, division)}."""
    out = {}
    for u in db.scalars(select(User).where(User.enabled.is_(True))):
        n = u.username.lower()
        dn = (u.dn or "").lower()
        if SKIP.search(n) or n == BOT_LOCAL:
            continue
        d = division(u)
        if d:
            out[n] = (u.display_name or n, d)
    return out


# ------------------------------------------------------------------ NEXUS-GRID Bot
def _ensure_user(u, name, existing=None):
    if existing is not None and u in existing:
        if existing[u] != name and name:
            mx("PUT", f"/_synapse/admin/v2/users/{urllib.parse.quote(mxid(u))}", json={"displayname": name})
        return
    try:
        cur = mx("GET", f"/_synapse/admin/v2/users/{urllib.parse.quote(mxid(u))}")
        if name and cur.get("displayname") != name:
            mx("PUT", f"/_synapse/admin/v2/users/{urllib.parse.quote(mxid(u))}", json={"displayname": name})
    except RuntimeError as e:
        if str(e).startswith("404"):
            mx("PUT", f"/_synapse/admin/v2/users/{urllib.parse.quote(mxid(u))}", json={"displayname": name or u})
        else:
            raise


def _acct(kind, value=None):
    path = f"/_matrix/client/v3/user/{urllib.parse.quote(BOT)}/account_data/{kind}"
    if value is None:
        try:
            return mx("GET", path)
        except RuntimeError:
            return {}
    mx("PUT", path, json=value)
    return value


def _say(room, text):
    mx("PUT", f"/_matrix/client/v3/rooms/{urllib.parse.quote(room)}/send/m.room.message/{int(time.time() * 1000)}{threading.get_ident() % 1000}",
       json={"msgtype": "m.notice", "body": text})


def _sync_people():
    with SessionLocal() as db:
        ppl = people(db)
    _acct("nexus.divisions", {"users": {u: d for u, (_, d) in ppl.items()}, "at": int(time.time())})
    existing = {}
    nxt = None
    while True:
        q = {"limit": 500, "guests": "false", **({"from": nxt} if nxt else {})}
        j = mx("GET", "/_synapse/admin/v2/users?" + urllib.parse.urlencode(q))
        for x in j.get("users", []):
            existing[x["name"].split(":", 1)[0].lstrip("@")] = x.get("displayname") or ""
        nxt = j.get("next_token")
        if not nxt:
            break
    for u, (name, _) in ppl.items():
        try:
            _ensure_user(u, name, existing)
        except RuntimeError as e:
            log.warning("chat user %s: %s", u, e)
    _sync_rooms(ppl)


def _site_rooms(ppl, have=()) -> dict:
    """One room per division AND country, e.g. "Sales · France". Never one room per building: two divisions can share a building."""
    out, names = {}, _rooms()
    with SessionLocal() as db:
        for u in db.scalars(select(User).where(User.enabled.is_(True))):
            n, parts = u.username.lower(), [x.strip() for x in (u.ou_path or "").split(" / ")]
            if n in ppl and ppl[n][1] in names and len(parts) > 2 and parts[0] == "Staff" and parts[2] in (S.structure.get("chat_folders") or []):
                out.setdefault((f"site:{ppl[n][1]}:{parts[2].lower()}", f"{names[ppl[n][1]]} · {parts[2]}"), set()).add(n)
    return {k: v for k, v in out.items() if len(v) >= 3 or k[0] in have}          # a room that exists keeps being cleaned


def _sync_rooms(ppl):
    rooms = _acct("nexus.rooms")
    changed = False
    admins = _admins()
    sites = _site_rooms(ppl, rooms)
    for key, name in [*_rooms().items(), *sites]:
        want = {mxid(u) for u in sites[(key, name)]} if (key, name) in sites else {mxid(u) for u, (_, d) in ppl.items() if key in ("everyone", "it-help") or d == key}
        if key not in ("everyone", "it-help"):
            want |= {mxid(u) for u in admins if u in ppl}                         # administrators sit in every team room
        rid = rooms.get(key)
        if not rid:
            pl = {"users": {mxid(u): 100 for u in admins if u in ppl}, "events_default": 50 if key == "everyone" else 0,
                  "invite": 100, "kick": 100, "ban": 100, "redact": 50, "state_default": 100}
            rid = mx("POST", "/_matrix/client/v3/createRoom", json={
                "name": name, "preset": "private_chat", "visibility": "private",
                "topic": {"everyone": "Company announcements — only administrators post here.", "it-help": "Ask IT anything. Type !ticket <problem> to open a ticket."}.get(key, f"{name} team — members only."),
                "power_level_content_override": pl,
                "initial_state": [{"type": "m.room.history_visibility", "state_key": "", "content": {"history_visibility": "shared"}},
                                  {"type": "m.room.guest_access", "state_key": "", "content": {"guest_access": "forbidden"}}]})["room_id"]
            rooms[key] = rid
            changed = True
        try:
            mem = mx("GET", f"/_matrix/client/v3/rooms/{urllib.parse.quote(rid)}/members?not_membership=leave")["chunk"]
        except RuntimeError as e:
            log.warning("chat room %s: %s", key, e)
            continue
        have = {m["state_key"]: m["content"].get("membership") for m in mem}
        for uid in sorted(want - set(have)):
            try:
                mx("POST", f"/_synapse/admin/v1/join/{urllib.parse.quote(rid)}", json={"user_id": uid})
            except RuntimeError as e:
                log.warning("chat join %s %s: %s", key, uid, e)
        for uid, ms in have.items():
            if uid != BOT and uid not in want and ms in ("join", "invite") and not uid.startswith("@livekit"):
                try:
                    mx("POST", f"/_matrix/client/v3/rooms/{urllib.parse.quote(rid)}/kick", json={"user_id": uid, "reason": "Not in this division any more."})
                except RuntimeError as e:
                    log.warning("chat kick %s %s: %s", key, uid, e)
    if changed:
        _acct("nexus.rooms", rooms)


def _ticket(sender, name, text, room):
    r = _http.post(TIX + "/new", headers={"X-Dash-User": sender, "X-Dash-Name": name, "X-Dash-Role": "", "X-GA-Tix": "1", "Content-Type": "application/json"},
                   json={"template": "chat", "title": text.splitlines()[0][:120], "body": text + "\n\n— sent from the chat"})
    if r.status_code != 200:
        return f"Sorry, the ticket could not be created ({r.status_code}). Please use Tickets in the dashboard."
    t = r.json()
    w = _acct("nexus.tickets")
    w[str(t["id"])] = {"room": room, "user": sender, "number": t.get("number"), "state": "new"}
    _acct("nexus.tickets", w)
    return f"🎫 Ticket #{t.get('number') or t['id']} created for you. Follow it under Tickets in the dashboard: {S.home_url}/tickets — I'll post here when its status changes."


def _task(sender, text):
    from . import tasks
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.username == sender))
    p = SimpleNamespace(username=sender, email=(u.email if u else "") or "", name=(u.display_name if u else "") or sender)
    try:
        inbox = next(iter(tasks._projects(p)), None)
        if not inbox:
            return "Tasks has no project for you yet — open Tasks in the dashboard once, then try again."
        t = tasks.vk(p, "PUT", f"/projects/{inbox['id']}/tasks", json={"title": text.splitlines()[0][:200], "description": tasks._html(text + "\n\n— from NEXUS-GRID Chat")})
        return f"✅ Added to your tasks ({inbox['title']}): {t.get('title')}"
    except HTTPException as e:
        return f"Sorry, the task could not be added ({e.detail})."


HELP = ("I can turn messages into tickets and tasks.\n"
        "• !ticket <what is wrong> — opens a ticket with IT / the ticket system\n"
        "• !task <what to do> — adds a task to your Tasks inbox\n"
        "• Or forward any message to me and answer !ticket or !task.")


def _handle(ev, room, last, names):
    sender = ev.get("sender", "")
    if sender == BOT or not sender.endswith(":" + SERVER):
        return
    body = (ev.get("content", {}).get("body") or "").strip()
    if not body:
        return
    local = sender.split(":", 1)[0].lstrip("@")
    cmd = body.split(None, 1)
    word = cmd[0].lower()
    if word in ("!ticket", "!task", "!help"):
        if word == "!help":
            return _say(room, HELP)
        text = cmd[1].strip() if len(cmd) > 1 else (last.get(room, (None, ""))[1] if last.get(room, (None,))[0] == sender else "")
        if len(text) < 3:
            return _say(room, f"Write it after the command, e.g. {word} Printer on 2nd floor is jammed.")
        name = names.get(local, local)
        return _say(room, _ticket(local, name, text, room) if word == "!ticket" else _task(local, text))
    if room in _dm_rooms:
        last[room] = (sender, body)
        _say(room, "Got it. Answer !ticket to file this as a ticket, or !task to add it to your tasks. (!help for more)")


_dm_rooms = set()


def _watch_tickets():
    w = _acct("nexus.tickets")
    if not w:
        return
    changed = False
    for tid, t in list(w.items()):
        try:
            r = _http.get(f"{TIX}/t/{tid}", headers={"X-Dash-User": t["user"], "X-Dash-Name": t["user"], "X-Dash-Role": ""})
            if r.status_code != 200:
                continue
            j = r.json()
            st = ((j.get("ticket") or j).get("state") or "").lower()
        except Exception:
            continue
        if st and st != t.get("state"):
            if t.get("state") is not None:
                try:
                    _say(t["room"], f"🎫 Ticket #{t.get('number') or tid} is now: {st}.")
                except RuntimeError:
                    pass
            t["state"] = st
            changed = True
        if st in ("closed", "merged", "removed"):
            w.pop(tid, None)
            changed = True
    if changed:
        _acct("nexus.tickets", w)


def loop():
    if not S.enabled("chat") or not _c("BOT_TOKEN"):
        return
    time.sleep(20)
    since, last, names, t_people, t_tix = None, {}, {}, 0.0, 0.0
    flt = json.dumps({"room": {"timeline": {"limit": 20, "types": ["m.room.message"]}, "state": {"types": ["m.room.member"], "lazy_load_members": True},
                               "ephemeral": {"types": []}, "account_data": {"types": []}}, "presence": {"types": []}, "account_data": {"types": []}})
    while True:
        try:
            if time.time() - t_people > 300:
                _sync_people()
                with SessionLocal() as db:
                    names = {u: n for u, (n, _) in people(db).items()}
                t_people = time.time()
            if time.time() - t_tix > 120:
                _watch_tickets()
                t_tix = time.time()
            q = {"timeout": 30000 if since else 0, "filter": flt, **({"since": since} if since else {})}
            j = mx("GET", "/_matrix/client/v3/sync?" + urllib.parse.urlencode(q))
            first = since is None
            since = j.get("next_batch")
            for rid in (j.get("rooms", {}).get("invite") or {}):
                try:
                    mx("POST", f"/_matrix/client/v3/rooms/{urllib.parse.quote(rid)}/join", json={})
                    _dm_rooms.add(rid)
                    _say(rid, "Hello! " + HELP)
                except RuntimeError:
                    pass
            for rid, r in (j.get("rooms", {}).get("join") or {}).items():
                summ = r.get("summary") or {}
                if summ.get("m.joined_member_count", 3) <= 2 and summ.get("m.joined_member_count") is not None:
                    _dm_rooms.add(rid)
                if first:
                    continue                       # don't answer old messages after a restart
                for ev in (r.get("timeline", {}).get("events") or []):
                    if ev.get("type") == "m.room.message":
                        try:
                            _handle(ev, rid, last, names)
                        except Exception as e:
                            log.warning("chat bot: %s", e)
        except Exception as e:
            log.warning("chat bot loop: %s", e)
            time.sleep(15)
