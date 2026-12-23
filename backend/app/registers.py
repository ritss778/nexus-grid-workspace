"""Expiry register — every date that must not lapse: staff passports, visas, work permits, medical certificates, driving
licences, company trade licences, insurance, leases, certifications, contracts.

* HR, Accounts (settings.json "teams") and workflow admins manage it; each person sees their own documents (and is reminded).
* Reminders (inbox + phone push) at 60, 30, 14, 7 and 1 days, and every week once expired — to the owner and the item's team.
* A renewal can be started as a request (workflow `document_renewal`, added on first start) with one tap.
"""
import re, time, logging
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Date, DateTime, Integer, LargeBinary, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, config, divs, teams, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import Setting, User, now
from .crypt import EncBytes, EncJSON, EncText

log = logging.getLogger("nexus.registers")
router = APIRouter(prefix="/api/expiry")
KINDS = ["Passport", "Residence visa", "Work permit", "National ID", "Labour card", "Medical certificate", "Driving licence", "Professional certificate",
         "Trade licence", "Insurance", "Lease / tenancy", "Contract", "Bank guarantee", "Software licence", "Domain / SSL", "Other"]
class _Teams(dict):
    """The register's teams, read from settings each time (teams.py)."""
    NAMES = ("HR", "Accounts", "Admin", "IT", "Transport")

    def __getitem__(self, k):
        return teams.team(k)

    def get(self, k, default=None):
        return teams.team(k) if k in self.NAMES else default

    def __contains__(self, k):
        return k in self.NAMES

    def __iter__(self):
        return iter(self.NAMES)

    def __len__(self):
        return len(self.NAMES)

    def keys(self):
        return list(self.NAMES)

    def items(self):
        return [(k, teams.team(k)) for k in self.NAMES]


TEAMS = _Teams()
STEPS = (60, 30, 14, 7, 1)


