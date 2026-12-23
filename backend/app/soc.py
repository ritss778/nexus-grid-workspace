"""Security centre: what the separate tools know, on one page. Administrators only, because it spans all divisions. Read only.
Every source is asked on its own; one that does not answer is named under "missing" and never shown as zero."""
import logging
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import timedelta

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import live, lockout
from .auditchain import _admin
from .auth import current  # noqa: F401
from .db import SessionLocal, get_db
from .models import Audit, now

log = logging.getLogger("nexus.soc")
router = APIRouter(prefix="/api/soc")
_pool = ThreadPoolExecutor(10, thread_name_prefix="soc")
NAMES = {"attacks": "Intrusion detection", "blocked": "CrowdSec", "signins": "Sign-ins", "devices": "Network watch", "certs": "Certificates", "software": "Fleet", "virus": "NAS antivirus", "posture": "Hardening checks", "lockouts": "Lockouts"}
FAILED = ("signin.refused", "console.unlock_failed", "ad.password_change.failed")


def _count(by, top=0):
    """Counted by the log server over all alerts of 24 hours, so a noisy harmless rule can't push a serious one out of the list."""
    sel = '{job="syslog",host="opnsense",app="suricata"} |= "\\"alert\\"" | json sig="alert.signature", sev="alert.severity", kind="alert.category", act="alert.action", src="src_ip" | __error__=""'
    q = f"sum(count_over_time({sel} [24h])) by ({by})"
    r = httpx.get("http://127.0.0.1:3100/loki/api/v1/query", params={"query": f"topk({top}, {q})" if top else q}, timeout=35)
    r.raise_for_status()
    return [(x["metric"], int(float(x["value"][1]))) for x in r.json()["data"]["result"]]


def _ids():
    rules = [{"name": m.get("sig", "?"), "kind": m.get("kind", ""), "severity": int(m.get("sev") or 3), "stopped": m.get("act") == "blocked", "count": n} for m, n in _count("sig,sev,kind,act")]
    rules.sort(key=lambda x: (x["severity"], -x["count"]))
    return {"total": sum(x["count"] for x in rules), "stopped": sum(x["count"] for x in rules if x["stopped"]), "serious": sum(x["count"] for x in rules if x["severity"] == 1), "noticed": sum(x["count"] for x in rules if x["severity"] == 2),
            "rules": rules[:12], "sources": [{"ip": m.get("src", "?"), "count": n} for m, n in sorted(_count("src", 8), key=lambda x: -x[1])]}


def _need(v):
    if v is None:
        raise RuntimeError("no answer")
    return v


def _signins(p):
    ev = lockout._eng("GET", "authentik", "events", p)["events"]
    bad = [e for e in ev if e["action"] in ("login failed", "suspicious request")]
    with SessionLocal() as db:
        since = now() - timedelta(hours=24)
        rows = db.scalars(select(Audit).where(Audit.at >= since, Audit.action.in_(FAILED)).order_by(Audit.id.desc()).limit(200)).all()
        ok = db.scalar(select(func.count()).select_from(Audit).where(Audit.at >= since, Audit.action == "signin")) or 0
        mine = [{"at": a.at.isoformat(), "who": a.actor, "what": {"signin.refused": "Sign-in refused", "console.unlock_failed": "Wrong console password", "ad.password_change.failed": "Password change failed"}[a.action], "from": a.ip} for a in rows]
    return {"good_24h": ok, "failed_24h": len(rows), "recent": (mine + [{"at": e["when"], "who": e["who"], "what": e["action"].capitalize(), "from": e["from"]} for e in bad])[:25],
            "repeated": [{"who": k, "count": v} for k, v in Counter(a.actor for a in rows).most_common(6) if v >= 3]}


def _devices(p):
    d, ip = lockout._eng("GET", "lanwatch", "overview", p), lockout._eng("GET", "ipam", "overview", p)
    c = d["counts"]
    un = [x for x in ip["unrecorded"] if x.get("up")]
    return {"online": c["online"], "known": sum(1 for h in d["hosts"] if h["known"]), "unknown_online": sum(1 for h in d["hosts"] if h["online"] and not h["known"]), "unrecorded": len(un),
            "newest": sorted(({"name": h["name"] or h["dns"] or h["vendor"] or "?", "ip": h["ip"], "mac": h["mac"], "vendor": h["vendor"], "first": h["first"], "online": h["online"]} for h in d["hosts"] if not h["known"]), key=lambda h: str(h["first"]), reverse=True)[:12]}


