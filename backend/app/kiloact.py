"""What KILO can do for a person: raise a ticket, note a task, look up equipment, start a request form.

The rule that makes this safe: a proposal is built from the person's OWN typed words by the fixed patterns below. The AI model has no part in it,
so nothing written in a document, a wiki page or an answer can make KILO act. A proposal does nothing. It becomes real only when the same person
presses Confirm within 15 minutes; then the normal function runs with that person's rights, checked again at that moment. Once only."""
import re
import secrets
from datetime import date, datetime, timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, String, delete, func, or_, select, update
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import assets, authz, culture, meetings, tasks, workflows
from .auth import audit, client_ip, current
from .crypt import EncText
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/kilo")
LIFE = timedelta(minutes=15)


class KiloAction(Base):
    __tablename__ = "kilo_actions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    ref: Mapped[str] = mapped_column(String(64), default="")
    text: Mapped[str] = mapped_column(EncText, default="")
    state: Mapped[str] = mapped_column(String(12), default="open")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# ------------------------------------------------------------------ reading the person's words
VERB = r"(?:please\s+|can you\s+|could you\s+|kilo[,:]?\s+|i (?:want|need|would like) (?:to|you to)\s+|help me\s+)*"
TICKET = re.compile(rf"^{VERB}(?:(?:create|open|raise|make|log|submit|file|start|new)\s+(?:me\s+)?(?:an?\s+|new\s+|it\s+|support\s+)*ticket)\b[\s:,-]*(?:(?:for|about|that|saying|because)\b[\s:]*)?(.*)$", re.I | re.S)
REPORT = re.compile(rf"^{VERB}(?:report|tell it(?: that)?)\s+(?:an?\s+|the\s+|that\s+)?(?:it\s+)?(?:problem|issue|fault)\b[\s:,-]*(?:(?:with|about|that|on)\b[\s:]*)?(.*)$", re.I | re.S)
TASK = re.compile(rf"^{VERB}(?:remind me (?:to|about)|(?:create|add|make|new|note)\s+(?:me\s+)?(?:an?\s+|new\s+)*(?:task|to-?do|reminder)\b[\s:,-]*(?:(?:to|for|about)\b)?)[\s:]*(.*)$", re.I | re.S)
ASSET = re.compile(rf"^{VERB}(?:look ?up|find|search(?: for)?|show(?: me)?|who has|where is)\s+(?:the\s+|an?\s+)*(?:asset|device|laptop|computer|pc|phone|tablet|printer|monitor|equipment|serial(?: number)?|tag)\b[\s:#,-]*(.*)$", re.I | re.S)
ASK_FORM = re.compile(rf"^{VERB}(?:(?:create|open|raise|make|draft|start|submit|fill(?: in| out)?|prepare|new|request|apply for|claim|get)\s+)(.*)$", re.I | re.S)
FORMS = {"cash_advance": "cash advance", "petty_cash": "petty cash", "expense_claim": "expense claim|expenses", "purchase_requisition": "purchase requisition|purchase request|purchase", "salary_advance": "salary advance",
         "travel_request": "business travel|travel request|business trip|visa", "vehicle_trip": "vehicle|car booking|driver request", "fuel_request": "fuel", "it_equipment": "new laptop|it equipment|software",
         "hr_letter": "salary certificate|hr letter|noc|certificate", "gate_pass": "gate pass", "maintenance_request": "maintenance|repair request|breakdown", "training_request": "training request|training",
         "overtime_claim": "overtime", "ppe_request": "ppe|safety shoes|helmet", "attendance_fix": "attendance correction", "stores_requisition": "stores requisition|material issue", "vendor_payment": "supplier payment|vendor payment",
         "shift_swap": "shift swap", "uniform_id": "id card|business cards|uniform", "accommodation_issue": "accommodation", "safety_incident": "safety incident|near miss"}
TEXT_FIELDS = ("purpose", "reason", "detail", "why", "items", "subject", "problem", "description", "notes")
MONEY = re.compile(r"\b(AED|USD|EUR|GNF|SLE|XOF|INR)\s*([\d][\d,]*(?:\.\d{1,2})?)\b|\b([\d][\d,]*(?:\.\d{1,2})?)\s*(AED|USD|EUR|GNF|SLE|XOF|INR)\b", re.I)
DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def _when(t: str, today: date) -> tuple[str, str]:
    """(due date or '', the text without the date words)"""
    pats = [(r"\bday after tomorrow\b", lambda m: today + timedelta(2)), (r"\btomorrow\b", lambda m: today + timedelta(1)), (r"\b(?:today|tonight)\b", lambda m: today),
            (r"\bin (\d{1,2}) days?\b", lambda m: today + timedelta(int(m[1]))), (r"\bnext week\b", lambda m: today + timedelta(7 - today.weekday())),
            (rf"\b(?:next |this )?({'|'.join(DAYS)})\b", lambda m: today + timedelta(((DAYS.index(m[1].lower()) - today.weekday() - 1) % 7) + 1)),
            (r"\b(20\d\d-\d\d-\d\d)\b", lambda m: date.fromisoformat(m[1]))]
    for p, f in pats:
        m = re.search(r"(?:\b(?:by|on|before|due|until)\s+)?" + p, t, re.I)
        if m:
            try:
                d = f(m)
            except ValueError:
                continue
            return d.isoformat(), re.sub(r"\s{2,}", " ", t[:m.start()] + " " + t[m.end():]).strip(" ,.-")
    return "", t.strip(" ,.-")


