"""One permission engine for the whole app. Every API call and every page is decided here, on the server.

Who someone is
    role      from directory groups (first match, group names set by the installer in settings.json "roles"):
              admin, siteadmin, viewer, staff, or none. Built-in accounts carry their role themselves.
    division  a division key from settings.json "structure" (or "" = organisation-wide)
    department one department (from its group, or the OU when not yet in one)
    superadmin the installer's first administrator and anyone listed in roles.superadmins: complete access to
              everything, never limited by a rule
    junior admin anyone listed in roles.junior_admins: the Administrator role, but never superadmin-only areas and only
              read on permissions (cannot promote themselves)

Modules: an area that belongs to a module which is switched off (catalog/modules.json + settings.json) is "none"
for everyone, superadmins included — so its pages, menus and API calls disappear together.

What they may do in one area (a tab, a console, a feature)
    1. superadmin                                  -> full
    2. a rule for the person                       -> that level
    3. rules for their AD groups / department / division -> the highest of them
    4. a rule for their role                       -> that level
    5. the built-in default for their role (same behaviour as the old portal's console_access)
Levels: none < read < modify (change, nothing destructive) < full.
"""
import re
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session as DB


from .models import Layout, PermissionRule, User
from nexus_settings import S

LEVELS = ["none", "read", "modify", "full"]
RANK = {l: i for i, l in enumerate(LEVELS)}
DESTRUCTIVE = re.compile(r"(delete|remove|wipe|kill|power|logout|disconnect|reset|disable|unlink|deauth|hangup|uninstall|purge|revoke|lock|unenroll|reboot|shutdown)", re.I)

def role_groups():
    """(group name lower case, role) in priority order, from settings.json "roles" and the divisions' staff groups."""
    r = S.roles
    out = [(g.lower(), "admin") for g in r.get("admin_groups", [])]
    out += [(g.lower(), "siteadmin") for g in r.get("siteadmin_groups", [])]
    out += [(g.lower(), "viewer") for g in r.get("viewer_groups", [])]
    for d in S.structure.get("divisions", []):
        out += [(g.lower(), "staff") for g in d.get("groups", [])]
    out += [(g.lower(), "staff") for g in r.get("staff_groups", [])]
    return out


ROLE_LABELS = {"admin": "Administrator", "siteadmin": "Site administrator", "viewer": "Owner (read-only)", "staff": "Staff",
               "general": "Staff", "none": "No access"}
STAFF_ROLES = {"admin", "siteadmin", "viewer"}

# ---- everything that can be granted
STAFF_TABS = {"home": "Home", "for-you": "For you", "tickets": "Tickets", "vault": "Vault", "howto": "How to",
              "remote-desktops": "Remote desktops", "files": "My files", "help": "Help", "chat": "Chat & calls"}
ADMIN_TABS = {"control-center": "Control Center", "taskmgr": "Task Manager", "identity": "Identity", "devices": "Devices",
              "servers": "Servers", "network": "Network", "storage": "Storage", "apps": "Apps", "monitoring": "Monitoring"}
CONSOLES = {"ad": "AD Manager", "mdm": "Windows MDM", "android": "Android MDM", "nexusmdm": "NEXUS-GRID-MDM", "vpn": "VPN", "apps": "Apps (Arch / Docker)",
            "servers": "Servers & ERP", "assets": "Assets (Snipe-IT)", "fog": "Imaging (FOG)", "terminal": "Terminal",
            "truenas": "TrueNAS", "downloads": "Downloads (publish files)", "cloudflare": "Cloudflare", "firewall": "Firewall (OPNsense)", "certs": "Certificates (manager)", "print": "Printers", "paperless": "Documents (Paperless)", "wifi": "Wi-Fi & switches", "ipam": "IP addresses (NetBox)", "jobs": "Scheduled jobs (Healthchecks)", "ai": "AI models (Ollama)", "lanwatch": "LAN watch (new devices)", "kasm": "Workspaces (Kasm)", "hosts": "Linux hosts (services, logs, updates)", "posture": "Security checks (self-test of public protections)", "authentik": "Sign-in admin (Authentik)", "automation": "Workflows (n8n)",
            "netscan": "IP scanner", "vault": "Password manager admin", "pbx": "Phone System (PBX)", "cctv": "CCTV",
            "power": "Power manager (superadmins only)"}
