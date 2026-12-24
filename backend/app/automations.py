"""Automations — small routines the dashboard runs by itself and tells the superadmins about by phone push (ntfy).
Every recipe only READS the estate (Prometheus / the infra map) and sends a message; none changes a server.
State (switches, per-recipe memory, last 60 log lines) lives in settings["automations"]. Run-now is available for each recipe."""
import logging, time
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, checklist, config, infra, live, maintenance, push
from .auth import audit, current
from .db import get_db, session_scope
from .models import Setting

log = logging.getLogger("nexus.auto")
router = APIRouter(prefix="/api/automations")
TZ = ZoneInfo(S.data["org"].get("timezone") or "UTC")
KEY = "automations"

RECIPES = [
    {"id": "down-watch", "name": "Down watch", "icon": "alert", "when": "Every minute", "default": True,
     "what": "If a server, service or device stays down for 10 minutes, push one message. When it comes back, push a 'recovered' message. Nothing repeats while it stays down."},
    {"id": "storage-guard", "name": "Storage guard", "icon": "disk", "when": "Every 10 minutes", "default": True,
     "what": "When a Proxmox storage pool passes 90 % full, or is forecast to fill within 14 days at its current growth, push a warning (once a day per pool) so backups and VMs never run out of space unnoticed."},
    {"id": "tablet-watch", "name": "Tablet watch", "icon": "alert", "when": "Every 10 minutes", "default": True,
     "what": "Company phones and tablets in NEXUS-GRID MDM: tells you once a day when one has not reported for a day (up to a month; after that it counts as put away)."},
    {"id": "daily-digest", "name": "Morning digest", "icon": "sun", "when": "Every day 08:00 (local time)", "default": True,
     "what": "One short summary: how many servers and services are up, what is down, open critical alerts, how many Linux machines are joined to the domain."},
    {"id": "checklist-nudge", "name": "Checklist nudge", "icon": "check", "when": "Weekdays 10:00 (local time)", "default": False,
     "what": "If today's daily IT checklist items are not all ticked yet, push a reminder with how many are left."},
    {"id": "backup-watch", "name": "Backup watch", "icon": "disk", "when": "Every 30 minutes + 08:15 summary", "default": True,
     "what": "Watches every Proxmox, ERP SQL, cloud-copy and dashboard backup. A failed, stale or missing backup is pushed once a day; every morning one line says whether last night was clean. Replaces the nightly vzdump e-mails (and the tickets they created)."},
    {"id": "renewals-watch", "name": "Renewals & licences", "when": "Every day 09:00 (local time)", "icon": "key", "default": True,
     "what": "Licences, subscriptions, domains and contracts you list under IT desk (TallyPrime rental, SIM plans, certificates…). Pushes 30, 14, 7 and 1 day before — and every day once overdue."},
    {"id": "purchase-followup", "name": "Purchase follow-up", "icon": "check", "when": "Weekdays 11:00 (local time)", "default": True,
     "what": "Purchase and payment requests you sent for approval (printer, Wi-Fi extender, NAS, ERP server, vendor invoices…). Reminds you when one has waited 3 days with no answer, then every 3 days."},
    {"id": "worklog-draft", "name": "Daily work log", "icon": "sun", "when": "Weekdays 17:30 (local time)", "default": True,
     "what": "Drafts today's activity sheet from what you actually did in the dashboard (changes, approvals, restarts, joins). Open Automations → IT desk to copy it into the daily timesheet."},
    {"id": "onboarding-watch", "name": "Onboarding watch", "icon": "check", "when": "Weekdays 09:30 (local time)", "default": True,
     "what": "Looks after new joiners: requests waiting more than a day for your review, people starting within 3 days whose set-up is unfinished or failed, first passwords nobody collected, accounts that never signed in 5+ days after creation, and probation reviews due in 14 days. One short push, each item once."},
    {"id": "offboarding-watch", "name": "Offboarding watch", "icon": "check", "when": "Weekdays 09:45 (local time)", "default": True,
     "what": "Looks after leavers: requests from the shared link waiting more than a day, leaving processes still in draft 2 days before the last day, a scheduled switch-off that did not happen, failed clean-ups, and equipment-return items still unticked a week after the last day. One short push, each item once."},
    {"id": "join-reminder", "name": "Domain-join reminder", "icon": "key", "when": "Mondays 09:00 (local time)", "default": False,
     "what": "Lists Linux servers that are still waiting to join the Active Directory domain (Windows servers are intentionally never joined)."},
]