def _title(t: str, n=120) -> str:
    t = re.sub(r"\s+", " ", t).strip(" .,:;-")
    return (t[:1].upper() + t[1:])[:n]


def read(q: str, today: date) -> dict | None:
    """The action a sentence asks for, or None. Only the sentence itself counts."""
    q = q.strip()
    if re.match(r"^(how|what|why|when|where can|where do|do i|should|is there|can i)\b", q, re.I):
        return None                                                     # a question, not an order
    if m := TICKET.match(q) or REPORT.match(q):
        return {"kind": "ticket", "title": _title(m[1]), "body": m[1].strip()[:3000]}
    if m := TASK.match(q):
        due, rest = _when(m[1], today)
        return {"kind": "task", "title": _title(rest, 240), "due": due}
    if m := ASSET.match(q):
        return {"kind": "asset", "q": m[1].strip(" ?.!")[:80]}
    if m := ASK_FORM.match(q):
        rest = m[1]
        for key, names in FORMS.items():
            if f := re.search(rf"\b(?:{names})\b", rest[:60], re.I):
                why = re.search(r"\b(?:for|because|to)\b\s+(?!me\b)(.+)$", rest[f.end():], re.I | re.S)
                c = MONEY.search(rest)
                return {"kind": "request", "key": key, "why": MONEY.sub("", why[1]).strip(" .,")[:1000] if why else "",
                        "amount": float((c[2] or c[3]).replace(",", "")) if c else None, "currency": (c[1] or c[4]).upper() if c else ""}
    return None


# ------------------------------------------------------------------ proposals
def _may_ticket(p):
    return authz.can(p, "tab:tickets")


def _save(db, p, kind, ref="", text=""):
    db.execute(delete(KiloAction).where(KiloAction.at < now() - timedelta(days=7)))
    a = KiloAction(id=secrets.token_urlsafe(24), username=p.username.lower(), kind=kind, ref=ref, text=text)
    db.add(a)
    db.commit()
    return a.id


def propose(db: DB, p, q: str, today: date) -> dict | None:
    """{say, card} for the panel. Nothing has happened yet when this returns."""
    w = read(q, today)
    if not w:
        return None
    if w["kind"] == "ticket":
        if not _may_ticket(p):
            return {"say": "Your account can't raise tickets. Please ask your manager.", "card": None}
        return {"say": "I've prepared this ticket. Check it, then press Confirm.",
                "card": {"id": _save(db, p, "ticket"), "kind": "ticket", "name": "New support ticket", "title": w["title"], "body": w["body"]}}
    if w["kind"] == "task":
        return {"say": "I've prepared this task. Check it, then press Confirm.", "card": {"id": _save(db, p, "task"), "kind": "task", "name": "New task", "title": w["title"], "due": w["due"]}}
    if w["kind"] == "asset":
        return lookup(p, w["q"])
    return _form(db, p, w)


def _form(db, p, w):
    d = next((x for x in workflows.catalog(p, db)["items"] if x["key"] == w["key"]), None)
    if not d:
        return {"say": "That request form isn't available to you.", "card": None}
    pre, fields = {}, {f["key"]: f for f in d["fields"]}
    if w["why"]:
        k = next((k for k in TEXT_FIELDS if fields.get(k, {}).get("type") in ("text", "textarea")), None)
        if k:
            pre[k] = w["why"]
    if w["amount"] and "amount" in fields:
        pre["amount"] = w["amount"]
        opts = [str(o.get("value") if isinstance(o, dict) else o) for o in fields.get("currency", {}).get("options") or []]
        if w["currency"] in opts:
            pre["currency"] = w["currency"]
    return {"say": "I can open this form with what you told me. Nothing is sent until you submit the form yourself.",
            "card": {"id": _save(db, p, "request", d["key"]), "kind": "request", "name": d["name"], "description": d["description"], "prefill": pre,
                     "filled": [{"label": fields[k].get("label") or k, "value": str(v)} for k, v in pre.items()]}}


