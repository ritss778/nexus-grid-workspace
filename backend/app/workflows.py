"""Requests & approvals — one engine for every company workflow (cash, expenses, HR letters, purchasing, travel, transport,
plant-floor safety …). A workflow is DATA (a definition), not code, so managers add or change workflows without a release.

Definition (JSON, table wf_definitions):
  key, name, category, icon, description, prefix (reference numbers, e.g. CASH-2026-0001),
  start:   who may raise it   — an assignee spec (below); {"all": true} = everybody
  viewers: who may read every request of this kind (e.g. Accounts for cash) — an assignee spec
  fields:  the form — [{key, label, type, required, options, help, min, max}]
           types: text · textarea · number · money · date · datetime · time · select · multiselect · checkbox · person · file · vehicle · driver
  title:   template for the request's one-line title, e.g. "{amount} {currency} — {purpose}"
  amount:  key of the money field (for reports and amount rules)
  steps:   [{key, name, kind: approve|act|confirm, who: <spec>, when: <rule>, sla_hours, escalate: <spec>,
             notify: "text for the requester when this step starts", fields: [...the actor fills these...],
             actions: [{key, label, outcome: next|reject|back|done, style, comment: required|optional, hook}]}]
           kind "approve" defaults to Approve / Reject / Send back; "confirm" is done by the requester (e.g. "I collected the cash").

Assignee spec (any match counts): {"all": true} · {"requester": true} · {"users": [...]} · {"groups": [...]} · {"titles": ["cashier"]}
  (job-title keyword) · {"group_templates": ["HR {division}"]} ({division} = the requester's division) · {"managers": true}
  (the line manager, else the division's manager groups — roles.manager_group_prefix) · {"areas": ["feature:fleet_admin"]} (a dashboard permission). Nobody matches → superadmins.
Rule (when): {"field": "amount", "op": ">", "value": 500} · {"all": [...]} · {"any": [...]} · ops = == != > >= < <= in contains empty set.

Every change notifies the people concerned (inbox + phone push), lands in the audit log, and is POSTed to the n8n webhook in the
"wf_webhook" setting so anything can be automated further. Overdue steps are reminded and escalated by loop().
"""
import base64, binascii, csv, logging, re, threading, time
from datetime import date, datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, config, teams
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import Setting, User, now
from .crypt import EncBytes, EncJSON, EncText

log = logging.getLogger("nexus.wf")
router = APIRouter(prefix="/api/wf")
_http = httpx.Client(timeout=8)
ADMIN_AREA = "feature:workflows_admin"
MAX_FILE = 12 * 2**20
FIELD_TYPES = {"text", "textarea", "number", "money", "date", "datetime", "time", "select", "multiselect", "checkbox", "person", "file", "vehicle", "driver", "stock_lines"}
OUTCOMES = {"next", "reject", "back", "done"}


# ================================================================== tables
class WfDefinition(Base):
    __tablename__ = "wf_definitions"
    key: Mapped[str] = mapped_column(String(48), primary_key=True)
    spec: Mapped[dict] = mapped_column(JSON, default=dict)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    seq: Mapped[int] = mapped_column(Integer, default=0)          # last reference number used this year
    seq_year: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_by: Mapped[str] = mapped_column(String(128), default="")