def now_h(h):
    return datetime.now(TZ).hour == h and datetime.now(TZ).minute >= 15


def _desk(db):
    row = db.get(Setting, "workdesk")
    v = dict(row.value or {}) if row else {}
    v.setdefault("purchases", []); v.setdefault("renewals", [])
    return v


def _desk_save(db, v):
    row = db.get(Setting, "workdesk")
    if row:
        row.value = v
    else:
        db.add(Setting(key="workdesk", value=v))
    db.commit()


NICE = {"console": "Changed things in admin consoles", "hosts": "Restarted services / updated Linux hosts", "automation": "Switched automations", "office": "Opened or created office files",
        "onboard": "Onboarding / leaving work", "lifecycle": "Joiner / leaver / mover jobs", "cloudflare": "Cloudflare changes", "power": "Power actions on machines", "user": "User and access changes",
        "ticket": "Tickets handled", "asset": "Asset work", "desk": "IT desk requests and renewals"}


def worklog(db, day=None):
    """Draft of what the person did today, from the audit trail. Counts per kind of work, with a few examples."""
    from sqlalchemy import select
    from .models import Audit
    start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0) if day is None else day
    rows = db.execute(select(Audit).where(Audit.at >= start).order_by(Audit.at)).scalars().all()
    rows = [r for r in rows if (r.actor or "").lower() in config.SUPERADMINS and not r.action.startswith(("login", "logout", "auth", "session", "signin", "office.open"))]
    groups = {}
    for r in rows:
        k = r.action.split(".")[0]
        groups.setdefault(k, []).append(r)
    lines = []
    for k, lst in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        ex = sorted({(x.target or x.action)[:40] for x in lst})[:3]
        lines.append(f"{NICE.get(k, k.replace('_', ' ').capitalize())}: {len(lst)} action(s)" + (f" — e.g. {', '.join(ex)}" if ex else ""))
    return {"date": start.strftime("%d/%m/%Y"), "lines": lines, "text": f"IT activity {start.strftime('%d/%m/%Y')}\n" + "\n".join("• " + l for l in lines)}


def _state(db):
    row = db.get(Setting, KEY)
    return dict(row.value or {}) if row else {}


def _save(db, st):
    row = db.get(Setting, KEY)
    if row:
        row.value = st
    else:
        db.add(Setting(key=KEY, value=st))
    db.commit()


def _on(st, rid):
    d = {r["id"]: r["default"] for r in RECIPES}
    return (st.get("on") or {}).get(rid, d[rid])


def _log(st, rid, msg, sent=0):
    lg = list(st.get("log") or [])
    lg.insert(0, {"t": int(time.time()), "id": rid, "msg": msg[:300], "sent": sent})
    st["log"] = lg[:60]


def _notify(db, title, msg, prio="warning", tags=None):
    """Push to superadmins who turned phone alerts on; returns how many phones were told."""
    n = 0
    for u, p in push._subscribers(db):
        if u.username.lower() in config.SUPERADMINS:
            try:
                push._send(p["topic"], title, msg, prio, tags or [], "/infrastructure")
                n += 1
            except Exception as ex:
                log.warning("push %s: %s", u.username, ex)
    return n


