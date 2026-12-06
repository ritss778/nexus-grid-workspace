# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Vault console: full control of Vaultwarden
through its admin API. Users (invite, resend invite, enable / disable, sign out everywhere, reset two-step login, unlink
SSO, delete, organisation role), organisations (list, members, delete), server settings (sign-ups, invitations, hints,
Send, emergency access, icons, trash, events, SSO-only …), diagnostics, database backup.

The admin token is the credential `vault_admin_token` (only its Argon2 hash is in Vaultwarden's config). Vaultwarden
rate-limits admin sign-ins, so one admin session (cookie VW_ADMIN) is kept and reused until it expires.
The server's self-signed certificate is pinned (SHA-256 below)."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import calendar, hashlib, http.client, json, re, socket, ssl, threading, time, urllib.parse
from consoles import ConsoleError, Cache, need

HOST, PORT = (lambda u: (u.hostname or "", u.port or (443 if u.scheme == "https" else 80)))(__import__("urllib.parse").parse.urlparse(_NS.get("vault", "VAULT_INTERNAL_URL") or _NS.url("vault")))
PUBLIC = _NS.url("vault")
PIN = "166d0e64c5a526ca67a85e3f00de4568f1b7ca804f234b611d538c7f0f6a0d5c"   # CN=localhost, valid to Nov 2027
cache = Cache(30)
_lock = threading.Lock()
_sess = {"cookie": None, "t": 0}
STATUS = {0: "active", 1: "invited", 2: "disabled"}
ORG_TYPES = {0: "Owner", 1: "Admin", 2: "User", 3: "Manager"}
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# settings the console may change: key → (type, label, help, section)
SETTINGS = {
    "signups_allowed": ("bool", "Open sign-up", "Anyone with an allowed e-mail domain may create an account (SSO sign-in creates accounts too).", "Accounts"),
    "signups_domains_whitelist": ("str", "Allowed e-mail domains", "Comma-separated. Sign-up and SSO only for these domains.", "Accounts"),
    "signups_verify": ("bool", "Verify e-mail on sign-up", "Needs working mail (SMTP).", "Accounts"),
    "invitations_allowed": ("bool", "Invitations", "Organisation owners/admins may invite people.", "Accounts"),
    "invitation_org_name": ("str", "Name in invitation e-mails", "", "Accounts"),
    "email_change_allowed": ("bool", "Users may change their e-mail", "", "Accounts"),
    "org_creation_users": ("str", "Who may create organisations", "Empty = everyone, 'none' = nobody, or a comma-separated list of e-mails.", "Accounts"),
    "sso_only": ("bool", "SSO only (Authentik)", "Master-password sign-in is disabled; people sign in with their AD account. The master password still unlocks the vault.", "Sign-in"),
    "sso_signups_match_email": ("bool", "SSO links accounts by e-mail", "", "Sign-in"),
    "password_hints_allowed": ("bool", "Master-password hints", "Hints help attackers. Keep off.", "Sign-in"),
    "show_password_hint": ("bool", "Show hints on the page", "Off = hints only by e-mail.", "Sign-in"),
    "disable_2fa_remember": ("bool", "Never remember two-step login", "Ask for the second step on every sign-in.", "Sign-in"),
    "incomplete_2fa_time_limit": ("int", "Unfinished two-step sign-in alert (minutes)", "", "Sign-in"),
    "login_ratelimit_max_burst": ("int", "Sign-in attempts before slowing down", "", "Sign-in"),
    "login_ratelimit_seconds": ("int", "Sign-in rate-limit window (s)", "", "Sign-in"),
    "admin_session_lifetime": ("int", "Admin session (minutes)", "", "Sign-in"),
    "emergency_access_allowed": ("bool", "Emergency access", "Users may name a trusted person who can request access.", "Features"),
    "sends_allowed": ("bool", "Bitwarden Send", "Share text/files with an expiring link.", "Features"),
    "org_events_enabled": ("bool", "Organisation event logs", "", "Features"),
    "events_days_retain": ("int", "Keep events (days, empty = forever)", "", "Features"),
    "org_groups_enabled": ("bool", "Organisation groups", "", "Features"),
    "trash_auto_delete_days": ("int", "Empty trash after (days)", "Empty = never.", "Features"),
    "disable_icon_download": ("bool", "No website icons", "Do not fetch site icons (privacy).", "Features"),
    "user_attachment_limit": ("int", "Attachment limit per user (KB)", "Empty = no limit.", "Limits"),
    "org_attachment_limit": ("int", "Attachment limit per organisation (KB)", "Empty = no limit.", "Limits"),
    "user_send_limit": ("int", "Send storage per user (KB)", "Empty = no limit.", "Limits"),
    "password_iterations": ("int", "Server-side password iterations", "", "Limits"),
}


# ------------------------------------------------------------------ transport (pinned TLS, kept admin session)
def _conn():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE                          # self-signed: checked by pin below
    c = http.client.HTTPSConnection(HOST, PORT, context=ctx, timeout=20)
    try:
        c.connect()
    except (OSError, socket.timeout) as e:
        raise ConsoleError(f"Vaultwarden is not reachable ({e})", 503)
    if hashlib.sha256(c.sock.getpeercert(binary_form=True)).hexdigest() != PIN:
        c.close()
        raise ConsoleError("Vaultwarden's certificate changed — refusing to send the admin token. Update PIN in vault_admin.py.", 502)
    return c


def _raw(method, path, body=None, ctype=None, cookie=None):
    c = _conn()
    h = {"Accept": "application/json, text/html", "Host": "vault.example.com"}
    if ctype:
        h["Content-Type"] = ctype
    if cookie:
        h["Cookie"] = cookie
    try:
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        return r.status, r.getheader("Set-Cookie") or "", r.read()
    except (OSError, socket.timeout, http.client.HTTPException) as e:
        raise ConsoleError(f"Vaultwarden did not answer ({e})", 503)
    finally:
        c.close()


def _login():
    tok = _NS.get("vault", "ADMIN_TOKEN")
    if not tok:
        raise ConsoleError("No Vaultwarden admin token configured (run nexus-setup → Password manager).", 503)
    st, sc, _ = _raw("POST", "/admin", urllib.parse.urlencode({"token": tok}).encode(), "application/x-www-form-urlencoded")
    m = re.search(r"VW_ADMIN=([^;]+)", sc)
    if st == 429:
        raise ConsoleError("Vaultwarden is slowing down admin sign-ins (too many in 5 minutes). Try again shortly.", 503)
    if not m:
        raise ConsoleError(f"Vaultwarden refused the admin token ({st}).", 502)
    _sess.update(cookie="VW_ADMIN=" + m.group(1), t=time.time())


def _call(method, path, body=None, form=False, raw=False):
    with _lock:
        for attempt in (0, 1):
            if not _sess["cookie"] or time.time() - _sess["t"] > 15 * 60:
                _login()
            data = ctype = None
            if body is not None:
                data, ctype = (urllib.parse.urlencode(body).encode(), "application/x-www-form-urlencoded") if form else (json.dumps(body).encode(), "application/json")
            st, _, out = _raw(method, path, data, ctype, _sess["cookie"])
            if st in (401, 302, 303) or (st == 200 and b"admin_login" in out[:4000] and b"token" in out[:8000] and path != "/admin"):
                _sess["cookie"] = None
                if attempt == 0:
                    continue
                raise ConsoleError("Vaultwarden admin session could not be opened.", 502)
            if st >= 400:
                msg = out.decode("utf-8", "replace")[:300]
                try:
                    j = json.loads(msg)
                    msg = j.get("message") or (j.get("errorModel") or {}).get("message") or msg
                except Exception:
                    msg = re.sub(r"<[^>]+>", " ", msg).strip()[:200]
                raise ConsoleError(f"Vaultwarden: {msg or st}", 400 if st < 500 else 502)
            if raw:
                return out.decode("utf-8", "replace")
            s = out.strip()
            return json.loads(s) if s[:1] in (b"{", b"[") else s.decode("utf-8", "replace")


def _public(path):
    st, _, out = _raw("GET", path)
    try:
        return st, json.loads(out)
    except Exception:
        return st, out.decode("utf-8", "replace")[:200]


# ------------------------------------------------------------------ reads
def _users():
    return cache.get("users", lambda: _call("GET", "/admin/users"))


def _ts(v):
    """'2026-11-15 10:28:18 +00:00' or '2026-11-15T10:28:18.112926Z' (UTC) → epoch seconds."""
    if not v:
        return None
    try:
        return calendar.timegm(time.strptime(str(v)[:19].replace("T", " "), "%Y-%m-%d %H:%M:%S"))
    except Exception:
        return None


def _user(u):
    st = STATUS.get(u.get("_status"), "active")
    if not u.get("userEnabled", True):
        st = "disabled"
    return {"id": u["id"], "name": u.get("name") or "", "email": u.get("email") or "", "status": st,
            "verified": bool(u.get("emailVerified")), "twofa": bool(u.get("twoFactorEnabled")),
            "last_active": _ts(u.get("lastActive")), "created": _ts(u.get("createdAt") or u.get("creationDate")),
            "orgs": [{"id": o.get("id"), "name": o.get("name"), "type": ORG_TYPES.get(o.get("type"), str(o.get("type"))), "type_n": o.get("type")}
                     for o in (u.get("organizations") or [])]}


def _orgs():
    def load():
        html = _call("GET", "/admin/organizations/overview", raw=True)
        body = html.split("<tbody>", 1)[-1].split("</tbody>", 1)[0]
        out = []
        for row in re.findall(r"<tr.*?</tr>", body, flags=re.S):
            m = re.search(r'data-vw-org-uuid="([^"]+)"', row)
            if not m:
                continue
            cells = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip() for c in re.findall(r"<td.*?</td>", row, flags=re.S)]
            nm = re.search(r'data-vw-org-name="([^"]*)"', row)
            em = re.search(r'data-vw-billing-email="([^"]*)"', row)
            num = lambda i: int((re.findall(r"\d+", cells[i]) or ["0"])[0]) if len(cells) > i else 0
            misc = cells[4] if len(cells) > 4 else ""
            g = lambda k: int((re.findall(k + r":?\s*(\d+)", misc) or ["0"])[0])
            out.append({"id": m.group(1), "name": _unesc(nm.group(1)) if nm else "", "email": _unesc(em.group(1)) if em else "",
                        "users": num(1), "items": num(2), "attachments": num(3), "collections": g("Collections"), "groups": g("Groups"), "events": g("Events")})
        return out
    return cache.get("orgs", load)