class WfRequest(Base):
    __tablename__ = "wf_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    ref: Mapped[str] = mapped_column(String(32), index=True)
    def_key: Mapped[str] = mapped_column(String(48), index=True)
    requester: Mapped[str] = mapped_column(String(128), index=True)
    requester_name: Mapped[str] = mapped_column(String(256), default="")
    division: Mapped[str] = mapped_column(String(32), default="")
    department: Mapped[str] = mapped_column(String(64), default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="")
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)   # open · returned · approved(done) · rejected · cancelled
    step: Mapped[int] = mapped_column(Integer, default=0)                         # index into the definition's steps (open/returned)
    step_since: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    escalated: Mapped[bool] = mapped_column(Boolean, default=False)
    spec: Mapped[dict] = mapped_column(JSON, default=dict)                        # the definition as it was when raised
    watchers: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WfEvent(Base):
    __tablename__ = "wf_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("wf_requests.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    actor: Mapped[str] = mapped_column(String(128), default="")
    actor_name: Mapped[str] = mapped_column(String(256), default="")
    step: Mapped[str] = mapped_column(String(64), default="")
    action: Mapped[str] = mapped_column(String(48), default="")
    label: Mapped[str] = mapped_column(String(128), default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[dict] = mapped_column(JSON, default=dict)


class WfFile(Base):
    __tablename__ = "wf_files"
    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("wf_requests.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(256))
    mime: Mapped[str] = mapped_column(String(128), default="application/octet-stream")
    size: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[bytes] = mapped_column(EncBytes)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WfDelegate(Base):
    """Out of office: while it runs, `to_user` may act on everything `username` could act on."""
    __tablename__ = "wf_delegates"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    to_user: Mapped[str] = mapped_column(String(128))
    until: Mapped[date] = mapped_column(DateTime(timezone=True))


class WfSchedule(Base):
    """A request raised automatically on a schedule (e.g. monthly petty-cash top-up, weekly vehicle check)."""
    __tablename__ = "wf_schedules"
    id: Mapped[int] = mapped_column(primary_key=True)
    def_key: Mapped[str] = mapped_column(String(48))
    requester: Mapped[str] = mapped_column(String(128), index=True)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    every: Mapped[str] = mapped_column(String(24), default="monthly:1")   # daily · weekdays · weekly:<0=Mon..6> · monthly:<1..28>
    hour: Mapped[int] = mapped_column(Integer, default=8)                 # local time (the organisation's timezone)
    next_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_ref: Mapped[str] = mapped_column(String(32), default="")
    created_by: Mapped[str] = mapped_column(String(128), default="")


# ================================================================== helpers
def _iso(d):
    return d.isoformat() if d else None


def _steps(spec):
    return [s for s in (spec.get("steps") or []) if isinstance(s, dict)]


AREA_NAMES = {"feature:fleet_admin": "Transport desk", "feature:workflows_admin": "Workflow admins"}


def _group_name(g: str) -> str:
    """A directory group as people read it (its name, with dashes as spaces)."""
    return g.replace("-", " ").replace("_", " ")


def _who_desc(w):
    """Who acts, in words people understand (the technical spec stays in the workflow editor)."""
    if not w:
        return "IT admins"
    if w.get("label"):
        return str(w["label"])
    parts = []
    if w.get("all"): parts.append("Everyone")
    if w.get("requester"): parts.append("You (the requester)")
    if w.get("fields"): parts.append("the person you named")
    if any(t in (teams.team("HR").get("group_templates") or []) for t in w.get("group_templates") or []) or "HR" in (w.get("titles") or []):
        parts.append("HR")
    if w.get("managers"): parts.append("your manager")
    for t in w.get("titles") or []:
        if t not in ("HR", "Manager", "HOD") and t not in parts:
            parts.append(t)
    for a in w.get("areas") or []:
        parts.append(AREA_NAMES.get(a, a))
    if not parts:
        parts = [_group_name(g) for g in (w.get("groups") or [])[:2]] + list(w.get("users") or [])[:2]
    seen, out = set(), []
    for x in parts:
        if x.lower() not in seen:
            seen.add(x.lower()); out.append(x)
    return " / ".join(out) or "IT admins"


def _div_title(d):
    return teams.division_title(d)


def covers(p, div: str) -> bool:
    """A job title or a department only counts inside the person's own divisions (one division's CFO is not another's). Head office staff,
    who have no division, count everywhere; so does anybody a step names explicitly."""
    from . import divs
    return not div or not p.division or divs.sees(p, div)


def _keeps(who, u, div) -> bool:
    """Is this person a storekeeper of the request's own division? who["keepers"] = {username: [divisions of their stores]}."""
    ds = ((who or {}).get("keepers") or {}).get(u)
    return ds is not None and (not div or div.lower() in ds)


def matches(p: authz.Principal, who: dict | None, req: WfRequest | None = None, requester_div: str = "") -> bool:
    """Does this person fit the assignee spec (for this request)?"""
    if not who:
        return p.superadmin
    u = p.username.lower()
    div = (req.division if req else requester_div) or ""
    if who.get("all"):
        return req is None or covers(p, req.division)
    if who.get("managers") and req is not None:          # the requester's line manager (HR record → AD manager) when known
        from .hr import line_managers
        lm = line_managers().get(req.requester, "")
        if lm:
            return u == lm
    if who.get("requester") and req is not None and req.requester == u:
        return True
    if req is not None and u in {str((req.data or {}).get(f) or "").lower() for f in who.get("fields") or []} - {""}:
        return True
    if u in {x.lower() for x in who.get("users") or []}:
        return True
    if _keeps(who, u, div):
        return True
    inside = req is None or covers(p, req.division)
    if inside and p.groups & {g.lower() for g in who.get("groups") or []}:
        return True
    if inside and any(t.lower() in (p.title or "").lower() for t in who.get("titles") or [] if t):
        return True
    for t in who.get("group_templates") or []:
        if "{division}" in t and not div:
            continue
        if t.replace("{division}", _div_title(div)).lower() in p.groups:
            return True
    if who.get("managers") and div and teams.is_division_manager(p.groups, div):
        return True
    if any(authz.can(p, a, "read") for a in who.get("areas") or [] if inside or a in GROUP_WIDE):
        return True
    return False


def _principal_for(db: DB, username: str):
    u = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
    return authz.principal(db, u) if u else None


def resolve(db: DB, who: dict | None, req: WfRequest | None) -> list[str]:
    """Everybody the spec names (for notices). One pass over the accounts — the company has a few hundred."""
    out = set()
    if who and who.get("managers") and req is not None:
        from .hr import line_managers
        lm = line_managers().get(req.requester, "")
        if lm:
            return [lm]
    if who and who.get("requester") and req is not None:
        out.add(req.requester)
    if who and not who.get("all"):
        out |= {x.lower() for x in who.get("users") or []}
        out |= {x for x in who.get("keepers") or {} if _keeps(who, x, req.division if req else "")}
        if req is not None:
            out |= {str((req.data or {}).get(f) or "").lower() for f in who.get("fields") or []} - {""}
        names = {g.lower() for g in who.get("groups") or []}
        for t in who.get("group_templates") or []:
            if "{division}" not in t or (req and req.division):
                names.add(t.replace("{division}", _div_title(req.division if req else "")).lower())
        titles = [t.lower() for t in who.get("titles") or [] if t]
        div = (req.division if req else "").lower()
        if names or titles or who.get("managers") or who.get("areas"):
            for usr in db.scalars(select(User).where(User.enabled.is_(True))):
                gs = {g.name.lower() for g in usr.groups}
                pr = None
                if div and usr.division and usr.division.lower() != div:
                    pr = authz.principal(db, usr)
                    if not covers(pr, div):
                        own = {t.replace("{division}", _div_title(req.division)).lower() for t in who.get("group_templates") or [] if "{division}" in t}
                        if (own & gs) or (who.get("managers") and teams.is_division_manager(gs, div)) \
                                or (not pr.superadmin and any(authz.can(pr, a, "read") for a in who.get("areas") or [] if a in GROUP_WIDE)):
                            out.add(usr.username.lower())
                        continue
                if (names & gs) or (titles and any(t in (usr.title or "").lower() for t in titles)) \
                        or (who.get("managers") and div and teams.is_division_manager(gs, div)):
                    out.add(usr.username.lower())
                elif who.get("areas"):
                    pr = pr or authz.principal(db, usr)
                    if not pr.superadmin and any(authz.can(pr, a, "read") for a in who["areas"]):
                        out.add(usr.username.lower())
    if not out:
        out = {x.lower() for x in config.SUPERADMINS}
    # out-of-office delegates also hear about it
    today = now()
    for d in db.scalars(select(WfDelegate).where(WfDelegate.username.in_(list(out)), WfDelegate.until >= today)):
        out.add(d.to_user.lower())
    return sorted(out)


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def rule_ok(rule, data: dict) -> bool:
    if not rule:
        return True
    if "all" in rule:
        return all(rule_ok(r, data) for r in rule["all"] or [])
    if "any" in rule:
        return any(rule_ok(r, data) for r in rule["any"] or [])
    v, op, want = data.get(rule.get("field")), rule.get("op", "=="), rule.get("value")
    if op in (">", ">=", "<", "<="):
        a, b = _num(v), _num(want)
        if a is None or b is None:
            return False
        return {">": a > b, ">=": a >= b, "<": a < b, "<=": a <= b}[op]
    if op == "==": return str(v) == str(want)
    if op == "!=": return str(v) != str(want)
    if op == "in": return str(v) in [str(x) for x in (want or [])]
    if op == "contains": return str(want).lower() in str(v or "").lower()
    if op == "empty": return v in (None, "", [], False)
    if op == "set": return v not in (None, "", [], False)
    return False


def _next_step(spec, data, start: int) -> int | None:
    """The first step from `start` whose rule holds (steps whose rule fails are skipped); None = no steps left."""
    st = _steps(spec)
    for i in range(start, len(st)):
        if rule_ok(st[i].get("when"), data):
            return i
    return None


def _actions(step):
    if step.get("actions"):
        return step["actions"]
    kind = step.get("kind", "approve")
    if kind == "confirm":
        return [{"key": "confirm", "label": "Confirm", "outcome": "next", "style": "primary"}]
    if kind == "act":
        return [{"key": "done", "label": "Mark done", "outcome": "next", "style": "primary"}]
    return [{"key": "approve", "label": "Approve", "outcome": "next", "style": "primary"},
            {"key": "back", "label": "Send back", "outcome": "back", "comment": "required"},
            {"key": "reject", "label": "Reject", "outcome": "reject", "style": "danger", "comment": "required"}]


def _fmt_title(spec, data, fallback):
    t = spec.get("title") or ""
    def sub(m):
        v = data.get(m.group(1))
        if isinstance(v, list): v = ", ".join((f"{x.get('qty'):g} × {x.get('label') or '#' + str(x.get('item_id'))}" if isinstance(x, dict) else str(x)) for x in v)
        if isinstance(v, float) and v.is_integer(): v = int(v)
        return str(v) if v not in (None, "") else ""
    out = re.sub(r"\{(\w+)\}", sub, t).strip(" —-·,")
    return (out or fallback)[:300]


def _clean_fields(fields, data: dict, partial=False):
    """Validate a form against its field list; returns the cleaned dict (unknown keys dropped)."""
    out, errs = {}, []
    for f in fields or []:
        k, t, lab = f.get("key"), f.get("type", "text"), f.get("label") or f.get("key")
        if not k:
            continue
        if t == "file":
            continue                      # files arrive separately (see _file_fields)
        v = data.get(k)
        if v in (None, "", []):
            if f.get("required") and not partial:
                errs.append(f"{lab} is required")
            continue
        if t in ("number", "money"):
            n = _num(v)
            if n is None:
                errs.append(f"{lab} must be a number"); continue
            if f.get("min") is not None and n < float(f["min"]): errs.append(f"{lab} must be at least {f['min']}")
            if f.get("max") is not None and n > float(f["max"]): errs.append(f"{lab} must be at most {f['max']}")
            v = n
        elif t == "checkbox":
            v = bool(v)
        elif t == "multiselect":
            v = [str(x)[:200] for x in (v if isinstance(v, list) else [v])][:50]
        elif t == "select":
            opts = [str(o) for o in f.get("options") or []]
            if opts and str(v) not in opts:
                errs.append(f"{lab}: choose one of the options"); continue
            v = str(v)
        elif t == "stock_lines":                # [{item_id, qty, label?}] — items from the stores catalogue (inventory.py)
            rows = []
            for x in (v if isinstance(v, list) else [])[:100]:
                q = _num((x or {}).get("qty")) if isinstance(x, dict) else None
                try:
                    iid = int(x.get("item_id"))
                except (TypeError, ValueError, AttributeError):
                    continue
                if q and q > 0:
                    row = {"item_id": iid, "qty": q, "label": str(x.get("label") or "")[:200], "unit": str(x.get("unit") or "")[:16]}
                    c = _num(x.get("unit_cost"))
                    if c is not None and c >= 0:
                        row["unit_cost"] = c
                    rows.append(row)
            if not rows:
                if f.get("required") and not partial:
                    errs.append(f"{lab}: add at least one item")
                continue
            v = rows
        elif t in ("date", "datetime", "time"):
            v = str(v)[:32]
        else:
            v = str(v)[:5000]
        out[k] = v
    if errs:
        raise HTTPException(400, "; ".join(errs))
    return out


def _file_fields(fields, files, have: dict | None = None, partial=False):
    """{field_key: [file names]} for the uploads tagged with a file field; required file fields must have one."""
    out = {}
    for f in files or []:
        k = str(f.get("field") or "")
        if k:
            out.setdefault(k, []).append(str(f.get("name") or "file")[:200])
    untagged = any(not f.get("field") for f in files or [])
    if not partial:
        for fd in fields or []:
            if fd.get("type") == "file" and fd.get("required") and fd["key"] not in out and not (have or {}).get(fd["key"]) and not untagged:
                raise HTTPException(400, f"{fd.get('label') or fd['key']}: attach a file")
    return out


def _is_admin(p):
    return p.superadmin or authz.can(p, ADMIN_AREA, "full")


def _delegated_from(db: DB, p) -> list[str]:
    return [d.username for d in db.scalars(select(WfDelegate).where(func.lower(WfDelegate.to_user) == p.username.lower(), WfDelegate.until >= now()))]


class _Ctx:
    """Per-request lookups for list endpoints: same answers as can_act/can_view, without one query per row."""
    def __init__(self, db: DB, p):
        self.dl = _delegated_from(db, p)
        self.dps = [_principal_for(db, d) for d in self.dl]
        self.acted = set(db.scalars(select(WfEvent.request_id).where(WfEvent.actor == p.username.lower())))


def can_act(db: DB, p, r: WfRequest, delegators=None, ctx: "_Ctx | None" = None) -> bool:
    if r.status not in ("open", "returned"):
        return False
    if r.status == "returned":
        return r.requester == p.username.lower()
    st = _steps(r.spec)
    if r.step >= len(st):
        return False
    step = st[r.step]
    who = {"requester": True} if step.get("kind") == "confirm" and not step.get("who") else step.get("who")
    # nobody approves their own request (except confirm steps that are meant for them)
    if r.requester == p.username.lower() and not (who or {}).get("requester"):
        return False
    if matches(p, who, r):
        return True
    dps = ctx.dps if ctx is not None else (_principal_for(db, u) for u in (delegators if delegators is not None else _delegated_from(db, p)))
    for dp in dps:
        if dp and matches(dp, who, r) and dp.username.lower() != r.requester:
            return True
    return False


def can_view(db: DB, p, r: WfRequest, ctx: "_Ctx | None" = None) -> bool:
    u = p.username.lower()
    if _is_admin(p) or r.requester == u or u in (r.watchers or []):
        return True
    if matches(p, r.spec.get("viewers"), r) and r.spec.get("viewers"):
        return True
    if (r.id in ctx.acted) if ctx is not None else db.scalar(select(WfEvent.id).where(WfEvent.request_id == r.id, WfEvent.actor == u).limit(1)):
        return True
    return can_act(db, p, r, ctx=ctx)


def _webhook(db: DB, event: str, r: WfRequest, extra=None):
    s = db.get(Setting, "wf_webhook")
    url = (s.value or {}).get("url") if s else None
    if not url:
        return
    body = {"event": event, "request": _brief(r), "data": _redact(r.data), **(extra or {})}
    threading.Thread(target=lambda: _post(url, body), daemon=True).start()


GROUP_WIDE = {"feature:fleet_admin"}          # the owner's decision: one transport desk for all divisions
SENSITIVE = re.compile(r"(iban|account|password|passport|salary|pin)", re.I)


def _redact(data):
    return {k: ("[redacted]" if SENSITIVE.search(k) and v else v) for k, v in (data or {}).items()}


def webhook_url_ok(url: str) -> bool:
    """http(s) only, and never this machine, link-local / cloud metadata addresses or the database."""
    import ipaddress, socket
    from urllib.parse import urlsplit
    try:
        u = urlsplit(url)
        if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
            return False
        for fam, _, _, _, sa in socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80)):
            ip = ipaddress.ip_address(sa[0])
            if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved:
                return False
        return True
    except Exception:
        return False


