"""Workflow studio — reminders, alert routing, reports and follow-ups that run on n8n. Owner only.

n8n decides WHEN and IN WHICH ORDER; the dashboard decides WHAT and WHO. A flow's key (one per flow, new at every save) can only fire that
one flow: the text, the people and the report live here, never in n8n. AD, sign-in and lockout work is not offered, so n8n never holds an
admin password. What each person receives is put together with that person's own rights (divs.as_person, authz.can), so a wrong name on
the list cannot send one division's data to another.

n8n calls  POST /api/flow-hook/<id>/<check|deliver>  with X-Flow-Key; nginx lets only the n8n machine through."""
import hashlib
import hmac
import logging
import re
import secrets
import threading
import time
from collections import deque
from datetime import datetime, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text, delete, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S
from . import authz, config, divs, gw, inventory, live, teams
from .auth import audit, client_ip, current
from .crypt import EncText
from .db import Base, get_db, session_scope
from .models import Department, User, now
from .personal import notify

log = logging.getLogger("nexus.flows")
router = APIRouter(prefix="/api/flows")
hook = APIRouter(prefix="/api/flow-hook")
N8N = S.url("automation", "N8N_URL", "http://127.0.0.1:5678")
BACK = (S.get("automation", "CALLBACK_URL") or S.public_url).rstrip("/") + "/app/api/flow-hook"             # the address n8n uses to reach this server
SEV = {"critical": 0, "warning": 1, "info": 2}
MAX_PEOPLE = 400

TEMPLATES = [
    {"key": "reminder", "name": "Reminder", "icon": "bell", "text": "Sends a message to people on fixed days. For example: hand in timesheets every Thursday.", "trigger": "schedule",
     "fields": ["schedule", "title", "text", "audience"]},
    {"key": "alert", "name": "Alert routing", "icon": "alert", "text": "When something breaks, waits a few minutes and tells the right people, only if it is still broken.", "trigger": "alert",
     "fields": ["severity", "categories", "wait", "audience"]},
    {"key": "report", "name": "Report", "icon": "file-text", "text": "A short summary on fixed days. Each person gets only what they may see.", "trigger": "schedule",
     "fields": ["schedule", "report", "audience"]},
    {"key": "followup", "name": "Request follow-up", "icon": "clock", "text": "Requests that wait too long: reminds the person who has to decide.", "trigger": "schedule",
     "fields": ["schedule", "hours", "audience"]},
    {"key": "inbound", "name": "Message from another system", "icon": "zap", "text": "Gives you a web address. What a machine or program on the network sends there arrives as a message.", "trigger": "webhook",
     "fields": ["title", "audience"]},
]
KEYS = {t["key"]: t for t in TEMPLATES}
REPORTS = {"it": "IT health: open alerts, services, storage and backups", "requests": "Open and overdue requests", "expiry": "Documents that expire in the next 30 days"}


class Flow(Base):
    __tablename__ = "flows"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    template: Mapped[str] = mapped_column(String(24))
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=False)
    removed: Mapped[bool] = mapped_column(Boolean, default=False)
    n8n_id: Mapped[str] = mapped_column(String(64), default="")
    n8n_version: Mapped[str] = mapped_column(String(64), default="")       # as we saved it: anything else = edited by hand in n8n
    key_hash: Mapped[str] = mapped_column(String(64), default="")
    path: Mapped[str] = mapped_column(EncText, default="")                 # the secret part of the n8n web address
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FlowRun(Base):
    __tablename__ = "flow_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    flow_id: Mapped[int] = mapped_column(Integer, index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    test: Mapped[bool] = mapped_column(Boolean, default=False)
    sent: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[str] = mapped_column(Text, default="")


