#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — build the demo dataset (fictional organisation "Aurora Trading Group").

Input (private, never in the repository): a folder of recorded API responses, used ONLY for their *shape*.
Output: demo/data/api.json — every value regenerated:
  kept     strings that are the product's own wording (found in the product source), short lower-case status words
           (online, open, running …), dates and times
  replaced people, user names, e-mails, phone numbers, IP and MAC addresses, host names, URLs, all free text
  nudged   numbers (±15 %), so no real figure survives
The same real value always becomes the same fake value, so screens stay consistent with each other.
Console data (which needs an unlock on a real server) is generated from the console definitions (frontend specs).

  NEXUS_DEMO_RAW=/private/capture NEXUS_DENYLIST=/private/denylist python3 demo/build/synth.py

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import ipaddress
import json
import os
import random
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RAW = os.environ.get("NEXUS_DEMO_RAW")
DENY = os.environ.get("NEXUS_DENYLIST")
OUT = os.path.join(ROOT, "demo", "data", "api.json")
rnd = random.Random(20261206)

ORG, ORG_SHORT, DOMAIN = "Aurora Trading Group", "Aurora", "aurora-demo.example"

FIRST = ["Amara", "Liam", "Sofia", "Noah", "Priya", "Mateo", "Hana", "Lucas", "Zara", "Ethan", "Leila", "Oliver", "Maya", "Kenji", "Elena", "Omar",
         "Chloe", "Ravi", "Isla", "Diego", "Aisha", "Felix", "Nora", "Samir", "Grace", "Tomas", "Yara", "Daniel", "Mei", "Adrian", "Fatima", "Jonas",
         "Lucia", "Arjun", "Emma", "Karim", "Sara", "Victor", "Ines", "Marcus", "Anya", "Leo", "Rosa", "Hugo", "Lina", "Theo", "Alma", "Ivan",
         "Clara", "Malik", "Julia", "Rohan", "Eva", "Nikolai", "Layla", "Paulo", "Mira", "Sean", "Dalia", "Henrik"]
LAST = ["Morgan", "Silva", "Novak", "Haddad", "Okafor", "Lindqvist", "Tanaka", "Moreau", "Kowalski", "Fernandes", "Rahman", "Becker", "Costa",
        "Dubois", "Ivanova", "Mendes", "Nakamura", "Petrov", "Quinn", "Romero", "Schmidt", "Takahashi", "Varga", "Walsh", "Yilmaz", "Andersen",
        "Bauer", "Castillo", "Duarte", "Eriksen", "Fischer", "Garcia", "Holm", "Ito", "Jensen", "Keller", "Lopez", "Meyer", "Nilsen", "Ortiz",
        "Park", "Rossi", "Sato", "Torres", "Ueda", "Vidal", "Weber", "Zimmer", "Laurent", "Hughes"]
DEPTS = ["Finance", "Human Resources", "IT", "Sales", "Operations", "Logistics", "Procurement", "Customer Service", "Marketing", "Management"]
DIVISIONS = ["Head office", "Retail", "Logistics"]
JOBS = ["Accountant", "HR Officer", "IT Support Specialist", "Sales Executive", "Operations Coordinator", "Logistics Planner", "Buyer",
        "Customer Service Agent", "Marketing Specialist", "Office Manager", "Finance Manager", "Systems Administrator", "Warehouse Supervisor"]
BANK = {
    "tickets": ["Printer on the 2nd floor is not printing", "VPN disconnects every few minutes", "New laptop for a joiner in Sales",
                "Cannot open shared Finance folder", "Outlook keeps asking for the password", "Request access to the CRM",
                "Monitor flickering at reception", "Reset two-factor on my phone", "Teams camera not detected", "Wi-Fi slow in meeting room B"],
    "announcements": ["Office closed on the public holiday", "New expense policy from next month", "Welcome to our new colleagues",
                      "Fire drill on Thursday at 11:00", "Quarterly town hall — save the date", "Parking area resurfacing next week",
                      "IT maintenance window this Saturday", "Health insurance renewal reminder"],
    "events": ["Weekly sales review", "Board meeting", "Supplier visit", "Team lunch", "Training: cyber security basics", "Quarter-end close",
               "Interview — Logistics Planner", "Client demo", "IT change review", "Budget planning"],
    "policies": ["Acceptable use of IT", "Remote work policy", "Travel and expenses", "Information security policy", "Leave policy",
                 "Code of conduct", "Password and two-factor policy", "Data protection policy"],
    "runbooks": ["Add a new employee", "Replace a failed disk", "Restore a file from backup", "Rotate the Wi-Fi password", "Patch the servers",
                 "Offboard a leaver", "Renew a certificate"],
    "tasks": ["Order new toner cartridges", "Update the asset register", "Prepare onboarding pack", "Review firewall rules",
              "Renew domain registration", "Clean up old user accounts", "Test backup restore", "Plan office move", "Update price list"],
    "notes": ["Call the supplier about the delivery", "Ideas for the team offsite", "Follow up on the invoice", "Agenda for Monday"],
    "suggestions": ["Add a coffee machine on the 3rd floor", "Flexible Fridays in summer", "Bike racks near the entrance",
                    "Quiet room for focused work", "Monthly lunch-and-learn sessions"],
    "kudos": ["Thanks for staying late to finish the audit!", "Great job with the customer demo", "Amazing help with my laptop setup",
              "Thank you for covering my shift", "Brilliant presentation today"],
    "polls": ["Where should we hold the team lunch?", "Best day for the town hall?", "Which training would you like next?"],
    "alerts": ["Disk almost full on SRV-FILES01", "Backup job finished with warnings", "Certificate expires in 12 days",
               "Printer PRN-2F-01 is offline", "High CPU on SRV-APP02", "UPS running on battery", "New device on the office network"],
    "maintenance": ["Firmware update for the core switch", "Server patching window", "Wi-Fi access point replacement", "Storage expansion"],
    "visitors": ["Contoso Supplies", "Northwind Freight", "Fabrikam Engineering", "Litware Consulting", "Tailspin Logistics", "Adatum Insurance"],
    "generic": ["Quarterly review", "Weekly report", "Office equipment", "Customer follow-up", "Team update", "Project kick-off",
                "Supplier contract", "Inventory check", "Training session", "Process improvement"],
}
KEY_BANK = {   # field name -> believable values
    "model": ["ThinkPad T14 Gen 5", "OptiPlex 7010", "EliteBook 840 G11", "Latitude 5450", "Galaxy Tab A9+", "PowerEdge R650", "ProDesk 400 G9", "Surface Pro 11"],
    "os": ["Windows 11 Pro 24H2", "Windows 11 Pro 23H2", "Windows Server 2022", "Ubuntu 24.04 LTS", "Debian 13", "Android 15", "macOS 15"],
    "vendor": ["Lenovo", "Dell", "HP", "Samsung", "Microsoft", "Apple", "Cisco", "TP-Link"],
    "room": ["Meeting room A", "Meeting room B", "Board room", "Training room", "Focus pod 1", "Pool car (Toyota Corolla)", "Projector kit"],
    "country": ["United Kingdom", "Germany", "United States", "Spain", "Singapore", "Canada"],
    "city": ["London", "Berlin", "Madrid", "Toronto", "Singapore", "Chicago"],
    "ssid": ["Aurora-Staff", "Aurora-Guest", "Aurora-IoT"],
    "tz": ["Europe/London", "Europe/Berlin", "America/New_York", "Asia/Singapore", "America/Toronto"],
    "link": ["Payroll portal", "Expense claims", "HR handbook", "Supplier portal", "Travel booking", "IT service desk", "Company intranet"],
}
KEY_ALIAS = {"model": "model", "product": "model", "hardware": "model", "os": "os", "os_version": "os", "platform": "os", "operating_system": "os",
             "vendor": "vendor", "manufacturer": "vendor", "make": "vendor", "brand": "vendor", "room": "room", "resource": "room", "location": "room",
             "place": "room", "country": "country", "tz": "tz", "timezone": "tz", "time_zone": "tz", "nationality": "country", "city": "city", "ssid": "ssid", "network_name": "ssid"}