def _certs(p):
    it = [c for c in lockout._eng("GET", "certs", "certs", p)["items"] if c.get("days") is not None]
    return {"total": len(it), "soon": sum(c["days"] <= 21 for c in it), "items": sorted(({"name": c["name"], "days": c["days"], "auto": c["auto"]} for c in it), key=lambda c: c["days"])[:8]}


def _software(p):
    c = lockout._eng("GET", "mdm", "overview", p)["counts"]
    return {"vulnerable": _need(c.get("vulnerable_software")), "computers": c.get("fleet"), "issues": c.get("issues")}


def _virus(p):
    d = lockout._eng("GET", "truenas", "antivirus", p)
    return {"running": str(d["app"].get("state", "")).upper() in ("RUNNING", "ACTIVE"), "signatures": d.get("signatures"), "found_30d": d["counts"]["detections_30d"], "suspicious_30d": d["counts"]["suspicious_30d"], "last": (d.get("last_hourly") or {}).get("time"),
            "items": [str(x.get("file") or x.get("path") or x)[-120:] if isinstance(x, dict) else str(x)[-120:] for x in d["detections"][:8]]}


def _posture(p):
    d = lockout._eng("GET", "posture", "overview", p)
    return {**{k: d["counts"][k] for k in ("total", "pass", "fail", "accepted", "score")}, "failed": [{"title": c["title"], "why": c["why"]} for c in d["checks"] if not c["ok"] and c["level"] != "accepted"][:8]}


def _locks():
    with SessionLocal() as db:
        rows = db.scalars(select(lockout.Lockout).where(lockout.Lockout.status == "active")).all()
        return {"active": len(rows), "names": [x.name for x in rows][:10]}


def _verdict(d, missing):
    """One word and the reasons, worst first."""
    bad, warn = [], []
    g = lambda k, f: (d.get(k) or {}).get(f) or 0
    if g("virus", "found_30d"): bad.append("The NAS antivirus found an infected file")
    if g("attacks", "serious"): warn.append(f"{g('attacks', 'serious')} serious attack attempts seen in 24 hours (an attempt is not a break-in)")
    if g("posture", "fail"): bad.append(f"{g('posture', 'fail')} hardening checks failed")
    if d.get("virus") and not d["virus"]["running"]: warn.append("The NAS antivirus is not running")
    if g("certs", "soon"): warn.append(f"{g('certs', 'soon')} certificates expire within 3 weeks")
    if (d.get("signins") or {}).get("repeated"): warn.append("Repeated failed sign-ins by the same person")
    if g("software", "vulnerable"): warn.append(f"{g('software', 'vulnerable')} programs with known weaknesses on company computers")
    if g("devices", "unrecorded"): warn.append(f"{g('devices', 'unrecorded')} devices online that nobody has recorded")
    if missing: warn.append("No answer from: " + ", ".join(missing))
    return {"state": "act" if bad else "look" if warn else "calm", "reasons": bad + warn}


@router.get("")
def overview(p=Depends(_admin)):
    def build():
        jobs = {"attacks": _ids, "blocked": lambda: {"addresses": int(_need(live.one("opnsense_crowdsec_decisions"))), "alerts_24h": live.one("opnsense_crowdsec_alerts_24h")}, "signins": lambda: _signins(p), "devices": lambda: _devices(p),
                "certs": lambda: _certs(p), "software": lambda: _software(p), "virus": lambda: _virus(p), "posture": lambda: _posture(p), "lockouts": _locks}
        futs = {k: _pool.submit(f) for k, f in jobs.items()}
        wait(list(futs.values()), timeout=40)
        d, missing = {}, []
        for k, f in futs.items():
            try:
                d[k] = f.result(timeout=0)
            except Exception as e:
                log.info("soc %s: %s", k, type(e).__name__)
                d[k] = None
                missing.append(NAMES[k])
        return {**d, "missing": missing, "verdict": _verdict(d, missing), "at": now().isoformat()}
    return live.cached(("soc",), 90, build)