def lookup(p, q: str) -> dict:
    if len(q) < 2:
        return {"say": "Tell me a tag, serial number, name or person to look for.", "card": None}
    try:
        ids, _ = assets.scope(p)
        rows = assets._mine(ids, assets._rows("hardware"))
        if ids is None or p.is_staff:
            to = "/consoles/assets"
        else:
            to = ""
    except HTTPException as x:
        return {"say": str(x.detail) if x.status_code == 403 else "The asset register isn't answering.", "card": None}
    ws = q.lower().split()
    hit = [r for r in rows if all(w in " ".join(str(r.get(k) or "") for k in ("tag", "name", "serial", "model", "assigned", "assigned_user", "category")).lower() for w in ws)]
    if not hit:
        return {"say": f"I found nothing for “{q}” in the equipment you may see.", "card": None}
    return {"say": f"I found {len(hit)} item{'s' if len(hit) != 1 else ''}" + (", here are the first 6." if len(hit) > 6 else "."),
            "card": {"kind": "assets", "to": to, "items": [{k: r[k] for k in ("id", "tag", "name", "model", "serial", "assigned", "status", "location")} for r in hit[:6]]}}


# ------------------------------------------------------------------ confirm / cancel
class ConfirmIn(BaseModel):
    title: str = Field("", max_length=240)
    body: str = Field("", max_length=8000)
    due: date | None = None


def _take(db, p, aid, state):
    """Claims the proposal in one statement, so two clicks can never do it twice."""
    r = db.execute(update(KiloAction).where(KiloAction.id == aid, KiloAction.username == p.username.lower(), KiloAction.state == "open", KiloAction.at > now() - LIFE)
                   .values(state=state).returning(KiloAction.kind, KiloAction.ref)).first()
    if not r:
        raise HTTPException(409, "This card is no longer valid. Ask me again.")
    return r


