"""Internal vacancies: HR posts open positions, staff apply or refer someone. Growing people from inside before hiring from outside.
A vacancy belongs to a division, or to the whole group (division ""). Staff see their own division's and the group's (divs.guard,
company=True); HR of that division sees who applied. An application is personal: the applicant and the hiring HR see it, nobody else."""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, hr
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/jobs")


class Vacancy(Base):
    __tablename__ = "vacancies"
    id: Mapped[int] = mapped_column(primary_key=True)
    division: Mapped[str] = mapped_column(String(40), default="", index=True)       # "" = whole group
    title: Mapped[str] = mapped_column(String(160))
    site: Mapped[str] = mapped_column(String(80), default="")
    kind: Mapped[str] = mapped_column(String(40), default="Full time")
    body: Mapped[str] = mapped_column(Text, default="")
    open: Mapped[bool] = mapped_column(Boolean, default=True)
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Application(Base):
    __tablename__ = "vacancy_applications"
    __table_args__ = (UniqueConstraint("vacancy_id", "username", "refer_name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    vacancy_id: Mapped[int] = mapped_column(ForeignKey("vacancies.id", ondelete="CASCADE"), index=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(160), default="")
    refer_name: Mapped[str] = mapped_column(String(160), default="")              # "" = applying for themselves
    note: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(Vacancy, division=Vacancy.division, company=True)
divs.guard(Application, who=Application.username)


def _hr(p, division: str) -> bool:
    if p.superadmin or p.role == "admin":
        return True
    s = hr.hr_scope(p)
    return s is None or (division or "") in (s or set())


def _is_hr(p) -> bool:
    return p.superadmin or p.role == "admin" or hr.hr_scope(p) != set()


@router.get("")
def board(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    mine = {(a.vacancy_id, a.refer_name) for a in db.scalars(select(Application).where(Application.username == me))}
    rows = db.scalars(select(Vacancy).order_by(Vacancy.open.desc(), Vacancy.at.desc()).limit(200)).all()
    out = []
    for v in rows:
        if not v.open and not _hr(p, v.division):
            continue
        x = {"id": v.id, "division": v.division, "title": v.title, "site": v.site, "kind": v.kind, "body": v.body, "open": v.open, "at": v.at.isoformat(),
             "applied": (v.id, "") in mine, "can_manage": _hr(p, v.division)}
        if x["can_manage"]:
            x["applicants"] = [{"name": a.name, "username": a.username, "refer": a.refer_name, "note": a.note, "at": a.at.isoformat()}
                               for a in db.scalars(select(Application).where(Application.vacancy_id == v.id).order_by(Application.at))]
        out.append(x)
    return {"items": out, "can_post": _is_hr(p)}


class VacIn(BaseModel):
    division: str = Field("", max_length=40)
    title: str = Field(min_length=3, max_length=160)
    site: str = Field("", max_length=80)
    kind: str = Field("Full time", max_length=40)
    body: str = Field("", max_length=4000)


@router.post("")
def post(b: VacIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _is_hr(p) or not _hr(p, b.division):
        raise HTTPException(403, "Only HR of that division posts its vacancies.")
    v = Vacancy(division=b.division.lower(), title=b.title.strip(), site=b.site.strip(), kind=b.kind.strip(), body=b.body.strip(), by=p.username)
    db.add(v)
    db.flush()
    audit(db, p.username, "jobs.post", str(v.id), {"division": v.division}, client_ip(req))
    db.commit()
    return {"ok": True, "id": v.id}


@router.post("/{vid}/close")
def close(vid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    v = db.get(Vacancy, vid)
    if not v or not _hr(p, v.division):
        raise HTTPException(404, "Not found.")
    v.open = False
    audit(db, p.username, "jobs.close", str(v.id), None, client_ip(req))
    db.commit()
    return {"ok": True}


class ApplyIn(BaseModel):
    refer_name: str = Field("", max_length=160)
    note: str = Field("", max_length=2000)


@router.post("/{vid}/apply")
def apply(vid: int, b: ApplyIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    v = db.get(Vacancy, vid)                                        # the guard hides vacancies of other divisions
    if not v or not v.open:
        raise HTTPException(404, "This vacancy is not open.")
    me = p.username.lower()
    if db.scalar(select(Application.id).where(Application.vacancy_id == vid, Application.username == me, Application.refer_name == b.refer_name.strip())):
        raise HTTPException(409, "You already did this for this vacancy.")
    db.add(Application(vacancy_id=vid, username=me, name=p.name or me, refer_name=b.refer_name.strip(), note=b.note.strip()))
    audit(db, p.username, "jobs.apply", str(vid), {"referral": bool(b.refer_name.strip())}, client_ip(req))
    db.commit()
    return {"ok": True}
