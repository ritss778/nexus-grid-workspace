"""Access groups: one AD security group per access level for every control centre, page and feature of the dashboard.
Add a person to a group in AD (or from Manage → Access groups) and they get exactly that access; nothing else changes.

Levels (the console engine already enforces them, consoles.py):
    ReadOnly  -> read    open it and look, no changes
    Interact  -> modify  everyday actions and changes; delete / wipe / reboot / power-off stay blocked
    Modify    -> full    everything, including destructive actions (like NTFS "Modify")
Pages and on/off features get one "Access" group (or ReadOnly + Modify where the area has both levels).

Groups live in OU=Dashboard Access under the existing Groups OU and are created by a manager from the dashboard, with the
manager's own AD rights (the dashboard's own AD account is read-only). Each existing group gets one permission rule
(group -> area -> level), kept in step here, so the normal permission engine (authz.py) does the rest: highest group wins,
a rule for the person still overrides, superadmin-only consoles can never be granted.
"""
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, client_ip, manager
from .db import get_db
from .models import Group, PermissionRule, User, user_groups

router = APIRouter(prefix="/api/access-groups")

OU_NAME = "Dashboard Access"
FALLBACK_PARENT = "OU=Groups,OU=your organisation,DC=corp,DC=example,DC=com"
NOTE = "access group"                               # marks rules this module owns
TIERS = {
    "read": ("ReadOnly", "read only — open and look, no changes"),
    "modify": ("Interact", "interact — everyday actions and changes; delete, wipe, reboot and power-off blocked"),
    "full": ("Modify", "modify — everything, including delete, wipe, reboot and power off"),
}
# pages and features every signed-in person already has: a group for them would change nothing
SKIP = {"tab:home", "tab:for-you", "tab:tickets", "tab:vault", "tab:howto", "tab:files", "tab:help",
        "feature:downloads_page", "feature:speedtest"}
NAMES = {"ad": "AD", "mdm": "MDM", "amapi": "AndroidGoogle", "vpn": "VPN", "fog": "FOG", "ipam": "IPAM", "ai": "AI", "pbx": "PBX",
         "cctv": "CCTV", "wifi": "WiFi", "truenas": "TrueNAS", "netscan": "IPScanner", "lanwatch": "LANWatch", "erp_web": "ERP",
         "layout_edit": "DeptDesigns", "asset_confirm": "AssetConfirm", "leave_admin": "LeaveAdmin", "links_edit": "LinksBoard",
         "control-center": "ControlCenter", "taskmgr": "TaskManager", "remote-desktops": "RemoteDesktops", "announce": "Announcements",
         "offboard": "Offboarding", "estate": "EstateStatus", "alerts": "Alerts", "posture": "SecurityChecks", "hosts": "LinuxHosts",
         "jobs": "ScheduledJobs", "authentik": "SignInAdmin", "paperless": "Documents", "assets": "Assets", "kasm": "Workspaces"}


def _pretty(key: str) -> str:
    return NAMES.get(key) or "".join(w.capitalize() for w in re.split(r"[-_]", key))


def catalog():
    """[(area, label, section, [(group name, level, description)])] for everything that can be granted."""
    out = []
    for area, a in authz.areas().items():
        if area in SKIP or area in authz.SUPERADMIN_ONLY:
            continue
        kind, _, key = area.partition(":")
        levels = [l for l in a["levels"] if l != "none"]
        prefix = {"console": "SG-Console", "tab": "SG-Page", "feature": "SG-Feature"}[kind]
        section = {"console": "Control centres", "tab": "Pages", "feature": "Features"}[kind]
        base = f"{prefix}-{_pretty(key)}"
        groups = []
        if len(levels) == 1:
            lv = levels[0]
            groups.append((f"{base}-Access", lv, f"NEXUS-GRID dashboard: {a['label']} — access" + (" (full control)" if lv == "full" else "")))
        else:
            for lv in levels:
                tier, words = TIERS[lv]
                groups.append((f"{base}-{tier}", lv, f"NEXUS-GRID dashboard: {a['label']} — {words}"))
        out.append((area, a["label"], section, groups))
    return out


