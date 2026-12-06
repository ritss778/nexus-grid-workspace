# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""New-joiner onboarding: HR invites → the joiner fills a form from a private link → HR completes it (username from
live AD suggestions, company, department, e-mail type, devices, access) → "Send final" queues the automation, which
ga-onboard-runner (root, system/sbin) carries out: AD account in the right OU + groups, HR ticket + IT tasks,
Snipe-IT user, Vault invite. HR sees every step's result and the first password (shown once).

  /portal/join/<token>            public form (no sign-in; the token is the key, 14 days, used once)
  /portal/join/<token>/api        GET prefill · POST submit
  /portal/onboard                 HR app (HR = SG-Dept-HR, SG-HR-*, or IT administrators)
  /portal/onboard/api/...         list · new · save · final · cancel · suggest · reveal
State: $STATE_DIRECTORY/onboard.json (records), onboard-queue/<id>.json (jobs for the runner), onboard-results/<id>.json."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import hmac, json, os, re, secrets, threading, time, unicodedata, urllib.request

STATE = os.environ.get("STATE_DIRECTORY", "/var/lib/dash-portal")
FILE = os.path.join(STATE, "onboard.json")
QUEUE = os.path.join(STATE, "onboard-queue")
RESULTS = os.path.join(STATE, "onboard-results")
HERE = os.path.dirname(os.path.abspath(__file__))
TTL = 14 * 86400
_lock = threading.RLock()
RETAIN_DAYS = 90            # personal details of finished / cancelled records are wiped after this many days (names and the account stay)
SECRET_DAYS = 7             # a first password or VPN key nobody collected is wiped after this many days
_TK = secrets.token_bytes(16)
KEEP_FIELDS = {"first_name", "last_name", "preferred_name", "start_date"}


def _stamp():
    """Signed time stamp handed to the public form; the send button is only accepted a few seconds later (bots answer instantly)."""
    t = str(int(time.time()))
    return t + "." + hmac.new(_TK, t.encode(), "sha256").hexdigest()[:24]


def _stamp_ok(v):
    try:
        t, sig = str(v).split(".", 1)
        if not hmac.compare_digest(sig, hmac.new(_TK, t.encode(), "sha256").hexdigest()[:24]):
            return False
        return 4 <= time.time() - int(t) <= 6 * 3600
    except Exception:
        return False


def _retention(d):
    """Wipe what is no longer needed. Runs at most once a day; returns True when it changed something."""
    now = int(time.time()); changed = False
    for r in d.values():
        fin = (r.get("finalised") or {}).get("at") or r.get("created") or now
        if r.get("status") in ("done", "done-with-issues", "cancelled", "failed") and now - fin > RETAIN_DAYS * 86400 and not r.get("purged"):
            j = r.get("joiner") or {}
            r["joiner"] = {k: v for k, v in j.items() if k in KEEP_FIELDS}
            inv = r.get("invite") or {}; inv.pop("personal_email", None); r["invite"] = inv
            r["purged"] = now; changed = True
        if (r.get("secret") or r.get("secret_vpn")) and now - fin > SECRET_DAYS * 86400:
            r.pop("secret", None); r.pop("secret_vpn", None); changed = True
    return changed
LDAP_TAKEN = None            # set by portal.py: fn(list of names) -> set of names already used in AD
LDAP_SAME_PERSON = None      # set by the engine: fn(first, last, display, employee_id, username) -> ["Name (login, created …)", …]
PUBLIC = _NS.public_url
_ST = _NS.structure
# all of this comes from settings.json (written by nexus-setup; editable later)
COMPANIES = {**{d["key"]: d.get("label", d["key"]) for d in _ST.get("divisions", [])}, "head": f"{_NS.org_short} (head office)"}
DEPTS = [d["key"] for d in _ST.get("departments", [])] + ["other"]
DEPT_LABEL = {**{d["key"]: d.get("label", d["key"]) for d in _ST.get("departments", [])}, "other": "Other"}
EMAIL = {**{m["key"]: (m.get("label") or f"Mailbox @{m['domain']}", m["domain"]) for m in _NS.data.get("mail_domains", [])},
         "corp": ("Directory account only (no mailbox)", _NS.get("directory", "REALM")), "none": ("No computer account", "")}
