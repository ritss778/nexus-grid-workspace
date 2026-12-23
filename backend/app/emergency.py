"""Emergency and safety information per site: who to call, where to gather, the nearest hospital, first-aiders and fire wardens.
Public emergency numbers are filled in per country; site safety staff and administrators keep the rest current. Everyone can read it,
including on a phone, because in an emergency nobody should hit a permission wall. Only what the administrator writes is shown."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from . import authz, live
from .auth import audit, client_ip, current
from .db import get_db
from .models import Setting

router = APIRouter(prefix="/api/emergency")
# public national emergency numbers (verified public numbers; site staff can override)
COUNTRY = {
    "United Arab Emirates": [("Police", "999"), ("Ambulance", "998"), ("Fire", "997")],
    "United Kingdom": [("Emergency (all)", "999"), ("Emergency (all, from any phone)", "112")],
    "United States": [("Emergency (all)", "911")],
    "Canada": [("Emergency (all)", "911")],
    "India": [("Emergency (all)", "112")],
    "Australia": [("Emergency (all)", "000")],
    "Singapore": [("Police", "999"), ("Ambulance and fire", "995")],
    **{c: [("Emergency (all)", "112")] for c in ("Austria", "Belgium", "Denmark", "Finland", "France", "Germany", "Greece", "Ireland", "Italy", "Netherlands", "Poland", "Portugal", "Spain", "Sweden", "Türkiye")},
}


def _admin(p) -> bool:
    return p.superadmin or p.role == "admin" or authz.can(p, "feature:announce", "full")


def _data(db) -> dict:
    s = db.get(Setting, "emergency_info")
    return dict((s.value or {}) if s else {})


@router.get("")
def info(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    sites, saved = live._sites(db), _data(db)
    out = []
    for s in sites:
        x = saved.get(s["key"], {})
        out.append({"key": s["key"], "name": s["name"], "country": s.get("country", ""),
                    "numbers": x.get("numbers") or [{"label": a, "number": b} for a, b in COUNTRY.get(s.get("country", ""), [])],
                    "security": x.get("security", ""), "muster": x.get("muster", ""), "hospital": x.get("hospital", ""),
                    "first_aiders": x.get("first_aiders", ""), "wardens": x.get("wardens", ""), "notes": x.get("notes", ""),
                    "updated_by": x.get("by", ""), "lat": s.get("lat"), "lon": s.get("lon")})
    return {"sites": out, "can_edit": _admin(p)}


class Num(BaseModel):
    label: str = Field(max_length=60)
    number: str = Field(max_length=30, pattern=r"^[0-9+ ()\-]{2,30}$")


class SiteIn(BaseModel):
    key: str = Field(max_length=40)
    numbers: list[Num] = Field(default_factory=list, max_length=15)
    security: str = Field("", max_length=200)
    muster: str = Field("", max_length=300)
    hospital: str = Field("", max_length=300)
    first_aiders: str = Field("", max_length=600)
    wardens: str = Field("", max_length=600)
    notes: str = Field("", max_length=1200)


@router.put("")
def save(b: SiteIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not _admin(p):
        raise HTTPException(403, "Only administrators and the safety team edit this.")
    if b.key not in {s["key"] for s in live._sites(db)}:
        raise HTTPException(404, "Unknown site.")
    s = db.get(Setting, "emergency_info") or Setting(key="emergency_info", value={})
    v = dict(s.value or {})
    v[b.key] = {**b.model_dump(exclude={"key"}), "numbers": [n.model_dump() for n in b.numbers], "by": p.username}
    s.value = v
    db.add(s)
    audit(db, p.username, "emergency.edit", b.key, None, client_ip(req))
    db.commit()
    return {"ok": True}
