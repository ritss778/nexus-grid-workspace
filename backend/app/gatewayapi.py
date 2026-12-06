"""Gateway page back end — what the API gateway has been doing (superadmins). Read-only view of gateway/gateway.py's /gw/_stats."""
import os

import httpx
from fastapi import APIRouter, Depends, HTTPException

from .auth import current

router = APIRouter(prefix="/api/gateway")


@router.get("/overview")
def overview(p=Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins can see the gateway.")
    try:
        r = httpx.get(os.environ.get("GATEWAY_URL", "http://127.0.0.1:8300").rstrip("/") + "/gw/_stats", headers={"X-Gateway-Token": os.environ.get("GATEWAY_TOKEN", "")}, timeout=10)
    except Exception:
        raise HTTPException(502, "The API gateway is not answering.")
    if r.status_code != 200:
        raise HTTPException(502, "The API gateway refused the question.")
    return r.json()