def _parent_dn(db: DB) -> str:
    """The OU that holds the existing dashboard groups (SG-Dashboard-Admins …)."""
    dn = db.scalar(select(Group.dn).where(func.lower(Group.name) == "sg-dashboard-admins")) or ""
    return dn.split(",", 1)[1] if "," in dn else FALLBACK_PARENT


def ensure_rules(db: DB, actor: str = "system") -> int:
    """One rule per access group that exists in AD; rules for groups that no longer exist are removed. Returns changes made."""
    have = {g.name.lower() for g in db.scalars(select(Group))}
    mine = {(r.subject, r.area): r for r in db.scalars(select(PermissionRule).where(PermissionRule.subject_kind == "group", PermissionRule.note == NOTE))}
    want = {}
    for area, _, _, groups in catalog():
        for name, lv, _ in groups:
            if name.lower() in have:
                want[(name.lower(), area)] = lv
    n = 0
    for (subj, area), lv in want.items():
        r = mine.get((subj, area)) or db.scalar(select(PermissionRule).where(PermissionRule.subject_kind == "group", PermissionRule.subject == subj, PermissionRule.area == area))
        if r and r.level == lv:
            continue
        if not r:
            r = PermissionRule(subject_kind="group", subject=subj, area=area)
        r.level, r.note, r.created_by = lv, NOTE, actor
        db.add(r); n += 1
    for key, r in mine.items():
        if key not in want:
            db.delete(r); n += 1
    if n:
        db.commit()
    return n


@router.get("")
def overview(p: authz.Principal = Depends(manager), db: DB = Depends(get_db)):
    ensure_rules(db, p.username)
    groups = {g.name.lower(): g for g in db.scalars(select(Group))}
    members: dict[int, list] = {}
    for gid, u, name, title, enabled in db.execute(select(user_groups.c.group_id, User.username, User.display_name, User.title, User.enabled)
                                                    .join(User, User.id == user_groups.c.user_id)):
        members.setdefault(gid, []).append({"username": u, "name": name or u, "title": title or "", "enabled": enabled})
    parent = _parent_dn(db)
    items, total, exist = [], 0, 0
    for area, label, section, gs in catalog():
        row = []
        for name, lv, desc in gs:
            g = groups.get(name.lower()); total += 1; exist += bool(g)
            row.append({"name": name, "level": lv, "description": desc, "exists": bool(g), "dn": g.dn if g else "",
                        "members": sorted(members.get(g.id, []), key=lambda m: m["name"].lower()) if g else []})
        items.append({"area": area, "label": label, "section": section, "groups": row})
    return {"ou": f"OU={OU_NAME},{parent}", "parent": parent, "ou_name": OU_NAME, "total": total, "existing": exist,
            "can_write_ad": authz.can(p, "console:ad", "modify"), "items": items,
            "skipped": sorted(SKIP), "superadmin_only": sorted(authz.CONSOLES.get(x.split(":", 1)[1], x).split(" (")[0] for x in authz.SUPERADMIN_ONLY)}


@router.post("/rules")
def sync_rules(req: Request, p: authz.Principal = Depends(manager), db: DB = Depends(get_db)):
    n = ensure_rules(db, p.username)
    if n:
        audit(db, p.username, "access-groups.rules", "", {"changes": n}, client_ip(req)); db.commit()
    return {"changes": n}


@router.get("/people")
def people(q: str = "", p: authz.Principal = Depends(manager), db: DB = Depends(get_db)):
    """Find people to add to a group (name, login or title) — returns their AD DN for the membership change."""
    q = q.strip().lower()
    if len(q) < 2:
        return []
    like = f"%{q}%"
    rows = db.scalars(select(User).where(User.in_ad.is_(True), User.dn != "",
                                         (func.lower(User.display_name).like(like)) | (func.lower(User.username).like(like)) | (func.lower(User.title).like(like)))
                      .order_by(User.display_name).limit(12))
    return [{"username": u.username, "name": u.display_name or u.username, "title": u.title or "", "dn": u.dn, "enabled": u.enabled} for u in rows]


@router.get("/dn/{username}")
def user_dn(username: str, p: authz.Principal = Depends(manager), db: DB = Depends(get_db)):
    u = db.scalar(select(User).where(User.username == username.lower()))
    if not u or not u.dn:
        raise HTTPException(404, "Not found in AD")
    return {"dn": u.dn}
