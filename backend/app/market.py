"""Staff noticeboard: buy and sell, give away, lost and found, carpools. Posts expire after 30 days.
A post is seen by colleagues of the same division and by head office (divs.guard, company=True), never across divisions. The author
edits or removes their own; administrators moderate reported posts. Contact goes through NEXUS-GRID Chat, so no phone numbers are published."""
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, DateTime, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import User, now

router = APIRouter(prefix="/api/market")
KINDS = {"sell": "For sale", "buy": "Wanted", "free": "Free to a good home", "lost": "Lost", "found": "Found", "carpool": "Carpool / ride share", "other": "Other"}
LIFE = timedelta(days=30)


class MarketPost(Base):
    __tablename__ = "market_posts"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(128), index=True)
    name: Mapped[str] = mapped_column(String(160), default="")
    kind: Mapped[str] = mapped_column(String(12))
    title: Mapped[str] = mapped_column(String(140))
    body: Mapped[str] = mapped_column(Text, default="")
    price: Mapped[str] = mapped_column(String(40), default="")
    site: Mapped[str] = mapped_column(String(40), default="")
    closed: Mapped[bool] = mapped_column(Boolean, default=False)
    reports: Mapped[int] = mapped_column(Integer, default=0)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


divs.guard(MarketPost, who=MarketPost.username, company=True)


def _mod(p) -> bool:
    return p.superadmin or p.role == "admin"


def _row(r, me, mod):
    return {"id": r.id, "kind": r.kind, "kind_label": KINDS.get(r.kind, r.kind), "title": r.title, "body": r.body, "price": r.price, "site": r.site,
            "name": r.name, "username": r.username, "mine": r.username == me, "closed": r.closed, "at": r.at.isoformat(),
            "expires": (r.at + LIFE).isoformat(), **({"reports": r.reports} if mod else {})}


@router.get("")
def listing(kind: str = Query("", max_length=12), q: str = Query("", max_length=60), mine: bool = False, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    me, mod = p.username.lower(), _mod(p)
    sel = select(MarketPost).where(MarketPost.at > now() - LIFE).order_by(MarketPost.at.desc())
    if mine:
        sel = sel.where(MarketPost.username == me)
    else:
        sel = sel.where(MarketPost.closed.is_(False))
    if kind in KINDS:
        sel = sel.where(MarketPost.kind == kind)
    rows = db.scalars(sel.limit(300)).all()
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r.title.lower() or ql in r.body.lower()]
    return {"items": [_row(r, me, mod) for r in rows], "kinds": KINDS, "moderator": mod}


class PostIn(BaseModel):
    kind: str = Field(pattern="^(sell|buy|free|lost|found|carpool|other)$")
    title: str = Field(min_length=3, max_length=140)
    body: str = Field("", max_length=2000)
    price: str = Field("", max_length=40)
    site: str = Field("", max_length=40)


@router.post("")
def create(b: PostIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    me = p.username.lower()
    recent = db.scalars(select(MarketPost.id).where(MarketPost.username == me, MarketPost.at > now() - timedelta(days=1))).all()
    if len(recent) >= 10:
        raise HTTPException(429, "That's 10 posts today. Please continue tomorrow.")
    r = MarketPost(username=me, name=p.name or me, kind=b.kind, title=b.title.strip(), body=b.body.strip(), price=b.price.strip(), site=b.site.strip())
    db.add(r)
    db.flush()
    audit(db, p.username, "market.post", str(r.id), {"kind": b.kind}, client_ip(req))
    db.commit()
    return {"ok": True, "id": r.id}


def _own(db, pid, p):
    r = db.get(MarketPost, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    if r.username != p.username.lower() and not _mod(p):
        raise HTTPException(403, "Only the author can change this post.")
    return r


@router.put("/{pid}")
def edit(pid: int, b: PostIn, p=Depends(current), db: DB = Depends(get_db)):
    r = _own(db, pid, p)
    r.kind, r.title, r.body, r.price, r.site = b.kind, b.title.strip(), b.body.strip(), b.price.strip(), b.site.strip()
    db.commit()
    return {"ok": True}


@router.post("/{pid}/close")
def close(pid: int, p=Depends(current), db: DB = Depends(get_db)):
    r = _own(db, pid, p)
    r.closed = True
    db.commit()
    return {"ok": True}


@router.delete("/{pid}")
def remove(pid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = _own(db, pid, p)
    audit(db, p.username, "market.remove", str(r.id), {"by_moderator": r.username != p.username.lower()}, client_ip(req))
    db.delete(r)
    db.commit()
    return {"ok": True}


@router.post("/{pid}/report")
def report(pid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    r = db.get(MarketPost, pid)
    if not r:
        raise HTTPException(404, "Not found.")
    r.reports += 1
    audit(db, p.username, "market.report", str(r.id), None, client_ip(req))
    db.commit()
    return {"ok": True}