def _unesc(s):
    return s.replace("&amp;", "&").replace("&quot;", '"').replace("&#x27;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")


def _cfg():
    return cache.get("cfg", lambda: _call("GET", "/admin/diagnostics/config"))


def overview(q=None):
    users = [_user(u) for u in _users()]
    orgs = _orgs()
    alive_st, _ = _public("/alive")
    _, ver = _public("/api/version")
    c = _cfg()
    now = time.time()
    return {"url": PUBLIC, "server": HOST, "alive": alive_st == 200, "version": ver if isinstance(ver, str) else str(ver),
            "counts": {"users": len(users), "active": sum(u["status"] == "active" for u in users), "invited": sum(u["status"] == "invited" for u in users),
                       "disabled": sum(u["status"] == "disabled" for u in users), "twofa": sum(u["twofa"] for u in users),
                       "recent": sum(1 for u in users if u["last_active"] and now - u["last_active"] < 7 * 86400), "orgs": len(orgs),
                       "items": sum(o["items"] for o in orgs)},
            "sso_only": bool(c.get("sso_only")), "signups": bool(c.get("signups_allowed")), "smtp": bool(c.get("_enable_smtp")),
            "domains": _form().get("signups_domains_whitelist") or ""}


def users(q=None):
    return {"users": [_user(u) for u in _users()], "org_types": ORG_TYPES, "smtp": bool(_cfg().get("_enable_smtp"))}