def _post(url, body):
    try:
        if not webhook_url_ok(url):
            log.warning("wf webhook refused: %s", url)
            return
        _http.post(url, json=body, follow_redirects=False)
    except Exception as e:  # automation is best effort; the request itself is already saved
        log.warning("wf webhook failed: %s", e)


class SafeCsv:
    """csv.writer that stops spreadsheet formula injection: text cells starting with = + - @ tab or CR get a leading '."""
    def __init__(self, buf):
        self.w = csv.writer(buf)

    def writerow(self, row):
        self.w.writerow([("'" + v) if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v for v in row])


def decode_upload(f: dict, max_bytes: int, default_name="file") -> tuple[bytes, str, str]:
    """A browser upload {name, mime, data (base64 or data: URL)} -> (bytes, safe name, mime). Size is checked before decoding."""
    s = str((f or {}).get("data") or "").split(",")[-1]
    if len(s) > max_bytes * 4 // 3 + 8:
        raise HTTPException(413, f"Files must be under {max_bytes // 2**20} MB.")
    try:
        raw = base64.b64decode(s, validate=False)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "A file could not be read.")
    if len(raw) > max_bytes:
        raise HTTPException(413, f"Files must be under {max_bytes // 2**20} MB.")
    return raw, re.sub(r"[^\w.() -]", "_", str(f.get("name") or default_name))[:200] or default_name, str(f.get("mime") or "")[:120]


