"""Company-wide switches (same set and wording as the old portal's switches.py) and the Prometheus read proxy.

Switches are flipped by IT administrators from Home → Admin controls and take effect for everyone at once:
  notice     banner on every page          signin   off = only IT administrators can sign in
  erp_web    ERP in the browser             erp_files  ERP .rdp downloads
  cctv       camera wall                    pwlogin  break-glass password sign-in"""
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session as DB

from . import authz, config
from .auth import audit, client_ip, current, need
from .db import get_db, session_scope
from .models import Setting

router = APIRouter(prefix="/api")
DEFS = [
    ("notice", "Maintenance notice", "Shows your message as a banner to everyone, on every dashboard and console.", False, "#ffd60a,#ff9f0a"),
    ("signin", "Staff sign-in", "Off: only IT administrators can sign in. People who are already signed in stay signed in.", True, "#30d158,#5ef0e0"),
    ("erp_web", "ERP in the browser", "Business applications (RDP) opened in a browser tab (Guacamole).", True, "#64d2ff,#5e5ce6"),
    ("erp_files", "ERP app downloads", "The .rdp files on the Downloads page that open the ERP apps.", True, "#ffb340,#ff6b1a"),
    ("cctv", "CCTV viewing", "The camera wall for owners and IT.", True, "#ff6ad5,#bf5af2"),
    ("pwlogin", "Password sign-in (break-glass)", "Off: everyone signs in with single sign-on and two-factor. Turn on only if single sign-on is down.", False, "#ff453a,#ff9f0a"),
]
DEFAULT = {d[0]: d[3] for d in DEFS}
_cache = {"t": 0.0, "d": None}


def _load(db: DB | None = None):
    if _cache["d"] is not None and time.time() - _cache["t"] < 3:
        return _cache["d"]
    def get(s):
        row = s.get(Setting, "switches")
        return dict(row.value) if row and isinstance(row.value, dict) else {}
    if db is not None:
        d = get(db)
    else:
        with session_scope() as s:
            d = get(s)
    _cache.update(t=time.time(), d=d)
    return d


def on(key, db: DB | None = None):
    v = _load(db).get(key)
    if key == "pwlogin" and not isinstance(v, dict) and db is not None:       # older break-glass setting
        old = db.get(Setting, "pwlogin")
        if old and isinstance(old.value, dict):
            return bool(old.value.get("on"))
    return bool(v.get("on")) if isinstance(v, dict) else DEFAULT.get(key, True)


def notice():
    v = _load().get("notice")
    return (v.get("text") or "").strip() if isinstance(v, dict) and v.get("on") else ""


def listing(db: DB | None = None):
    d = _load(db)
    out = []
    for key, label, desc, dflt, col in DEFS:
        v = d.get(key) if isinstance(d.get(key), dict) else {}
        out.append({"key": key, "label": label, "desc": desc, "default": dflt, "color": col, "on": bool(v.get("on", dflt)) if v else on(key, db),
                    "text": v.get("text", "") if key == "notice" else None, "by": v.get("by", ""), "at": v.get("at", 0)})
    return out


def _admin(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only IT administrators can change the company switches.")
    return p


@router.get("/switches")
def get_switches(p=Depends(_admin), db: DB = Depends(get_db)):
    return {"switches": listing(db)}


class SwitchIn(BaseModel):
    key: str
    on: bool
    text: str | None = None


@router.post("/switches")
def set_switch(body: SwitchIn, req: Request, p=Depends(_admin), db: DB = Depends(get_db)):
    if body.key not in DEFAULT:
        raise HTTPException(400, "Unknown switch.")
    row = db.get(Setting, "switches") or Setting(key="switches", value={})
    d = dict(row.value or {})
    cur = dict(d.get(body.key) or {})
    cur.update(on=bool(body.on), by=p.username, at=int(time.time()))
    if body.key == "notice":
        if body.text is not None:
            cur["text"] = " ".join(str(body.text).split())[:240]
        if cur["on"] and not cur.get("text"):
            raise HTTPException(400, "Write the notice text first.")
    d[body.key] = cur
    row.value = d
    db.add(row)
    if body.key == "pwlogin":                                    # the sign-in page reads this one
        pw = db.get(Setting, "pwlogin") or Setting(key="pwlogin")
        pw.value = {"on": bool(body.on), "by": p.username, "at": cur["at"]}
        db.add(pw)
    audit(db, p.username, "switch." + body.key, "on" if body.on else "off", {"text": cur.get("text")} if body.key == "notice" else {}, client_ip(req))
    db.commit()
    _cache.update(t=0, d=None)
    return {"switches": listing(db)}


# ---------------------------------------------------------------- Prometheus, read-only, for people who see the estate numbers
_http = httpx.Client(timeout=20)


@router.get("/prom/{kind}")
def prom(kind: str, req: Request, p: authz.Principal = Depends(need("feature:estate")), db: DB = Depends(get_db)):
    # The sign-in check above used a database connection (FastAPI shares one session per request). Give it back to the pool now:
    # this request only waits on Prometheus (up to 20 s), and pages fire dozens of these at once — holding the connection for that
    # wait exhausted the pool (QueuePool limit … reached → 500s, seen 29 Nov 20:41).
    db.close()
    if kind not in ("query", "query_range"):
        raise HTTPException(404)
    q = dict(req.query_params)
    if len(q.get("query", "")) > 4000:
        raise HTTPException(413)
    r = _http.get(f"{config.PROMETHEUS}/api/v1/{kind}", params={k: v for k, v in q.items() if k in ("query", "start", "end", "step", "time")})
    return Response(r.content, status_code=r.status_code, media_type="application/json", headers={"Cache-Control": "private, max-age=15"})