def orgs(q=None):
    us = [_user(u) for u in _users()]
    out = []
    for o in _orgs():
        o = dict(o)
        o["members"] = [{"id": u["id"], "email": u["email"], "name": u["name"], "type": x["type"], "type_n": x["type_n"]}
                        for u in us for x in u["orgs"] if x["id"] == o["id"]]
        out.append(o)
    return {"orgs": out, "org_types": ORG_TYPES}


def _form():
    """Real current values from the admin settings page (the diagnostics JSON masks text values with *)."""
    def load():
        h = _call("GET", "/admin", raw=True)
        out = {}
        for k, (t, *_r) in SETTINGS.items():
            m = re.search(r'<input[^>]*\bname="%s"[^>]*>' % re.escape(k), h)
            if not m:
                continue
            tag = m.group(0)
            if t == "bool":
                out[k] = bool(re.search(r"\bchecked\b", tag))
            else:
                v = re.search(r'\bvalue="([^"]*)"', tag)
                v = _unesc(v.group(1)) if v else ""
                out[k] = (int(v) if v.strip().lstrip("-").isdigit() else None) if t == "int" else v
        if not out:
            raise ConsoleError("Could not read Vaultwarden's settings page.", 502)
        return out
    return cache.get("form", load)


def settings(q=None):
    c = _form()
    return {"settings": [{"key": k, "type": t, "label": l, "help": h, "section": s, "value": c.get(k)} for k, (t, l, h, s) in SETTINGS.items()],
            "env_note": "Saved here = stored in Vaultwarden's config.json, which wins over the container's /etc/conf.d/vaultwarden."}


