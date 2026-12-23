"""Tamper-evident audit log. Every entry gets a seal: HMAC(key, previous seal + the entry). Changing, removing or slipping in an entry
breaks the chain from that point on. The key comes from the server's data key, so database access alone is not enough to forge a seal.

A job seals new entries once a minute (after they are a minute old, so slow writes are not missed); within that first minute an entry is
not protected yet. Once a day the entries go to the log server together with the newest seal: a second copy on another machine."""
import hashlib
import hmac
import json
import logging
import threading
import time
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import BigInteger, DateTime, Integer, String, func, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz
from .auth import current
from .crypt import derive
from .db import Base, get_db, session_scope
from .models import Audit, Setting, now

log = logging.getLogger("nexus.auditchain")
router = APIRouter(prefix="/api/audit-chain")
LOKI = "http://127.0.0.1:3100/loki/api/v1/push"
FIRST = "0" * 64
_lock = threading.Lock()


class AuditSeal(Base):
    __tablename__ = "audit_seals"
    seq: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    audit_id: Mapped[int] = mapped_column(Integer, unique=True)
    seal: Mapped[str] = mapped_column(String(64))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


def _seal(key, prev, a: Audit) -> str:
    body = json.dumps([a.id, a.at.astimezone(timezone.utc).isoformat(), a.actor, a.action, a.target, a.detail, a.ip], sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hmac.new(key, (prev + body).encode(), hashlib.sha256).hexdigest()


def seal_new(db: DB, limit=5000, age=60) -> int:
    with _lock:
        last = db.scalar(select(AuditSeal).order_by(AuditSeal.seq.desc()).limit(1))
        seq, prev = (last.seq, last.seal) if last else (0, FIRST)
        key = derive(b"nexus-audit-chain-v1")
        rows = db.scalars(select(Audit).outerjoin(AuditSeal, AuditSeal.audit_id == Audit.id).where(AuditSeal.audit_id.is_(None), Audit.at < now() - timedelta(seconds=age)).order_by(Audit.id).limit(limit)).all()
        for a in rows:
            seq, prev = seq + 1, _seal(key, prev, a)
            db.add(AuditSeal(seq=seq, audit_id=a.id, seal=prev))
        db.flush()
        return len(rows)


def verify(db: DB) -> dict:
    """Walk the whole chain. Reports the first break and how many entries are affected."""
    key, prev, n, bad, expect = derive(b"nexus-audit-chain-v1"), FIRST, 0, [], 1
    for s, a in db.execute(select(AuditSeal, Audit).outerjoin(Audit, Audit.id == AuditSeal.audit_id).order_by(AuditSeal.seq).execution_options(yield_per=1000)):
        n += 1
        why = "a seal is missing" if s.seq != expect else "the entry was deleted" if a is None else "the entry was changed" if not hmac.compare_digest(_seal(key, prev, a), s.seal) else ""
        if why and len(bad) < 50:
            bad.append({"seq": s.seq, "id": s.audit_id, "why": why, "at": a.at.isoformat() if a else None, "entry": a})
        prev, expect = s.seal, s.seq + 1          # go on from the stored seal: one changed entry is one finding, not thousands
    late = db.scalar(select(func.count()).select_from(Audit).outerjoin(AuditSeal, AuditSeal.audit_id == Audit.id).where(AuditSeal.audit_id.is_(None))) or 0
    s = db.get(Setting, "audit_copy")
    out = {"ok": not bad, "sealed": n, "waiting": late, "head": prev if n else "", "breaks": bad, "copy": (s.value if s else {}) or {}}
    c = out["copy"]
    if c.get("seq"):                              # the newest seal that left this machine must still be the same here
        h = db.scalar(select(AuditSeal.seal).where(AuditSeal.seq == c["seq"]))
        out["copy_matches"] = h == c.get("seal")
        out["ok"] = out["ok"] and out["copy_matches"]
    return out


def copy_out(db: DB) -> int:
    """Send what was sealed since the last copy to the log server."""
    s = db.get(Setting, "audit_copy") or Setting(key="audit_copy", value={})
    since, sent = int((s.value or {}).get("seq") or 0), 0
    while True:
        rows = db.execute(select(AuditSeal, Audit).join(Audit, Audit.id == AuditSeal.audit_id).where(AuditSeal.seq > since).order_by(AuditSeal.seq).limit(500)).all()
        if not rows:
            break
        t0, vals = time.time_ns(), []
        for i, (q, a) in enumerate(rows):
            vals.append([str(t0 + i), json.dumps({"seq": q.seq, "seal": q.seal, "at": a.at.isoformat(), "actor": a.actor, "action": a.action, "target": a.target[:200]}, ensure_ascii=False)])
        r = httpx.post(LOKI, json={"streams": [{"stream": {"job": "audit-chain", "host": "dashboard"}, "values": vals}]}, timeout=30)
        r.raise_for_status()
        since, sent = rows[-1][0].seq, sent + len(rows)
        s.value = {"seq": since, "seal": rows[-1][0].seal, "at": now().isoformat()}
        db.add(s)
        db.flush()
    return sent


def _admin(p: authz.Principal = Depends(current)):
    if not (p.superadmin or p.role == "admin"):
        raise HTTPException(403, "The audit check is for administrators.")
    return p


@router.get("")
def check(p=Depends(_admin), db: DB = Depends(get_db)):
    d = verify(db)
    for b in d["breaks"]:
        a = b.pop("entry")
        b["what"] = "" if a is None else f"{a.actor}: {a.action} {a.target}"[:200]
    return d


def loop():
    time.sleep(40)
    told = None
    while True:
        try:
            with session_scope() as db:
                while seal_new(db) == 5000:
                    pass
            day = datetime.now(timezone.utc).date()
            if told != day:
                with session_scope() as db:
                    d = verify(db)
                    if d["ok"]:
                        copy_out(db)
                    else:
                        from . import config
                        from .personal import notify
                        notify(db, list(config.SUPERADMINS), "warning", "The audit log was changed", "The daily check found a break in the chain. Open Security centre → Audit check.", "/soc?tab=audit")
                told = day
        except Exception:
            log.exception("audit chain")
        time.sleep(60)
