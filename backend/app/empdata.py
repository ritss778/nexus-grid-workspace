"""Employee data update — HR fills in every employee's details through a time-limited link, the superadmin approves.

Flow (like asset confirmation):
1. The superadmin creates a link (People → Data updates): who may fill it in (HR people, or any HR when empty), how long it lives.
2. HR opens /hr-update/<token> (signed in), sees the whole AD employee list with today's values filled in and the required
   blanks marked, edits, adds photos (drafts save as they type) and presses "Send for approval".
3. Every changed value becomes one pending change. The superadmin approves or rejects them one by one, per person or all at once.
4. Approved values go where they belong: AD (through the superadmin's unlocked AD console session — the DC checks it), the HR
   record, the employee extras, the Expiry register (passport, visa, ID… with renewal reminders) and the profile photo.

Only the superadmin creates links and approves. The link only works for the people it names (or HR) while it is open and unexpired."""
import base64, hashlib, json, logging, re, secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import JSON, DateTime, ForeignKey, Integer, LargeBinary, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S
from . import authz, config, divs
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import ProfilePhoto, User, now
from .crypt import EncBytes, EncJSON, EncText

log = logging.getLogger("nexus.empdata")
router = APIRouter(prefix="/api/emp-update")


def _division_kind() -> str:
    """Division picker from settings.json structure.divisions (free text when none are set up)."""
    names = [d.get("name") or d.get("label") or d.get("key") for d in S.structure.get("divisions", []) if d.get("key")]
    return "select:" + "|".join(names) if names else "text"


# ---------------------------------------------------------------- field catalogue
# key, label, group, kind, required, extra   (kind: text | date | select:<a|b> | person | email | phone | photo)
# key prefix says where it lives: ad:<attribute>, hr:<HrProfile column>, x:<extra key>, doc:<Expiry kind>:<number|issued|expires>, photo
DOCS = [("Passport", "Passport"), ("Residence visa", "Visa"), ("Emirates ID", "Emirates / national ID"), ("Work permit", "Work permit"),
        ("Labour card", "Labour card"), ("Driving licence", "Driving licence"), ("Insurance", "Medical insurance"), ("Medical certificate", "Medical certificate")]
FIELDS = [
    ("photo", "Profile photo", "Identity", "photo", False),
    ("ad:givenName", "First name", "Identity", "text", True),
    ("ad:sn", "Last name", "Identity", "text", True),
    ("ad:displayName", "Display name", "Identity", "text", False),
    ("x:gender", "Gender", "Identity", "select:Male|Female", True),
    ("x:dob", "Date of birth", "Identity", "date", True),
    ("hr:nationality", "Nationality", "Identity", "text", True),
    ("hr:blood_group", "Blood group", "Identity", "select:A+|A-|B+|B-|AB+|AB-|O+|O-", True),
    ("x:marital", "Marital status", "Identity", "select:Single|Married|Divorced|Widowed", False),
    ("doc:Passport:number", "Passport number", "Identity", "text", True),
    ("ad:employeeID", "Employee ID", "Job", "text", True),
    ("ad:title", "Designation", "Job", "text", True),
    ("ad:department", "Department", "Job", "text", True),
    ("ad:division", "Division", "Job", _division_kind(), True),
    ("ad:company", "Company", "Job", "text", True),
    ("ad:physicalDeliveryOfficeName", "Office / site", "Job", "text", True),
    ("ad:manager", "Reporting manager", "Job", "person", True),
    ("hr:join_date", "Joining date", "Job", "date", True),
    ("x:employment", "Employment type", "Job", "select:Permanent|Contract|Probation|Intern|Consultant", False),
    ("ad:mobile", "Company number (company SIM)", "Contact", "phone", False),
    ("ad:telephoneNumber", "Office phone", "Contact", "phone", False),
    ("ad:ipPhone", "Extension", "Contact", "text", False),
    ("hr:phone", "Personal number", "Contact", "phone", True),
    ("hr:personal_email", "Personal e-mail", "Contact", "email", False),
    ("hr:address", "Home address", "Contact", "text", False),
    ("hr:emergency_name", "Emergency contact name", "Emergency", "text", True),
    ("hr:emergency_relation", "Relation", "Emergency", "text", False),
    ("hr:emergency_phone", "Emergency contact phone", "Emergency", "phone", True),
    ("hr:bank_name", "Bank", "Bank", "text", False),
    ("hr:iban", "IBAN / account number", "Bank", "text", False),
]
for kind, label in DOCS:
    FIELDS += ([] if kind == "Passport" else [(f"doc:{kind}:number", f"{label} number", "Documents", "text", False)]) + [
               (f"doc:{kind}:issued", f"{label} issued", "Documents", "date", False),
               (f"doc:{kind}:expires", f"{label} expires", "Documents", "date", False)]
FIELDS.append(("hr:notes", "HR notes", "Other", "text", False))
FKEYS = {f[0] for f in FIELDS}
AD_EDIT = {"givenName", "sn", "displayName", "employeeID", "title", "department", "division", "company", "physicalDeliveryOfficeName", "mobile", "telephoneNumber", "ipPhone"}
HR_COLS = {"nationality", "blood_group", "join_date", "phone", "personal_email", "address", "emergency_name", "emergency_relation", "emergency_phone", "bank_name", "iban", "notes"}


