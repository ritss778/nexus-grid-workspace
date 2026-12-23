"""Client for the NEXUS-GRID API gateway (gateway/gateway.py): the apps' API keys live only there. Usage: gw.get("wiki", "/books") …"""
import os

import httpx
from fastapi import HTTPException

_http = httpx.Client(timeout=httpx.Timeout(60, connect=5))


def call(service, method, path, *, params=None, json=None, content=None, headers=None):
    url, tok = os.environ.get("GATEWAY_URL", ""), os.environ.get("GATEWAY_TOKEN", "")
    if not (url and tok):
        raise HTTPException(503, "The API gateway is not configured.")
    try:
        r = _http.request(method, f"{url.rstrip('/')}/gw/{service}{path}", params=params, json=json, content=content, headers={"X-Gateway-Token": tok, **(headers or {})})
    except Exception:
        raise HTTPException(502, "The API gateway is not answering.")
    if r.status_code in (401, 403, 429):
        raise HTTPException(502 if r.status_code != 429 else 429, "The gateway refused this call." if r.status_code != 429 else "Too many requests — slow down a little.")
    return r
