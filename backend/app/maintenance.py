"""Maintenance windows — planned work. While a window is active, the chosen machines (or the whole estate) are marked "in maintenance" on the
Infrastructure map and Down watch neither opens incidents nor pushes alerts for them. Superadmins create/delete; IT can read. Stored in settings["maintenance"]."""
import time, uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db
from .models import Setting

router = APIRouter(prefix="/api/maintenance")


def _all(db):
    row = db.get(Setting, "maintenance")
    return list((row.value or {}).get("list") or []) if row else []


def _save(db, lst):
    row = db.get(Setting, "maintenance")
    if row:
        row.value = {"list": lst}
    else:
        db.add(Setting(key="maintenance", value={"list": lst}))
    db.commit()


def active(db):
    """[(window, set(node ids) or None for everything)] for windows running right now."""
    now = time.time()
    return [(w, set(w["targets"]) if w.get("targets") else None) for w in _all(db) if w["start"] <= now < w["end"]]


def covers(act, node_id):
    for w, t in act:
        if t is None or node_id in t:
            return w
    return None


@router.get("")
def list_(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")
    now = time.time()
    lst = [w for w in _all(db) if w["end"] > now - 7 * 86400]
    return {"windows": sorted(lst, key=lambda w: w["start"]), "can_edit": bool(p.superadmin), "now": now}


class In(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    note: str = Field(default="", max_length=500)
    start: float
    end: float
    targets: list[str] = Field(default_factory=list, max_length=80)


@router.post("")
def create(b: In, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins schedule maintenance.")
    if b.end <= b.start or b.end - b.start > 14 * 86400:
        raise HTTPException(400, "The end must be after the start, and a window can last at most 14 days.")
    w = {"id": uuid.uuid4().hex[:10], "title": b.title.strip(), "note": b.note.strip(), "start": b.start, "end": b.end, "targets": b.targets, "by": p.username}
    _save(db, _all(db) + [w])
    audit(db, p.username, "maintenance.create", w["id"], {"title": w["title"]})
    db.commit()
    return w


@router.delete("/{wid}")
def delete(wid: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins change maintenance.")
    lst = _all(db)
    if not any(w["id"] == wid for w in lst):
        raise HTTPException(404, "No such window")
    _save(db, [w for w in lst if w["id"] != wid])
    audit(db, p.username, "maintenance.delete", wid)
    db.commit()
    return {"ok": True}
