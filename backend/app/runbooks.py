"""Runbooks — short how-to procedures for IT (what to do when X happens), optionally linked to systems on the Infrastructure map.
IT can read; superadmins create/edit/delete. Stored in settings["runbooks"]; a starter set is added the first time."""
import time, uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db
from .models import Setting

router = APIRouter(prefix="/api/runbooks")
KEY = "runbooks"

SEED = [
    {"title": "Add a new server to the workspace", "tags": ["servers"], "targets": [],
     "body": "1. Install the monitoring agent (node exporter) on the server.\n2. Add it to Prometheus.\n3. To manage it over SSH, add it under Linux hosts in nexus-setup.\n4. Check it appears on the Infrastructure page."},
    {"title": "Someone leaves the organisation", "tags": ["people"], "targets": [],
     "body": "1. HR files the leaving request (Joiners & leavers).\n2. On the last day, disable the account in the directory.\n3. Collect equipment and update the asset register.\n4. Remove their devices from device management."},
]


def _all(db):
    row = db.get(Setting, KEY)
    if row is None:
        lst = [{**r, "id": uuid.uuid4().hex[:8], "updated": time.time(), "by": "system"} for r in SEED]
        db.add(Setting(key=KEY, value={"list": lst}))
        db.commit()
        return lst
    return list((row.value or {}).get("list") or [])


def _save(db, lst):
    row = db.get(Setting, KEY)
    row.value = {"list": lst}
    db.commit()


def _read(p):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")


@router.get("")
def list_(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _read(p)
    return {"runbooks": sorted(_all(db), key=lambda r: r["title"].lower()), "can_edit": bool(p.superadmin)}


class In(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    body: str = Field(default="", max_length=20000)
    tags: list[str] = Field(default_factory=list, max_length=12)
    targets: list[str] = Field(default_factory=list, max_length=40)


@router.post("")
def create(b: In, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins write runbooks.")
    lst = _all(db)
    r = {**b.model_dump(), "id": uuid.uuid4().hex[:8], "updated": time.time(), "by": p.username}
    _save(db, lst + [r])
    audit(db, p.username, "runbook.create", r["id"], {"title": r["title"]})
    db.commit()
    return r


@router.put("/{rid}")
def update(rid: str, b: In, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins write runbooks.")
    lst = _all(db)
    for i, r in enumerate(lst):
        if r["id"] == rid:
            lst[i] = {**b.model_dump(), "id": rid, "updated": time.time(), "by": p.username}
            _save(db, lst)
            audit(db, p.username, "runbook.update", rid, {"title": b.title})
            db.commit()
            return lst[i]
    raise HTTPException(404, "No such runbook")


@router.delete("/{rid}")
def delete(rid: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins delete runbooks.")
    lst = _all(db)
    if not any(r["id"] == rid for r in lst):
        raise HTTPException(404, "No such runbook")
    _save(db, [r for r in lst if r["id"] != rid])
    audit(db, p.username, "runbook.delete", rid)
    db.commit()
    return {"ok": True}