DEVICES = ["Laptop", "Desktop", "Mobile phone", "Tablet", "Headset"]
ACCESS = ["ERP", "VPN", "Shared folders", "CCTV", "Door access card", "Vault"]
LOCATIONS = list(_ST.get("locations", [])) + ["Remote / field"]
SOFTWARE = list(_NS.data.get("onboarding_software") or ["Microsoft Office", "Adobe Acrobat", "VPN client", "Remote desktop client"])
EXTRAS = ["Desk phone extension", "Company SIM", "Business cards", "Uniform / PPE", "Parking", "ID card"]
JOINER_FIELDS = {"first_name": 60, "last_name": 60, "preferred_name": 60, "personal_email": 120, "mobile": 40, "date_of_birth": 10,
                 "nationality": 60, "address": 300, "emergency_name": 100, "emergency_phone": 40, "start_date": 10, "notes": 1000,
                 "emergency_relation": 40, "blood_group": 5, "education": 120, "previous_employer": 120, "languages": 120,
                 "shirt_size": 6, "shoe_size": 6, "dietary": 120}
REQUIRED = ["first_name", "last_name", "personal_email", "mobile"]
USER_RE = re.compile(r"^[a-z][a-z0-9._-]{1,19}$")
_fails = {}
LINKS_FILE = os.path.join(STATE, "onboard-links.json")
# what HR may choose when reviewing a request (the DC script enforces the same limits again; administrator groups are NEVER offered here)
_R = _NS.roles
_first = lambda k: (_R.get(k) or [""])[0]
DASH_LEVELS = {"": "No workspace access", "general": f"Standard — everyday workspace ({_first('staff_groups') or 'staff'})",
               "viewer": f"Read-only viewer ({_first('viewer_groups') or 'viewers'})", "siteadmin": f"Site administrator ({_first('siteadmin_groups') or 'site admins'})"}
DASH_GROUP = {k: g for k, g in (("general", _first("staff_groups")), ("viewer", _first("viewer_groups")), ("siteadmin", _first("siteadmin_groups"))) if g}
GROUP_CHOICES = (  # (group, label, category) — administrator groups are NEVER offered here
    [(d["group"], f"Department: {d.get('label', d['key'])}", "Departments") for d in _ST.get("departments", []) if d.get("group")]
    + [(g, f"Division: {d.get('label', d['key'])}", "Divisions") for d in _ST.get("divisions", []) for g in d.get("groups", [])]
    + [tuple(x) for x in _NS.data.get("onboarding_groups", [])])
GROUP_OK = {g for g, _, _ in GROUP_CHOICES}
OU_CHOICES = ([(f"Staff — {d.get('label', d['key'])}", d["ou_dn"]) for d in _ST.get("divisions", []) if d.get("ou_dn")]
              + [tuple(x) for x in _NS.data.get("onboarding_ous", [])])      # (label, DN under the domain root)
OU_OK = {d for _, d in OU_CHOICES}
PRESETS_FILE = os.path.join(STATE, "onboard-presets.json")
BUILTIN_PRESETS = [   # role profiles: pick one and the review form fills itself in (add your own on the onboarding page)
    {"id": "b-office", "name": "Office staff", "builtin": True, "dept": "other", "dash": "general", "groups": [], "access": ["Shared folders", "Vault"],
     "devices": ["Laptop"], "software": ["Microsoft Office"], "email": "corp"},
    {"id": "b-manager", "name": "Manager", "builtin": True, "dept": "other", "dash": "general", "groups": [], "access": ["VPN", "Vault", "Shared folders"],
     "devices": ["Laptop", "Mobile phone"], "software": ["Microsoft Office"], "email": "corp"},
    {"id": "b-field", "name": "Field staff", "builtin": True, "dept": "other", "dash": "general", "groups": [], "access": ["VPN"],
     "devices": ["Mobile phone"], "software": [], "email": "corp"},
]


def _presets_user():
    try:
        d = json.load(open(PRESETS_FILE))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def presets():
    return BUILTIN_PRESETS + sorted(_presets_user().values(), key=lambda p: p.get("name", "").lower())


def _clean_preset(b):
    return {"dept": b.get("dept") if b.get("dept") in DEPTS else "", "title": _clean(b.get("title"), 80), "dash": b.get("dash") if b.get("dash") in DASH_GROUP else "",
            "groups": [x for x in b.get("groups") or [] if x in GROUP_OK], "access": [x for x in b.get("access") or [] if x in ACCESS], "devices": [x for x in b.get("devices") or [] if x in DEVICES],
            "software": [x for x in b.get("software") or [] if x in SOFTWARE], "extras": [x for x in b.get("extras") or [] if x in EXTRAS], "email": b.get("email") if b.get("email") in EMAIL else "corp",
            "ou": b.get("ou") if b.get("ou") in OU_OK else ""}
OPEN_FIELDS = {"request_company": 60, "request_department": 80, "request_title": 80, "request_manager": 80, "request_access": 600}
JOINER_FIELDS.update(OPEN_FIELDS)