SUPERADMIN_ONLY = {"console:power", "console:automation", "console:certs"}          # no rule can grant these to anyone else
FEATURES = {"cctv": "CCTV cameras", "erp_web": "Business apps in the browser / .rdp files", "downloads_page": "Downloads page",
            "alerts": "Notification centre", "estate": "Estate status & live numbers", "speedtest": "Speed test",
            "layout_edit": "Edit department layouts", "permissions": "Manage permissions",
            "billing": "Mobile & data billing", "asset_confirm": "Asset confirmation forms", "visitors": "Visitor log (reception)", "leave_admin": "Approve leave for everyone", "announce": "Post company announcements", "links_edit": "Edit the company links board", "offboard": "Manage people leaving (offboarding)",
            "workflows_admin": "Design request & approval workflows", "fleet_admin": "Transport desk (vehicles, drivers, trips)", "stores_admin": "Stores & inventory (catalogue, stores, costs)", "training_admin": "Training & certifications (courses, verify, matrix)", "travel_admin": "Travel desk (book flights for employees)", "canteen_admin": "Canteen (post menus, see headcounts)", "governance": "Management register (risks and decisions) for your division"}
OWNER_READ = {"feature:billing", "feature:asset_confirm"}   # superadmins full, owners read-only, nobody else unless a rule says so


def areas():
    out = {}
    for k, v in {**STAFF_TABS, **ADMIN_TABS}.items():
        out[f"tab:{k}"] = {"label": v, "section": "Tabs", "levels": ["none", "read"]}
    for k, v in CONSOLES.items():
        out[f"console:{k}"] = {"label": v, "section": "Admin consoles", "levels": LEVELS}
    for k, v in FEATURES.items():
        out[f"feature:{k}"] = {"label": v, "section": "Features", "levels": ["none", "read", "full"] if k in ("billing", "asset_confirm") else ["none", "read"] if k not in ("layout_edit", "permissions", "leave_admin", "announce", "links_edit", "offboard", "workflows_admin", "fleet_admin", "stores_admin", "training_admin", "travel_admin") else ["none", "full"]}
    return out


SITEADMIN_CONSOLES = {"ad", "mdm", "assets", "netscan", "print"}
VIEWER_DENY = {"terminal"}
CONSOLE_GROUPS = {"android": "sg-console-android"}
CCTV_GROUP = "sg-cctv"
def ad_delegates():
    """directory group (lower case) -> division key: members may manage that division's people in the AD console."""
    return {g.lower(): d["key"] for d in S.structure.get("divisions", []) for g in d.get("delegate_groups", [])}


def superadmins():
    return {u.lower() for u in S.roles.get("superadmins", [])}


def junior_admins():
    return {u.lower() for u in S.roles.get("junior_admins", [])}


@dataclass
class Principal:
    id: int
    username: str
    name: str
    first_name: str
    email: str
    title: str
    role: str
    division: str
    department: str            # key
    department_name: str
    groups: set = field(default_factory=set)      # lower case
    superadmin: bool = False
    _rules: list = field(default_factory=list, repr=False)

    @property
    def is_staff(self):
        return self.role in STAFF_ROLES or self.superadmin


def role_for(groups, username=""):
    if username.lower() in superadmins():
        return "admin"
    return next((r for g, r in role_groups() if g in groups), "none")


SERVICE_ACCOUNT = re.compile(r"^(svc-|administrator$|guest$|krbtgt$)|_ldap$", re.I)


