"""Management register: risks and decisions, per division (22 Dec 2026).

Risks: what could go wrong, how likely, how bad, who owns it, what is being done, when to look again.
Decisions: what was decided, why, by whom and when — so nobody has to remember who agreed what in which meeting.

Who: superadmins and dashboard admins see every division; a division's owners (SG-Owners-<division>) and people given the
"Management register" permission see and edit their own division's register and the group-wide one (division "").
Staff without that never see it. The division guard sits on both tables."""
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Date, DateTime, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/govern")
RISK_STATUS = ("open", "watch", "closed")


class Risk(Base):
    __tablename__ = "gov_risks"
    id: Mapped[int] = mapped_column(primary_key=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    title: Mapped[str] = mapped_column(String(160))
    detail: Mapped[str] = mapped_column(Text, default="")
    likelihood: Mapped[int] = mapped_column(Integer, default=3)
    impact: Mapped[int] = mapped_column(Integer, default=3)
    owner: Mapped[str] = mapped_column(String(160), default="")
    mitigation: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(12), default="open")
    review: Mapped[date | None] = mapped_column(Date, nullable=True)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Decision(Base):
    __tablename__ = "gov_decisions"
    id: Mapped[int] = mapped_column(primary_key=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    title: Mapped[str] = mapped_column(String(160))
    context: Mapped[str] = mapped_column(Text, default="")
    decision: Mapped[str] = mapped_column(Text, default="")
    decided_by: Mapped[str] = mapped_column(String(200), default="")
    day: Mapped[date] = mapped_column(Date)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(Risk, division=Risk.division, company=True)
divs.guard(Decision, division=Decision.division, company=True)


def reach(p) -> set | None:
    """Divisions whose register this person may use: None = all, empty set = none."""
    if p.superadmin or p.role == "admin":
        return None
    owned = teams.owner_of(p.groups)
    if authz.can(p, "feature:governance", "full"):
        owned.add((p.division or "").lower())
    return {d for d in owned if d in teams.division_keys()} | ({""} if owned else set())


def _may(p, division: str) -> bool:
    r = reach(p)
    return r is None or division in r


def _need(p):
    if reach(p) == set():
        raise HTTPException(403, "The management register is for the owners and management.")


def _risk(r: Risk) -> dict:
    return {"id": r.id, "division": r.division, "title": r.title, "detail": r.detail, "likelihood": r.likelihood, "impact": r.impact,
            "score": r.likelihood * r.impact, "owner": r.owner, "mitigation": r.mitigation, "status": r.status,
            "review": r.review.isoformat() if r.review else None, "by": r.by, "at": r.at.isoformat()}


def _dec(d: Decision) -> dict:
    return {"id": d.id, "division": d.division, "title": d.title, "context": d.context, "decision": d.decision, "decided_by": d.decided_by,
            "day": d.day.isoformat(), "by": d.by}


@router.get("")
def register(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need(p)
    r = reach(p)
    risks = [x for x in db.scalars(select(Risk).execution_options(all_divisions=True).order_by(Risk.status, (Risk.likelihood * Risk.impact).desc(), Risk.id)) if _may(p, x.division)]
    decs = [x for x in db.scalars(select(Decision).execution_options(all_divisions=True).order_by(Decision.day.desc(), Decision.id.desc()).limit(300)) if _may(p, x.division)]
    return {"risks": [_risk(x) for x in risks], "decisions": [_dec(x) for x in decs],
            "divisions": list(teams.division_keys()) if r is None else [d for d in teams.division_keys() if d in r], "statuses": RISK_STATUS}


class RiskIn(BaseModel):
    division: str = Field("", max_length=24)
    title: str = Field(min_length=3, max_length=160)
    detail: str = Field("", max_length=4000)
    likelihood: int = Field(3, ge=1, le=5)
    impact: int = Field(3, ge=1, le=5)
    owner: str = Field("", max_length=160)
    mitigation: str = Field("", max_length=4000)
    status: str = Field("open", pattern="^(open|watch|closed)$")
    review: date | None = None


def _get(db, model, oid, p):
    x = db.scalar(select(model).where(model.id == oid).execution_options(all_divisions=True))
    if not x or not _may(p, x.division):
        raise HTTPException(404, "Not found.")
    return x


@router.post("/risks")
def add_risk(b: RiskIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need(p)
    if b.division not in teams.division_keys() or not _may(p, b.division):
        raise HTTPException(403, "Not your division.")
    x = Risk(**b.model_dump(), by=p.username)
    db.add(x)
    db.flush()
    audit(db, p.username, "govern.risk_add", x.title, {"division": x.division}, client_ip(req))
    db.commit()
    return {"ok": True, "id": x.id}


@router.put("/risks/{rid}")
def edit_risk(rid: int, b: RiskIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    x = _get(db, Risk, rid, p)
    if b.division not in teams.division_keys() or not _may(p, b.division):
        raise HTTPException(403, "Not your division.")
    for k, v in b.model_dump().items():
        setattr(x, k, v)
    audit(db, p.username, "govern.risk_edit", x.title, {"status": x.status}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/risks/{rid}")
def del_risk(rid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    x = _get(db, Risk, rid, p)
    audit(db, p.username, "govern.risk_delete", x.title, None, client_ip(req))
    db.delete(x)
    db.commit()
    return {"ok": True}


class DecIn(BaseModel):
    division: str = Field("", max_length=24)
    title: str = Field(min_length=3, max_length=160)
    context: str = Field("", max_length=4000)
    decision: str = Field(min_length=3, max_length=4000)
    decided_by: str = Field("", max_length=200)
    day: date


@router.post("/decisions")
def add_dec(b: DecIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need(p)
    if b.division not in teams.division_keys() or not _may(p, b.division):
        raise HTTPException(403, "Not your division.")
    x = Decision(**b.model_dump(), by=p.username)
    db.add(x)
    db.flush()
    audit(db, p.username, "govern.decision_add", x.title, {"division": x.division}, client_ip(req))
    db.commit()
    return {"ok": True, "id": x.id}


@router.put("/decisions/{did}")
def edit_dec(did: int, b: DecIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    x = _get(db, Decision, did, p)
    if b.division not in teams.division_keys() or not _may(p, b.division):
        raise HTTPException(403, "Not your division.")
    for k, v in b.model_dump().items():
        setattr(x, k, v)
    audit(db, p.username, "govern.decision_edit", x.title, None, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/decisions/{did}")
def del_dec(did: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    x = _get(db, Decision, did, p)
    audit(db, p.username, "govern.decision_delete", x.title, None, client_ip(req))
    db.delete(x)
    db.commit()
    return {"ok": True}
