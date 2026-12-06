# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Android (Google) console — company tablets managed through Google's Android Management API (Managed Google Play).

Read:   tablets (state, policy, apps, last report), policies (app lists, kiosk), enrolment codes with QR, set-up status.
Change: connect the Google service account, create the company's Google Play enterprise, create/edit/delete policies (app lists),
        move a tablet to another policy, lock / reboot / wipe a tablet, create enrolment codes.
The service-account key is pasted once into the console ("Connect"); it is kept in /var/lib/dash-portal/amapi.json (0600) and never shown again."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import base64, calendar, json, os, re, time, urllib.parse


def _seg(v, label="ID"):
    s = str(v or "").strip()
    if not s or s in (".", "..") or any(c in s for c in ("/", "\\", "?", "#")):
        raise ConsoleError("Invalid %s." % label)
    return urllib.parse.quote(s, safe="")
from consoles import ConsoleError, Cache, http

STATE = "/var/lib/dash-portal/amapi.json"
API = "https://androidmanagement.googleapis.com/v1"
SCOPE = "https://www.googleapis.com/auth/androidmanagement"
CALLBACK = (_NS.public_url or "https://localhost") + "/"
cache = Cache(20)
_tok = {"t": None, "exp": 0.0}


def _load():
    try:
        return json.load(open(STATE))
    except (OSError, ValueError):
        return {}