class EmpLink(Base):
    __tablename__ = "emp_update_links"
    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    hint: Mapped[str] = mapped_column(String(8), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    assignees: Mapped[list] = mapped_column(JSON, default=list)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="open")         # open | submitted | closed | revoked
    draft: Mapped[dict] = mapped_column(EncJSON, default=dict)                  # {username: {field: value}}
    submitted_by: Mapped[str] = mapped_column(String(128), default="")
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EmpPhotoDraft(Base):
    __tablename__ = "emp_update_photos"
    id: Mapped[int] = mapped_column(primary_key=True)
    link_id: Mapped[int] = mapped_column(ForeignKey("emp_update_links.id", ondelete="CASCADE"), index=True)
    username: Mapped[str] = mapped_column(String(128))
    data: Mapped[bytes] = mapped_column(LargeBinary)


class EmpChange(Base):
    __tablename__ = "emp_update_changes"
    id: Mapped[int] = mapped_column(primary_key=True)
    link_id: Mapped[int] = mapped_column(ForeignKey("emp_update_links.id", ondelete="CASCADE"), index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    field: Mapped[str] = mapped_column(String(64))
    old: Mapped[str] = mapped_column(EncText, default="")
    new: Mapped[str] = mapped_column(EncText, default="")
    blob: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)   # pending | approved | rejected | failed
    error: Mapped[str] = mapped_column(Text, default="")
    decided_by: Mapped[str] = mapped_column(String(128), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EmpExtra(Base):
    __tablename__ = "emp_extra"
    username: Mapped[str] = mapped_column(String(128), primary_key=True)
    data: Mapped[dict] = mapped_column(EncJSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# ---------------------------------------------------------------- current values
def _people(db: DB) -> dict:
    return {u.username.lower(): u for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True)))
            if not authz.SERVICE_ACCOUNT.search(u.username) and not (u.ou_path or "").startswith(("Service", "Builtin"))}


def _mine(db: DB, p) -> dict:
    """The employees whose details this person may see and fill in: their own division (the owner and admins: everybody)."""
    return {u: x for u, x in _people(db).items() if u == p.username.lower() or divs.sees(p, x.division)}


def _ad_values() -> dict:
    from . import ad
    attrs = sorted(AD_EDIT | {"sAMAccountName", "manager", "distinguishedName"})
    c = ad._conn()
    c.search(config.BASE_DN, "(&(objectClass=user)(objectCategory=person))", attributes=attrs, paged_size=1000)
    rows, dn2sam = {}, {}
    for e in c.entries:
        sam = str(e.sAMAccountName.value or "").lower()
        dn2sam[str(e.distinguishedName.value or "").lower()] = sam
        rows[sam] = {a: (str(e[a].value) if e[a].value is not None else "") for a in attrs if a not in ("sAMAccountName", "distinguishedName")}
    for r in rows.values():
        r["manager"] = dn2sam.get(r.get("manager", "").lower(), "")
    try:
        c.unbind()
    except Exception:
        pass
    return rows


def values_now(db: DB, users: list[str]) -> dict:
    from . import hr, photos, registers
    adv = _ad_values()
    hrp = {x.username: x for x in db.scalars(select(hr.HrProfile).where(hr.HrProfile.username.in_(users)))}
    ext = {x.username: x.data or {} for x in db.scalars(select(EmpExtra).where(EmpExtra.username.in_(users)))}
    docs = {}
    for it in db.scalars(select(registers.ExpiryItem).where(registers.ExpiryItem.owner.in_(users), registers.ExpiryItem.archived.is_(False)).order_by(registers.ExpiryItem.expires)):
        docs.setdefault(it.owner, {})[it.kind] = it
    pv = photos.versions(db)
    out = {}
    for u in users:
        a, h, x, d = adv.get(u, {}), hrp.get(u), ext.get(u, {}), docs.get(u, {})
        v = {}
        for k, *_ in FIELDS:
            if k == "photo":
                v[k] = pv.get(u) or ""
            elif k.startswith("ad:"):
                v[k] = a.get(k[3:], "")
            elif k.startswith("hr:"):
                val = getattr(h, k[3:], "") if h else ""
                v[k] = val.isoformat() if isinstance(val, date) else (val or "")
            elif k.startswith("x:"):
                v[k] = str(x.get(k[2:], "") or "")
            elif k.startswith("doc:"):
                _, kind, part = k.split(":")
                it = d.get(kind)
                if it:
                    v[k] = it.number if part == "number" else (getattr(it, part).isoformat() if getattr(it, part) else "")
                else:
                    v[k] = str(x.get(f"doc:{kind}:{part}", "") or "")
        out[u] = v
    return out


NEW_RE = re.compile(r"^new:[a-f0-9]{8}$")       # a person HR adds who isn't in AD yet (draft key)


def _is_new(u: str) -> bool:
    return bool(NEW_RE.match(u or ""))


_ou_cache = {"t": 0.0, "v": {}}


def _staff_ous() -> dict:
    """Every folder under Staff in AD, empty ones included. Cached 10 min; on an AD error the people-based list still works."""
    import time
    from . import ad, config
    if time.time() - _ou_cache["t"] < 600:
        return _ou_cache["v"]
    out = {}
    try:
        c = ad._conn()
        c.search(config.BASE_DN, "(objectClass=organizationalUnit)", attributes=["ou"], paged_size=2000)
        for e in c.entries:
            dn = e.entry_dn
            path = [o for o in ad._ou_path("CN=x," + dn) if o != S.structure.get("root_ou", "")]
            if path and path[0] == "Staff" and len(path) > 1:
                out[" / ".join(path)] = dn
        c.unbind()
    except Exception:
        return _ou_cache["v"]
    _ou_cache.update(t=time.time(), v=out)
    return out