def diagnostics(q=None):
    c = _cfg()
    alive_st, _ = _public("/alive")
    _, ver = _public("/api/version")
    _, conf = _public("/api/config")
    web = conf.get("version") if isinstance(conf, dict) else None
    keep = ["domain", "web_vault_enabled", "enable_websocket", "sso_enabled", "sso_only", "sso_authority", "signups_allowed",
            "invitations_allowed", "_enable_smtp", "_enable_email_2fa", "_enable_yubico", "_enable_duo", "ip_header", "_ip_header_enabled",
            "database_max_conns", "enable_db_wal", "admin_session_lifetime", "disable_icon_download", "data_folder"]
    return {"alive": alive_st == 200, "server_version": ver if isinstance(ver, str) else str(ver), "web_version": web,
            "checked": int(time.time()), "config": {k: ("(hidden)" if isinstance(c.get(k), str) and "*" in c.get(k) else c.get(k)) for k in keep}, "public": PUBLIC, "internal": f"https://{HOST}:{PORT}"}


GET_ROUTES = {"overview": overview, "users": users, "orgs": orgs, "settings": settings, "diagnostics": diagnostics}


# ------------------------------------------------------------------ changes
def _uid(b):
    uid = str(b.get("id") or "")
    if not UUID_RE.match(uid):
        raise ConsoleError("Pick a user.")
    u = next((x for x in _users() if x["id"] == uid), None)
    if not u:
        raise ConsoleError("That user no longer exists.", 404)
    return uid, u.get("email") or uid


def _done(ctx, action, target, **kw):
    cache.clear()
    ctx.audit("vault." + action, target, **kw)
    return {"ok": True}


def invite(ctx, b):
    need(b, "email")
    em = str(b["email"]).strip().lower()
    if not EMAIL_RE.match(em):
        raise ConsoleError("That is not an e-mail address.")
    _call("POST", "/admin/invite", {"email": em})
    return _done(ctx, "invite", em)


def user_resend(ctx, b):
    uid, em = _uid(b)
    _call("POST", f"/admin/users/{uid}/invite/resend")
    return _done(ctx, "resend_invite", em)


def user_enable(ctx, b):
    uid, em = _uid(b)
    _call("POST", f"/admin/users/{uid}/enable")
    return _done(ctx, "enable", em)


