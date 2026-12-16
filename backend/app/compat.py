"""Compatibility API for the old dashboard's interface modules (now hosted by the React app).
They call /whoami, /portal/prefs, /portal/look and /admin/ad/api/state; the bridge in the browser sends those here,
and the answers come from the new back end in the shapes the modules expect."""
import json
import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session as DB

from . import authz, config, switches
from .api import consoles_for
from .auth import audit, client_ip, current
from .db import get_db
from .erp import allowed as erp_sites
from .models import Setting, UserPrefs

router = APIRouter(prefix="/api/compat")
OLD_ROLE = {"admin": "admin", "siteadmin": "siteadmin", "viewer": "viewer"}
OLD_TABS = {"home": "Home", "control-center": "Control Center", "tickets": "Ticket system", "taskmgr": "Task Manager", "vault": "Vault",
            "howto": "How to", "identity": "Identity", "devices": "Devices", "servers": "Servers", "network": "Network", "storage": "Storage",
            "apps": "Apps", "monitoring": "Monitoring"}


def _engine(path, user=""):
    try:
        r = httpx.get("http://127.0.0.1:8201/" + path, timeout=10, headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": user})
        return r.json() if r.status_code == 200 else None
    except Exception:
        return None


@router.get("/whoami")
def whoami(req: Request, p: authz.Principal = Depends(current)):
    s = req.state.session
    lv = {a: authz.level(p, a) for a in authz.areas()}
    flags = {"hr": p.department == "hr" or any(g.startswith("sg-hr-") for g in p.groups), "management": p.department == "management",
             "it": p.department == "it", "audit": p.department == "internal-audit", "accounts": p.department == "accounts", "erp": p.department == "erp",
             "trade": p.department == "import-export", "operations": p.department == "operations", "field": p.department == "field-guinea",
             "company_admin": p.role in ("admin", "siteadmin")}
    return {"user": p.username, "name": p.name, "role": OLD_ROLE.get(p.role, p.division or "general"), "role_label": authz.role_label(p),
            "csrf": s.csrf, "ad": [], "consoles": {k: {"read": "ro", "modify": "rm", "full": "rw"}[v["level"]] for k, v in consoles_for(p).items() if k != "cctv"},
            "sites": erp_sites(p), "cctv": switches.on("cctv") and lv.get("feature:cctv") != "none", "notice": switches.notice(),
            "perm_admin": authz.is_manager(p), "hidden_tabs": [label for k, label in OLD_TABS.items() if lv.get(f"tab:{k}") == "none"],
            "downloads": lv.get("feature:downloads_page") != "none", "staff": p.is_staff,
            "profile": {"company": p.division, "dept": p.department_name, "title": p.title, "first": p.first_name, "flags": flags,
                        "depts": [p.department_name] if p.department_name else []}}


def _prefs_row(db: DB, p: authz.Principal):
    return db.get(UserPrefs, p.id) or UserPrefs(user_id=p.id, data={})


@router.get("/prefs")
def get_prefs(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """The old modules' per-account settings (quick links…). First visit: copied from the old portal's file."""
    row = _prefs_row(db, p)
    data = dict(row.data or {})
    if "legacy" not in data:
        old = _engine(f"legacy/prefs?user={p.username}", p.username)
        data["legacy"] = old if isinstance(old, dict) else {}
        row.data = data
        db.add(row)
        db.commit()
    return data["legacy"]


@router.post("/prefs")
async def set_prefs(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    body = await req.body()
    if len(body) > 64000:
        raise HTTPException(413)
    try:
        val = json.loads(body or b"{}")
    except ValueError:
        raise HTTPException(400)
    row = _prefs_row(db, p)
    data = dict(row.data or {})
    data["legacy"] = val if isinstance(val, dict) else {}
    row.data = data
    db.add(row)
    db.commit()
    return {"ok": True}


@router.get("/look")
def get_look(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """The shared look an administrator saved (theme, wallpaper, Home panels) — applied to everyone who has none of their own."""
    row = db.get(Setting, "look")
    if row is None:
        old = _engine("legacy/look", p.username)
        row = Setting(key="look", value=old if isinstance(old, dict) else {})
        db.add(row)
        db.commit()
    return row.value or {}


@router.post("/look")
async def set_look(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "Only IT administrators can share a look.")
    body = json.loads(await req.body() or b"{}")
    row = db.get(Setting, "look") or Setting(key="look")
    row.value = body.get("look", body) if isinstance(body, dict) else {}
    db.add(row)
    audit(db, p.username, "look.share", ip=client_ip(req))
    db.commit()
    return {"ok": True, "look": row.value}


@router.get("/adstate")
def adstate(req: Request, p: authz.Principal = Depends(current)):
    return {"user": p.username, "name": p.name, "csrf": req.state.session.csrf, "unlocked": bool(req.state.session.unlock_blob)}


# ---------------------------------------------------------------- the old Permissions page, backed by the new permission engine
from datetime import datetime, timezone  # noqa: E402
from fastapi.responses import HTMLResponse  # noqa: E402
from sqlalchemy import select  # noqa: E402
from .models import PermissionRule  # noqa: E402

KIND_LABEL = {"user": "Person", "group": "AD group", "department": "Department", "division": "Division", "role": "Role"}


def _listing(db: DB, p: authz.Principal, csrf: str):
    rules = [{"id": str(r.id), "kind": r.subject_kind, "name": r.subject, "area": r.area, "level": r.level, "by": r.created_by,
              "at": int(r.created_at.timestamp()) if r.created_at else 0, "note": r.note} for r in db.scalars(select(PermissionRule))]
    return {"rules": rules, "areas": authz.areas(), "levels": authz.LEVELS, "managers": sorted(config.SUPERADMINS), "csrf": csrf, "me": p.username}


def _manager(p: authz.Principal = Depends(current)):
    if not authz.is_manager(p):
        raise HTTPException(403, "Only the dashboard managers can see permissions.")
    return p


@router.get("/perms")
def perms_list(req: Request, p=Depends(_manager), db: DB = Depends(get_db)):
    return _listing(db, p, req.state.session.csrf)


@router.post("/perms")
async def perms_change(req: Request, p=Depends(_manager), db: DB = Depends(get_db)):
    try:
        b = json.loads(await req.body() or b"{}")
        rid = int(b.get("id") or 0) if isinstance(b, dict) else 0
    except (ValueError, TypeError):
        raise HTTPException(400, "Bad request.")
    if not isinstance(b, dict):
        raise HTTPException(400, "Bad request.")
    if b.get("action") == "delete":
        r = db.get(PermissionRule, rid)
        if r:
            audit(db, p.username, "rule.delete", f"{r.subject_kind}:{r.subject} {r.area}", {"level": r.level}, client_ip(req))
            db.delete(r)
            db.commit()
        return _listing(db, p, req.state.session.csrf)
    kind, name, area, lv = b.get("kind"), str(b.get("name") or "").strip().lower(), b.get("area"), b.get("level")
    a = authz.areas().get(area)
    if kind not in KIND_LABEL or not name or len(name) > 128:
        raise HTTPException(400, "Give a person, AD group, department, division or role.")
    if not a or lv not in a["levels"]:
        raise HTTPException(400, "Choose an area and a level it supports.")
    if area in authz.SUPERADMIN_ONLY:
        raise HTTPException(400, "This area is for superadmins only; a rule can't grant it to anyone else.")
    if kind == "user" and name in config.SUPERADMINS:
        raise HTTPException(400, "Dashboard managers always keep full access.")
    r = db.scalar(select(PermissionRule).where(PermissionRule.subject_kind == kind, PermissionRule.subject == name, PermissionRule.area == area)) \
        or PermissionRule(subject_kind=kind, subject=name, area=area)
    r.level, r.created_by, r.created_at = lv, p.username, datetime.now(timezone.utc)
    db.add(r)
    audit(db, p.username, "rule.set", f"{kind}:{name} {area}", {"level": lv}, client_ip(req))
    db.commit()
    return _listing(db, p, req.state.session.csrf)


@router.get("/permissions-page")
def permissions_page(p=Depends(_manager)):
    """The original Permissions page (portal/permissions.html, Ritesh Vyas), pointed at the new permission engine."""
    s = open(config.OLD_PORTAL_DIR + "/permissions.html", encoding="utf-8").read()
    s = s.replace('"/portal/perms"', '"/app/api/compat/perms"').replace('"X-CSRF": D.csrf', '"X-CSRF-Token": D.csrf')
    s = s.replace('<select id="kind"><option value="group">AD group</option><option value="user">One person (AD sign-in name)</option></select>',
                  '<select id="kind"><option value="group">AD group</option><option value="user">One person (AD sign-in name)</option>'
                  '<option value="department">Department (hr, accounts, it, erp, internal-audit, management…)</option>'
                  '<option value="division">Division (as set up in nexus-setup, or company)</option>'
                  '<option value="role">Role (admin, siteadmin, viewer, staff)</option></select>')
    s = re.sub(r"Order: a rule for the <b>person</b> wins;.*?</p>", "Order: a rule for the <b>person</b> wins; otherwise the <b>highest</b> level among their <b>AD groups</b>, <b>department</b> and <b>division</b> (nested groups count); then a rule for their <b>role</b>; with no rule, the normal role rules apply. Tabs, consoles and features are all enforced by the server on every request.</p>", s, count=1, flags=re.S)
    s = s.replace('${r.kind === "group" ? "AD group" : "Person"}', '${({group:"AD group",user:"Person",department:"Department",division:"Division",role:"Role"})[r.kind] || r.kind}')
    return HTMLResponse(s, headers={"Cache-Control": "no-store", "X-Frame-Options": "SAMEORIGIN"})