def _owner(p: authz.Principal = Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Only the owner can build workflows.")
    return p


# ------------------------------------------------------------------ what the owner fills in
class Schedule(BaseModel):
    every: str = Field("week", pattern="^(hour|day|workday|week|month)$")
    time: str = Field("09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    weekday: int = Field(1, ge=0, le=6)              # 0 = Sunday
    day: int = Field(1, ge=1, le=28)

    def cron(self):
        h, m = (int(x) for x in self.time.split(":"))
        return {"hour": f"{m} * * * *", "day": f"{m} {h} * * *", "workday": f"{m} {h} * * 1-5", "week": f"{m} {h} * * {self.weekday}", "month": f"{m} {h} {self.day} * *"}[self.every]


class Audience(BaseModel):
    people: list[str] = Field(default_factory=list, max_length=MAX_PEOPLE)
    roles: list[str] = Field(default_factory=list, max_length=8)
    divisions: list[str] = Field(default_factory=list, max_length=8)
    departments: list[str] = Field(default_factory=list, max_length=40)


class Config(BaseModel):
    schedule: Schedule = Field(default_factory=Schedule)
    title: str = Field("", max_length=160)
    text: str = Field("", max_length=1500)
    severity: str = Field("critical", pattern="^(critical|warning|info)$")
    categories: list[str] = Field(default_factory=list, max_length=30)
    wait: int = Field(5, ge=0, le=240)               # minutes
    report: str = Field("requests", pattern="^(it|requests|expiry)$")
    hours: int = Field(48, ge=1, le=720)
    audience: Audience = Field(default_factory=Audience)


class FlowIn(BaseModel):
    template: str
    name: str = Field(min_length=2, max_length=120)
    config: Config
    overwrite: bool = False                          # replace changes made by hand in n8n


def _check(b: FlowIn):
    if b.template not in KEYS:
        raise HTTPException(400, "Unknown template.")
    if b.template in ("reminder", "inbound") and not b.config.title.strip():
        raise HTTPException(400, "Write the title of the message.")
    a = b.config.audience
    if b.template != "followup" and not (a.people or a.roles or a.divisions or a.departments):
        raise HTTPException(400, "Choose who gets it.")


def _audience(db: DB, a: dict) -> list:
    """The people of a flow, as they are today: leavers drop out by themselves."""
    names, roles = {x.lower() for x in a.get("people") or []}, set(a.get("roles") or [])
    dv, dp, out = set(a.get("divisions") or []), set(a.get("departments") or []), []
    for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True)).order_by(User.username)):
        if authz.SERVICE_ACCOUNT.search(u.username):
            continue
        div, dept = (u.division or "company").lower(), u.department.key if u.department else ""
        hit = u.username.lower() in names or ((dv or dp) and (not dv or div in dv) and (not dp or dept in dp))
        if hit or roles:
            p = authz.principal(db, u)
            if hit or p.role in roles:
                out.append(p)
    return out[:MAX_PEOPLE]


# ------------------------------------------------------------------ what a flow does
def _open_alerts():
    return {i["key"]: i for i in live.alerts_data().get("items") or []}


def _clean(s, n):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", str(s or "")).strip()[:n]


def _overdue(db, p, hours):
    from . import workflows as wf
    rows = db.scalars(select(wf.WfRequest).where(wf.WfRequest.status == "open", wf.WfRequest.step_since < now() - timedelta(hours=hours)).order_by(wf.WfRequest.step_since).limit(500)).all()
    return [r for r in rows if wf.can_act(db, p, r)]


