# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""AD delegation of control (what Windows' “Delegation of Control Wizard” does), in pure Python over LDAPS.
Reads an OU's nTSecurityDescriptor (DACL only, SD-flags control), parses the ACEs, adds or removes the ACEs of a task
template for one trustee, and writes the DACL back. Unknown ACEs are carried through byte-for-byte; inherited ACEs are
never touched; canonical order (explicit deny, explicit allow, inherited) is kept. Every write keeps a rollback copy."""
import base64, json, os, struct, time, uuid

CI, IO, INHERITED = 0x02, 0x08, 0x10
ALLOW, ALLOW_OBJ, DENY, DENY_OBJ = 0x00, 0x05, 0x01, 0x06
G = lambda s: uuid.UUID(s).bytes_le
CLS = {"user": "bf967aba-0de6-11d0-a285-00aa003049e2", "group": "bf967a9c-0de6-11d0-a285-00aa003049e2", "computer": "bf967a86-0de6-11d0-a285-00aa003049e2",
       "ou": "bf967aa5-0de6-11d0-a285-00aa003049e2", "inetOrgPerson": "4828cc14-1437-45bc-9b07-ad6f015e5f28"}
RIGHT = {"reset_password": "00299570-246d-11d0-a768-00aa006e0529", "pwdLastSet": "bf967a0a-0de6-11d0-a285-00aa003049e2",
         "lockoutTime": "28630ebf-41d5-11d1-a9c1-0000f80367c1", "member": "bf9679c0-0de6-11d0-a285-00aa003049e2",
         "userAccountControl": "bf967a68-0de6-11d0-a285-00aa003049e2", "personal": "77b5b886-944a-11d1-aebd-0000f80367c1",
         "telephoneNumber": "bf967a49-0de6-11d0-a285-00aa003049e2"}
GENERIC_ALL, GENERIC_READ, RP, WP, CC, DC, CR = 0xF01FF, 0x20094, 0x10, 0x20, 0x01, 0x02, 0x100
NAMES = {**{v: k for k, v in CLS.items()}, **{v: k for k, v in RIGHT.items()}}
# template: (label, description, [(type, mask, flags, objectType, inheritedObjectType)])
TEMPLATES = {
    "reset_pw": ("Reset passwords & unlock", "Reset user passwords, force a change at next logon, unlock accounts",
                 [(ALLOW_OBJ, CR, CI | IO, RIGHT["reset_password"], CLS["user"]), (ALLOW_OBJ, RP | WP, CI | IO, RIGHT["pwdLastSet"], CLS["user"]),
                  (ALLOW_OBJ, RP | WP, CI | IO, RIGHT["lockoutTime"], CLS["user"])]),
    "enable_users": ("Enable & disable users", "Change userAccountControl on users (enable, disable)", [(ALLOW_OBJ, RP | WP, CI | IO, RIGHT["userAccountControl"], CLS["user"])]),
    "manage_users": ("Create, delete & manage users", "Full control of user accounts in this OU and below", [(ALLOW_OBJ, CC | DC, CI, CLS["user"], None), (ALLOW_OBJ, GENERIC_ALL, CI | IO, None, CLS["user"])]),
    "edit_contact": ("Edit contact details", "Phone, office, address and other personal information of users", [(ALLOW_OBJ, RP | WP, CI | IO, RIGHT["personal"], CLS["user"])]),
    "read_users": ("Read all user information", "Read every attribute of users", [(ALLOW_OBJ, GENERIC_READ, CI | IO, None, CLS["user"])]),
    "group_members": ("Modify group membership", "Add and remove members of groups in this OU", [(ALLOW_OBJ, RP | WP, CI | IO, RIGHT["member"], CLS["group"])]),
    "manage_groups": ("Create, delete & manage groups", "Full control of groups in this OU and below", [(ALLOW_OBJ, CC | DC, CI, CLS["group"], None), (ALLOW_OBJ, GENERIC_ALL, CI | IO, None, CLS["group"])]),
    "manage_computers": ("Join & manage computers", "Create, delete and manage computer accounts (domain joins)", [(ALLOW_OBJ, CC | DC, CI, CLS["computer"], None), (ALLOW_OBJ, GENERIC_ALL, CI | IO, None, CLS["computer"])]),
    "manage_ous": ("Create & manage sub-OUs", "Create, delete and manage OUs below this one", [(ALLOW_OBJ, CC | DC, CI, CLS["ou"], None), (ALLOW_OBJ, GENERIC_ALL, CI | IO, None, CLS["ou"])]),
    "full_control": ("Full control of this OU", "Everything in this OU and below — like a local domain admin for it", [(ALLOW, GENERIC_ALL, CI, None, None)]),
}
BROAD = {"S-1-1-0", "S-1-5-11", "S-1-5-7", "S-1-5-32-545", "S-1-5-32-546"}   # Everyone, Authenticated Users, Anonymous, Users, Guests
BROAD_RID = {"513", "514", "515"}                                            # Domain Users, Domain Guests, Domain Computers
BACKUP = "/var/lib/dash-portal/ad-delegation-backups"


def sid_to_bytes(s):
    p = s.split("-")
    rev, auth, subs = int(p[1]), int(p[2]), [int(x) for x in p[3:]]
    return struct.pack("<BB", rev, len(subs)) + auth.to_bytes(6, "big") + b"".join(struct.pack("<I", x) for x in subs)


def sid_from_bytes(b):
    rev, n = b[0], b[1]
    auth = int.from_bytes(b[2:8], "big")
    subs = struct.unpack("<" + "I" * n, b[8:8 + 4 * n])
    return "S-%d-%d" % (rev, auth) + "".join("-%d" % x for x in subs), 8 + 4 * n


def parse_sd(sd):
    rev, sbz, control, o_own, o_grp, o_sacl, o_dacl = struct.unpack_from("<BBHIIII", sd, 0)
    aces = []
    if o_dacl:
        arev, _, asize, count, _ = struct.unpack_from("<BBHHH", sd, o_dacl)
        p = o_dacl + 8
        for _ in range(count):
            t, fl, size = struct.unpack_from("<BBH", sd, p)
            raw = sd[p:p + size]
            ace = {"type": t, "flags": fl, "raw": raw, "mask": None, "obj": None, "inh": None, "sid": None}
            if t in (ALLOW, DENY):
                ace["mask"] = struct.unpack_from("<I", raw, 4)[0]
                ace["sid"] = sid_from_bytes(raw[8:])[0]
            elif t in (ALLOW_OBJ, DENY_OBJ):
                ace["mask"], of = struct.unpack_from("<II", raw, 4)
                q = 12
                if of & 1:
                    ace["obj"] = str(uuid.UUID(bytes_le=raw[q:q + 16])); q += 16
                if of & 2:
                    ace["inh"] = str(uuid.UUID(bytes_le=raw[q:q + 16])); q += 16
                ace["sid"] = sid_from_bytes(raw[q:])[0]
            aces.append(ace)
            p += size
        return {"control": control, "acl_rev": arev, "aces": aces}
    return {"control": control, "acl_rev": 4, "aces": []}


def build_ace(t, mask, flags, obj, inh, sid):
    sidb = sid_to_bytes(sid)
    if t in (ALLOW, DENY):
        body = struct.pack("<I", mask) + sidb
    else:
        of = (1 if obj else 0) | (2 if inh else 0)
        body = struct.pack("<II", mask, of) + (G(obj) if obj else b"") + (G(inh) if inh else b"") + sidb
    return struct.pack("<BBH", t, flags, 4 + len(body)) + body


def build_dacl_sd(parsed, aces_raw):
    acl_body = b"".join(aces_raw)
    acl = struct.pack("<BBHHH", max(parsed["acl_rev"], 4), 0, 8 + len(acl_body), len(aces_raw), 0) + acl_body
    control = (parsed["control"] & (0x1000 | 0x0400 | 0x0100)) | 0x0004 | 0x8000   # keep DACL protected/auto-inherited flags; DACL present; self-relative
    return struct.pack("<BBHIIII", 1, 0, control, 0, 0, 0, 20) + acl


def canonical(aces):
    """explicit deny, explicit allow, inherited — keeping relative order inside each band"""
    exp = [a for a in aces if not a["flags"] & INHERITED]
    inh = [a for a in aces if a["flags"] & INHERITED]
    return [a for a in exp if a["type"] in (DENY, DENY_OBJ)] + [a for a in exp if a["type"] not in (DENY, DENY_OBJ)] + inh


def template_aces(key, sid):
    return [build_ace(t, m, f, o, i, sid) for t, m, f, o, i in TEMPLATES[key][2]]


def describe(a):
    rights = []
    m = a["mask"] or 0
    if m & 0xF01FF == 0xF01FF:
        rights.append("full control")
    else:
        for bit, name in ((CC, "create"), (DC, "delete"), (RP, "read"), (WP, "write"), (CR, "extended right"), (0x40000, "change permissions"), (0x80000, "take ownership"), (0x10000, "delete object")):
            if m & bit:
                rights.append(name)
    what = NAMES.get(a["obj"], a["obj"] or "")
    on = NAMES.get(a["inh"], "")
    return f"{'deny ' if a['type'] in (DENY, DENY_OBJ) else ''}{'/'.join(rights)}{' ' + what if what else ''}{' on ' + on + 's' if on else ''}"


def delegations(parsed, domain_sid):
    """explicit ACEs grouped per trustee, with the templates they add up to"""
    per = {}
    for a in parsed["aces"]:
        if a["flags"] & INHERITED or not a["sid"]:
            continue
        s = a["sid"]
        if s.startswith("S-1-5-32-") or s in ("S-1-5-18", "S-1-5-9", "S-1-3-0", "S-1-5-10", "S-1-1-0", "S-1-5-11") or \
           (s.startswith(domain_sid + "-") and s.rsplit("-", 1)[1] in ("512", "518", "519", "516", "498", "521", "526", "527")):
            continue                                     # built-in / default entries
        per.setdefault(s, []).append(a)
    out = []
    for s, aces in per.items():
        raws = {a["raw"] for a in aces}
        tpl = [k for k in TEMPLATES if set(template_aces(k, s)) <= raws]
        covered = set().union(*[set(template_aces(k, s)) for k in tpl]) if tpl else set()
        out.append({"sid": s, "templates": tpl, "custom": [describe(a) for a in aces if a["raw"] not in covered]})
    return out


def backup(dn, sd):
    os.makedirs(BACKUP, mode=0o700, exist_ok=True)
    f = os.path.join(BACKUP, time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6] + ".json")
    json.dump({"dn": dn, "sd": base64.b64encode(sd).decode(), "t": time.time()}, open(f, "w"))
    os.chmod(f, 0o600)
    return f
