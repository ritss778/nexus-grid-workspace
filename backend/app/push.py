"""Phone push through our own ntfy server (docker, 127.0.0.1:8311; phones reach it as https://push.example.com).

Each person who turns it on gets their own ntfy user (g-<username>) that may only READ their own random topic. The dashboard
publishes with its admin token (/etc/nexus-grid/credentials/ntfy.env). What gets pushed:
  * bell alerts (only to people allowed to see them: feature:alerts), filtered by their own settings — lowest severity,
    hidden categories, muted kinds, quiet hours (critical can still come through);
  * their personal notices (bills, forms, reviews, birthdays…).
The ntfy password is shown once when it is created (or reset) and never stored by the dashboard."""
import json, logging, os, re, secrets, time
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import segno
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, live
from .auth import audit, current
from .db import get_db, session_scope
from .models import Notice, User, UserPrefs

log = logging.getLogger("nexus.push")
router = APIRouter(prefix="/api/push")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
_cred = os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials")


def _cfg():
    e = {}
    try:
        for ln in open(os.path.join(_cred, "ntfy.env")):
            if "=" in ln and not ln.lstrip().startswith("#"):
                k, v = ln.strip().split("=", 1)
                e[k] = v
    except OSError:
        pass
    return e.get("NTFY_URL", "http://127.0.0.1:8311").rstrip("/"), e.get("NTFY_PUBLIC", "https://push.example.com").rstrip("/"), e.get("NTFY_TOKEN", "")


_http = httpx.Client(timeout=10)


def _ntfy(method, path, body=None):
    url, _, tok = _cfg()
    if not tok:
        raise HTTPException(503, "The push server isn't connected yet.")
    r = _http.request(method, url + path, headers={"Authorization": "Bearer " + tok}, content=json.dumps(body) if body is not None else None)
    if r.status_code >= 400 and not (method == "DELETE" and (r.status_code == 404 or "does not exist" in r.text)):
        raise HTTPException(502, f"Push server said {r.status_code}: {r.text[:160]}")
    return r


DEFAULTS = {"enabled": True, "alerts": True, "notices": True, "min": "warning", "cats": [], "rules": [],
            "quiet": {"on": False, "from": "22:00", "to": "07:00"}, "crit_through": True}
SEV_RANK = {"critical": 0, "warning": 1, "info": 2}


def _get(db: DB, uid: int):
    row = db.get(UserPrefs, uid)
    return row, ((row.data or {}).get("push") if row else None)


def _put(db: DB, uid: int, push):
    row = db.get(UserPrefs, uid) or UserPrefs(user_id=uid, data={})
    data = dict(row.data or {})
    if push is None:
        data.pop("push", None)
    else:
        data["push"] = push
    row.data = data
    db.add(row)
    db.commit()


def _nuser(username):
    return "g-" + re.sub(r"[^a-z0-9._-]", "", username.lower())[:40]


def _qr(text):
    return segno.make(text, error="m").svg_inline(scale=5, dark="#0b1020", light="#ffffff", border=2)


def _view(p, push, public):
    if not push:
        return {"on": False, "server": public, "can_alerts": authz.can(p, "feature:alerts")}
    deep = f"ntfy://{public.split('://', 1)[1]}/{push['topic']}"
    return {"on": True, "server": public, "topic": push["topic"], "user": push["user"], "deep_link": deep, "web": f"{public}/{push['topic']}",
            "qr": _qr(deep), "settings": {k: push.get(k, v) for k, v in DEFAULTS.items()}, "since": push.get("since"),
            "last": push.get("last"), "sent": push.get("sent", 0), "can_alerts": authz.can(p, "feature:alerts")}


_reach = {"t": 0, "v": None}


def _reachable():
    """Can a phone reach the push server from the internet? (Cloudflare Tunnel hostname, checked at most every 5 min.)"""
    if time.time() - _reach["t"] > 300:
        try:
            r = httpx.get(_cfg()[1] + "/v1/health", timeout=5, follow_redirects=False)
            _reach["v"] = r.status_code == 200 and r.json().get("healthy") is True
        except Exception:
            _reach["v"] = False
        _reach["t"] = time.time()
    return _reach["v"]