# ------------------------------------------------------------------ storage
def _load():
    try:
        d = json.load(open(FILE))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _save(d):
    os.makedirs(STATE, exist_ok=True)
    tmp = FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=1)
    os.replace(tmp, FILE)


def _merge_results(d):
    """Pick up what the runner finished since last time."""
    changed = False
    if os.path.isdir(RESULTS):
        for fn in os.listdir(RESULTS):
            rid = fn[:-5]
            if not fn.endswith(".json") or rid not in d:
                continue
            try:
                r = json.load(open(os.path.join(RESULTS, fn)))
            except Exception:
                continue
            d[rid]["job"] = r
            d[rid]["status"] = r.get("status", d[rid]["status"])
            if r.get("password"):
                d[rid]["secret"] = r.pop("password")
                d[rid]["job"] = r
            if r.get("vpn_key"):
                d[rid]["secret_vpn"] = r.pop("vpn_key")
                d[rid]["job"] = r
            os.remove(os.path.join(RESULTS, fn))
            changed = True
    return changed


_last_retention = [0.0]


def records():
    with _lock:
        d = _load()
        ch = _merge_results(d)
        if time.time() - _last_retention[0] > 6 * 3600:
            _last_retention[0] = time.time()
            ch = _retention(d) or ch
        if ch:
            _save(d)
        return d


def _put(rec):
    with _lock:
        d = _load()
        _merge_results(d)
        d[rec["id"]] = rec
        _save(d)


# ------------------------------------------------------------------ who
def is_hr(sess):
    if not sess:
        return False
    gl = {g.lower() for g in sess.get("g") or []}
    return sess.get("r") == "admin" or "sg-dept-hr" in gl or any(g.startswith("sg-hr-") for g in gl)


def _clean(v, n):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", str(v or "")).strip()[:n]


def _ascii(s):
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower())


def suggestions(first, last, n=6):
    """Username ideas in the organisation's style (first initial + surname, like amorgan), only ones nobody has in AD."""
    f, l = _ascii(first), _ascii(last.split()[-1] if last else "")
    if not f:
        return []
    c = []
    for x in ([f[0] + l, f[:2] + l, f + l[:1], f + "." + l, f + l, f[0] + "." + l, l + f[0]] if l else [f, f + "1"]) + [f[0] + l + str(i) for i in range(2, 6)]:
        x = x[:20].strip(".")
        if USER_RE.match(x) and x not in c:
            c.append(x)
    taken = LDAP_TAKEN(c) if LDAP_TAKEN else set()
    pend = {r.get("hr", {}).get("username") for r in records().values() if r["status"] in ("final", "running")}
    return [x for x in c if x not in taken and x not in pend][:n]


# ------------------------------------------------------------------ sharable (open) links
def _links():
    try:
        d = json.load(open(LINKS_FILE))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _links_save(d):
    os.makedirs(STATE, exist_ok=True)
    tmp = LINKS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=1)
    os.replace(tmp, LINKS_FILE)


def link_for(token):
    for l in _links().values():
        if hmac.compare_digest(l.get("token", ""), token):
            return l
    return None


def link_ok(l):
    return bool(l) and l.get("active") and l["expires"] > time.time() and l.get("uses", 0) < l.get("max", 50)


def link_view(l):
    return {"id": l["id"], "label": l.get("label", ""), "company": l.get("company", ""), "created": l["created"], "by": l["by"], "by_name": l.get("by_name", ""), "expires": l["expires"], "max": l.get("max", 50),
            "uses": l.get("uses", 0), "active": bool(l.get("active")) and l["expires"] > time.time() and l.get("uses", 0) < l.get("max", 50), "disabled": not l.get("active"), "link": f"{PUBLIC}/portal/join/{l['token']}"}


# ------------------------------------------------------------------ views
def public_view(r):
    return {"company": COMPANIES.get(r["invite"].get("company"), ""), "hr": r["by_name"], "name": r["invite"].get("name", ""),
            "start_date": r["invite"].get("start_date", ""), "expires": r["expires"], "submitted": r["status"] != "invited",
            "fields": list(JOINER_FIELDS), "required": REQUIRED}


def hr_view(r):
    out = {k: r.get(k) for k in ("id", "created", "by", "by_name", "invite", "expires", "status", "joiner", "hr", "submitted", "finalised", "job", "bypass", "link")}
    out["link"] = f"{PUBLIC}/portal/join/{r['token']}" if r["status"] == "invited" else ""
    out["has_secret"] = bool(r.get("secret") or r.get("secret_vpn"))
    return out