FOLDERS = ["My folder", "Company shared", "Finance", "HR", "Projects"]
SENTENCES = ["All systems are running normally.", "Please check and confirm by Friday.", "Scheduled for next week, no downtime expected.",
             "The issue was resolved after a restart.", "Waiting for the supplier to reply.", "Approved by the department manager.",
             "Applies to all staff from the first of the month.", "See the attached document for details.",
             "Completed on time and handed over to the team.", "Remember to save your work before 18:00."]
SECRET_KEY = re.compile(r"(token|secret|password|passwd|pin|cookie|csrf|apikey|api_key|private)", re.I)
ID_KEY = re.compile(r"(^id$|_id$|^vmid$|^ch$|^port$|^year$|^month$|^day$|^hour$|^minute$|^sort$|^order$|^version$|^code$|^level$|^rank$|^idx$|^index$)", re.I)
PERSON_KEY = re.compile(r"^(name|display_name|full_name|person|owner_name|requester|manager_name|who|author|contact|employee|first_name|last_name)$", re.I)
USER_KEY = re.compile(r"^(username|user|by|owner|assignee|actor|login|created_by|updated_by|approver|manager|requested_by|for_user|subject_user)$", re.I)
TEXT_KEY = re.compile(r"(body|text|desc|description|message|note|detail|details|content|reason|comment|summary|answer|why|hint)", re.I)
TITLE_KEY = re.compile(r"(title|subject|headline|label|name|question|topic)", re.I)
DATE_RE = re.compile(r"^\d{4}-\d{2}$|^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$|^\d{1,2}:\d{2}(:\d{2})?$")
ENUM_RE = re.compile(r"^[a-z][a-z0-9_.:/-]{0,30}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", re.I)
MAC_RE = re.compile(r"^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$", re.I)
IPPORT_RE = re.compile(r"^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?$")
URL_RE = re.compile(r"^(https?|wss?|smb|ssh|rdp|tcp)://([^/?#:]+)(:\d+)?(.*)$", re.I)


# ---------------------------------------------------------------- product wording (kept as-is)
def product_literals():
    out = set()
    # 0+ characters, so an empty "" is consumed as a pair and never shifts the pairing of the quotes after it
    rx = [re.compile(r'"((?:[^"\\\n]|\\.){0,200})"'), re.compile(r"'((?:[^'\\\n]|\\.){0,200})'"), re.compile(r"`([^`$\n]{0,200})`")]
    for base in ("backend/app", "engine", "frontend/src", "catalog", "installer/ui"):
        for d, _, fs in os.walk(os.path.join(ROOT, base)):
            for f in fs:
                if f.endswith((".py", ".ts", ".tsx", ".json", ".js", ".html")):
                    try:
                        t = open(os.path.join(d, f), encoding="utf-8").read()
                    except (UnicodeDecodeError, OSError):
                        continue
                    for r in rx:
                        out.update(m.group(1) for m in r.finditer(t) if len(m.group(1)) >= 2)
    return out


LIT = product_literals()


def deny_rx():
    pats = []
    if DENY:
        pats += [l.strip() for l in open(os.path.join(DENY, "patterns.txt"), encoding="utf-8") if l.strip()]
        words = [w.strip() for w in open(os.path.join(DENY, "people.txt"), encoding="utf-8") if w.strip() and w.strip().lower() != "ritesh vyas"]
        pats.append(r"(?i)(?<![\w.-])(?:" + "|".join(map(re.escape, sorted(words, key=len, reverse=True))) + r")(?![\w-])")
    return [re.compile(p) for p in pats]


DENY_RX = deny_rx()


def risky(s):
    return any(r.search(s) for r in DENY_RX)


# ---------------------------------------------------------------- fake identities
class Faker:
    def __init__(self):
        self.map, self.tmap, self.people, self.used, self.n = {}, {}, [], set(), {"host": 0, "ip": 0, "mac": 0}

    def person(self):
        while True:
            f, l = rnd.choice(FIRST), rnd.choice(LAST)
            u = (f[0] + l).lower()
            if u not in self.used:
                self.used.add(u)
                p = {"name": f"{f} {l}", "first": f, "username": u, "email": f"{f.lower()}.{l.lower()}@{DOMAIN}",
                     "dept": rnd.choice(DEPTS), "job": rnd.choice(JOBS)}
                self.people.append(p)
                return p

    def keep(self, real, fake):
        self.map[real] = fake
        return fake

    def host(self, real):
        self.n["host"] += 1
        up = real.upper()
        kind = "PC" if re.search(r"PC|WS|LAP|DESK|NB", up) else "PRN" if "PR" in up else "SRV"
        return f"{kind}-{self.n['host']:03d}"

    def ip(self, real):
        try:
            a = ipaddress.ip_address(real)
        except ValueError:
            return "192.168.10.10"
        if a.is_loopback or a.is_unspecified:
            return real
        self.n["ip"] += 1
        if a.is_private:
            return f"192.168.{10 + self.n['ip'] // 250}.{1 + self.n['ip'] % 250}"
        return f"203.0.113.{1 + self.n['ip'] % 250}"


F = Faker()


