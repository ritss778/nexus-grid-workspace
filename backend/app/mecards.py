"""Personal Home cards (NEXUS-GRID WORKSPACE): small action cards that only the listed people see on Home.

settings.json:
    "personal_cards": {"alice": [{"id": "gate", "title": "Car park gate", "icon": "lock",
                                  "poll": "/api/...", "every": 15000,
                                  "action": {"label": "Open", "post": "/api/...", "confirm_title": "Open the gate?",
                                             "confirm_text": "...", "done": "Gate opened"}}]}
Everyone not listed gets an empty list, so nobody learns another person's cards exist.
"""
from fastapi import APIRouter, Depends

from nexus_settings import S

from . import authz
from .auth import current

router = APIRouter(prefix="/api/me")


@router.get("/cards")
def my_cards(p: authz.Principal = Depends(current)):
    cards = (S.data.get("personal_cards") or {}).get(p.username.lower()) or []
    return {"items": [c for c in cards if isinstance(c, dict) and c.get("id") and c.get("title")][:8]}