def silent_phones(devices: dict, at: float) -> list[dict]:
    """Company phones (device owner, so not somebody's own) that stopped reporting between a day and a month ago."""
    out = []
    for did, d in (devices or {}).items():
        age = at - float(d.get("last_seen") or 0)
        if d.get("is_device_owner") and 86400 < age < 30 * 86400:
            out.append({"key": f"silent:{did}", "title": f"{d.get('name') or d.get('label') or d.get('model') or did} has been silent for {int(age // 3600)} h",
                        "msg": "The phone or tablet sends no reports. Is it off, out of battery or without internet? See Consoles, NEXUS-GRID MDM."})
    return out


def _run(db, rid, force=False):
    st, mem = _state(db), None
    mem = dict((st.get("mem") or {}).get(rid) or {})
    now = time.time()
    d = infra._build()
    nodes = [n for n in d["nodes"] if n["kind"] != "pool"]
    sent, msg = 0, "nothing to report"
    if rid == "down-watch":
        act = maintenance.active(db)
        down = {n["id"]: n for n in nodes if n["status"] == "down" and not maintenance.covers(act, n["id"])}   # planned work is not an incident
        since = mem.get("since", {})
        alerted = set(mem.get("alerted", []))
        inc = _incidents(db)
        for i in list(since):
            if i not in down:                                                   # recovered
                for x in inc:
                    if x["id"] == i and not x.get("end"):
                        x["end"] = int(now)
                if i in alerted:
                    sent += _notify(db, "Recovered: " + since_name(mem, i), "It is answering again.", "info", ["white_check_mark"])
                since.pop(i); alerted.discard(i)
        for i, n in down.items():
            if not any(x["id"] == i and not x.get("end") for x in inc):
                inc.insert(0, {"id": i, "name": n["label"], "kind": n["kind"], "group": n["group"], "ip": n.get("ip") or "", "start": int(since.get(i, now)), "end": None})
            since.setdefault(i, now)
            mem.setdefault("names", {})[i] = n["label"]
            if now - since[i] >= 600 and i not in alerted:
                sent += _notify(db, "Down 10+ min: " + n["label"], f"{n.get('desc') or n['kind']} {n.get('ip') or ''} has not answered since {datetime.fromtimestamp(since[i], TZ):%H:%M}.", "critical", ["rotating_light"])
                alerted.add(i)
        mem["since"], mem["alerted"] = since, sorted(alerted)
        _save_incidents(db, inc)
        msg = f"{len(down)} down" + (f", {sent} message(s) sent" if sent else "")
    elif rid == "storage-guard":
        day = datetime.now(TZ).strftime("%Y-%m-%d")
        done = dict(mem.get("done") or {})
        hot = [p for p in d["pools"] if (p.get("pct") or 0) >= 90]
        for p in hot:
            if done.get(p["name"]) != day:
                sent += _notify(db, f"Storage {p['name']} {p['pct']}% full", "Free some space or move backups before it fills up.", "warning", ["floppy_disk"])
                done[p["name"]] = day
        soon = [c for c in infra._capacity() if c["days_to_full"] is not None and c["days_to_full"] <= 14]
        for c in soon:
            if done.get("f:" + c["name"]) != day:
                sent += _notify(db, f"Storage {c['name']} full in about {c['days_to_full']} days", f"Growing {c['per_day'] / 1e9:.1f} GB a day, now {c['pct']}%. Plan space or clean up.", "warning", ["chart_with_upwards_trend"])
                done["f:" + c["name"]] = day
        mem["done"] = done
        msg = ", ".join(f"{p['name']} {p['pct']}%" for p in hot) or "all pools below 90 %"
        if soon:
            msg += "; filling soon: " + ", ".join(f"{c['name']} ~{c['days_to_full']} d" for c in soon)
    elif rid == "tablet-watch":
        from . import launcher
        day = datetime.now(TZ).strftime("%Y-%m-%d")
        done = dict(mem.get("done") or {})
        probs = silent_phones(launcher._get(db)["devices"], time.time())
        for pr in probs:
            if done.get(pr["key"]) != day:
                sent += _notify(db, pr["title"], pr["msg"], "warning", ["iphone"])
                done[pr["key"]] = day
        mem["done"] = {k: v for k, v in done.items() if v == day}
        msg = "; ".join(pr["title"] for pr in probs[:5]) or "every company phone and tablet has reported within a day"
    elif rid == "daily-digest":
        c = d["counts"]
        a = (live.alerts_data() or {}).get("counts") or {}
        dm = d["domain"]
        down = [n["label"] for n in nodes if n["status"] == "down"]
        body = f"Up {c.get('up', 0)} · Down {c.get('down', 0)}" + (": " + ", ".join(down[:6]) if down else "") + f"\nAlerts: {a.get('critical', 0)} critical, {a.get('warning', 0)} warning\nLinux joined to AD: {len(dm['joined'])}/{len(dm['joined']) + len(dm['pending'])}"
        sent = _notify(db, "Good morning — estate summary", body, "info", ["sunrise"]); msg = body.replace("\n", " · ")
    elif rid == "checklist-nudge":
        left = [t["title"] for t in checklist.view(db) if not t["done"] and t["every"] == "daily"]
        if left:
            sent = _notify(db, f"{len(left)} daily IT check(s) not done", "\n".join(left[:5]), "info", ["memo"])
        msg = f"{len(left)} daily item(s) open"
    elif rid == "backup-watch":
        from . import reliability
        r = reliability._build()
        day = datetime.now(TZ).strftime("%Y-%m-%d")
        done = dict(mem.get("done") or {})
        known = set(S.data.get("backup_exempt", []))          # the ERP VMs have their own SQL backups; Directory is not in the nightly job on purpose
        bad = [x for x in r["risks"] if x["section"] == "backups" and not (x["title"].endswith("have no backup") and {n.strip() for n in x["detail"].split(",")} <= known)]
        for x in bad:
            if done.get(x["title"]) != day:
                sent += _notify(db, ("Backup problem: " if x["sev"] == "crit" else "Backup warning: ") + x["title"], x["detail"], "high" if x["sev"] == "crit" else "warning", ["floppy_disk"])
                done[x["title"]] = day
        if now_h(8) and not mem.get("sum") == day:
            sent += _notify(db, "Backups: all clean" if not bad else f"Backups: {len(bad)} issue(s)", f"{r['backups']['covered']} of {r['backups']['total']} machines have a backup job." + ("" if not bad else "\n" + "\n".join(x["title"] for x in bad[:4])), "info", ["floppy_disk"])
            mem["sum"] = day
        mem["done"] = {k: v for k, v in done.items() if v == day}
        msg = f"{len(bad)} backup issue(s)" if bad else "all backups clean"
    elif rid == "renewals-watch":
        desk = _desk(db); day = datetime.now(TZ).date(); hits = []
        done = dict(mem.get("done") or {})
        for x in desk["renewals"]:
            try:
                left = (datetime.strptime(x["due"], "%Y-%m-%d").date() - day).days
            except Exception:
                continue
            key = f"{x['id']}:{day}"
            if (left in (30, 14, 7, 1, 0) or left < 0) and key not in done:
                hits.append(f"{x['name']} — " + ("OVERDUE by %d d" % -left if left < 0 else "today" if left == 0 else f"in {left} d") + (f" ({x['owner']})" if x.get("owner") else ""))
                done[key] = 1
        if hits:
            sent = _notify(db, f"{len(hits)} renewal(s) due", "\n".join(hits[:6]), "high" if any("OVERDUE" in h or "today" in h for h in hits) else "warning", ["calendar"])
        mem["done"] = {k: 1 for k in done if k.endswith(str(day))}
        msg = "; ".join(hits) or f"{len(desk['renewals'])} tracked, none due now"
    elif rid == "purchase-followup":
        desk = _desk(db); waiting = []
        done = dict(mem.get("done") or {})
        for x in desk["purchases"]:
            if x.get("status") == "waiting":
                age = (now - x.get("sent", now)) / 86400
                if age >= 3 and now - done.get(x["id"], 0) >= 2.9 * 86400:
                    waiting.append(f"{x['item']} → {x.get('approver') or '?'} ({int(age)} d)"); done[x["id"]] = now
        if waiting:
            sent = _notify(db, f"{len(waiting)} request(s) waiting for approval", "\n".join(waiting[:6]) + "\nFollow up with the approver.", "info", ["hourglass"])
        mem["done"] = done
        msg = "; ".join(waiting) or f"{len([1 for x in desk['purchases'] if x.get('status') == 'waiting'])} waiting, none overdue"
    elif rid == "offboarding-watch":
        from datetime import date as _date
        from sqlalchemy import select as _select
        from .models import OffboardCase
        hits, done = [], dict(mem.get("done") or {})
        today = datetime.now(TZ).date()
        def once(key, text):
            if key not in done:
                done[key] = now; hits.append(text)
        reqs = ((db.get(Setting, "leave_requests") or Setting(key="x", value={})).value or {})
        for r in reqs.values():
            if r.get("status") == "new" and now - r.get("created", now) > 86400:
                once(f"req:{r['id']}", f"Leaving request for {r.get('person')} (asked by {r.get('by_name')}) has waited {int((now - r['created']) / 86400)} d")
        for c in db.scalars(_select(OffboardCase).where(OffboardCase.status.in_(("draft", "scheduled", "issues", "failed", "done")))):
            ld = c.last_day
            if c.status == "draft" and ld and 0 <= (ld - today).days <= 2:
                once(f"draft:{c.id}", f"{c.name} leaves in {(ld - today).days} d but the process is still a draft — schedule it")
            if c.status == "scheduled" and ld and (today - ld).days >= 1:
                once(f"late:{c.id}", f"{c.name}: the last day was {(today - ld).days} d ago but access is not switched off yet — check Leaving")
            if c.status in ("issues", "failed"):
                once(f"bad:{c.id}", f"{c.name}: the leaver clean-up needs attention")
            if c.status in ("done", "issues") and ld and (today - ld).days >= 7:
                eq = next((x for x in (c.checklist or []) if "equipment" in str(x.get("t", "")).lower() and not x.get("done")), None)
                if eq:
                    once(f"eq:{c.id}", f"{c.name}: equipment return still not ticked, {(today - ld).days} d after the last day")
        if hits:
            sent = _notify(db, f"Offboarding: {len(hits)} thing(s) to look at", "\n".join(hits[:6]), "warning", [])
        mem["done"] = {k: v for k, v in done.items() if now - v < 45 * 86400}
        msg = "; ".join(hits) or f"{len(reqs)} request(s) on file, nothing needs a nudge"
    elif rid == "onboarding-watch":
        import httpx as _httpx
        from datetime import date as _date
        from . import gw
        hits, done = [], dict(mem.get("done") or {})
        try:
            r = _httpx.get("http://127.0.0.1:8201/portal/onboard/api/list", timeout=20, headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": "automation", "X-Nexus-Name": "Automation", "X-Nexus-Role": "admin",
                                                                                              "X-Nexus-Groups": "[]", "X-Nexus-IP": "127.0.0.1"})
            items = r.json().get("items", []) if r.status_code == 200 else []
        except Exception:
            items = []
        today = datetime.now(TZ).date()
        def once(key, text):
            if key not in done:
                done[key] = now; hits.append(text)
        for it in items:
            nm = (it.get("invite") or {}).get("name") or "A joiner"; ostat = it.get("status"); hr = it.get("hr") or {}; sub = it.get("submitted") or 0
            if ostat == "submitted" and sub and now - sub > 86400:
                once(f"rev:{it['id']}", f"{nm}: the request has waited {int((now - sub) / 86400)} d for your review")
            try:
                sd = _date.fromisoformat(hr.get("start_date") or (it.get("joiner") or {}).get("start_date") or "")
            except Exception:
                sd = None
            if sd and 0 <= (sd - today).days <= 3 and ostat not in ("done", "cancelled"):
                once(f"start:{it['id']}", f"{nm} starts {'today' if sd == today else 'in %d d' % (sd - today).days} but set-up is '{ostat}'")
            if ostat in ("done-with-issues", "failed"):
                once(f"fail:{it['id']}", f"{nm}: set-up finished with problems — open Onboarding")
            fin = (it.get("finalised") or {}).get("at") or 0
            if ostat in ("done", "done-with-issues") and it.get("has_secret") and fin and now - fin > 86400:
                once(f"pw:{it['id']}", f"{nm}: the first password / VPN key was never collected")
            if ostat == "done" and fin and now - fin > 5 * 86400 and hr.get("username"):
                try:
                    us = gw.call("sso", "GET", "/core/users/", params={"search": hr["username"]}).json().get("results", [])
                    u = next((x for x in us if x.get("username") == hr["username"]), None)
                    if u is not None and not u.get("last_login"):
                        once(f"login:{it['id']}", f"{nm} ({hr['username']}) has not signed in 5+ days after the account was made")
                except Exception:
                    pass
            try:
                pe = _date.fromisoformat(hr.get("probation_end") or "")
                if 0 <= (pe - today).days <= 14 and ostat == "done":
                    once(f"prob:{it['id']}", f"{nm}: probation ends in {(pe - today).days} d — review due")
            except Exception:
                pass
        if hits:
            sent = _notify(db, f"Onboarding: {len(hits)} thing(s) to look at", "\n".join(hits[:6]), "warning", ["busts_in_silhouette"])
        mem["done"] = {k: v for k, v in done.items() if now - v < 45 * 86400}
        msg = "; ".join(hits) or f"{len(items)} onboarding record(s), nothing needs a nudge"
    elif rid == "worklog-draft":
        w = worklog(db)
        if w["lines"]:
            sent = _notify(db, "Your work log for today is ready", f"{len(w['lines'])} item(s). Open Automations → IT desk to copy it.", "info", ["memo"])
        msg = f"{len(w['lines'])} item(s) drafted"
    elif rid == "join-reminder":
        pend = d["domain"]["pending"]
        if pend:
            sent = _notify(db, f"{len(pend)} Linux machine(s) not on the domain yet", ", ".join(pend) + "\nJoin them to the domain (see the runbook).", "info", ["key"])
        msg = ", ".join(pend) or "everything joined"
    st.setdefault("mem", {})[rid] = mem
    st.setdefault("last", {})[rid] = int(now)
    _log(st, rid, msg + (" (run now)" if force else ""), sent)
    _save(db, st)
    return msg, sent


