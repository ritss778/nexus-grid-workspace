"""Who am I + my layout, personal preferences, the nginx gate for helper services, and the managers' admin API."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session as DB

from . import ad, authz, config, switches as _sw, teams
from .auth import audit, client_ip, current, manager, manager_read
from .db import get_db
from .models import Audit, Card, Department, Group, Layout, PermissionRule, ProfilePhoto, Session, Setting, User, UserPrefs

router = APIRouter(prefix="/api")

# old-style role names the helper services (tickets, task manager, CCTV…) understand
OLD_ROLE = {"admin": "admin", "siteadmin": "siteadmin", "viewer": "viewer", "staff": "general", "general": "general"}
OLD_PATHS = {"tickets": "tickets", "taskmgr": "taskmgr", "files": "files", "howto": "howto", "media": "media", "access": "access",
             "cctv": "cctv", "guacamole": "guac", "tiles": "media", "prom": "estate", "mesh": "mesh", "ipam": "ipam", "wiki": "wiki", "n8n": "n8n", "convert": "convert", "cockpit": "cockpit", "certwarden": "certs", "office": "office",
             "tools": "tools"}   # /tools/* = CT 145 (draw.io, whiteboard for everyone; /tools/it/ for IT)
GATES = {"estate": "feature:estate", "howto": "tab:howto", "guac": "tab:home", "terminal": "console:terminal", "tickets": "tab:tickets", "taskmgr": "tab:taskmgr", "cctv": "feature:cctv", "files": "tab:files",
         "media": "tab:home", "access": "tab:home", "ipam": "console:ipam", "wiki": "tab:home", "n8n": "console:automation", "convert": "tab:home", "cockpit": "console:servers", "certs": "console:certs", "office": "tab:home",
         "tools": "tab:home", "tools-it": "feature:estate"}


def _filter_layout(p, lay, cards):
    """Drop every tab, card and panel the person may not see. The browser only ever receives what is allowed."""
    tabs = []
    for t in lay.get("tabs") or []:
        if not authz.can(p, f"tab:{t['key']}"):
            continue
        groups = []
        for g in t.get("groups") or []:
            keep = [k for k in g.get("cards") or [] if k in cards and (not cards[k].area or authz.can(p, cards[k].area))]
            if keep:
                groups.append({**g, "cards": keep})
        tabs.append({**t, "groups": groups})
    panels = [x for x in lay.get("home_panels") or [] if authz.can(p, PANEL_AREA.get(x, "tab:home"))]
    used = {k for t in tabs for g in t["groups"] for k in g["cards"]}
    return {**lay, "tabs": tabs, "home_panels": panels}, used


PANEL_AREA = {"cctv": "feature:cctv", "speedtest": "feature:speedtest", "health": "feature:estate", "guests": "feature:estate",
              "traffic": "feature:estate", "alerts": "feature:alerts", "kpis": "feature:estate"}


def consoles_for(p):
    out = {}
    for k, label in authz.CONSOLES.items():
        lv = authz.level(p, f"console:{k}")
        if lv != "none":
            out[k] = {"label": label, "level": lv}
    return out


def _gov(p) -> bool:
    """Management register access, asked through the module registry so /api/me never depends on that module loading."""
    from . import modules
    g = modules.get("govern")
    try:
        return bool(g) and g.reach(p) != set()
    except Exception:                            # noqa: BLE001
        return False


@router.get("/me")
def me(req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lay, src = authz.resolve_layout(db, p)
    cards = {c.key: c for c in db.scalars(select(Card))}
    lay, used = _filter_layout(p, lay, cards)
    prefs = db.get(UserPrefs, p.id)
    s = req.state.session
    return {
        "user": {"username": p.username, "name": p.name, "first_name": p.first_name, "email": p.email, "title": p.title,
                 "role": p.role, "role_label": authz.role_label(p), "division": p.division,
                 "division_label": ad.division_labels().get(p.division, p.division), "department": p.department,
                 "department_name": p.department_name, "superadmin": p.superadmin, "manager": authz.is_manager(p),
                 "ops": p.superadmin or p.role in ("admin", "siteadmin", "viewer") or bool(teams.owner_of(p.groups)),      # war room, wallboard
                 "hr": p.superadmin or p.role == "admin" or teams.in_hr(p.groups),
                 "gov": _gov(p),                                                                                                     # management register
                 "photo": (lambda r: r.sha[:8] if r else None)(db.get(ProfilePhoto, p.username.lower()))},
        "csrf": s.csrf,
        "divisions": [{"key": str(d["key"]).lower(), "name": d.get("label") or d.get("name") or d["key"]} for d in teams.divisions()],
        "vpn": teams.vpn(),                                             # KILO-Shell signs in to the VPN by itself
        "perms": authz.effective(p),
        "consoles": consoles_for(p),
        "layout": lay,
        "layout_source": src,
        "cards": {k: {"name": c.name, "icon": c.icon, "description": c.description, "href": c.href,
                      "live": (c.widget or {}).get("type") == "prometheusmetric"} for k, c in cards.items() if k in used},
        "prefs": prefs.data if prefs else {},
        # company-wide Home card arrangement (set by a manager); a person's own prefs.home_layout wins over it
        "home_layout_default": (lambda r: r.value if r and isinstance(r.value, dict) else None)(db.get(Setting, "home_layout_default")),
        "notice": _sw.notice(),
        # card metric queries, for pinned cards on Home (only for people who may read the estate numbers)
        "card_metrics": {k: [[m.get("label", ""), m.get("query", ""), (m.get("format") or {}).get("type", "n")] for m in (c.widget or {}).get("metrics", [])]
                         for k, c in cards.items() if k in used and (c.widget or {}).get("type") == "prometheusmetric"} if authz.can(p, "feature:estate") else {},
        "server_time": datetime.now(timezone.utc).isoformat(),
    }


class PrefsIn(BaseModel):
    data: dict = Field(default_factory=dict)


@router.put("/me/prefs")
def put_prefs(body: PrefsIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if len(str(body.data)) > 20000:
        raise HTTPException(413, "Too large")
    row = db.get(UserPrefs, p.id) or UserPrefs(user_id=p.id)
    row.data = body.data
    db.add(row)
    db.commit()
    return {"ok": True}


class HomeLayoutIn(BaseModel):
    left: list[str] = Field(default_factory=list)
    right: list[str] = Field(default_factory=list)
    top: list[str] = Field(default_factory=list)            # full width, above the two columns
    hidden: list[str] = Field(default_factory=list)
    compact: list[str] = Field(default_factory=list)        # shown at a fixed small height


@router.put("/admin/home-layout-default")
def put_home_layout_default(body: HomeLayoutIn, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    """Managers: the Home card arrangement everyone starts from (people who moved cards themselves keep theirs)."""
    ids = [*body.left, *body.right, *body.top, *body.hidden, *body.compact]
    if len(ids) > 180 or any(not isinstance(i, str) or len(i) > 40 for i in ids):
        raise HTTPException(413, "Too large")
    row = db.get(Setting, "home_layout_default") or Setting(key="home_layout_default")
    row.value = body.model_dump()
    db.add(row)
    audit(db, p.username, "home_layout.default", "home", row.value, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/admin/home-layout-default")
def del_home_layout_default(req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    row = db.get(Setting, "home_layout_default")
    if row:
        db.delete(row)
        audit(db, p.username, "home_layout.default_reset", "home", {}, client_ip(req))
        db.commit()
    return {"ok": True}


@router.api_route("/gate", methods=["GET", "HEAD", "POST", "PUT", "DELETE"])
def gate(req: Request, p: authz.Principal = Depends(current)):
    """nginx auth_request for the helper services (/app/svc/<name>/…): 200 + who it is, or 403."""
    xuri = req.headers.get("x-original-uri", "")
    if not xuri:
        svc = req.query_params.get("svc", "")
    else:
        import posixpath
        from urllib.parse import unquote
        raw_path = unquote(xuri.split("?")[0]).replace("\\", "/")
        if ".." in raw_path.split("/"):
            raise HTTPException(403)
        norm = posixpath.normpath(raw_path)
        if norm.startswith("/app/svc/") or norm == "/app/svc":
            parts = norm.split("/")
            svc = parts[3] if len(parts) >= 4 else ""
        else:                                       # the helper pages at their own paths (/files/, /howto/, /guacamole/…)
            parts = norm.split("/")
            svc = OLD_PATHS.get(parts[1] if len(parts) >= 2 else "", "")
            if svc == "tools" and len(parts) >= 3 and parts[2] != "drawio":
                svc = "tools-it"                    # anything else under /tools/ (IT-Tools, future tools) is for IT only
    if svc == "mesh":          # MeshCentral through home: anyone who may open a remote session somewhere
        if not any(authz.can(p, a) for a in ("console:mdm", "console:servers", "console:terminal")):
            raise HTTPException(403)
        return Response(status_code=200)
    area = GATES.get(svc)
    if svc == "cctv":
        if not _sw.on("cctv"):
            raise HTTPException(403)
    if not area or not authz.can(p, area, "full" if svc in ("terminal", "n8n", "cockpit", "certs") else "read"):
        raise HTTPException(403)
    if svc == "ipam":          # NetBox: superadmins / "modify" on the IP console edit; everyone else allowed in only looks
        nb = "netbox-admins" if p.superadmin or authz.can(p, "console:ipam", "modify") else "netbox-viewers"
        return Response(status_code=200, headers={"X-Dash-User": p.username, "X-Dash-Netbox": nb})
    role = OLD_ROLE.get(p.role, "general")
    return Response(status_code=200, headers={"X-Dash-User": p.username, "X-Dash-Name": p.name.encode("ascii", "ignore").decode() or p.username,
                                              "X-Dash-Role": role})


# ================================================================ managers
@router.get("/admin/catalog")
def catalog(p=Depends(manager_read), db: DB = Depends(get_db)):
    members = dict(db.execute(select(User.department_id, func.count(User.id)).where(User.enabled, User.department_id.is_not(None)).group_by(User.department_id)).all())
    return {"areas": {k: {**v, "locked": k in authz.SUPERADMIN_ONLY} for k, v in authz.areas().items()}, "levels": authz.LEVELS, "roles": authz.ROLE_LABELS,
            "departments": [{"key": d.key, "name": d.name, "ad_group": d.ad_group,
                             "members": members.get(d.id, 0)}
                            for d in db.scalars(select(Department).order_by(Department.sort))],
            "divisions": [{"key": k or "company", "name": v} for k, v in ad.division_labels().items()],
            "groups": sorted(g.name for g in db.scalars(select(Group))),
            "sync": ad.last_sync}


@router.get("/admin/users")
def users(q: str = "", p=Depends(manager_read), db: DB = Depends(get_db)):
    stmt = select(User).order_by(User.display_name)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(User.display_name).like(like) | func.lower(User.username).like(like))
    out = []
    for u in db.scalars(stmt.limit(400)):
        groups = {g.name.lower() for g in u.groups}
        out.append({"username": u.username, "name": u.display_name, "title": u.title, "enabled": u.enabled, "in_ad": u.in_ad,
                    "division": u.division, "department": u.department.name if u.department else "", "ou": u.ou_path,
                    "role": authz.role_of(u, groups), "last_login": u.last_login.isoformat() if u.last_login else None})
    return out


@router.get("/admin/users/{username}")
def user_detail(username: str, p=Depends(manager_read), db: DB = Depends(get_db)):
    u = db.scalar(select(User).where(User.username == username.lower()))
    if not u:
        raise HTTPException(404)
    pu = authz.principal(db, u)
    lay, src = authz.resolve_layout(db, pu)
    return {"username": u.username, "name": u.display_name, "groups": sorted(g.name for g in u.groups), "role": pu.role,
            "division": pu.division, "department": pu.department_name, "ou": u.ou_path, "enabled": u.enabled,
            "access": {a: {"level": lv, "why": why} for a in authz.areas() for lv, why in [authz.explain(pu, a)]},
            "layout_source": src}


class RuleIn(BaseModel):
    subject_kind: str = Field(pattern="^(user|group|department|division|role)$")
    subject: str = Field(min_length=1, max_length=256)
    area: str
    level: str
    note: str = ""


@router.get("/admin/rules")
def rules(p=Depends(manager_read), db: DB = Depends(get_db)):
    return [{"id": r.id, "subject_kind": r.subject_kind, "subject": r.subject, "area": r.area, "level": r.level, "note": r.note,
             "created_by": r.created_by, "created_at": r.created_at.isoformat()} for r in db.scalars(select(PermissionRule).order_by(PermissionRule.id))]


@router.post("/admin/rules")
def add_rule(body: RuleIn, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    a = authz.areas().get(body.area)
    if not a or body.level not in a["levels"]:
        raise HTTPException(400, "Unknown area or level for that area")
    if body.area in authz.SUPERADMIN_ONLY:
        raise HTTPException(400, "This area is for superadmins only; a rule can't grant it to anyone else.")
    subj = body.subject.strip().lower()
    r = db.scalar(select(PermissionRule).where(PermissionRule.subject_kind == body.subject_kind, PermissionRule.subject == subj,
                                               PermissionRule.area == body.area)) or PermissionRule(subject_kind=body.subject_kind, subject=subj, area=body.area)
    r.level, r.note, r.created_by, r.created_at = body.level, body.note[:500], p.username, datetime.now(timezone.utc)
    db.add(r)
    audit(db, p.username, "rule.set", f"{body.subject_kind}:{subj} {body.area}", {"level": body.level}, client_ip(req))
    db.commit()
    return {"id": r.id}


class CloneIn(BaseModel):
    from_kind: str = Field(..., pattern="^(user|group|department|division|role)$")
    from_subject: str = Field(..., min_length=1, max_length=200)
    to_kind: str = Field(..., pattern="^(user|group|department|division|role)$")
    to_subject: str = Field(..., min_length=1, max_length=200)
    replace: bool = False


@router.post("/admin/rules/clone")
def clone_rules(body: CloneIn, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    """Copy every rule of one subject (person, group, department, division or role) to another. replace=True first
    removes the target's own rules, so the target ends up exactly like the source."""
    src_s, dst_s = body.from_subject.strip().lower(), body.to_subject.strip().lower()
    if (body.from_kind, src_s) == (body.to_kind, dst_s):
        raise HTTPException(400, "Pick a different person or group to copy to.")
    src = db.scalars(select(PermissionRule).where(PermissionRule.subject_kind == body.from_kind, PermissionRule.subject == src_s)).all()
    if not src:
        raise HTTPException(400, "The source has no rules of its own to copy (it only has defaults).")
    have = {r.area: r for r in db.scalars(select(PermissionRule).where(PermissionRule.subject_kind == body.to_kind, PermissionRule.subject == dst_s))}
    if body.replace:
        for r in have.values():
            db.delete(r)
        have = {}
    now = datetime.now(timezone.utc)
    n = 0
    for x in src:
        if x.area in authz.SUPERADMIN_ONLY:
            continue
        r = have.get(x.area) or PermissionRule(subject_kind=body.to_kind, subject=dst_s, area=x.area)
        r.level, r.note, r.created_by, r.created_at = x.level, f"copied from {body.from_kind} {src_s}"[:500], p.username, now
        db.add(r); n += 1
    audit(db, p.username, "rule.clone", f"{body.from_kind}:{src_s} -> {body.to_kind}:{dst_s}", {"rules": n, "replace": body.replace}, client_ip(req))
    db.commit()
    return {"copied": n}