def lookups():
    return {"companies": COMPANIES, "depts": [[d, DEPT_LABEL[d]] for d in DEPTS], "email": {k: v[0] for k, v in EMAIL.items()},
            "devices": DEVICES, "access": ACCESS, "locations": LOCATIONS, "software": SOFTWARE, "extras": EXTRAS,
            "groups": [[g, l, c] for g, l, c in GROUP_CHOICES], "dash": DASH_LEVELS, "presets": presets(), "ous": [[l, d] for l, d in OU_CHOICES]}


# ------------------------------------------------------------------ HTTP (called from portal.py)
def handle(h, method, path, q, sess, csrf_ok, log):
    """h = the portal request handler. Returns True when the path was ours."""
    m = re.match(r"^/portal/join/([A-Za-z0-9_-]{20,64})(/api)?/?$", path)
    if m:
        return _public(h, method, m.group(1), bool(m.group(2)), log)
    if not path.startswith("/portal/onboard"):
        return False
    if path in ("/portal/onboard", "/portal/onboard/"):
        if not sess:
            h.send(302, headers=[("Location", "/login?next=/portal/onboard")]); return True
        if not is_hr(sess) and sess.get("r") != "viewer":
            h.send(403, b"Only HR and IT can open onboarding.", "text/plain"); return True
        h.send(200, open(os.path.join(HERE, "onboard.html"), "rb").read(), headers=[
            ("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'"),
            ("X-Frame-Options", "SAMEORIGIN"), ("Cache-Control", "no-store")]); return True
    viewer = bool(sess) and sess.get("r") == "viewer" and not is_hr(sess)
    if not is_hr(sess) and not viewer:
        h.ad_json(403, {"error": "Only HR and IT can do this."}); return True
    act = path[len("/portal/onboard/api/"):] if path.startswith("/portal/onboard/api/") else ""
    if viewer and method != "GET":
        h.ad_json(403, {"error": "Owners have read-only access — HR or IT makes the changes."}); return True
    if method == "GET":
        if act == "list":
            h.ad_json(200, {"items": sorted((hr_view(r) for r in records().values()), key=lambda r: -r["created"]), "lookups": lookups(),
                            "links": sorted((link_view(l) for l in _links().values()), key=lambda l: -l["created"]), "csrf": sess.get("csrf"), "me": sess["u"]}); return True
        if act == "suggest":
            h.ad_json(200, {"names": suggestions(q.get("first", [""])[0][:60], q.get("last", [""])[0][:60])}); return True
        h.ad_json(404, {"error": "Unknown."}); return True
    if not csrf_ok:
        h.ad_json(403, {"error": "Security token mismatch. Reload the page."}); return True
    try:
        n = int(h.headers.get("Content-Length", 0) or 0)
        assert n <= 20000
        b = json.loads(h.rfile.read(n) or b"{}")
    except Exception:
        h.ad_json(400, {"error": "Bad request."}); return True
    try:
        res = _hr_post(act, b, sess, log, h.ip())
    except ValueError as e:
        h.ad_json(400, {"error": str(e)}); return True
    h.ad_json(200, res); return True


