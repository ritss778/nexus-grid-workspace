#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — turn an installation into a demo server full of fictional data ("Aurora Trading Group"),
and record its answers for the offline demo (APK / web demo).

Run as root on a server where the .deb is installed and set up (ideally a demo-only server):
  /opt/nexus-grid/venv/bin/python demo/build/seed_live.py  [--record /root/demo-live.json]

Creates fictional colleagues and the demo administrator "demo" (password printed at the end), then fills every
built-in feature through the workspace's own API: announcements, polls (with votes), kudos, links, notes, policies,
suggestions, calendar, rooms and bookings, leave (approved and pending), visitors, maintenance windows.
Safe to run again: it adds more of the same.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import datetime as dt
import hashlib
import json
import os
import random
import secrets
import ssl
import sys
import urllib.request

sys.path.insert(0, "/opt/nexus-grid/backend")
sys.path.insert(0, "/opt/nexus-grid/common")
os.environ.setdefault("NEXUS_ETC", "/etc/nexus-grid")
from sqlalchemy import select  # noqa: E402

from app.auth import hash_password  # noqa: E402
from app.db import session_scope  # noqa: E402
from app.models import Session, User  # noqa: E402

rnd = random.Random(7)
BASE = "https://127.0.0.1"
CTX = ssl.create_default_context()
CTX.check_hostname, CTX.verify_mode = False, ssl.CERT_NONE
PEOPLE = [("Amara Okafor", "Finance Manager"), ("Liam Novak", "IT Support Specialist"), ("Sofia Moreau", "HR Officer"),
          ("Noah Haddad", "Sales Executive"), ("Priya Rahman", "Accountant"), ("Mateo Silva", "Logistics Planner"),
          ("Hana Tanaka", "Marketing Specialist"), ("Lucas Becker", "Systems Administrator"), ("Zara Costa", "Customer Service Agent"),
          ("Ethan Walsh", "Operations Coordinator"), ("Leila Yilmaz", "Buyer"), ("Oliver Andersen", "Warehouse Supervisor"),
          ("Maya Fischer", "Office Manager"), ("Kenji Sato", "Sales Executive"), ("Elena Ivanova", "Accountant"),
          ("Omar Duarte", "Logistics Planner"), ("Chloe Laurent", "HR Officer"), ("Ravi Mendes", "IT Support Specialist"),
          ("Isla Quinn", "Customer Service Agent"), ("Diego Romero", "Operations Coordinator"), ("Aisha Nilsen", "Finance Manager"),
          ("Felix Weber", "Systems Administrator"), ("Nora Park", "Marketing Specialist"), ("Samir Ortiz", "Buyer")]


def uname(n):
    f, l = n.split(" ", 1)
    return (f[0] + l).lower().replace(" ", "")


def people_and_sessions():
    """Fictional colleagues (cannot sign in: no password) + the demo admin; a session for some of them to act as."""
    pw = os.environ.get("NEXUS_DEMO_PASSWORD") or "Demo-" + secrets.token_urlsafe(9)
    toks = {}
    with session_scope() as db:
        for n, title in PEOPLE + [("Alex Demo", "IT Manager")]:
            u = uname(n) if n != "Alex Demo" else "demo"
            row = db.scalar(select(User).where(User.username == u)) or User(username=u)
            row.display_name, row.first_name, row.title, row.email = n, n.split()[0], title, f"{u}@aurora-demo.example"
            row.enabled, row.in_ad, row.local = True, False, True
            if u == "demo":
                row.local_role, row.local_superadmin, row.password_hash = "admin", True, hash_password(pw)
            else:
                row.local_role = "staff"
            db.add(row)
        db.flush()
        for u in ["demo"] + [uname(n) for n, _ in PEOPLE[:6]]:
            row = db.scalar(select(User).where(User.username == u))
            raw, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(16)
            db.add(Session(id=hashlib.sha256(raw.encode()).hexdigest(), user_id=row.id, csrf=csrf, method="demo-seed", user_agent="seed"))
            toks[u] = (raw, csrf)
    return pw, toks