def _incidents(db):
    row = db.get(Setting, "incidents")
    return list((row.value or {}).get("list") or []) if row else []


def _save_incidents(db, lst):
    lst = lst[:300]
    row = db.get(Setting, "incidents")
    if row:
        row.value = {"list": lst}
    else:
        db.add(Setting(key="incidents", value={"list": lst}))
    db.commit()


def since_name(mem, i):
    return (mem.get("names") or {}).get(i, i)


def tick():
    now = datetime.now(TZ)
    with session_scope() as db:
        st = _state(db)
        last = st.get("last") or {}
        for r in RECIPES:
            rid = r["id"]
            if not _on(st, rid):
                continue
            ago = time.time() - last.get(rid, 0)
            due = {"backup-watch": ago >= 1790, "renewals-watch": now.hour == 9 and ago > 20 * 3600, "purchase-followup": now.weekday() < 5 and now.hour == 11 and ago > 20 * 3600,
                   "worklog-draft": now.weekday() < 5 and now.hour == 17 and now.minute >= 30 and ago > 20 * 3600, "down-watch": ago >= 55, "storage-guard": ago >= 590, "tablet-watch": ago >= 590,
                   "daily-digest": now.hour == 8 and ago > 20 * 3600, "join-reminder": now.weekday() == 0 and now.hour == 9 and ago > 6 * 86400,
                   "checklist-nudge": now.weekday() < 5 and now.hour == 10 and ago > 20 * 3600,
                   "onboarding-watch": now.weekday() < 5 and now.hour == 9 and now.minute >= 30 and ago > 20 * 3600,
                   "offboarding-watch": now.weekday() < 5 and now.hour == 9 and now.minute >= 45 and ago > 20 * 3600}[rid]
            if due:
                try:
                    _run(db, rid)
                except Exception as ex:
                    log.warning("automation %s: %s", rid, ex)
                    _log(st := _state(db), rid, "error: " + str(ex)[:120]); _save(db, st)