def role_of(user: User, groups=None) -> str:
    """Role from AD groups; real staff who are in no dashboard group still get the general dashboard (their division's
    look and tabs, but no ERP remote desktop until IT adds them to the site group). Service accounts get nothing."""
    if getattr(user, "local_role", ""):                 # built-in account: its role is stored with it
        return user.local_role
    groups = groups if groups is not None else {g.name.lower() for g in user.groups}
    r = role_for(groups, user.username)
    staff_ous = {o.lower() for o in S.roles.get("staff_ous", [])}
    if r == "none" and not SERVICE_ACCOUNT.search(user.username) and staff_ous \
            and (user.ou_path or "").split(" / ")[0].lower() in staff_ous:
        return "staff"
    return r


def principal(db: DB, user: User) -> Principal:
    groups = {g.name.lower() for g in user.groups}
    p = Principal(id=user.id, username=user.username, name=user.display_name, first_name=user.first_name, email=user.email,
                  title=user.title, role=role_of(user, groups), division=user.division or "",
                  department=user.department.key if user.department else "", department_name=user.department.name if user.department else "",
                  groups=groups, superadmin=user.username.lower() in superadmins() or bool(getattr(user, "local_superadmin", False)))
    p._rules = list(db.scalars(select(PermissionRule)))
    return p


def _default(p: Principal, area: str) -> str:
    kind, _, key = area.partition(":")
    r, g = p.role, p.groups
    if area in OWNER_READ:
        return "read" if r == "viewer" else "none"
    if r == "admin":
        return "full"
    if kind == "tab":
        if key in STAFF_TABS:
            if key == "remote-desktops":
                return "read" if r in ("staff", "general") or r in STAFF_ROLES else "none"
            return "read" if r != "none" else "none"
        return "read" if r in STAFF_ROLES else "none"
    if kind == "console":
        if key == "cctv":
            return "read" if (CCTV_GROUP in g or r == "viewer") else "none"
        if key in CONSOLE_GROUPS:
            if r == "viewer":
                return "read"
            return "full" if CONSOLE_GROUPS[key] in g else "none"
        if r == "siteadmin":
            return "full" if key in SITEADMIN_CONSOLES else "none"
        if r == "viewer":
            return "none" if key in VIEWER_DENY else "read"
        if key == "ad" and any(d in g for d in ad_delegates()):
            return "full"
        return "none"
    if kind == "feature":
        if key == "cctv":
            return "read" if (CCTV_GROUP in g or r == "viewer") else "none"
        if key in ("alerts", "estate"):
            return "read" if r in STAFF_ROLES else "none"
        if key == "erp_web":
            return "read" if r in ("staff", "general", "siteadmin") else "none"
        if key in ("layout_edit", "permissions") and r == "viewer":
            return "read"                     # owners may look at permissions and designs (view-only); changing needs "full"
        if key in ("layout_edit", "permissions", "leave_admin", "announce", "links_edit", "offboard", "workflows_admin", "fleet_admin", "stores_admin", "training_admin", "travel_admin"):
            return "none"
        if key == "visitors":
            return "read" if r in STAFF_ROLES else "none"
        return "read" if r != "none" else "none"
    return "none"


def explain(p: Principal, area: str):
    """(level, why) — the 'why' is shown in the permissions page so nobody has to guess where access comes from."""
    if not S.area_on(area):
        return "none", f"the {S.area_module().get(area, 'module')} module is switched off"
    if p.superadmin:
        return "full", "complete access (superadmin)"
    if area in SUPERADMIN_ONLY:
        return "none", "superadmins only"
    if area in INFRA and not infra_ok(p):
        return "none", "infrastructure: administrators only"
    rules = [x for x in p._rules if x.area == area]
    mine = [x for x in rules if x.subject_kind == "user" and x.subject == p.username.lower()]
    if mine:
        return mine[-1].level, f"rule for {p.username}"
    hits = []
    for x in rules:
        if x.subject_kind == "group" and x.subject in p.groups:
            hits.append((x.level, f"rule for group {x.subject}"))
        elif x.subject_kind == "department" and p.department and x.subject == p.department:
            hits.append((x.level, f"rule for department {p.department_name}"))
        elif x.subject_kind == "division" and x.subject == (p.division or "company"):
            hits.append((x.level, f"rule for division {p.division or 'company'}"))
    if hits:
        return max(hits, key=lambda h: RANK[h[0]])
    role = [x for x in rules if x.subject_kind == "role" and x.subject == p.role]
    if role:
        return role[-1].level, f"rule for role {p.role}"
    return _default(p, area), f"default for {ROLE_LABELS.get(p.role, p.role)}"