@router.post("/actions/{aid}/confirm")
def confirm(aid: str, b: ConfirmIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    kind, ref = _take(db, p, aid, "done")
    title = b.title.strip()
    if kind in ("ticket", "task") and len(title) < 3:
        db.rollback()
        raise HTTPException(422, "Please give it a title.")
    db.commit()
    try:
        if kind == "ticket":
            if not _may_ticket(p):
                raise HTTPException(403, "Your account can't raise tickets.")
            r = httpx.post("http://127.0.0.1:8098/tickets/api/new", json={"template": "chat", "fields": {}, "title": title[:200], "body": b.body.strip() or title}, timeout=30,
                           headers={"X-GA-Tix": "1", "X-Dash-User": p.username.lower(), "X-Dash-Name": p.name or p.username, "X-Dash-Role": p.role})
            if r.status_code >= 400:
                raise HTTPException(502, "The ticket system didn't accept it.")
            out = {"say": "Done. Your ticket is with IT.", "to": f"/tickets?t={r.json().get("id")}"}
        elif kind == "task":
            t = tasks.quick(tasks.Quick(title=title, due=f"{b.due.isoformat()}T17:00:00+04:00" if b.due else None), p, db)
            out = {"say": f"Done. The task is in “{t['project']}”.", "to": "/tasks"}
        else:
            if not any(x["key"] == ref for x in workflows.catalog(p, db)["items"]):
                raise HTTPException(403, "That request form isn't available to you.")
            out = {"say": "The form is open. Check it and submit it yourself.", "to": f"/requests?new={ref}", "form": True}
    except (HTTPException, httpx.HTTPError) as x:
        db.rollback()
        if not isinstance(x, httpx.TimeoutException):                   # after a timeout it may have worked: never offer to send it twice
            db.execute(update(KiloAction).where(KiloAction.id == aid).values(state="open"))
            db.commit()
        if isinstance(x, HTTPException):
            raise
        raise HTTPException(502, "No answer from the ticket system. Look in Tickets before you try again." if isinstance(x, httpx.TimeoutException) else "The ticket system isn't answering.")
    audit(db, p.username, f"kilo.{kind}", ref or title[:80], None, client_ip(req))
    db.commit()
    return out


@router.post("/actions/{aid}/cancel")
def cancel(aid: str, p=Depends(current), db: DB = Depends(get_db)):
    _take(db, p, aid, "cancelled")
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ where the person is
def place(db: DB, p, route: str) -> dict:
    """The page or record on screen and what KILO offers there. A record is named only when this person may open it."""
    from .kilo import pages_for
    path, _, qs = route.partition("?")
    path = "/" + path.strip("/")
    arg = dict(x.split("=", 1) for x in qs.split("&") if "=" in x)
    page = next((x for x in sorted(pages_for(p), key=lambda x: -len(x[0])) if path == x[0] or (x[0] != "/" and path.startswith(x[0] + "/"))), None)
    out = {"page": page[1] if page else "", "about": page[2] if page else "", "record": "", "facts": "", "offers": []}
    try:
        if m := re.fullmatch(r"/requests/(\d+)", path):
            r = workflows._get(db, int(m[1]), p)
            out["record"], out["facts"] = f"Request {r.ref}", f"{r.title}; status {r.status}; raised by {r.requester_name}"
            out["offers"] = [("What is the status of this request?", "What is the status of this request?"), ("Remind me about it", f"remind me to check request {r.ref} tomorrow")]
        elif path == "/policies" and arg.get("p", "").isdigit():
            x = next((x for x in culture.policies(p, db)["items"] if str(x["id"]) == arg["p"] and x["active"]), None)
            if x:
                out["record"], out["facts"] = f"Policy: {x['title']}", (x["summary"] or x["body"])[:500]
                out["offers"] = [("Explain this policy", f"Explain the policy {x['title']} in simple words")]
        elif m := re.fullmatch(r"/devices/([\w.:-]{2,80})", path):
            out["offers"] = [("Report a problem with it", f"create a ticket for a problem with device {m[1]}")]
    except HTTPException:
        pass
    if not out["offers"]:
        out["offers"] = {"/tickets": [("Create a ticket", "create a ticket")], "/tasks": [("Add a task", "add a task")], "/requests": [("Start an expense claim", "start an expense claim"), ("Ask for a purchase", "start a purchase requisition")],
                         "/stores": [("Request material", "start a stores requisition")], "/fleet": [("Request a vehicle", "start a vehicle request")], "/consoles/assets": [("Look up a device", "look up device ")]}.get(path, [])
        if page and path != "/":
            out["offers"] = out["offers"] + [("What can I do here?", f"What can I do on the {page[1]} page?")]
    out["offers"] = [{"label": a, "say": b, "edit": b.endswith(" ") or b in ("create a ticket", "add a task")} for a, b in out["offers"]][:3]
    return out


@router.get("/place")
def get_place(route: str = "", p=Depends(current), db: DB = Depends(get_db)):
    d = place(db, p, route[:300])
    return {k: d[k] for k in ("page", "record", "offers")}


# ------------------------------------------------------------------ the morning briefing: facts only, no AI
@router.get("/briefing")
def briefing(p=Depends(current), db: DB = Depends(get_db)):
    from .kilo import TZ, summary
    t = datetime.now(TZ)
    s = summary(p)
    out = []

    def add(icon, text, to, urgent=False):
        out.append({"icon": icon, "text": text, "to": to, "urgent": urgent})
    n = lambda x, one, many=None: f"{x} {one if x == 1 else many or one + 's'}"      # noqa: E731
    cx = workflows._Ctx(db, p)
    todo = sum(1 for r in db.scalars(select(workflows.WfRequest).where(workflows.WfRequest.status.in_(["open", "returned"])).limit(2000)) if workflows.can_act(db, p, r, ctx=cx))
    if todo:
        add("check-square", f"{n(todo, 'request')} waiting for you", "/requests?box=todo", True)
    if s["tasks_late"]:
        add("alert", f"{n(s['tasks_late'], 'task')} late", "/tasks", True)
    if s["tasks_today"]:
        add("calendar", f"{n(s['tasks_today'], 'task')} due today", "/tasks")
    a = meetings.actions(box="mine", done=False, p=p, db=db)
    if a["open"]:
        add("clipboard", f"{n(a['open'], 'meeting action')} open" + (f", {a['overdue']} late" if a["overdue"] else ""), "/meetings", bool(a["overdue"]))
    day0 = t.replace(hour=0, minute=0, second=0, microsecond=0)
    for m in db.scalars(select(meetings.Meeting).where(meetings.Meeting.starts >= day0, meetings.Meeting.starts < day0 + timedelta(1), or_(func.lower(meetings.Meeting.organiser) == p.username.lower(), meetings.Meeting.id > 0)).order_by(meetings.Meeting.starts)):
        if m.organiser == p.username.lower() or p.username.lower() in (m.attendees or []):
            add("calendar", f"{m.starts.astimezone(TZ):%H:%M} {m.title}", "/meetings")
    read_ = culture.policies(p, db)["pending"]
    if read_:
        add("file-text", f"{n(read_, 'policy', 'policies')} to read and confirm", "/policies")
    if s["tickets_open"]:
        add("ticket", f"{n(s['tickets_open'], 'open ticket')}", "/tickets")
    return {"date": t.date().isoformat(), "hour": t.hour, "first": p.first_name or (p.name or p.username).split(" ")[0], "items": out}
