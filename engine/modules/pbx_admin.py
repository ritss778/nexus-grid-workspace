# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Phone System console: Grandstream UCM through its HTTPS API (API Settings (New), API user
"Dashboard", credential pbx.env). Overview, extensions (with the matching AD user), live calls, call history, routing.
Changes: rename / DND / out of service / new SIP password / add / delete extensions, hang up a call, click-to-call.
Every change is followed by applyChanges (the UCM only activates configuration after it)."""
import hashlib, json, re, secrets, ssl, string, threading, time, urllib.request
from consoles import ConsoleError, Cache, env_file

cache = Cache(20)
_lock = threading.Lock()
_s = {"cookie": None, "t": 0}
EXT_RE = re.compile(r"^\d{2,6}$")
_ctx = ssl.create_default_context(); _ctx.check_hostname = False; _ctx.verify_mode = ssl.CERT_NONE   # UCM's own certificate (LAN)


def _cfg():
    e = env_file("pbx.env")
    if not e.get("PBX_USER"):
        raise ConsoleError("No PBX API user configured (pbx.env).", 503)
    return e


def _post(body, timeout=25):
    e = _cfg()
    req = urllib.request.Request(e["PBX_URL"].rstrip("/") + "/api", data=json.dumps({"request": body}).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, context=_ctx, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except Exception as ex:
        raise ConsoleError(f"The phone system is not reachable ({type(ex).__name__}).", 503)


def _login():
    e = _cfg()
    ch = _post({"action": "challenge", "user": e["PBX_USER"], "version": "1.0"}).get("response", {}).get("challenge")
    if not ch:
        raise ConsoleError("The phone system refused the API user.", 502)
    r = _post({"action": "login", "user": e["PBX_USER"], "token": hashlib.md5((ch + e["PBX_PASS"]).encode()).hexdigest()})
    if r.get("status") != 0:
        raise ConsoleError(f"The phone system refused the API sign-in (status {r.get('status')}). Check API Settings (New) → user Dashboard.", 502)
    _s.update(cookie=r["response"]["cookie"], t=time.time())


def api(action, **kw):
    with _lock:
        for attempt in (0, 1):
            if not _s["cookie"] or time.time() - _s["t"] > 8 * 60:
                _login()
            r = _post(dict(action=action, cookie=_s["cookie"], **{k: str(v) for k, v in kw.items()}))
            st = r.get("status")
            if st in (-6, -8) and attempt == 0:          # cookie expired / not logged in
                _s["cookie"] = None
                continue
            if st not in (0, None):
                raise ConsoleError(f"Phone system: {action} failed (status {st}){' — this API user may not have that permission' if st == -47 else ''}.", 400 if st != -47 else 403)
            return r.get("response", r)
        raise ConsoleError("Phone system sign-in kept expiring.", 502)


def apply_changes():
    try:
        api("applyChanges")
    except ConsoleError:
        pass


# ------------------------------------------------------------------ AD people (to show who an extension belongs to)
def _ad_people():
    def load():
        import consoles as _c
        c = _c.directory_conn()
        if c is None:
            return []
        c.search(_c.base_dn(), "(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))",
                 attributes=["sAMAccountName", "displayName", "telephoneNumber", "ipPhone", "department", "givenName", "sn"])
        out = [{"login": str(e.sAMAccountName.value or "").lower(), "name": str(e.displayName.value or ""), "dept": str(e.department.value or ""),
                "phones": {str(x).strip() for x in (e.telephoneNumber.values or []) + (e.ipPhone.values or []) if x},
                "first": str(e.givenName.value or "").lower(), "last": str(e.sn.value or "").lower()} for e in c.entries]
        c.unbind()
        return out
    return cache.get("adpeople", load)


def _match(ext, fullname, people):
    hit = next((p for p in people if ext in p["phones"]), None)
    if hit:
        return hit, "phone number in AD"
    words = {w for w in re.sub(r"[^a-z ]", " ", (fullname or "").lower()).split() if len(w) > 2}
    best, score = None, 0
    for p in people:
        n = {w for w in re.sub(r"[^a-z ]", " ", p["name"].lower()).split() if len(w) > 2}
        s = len(words & n)
        if s > score or (s == score and s and p["last"] in words):
            best, score = p, s
    return (best, "name") if best and score >= 2 else (None, "")


# ------------------------------------------------------------------ reads
def _accounts():
    def load():
        r = api("listAccount", item_num=1000, page=1, sidx="extension", sord="asc")
        return r.get("account") or []
    return cache.get("accounts", load)


def _online(a):
    return (a.get("status") or "").lower() not in ("unavailable", "", "unknown")


def _channels():
    b = api("listBridgedChannels").get("channel") or []
    u = api("listUnBridgedChannels").get("channel") or []
    return b, u


def _cdr(hours=24, limit=500):
    """Call records for the last `hours` (the UCM accepts a start time up to 14 days back, no end time)."""
    hours = min(hours, 14 * 24)                     # the UCM refuses start times more than 14 days back (status -26)
    try:
        r = api("cdrapi", format="json", numRecords=1000, startTime=time.strftime("%Y-%m-%dT%H:%M", time.localtime(time.time() - hours * 3600)))
    except ConsoleError as ex:
        if "status -26" in str(ex):
            return []
        raise
    out = []
    for c in r.get("cdr_root") or []:
        m = c.get("main_cdr") or c
        if not m.get("start"):
            continue
        out.append({"src": m.get("src"), "dst": m.get("dst"), "start": m.get("start"), "duration": int(m.get("duration") or 0), "billsec": int(m.get("billsec") or 0),
                    "disposition": m.get("disposition") or ("ANSWERED" if int(m.get("billsec") or 0) > 0 else "NO ANSWER"), "name": m.get("caller_name") or "",
                    "recorded": bool(m.get("recordfiles"))})
    out.sort(key=lambda r: r["start"])
    return out[-limit:]


def overview(q=None):
    def load():
        st, gs = api("getSystemStatus"), api("getSystemGeneralStatus")
        acc = _accounts()
        b, u = _channels()
        cdr = _cdr(24)
        return {"model": gs.get("product-model", "").strip(), "firmware": gs.get("prog-version"), "uptime": st.get("up-time"), "time": st.get("system-time"),
                "mac": st.get("mac"), "serial": st.get("serial-number"),
                "counts": {"extensions": len(acc), "online": sum(_online(a) for a in acc), "calls": len(b), "ringing": len(u),
                           "today": len(cdr), "answered": sum(1 for c in cdr if c["billsec"] > 0), "missed": sum(1 for c in cdr if c["billsec"] == 0),
                           "voicemail": sum(int(a.get("newmsg") or 0) for a in acc)}}
    return cache.get("overview", load)


def extensions(q=None):
    people = []
    try:
        people = _ad_people()
    except Exception:
        pass
    out = []
    for a in _accounts():
        p, how = _match(a["extension"], a.get("fullname"), people)
        out.append({"ext": a["extension"], "name": re.sub(r"^\s*" + re.escape(a["extension"]) + r"\s*[-–]?\s*", "", a.get("fullname") or "").strip(),
                    "fullname": a.get("fullname") or "", "type": a.get("account_type"), "status": a.get("status") or "", "online": _online(a),
                    "addr": a.get("addr") if a.get("addr") not in ("-", None) else "", "oos": a.get("out_of_service") == "yes",
                    "presence": a.get("presence_status"), "vm_new": int(a.get("newmsg") or 0), "vm_old": int(a.get("oldmsg") or 0),
                    "ad": {"login": p["login"], "name": p["name"], "dept": p["dept"], "how": how} if p else None})
    return {"extensions": out, "ad_people": len(people)}


def extension(q):
    ext = q.get("ext", "")
    if not EXT_RE.match(ext):
        raise ConsoleError("Pick an extension.")
    e = api("getSIPAccount", extension=ext).get("extension") or {}
    keep = ["extension", "fullname", "account_type", "dnd", "hasvoicemail", "out_of_service", "presence_status", "permission", "ring_timeout", "max_contacts",
            "auto_record", "call_waiting", "enable_webrtc", "encryption", "nat", "cidnumber", "external_number", "missed_call", "enablehotdesk"]
    return {k: e.get(k) for k in keep}


def calls(q=None):
    b, u = _channels()
    return {"bridged": b, "ringing": u}


def history(q):
    try:
        hours = max(1, min(14 * 24, int(q.get("hours", "24"))))
    except ValueError:
        hours = 24
    rows = _cdr(hours, 2000)
    f = (q.get("q") or "").strip()
    if f:
        rows = [r for r in rows if f in (r["src"] or "") or f in (r["dst"] or "") or f.lower() in r["name"].lower()]
    by_ext = {}
    for r in rows:
        for k in (r["src"], r["dst"]):
            if k and EXT_RE.match(k):
                by_ext[k] = by_ext.get(k, 0) + 1
    return {"rows": rows[-1000:][::-1], "hours": hours, "top": sorted(by_ext.items(), key=lambda x: -x[1])[:12],
            "answered": sum(1 for r in rows if r["billsec"] > 0), "missed": sum(1 for r in rows if r["billsec"] == 0),
            "talk_min": round(sum(r["billsec"] for r in rows) / 60)}


def routing(q=None):
    out = {}
    for k, act, key in (("trunks", "listVoIPTrunk", "voip_trunk"), ("inbound", "listInboundRoute", "inbound_route"), ("outbound", "listOutboundRoute", "outbound_route"),
                        ("ivr", "listIVR", "ivr"), ("queues", "listQueue", "queue")):
        try:
            out[k] = api(act).get(key) or []
        except ConsoleError as e:
            out[k] = {"error": str(e)}
    return out


GET_ROUTES = {"overview": overview, "extensions": extensions, "extension": extension, "calls": calls, "history": history, "routing": routing}


# ------------------------------------------------------------------ changes
def _ext(b):
    ext = str(b.get("ext") or "")
    if not EXT_RE.match(ext):
        raise ConsoleError("Pick an extension.")
    return ext


def _pw(n=14):
    a = string.ascii_letters + string.digits
    return "".join(secrets.choice(a) for _ in range(n - 2)) + secrets.choice("!@#%") + secrets.choice(string.digits)


def ext_update(ctx, b):
    ext = _ext(b)
    ch = {}
    if "fullname" in b:
        ch["fullname"] = str(b["fullname"]).strip()[:64]
    for k in ("dnd", "out_of_service", "hasvoicemail", "call_waiting"):
        if k in b:
            ch[k] = "yes" if b[k] in (True, "yes") else "no"
    if not ch:
        raise ConsoleError("Nothing to change.")
    api("updateSIPAccount", extension=ext, **ch)
    apply_changes(); cache.clear()
    ctx.audit("pbx.ext_update", ext, fields=",".join(ch))
    return {"ok": True}


def ext_secret_reset(ctx, b):
    ext = _ext(b)
    pw = _pw()
    api("updateSIPAccount", extension=ext, secret=pw)
    apply_changes(); cache.clear()
    ctx.audit("pbx.ext_secret_reset", ext)
    return {"ok": True, "secret": pw, "note": "Enter this SIP password on the phone / Wave app. It is not stored by the dashboard."}


def ext_add(ctx, b):
    ext = _ext(b)
    name = str(b.get("fullname") or "").strip()[:64]
    if not name:
        raise ConsoleError("Give the extension a name.")
    if any(a["extension"] == ext for a in _accounts()):
        raise ConsoleError(f"Extension {ext} already exists.")
    pw, vm = _pw(), "".join(secrets.choice(string.digits) for _ in range(6))
    api("addSIPAccount", extension=ext, fullname=name, secret=pw, vmsecret=vm, hasvoicemail="yes", permission="internal-local-national", enable_webrtc="yes")
    apply_changes(); cache.clear()
    ctx.audit("pbx.ext_add", ext, name=name)
    return {"ok": True, "secret": pw, "vm_pin": vm}


def ext_delete(ctx, b):
    ext = _ext(b)
    if str(b.get("confirm") or "") != ext:
        raise ConsoleError("Type the extension number to confirm.")
    api("deleteUser", user_name=ext)
    apply_changes(); cache.clear()
    ctx.audit("pbx.ext_delete", ext)
    return {"ok": True}


def call_hangup(ctx, b):
    ch = str(b.get("channel") or "")
    if not re.match(r"^[A-Za-z0-9/_.@:;-]{3,120}$", ch):
        raise ConsoleError("Pick a call.")
    api("Hangup", channel=ch)
    cache.clear()
    ctx.audit("pbx.hangup", ch)
    return {"ok": True}


def call_dial(ctx, b):
    caller, callee = _ext({"ext": b.get("caller")}), str(b.get("callee") or "")
    if not re.match(r"^[0-9*#+]{2,20}$", callee):
        raise ConsoleError("Enter the number to call.")
    if EXT_RE.match(callee) and len(callee) <= 4:
        api("dialExtension", caller=caller, callee=callee)
    else:
        api("dialOutbound", caller=caller, outbound=callee)
    ctx.audit("pbx.dial", f"{caller}->{callee}")
    return {"ok": True, "note": f"Extension {caller} rings first; when it is answered the PBX calls {callee}."}


def refresh(ctx, b):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"ext_update": ext_update, "ext_secret_reset": ext_secret_reset, "ext_add": ext_add, "ext_delete": ext_delete,
               "call_hangup": call_hangup, "call_dial": call_dial, "refresh": refresh}
