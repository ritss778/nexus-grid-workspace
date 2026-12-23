"""New people, from the account to the last handed-over item: one page per joiner.

The account itself is made by HR's onboarding (portal/onboard.py + ga-onboard-runner). This page joins what comes after it: the first
sign-in, laptop, SIM, phone (with its own NEXUS-GRID-MDM code), training, documents and the small things done by hand. Every step is read
from the system that owns it, so "done" always means really done. Equipment is asked for with the normal request form, so a step that
needs an approval waits for it.

Who: HR for its own division, IT for its own divisions, admins for all (divs.guard limits the list by itself)."""
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, Integer, String, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, hr, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import LifecycleJob, User, now

router = APIRouter(prefix="/api/joiners")
ITEMS = {"laptop": "Laptop", "sim": "SIM / data", "phone": "Phone"}
MANUAL = [("contract", "Contract and ID copies filed", "hr"), ("tour", "Shown around, introduced to the team", "hr"), ("desk", "Desk, chair and extension ready", "it"), ("rules", "IT rules explained", "it")]


class JoinerMark(Base):
    __tablename__ = "joiner_marks"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    key: Mapped[str] = mapped_column(String(24))
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(JoinerMark, who=JoinerMark.username)


def _is_it(p) -> bool:
    return p.superadmin or p.role in ("admin", "siteadmin")


def _may(p: authz.Principal = Depends(current)):
    if not (_is_it(p) or hr.is_hr(p)):
        raise HTTPException(403, "New joiners are looked after by HR and IT.")
    return p


def _user(db, p, username) -> User:
    u = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
    if not u or not divs.sees(p, u.division):
        raise HTTPException(404, "No such person.")
    return u


def _things():
    """Everything handed out, by person: {username: {laptop: [...], sim: [...], phone: [...]}} and the known Snipe-IT accounts."""
    from . import assets as A
    out = {}
    for a in A._rows("hardware"):
        u = str(a.get("assigned_user") or "").lower()
        if u:
            c = str(a.get("category") or "").lower()
            k = "sim" if a.get("sim") or "sim" in c else "phone" if any(x in c for x in ("phone", "mobile", "tablet")) else "laptop" if any(x in c for x in ("laptop", "desktop", "computer", "notebook", "workstation")) else ""
            if k:
                out.setdefault(u, {}).setdefault(k, []).append(f"{a.get('tag') or ''} {a.get('name') or a.get('model') or ''}".strip())
    ids = {str(x.get("username") or "").lower(): x["id"] for x in A._people()}
    return out, ids


def _phones(db):
    from . import launcher as L
    out = {}
    for d in L._get(db)["devices"].values():
        if d.get("username"):
            out.setdefault(d["username"], []).append(d.get("label") or d.get("model") or "phone")
    return out


