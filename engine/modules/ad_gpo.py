# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Group Policy management for the AD console (Samba AD).

Everything runs as the unlocked admin: LDAP for the policy objects (groupPolicyContainer, gPLink, gPOptions,
domain password policy) and SMB to \\\\dc\\sysvol for the policy files (GPT.INI, Registry.pol, preferences).
So the DC enforces who may do what. Registry.pol is parsed/written here (no Windows tools needed), and every
settings change bumps the GPO version in both places so clients pick it up on their next refresh (~90 min, or
gpupdate /force).
"""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import os, re, struct, subprocess, tempfile, uuid
import xml.etree.ElementTree as ET
from ldap3 import BASE, LEVEL, SUBTREE, MODIFY_REPLACE

DC_IP = _NS.get("directory", "LDAP_HOST")
REALM_DNS = _NS.get("directory", "REALM")
NETBIOS = "CORP"
DEFAULT_GPOS = {"{31B2F340-016D-11D2-945F-00C04FB984F9}": "Default Domain Policy",
                "{6AC1786C-016F-11D2-945F-00C04FB984F9}": "Default Domain Controllers Policy"}
REG_CSE = {"machine": "[{35378EAC-683F-11D2-A89A-00C04FBBCFA2}{D02B1F72-3407-48AE-BA88-E8213C6761F1}]",
           "user": "[{35378EAC-683F-11D2-A89A-00C04FBBCFA2}{D02B1F73-3407-48AE-BA88-E8213C6761F1}]"}
CSE_NAMES = {"35378EAC-683F-11D2-A89A-00C04FBBCFA2": "Administrative templates (registry)",
             "827D319E-6EAC-11D2-A4EA-00C04F79F83A": "Security settings",
             "17D89FEC-5C44-4972-B12D-241CAEF74509": "Preferences: local users & groups",
             "B087BE9D-ED37-454F-AF9C-04291E351182": "Preferences: registry",
             "5794DAFD-BE60-433F-88A2-1A31939AC01F": "Preferences: drive maps",
             "7150F9BF-48AD-4DA4-A49C-29EF4A8369BA": "Preferences: files",
             "6232C319-91AC-4931-9385-E70C2B099F0E": "Preferences: folders",
             "BC75B1ED-5833-4858-9BB8-CBF0B166DF9D": "Preferences: printers",
             "AADCED64-746C-4633-A97C-D61349046527": "Preferences: scheduled tasks",
             "91FBB303-0CD5-4055-BF42-E512A681B325": "Preferences: services",
             "C6DC5466-785A-11D2-84D0-00C04FB169F7": "Software installation",
             "42B5FAAE-6536-11D2-AE5A-0000F87571E3": "Scripts",
             "3060E8D0-7020-11D2-842D-00C04FA372D4": "Remote installation",
             "B1BE8D72-6EAC-11D2-A4EA-00C04F79F83A": "EFS recovery",
             "E437BC1C-AA7D-11D2-A382-00C04F991E27": "IP security",
             "F3CCC681-B74C-4060-9F26-CD84525DCA2A": "Audit policy",
             "0ACDD40C-75AC-47AB-BAA0-BF6DE7E7FE63": "Wireless",
             "C631DF4C-088F-4156-B058-4375F0853CD8": "Windows Defender / firewall"}
T = {1: "REG_SZ", 2: "REG_EXPAND_SZ", 3: "REG_BINARY", 4: "REG_DWORD", 7: "REG_MULTI_SZ", 11: "REG_QWORD"}
TN = {v: k for k, v in T.items()}
GUID_RE = re.compile(r"^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$")

# ready-made settings (Administrative-template registry values) so nobody has to know registry paths
P_SYS = r"Software\Microsoft\Windows\CurrentVersion\Policies\System"
P_EXP = r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer"
TS = r"Software\Policies\Microsoft\Windows NT\Terminal Services"
APPLY_GPO = "edacfd8f-ffb3-11d1-b41d-00a0c968f939"         # "Apply Group Policy" extended right
WELL_KNOWN = {"S-1-5-11": "Authenticated Users", "S-1-5-18": "SYSTEM", "S-1-5-9": "Enterprise Domain Controllers", "S-1-1-0": "Everyone", "S-1-3-0": "Creator Owner"}
QUICK = [
    {"id": "usb_block", "title": "Block USB storage", "desc": "Deny read and write to all removable storage", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\RemovableStorageDevices", "Deny_All", "REG_DWORD", 1)]},
    {"id": "autorun_off", "title": "Turn off AutoRun", "desc": "No AutoPlay/AutoRun on any drive (stops USB malware)", "scope": "machine",
     "set": [(P_EXP, "NoDriveTypeAutoRun", "REG_DWORD", 255), (P_EXP, "NoAutorun", "REG_DWORD", 1)]},
    {"id": "inactivity_lock", "title": "Lock the PC when idle", "desc": "Machine inactivity limit (seconds)", "scope": "machine", "param": {"label": "Seconds", "default": "900"},
     "set": [(P_SYS, "InactivityTimeoutSecs", "REG_DWORD", "{p}")]},
    {"id": "screensaver_lock", "title": "Password-protected screen saver", "desc": "Screen saver with lock after N seconds (per user)", "scope": "user", "param": {"label": "Seconds", "default": "600"},
     "set": [(r"Software\Policies\Microsoft\Windows\Control Panel\Desktop", "ScreenSaveActive", "REG_SZ", "1"),
             (r"Software\Policies\Microsoft\Windows\Control Panel\Desktop", "ScreenSaverIsSecure", "REG_SZ", "1"),
             (r"Software\Policies\Microsoft\Windows\Control Panel\Desktop", "ScreenSaveTimeOut", "REG_SZ", "{p}")]},
    {"id": "hide_last_user", "title": "Don't show last signed-in user", "desc": "Sign-in screen asks for the username", "scope": "machine",
     "set": [(P_SYS, "DontDisplayLastUserName", "REG_DWORD", 1)]},
    {"id": "logon_banner", "title": "Sign-in notice", "desc": "Message shown before anyone signs in", "scope": "machine", "param": {"label": "Message", "default": "This computer belongs to your organisation. Authorised use only."},
     "set": [(P_SYS, "legalnoticecaption", "REG_SZ", "your organisation"), (P_SYS, "legalnoticetext", "REG_SZ", "{p}")]},
    {"id": "no_msa", "title": "Block Microsoft accounts", "desc": "Users can't add or sign in with personal Microsoft accounts", "scope": "machine",
     "set": [(P_SYS, "NoConnectedUser", "REG_DWORD", 3)]},
    {"id": "firewall_on", "title": "Windows Firewall always on", "desc": "Domain, private and public profiles enabled", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\WindowsFirewall\DomainProfile", "EnableFirewall", "REG_DWORD", 1),
             (r"Software\Policies\Microsoft\WindowsFirewall\StandardProfile", "EnableFirewall", "REG_DWORD", 1),
             (r"Software\Policies\Microsoft\WindowsFirewall\PublicProfile", "EnableFirewall", "REG_DWORD", 1)]},
    {"id": "defender_rt", "title": "Defender real-time protection on", "desc": "Users can't switch real-time protection off", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableRealtimeMonitoring", "REG_DWORD", 0)]},
    {"id": "wu_auto", "title": "Automatic Windows Updates", "desc": "Download and install automatically (scheduled install)", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\WindowsUpdate\AU", "NoAutoUpdate", "REG_DWORD", 0),
             (r"Software\Policies\Microsoft\Windows\WindowsUpdate\AU", "AUOptions", "REG_DWORD", 4)]},
    {"id": "rdp_nla", "title": "Remote Desktop requires NLA", "desc": "Network Level Authentication for RDP connections", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows NT\Terminal Services", "UserAuthentication", "REG_DWORD", 1)]},
    {"id": "no_consumer", "title": "No consumer apps/ads", "desc": "Turn off Windows consumer features and suggestions", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\CloudContent", "DisableWindowsConsumerFeatures", "REG_DWORD", 1)]},
    {"id": "no_cpl", "title": "Block Control Panel & Settings", "desc": "Users can't open Control Panel or the Settings app", "scope": "user",
     "set": [(P_EXP, "NoControlPanel", "REG_DWORD", 1)]},
    {"id": "no_cmd", "title": "Block Command Prompt", "desc": "Command Prompt disabled (batch scripts still run)", "scope": "user",
     "set": [(r"Software\Policies\Microsoft\Windows\System", "DisableCMD", "REG_DWORD", 2)]},
    {"id": "no_regedit", "title": "Block Registry Editor", "desc": "Users can't run regedit", "scope": "user",
     "set": [(P_SYS, "DisableRegistryTools", "REG_DWORD", 1)]},
    {"id": "wallpaper", "title": "Company wallpaper", "desc": "Fixed desktop wallpaper (UNC path to an image all users can read)", "scope": "user", "param": {"label": "Image path", "default": r"\\corp.example.com\NETLOGON\wallpaper.jpg"},
     "set": [(P_SYS, "Wallpaper", "REG_SZ", "{p}"), (P_SYS, "WallpaperStyle", "REG_SZ", "4")]},
    # ---- added Nov 2026
    {"id": "rdp_idle", "title": "End idle Remote Desktop sessions", "desc": "Disconnect RDP sessions idle longer than N minutes", "scope": "machine", "param": {"label": "Minutes", "default": "60"},
     "set": [(TS, "MaxIdleTime", "REG_DWORD", "{p}*60000")]},
    {"id": "rdp_disc_logoff", "title": "Sign out disconnected RDP sessions", "desc": "End disconnected Remote Desktop sessions after N minutes (frees ERP licences & memory)", "scope": "machine", "param": {"label": "Minutes", "default": "120"},
     "set": [(TS, "MaxDisconnectionTime", "REG_DWORD", "{p}*60000")]},
    {"id": "rdp_no_drives", "title": "Block drive redirection over RDP", "desc": "Users can't copy files to/from their own PC through Remote Desktop", "scope": "machine",
     "set": [(TS, "fDisableCdm", "REG_DWORD", 1)]},
    {"id": "rdp_no_clipboard", "title": "Block clipboard over RDP", "desc": "No copy/paste between the remote session and the user's PC", "scope": "machine",
     "set": [(TS, "fDisableClip", "REG_DWORD", 1)]},
    {"id": "remote_assist_off", "title": "Turn off Remote Assistance", "desc": "Users can't invite someone to take over their screen", "scope": "machine",
     "set": [(TS, "fAllowToGetHelp", "REG_DWORD", 0)]},
    {"id": "llmnr_off", "title": "Turn off LLMNR", "desc": "Stops a common password-sniffing trick on the LAN (multicast name resolution)", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows NT\DNSClient", "EnableMulticast", "REG_DWORD", 0)]},
    {"id": "ps_logging", "title": "Log PowerShell commands", "desc": "PowerShell script-block logging into the event log (security investigations)", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\PowerShell\ScriptBlockLogging", "EnableScriptBlockLogging", "REG_DWORD", 1)]},
    {"id": "cmdline_audit", "title": "Record command lines of new processes", "desc": "Process-creation events include the full command line", "scope": "machine",
     "set": [(P_SYS + r"\Audit", "ProcessCreationIncludeCmdLine_Enabled", "REG_DWORD", 1)]},
    {"id": "defender_pua", "title": "Block potentially unwanted apps", "desc": "Defender blocks adware, bundleware and crypto miners", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows Defender", "PUAProtection", "REG_DWORD", 1)]},
    {"id": "smartscreen", "title": "SmartScreen: warn & block", "desc": "Windows SmartScreen checks downloaded apps and blocks bad ones", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\System", "EnableSmartScreen", "REG_DWORD", 1), (r"Software\Policies\Microsoft\Windows\System", "ShellSmartScreenLevel", "REG_SZ", "Block")]},
    {"id": "no_store", "title": "Block the Microsoft Store", "desc": "Users can't install apps from the Store", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\WindowsStore", "RemoveWindowsStore", "REG_DWORD", 1)]},
    {"id": "wu_no_reboot", "title": "No automatic restart while someone is signed in", "desc": "Windows Update waits for users to sign out before restarting", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\WindowsUpdate\AU", "NoAutoRebootWithLoggedOnUsers", "REG_DWORD", 1)]},
    {"id": "wu_defer", "title": "Delay monthly updates", "desc": "Hold quality (monthly) updates for N days so problems surface elsewhere first", "scope": "machine", "param": {"label": "Days (0-30)", "default": "7"},
     "set": [(r"Software\Policies\Microsoft\Windows\WindowsUpdate", "DeferQualityUpdates", "REG_DWORD", 1), (r"Software\Policies\Microsoft\Windows\WindowsUpdate", "DeferQualityUpdatesPeriodInDays", "REG_DWORD", "{p}")]},
    {"id": "edge_home", "title": "Edge home page", "desc": "Microsoft Edge opens this page and shows the Home button", "scope": "user", "param": {"label": "Address", "default": "https://home.example.com/"},
     "set": [(r"Software\Policies\Microsoft\Edge", "HomepageLocation", "REG_SZ", "{p}"), (r"Software\Policies\Microsoft\Edge", "HomepageIsNewTabPage", "REG_DWORD", 0),
             (r"Software\Policies\Microsoft\Edge", "ShowHomeButton", "REG_DWORD", 1), (r"Software\Policies\Microsoft\Edge", "RestoreOnStartup", "REG_DWORD", 4),
             (r"Software\Policies\Microsoft\Edge\RestoreOnStartupURLs", "1", "REG_SZ", "{p}")]},
    {"id": "cd_block", "title": "Block CD/DVD drives", "desc": "Deny read and write to optical drives", "scope": "machine",
     "set": [(r"Software\Policies\Microsoft\Windows\RemovableStorageDevices\{53f56308-b6bf-11d0-94f2-00a0c91efb8b}", "Deny_Read", "REG_DWORD", 1),
             (r"Software\Policies\Microsoft\Windows\RemovableStorageDevices\{53f56308-b6bf-11d0-94f2-00a0c91efb8b}", "Deny_Write", "REG_DWORD", 1)]},
]


class GPOError(Exception):
    pass


# --------------------------------------------------------------------------- Registry.pol
def pol_parse(b):
    if not b:
        return []
    if b[:8] != b"PReg\x01\x00\x00\x00":
        raise GPOError("Registry.pol has an unknown format.")
    out, p = [], 8
    def wstr(raw):
        return raw.decode("utf-16-le").rstrip("\x00")
    while p < len(b):
        if b[p:p + 2] != "[".encode("utf-16-le"):
            break
        p += 2
        def until_semi():
            nonlocal p
            q = p
            while b[q:q + 2] != ";".encode("utf-16-le"):
                q += 2
            v = b[p:q]; p = q + 2
            return v
        key = wstr(until_semi()); name = wstr(until_semi())
        typ = struct.unpack_from("<I", b, p)[0]; p += 4 + 2
        size = struct.unpack_from("<I", b, p)[0]; p += 4 + 2
        data = b[p:p + size]; p += size + 2      # + "]"
        out.append({"key": key, "name": name, "type": T.get(typ, f"REG_TYPE_{typ}"), "data": _decode(typ, data), "_raw": (typ, data)})
    return out


def _decode(typ, d):
    if typ in (1, 2):
        return d.decode("utf-16-le").rstrip("\x00")
    if typ == 7:
        return [x for x in d.decode("utf-16-le").split("\x00") if x]
    if typ == 4 and len(d) >= 4:
        return struct.unpack("<I", d[:4])[0]
    if typ == 11 and len(d) >= 8:
        return struct.unpack("<Q", d[:8])[0]
    return d.hex()


def _encode(tname, v):
    t = TN.get(tname)
    if t in (1, 2):
        return t, (str(v) + "\x00").encode("utf-16-le")
    if t == 7:
        items = v if isinstance(v, list) else [x for x in str(v).split("\n") if x]
        return t, ("\x00".join(items) + "\x00\x00").encode("utf-16-le")
    if t == 4:
        return t, struct.pack("<I", int(v) & 0xFFFFFFFF)
    if t == 11:
        return t, struct.pack("<Q", int(v))
    if t == 3:
        return t, bytes.fromhex(str(v).replace(" ", ""))
    raise GPOError("Unsupported value type.")


def pol_build(entries):
    w = lambda s: (s + "\x00").encode("utf-16-le")
    sep = ";".encode("utf-16-le")
    out = b"PReg\x01\x00\x00\x00"
    for e in entries:
        t, d = e["_raw"] if e.get("_raw") else _encode(e["type"], e["data"])     # untouched entries are written back byte-for-byte
        out += "[".encode("utf-16-le") + w(e["key"]) + sep + w(e["name"]) + sep + struct.pack("<I", t) + sep + struct.pack("<I", len(d)) + sep + d + "]".encode("utf-16-le")
    return out


# --------------------------------------------------------------------------- SYSVOL over SMB (smbclient, as the admin)
class Sysvol:
    def __init__(self, user, password):
        fd, self.auth = tempfile.mkstemp(prefix="ga-smb-", dir="/run" if os.access("/run", os.W_OK) else None)
        with os.fdopen(fd, "w") as f:
            f.write(f"username = {user}\npassword = {password}\ndomain = {NETBIOS}\n")
        os.chmod(self.auth, 0o600)

    def close(self):
        try:
            os.remove(self.auth)
        except OSError:
            pass

    def _run(self, cmds, cwd=None):
        args = ["smbclient", f"//{DC_IP}/sysvol", "-A", self.auth, "-m", "SMB3", "-c", cmds]
        if cwd:
            args += ["-D", cwd]
        r = subprocess.run(args, capture_output=True, text=True, timeout=40)
        err = (r.stdout + r.stderr)
        if r.returncode != 0 or "NT_STATUS_ACCESS_DENIED" in err:
            m = re.search(r"NT_STATUS_[A-Z_]+", err)
            raise GPOError("SYSVOL: " + (m.group(0) if m else err.strip()[-160:]))
        return r.stdout

    @staticmethod
    def path(guid, *parts):
        return "/".join([REALM_DNS, "Policies", guid] + list(parts))

    def read(self, guid, *parts):
        with tempfile.NamedTemporaryFile(delete=True) as t:
            try:
                self._run(f'get "{parts[-1]}" "{t.name}"', self.path(guid, *parts[:-1]))
            except GPOError as e:
                if "OBJECT_NAME_NOT_FOUND" in str(e) or "OBJECT_PATH_NOT_FOUND" in str(e) or "NO_SUCH_FILE" in str(e):
                    return None
                raise
            return open(t.name, "rb").read()

    def write(self, guid, data, *parts):
        with tempfile.NamedTemporaryFile(delete=False) as t:
            t.write(data); name = t.name
        try:
            cd = self.path(guid)
            for i in range(len(parts) - 1):          # create missing folders (an existing one just errors)
                try:
                    self._run(f'mkdir "{"/".join(parts[:i + 1])}"', cd)
                except GPOError:
                    pass
            self._run(f'put "{name}" "{"/".join(parts)}"', cd)
        finally:
            os.remove(name)

    def files(self, guid):
        out = self._run("recurse ON; ls", self.path(guid))
        files, cur = [], ""
        for line in out.splitlines():
            if line.startswith("\\"):
                cur = line.split(guid, 1)[-1].strip("\\").replace("\\", "/")
                continue
            m = re.match(r"^  (.+?)\s+([A-Z]*)\s+(\d+)\s+\w{3} \w{3}\s+\d+ [\d:]+ \d{4}$", line)
            if m and m.group(1) not in (".", "..") and "D" not in m.group(2):
                files.append({"path": (cur + "/" if cur else "") + m.group(1), "size": int(m.group(3))})
        return files

    def mkgpt(self, guid, name):
        self._run(f'mkdir "{guid}"', f"{REALM_DNS}/Policies")
        self._run('mkdir "Machine"; mkdir "User"', self.path(guid))
        self.write(guid, f"[General]\r\nVersion=0\r\ndisplayName={name}\r\n".encode(), "GPT.INI")

    def rmgpt(self, guid):
        self._run(f'deltree "{guid}"', f"{REALM_DNS}/Policies")


# --------------------------------------------------------------------------- helpers
def _gp_links(raw):
    """gPLink '[LDAP://cn={GUID},cn=policies,...;opts]...' -> [(guid, opts)] in stored order (last = highest precedence)."""
    out = []
    for dn, opts in re.findall(r"\[LDAP://([^;\]]+);(\d+)\]", raw or "", re.I):
        m = re.search(r"\{[0-9A-Fa-f-]{36}\}", dn)
        if m:
            out.append((m.group(0).upper(), int(opts)))
    return out


def _gp_build(links, base_dn):
    return "".join(f"[LDAP://cn={g},cn=policies,cn=system,{base_dn};{o}]" for g, o in links)


def _ver(v):
    v = int(v or 0)
    return {"user": v >> 16, "computer": v & 0xFFFF}


def _flat1(a, k):
    v = a.get(k)
    return v[0] if isinstance(v, list) and v else (None if isinstance(v, list) else v)


def install(Directory, ADError, BASE_DN, escape_filter_chars):
    POL_BASE = "CN=Policies,CN=System," + BASE_DN

    def _sv(self):
        if not getattr(self, "_sysvol", None):
            self._sysvol = Sysvol(self.actor, self._pw)
        return self._sysvol

    def _guid(g):
        g = (g or "").strip().upper()
        if not GUID_RE.match(g):
            raise ADError("Unknown policy.")
        return g

    def _gpo_attrs(self, guid):
        r = self.search(f"CN={guid},{POL_BASE}", "(objectClass=groupPolicyContainer)", BASE,
                        ["displayName", "flags", "versionNumber", "gPCMachineExtensionNames", "gPCUserExtensionNames", "whenChanged", "whenCreated"])
        if not r:
            raise ADError("That policy no longer exists.", 404)
        return r[0][1]

    def _all_links(self):
        """{guid: [{dn, name, enabled, enforced, order}]} for the domain root and every OU."""
        res = self.search(BASE_DN, "(gPLink=*)", SUBTREE, ["gPLink", "name"])
        out = {}
        for dn, a in res:
            links = _gp_links(_flat1(a, "gPLink"))
            n = len(links)
            for i, (g, o) in enumerate(links):
                out.setdefault(g, []).append({"dn": dn, "name": _flat1(a, "name") or dn, "enabled": not (o & 1), "enforced": bool(o & 2), "order": n - i})
        return out

    def _cse(a, k):
        raw = _flat1(a, k) or ""
        return sorted({CSE_NAMES.get(g.upper(), "Other ({" + g + "})") for g in re.findall(r"\[\{([0-9A-Fa-f-]{36})\}", raw)})

    def gpo_list(self):
        links = _all_links(self)
        rows = []
        for dn, a in self.search(POL_BASE, "(objectClass=groupPolicyContainer)", LEVEL,
                                 ["cn", "displayName", "flags", "versionNumber", "gPCMachineExtensionNames", "gPCUserExtensionNames", "whenChanged"]):
            g = (_flat1(a, "cn") or "").upper()
            fl = int(_flat1(a, "flags") or 0)
            rows.append({"guid": g, "name": _flat1(a, "displayName") or g, "user_on": not (fl & 1), "computer_on": not (fl & 2),
                         "version": _ver(_flat1(a, "versionNumber")), "changed": str(_flat1(a, "whenChanged") or "")[:19],
                         "machine": _cse(a, "gPCMachineExtensionNames"), "user": _cse(a, "gPCUserExtensionNames"),
                         "links": sorted(links.get(g, []), key=lambda x: x["dn"].count(",")), "default": g in DEFAULT_GPOS})
        rows.sort(key=lambda r: (not r["default"], r["name"].lower()))
        return {"gpos": rows, "quick": [{k: q[k] for k in ("id", "title", "desc", "scope") if k in q} | ({"param": q["param"]} if "param" in q else {}) | {"keys": [[k, n] for k, n, _t, _v in q["set"]]} for q in QUICK]}

    def gpo_detail(self, q):
        g = _guid(q.get("guid"))
        a = _gpo_attrs(self, g)
        sv = _sv(self)
        settings, prefs, other = {"machine": [], "user": []}, [], []
        try:
            files = sv.files(g)
        except GPOError as e:
            files, other = [], [f"Couldn't read the policy files: {e}"]
        for f in files:
            p = f["path"]; pl = p.lower()
            if pl.endswith("registry.pol"):
                scope = "machine" if pl.startswith("machine") else "user"
                try:
                    settings[scope] = [{k: v for k, v in e.items() if k != "_raw"} for e in pol_parse(sv.read(g, *p.split("/")))]
                except GPOError as e:
                    other.append(f"{p}: {e}")
            elif "/preferences/" in pl and pl.endswith(".xml"):
                try:
                    root = ET.fromstring(sv.read(g, *p.split("/")))
                    for el in root:
                        props = el.find("Properties")
                        pa = props.attrib if props is not None else {}
                        detail = ", ".join(f"{k}={v}" for k, v in pa.items() if v and k in ("action", "groupName", "key", "name", "value", "path", "letter", "targetPath", "fromPath", "userName", "newName", "description"))
                        members = [m.attrib.get("name") for m in (props.iter("Member") if props is not None else [])]
                        prefs.append({"scope": "machine" if pl.startswith("machine") else "user", "kind": p.split("/")[-2], "name": el.attrib.get("name", ""),
                                      "detail": detail + (f" · members: {', '.join(x for x in members if x)}" if members else "")})
                except Exception as e:
                    other.append(f"{p}: couldn't read ({type(e).__name__})")
            elif pl.endswith(("gpttmpl.inf", "scripts.ini", "psscripts.ini", "audit.csv")):
                raw = sv.read(g, *p.split("/")) or b""
                txt = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", "replace")
                other.append(f"{p}:\n" + txt.strip()[:3000])
        fl = int(_flat1(a, "flags") or 0)
        return {"guid": g, "name": _flat1(a, "displayName"), "user_on": not (fl & 1), "computer_on": not (fl & 2),
                "version": _ver(_flat1(a, "versionNumber")), "created": str(_flat1(a, "whenCreated") or "")[:19], "changed": str(_flat1(a, "whenChanged") or "")[:19],
                "links": sorted(_all_links(self).get(g, []), key=lambda x: x["dn"].count(",")), "default": g in DEFAULT_GPOS,
                "machine": _cse(a, "gPCMachineExtensionNames"), "user": _cse(a, "gPCUserExtensionNames"),
                "settings": settings, "prefs": prefs, "other": other, "files": files}

    def _bump(self, guid, scope):
        a = _gpo_attrs(self, guid)
        v = int(_flat1(a, "versionNumber") or 0) + (1 if scope == "machine" else 0x10000)
        sv = _sv(self)
        raw = (sv.read(guid, "GPT.INI") or b"[General]\r\n").decode("utf-8", "replace")
        raw = re.sub(r"(?im)^Version=\d+", f"Version={v}", raw) if re.search(r"(?im)^Version=", raw) else raw.replace("[General]", f"[General]\r\nVersion={v}", 1)
        sv.write(guid, raw.encode(), "GPT.INI")
        if not self.c.modify(f"CN={guid},{POL_BASE}", {"versionNumber": [(MODIFY_REPLACE, [str(v)])]}):
            _err(self, "Update policy version")
        return v

    def _err(self, what):
        r = self.c.result or {}
        raise ADError(f"{what}: " + ({"insufficientAccessRights": "Your account doesn't have permission to do that."}.get(r.get("description")) or r.get("description", "error")))

    def _need_cse(self, guid, scope):
        attr = "gPCMachineExtensionNames" if scope == "machine" else "gPCUserExtensionNames"
        a = _gpo_attrs(self, guid)
        cur = _flat1(a, attr) or ""
        if REG_CSE[scope].upper() in cur.upper():
            return
        parts = re.findall(r"\[[^\]]+\]", cur.strip()) + [REG_CSE[scope]]
        parts.sort(key=lambda s: s.upper())
        if not self.c.modify(f"CN={guid},{POL_BASE}", {attr: [(MODIFY_REPLACE, ["".join(parts)])]}):
            _err(self, "Register settings type")

    def _pol_path(scope):
        return ("Machine" if scope == "machine" else "User", "Registry.pol")

    def _save_settings(self, guid, scope, entries):
        sv = _sv(self)
        sv.write(guid, pol_build(entries), *_pol_path(scope))
        _need_cse(self, guid, scope)
        return _bump(self, guid, scope)

    def _load_settings(self, guid, scope):
        return pol_parse(_sv(self).read(guid, *_pol_path(scope)) or b"")

    def _clean_key(k):
        k = (k or "").strip().strip("\\")
        k = re.sub(r"^(HKLM|HKCU|HKEY_LOCAL_MACHINE|HKEY_CURRENT_USER)\\", "", k, flags=re.I)
        if not k or len(k) > 255 or not re.match(r"^[\w .\\{}()&+-]+$", k):
            raise ADError("Enter a registry key like Software\\Policies\\Vendor\\Product.")
        return k

    def gpo_setting_set(self, d):
        g = _guid(d.get("guid")); scope = "user" if d.get("scope") == "user" else "machine"
        if d.get("quick"):
            q = next((x for x in QUICK if x["id"] == d["quick"]), None)
            if not q:
                raise ADError("Unknown setting.")
            scope = q["scope"]
            p = str(d.get("param") or q.get("param", {}).get("default", ""))[:500]
            def fill(v):
                if v == "{p}":
                    return p
                if isinstance(v, str) and v.startswith("{p}*"):
                    if not p.isdigit():
                        raise ADError("That setting needs a whole number.")
                    return str(int(p) * int(v[4:]))
                return v
            new = [(k, n, t, fill(v)) for k, n, t, v in q["set"]]
            if any(t == "REG_DWORD" and not str(v).isdigit() for _, _, t, v in new):
                raise ADError("That setting needs a whole number.")
        else:
            t = d.get("type") or "REG_DWORD"
            if t not in TN:
                raise ADError("Unsupported value type.")
            name = (d.get("name") or "").strip()
            if not name or len(name) > 255 or ";" in name or "]" in name:
                raise ADError("Enter a value name.")
            new = [(_clean_key(d.get("key")), name, t, d.get("data", ""))]
            try:
                _encode(t, new[0][3])
            except Exception:
                raise ADError("The value doesn't match its type.")
        ents = _load_settings(self, g, scope)
        for k, n, t, v in new:
            ents = [e for e in ents if not (e["key"].lower() == k.lower() and e["name"].lower() == n.lower())]
            ents.append({"key": k, "name": n, "type": t, "data": int(v) if t in ("REG_DWORD", "REG_QWORD") else v})
        ver = _save_settings(self, g, scope, ents)
        self.log("gpo.setting", g, scope=scope, setting=d.get("quick") or f"{new[0][0]}\\{new[0][1]}")
        return {"ok": True, "version": ver}

    def gpo_setting_del(self, d):
        g = _guid(d.get("guid")); scope = "user" if d.get("scope") == "user" else "machine"
        k, n = d.get("key", ""), d.get("name", "")
        ents = _load_settings(self, g, scope)
        left = [e for e in ents if not (e["key"].lower() == k.lower() and e["name"].lower() == n.lower())]
        if len(left) == len(ents):
            raise ADError("That setting is no longer in the policy.")
        ver = _save_settings(self, g, scope, left)
        self.log("gpo.setting_removed", g, scope=scope, setting=f"{k}\\{n}")
        return {"ok": True, "version": ver}

    def gpo_create(self, d):
        name = (d.get("name") or "").strip()
        if not name or len(name) > 120 or re.search(r'[<>"/\\|?*]', name):
            raise ADError("Enter a policy name (no < > \" / \\ | ? *).")
        if self.search(POL_BASE, f"(displayName={escape_filter_chars(name)})", LEVEL, ["cn"]):
            raise ADError("A policy with that name already exists.")
        g = "{" + str(uuid.uuid4()).upper() + "}"
        dn = f"CN={g},{POL_BASE}"
        sv = _sv(self)
        sv.mkgpt(g, name)
        ok = self.c.add(dn, ["top", "container", "groupPolicyContainer"], {
            "displayName": name, "flags": "0", "versionNumber": "0", "gPCFunctionalityVersion": "2",
            "gPCFileSysPath": f"\\\\{REALM_DNS}\\SysVol\\{REALM_DNS}\\Policies\\{g}"})
        if not ok:
            try:
                sv.rmgpt(g)
            except GPOError:
                pass
            _err(self, "Create policy")
        for sub in ("User", "Machine"):
            self.c.add(f"CN={sub},{dn}", ["top", "container"])
        self.log("gpo.create", g, name=name)
        if d.get("link"):
            gpo_link(self, {"guid": g, "dn": d["link"]})
        return {"ok": True, "guid": g}

    def gpo_delete(self, d):
        g = _guid(d.get("guid"))
        if g in DEFAULT_GPOS:
            raise ADError("The default policies can't be deleted.")
        a = _gpo_attrs(self, g)
        name = _flat1(a, "displayName") or g
        if (d.get("confirm") or "").strip() != name:
            raise ADError("Type the policy name exactly to confirm.")
        for l in _all_links(self).get(g, []):
            gpo_unlink(self, {"guid": g, "dn": l["dn"]}, log=False)
        for sub in ("User", "Machine"):
            for cdn, _ in sorted(self.search(f"CN={sub},CN={g},{POL_BASE}", "(objectClass=*)", SUBTREE, ["cn"]), key=lambda x: -x[0].count(",")):
                self.c.delete(cdn)
        if not self.c.delete(f"CN={g},{POL_BASE}"):
            _err(self, "Delete policy")
        try:
            _sv(self).rmgpt(g)
        except GPOError as e:
            self.log("gpo.delete", g, name=name, note="SYSVOL folder left: " + str(e)[:80])
            return {"ok": True, "note": "Deleted. The policy folder in SYSVOL could not be removed; run samba-tool gpo del or remove it on the DC."}
        self.log("gpo.delete", g, name=name)
        return {"ok": True}

    def gpo_rename(self, d):
        g = _guid(d.get("guid")); name = (d.get("name") or "").strip()
        if not name or len(name) > 120:
            raise ADError("Enter a policy name.")
        if not self.c.modify(f"CN={g},{POL_BASE}", {"displayName": [(MODIFY_REPLACE, [name])]}):
            _err(self, "Rename policy")
        self.log("gpo.rename", g, name=name)
        return {"ok": True}

    def gpo_status(self, d):
        g = _guid(d.get("guid"))
        fl = (0 if d.get("user_on", True) else 1) | (0 if d.get("computer_on", True) else 2)
        if not self.c.modify(f"CN={g},{POL_BASE}", {"flags": [(MODIFY_REPLACE, [str(fl)])]}):
            _err(self, "Change policy status")
        self.log("gpo.status", g, user=bool(d.get("user_on", True)), computer=bool(d.get("computer_on", True)))
        return {"ok": True}

    def _container(self, dn):
        if not dn or not (dn.lower() == BASE_DN.lower() or dn.lower().endswith("," + BASE_DN.lower())):
            raise ADError("Pick an OU or the domain.")
        r = self.search(dn, "(|(objectClass=organizationalUnit)(objectClass=domainDNS))", BASE, ["gPLink", "gPOptions", "name"])
        if not r:
            raise ADError("Group Policy can be linked to OUs and the domain only.")
        return r[0][1]

    def _set_links(self, dn, links, what):
        v = _gp_build(links, BASE_DN)
        if not self.c.modify(dn, {"gPLink": [(MODIFY_REPLACE, [v] if v else [])]}):
            _err(self, what)

    def gpo_link(self, d):
        g = _guid(d.get("guid")); dn = d.get("dn", "")
        _gpo_attrs(self, g)
        links = _gp_links(_flat1(_container(self, dn), "gPLink"))
        if any(x == g for x, _ in links):
            raise ADError("Already linked there.")
        links.insert(0, (g, 0))        # like GPMC: a new link gets the lowest precedence (highest link order)
        _set_links(self, dn, links, "Link policy")
        self.log("gpo.link", dn, gpo=g)
        return {"ok": True}

    def gpo_unlink(self, d, log=True):
        g = _guid(d.get("guid")); dn = d.get("dn", "")
        links = [x for x in _gp_links(_flat1(_container(self, dn), "gPLink")) if x[0] != g]
        _set_links(self, dn, links, "Unlink policy")
        if log:
            self.log("gpo.unlink", dn, gpo=g)
        return {"ok": True}

    def gpo_linkopts(self, d):
        g = _guid(d.get("guid")); dn = d.get("dn", "")
        links = _gp_links(_flat1(_container(self, dn), "gPLink"))
        idx = next((i for i, (x, _) in enumerate(links) if x == g), None)
        if idx is None:
            raise ADError("That policy isn't linked there.")
        o = links[idx][1]
        if "enabled" in d:
            o = (o & ~1) | (0 if d["enabled"] else 1)
        if "enforced" in d:
            o = (o & ~2) | (2 if d["enforced"] else 0)
        links[idx] = (g, o)
        if d.get("move") in ("up", "down"):     # up = higher precedence = later in the string
            j = idx + (1 if d["move"] == "up" else -1)
            if 0 <= j < len(links):
                links[idx], links[j] = links[j], links[idx]
        _set_links(self, dn, links, "Change link")
        self.log("gpo.link_options", dn, gpo=g, **{k: d[k] for k in ("enabled", "enforced", "move") if k in d})
        return {"ok": True}

    def gpo_block(self, d):
        dn = d.get("dn", "")
        _container(self, dn)
        if not self.c.modify(dn, {"gPOptions": [(MODIFY_REPLACE, ["1" if d.get("block") else "0"])]}):
            _err(self, "Change inheritance")
        self.log("gpo.block_inheritance", dn, block=bool(d.get("block")))
        return {"ok": True}

    def gpo_ou(self, q):
        """Links on a container + the effective policies there, in the order Windows applies them (last wins)."""
        dn = q.get("dn", "")
        a = _container(self, dn)
        names = {(_flat1(x, "cn") or "").upper(): (_flat1(x, "displayName"), int(_flat1(x, "flags") or 0))
                 for _, x in self.search(POL_BASE, "(objectClass=groupPolicyContainer)", LEVEL, ["cn", "displayName", "flags"])}
        chain, cur = [], dn
        while True:
            chain.append(cur)
            if cur.lower() == BASE_DN.lower():
                break
            cur = cur.split(",", 1)[1]
            if not (cur.lower() == BASE_DN.lower() or cur.lower().startswith("ou=")):
                break
        chain.reverse()                     # domain first
        normal, enforced, blocked_at = [], [], None
        for i, c in enumerate(chain):
            ca = _container(self, c)
            if int(_flat1(ca, "gPOptions") or 0) & 1 and i > 0:
                blocked_at = c; normal = []         # block inheritance: drop non-enforced from above
            for g, o in _gp_links(_flat1(ca, "gPLink")):
                if o & 1:
                    continue
                row = {"guid": g, "name": (names.get(g) or (g,))[0], "from": c, "from_name": c.split(",")[0].split("=")[1], "enforced": bool(o & 2),
                       "status": "off" if (names.get(g, (0, 0))[1] == 3) else "on"}
                (enforced if o & 2 else normal).append(row)
        effective = normal + enforced          # enforced from higher levels win last
        here = _gp_links(_flat1(a, "gPLink"))
        n = len(here)
        return {"dn": dn, "block": bool(int(_flat1(a, "gPOptions") or 0) & 1),
                "links": [{"guid": g, "name": (names.get(g) or (g,))[0], "enabled": not (o & 1), "enforced": bool(o & 2), "order": n - i} for i, (g, o) in enumerate(here)][::-1],
                "effective": effective[::-1], "blocked_at": blocked_at}

    # ------------------------------------------------------------- domain password & lockout policy (domain object)
    PW = {"minPwdLength": "min_len", "pwdHistoryLength": "history", "lockoutThreshold": "lockout_threshold"}
    def _secs(v):       # AD stores durations as negative 100-ns intervals; ldap3 may hand back a timedelta
        if hasattr(v, "total_seconds"):
            s = abs(v.total_seconds())
        else:
            v = int(v or 0)
            s = 0 if v == -9223372036854775808 else abs(v) / 1e7
        return 0 if s > 1e11 else s     # "never" comes back as a huge value
    def _neg_days(v):
        return round(_secs(v) / 86400, 2)
    def _neg_min(v):
        return round(_secs(v) / 60)

    def gpo_password(self):
        a = self.get(BASE_DN, ["minPwdLength", "pwdHistoryLength", "maxPwdAge", "minPwdAge", "pwdProperties", "lockoutThreshold", "lockoutDuration", "lockOutObservationWindow"])
        return {"min_len": int(a.get("minPwdLength") or 0), "history": int(a.get("pwdHistoryLength") or 0),
                "max_age_days": _neg_days(a.get("maxPwdAge")), "min_age_days": _neg_days(a.get("minPwdAge")),
                "complexity": bool(int(a.get("pwdProperties") or 0) & 1), "lockout_threshold": int(a.get("lockoutThreshold") or 0),
                "lockout_minutes": _neg_min(a.get("lockoutDuration")), "lockout_window_minutes": _neg_min(a.get("lockOutObservationWindow"))}

    def gpo_password_set(self, d):
        cur = gpo_password(self)
        def num(k, lo, hi):
            v = d.get(k, cur[k])
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise ADError(f"{k.replace('_', ' ')} must be a number.")
            if not lo <= v <= hi:
                raise ADError(f"{k.replace('_', ' ')} must be between {lo} and {hi}.")
            return v
        min_len, hist = int(num("min_len", 0, 64)), int(num("history", 0, 24))
        max_age, min_age = num("max_age_days", 0, 999), num("min_age_days", 0, 998)
        thr, dur, win = int(num("lockout_threshold", 0, 999)), int(num("lockout_minutes", 0, 99999)), int(num("lockout_window_minutes", 0, 99999))
        if thr and (not dur or not win or win > dur):
            raise ADError("With account lockout on, set a lockout duration and a reset window no longer than the duration.")
        if max_age and min_age >= max_age:
            raise ADError("Minimum password age must be less than the maximum.")
        props = int(self.get(BASE_DN, ["pwdProperties"]).get("pwdProperties") or 0)
        props = (props | 1) if d.get("complexity", cur["complexity"]) else (props & ~1)
        ch = {"minPwdLength": str(min_len), "pwdHistoryLength": str(hist), "pwdProperties": str(props), "lockoutThreshold": str(thr),
              "maxPwdAge": str(-int(max_age * 864000000000)) if max_age else "-9223372036854775808",
              "minPwdAge": str(-int(min_age * 864000000000)),
              "lockoutDuration": str(-int(dur * 600000000)), "lockOutObservationWindow": str(-int(win * 600000000))}
        if not self.c.modify(BASE_DN, {k: [(MODIFY_REPLACE, [v])] for k, v in ch.items()}):
            _err(self, "Save password policy")
        self.log("gpo.password_policy", BASE_DN, min_len=min_len, history=hist, max_age=max_age, lockout=thr, lockout_minutes=dur)
        return {"ok": True, "policy": gpo_password(self)}

    # ---------------- security filtering: who a policy applies to ("Apply Group Policy" on the policy object)
    def _gpc_sd(self, g):
        import sys as _s
        from ldap3.protocol.microsoft import security_descriptor_control as sdc
        dn = f"CN={g},{POL_BASE}"
        ok = self.c.search(dn, "(objectClass=groupPolicyContainer)", BASE, attributes=["nTSecurityDescriptor"], controls=sdc(sdflags=0x04))
        ent = [e for e in self.c.response if e.get("type") == "searchResEntry"]
        if not ok or not ent:
            raise ADError("Couldn't read the policy's permissions.")
        return dn, ent[0]["raw_attributes"]["nTSecurityDescriptor"][0], _s.modules["ad_sd"], sdc

    def _applies(sd_mod, a):
        if a["flags"] & sd_mod.INHERITED or not a["sid"]:
            return False
        if a["type"] == sd_mod.ALLOW_OBJ and (a["obj"] or "").lower() == APPLY_GPO and a["mask"] & sd_mod.CR:
            return True
        return a["type"] == sd_mod.ALLOW and bool(a["mask"] & sd_mod.CR) and (a["mask"] & 0xF01FF) != 0xF01FF

    def gpo_filter(self, q):
        g = _guid(q.get("guid"))
        _dn, sd, S, _c = _gpc_sd(self, g)
        sids = sorted({a["sid"] for a in S.parse_sd(sd)["aces"] if _applies(S, a)})
        names = self._sid_names([x for x in sids if x not in WELL_KNOWN])
        return {"guid": g, "applies_to": [{"sid": x, "name": WELL_KNOWN.get(x) or names.get(x, {}).get("name", x), "kind": "group" if x in WELL_KNOWN else names.get(x, {}).get("kind", "?")} for x in sids]}

    def gpo_filter_set(self, d):
        g = _guid(d.get("guid"))
        dn, sd, S, sdc = _gpc_sd(self, g)
        P = S.parse_sd(sd)
        bk = S.backup(dn, sd)
        if d.get("add"):
            who = str(d["add"]).strip()
            tdn = who if "=" in who else self.by_sam(who)
            r = self.search(tdn, "(objectClass=*)", BASE, ["objectSid"]) if tdn else []
            if not r:
                raise ADError(f"No user, group or computer called {who}.")
            sid = str(r[0][1]["objectSid"])
            add = [S.build_ace(S.ALLOW, 0x20094, S.CI, None, None, sid), S.build_ace(S.ALLOW_OBJ, S.CR, S.CI, APPLY_GPO, None, sid)]
            have = {a["raw"] for a in P["aces"]}
            new = [a["raw"] for a in P["aces"]] + [x for x in add if x not in have]
            what = f"applies to {who}"
        else:
            sid = str(d.get("remove") or "")
            if not sid.startswith("S-1-"):
                raise ADError("Pick who to remove.")
            new = []
            for a in P["aces"]:
                if a["sid"] == sid and _applies(S, a):
                    if a["type"] == S.ALLOW_OBJ:
                        continue                                          # drop the Apply right…
                    a = dict(a); a["raw"] = S.build_ace(a["type"], a["mask"] & ~S.CR, a["flags"], a["obj"], a["inh"], a["sid"])   # …keep Read (needed since MS16-072)
                new.append(a["raw"])
            what = f"no longer applies to {WELL_KNOWN.get(sid, sid)}"
            if sid == "S-1-5-11":
                have_read = any(a["sid"] == "S-1-5-11" and a["type"] == S.ALLOW and a["mask"] & 0x10 for a in P["aces"])
                if not have_read:
                    new.append(S.build_ace(S.ALLOW, 0x20094, S.CI, None, None, "S-1-5-11"))
        exp = [x for x in new if not (x[1] & S.INHERITED)]
        deny = [x for x in exp if x[0] in (S.DENY, S.DENY_OBJ)]
        allow = [x for x in exp if x[0] not in (S.DENY, S.DENY_OBJ)]
        inh = [x for x in new if x[1] & S.INHERITED]
        if not self.c.modify(dn, {"nTSecurityDescriptor": [(MODIFY_REPLACE, [S.build_dacl_sd(P, deny + allow + inh)])]}, controls=sdc(sdflags=0x04)):
            raise ADError(f"Couldn't change who the policy applies to: {self.c.result.get('message') or self.c.result.get('description')}")
        self.log("gpo.filter", g, change=what, backup=os.path.basename(bk))
        return {"ok": True, **gpo_filter(self, {"guid": g})}

    # ---------------- duplicate a policy (its registry settings + on/off state; links are not copied)
    def gpo_copy(self, d):
        src = _guid(d.get("guid"))
        a = _gpo_attrs(self, src)
        name = (d.get("name") or f"{_flat1(a, 'displayName')} (copy)").strip()[:100]
        new = gpo_create(self, {"name": name})["guid"]
        n = 0
        for scope in ("machine", "user"):
            ents = _load_settings(self, src, scope)
            if ents:
                _save_settings(self, new, scope, ents); n += len(ents)
        fl = int(_flat1(a, "flags") or 0)
        if fl:
            gpo_status(self, {"guid": new, "user_on": not (fl & 1), "computer_on": not (fl & 2)})
        self.log("gpo.copy", new, source=src, settings=n)
        return {"ok": True, "guid": new, "settings": n, "note": "Copied the registry (Administrative Template) settings. Preferences, scripts and security settings are not copied; links are not copied."}

    # ---------------- which policies apply to a user or computer (OU chain + enforcement + blocking + security filtering)
    def gpo_rsop(self, q):
        dn = q.get("dn", "")
        if not dn.lower().endswith(BASE_DN.lower()):
            raise ADError("Pick a user or computer.")
        parent = dn.split(",", 1)[1]
        eff = gpo_ou(self, {"dn": parent}).get("effective") or []
        mine = {str(x[1].get("objectSid")) for x in self.search(BASE_DN, f"(member:1.2.840.113556.1.4.1941:={escape_filter_chars(dn)})", SUBTREE, ["objectSid"])}
        me = self.search(dn, "(objectClass=*)", BASE, ["objectSid", "objectClass"])
        oc = [str(x).lower() for x in (me[0][1].get("objectClass") or [])] if me else []
        mine |= {str(me[0][1].get("objectSid"))} if me else set()
        mine |= {"S-1-5-11", "S-1-1-0"}
        is_comp = "computer" in oc
        out = []
        for e in eff:
            row = {"name": e.get("name"), "from": e.get("from_name"), "enforced": e.get("enforced")}
            try:
                f = {x["sid"] for x in gpo_filter(self, {"guid": e["guid"]})["applies_to"]}
            except ADError:
                f = set()
            if e.get("status") == "off":
                row["result"] = "not applied — policy switched off"
            elif not (f & mine):
                row["result"] = "not applied — security filtering"
            else:
                row["result"] = "applies" + (" (computer part)" if is_comp else " (user part)")
            out.append(row)
        return {"dn": dn, "policies": out}

    for f in (gpo_list, gpo_detail, gpo_setting_set, gpo_setting_del, gpo_create, gpo_delete, gpo_rename, gpo_status,
              gpo_link, gpo_unlink, gpo_linkopts, gpo_block, gpo_ou, gpo_password, gpo_password_set, gpo_filter, gpo_filter_set, gpo_copy, gpo_rsop):
        setattr(Directory, f.__name__, f)
    orig_close = Directory.close

    def close(self):
        if getattr(self, "_sysvol", None):
            self._sysvol.close()
        orig_close(self)
    Directory.close = close
    get_routes = {"gpo/list": lambda D, q: D.gpo_list(), "gpo/detail": lambda D, q: D.gpo_detail(q),
                  "gpo/ou": lambda D, q: D.gpo_ou(q), "gpo/password": lambda D, q: D.gpo_password(),
                  "gpo/filter": lambda D, q: D.gpo_filter(q), "gpo/rsop": lambda D, q: D.gpo_rsop(q)}
    post_routes = {"gpo/create": "gpo_create", "gpo/delete": "gpo_delete", "gpo/rename": "gpo_rename", "gpo/status": "gpo_status",
                   "gpo/link": "gpo_link", "gpo/unlink": "gpo_unlink", "gpo/linkopts": "gpo_linkopts", "gpo/block": "gpo_block",
                   "gpo/setting": "gpo_setting_set", "gpo/setting/remove": "gpo_setting_del", "gpo/password": "gpo_password_set",
                   "gpo/filter": "gpo_filter_set", "gpo/copy": "gpo_copy"}
    return get_routes, post_routes
