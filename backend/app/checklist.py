"""IT checklist — recurring routine tasks (daily / weekly / monthly) with one-click "done", who did it and when.
IT staff tick items off; superadmins edit the list. Stored in settings["checklist"]: {"tasks": [...], "done": {task_id: {"period", "by", "at"}}}."""
import time, uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz
from .auth import audit, current
from .db import get_db
from .models import Setting

router = APIRouter(prefix="/api/checklist")
TZ, KEY = ZoneInfo(S.data["org"].get("timezone") or "UTC"), "checklist"
SEED = [("Look at the Infrastructure map and Incidents", "daily", "Anything down overnight? Anything repeating?"), ("Check the notification bell", "daily", "Clear or snooze what is understood; investigate the rest."),
        ("Confirm last night's backups finished", "daily", "Reliability & backups → every machine covered and recent."),
        ("Review storage pools", "weekly", "Any pool above 75 %? Plan clean-up before 90 %."), ("Review Windows and Linux updates", "weekly", "Schedule maintenance first, then patch."),
        ("Check machines waiting to join the domain", "weekly", "Estate report → Domain."), ("Test restoring one backup", "monthly", "Restore a small VM or file to a scratch location and open it."),
        ("Review who has admin access", "monthly", "Permissions and Domain Admins: remove anyone who no longer needs it.")]


def period(every, now=None):
    d = now or datetime.now(TZ)
    return d.strftime("%Y-%m-%d") if every == "daily" else d.strftime("%G-W%V") if every == "weekly" else d.strftime("%Y-%m")


def _get(db):
    row = db.get(Setting, KEY)
    if row is None:
        v = {"tasks": [{"id": uuid.uuid4().hex[:8], "title": t, "every": e, "note": n} for t, e, n in SEED], "done": {}}
        db.add(Setting(key=KEY, value=v))
        db.commit()
        return v
    return dict(row.value or {"tasks": [], "done": {}})


def _put(db, v):
    db.get(Setting, KEY).value = v
    db.commit()


def _can(p):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")


def view(db):
    v = _get(db)
    out = []
    for t in v["tasks"]:
        d = v["done"].get(t["id"]) or {}
        out.append({**t, "done": d.get("period") == period(t["every"]), "by": d.get("by") if d.get("period") == period(t["every"]) else None, "at": d.get("at") if d.get("period") == period(t["every"]) else None})
    return out


@router.get("")
def list_(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _can(p)
    return {"tasks": view(db), "can_edit": bool(p.superadmin)}


class Done(BaseModel):
    done: bool


@router.post("/{tid}/done")
def mark(tid: str, b: Done, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _can(p)
    v = _get(db)
    t = next((x for x in v["tasks"] if x["id"] == tid), None)
    if not t:
        raise HTTPException(404, "No such task")
    if b.done:
        v["done"][tid] = {"period": period(t["every"]), "by": p.username, "at": time.time()}
    else:
        v["done"].pop(tid, None)
    _put(db, v)
    return {"ok": True}


class Task(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    every: str = Field(pattern="^(daily|weekly|monthly)$")
    note: str = Field(default="", max_length=300)


@router.post("")
def add(b: Task, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins edit the list.")
    v = _get(db)
    v["tasks"].append({"id": uuid.uuid4().hex[:8], **b.model_dump()})
    _put(db, v)
    audit(db, p.username, "checklist.add", b.title)
    db.commit()
    return {"ok": True}


@router.delete("/{tid}")
def remove(tid: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins edit the list.")
    v = _get(db)
    v["tasks"] = [t for t in v["tasks"] if t["id"] != tid]
    v["done"].pop(tid, None)
    _put(db, v)
    audit(db, p.username, "checklist.remove", tid)
    db.commit()
    return {"ok": True}