def _hr_post(act, b, sess, log, ip):
    d = records()
    if act == "new":
        name = _clean(b.get("name"), 120)
        comp = b.get("company") if b.get("company") in COMPANIES else ""
        sd = _clean(b.get("start_date"), 10)
        if sd and not re.match(r"^\d{4}-\d{2}-\d{2}$", sd):
            raise ValueError("Start date must be a date.")
        r = {"id": secrets.token_hex(6), "token": secrets.token_urlsafe(32), "created": int(time.time()), "by": sess["u"], "by_name": sess.get("n") or sess["u"],
             "invite": {"name": name, "company": comp, "start_date": sd, "personal_email": _clean(b.get("personal_email"), 120)},
             "expires": int(time.time()) + TTL, "status": "invited", "joiner": {}, "hr": {}}
        _put(r)
        log("onboard_invite", user=sess["u"], ip=ip, target=name or r["id"])
        return hr_view(r)
    if act == "link_new":
        lid = secrets.token_hex(5)
        days = max(1, min(180, int(b.get("days") or 30))); mx = max(1, min(500, int(b.get("max") or 50)))
        comp = b.get("company") if b.get("company") in COMPANIES else ""
        l = {"id": lid, "token": secrets.token_urlsafe(32), "label": _clean(b.get("label"), 80) or "Account request link", "company": comp, "created": int(time.time()), "by": sess["u"], "by_name": sess.get("n") or sess["u"],
             "expires": int(time.time()) + days * 86400, "max": mx, "uses": 0, "active": True}
        ls = _links(); ls[lid] = l; _links_save(ls)
        log("onboard_link_new", user=sess["u"], ip=ip, target=lid, label=l["label"])
        return link_view(l)
    if act in ("link_off", "link_on", "link_delete"):
        ls = _links(); l = ls.get(str(b.get("link_id") or ""))
        if not l:
            raise ValueError("Link not found.")
        if act == "link_delete":
            del ls[l["id"]]
        else:
            l["active"] = act == "link_on"
        _links_save(ls)
        log("onboard_" + act, user=sess["u"], ip=ip, target=l["id"])
        return {"ok": True}
    if act == "preset_save":
        name = _clean(b.get("name"), 60)
        if len(name) < 2:
            raise ValueError("Give the preset a name.")
        ps = _presets_user(); pid = "u-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:30]
        ps[pid] = {"id": pid, "name": name, "builtin": False, **_clean_preset(b.get("preset") or {})}
        os.makedirs(STATE, exist_ok=True)
        with open(PRESETS_FILE + ".tmp", "w") as f:
            json.dump(ps, f, indent=1)
        os.replace(PRESETS_FILE + ".tmp", PRESETS_FILE)
        log("onboard_preset_save", user=sess["u"], ip=ip, target=pid)
        return {"ok": True, "presets": presets()}
    if act == "preset_delete":
        ps = _presets_user(); pid = str(b.get("id") or "")
        if pid not in ps:
            raise ValueError("That preset can't be deleted.")
        del ps[pid]
        with open(PRESETS_FILE + ".tmp", "w") as f:
            json.dump(ps, f, indent=1)
        os.replace(PRESETS_FILE + ".tmp", PRESETS_FILE)
        log("onboard_preset_delete", user=sess["u"], ip=ip, target=pid)
        return {"ok": True, "presets": presets()}
    if act == "import":                                   # a pasted list of people -> one request each, ready to review
        rows = b.get("rows") or []
        if not isinstance(rows, list) or not rows or len(rows) > 100:
            raise ValueError("Paste between 1 and 100 people.")
        made = []
        by_label = {v.lower(): k for k, v in COMPANIES.items()}
        for x in rows:
            first, last = _clean(x.get("first_name"), 60), _clean(x.get("last_name"), 60)
            if not first or not last:
                continue
            co = str(x.get("company") or "").strip().lower()
            co = co if co in COMPANIES else by_label.get(co, next((k for k in COMPANIES if k in co), ""))
            dept = next((d for d in DEPTS if d.lower() == str(x.get("dept") or "").strip().lower() or DEPT_LABEL[d].lower() == str(x.get("dept") or "").strip().lower()), "")
            sd = _clean(x.get("start_date"), 10); sd = sd if re.match(r"^\d{4}-\d{2}-\d{2}$", sd) else ""
            em = _clean(x.get("personal_email"), 120)
            now = int(time.time()); rid = secrets.token_hex(6)
            j = {k: "" for k in JOINER_FIELDS}; j.update({"first_name": first, "last_name": last, "personal_email": em, "start_date": sd})
            rec = {"id": rid, "token": secrets.token_urlsafe(32), "created": now, "by": sess["u"], "by_name": sess.get("n") or sess["u"], "invite": {"name": f"{first} {last}", "company": co, "start_date": sd, "personal_email": em},
                   "expires": now + TTL, "status": "submitted", "joiner": j, "hr": {"company": co, "dept": dept, "title": _clean(x.get("title"), 80), "email": "corp", "access": ["Vault"]}, "submitted": now, "imported": True}
            _put(rec); made.append(rid)
        log("onboard_import", user=sess["u"], ip=ip, target=str(len(made)))
        return {"ok": True, "created": len(made)}
    if act == "extend":
        r0 = d.get(str(b.get("id") or ""))
        if not r0 or r0["status"] != "invited":
            raise ValueError("Only an unused invitation can be extended.")
        r0["expires"] = max(r0["expires"], int(time.time())) + 7 * 86400; _put(r0)
        log("onboard_extend", user=sess["u"], ip=ip, target=r0["id"])
        return hr_view(r0)
    if act == "direct":                                  # an administrator creates the account at once, without the joiner form or a second reviewer
        if sess.get("r") != "admin":
            raise ValueError("Only IT administrators can create an account without the form.")
        first, last = _clean(b.get("first_name"), 60), _clean(b.get("last_name"), 60)
        asked, why = _clean(b.get("requested_by"), 100), _clean(b.get("reason"), 300)
        if not first or not last:
            raise ValueError("Enter the first and last name.")
        if len(asked) < 2:
            raise ValueError("Say who asked for this account (it is kept in the record).")
        rid = secrets.token_hex(6); now = int(time.time())
        j = {k: "" for k in JOINER_FIELDS}
        j.update({"first_name": first, "last_name": last, "personal_email": _clean(b.get("personal_email"), 120), "mobile": _clean(b.get("mobile"), 40), "start_date": _clean(b.get("start_date"), 10)})
        rec = {"id": rid, "token": secrets.token_urlsafe(32), "created": now, "by": sess["u"], "by_name": sess.get("n") or sess["u"],
               "invite": {"name": f"{first} {last}", "company": (b.get("hr") or {}).get("company", ""), "start_date": j["start_date"], "personal_email": j["personal_email"]},
               "expires": now + TTL, "status": "submitted", "joiner": j, "hr": {}, "submitted": now, "bypass": {"requested_by": asked, "reason": why, "by": sess["u"], "at": now}}
        _put(rec)
        log("onboard_direct", user=sess["u"], ip=ip, target=rid, requested_by=asked, reason=why[:120], username=(b.get("hr") or {}).get("username", ""))
        try:
            return _hr_post("final", {"id": rid, "hr": b.get("hr") or {}}, sess, log, ip)
        except ValueError:
            rec["status"] = "cancelled"; rec["token"] = secrets.token_urlsafe(32); _put(rec)      # nothing half-made is left in the list
            raise
    rid = str(b.get("id") or "")
    r = d.get(rid)
    if not r:
        raise ValueError("Not found.")
    if act == "cancel":
        if r["status"] in ("running",):
            raise ValueError("It's running — wait for it to finish.")
        r["status"] = "cancelled"; r["token"] = secrets.token_urlsafe(32); _put(r)
        log("onboard_cancel", user=sess["u"], ip=ip, target=rid)
        return hr_view(r)
    if act == "reveal":                           # the first password, once
        with _lock:
            d = records()
            r = d.get(rid)
            if not r:
                raise ValueError("Unknown record.")
            s, vk = r.pop("secret", None), r.pop("secret_vpn", None)
            _put(r)
        log("onboard_reveal", user=sess["u"], ip=ip, target=rid)
        if not s and not vk:
            raise ValueError("The password was already shown (or none was made). Reset it in AD Manager if needed.")
        return {"password": s, "username": r.get("hr", {}).get("username"), "vpn_key": vk, "name": r.get("invite", {}).get("name", ""), "company": COMPANIES.get(r.get("hr", {}).get("company"), ""), "email": r.get("hr", {}).get("email")}
    if act in ("save", "final"):
        if r["status"] not in ("submitted", "ready", "failed", "stopped-duplicate"):
            raise ValueError("The joiner hasn't sent the form yet." if r["status"] == "invited" else "This one can't be changed any more.")
        hb = b.get("hr") or {}
        hr = {"company": hb.get("company") if hb.get("company") in COMPANIES else "",
              "dept": hb.get("dept") if hb.get("dept") in DEPTS else "",
              "title": _clean(hb.get("title"), 80), "manager": _clean(hb.get("manager"), 40).lower(),
              "employment": _clean(hb.get("employment"), 40), "start_date": _clean(hb.get("start_date"), 10),
              "email": hb.get("email") if hb.get("email") in EMAIL else "corp", "username": _clean(hb.get("username"), 20).lower(),
              "devices": [x for x in hb.get("devices") or [] if x in DEVICES], "access": [x for x in hb.get("access") or [] if x in ACCESS],
              "notes": _clean(hb.get("notes"), 1000),
              "employee_id": _clean(hb.get("employee_id"), 30), "location": hb.get("location") if hb.get("location") in LOCATIONS else "",
              "shift": _clean(hb.get("shift"), 60), "probation_end": _clean(hb.get("probation_end"), 10), "cost_center": _clean(hb.get("cost_center"), 40),
              "buddy": _clean(hb.get("buddy"), 40).lower(), "first_day_time": _clean(hb.get("first_day_time"), 5),
              "software": [x for x in hb.get("software") or [] if x in SOFTWARE], "extras": [x for x in hb.get("extras") or [] if x in EXTRAS],
              "ou": hb.get("ou") if hb.get("ou") in OU_OK else "", "groups": [x for x in hb.get("groups") or [] if x in GROUP_OK],
              "dash": hb.get("dash") if hb.get("dash") in DASH_GROUP else "",
              "not_duplicate": bool(hb.get("not_duplicate"))}     # the reviewer confirmed: a different person with the same name
        r["hr"] = hr
        if act == "save":
            r["status"] = "submitted"; _put(r); return hr_view(r)
        # final checks
        if not hr["company"] or not hr["dept"]:
            raise ValueError("Choose the company and the department.")
        if hr["email"] != "none":
            if not USER_RE.match(hr["username"]):
                raise ValueError("Pick a username (letters, numbers, dot; up to 20).")
            if LDAP_TAKEN and LDAP_TAKEN([hr["username"]]):
                raise ValueError(f"“{hr['username']}” already exists in AD — pick another suggestion.")
            if LDAP_SAME_PERSON and not hr["not_duplicate"]:
                jo = r.get("joiner") or {}
                first, last = jo.get("first_name", ""), jo.get("last_name", "")
                display = f"{jo.get('preferred_name') or first} {last}".strip()
                try:
                    dup = LDAP_SAME_PERSON(first, last, display, hr.get("employee_id", ""), hr["username"])
                except Exception:
                    dup = []                                   # the runner checks again before it creates anything
                if dup:
                    raise ValueError("POSSIBLE_DUPLICATE: " + display + " may already have an account: " + "; ".join(dup[:4]) +
                                     ". If this is a different person, tick “This is a different person” and approve again.")
        r["status"] = "final"; r["finalised"] = {"by": sess["u"], "by_name": sess.get("n") or sess["u"], "at": int(time.time())}
        job = {"id": rid, "hr_user": sess["u"], "hr_name": sess.get("n") or sess["u"], "inviter": r["by"], "joiner": r["joiner"], "hr": hr,
               "dept_label": DEPT_LABEL.get(hr["dept"], hr["dept"]), "company_label": COMPANIES.get(hr["company"], ""),
               "email_domain": EMAIL[hr["email"]][1], "email_label": EMAIL[hr["email"]][0], "bypass": r.get("bypass")}
        os.makedirs(QUEUE, exist_ok=True)
        tmp = os.path.join(QUEUE, rid + ".tmp")
        with open(tmp, "w") as f:
            json.dump(job, f)
        os.replace(tmp, os.path.join(QUEUE, rid + ".json"))
        r["job"] = {"status": "queued", "steps": []}
        _put(r)
        log("onboard_final", user=sess["u"], ip=ip, target=rid, username=hr["username"])
        return hr_view(r)
    raise ValueError("Unknown action.")


