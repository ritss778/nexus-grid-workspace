"""Canteen: the kitchen posts each site's menu, staff say whether they will eat, the kitchen sees how many to cook for.
Menus belong to a site, not a person. Who eats is personal: each person sees only their own choice; the kitchen and admins see counts
and, for their site, names (so food can be handed out). Divisions stay apart through divs.guard."""
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import Date, DateTime, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, live, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/canteen")
MEALS = ("breakfast", "lunch", "dinner")


class CanteenMenu(Base):
    __tablename__ = "canteen_menus"
    __table_args__ = (UniqueConstraint("site", "day", "meal"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    site: Mapped[str] = mapped_column(String(40), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    meal: Mapped[str] = mapped_column(String(12))
    items: Mapped[str] = mapped_column(Text, default="")
    serving: Mapped[str] = mapped_column(String(40), default="")      # e.g. "12:30-14:00"
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CanteenRsvp(Base):
    __tablename__ = "canteen_rsvps"
    __table_args__ = (UniqueConstraint("site", "day", "meal", "username"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    site: Mapped[str] = mapped_column(String(40), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    meal: Mapped[str] = mapped_column(String(12))
    username: Mapped[str] = mapped_column(String(128), index=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(CanteenRsvp, who=CanteenRsvp.username)


def _kitchen(p) -> bool:
    return p.superadmin or p.role == "admin" or authz.can(p, "feature:canteen_admin", "full")


def _sites(db):
    return {s["key"]: s for s in live._sites(db)}


def _today(site) -> date:
    return datetime.now(ZoneInfo(site.get("tz") or str(teams.tz()))).date()


@router.get("")
def board(site: str = Query("", max_length=40), day: date | None = None, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    sites = _sites(db)
    if not sites:
        raise HTTPException(409, "Add your sites on the Sites page first.")
    key = site if site in sites else next(iter(sites))
    s = sites[key]
    d = day or _today(s)
    menus = {m.meal: m for m in db.scalars(select(CanteenMenu).where(CanteenMenu.site == key, CanteenMenu.day == d))}
    mine = set(db.scalars(select(CanteenRsvp.meal).where(CanteenRsvp.site == key, CanteenRsvp.day == d, CanteenRsvp.username == p.username.lower())))
    counts = dict(db.execute(select(CanteenRsvp.meal, func.count()).where(CanteenRsvp.site == key, CanteenRsvp.day == d).group_by(CanteenRsvp.meal)
                             .execution_options(all_divisions=True)).all())
    kit = _kitchen(p)
    out = []
    for m in MEALS:
        x = menus.get(m)
        row = {"meal": m, "items": x.items if x else "", "serving": x.serving if x else "", "eating": m in mine, "count": counts.get(m, 0)}
        if kit:
            row["names"] = sorted(db.scalars(select(CanteenRsvp.username).where(CanteenRsvp.site == key, CanteenRsvp.day == d, CanteenRsvp.meal == m)
                                             .execution_options(all_divisions=True)))
        out.append(row)
    return {"site": {"key": key, "name": s["name"]}, "sites": [{"key": k, "name": v["name"]} for k, v in sites.items()], "day": d.isoformat(),
            "meals": out, "kitchen": kit}


class MenuIn(BaseModel):
    site: str = Field(max_length=40)
    day: date
    meal: str = Field(pattern="^(breakfast|lunch|dinner)$")
    items: str = Field("", max_length=1500)
    serving: str = Field("", max_length=40)


@router.put("/menu")
def put_menu(b: MenuIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _kitchen(p):
        raise HTTPException(403, "Only the kitchen and administrators post the menu.")
    if b.site not in _sites(db):
        raise HTTPException(404, "Unknown site.")
    m = db.scalar(select(CanteenMenu).where(CanteenMenu.site == b.site, CanteenMenu.day == b.day, CanteenMenu.meal == b.meal)) or CanteenMenu(site=b.site, day=b.day, meal=b.meal)
    m.items, m.serving, m.by, m.at = b.items.strip(), b.serving.strip(), p.username, now()
    db.add(m)
    audit(db, p.username, "canteen.menu", f"{b.site} {b.day} {b.meal}", None, client_ip(req))
    db.commit()
    return {"ok": True}


class RsvpIn(BaseModel):
    site: str = Field(max_length=40)
    day: date
    meal: str = Field(pattern="^(breakfast|lunch|dinner)$")
    eating: bool


@router.post("/rsvp")
def rsvp(b: RsvpIn, p=Depends(current), db: DB = Depends(get_db)):
    sites = _sites(db)
    if b.site not in sites:
        raise HTTPException(404, "Unknown site.")
    if b.day < _today(sites[b.site]):
        raise HTTPException(400, "That day is over.")
    u = p.username.lower()
    row = db.scalar(select(CanteenRsvp).where(CanteenRsvp.site == b.site, CanteenRsvp.day == b.day, CanteenRsvp.meal == b.meal, CanteenRsvp.username == u))
    if b.eating and not row:
        db.add(CanteenRsvp(site=b.site, day=b.day, meal=b.meal, username=u))
    elif not b.eating and row:
        db.delete(row)
    db.commit()
    return {"ok": True}