def _report(db, p, kind):
    """(title, text) with this person's own rights, or None when there is nothing they may see."""
    if kind == "it":
        if not authz.can(p, "feature:alerts"):
            return None
        d = live.alerts_data()
        c, items = d.get("counts") or {}, sorted(d.get("items") or [], key=lambda i: SEV.get(i.get("sev"), 9))
        return (f"IT health: {c.get('critical', 0)} critical, {c.get('warning', 0)} warnings", "\n".join(f"• {i['title']}" for i in items[:8]) or "Everything is fine.")
    if kind == "requests":
        from . import workflows as wf
        cx = wf._Ctx(db, p)
        rows = [r for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.status == "open").order_by(wf.WfRequest.step_since).limit(1000)) if wf.can_view(db, p, r, cx)]
        if not rows:
            return None
        late = [r for r in rows if wf._brief(r)["overdue"]]
        return f"{len(rows)} open request{'s' if len(rows) != 1 else ''}, {len(late)} overdue", "\n".join(f"• {r.ref} {r.title}"[:120] for r in (late or rows)[:8])
    from . import registers
    with divs.as_person(db, p):
        rows = registers.items(scope="all", kind="", within=30, archived=False, p=p, db=db)["items"]
    if not rows:
        return None
    return f"{len(rows)} document{'s' if len(rows) != 1 else ''} to renew", "\n".join(f"• {x['kind']} of {x['owner_name'] or 'the company'}: {x['expires']}" for x in rows[:8])


def _deliver(db, f: Flow, body: dict, only=None) -> tuple[int, str]:
    """Send it. Returns (how many people, what happened)."""
    c = f.config or {}
    who = [only] if only else _audience(db, c.get("audience") or {})
    if f.template == "alert":
        a = _open_alerts().get(str(body.get("key") or "")) if not only else next(iter(_open_alerts().values()), {"title": "Example: a server is down", "detail": "", "sev": "critical"})
        if not a:
            return 0, "solved before anyone had to know"
        who = [p for p in who if authz.can(p, "feature:alerts")]
        notify(db, [p.username for p in who], "warning", a["title"], _clean(a.get("detail"), 400), a.get("link") or "/alerts")
        return len(who), a["title"]
    if f.template == "report":
        n = 0
        for p in who:
            r = _report(db, p, c.get("report"))
            if r:
                notify(db, [p.username], "report", r[0], r[1], {"it": "/alerts", "requests": "/requests", "expiry": "/expiry"}[c.get("report")])
                n += 1
        return n, REPORTS.get(c.get("report"), "") + (f"; {len(who) - n} had nothing to see" if len(who) > n else "")
    if f.template == "followup":
        n, late = 0, set()
        everyone = [only] if only else _audience(db, {"divisions": [*inventory.DIVISIONS]})
        extra = {p.username.lower() for p in who}
        for p in everyone:
            rows = _overdue(db, p, int(c.get("hours") or 48))
            if rows and (not p.superadmin or p.username.lower() in extra or only):
                late |= {r.ref for r in rows}
                notify(db, [p.username], "request", f"{len(rows)} request{'s wait' if len(rows) != 1 else ' waits'} for you", "\n".join(f"• {r.ref} {r.title}"[:120] for r in rows[:8]), "/requests")
                n += 1
        return n, f"{len(late)} late request{'s' if len(late) != 1 else ''}"
    title = c.get("title") or f.name
    text = c.get("text") or ""
    if f.template == "inbound":
        text = _clean(body.get("text") or body.get("message"), 1000)
        title = f"{title}: {_clean(body.get('title'), 100)}" if body.get("title") else title
        if not text and not body.get("title") and not only:
            return 0, "the message was empty"
    notify(db, [p.username for p in who], "info", title, text or "Test message.", "/inbox")
    return len(who), title


def _log(db, f, ok, sent, detail, test=False):
    db.add(FlowRun(flow_id=f.id, ok=ok, sent=sent, detail=_clean(detail, 400), test=test))
    old = db.scalar(select(FlowRun.id).where(FlowRun.flow_id == f.id).order_by(FlowRun.id.desc()).offset(200).limit(1))
    if old:
        db.execute(delete(FlowRun).where(FlowRun.flow_id == f.id, FlowRun.id <= old))


# ------------------------------------------------------------------ the n8n side
def _n8n(method, path, **kw):
    r = gw.call("n8n", method, path, **kw)
    if r.status_code >= 400:
        try:
            m = r.json().get("message")
        except ValueError:
            m = ""
        raise HTTPException(502, f"n8n refused it: {str(m or r.status_code)[:200]}")
    return r.json() if r.content else {}