def _public(h, method, token, api, log):
    ip = h.ip()
    if _fails.get(ip, (0, 0))[0] > 20 and time.time() - _fails[ip][1] < 900:
        h.send(429, b"Too many attempts. Try again later.", "text/plain"); return True
    lk = link_for(token)
    if lk is not None:
        return _public_open(h, method, lk, api, log, ip)
    r = next((x for x in records().values() if hmac.compare_digest(x.get("token", ""), token)), None)
    if not r or r["status"] == "cancelled" or r["expires"] < time.time():
        c = _fails.get(ip, (0, time.time())); _fails[ip] = (c[0] + 1, time.time())
        if api:
            h.ad_json(404, {"error": "This link isn't valid any more. Ask HR for a new one."})
        else:
            h.send(404, open(os.path.join(HERE, "join.html"), "rb").read())
        return True
    if not api:
        h.send(200, open(os.path.join(HERE, "join.html"), "rb").read(), headers=[
            ("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'"),
            ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"), ("Cache-Control", "no-store"), ("X-Robots-Tag", "noindex")]); return True
    if method == "GET":
        h.ad_json(200, public_view(r)); return True
    if r["status"] != "invited":
        h.ad_json(409, {"error": "This form was already sent. Thank you!"}); return True
    try:
        n = int(h.headers.get("Content-Length", 0) or 0)
        assert n <= 12000
        b = json.loads(h.rfile.read(n) or b"{}")
    except Exception:
        h.ad_json(400, {"error": "Bad request."}); return True
    j = {k: _clean(b.get(k), mx) for k, mx in JOINER_FIELDS.items()}
    miss = [k for k in REQUIRED if not j[k]]
    if miss:
        h.ad_json(400, {"error": "Please fill in: " + ", ".join(m.replace("_", " ") for m in miss)}); return True
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", j["personal_email"]):
        h.ad_json(400, {"error": "That e-mail address doesn't look right."}); return True
    for k in ("date_of_birth", "start_date"):
        if j[k] and not re.match(r"^\d{4}-\d{2}-\d{2}$", j[k]):
            j[k] = ""
    r["joiner"] = j; r["status"] = "submitted"; r["submitted"] = int(time.time())
    r["token"] = secrets.token_urlsafe(32)                 # used once
    _put(r)
    log("onboard_submitted", user="-", ip=ip, target=r["id"])
    _tell_hr(r)
    h.ad_json(200, {"ok": True}); return True


_open_hits = {}


def _public_open(h, method, lk, api, log, ip):
    """The reusable link: every person who fills it in becomes their own request for HR/IT to review."""
    page = lambda code: h.send(code, open(os.path.join(HERE, "join.html"), "rb").read(), headers=[
        ("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"),
        ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"), ("Cache-Control", "no-store"), ("X-Robots-Tag", "noindex")])
    if not api:
        page(200 if link_ok(lk) else 404); return True
    if not link_ok(lk):
        h.ad_json(404, {"error": "This link isn't valid any more. Ask for a new one."}); return True
    if method == "GET":
        h.ad_json(200, {"company": COMPANIES.get(lk.get("company"), ""), "hr": lk.get("by_name", ""), "name": "", "start_date": "", "expires": lk["expires"], "submitted": False, "open": True, "t": _stamp(),
                        "label": lk.get("label", ""), "companies": COMPANIES, "fields": list(JOINER_FIELDS), "required": REQUIRED}); return True
    now = time.time(); hits = [t for t in _open_hits.get(ip, []) if now - t < 3600]
    if len(hits) >= 5:
        h.ad_json(429, {"error": "Too many requests from this address. Try again later."}); return True
    try:
        n = int(h.headers.get("Content-Length", 0) or 0)
        assert n <= 14000
        b = json.loads(h.rfile.read(n) or b"{}")
    except Exception:
        h.ad_json(400, {"error": "Bad request."}); return True
    if b.get("website"):                                   # hidden field: only bots fill it
        h.ad_json(200, {"ok": True}); return True
    if not _stamp_ok(b.get("t")):
        h.ad_json(400, {"error": "Please wait a few seconds and press Send again (or reload the page)."}); return True
    j = {k: _clean(b.get(k), mx) for k, mx in JOINER_FIELDS.items()}
    miss = [k for k in REQUIRED if not j[k]]
    if miss:
        h.ad_json(400, {"error": "Please fill in: " + ", ".join(m.replace("_", " ") for m in miss)}); return True
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", j["personal_email"]):
        h.ad_json(400, {"error": "That e-mail address doesn't look right."}); return True
    for k in ("date_of_birth", "start_date"):
        if j[k] and not re.match(r"^\d{4}-\d{2}-\d{2}$", j[k]):
            j[k] = ""
    recs = records()
    if any(x.get("link") == lk["id"] and x.get("joiner", {}).get("personal_email", "").lower() == j["personal_email"].lower() and now - x.get("submitted", 0) < 30 * 86400 for x in recs.values()):
        h.ad_json(200, {"ok": True}); return True          # the same person pressing send twice
    _open_hits[ip] = hits + [now]
    rid = secrets.token_hex(6)
    r = {"id": rid, "token": secrets.token_urlsafe(32), "created": int(now), "by": lk["by"], "by_name": lk.get("by_name") or lk["by"], "link": lk["id"],
         "invite": {"name": f"{j['first_name']} {j['last_name']}".strip(), "company": lk.get("company", ""), "start_date": j.get("start_date", ""), "personal_email": j["personal_email"]},
         "expires": int(now) + TTL, "status": "submitted", "joiner": j, "hr": {}, "submitted": int(now)}
    _put(r)
    with _lock:
        ls = _links()
        if lk["id"] in ls:
            ls[lk["id"]]["uses"] = ls[lk["id"]].get("uses", 0) + 1; _links_save(ls)
    log("onboard_request", user="-", ip=ip, target=rid, link=lk["id"])
    _tell_hr(r)
    h.ad_json(200, {"ok": True}); return True


def _tell_hr(r):
    """A task for the HR person who sent the link (pops up on their dashboard)."""
    j = r["joiner"]
    body = {"to": r["by"], "title": (f"Account request: {j.get('first_name')} {j.get('last_name')} — review, choose groups and permissions, then send final" if r.get("link") else f"New joiner form filled: {j.get('first_name')} {j.get('last_name')} — review and send final"),
            "body": "Open Onboarding in the dashboard (HR → Onboard a new joiner) to complete it.", "due": ""}
    try:
        req = urllib.request.Request("http://127.0.0.1:8098/tickets/api/task", data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-GA-Tix": "1", "X-Dash-User": r["by"], "X-Dash-Name": r["by_name"], "X-Dash-Role": ""})
        urllib.request.urlopen(req, timeout=20).read()
    except Exception:
        pass