def _steps(db, p, u: User, things, ids, phones, marks, reqs, train, docs, problem) -> list:
    n, it, has = u.username.lower(), _is_it(p), things.get(u.username.lower(), {})
    asked = {o: r for r in reqs.get(n, []) for o in (r.data or {}).get("items") or []}
    out = []

    def add(key, label, done, detail="", action=None, waiting=False, group="Equipment"):
        out.append({"key": key, "label": label, "group": group, "state": "done" if done else "waiting" if waiting else "todo", "detail": detail, "action": action})
    add("account", "Account in AD", bool(u.enabled and u.in_ad), "" if u.enabled else "switched off", group="Account")
    add("signin", "Signed in for the first time", bool(u.last_login), u.last_login.isoformat() if u.last_login else "Not yet. Give the first password in person.", group="Account")
    for k, opt in ITEMS.items():
        label, r = {"laptop": "Laptop or computer", "sim": "SIM card", "phone": "Phone"}[k], asked.get(opt)
        if problem and k not in has:
            out.append({"key": k, "label": label, "group": "Equipment", "state": "unknown", "detail": "The inventory is not answering right now.", "action": None})
        elif has.get(k):
            add(k, label, True, ", ".join(has[k][:3]))
        elif r:
            st = wf._brief(r).get("step") or {}
            add(k, label, False, f"{r.ref}: {st.get('name') or r.status}", {"label": "Open the request", "to": f"/requests/{r.id}"}, waiting=True)
        elif it and ids.get(n):
            add(k, label, False, "Not handed out yet", {"label": "Hand out", "to": f"/consoles/assets?give={ids[n]}"})
        else:
            add(k, label, False, "Not asked for yet", {"label": "Ask for it", "do": "request", "item": k})
    if has.get("phone") or phones.get(n):
        add("mdm", "Phone managed by NEXUS-GRID-MDM", bool(phones.get(n)), ", ".join(phones.get(n, [])) or "Scan the code with the reset phone.", {"label": "Make the code", "do": "code"} if it else None)
    t = train.get(n, [0, 0])
    add("training", "First training", t[1] > 0 and t[0] == t[1], f"{t[0]} of {t[1]} finished" if t[1] else "Nothing assigned yet", {"label": "Open training", "to": "/training"}, group="People")
    add("documents", "Passport and visa dates recorded", docs.get(n, 0) > 0, f"{docs.get(n, 0)} recorded" if docs.get(n) else "Needed for the renewal reminders", {"label": "Open the register", "to": "/expiry"}, group="People")
    for k, label, who in MANUAL:
        m = marks.get((n, k))
        add(k, label, bool(m), f"{m.by}, {m.at.date().isoformat()}" if m else "", {"label": "Tick", "do": "tick"} if who == "hr" or it else None, group="People" if who == "hr" else "Equipment")
    return out


def _build(db, p, users) -> list:
    from . import registers, training
    names = [u.username.lower() for u in users] or [""]
    try:
        (things, ids), problem = _things(), False
    except Exception:
        (things, ids), problem = ({}, {}), True
    phones, marks = _phones(db), {(m.username, m.key): m for m in db.scalars(select(JoinerMark).where(JoinerMark.username.in_(names)))}
    reqs, train = {}, {}
    for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.def_key == "it_equipment", wf.WfRequest.status == "open", wf.WfRequest.requester.in_(names))):
        reqs.setdefault(r.requester, []).append(r)
    for un, st in db.execute(select(training.Record.username, training.Record.status).where(training.Record.username.in_(names), training.Record.renewed.is_(False))):
        x = train.setdefault(un, [0, 0])
        x[1] += 1
        x[0] += st in ("completed", "waived")
    docs = dict(db.execute(select(registers.ExpiryItem.owner, func.count()).where(registers.ExpiryItem.owner.in_(names), registers.ExpiryItem.archived.is_(False)).group_by(registers.ExpiryItem.owner)).all())
    line, out = hr.line_managers(), []
    for u in users:
        s = _steps(db, p, u, things, ids, phones, marks, reqs, train, docs, problem)
        done = sum(1 for x in s if x["state"] == "done")
        out.append({"username": u.username, "name": u.display_name or u.username, "title": u.title, "division": u.division, "department": u.department.name if u.department else "",
                    "manager": line.get(u.username.lower(), ""), "steps": s, "done": done, "total": len(s), "complete": done == len(s)})
    return out


@router.get("")
def listing(days: int = 60, p=Depends(_may), db: DB = Depends(get_db)):
    since = now() - timedelta(days=max(7, min(days, 365)))
    started = {}
    for j in db.scalars(select(LifecycleJob).where(LifecycleJob.kind == "joiner", LifecycleJob.dry_run.is_(False), LifecycleJob.created_at >= since).order_by(LifecycleJob.id)):
        started.setdefault(j.username.lower(), j.created_at)
    users = [u for u in db.scalars(select(User).where(func.lower(User.username).in_(list(started) or [""]), User.enabled.is_(True))) if divs.sees(p, u.division)]
    items = _build(db, p, users)
    for x in items:
        x["since"] = started[x["username"].lower()].isoformat()
    return {"items": sorted(items, key=lambda x: (x["complete"], x["since"]), reverse=False), "it": _is_it(p), "hr": hr.is_hr(p) or p.superadmin,
            "can_create": hr.is_hr(p) or p.superadmin or p.role == "admin", "items_to_ask": [{"key": k, "name": v} for k, v in ITEMS.items()]}


