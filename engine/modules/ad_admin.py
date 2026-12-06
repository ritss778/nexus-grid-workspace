# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""AD Manager backend for the your organisation portal (admins only).

Every directory operation runs over LDAPS *as the signed-in admin* (their own AD rights apply, and the DC's
audit log shows who did it). The admin unlocks management by re-entering their password once; it is kept
only in RAM, AES-GCM-encrypted with a key that lives in the admin's browser cookie (gaa_adk), so neither the
server memory nor the cookie alone can recover it. Unlock expires after 30 min idle / 4 h total.

Linux users = AD users with RFC2307 attributes (uidNumber, gidNumber, loginShell, unixHomeDirectory),
which SSSD/winbind on Linux machines read. IDs are allocated from 10000 upwards.
"""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import base64, collections, json, os, re, secrets, ssl, threading, time
from datetime import datetime, timezone

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from ldap3 import (BASE, LEVEL, MODIFY_ADD, MODIFY_DELETE, MODIFY_REPLACE, SIMPLE, SUBTREE, Connection, Server, Tls)
from ldap3.utils.conv import escape_filter_chars
from ldap3.utils.dn import escape_rdn, parse_dn

DC_HOST = _NS.get("directory", "LDAP_HOST")
REALM = _NS.get("directory", "REALM")
BASE_DN = "DC=corp,DC=example,DC=com"
NIS_DOMAIN = "corp"
NIS_DN = f"CN=corp,CN=ypservers,CN=ypServ30,CN=RpcServices,CN=System,{BASE_DN}"
ID_START = 10000
UNLOCK_IDLE, UNLOCK_MAX = 30 * 60, 4 * 3600
SHELLS = ["/bin/bash", "/bin/sh", "/bin/zsh", "/usr/bin/fish", "/usr/sbin/nologin", "/bin/false"]

PROTECTED_SAM = {"administrator", "krbtgt", "guest"}
PROTECTED_GROUPS = {"sg-dashboard-admins"}          # deleting it would lock everyone out of the master dashboard
LOCKOUT_GROUPS = {"domain admins", "sg-dashboard-admins"}  # you can't remove yourself from these

UAC_DISABLED, UAC_NORMAL, UAC_DONT_EXPIRE = 0x2, 0x200, 0x10000
GROUP_TYPES = {  # (scope, kind) -> groupType
    ("global", "security"): -2147483646, ("domainlocal", "security"): -2147483644, ("universal", "security"): -2147483640,
    ("global", "distribution"): 2, ("domainlocal", "distribution"): 4, ("universal", "distribution"): 8,
}
LIST_ATTRS = ["name", "sAMAccountName", "displayName", "description", "objectClass", "userAccountControl", "mail",
              "lockoutTime", "lastLogonTimestamp", "uidNumber", "gidNumber", "isCriticalSystemObject", "title",
              "department", "groupType", "whenCreated", "operatingSystem", "dNSHostName"]
DETAIL_ATTRS = LIST_ATTRS + ["givenName", "sn", "initials", "userPrincipalName", "telephoneNumber", "mobile",
                             "physicalDeliveryOfficeName", "company", "manager", "employeeID", "pwdLastSet",
                             "accountExpires", "badPwdCount", "lastLogon", "logonCount", "whenChanged", "memberOf",
                             "loginShell", "unixHomeDirectory", "gecos", "msSFU30NisDomain", "info", "streetAddress",
                             "l", "st", "postalCode", "co", "wWWHomePage", "objectSid", "distinguishedName", "operatingSystemVersion"]
EDITABLE = {"givenName", "sn", "initials", "displayName", "description", "mail", "title", "department",
            "telephoneNumber", "mobile", "physicalDeliveryOfficeName", "company", "employeeID", "info",
            "streetAddress", "l", "st", "postalCode", "co", "wWWHomePage", "userPrincipalName"}

audit = collections.deque(maxlen=300)
_alock = threading.Lock()


class ADError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


# --------------------------------------------------------------------------- credential vault (per session)
def seal(password):
    """-> (cookie_key_b64, blob) ; server keeps blob, browser keeps key."""
    key = AESGCM.generate_key(256)
    nonce = secrets.token_bytes(12)
    blob = nonce + AESGCM(key).encrypt(nonce, password.encode(), b"gaa-ad")
    return base64.urlsafe_b64encode(key).decode(), blob


def unseal(key_b64, blob):
    try:
        key = base64.urlsafe_b64decode(key_b64)
        return AESGCM(key).decrypt(blob[:12], blob[12:], b"gaa-ad").decode()
    except Exception:
        return None


# --------------------------------------------------------------------------- LDAP
def connect(user, password, ca_file):
    tls = Tls(ca_certs_file=ca_file, validate=ssl.CERT_REQUIRED, version=ssl.PROTOCOL_TLS_CLIENT,
              valid_names=["dc.corp.example.com", DC_HOST])
    c = Connection(Server(DC_HOST, port=636, use_ssl=True, tls=tls, connect_timeout=6),
                   user=f"{user}@{REALM}", password=password, authentication=SIMPLE,
                   receive_timeout=20, raise_exceptions=False)
    if not password or not c.bind():
        raise ADError("Your password was not accepted. Unlock again.", 401)
    return c


def _err(c, what):
    r = c.result or {}
    msg = (r.get("message") or "").strip()
    desc = r.get("description", "error")
    friendly = {
        "insufficientAccessRights": "Your account doesn't have permission to do that.",
        "entryAlreadyExists": "An object with that name already exists here.",
        "constraintViolation": "AD rejected the value (password policy: 12+ characters, mixed types, not recently used).",
        "unwillingToPerform": "AD refused this change (password policy or protected object).",
        "notAllowedOnNonLeaf": "This OU is not empty. Move or delete what's inside first.",
        "noSuchObject": "That object no longer exists.",
        "attributeOrValueExists": "That value is already set.",
        "objectClassViolation": "A required field is missing.",
    }.get(desc)
    raise ADError(f"{what}: {friendly or desc}" + (f" ({msg[:160]})" if msg and not friendly else ""))


def _val(v):
    if isinstance(v, datetime):
        if v.year > 9000:
            return None                                  # "never" (accountExpires)
        if v.year < 1700:
            return "1601-01-01T00:00:00+00:00"           # zero: never logged on / must change password
        return v.astimezone(timezone.utc).isoformat()
    if isinstance(v, bytes):
        return base64.b64encode(v).decode()
    return v


def _flat(attrs):
    out = {}
    for k, v in attrs.items():
        if isinstance(v, list):
            v = [_val(x) for x in v]
            out[k] = v if k in ("objectClass", "memberOf", "member") else (v[0] if len(v) == 1 else (v or None))
        else:
            out[k] = _val(v)
    return out


def kind_of(oc):
    oc = [o.lower() for o in (oc or [])]
    if "organizationalunit" in oc:
        return "ou"
    if "computer" in oc:
        return "computer"
    if "group" in oc:
        return "group"
    if "user" in oc:
        return "user"
    if "contact" in oc:
        return "contact"
    return "container"


def summarize(dn, a):
    a = _flat(a)
    k = kind_of(a.get("objectClass"))
    uac = int(a.get("userAccountControl") or 0)
    lock = a.get("lockoutTime")
    o = {"dn": dn, "kind": k, "name": a.get("name"), "sam": a.get("sAMAccountName"), "display": a.get("displayName"),
         "description": a.get("description"), "mail": a.get("mail"), "title": a.get("title"), "department": a.get("department"),
         "critical": a.get("isCriticalSystemObject") in (True, "TRUE"), "created": a.get("whenCreated"),
         "lastLogon": a.get("lastLogonTimestamp"), "uid": a.get("uidNumber"), "gid": a.get("gidNumber")}
    if k in ("user", "computer"):
        o["disabled"] = bool(uac & UAC_DISABLED)
        o["locked"] = bool(lock and str(lock)[:4] not in ("1601", "None"))
        o["linux"] = a.get("uidNumber") is not None
    if k == "computer":
        o["os"] = a.get("operatingSystem")
        o["host"] = a.get("dNSHostName")
    if k == "group":
        gt = int(a.get("groupType") or 0)
        o["security"] = gt < 0
        o["scope"] = {2: "global", 4: "domainlocal", 8: "universal"}.get(gt & 0xE, "builtin" if gt & 1 else "?")
        o["linux"] = a.get("gidNumber") is not None
    return o


def parent_of(dn):
    return dn.split(",", 1)[1] if "," in dn else ""


def rdn_value(dn):
    return parse_dn(dn, escape=False)[0][1]


class Directory:
    """One instance per request; all calls run as the unlocked admin."""

    def __init__(self, actor, password, ca_file, ip):
        self.actor, self.ip = actor, ip
        self._pw = password            # kept for this request only (Group Policy reads SYSVOL over SMB as the admin)
        self.c = connect(actor, password, ca_file)

    def close(self):
        try:
            self.c.unbind()
        except Exception:
            pass

    # ---------------------------------------------------------------- helpers
    def log(self, action, target, **details):
        rec = {"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "actor": self.actor, "ip": self.ip, "action": action,
               "target": target, **details}
        with _alock:
            audit.appendleft(rec)
        print(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": "ad_change", **rec}), flush=True)

    def search(self, base, flt, scope=SUBTREE, attrs=None, limit=0):
        ok = self.c.search(base, flt, search_scope=scope, attributes=attrs or LIST_ATTRS, size_limit=limit,
                           paged_size=500 if not limit else None)
        if not ok and self.c.result.get("description") not in ("success", "sizeLimitExceeded", "noSuchObject"):
            _err(self.c, "Search failed")
        res = [(e["dn"], e["attributes"]) for e in self.c.response if e.get("type") == "searchResEntry"]
        # follow paging cookie
        cookie = self.c.result.get("controls", {}).get("1.2.840.113556.1.4.319", {}).get("value", {}).get("cookie")
        while cookie and not limit:
            self.c.search(base, flt, search_scope=scope, attributes=attrs or LIST_ATTRS, paged_size=500, paged_cookie=cookie)
            res += [(e["dn"], e["attributes"]) for e in self.c.response if e.get("type") == "searchResEntry"]
            cookie = self.c.result.get("controls", {}).get("1.2.840.113556.1.4.319", {}).get("value", {}).get("cookie")
        return res

    def get(self, dn, attrs=None):
        r = self.search(dn, "(objectClass=*)", BASE, attrs or DETAIL_ATTRS)
        if not r:
            raise ADError("That object no longer exists.", 404)
        return _flat(r[0][1])

    def by_sam(self, sam):
        r = self.search(BASE_DN, f"(sAMAccountName={escape_filter_chars(sam)})", SUBTREE, ["sAMAccountName"])
        return r[0][0] if r else None

    def guard(self, dn, action):
        a = self.get(dn, ["sAMAccountName", "isCriticalSystemObject", "objectClass"])
        sam = (a.get("sAMAccountName") or "").lower()
        low = dn.lower()
        if a.get("isCriticalSystemObject") in (True, "TRUE") or "ou=domain controllers," in low or ",cn=builtin," in low \
                or low.startswith("cn=builtin,") or sam in PROTECTED_SAM:
            raise ADError(f"'{rdn_value(dn)}' is a built-in/system object and can't be {action} from here.", 403)
        if sam in PROTECTED_GROUPS and action in ("deleted", "renamed", "moved"):
            raise ADError(f"'{rdn_value(dn)}' controls dashboard admin access and can't be {action}.", 403)
        if sam == self.actor.lower() and action in ("deleted", "disabled", "moved", "renamed"):
            raise ADError("You can't do that to your own account while signed in with it.", 403)
        return a

    def _mod(self, dn, changes, what):
        if changes and not self.c.modify(dn, changes):
            _err(self.c, what)

    # ---------------------------------------------------------------- reads
    def stats(self):
        def n(f):
            return len(self.search(BASE_DN, f, SUBTREE, ["cn"]))
        return {"users": n("(&(objectCategory=person)(objectClass=user))"),
                "disabled": n("(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=2))"),
                "locked": n("(&(objectCategory=person)(objectClass=user)(lockoutTime>=1))"),
                "linux": n("(&(objectCategory=person)(objectClass=user)(uidNumber=*))"),
                "groups": n("(objectClass=group)"), "computers": n("(objectClass=computer)"),
                "ous": n("(objectClass=organizationalUnit)")}

    def tree(self):
        nodes = []
        for dn, a in self.search(BASE_DN, "(objectClass=organizationalUnit)", SUBTREE, ["name", "description"]):
            nodes.append({"dn": dn, "name": _flat(a).get("name"), "kind": "ou", "parent": parent_of(dn),
                          "description": _flat(a).get("description")})
        for cn in ("Users", "Computers", "Builtin"):
            nodes.append({"dn": f"CN={cn},{BASE_DN}", "name": cn, "kind": "container", "parent": BASE_DN})
        nodes.sort(key=lambda x: x["name"].lower())
        return {"root": BASE_DN, "domain": REALM, "nodes": nodes}

    def list(self, base, q="", kind="", limit=1000, sub=False):
        kinds = {"user": "(&(objectCategory=person)(objectClass=user))", "group": "(objectClass=group)",
                 "computer": "(objectClass=computer)", "ou": "(objectClass=organizationalUnit)"}
        f = kinds.get(kind) or "(|(objectClass=user)(objectClass=group)(objectClass=organizationalUnit)(objectClass=contact))"
        if q:
            e = escape_filter_chars(q.strip()[:64])
            f = f"(&{f}(|(sAMAccountName=*{e}*)(displayName=*{e}*)(name=*{e}*)(mail=*{e}*)(description=*{e}*)))"
            res = self.search(BASE_DN, f, SUBTREE, LIST_ATTRS)
        elif sub:
            res = self.search(BASE_DN, f, SUBTREE, LIST_ATTRS)
        else:
            res = self.search(base or BASE_DN, f, LEVEL, LIST_ATTRS)
        items = [summarize(dn, a) for dn, a in res]
        order = {"ou": 0, "container": 0, "group": 2, "user": 1, "computer": 3, "contact": 4}
        items.sort(key=lambda x: (order.get(x["kind"], 9), (x.get("name") or "").lower()))
        return {"items": items[:limit], "total": len(items)}

    def detail(self, dn):
        a = self.get(dn)
        o = summarize(dn, {k: (v if isinstance(v, list) else [v]) for k, v in a.items() if v is not None})
        o["attrs"] = {k: a.get(k) for k in DETAIL_ATTRS if a.get(k) not in (None, [], "")}
        mo = a.get("memberOf") or []
        o["memberOf"] = [{"dn": d, "name": rdn_value(d)} for d in (mo if isinstance(mo, list) else [mo])]
        if o["kind"] == "group":
            mem = self.get(dn, ["member"]).get("member") or []
            mem = mem if isinstance(mem, list) else [mem]
            o["members"] = sorted(({"dn": d, "name": rdn_value(d)} for d in mem), key=lambda x: x["name"].lower())
        if o["kind"] in ("ou", "container"):
            o["children"] = len(self.search(dn, "(objectClass=*)", LEVEL, ["cn"]))
        return o

    def next_ids(self):
        uids = [int(_flat(a)["uidNumber"]) for _, a in self.search(BASE_DN, "(uidNumber=*)", SUBTREE, ["uidNumber"])]
        gids = [int(_flat(a)["gidNumber"]) for _, a in self.search(BASE_DN, "(&(objectClass=group)(gidNumber=*))", SUBTREE, ["gidNumber"])]
        return {"uid": max(uids + [ID_START - 1]) + 1, "gid": max(gids + [ID_START - 1]) + 1}

    def linux_groups(self):
        return [{"dn": dn, "name": _flat(a).get("name"), "gid": _flat(a).get("gidNumber")}
                for dn, a in self.search(BASE_DN, "(&(objectClass=group)(gidNumber=*))", SUBTREE, ["name", "gidNumber"])]

    # ---------------------------------------------------------------- validation
    @staticmethod
    def _sam(s):
        s = (s or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,19}", s):
            raise ADError("Username: 1-20 characters, letters/digits/._- only.")
        return s

    @staticmethod
    def _name(s, field="Name", n=64):
        s = (s or "").strip()
        if not s or len(s) > n or any(ch in s for ch in "\r\n\0"):
            raise ADError(f"{field} is required (max {n} characters).")
        return s

    def _container(self, dn):
        if not dn or not dn.lower().endswith(BASE_DN.lower()):
            raise ADError("Choose a valid OU/container.")
        k = kind_of(self.get(dn, ["objectClass"]).get("objectClass"))
        if k not in ("ou", "container"):
            raise ADError("The destination must be an OU or container.")
        return dn

    def _clean_attrs(self, attrs):
        out = {}
        for k, v in (attrs or {}).items():
            if k not in EDITABLE:
                raise ADError(f"Field '{k}' can't be edited here.")
            v = ("" if v is None else str(v)).strip()
            if len(v) > 256 or any(ch in v for ch in "\r\0"):
                raise ADError(f"Field '{k}' is too long or invalid.")
            out[k] = v
        return out

    def _linux_changes(self, lx, sam, current=None):
        """lx = {"enabled": bool, "uid": int?, "gid": int?, "shell": str, "home": str} -> modify dict."""
        cur = current or {}
        if not lx.get("enabled"):
            keys = ["uidNumber", "gidNumber", "loginShell", "unixHomeDirectory", "msSFU30NisDomain", "msSFU30Name"]
            return {k: [(MODIFY_REPLACE, [])] for k in keys if cur.get(k) is not None}
        ids = None
        uid = lx.get("uid") or cur.get("uidNumber")
        if not uid:
            ids = ids or self.next_ids()
            uid = ids["uid"]
        uid = int(uid)
        if not (1000 <= uid <= 2 ** 31 - 2):
            raise ADError("UID must be between 1000 and 2147483646.")
        clash = [d for d, _ in self.search(BASE_DN, f"(uidNumber={uid})", SUBTREE, ["cn"]) if d.lower() != (cur.get("distinguishedName") or "").lower()]
        if clash:
            raise ADError(f"UID {uid} is already used by {rdn_value(clash[0])}.")
        gid = int(lx.get("gid") or cur.get("gidNumber") or 0)
        if not gid:
            raise ADError("Choose a primary Linux group (a group with a GID).")
        shell = lx.get("shell") or "/bin/bash"
        if shell not in SHELLS:
            raise ADError("Choose a shell from the list.")
        home = (lx.get("home") or f"/home/{sam}").strip()
        if not re.fullmatch(r"/[A-Za-z0-9._/@-]{1,200}", home):
            raise ADError("Home directory must be an absolute path.")
        ch = {"uidNumber": [(MODIFY_REPLACE, [str(uid)])], "gidNumber": [(MODIFY_REPLACE, [str(gid)])],
              "loginShell": [(MODIFY_REPLACE, [shell])], "unixHomeDirectory": [(MODIFY_REPLACE, [home])],
              "msSFU30NisDomain": [(MODIFY_REPLACE, [NIS_DOMAIN])], "msSFU30Name": [(MODIFY_REPLACE, [sam])]}
        self._bump_max("msSFU30MaxUidNumber", uid)
        return ch

    def _bump_max(self, attr, used):
        try:  # keep ADUC-compatible allocator in step (best effort)
            cur = self.get(NIS_DN, [attr]).get(attr)
            if not cur or int(cur) <= used:
                self.c.modify(NIS_DN, {attr: [(MODIFY_REPLACE, [str(used + 1)])]})
        except Exception:
            pass

    # ---------------------------------------------------------------- users
    def create_user(self, d):
        ou = self._container(d.get("ou"))
        sam = self._sam(d.get("sam"))
        if self.by_sam(sam):
            raise ADError(f"The username '{sam}' is already taken.")
        given, sn = (d.get("givenName") or "").strip(), (d.get("sn") or "").strip()
        display = (d.get("displayName") or f"{given} {sn}".strip() or sam).strip()
        cn = self._name(display, "Full name")
        pw = d.get("password") or ""
        if not pw:
            raise ADError("A password is required.")
        dn = f"CN={escape_rdn(cn)},{ou}"
        attrs = {"sAMAccountName": sam, "userPrincipalName": f"{sam}@{REALM}", "displayName": display,
                 "userAccountControl": str(UAC_NORMAL | UAC_DISABLED)}
        if given:
            attrs["givenName"] = given
        if sn:
            attrs["sn"] = sn
        for k, v in self._clean_attrs({k: d.get(k) for k in ("description", "mail", "title", "department",
                                                                 "telephoneNumber", "company", "physicalDeliveryOfficeName",
                                                                 "employeeID") if d.get(k)}).items():
            attrs[k] = v
        if not self.c.add(dn, ["top", "person", "organizationalPerson", "user"], attrs):
            _err(self.c, "Create user")
        try:
            if not self.c.extend.microsoft.modify_password(dn, pw):
                _err(self.c, "Set password")
            uac = UAC_NORMAL | (0 if d.get("enabled", True) else UAC_DISABLED) | (UAC_DONT_EXPIRE if d.get("neverExpires") else 0)
            ch = {"userAccountControl": [(MODIFY_REPLACE, [str(uac)])]}
            if d.get("mustChange", True) and not d.get("neverExpires"):
                ch["pwdLastSet"] = [(MODIFY_REPLACE, ["0"])]
            self._mod(dn, ch, "Enable account")
            lx = d.get("linux") or {}
            if lx.get("enabled"):
                self._mod(dn, self._linux_changes(lx, sam), "Set Linux attributes")
        except ADError:
            self.c.delete(dn)  # roll back the half-created account
            raise
        for g in d.get("groups") or []:
            self.c.modify(g, {"member": [(MODIFY_ADD, [dn])]})
        self.log("user.create", dn, sam=sam, linux=bool((d.get("linux") or {}).get("enabled")), groups=len(d.get("groups") or []))
        return {"dn": dn}

    def update_user(self, d):
        dn = d.get("dn")
        cur = self.get(dn)
        k = kind_of(cur.get("objectClass"))
        if k not in ("user", "computer"):
            raise ADError("Not a user.")
        changes = {}
        for a, v in self._clean_attrs(d.get("attrs")).items():
            if a == "userPrincipalName" and v and not re.fullmatch(r"[A-Za-z0-9._-]+@[A-Za-z0-9.-]+", v):
                raise ADError("User logon name (UPN) must look like name@domain.")
            if (cur.get(a) or "") != v:
                changes[a] = [(MODIFY_REPLACE, [v] if v else [])]
        if "linux" in d:
            if (cur.get("sAMAccountName") or "").lower() in PROTECTED_SAM:
                raise ADError("Built-in accounts can't be Linux-enabled here.", 403)
            changes.update(self._linux_changes(d["linux"] or {}, cur.get("sAMAccountName"), cur))
        self._mod(dn, changes, "Save changes")
        new_dn = dn
        nn = (d.get("rename") or "").strip()
        if nn and nn != cur.get("name"):
            new_dn = self.rename(dn, nn)["dn"]
        if changes:
            self.log("user.update", new_dn, fields=sorted(changes))
        return {"dn": new_dn}

    def set_password(self, d):
        dn = d.get("dn")
        a = self.get(dn, ["sAMAccountName", "objectClass", "isCriticalSystemObject"])
        if (a.get("sAMAccountName") or "").lower() == "krbtgt":
            raise ADError("The krbtgt password is managed by the domain.", 403)
        if not self.c.extend.microsoft.modify_password(dn, d.get("password") or ""):
            _err(self.c, "Reset password")
        ch = {"pwdLastSet": [(MODIFY_REPLACE, ["0" if d.get("mustChange") else "-1"])]}
        if d.get("unlock", True):
            ch["lockoutTime"] = [(MODIFY_REPLACE, ["0"])]
        self._mod(dn, ch, "Password options")
        self.log("user.password", dn, mustChange=bool(d.get("mustChange")))
        return {"ok": True}

    def set_enabled(self, d):
        dn, en = d.get("dn"), bool(d.get("enabled"))
        if not en:
            self.guard(dn, "disabled")
        uac = int(self.get(dn, ["userAccountControl"]).get("userAccountControl") or UAC_NORMAL)
        uac = (uac & ~UAC_DISABLED) if en else (uac | UAC_DISABLED)
        self._mod(dn, {"userAccountControl": [(MODIFY_REPLACE, [str(uac)])]}, "Enable/disable")
        self.log("user.enable" if en else "user.disable", dn)
        return {"ok": True}

    def unlock(self, d):
        self._mod(d.get("dn"), {"lockoutTime": [(MODIFY_REPLACE, ["0"])]}, "Unlock")
        self.log("user.unlock", d.get("dn"))
        return {"ok": True}

    # ---------------------------------------------------------------- groups
    def create_group(self, d):
        ou = self._container(d.get("ou"))
        name = self._name(d.get("name"), "Group name")
        sam = (d.get("sam") or name).strip()
        if not re.fullmatch(r"[^\"/\\\[\]:;|=,+*?<>@]{1,64}", sam):
            raise ADError("Group name contains characters AD doesn't allow.")
        if self.by_sam(sam):
            raise ADError(f"'{sam}' already exists.")
        gt = GROUP_TYPES.get((d.get("scope") or "global", d.get("type") or "security"))
        if gt is None:
            raise ADError("Choose a group scope and type.")
        dn = f"CN={escape_rdn(name)},{ou}"
        attrs = {"sAMAccountName": sam, "groupType": str(gt)}
        if d.get("description"):
            attrs["description"] = self._clean_attrs({"description": d["description"]})["description"]
        if d.get("mail"):
            attrs["mail"] = self._clean_attrs({"mail": d["mail"]})["mail"]
        if d.get("linux"):
            gid = int(d.get("gid") or self.next_ids()["gid"])
            if self.search(BASE_DN, f"(&(objectClass=group)(gidNumber={gid}))", SUBTREE, ["cn"]):
                raise ADError(f"GID {gid} is already used.")
            attrs.update({"gidNumber": str(gid), "msSFU30NisDomain": NIS_DOMAIN, "msSFU30Name": sam})
            self._bump_max("msSFU30MaxGidNumber", gid)
        if not self.c.add(dn, ["top", "group"], attrs):
            _err(self.c, "Create group")
        self.log("group.create", dn, sam=sam, linux=bool(d.get("linux")))
        return {"dn": dn}

    def update_group(self, d):
        dn = d.get("dn")
        cur = self.get(dn, ["description", "mail", "gidNumber", "sAMAccountName", "name", "objectClass"])
        ch = {}
        for a in ("description", "mail"):
            if a in d:
                v = self._clean_attrs({a: d[a]})[a]
                if (cur.get(a) or "") != v:
                    ch[a] = [(MODIFY_REPLACE, [v] if v else [])]
        if "linux" in d:
            if d["linux"] and not cur.get("gidNumber"):
                gid = int(d.get("gid") or self.next_ids()["gid"])
                if self.search(BASE_DN, f"(&(objectClass=group)(gidNumber={gid}))", SUBTREE, ["cn"]):
                    raise ADError(f"GID {gid} is already used.")
                ch.update({"gidNumber": [(MODIFY_REPLACE, [str(gid)])], "msSFU30NisDomain": [(MODIFY_REPLACE, [NIS_DOMAIN])],
                           "msSFU30Name": [(MODIFY_REPLACE, [cur.get("sAMAccountName")])]})
                self._bump_max("msSFU30MaxGidNumber", gid)
            elif not d["linux"] and cur.get("gidNumber"):
                users = self.search(BASE_DN, f"(&(objectClass=user)(gidNumber={int(cur['gidNumber'])}))", SUBTREE, ["cn"])
                if users:
                    raise ADError(f"{len(users)} Linux user(s) use this as their primary group. Change them first.")
                ch.update({a: [(MODIFY_REPLACE, [])] for a in ("gidNumber", "msSFU30NisDomain", "msSFU30Name")})
        self._mod(dn, ch, "Save group")
        new_dn = dn
        nn = (d.get("rename") or "").strip()
        if nn and nn != cur.get("name"):
            new_dn = self.rename(dn, nn)["dn"]
        if ch:
            self.log("group.update", new_dn, fields=sorted(ch))
        return {"dn": new_dn}

    def members(self, d):
        dn = d.get("dn")
        g = self.get(dn, ["sAMAccountName"])
        add, rem = list(dict.fromkeys(d.get("add") or [])), list(dict.fromkeys(d.get("remove") or []))
        if rem and (g.get("sAMAccountName") or "").lower() in LOCKOUT_GROUPS:
            me = self.by_sam(self.actor)
            if me and any(r.lower() == me.lower() for r in rem):
                raise ADError("You can't remove yourself from this group (you'd lose admin access).", 403)
        ch = {}
        if add:
            ch.setdefault("member", []).append((MODIFY_ADD, add))
        if rem:
            ch.setdefault("member", []).append((MODIFY_DELETE, rem))
        self._mod(dn, ch, "Update members")
        self.log("group.members", dn, added=len(add), removed=len(rem))
        return {"ok": True}

    def user_groups(self, d):
        """Add/remove one user to/from several groups."""
        dn = d.get("dn")
        for g in d.get("add") or []:
            self.members({"dn": g, "add": [dn]})
        for g in d.get("remove") or []:
            self.members({"dn": g, "remove": [dn]})
        return {"ok": True}

    # ---------------------------------------------------------------- OUs & generic
    def create_ou(self, d):
        parent = d.get("parent") or BASE_DN
        if parent.lower() != BASE_DN.lower():
            self._container(parent)
        name = self._name(d.get("name"), "OU name")
        dn = f"OU={escape_rdn(name)},{parent}"
        attrs = {}
        if d.get("description"):
            attrs["description"] = self._clean_attrs({"description": d["description"]})["description"]
        if not self.c.add(dn, ["top", "organizationalUnit"], attrs):
            _err(self.c, "Create OU")
        self.log("ou.create", dn)
        return {"dn": dn}

    def update_ou(self, d):
        dn = d.get("dn")
        if "description" in d:
            v = self._clean_attrs({"description": d["description"]})["description"]
            self._mod(dn, {"description": [(MODIFY_REPLACE, [v] if v else [])]}, "Save OU")
        new_dn = dn
        nn = (d.get("rename") or "").strip()
        if nn and nn != rdn_value(dn):
            new_dn = self.rename(dn, nn)["dn"]
        self.log("ou.update", new_dn)
        return {"dn": new_dn}

    def rename(self, dn, new_name):
        a = self.guard(dn, "renamed")
        new_name = self._name(new_name)
        attr = "OU" if kind_of(a.get("objectClass")) == "ou" else "CN"
        if not self.c.modify_dn(dn, f"{attr}={escape_rdn(new_name)}"):
            _err(self.c, "Rename")
        new_dn = f"{attr}={escape_rdn(new_name)},{parent_of(dn)}"
        self.log("rename", new_dn, old=dn)
        return {"dn": new_dn}

    def move(self, d):
        dns, target = d.get("dns") or [d.get("dn")], self._container(d.get("target"))
        moved = []
        for dn in dns:
            self.guard(dn, "moved")
            if target.lower().endswith(dn.lower()):
                raise ADError("Can't move an OU inside itself.")
            rdn = dn.split(",", 1)[0]
            if not self.c.modify_dn(dn, rdn, new_superior=target):
                _err(self.c, f"Move {rdn_value(dn)}")
            moved.append(f"{rdn},{target}")
            self.log("move", f"{rdn},{target}", old=dn)
        return {"dns": moved}

    def delete(self, d):
        dn = d.get("dn")
        a = self.guard(dn, "deleted")
        name = rdn_value(dn)
        if (d.get("confirm") or "").strip() != name:
            raise ADError(f"Type '{name}' exactly to confirm.")
        k = kind_of(a.get("objectClass"))
        if k in ("ou", "container") and self.search(dn, "(objectClass=*)", LEVEL, ["cn"], limit=1):
            raise ADError("This OU is not empty. Move or delete what's inside first.")
        if k == "group":
            users = self.get(dn, ["gidNumber"]).get("gidNumber")
            if users and self.search(BASE_DN, f"(&(objectClass=user)(gidNumber={int(users)}))", SUBTREE, ["cn"]):
                raise ADError("Linux users use this as their primary group. Change them first.")
        if not self.c.delete(dn):
            _err(self.c, "Delete")
        self.log(f"{k}.delete", dn)
        return {"ok": True}


# --------------------------------------------------------------------------- API dispatch
GET_ROUTES = {"stats": lambda D, q: D.stats(), "tree": lambda D, q: D.tree(),
              "list": lambda D, q: D.list(q.get("base", ""), q.get("q", ""), q.get("kind", ""), sub=bool(q.get("sub"))),
              "object": lambda D, q: D.detail(q.get("dn", "")), "nextids": lambda D, q: D.next_ids(),
              "linuxgroups": lambda D, q: D.linux_groups(),
              "audit": lambda D, q: list(audit)}
POST_ROUTES = {"user/create": "create_user", "user/update": "update_user", "user/password": "set_password",
               "user/enable": "set_enabled", "user/unlock": "unlock", "user/groups": "user_groups",
               "group/create": "create_group", "group/update": "update_group", "group/members": "members",
               "ou/create": "create_ou", "ou/update": "update_ou", "move": "move", "delete": "delete"}


# --------------------------------------------------------------------------- delegation of control (ad_sd.py)
import importlib.util as _ilu2, sys as _sys2
_sdspec = _ilu2.spec_from_file_location("ad_sd", os.path.join(os.path.dirname(os.path.abspath(__file__)), "ad_sd.py"))
_sd = _ilu2.module_from_spec(_sdspec); _sdspec.loader.exec_module(_sd); _sys2.modules["ad_sd"] = _sd
from ldap3.protocol.microsoft import security_descriptor_control as _sdctl


def _read_sd(self, dn):
    ok = self.c.search(dn, "(objectClass=*)", BASE, attributes=["nTSecurityDescriptor", "objectClass"], controls=_sdctl(sdflags=0x04))
    ent = [e for e in self.c.response if e.get("type") == "searchResEntry"]
    if not ok or not ent:
        _err(self.c, "Read permissions")
    if "organizationalUnit" not in [str(x) for x in ent[0]["attributes"].get("objectClass", [])]:
        raise ADError("Delegation is only offered on organizational units.")
    return ent[0]["raw_attributes"]["nTSecurityDescriptor"][0]


def _domain_sid(self):
    r = self.search(BASE_DN, "(objectClass=domain)", BASE, ["objectSid"])
    return str(r[0][1]["objectSid"])


def _sid_names(self, sids):
    out = {}
    for s in sids:
        r = self.search(BASE_DN, f"(objectSid={s})", SUBTREE, ["sAMAccountName", "objectClass", "displayName"], limit=1)
        if r:
            oc = [str(x) for x in r[0][1].get("objectClass", [])]
            out[s] = {"name": str(r[0][1].get("sAMAccountName") or s), "dn": r[0][0], "kind": "group" if "group" in oc else "user" if "user" in oc else "other"}
        else:
            out[s] = {"name": s, "dn": "", "kind": "unknown"}
    return out


def delegation(self, dn):
    sd = self._read_sd(dn)
    d = _sd.delegations(_sd.parse_sd(sd), self._domain_sid())
    names = self._sid_names([x["sid"] for x in d])
    return {"dn": dn, "entries": [{**x, **names[x["sid"]], "templates": [{"key": k, "label": _sd.TEMPLATES[k][0]} for k in x["templates"]]} for x in d],
            "templates": [{"key": k, "label": v[0], "desc": v[1]} for k, v in _sd.TEMPLATES.items()]}


def delegations_all(self):
    dsid = self._domain_sid()
    ok = self.c.search(BASE_DN, "(objectClass=organizationalUnit)", SUBTREE, attributes=["nTSecurityDescriptor"], controls=_sdctl(sdflags=0x04))
    rows, sids = [], set()
    for e in self.c.response:
        if e.get("type") != "searchResEntry":
            continue
        for x in _sd.delegations(_sd.parse_sd(e["raw_attributes"]["nTSecurityDescriptor"][0]), dsid):
            rows.append({"ou": e["dn"], **x}); sids.add(x["sid"])
    names = self._sid_names(sids)
    return {"rows": [{**r, **names[r["sid"]], "templates": [_sd.TEMPLATES[k][0] for k in r["templates"]]} for r in rows]}


def _write_sd(self, dn, parsed, raws, what):
    new = _sd.build_dacl_sd(parsed, raws)
    if not self.c.modify(dn, {"nTSecurityDescriptor": [(MODIFY_REPLACE, [new])]}, controls=_sdctl(sdflags=0x04)):
        _err(self.c, what)


def delegation_add(self, d):
    dn, who, keys = d.get("dn", ""), (d.get("trustee") or "").strip(), [k for k in d.get("templates") or [] if k in _sd.TEMPLATES]
    if not dn or not who or not keys:
        raise ADError("Choose an OU, a user or group, and at least one task.")
    tdn = self.by_sam(who) if "=" not in who else who
    found = self.search(tdn, "(objectClass=*)", BASE, ["objectSid"]) if tdn else []
    if not found:
        raise ADError(f"No user or group called {who}.")
    sid = str(found[0][1]["objectSid"])
    if sid in _sd.BROAD or sid.rsplit("-", 1)[1] in _sd.BROAD_RID:
        raise ADError("Delegating to everyone (Domain Users, Authenticated Users…) is blocked — pick a specific group.")
    sd = self._read_sd(dn)
    P = _sd.parse_sd(sd)
    have = {a["raw"] for a in P["aces"]}
    add = [raw for k in keys for raw in _sd.template_aces(k, sid) if raw not in have]
    if not add:
        return {"ok": True, "note": "Already delegated."}
    bk = _sd.backup(dn, sd)
    exp = [a for a in P["aces"] if not a["flags"] & _sd.INHERITED]
    inh = [a for a in P["aces"] if a["flags"] & _sd.INHERITED]
    deny = [a["raw"] for a in exp if a["type"] in (_sd.DENY, _sd.DENY_OBJ)]
    allow = [a["raw"] for a in exp if a["type"] not in (_sd.DENY, _sd.DENY_OBJ)]
    self._write_sd(dn, P, deny + allow + add + [a["raw"] for a in inh], "Delegate")
    self.log("delegation.add", dn, trustee=who, tasks=",".join(keys), backup=os.path.basename(bk))
    return {"ok": True}


def delegation_remove(self, d):
    dn, sid = d.get("dn", ""), d.get("sid", "")
    if not dn or not sid.startswith("S-1-"):
        raise ADError("Missing OU or trustee.")
    sd = self._read_sd(dn)
    P = _sd.parse_sd(sd)
    keys = [k for k in d.get("templates") or [] if k in _sd.TEMPLATES]
    drop = {raw for k in keys for raw in _sd.template_aces(k, sid)} if keys else {a["raw"] for a in P["aces"] if a["sid"] == sid and not a["flags"] & _sd.INHERITED}
    keep = [a["raw"] for a in P["aces"] if a["raw"] not in drop or a["flags"] & _sd.INHERITED]
    if len(keep) == len(P["aces"]):
        return {"ok": True, "note": "Nothing to remove."}
    bk = _sd.backup(dn, sd)
    self._write_sd(dn, P, keep, "Remove delegation")
    self.log("delegation.remove", dn, trustee=d.get("name") or sid, tasks=",".join(keys) or "all", backup=os.path.basename(bk))
    return {"ok": True}


for _f in (_read_sd, _domain_sid, _sid_names, delegation, delegations_all, _write_sd, delegation_add, delegation_remove):
    setattr(Directory, _f.__name__, _f)
GET_ROUTES["delegation"] = lambda D, q: D.delegation(q.get("dn", ""))
GET_ROUTES["delegations"] = lambda D, q: D.delegations_all()
POST_ROUTES["delegation/add"] = "delegation_add"
POST_ROUTES["delegation/remove"] = "delegation_remove"


# --------------------------------------------------------------------------- scoped console for OU delegates
# People in an SG-AD-*-Delegates group (see portal.py AD_DELEGATES) may open /admin/ad without being dashboard
# admins. They still bind as themselves, so the domain controller enforces the ACLs; this layer only narrows
# what they see to their OUs and refuses anything outside them with a clear message.
def _under(dn, scopes):
    d = (dn or "").lower()
    return any(d == s.lower() or d.endswith("," + s.lower()) for s in scopes)


class ScopedDirectory(Directory):
    scopes = ()

    def _need(self, dn, what="That object"):
        if not dn or not _under(dn, self.scopes):
            raise ADError(f"{what} is outside the OUs delegated to you.", 403)

    def _not_root(self, dn):
        if (dn or "").lower() in {s.lower() for s in self.scopes}:
            raise ADError("Your delegated OU itself can only be changed by a domain administrator.", 403)

    def stats(self):
        def n(f):
            return sum(len(self.search(s, f, SUBTREE, ["cn"])) for s in self.scopes)
        return {"users": n("(&(objectCategory=person)(objectClass=user))"),
                "disabled": n("(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=2))"),
                "locked": n("(&(objectCategory=person)(objectClass=user)(lockoutTime>=1))"),
                "linux": n("(&(objectCategory=person)(objectClass=user)(uidNumber=*))"),
                "groups": n("(objectClass=group)"), "computers": n("(objectClass=computer)"), "ous": n("(objectClass=organizationalUnit)"),
                "scoped": True}

    def tree(self):
        t = Directory.tree(self)
        roots = {s.lower() for s in self.scopes}
        nodes = [dict(n, parent=BASE_DN if n["dn"].lower() in roots else n["parent"]) for n in t["nodes"] if _under(n["dn"], self.scopes)]
        return dict(t, nodes=nodes, scopes=list(self.scopes))

    def list(self, base, q="", kind="", limit=1000, sub=False):
        if q or sub or not base or base == BASE_DN:
            if not q and not sub:      # the domain root: show the delegated OUs themselves
                items = [summarize(dn, a) for s in self.scopes for dn, a in self.search(s, "(objectClass=organizationalUnit)", BASE, LIST_ATTRS)]
                return {"items": items, "total": len(items)}
            items, seen = [], set()
            for s in self.scopes:
                for it in self._scoped_search(s, q, kind):
                    if it["dn"] not in seen:
                        seen.add(it["dn"]); items.append(it)
            order = {"ou": 0, "container": 0, "group": 2, "user": 1, "computer": 3, "contact": 4}
            items.sort(key=lambda x: (order.get(x["kind"], 9), (x.get("name") or "").lower()))
            return {"items": items[:limit], "total": len(items)}
        self._need(base, "That folder")
        return Directory.list(self, base, q, kind, limit, sub)

    def _scoped_search(self, base, q, kind):
        kinds = {"user": "(&(objectCategory=person)(objectClass=user))", "group": "(objectClass=group)",
                 "computer": "(objectClass=computer)", "ou": "(objectClass=organizationalUnit)"}
        f = kinds.get(kind) or "(|(objectClass=user)(objectClass=group)(objectClass=organizationalUnit)(objectClass=contact))"
        if q:
            e = escape_filter_chars(q.strip()[:64])
            f = f"(&{f}(|(sAMAccountName=*{e}*)(displayName=*{e}*)(name=*{e}*)(mail=*{e}*)(description=*{e}*)))"
        return [summarize(dn, a) for dn, a in self.search(base, f, SUBTREE, LIST_ATTRS)]

    def detail(self, dn):
        self._need(dn)
        return Directory.detail(self, dn)

    def create_user(self, d):
        self._need(d.get("ou"), "That folder"); return Directory.create_user(self, d)

    def create_group(self, d):
        self._need(d.get("ou"), "That folder"); return Directory.create_group(self, d)

    def create_ou(self, d):
        self._need(d.get("parent"), "That folder"); return Directory.create_ou(self, d)

    def update_ou(self, d):
        self._need(d.get("dn")); self._not_root(d.get("dn")); return Directory.update_ou(self, d)

    def move(self, d):
        for x in d.get("dns") or [d.get("dn")]:
            self._need(x); self._not_root(x)
        self._need(d.get("target"), "The destination")
        return Directory.move(self, d)

    def delete(self, d):
        self._need(d.get("dn")); self._not_root(d.get("dn")); return Directory.delete(self, d)


for _m in ("update_user", "set_password", "set_enabled", "unlock", "user_groups", "update_group", "members"):
    def _wrap(name):
        base = getattr(Directory, name)
        def f(self, d):
            self._need(d.get("dn"))
            return base(self, d)
        return f
    setattr(ScopedDirectory, _m, _wrap(_m))

SCOPED_DENY = {"delegation", "delegations", "delegation/add", "delegation/remove", "linuxgroups"}


# --------------------------------------------------------------------------- Group Policy (ad_gpo.py)
_gpspec = _ilu2.spec_from_file_location("ad_gpo", os.path.join(os.path.dirname(os.path.abspath(__file__)), "ad_gpo.py"))
_gp = _ilu2.module_from_spec(_gpspec); _gpspec.loader.exec_module(_gp); _sys2.modules["ad_gpo"] = _gp
_gget, _gpost = _gp.install(Directory, ADError, BASE_DN, escape_filter_chars)
GET_ROUTES.update(_gget); POST_ROUTES.update(_gpost)
SCOPED_DENY |= set(_gget) | set(_gpost)     # OU delegates don't manage Group Policy


# --------------------------------------------------------------------------- more AD features (ad_extra.py): OU overview & protection, user
# account options / copy / sign-in rename, group scope / manager / copy members, health reports
_xspec = _ilu2.spec_from_file_location("ad_extra", os.path.join(os.path.dirname(os.path.abspath(__file__)), "ad_extra.py"))
_xm = _ilu2.module_from_spec(_xspec); _xspec.loader.exec_module(_xm); _sys2.modules["ad_extra"] = _xm
_xget, _xpost = _xm.install(Directory, ADError, BASE_DN, REALM, escape_filter_chars, escape_rdn, kind_of, rdn_value, _flat, UAC_DISABLED, UAC_DONT_EXPIRE, PROTECTED_SAM)
GET_ROUTES.update(_xget); POST_ROUTES.update(_xpost)
SCOPED_DENY |= {"reports", "ou/delete_tree"}      # delegates: their own OUs only, and no bulk deletes