def call(tok, method, path, body=None):
    raw, csrf = tok
    req = urllib.request.Request(BASE + "/app" + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Cookie": f"nexus_sid={raw}", "X-CSRF-Token": csrf, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=30) as r:
            t = r.read()
            return json.loads(t) if t else {}
    except urllib.error.HTTPError as e:
        print(f"  {method} {path}: HTTP {e.code} {e.read()[:160]!r}")
        return None


def seed(t):
    demo, others = t["demo"], [t[k] for k in t if k != "demo"]
    today = dt.date.today()
    for a in [("Welcome to the new workspace", "Everything you need — tickets, files, calendar and IT — is now in one place.", "important", True, 0),
              ("Office closed on the public holiday", "The office is closed on Monday. Urgent IT issues: call the on-call number.", "info", False, 30),
              ("Fire drill on Thursday at 11:00", "Please leave by the nearest exit and gather at the car park.", "urgent", False, 7),
              ("New expense policy from next month", "Claims now go through the Finance page. Read the policy and acknowledge it.", "info", False, 60),
              ("Quarterly town hall — save the date", "Friday at 16:00 in the board room and online.", "info", False, 21)]:
        call(demo, "POST", "/api/announcements", {"title": a[0], "body": a[1], "level": a[2], "pinned": a[3], "days": a[4]})
    polls = []
    for q, opts in [("Where should we hold the team lunch?", ["Italian place", "Sushi bar", "Barbecue in the park"]),
                    ("Best day for the town hall?", ["Tuesday", "Thursday", "Friday"]),
                    ("Which training would you like next?", ["Excel tips", "Cyber security", "Presentation skills", "Time management"])]:
        r = call(demo, "POST", "/api/polls", {"question": q, "options": opts, "multi": False, "days": 14})
        if r and r.get("id"):
            polls.append((r["id"], len(opts)))
    for pid, n in polls:
        for o in others:
            call(o, "POST", f"/api/polls/{pid}/vote", {"options": [rnd.randrange(n)]})
    for o, msg, badge in zip(others, ["Thanks for staying late to finish the audit!", "Great job with the customer demo",
                                       "Amazing help with my laptop set-up", "Thank you for covering my shift", "Brilliant presentation today",
                                       "Thanks for organising the team lunch"], ["thanks", "star", "helper", "teamwork", "fast", "idea"]):
        call(o, "POST", "/api/kudos", {"to": uname(rnd.choice(PEOPLE)[0]), "message": msg, "badge": badge})
    call(demo, "POST", "/api/kudos", {"to": uname(PEOPLE[1][0]), "message": "Fixed the printer in record time — thank you!", "badge": "helper"})
    for i, (title, url, cat) in enumerate([("Payroll portal", "https://payroll.aurora-demo.example", "HR"), ("Expense claims", "https://expenses.aurora-demo.example", "Finance"),
                                           ("HR handbook", "https://intranet.aurora-demo.example/handbook", "HR"), ("IT service desk", "https://help.aurora-demo.example", "IT"),
                                           ("Supplier portal", "https://suppliers.aurora-demo.example", "Operations"), ("Travel booking", "https://travel.aurora-demo.example", "General"),
                                           ("Company intranet", "https://intranet.aurora-demo.example", "General"), ("Learning platform", "https://learn.aurora-demo.example", "HR")]):
        call(demo, "POST", "/api/links", {"title": title, "url": url, "category": cat, "note": "", "emoji": "", "sort": 10 * (i + 1)})
    for title, body, pinned in [("Agenda for Monday", "1. Budget\n2. New starters\n3. Office move", True), ("Call the supplier", "Ask about the delayed delivery of laptops.", False),
                                ("Ideas for the team offsite", "Boat trip? Cooking class? Escape room?", False), ("Renewals", "Domain, antivirus and backup licences in March.", False)]:
        call(demo, "POST", "/api/notes", {"title": title, "body": body, "pinned": pinned})
    for title, cat, summary in [("Acceptable use of IT", "IT", "How company computers, e-mail and internet may be used."),
                                ("Remote work policy", "HR", "When and how you can work from home."),
                                ("Travel and expenses", "Finance", "Booking travel and claiming expenses."),
                                ("Information security policy", "IT", "Protecting company and customer information."),
                                ("Leave policy", "HR", "Annual, sick and special leave.")]:
        r = call(demo, "POST", "/api/policies", {"title": title, "category": cat, "summary": summary, "body": summary + " Read the full text and acknowledge it.", "requires_ack": True})
        if r and r.get("id"):
            for o in others[:3]:
                call(o, "POST", f"/api/policies/{r['id']}/ack", {})
    for o, txt, cat in zip(others, ["A coffee machine on the 3rd floor", "Flexible Fridays in summer", "Bike racks near the entrance",
                                    "A quiet room for focused work"], ["idea", "idea", "problem", "praise"]):
        call(o, "POST", "/api/suggestions", {"text": txt, "category": cat})
    for d, title, kind in [(2, "Weekly sales review", "event"), (4, "Supplier visit — Northwind Freight", "event"), (6, "Quarter-end close", "deadline"),
                           (9, "Training: cyber security basics", "event"), (12, "Board meeting", "event"), (15, "Budget planning", "deadline"),
                           (18, "Team lunch", "event"), (25, "Office closed", "holiday")]:
        call(demo, "POST", "/api/calendar", {"title": title, "day": str(today + dt.timedelta(days=d)), "kind": kind, "site": "All", "note": ""})
    res = []
    for name, kind, cap, feat in [("Meeting room A", "room", 6, "Screen, whiteboard"), ("Meeting room B", "room", 4, "Screen"),
                                  ("Board room", "room", 14, "Video conference, screen"), ("Pool car (Toyota Corolla)", "car", 5, "Fuel card in the glovebox")]:
        r = call(demo, "POST", "/api/bookings/resources", {"name": name, "kind": kind, "site": "Main office", "capacity": cap, "features": feat, "resource_id": 0})
        if r and (r.get("id") or (r.get("resource") or {}).get("id")):
            res.append(r.get("id") or r["resource"]["id"])
    for i, o in enumerate([demo] + others):
        if not res:
            break
        day = dt.datetime.combine(today + dt.timedelta(days=1 + i % 5), dt.time(9 + (i * 2) % 8, 0))   # tomorrow onwards
        call(o, "POST", "/api/bookings", {"resource_id": res[i % len(res)], "title": ["Client call", "Interview", "Sprint planning", "1:1", "Supplier meeting", "Training", "Site visit"][i % 7],
                                          "start": day.isoformat(), "end": (day + dt.timedelta(hours=1)).isoformat(), "attendees": [], "note": ""})
    for i, o in enumerate([demo] + others[:4]):
        s = today + dt.timedelta(days=7 + i * 4)
        call(o, "POST", "/api/leave", {"kind": ["annual", "annual", "sick", "annual", "other"][i], "start": str(s), "end": str(s + dt.timedelta(days=1 + i % 3)), "note": ""})
    for n, comp, purpose, host in [("Jordan Blake", "Contoso Supplies", "Contract review", PEOPLE[0][0]), ("Mia Chen", "Northwind Freight", "Delivery planning", PEOPLE[5][0]),
                                   ("Peter Haas", "Fabrikam Engineering", "Server maintenance", PEOPLE[7][0])]:
        call(demo, "POST", "/api/visitors", {"name": n, "company": comp, "phone": "+1 555 0142", "purpose": purpose, "host": uname(host), "badge": f"V-{rnd.randint(10, 99)}"})
    for n, comp in [("Grace Liu", "Litware Consulting"), ("Tom Reyes", "Adatum Insurance")]:
        call(others[0], "POST", "/api/visitors/expect", {"name": n, "company": comp, "purpose": "Meeting", "when": "Tomorrow 10:00"})
    now = dt.datetime.now().timestamp()
    for d, title in [(3, "Firmware update for the core switch"), (10, "Server patching window"), (17, "Wi-Fi access point replacement")]:
        call(demo, "POST", "/api/maintenance", {"title": title, "note": "Short interruptions possible.", "start": now + d * 86400, "end": now + d * 86400 + 7200, "targets": []})


RECORD = ["/api/me", "/api/announcements", "/api/polls", "/api/kudos", "/api/links", "/api/notes", "/api/policies", "/api/suggestions", "/api/calendar",
          "/api/bookings", "/api/leave", "/api/visitors", "/api/maintenance", "/api/birthdays", "/api/today", "/api/notices", "/api/people?q=",
          "/api/admin/users?q=", "/api/checklist", "/api/runbooks"]


def record(tok, out):
    data = {}
    for p in RECORD:
        r = call(tok, "GET", p)
        if r is not None:
            data["/app" + p] = r
    today = dt.date.today()
    for p in (f"/api/bookings?start={today}&days=14", f"/api/calendar?frm={today - dt.timedelta(days=7)}&to={today + dt.timedelta(days=35)}"):
        r = call(tok, "GET", p)
        if r is not None:
            data["/app" + p] = r
    json.dump(data, open(out, "w"), indent=1)
    print(f"recorded {len(data)} responses -> {out}")


if __name__ == "__main__":
    if os.geteuid() != 0:
        sys.exit("Run as root on the demo server.")
    pw, toks = people_and_sessions()
    seed(toks)
    if "--record" in sys.argv:
        record(toks["demo"], sys.argv[sys.argv.index("--record") + 1])
    with session_scope() as db:                     # the seeding sessions are not needed any more
        for s in db.scalars(select(Session).where(Session.method == "demo-seed")):
            db.delete(s)
    print(f"Demo data ready. Sign in as  demo  /  {pw}")