def _ou_map(ppl: dict) -> dict:
    """'Staff / Sales / London' -> the OU's DN: every Staff folder in AD plus those taken from the people already in them
    (HR picks a team, not a DN)."""
    out = dict(_staff_ous())
    for u in ppl.values():
        if u.ou_path and u.dn and "," in u.dn:
            out.setdefault(u.ou_path, u.dn.split(",", 1)[1])
    return out


def _new_name(v: dict) -> str:
    return (v.get("ad:displayName") or f"{v.get('ad:givenName', '')} {v.get('ad:sn', '')}").strip() or "New employee"


def _missing(v: dict) -> list:
    return [k for k, _l, _g, _t, req in FIELDS if req and not str(v.get(k) or "").strip()]


def _clean(k: str, val) -> str:
    if k not in FKEYS or k == "photo":
        raise HTTPException(422, f"Unknown field {k}.")
    s = str(val if val is not None else "").strip()
    if len(s) > 1000 or "\0" in s:
        raise HTTPException(422, "A value is too long.")
    kind = next(f[3] for f in FIELDS if f[0] == k)
    if s and kind == "date" and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        raise HTTPException(422, "Dates must be YYYY-MM-DD.")
    if s and kind.startswith("select:") and s not in kind[7:].split("|"):
        raise HTTPException(422, f"{k}: pick one of the choices.")
    if s and kind == "person" and not re.fullmatch(r"[a-z0-9._-]{1,64}", s.lower()):
        raise HTTPException(422, "Pick the manager from the list.")
    return s.lower() if kind == "person" else s