def file_headers(name: str, mime: str, cache="private, no-store") -> dict:
    """Download headers for user-uploaded files: a header-safe ASCII name plus the RFC 5987 UTF-8 name, shown inline only for
    images/PDF, and a sandbox CSP so nothing in a file can run as this site."""
    from urllib.parse import quote
    name = (name or "file").replace("\r", " ").replace("\n", " ")
    ascii_name = re.sub(r'[^A-Za-z0-9._ ()-]', "_", name)[:150] or "file"
    disp = "inline" if mime in ("application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif") else "attachment"
    return {"Content-Disposition": f"{disp}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name[:150], safe='')}",
            "X-Content-Type-Options": "nosniff", "Cache-Control": cache, "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'" + ("" if mime == "application/pdf" else "; sandbox"),
            "Cross-Origin-Resource-Policy": "same-origin"}


def _notify(db: DB, users, title, body, r: WfRequest, kind="request"):
    from .personal import notify
    notify(db, users, kind, title, body, f"/requests/{r.id}", {"request": r.id, "ref": r.ref})


def _enter_step(db: DB, r: WfRequest, idx: int | None, actor: str):
    """Move the request to step idx (or finish it) and tell the people who must act."""
    if idx is None:
        r.status, r.closed_at = "approved", now()
        db.add(WfEvent(request_id=r.id, actor="", actor_name="System", step="", action="completed", label="Completed"))
        _notify(db, [r.requester], f"{r.ref} completed", r.title, r)
        _run_hooks(db, r, "complete", actor)
        _webhook(db, "completed", r)
        return
    st = _steps(r.spec)[idx]
    r.step, r.status, r.step_since, r.reminded_at, r.escalated = idx, "open", now(), None, False
    who = {"requester": True} if st.get("kind") == "confirm" and not st.get("who") else st.get("who")
    targets = [u for u in resolve(db, who, r) if u != r.requester or (who or {}).get("requester")]
    _notify(db, targets, f"{r.ref}: {st.get('name') or 'Action needed'}", f"{r.requester_name or r.requester} · {r.title}", r, "approval")
    if st.get("notify"):
        _notify(db, [r.requester], f"{r.ref}: {st['name']}", st["notify"], r)
    _webhook(db, "step", r, {"step": st.get("key"), "assignees": targets})


# ---- hooks: workflows that change other modules (fleet trips, fuel, defects …) register here
HOOKS: dict = {}


def hook(name):
    def deco(fn):
        HOOKS[name] = fn
        return fn
    return deco


# Automations that change money, stock or personal records run only inside the workflow they belong to, so a workflow
# designed later cannot borrow them to skip that workflow's approvals; those workflows can be edited by superadmins only.
HOOK_SCOPE = {"hr_bank_apply": {"bank_change"}, "stock_issue": {"stores_requisition", "ppe_request"}, "stock_receive": {"purchase_requisition"},
              "expiry_renewed": {"document_renewal"}, "att_apply": {"attendance_fix"}}
PROTECTED = set().union(*HOOK_SCOPE.values())


def _run_hooks(db: DB, r: WfRequest, when: str, actor: str, names=None):
    for name in names if names is not None else (r.spec.get("on_" + when) or []):
        fn = HOOKS.get(name)
        if fn and name in HOOK_SCOPE and r.def_key not in HOOK_SCOPE[name]:
            log.warning("hook %s refused for workflow %s", name, r.def_key)
            db.add(WfEvent(request_id=r.id, actor_name="System", action="hook_error", label=f"Automation {name} is not allowed in this workflow"))
            continue
        if fn:
            try:
                fn(db, r, actor)
            except HTTPException:
                raise
            except Exception as e:
                log.exception("wf hook %s failed", name)
                db.add(WfEvent(request_id=r.id, actor_name="System", action="hook_error", label=f"Automation {name} failed", comment=str(e)[:500]))


def _brief(r: WfRequest, me=None, actable=None):
    st = _steps(r.spec)
    cur = st[r.step] if r.status == "open" and r.step < len(st) else None
    return {"id": r.id, "ref": r.ref, "def": r.def_key, "name": r.spec.get("name"), "icon": r.spec.get("icon") or "file-text",
            "category": r.spec.get("category") or "", "title": r.title, "requester": r.requester, "requester_name": r.requester_name,
            "division": r.division, "status": r.status, "amount": r.amount, "currency": r.currency,
            "step": {"index": r.step, "key": cur.get("key"), "name": cur.get("name"), "kind": cur.get("kind", "approve"), "who": _who_desc(cur.get("who"))} if cur else None,
            "steps_total": len(st), "created_at": _iso(r.created_at), "step_since": _iso(r.step_since), "closed_at": _iso(r.closed_at),
            "overdue": bool(cur and cur.get("sla_hours") and now() - r.step_since > timedelta(hours=float(cur["sla_hours"]))),
            **({"can_act": actable} if actable is not None else {})}


# ================================================================== catalogue & definitions
def _defs(db: DB, enabled_only=True):
    q = select(WfDefinition)
    if enabled_only:
        q = q.where(WfDefinition.enabled.is_(True))
    return list(db.scalars(q))


@router.get("/catalog")
def catalog(p=Depends(current), db: DB = Depends(get_db)):
    """The workflows this person may start, grouped by category."""
    out = []
    for d in _defs(db):
        s = d.spec or {}
        if matches(p, s.get("start") or {"all": True}, None, p.division):
            out.append({"key": d.key, "name": s.get("name"), "category": s.get("category") or "Other", "icon": s.get("icon") or "file-text",
                        "description": s.get("description") or "", "fields": s.get("fields") or [], "amount": s.get("amount"),
                        "steps": [{"name": x.get("name"), "who": _who_desc(x.get("who") if x.get("kind") != "confirm" else (x.get("who") or {"requester": True})),
                                   "conditional": bool(x.get("when"))} for x in _steps(s)]})
    out.sort(key=lambda x: (x["category"], x["name"] or ""))
    return {"items": out}


@router.get("/definitions")
def definitions(p=Depends(current), db: DB = Depends(get_db)):
    if not _is_admin(p):
        raise HTTPException(403, "Only workflow admins can see every definition.")
    open_n = dict(db.execute(select(WfRequest.def_key, func.count()).where(WfRequest.status.in_(["open", "returned"])).group_by(WfRequest.def_key)).all())
    return {"items": [{"key": d.key, "enabled": d.enabled, "builtin": d.builtin, "spec": d.spec, "updated_at": _iso(d.updated_at), "updated_by": d.updated_by,
                       "open": open_n.get(d.key, 0)}
                      for d in sorted(_defs(db, False), key=lambda d: ((d.spec or {}).get("category") or "", (d.spec or {}).get("name") or ""))],
            "field_types": sorted(FIELD_TYPES), "hooks": sorted(HOOKS)}


