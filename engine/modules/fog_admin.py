# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Imaging & PXE — FOG Project + netboot.xyz + ISO library.
FOG REST API (fog-api-token / fog-user-token) for hosts, images and tasks; the Arch's restricted key (fog-status,
iso-list, iso-delete, iso-menu) for services, disk and the ISO library. PXE boot itself is handed out by OPNsense DHCP."""
import base64, json
from consoles import ConsoleError, Cache, env_file, http, need

CFG = env_file("fog-api.env")
API = CFG.get("FOG_URL", "").rstrip("/")             # e.g. http://fog.example.com/fog
WEB = API + "/management"
cache = Cache(10)
TASKS = {1: "Deploy", 2: "Capture", 10: "Hardware inventory", 14: "Wake-up", 17: "Deploy (no snapins)", 4: "Memtest86+", 5: "Test disk",
         6: "Disk surface test", 18: "Fast wipe", 19: "Normal wipe", 20: "Full wipe", 3: "Debug", 15: "Deploy (debug)", 16: "Capture (debug)"}
DANGEROUS = {18, 19, 20}                       # wipes need a typed confirmation
STATES = {1: "Queued", 2: "In progress", 3: "In progress", 4: "Complete", 5: "Cancelled", 6: "Failed", 7: "Checked in"}


def fog(method, path, body=None):
    if not CFG.get("FOG_API_TOKEN"):
        raise ConsoleError("FOG API tokens are missing (/etc/nexus-grid/credentials/fog-api.env).", 503)
    h = {"fog-api-token": base64.b64encode(CFG["FOG_API_TOKEN"].encode()).decode(),
         "fog-user-token": base64.b64encode(CFG["FOG_USER_TOKEN"].encode()).decode()}
    return http(method, API + "/" + path.lstrip("/"), body, h, what="FOG", timeout=25)


def rows(path):
    r = fog("GET", path)
    if isinstance(r, dict):
        for k in ("data", path.split("/")[0] + "s"):
            if isinstance(r.get(k), list):
                return r[k]
    return r if isinstance(r, list) else []


def arch(verb):
    """Commands on the FOG server itself (ISO menu, netboot): needs the SSH helper of the Linux hosts module."""
    try:
        import arch_admin
    except ImportError:
        raise ConsoleError("This needs the Linux hosts module, which comes in an update. Do it on the FOG server for now.", 501)
    return arch_admin.ssh(verb, timeout=60)


def _host(h):
    macs = h.get("macs") or h.get("primac") or ""
    if isinstance(macs, list):
        macs = [m.get("mac") if isinstance(m, dict) else m for m in macs]
    elif isinstance(macs, str):
        macs = [m for m in macs.replace(",", " ").split() if m]
    inv = h.get("inventory") or {}
    return {"id": int(h["id"]), "name": h.get("name"), "description": h.get("description") or "", "ip": h.get("ip") or "", "macs": macs,
            "image_id": int(h.get("imageID") or 0), "image": (h.get("image") or {}).get("name") if isinstance(h.get("image"), dict) else h.get("imagename") or "",
            "deployed": h.get("deployed"), "created": h.get("createdTime"), "pending": h.get("pending") in (1, "1", True),
            "ping": h.get("pingstatus") or h.get("pingstatuscode"), "task": h.get("task") if isinstance(h.get("task"), dict) else None,
            "cpu": inv.get("cpuman", "") + " " + inv.get("cpuversion", "") if inv else "", "mem": inv.get("mem") if inv else "",
            "model": inv.get("sysproduct") if inv else "", "serial": inv.get("sysserial") if inv else "", "hdd": inv.get("hddmodel") if inv else ""}


def _image(i):
    return {"id": int(i["id"]), "name": i.get("name"), "description": i.get("description") or "", "path": i.get("path"),
            "os": (i.get("os") or {}).get("name") if isinstance(i.get("os"), dict) else i.get("osname") or "", "os_id": int(i.get("osID") or 0),
            "type": (i.get("imagetype") or {}).get("name") if isinstance(i.get("imagetype"), dict) else "", "type_id": int(i.get("imageTypeID") or 0),
            "size": i.get("size"), "srvsize": i.get("srvsize"), "deployed": i.get("deployed"), "created": i.get("createdTime"), "by": i.get("createdBy"),
            "enabled": str(i.get("isEnabled")) == "1", "protected": str(i.get("protected")) == "1", "compress": i.get("compress"),
            "hosts": len(i.get("hosts") or []) if isinstance(i.get("hosts"), list) else i.get("hosts")}


def _task(t):
    host = t.get("host") if isinstance(t.get("host"), dict) else {}
    return {"id": int(t["id"]), "name": t.get("name"), "host": host.get("name") or t.get("hostname") or "", "host_id": int(t.get("hostID") or 0),
            "type_id": int(t.get("typeID") or 0), "type": TASKS.get(int(t.get("typeID") or 0), (t.get("type") or {}).get("name", "") if isinstance(t.get("type"), dict) else ""),
            "state_id": int(t.get("stateID") or 0), "state": STATES.get(int(t.get("stateID") or 0), "?"), "pct": float(t.get("percent") or t.get("pct") or 0),
            "bpm": t.get("bpm"), "elapsed": t.get("timeElapsed"), "remaining": t.get("timeRemaining"), "copied": t.get("dataCopied"), "total": t.get("dataTotal"),
            "created": t.get("createdTime"), "by": t.get("createdBy"), "image_id": int(t.get("imageID") or 0)}


def status(q=None):
    def load():
        try:
            st = json.loads(arch("fog-status") or "{}")
        except (ConsoleError, ValueError) as e:
            st = {"error": str(e)}
        isos = []
        try:
            isos = [json.loads(l) for l in arch("iso-list").splitlines() if l.startswith("{")]
        except ConsoleError:
            pass
        ver = fog("GET", "system/status")
        return st, isos, ver.get("version") if isinstance(ver, dict) else None
    return cache.get("status", load)


def overview(q):
    st, isos, ver = status()
    hosts, images = [_host(h) for h in rows("host")], [_image(i) for i in rows("image")]
    tasks = [_task(t) for t in rows("task") if int(t.get("stateID") or 0) in (1, 2, 3)]
    svc = st.get("services") or {}
    return {"version": ver, "web": WEB, "services": svc, "services_ok": sum(1 for v in svc.values() if v == "active"), "services_total": len(svc),
            "disk": st.get("disk"), "images_on_disk": st.get("images_on_disk", []), "netboot": st.get("netboot", []), "isos": isos,
            "counts": {"hosts": len(hosts), "images": len(images), "active_tasks": len(tasks), "pending_hosts": sum(1 for h in hosts if h["pending"]),
                       "isos": len(isos), "windows_isos": sum(1 for i in isos if i.get("kind") == "windows")},
            "tasks": tasks, "error": st.get("error")}


def hosts(q):
    return {"hosts": [_host(h) for h in rows("host")], "images": [{"id": i["id"], "name": i["name"]} for i in map(_image, rows("image"))], "tasktypes": TASKS}


def images(q):
    return {"images": [_image(i) for i in rows("image")],
            "os": [{"id": int(o["id"]), "name": o["name"]} for o in rows("os")],
            "types": [{"id": int(t["id"]), "name": t["name"]} for t in rows("imagetype")]}


def tasks(q):
    allt = [_task(t) for t in rows("task")]
    return {"active": [t for t in allt if t["state_id"] in (1, 2, 3)], "recent": sorted([t for t in allt if t["state_id"] not in (1, 2, 3)], key=lambda t: str(t["created"]), reverse=True)[:60]}


def isos(q):
    _, iso, _ = status()
    return {"isos": iso, "upload": "scp file.iso root@" + (__import__("urllib.parse").parse.urlparse(API).hostname or "<FOG server>") + ":/images/isos/   (or WinSCP), then press Rebuild menu"}


GET_ROUTES = {"overview": overview, "hosts": hosts, "images": images, "tasks": tasks, "isos": isos}


# ------------------------------------------------------------------ actions
def task(ctx, body):
    hid, ttype = int(need(body, "host_id")[0]), int(need(body, "type")[0])
    if ttype not in TASKS:
        raise ConsoleError("Unknown task type.")
    h = next((x for x in map(_host, rows("host")) if x["id"] == hid), None)
    if not h:
        raise ConsoleError("Host not found.", 404)
    if ttype in DANGEROUS and body.get("confirm") != h["name"]:
        raise ConsoleError("Wiping erases the disk. Type the host name to confirm.")
    if ttype in (1, 2, 17) and not h["image_id"]:
        raise ConsoleError("Assign an image to this host first.")
    r = fog("POST", f"host/{hid}/task", {"taskTypeID": ttype, "taskName": f"{TASKS[ttype]} · {h['name']} (dashboard)", "shutdown": bool(body.get("shutdown")),
                                         "wol": body.get("wol", True), "debug": False, "deploySnapins": ttype == 1, "passreset": None, "sessionjoin": None})
    ctx.audit("fog.task." + TASKS[ttype].lower().replace(" ", "_"), h["name"], image=h["image"])
    cache.clear()
    return {"ok": True, "result": r if isinstance(r, dict) else None}


def cancel(ctx, body):
    tid = int(need(body, "id")[0])
    fog("DELETE", f"task/{tid}/cancel")
    ctx.audit("fog.task.cancel", tid)
    cache.clear()
    return {"ok": True}


def host_update(ctx, body):
    hid = int(need(body, "id")[0])
    upd = {}
    if "image_id" in body:
        upd["imageID"] = int(body["image_id"] or 0)
    if "description" in body:
        upd["description"] = str(body["description"])[:250]
    if "name" in body and body["name"]:
        upd["name"] = str(body["name"]).strip()[:15]
    fog("PUT", f"host/{hid}", upd)
    ctx.audit("fog.host.update", hid, fields=",".join(upd))
    return {"ok": True}


def host_delete(ctx, body):
    hid = int(need(body, "id")[0])
    h = next((x for x in map(_host, rows("host")) if x["id"] == hid), None)
    if not h or body.get("confirm") != h["name"]:
        raise ConsoleError("Type the host name to confirm.")
    fog("DELETE", f"host/{hid}")
    ctx.audit("fog.host.delete", h["name"])
    return {"ok": True}


def image_create(ctx, body):
    name = str(need(body, "name")[0]).strip()
    if not name or len(name) > 40 or not all(c.isalnum() or c in "-_." for c in name):
        raise ConsoleError("Image name: letters, digits, - _ . (max 40).")
    fog("POST", "image", {"name": name, "description": str(body.get("description") or "")[:250], "path": name, "osID": int(body.get("os_id") or 9),
                          "imageTypeID": int(body.get("type_id") or 1), "imagePartitionTypeID": 1, "compress": 6, "format": 5,
                          "isEnabled": 1, "toReplicate": 1, "storagegroups": [1]})
    ctx.audit("fog.image.create", name)
    return {"ok": True}


def image_delete(ctx, body):
    iid = int(need(body, "id")[0])
    i = next((x for x in map(_image, rows("image")) if x["id"] == iid), None)
    if not i or body.get("confirm") != i["name"]:
        raise ConsoleError("Type the image name to confirm.")
    if i["protected"]:
        raise ConsoleError("This image is protected in FOG.")
    fog("DELETE", f"image/{iid}")
    ctx.audit("fog.image.delete", i["name"])
    return {"ok": True}


def iso_delete(ctx, body):
    name = str(need(body, "name")[0])
    if body.get("confirm") != name:
        raise ConsoleError("Type the file name to confirm.")
    r = arch("iso-delete " + name)
    if '"ok":true' not in r.replace(" ", ""):
        raise ConsoleError("Could not delete: " + r[:200])
    ctx.audit("fog.iso.delete", name)
    cache.clear()
    return {"ok": True}


def iso_menu(ctx, body):
    out = arch("iso-menu")
    ctx.audit("fog.iso.menu", "rebuild")
    cache.clear()
    return {"ok": True, "result": out.strip()}


def refresh(ctx, body):
    cache.clear()
    return {"ok": True}


POST_ROUTES = {"task": task, "cancel": cancel, "host/update": host_update, "host/delete": host_delete, "image/create": image_create,
               "image/delete": image_delete, "iso/delete": iso_delete, "iso/menu": iso_menu, "refresh": refresh}