@router.get("/{username}")
def one(username: str, p=Depends(_may), db: DB = Depends(get_db)):
    return _build(db, p, [_user(db, p, username)])[0]


class AskIn(BaseModel):
    items: list[str] = Field(min_length=1, max_length=3)
    note: str = Field("", max_length=1000)
    needed_by: str = Field("", max_length=10)


@router.post("/{username}/request")
def ask(username: str, b: AskIn, req: Request, p=Depends(_may), db: DB = Depends(get_db)):
    """The normal equipment request, raised for the joiner: their manager approves, then IT hands it over."""
    u, want = _user(db, p, username), [ITEMS[i] for i in b.items if i in ITEMS]
    if not want:
        raise HTTPException(400, "Choose what is needed.")
    asked = {o for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.def_key == "it_equipment", wf.WfRequest.status == "open", wf.WfRequest.requester == u.username.lower())) for o in (r.data or {}).get("items") or []}
    if set(want) & asked:
        raise HTTPException(409, "Already asked for: " + ", ".join(sorted(set(want) & asked)))
    data = {"items": want, "detail": b.note.strip() or f"For the new colleague {u.display_name or u.username}.", "for_whom": u.username, **({"needed_by": b.needed_by} if b.needed_by else {})}
    return wf.create(wf.NewReq(def_key="it_equipment", data=data, on_behalf_of=u.username), req, p, db)


class CodeIn(BaseModel):
    policy: str = Field("", max_length=40)


@router.post("/{username}/phone-code")
def phone_code(username: str, b: CodeIn, req: Request, p=Depends(_may), db: DB = Depends(get_db)):
    """A NEXUS-GRID-MDM code for exactly one phone, valid 7 days. The phone then carries the person and the division by itself."""
    if not _is_it(p):
        raise HTTPException(403, "IT makes the code.")
    from . import launcher_enrol as E
    u = _user(db, p, username)
    first = (u.display_name or u.username).split(" ")[0]
    c = E.code_add(E.CodeIn(name=f"New joiner: {u.display_name or u.username}"[:120], profile=E.Profile(label_prefix=f"{u.display_name or first}"[:40], policy=b.policy), max_uses=1, days=7, username=u.username), p, db)
    return {**c, "qr": f"/api/launcher/enrol-codes/{c['id']}/qr", "how": "Factory reset the phone, tap the first welcome screen 6 times, connect to Wi-Fi if asked, then scan."}


class TickIn(BaseModel):
    key: str
    done: bool


@router.post("/{username}/tick")
def tick(username: str, b: TickIn, req: Request, p=Depends(_may), db: DB = Depends(get_db)):
    u, who = _user(db, p, username), {k: w for k, _, w in MANUAL}.get(b.key)
    if not who:
        raise HTTPException(400, "This step ticks itself.")
    if who == "it" and not _is_it(p):
        raise HTTPException(403, "IT ticks this one.")
    m = db.scalar(select(JoinerMark).where(JoinerMark.username == u.username.lower(), JoinerMark.key == b.key))
    if b.done and not m:
        db.add(JoinerMark(username=u.username.lower(), key=b.key, by=p.name or p.username))
    elif m and not b.done:
        db.delete(m)
    audit(db, p.username, "joiner.tick", u.username, {"step": b.key, "done": b.done}, client_ip(req))
    db.commit()
    return one(username, p, db)