def check_spec(spec: dict):
    if not isinstance(spec, dict) or not str(spec.get("name") or "").strip():
        raise HTTPException(400, "A workflow needs a name.")
    if len(str(spec)) > 60000:
        raise HTTPException(413, "This workflow is too large.")
    keys = set()
    for f in spec.get("fields") or []:
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,39}", str(f.get("key") or "")):
            raise HTTPException(400, f"Field key “{f.get('key')}” must be lower case letters, digits and _.")
        if f.get("type", "text") not in FIELD_TYPES:
            raise HTTPException(400, f"Unknown field type {f.get('type')}.")
        if f["key"] in keys:
            raise HTTPException(400, f"Field {f['key']} appears twice.")
        keys.add(f["key"])
    st = _steps(spec)
    if not st:
        raise HTTPException(400, "A workflow needs at least one step.")
    for s in st:
        if s.get("kind", "approve") not in ("approve", "act", "confirm"):
            raise HTTPException(400, f"Step {s.get('name')}: kind must be approve, act or confirm.")
        for a in s.get("actions") or []:
            if a.get("outcome", "next") not in OUTCOMES:
                raise HTTPException(400, f"Step {s.get('name')}: outcome must be one of {', '.join(sorted(OUTCOMES))}.")
            if a.get("hook") and a["hook"] not in HOOKS:
                raise HTTPException(400, f"Unknown automation {a['hook']}.")


class DefIn(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,47}$")
    spec: dict
    enabled: bool = True


