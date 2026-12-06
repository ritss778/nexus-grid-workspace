# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Single sign-on console (Authentik, container 130) — people who can sign in, their groups and sessions, the applications behind sign-in and the latest sign-in events.
Actions: switch a person on/off, send a password-recovery link, sign a person out everywhere, add / remove a group. The admins of the system itself (and service accounts) are protected."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from consoles import ConsoleError, Cache, env_file, need

BASE = _NS.url("sso-admin", "AUTHENTIK_URL") + "/api/v3/"
cache = Cache(30)
PROTECTED_USERS = {"akadmin", "administrator"} | {u.lower() for u in _NS.roles.get("superadmins", [])} | set(_NS.data.get("protected_sso_users", []))
PROTECTED_GROUPS = {"authentik Admins", "nexus-dashboard-readonly"}


def _api(method, path, body=None, params=None, timeout=20):
    tok = env_file("authentik-admin.env").get("AUTHENTIK_ADMIN_TOKEN")
    if not tok:
        raise ConsoleError("Single sign-on isn't connected to the dashboard yet.", 503)
    url = BASE + path.lstrip("/") + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), method=method,
                                 headers={"Authorization": "Bearer " + tok, "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw.strip()[:1] in (b"{", b"[") else {}
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = str(json.loads(e.read()).get("detail") or "")[:140]
        except Exception:
            pass
        raise ConsoleError(f"Single sign-on said {e.code}. {detail}".strip(), 400 if e.code < 500 else 502)
    except (urllib.error.URLError, OSError) as e:
        raise ConsoleError(f"Single sign-on did not answer ({getattr(e, 'reason', e)}).", 503)


def _users():
    out, page = [], 1
    while page <= 6:
        r = _api("GET", "core/users/", params={"page_size": 100, "page": page, "ordering": "username", "include_groups": "true"})
        out += r.get("results", [])
        if not r.get("pagination", {}).get("next"):
            break
        page += 1
    return out


def overview(q=None):
    def load():
        with ThreadPoolExecutor(3) as ex:
            fu, fg, fa = ex.submit(_users), ex.submit(_api, "GET", "core/groups/", None, {"page_size": 200, "ordering": "name"}), ex.submit(_api, "GET", "core/applications/", None, {"page_size": 100, "ordering": "name"})
            users, groups, apps = fu.result(), fg.result().get("results", []), fa.result().get("results", [])
        us = [{"id": str(u["pk"]), "username": u["username"], "name": u.get("name") or u["username"], "email": u.get("email") or "", "active": bool(u.get("is_active")), "last_login": u.get("last_login") or "",
               "type": (u.get("type") or "internal").replace("_", " "), "groups": [g["name"] if isinstance(g, dict) else str(g) for g in (u.get("groups_obj") or [])], "protected": u["username"].lower() in PROTECTED_USERS or "service" in (u.get("type") or "") or bool(u.get("is_superuser")) or "authentik Admins" in [g["name"] if isinstance(g, dict) else str(g) for g in (u.get("groups_obj") or [])]}
              for u in users if not u["username"].startswith("ak-outpost")]
        gs = [{"id": str(g["pk"]), "name": g["name"], "members": len(g.get("users") or []), "super": bool(g.get("is_superuser")), "protected": g["name"] in PROTECTED_GROUPS} for g in groups]
        ap = [{"id": a["pk"], "name": a["name"], "slug": a["slug"], "group": a.get("group") or "", "launch": a.get("launch_url") or "", "provider": (a.get("provider_obj") or {}).get("verbose_name") or ""} for a in apps]
        return {"users": us, "groups": gs, "apps": ap, "counts": {"users": sum(1 for u in us if not u["protected"] or u["type"] == "internal"), "active": sum(1 for u in us if u["active"]), "inactive": sum(1 for u in us if not u["active"]),
                                                                  "groups": len(gs), "apps": len(ap)}}
    return cache.get("ov", load)


def events(q):
    r = _api("GET", "events/events/", params={"ordering": "-created", "page_size": 60})
    rows = []
    for e in r.get("results", []):
        ctx = e.get("context") or {}
        who = (e.get("user") or {}).get("username") or ctx.get("username") or ""
        rows.append({"when": (e.get("created") or "")[:19].replace("T", " "), "action": (e.get("action") or "").replace("_", " "), "who": who, "app": (e.get("app") or "").split(".")[-1], "from": e.get("client_ip") or ""})
    return {"events": rows}


def user_sessions(q):
    uid = str(q.get("id", ""))
    r = _api("GET", "core/authenticated_sessions/", params={"user": uid, "page_size": 20})
    return {"sessions": [{"started": (s.get("last_used") or "")[:19].replace("T", " "), "from": s.get("last_ip") or "", "browser": ((s.get("user_agent") or {}).get("user_agent") or {}).get("family") or "", "device": ((s.get("user_agent") or {}).get("os") or {}).get("family") or ""} for s in r.get("results", [])]}


def _target(uid):
    u = next((x for x in overview()["users"] if x["id"] == str(uid)), None)
    if not u:
        raise ConsoleError("Person not found.", 404)
    if u["protected"]:
        raise ConsoleError(f"{u['username']} is a protected account — change it in Authentik itself.", 403)
    return u


def set_active(ctx, b):
    uid, on = need(b, "id", "active")
    u = _target(uid)
    _api("PATCH", f"core/users/{uid}/", {"is_active": bool(on)})
    ctx.audit("sso.active" if on else "sso.inactive", u["username"]); cache.clear()
    return {"ok": True, "message": f"{u['username']} can {'sign in again' if on else 'no longer sign in'}."}


def recovery(ctx, b):
    uid = need(b, "id")[0]
    u = _target(uid)
    r = _api("POST", f"core/users/{uid}/recovery/")
    ctx.audit("sso.recovery", u["username"])
    return {"ok": True, "message": f"Password-recovery link for {u['username']} (valid 30 minutes — give it to them privately):\n{r.get('link', '')}"}


def sign_out(ctx, b):
    uid = need(b, "id")[0]
    u = _target(uid)
    n = 0
    for s in _api("GET", "core/authenticated_sessions/", params={"user": str(uid), "page_size": 50}).get("results", []):
        _api("DELETE", f"core/authenticated_sessions/{s['uuid']}/"); n += 1
    ctx.audit("sso.sign_out", u["username"], sessions=n)
    return {"ok": True, "message": f"{u['username']} was signed out of {n} session(s)."}


def _group(name):
    g = next((x for x in overview()["groups"] if x["name"] == name), None)
    if not g:
        raise ConsoleError("There is no group with that name.", 404)
    if g["protected"] or g["super"]:
        raise ConsoleError("That group gives administrator rights — change it in Authentik itself.", 403)
    return g


def group_add(ctx, b):
    uid, name = need(b, "id", "group")
    u, g = _target(uid), _group(str(name).strip())
    _api("POST", f"core/groups/{g['id']}/add_user/", {"pk": int(uid)})
    ctx.audit("sso.group_add", f"{u['username']} → {g['name']}"); cache.clear()
    return {"ok": True, "message": f"{u['username']} added to {g['name']}."}


def group_remove(ctx, b):
    uid, name = need(b, "id", "group")
    u, g = _target(uid), _group(str(name).strip())
    _api("POST", f"core/groups/{g['id']}/remove_user/", {"pk": int(uid)})
    ctx.audit("sso.group_remove", f"{u['username']} ✕ {g['name']}"); cache.clear()
    return {"ok": True, "message": f"{u['username']} removed from {g['name']}."}


# ---------------------------------------------------------------------------------------------------------------- two-factor
# The sign-in flow (default-authentication-flow) already has an authenticator-validate stage. The dashboard manages:
#   mode      everyone  - people without 2FA must set it up at their next sign-in (not_configured_action = configure)
#             groups    - optional for everyone, but members of chosen groups must set it up: a second validate stage that only
#                         runs for those members while they have no device (expression policy, re-evaluated at that step)
#             optional  - only people who set up 2FA are asked for it (skip)
#   methods   which kinds of device count (authenticator app, passkey / security key, recovery codes)
#   remember  how long a successful 2FA check is remembered before it is asked again (last_auth_threshold)
# "deny" (block people without 2FA) is deliberately not offered: a policy change from here can never lock anyone out.
# Office Windows PCs that sign in with Windows (Kerberos) never reach this stage.
FLOW_SLUG = "default-authentication-flow"
GROUP_STAGE = "nexus-mfa-required-for-groups"
GROUP_POLICY = "nexus-mfa-required-for-groups"
REMEMBER = {"0": ("seconds=0", "Every sign-in"), "12h": ("hours=12", "Once every 12 hours"), "1d": ("days=1", "Once a day"),
            "7d": ("days=7", "Once a week"), "30d": ("days=30", "Once a month")}
METHODS = {"totp": "Authenticator app", "webauthn": "Passkey / security key", "static": "Recovery codes"}
DEVICE_TYPES = ("totp", "webauthn", "static", "duo", "sms", "email")
SETUP = {"totp": "default-authenticator-totp-setup", "webauthn": "default-authenticator-webauthn-setup"}
MODES = {"everyone": "Required for everyone", "groups": "Required for chosen groups", "optional": "Optional (only people who set it up)"}


def _flow_pk():
    r = _api("GET", "flows/instances/", params={"slug": FLOW_SLUG}).get("results", [])
    if not r:
        raise ConsoleError("The sign-in flow wasn't found in single sign-on.", 404)
    return r[0]["pk"]


def _mfa_parts():
    flow = _flow_pk()
    bs = _api("GET", "flows/bindings/", params={"target": flow, "ordering": "order", "page_size": 50}).get("results", [])
    val = [b for b in bs if (b.get("stage_obj") or {}).get("component") == "ak-stage-authenticator-validate-form"]
    main = next((b for b in val if b["stage_obj"]["name"] != GROUP_STAGE), None)
    grp = next((b for b in val if b["stage_obj"]["name"] == GROUP_STAGE), None)
    if not main:
        raise ConsoleError("The sign-in flow has no two-factor step.", 404)
    stage = _api("GET", f"stages/authenticator/validate/{main['stage']}/")
    pol = (_api("GET", "policies/expression/", params={"name": GROUP_POLICY}).get("results") or [None])[0]
    groups = []
    if pol:
        for line in (pol.get("expression") or "").splitlines():
            if line.startswith("GROUPS = "):
                try:
                    groups = json.loads(line[len("GROUPS = "):])
                except ValueError:
                    pass
    win = any((b.get("stage_obj") or {}).get("name") == "windows-sign-in" for b in bs)
    return {"flow": flow, "bindings": bs, "main": main, "stage": stage, "grp": grp, "policy": pol, "groups": groups, "windows": win}


def _devices():
    """user pk -> {type: count} for every 2FA device."""
    out = {}
    def one(t):
        try:
            return t, _api("GET", f"authenticators/admin/{t}/", params={"page_size": 1000}).get("results", [])
        except ConsoleError:
            return t, []
    with ThreadPoolExecutor(len(DEVICE_TYPES)) as ex:
        for t, rows in ex.map(one, DEVICE_TYPES):
            for d in rows:
                u = d.get("user"); uid = str(u.get("pk") if isinstance(u, dict) else u)
                out.setdefault(uid, {}).setdefault(t, 0); out[uid][t] += 1
    return out


def _remember_key(threshold):
    for k, (v, _) in REMEMBER.items():
        if (threshold or "seconds=0").replace(" ", "") == v:
            return k
    return "custom"


def mfa(q=None):
    def load():
        with ThreadPoolExecutor(2) as ex:
            fp, fd = ex.submit(_mfa_parts), ex.submit(_devices)
            parts, dev = fp.result(), fd.result()
        st = parts["stage"]
        mode = "everyone" if st.get("not_configured_action") == "configure" else ("groups" if parts["grp"] else "optional")
        gset = {g.lower() for g in parts["groups"]}
        people = []
        for u in overview()["users"]:
            if u["type"] != "internal" or not u["active"]:
                continue
            d = dev.get(u["id"], {})
            required = mode == "everyone" or (mode == "groups" and any(g.lower() in gset for g in u.get("groups") or []))
            people.append({"id": u["id"], "username": u["username"], "name": u["name"], "email": u["email"], "last_login": u.get("last_login"),
                           "protected": u["protected"], "has": bool(d), "required": required, "devices": sum(d.values()),
                           "methods": [METHODS.get(t, t.upper()) for t in d], "groups": u.get("groups") or []})
        rk = _remember_key(st.get("last_auth_threshold"))
        with_ = sum(1 for p in people if p["has"]); req_no = sum(1 for p in people if p["required"] and not p["has"])
        policy = {"mode": mode, "mode_label": MODES[mode], "methods": [m for m in st.get("device_classes") or [] if m in METHODS],
                  "remember": rk, "remember_label": REMEMBER.get(rk, (None, st.get("last_auth_threshold")))[1], "groups": parts["groups"],
                  "windows_skip": parts["windows"]}
        settings = [
            {"id": "mode", "name": "Who must use two-factor", "value": MODES[mode] + (f": {', '.join(parts['groups'])}" if mode == "groups" else ""),
             "note": "People without two-factor set it up at their next sign-in." if mode != "optional" else "Nobody is forced; people who set it up are asked for it."},
            {"id": "methods", "name": "Allowed methods", "value": ", ".join(METHODS[m] for m in policy["methods"]) or "—",
             "note": "New people choose one of the first two when they set up."},
            {"id": "remember", "name": "How often it's asked", "value": policy["remember_label"], "note": "After a successful check, it isn't asked again for this long."},
            {"id": "coverage", "name": "People with two-factor", "value": f"{with_} of {len(people)}" + (f" — {req_no} still need to set it up" if req_no else ""),
             "note": "Active people who sign in with a password."},
        ]
        if parts["windows"]:
            settings.append({"id": "windows", "name": "Office Windows PCs", "value": "Sign in with Windows — no code asked",
                             "note": "Inside the office, Windows PCs use Windows sign-in (Kerberos) and skip the password and code steps."})
        return {"policy": policy, "settings": settings, "people": people,
                "counts": {"people": len(people), "with": with_, "without": len(people) - with_, "required_missing": req_no}}
    return cache.get("mfa", load)


def mfa_devices(q):
    uid = str((q or {}).get("id", ""))
    rows = _api("GET", "authenticators/admin/all/", params={"user": uid})
    rows = rows if isinstance(rows, list) else rows.get("results", [])
    kind = lambda t: next((v for k, v in METHODS.items() if k in (t or "").lower()), None)
    return {"devices": [{"method": kind(r.get("type")) or r.get("verbose_name") or r.get("type"),
                         "name": r.get("name") or "", "added": (r.get("created") or "")[:10], "last used": (r.get("last_used") or "")[:16].replace("T", " ") or "never"}
                        for r in rows]}


def mfa_reset(ctx, b):
    u = _target(b.get("id"))
    n = 0
    for t in DEVICE_TYPES:
        try:
            rows = _api("GET", f"authenticators/admin/{t}/", params={"page_size": 1000}).get("results", [])
        except ConsoleError:
            continue
        for d in rows:
            du = d.get("user"); duid = str(du.get("pk") if isinstance(du, dict) else du)
            if duid == u["id"]:
                _api("DELETE", f"authenticators/admin/{t}/{d['pk']}/"); n += 1
    cache.clear()
    return {"ok": True, "message": f"Two-factor reset for {u['username']}: {n} device(s) removed. They set it up again at their next sign-in"
                                   " (if it's required for them) or from their own settings."}


def _group_expression(groups):
    return ("# Managed by the NEXUS-GRID dashboard (Sign-in admin → Two-factor). Change it there, not here.\n"
            "# True = this person must set up two-factor now: they are in one of the groups and have no device yet.\n"
            f"GROUPS = {json.dumps(sorted(groups))}\n"
            "from authentik.stages.authenticator import devices_for_user\n"
            "plan = request.context.get(\"flow_plan\")\n"
            "user = plan.context.get(\"pending_user\") if plan else None\n"
            "if user is None or not getattr(user, \"pk\", None):\n"
            "    return False\n"
            "if not any(ak_is_group_member(user, name=g) for g in GROUPS):\n"
            "    return False\n"
            "return not any(True for _ in devices_for_user(user))\n")


def mfa_policy(ctx, b):
    mode = b.get("mode")
    if mode not in MODES:
        raise ConsoleError("Choose who must use two-factor.")
    methods = [m for m in METHODS if b.get(f"m_{m}") in (True, "true", "on", "1", 1)]
    if not any(m in methods for m in SETUP):
        raise ConsoleError("Allow at least the authenticator app or passkeys — people need one of them to set up two-factor.")
    rk = b.get("remember") or "0"
    if rk not in REMEMBER:
        raise ConsoleError("Choose how often it's asked.")
    groups = [g.strip() for g in str(b.get("groups") or "").replace(";", ",").split(",") if g.strip()]
    if mode == "groups":
        if not groups:
            raise ConsoleError("Name at least one group (e.g. SG-Dashboard-Admins).")
        known = {g["name"].lower(): g["name"] for g in overview()["groups"]}
        bad = [g for g in groups if g.lower() not in known]
        if bad:
            raise ConsoleError(f"Not a single sign-on group: {', '.join(bad)}.")
        groups = [known[g.lower()] for g in groups]
    parts = _mfa_parts()
    setup = []
    for m in methods:
        if m in SETUP:
            r = _api("GET", "stages/authenticator/" + m + "/", params={"name": SETUP[m]}).get("results", [])
            if r:
                setup.append(r[0]["pk"])
    common = {"device_classes": methods, "configuration_stages": setup, "last_auth_threshold": REMEMBER[rk][0]}
    _api("PATCH", f"stages/authenticator/validate/{parts['main']['stage']}/", {**common, "not_configured_action": "configure" if mode == "everyone" else "skip"})
    if mode == "groups":
        st = (_api("GET", "stages/authenticator/validate/", params={"name": GROUP_STAGE}).get("results") or [None])[0]
        st = _api("PATCH", f"stages/authenticator/validate/{st['pk']}/", {**common, "not_configured_action": "configure"}) if st else \
            _api("POST", "stages/authenticator/validate/", {"name": GROUP_STAGE, **common, "not_configured_action": "configure"})
        pol = parts["policy"]
        pol = _api("PATCH", f"policies/expression/{pol['pk']}/", {"expression": _group_expression(groups)}) if pol else \
            _api("POST", "policies/expression/", {"name": GROUP_POLICY, "expression": _group_expression(groups), "execution_logging": False})
        fb = parts["grp"] or _api("POST", "flows/bindings/", {"target": parts["flow"], "stage": st["pk"], "order": int(parts["main"]["order"]) + 1,
                                                                 "evaluate_on_plan": False, "re_evaluate_policies": True, "policy_engine_mode": "all",
                                                                 "invalid_response_action": "retry"})
        tgt = fb.get("policybindingmodel_ptr_id") or fb["pk"]
        have = _api("GET", "policies/bindings/", params={"target": tgt}).get("results", [])
        if not any(str(x.get("policy")) == str(pol["pk"]) for x in have):
            _api("POST", "policies/bindings/", {"policy": pol["pk"], "target": tgt, "order": 0, "enabled": True, "negate": False, "timeout": 30})
    elif parts["grp"]:
        _api("DELETE", f"flows/bindings/{parts['grp']['pk']}/")          # the extra step goes; the stage and policy stay (harmless, unbound)
    cache.clear()
    return {"ok": True, "message": f"Two-factor: {MODES[mode]}" + (f" ({', '.join(groups)})" if mode == "groups" else "") +
                                   f" · methods: {', '.join(METHODS[m] for m in methods)} · asked: {REMEMBER[rk][1].lower()}."}


GET_ROUTES = {"overview": overview, "events": events, "user_sessions": user_sessions, "mfa": mfa, "mfa_devices": mfa_devices}
POST_ROUTES = {"mfa_policy": mfa_policy, "mfa_reset": mfa_reset, "set_active": set_active, "recovery": recovery, "sign_out": sign_out, "group_add": group_add, "group_remove": group_remove, "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}