def ident_seed(raw):
    """Real people first, so every screen gets the same fake person for the same real one."""
    def visit(v):
        if isinstance(v, dict):
            u, n = v.get("username") or v.get("user"), v.get("name") or v.get("display_name")
            if isinstance(u, str) and isinstance(n, str) and u and n and " " in n and u not in F.map:
                p = F.person()
                F.keep(u, p["username"]); F.keep(u.lower(), p["username"]); F.keep(n, p["name"])
                for k in ("email", "mail"):
                    if isinstance(v.get(k), str) and v[k]:
                        F.keep(v[k], p["email"])
            for x in v.values():
                visit(x)
        elif isinstance(v, list):
            for x in v:
                visit(x)
    for j in raw.values():
        visit(j)


# ---------------------------------------------------------------- value rules
def bank_for(ctx):
    for k in BANK:
        if k in ctx:
            return BANK[k]
    return {"calendar": BANK["events"], "bookings": BANK["events"], "today": BANK["events"], "live": BANK["alerts"],
            "automations": BANK["alerts"], "notices": BANK["announcements"], "offboarding": BANK["tasks"], "checklist": BANK["tasks"],
            "wiki": BANK["runbooks"], "knowledge": BANK["runbooks"]}.get(ctx.split("/")[0], BANK["generic"])