def user_disable(ctx, b):
    uid, em = _uid(b)
    _call("POST", f"/admin/users/{uid}/disable")
    return _done(ctx, "disable", em)


def user_logout(ctx, b):
    uid, em = _uid(b)
    _call("POST", f"/admin/users/{uid}/deauth")
    return _done(ctx, "logout_everywhere", em)


def user_reset_2fa(ctx, b):
    uid, em = _uid(b)
    _call("POST", f"/admin/users/{uid}/remove-2fa")
    return _done(ctx, "remove_2fa", em)


def user_unlink_sso(ctx, b):
    uid, em = _uid(b)
    _call("DELETE", f"/admin/users/{uid}/sso")
    return _done(ctx, "unlink_sso", em)


def user_delete(ctx, b):
    uid, em = _uid(b)
    if str(b.get("confirm") or "").strip().lower() != em.lower():
        raise ConsoleError("Type the person's e-mail to confirm.")
    _call("POST", f"/admin/users/{uid}/delete")
    return _done(ctx, "delete_user", em)


def org_role(ctx, b):
    uid, em = _uid(b)
    oid, t = str(b.get("org") or ""), b.get("type")
    if not UUID_RE.match(oid) or str(t) not in {str(k) for k in ORG_TYPES}:
        raise ConsoleError("Pick an organisation and a role.")
    _call("POST", "/admin/users/org_type", {"user_uuid": uid, "org_uuid": oid, "user_type": str(t)})
    return _done(ctx, "org_role", em, org=oid, role=ORG_TYPES[int(t)])


def org_delete(ctx, b):
    oid = str(b.get("id") or "")
    o = next((x for x in _orgs() if x["id"] == oid), None)
    if not o:
        raise ConsoleError("That organisation no longer exists.", 404)
    if str(b.get("confirm") or "").strip() != o["name"]:
        raise ConsoleError("Type the organisation's name to confirm.")
    _call("POST", f"/admin/organizations/{oid}/delete")
    return _done(ctx, "delete_org", o["name"])


def settings_save(ctx, b):
    ch = b.get("changes") or {}
    if not isinstance(ch, dict) or not ch:
        raise ConsoleError("Nothing to save.")
    c = _form()
    out = {}
    for k, (t, *_r) in SETTINGS.items():            # send every managed key (the saved config replaces the previous one)
        if k not in c and k not in ch:
            continue
        v = ch[k] if k in ch else c.get(k)
        if t == "str" and "*" in str(v or "") and k not in ch:
            raise ConsoleError("Vaultwarden returned a masked value — nothing was saved.", 502)
        if t == "bool":
            v = bool(v)
        elif t == "int":
            v = None if v in ("", None) else int(v)
            if v is not None and v < 0:
                raise ConsoleError(f"{SETTINGS[k][1]}: must be 0 or more.")
        else:
            v = "" if v is None else str(v).strip()[:500]
        out[k] = v
    for k in ch:
        if k not in SETTINGS:
            raise ConsoleError(f"{k} can't be changed here.")
    _call("POST", "/admin/config", out)
    return _done(ctx, "settings", ", ".join(sorted(ch)), values=json.dumps({k: out[k] for k in ch})[:300])


def backup_db(ctx, b):
    _call("POST", "/admin/config/backup_db")
    return _done(ctx, "backup_db", "db.sqlite3")


def refresh_revision(ctx, b):
    _call("POST", "/admin/users/update_revision")
    return _done(ctx, "update_revision", "all users")


def refresh(ctx, b):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"invite": invite, "user_resend": user_resend, "user_enable": user_enable, "user_disable": user_disable,
               "user_logout": user_logout, "user_reset_2fa": user_reset_2fa, "user_unlink_sso": user_unlink_sso,
               "user_delete": user_delete, "org_role": org_role, "org_delete": org_delete, "settings_save": settings_save,
               "backup_db": backup_db, "refresh_revision": refresh_revision, "refresh": refresh}
