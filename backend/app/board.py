"""Company announcements (with read receipts) and the company links board."""
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db
from .models import Announcement, AnnouncementRead, LinkItem, User
from .personal import notify

router = APIRouter(prefix="/api")
LEVELS = ("info", "important", "urgent")


def _now():
    return datetime.now(timezone.utc)


# ------------------------------------------------------------------ announcements
class AnnIn(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    body: str = Field("", max_length=8000)
    level: str = "info"
    pinned: bool = False
    days: int = Field(0, ge=0, le=365)       # 0 = never expires


def _poster(p):
    return authz.can(p, "feature:announce", "full")


@router.get("/announcements")
def announcements(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    poster = _poster(p)
    q = select(Announcement).order_by(Announcement.pinned.desc(), Announcement.created_at.desc()).limit(200)
    if not poster:
        q = q.where(or_(Announcement.expires_at.is_(None), Announcement.expires_at > _now()))
    rows = db.scalars(q).all()
    read = set(db.scalars(select(AnnouncementRead.ann_id).where(AnnouncementRead.username == p.username)).all())
    counts = {}
    if poster and rows:
        for aid in db.scalars(select(AnnouncementRead.ann_id).where(AnnouncementRead.ann_id.in_([r.id for r in rows]))).all():
            counts[aid] = counts.get(aid, 0) + 1
    people = db.query(User).filter(User.enabled.is_(True)).count() if poster else 0
    return {"poster": poster, "people": people, "items": [
        {"id": a.id, "title": a.title, "body": a.body, "level": a.level, "pinned": a.pinned, "by": a.created_name or a.created_by, "at": a.created_at.isoformat(),
         "expires": a.expires_at.isoformat() if a.expires_at else None, "expired": bool(a.expires_at and a.expires_at <= _now()), "read": a.id in read,
         **({"reads": counts.get(a.id, 0)} if poster else {})} for a in rows],
        "unread": sum(1 for a in rows if a.id not in read and not (a.expires_at and a.expires_at <= _now()))}


@router.post("/announcements")
def post_announcement(body: AnnIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't post announcements.")
    if body.level not in LEVELS:
        raise HTTPException(422, "Unknown level.")
    a = Announcement(title=body.title.strip(), body=body.body.strip(), level=body.level, pinned=body.pinned, created_by=p.username, created_name=p.name,
                     expires_at=_now() + timedelta(days=body.days) if body.days else None)
    db.add(a); db.flush()
    if body.level != "info":          # only important and urgent ones ring the bell (and the phone) for everyone
        names = [u for (u,) in db.execute(select(User.username).where(User.enabled.is_(True))).all()]
        notify(db, names, "announcement", ("🚨 " if body.level == "urgent" else "📢 ") + a.title, a.body[:300], "/announcements")
    audit(db, p.username, "announcement.post", a.title, {"level": a.level})
    db.commit()
    return {"ok": True, "id": a.id}


@router.post("/announcements/{aid}/read")
def mark_read(aid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not db.get(Announcement, aid):
        raise HTTPException(404, "Not found.")
    if not db.scalar(select(AnnouncementRead.id).where(AnnouncementRead.ann_id == aid, AnnouncementRead.username == p.username)):
        db.add(AnnouncementRead(ann_id=aid, username=p.username)); db.commit()
    return {"ok": True}


@router.post("/announcements/read-all")
def mark_all(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    have = set(db.scalars(select(AnnouncementRead.ann_id).where(AnnouncementRead.username == p.username)).all())
    for aid in db.scalars(select(Announcement.id)).all():
        if aid not in have:
            db.add(AnnouncementRead(ann_id=aid, username=p.username))
    db.commit()
    return {"ok": True}


@router.delete("/announcements/{aid}")
def delete_announcement(aid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _poster(p):
        raise HTTPException(403, "You can't remove announcements.")
    a = db.get(Announcement, aid)
    if not a:
        raise HTTPException(404, "Not found.")
    audit(db, p.username, "announcement.delete", a.title)
    db.query(AnnouncementRead).filter(AnnouncementRead.ann_id == aid).delete()
    db.delete(a); db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ links board
class LinkIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    url: str = Field(..., max_length=600)
    category: str = Field("General", max_length=80)
    note: str = Field("", max_length=240)
    emoji: str = Field("", max_length=8)
    sort: int = Field(100, ge=0, le=9999)


def _clean_url(u: str) -> str:
    u = u.strip()
    if not urlparse(u).scheme:
        u = "https://" + u
    x = urlparse(u)
    if x.scheme not in ("http", "https") or not x.netloc:
        raise HTTPException(422, "Use a web address that starts with http:// or https://")
    return u


@router.get("/links")
def links(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(LinkItem).order_by(LinkItem.category, LinkItem.sort, LinkItem.title)).all()
    return {"editor": authz.can(p, "feature:links_edit", "full"), "items": [{"id": r.id, "title": r.title, "url": r.url, "category": r.category, "note": r.note, "emoji": r.emoji, "sort": r.sort} for r in rows]}


@router.post("/links")
def add_link(body: LinkIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "feature:links_edit", "full"):
        raise HTTPException(403, "You can't edit the links board.")
    r = LinkItem(**{**body.model_dump(), "url": _clean_url(body.url), "category": body.category.strip() or "General"}, created_by=p.username)
    db.add(r); audit(db, p.username, "links.add", r.title); db.commit()
    return {"ok": True, "id": r.id}


@router.put("/links/{lid}")
def edit_link(lid: int, body: LinkIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "feature:links_edit", "full"):
        raise HTTPException(403, "You can't edit the links board.")
    r = db.get(LinkItem, lid)
    if not r:
        raise HTTPException(404, "Not found.")
    for k, v in body.model_dump().items():
        setattr(r, k, _clean_url(v) if k == "url" else v)
    audit(db, p.username, "links.edit", r.title); db.commit()
    return {"ok": True}


@router.delete("/links/{lid}")
def del_link(lid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "feature:links_edit", "full"):
        raise HTTPException(403, "You can't edit the links board.")
    r = db.get(LinkItem, lid)
    if not r:
        raise HTTPException(404, "Not found.")
    audit(db, p.username, "links.delete", r.title); db.delete(r); db.commit()
    return {"ok": True}
