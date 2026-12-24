"""Directory (Samba AD / Windows AD / LDAP): read-only sync of people, groups (nested membership resolved), divisions
and departments into the database, plus a password check for directory sign-in. Read-only bind over LDAPS.
Off when no directory is configured (settings.json modules.directory).

Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import logging, ssl, threading, time
from datetime import datetime, timezone

from ldap3 import Connection, Server, SIMPLE, Tls
from sqlalchemy import select

from . import config
from .db import session_scope
from nexus_settings import S
from .models import Department, Group, User

log = logging.getLogger("nexus.directory")

def departments():
    """(directory group, key, label, sort) from settings.json structure.departments."""
    out = []
    for i, d in enumerate(S.structure.get("departments", [])):
        out.append((d.get("group", ""), d["key"], d.get("label", d["key"]), d.get("sort", (i + 1) * 10)))
    return out


def ou_departments():
    """OU name (lower case) -> department key, for people not yet in a department group."""
    return {o.lower(): d["key"] for d in S.structure.get("departments", []) for o in d.get("ous", [])}


def divisions():
    """division key -> lower-case group names that put someone in it (staff, HR and delegate groups)."""
    return {d["key"]: {g.lower() for g in d.get("groups", []) + d.get("hr_groups", []) + d.get("delegate_groups", [])}
            for d in S.structure.get("divisions", [])}


def division_labels():
    return {**{d["key"]: d.get("label", d["key"]) for d in S.structure.get("divisions", [])}, "": S.org_short}


def division_ous():
    return {o.lower(): d["key"] for d in S.structure.get("divisions", []) for o in d.get("ous", [])}


_srv = {"server": None, "key": None}
_sync_lock = threading.Lock()
last_sync = {"at": 0.0, "users": 0, "groups": 0, "error": ""}


def _server():
    """LDAPS server for the configured directory (built on first use, rebuilt if the settings change)."""
    key = (config.LDAP_HOST, config.LDAP_CA)
    if _srv["key"] != key:
        tls = Tls(ca_certs_file=config.LDAP_CA or None, validate=ssl.CERT_REQUIRED)
        _srv.update(server=Server(config.LDAP_HOST, port=636, use_ssl=True, tls=tls, connect_timeout=8), key=key)
    return _srv["server"]


def _conn(user=None, password=None):
    return Connection(_server(), user or config.LDAP_BIND, password or config.LDAP_PASS, authentication=SIMPLE,
                      auto_bind=True, receive_timeout=20, raise_exceptions=False)


def check_password(username, password):
    """True when AD accepts this password. Empty passwords are refused (they would be anonymous binds)."""
    if not username or not password or len(password) > 512 or not config.directory_on():
        return False
    try:
        c = Connection(_server(), f"{username}@{config.REALM}", password, authentication=SIMPLE, receive_timeout=15)
        ok = c.bind()
        c.unbind()
        return bool(ok)
    except Exception:
        return False


def _ou_path(dn):
    parts = [p.split("=", 1)[1] for p in dn.split(",") if p.upper().startswith("OU=")]
    parts.reverse()
    return parts                      # e.g. ["Company", "Staff", "Sales", "HR"]


def sync():
    """Pull every person and group from AD. Disabled accounts stay in the database (enabled=False) and cannot sign in."""
    if not config.directory_on():
        return False                  # no directory configured: people are managed inside the workspace
    with _sync_lock:
        try:
            c = _conn()
            if not c.bound:
                raise RuntimeError(f"LDAP bind failed: {c.result.get('description')}")
            c.search(config.BASE_DN, "(objectClass=group)", attributes=["cn", "member", "description", "distinguishedName"], paged_size=1000)
            groups = {}
            for e in c.entries:
                groups[e.entry_dn.lower()] = {"name": str(e.cn), "dn": e.entry_dn, "desc": str(e.description or ""),
                                              "members": [m.lower() for m in (e.member.values if e.member else [])]}
            c.search(config.BASE_DN, "(&(objectClass=user)(objectCategory=person))",
                     attributes=["sAMAccountName", "displayName", "givenName", "mail", "title", "department", "company",
                                 "userAccountControl", "distinguishedName", "thumbnailPhoto"], paged_size=1000)
            people = list(c.entries)
            c.unbind()
        except Exception as ex:
            last_sync["error"] = str(ex)[:300]
            log.warning("AD sync failed: %s", ex)
            return False

        # direct parents of each DN, then the full (nested) set
        parents = {}
        for gdn, g in groups.items():
            for m in g["members"]:
                parents.setdefault(m, set()).add(gdn)

        def all_groups(dn):
            seen, stack = set(), list(parents.get(dn, ()))
            while stack:
                g = stack.pop()
                if g not in seen:
                    seen.add(g)
                    stack.extend(parents.get(g, ()))
            return seen

        ts = datetime.now(timezone.utc)
        with session_scope() as db:
            depts = {d.key: d for d in db.scalars(select(Department))}
            DEPTS = departments()
            for ad_group, key, label, sort in DEPTS:
                d = depts.get(key) or Department(key=key)
                d.name, d.ad_group, d.sort = d.name or label, ad_group, sort
                db.add(d)
                depts[key] = d
            db.flush()
            dept_by_group = {g.lower(): depts[k] for g, k, _, _ in DEPTS if g}
            DIVS, DIV_OUS, OU_DEPT = divisions(), division_ous(), ou_departments()

            gobjs = {g.name.lower(): g for g in db.scalars(select(Group))}
            for gdn, g in groups.items():
                o = gobjs.get(g["name"].lower()) or Group(name=g["name"])
                o.dn, o.description = g["dn"], g["desc"]
                db.add(o)
                gobjs[g["name"].lower()] = o
            db.flush()

            users = {u.username: u for u in db.scalars(select(User))}
            prev = {s_: (u_.enabled, u_.department.key if u_.department else "") for s_, u_ in users.items()}     # before this sync: what changed?
            seen = set()
            for e in people:
                sam = str(e.sAMAccountName or "").lower()
                if not sam or sam.endswith("$"):
                    continue
                seen.add(sam)
                dn = e.entry_dn
                names = {groups[g]["name"].lower() for g in all_groups(dn.lower()) if g in groups}
                ous = _ou_path(dn)
                ous_l = [o.lower() for o in ous]
                division = next((k for k, gs in DIVS.items() if names & gs), None) \
                    or next((DIV_OUS[o] for o in ous_l if o in DIV_OUS), "")
                dept = next((dept_by_group[g.lower()] for g, *_ in DEPTS if g and g.lower() in names), None)
                if dept is None:
                    dept = next((depts[OU_DEPT[o]] for o in reversed(ous_l) if o in OU_DEPT), None)
                uac = int(str(e.userAccountControl or 0) or 0)
                u = users.get(sam) or User(username=sam)
                u.display_name = str(e.displayName or "") or sam
                u.first_name = str(e.givenName or "") or u.display_name.split(" ")[0]
                u.email = str(e.mail or "")
                u.title = str(e.title or "")
                u.dn = dn
                u.enabled = not (uac & 2)
                u.division = division
                u.department = dept
                u.ou_path = " / ".join(o for o in ous if o.lower() not in {x.lower() for x in S.structure.get("root_ous", [])})
                u.in_ad = True
                u.synced_at = ts
                u.groups = [gobjs[n] for n in names if n in gobjs]
                db.add(u)
                try:
                    from . import photos
                    ph = e.thumbnailPhoto.value if e.thumbnailPhoto else None
                    photos.import_from_ad(db, sam, ph if isinstance(ph, (bytes, bytearray)) else None)
                except Exception:
                    log.exception("photo import for %s", sam)
            for sam, u in users.items():
                if sam not in seen and u.in_ad:
                    u.in_ad, u.enabled = False, False          # deleted from AD: can no longer sign in
            try:
                from . import lifecycle
                lifecycle.detect(db, prev, seen)
            except Exception:
                log.exception("lifecycle detection failed (the sync itself is fine)")
        try:
            from . import fleet
            with session_scope() as db:
                fleet.sync_drivers(db)                         # designation "Driver" in AD = driver in Fleet & drivers
        except Exception:
            log.exception("driver list from job titles failed (the sync itself is fine)")
        last_sync.update(at=time.time(), users=len(seen), groups=len(groups), error="")
        log.info("AD sync: %d users, %d groups", len(seen), len(groups))
        return True


def sync_one(username):
    """Fresh copy of one person (at sign-in), so a group change applies at once, not after the next 5-minute sync."""
    sync()   # the directory is small (≈200 people); a full sync takes well under a second


def loop():
    while True:
        sync()
        try:                                     # access groups created straight in AD get their permission rule without anyone opening the page
            from . import access_groups
            with session_scope() as db:
                access_groups.ensure_rules(db)
        except Exception as ex:                  # pragma: no cover
            log.warning("access-group rules: %s", ex)
        time.sleep(config.AD_SYNC_EVERY)
