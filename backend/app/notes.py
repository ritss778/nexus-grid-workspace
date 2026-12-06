"""Personal notes: quick sticky notes / checklists, private to each person (table notes)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import current
from .db import get_db
from .models import Note

router = APIRouter(prefix="/api/notes")
COLORS = {"", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"}


class NoteIn(BaseModel):
    title: str = Field("", max_length=200)
    body: str = Field("", max_length=20000)
    color: str = ""
    pinned: bool = False
    done: bool = False


def _row(n: Note):
    return {"id": n.id, "title": n.title, "body": n.body, "color": n.color, "pinned": n.pinned, "done": n.done, "updated": n.updated_at.isoformat()}


def _mine(db: DB, p: authz.Principal, nid: int) -> Note:
    n = db.get(Note, nid)
    if not n or n.username != p.username:
        raise HTTPException(404, "Note not found.")
    return n


@router.get("")
def list_notes(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(Note).where(Note.username == p.username).order_by(Note.pinned.desc(), Note.updated_at.desc()).limit(500)).all()
    return {"notes": [_row(n) for n in rows]}


@router.post("")
def create(body: NoteIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if body.color not in COLORS:
        raise HTTPException(422, "Unknown colour.")
    if db.query(Note).filter(Note.username == p.username).count() >= 500:
        raise HTTPException(409, "You have 500 notes. Delete some first.")
    n = Note(username=p.username, **body.model_dump())
    db.add(n); db.commit(); db.refresh(n)
    return _row(n)


@router.put("/{nid}")
def update(nid: int, body: NoteIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if body.color not in COLORS:
        raise HTTPException(422, "Unknown colour.")
    n = _mine(db, p, nid)
    for k, v in body.model_dump().items():
        setattr(n, k, v)
    db.commit(); db.refresh(n)
    return _row(n)


@router.delete("/{nid}")
def delete(nid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    db.delete(_mine(db, p, nid)); db.commit()
    return {"ok": True}
