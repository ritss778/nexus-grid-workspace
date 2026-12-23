"""Skills directory: "who here speaks French, can weld, knows AutoCAD, holds a forklift licence?" (22 Dec 2026).

People list their own skills with a level. Anyone can search, and sees people of their own division and head office only
(divs.guard with company=True), never another division. Each person edits only their own list."""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, Integer, String, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs
from .auth import current
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/skills")
LEVELS = {1: "Learning", 2: "Good", 3: "Expert"}
SUGGEST = ["French", "English", "Arabic", "Hindi", "Excel", "AutoCAD", "Welding", "Forklift licence", "First aid", "Driving licence (heavy)",
           "Electrical maintenance", "Mechanical maintenance", "PLC programming", "Quality control", "Accounting", "Tally", "SAP",
           "Customs clearance", "Procurement", "Pharmacy", "GMP", "Lab testing", "Networking", "Photography", "Public speaking", "Training others"]


class Skill(Base):
    __tablename__ = "skills"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(80), index=True)
    level: Mapped[int] = mapped_column(Integer, default=2)
    note: Mapped[str] = mapped_column(String(200), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(Skill, who=Skill.username, company=True)


def _clean(name: str) -> str:
    return " ".join(name.split())[:80]


@router.get("")
def search(q: str = Query("", max_length=80), p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    mine = db.scalars(select(Skill).where(Skill.username == me).order_by(Skill.name)).all()
    out = {"mine": [{"id": s.id, "name": s.name, "level": s.level, "note": s.note} for s in mine], "levels": LEVELS, "suggest": SUGGEST}
    if q.strip():
        like = f"%{q.strip().lower()}%"
        rows = db.scalars(select(Skill).where(func.lower(Skill.name).like(like)).order_by(Skill.level.desc(), Skill.name).limit(300)).all()
        names = dict(db.execute(select(func.lower(User.username), User.display_name).where(func.lower(User.username).in_({r.username for r in rows} or {""}))).all())
        titles = dict(db.execute(select(func.lower(User.username), User.title).where(func.lower(User.username).in_({r.username for r in rows} or {""}))).all())
        out["results"] = [{"username": r.username, "name": names.get(r.username, r.username), "title": titles.get(r.username, ""), "skill": r.name,
                           "level": r.level, "note": r.note} for r in rows if r.username in names]   # names only for people the reader may see
    # what people around here know most (for the browse view)
    top = db.execute(select(Skill.name, func.count()).group_by(Skill.name).order_by(func.count().desc()).limit(30)).all()
    out["popular"] = [{"name": n, "count": c} for n, c in top]
    return out


class SkillIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    level: int = Field(2, ge=1, le=3)
    note: str = Field("", max_length=200)


@router.post("")
def add(b: SkillIn, p=Depends(current), db: DB = Depends(get_db)):
    me, name = p.username.lower(), _clean(b.name)
    if db.scalar(select(func.count()).select_from(Skill).where(Skill.username == me)) >= 40:
        raise HTTPException(429, "That's 40 skills. Remove some first.")
    s = db.scalar(select(Skill).where(Skill.username == me, func.lower(Skill.name) == name.lower()))
    if s:
        s.level, s.note = b.level, b.note.strip()
    else:
        db.add(Skill(username=me, name=name, level=b.level, note=b.note.strip()))
    db.commit()
    return {"ok": True}


@router.delete("/{sid}")
def remove(sid: int, p=Depends(current), db: DB = Depends(get_db)):
    s = db.get(Skill, sid)
    if not s or s.username != p.username.lower():
        raise HTTPException(404, "Not found.")
    db.delete(s)
    db.commit()
    return {"ok": True}