def _save(d):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    fd = os.open(STATE + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(d, f)
    os.replace(STATE + ".tmp", STATE)
    cache.clear()


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _token():
    st = _load()
    sa = st.get("sa")
    if not sa:
        raise ConsoleError("Not connected to Google yet. Use Set-up, then Connect.", 400)
    if _tok["t"] and time.time() < _tok["exp"] - 120:
        return _tok["t"]
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    now = int(time.time())
    head = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64(json.dumps({"iss": sa["client_email"], "scope": SCOPE, "aud": sa.get("token_uri") or "https://oauth2.googleapis.com/token", "iat": now, "exp": now + 3000}).encode())
    key = serialization.load_pem_private_key(sa["private_key"].encode(), password=None)
    sig = key.sign((head + "." + claims).encode(), padding.PKCS1v15(), hashes.SHA256())
    body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": head + "." + claims + "." + _b64(sig)}).encode()
    r = http("POST", sa.get("token_uri") or "https://oauth2.googleapis.com/token", body, {"Content-Type": "application/x-www-form-urlencoded"}, what="Google sign-in")
    if not isinstance(r, dict) or not r.get("access_token"):
        raise ConsoleError("Google did not accept the service-account key.", 502)
    _tok["t"], _tok["exp"] = r["access_token"], time.time() + int(r.get("expires_in", 3000))
    return _tok["t"]


def _g(method, path, body=None, params=None, timeout=25):
    url = API + path + (("?" + urllib.parse.urlencode(params)) if params else "")
    try:
        return http(method, url, body, {"Authorization": "Bearer " + _token()}, timeout=timeout, what="Google (Android Management)")
    except ConsoleError as e:
        m = re.search(r'answered (4\d\d): .*?"message": "((?:[^"\\]|\\.)*)', str(e), re.S)
        if m:                                              # Google refused the request: show its reason (a 5xx would be hidden behind Cloudflare's own error page)
            hint = " The key's service account needs the role Android Management User in the Google Cloud project (IAM)." if m.group(1) == "403" else ""
            raise ConsoleError("Google said: %s%s" % (m.group(2).replace("\\n", " ").replace('\\"', '"'), hint), 400)
        raise


def _ent():
    e = _load().get("enterprise")
    if not e:
        raise ConsoleError("The company's Google Play account is not created yet. Finish Set-up first.", 400)
    return e


def _short(name):
    return (name or "").rsplit("/", 1)[-1]


def _state_info():
    st = _load()
    return st, bool(st.get("sa")), st.get("enterprise")


# ---------------------------------------------------------------- reads
def setup(q=None):
    st, connected, ent = _state_info()
    sa = st.get("sa") or {}
    items = [
        {"id": "google", "title": "1 · Google connection", "ok": connected, "state": "Connected" if connected else "Not connected",
         "detail": sa.get("client_email", "Paste the service-account key (JSON file) with Connect."), "project": sa.get("project_id", "")},
        {"id": "enterprise", "title": "2 · Company Google Play account", "ok": bool(ent), "state": "Created" if ent else ("Waiting for you to finish the Google sign-in" if st.get("signup_name") else "Not created"),
         "detail": ent or "Use Get Google sign-in link, sign in with the company Google account, then paste the address you land on into Finish set-up.", "project": ""},
    ]
    return {"items": items, "connected": connected, "enterprise": ent}


FLAGS = {"camera_off": "cameraDisabled", "usb_off": "usbFileTransferDisabled", "bluetooth_off": "bluetoothDisabled", "screen_capture_off": "screenCaptureDisabled",
         "factory_reset_off": "factoryResetDisabled", "tethering_off": "tetheringConfigDisabled", "wifi_change_off": "wifiConfigDisabled", "sdcard_off": "mountPhysicalMediaDisabled"}


def _flags(p):
    kc = p.get("kioskCustomization") or {}
    f = {k: bool(p.get(v)) for k, v in FLAGS.items()}
    f.update({"adb_off": not p.get("debuggingFeaturesAllowed", False), "status_bar_off": kc.get("statusBar") == "NOTIFICATIONS_AND_SYSTEM_INFO_DISABLED",
              "power_button_off": kc.get("powerButtonActions") == "POWER_BUTTON_BLOCKED", "settings_blocked": kc.get("deviceSettings") == "SETTINGS_ACCESS_BLOCKED",
              "stay_on_charging": bool(p.get("stayOnPluggedModes")), "location_on": p.get("locationMode") == "LOCATION_ENFORCED",
              "vpn_app": (p.get("alwaysOnVpnPackage") or {}).get("packageName", ""), "vpn_lockdown": bool((p.get("alwaysOnVpnPackage") or {}).get("lockdownEnabled")),
              "update_mode": "windowed" if (p.get("systemUpdate") or {}).get("type") == "WINDOWED" else "automatic",
              "screen_timeout_min": int(int(p.get("maximumTimeToLock") or 0) / 60000), "wifi_ssid": ((((p.get("openNetworkConfiguration") or {}).get("NetworkConfigurations") or [{}])[0].get("WiFi")) or {}).get("SSID", "")})
    return f


def _rule(a):
    bits = [a.get("packageName", ""), (a.get("installType") or "").replace("_", " ").lower()]
    if a.get("minimumVersionCode"):
        bits.append("min version %s" % a["minimumVersionCode"])
    if a.get("autoUpdateMode") and a["autoUpdateMode"] != "AUTO_UPDATE_DEFAULT":
        bits.append(a["autoUpdateMode"].replace("AUTO_UPDATE_", "").lower() + " updates")
    if a.get("managedConfiguration"):
        bits.append("settings: " + ", ".join(sorted(a["managedConfiguration"].keys()))[:60])
    return " · ".join(b for b in bits if b)


def policies(q=None):
    def build():
        ent = _ent()
        pol = _g("GET", "/%s/policies" % ent, params={"pageSize": 100}).get("policies") or []
        devs = _g("GET", "/%s/devices" % ent, params={"pageSize": 100}).get("devices") or []
        n = {}
        for d in devs:
            n[_short(d.get("policyName"))] = n.get(_short(d.get("policyName")), 0) + 1
        items = []
        for p in pol:
            apps = [a.get("packageName") for a in p.get("applications") or []]
            cfg = _flags(p)
            on = [k.replace("_", " ") for k, v in cfg.items() if v is True and k not in ("adb_off",)]
            items.append({"id": _short(p["name"]), "name": _short(p["name"]), "apps": apps, "apps_text": "\n".join(apps), "app_count": len(apps), "kiosk": bool(p.get("kioskCustomLauncherEnabled")),
                          "store_open": p.get("playStoreMode") == "BLACKLIST", "devices": n.get(_short(p["name"]), 0), "version": p.get("version", ""), "cfg": cfg, "restrictions": ", ".join(on),
                          "app_rules": "\n".join(_rule(a) for a in p.get("applications") or [])})
        items.sort(key=lambda x: x["name"])
        return {"items": items}
    return cache.get("policies", build)


def _dev_item(d):
    hw, sw, net = d.get("hardwareInfo") or {}, d.get("softwareInfo") or {}, d.get("networkInfo") or {}
    last = d.get("lastStatusReportTime") or ""
    age = None
    if last:
        try:
            age = int(time.time() - calendar.timegm(time.strptime(last[:19], "%Y-%m-%dT%H:%M:%S")))
        except ValueError:
            pass
    return {"id": _short(d.get("name")), "name": d.get("name"), "model": hw.get("model") or hw.get("brand") or "", "serial": hw.get("serialNumber") or "", "state": d.get("state") or "",
            "policy": _short(d.get("policyName")), "android": sw.get("androidVersion") or "", "imei": net.get("imei") or "", "last": last, "age_s": age,
            "apps": len(d.get("applicationReports") or []), "ip": (net.get("wifiInfo") or {}).get("wifiSsid") or "", "problems": len(d.get("nonComplianceDetails") or []), "enrolled": d.get("enrollmentTime") or "",
            "name_note": (d.get("userName") or "")}


def _meta():
    return _load().get("meta") or {}


def _traccar():
    """Latest GPS fix per tablet from Traccar (best effort: no Traccar = no map, nothing else breaks)."""
    try:
        import android_admin as ad
        tdevs = ad.tc("GET", "devices", q={"all": "true"}) or []
        pos = {x["deviceId"]: x for x in (ad.tc("GET", "positions") or [])}
        return {d["uniqueId"]: (d, pos.get(d["id"])) for d in tdevs}
    except Exception:
        return {}


def devices(q=None):
    def build():
        ent = _ent()
        out, tok = [], None
        for _ in range(10):
            r = _g("GET", "/%s/devices" % ent, params={"pageSize": 100, **({"pageToken": tok} if tok else {})})
            out += r.get("devices") or []
            tok = r.get("nextPageToken")
            if not tok:
                break
        meta, tr, now = _meta(), _traccar(), time.time()
        items = []
        for d in out:
            it = _dev_item(d)
            m = meta.get(it["serial"]) or meta.get(it["id"]) or {}
            it.update(label=m.get("name") or "", group=m.get("group") or "", traccar=m.get("traccar") or "")
            t = next((tr[k] for k in (it["traccar"], it["imei"], it["serial"]) if k and k in tr), None)
            if t and t[1]:
                ps = t[1]
                try:
                    fix_age = int(now - calendar.timegm(time.strptime(ps["fixTime"][:19], "%Y-%m-%dT%H:%M:%S")))
                except (KeyError, ValueError):
                    fix_age = None
                it.update(lat=ps.get("latitude"), lon=ps.get("longitude"), fix_age_s=fix_age)
            reps = d.get("applicationReports") or []
            it["app_fail"] = sum(1 for r2 in reps if r2.get("state") not in (None, "INSTALLED", "REMOVED", "APPLICATION_STATE_UNSPECIFIED") and r2.get("applicationSource") != "SYSTEM_APP_FACTORY_VERSION")
            items.append(it)
        items.sort(key=lambda x: (x["group"], x["policy"], x["label"] or x["serial"]))
        return {"items": items, "policies": [p["id"] for p in policies()["items"]], "groups": sorted({i["group"] for i in items if i["group"]})}
    return cache.get("devices", build)


def tokens(q=None):
    def build():
        ent = _ent()
        rows = _g("GET", "/%s/enrollmentTokens" % ent, params={"pageSize": 50}).get("enrollmentTokens") or []
        items = []
        for t in rows:
            items.append({"id": _short(t.get("name")), "policy": _short(t.get("policyName")), "expires": t.get("expirationTimestamp") or "", "one_time": bool(t.get("oneTimeOnly")),
                          "code": t.get("value") or "", "qr": _qr(t.get("qrCode")), "link": ("https://enterprise.google.com/android/enroll?et=" + t["value"]) if t.get("value") else ""})
        items.sort(key=lambda x: x["expires"], reverse=True)
        return {"items": items, "policies": [p["id"] for p in policies()["items"]]}
    return cache.get("tokens", build)


def _qr(text):
    if not text:
        return ""
    try:
        import io, segno
        buf = io.BytesIO()
        segno.make(text, error="l").save(buf, kind="svg", scale=6, border=2, dark="#000", light="#fff", xmldecl=False)
        return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode()
    except Exception:
        return ""


def overview(q=None):
    st, connected, ent = _state_info()
    out = {"connected": connected, "enterprise": ent, "devices": 0, "active": 0, "stale": 0, "policies": 0, "problems": 0, "by_policy": {}}
    if not (connected and ent):
        return out
    try:
        dv = devices()["items"]
        out["devices"] = len(dv)
        out["active"] = sum(1 for d in dv if d["state"] == "ACTIVE")
        out["stale"] = sum(1 for d in dv if d["age_s"] is not None and d["age_s"] > 86400)
        out["problems"] = sum(1 for d in dv if d["problems"])
        for d in dv:
            out["by_policy"][d["policy"] or "none"] = out["by_policy"].get(d["policy"] or "none", 0) + 1
        out["policies"] = len(policies()["items"])
    except ConsoleError as e:
        out["error"] = str(e)
    return out


# ---------------------------------------------------------------- changes
def connect(ctx, body):
    raw = (body.get("json") or "").strip()
    try:
        sa = json.loads(raw)
    except ValueError:
        raise ConsoleError("That is not valid JSON. Paste the whole content of the downloaded .json file.")
    if sa.get("type") != "service_account" or not sa.get("private_key") or not sa.get("client_email") or not sa.get("project_id"):
        raise ConsoleError("That does not look like a Google service-account key file.")
    st = _load()
    old = st.get("sa")
    st["sa"] = {k: sa.get(k) for k in ("type", "project_id", "private_key_id", "private_key", "client_email", "client_id", "token_uri")}
    _save(st)
    _tok["t"] = None
    try:
        _token()
    except ConsoleError as e:
        st["sa"] = old
        _save(st)
        raise ConsoleError("Google rejected the key: %s" % e)
    ctx.audit("amapi.connect", sa["client_email"])
    return {"message": "Connected as %s." % sa["client_email"]}


def signup(ctx, body):
    sa = _load().get("sa") or {}
    if not sa:
        raise ConsoleError("Connect to Google first.")
    r = _g("POST", "/signupUrls", params={"projectId": sa["project_id"], "callbackUrl": CALLBACK})
    st = _load()
    st["signup_name"] = r.get("name")
    _save(st)
    ctx.audit("amapi.signup", sa["project_id"])
    return {"message": "Sign-in page opened. Sign in with the company Google account and accept. You will land on a page of example.com — copy its address from the address bar and paste it into Finish set-up.", "url": r.get("url")}


def finish(ctx, body):
    text = (body.get("address") or "").strip()
    m = re.search(r"enterpriseToken=([^&\s]+)", text)
    token = urllib.parse.unquote(m.group(1)) if m else text
    st = _load()
    if not st.get("signup_name"):
        raise ConsoleError("Start with Get Google sign-in link first.")
    if not token:
        raise ConsoleError("Paste the address you landed on after signing in to Google.")
    r = _g("POST", "/enterprises", {"enterpriseDisplayName": (body.get("title") or "NEXUS-GRID Arbitrage").strip()},
           {"projectId": st["sa"]["project_id"], "signupUrlName": st["signup_name"], "enterpriseToken": token})
    st["enterprise"] = r.get("name")
    st.pop("signup_name", None)
    _save(st)
    ctx.audit("amapi.enterprise", st["enterprise"])
    return {"message": "Company Google Play account created: %s." % st["enterprise"]}


def _policy_body(existing, apps, b):
    p = dict(existing or {})
    p.pop("name", None)
    p.pop("version", None)
    old_apps = {a.get("packageName"): a for a in p.get("applications") or []}
    p["applications"] = [{"installType": "FORCE_INSTALLED", "defaultPermissionPolicy": "GRANT", **old_apps.get(x, {}), "packageName": x} for x in apps]
    p.update({"playStoreMode": "BLACKLIST" if b.get("store_open") else "WHITELIST", "kioskCustomLauncherEnabled": bool(b.get("kiosk")), "defaultPermissionPolicy": "GRANT", "appAutoUpdatePolicy": "ALWAYS",
              "installUnknownSourcesAllowed": False, "addUserDisabled": True,
              "statusReportingSettings": {"applicationReportsEnabled": True, "deviceSettingsEnabled": True, "softwareInfoEnabled": True, "networkInfoEnabled": True, "hardwareStatusEnabled": True,
                                          "memoryInfoEnabled": True, "displayInfoEnabled": True, "powerManagementEventsEnabled": True}})
    for k, v in FLAGS.items():
        if b.get(k):
            p[v] = True
        else:
            p.pop(v, None)
    p["debuggingFeaturesAllowed"] = not b.get("adb_off", True)
    kc = {}
    if b.get("status_bar_off"):
        kc["statusBar"] = "NOTIFICATIONS_AND_SYSTEM_INFO_DISABLED"
    if b.get("power_button_off"):
        kc["powerButtonActions"] = "POWER_BUTTON_BLOCKED"
    if b.get("settings_blocked"):
        kc["deviceSettings"] = "SETTINGS_ACCESS_BLOCKED"
    if kc:
        p["kioskCustomization"] = kc
    else:
        p.pop("kioskCustomization", None)
    if b.get("stay_on_charging"):
        p["stayOnPluggedModes"] = ["AC", "USB", "WIRELESS"]
    else:
        p.pop("stayOnPluggedModes", None)
    if b.get("location_on"):
        p["locationMode"] = "LOCATION_ENFORCED"
    else:
        p.pop("locationMode", None)
    vpn = (b.get("vpn_app") or "").strip()
    if vpn:
        p["alwaysOnVpnPackage"] = {"packageName": vpn, "lockdownEnabled": bool(b.get("vpn_lockdown"))}
    else:
        p.pop("alwaysOnVpnPackage", None)
    mins = int(b.get("screen_timeout_min") or 0)
    if mins > 0:
        p["maximumTimeToLock"] = str(mins * 60000)
    else:
        p.pop("maximumTimeToLock", None)
    p["systemUpdate"] = {"type": "WINDOWED", "startMinutes": 120, "endMinutes": 240} if b.get("update_mode") == "windowed" else {"type": "AUTOMATIC"}
    ssid, pw = (b.get("wifi_ssid") or "").strip(), b.get("wifi_pass") or ""
    if ssid and pw:
        p["openNetworkConfiguration"] = {"Type": "UnencryptedConfiguration", "NetworkConfigurations": [{"GUID": "nexus-wifi", "Name": ssid, "Type": "WiFi", "WiFi": {"SSID": ssid, "Security": "WPA-PSK", "Passphrase": pw, "AutoConnect": True}}]}
    elif b.get("wifi_clear"):
        p.pop("openNetworkConfiguration", None)
    return p


def policy_save(ctx, body):
    ent = _ent()
    pid = re.sub(r"[^a-z0-9_-]", "-", (body.get("name") or "").strip().lower()).strip("-")
    if not pid:
        raise ConsoleError("Give the policy a name (letters, numbers, dashes).")
    apps = []
    for line in re.split(r"[\s,;]+", body.get("apps") or ""):
        if line and line not in apps:
            apps.append(line)
    bad = []
    for p in apps:
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+", p):
            bad.append(p)
    if bad:
        raise ConsoleError("These are not app package names: %s. Use names like com.microsoft.office.outlook." % ", ".join(bad))
    notfound = []
    for p in apps:
        try:
            _g("GET", "/%s/applications/%s" % (ent, p), params={"languageCode": "en"})
        except ConsoleError:
            notfound.append(p)
    if notfound:
        raise ConsoleError("Google Play does not know these apps: %s." % ", ".join(notfound))
    try:
        existing = _g("GET", "/%s/policies/%s" % (ent, pid))
    except ConsoleError:
        existing = {}
    vpn = (body.get("vpn_app") or "").strip()
    if vpn and not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+", vpn):
        raise ConsoleError("The VPN app must be a package name such as com.tailscale.ipn.")
    if vpn and vpn not in apps:
        raise ConsoleError("Add the VPN app (%s) to the apps list too, so it gets installed." % vpn)
    _g("PATCH", "/%s/policies/%s" % (ent, pid), _policy_body(existing, apps, body))
    ctx.audit("amapi.policy.save", pid, apps=len(apps))
    return {"message": "Policy %s saved with %d apps. Tablets on it update within minutes." % (pid, len(apps))}


def policy_delete(ctx, body):
    ent, pid = _ent(), body.get("id") or ""
    if not pid:
        raise ConsoleError("Missing policy.")
    if any(d["policy"] == pid for d in devices()["items"]):
        raise ConsoleError("Tablets still use this policy. Move them to another policy first.")
    _g("DELETE", "/%s/policies/%s" % (ent, _seg(pid, "policy")))
    ctx.audit("amapi.policy.delete", pid)
    return {"message": "Policy deleted."}


def device_policy(ctx, body):
    ent, did, pol = _ent(), body.get("id") or "", body.get("policy") or ""
    if not did or not pol:
        raise ConsoleError("Choose a tablet and a policy.")
    _g("PATCH", "/%s/devices/%s" % (ent, _seg(did, "tablet")), {"policyName": "%s/policies/%s" % (ent, _seg(pol, "policy"))}, {"updateMask": "policyName"})
    ctx.audit("amapi.device.policy", did, policy=pol)
    return {"message": "Tablet moved to policy %s." % pol}


def device_cmd(ctx, body):
    ent, did, cmd = _ent(), body.get("id") or "", body.get("do") or ""
    if cmd not in ("LOCK", "REBOOT"):
        raise ConsoleError("Unknown command.")
    _g("POST", "/%s/devices/%s:issueCommand" % (ent, _seg(did, "tablet")), {"type": cmd})
    ctx.audit("amapi.device." + cmd.lower(), did)
    return {"message": "%s sent." % cmd.capitalize()}


def device_wipe(ctx, body):
    ent, did = _ent(), body.get("id") or ""
    if not did:
        raise ConsoleError("Missing tablet.")
    _g("DELETE", "/%s/devices/%s" % (ent, _seg(did, "tablet")))
    ctx.audit("amapi.device.wipe", did)
    return {"message": "Tablet is being factory reset and removed."}


def token_create(ctx, body):
    ent, pol = _ent(), body.get("policy") or ""
    if not pol:
        raise ConsoleError("Choose the policy the tablets will get.")
    days = max(1, min(30, int(body.get("days") or 1)))
    r = _g("POST", "/%s/enrollmentTokens" % ent, {"policyName": "%s/policies/%s" % (ent, pol), "duration": "%ds" % (days * 86400), "oneTimeOnly": bool(body.get("one_time")),
                                                   "allowPersonalUsage": "PERSONAL_USAGE_DISALLOWED"})
    ctx.audit("amapi.token", pol, days=days)
    return {"message": "Enrolment code created (valid %d days). Open the Enrolment list to scan its QR code." % days, "code": r.get("value", "")}


def _dev_raw(did):
    return _g("GET", "/%s/devices/%s" % (_ent(), _seg(did, "tablet")))


def device(q):
    did = (q.get("id") or [""])[0] if isinstance(q.get("id"), list) else q.get("id", "")
    if not did:
        raise ConsoleError("Missing tablet.")
    d = _dev_raw(did)
    hw, sw, mem = d.get("hardwareInfo") or {}, d.get("softwareInfo") or {}, d.get("memoryInfo") or {}
    reps = d.get("applicationReports") or []
    bad = [("%s: %s" % (r.get("displayName") or r.get("packageName"), r.get("state"))) for r in reps if r.get("state") not in ("INSTALLED", None) and r.get("applicationSource") != "SYSTEM_APP_FACTORY_VERSION"]
    nc = ["%s (%s)" % (n.get("settingName"), n.get("nonComplianceReason")) for n in d.get("nonComplianceDetails") or []]
    user_apps = sorted("%s %s" % (r.get("displayName") or r.get("packageName"), r.get("versionName") or "") for r in reps if r.get("applicationSource") == "INSTALLED_FROM_PLAY_STORE" or r.get("applicationSource") == "INSTALLED_FROM_PLAY")
    ev = [("%s  %s" % ((e.get("eventTime") or "")[:19].replace("T", " "), e.get("eventType"))) for e in (d.get("powerManagementEvents") or [])[-5:]]
    return {"brand": hw.get("brand") or "", "hardware": hw.get("hardware") or "", "security_patch": sw.get("securityPatchLevel") or "", "build": sw.get("androidBuildNumber") or "", "play_services": sw.get("deviceKernelVersion") or "",
            "ram": mem.get("totalRam"), "storage": mem.get("totalInternalStorage"), "user_apps": "\n".join(user_apps) or "—", "install_problems": "\n".join(bad) or "None", "compliance": "\n".join(nc) or "Compliant",
            "battery_events": "\n".join(ev) or "—", "policy_compliant": d.get("policyCompliant"), "management": d.get("managementMode") or "", "ownership": d.get("ownership") or "",
            "display": ", ".join("%sx%s" % (x.get("width"), x.get("height")) for x in d.get("displays") or []) or "—", "last_policy_sync": d.get("lastPolicySyncTime") or ""}


def installed_apps(q=None):
    def build():
        ent, out, tok = _ent(), [], None
        for _ in range(10):
            r = _g("GET", "/%s/devices" % ent, params={"pageSize": 100, **({"pageToken": tok} if tok else {})})
            out += r.get("devices") or []
            tok = r.get("nextPageToken")
            if not tok:
                break
        agg = {}
        for d in out:
            for a in d.get("applicationReports") or []:
                if a.get("applicationSource") not in ("INSTALLED_FROM_PLAY_STORE", "INSTALLED_FROM_PLAY"):
                    continue
                x = agg.setdefault(a["packageName"], {"id": a["packageName"], "name": a.get("displayName") or a["packageName"], "devices": 0, "versions": {}, "not_ok": 0})
                x["devices"] += 1
                x["versions"][a.get("versionName") or "?"] = x["versions"].get(a.get("versionName") or "?", 0) + 1
                if a.get("state") != "INSTALLED":
                    x["not_ok"] += 1
        items = []
        for x in agg.values():
            x["versions_text"] = ", ".join("%s × %d" % (k, v) for k, v in sorted(x["versions"].items(), key=lambda kv: -kv[1]))
            x["mixed"] = len(x["versions"]) > 1
            del x["versions"]
            items.append(x)
        items.sort(key=lambda x: (-x["devices"], x["name"].lower()))
        return {"items": items}
    return cache.get("installed", build)


def device_lost(ctx, body):
    ent, did = _ent(), body.get("id") or ""
    on = body.get("on", True)
    if on:
        msg = (body.get("message") or "This tablet is company property. Please return it.").strip()
        params = {"lostMessage": {"defaultMessage": msg}}
        if body.get("phone"):
            params["lostPhoneNumber"] = {"defaultMessage": body["phone"]}
        _g("POST", "/%s/devices/%s:issueCommand" % (ent, _seg(did, "tablet")), {"type": "START_LOST_MODE", "startLostModeParams": params})
    else:
        _g("POST", "/%s/devices/%s:issueCommand" % (ent, _seg(did, "tablet")), {"type": "STOP_LOST_MODE"})
    ctx.audit("amapi.device.lost", did, on=bool(on))
    return {"message": "Lost mode %s." % ("started" if on else "stopped")}


def device_clear(ctx, body):
    ent, did = _ent(), body.get("id") or ""
    pk = [x for x in re.split(r"[\s,;]+", body.get("apps") or "") if x]
    if not pk:
        raise ConsoleError("Enter at least one app package name.")
    _g("POST", "/%s/devices/%s:issueCommand" % (ent, _seg(did, "tablet")), {"type": "CLEAR_APP_DATA", "clearAppsDataParams": {"packageNames": pk}})
    ctx.audit("amapi.device.clear", did, apps=len(pk))
    return {"message": "App data is being cleared on the tablet."}


def policy_copy(ctx, body):
    ent, src, dst = _ent(), body.get("id") or "", re.sub(r"[^a-z0-9_-]", "-", (body.get("name") or "").strip().lower()).strip("-")
    if not dst:
        raise ConsoleError("Give the copy a name.")
    p = _g("GET", "/%s/policies/%s" % (ent, _seg(src, "policy")))
    p.pop("name", None)
    p.pop("version", None)
    _g("PATCH", "/%s/policies/%s" % (ent, _seg(dst, "policy")), p)
    ctx.audit("amapi.policy.copy", dst, source=src)
    return {"message": "Policy %s created as a copy of %s." % (dst, src)}


def policy_app(ctx, body):
    ent, pid, pk = _ent(), body.get("id") or "", body.get("package") or ""
    p = _g("GET", "/%s/policies/%s" % (ent, _seg(pid, "policy")))
    apps = p.get("applications") or []
    a = next((x for x in apps if x.get("packageName") == pk), None)
    if not a:
        raise ConsoleError("That app is not in this policy.")
    if body.get("install_type") in ("FORCE_INSTALLED", "AVAILABLE", "BLOCKED"):
        a["installType"] = body["install_type"]
    if body.get("permissions") in ("GRANT", "PROMPT", "DENY"):
        a["defaultPermissionPolicy"] = body["permissions"]
    if body.get("auto_update") in ("AUTO_UPDATE_DEFAULT", "AUTO_UPDATE_POSTPONED", "AUTO_UPDATE_HIGH_PRIORITY"):
        a["autoUpdateMode"] = body["auto_update"]
    mv = str(body.get("min_version") or "").strip()
    if mv == "0":
        a.pop("minimumVersionCode", None)
    elif mv:
        if not mv.isdigit():
            raise ConsoleError("Minimum version must be a number (the app's version code), or 0 to remove it.")
        a["minimumVersionCode"] = int(mv)
    mc = (body.get("config") or "").strip()
    if mc.lower() == "clear":
        a.pop("managedConfiguration", None)
    elif mc:
        try:
            cfg = json.loads(mc)
        except ValueError:
            raise ConsoleError("The app settings must be valid JSON, for example {\"key\": \"value\"}, or the word clear.")
        if not isinstance(cfg, dict):
            raise ConsoleError("The app settings must be a JSON object { ... }.")
        a["managedConfiguration"] = cfg
    p.pop("name", None)
    p.pop("version", None)
    _g("PATCH", "/%s/policies/%s" % (ent, pid), p)
    ctx.audit("amapi.policy.app", pid, app=pk)
    return {"message": "Settings for %s saved in policy %s." % (pk, pid)}


def device_meta(ctx, body):
    key = (body.get("serial") or body.get("id") or "").strip()
    if not key:
        raise ConsoleError("Missing tablet.")
    st = _load()
    m = st.setdefault("meta", {}).setdefault(key, {})
    for k in ("name", "group", "traccar"):
        if k in body:
            v = (body.get(k) or "").strip()[:60]
            if v:
                m[k] = v
            else:
                m.pop(k, None)
    _save(st)
    ctx.audit("amapi.device.meta", key)
    return {"message": "Saved."}


def roster_import(ctx, body):
    st, n = _load(), 0
    for line in (body.get("text") or "").splitlines():
        parts = [x.strip() for x in re.split(r"[,;\t]", line)]
        if not parts or not parts[0] or parts[0].lower() in ("serial", "serial number"):
            continue
        m = st.setdefault("meta", {}).setdefault(parts[0], {})
        for k, v in zip(("name", "group", "traccar"), parts[1:4]):
            if v:
                m[k] = v[:60]
        n += 1
    if not n:
        raise ConsoleError("No lines found. Use one tablet per line: serial, name, group.")
    _save(st)
    ctx.audit("amapi.roster", "import", rows=n)
    return {"message": "%d tablets saved. Names and groups appear as soon as each tablet is enrolled." % n}


def watch(q=None):
    """Problems worth a phone push (read by the dashboard's automation 'Tablet watch')."""
    try:
        dv = devices()["items"]
    except ConsoleError as e:
        return {"problems": [], "error": str(e)}
    out = []
    for d in dv:
        nm = d["label"] or d["serial"] or d["id"]
        if d["state"] not in ("ACTIVE", "PROVISIONING"):
            out.append({"key": "state:" + d["id"], "title": "Tablet %s is %s" % (nm, (d["state"] or "unknown").lower()), "msg": "Check it in Android (Google) > Tablets."})
        elif d["age_s"] is not None and d["age_s"] > 86400:
            out.append({"key": "silent:" + d["id"], "title": "Tablet %s silent for %d h" % (nm, d["age_s"] // 3600), "msg": "No report from the tablet. Is it off, out of battery or off Wi-Fi?"})
        if d.get("app_fail"):
            out.append({"key": "apps:%s:%s" % (d["id"], d["app_fail"]), "title": "Tablet %s: %d app(s) not installed" % (nm, d["app_fail"]), "msg": "Open the tablet's details to see which."})
        if d["problems"]:
            out.append({"key": "policy:%s:%s" % (d["id"], d["problems"]), "title": "Tablet %s does not match its policy" % nm, "msg": "%d setting(s) cannot be applied." % d["problems"]})
    return {"problems": out}


def refresh(ctx, body):
    cache.clear()
    return {"message": "Refreshed."}


GET_ROUTES = {"watch": watch, "device": device, "installed": installed_apps, "overview": overview, "setup": setup, "policies": policies, "devices": devices, "tokens": tokens}
POST_ROUTES = {"connect": connect, "signup": signup, "finish": finish, "policy_save": policy_save, "policy_delete": policy_delete, "device_policy": device_policy,
               "device_cmd": device_cmd, "policy_app": policy_app, "device_meta": device_meta, "roster_import": roster_import, "device_lost": device_lost, "device_clear": device_clear, "policy_copy": policy_copy, "device_wipe": device_wipe, "token_create": token_create, "refresh": refresh}