@router.delete("/admin/rules/{rid}")
def del_rule(rid: int, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    r = db.get(PermissionRule, rid)
    if not r:
        raise HTTPException(404)
    audit(db, p.username, "rule.delete", f"{r.subject_kind}:{r.subject} {r.area}", {"level": r.level}, client_ip(req))
    db.delete(r)
    db.commit()
    return {"ok": True}


@router.get("/admin/layouts")
def layouts(p=Depends(manager_read), db: DB = Depends(get_db)):
    return [{"scope_kind": l.scope_kind, "scope": l.scope, "name": l.name, "data": l.data, "updated_by": l.updated_by,
             "updated_at": l.updated_at.isoformat() if l.updated_at else None} for l in db.scalars(select(Layout).order_by(Layout.scope_kind, Layout.scope))]


class LayoutIn(BaseModel):
    name: str = ""
    data: dict


@router.put("/admin/layouts/{kind}/{scope}")
def put_layout(kind: str, scope: str, body: LayoutIn, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    if kind not in authz.SCOPE_ORDER:
        raise HTTPException(400, "Unknown scope")
    scope = "" if kind == "default" else scope.lower()
    if len(str(body.data)) > 200000:
        raise HTTPException(413)
    l = db.scalar(select(Layout).where(Layout.scope_kind == kind, Layout.scope == scope)) or Layout(scope_kind=kind, scope=scope)
    l.name, l.data, l.updated_by = body.name or l.name, {k: v for k, v in body.data.items() if k in authz.LAYOUT_FIELDS + ["priority"]}, p.username
    db.add(l)
    audit(db, p.username, "layout.save", f"{kind}:{scope}", {"fields": sorted(l.data)}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.delete("/admin/layouts/{kind}/{scope}")
def del_layout(kind: str, scope: str, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    if kind == "default":
        raise HTTPException(400, "The default layout cannot be removed")
    db.execute(delete(Layout).where(Layout.scope_kind == kind, Layout.scope == scope.lower()))
    audit(db, p.username, "layout.delete", f"{kind}:{scope}", ip=client_ip(req))
    db.commit()
    return {"ok": True}


@router.get("/admin/preview/{username}")
def preview(username: str, p=Depends(manager_read), db: DB = Depends(get_db)):
    """Exactly what this person would see (layout after permissions) — 'view as' for checking department designs."""
    u = db.scalar(select(User).where(User.username == username.lower()))
    if not u:
        raise HTTPException(404)
    pu = authz.principal(db, u)
    lay, src = authz.resolve_layout(db, pu)
    lay, _ = _filter_layout(pu, lay, {c.key: c for c in db.scalars(select(Card))})
    return {"layout": lay, "source": src, "consoles": consoles_for(pu), "role": pu.role, "department": pu.department_name}


@router.get("/admin/audit")
def audit_log(limit: int = 200, p=Depends(manager_read), db: DB = Depends(get_db)):
    return [{"at": a.at.isoformat(), "actor": a.actor, "action": a.action, "target": a.target, "detail": a.detail, "ip": a.ip}
            for a in db.scalars(select(Audit).order_by(Audit.id.desc()).limit(min(limit, 1000)))]


@router.get("/admin/sessions")
def sessions(p=Depends(manager_read), db: DB = Depends(get_db)):
    return [{"id": s.id[:12], "user": s.user.username, "name": s.user.display_name, "ip": s.ip, "method": s.method,
             "created": s.created.isoformat(), "last_seen": s.last_seen.isoformat(), "agent": s.user_agent[:120]}
            for s in db.scalars(select(Session).order_by(Session.last_seen.desc()))]


@router.delete("/admin/sessions/{sid}")
def kill_session(sid: str, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    import re as _re
    if not _re.fullmatch(r"[0-9a-f]{12,64}", sid):
        raise HTTPException(400, "Invalid session id.")
    n = db.execute(delete(Session).where(Session.id.startswith(sid, autoescape=True))).rowcount
    audit(db, p.username, "session.revoke", sid[:12], ip=client_ip(req))
    db.commit()
    return {"revoked": n}


@router.post("/admin/sync")
def sync_now(p=Depends(manager)):
    ok = ad.sync()
    return {"ok": ok, **ad.last_sync}


class SwitchIn(BaseModel):
    on: bool


@router.get("/admin/switches")
def switches(p=Depends(manager_read), db: DB = Depends(get_db)):
    return {"pwlogin": _sw.on("pwlogin", db)}


@router.put("/admin/switches/pwlogin")
def set_pwlogin(body: SwitchIn, req: Request, p=Depends(manager), db: DB = Depends(get_db)):
    sw = db.get(Setting, "pwlogin") or Setting(key="pwlogin")
    sw.value = {"on": body.on, "by": p.username, "at": datetime.now(timezone.utc).isoformat()}
    db.add(sw)
    all_sw = db.get(Setting, "switches")
    if all_sw and isinstance(all_sw.value, dict) and isinstance(all_sw.value.get("pwlogin"), dict):
        all_sw.value = {**all_sw.value, "pwlogin": {**all_sw.value["pwlogin"], "on": body.on, "by": p.username, "at": sw.value["at"]}}
        db.add(all_sw)
    _sw._cache["t"] = 0
    audit(db, p.username, "switch.pwlogin", "on" if body.on else "off", ip=client_ip(req))
    db.commit()
    return {"pwlogin": body.on}


@router.get("/product")
def product(p: authz.Principal = Depends(current)):
    """Organisation, credits and the web addresses of the connected apps (only *_URL settings — never secrets),
    for the app tiles, menus and links of the web app and the Android app."""
    from nexus_settings import S as _S, CREDIT
    links = {}
    for mid in _S.catalog:
        if mid == "core" or not _S.enabled(mid):
            continue
        urls = {k: v.rstrip("/") for k, v in _S.mod(mid).items() if k.endswith("_URL") and v.startswith(("http://", "https://"))}
        if mid == "hypervisor" and _S.get(mid, "PVE_HOST"):
            urls["PUBLIC_URL"] = f"https://{_S.get(mid, 'PVE_HOST')}:8006"
        if urls:
            links[mid] = {"provider": _S.provider(mid), "support": _S.support(mid), "urls": urls,
                          "url": urls.get("PUBLIC_URL") or next(iter(urls.values()))}
    return {"org": _S.org_name, "org_short": _S.org_short, "product": "NEXUS-GRID WORKSPACE", "owner": "NEXUS-GRIDS", "author": "Ritesh Vyas",
            "credit": CREDIT, "links": links, "modules": {m: _S.support(m) for m in _S.catalog if _S.enabled(m)}}


@router.get("/public/signin-options")
def signin_options(db: DB = Depends(get_db)):
    from nexus_settings import S as _S, CREDIT
    prov = next((p for p in (_S.catalog.get("signin") or {}).get("providers", []) if p["id"] == _S.provider("signin")), {})
    return {"sso": config.sso_on(), "sso_name": prov.get("name", "Single sign-on"), "password": True,
            "directory_password": config.directory_on() and _sw.on("pwlogin", db),
            "org": _S.org_name, "product": "NEXUS-GRID WORKSPACE", "credit": CREDIT}


# ---------------------------------------------------------------- can this page open inside the app's window?
_frame_cache: dict = {}


@router.get("/frameable")
def frameable(url: str, p: authz.Principal = Depends(current)):
    """True when the target allows being shown in a frame on this site (no X-Frame-Options DENY / foreign frame-ancestors).
    Only our own hosts are probed, so this cannot be used to reach arbitrary sites."""
    if not p.is_staff:        # only IT staff open internal web consoles; nobody else may use this to probe the network
        return {"frame": False, "why": "staff only"}
    import re as _re, time as _t
    import httpx as _hx
    from urllib.parse import urljoin, urlparse
    def _ok_frame_host(h: str) -> bool:
        return bool(h) and (h.endswith(".example.com") or h == "example.com" or bool(_re.match(r"^10\.0\.\d+\.\d+$", h)))
    u = urlparse(url)
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https") or not _ok_frame_host(host):
        return {"frame": False, "why": "outside"}
    key = f"{u.scheme}://{u.netloc}"
    hit = _frame_cache.get(key)
    if hit and _t.time() - hit[0] < 3600:
        return hit[1]
    res = {"frame": False, "why": "unreachable"}
    try:
        cur_url = url
        r = None
        for _ in range(5):
            r = _hx.get(cur_url, timeout=6, verify=True, follow_redirects=False)
            if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                nxt_url = urljoin(cur_url, r.headers["location"])
                nu = urlparse(nxt_url)
                nh = (nu.hostname or "").lower()
                if nh.endswith("cloudflareaccess.com"):
                    res = {"frame": True, "why": "Cloudflare Access sign-in can't be shown inside another page", "access": True}
                    _frame_cache[key] = (_t.time(), res)
                    return res
                if nu.scheme not in ("http", "https") or not _ok_frame_host(nh):
                    return {"frame": False, "why": "outside"}
                cur_url = nxt_url
                continue
            break
        if (r.url.host or "").endswith("cloudflareaccess.com"):
            # Cloudflare Access login page: the server has no Access cookie, the person's browser normally does
            res = {"frame": True, "why": "Cloudflare Access sign-in can't be shown inside another page", "access": True}
            _frame_cache[key] = (_t.time(), res)
            return res
        xfo = (r.headers.get("x-frame-options") or "").lower()
        csp = (r.headers.get("content-security-policy") or "").lower()
        fa = _re.search(r"frame-ancestors([^;]*)", csp)
        if "deny" in xfo:
            res = {"frame": False, "why": "x-frame-options deny"}
        elif "sameorigin" in xfo and not host.startswith("home."):
            res = {"frame": False, "why": "x-frame-options sameorigin"}
        elif fa and not any(x in fa.group(1) for x in ("*", "example.com", "'self'")):
            res = {"frame": False, "why": "frame-ancestors"}
        else:
            res = {"frame": True, "why": ""}
    except Exception as e:
        res = {"frame": False, "why": type(e).__name__}
    _frame_cache[key] = (_t.time(), res)
    return res


# ================================================================ suggestions as you type (people, groups, departments)
@router.get("/directory/search")
def directory_search(q: str = "", kind: str = "all", limit: int = 12, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Names for pickers (tasks, onboarding manager, permissions). Staff see people; groups and departments are for managers and IT."""
    ql = q.strip().lower()[:60]
    limit = max(1, min(limit, 40))
    out = []
    if kind in ("all", "user"):
        stmt = select(User).where(User.enabled.is_(True), User.in_ad.is_(True))
        if ql:
            like = f"%{ql}%"
            stmt = stmt.where(func.lower(User.username).like(like) | func.lower(User.display_name).like(like) | func.lower(User.email).like(like) | func.lower(User.ou_path).like(like))
        from . import divs
        for u in db.scalars(divs.pick(p, stmt).order_by(User.display_name).limit(limit)):
            out.append({"kind": "user", "key": u.username, "label": u.display_name or u.username, "sub": " · ".join(x for x in (u.username, u.title, u.ou_path) if x)})
    if kind in ("all", "group", "department") and (p.superadmin or authz.is_manager(p) or p.role in ("admin", "viewer")):
        if kind in ("all", "group"):
            stmt = select(Group)
            if ql:
                stmt = stmt.where(func.lower(Group.name).like(f"%{ql}%") | func.lower(Group.description).like(f"%{ql}%"))
            for g in db.scalars(stmt.order_by(Group.name).limit(limit)):
                out.append({"kind": "group", "key": g.name, "label": g.name, "sub": (g.description or "")[:80]})
        if kind in ("all", "department"):
            stmt = select(Department)
            if ql:
                stmt = stmt.where(func.lower(Department.name).like(f"%{ql}%") | func.lower(Department.key).like(f"%{ql}%"))
            for d in db.scalars(stmt.order_by(Department.sort, Department.name).limit(limit)):
                out.append({"kind": "department", "key": d.key, "label": d.name, "sub": d.ad_group})
    return {"items": out[: limit * 3]}


# ================================================================ Content-Security-Policy violation reports (to tune the policy)
_csp_seen: dict = {}


@router.post("/csp-report")
async def csp_report(req: Request):
    import json as _j, logging as _l
    try:
        raw = (await req.body())[:8000]
        d = _j.loads(raw or b"{}")
        r = d.get("csp-report") or (d[0].get("body") if isinstance(d, list) and d else d) or {}
        key = f"{r.get('effective-directive') or r.get('effectiveDirective') or r.get('violated-directive')} {r.get('blocked-uri') or r.get('blockedURL')}"
        if key not in _csp_seen and len(_csp_seen) < 500:
            _csp_seen[key] = r.get("document-uri") or r.get("documentURL")
            _l.getLogger("csp").warning("csp-violation %s on %s", key[:300], str(_csp_seen[key])[:120])
    except Exception:
        pass
    return Response(status_code=204)