class ExpiryItem(Base):
    __tablename__ = "expiry_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(48), default="Other")
    title: Mapped[str] = mapped_column(String(300), default="")
    number: Mapped[str] = mapped_column(EncText, default="")
    owner: Mapped[str] = mapped_column(String(128), default="", index=True)       # a person (username) or "" for company documents
    owner_name: Mapped[str] = mapped_column(String(256), default="")
    division: Mapped[str] = mapped_column(String(32), default="")
    team: Mapped[str] = mapped_column(String(32), default="HR")
    issued: Mapped[date | None] = mapped_column(Date, nullable=True)
    expires: Mapped[date] = mapped_column(Date, index=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    file_name: Mapped[str] = mapped_column(String(256), default="")
    file_mime: Mapped[str] = mapped_column(String(128), default="")
    content: Mapped[bytes | None] = mapped_column(EncBytes, nullable=True)
    last_notice: Mapped[int | None] = mapped_column(Integer, nullable=True)       # the reminder step already sent (days), -N for weekly overdue
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(ExpiryItem, division=ExpiryItem.division, own=(ExpiryItem.owner, ExpiryItem.updated_by))


def _mgr(p, team=None):
    """May this person manage the register (or this team's items)?"""
    if p.superadmin or authz.can(p, wf.ADMIN_AREA, "full"):
        return True
    teams = [team] if team else list(TEAMS)
    return any(wf.matches(p, TEAMS[t], None, p.division) for t in teams if t in TEAMS)


def _row(x: ExpiryItem):
    left = (x.expires - date.today()).days
    return {"id": x.id, "kind": x.kind, "title": x.title, "number": x.number, "owner": x.owner, "owner_name": x.owner_name, "division": x.division,
            "team": x.team, "issued": x.issued.isoformat() if x.issued else None, "expires": x.expires.isoformat(), "days_left": left,
            "state": "expired" if left < 0 else "due" if left <= 30 else "soon" if left <= 60 else "ok", "notes": x.notes,
            "file": x.file_name or None, "archived": x.archived}


@router.get("/items")
def items(scope: str = Query("mine", pattern="^(mine|all)$"), kind: str = "", within: int = Query(0, ge=0, le=3650), archived: bool = False,
          p=Depends(current), db: DB = Depends(get_db)):
    q = select(ExpiryItem).where(ExpiryItem.archived.is_(archived)).order_by(ExpiryItem.expires)
    if scope == "mine" or not _mgr(p):
        q = q.where(ExpiryItem.owner == p.username.lower())
    if kind:
        q = q.where(ExpiryItem.kind == kind)
    if within:
        q = q.where(ExpiryItem.expires <= date.today() + timedelta(days=within))
    rows = [_row(x) for x in db.scalars(q.limit(3000))]
    if scope == "all" and _mgr(p) and not (p.superadmin or authz.can(p, wf.ADMIN_AREA, "full")):
        mine_teams = {t for t in TEAMS if wf.matches(p, TEAMS[t], None, p.division)}
        rows = [r for r in rows if r["team"] in mine_teams or r["owner"] == p.username.lower()]
    return {"items": rows, "kinds": KINDS, "teams": list(TEAMS), "manager": _mgr(p),
            "counts": {s: sum(1 for r in rows if r["state"] == s) for s in ("expired", "due", "soon", "ok")}}


class ItemIn(BaseModel):
    id: int | None = None
    kind: str = "Other"
    title: str = Field("", max_length=300)
    number: str = Field("", max_length=128)
    owner: str = ""
    team: str = "HR"
    issued: str | None = None
    expires: str
    notes: str = Field("", max_length=4000)
    archived: bool = False
    file: dict | None = None        # {name, mime, data(base64)}


@router.put("/items")
def put_item(b: ItemIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if b.team not in TEAMS:
        raise HTTPException(400, "Unknown team.")
    if not _mgr(p, b.team):
        raise HTTPException(403, "Only HR, Accounts and admins keep the register.")
    x = db.get(ExpiryItem, b.id) if b.id else ExpiryItem()
    if b.id and not x:
        raise HTTPException(404)
    if b.id and not _mgr(p, x.team):
        raise HTTPException(403, "This entry belongs to another team.")
    old = x.expires
    try:
        x.expires = date.fromisoformat(b.expires[:10])
        x.issued = date.fromisoformat(b.issued[:10]) if b.issued else None
    except ValueError:
        raise HTTPException(400, "Dates must be YYYY-MM-DD.")
    owner = b.owner.strip().lower()
    if owner:
        u = db.scalar(select(User).where(func.lower(User.username) == owner))
        if not u:
            raise HTTPException(404, "No such person.")
        if owner != p.username.lower() and not divs.sees(p, u.division):
            raise HTTPException(403, "This person belongs to another division.")
        x.owner, x.owner_name, x.division = owner, u.display_name or owner, u.division or ""
    else:
        x.owner, x.owner_name = "", "Company"
        x.division = x.division or p.division or ""             # a company document belongs to the division that entered it
    if x.expires != old:
        x.last_notice = None                    # a renewed date starts the reminders again
    x.kind = b.kind if b.kind in KINDS else "Other"
    x.title, x.number, x.team, x.notes, x.archived = b.title or x.kind, b.number, b.team, b.notes, b.archived
    if b.file and b.file.get("data"):
        x.content, x.file_name, x.file_mime = wf.decode_upload(b.file, 12 * 2**20, "document")
    x.updated_by, x.updated_at = p.username, now()
    db.add(x)
    audit(db, p.username, "expiry.item", f"{x.kind} {x.owner_name}", {"expires": b.expires}, client_ip(req))
    db.commit()
    return {"ok": True, "id": x.id}


@router.get("/items/{iid}/file")
def item_file(iid: int, p=Depends(current), db: DB = Depends(get_db)):
    x = db.get(ExpiryItem, iid)
    if not x or not x.content or not (x.owner == p.username.lower() or _mgr(p, x.team)):
        raise HTTPException(404)
    safe = x.file_mime if re.fullmatch(r"(image/(png|jpeg|webp)|application/pdf)", x.file_mime or "") else "application/octet-stream"
    return Response(x.content, media_type=safe, headers=wf.file_headers(x.file_name, safe))


@router.post("/items/{iid}/renew")
def renew(iid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """Start the renewal as a request (Requests & approvals), so it is tracked to the end."""
    x = db.get(ExpiryItem, iid)
    if not x or not (x.owner == p.username.lower() or _mgr(p, x.team)):
        raise HTTPException(404)
    _ensure_renewal_def(db)
    res = wf.create(wf.NewReq(def_key="document_renewal", data={"document": f"{x.kind} — {x.title}", "number": x.number, "holder": x.owner_name,
                                                                 "expires": x.expires.isoformat(), "team": x.team, "register_id": str(x.id)}), req, p, db)
    return res


def _ensure_renewal_def(db):
    if db.get(wf.WfDefinition, "document_renewal"):
        return
    T = {k: v for k, v in TEAMS.items()}
    spec = {"name": "Document renewal", "category": "HR", "icon": "calendar-clock", "prefix": "REN",
            "description": "Renew a passport, visa, work permit, licence, insurance or contract before it expires.",
            "fields": [{"key": "document", "label": "Document", "type": "text", "required": True}, {"key": "number", "label": "Number", "type": "text"},
                       {"key": "holder", "label": "Holder", "type": "text"}, {"key": "expires", "label": "Expires", "type": "date", "required": True},
                       {"key": "team", "label": "Team", "type": "select", "options": list(TEAMS), "required": True}, {"key": "register_id", "label": "Register id", "type": "text"},
                       {"key": "notes", "label": "Notes", "type": "textarea"}, {"key": "copy", "label": "Current copy", "type": "file"}],
            "title": "{document} (expires {expires})",
            "steps": [{"key": f"t_{t.lower()}", "name": f"{t} renews it", "kind": "act", "who": T[t], "sla_hours": 24 * 7, "when": {"field": "team", "op": "==", "value": t},
                       "actions": [{"key": "renewed", "label": "Renewed — new date entered", "outcome": "next", "style": "primary", "hook": "expiry_renewed"},
                                   {"key": "reject", "label": "Not renewing", "outcome": "reject", "style": "danger", "comment": "required"}],
                       "fields": [{"key": "new_expiry", "label": "New expiry date", "type": "date", "required": True}, {"key": "new_number", "label": "New number", "type": "text"},
                                  {"key": "new_copy", "label": "New copy", "type": "file"}]} for t in TEAMS]}
    wf.check_spec(spec)
    db.add(wf.WfDefinition(key="document_renewal", spec=spec, enabled=True, builtin=True, updated_by="system"))
    db.flush()


@wf.hook("expiry_renewed")
def _hook_renewed(db, r, actor):
    """The renewal step's new date goes straight back into the register."""
    iid = str((r.data or {}).get("register_id") or "")
    if not iid.isdigit():
        return
    x = db.get(ExpiryItem, int(iid))
    if not x:
        return
    # the register id is a form field: only follow it when the requester could have opened this item themselves
    u = db.scalar(select(User).where(func.lower(User.username) == r.requester))
    rp = authz.principal(db, u) if u else None
    if not rp or not (x.owner == r.requester or _mgr(rp, x.team)):
        db.add(wf.WfEvent(request_id=r.id, actor_name="System", action="hook_error", label="Register not updated: this request may not change that register entry"))
        return
    try:
        x.expires = date.fromisoformat(str(r.data.get("new_expiry"))[:10])
    except ValueError:
        return
    if r.data.get("new_number"):
        x.number = str(r.data["new_number"])[:128]
    x.last_notice, x.updated_by, x.updated_at = None, actor, now()


# ================================================================== reminders
def sweep(db: DB):
    from .personal import notify
    today = date.today()
    staff = [authz.principal(db, u) for u in db.scalars(select(User).where(User.enabled.is_(True)))]
    for x in db.scalars(select(ExpiryItem).where(ExpiryItem.archived.is_(False), ExpiryItem.expires <= today + timedelta(days=60))):
        left = (x.expires - today).days
        step = next((s for s in sorted(STEPS) if left <= s and (x.last_notice is None or x.last_notice > s)), None) if left >= 0 else None
        overdue_week = -((-left) // 7) - 1 if left < 0 else None          # -1 on the day after, then once a week
        if step is None and not (left < 0 and (x.last_notice is None or x.last_notice > overdue_week)):
            continue
        team = {p.username.lower() for p in staff if x.team in TEAMS and not p.superadmin and wf.matches(p, TEAMS[x.team], None, p.division) and divs.sees(p, x.division)}
        who = sorted((team | ({x.owner} if x.owner else set())) or config.SUPERADMINS)
        what = f"{x.kind} of {x.owner_name}" if x.owner else f"{x.kind}: {x.title}"
        notify(db, who, "expiry", f"{what} {'expired ' + str(-left) + ' days ago' if left < 0 else 'expires in ' + str(left) + ' day' + ('s' if left != 1 else '')}",
               f"{x.title} · {x.expires.isoformat()}", "/expiry")          # never the number: notices also go to phones
        x.last_notice = step if step is not None else overdue_week
    db.commit()


def loop():
    time.sleep(180)
    while True:
        try:
            with SessionLocal() as db:
                s = db.get(Setting, "expiry_last_sweep")
                if not s or (s.value or {}).get("day") != date.today().isoformat():
                    sweep(db)
                    s = s or Setting(key="expiry_last_sweep")
                    s.value = {"day": date.today().isoformat()}
                    db.add(s)
                    db.commit()
        except Exception:
            log.exception("expiry sweep failed")
        time.sleep(3600)