def _build(f: Flow, key: str) -> dict:
    """The n8n workflow: trigger, for alerts a wait and a check, then one call back to the dashboard."""
    c, t = f.config, f.template

    def call(name, what, x):
        return {"name": name, "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [x, 300], "id": secrets.token_hex(8), "retryOnFail": True, "maxTries": 3, "waitBetweenTries": 5000,
                "parameters": {"method": "POST", "url": f"{BACK}/{f.id}/{what}", "sendHeaders": True,
                               "headerParameters": {"parameters": [{"name": "X-Flow-Key", "value": key}, {"name": "Host", "value": S.home_url.split("://", 1)[-1]}]},
                               "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify($json.body ?? $json) }}", "options": {"allowUnauthorizedCerts": True, "timeout": 60000}}}
    if t in ("alert", "inbound"):
        first = {"name": "When it happens", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [200, 300], "id": secrets.token_hex(8), "webhookId": f.path,
                 "parameters": {"httpMethod": "POST", "path": f.path, "responseMode": "onReceived", "options": {}}}
    else:
        first = {"name": "On schedule", "type": "n8n-nodes-base.scheduleTrigger", "typeVersion": 1.2, "position": [200, 300], "id": secrets.token_hex(8),
                 "parameters": {"rule": {"interval": [{"field": "cronExpression", "expression": Schedule(**c["schedule"]).cron()}]}}}
    chain = [first]
    if t == "alert":
        if c.get("wait"):
            chain.append({"name": "Wait", "type": "n8n-nodes-base.wait", "typeVersion": 1.1, "position": [420, 300], "id": secrets.token_hex(8), "webhookId": secrets.token_hex(16),
                          "parameters": {"amount": int(c["wait"]), "unit": "minutes"}})
        chain += [call("Still open?", "check", 640),
                  {"name": "Only if still open", "type": "n8n-nodes-base.if", "typeVersion": 2.2, "position": [860, 300], "id": secrets.token_hex(8),
                   "parameters": {"conditions": {"options": {"caseSensitive": True, "typeValidation": "loose", "version": 2}, "combinator": "and",
                                                 "conditions": [{"id": secrets.token_hex(8), "leftValue": "={{ $json.go }}", "rightValue": "", "operator": {"type": "boolean", "operation": "true", "singleValue": True}}]}}}]
    chain.append(call("Tell the people", "deliver", 1080))
    links = {a["name"]: {"main": [[{"node": b["name"], "type": "main", "index": 0}]]} for a, b in zip(chain, chain[1:])}
    return {"name": f"NEXUS-GRID · {f.name}"[:120], "nodes": chain, "connections": links, "settings": {"executionOrder": "v1", "timezone": str(teams.tz()), "saveManualExecutions": True}}


def _push(db, f: Flow, overwrite=False):
    """Save the flow in n8n with a fresh key and switch it as wanted."""
    if f.n8n_id and not overwrite:
        cur = _n8n("GET", f"/workflows/{f.n8n_id}")
        if f.n8n_version and str(cur.get("versionId") or "") != f.n8n_version:
            raise HTTPException(409, "This workflow was changed by hand in n8n. Saving here replaces those changes.")
    key = secrets.token_urlsafe(32)
    f.path = f.path or secrets.token_urlsafe(24)
    w = _build(f, key)
    r = _n8n("PUT", f"/workflows/{f.n8n_id}", json=w) if f.n8n_id else _n8n("POST", "/workflows", json=w)
    f.n8n_id, f.key_hash, f.updated_at = str(r.get("id") or f.n8n_id), hashlib.sha256(key.encode()).hexdigest(), now()
    db.flush()
    r = _n8n("POST", f"/workflows/{f.n8n_id}/{'activate' if f.active else 'deactivate'}")
    f.n8n_version = str(_n8n("GET", f"/workflows/{f.n8n_id}").get("versionId") or "")


