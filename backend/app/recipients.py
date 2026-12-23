"""Who gets the system alerts on the phone: the push app (each person sets it up) and WhatsApp (dash-wa-alerts, free CallMeBot service).

Admins only. Phone numbers and CallMeBot keys are stored encrypted and never sent back to the browser. The WhatsApp service asks for its
recipients over localhost with its own key. A WhatsApp message passes through callmebot.com, so it carries only the alert's title."""
import hashlib
import hmac
import logging
import re
from datetime import datetime

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, DateTime, String, Text, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, push
from .auth import audit, client_ip, current
from .crypt import EncText
from .db import Base, get_db
from .models import Setting, User, UserPrefs, now

log = logging.getLogger("nexus.recipients")
router = APIRouter(prefix="/api/alert-recipients")
internal = APIRouter(prefix="/api/internal")
SEV = "^(critical|warning|info)$"
GUIDE = "https://www.callmebot.com/blog/free-api-whatsapp-messages/"
HOW = ["Open the CallMeBot page on the person's own phone. It shows the robot's current number, which changes from time to time.",      # so it is never stored here
       "Add that number as a contact and send it the message shown on the page.", "The robot answers with a key. Enter the phone number and that key here.", "Press Test."]


class WaRecipient(Base):
    __tablename__ = "wa_recipients"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str] = mapped_column(EncText)
    apikey: Mapped[str] = mapped_column(EncText)
    min_severity: Mapped[str] = mapped_column(String(16), default="critical")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error: Mapped[str] = mapped_column(Text, default="")


def _admin(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only the administrators choose who gets alerts.")
    return p


def _mask(ph):
    return f"{ph[:4]} ••• {ph[-3:]}" if len(ph) > 8 else "•••"


def _wa(r: WaRecipient):
    return {"id": r.id, "name": r.name, "phone": _mask(r.phone or ""), "min_severity": r.min_severity, "active": r.active, "tested_at": r.tested_at.isoformat() if r.tested_at else None, "error": r.error}


@router.get("")
def listing(p=Depends(_admin), db: DB = Depends(get_db)):
    out = []
    for u, s in push._subscribers(db):
        can = authz.can(authz.principal(db, u), "feature:alerts")
        out.append({"username": u.username, "name": u.display_name or u.username, "title": u.title, "may_see_alerts": can, "on": bool(s.get("enabled", True) and s.get("alerts", True)),
                    "min_severity": s.get("min", "warning"), "quiet": s.get("quiet") if (s.get("quiet") or {}).get("on") else None, "last": s.get("last"), "sent": s.get("sent", 0)})
    return {"push": sorted(out, key=lambda x: (not x["may_see_alerts"], x["name"].lower())), "whatsapp": [_wa(r) for r in db.scalars(select(WaRecipient).order_by(WaRecipient.name))],
            "how": HOW, "guide": GUIDE, "note": "WhatsApp messages pass through callmebot.com, a free service outside the company. They carry only the alert's title."}


class PushIn(BaseModel):
    on: bool | None = None
    min_severity: str | None = Field(None, pattern=SEV)


@router.put("/push/{username}")
def push_set(username: str, b: PushIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    """Only the system alerts. Personal notices (approvals, tasks) stay the person's own choice."""
    u = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
    _, cur = push._get(db, u.id) if u else (None, None)
    if not cur:
        raise HTTPException(404, "This person hasn't set up phone alerts yet.")
    cur = dict(cur)
    if b.on is not None:
        cur["alerts"] = b.on
        if b.on:
            cur["enabled"] = True
    if b.min_severity:
        cur["min"] = b.min_severity
    audit(db, p.username, "alerts.push", u.username, b.model_dump(exclude_none=True), client_ip(req))
    push._put(db, u.id, cur)
    return {"ok": True}


class WaIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str = Field("", max_length=24)
    apikey: str = Field("", max_length=64)
    min_severity: str = Field("critical", pattern=SEV)
    active: bool = True


def _fill(r, b: WaIn, new):
    ph = "+" + re.sub(r"\D", "", b.phone).removeprefix("00") if b.phone.strip() else ""
    if (new or ph) and not re.fullmatch(r"\+[1-9]\d{8,14}", ph):
        raise HTTPException(400, "Write the phone number with its country code, for example +971 50 123 4567.")
    if (new or b.apikey.strip()) and not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", b.apikey.strip()):
        raise HTTPException(400, "Enter the key the robot sent.")
    r.name, r.min_severity, r.active = b.name.strip(), b.min_severity, b.active
    if ph:
        r.phone = ph
    if b.apikey.strip():
        r.apikey = b.apikey.strip()


@router.post("/whatsapp")
def wa_add(b: WaIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    r = WaRecipient(created_by=p.username)
    _fill(r, b, True)
    db.add(r)
    audit(db, p.username, "alerts.whatsapp.add", r.name, {"min": r.min_severity}, client_ip(req))
    db.commit()
    return _wa(r)


def _row(db, rid) -> WaRecipient:
    r = db.get(WaRecipient, rid)
    if not r:
        raise HTTPException(404, "Not found.")
    return r


@router.put("/whatsapp/{rid}")
def wa_save(rid: int, b: WaIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    r = _row(db, rid)
    _fill(r, b, False)
    audit(db, p.username, "alerts.whatsapp.save", r.name, {"min": r.min_severity, "active": r.active}, client_ip(req))
    db.commit()
    return _wa(r)


@router.delete("/whatsapp/{rid}")
def wa_remove(rid: int, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    r = _row(db, rid)
    audit(db, p.username, "alerts.whatsapp.remove", r.name, None, client_ip(req))
    db.delete(r)
    db.commit()
    return {"ok": True}


def _send(phone, key, text):
    r = httpx.get("https://api.callmebot.com/whatsapp.php", params={"phone": phone, "text": text, "apikey": key}, timeout=30)
    body = r.text.upper()
    if r.status_code >= 400 or ("ERROR" in body and "QUEUED" not in body and "SENT" not in body):
        raise RuntimeError("CallMeBot refused it. Check the number and the key.")


@router.post("/whatsapp/{rid}/test")
def wa_test(rid: int, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    r = _row(db, rid)
    try:
        _send(r.phone, r.apikey, "✅ NEXUS-GRID dashboard: WhatsApp alerts are working.")
        r.error, r.tested_at = "", now()
    except Exception as e:
        r.error = str(e)[:200] if isinstance(e, RuntimeError) else "CallMeBot is not answering. Try again later."
    audit(db, p.username, "alerts.whatsapp.test", r.name, {"ok": not r.error}, client_ip(req))
    db.commit()
    if r.error:
        raise HTTPException(502, r.error)
    return {"ok": True, "message": "Sent. It arrives within a minute."}


@internal.get("/wa-recipients")
def for_service(req: Request, db: DB = Depends(get_db)):
    """The WhatsApp service (same machine) reads its list here every minute."""
    s = db.get(Setting, "wa_service")
    want = (s.value or {}).get("key_hash", "") if s else ""
    got = hashlib.sha256(req.headers.get("x-wa-key", "").encode()).hexdigest()
    if not want or not hmac.compare_digest(got, want) or (req.client and req.client.host not in ("127.0.0.1", "::1", "testclient")) or req.headers.get("x-real-ip"):
        raise HTTPException(404)
    return {"recipients": [{"name": r.name, "phone": r.phone, "apikey": r.apikey, "min_severity": r.min_severity} for r in db.scalars(select(WaRecipient).where(WaRecipient.active.is_(True)))]}
