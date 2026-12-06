"""First-run content of a new installation: the default layouts (tabs, home panels, theme, greeting) for everyone,
for administrators / site administrators / owners, and one per division configured by the installer.
Runs at every start but only fills what is missing, so changes made in the app are never overwritten.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import logging

from sqlalchemy import select

from .db import session_scope
from .models import Layout, Setting
from nexus_settings import S

log = logging.getLogger("nexus.seed")

TAB_META = {  # key: (label, icon, sidebar section)
    "home": ("Home", "home", "Dashboard"), "for-you": ("For you", "sparkles", "Dashboard"),
    "control-center": ("Control Center", "layout-grid", "Dashboard"),
    "tickets": ("Tickets", "ticket", "Workplace"), "taskmgr": ("Task Manager", "activity", "Workplace"),
    "vault": ("Vault", "shield", "Workplace"), "howto": ("How to", "book-open", "Workplace"),
    "remote-desktops": ("Remote desktops", "monitor", "Workplace"), "files": ("My files", "folder", "Workplace"),
    "help": ("Help", "life-buoy", "Workplace"),
    "identity": ("Identity", "users", "Infrastructure"), "devices": ("Devices", "laptop", "Infrastructure"),
    "servers": ("Servers", "server", "Infrastructure"), "network": ("Network", "wifi", "Infrastructure"),
    "storage": ("Storage", "database", "Infrastructure"), "apps": ("Apps", "box", "Infrastructure"),
    "monitoring": ("Monitoring", "activity-square", "Infrastructure"),
}
STAFF_TABS = ["home", "for-you", "tickets", "vault", "remote-desktops", "files", "howto", "help"]
ADMIN_TABS = ["home", "control-center", "tickets", "taskmgr", "identity", "devices", "servers", "network", "storage", "apps", "monitoring", "help"]
MASTER_PANELS = ["cctv", "speedtest", "health", "guests", "traffic", "kpis"]
STAFF_PANELS = ["for-you", "tasks"]
THEME = {"style": "android", "accent": "#64d2ff", "accent2": "#5e5ce6", "wallpaper": "living"}
DIVISION_ACCENTS = [("#30d158", "#00a86b"), ("#ff9f0a", "#ff6a3d"), ("#bf5af2", "#5e5ce6"), ("#64d2ff", "#0a84ff"), ("#ff375f", "#ff9f0a")]


def _tabs(keys):
    return [{"key": k, "label": TAB_META[k][0], "icon": TAB_META[k][1], "section": TAB_META[k][2], "groups": []} for k in keys]


def _ensure(db, kind, scope, name, data):
    l = db.scalar(select(Layout).where(Layout.scope_kind == kind, Layout.scope == scope))
    if l is None:
        db.add(Layout(scope_kind=kind, scope=scope, name=name, data=data, updated_by="setup"))


def run():
    with session_scope() as db:
        org = S.org_short
        if not db.get(Setting, "seeded_v1"):
            _ensure(db, "default", "", "Everyone",
                    {"tabs": _tabs(STAFF_TABS), "home_panels": STAFF_PANELS, "theme": THEME, "greeting": f"Your day at {org}, in one place."})
            for role, label in (("admin", "IT administrators"), ("siteadmin", "Site administrators"), ("viewer", "Owners")):
                _ensure(db, "role", role, label, {"tabs": _tabs(ADMIN_TABS), "home_panels": MASTER_PANELS,
                                                  "greeting": "Your information centre — live numbers for the whole estate."})
            db.add(Setting(key="seeded_v1", value={"by": "setup"}))
            log.info("first-run layouts created")
        # divisions can be added later on the settings page: give each new one its own layout and colours
        for i, d in enumerate(S.structure.get("divisions", [])):
            a1, a2 = d.get("accent") or DIVISION_ACCENTS[i % len(DIVISION_ACCENTS)][0], d.get("accent2") or DIVISION_ACCENTS[i % len(DIVISION_ACCENTS)][1]
            _ensure(db, "division", d["key"], f"{d.get('label', d['key'])} staff",
                    {"tabs": _tabs(STAFF_TABS), "home_panels": STAFF_PANELS, "theme": {**THEME, "accent": a1, "accent2": a2}})
