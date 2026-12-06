# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""More AD Manager features (installed onto ad_admin.Directory, so they run as the unlocked admin and the DC enforces ACLs).

OUs:     overview of every OU (direct + total users/groups/computers, linked policies, delegations, protected?),
         protect / unprotect from accidental deletion (exactly what ADUC's checkbox writes), delete an OU together with its
         empty sub-OUs (refuses if any user, group or computer is inside).
Users:   account options (must change password, password never expires, account expiry date, manager, allowed computers),
         copy a user (same OU, job details, manager and group memberships — like ADUC "Copy…"), change the sign-in name.
Groups:  change scope / type, set the manager (managedBy), copy members from another group.
Reports: stale accounts, passwords that never expire, never signed in, expiring accounts, locked, privileged-group members,
         empty groups, users without a department or manager, computers not seen for 60 days.
Every change is audited; permission changes keep a rollback copy of the old security descriptor."""
import datetime, os, re, time
from ldap3 import BASE, LEVEL, SUBTREE, MODIFY_REPLACE, MODIFY_ADD
from ldap3.protocol.microsoft import security_descriptor_control as _sdc

EVERYONE = "S-1-1-0"
DELETE, DELETE_TREE, DELETE_CHILD = 0x10000, 0x40, 0x02
PRIV_GROUPS = ["Domain Admins", "Enterprise Admins", "Schema Admins", "Administrators", "Account Operators", "Backup Operators",
               "Server Operators", "Print Operators", "Group Policy Creator Owners", "DnsAdmins", "SG-Dashboard-Admins"]
NEVER = {"0", "9223372036854775807", None, ""}


def install(Directory, ADError, BASE_DN, REALM, escape_filter_chars, escape_rdn, kind_of, rdn_value, _flat, UAC_DISABLED, UAC_DONT_EXPIRE, PROTECTED_SAM):
    S = __import__("sys").modules["ad_sd"]

    def _scope(self, dn, what="That object"):
        if hasattr(self, "_need"):
            self._need(dn, what)

    # ---------------------------------------------------------------- security descriptor helpers (any object)
    def _sd_read(self, dn):
        ok = self.c.search(dn, "(objectClass=*)", BASE, attributes=["nTSecurityDescriptor"], controls=_sdc(sdflags=0x04))
        ent = [e for e in self.c.response if e.get("type") == "searchResEntry"]
        if not ok or not ent:
            raise ADError(f"Couldn't read the permissions of {rdn_value(dn)}.")
        return ent[0]["raw_attributes"]["nTSecurityDescriptor"][0]

    def _sd_write(self, dn, sd, raws, what):
        P = S.parse_sd(sd)
        exp = [x for x in raws if not (x[1] & S.INHERITED)]
        inh = [x for x in raws if x[1] & S.INHERITED]
        deny = [x for x in exp if x[0] in (S.DENY, S.DENY_OBJ)]
        allow = [x for x in exp if x[0] not in (S.DENY, S.DENY_OBJ)]
        if not self.c.modify(dn, {"nTSecurityDescriptor": [(MODIFY_REPLACE, [S.build_dacl_sd(P, deny + allow + inh)])]}, controls=_sdc(sdflags=0x04)):
            raise ADError(f"{what}: {self.c.result.get('message') or self.c.result.get('description')}")

    def _is_protected(parsed):
        return any(a["type"] == S.DENY and a["sid"] == EVERYONE and a["mask"] & DELETE and not a["flags"] & S.INHERITED for a in parsed["aces"])

    # ---------------------------------------------------------------- OUs
    def ou_overview(self):
        objs = self.search(BASE_DN, "(|(objectClass=organizationalUnit)(&(objectCategory=person)(objectClass=user))(objectClass=group)(objectClass=computer))",
                           SUBTREE, ["objectClass", "gPLink", "description", "name"])
        ous = {}
        kinds = []
        for dn, a in objs:
            k = kind_of(a.get("objectClass"))
            if k == "ou":
                f = _flat(a)
                ous[dn.lower()] = {"dn": dn, "name": f.get("name") or rdn_value(dn), "description": f.get("description") or "",
                                   "links": len(re.findall(r"\[LDAP://", str(f.get("gPLink") or ""), re.I)), "users": 0, "groups": 0, "computers": 0, "ous": 0,
                                   "all_users": 0, "all_groups": 0, "all_computers": 0, "depth": dn.count("OU=")}
            kinds.append((dn, k))
        for dn, k in kinds:
            par = dn.split(",", 1)[1].lower() if "," in dn else ""
            key = {"user": "users", "group": "groups", "computer": "computers", "ou": "ous"}.get(k)
            if key and par in ous:
                ous[par][key] += 1
            if k in ("user", "group", "computer"):
                for o in ous.values():
                    if dn.lower().endswith("," + o["dn"].lower()):
                        o["all_" + k + "s"] += 1
        dsid = self._domain_sid()
        ok = self.c.search(BASE_DN, "(objectClass=organizationalUnit)", SUBTREE, attributes=["nTSecurityDescriptor"], controls=_sdc(sdflags=0x04))
        for e in self.c.response:
            if e.get("type") != "searchResEntry" or e["dn"].lower() not in ous:
                continue
            P = S.parse_sd(e["raw_attributes"]["nTSecurityDescriptor"][0])
            o = ous[e["dn"].lower()]
            o["protected"] = _is_protected(P)
            o["delegations"] = len(S.delegations(P, dsid))
        rows = sorted(ous.values(), key=lambda o: [p.lower() for p in reversed([x[3:] for x in o["dn"].split(",") if x.startswith("OU=")])])
        if hasattr(self, "scopes"):
            rows = [o for o in rows if any(o["dn"].lower().endswith(s.lower()) for s in self.scopes)]
        for o in rows:
            o["path"] = " / ".join(reversed([x[3:] for x in o["dn"].split(",") if x.startswith("OU=")]))
        return {"ous": rows}

    def ou_protect(self, d):
        dn, on = d.get("dn", ""), bool(d.get("protect"))
        _scope(self, dn)
        if kind_of(self.get(dn, ["objectClass"]).get("objectClass")) != "ou":
            raise ADError("Only OUs can be protected here.")
        sd = _sd_read(self, dn); P = S.parse_sd(sd)
        obj_ace = S.build_ace(S.DENY, DELETE | DELETE_TREE, 0, None, None, EVERYONE)
        par = dn.split(",", 1)[1]
        psd = _sd_read(self, par); PP = S.parse_sd(psd)
        par_ace = S.build_ace(S.DENY, DELETE_CHILD, 0, None, None, EVERYONE)
        b1, b2 = S.backup(dn, sd), S.backup(par, psd)
        if on:
            if not _is_protected(P):
                _sd_write(self, dn, sd, [obj_ace] + [a["raw"] for a in P["aces"]], "Protect OU")
            if par_ace not in {a["raw"] for a in PP["aces"]}:
                _sd_write(self, par, psd, [par_ace] + [a["raw"] for a in PP["aces"]], "Protect OU (parent)")
        else:
            _sd_write(self, dn, sd, [a["raw"] for a in P["aces"] if not (a["type"] == S.DENY and a["sid"] == EVERYONE and a["mask"] & DELETE and not a["flags"] & S.INHERITED)], "Unprotect OU")
            # the parent's "deny delete child" stays while any other child OU there is still protected (that's what ADUC does too)
            others = [x for x, _ in self.search(par, "(objectClass=organizationalUnit)", LEVEL, ["name"]) if x.lower() != dn.lower()]
            still = any(_is_protected(S.parse_sd(_sd_read(self, x))) for x in others)
            if not still:
                _sd_write(self, par, psd, [a["raw"] for a in PP["aces"] if a["raw"] != par_ace], "Unprotect OU (parent)")
        self.log("ou.protect" if on else "ou.unprotect", dn, backups=f"{os.path.basename(b1)},{os.path.basename(b2)}")
        return {"ok": True}

    def ou_delete_tree(self, d):
        dn = d.get("dn", "")
        _scope(self, dn)
        a = self.guard(dn, "deleted")
        if kind_of(a.get("objectClass")) != "ou":
            raise ADError("Not an OU.")
        if (d.get("confirm") or "").strip() != rdn_value(dn):
            raise ADError(f"Type '{rdn_value(dn)}' exactly to confirm.")
        inside = self.search(dn, "(|(objectClass=user)(objectClass=group)(objectClass=computer)(objectClass=contact))", SUBTREE, ["cn"], limit=5)
        if inside:
            raise ADError(f"Not empty: {', '.join(rdn_value(x) for x, _ in inside[:5])}{'…' if len(inside) >= 5 else ''} — move them out first.")
        if _is_protected(S.parse_sd(_sd_read(self, dn))):
            raise ADError("This OU is protected from accidental deletion. Turn protection off first.")
        subs = sorted((x for x, _ in self.search(dn, "(objectClass=organizationalUnit)", SUBTREE, ["name"])), key=lambda x: -x.count(","))
        for x in subs:
            if _is_protected(S.parse_sd(_sd_read(self, x))):
                raise ADError(f"{rdn_value(x)} inside is protected. Turn protection off first.")
        for x in subs:                     # deepest first, the OU itself last
            if not self.c.delete(x):
                raise ADError(f"Delete {rdn_value(x)}: {self.c.result.get('message') or self.c.result.get('description')}")
        self.log("ou.delete_tree", dn, removed=len(subs))
        return {"ok": True, "removed": len(subs)}

    # ---------------------------------------------------------------- users
    def _filetime(date_s):
        dt = datetime.datetime.strptime(date_s, "%Y-%m-%d").replace(tzinfo=datetime.timezone(datetime.timedelta(hours=4))) + datetime.timedelta(days=1)
        return str(int((dt.timestamp() + 11644473600) * 10_000_000))

    def user_options(self, d):
        dn = d.get("dn", "")
        _scope(self, dn)
        cur = self.get(dn, ["objectClass", "userAccountControl", "sAMAccountName", "isCriticalSystemObject"])
        if kind_of(cur.get("objectClass")) != "user":
            raise ADError("Not a user.")
        if (cur.get("sAMAccountName") or "").lower() in PROTECTED_SAM:
            raise ADError("Built-in accounts are changed on the DC itself.", 403)
        ch, did = {}, []
        uac = int(cur.get("userAccountControl") or 0x200)
        if "neverExpires" in d:
            new = (uac | UAC_DONT_EXPIRE) if d["neverExpires"] else (uac & ~UAC_DONT_EXPIRE)
            if new != uac:
                ch["userAccountControl"] = [(MODIFY_REPLACE, [str(new)])]; did.append("password never expires" if d["neverExpires"] else "password expires")
        if "mustChange" in d:
            ch["pwdLastSet"] = [(MODIFY_REPLACE, ["0" if d["mustChange"] else "-1"])]; did.append("must change password" if d["mustChange"] else "no forced change")
        if "expires" in d:
            v = (d.get("expires") or "").strip()
            if v and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
                raise ADError("Expiry date: YYYY-MM-DD, or empty for never.")
            ch["accountExpires"] = [(MODIFY_REPLACE, [_filetime(v) if v else "9223372036854775807"])]; did.append(f"expires {v or 'never'}")
        if "manager" in d:
            m = (d.get("manager") or "").strip()
            if m:
                m = m if "=" in m else (self.by_sam(m) or "")
                if not m or not self.search(m, "(objectClass=user)", BASE, ["cn"]):
                    raise ADError("Manager not found.")
            ch["manager"] = [(MODIFY_REPLACE, [m] if m else [])]; did.append(f"manager {rdn_value(m) if m else 'cleared'}")
        if "workstations" in d:
            ws = ",".join(x.strip().upper() for x in re.split(r"[,\s]+", d.get("workstations") or "") if x.strip())
            if ws and not re.fullmatch(r"[A-Z0-9-]{1,15}(,[A-Z0-9-]{1,15}){0,31}", ws):
                raise ADError("Computers: names (max 15 letters) separated by commas.")
            ch["userWorkstations"] = [(MODIFY_REPLACE, [ws] if ws else [])]; did.append(f"sign-in limited to {ws}" if ws else "sign-in on any computer")
        if not ch:
            return {"ok": True, "note": "Nothing changed."}
        self._mod(dn, ch, "Account options")
        self.log("user.options", dn, changes="; ".join(did))
        return {"ok": True, "message": "Saved: " + "; ".join(did)}

    def user_copy(self, d):
        src = d.get("dn", "")
        _scope(self, src)
        a = self.get(src, ["objectClass", "title", "department", "company", "physicalDeliveryOfficeName", "description", "manager", "memberOf", "sAMAccountName"])
        if kind_of(a.get("objectClass")) != "user":
            raise ADError("Copy from a user.")
        if (a.get("sAMAccountName") or "").lower() in PROTECTED_SAM:
            raise ADError("Built-in accounts can't be used as a template.")
        mo = a.get("memberOf") or []
        mo = mo if isinstance(mo, list) else [mo]
        skip = {g.lower() for g in PRIV_GROUPS}
        groups = [g for g in mo if rdn_value(g).lower() not in skip]
        new = {"ou": src.split(",", 1)[1], "sam": d.get("sam"), "givenName": d.get("givenName"), "sn": d.get("sn"), "displayName": d.get("displayName"),
               "password": d.get("password"), "mustChange": d.get("mustChange", True), "enabled": d.get("enabled", True), "groups": groups,
               **{k: a.get(k) for k in ("title", "department", "company", "physicalDeliveryOfficeName", "description") if a.get(k)}}
        if d.get("mail"):
            new["mail"] = d["mail"]
        r = self.create_user(new)
        if a.get("manager"):
            self.c.modify(r["dn"], {"manager": [(MODIFY_REPLACE, [a["manager"]])]})
        self.log("user.copy", r["dn"], template=src, groups=len(groups))
        return {"ok": True, "dn": r["dn"], "message": f"Created {rdn_value(r['dn'])} in {rdn_value(new['ou'])} with {len(groups)} group(s) copied (admin groups are never copied)."}

    def user_rename_logon(self, d):
        dn = d.get("dn", "")
        _scope(self, dn)
        cur = self.guard(dn, "renamed")
        sam = self._sam(d.get("sam"))
        if (cur.get("sAMAccountName") or "").lower() == sam.lower():
            return {"ok": True, "note": "Unchanged."}
        if self.by_sam(sam):
            raise ADError(f"The username '{sam}' is already taken.")
        self._mod(dn, {"sAMAccountName": [(MODIFY_REPLACE, [sam])], "userPrincipalName": [(MODIFY_REPLACE, [f"{sam}@{REALM}"])]}, "Change sign-in name")
        self.log("user.rename_logon", dn, old=cur.get("sAMAccountName"), new=sam)
        return {"ok": True, "message": f"Signs in as {sam} now (and {sam}@{REALM}). Their e-mail address and home folders don't change."}

    # ---------------------------------------------------------------- groups
    def group_scope(self, d):
        dn = d.get("dn", "")
        _scope(self, dn)
        self.guard(dn, "changed")
        sc = {"global": 2, "domainlocal": 4, "universal": 8}.get(d.get("scope"))
        if not sc:
            raise ADError("Scope: global, domain local or universal.")
        gt = sc | (0x80000000 if d.get("security", True) else 0)
        gt = gt - (1 << 32) if gt & 0x80000000 else gt
        self._mod(dn, {"groupType": [(MODIFY_REPLACE, [str(gt)])]}, "Change scope/type (global ↔ domain local must go through universal)")
        self.log("group.scope", dn, scope=d.get("scope"), security=bool(d.get("security", True)))
        return {"ok": True}

    def group_manager(self, d):
        dn = d.get("dn", "")
        _scope(self, dn)
        m = (d.get("manager") or "").strip()
        if m:
            m = m if "=" in m else (self.by_sam(m) or "")
            if not m:
                raise ADError("Manager not found.")
        self._mod(dn, {"managedBy": [(MODIFY_REPLACE, [m] if m else [])]}, "Set manager")
        self.log("group.manager", dn, manager=rdn_value(m) if m else "")
        return {"ok": True}

    def group_copy_members(self, d):
        dn, src = d.get("dn", ""), d.get("source", "")
        _scope(self, dn)
        src = src if "=" in src else (self.by_sam(src) or "")
        if not src:
            raise ADError("Pick the group to copy from.")
        mem = self.get(src, ["member"]).get("member") or []
        mem = mem if isinstance(mem, list) else [mem]
        have = self.get(dn, ["member"]).get("member") or []
        have = {x.lower() for x in (have if isinstance(have, list) else [have])}
        add = [m for m in mem if m.lower() not in have and m.lower() != dn.lower()]
        if add:
            self._mod(dn, {"member": [(MODIFY_ADD, add)]}, "Copy members")
        self.log("group.copy_members", dn, source=src, added=len(add))
        return {"ok": True, "message": f"Added {len(add)} member(s) from {rdn_value(src)}."}

    # ---------------------------------------------------------------- reports
    def ad_reports(self):
        now = time.time()
        ft = lambda days: str(int((now - days * 86400 + 11644473600) * 10_000_000))
        rows = []

        def add(cat, dn, a, detail, kind="user", sev="warn"):
            f = _flat(a)
            rows.append({"id": f"{cat}|{dn}", "category": cat, "dn": dn, "name": f.get("displayName") or f.get("name") or rdn_value(dn), "sam": f.get("sAMAccountName"),
                         "detail": detail, "kind": kind, "sev": sev, "disabled": bool(int(f.get("userAccountControl") or 0) & UAC_DISABLED)})
        U = "(&(objectCategory=person)(objectClass=user)(!(isCriticalSystemObject=TRUE)))"
        EN = "(!(userAccountControl:1.2.840.113556.1.4.803:=2))"
        attrs = ["displayName", "name", "sAMAccountName", "lastLogonTimestamp", "userAccountControl", "whenCreated", "accountExpires", "department", "manager", "lockoutTime", "pwdLastSet"]
        for dn, a in self.search(BASE_DN, f"(&{U}{EN}(lastLogonTimestamp<={ft(90)}))", SUBTREE, attrs):
            add("Not signed in for 90+ days", dn, a, f"last sign-in {str(_flat(a).get('lastLogonTimestamp'))[:10]}")
        for dn, a in self.search(BASE_DN, f"(&{U}{EN}(!(lastLogonTimestamp=*)))", SUBTREE, attrs):
            add("No Windows sign-in recorded", dn, a, f"created {str(_flat(a).get('whenCreated'))[:10]} · normal for people who only use the dashboard / SSO", sev="info")
        for dn, a in self.search(BASE_DN, f"(&{U}{EN}(userAccountControl:1.2.840.113556.1.4.803:=65536))", SUBTREE, attrs):
            add("Password never expires", dn, a, "exempt from password changes")
        soon = int((now + 30 * 86400 + 11644473600) * 10_000_000)
        for dn, a in self.search(BASE_DN, f"(&{U}(accountExpires>=1)(accountExpires<={soon}))", SUBTREE, attrs):
            v = _flat(a).get("accountExpires")
            if str(v) in NEVER:
                continue
            add("Account expires within 30 days (or has expired)", dn, a, f"expires {str(v)[:10]}", sev="info")
        for dn, a in self.search(BASE_DN, f"(&{U}(lockoutTime>=1))", SUBTREE, attrs):
            if str(_flat(a).get("lockoutTime"))[:4] not in ("1601", "None", "0"):
                add("Locked out now", dn, a, "too many wrong passwords", sev="crit")
        for dn, a in self.search(BASE_DN, f"(&{U}{EN}(!(department=*)))", SUBTREE, attrs):
            add("No department", dn, a, "fill in so dashboards and groups work", sev="info")
        for g in PRIV_GROUPS:
            r = self.search(BASE_DN, f"(&(objectClass=group)(cn={escape_filter_chars(g)}))", SUBTREE, ["cn"])
            if not r:
                continue
            for dn, a in self.search(BASE_DN, f"(&(objectClass=user)(memberOf:1.2.840.113556.1.4.1941:={escape_filter_chars(r[0][0])}))", SUBTREE, attrs):
                add("Privileged access (admin groups)", dn, a, f"member of {g}", sev="info")
        for dn, a in self.search(BASE_DN, "(&(objectClass=group)(!(member=*))(!(isCriticalSystemObject=TRUE)))", SUBTREE, ["name", "description"]):
            add("Empty groups", dn, a, _flat(a).get("description") or "no members", kind="group", sev="info")
        for dn, a in self.search(BASE_DN, f"(&(objectClass=computer){EN}(lastLogonTimestamp<={ft(60)}))", SUBTREE, ["name", "lastLogonTimestamp", "operatingSystem", "userAccountControl"]):
            add("Computers not seen for 60+ days", dn, a, f"{_flat(a).get('operatingSystem') or ''} · last seen {str(_flat(a).get('lastLogonTimestamp'))[:10]}", kind="computer")
        cats = {}
        for r in rows:
            cats[r["category"]] = cats.get(r["category"], 0) + 1
        return {"rows": rows, "counts": cats, "generated": int(now)}

    for f in (ou_overview, ou_protect, ou_delete_tree, user_options, user_copy, user_rename_logon, group_scope, group_manager, group_copy_members, ad_reports):
        setattr(Directory, f.__name__, f)
    gets = {"ous": lambda D, q: D.ou_overview(), "reports": lambda D, q: D.ad_reports()}
    posts = {"ou/protect": "ou_protect", "ou/delete_tree": "ou_delete_tree", "user/options": "user_options", "user/copy": "user_copy",
             "user/rename_logon": "user_rename_logon", "group/scope": "group_scope", "group/manager": "group_manager", "group/copy_members": "group_copy_members"}
    return gets, posts