# ------------------------------------------------------------------ the owner's API
def _view(db, f: Flow):
    last = db.scalar(select(FlowRun).where(FlowRun.flow_id == f.id).order_by(FlowRun.id.desc()).limit(1))
    return {"id": f.id, "name": f.name, "template": f.template, "config": f.config, "active": f.active, "n8n_id": f.n8n_id, "created_by": f.created_by, "updated_at": f.updated_at.isoformat(),
            "people": len(_audience(db, (f.config or {}).get("audience") or {})) if f.template != "followup" else None,
            "url": f"{N8N}/webhook/{f.path}" if f.template == "inbound" else "", "last": _run(last) if last else None}


def _run(r: FlowRun):
    return {"at": r.at.isoformat(), "ok": r.ok, "test": r.test, "sent": r.sent, "detail": r.detail}


def _get(db, fid) -> Flow:
    f = db.get(Flow, fid)
    if not f or f.removed:
        raise HTTPException(404, "This workflow doesn't exist.")
    return f


@router.get("")
def listing(p=Depends(_owner), db: DB = Depends(get_db)):
    try:
        _n8n("GET", "/workflows", params={"limit": 1})
        engine = {"ok": True, "error": ""}
    except HTTPException as e:
        engine = {"ok": False, "error": str(e.detail)}
    return {"items": [_view(db, f) for f in db.scalars(select(Flow).where(Flow.removed.is_(False)).order_by(Flow.name))], "templates": TEMPLATES, "engine": engine, "editor": "/n8n/",
            "options": {"reports": [{"key": k, "name": v} for k, v in REPORTS.items()], "divisions": [{"key": k, "name": v} for k, v in inventory.DIVISIONS.items()],
                        "departments": [{"key": d.key, "name": d.name} for d in db.scalars(select(Department).order_by(Department.sort, Department.name))],
                        "roles": [{"key": k, "name": authz.ROLE_LABELS.get(k, k)} for k in ("admin", "siteadmin", "viewer")],
                        "categories": [{"key": k, "name": v} for k, v in (live.alerts_data().get("cats") or {}).items()]}}


@router.post("")
def create(b: FlowIn, req: Request, p=Depends(_owner), db: DB = Depends(get_db)):
    _check(b)
    f = Flow(name=b.name.strip(), template=b.template, config=b.config.model_dump(), created_by=p.username, active=False)
    db.add(f)
    db.flush()
    _push(db, f)
    audit(db, p.username, "flow.create", f.name, {"id": f.id, "template": f.template}, client_ip(req))
    db.commit()
    return _view(db, f)


@router.put("/{fid}")
def save(fid: int, b: FlowIn, req: Request, p=Depends(_owner), db: DB = Depends(get_db)):
    f = _get(db, fid)
    if b.template != f.template:
        raise HTTPException(400, "The kind of workflow can't be changed. Make a new one.")
    _check(b)
    f.name, f.config = b.name.strip(), b.config.model_dump()
    _push(db, f, b.overwrite)
    audit(db, p.username, "flow.save", f.name, {"id": f.id}, client_ip(req))
    db.commit()
    return _view(db, f)


class OnIn(BaseModel):
    on: bool


@router.post("/{fid}/switch")
def switch(fid: int, b: OnIn, req: Request, p=Depends(_owner), db: DB = Depends(get_db)):
    f = _get(db, fid)
    _n8n("POST", f"/workflows/{f.n8n_id}/{'activate' if b.on else 'deactivate'}")
    f.active = b.on
    audit(db, p.username, "flow.on" if b.on else "flow.off", f.name, {"id": f.id}, client_ip(req))
    db.commit()
    return _view(db, f)


@router.post("/{fid}/test")
def test(fid: int, p=Depends(_owner), db: DB = Depends(get_db)):
    """Send it once, only to the owner."""
    f = _get(db, fid)
    n, what = _deliver(db, f, {}, only=p)
    _log(db, f, True, n, what, test=True)
    db.commit()
    return {"ok": True, "sent": n, "message": "Sent to you. Look in your inbox." if n else f"Nothing to send right now ({what})."}