# ---------------------------------------------------------------- links
def _sa(p: authz.Principal = Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Only the superadmin manages employee data updates.")
    return p


def _hash(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()


def _link(db: DB, token: str, p: authz.Principal, edit: bool = False) -> EmpLink:
    from . import hr
    if not re.fullmatch(r"[A-Za-z0-9_-]{20,80}", token or ""):
        raise HTTPException(404, "This link isn't valid.")
    lk = db.scalar(select(EmpLink).where(EmpLink.token_hash == _hash(token)))
    if not lk or lk.status == "revoked":
        raise HTTPException(404, "This link isn't valid any more.")
    if not (p.superadmin or p.username.lower() in [a.lower() for a in lk.assignees or []] or (not lk.assignees and hr.is_hr(p))):
        raise HTTPException(403, "This link was given to someone else.")
    if edit and (lk.status != "open" or lk.expires_at < datetime.now(timezone.utc)):
        raise HTTPException(409, "This link is closed — it was sent for approval or has expired.")
    return lk


class LinkIn(BaseModel):
    days: int = 7
    assignees: list[str] = []
    note: str = ""


@router.post("/links")
def create_link(body: LinkIn, req: Request, p=Depends(_sa), db: DB = Depends(get_db)):
    from .personal import notify
    t = secrets.token_urlsafe(32)
    days = max(1, min(60, body.days))
    who = sorted({a.strip().lower() for a in body.assignees if re.fullmatch(r"[a-z0-9._-]{1,64}", a.strip().lower())})
    lk = EmpLink(token_hash=_hash(t), hint=t[-6:], note=body.note[:1000], assignees=who, created_by=p.username,
                 expires_at=datetime.now(timezone.utc) + timedelta(days=days))
    db.add(lk); db.flush()
    url = f"/hr-update/{t}"
    if who:
        notify(db, who, "review", "Please update the employee details", body.note[:300] or f"Fill in and correct every employee's details, then send them for approval. The link works for {days} day(s).", url, {"popup": True})
    audit(db, p.username, "empdata.link", str(lk.id), {"days": days, "assignees": who}, client_ip(req))
    db.commit()
    return {"id": lk.id, "url": url, "expires": lk.expires_at.isoformat()}


@router.get("/links")
def list_links(p=Depends(_sa), db: DB = Depends(get_db)):
    cnt = {}
    for c in db.scalars(select(EmpChange)):
        cnt.setdefault(c.link_id, {}).setdefault(c.status, 0)
        cnt[c.link_id][c.status] += 1
    rows = [r for r in db.scalars(select(EmpLink).order_by(EmpLink.submitted_at.desc().nullsfirst(), EmpLink.created_at.desc()).limit(600))
            if r.hint != "self" or cnt.get(r.id, {}).get("pending") or cnt.get(r.id, {}).get("failed")][:300]
    nowt = datetime.now(timezone.utc)
    return {"links": [{"id": r.id, "hint": r.hint, "note": r.note, "assignees": r.assignees, "created_by": r.created_by, "created_at": r.created_at.isoformat(),
                       "expires_at": r.expires_at.isoformat(), "expired": r.expires_at < nowt and r.status == "open", "status": r.status,
                       "submitted_by": r.submitted_by, "submitted_at": r.submitted_at.isoformat() if r.submitted_at else None,
                       "drafted": len(r.draft or {}), "changes": cnt.get(r.id, {}), "self": r.hint == "self"} for r in rows]}


@router.get("/pending")
def all_pending(p=Depends(_sa), db: DB = Depends(get_db)):
    """Every change waiting for a decision, across HR links and people's own requests — for 'approve everything'."""
    rows = db.scalars(select(EmpChange).where(EmpChange.status == "pending").order_by(EmpChange.username, EmpChange.id)).all()
    by = {}
    for c in rows:
        by.setdefault(c.username, []).append(c.id)
    return {"ids": [c.id for c in rows], "people": len(by), "by_person": by,
            "ad": sum(1 for c in rows if c.field.startswith("ad:") or c.field == "new_user")}


# ---------------------------------------------------------------- employees fill in their own details
SELF_SKIP = {"photo"}                                   # the photo has its own button on the profile


def _self_link(db: DB, u: str, create: bool) -> EmpLink | None:
    lk = db.scalar(select(EmpLink).where(EmpLink.hint == "self", EmpLink.created_by == u).order_by(EmpLink.id.desc()))
    if lk or not create:
        return lk
    usr = _people(db).get(u)
    lk = EmpLink(token_hash=_hash(secrets.token_urlsafe(32)), hint="self", note=f"Own details — {usr.display_name if usr else u}", assignees=[u],
                 created_by=u, expires_at=datetime(2099, 1, 1, tzinfo=timezone.utc), status="submitted", draft={})
    db.add(lk); db.flush()
    return lk


@router.get("/me")
def my_details(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    u = p.username.lower()
    ppl = _people(db)
    if u not in ppl:
        raise HTTPException(404, "You aren't in the employee directory.")
    v = values_now(db, [u])[u]
    lk = _self_link(db, u, False)
    pend = {c.field: c.new for c in db.scalars(select(EmpChange).where(EmpChange.link_id == lk.id, EmpChange.status == "pending"))} if lk else {}
    return {"fields": [{"key": k, "label": l, "group": g, "kind": t, "required": r} for k, l, g, t, r in FIELDS if k not in SELF_SKIP],
            "values": v, "pending": pend,
            "people": sorted(({"username": x, "name": y.display_name or x} for x, y in ppl.items() if x != u and divs.sees(p, y.division, names=True)), key=lambda z: z["name"].lower())}


class MeIn(BaseModel):
    values: dict


@router.post("/me")
def my_details_send(body: MeIn, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from .personal import notify
    u = p.username.lower()
    ppl = _people(db)
    if u not in ppl:
        raise HTTPException(404, "You aren't in the employee directory.")
    cur = values_now(db, [u])[u]
    vals = {}
    for k, val in (body.values or {}).items():
        if k not in FKEYS or k in SELF_SKIP:
            continue
        val = _clean(k, val)
        if k == "ad:manager" and val and (val not in ppl or val == u):
            raise HTTPException(422, "Pick your manager from the list.")
        vals[k] = val
    lk = _self_link(db, u, True)
    pend = {c.field: c for c in db.scalars(select(EmpChange).where(EmpChange.link_id == lk.id, EmpChange.status == "pending"))}
    n = 0
    for k, val in vals.items():
        old = str(cur.get(k, "") or "")
        if k in pend:                                          # a newer answer replaces the one still waiting
            if val.strip() == old.strip():
                db.delete(pend[k])
            elif pend[k].new != val:
                pend[k].new = val; n += 1
        elif val.strip() != old.strip():
            db.add(EmpChange(link_id=lk.id, username=u, field=k, old=old, new=val)); n += 1
    if not n:
        db.commit()
        return {"ok": True, "changes": 0}
    lk.status, lk.submitted_by, lk.submitted_at = "submitted", u, datetime.now(timezone.utc)
    from . import authz
    sas = sorted(authz.superadmins()) or [lk.created_by]
    notify(db, set(sas), "review", f"{p.name or u} updated their own details ({n} change(s))",
           "Approve or reject them — or approve everything waiting at once.", f"/people?v=updates&link={lk.id}", {})
    audit(db, p.username, "empdata.self", str(lk.id), {"changes": n}, client_ip(req))
    db.commit()
    return {"ok": True, "changes": n}


@router.post("/links/{lid}/{action}")
def link_action(lid: int, action: str, req: Request, p=Depends(_sa), db: DB = Depends(get_db)):
    lk = db.get(EmpLink, lid)
    if not lk:
        raise HTTPException(404, "No such link.")
    if action == "revoke":
        lk.status = "revoked"
    elif action == "reopen":
        lk.status = "open"; lk.expires_at = max(lk.expires_at, datetime.now(timezone.utc) + timedelta(days=3))
    elif action == "close":
        lk.status = "closed"
    else:
        raise HTTPException(404, "Unknown action.")
    audit(db, p.username, f"empdata.link.{action}", str(lid), {}, client_ip(req))
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- HR fills in
@router.get("/form/{token}")
def form(token: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lk = _link(db, token, p)
    ppl = _mine(db, p)
    users = sorted(ppl)
    cur = values_now(db, users)
    drafts = {(d.username) for d in db.scalars(select(EmpPhotoDraft).where(EmpPhotoDraft.link_id == lk.id))}
    from .models import BillLine
    sims = {}
    for b in db.scalars(select(BillLine).where(BillLine.username != "")):
        sims.setdefault(b.username.lower(), b.number)
    rows = []
    for u in users:
        sim = {"ad:mobile": sims[u]} if u in sims and not cur[u].get("ad:mobile") else {}     # company SIM from phone billing
        v = {**cur[u], **sim, **{k: val for k, val in (lk.draft or {}).get(u, {}).items() if k in FKEYS}}
        rows.append({"username": u, "name": ppl[u].display_name or u, "ou": ppl[u].ou_path, "current": cur[u], "values": v,
                     "photo_draft": u in drafts, "missing": _missing({**v, "photo": v.get("photo") or ("x" if u in drafts else "")})})
    for k, v in (lk.draft or {}).items():
        if _is_new(k) and (not v.get("new:ou") or v["new:ou"] in _ou_map(ppl) or divs.scope(p) is None):
            rows.append({"username": k, "name": _new_name(v), "ou": v.get("new:ou", ""), "current": {}, "values": v, "new": True,
                         "photo_draft": k in drafts, "missing": _missing({**v, "photo": "x" if k in drafts else ""})})
    return {"fields": [{"key": k, "label": l, "group": g, "kind": t, "required": r} for k, l, g, t, r in FIELDS],
            "people": rows, "ous": sorted(_ou_map(ppl)), "status": lk.status, "expires_at": lk.expires_at.isoformat(), "note": lk.note,
            "editable": lk.status == "open" and lk.expires_at >= datetime.now(timezone.utc)}


class DraftIn(BaseModel):
    username: str
    values: dict


@router.put("/form/{token}/draft")
def save_draft(token: str, body: DraftIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lk = _link(db, token, p, edit=True)
    u = body.username.lower()
    d = dict(lk.draft or {})
    if _is_new(u):
        if body.values.get("__remove"):
            d.pop(u, None); lk.draft = d
            for ph in db.scalars(select(EmpPhotoDraft).where(EmpPhotoDraft.link_id == lk.id, EmpPhotoDraft.username == u)):
                db.delete(ph)
            db.commit()
            return {"ok": True}
        if u not in d and sum(1 for k in d if _is_new(k)) >= 100:
            raise HTTPException(409, "Up to 100 new employees per link.")
        vals = {}
        for k, v in body.values.items():
            if k == "new:ou":
                v = str(v or "").strip()
                if v and v not in _ou_map(_mine(db, p)):
                    raise HTTPException(422, "Pick the team from the list.")
                vals[k] = v
            elif k == "new:sam":
                v = str(v or "").strip().lower()
                if v and not re.fullmatch(r"[a-z][a-z0-9._-]{1,19}", v):
                    raise HTTPException(422, "Sign-in name: letters, digits, dot, dash; up to 20.")
                vals[k] = v
            else:
                vals[k] = _clean(k, v)
        d[u] = {**d.get(u, {}), **vals}
        lk.draft = d
        db.commit()
        return {"ok": True}
    if u not in _mine(db, p):
        raise HTTPException(404, "No such employee.")
    d[u] = {**d.get(u, {}), **{k: _clean(k, v) for k, v in body.values.items()}}
    lk.draft = d
    db.commit()
    return {"ok": True}


class PhotoIn(BaseModel):
    data: str


@router.put("/form/{token}/photo/{username}")
def draft_photo(token: str, username: str, body: PhotoIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from . import photos
    lk = _link(db, token, p, edit=True)
    u = username.lower()
    if not ((_is_new(u) and u in (lk.draft or {})) or u in _mine(db, p)):
        raise HTTPException(404, "No such employee.")
    raw = body.data.split(",", 1)[1] if body.data.startswith("data:") else body.data
    try:
        b = base64.b64decode(raw, validate=True)
    except Exception:
        raise HTTPException(422, "That isn't a valid picture.")
    if len(b) > photos.IN_MAX:
        raise HTTPException(413, "The picture is too big (12 MB max).")
    out = photos.render(b, photos.Adjust())
    row = db.scalar(select(EmpPhotoDraft).where(EmpPhotoDraft.link_id == lk.id, EmpPhotoDraft.username == u))
    if row:
        row.data = out
    else:
        db.add(EmpPhotoDraft(link_id=lk.id, username=u, data=out))
    db.commit()
    return {"ok": True}


@router.get("/form/{token}/photo/{username}")
def draft_photo_get(token: str, username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from fastapi import Response
    lk = _link(db, token, p)
    if not _is_new(username.lower()) and username.lower() not in _mine(db, p):
        raise HTTPException(404, "No photo.")
    row = db.scalar(select(EmpPhotoDraft).where(EmpPhotoDraft.link_id == lk.id, EmpPhotoDraft.username == username.lower()))
    if not row:
        raise HTTPException(404, "No photo.")
    return Response(row.data, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@router.post("/form/{token}/submit")
def submit(token: str, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from .personal import notify
    lk = _link(db, token, p, edit=True)
    ppl = _people(db)
    from .models import BillLine
    adm = _ad_values()
    for b in db.scalars(select(BillLine).where(BillLine.username != "")):          # pre-filled company SIM numbers (only where AD has none) count as edits
        u = b.username.lower()
        if u in ppl and not adm.get(u, {}).get("mobile") and "ad:mobile" not in (lk.draft or {}).get(u, {}):
            lk.draft = {**(lk.draft or {}), u: {**(lk.draft or {}).get(u, {}), "ad:mobile": b.number}}
    users = sorted(set(lk.draft or {}) & set(ppl))
    cur = values_now(db, users) if users else {}
    n = 0
    for u in users:
        for k, val in (lk.draft or {}).get(u, {}).items():
            old = str(cur[u].get(k, "") or "")
            if k in FKEYS and k != "photo" and str(val).strip() != old.strip():
                db.add(EmpChange(link_id=lk.id, username=u, field=k, old=old, new=str(val).strip())); n += 1
    for k, v in list((lk.draft or {}).items()):
        if not _is_new(k):
            continue
        if not any(str(v.get(x) or "").strip() for x in ("ad:givenName", "ad:sn", "ad:displayName")):
            continue                     # an "Add a missing employee" row left without any name: skipped, not a blocker
        need = [l for key, l in (("ad:givenName", "first name"), ("ad:sn", "last name"), ("new:ou", "team")) if not str(v.get(key) or "").strip()]
        if need:
            raise HTTPException(422, f"New employee '{_new_name(v)}': add the {', '.join(need)} first (or remove them).")
        db.add(EmpChange(link_id=lk.id, username=k, field="new_user", old="", new=json.dumps({a: b for a, b in v.items() if str(b).strip()}))); n += 1
    for ph in db.scalars(select(EmpPhotoDraft).where(EmpPhotoDraft.link_id == lk.id)):
        if ph.username in ppl or (_is_new(ph.username) and ph.username in (lk.draft or {})):
            db.add(EmpChange(link_id=lk.id, username=ph.username, field="photo", old="", new="new photo", blob=ph.data)); n += 1
    if not n:
        raise HTTPException(409, "Nothing was changed — edit some details first.")
    lk.status, lk.submitted_by, lk.submitted_at = "submitted", p.username, datetime.now(timezone.utc)
    from . import authz
    sas = sorted(authz.superadmins()) or [lk.created_by]
    notify(db, {lk.created_by, *sas}, "review", f"{p.name or p.username} sent {n} employee detail change(s) for approval",
           "Approve them one by one, per person or all at once.", f"/people?v=updates&link={lk.id}", {"popup": True})
    audit(db, p.username, "empdata.submit", str(lk.id), {"changes": n}, client_ip(req))
    db.commit()
    return {"ok": True, "changes": n}


# ---------------------------------------------------------------- approval
@router.get("/links/{lid}/changes")
def changes(lid: int, p=Depends(_sa), db: DB = Depends(get_db)):
    ppl = _people(db)
    lab = {k: l for k, l, *_ in FIELDS}
    rows = db.scalars(select(EmpChange).where(EmpChange.link_id == lid).order_by(EmpChange.username, EmpChange.id)).all()
    names = {u: (x.display_name or u) for u, x in ppl.items()}
    for c in rows:
        if c.field == "new_user":
            try:
                v = json.loads(c.new or "{}")
            except ValueError:
                v = {}
            names[c.username] = _new_name(v) + " (new)"
    out = []
    for c in rows:
        if c.field != "new_user":
            continue
        v = json.loads(c.new or "{}")
        det = [{"label": "Team (AD folder)", "value": v.get("new:ou", "")}, {"label": "Sign-in name", "value": c.old or v.get("new:sam") or "made from the name"}]
        det += [{"label": l, "value": (names.get(v[k], v[k]) if k == "ad:manager" else v[k])} for k, l, *_ in FIELDS if k in v and k != "photo"]
        out.append((c.id, det, f"{v.get('ad:title', '')} · {v.get('new:ou', '')}".strip(" ·")))
    det_by = {i: (d, sm) for i, d, sm in out}
    return {"changes": [{"id": c.id, "username": c.username, "name": names.get(c.username, c.username), "field": c.field, "label": lab.get(c.field, c.field),
                         "old": names.get(c.old, c.old) if c.field == "ad:manager" else c.old, "new": names.get(c.new, c.new) if c.field == "ad:manager" else c.new,
                         "status": c.status, "error": c.error, "decided_by": c.decided_by,
                         **({"label": "New employee account", "old": "", "new": det_by[c.id][1] + (f" · created as {c.old}" if c.old else ""), "details": det_by[c.id][0]} if c.field == "new_user" else {})}
                        for c in rows]}


@router.get("/changes/{cid}/photo")
def change_photo(cid: int, p=Depends(_sa), db: DB = Depends(get_db)):
    from fastapi import Response
    c = db.get(EmpChange, cid)
    if not c or not c.blob:
        raise HTTPException(404, "No photo.")
    return Response(c.blob, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


class DecideIn(BaseModel):
    ids: list[int]
    approve: bool


def _apply_ad(req: Request, p, db: DB, per_user: dict) -> dict:
    """{username: {attr: value}} -> AD through the engine with the superadmin's unlocked AD session. Returns {username: error|''}."""
    from . import consoles
    pw = consoles._unlocked_pw(req)
    if not pw:
        raise HTTPException(423, "Unlock the AD console first, then approve again.")
    ppl = _people(db)
    res = {}
    for u, attrs in per_user.items():
        usr = ppl.get(u) or db.scalar(select(User).where(func.lower(User.username) == u.lower(), User.in_ad.is_(True)))   # switched-off accounts too (new hires before handover)
        if not usr or not usr.dn:
            res[u] = "Not found in AD."; continue
        body = {"dn": usr.dn, "attrs": {k: v for k, v in attrs.items() if k != "manager"}}
        if "manager" in attrs:
            m = ppl.get(attrs["manager"])
            if attrs["manager"] and not (m and m.dn):
                res[u] = "Manager not found."; continue
            body["manager"] = m.dn if attrs["manager"] else "-"
        if not body["attrs"]:
            body["attrs"] = {}
        r = consoles._engine.post(f"{consoles.ENGINE}/ad/user/update", content=json.dumps(body),
                                  headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username, "X-Nexus-IP": client_ip(req),
                                           "X-Nexus-Pw": base64.b64encode(pw.encode()).decode(), "Content-Type": "application/json"})
        if r.status_code == 423:
            raise HTTPException(423, "Unlock the AD console first, then approve again.")
        res[u] = "" if r.status_code == 200 else (r.json().get("error") if r.headers.get("content-type", "").startswith("application/json") else f"AD error {r.status_code}")
        if not res[u]:                                   # show it in the dashboard straight away (the AD sync would catch up later)
            for a, col in (("displayName", "display_name"), ("givenName", "first_name"), ("title", "title")):
                if a in attrs and attrs[a]:
                    setattr(usr, col, attrs[a])
    return res


def _apply_local(db: DB, username: str, field: str, new: str, blob, p, nowt):
    """One approved value that lives in the dashboard (HR record, extras, Expiry register, photo)."""
    from . import hr, registers
    if field.startswith("hr:"):
        col = field[3:]
        pr = db.get(hr.HrProfile, username) or hr.HrProfile(username=username)
        db.add(pr)
        setattr(pr, col, date.fromisoformat(new) if col == "join_date" and new else (None if col == "join_date" else new))
        pr.updated_by, pr.updated_at = p.username, nowt
    elif field.startswith("x:"):
        ex = db.get(EmpExtra, username) or EmpExtra(username=username, data={})
        db.add(ex)
        ex.data = {**(ex.data or {}), field[2:]: new}; ex.updated_at = nowt
    elif field.startswith("doc:"):
        _, kind, part = field.split(":")
        it = db.scalar(select(registers.ExpiryItem).where(registers.ExpiryItem.owner == username, registers.ExpiryItem.kind == kind).order_by(registers.ExpiryItem.expires.desc()))
        if it:
            if part == "number":
                it.number = new
            else:
                setattr(it, part, date.fromisoformat(new) if new else (None if part == "issued" else it.expires))
        elif part == "expires" and new:
            u = db.scalar(select(User).where(User.username == username))
            ex = db.get(EmpExtra, username)
            extra = (ex.data or {}) if ex else {}
            db.add(registers.ExpiryItem(kind=kind, title=f"{kind} — {u.display_name if u else username}", owner=username,
                                        owner_name=u.display_name if u else username, division=u.division if u else "", team="HR",
                                        number=extra.get(f"doc:{kind}:number", ""), expires=date.fromisoformat(new),
                                        issued=date.fromisoformat(extra[f"doc:{kind}:issued"]) if extra.get(f"doc:{kind}:issued") else None))
        else:                                    # no register entry yet (needs an expiry date): keep it with the extras
            ex = db.get(EmpExtra, username) or EmpExtra(username=username, data={})
            db.add(ex)
            ex.data = {**(ex.data or {}), field[4:]: new}; ex.updated_at = nowt
    elif field == "photo" and blob:
        sha = hashlib.sha1(blob).hexdigest()
        ph = db.get(ProfilePhoto, username)
        if ph:
            ph.data, ph.mime, ph.sha, ph.source, ph.updated_at = blob, "image/jpeg", sha, "upload", nowt
        else:
            db.add(ProfilePhoto(username=username, data=blob, mime="image/jpeg", sha=sha, source="upload"))


def _create_user(req: Request, p, db: DB, c, nowt) -> str:
    """Approved 'new employee': create the AD account (disabled, random password, must change it) in the chosen team's OU,
    set the other AD fields, store the dashboard-side details, and pull the account into the directory. Returns the sign-in name."""
    from . import consoles, ad
    pw = consoles._unlocked_pw(req)
    if not pw:
        raise HTTPException(423, "Unlock the AD console first, then approve again.")
    v = json.loads(c.new or "{}")
    ppl = _people(db)
    ou = _ou_map(ppl).get(v.get("new:ou", ""))
    if not ou:
        raise ValueError("The team (AD folder) no longer exists — pick another in AD.")
    taken = set(_ad_values())
    base = v.get("new:sam") or re.sub(r"[^a-z0-9]", "", (v.get("ad:givenName", "")[:1] + v.get("ad:sn", "")).lower())[:18] or "user"
    if v.get("new:sam") and base in taken:
        raise ValueError(f"The sign-in name '{base}' is already taken.")
    sam, i = base, 2
    while sam in taken:
        sam, i = f"{base}{i}", i + 1
    hdr = {"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username, "X-Nexus-IP": client_ip(req),
           "X-Nexus-Pw": base64.b64encode(pw.encode()).decode(), "Content-Type": "application/json"}
    def eng(route, body):
        r = consoles._engine.post(f"{consoles.ENGINE}/ad/{route}", content=json.dumps(body), headers=hdr)
        if r.status_code == 423:
            raise HTTPException(423, "Unlock the AD console first, then approve again.")
        if r.status_code != 200:
            raise ValueError(r.json().get("error") if r.headers.get("content-type", "").startswith("application/json") else f"AD error {r.status_code}")
        return r.json()
    temp = secrets.token_urlsafe(18) + "aA1!"                          # never shown: the account starts disabled, reset it in the AD console
    made = eng("user/create", {"ou": ou, "sam": sam, "givenName": v.get("ad:givenName", ""), "sn": v.get("ad:sn", ""), "displayName": v.get("ad:displayName", ""),
                               "password": temp, "mustChange": True, "enabled": False,
                               **{a: v[f"ad:{a}"] for a in ("title", "department", "company", "physicalDeliveryOfficeName", "employeeID", "telephoneNumber") if v.get(f"ad:{a}")}})
    more = {a: v[f"ad:{a}"] for a in ("mobile", "ipPhone", "division") if v.get(f"ad:{a}")}
    try:                                                                # sign-in suffix: the one most people in that team use
        from collections import Counter
        c2 = ad._conn(); c2.search(ou, "(&(objectClass=user)(userPrincipalName=*))", attributes=["userPrincipalName"], paged_size=500)
        suf = Counter(str(e.userPrincipalName.value).partition("@")[2].lower() for e in c2.entries if "@" in str(e.userPrincipalName.value or ""))
        c2.unbind()
        if suf:
            more["userPrincipalName"] = f"{sam}@{suf.most_common(1)[0][0]}"
    except Exception as e:
        log.warning("upn suffix for %s: %s", sam, e)
    upd = {"dn": made["dn"], "attrs": more}
    if v.get("ad:manager") and ppl.get(v["ad:manager"]) and ppl[v["ad:manager"]].dn:
        upd["manager"] = ppl[v["ad:manager"]].dn
    if more or "manager" in upd:
        eng("user/update", upd)
    for k, val in v.items():
        if k.startswith(("hr:", "x:", "doc:")) and str(val).strip():
            _apply_local(db, sam, k, str(val), None, p, nowt)
    try:
        ad.sync_one(sam)                                                # into the directory now, not at the next 5-minute sync
    except Exception as e:
        log.warning("sync after create %s: %s", sam, e)
    audit(db, p.username, "empdata.create_user", sam, {"ou": v.get("new:ou")}, client_ip(req))
    return sam


@router.post("/decide")
def decide(body: DecideIn, req: Request, p=Depends(_sa), db: DB = Depends(get_db)):
    from . import hr, photos, registers
    rows = [c for c in db.scalars(select(EmpChange).where(EmpChange.id.in_(body.ids[:5000]))) if c.status in ("pending", "failed")]
    order = {k: i for i, (k, *_r) in enumerate(FIELDS)}
    order["new_user"] = -1                                              # the account exists before its photo
    rows.sort(key=lambda c: (c.username, order.get(c.field, 999)))     # a document's number and issue date land before its expiry
    nowt = datetime.now(timezone.utc)
    if not body.approve:
        for c in rows:
            c.status, c.decided_by, c.decided_at, c.error = "rejected", p.username, nowt, ""
        audit(db, p.username, "empdata.reject", "", {"n": len(rows)}, client_ip(req))
        db.commit()
        return {"ok": True, "approved": 0, "rejected": len(rows), "failed": 0}
    ad_per, done, failed = {}, [], []
    created = {}                                                         # new:xxxx -> sam
    for c in rows:
        if c.field != "new_user":
            continue
        try:
            created[c.username] = _create_user(req, p, db, c, nowt)
            c.old, c.status, c.error = created[c.username], "approved", ""; done.append(c.id)
        except HTTPException:
            raise
        except Exception as e:
            c.status, c.error = "failed", str(e)[:300]; failed.append(c.id)
        c.decided_by, c.decided_at = p.username, nowt
    for c in [c for c in rows if _is_new(c.username) and c.field != "new_user"]:     # e.g. the new person's photo
        made = created.get(c.username) or db.scalar(select(EmpChange.old).where(EmpChange.link_id == c.link_id, EmpChange.username == c.username,
                                                                                 EmpChange.field == "new_user", EmpChange.status == "approved"))
        if not made:
            c.status, c.error, c.decided_by, c.decided_at = "failed", "Approve the new employee's account first.", p.username, nowt
            failed.append(c.id)
        else:
            _apply_local(db, made, c.field, c.new, c.blob, p, nowt)
            c.status, c.error, c.decided_by, c.decided_at = "approved", "", p.username, nowt; done.append(c.id)
    rows = [c for c in rows if not _is_new(c.username)]
    for c in rows:
        if c.field.startswith("ad:"):
            ad_per.setdefault(c.username, {})[c.field[3:]] = c.new
    ad_res = _apply_ad(req, p, db, ad_per) if ad_per else {}
    for c in rows:
        err = ""
        try:
            if c.field.startswith("ad:"):
                err = ad_res.get(c.username, "")
                if not err and c.field == "ad:manager":
                    pr = db.get(hr.HrProfile, c.username)
                    if pr and pr.line_manager:
                        pr.line_manager = c.new           # the HR record overrides AD, keep them the same
            else:
                _apply_local(db, c.username, c.field, c.new, c.blob, p, nowt)
            db.flush()
        except Exception as e:
            err = f"{type(e).__name__}: {str(e)[:200]}"
            log.warning("empdata apply %s %s: %s", c.username, c.field, err)
        c.decided_by, c.decided_at = p.username, nowt
        if err:
            c.status, c.error = "failed", err; failed.append(c.id)
        else:
            c.status, c.error = "approved", ""; done.append(c.id)
    hr._adc["t"] = 0; hr._lmc["t"] = 0                 # managers and phones show up straight away
    # dated documents that arrived before their expiry: fill number / issued on the new register rows
    audit(db, p.username, "empdata.approve", "", {"approved": len(done), "failed": len(failed)}, client_ip(req))
    db.commit()
    return {"ok": True, "approved": len(done), "rejected": 0, "failed": len(failed)}


# ---------------------------------------------------------------- profile: the approved details
@router.get("/person/{username}")
def person_details(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from . import hr
    u = username.lower()
    if not (p.superadmin or (hr.is_hr(p) and u in _mine(db, p)) or p.username.lower() == u):
        return {"hidden": True, "groups": [], "missing": 0}           # only the person, HR and the superadmin see these
    if u not in _people(db):
        raise HTTPException(404, "No such employee.")
    v = values_now(db, [u])[u]
    ppl = _people(db)
    groups = {}
    for k, l, g, t, req in FIELDS:
        if k == "photo":
            continue
        val = v.get(k, "")
        if k == "ad:manager" and val:
            val = ppl[val].display_name if val in ppl else val
        groups.setdefault(g, []).append({"key": k, "label": l, "value": val, "required": req})
    return {"groups": [{"name": g, "fields": f} for g, f in groups.items()], "missing": len(_missing(v))}