@router.get("")
def status(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _, push = _get(db, p.id)
    out = _view(p, push, _cfg()[1])
    if p.superadmin:
        out["reachable"] = _reachable()
        rows = db.execute(select(User.username, User.display_name, UserPrefs.data).join(UserPrefs, UserPrefs.user_id == User.id)).all()
        out["people"] = sorted([{"username": u, "name": n, "alerts": (d.get("push") or {}).get("alerts"), "last": (d.get("push") or {}).get("last"),
                                 "sent": (d.get("push") or {}).get("sent", 0)} for u, n, d in rows if (d or {}).get("push")], key=lambda x: x["name"] or x["username"])
    return out


@router.post("/setup")
def setup(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Create (or reset) this person's ntfy login. The password is in this one answer only."""
    _, push = _get(db, p.id)
    nu, pw = _nuser(p.username), secrets.token_urlsafe(18)
    topic = (push or {}).get("topic") or "nexus-" + secrets.token_hex(10)
    _ntfy("DELETE", "/v1/users", {"username": nu})
    _ntfy("POST", "/v1/users", {"username": nu, "password": pw})
    _ntfy("PUT", "/v1/users/access", {"username": nu, "topic": topic, "permission": "read-only"})
    new = {**DEFAULTS, **(push or {}), "topic": topic, "user": nu, "since": (push or {}).get("since") or int(time.time())}
    _put(db, p.id, new)
    audit(db, p.username, "push.setup", nu)
    db.commit()
    out = _view(p, new, _cfg()[1])
    out["password"] = pw
    return out


class SettingsIn(BaseModel):
    enabled: bool = True
    alerts: bool = True
    notices: bool = True
    min: str = "warning"
    cats: list[str] = []
    rules: list[str] = []
    quiet: dict = {}
    crit_through: bool = True


@router.put("/settings")
def settings(body: SettingsIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _, push = _get(db, p.id)
    if not push:
        raise HTTPException(409, "Turn phone alerts on first.")
    if body.min not in SEV_RANK:
        raise HTTPException(400, "Bad severity.")
    q = {"on": bool(body.quiet.get("on")), "from": str(body.quiet.get("from") or "22:00")[:5], "to": str(body.quiet.get("to") or "07:00")[:5]}
    push.update(enabled=body.enabled, alerts=body.alerts, notices=body.notices, min=body.min, cats=[c[:32] for c in body.cats][:20],
                rules=[r[:64] for r in body.rules][:100], quiet=q, crit_through=body.crit_through)
    _put(db, p.id, push)
    return {"ok": True}


@router.post("/test")
def test(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _, push = _get(db, p.id)
    if not push:
        raise HTTPException(409, "Turn phone alerts on first.")
    _send(push["topic"], "NEXUS-GRID · test", "Phone alerts work on this device.", "default", ["white_check_mark"], "/")
    return {"ok": True}


@router.delete("")
def off(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _, push = _get(db, p.id)
    if push:
        _ntfy("DELETE", "/v1/users", {"username": push["user"]})
        _put(db, p.id, None)
        audit(db, p.username, "push.off", push["user"])
        db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- sending
def _send(topic, title, message, priority="default", tags=None, click=""):
    _, public, _ = _cfg()
    home = S.home_url
    body = {"topic": topic, "title": title[:200], "message": (message or " ")[:1500], "priority": {"critical": 5, "warning": 4, "info": 3}.get(priority, 3) if priority in SEV_RANK else 3,
            "tags": tags or []}
    if click:
        body["click"] = click if click.startswith("http") else home + click
    _ntfy("POST", "/", body)


def _mins(t):
    try:
        h, m = str(t).split(":")[:2]
        return int(h) * 60 + int(m)
    except ValueError:
        return 0


def _quiet(push):
    q = push.get("quiet") or {}
    if not q.get("on"):
        return False
    n = datetime.now(TZ)
    n = n.hour * 60 + n.minute
    a, b = _mins(q.get("from")), _mins(q.get("to"))
    return a <= n < b if a <= b else (n >= a or n < b)


def _wants(push, a):
    if not push.get("enabled", True) or not push.get("alerts", True):
        return False
    if SEV_RANK.get(a.get("sev"), 2) > SEV_RANK.get(push.get("min", "warning"), 1):
        return False
    if a.get("cat") in (push.get("cats") or []) or (a.get("rule") and a["rule"] in (push.get("rules") or [])):
        return False
    if _quiet(push) and not (push.get("crit_through", True) and a.get("sev") == "critical"):
        return False
    return True


_state = {"keys": None, "notice": None}


def _subscribers(db: DB):
    out = []
    for u, d in db.execute(select(User, UserPrefs.data).join(UserPrefs, UserPrefs.user_id == User.id)).all():
        push = (d or {}).get("push")
        if push and push.get("topic") and u.enabled:
            out.append((u, push))
    return out


def _mark(db: DB, uid, n):
    row = db.get(UserPrefs, uid, with_for_update=True, populate_existing=True)       # a person may be saving their settings right now
    data = dict(row.data or {})
    push = dict(data.get("push") or {})
    push["last"], push["sent"] = int(time.time()), push.get("sent", 0) + n
    data["push"] = push
    row.data = data
    db.add(row)


def tick():
    with session_scope() as db:
        subs = _subscribers(db)
        # personal notices: everything newer than what we saw last time
        new = db.scalars(select(Notice).where(Notice.id > _state["notice"]).order_by(Notice.id)).all() if _state["notice"] is not None else []
        if _state["notice"] is None:
            _state["notice"] = db.scalar(select(func.max(Notice.id))) or 0
        elif new:
            by = {u.username.lower(): (u, push) for u, push in subs}
            for n in new:
                hit = by.get(n.username)
                if hit and hit[1].get("enabled", True) and hit[1].get("notices", True):
                    try:
                        _send(hit[1]["topic"], n.title, n.body or "Open the dashboard for details.", "info", ["bell"], n.link or "/inbox")
                        _mark(db, hit[0].id, 1)
                    except Exception as e:
                        log.warning("push notice: %s", e)
            _state["notice"] = new[-1].id
        # bell alerts: only the ones that just appeared
        alert_subs = [(u, push) for u, push in subs if push.get("alerts", True)]
        d = live.alerts_data()
        items = d.get("items") or []
        keys = {i["key"] for i in items}
        if _state["keys"] is None:                  # first run after a restart: remember what is already open, send nothing
            _state["keys"] = keys
            return
        fresh = [i for i in items if i["key"] not in _state["keys"]]
        _state["keys"] = keys
        if not fresh:
            return
        from . import flows
        flows.on_alerts(fresh)                      # alert routing of the workflow studio (n8n)
        cats = d.get("cats") or {}
        from . import notifyhub
        notifyhub.alerts(fresh, cats)                # browsers, the KILO-Workspace app and KILO-Shell
        for u, push in alert_subs:
            if not authz.can(authz.principal(db, u), "feature:alerts"):
                continue
            mine = [a for a in fresh if _wants(push, a)]
            for a in mine[:5]:
                try:
                    tag = {"critical": "rotating_light", "warning": "warning"}.get(a["sev"], "information_source")
                    _send(push["topic"], f"{a['title']}", f"{a.get('detail') or ''}\n{cats.get(a.get('cat'), '')}".strip(), a["sev"], [tag], a.get("link") or "/")
                except Exception as e:
                    log.warning("push alert: %s", e)
            if len(mine) > 5:
                try:
                    _send(push["topic"], f"+{len(mine) - 5} more alerts", "Open the bell on the dashboard to see them all.", "info", ["bell"], "/")
                except Exception:
                    pass
            if mine:
                _mark(db, u.id, min(len(mine), 6))


def loop():
    time.sleep(60)
    while True:
        try:
            if _cfg()[2]:
                tick()
        except Exception as e:
            log.warning("push loop: %s", e)
        time.sleep(45)