# Critical infrastructure: only superadmins, administrators and junior admins (roles.junior_admins). A rule or a
# console group can still lower or shape what those people see, but it can never let anybody else in.
INFRA = {"console:" + k for k in ("truenas", "firewall", "hosts", "terminal", "apps", "vpn", "cloudflare", "wifi", "fog", "authentik", "certs", "power",
                                  "ai", "jobs", "kasm", "lanwatch", "netscan", "ipam", "posture", "automation")} | {"tab:network", "tab:storage", "tab:apps", "tab:taskmgr"}


def infra_ok(p):
    return p.superadmin or p.role == "admin" or p.username.lower() in junior_admins()


JUNIOR_CAPS = {"feature:permissions": "read"}       # a junior admin can look at permissions but not change them (no self-promotion)


def level(p: Principal, area: str) -> str:
    lv = explain(p, area)[0]
    if p.username.lower() in junior_admins() and area in JUNIOR_CAPS and RANK[lv] > RANK[JUNIOR_CAPS[area]]:
        return JUNIOR_CAPS[area]
    return lv


def role_label(p: Principal) -> str:
    if p.superadmin:
        return "Superadmin"
    if p.username.lower() in junior_admins():
        return "Junior admin"
    return ROLE_LABELS.get(p.role, p.role)


def can(p: Principal, area: str, need: str = "read") -> bool:
    return RANK[level(p, area)] >= RANK[need]


def effective(p: Principal):
    return {a: level(p, a) for a in areas()}


def can_view_admin(p: Principal):
    return p.superadmin or can(p, "feature:permissions", "read")


def is_manager(p: Principal):
    return p.superadmin or can(p, "feature:permissions", "full")


# ---- layouts: most specific scope wins, field by field
SCOPE_ORDER = ["user", "group", "department", "division", "role", "default"]
LAYOUT_FIELDS = ["tabs", "home_panels", "sidebar", "theme", "quick_links", "greeting"]


def layout_chain(db: DB, p: Principal):
    rows = list(db.scalars(select(Layout)))
    found = []
    for kind in SCOPE_ORDER:
        for l in rows:
            if l.scope_kind != kind:
                continue
            s = (l.scope or "").lower()
            if (kind == "user" and s == p.username.lower()) or (kind == "group" and s in p.groups) \
                    or (kind == "department" and p.department and s == p.department) \
                    or (kind == "division" and s == (p.division or "company")) \
                    or (kind == "role" and s == p.role) or kind == "default":
                found.append(l)
    # IT staff roles (admin, site admin, owner) keep the master dashboard whatever their division: their role
    # outranks the division's staff layout. Departments still outrank both (e.g. Management's own look).
    order = SCOPE_ORDER if p.role not in STAFF_ROLES else ["user", "group", "department", "role", "division", "default"]
    # several group layouts: the one with the lowest priority number first
    found.sort(key=lambda l: (order.index(l.scope_kind), (l.data or {}).get("priority", 100)))
    return found


def resolve_layout(db: DB, p: Principal):
    chain = layout_chain(db, p)
    out, src = {}, {}
    for f in LAYOUT_FIELDS:
        for l in chain:
            if f in (l.data or {}) and l.data[f] not in (None, ""):
                if f == "theme":
                    # theme merges key by key so a department can set just its colours
                    for k, v in l.data[f].items():
                        if k not in out.setdefault("theme", {}):
                            out["theme"][k] = v
                            src.setdefault("theme", {})[k] = f"{l.scope_kind}:{l.scope}"
                    continue
                out[f] = l.data[f]
                src[f] = f"{l.scope_kind}:{l.scope}"
                break
    return out, src