@router.get("/{fid}/runs")
def runs(fid: int, p=Depends(_owner), db: DB = Depends(get_db)):
    f = _get(db, fid)
    try:
        ex = [{"id": str(x["id"]), "status": x.get("status"), "at": x.get("startedAt")} for x in _n8n("GET", "/executions", params={"workflowId": f.n8n_id, "limit": 20}).get("data") or []]
    except HTTPException:
        ex = []
    return {"items": [_run(r) for r in db.scalars(select(FlowRun).where(FlowRun.flow_id == fid).order_by(FlowRun.id.desc()).limit(50))], "engine": ex}


@router.delete("/{fid}")
def remove(fid: int, req: Request, p=Depends(_owner), db: DB = Depends(get_db)):
    """Off and out of the list. The workflow itself stays in n8n, switched off, with a key that no longer works."""
    f = _get(db, fid)
    try:
        _n8n("POST", f"/workflows/{f.n8n_id}/deactivate")
    except HTTPException as e:
        log.warning("flow %s: %s", fid, e.detail)
    f.active, f.removed, f.key_hash = False, True, ""
    audit(db, p.username, "flow.remove", f.name, {"id": f.id}, client_ip(req))
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ n8n calls back
_recent: dict[int, deque] = {}


@hook.post("/{fid}/{what}")
async def fire(fid: int, what: str, req: Request, db: DB = Depends(get_db)):
    from starlette.concurrency import run_in_threadpool
    raw = await req.body()
    f = await run_in_threadpool(db.get, Flow, fid)
    ok = bool(f and f.key_hash) and hmac.compare_digest(hashlib.sha256(req.headers.get("x-flow-key", "").encode()).hexdigest(), f.key_hash)
    if not ok or f.removed or not f.active or what not in ("check", "deliver"):
        raise HTTPException(404)
    if len(raw) > 64_000:
        raise HTTPException(413)
    q = _recent.setdefault(fid, deque(maxlen=60))
    if len(q) == 60 and time.time() - q[0] < 3600:
        raise HTTPException(429, "This workflow ran 60 times in the last hour.")
    q.append(time.time())
    import json
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        body = {"text": raw.decode("utf-8", "replace")}
    body = body if isinstance(body, dict) else {}
    return await run_in_threadpool(_fire, db, f, what, body)


def _fire(db, f, what, body):
    if what == "check":
        return {"go": str(body.get("key") or "") in _open_alerts(), "key": str(body.get("key") or "")[:300]}
    try:
        n, detail = _deliver(db, f, body)
        _log(db, f, True, n, detail)
        db.commit()
        return {"ok": True, "sent": n}
    except Exception as e:
        db.rollback()
        log.exception("flow %s", f.id)
        _log(db, f, False, 0, f"{type(e).__name__}: {e}")
        db.commit()
        raise HTTPException(500, "The dashboard could not send it.")


# ------------------------------------------------------------------ the dashboard's alerts go to n8n
def on_alerts(fresh: list):
    """Called by push.tick with the alerts that have just appeared. Only the alert's own name leaves the dashboard."""
    if fresh:
        threading.Thread(target=_send_alerts, args=(fresh,), daemon=True).start()


def _send_alerts(fresh):
    try:
        with session_scope() as db:
            flows = [(f.path, f.config or {}) for f in db.scalars(select(Flow).where(Flow.template == "alert", Flow.active.is_(True), Flow.removed.is_(False)))]
        for path, c in flows:
            for a in fresh[:20]:
                if SEV.get(a.get("sev"), 9) <= SEV.get(c.get("severity"), 0) and (not c.get("categories") or a.get("cat") in c["categories"]):
                    httpx.post(f"{N8N}/webhook/{path}", json={"key": a["key"], "sev": a.get("sev")}, timeout=15)
    except Exception:
        log.exception("alerts to n8n")