def fake_text(s, key, ctx):
    kl = (key or "").lower()
    if "files/api" in ctx and kl in ("label", "unc", "name"):
        return {"label": "", "unc": "\\\\files.aurora-demo.example\\Shared"}.get(kl) or rnd.choice(FOLDERS)
    if kl in KEY_ALIAS:
        return rnd.choice(KEY_BANK[KEY_ALIAS[kl]])
    if kl == "name" and ctx.startswith(("devices", "launcher", "console", "infra", "reliability", "status", "speed")):
        return None                                     # a machine: handled as a host name
    if kl in ("name", "title", "label") and ctx.startswith(("bookings",)):
        return rnd.choice(KEY_BANK["room"])
    if kl in ("name", "title", "label") and ctx.startswith(("links",)):
        return rnd.choice(KEY_BANK["link"])
    if TEXT_KEY.search(key or "") or len(s) > 70:
        n = max(1, min(3, len(s) // 60))
        return " ".join(rnd.sample(SENTENCES, n))
    if (key or "").lower() in ("department", "department_name", "dept"):
        return rnd.choice(DEPTS)
    if (key or "").lower() in ("division", "division_label", "site", "company"):
        return rnd.choice(DIVISIONS)
    if (key or "").lower() in ("title", "job", "job_title", "position") and ctx.startswith(("people", "admin", "directory", "me")):
        return rnd.choice(JOBS)
    return rnd.choice(bank_for(ctx))


def fstr(s, key, ctx):
    if s == "" or s in ("-", "—", "?", "n/a"):
        return s
    if s in F.map:
        return F.map[s]
    tk = ((key or "").lower(), ctx.split("/")[0], s)
    if tk in F.tmap:
        return F.tmap[tk]
    if SECRET_KEY.search(key or ""):
        return "demo"
    if DATE_RE.match(s):
        return s
    if (key or "").lower() in ("tz", "timezone", "time_zone"):
        return s if (s in KEY_BANK["tz"] or s == "UTC") else F.tmap.setdefault(tk, rnd.choice(KEY_BANK["tz"]))
    if EMAIL_RE.match(s):
        return F.keep(s, F.person()["email"])
    m = IPPORT_RE.match(s)
    if m:
        try:
            ip = F.ip(m.group(1)) if m.group(1) not in F.map else F.map[m.group(1)]
            F.map[m.group(1)] = ip
            return F.keep(s, ip + (":" + m.group(2) if m.group(2) else ""))
        except ValueError:
            pass
    if "/" in s and re.match(r"^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$", s):
        return F.keep(s, f"192.168.{10 + len(F.map) % 40}.0/{s.split('/')[1]}")
    if MAC_RE.match(s):
        F.n["mac"] += 1
        return F.keep(s, "02:00:00:%02x:%02x:%02x" % (F.n["mac"] // 65536 % 256, F.n["mac"] // 256 % 256, F.n["mac"] % 256))
    u = URL_RE.match(s)
    if u:
        scheme, host, port, rest = u.groups()
        if host in ("127.0.0.1", "localhost"):
            return s
        h = fstr(host, "host", ctx) if not re.match(r"^\d", host) else F.ip(host)
        h = h if "." in h else f"{h.lower()}.{DOMAIN}"
        return F.keep(s, f"{scheme}://{h}{port or ''}/")
    if s.startswith("/") and not risky(s) and all((seg in LIT or ENUM_RE.match(seg) or seg.isdigit()) for seg in s.strip("/").split("/") if seg):
        return s                                         # an app path like /consoles/assets
    if s in LIT and not risky(s):
        return s
    if ENUM_RE.match(s) and not risky(s) and not USER_KEY.match(key or "") and (key or "").lower() not in ("hostname", "host", "computer", "device", "name", "pc"):
        return s
    if USER_KEY.match(key or "") and re.match(r"^[A-Za-z0-9._\\-]{2,40}$", s):
        return F.keep(s, F.person()["username"])
    if PERSON_KEY.match(key or "") and re.match(r"^[A-Za-z][A-Za-z .'-]{2,60}$", s) and " " in s:
        return F.keep(s, F.person()["name"])
    if (key or "").lower() in ("key", "id", "uid", "slug", "ref") and not risky(s) and len(s) < 60:
        F.tmap[tk] = f"k{len(F.tmap):04d}"
        return F.tmap[tk]
    if re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,40}$", s) and (re.search(r"\d|-", s) or (key or "").lower() in ("hostname", "host", "computer", "device", "pc", "server")):
        return F.keep(s, F.host(s))
    if re.match(r"^\+?[\d ()-]{7,20}$", s):
        return F.keep(s, "+1 555 01" + str(rnd.randint(10, 99)))
    t = fake_text(s, key, ctx)
    if t is None:
        return F.keep(s, F.host(s))
    F.tmap[tk] = t
    return t


def fnum(v, key):
    if isinstance(v, bool) or ID_KEY.search(key or ""):
        return v
    if isinstance(v, int) and abs(v) > 10 ** 9:          # epoch timestamps
        return v
    if isinstance(v, int):
        return v if abs(v) <= 3 else max(0, int(round(v * rnd.uniform(0.85, 1.15)))) if v >= 0 else int(round(v * rnd.uniform(0.85, 1.15)))
    if isinstance(v, float):
        if abs(v) > 10 ** 9:                             # epoch timestamps (seconds / milliseconds)
            return v
        x = v * rnd.uniform(0.85, 1.15)
        if re.search(r"ratio|frac", key or "", re.I) and 0 <= v <= 1:
            x = min(1.0, x)
        if re.search(r"pct|percent", key or "", re.I) and 0 <= v <= 100:
            x = min(100.0, x)
        return round(x, 3)
    return v


def walk(v, key, ctx):
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            nk = k if (k in LIT or ENUM_RE.match(k) or re.match(r"^[A-Za-z_][A-Za-z0-9_]{0,40}$", k)) and not risky(k) else fstr(k, "_key", ctx)
            if k in ("photo", "thumbnail", "image") and isinstance(x, str) and len(x) > 200:
                out[nk] = ""
                continue
            out[nk] = walk(x, k, ctx)
        return out
    if isinstance(v, list):
        return [walk(x, key, ctx) for x in v]
    if isinstance(v, str):
        return fstr(v, key, ctx)
    if isinstance(v, (int, float)):
        return fnum(v, key)
    return v


# ---------------------------------------------------------------- consoles: generated from the console definitions
NAME_BY_LIST = {"licen": ["Microsoft 365 Business", "Adobe Acrobat Pro", "Windows 11 Pro", "AutoCAD LT", "Endpoint antivirus", "Zoom Workplace"],
                "group": ["Staff", "Finance", "IT admins", "Sales", "Remote users"], "user": None, "people": None, "member": None,
                "app": ["Microsoft Teams", "Google Chrome", "7-Zip", "Adobe Reader", "VLC", "Zoom"], "share": ["Shared", "Finance", "HR", "Projects", "Scans"],
                "pool": ["data-pool", "backup-pool", "ssd-pool"], "zone": ["aurora-demo.example", "aurora-shop.example"], "rule": ["Allow LAN to DNS", "Block guest to LAN", "Allow VPN", "Allow web"]}


LIST_FIELDS = set()           # per console: item fields the definition uses as lists (x.low.join(…), it.tags.map(…))
STRING_LISTS = {"low": ["Black toner", "Cyan toner"], "tags": ["prod", "office"], "groups": ["Staff", "Finance"], "members": ["amorgan", "lsilva"],
                "ips": ["192.168.20.21"], "issues": ["Disk 85% full"], "roles": ["admin"], "aliases": ["files"], "ports": ["80", "443"]}


STRING_ROWS = {"lines": ["openssl 3.0.15-1 → 3.0.16-1", "nginx 1.26.2 → 1.26.3", "curl 8.11.0 → 8.11.1", "linux-image 6.12.9 → 6.12.11", "python3 3.13.1 → 3.13.2"]}


def console_rows(fields, n=8, hint=""):
    rows = []
    names = next((v for k, v in NAME_BY_LIST.items() if k in hint.lower()), "host")
    for i in range(n):
        p = F.people[i % len(F.people)] if F.people else F.person()
        r = {}
        for f in fields:
            fl = f.lower()
            if f in LIST_FIELDS or fl in STRING_LISTS:
                r[f] = list(STRING_LISTS.get(fl, [rnd.choice(BANK["generic"])]))[: 1 + i % 2]
                continue
            if fl in ("name", "label", "title") and names is None:
                r[f] = p["name"]
            elif fl in ("name", "label", "title") and names != "host":
                r[f] = names[i % len(names)]
            elif fl in ("name", "label", "title", "hostname", "host", "computer"):
                r[f] = f"{'SRV' if i % 3 == 0 else 'PC'}-{100 + i:03d}"
            elif fl in ("username", "user", "sam", "login", "owner", "by"):
                r[f] = p["username"]
            elif fl in ("display", "displayname", "display_name", "fullname", "full_name", "person"):
                r[f] = p["name"]
            elif "mail" in fl:
                r[f] = p["email"]
            elif fl in ("ip", "address", "ipv4", "lan_ip"):
                r[f] = f"192.168.20.{10 + i}"
            elif fl in ("mac",):
                r[f] = "02:00:00:00:20:%02x" % (10 + i)
            elif fl in ("status", "state", "health"):
                r[f] = ["online", "online", "ok", "warning", "online", "offline"][i % 6]
            elif fl in ("online", "enabled", "active", "up", "ok", "locked", "disabled") or fl.startswith(("is_", "has_")):
                r[f] = i % 5 != 4
            elif fl in ("os", "platform", "os_version"):
                r[f] = ["Windows 11 Pro", "Windows Server 2022", "Ubuntu 24.04", "Android 15", "macOS 15"][i % 5]
            elif fl in ("model", "product", "vendor"):
                r[f] = ["ThinkPad T14", "OptiPlex 7010", "Galaxy Tab A9", "EliteBook 840", "PowerEdge R650"][i % 5]
            elif fl in ("serial", "sn", "asset_tag", "tag"):
                r[f] = f"DEMO{4000 + i}"
            elif fl in ("id", "key", "uid", "vmid", "did"):
                r[f] = str(100 + i) if fl != "vmid" else 100 + i
            elif fl in ("value", "cost", "price", "amount"):
                r[f] = rnd.randint(300, 4800)
            elif any(x in fl for x in ("count", "total", "size", "used", "free", "cpu", "mem", "disk", "pct", "load", "port", "num", "qty", "score", "seats")):
                r[f] = rnd.randint(1, 95)
            elif fl in ("time", "date", "seen", "created", "updated", "last", "expires", "at", "when", "since", "last_seen", "modified") or fl.endswith(("_at", "_time", "_date", "_seen")):
                r[f] = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() - rnd.randint(60, 9 * 86400)))
            elif fl in ("group", "groups", "tags", "members"):
                r[f] = ["Staff", DEPTS[i % len(DEPTS)]]
            elif fl in ("ou", "dn", "path", "department", "dept"):
                r[f] = DEPTS[i % len(DEPTS)]
            else:
                r[f] = rnd.choice(BANK["generic"])
        for small, big in (("free", "seats"), ("used", "total"), ("online", "total"), ("deployed", "total")):
            if isinstance(r.get(small), int) and isinstance(r.get(big), int) and r[small] > r[big]:
                r[small], r[big] = r[big], r[small]
        rows.append(r)
    return rows


ITER = {"map", "length", "filter", "slice", "toLocaleString", "toFixed", "some", "find", "every", "reduce", "join", "forEach", "includes", "flatMap", "sort"}


def list_uses(text):
    """Names d.X used as lists in an expression, with the item fields their callbacks read."""
    out = {}
    pats = [r"\(+d\.([a-zA-Z_]+) \|\| \[\]\)(?: as [\w\[\]<>, ]+\))?\??\.(" + "|".join(ITER) + r")\b(?:\(\s*\(?(\w+))?",   # ((d.x || []) as Item[]).filter(c
            r"\bd\.([a-zA-Z_]+)\??\.(" + "|".join(ITER) + r")\b(?:\(\s*\(?(\w+))?",
            r"(?:\.\.\.|\bof )\(?d\.([a-zA-Z_]+)()()"]
    for pat in pats:
        for m in re.finditer(pat, text):
            name, var = m.group(1), m.group(3) or ""
            f = out.setdefault(name, set())
            if var and var not in ("x", "_"):
                f |= set(re.findall(r"\b" + re.escape(var) + r"\??\.([a-zA-Z_][a-zA-Z0-9_]*)", text[m.end(): m.end() + 500])) - ITER
            elif var:
                f |= set(re.findall(r"\bx\??\.([a-zA-Z_][a-zA-Z0-9_]*)", text[m.end(): m.end() + 500])) - ITER
    return {k: (sorted(v) if v else None) for k, v in out.items()}


def consoles():
    """Console data from the console definitions: overview tiles (d.counts?.x -> numbers), overview lists (the fields each
    panel reads), and every view's rows (the it.<field> each card shows). Views sharing a route are merged into one answer."""
    spec = open(os.path.join(ROOT, "frontend", "src", "consoles", "specs.ts"), encoding="utf-8").read()
    LABELS = {"categor": ["Laptops", "Desktops", "Monitors", "Phones", "Printers", "Tablets"], "model": KEY_BANK["model"], "os": KEY_BANK["os"],
              "vendor": KEY_BANK["vendor"], "site": ["Main office", "Warehouse", "Branch office"], "status": ["Deployed", "Ready", "In repair", "Archived"]}
    out = {}
    starts = [(m.start(), m.group(1)) for m in re.finditer(r'area: "([a-z]+)"', spec)]
    for i, (pos, area) in enumerate(starts):
        blk = spec[pos: starts[i + 1][0] if i + 1 < len(starts) else len(spec)]
        data = {}                                      # route -> dict or list
        LIST_FIELDS.clear()
        LIST_FIELDS.update(re.findall(r"\b[a-z]\w*\??\.([a-zA-Z_]+)\??\.(?:join|map|filter|some|every|slice|includes|length|forEach)\b", blk))
        LIST_FIELDS.update(re.findall(r"\(+[a-z]\w*\??\.([a-zA-Z_]+) \|\| \[\]\)(?: as [\w\[\]<>, ]+\))?\??\.(?:join|map|filter|some|every|slice|includes|length|forEach)\b", blk))
        LIST_FIELDS.difference_update({"counts", "d"} | set(re.findall(r"\b[a-z]\w*\??\.([a-zA-Z_]+)\??\.(?:split|trim|toLowerCase|toUpperCase|startsWith|replace)\(", blk)))

        def put(route, key, value):
            cur = data.setdefault(route, {})
            if isinstance(cur, dict):
                cur.setdefault(key, value)
        ov = re.search(r"overview: \{ route: \"([a-z0-9_/.-]+)\"(.*?)(?=\n    views:|\n    web:|\Z)", blk, re.S)
        if ov:
            route, text = ov.group(1), ov.group(2)
            for name, fields in list_uses(text).items():          # used as a list: rows with the fields its callbacks read
                put(route, name, console_rows(fields, 6, name) if fields else [f"{rnd.choice(BANK['generic'])}" for _ in range(4)])
            for top, sub in re.findall(r"\bd\.([a-z_]+)\??\.([a-z_0-9]+)", text):
                if sub in ITER or isinstance(data.get(route, {}).get(top) if isinstance(data.get(route), dict) else None, list):
                    continue
                d = data.setdefault(route, {}).setdefault(top, {})
                if isinstance(d, dict):
                    big = re.search(r"(total|all|assets|hosts|servers|devices|users|people|items|printers|nodes|clients|machines)$", sub)
                    d.setdefault(sub, rnd.randint(40000, 180000) if sub in ("value", "book_value", "cost") else rnd.randint(18, 140) if big else rnd.randint(0, 14) if re.search(r"(warn|due|fail|down|crit|error|expir|unregistered|evaluation|pending|offline|stale|issues)", sub) else rnd.randint(3, 60))
            for lst, var, typ, body in re.findall(r"\(d\.([a-z_]+) \|\| \[\]\)\.map\(\((\w+)(?:: ([\w\[\]]+))?\) => (.*?)\)\s*\}", text, re.S):
                if typ == "string[]":
                    lab = next((v for k, v in LABELS.items() if k in lst), BANK["generic"])
                    put(route, lst, [[lab[j % len(lab)], str(rnd.randint(2, 40))] for j in range(5)])
                else:
                    fields = sorted(set(re.findall(r"\b" + re.escape(var) + r"\??\.([a-zA-Z_][a-zA-Z0-9_]*)", body)))
                    put(route, lst, console_rows(fields or ["name"], 5, lst))
            for top in re.findall(r"\bd\.([a-z_]+)\b(?!\??\.)", text):
                cur = data.setdefault(route, {})
                if isinstance(cur, dict) and top not in cur:
                    cur[top] = rnd.randint(3, 60)
        for vm in re.finditer(r'\{ key: "[^"]+", label: "[^"]+"[^\n]*?route: "([a-z0-9_/.?=&-]+)"(.*)', blk):
            route, view = vm.group(1), vm.group(2)[:4000]
            fields = sorted(set(re.findall(r"\bit\.([a-zA-Z_][a-zA-Z0-9_]*)", view)) | {"name", "status"})
            pk = re.search(r"pick: d => (?:\(?d\.([a-zA-Z_]+))", view)
            rows = console_rows(fields, 8, (pk.group(1) if pk else "") + " " + route)
            pick_expr = re.search(r"pick: d => (.*?)(?:, (?:id|title|subtitle|filters|badges|groupBy|actions|detail):)", view)
            if pick_expr:                                       # every list the pick expression spreads, iterates or reads
                uses = list_uses(pick_expr.group(1))
                for nm in set(re.findall(r"\bd\.([a-zA-Z_]+)", pick_expr.group(1))):
                    if nm in uses and uses[nm] is None and re.search(r"\(\w+: string\)", pick_expr.group(1)):
                        put(route, nm, STRING_ROWS.get(nm, [rnd.choice(BANK["generic"]) for _ in range(5)]))   # a list of plain strings
                    else:
                        put(route, nm, console_rows(fields, 8, nm + " " + route))
            if pk:
                put(route, pk.group(1), rows)
            elif route not in data:
                data[route] = rows
        for route, body in data.items():
            out[f"GET /app/api/console/{area}/{route}"] = body
    out["GET /app/api/console/power/overview"] = power_overview()
    return out


def power_overview():
    def m(i, name, kind, status="running", **kw):
        return {"id": f"{kind}-{i}", "name": name, "kind": kind, "status": status, "paused": False, "vmid": 100 + i if kind in ("vm", "container") else None,
                "ip": f"192.168.20.{10 + i}", "tags": [], "cpu": rnd.randint(2, 70), "mem": rnd.randint(20, 85), "uptime": rnd.randint(3600, 40 * 86400), **kw}
    guests = [m(i, n, k, st) for i, (n, k, st) in enumerate([("files01", "container", "running"), ("monitoring", "container", "running"), ("helpdesk", "container", "running"),
                                                            ("vault", "container", "running"), ("app-server", "vm", "running"), ("erp-server", "vm", "running"),
                                                            ("test-vm", "vm", "stopped"), ("backup-proxy", "container", "running")])]
    return {"ready": True, "nodes": [m(0, "hypervisor-01", "host")], "nas": [m(1, "nas01", "nas")], "guests": guests,
            "pcs": [m(30 + i, f"PC-{100 + i:03d}", "pc", "running" if i % 3 else "offline") for i in range(5)]}


# ---------------------------------------------------------------- empty lists -> items generated from the page's own TypeScript types
TS_SRC = None


def ts_sources():
    global TS_SRC
    if TS_SRC is None:
        TS_SRC = {}
        for d, _, fs in os.walk(os.path.join(ROOT, "frontend", "src")):
            for f in fs:
                if f.endswith((".ts", ".tsx")):
                    TS_SRC[os.path.join(d, f)] = open(os.path.join(d, f), encoding="utf-8").read()
    return TS_SRC


def ts_interface(name, src):
    m = re.search(r"(?:interface\s+" + re.escape(name) + r"\s*(?:extends [^{]+)?|type\s+" + re.escape(name) + r"\s*=\s*)\{", src)
    if not m:
        return None
    i, depth = m.end(), 1
    while depth and i < len(src):
        depth += {"{": 1, "}": -1}.get(src[i], 0)
        i += 1
    return src[m.end():i - 1]


def ts_fields(body):
    """'a: string; b?: number[]; c: "x" | "y"; d: { e: string }' -> [(name, type)] (top level only)."""
    out, depth, cur = [], 0, ""
    for ch in body + ";":
        if ch in "{(<[":
            depth += 1
        elif ch in "})>]":
            depth -= 1
        if ch in ";,\n" and depth == 0:
            m = re.match(r"\s*(?:readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)\??\s*:\s*(.+)$", cur.strip(), re.S)
            if m:
                out.append((m.group(1), m.group(2).strip()))
            cur = ""
        else:
            cur += ch
    return out


def ts_value(name, typ, ctx, src, i, depth=0):
    nl, t = name.lower(), typ.strip()
    if depth > 4:
        return None
    if t.endswith("| null") or t.endswith("| undefined"):
        t = t.rsplit("|", 1)[0].strip()
    lits = re.findall(r'"([^"]+)"', t)
    if lits and all(x.strip().startswith('"') for x in t.split("|")):
        return lits[i % len(lits)]
    if t.endswith("[]"):
        inner = t[:-2].strip("() ")
        if inner == "string":
            return {"tags": ["it", "office"], "options": ["Monday", "Wednesday", "Friday"], "groups": ["Staff"]}.get(nl, [rnd.choice(BANK["generic"])])
        return [ts_value(name, inner, ctx, src, i * 3 + k, depth + 1) for k in range(3)]
    if t.startswith("{"):
        return {n: ts_value(n, ty, ctx, src, i, depth + 1) for n, ty in ts_fields(t[1:-1])}
    if t == "boolean":
        return (i % 4) != 3
    if t == "number":
        if nl == "id" or nl.endswith("_id"):
            return 1000 + i
        if any(x in nl for x in ("amount", "cost", "price", "total_aed", "spend")):
            return round(rnd.uniform(20, 900), 2)
        if any(x in nl for x in ("pct", "percent")):
            return rnd.randint(5, 95)
        if "capacity" in nl:
            return rnd.choice([4, 6, 8, 12])
        if any(x in nl for x in ("votes", "count", "articles", "days", "hours", "minutes", "size")):
            return rnd.randint(1, 12)
        return rnd.randint(1, 50)
    if t == "string":
        p = F.people[(i * 7 + len(nl)) % len(F.people)]
        now = time.time()
        future = {"start", "starts", "start_at", "expected", "due", "due_at", "until", "end", "ends", "end_at", "date", "day", "when", "from_date", "to_date", "valid_until", "expires", "closes_at"}
        past = {"created", "created_at", "updated", "updated_at", "time", "at", "since", "seen", "last_seen", "ts", "sent", "sent_at", "read_at", "done_at"}
        if nl in future or nl.endswith(("_date", "_day")):
            return time.strftime("%Y-%m-%dT%H:%M:00", time.localtime(now + (i + 1) * 86400 * (1 if any(x in nl for x in ("start", "expected", "due", "end", "until", "to")) else -1) + 9 * 3600))
        if nl in past or nl.endswith(("_at", "_time")):
            return time.strftime("%Y-%m-%dT%H:%M:00", time.localtime(now - (i + 1) * 3 * 3600))
        if nl == "id" or nl.endswith("_id") or nl == "key":
            return f"d{1000 + i}"
        if nl == "number":
            return f"{10450 + i}"
        if "mail" in nl:
            return p["email"]
        if "phone" in nl or "mobile" in nl:
            return f"+1 555 01{10 + i}"
        if nl in ("by", "owner", "user", "username", "author_user", "assignee", "created_by", "login"):
            return p["username"]
        if nl in ("name", "person", "customer", "from", "sender", "host", "author", "who", "visitor", "employee", "full_name", "display_name") and ctx.startswith(("people", "visitors", "leave", "kudos", "offboarding", "svc/tickets", "birthdays")) or nl in ("customer", "sender", "from", "author", "employee", "visitor"):
            return p["name"]
        if nl in ("color", "colour"):
            return ["#0a84ff", "#30d158", "#ff9f0a", "#bf5af2", "#ff375f"][i % 5]
        if nl == "icon":
            return ["star", "calendar", "ticket", "shield", "users"][i % 5]
        if "url" in nl or "href" in nl or "link" in nl:
            return f"https://intranet.{DOMAIN}/{['handbook', 'payroll', 'travel', 'it'][i % 4]}"
        if nl in ("company", "organisation", "organization", "vendor", "supplier"):
            return BANK["visitors"][i % len(BANK["visitors"])]
        if nl in ("site", "location", "room", "place", "resource"):
            return KEY_BANK["room"][i % len(KEY_BANK["room"])]
        if "department" in nl or nl == "dept":
            return DEPTS[i % len(DEPTS)]
        if nl in ("state", "status"):
            return ["open", "pending", "closed", "new"][i % 4] if "ticket" in ctx else ["approved", "pending", "approved", "declined"][i % 4]
        if nl == "priority":
            return ["2 normal", "3 high", "1 low"][i % 3] if "ticket" in ctx else ["normal", "high", "low"][i % 3]
        if nl in ("kind", "type", "category", "cat", "group"):
            return {"svc/tickets": ["IT", "HR", "Facilities"]}.get(ctx[:11], ["general", "it", "hr"])[i % 3]
        if TEXT_KEY.search(nl):
            return " ".join(rnd.sample(SENTENCES, 2))
        if nl in ("title", "subject", "question", "label", "name", "topic", "headline"):
            b = bank_for(ctx)
            return b[i % len(b)]
        return rnd.choice(BANK["generic"])
    m = re.match(r"^([A-Z][A-Za-z0-9_]*)$", t)
    if m:
        for src2 in [src] + list(ts_sources().values()):
            body = ts_interface(m.group(1), src2)
            if body is not None:
                return {n: ts_value(n, ty, ctx, src2, i, depth + 1) for n, ty in ts_fields(body)}
    if "Record<" in t:
        return {}
    return rnd.choice(BANK["generic"]) if "string" in t else None


def infer_fields(src, listkey, depth=0):
    """Untyped responses (Record<string, any>): read the item fields from how the page uses them, e.g.
    d.items.map(a => … a.title … a.body …)  ->  {"title": "string", "body": "string"}; nested lists the same way."""
    out = {}
    for m in re.finditer(r"\??\.?" + re.escape(listkey) + r"\??\.(?:map|filter|slice\([^)]*\)\??\.map|forEach|find|some)\(\s*\(?\s*([a-z_][A-Za-z0-9_]*)", src):
        var, chunk = m.group(1), src[m.end(): m.end() + 2500]
        for f in re.findall(r"\b" + re.escape(var) + r"\??\.([a-zA-Z_][A-Za-z0-9_]*)", chunk):
            if f in ("map", "filter", "length", "slice", "join", "includes", "toLowerCase", "toFixed", "trim", "split", "some", "find", "forEach", "toString"):
                continue
            if f in out:
                continue
            if depth < 1 and re.search(r"\b" + re.escape(var) + r"\??\." + f + r"\??\.(?:map|filter|slice)\(", chunk):
                out[f] = ("list", infer_fields(chunk, f, depth + 1))
            elif re.search(r"^(is_|has_)|^(read|mine|done|pinned|open|active|approved|voted|anonymous|urgent|ok|online)$", f):
                out[f] = "boolean"
            elif re.search(r"(count|votes|total|^n$|amount|capacity|days|hours|score|size|pct)", f, re.I):
                out[f] = "number"
            else:
                out[f] = "string"
    return out


def inferred_item(fields, ctx, i):
    item = {}
    for f, ty in fields.items():
        if isinstance(ty, tuple):
            item[f] = [inferred_item(ty[1], ctx, i * 3 + k) for k in range(3)] if ty[1] else []
        else:
            item[f] = ts_value(f, ty, ctx, "", i)
    return item


def fill_empty(routes):
    """For a recorded response whose lists are all empty, generate items from the TypeScript type the page reads it as."""
    filled = 0
    srcs = ts_sources()
    for key, v in list(routes.items()):
        if "/console/" in key or not isinstance(v, dict):
            continue
        lists = [k for k, x in v.items() if isinstance(x, list)]
        if not lists or any(v[k] for k in lists):
            continue
        path = key[4:].split("?")[0]
        tail = path.replace("/app/api", "/api").replace("/app/svc", "/svc")
        ctx = path.split("/app/api/", 1)[-1].replace("/app/svc/", "svc/")
        for fname, src in srcs.items():
            stem = re.escape(tail.rsplit("/", 1)[-1])
            # any typed loader: api.get<T>(…), usePoll<T>(…), useLoad<T>(…) — with the path as a literal or through a helper T(…)
            m = re.search(r"<\s*([A-Za-z_][A-Za-z0-9_]*|\{[^<>]*?\})\s*>\(\s*(?:[A-Za-z_]+\()?[\"`'][^\"`']*?/?" + stem + r"(?:[?\"`'$])", src, re.S)
            if not m:
                continue
            ty = m.group(1).strip()
            body = ty[1:-1] if ty.startswith("{") else ts_interface(ty, src)
            fields = dict(ts_fields(body)) if body else {}
            typed = [k for k in lists if fields.get(k, "").endswith("[]")]
            inferred = {k: infer_fields(src, k) for k in lists if k not in typed}
            if not typed and not any(inferred.values()):
                continue                                  # this call is not the one that reads these lists: keep looking
            for k in typed:
                v[k] = [ts_value(k, fields[k][:-2].strip("() "), ctx, src, i) for i in range(6)]
            for k, fl in inferred.items():
                if fl:
                    v[k] = [inferred_item(fl, ctx, i) for i in range(6)]
            filled += 1
            break
    return filled


# ---------------------------------------------------------------- hand-written: identity of the demo and the product
def fix_path(path):
    """A recorded request path as the product would ask it: identity segments mapped, metric names of the product."""
    path = re.sub(r"(?i)glory", "nexus", path)
    p, _, q = path.partition("?")
    segs = [F.map.get(x, x) if (x in F.map or risky(x)) else x for x in p.split("/")]
    segs = [fstr(x, "user", "path") if risky(x) else x for x in segs]
    return "/".join(segs) + ("?" + q if q else "")


SEED_TABS = [("home", "Home", "home", "Dashboard"), ("control-center", "Control Center", "layout-grid", "Dashboard"), ("tickets", "Tickets", "ticket", "Workplace"),
             ("taskmgr", "Task Manager", "activity", "Workplace"), ("identity", "Identity", "users", "Infrastructure"), ("devices", "Devices", "laptop", "Infrastructure"),
             ("servers", "Servers", "server", "Infrastructure"), ("network", "Network", "wifi", "Infrastructure"), ("storage", "Storage", "database", "Infrastructure"),
             ("monitoring", "Monitoring", "activity-square", "Infrastructure"), ("help", "Help", "life-buoy", "Workplace")]


def demo_identity(base_me):
    me = walk(base_me, "", "me") if base_me else {"user": {}}
    me["user"].update({"username": "demo", "name": "Alex Demo", "first_name": "Alex", "email": f"alex.demo@{DOMAIN}", "title": "IT Manager",
                       "role": "admin", "role_label": "Administrator", "superadmin": True, "manager": True, "hr": True, "photo": "",
                       "division": "", "division_label": ORG_SHORT, "department": "it", "department_name": "IT"})
    me["csrf"] = "demo"
    me["notice"] = ""
    me["cards"], me["card_metrics"] = {}, {}            # the product's own layout, not the recorded one
    me["layout"] = {"tabs": [{"key": k, "label": l, "icon": i, "section": sec, "groups": []} for k, l, i, sec in SEED_TABS],
                    "home_panels": ["cctv", "speedtest", "health", "guests", "traffic", "kpis"],
                    "theme": {"style": "android", "accent": "#64d2ff", "accent2": "#5e5ce6", "wallpaper": "living"},
                    "greeting": f"Your day at {ORG_SHORT}, in one place."}
    me["layout_source"] = {k: "default" for k in me["layout"]}
    return me


def main():
    if not RAW:
        sys.exit("Set NEXUS_DEMO_RAW to the private capture folder.")
    raw = {}
    for f in ("web.json", "direct.json", "detail.json", "svc.json"):
        p = os.path.join(RAW, f)
        if os.path.exists(p):
            raw.update(json.load(open(p, encoding="utf-8")))
    ident_seed(raw)
    for _ in range(max(0, 60 - len(F.people))):
        F.person()
    routes, patterns = {}, []
    for path, j in sorted(raw.items()):
        ctx = path.split("/app/api/", 1)[-1].split("?")[0]
        if path in ("/app/api/me",) or path.startswith("/app/api/live/cards"):
            continue
        path = fix_path(path)
        fake = walk(j, "", ctx)
        segs = path.split("?")[0].split("/")
        if len(segs) >= 5 and path.split("?")[0].startswith(("/app/api/people/", "/app/api/devices/", "/app/api/wiki/book/", "/app/api/wiki/page/", "/app/api/tasks/project/")):
            patterns.append(["GET", "/".join(segs[:-1]) + "/*", fake])
            continue
        routes["GET " + path] = fake
    print("filled from page types:", fill_empty(routes))
    # workplace features: the product's own answers from a seeded demo server (demo/build/seed_live.py --record), fictional
    live_f = os.path.join(RAW, "live.json")
    if os.path.exists(live_f):
        live = json.load(open(live_f, encoding="utf-8"))
        keep_synth = ("/app/api/people", "/app/api/admin/users", "/app/api/birthdays")      # the big fictional directory stays
        n = 0
        for path, body in live.items():
            base = path.split("?")[0]
            if base.startswith(keep_synth):
                continue
            for k in [k for k in routes if k[4:].split("?")[0] == base]:
                del routes[k]                         # recorded variants of the same endpoint (other query dates)
            routes["GET " + path] = body
            n += 1
        print("from the seeded demo server:", n)
        me, prod = routes.get("GET /app/api/me"), raw.get("/app/api/me")
        if isinstance(me, dict) and isinstance(prod, dict):
            me["perms"] = {k: "full" for k in (prod.get("perms") or {})}
            me["consoles"] = walk(prod.get("consoles") or {}, "", "me")
            me.setdefault("user", {}).update(superadmin=True, role="admin", role_label="Administrator", manager=True, hr=True)
    routes.update(consoles())
    # a ticket in full (the list's first one, with a short conversation), for /app/svc/tickets/api/t/<id>
    lst = next((v for k, v in routes.items() if k.startswith("GET /app/svc/tickets/api/list")), None)
    if isinstance(lst, dict) and lst.get("tickets"):
        t = lst["tickets"][0]
        msgs = [{"id": i + 1, "from": p["name"], "internal": False, "created": t.get("updated") or t.get("created") or "",
                 "body": b} for i, (p, b) in enumerate(zip(F.people[:3], ["Hello, " + rnd.choice(BANK["tickets"]).lower() + ". Can someone help?",
                                                                        "Thanks — we are looking into it now.", "Fixed: please try again and tell us if it works."]))]
        patterns.append(["GET", "/app/svc/tickets/api/t/*", {"ticket": t, "messages": msgs}])
    routes.setdefault("GET /app/api/me", demo_identity(raw.get("/app/api/me")))
    routes["GET /app/api/product"] = {"org": ORG, "org_short": ORG_SHORT, "product": "NEXUS-GRID WORKSPACE", "owner": "NEXUS-GRIDS",
                                      "author": "Ritesh Vyas", "credit": "NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas · DEMO",
                                      "links": {}, "modules": {}}
    routes["GET /app/api/public/signin-options"] = {"sso": False, "sso_name": "Built-in accounts", "password": True, "directory_password": False,
                                                    "org": ORG, "product": "NEXUS-GRID WORKSPACE", "credit": "NEXUS-GRID WORKSPACE · DEMO"}
    for a in re.findall(r'area: "([a-z]+)"', open(os.path.join(ROOT, "frontend/src/consoles/specs.ts")).read()):
        routes[f"GET /app/api/console/{a}/state"] = {"locked": False, "unlocked": True, "seconds_left": 1800, "configured": True}   # demo: already unlocked
    data = {"about": "NEXUS-GRID WORKSPACE demo data — every value is fictional (organisation: " + ORG + "). Property of NEXUS-GRIDS.",
            "generated": time.strftime("%Y-%m-%d"), "routes": routes, "patterns": patterns}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    # ---- proof: no recorded value that was not product wording / status word / date survives in the output
    out_text = open(OUT, encoding="utf-8").read()
    leaks = []

    def strings(v):
        if isinstance(v, dict):
            for k, x in v.items():
                yield k
                yield from strings(x)
        elif isinstance(v, list):
            for x in v:
                yield from strings(x)
        elif isinstance(v, str):
            yield v
    out_strings = set(strings(data))
    vocab = set(DEPTS + DIVISIONS + JOBS + SENTENCES + FIRST + LAST + [x for b in BANK.values() for x in b])   # our own fake words
    vocab |= {"1 low", "2 normal", "3 high"} | set(FOLDERS) | {x for v in NAME_BY_LIST.values() if v for x in v} | {x for v in KEY_BANK.values() for x in v}                                   # the ticket system's standard priorities
    live_f = os.path.join(RAW, "live.json")
    if os.path.exists(live_f):
        vocab |= set(strings(json.load(open(live_f, encoding="utf-8"))))         # written by our own seeding: fictional
    lit_text = "\n".join(LIT)                                   # the product's own wording, for "part of a product sentence"
    for s in set(strings(raw)):
        if len(s) < 4 or s in LIT or s in vocab or (not risky(s) and s in lit_text) or DATE_RE.match(s) or (ENUM_RE.match(s) and not risky(s)) or (s.startswith("/") and not risky(s)) \
                or s.startswith(("127.0.0.1", "localhost")) or (re.match(r"^[A-Za-z_][A-Za-z0-9_]{0,40}$", s) and not risky(s)):
            continue
        if s in out_strings or (len(s) >= 12 and json.dumps(s, ensure_ascii=False)[1:-1] in out_text) or risky(s) and s in out_text:
            leaks.append(s)
    leaks += [m.group(0) for r in DENY_RX for m in [r.search(out_text)] if m]   # nothing on the private deny-list, anywhere
    print(f"{OUT}: {len(routes)} routes, {len(patterns)} patterns, {len(F.people)} fictional people, {os.path.getsize(OUT) // 1024} KB")
    if leaks:
        print(f"LEAK CHECK FAILED: {len(leaks)} recorded values survived:"); [print("   ", repr(l[:90])) for l in sorted(leaks)]
        sys.exit(1)
    print("leak check: no recorded value survived")


if __name__ == "__main__":
    main()