def loop():
    time.sleep(45)
    while True:
        try:
            tick()
        except Exception as ex:
            log.warning("automations tick: %s", ex)
        time.sleep(30)


def _su(p: authz.Principal = Depends(current)):
    if not p.superadmin:
        raise HTTPException(403, "Only superadmins manage automations.")
    return p


@router.get("")
def list_(p=Depends(_su), db: DB = Depends(get_db)):
    st = _state(db)
    return {"recipes": [{**r, "on": _on(st, r["id"]), "last": (st.get("last") or {}).get(r["id"])} for r in RECIPES], "log": st.get("log") or [],
            "phones": len([1 for u, _ in push._subscribers(db) if u.username.lower() in config.SUPERADMINS])}


class OnIn(BaseModel):
    on: bool


@router.post("/{rid}")
def toggle(rid: str, body: OnIn, p=Depends(_su), db: DB = Depends(get_db)):
    if rid not in {r["id"] for r in RECIPES}:
        raise HTTPException(404, "No such automation")
    st = _state(db)
    st.setdefault("on", {})[rid] = body.on
    _save(db, st)
    audit(db, p.username, "automation." + ("on" if body.on else "off"), rid)
    db.commit()
    return {"ok": True}


@router.post("/{rid}/run")
def run_now(rid: str, p=Depends(_su), db: DB = Depends(get_db)):
    if rid not in {r["id"] for r in RECIPES}:
        raise HTTPException(404, "No such automation")
    msg, sent = _run(db, rid, force=True)
    return {"msg": msg, "sent": sent}


