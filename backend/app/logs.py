"""Logs — search the organisation's log store (Loki) from inside the dashboard. IT staff only, read-only.
The query is built here from checked pieces (label values that exist, an escaped text filter), never taken from the browser as raw LogQL."""
import re, time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query

from . import authz
from .auth import current

router = APIRouter(prefix="/api/logs")
LOKI = "http://127.0.0.1:3100/loki/api/v1/"
_http = httpx.Client(timeout=20)
LABELS = ("host", "job", "unit", "level")
_last = {}


def _guard(p, k="q"):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")
    t = time.time()
    if t - _last.get((p.username, k), 0) < 0.3:
        raise HTTPException(429, "Slow down a little.")
    _last[(p.username, k)] = t


def _get(path, **params):
    try:
        r = _http.get(LOKI + path, params=params)
    except Exception:
        raise HTTPException(502, "The log store is not answering.")
    if r.status_code != 200:
        raise HTTPException(502, "The log store said: " + r.text[:160])
    return r.json()


def _esc(v: str) -> str:
    return v.replace("\\", "\\\\").replace('"', '\\"')


@router.get("/meta")
def meta(p=Depends(current)):
    _guard(p, "m")
    now = int(time.time())
    out = {}
    for lab in LABELS:
        d = _get(f"label/{lab}/values", start=(now - 86400) * 10**9, end=now * 10**9)
        out[lab] = sorted(d.get("data") or [])[:200]
    return out


@router.get("/query")
def query(host: str = "", job: str = "", unit: str = "", level: str = "", q: str = Query("", max_length=200), minutes: int = Query(60, ge=1, le=10080), limit: int = Query(300, ge=10, le=1000),
          p=Depends(current)):
    _guard(p)
    sel = []
    for lab, v in (("host", host), ("job", job), ("unit", unit), ("level", level)):
        if v:
            if len(v) > 120 or not re.fullmatch(r"[\w .:@\-/]+", v):
                raise HTTPException(400, "Unusual characters in the filter.")
            sel.append(f'{lab}="{_esc(v)}"')
    if not sel:
        sel.append('host=~".+"')
    logql = "{" + ",".join(sel) + "}" + (f' |= "{_esc(q)}"' if q else "")
    now = int(time.time())
    start = (now - minutes * 60) * 10**9
    d = _get("query_range", query=logql, start=start, end=now * 10**9, limit=limit, direction="backward")
    rows = []
    for s in d["data"]["result"]:
        m = s["stream"]
        for ts, line in s["values"]:
            rows.append({"t": int(ts) // 10**6, "host": m.get("host", ""), "unit": m.get("unit") or m.get("job", ""), "level": m.get("level") or m.get("detected_level", ""), "line": line[:2000]})
    rows.sort(key=lambda r: -r["t"])
    rows = rows[:limit]
    step = max(60, minutes * 60 // 60)
    try:
        vd = _get("query_range", query=f"sum(count_over_time({logql}[{step}s]))", start=start, end=now * 10**9, step=step)
        vol = [[int(float(t)), int(float(v))] for t, v in (vd["data"]["result"][0]["values"] if vd["data"]["result"] else [])]
    except HTTPException:
        vol = []
    return {"rows": rows, "volume": vol, "step": step, "logql": logql, "truncated": len(rows) >= limit}