@router.put("/definitions")
def put_definition(b: DefIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _is_admin(p):
        raise HTTPException(403, "Only workflow admins can change workflows.")
    if b.key in PROTECTED and not p.superadmin:
        raise HTTPException(403, "This workflow moves money, stock or personal records — only a superadmin can change it.")
    check_spec(b.spec)
    d = db.get(WfDefinition, b.key) or WfDefinition(key=b.key)
    d.spec, d.enabled, d.updated_at, d.updated_by = b.spec, b.enabled, now(), p.username
    db.add(d)
    audit(db, p.username, "wf.definition", b.key, {"enabled": b.enabled}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/definitions/{key}")
def del_definition(key: str, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _is_admin(p):
        raise HTTPException(403, "Only workflow admins can change workflows.")
    d = db.get(WfDefinition, key)
    if not d:
        raise HTTPException(404)
    if key in PROTECTED and not p.superadmin:
        raise HTTPException(403, "Only a superadmin can remove this workflow.")
    if db.scalar(select(WfRequest.id).where(WfRequest.def_key == key).limit(1)):
        d.enabled = False      # keep history readable: switch it off instead
    else:
        db.delete(d)
    audit(db, p.username, "wf.definition_delete", key, {}, client_ip(req))
    db.commit()
    return {"ok": True}


# ================================================================== requests
class NewReq(BaseModel):
    def_key: str
    data: dict = Field(default_factory=dict)
    files: list[dict] = Field(default_factory=list)       # [{name, mime, data(base64)}]
    watchers: list[str] = Field(default_factory=list)
    on_behalf_of: str = ""                                # managers / HR may raise for someone (e.g. a driver without a PC)


def _save_files(db: DB, rid: int, files, by):
    for f in files[:10]:
        raw, name, mime = decode_upload(f, MAX_FILE)
        db.add(WfFile(request_id=rid, name=name, mime=mime or "application/octet-stream", size=len(raw), content=raw, by=by))


@router.post("/requests")
def create(b: NewReq, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    d = db.get(WfDefinition, b.def_key, with_for_update=True, populate_existing=True)          # two people at once must not get the same number
    if not d or not d.enabled:
        raise HTTPException(404, "That workflow is not available.")
    spec = d.spec or {}
    if not matches(p, spec.get("start") or {"all": True}, None, p.division):
        raise HTTPException(403, "You can't raise this request.")
    who = p
    from . import divs
    divs.check_people(db, p, [b.on_behalf_of, *b.watchers])
    if b.on_behalf_of.strip():
        if not (_is_admin(p) or authz.is_manager(p) or teams.hr_all(p.groups) or bool(teams.hr_divisions(p.groups)) or teams.is_any_manager(p.groups)):
            raise HTTPException(403, "Only managers and HR can raise requests for someone else.")
        who = _principal_for(db, b.on_behalf_of.strip())
        if not who:
            raise HTTPException(404, "No such person.")
    data = _clean_fields(spec.get("fields"), b.data)
    data.update(_file_fields(spec.get("fields"), b.files))
    yr = datetime.now().year
    if d.seq_year != yr:
        d.seq, d.seq_year = 0, yr
    d.seq += 1
    amt = _num(data.get(spec.get("amount"))) if spec.get("amount") else None
    r = WfRequest(ref=f"{spec.get('prefix') or b.def_key[:4].upper()}-{yr}-{d.seq:04d}", def_key=d.key, requester=who.username.lower(),
                  requester_name=who.name or who.username, division=who.division or "", department=who.department_name or "",
                  data=data, amount=amt, currency=str(data.get("currency") or spec.get("currency") or ""), spec=spec,
                  watchers=sorted({w.lower() for w in b.watchers if w})[:20], status="open")
    r.title = _fmt_title(spec, data, spec.get("name") or d.key)
    db.add(r); db.flush()
    _save_files(db, r.id, b.files, p.username)
    db.add(WfEvent(request_id=r.id, actor=p.username.lower(), actor_name=p.name, action="submitted", label="Submitted",
                   comment=f"Raised by {p.name} for {who.name}" if who is not p else ""))
    audit(db, p.username, "wf.create", r.ref, {"def": d.key}, client_ip(req))
    _run_hooks(db, r, "create", p.username)
    _enter_step(db, r, _next_step(spec, data, 0), p.username)
    _webhook(db, "created", r)
    db.commit()
    return {"ok": True, "id": r.id, "ref": r.ref}


@router.get("/requests")
def list_requests(box: str = Query("mine", pattern="^(mine|todo|all|watching|done_by_me)$"), status: str = "", def_key: str = "",
                  q: str = Query("", max_length=80), limit: int = Query(200, le=1000), p=Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    sel = select(WfRequest).order_by(WfRequest.id.desc())
    if def_key:
        sel = sel.where(WfRequest.def_key == def_key)
    if status:
        sel = sel.where(WfRequest.status.in_(status.split(",")))
    if q:
        like = f"%{q.lower()}%"
        sel = sel.where(func.lower(WfRequest.title).like(like) | func.lower(WfRequest.ref).like(like) | func.lower(WfRequest.requester_name).like(like))
    cx = _Ctx(db, p)
    if box == "mine":
        rows = db.scalars(sel.where(WfRequest.requester == u).limit(limit)).all()
    elif box == "todo":
        rows = [r for r in db.scalars(sel.where(WfRequest.status.in_(["open", "returned"])).limit(2000)) if can_act(db, p, r, ctx=cx)][:limit]
    elif box == "watching":
        rows = [r for r in db.scalars(sel.limit(2000)) if u in (r.watchers or [])][:limit]
    elif box == "done_by_me":
        ids = select(WfEvent.request_id).where(WfEvent.actor == u, WfEvent.action != "submitted")
        rows = db.scalars(sel.where(WfRequest.id.in_(ids)).limit(limit)).all()
    else:
        rows = [r for r in db.scalars(sel.limit(3000)) if can_view(db, p, r, cx)][:limit]
    return {"items": [_brief(r, p, can_act(db, p, r, ctx=cx)) for r in rows]}


@router.get("/counts")
def counts(p=Depends(current), db: DB = Depends(get_db)):
    """Badges for the menu and Home: how many wait for me, how many of mine are open."""
    cx = _Ctx(db, p)
    todo = sum(1 for r in db.scalars(select(WfRequest).where(WfRequest.status.in_(["open", "returned"]))) if can_act(db, p, r, ctx=cx))
    mine = db.scalar(select(func.count()).select_from(WfRequest).where(WfRequest.requester == p.username.lower(), WfRequest.status.in_(["open", "returned"]))) or 0
    return {"todo": todo, "mine_open": mine}


def _get(db, rid, p):
    r = db.get(WfRequest, rid)
    if not r or not can_view(db, p, r):
        raise HTTPException(404, "No such request.")
    return r


@router.get("/requests/{rid}")
def detail(rid: int, p=Depends(current), db: DB = Depends(get_db)):
    r = _get(db, rid, p)
    st = _steps(r.spec)
    ev = db.scalars(select(WfEvent).where(WfEvent.request_id == r.id).order_by(WfEvent.id)).all()
    files = db.execute(select(WfFile.id, WfFile.name, WfFile.mime, WfFile.size, WfFile.by, WfFile.at).where(WfFile.request_id == r.id)).all()
    act = can_act(db, p, r)
    cur = st[r.step] if r.status == "open" and r.step < len(st) else None
    return {**_brief(r, p, act), "data": r.data, "fields": r.spec.get("fields") or [], "watchers": r.watchers,
            "steps": [{"index": i, "key": s.get("key"), "name": s.get("name"), "kind": s.get("kind", "approve"), "who": _who_desc(s.get("who")),
                       "skipped": not rule_ok(s.get("when"), r.data), "state": ("done" if (r.status == "approved" or i < r.step) else "current" if i == r.step and r.status == "open" else "waiting")}
                      for i, s in enumerate(st)],
            "actions": (_actions(cur) if act and cur else [{"key": "resubmit", "label": "Resubmit", "outcome": "next", "style": "primary"}] if act and r.status == "returned" else []),
            "action_fields": (cur.get("fields") or []) if act and cur else (r.spec.get("fields") or []) if act and r.status == "returned" else [],
            "can_cancel": r.status in ("open", "returned") and (r.requester == p.username.lower() or _is_admin(p)),
            "events": [{"at": _iso(e.at), "actor": e.actor, "actor_name": e.actor_name, "step": e.step, "action": e.action, "label": e.label, "comment": e.comment, "data": e.data} for e in ev],
            "files": [{"id": f.id, "name": f.name, "mime": f.mime, "size": f.size, "by": f.by, "at": _iso(f.at)} for f in files]}


class ActIn(BaseModel):
    action: str
    comment: str = Field("", max_length=4000)
    data: dict = Field(default_factory=dict)
    files: list[dict] = Field(default_factory=list)


@router.post("/requests/{rid}/act")
def act(rid: int, b: ActIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = db.get(WfRequest, rid, with_for_update=True)
    if not r or not can_view(db, p, r):
        raise HTTPException(404, "No such request.")
    if not can_act(db, p, r):
        raise HTTPException(403, "This request is not waiting for you (someone may have acted already).")
    st = _steps(r.spec)
    if r.status == "returned":            # the requester fixes the form and sends it again from the top
        if b.action != "resubmit":
            raise HTTPException(400, "Resubmit the request.")
        r.data = {**r.data, **_clean_fields(r.spec.get("fields"), {**r.data, **b.data})}
        r.data.update({k: (r.data.get(k) or []) + v for k, v in _file_fields(r.spec.get("fields"), b.files, r.data).items()})
        r.title = _fmt_title(r.spec, r.data, r.spec.get("name") or r.def_key)
        r.amount = _num(r.data.get(r.spec.get("amount"))) if r.spec.get("amount") else r.amount
        _save_files(db, r.id, b.files, p.username)
        db.add(WfEvent(request_id=r.id, actor=p.username.lower(), actor_name=p.name, action="resubmit", label="Resubmitted", comment=b.comment))
        _enter_step(db, r, _next_step(r.spec, r.data, 0), p.username)
        db.commit()
        return {"ok": True, "status": r.status}
    step = st[r.step]
    a = next((x for x in _actions(step) if x.get("key") == b.action), None)
    if not a:
        raise HTTPException(400, "That action is not available here.")
    if a.get("comment") == "required" and not b.comment.strip():
        raise HTTPException(400, "Please add a comment.")
    outcome = a.get("outcome", "next")
    extra = _clean_fields(step.get("fields"), b.data, partial=outcome in ("reject", "back")) if step.get("fields") else {}
    if step.get("fields"):
        extra.update(_file_fields(step.get("fields"), b.files, r.data, partial=outcome in ("reject", "back")))
    if extra:
        r.data = {**r.data, **extra}
    _save_files(db, r.id, b.files, p.username)
    db.add(WfEvent(request_id=r.id, actor=p.username.lower(), actor_name=p.name, step=step.get("name") or "", action=a["key"], label=a.get("label") or a["key"], comment=b.comment.strip(), data=extra))
    audit(db, p.username, "wf.act", r.ref, {"action": a["key"], "step": step.get("key")}, client_ip(req))
    if a.get("hook"):
        _run_hooks(db, r, "action", p.username, [a["hook"]])
    if outcome == "reject":
        r.status, r.closed_at = "rejected", now()
        _notify(db, [r.requester, *r.watchers], f"{r.ref} rejected", f"{step.get('name')}: {b.comment.strip() or 'rejected'}", r)
        _run_hooks(db, r, "reject", p.username)
        _webhook(db, "rejected", r, {"by": p.username, "comment": b.comment})
    elif outcome == "back":
        r.status, r.step_since = "returned", now()
        _notify(db, [r.requester], f"{r.ref} needs changes", b.comment.strip(), r)
        _webhook(db, "returned", r, {"by": p.username, "comment": b.comment})
    elif outcome == "done":
        _enter_step(db, r, None, p.username)
    else:
        _notify(db, r.watchers, f"{r.ref}: {a.get('label')} by {p.name}", r.title, r) if r.watchers else None
        _enter_step(db, r, _next_step(r.spec, r.data, r.step + 1), p.username)
    db.commit()
    return {"ok": True, "status": r.status}


@router.post("/requests/{rid}/cancel")
def cancel(rid: int, b: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _get(db, rid, p)
    if r.status not in ("open", "returned") or not (r.requester == p.username.lower() or _is_admin(p)):
        raise HTTPException(400, "This request can't be cancelled now.")
    r.status, r.closed_at = "cancelled", now()
    db.add(WfEvent(request_id=r.id, actor=p.username.lower(), actor_name=p.name, action="cancel", label="Cancelled", comment=str(b.get("comment") or "")[:2000]))
    audit(db, p.username, "wf.cancel", r.ref, {}, client_ip(req))
    _run_hooks(db, r, "cancel", p.username)
    _webhook(db, "cancelled", r)
    db.commit()
    return {"ok": True}


@router.post("/requests/{rid}/comment")
def comment(rid: int, b: dict, p=Depends(current), db: DB = Depends(get_db)):
    r = _get(db, rid, p)
    text = str(b.get("comment") or "").strip()[:4000]
    files = b.get("files") or []
    if not text and not files:
        raise HTTPException(400, "Write a comment or attach a file.")
    _save_files(db, r.id, files, p.username)
    db.add(WfEvent(request_id=r.id, actor=p.username.lower(), actor_name=p.name, action="comment", label="Comment", comment=text))
    people = {r.requester, *r.watchers} | {e.actor for e in db.scalars(select(WfEvent).where(WfEvent.request_id == r.id)) if e.actor}
    _notify(db, [x for x in people if x != p.username.lower()], f"{r.ref}: comment from {p.name}", text[:200], r)
    db.commit()
    return {"ok": True}


@router.post("/requests/{rid}/watch")
def watch(rid: int, b: dict, p=Depends(current), db: DB = Depends(get_db)):
    r = _get(db, rid, p)
    from . import divs
    u = str(b.get("username") or p.username).strip().lower()
    if u != p.username.lower():
        if b.get("off") and not (_is_admin(p) or r.requester == p.username.lower()):
            raise HTTPException(403, "Only the person who raised this can take somebody else off the list.")
        if not b.get("off"):
            divs.check_people(db, p, [u])
            who = _principal_for(db, u)
            if not who or not covers(who, r.division):
                raise HTTPException(403, "That person can't follow a request of this division.")
    w = set(r.watchers or [])
    (w.discard if b.get("off") else w.add)(u)
    r.watchers = sorted(w)[:30]
    db.commit()
    return {"ok": True, "watchers": r.watchers}


@router.get("/files/{fid}")
def file(fid: int, p=Depends(current), db: DB = Depends(get_db)):
    f = db.get(WfFile, fid)
    if not f:
        raise HTTPException(404)
    _get(db, f.request_id, p)
    safe = f.mime if re.fullmatch(r"(image/(png|jpeg|webp|gif)|application/pdf)", f.mime or "") else "application/octet-stream"
    return Response(f.content, media_type=safe, headers=file_headers(f.name, safe))


# ================================================================== delegation & settings & reports
@router.get("/delegate")
def get_delegate(p=Depends(current), db: DB = Depends(get_db)):
    d = db.get(WfDelegate, p.username.lower())
    return {"to_user": d.to_user if d and d.until >= now() else "", "until": _iso(d.until) if d and d.until >= now() else None,
            "for_me": _delegated_from(db, p)}


@router.put("/delegate")
def put_delegate(b: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    to, until = str(b.get("to_user") or "").strip().lower(), str(b.get("until") or "")
    d = db.get(WfDelegate, p.username.lower())
    if not to:
        if d: db.delete(d)
    else:
        if not _principal_for(db, to) or to == p.username.lower():
            raise HTTPException(400, "Choose another person.")
        from . import divs
        divs.check_people(db, p, [to])
        try:
            u = datetime.fromisoformat(until).replace(hour=23, minute=59, tzinfo=timezone.utc)
        except ValueError:
            raise HTTPException(400, "Give an end date.")
        if u > now() + timedelta(days=120):
            raise HTTPException(400, "At most 120 days.")
        d = d or WfDelegate(username=p.username.lower())
        d.to_user, d.until = to, u
        db.add(d)
        from .personal import notify
        notify(db, [to], "delegation", f"{p.name} delegated their approvals to you", f"Until {u.date().isoformat()}", "/requests?box=todo")
    audit(db, p.username, "wf.delegate", to or "-", {"until": until}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/settings")
def get_settings(p=Depends(current), db: DB = Depends(get_db)):
    if not _is_admin(p):
        raise HTTPException(403)
    s = db.get(Setting, "wf_webhook")
    return {"webhook": (s.value or {}).get("url", "") if s else ""}


@router.put("/settings")
def put_settings(b: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _is_admin(p):
        raise HTTPException(403)
    url = str(b.get("webhook") or "").strip()
    if url and not webhook_url_ok(url):
        raise HTTPException(400, "The webhook must be an http(s) URL on another machine (for example the n8n server) — not localhost or a link-local address.")
    s = db.get(Setting, "wf_webhook") or Setting(key="wf_webhook")
    s.value = {"url": url}
    db.add(s)
    audit(db, p.username, "wf.settings", "webhook", {"set": bool(url)}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/stats")
def stats(days: int = Query(90, le=730), p=Depends(current), db: DB = Depends(get_db)):
    """For managers and finance: volume, money and speed per workflow."""
    since = now() - timedelta(days=days)
    cx = _Ctx(db, p)
    rows = [r for r in db.scalars(select(WfRequest).where(WfRequest.created_at >= since)) if can_view(db, p, r, cx)]
    by = {}
    for r in rows:
        b = by.setdefault(r.def_key, {"key": r.def_key, "name": r.spec.get("name"), "total": 0, "open": 0, "approved": 0, "rejected": 0, "cancelled": 0,
                                      "amount": 0.0, "hours": [], "overdue": 0})
        b["total"] += 1
        b[{"returned": "open"}.get(r.status, r.status)] = b.get({"returned": "open"}.get(r.status, r.status), 0) + 1
        if r.status == "approved" and r.amount:
            b["amount"] += r.amount
        if r.closed_at:
            b["hours"].append((r.closed_at - r.created_at).total_seconds() / 3600)
        if _brief(r)["overdue"]:
            b["overdue"] += 1
    out = []
    for b in by.values():
        h = sorted(b.pop("hours"))
        b["median_hours"] = round(h[len(h) // 2], 1) if h else None
        out.append(b)
    months = {}
    for r in rows:
        if r.amount and r.status == "approved":
            k = r.created_at.strftime("%Y-%m")
            months.setdefault(k, {}).setdefault(r.def_key, 0.0)
            months[k][r.def_key] += r.amount
    return {"days": days, "items": sorted(out, key=lambda x: -x["total"]), "money_by_month": months}


@router.get("/export.csv")
def export_csv(def_key: str = "", p=Depends(current), db: DB = Depends(get_db)):
    import io
    sel = select(WfRequest).order_by(WfRequest.id)
    if def_key:
        sel = sel.where(WfRequest.def_key == def_key)
    cx = _Ctx(db, p)
    rows = [r for r in db.scalars(sel) if can_view(db, p, r, cx)]
    keys = sorted({k for r in rows for k in (r.data or {})})
    buf = io.StringIO()
    w = SafeCsv(buf)
    w.writerow(["ref", "workflow", "requester", "division", "status", "amount", "currency", "created", "closed", *keys])
    for r in rows:
        w.writerow([r.ref, r.spec.get("name"), r.requester_name, r.division, r.status, r.amount or "", r.currency, _iso(r.created_at), _iso(r.closed_at),
                    *[(", ".join(map(str, v)) if isinstance(v, list) else v) for v in ((r.data or {}).get(k, "") for k in keys)]])
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="requests.csv"'})


# ================================================================== repeating requests
TZ = teams.tz()
EVERY = re.compile(r"^(daily|weekdays|weekly:[0-6]|monthly:([1-9]|1\d|2[0-8]))$")


def next_run(every: str, hour: int, after: datetime) -> datetime:
    t = after.astimezone(TZ).replace(minute=0, second=0, microsecond=0)
    cand = t.replace(hour=hour)
    if cand <= after.astimezone(TZ):
        cand += timedelta(days=1)
    for _ in range(400):
        ok = (every == "daily" or (every == "weekdays" and cand.weekday() < 5)
              or (every.startswith("weekly:") and cand.weekday() == int(every[7:]))
              or (every.startswith("monthly:") and cand.day == int(every[8:])))
        if ok:
            return cand.astimezone(timezone.utc)
        cand += timedelta(days=1)
    raise HTTPException(400, "Bad schedule")


def _sched(x: WfSchedule, db):
    d = db.get(WfDefinition, x.def_key)
    return {"id": x.id, "def_key": x.def_key, "name": (d.spec or {}).get("name") if d else x.def_key, "requester": x.requester, "data": x.data,
            "every": x.every, "hour": x.hour, "next_at": _iso(x.next_at), "active": x.active, "last_ref": x.last_ref}


@router.get("/schedules")
def schedules(p=Depends(current), db: DB = Depends(get_db)):
    q = select(WfSchedule).order_by(WfSchedule.next_at)
    if not _is_admin(p):
        q = q.where(WfSchedule.requester == p.username.lower())
    return {"items": [_sched(x, db) for x in db.scalars(q)]}


class SchedIn(BaseModel):
    id: int | None = None
    def_key: str
    data: dict = Field(default_factory=dict)
    every: str
    hour: int = Field(8, ge=0, le=23)
    active: bool = True


@router.put("/schedules")
def put_schedule(b: SchedIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not EVERY.match(b.every):
        raise HTTPException(400, "Repeat: daily, weekdays, weekly:<0-6> (0 = Monday) or monthly:<1-28>.")
    d = db.get(WfDefinition, b.def_key)
    if not d or not d.enabled or not matches(p, (d.spec or {}).get("start") or {"all": True}, None, p.division):
        raise HTTPException(404, "That workflow is not available.")
    data = _clean_fields(d.spec.get("fields"), b.data)       # validate now so it doesn't fail silently later
    x = db.get(WfSchedule, b.id) if b.id else WfSchedule(requester=p.username.lower(), created_by=p.username.lower())
    if not x or (x.requester != p.username.lower() and not _is_admin(p)):
        raise HTTPException(404)
    if not b.id and db.scalar(select(func.count()).select_from(WfSchedule).where(WfSchedule.requester == p.username.lower())) >= 20:
        raise HTTPException(400, "At most 20 repeating requests per person.")
    x.def_key, x.data, x.every, x.hour, x.active = b.def_key, data, b.every, b.hour, b.active
    x.next_at = next_run(b.every, b.hour, now())
    db.add(x)
    audit(db, p.username, "wf.schedule", b.def_key, {"every": b.every}, client_ip(req))
    db.commit()
    return {"ok": True, "id": x.id, "next_at": _iso(x.next_at)}


@router.delete("/schedules/{sid}")
def del_schedule(sid: int, p=Depends(current), db: DB = Depends(get_db)):
    x = db.get(WfSchedule, sid)
    if not x or (x.requester != p.username.lower() and not _is_admin(p)):
        raise HTTPException(404)
    db.delete(x)
    db.commit()
    return {"ok": True}


class _SysReq:
    """Stands in for the HTTP request when the scheduler raises a request."""
    headers: dict = {}
    client = type("C", (), {"host": "scheduler"})()


def run_schedules(db: DB):
    for x in db.scalars(select(WfSchedule).where(WfSchedule.active.is_(True), WfSchedule.next_at <= now())).all():
        try:
            who = _principal_for(db, x.requester)
            if not who:
                x.active = False
                continue
            res = create(NewReq(def_key=x.def_key, data=x.data), _SysReq(), who, db)
            x.last_ref = res["ref"]
        except HTTPException as e:
            x.active = False
            from .personal import notify
            notify(db, [x.requester], "request", "A repeating request was paused", str(e.detail), "/requests")
        x.next_at = next_run(x.every, x.hour, now())
        db.commit()


def digest(db: DB):
    """07:00 local time (org timezone): one notice to everybody who has requests waiting for them."""
    local = now().astimezone(TZ)
    if local.hour < 7:
        return
    s = db.get(Setting, "wf_digest_day")
    if s and (s.value or {}).get("day") == local.date().isoformat():
        return
    open_rows = db.scalars(select(WfRequest).where(WfRequest.status == "open")).all()
    if open_rows:
        from .personal import notify
        for usr in db.scalars(select(User).where(User.enabled.is_(True))):
            pr = authz.principal(db, usr)
            mine = [r for r in open_rows if can_act(db, pr, r, [])]
            if mine:
                late = sum(1 for r in mine if _brief(r)["overdue"])
                notify(db, [usr.username], "approval", f"{len(mine)} request{'s' if len(mine) > 1 else ''} waiting for you" + (f" · {late} overdue" if late else ""),
                       ", ".join(r.ref for r in mine[:6]), "/requests?box=todo")
    s = s or Setting(key="wf_digest_day")
    s.value = {"day": local.date().isoformat()}
    db.add(s)
    db.commit()


# ================================================================== reminders & escalation
def sweep(db: DB):
    for r in db.scalars(select(WfRequest).where(WfRequest.status == "open")):
        st = _steps(r.spec)
        if r.step >= len(st):
            continue
        s = st[r.step]
        sla = _num(s.get("sla_hours"))
        if not sla:
            continue
        age = now() - r.step_since
        if age > timedelta(hours=sla) and (not r.reminded_at or now() - r.reminded_at > timedelta(hours=max(sla, 4))):
            who = {"requester": True} if s.get("kind") == "confirm" and not s.get("who") else s.get("who")
            _notify(db, resolve(db, who, r), f"Reminder: {r.ref} is waiting for you", f"{s.get('name')} · waiting {int(age.total_seconds() // 3600)} h", r, "approval")
            r.reminded_at = now()
        if age > timedelta(hours=sla * 2) and not r.escalated:
            target = s.get("escalate") or {"users": sorted(config.SUPERADMINS)}
            _notify(db, resolve(db, target, r), f"Escalation: {r.ref} overdue", f"{s.get('name')} has waited {int(age.total_seconds() // 3600)} h · {r.title}", r, "approval")
            db.add(WfEvent(request_id=r.id, actor_name="System", action="escalated", label="Escalated", comment=_who_desc(target)))
            r.escalated = True
            _webhook(db, "escalated", r)
    db.commit()


def loop():
    time.sleep(60)
    while True:
        try:
            with SessionLocal() as db:
                sweep(db)
                run_schedules(db)
                digest(db)
        except Exception:
            log.exception("wf sweep failed")
        time.sleep(300)