@router.get("/incidents")
def incidents(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")
    lst, now = _incidents(db), int(time.time())
    done = [x for x in lst if x.get("end")]
    month = [x for x in lst if (x.get("end") or now) > now - 30 * 86400]
    cnt = {}
    for x in month:
        cnt[x["name"]] = cnt.get(x["name"], 0) + 1
    return {"incidents": lst, "open": len([x for x in lst if not x.get("end")]), "month": len(month),
            "avg_min": round(sum(x["end"] - x["start"] for x in done) / len(done) / 60, 1) if done else None,
            "worst": sorted(([k, v] for k, v in cnt.items()), key=lambda kv: -kv[1])[:5], "tracking_since": min([x["start"] for x in lst], default=None)}


class Purchase(BaseModel):
    item: str
    approver: str = ""
    amount: str = ""
    note: str = ""


class PurchaseSet(BaseModel):
    status: str = "waiting"          # waiting | approved | rejected | bought
    note: str = ""


class Renewal(BaseModel):
    name: str
    due: str                          # YYYY-MM-DD
    owner: str = ""
    cost: str = ""


@router.get("/desk")
def desk(p=Depends(_su), db: DB = Depends(get_db)):
    v = _desk(db)
    return {**v, "worklog": worklog(db)}


@router.post("/desk/purchase")
def purchase_add(b: Purchase, p=Depends(_su), db: DB = Depends(get_db)):
    v = _desk(db)
    v["purchases"].insert(0, {"id": "p" + str(int(time.time() * 1000)), "item": b.item.strip()[:120], "approver": b.approver.strip()[:60], "amount": b.amount.strip()[:30], "note": b.note.strip()[:300],
                              "status": "waiting", "sent": int(time.time())})
    _desk_save(db, v); audit(db, p.username, "desk.purchase_add", b.item[:60]); db.commit()
    return {"ok": True}


@router.post("/desk/purchase/{pid}")
def purchase_set(pid: str, b: PurchaseSet, p=Depends(_su), db: DB = Depends(get_db)):
    if b.status not in ("waiting", "approved", "rejected", "bought"):
        raise HTTPException(400, "Unknown status")
    v = _desk(db)
    for x in v["purchases"]:
        if x["id"] == pid:
            x["status"] = b.status
            if b.note:
                x["note"] = b.note.strip()[:300]
            x["updated"] = int(time.time())
    _desk_save(db, v); audit(db, p.username, "desk.purchase_" + b.status, pid); db.commit()
    return {"ok": True}


@router.delete("/desk/purchase/{pid}")
def purchase_del(pid: str, p=Depends(_su), db: DB = Depends(get_db)):
    v = _desk(db); v["purchases"] = [x for x in v["purchases"] if x["id"] != pid]
    _desk_save(db, v); audit(db, p.username, "desk.purchase_delete", pid); db.commit()
    return {"ok": True}


@router.post("/desk/renewal")
def renewal_add(b: Renewal, p=Depends(_su), db: DB = Depends(get_db)):
    try:
        datetime.strptime(b.due, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(400, "Date must look like 2026-12-31")
    v = _desk(db)
    v["renewals"].append({"id": "r" + str(int(time.time() * 1000)), "name": b.name.strip()[:100], "due": b.due, "owner": b.owner.strip()[:60], "cost": b.cost.strip()[:30]})
    v["renewals"].sort(key=lambda x: x["due"])
    _desk_save(db, v); audit(db, p.username, "desk.renewal_add", b.name[:60]); db.commit()
    return {"ok": True}


@router.delete("/desk/renewal/{rid}")
def renewal_del(rid: str, p=Depends(_su), db: DB = Depends(get_db)):
    v = _desk(db); v["renewals"] = [x for x in v["renewals"] if x["id"] != rid]
    _desk_save(db, v); audit(db, p.username, "desk.renewal_delete", rid); db.commit()
    return {"ok": True}


@router.get("/overnight")
def overnight(hours: int = 16, p=Depends(_su), db: DB = Depends(get_db)):
    """What happened while nobody was looking: incidents that opened or closed, what the automations sent, and notable changes — newest first."""
    from sqlalchemy import select
    from .models import Audit
    hours = max(1, min(72, hours)); since = time.time() - hours * 3600
    ev = []
    now = time.time()
    for x in _incidents(db):
        dur = (x.get("end") or now) - x.get("start", now)
        if dur < 600:                                                    # blips under 10 minutes are not worth a line
            continue
        if x.get("start", 0) >= since:
            ev.append({"t": x["start"], "kind": "down", "text": f"{x['name']} went down" + ("" if x.get("end") else " — still down")})
        if x.get("end") and x["end"] >= since:
            ev.append({"t": x["end"], "kind": "up", "text": f"{x['name']} recovered after {round(dur / 60)} min"})
    for l in (_state(db).get("log") or []):
        if l["t"] >= since and l.get("sent") and l["id"] != "down-watch":
            ev.append({"t": l["t"], "kind": "push", "text": f"{next((r['name'] for r in RECIPES if r['id'] == l['id']), l['id'])}: {l['msg'][:110]}"})
    from datetime import timezone
    start = datetime.fromtimestamp(since, timezone.utc)
    for a in db.execute(select(Audit).where(Audit.at >= start).order_by(Audit.at.desc()).limit(300)).scalars().all():
        if a.action.startswith(("hosts.", "cloudflare.", "power.", "lifecycle.", "desk.", "automation.")):
            ev.append({"t": a.at.timestamp(), "kind": "change", "text": f"{a.actor}: {a.action.replace('.', ' ')} {a.target[:50]}"})
    ev.sort(key=lambda e: -e["t"])
    return {"hours": hours, "events": ev[:40], "counts": {k: sum(1 for e in ev if e["kind"] == k) for k in ("down", "up", "push", "change")}}
