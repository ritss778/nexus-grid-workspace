"""Windows updates and drivers ("our WSUS") management API.

Admin-only FastAPI router mounted at /api/winupdates. Reuses winctl's device table,
division guards, audit log, permission checks, and live agent command hub.
PCs with the NEXUS-GRID agent can be managed; other PCs from Fleet (when present) are read only.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import DateTime, JSON, String, Text, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from . import authz, divs, teams, winctl
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import now

log = logging.getLogger("nexus.winupdates")
router = APIRouter(prefix="/api/winupdates")

RINGS = ("test", "early", "everyone")
KB_RE = re.compile(r"^(KB\d{4,9}|[0-9a-fA-F-]{8,64}(:\d+)?)$", re.IGNORECASE)


# ------------------------------------------------------------------------------------------------------------------ tables
class WinUpdateRing(Base):
    __tablename__ = "win_update_rings"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    ring: Mapped[str] = mapped_column(String(16), default="everyone")       # test | early | everyone
    updated_by: Mapped[str] = mapped_column(String(128), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WinUpdateApproval(Base):
    __tablename__ = "win_update_approvals"
    __table_args__ = (UniqueConstraint("update_key", "ring", "division", name="uq_winupd_key_ring_div"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    update_key: Mapped[str] = mapped_column(String(80), index=True)          # update id:rev or KB
    kb: Mapped[str] = mapped_column(String(24), default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    update_type: Mapped[str] = mapped_column(String(20), default="software") # software | driver
    ring: Mapped[str] = mapped_column(String(16), default="everyone")        # test | early | everyone
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    action: Mapped[str] = mapped_column(String(12), default="approve")       # approve | decline
    deadline: Mapped[str] = mapped_column(String(40), default="")            # ISO date/datetime or ""
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WinUpdateState(Base):
    __tablename__ = "win_update_states"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    pending_updates: Mapped[list] = mapped_column(JSON, default=list)
    drivers: Mapped[list] = mapped_column(JSON, default=list)
    problem_devices: Mapped[list] = mapped_column(JSON, default=list)
    history: Mapped[list] = mapped_column(JSON, default=list)
    sdio: Mapped[dict] = mapped_column(JSON, default=dict)
    pending_restart: Mapped[bool] = mapped_column(default=False)
    last_search: Mapped[str] = mapped_column(String(40), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WinUpdateJob(Base):
    __tablename__ = "win_update_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), index=True)
    division: Mapped[str] = mapped_column(String(24), default="", index=True)
    kind: Mapped[str] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    state: Mapped[str] = mapped_column(String(16), default="sent")           # sent | done | failed
    result: Mapped[str] = mapped_column(Text, default="")
    by: Mapped[str] = mapped_column(String(128), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


divs.guard(WinUpdateRing, division=WinUpdateRing.division)
divs.guard(WinUpdateApproval, division=WinUpdateApproval.division, company=True)
divs.guard(WinUpdateState, division=WinUpdateState.division)
divs.guard(WinUpdateJob, division=WinUpdateJob.division)


# ------------------------------------------------------------------------------------------------------------------ auth helpers
def _is_admin(p: authz.Principal) -> bool:
    return bool(winctl._top_admin(p))        # dashboard admins only, not site admins (owner, 23 Dec 2026)


def _need_admin(p: authz.Principal, need: str = "read"):
    """Refuse everything by default unless the person is an admin with Unified MDM access."""
    if not _is_admin(p):
        raise HTTPException(403, "Windows updates management is for IT administrators only.")
    winctl._need_mdm(p, need)


def _may_edit(p: authz.Principal) -> bool:
    return _is_admin(p) and winctl._mdm(p, "full")


def _norm_kb(value: str) -> str:
    s = (value or "").strip().upper()
    if s.startswith("KB") and s[2:].isdigit():
        return s
    if s.isdigit():
        return "KB" + s
    return ""


def _ring_map(db: DB, device_ids: list[str]) -> dict[str, str]:
    if not device_ids:
        return {}
    rows = db.scalars(select(WinUpdateRing).where(WinUpdateRing.device_id.in_(device_ids)))
    return {r.device_id: r.ring for r in rows}


def _state_map(db: DB, device_ids: list[str]) -> dict[str, WinUpdateState]:
    if not device_ids:
        return {}
    rows = db.scalars(select(WinUpdateState).where(WinUpdateState.device_id.in_(device_ids)))
    return {r.device_id: r for r in rows}


def _fleet_readonly_pcs(p: authz.Principal, known_hostnames: set[str]) -> list[dict]:
    """Return Fleet hosts without the NEXUS-GRID agent as read-only entries when Fleet data is available."""
    try:
        from . import devices
        pcs = devices._scoped(devices._load()[0], p)[0]["win"]
    except Exception:
        return []        # Fleet is not answering: the NEXUS-GRID PCs still show
    out = []
    for w in pcs:
        f, m = w.get("fleet") or {}, w.get("mesh") or {}
        name = str(w.get("name") or f.get("name") or "").upper()
        if not name or name in known_hostnames or not f.get("id"):
            continue
        out.append({"device_id": f"fleet:{f['id']}", "hostname": name, "division": "", "os": str(f.get("os") or m.get("os") or ""), "user": "", "online": bool(f.get("online")),
                    "managed": False, "read_only": True, "source": "fleet", "ring": "", "pending_count": 0, "approved_count": 0, "problem_drivers": 0, "pending_restart": False, "last_search": ""})
    return out


def _updates_policy_for_device(db: DB, dev: winctl.WinDevice) -> dict:
    """Build the `updates` policy block sent to a PC from its ring and approvals."""
    ring_row = db.scalar(
        select(WinUpdateRing).where(WinUpdateRing.device_id == dev.device_id).execution_options(all_divisions=True)
    )
    ring = ring_row.ring if ring_row else "everyone"
    rows = list(
        db.scalars(
            select(WinUpdateApproval)
            .where(WinUpdateApproval.ring == ring)
            .execution_options(all_divisions=True)
        )
    )
    approved: list[str] = []
    declined: list[str] = []
    deadline = ""
    for r in rows:
        if r.division not in ("", dev.division):
            continue
        key = r.kb or r.update_key
        if r.action == "approve":
            approved.append(key)
            if r.deadline and (not deadline or r.deadline < deadline):
                deadline = r.deadline
        elif r.action == "decline":
            declined.append(key)
    defer = {"test": (0, 0), "early": (7, 2), "everyone": (30, 7)}.get(ring, (30, 7))
    return {
        "mode": "ask",
        "ring": ring,
        "defer_feature_days": defer[0],
        "defer_quality_days": defer[1],
        "active_hours_start": 8,
        "active_hours_end": 18,
        "drivers_enabled": True,
        "approved": sorted(set(approved)),
        "declined": sorted(set(declined)),
        "deadline": deadline,
    }


async def _push_updates_policy(device_ids: list[str]):
    """Send updated `updates` policy blocks to online managed PCs."""
    targets = [i for i in device_ids if i in winctl.HUB.conns]
    if not targets:
        return 0

    def build():
        with SessionLocal() as db:
            out: dict[str, dict] = {}
            for did in targets:
                dev = db.scalar(
                    select(winctl.WinDevice).where(winctl.WinDevice.device_id == did).execution_options(all_divisions=True)
                )
                if dev:
                    out[did] = _updates_policy_for_device(db, dev)
            return out

    pols = await asyncio.to_thread(build)
    sent = 0
    for did, upol in pols.items():
        conn = winctl.HUB.conns.get(did)
        if conn:
            try:
                await conn.request("updates_policy", {"policy": upol}, timeout=15)
                sent += 1
            except Exception:
                pass
    return sent


def _save_state(dev_id: str, division: str, data: dict, kind: str):
    with SessionLocal() as db:
        st = db.scalar(
            select(WinUpdateState).where(WinUpdateState.device_id == dev_id).execution_options(all_divisions=True)
        )
        if not st:
            st = WinUpdateState(device_id=dev_id, division=division)
            db.add(st)
        st.division = division
        st.updated_at = now()
        if kind in ("updates_list", "updates_state"):
            if isinstance(data.get("updates"), list):
                st.pending_updates = data["updates"][:500]
            if isinstance(data.get("history"), list):
                st.history = data["history"][:50]
            if "pending_restart" in data:
                st.pending_restart = bool(data.get("pending_restart"))
            if isinstance(data.get("last_search"), str):
                st.last_search = data["last_search"][:40]
        elif kind == "drivers_list":
            if isinstance(data.get("devices"), list):
                st.drivers = data["devices"][:1000]
            if isinstance(data.get("problems"), list):
                st.problem_devices = data["problems"][:200]
            if isinstance(data.get("sdio"), dict):
                st.sdio = data["sdio"]
        db.commit()


def _finish_job(jid: int, state: str, result: Any):
    with SessionLocal() as db:
        job = db.get(WinUpdateJob, jid)
        if job:
            job.state = state
            job.result = json.dumps(result, default=str)[:4000]
            db.commit()


_running: set[asyncio.Task] = set()


async def _long_job(device_id: str, division: str, jid: int, op: str, args: dict, save_as: str, limit: int) -> dict:
    """Start an installation on a PC. It may take an hour, so the answer comes after 60 seconds at most; the job list shows the result."""
    conn = winctl.HUB.conns.get(device_id)
    if not conn:
        await asyncio.to_thread(_finish_job, jid, "failed", {"error": "That PC is offline right now."})
        raise HTTPException(409, "That PC is offline right now.")

    async def run():
        try:
            data = await conn.request(op, args, timeout=limit)
            data = data if isinstance(data, dict) else {}
            if save_as:
                await asyncio.to_thread(_save_state, device_id, division, data, save_as)
            await asyncio.to_thread(_finish_job, jid, "done" if data.get("ok", True) else "failed", data)
            return data
        except Exception as e:
            err = {"ok": False, "error": getattr(e, "detail", None) or "The connection to the PC was lost."}
            await asyncio.to_thread(_finish_job, jid, "failed", err)
            return err

    task = asyncio.create_task(run())
    _running.add(task)
    task.add_done_callback(_running.discard)
    done, _ = await asyncio.wait({task}, timeout=60)
    if not done:
        return {"ok": True, "started": True, "data": {}}
    data = task.result()
    if not data.get("ok", True):
        raise HTTPException(400, str(data.get("error") or "The PC could not do that."))
    return {"ok": True, "data": data}


def _ensure_managed(device_id: str):
    if device_id.startswith("fleet:"):
        raise HTTPException(409, "This PC is read only because it does not have the NEXUS-GRID agent installed.")


def _merge_updates(devs: list[winctl.WinDevice], states: dict[str, WinUpdateState], rings: dict[str, str], approvals: list[WinUpdateApproval]) -> list[dict]:
    merged: dict[str, dict] = {}
    appr_by_key: dict[str, dict[str, dict]] = {}
    for a in approvals:
        appr_by_key.setdefault(a.update_key, {})[a.ring] = {
            "id": a.id,
            "action": a.action,
            "deadline": a.deadline,
            "by": a.by,
            "at": a.at.isoformat() if a.at else "",
            "division": a.division,
        }

    for dev in devs:
        st = states.get(dev.device_id)
        if not st:
            continue
        ring = rings.get(dev.device_id, "everyone")
        for u in (st.pending_updates or []):
            if not isinstance(u, dict):
                continue
            kbs = [str(x).upper() for x in (u.get("kb") or []) if x]
            key = kbs[0] if kbs else str(u.get("id") or u.get("update_id") or "")
            if not key:
                continue
            row = merged.setdefault(key, {
                "key": key,
                "id": str(u.get("id") or key),
                "kb": kbs,
                "title": str(u.get("title") or key),
                "type": str(u.get("type") or "software"),
                "severity": str(u.get("severity") or ""),
                "size": int(u.get("size") or 0),
                "needs_restart": bool(u.get("needs_restart")),
                "need_count": 0,
                "installed_count": 0,
                "failed_count": 0,
                "need_pcs": [],
                "rings": appr_by_key.get(key, {}),
            })
            row["need_count"] += 1
            row["need_pcs"].append({"device_id": dev.device_id, "hostname": dev.hostname, "division": dev.division, "ring": ring})

        for h in (st.history or []):
            if not isinstance(h, dict):
                continue
            res = str(h.get("result") or "")
            title = str(h.get("title") or "")
            uid = str(h.get("update_id") or "")
            target = merged.get(uid)
            if not target and uid:
                uid_l = uid.lower()
                for row in merged.values():
                    if str(row.get("id") or "").split(":", 1)[0].lower() == uid_l:
                        target = row
                        break
            if not target and title:
                for row in merged.values():
                    if row["title"] == title:
                        target = row
                        break
            if not target:
                continue
            if res in ("succeeded", "succeeded_with_errors"):
                target["installed_count"] += 1
            elif res == "failed":
                target["failed_count"] += 1

    return sorted(merged.values(), key=lambda x: (-x["need_count"], x["title"].lower()))


# ------------------------------------------------------------------------------------------------------------------ endpoints
@router.get("")
def overview(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_admin(p, "read")
    devs = list(db.scalars(select(winctl.WinDevice).order_by(winctl.WinDevice.hostname)))
    ids = [d.device_id for d in devs]
    rings = _ring_map(db, ids)
    states = _state_map(db, ids)

    out_devs = []
    known_hosts: set[str] = set()
    for d in devs:
        known_hosts.add(d.hostname.upper())
        st = states.get(d.device_id)
        hw_upd = (d.hw or {}).get("updates") if isinstance(d.hw, dict) else {}
        if not isinstance(hw_upd, dict):
            hw_upd = {}
        pending_count = len(st.pending_updates or []) if st else int(hw_upd.get("pending_count") or 0)
        prob_drivers = len(st.problem_devices or []) if st else 0
        pending_restart = bool(st.pending_restart) if st else bool(hw_upd.get("pending_restart"))
        last_search = (st.last_search if st else "") or str(hw_upd.get("last_search") or "")
        out_devs.append({
            **winctl._dev_out(d),
            "managed": True,
            "read_only": False,
            "source": "nexus_agent",
            "ring": rings.get(d.device_id, "everyone"),
            "pending_count": pending_count,
            "approved_count": int(hw_upd.get("approved_count") or 0),
            "problem_drivers": prob_drivers,
            "pending_restart": pending_restart,
            "last_search": last_search,
        })

    readonly_pcs = _fleet_readonly_pcs(p, known_hosts)
    all_pcs = out_devs + readonly_pcs
    approvals = list(db.scalars(select(WinUpdateApproval).order_by(WinUpdateApproval.at.desc())))
    merged = _merge_updates(devs, states, rings, approvals)

    return {
        "devices": all_pcs,
        "managed_count": len(out_devs),
        "readonly_count": len(readonly_pcs),
        "online_count": sum(1 for d in out_devs if d["online"]),
        "pending_restart_count": sum(1 for d in out_devs if d["pending_restart"]),
        "problem_driver_pcs": sum(1 for d in out_devs if d["problem_drivers"] > 0),
        "updates_count": len(merged),
        "may_edit": _may_edit(p),
        "top_admin": winctl._top_admin(p),
        "divisions": [d for d in teams.division_keys() if winctl._may_div(p, d)],
        "rings": list(RINGS),
    }


@router.get("/updates")
def list_updates(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_admin(p, "read")
    devs = list(db.scalars(select(winctl.WinDevice).order_by(winctl.WinDevice.hostname)))
    ids = [d.device_id for d in devs]
    rings = _ring_map(db, ids)
    states = _state_map(db, ids)
    approvals = list(db.scalars(select(WinUpdateApproval).order_by(WinUpdateApproval.at.desc())))
    return {
        "updates": _merge_updates(devs, states, rings, approvals),
        "approvals": [
            {
                "id": a.id,
                "update_key": a.update_key,
                "kb": a.kb,
                "title": a.title,
                "update_type": a.update_type,
                "ring": a.ring,
                "division": a.division,
                "action": a.action,
                "deadline": a.deadline,
                "by": a.by,
                "at": a.at.isoformat() if a.at else "",
            }
            for a in approvals
        ],
        "may_edit": _may_edit(p),
    }


class ApprovalReq(BaseModel):
    update_key: str = Field(..., min_length=2, max_length=80)
    kb: str = Field("", max_length=24)
    title: str = Field("", max_length=300)
    update_type: Literal["software", "driver"] = "software"
    ring: Literal["test", "early", "everyone"]
    division: str = ""
    action: Literal["approve", "decline"]
    deadline: str = Field("", max_length=40)


@router.post("/approvals")
async def save_approval(body: ApprovalReq, req: Request, p: authz.Principal = Depends(current)):
    _need_admin(p, "full")
    key = body.update_key.strip()
    if not KB_RE.match(key):
        raise HTTPException(400, "Provide a valid KB number or update ID.")
    if key.upper().startswith("KB"):
        key = _norm_kb(key) or key
    kb = _norm_kb(body.kb or (key if key.upper().startswith("KB") else ""))
    if body.division not in teams.division_keys():
        raise HTTPException(400, "Unknown division.")
    if body.deadline:
        try:
            datetime.fromisoformat(body.deadline.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(400, "Deadline must be a valid ISO date or date and time.")

    def work():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "full")
            if body.division == "" and not winctl._top_admin(p):
                raise HTTPException(403, "Only dashboard admins can set company-wide approvals.")
            if not winctl._may_div(p, body.division):
                raise HTTPException(403, "That belongs to another division.")

            row = db.scalar(
                select(WinUpdateApproval).where(
                    WinUpdateApproval.update_key == key,
                    WinUpdateApproval.ring == body.ring,
                    WinUpdateApproval.division == body.division,
                ).execution_options(all_divisions=True)
            )
            if not row:
                row = WinUpdateApproval(update_key=key, ring=body.ring, division=body.division)
                db.add(row)
            row.kb = kb
            row.title = body.title[:300]
            row.update_type = body.update_type
            row.action = body.action
            row.deadline = body.deadline
            row.by = p.username
            row.at = now()
            audit(
                db,
                p.username,
                f"winupdates.{body.action}",
                key,
                {"ring": body.ring, "division": body.division, "kb": kb, "deadline": body.deadline},
                client_ip(req),
            )
            db.commit()
            q = select(winctl.WinDevice.device_id)
            if body.division:
                q = q.where(winctl.WinDevice.division == body.division)
            targets = list(db.scalars(q))
            return row.id, targets

    aid, targets = await asyncio.to_thread(work)
    pushed = await _push_updates_policy(targets)
    return {"ok": True, "id": aid, "pushed": pushed}


@router.delete("/approvals/{approval_id}")
async def delete_approval(approval_id: int, req: Request, p: authz.Principal = Depends(current)):
    def work():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "full")
            row = db.scalar(select(WinUpdateApproval).where(WinUpdateApproval.id == approval_id))
            if not row:
                raise HTTPException(404, "Approval not found.")
            if row.division == "" and not winctl._top_admin(p):
                raise HTTPException(403, "Only dashboard admins can remove company-wide approvals.")
            key, ring, div = row.update_key, row.ring, row.division
            db.delete(row)
            audit(db, p.username, "winupdates.approval_removed", key, {"ring": ring, "division": div}, client_ip(req))
            db.commit()
            q = select(winctl.WinDevice.device_id)
            if div:
                q = q.where(winctl.WinDevice.division == div)
            return list(db.scalars(q))

    targets = await asyncio.to_thread(work)
    pushed = await _push_updates_policy(targets)
    return {"ok": True, "pushed": pushed}


class RingReq(BaseModel):
    ring: Literal["test", "early", "everyone"]


@router.put("/devices/{device_id}/ring")
async def set_device_ring(device_id: str, body: RingReq, req: Request, p: authz.Principal = Depends(current)):
    _need_admin(p, "full")
    _ensure_managed(device_id)

    def work():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "full")
            dev = winctl._device(db, device_id)
            row = db.scalar(
                select(WinUpdateRing).where(WinUpdateRing.device_id == device_id).execution_options(all_divisions=True)
            )
            before = row.ring if row else "everyone"
            if not row:
                row = WinUpdateRing(device_id=device_id, division=dev.division)
                db.add(row)
            row.division = dev.division
            row.ring = body.ring
            row.updated_by = p.username
            row.updated_at = now()
            audit(
                db,
                p.username,
                "winupdates.ring",
                device_id,
                {"host": dev.hostname, "from": before, "to": body.ring},
                client_ip(req),
            )
            db.commit()

    await asyncio.to_thread(work)
    pushed = await _push_updates_policy([device_id])
    return {"ok": True, "ring": body.ring, "pushed": pushed}


@router.get("/devices/{device_id}")
def device_detail(device_id: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_admin(p, "read")
    _ensure_managed(device_id)
    dev = winctl._device(db, device_id)
    ring_row = db.scalar(select(WinUpdateRing).where(WinUpdateRing.device_id == device_id))
    st = db.scalar(select(WinUpdateState).where(WinUpdateState.device_id == device_id))
    jobs = list(
        db.scalars(select(WinUpdateJob).where(WinUpdateJob.device_id == device_id).order_by(WinUpdateJob.id.desc()).limit(20))
    )
    return {
        **winctl._dev_out(dev),
        "managed": True,
        "read_only": False,
        "ring": ring_row.ring if ring_row else "everyone",
        "pending_updates": (st.pending_updates or []) if st else [],
        "drivers": (st.drivers or []) if st else [],
        "problem_devices": (st.problem_devices or []) if st else [],
        "history": (st.history or []) if st else [],
        "sdio": (st.sdio or {}) if st else {},
        "pending_restart": bool(st.pending_restart) if st else False,
        "last_search": st.last_search if st else "",
        "jobs": [
            {"id": j.id, "kind": j.kind, "state": j.state, "by": j.by, "at": j.at.isoformat(), "result": j.result[:300]}
            for j in jobs
        ],
    }


@router.post("/devices/{device_id}/scan")
async def scan_device(device_id: str, req: Request, p: authz.Principal = Depends(current)):
    _need_admin(p, "read")
    _ensure_managed(device_id)

    def prep():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "read")
            dev = winctl._device(db, device_id)
            job = WinUpdateJob(device_id=device_id, division=dev.division, kind="updates_list", payload={}, by=p.username)
            db.add(job)
            audit(db, p.username, "winupdates.scan", device_id, {"host": dev.hostname}, client_ip(req))
            db.commit()
            return job.id, dev.division

    jid, div = await asyncio.to_thread(prep)
    try:
        data = await winctl.HUB.get(device_id).request("updates_list", {}, timeout=120)
        if isinstance(data, dict):
            await asyncio.to_thread(_save_state, device_id, div, data, "updates_list")
        await asyncio.to_thread(_finish_job, jid, "done", {"count": len((data or {}).get("updates") or [])})
        return {"ok": True, "data": data}
    except HTTPException as e:
        await asyncio.to_thread(_finish_job, jid, "failed", {"error": e.detail})
        raise


class InstallReq(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=100)


@router.post("/devices/{device_id}/install")
async def install_updates(device_id: str, body: InstallReq, req: Request, p: authz.Principal = Depends(current)):
    _need_admin(p, "full")
    _ensure_managed(device_id)

    def prep():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "full")
            dev = winctl._device(db, device_id)
            job = WinUpdateJob(
                device_id=device_id,
                division=dev.division,
                kind="updates_install",
                payload={"ids": body.ids},
                by=p.username,
            )
            db.add(job)
            audit(
                db,
                p.username,
                "winupdates.install_now",
                device_id,
                {"host": dev.hostname, "ids": body.ids[:20], "count": len(body.ids)},
                client_ip(req),
            )
            db.commit()
            return job.id, dev.division

    jid, div = await asyncio.to_thread(prep)
    return await _long_job(device_id, div, jid, "updates_install", {"ids": body.ids}, "updates_state", 3600)


@router.post("/devices/{device_id}/drivers")
async def refresh_drivers(device_id: str, req: Request, p: authz.Principal = Depends(current)):
    _need_admin(p, "read")
    _ensure_managed(device_id)

    def prep():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "read")
            dev = winctl._device(db, device_id)
            job = WinUpdateJob(device_id=device_id, division=dev.division, kind="drivers_list", payload={}, by=p.username)
            db.add(job)
            audit(db, p.username, "winupdates.drivers_list", device_id, {"host": dev.hostname}, client_ip(req))
            db.commit()
            return job.id, dev.division

    jid, div = await asyncio.to_thread(prep)
    try:
        data = await winctl.HUB.get(device_id).request("drivers_list", {}, timeout=60)
        if isinstance(data, dict):
            await asyncio.to_thread(_save_state, device_id, div, data, "drivers_list")
        await asyncio.to_thread(_finish_job, jid, "done", {"device_count": (data or {}).get("device_count", 0)})
        return {"ok": True, "data": data}
    except HTTPException as e:
        await asyncio.to_thread(_finish_job, jid, "failed", {"error": e.detail})
        raise


@router.post("/devices/{device_id}/drivers/install")
async def install_drivers(device_id: str, req: Request, dry: bool = False, p: authz.Principal = Depends(current)):
    _need_admin(p, "full")
    _ensure_managed(device_id)

    def prep():
        with SessionLocal() as db:
            divs.enter(db, p)
            _need_admin(p, "full")
            dev = winctl._device(db, device_id)
            job = WinUpdateJob(device_id=device_id, division=dev.division, kind="drivers_install", payload={"dry": dry}, by=p.username)
            db.add(job)
            audit(db, p.username, "winupdates.drivers_install", device_id, {"host": dev.hostname}, client_ip(req))
            db.commit()
            return job.id, dev.division

    jid, div = await asyncio.to_thread(prep)
    return await _long_job(device_id, div, jid, "drivers_install", {"dry": dry}, "", 3000)


@router.get("/history")
def merged_history(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    _need_admin(p, "read")
    devs = {d.device_id: d for d in db.scalars(select(winctl.WinDevice))}
    states = db.scalars(select(WinUpdateState))
    items: list[dict] = []
    for st in states:
        dev = devs.get(st.device_id)
        if not dev:
            continue
        for h in (st.history or []):
            if not isinstance(h, dict):
                continue
            items.append({
                "device_id": dev.device_id,
                "hostname": dev.hostname,
                "division": dev.division,
                "title": str(h.get("title") or ""),
                "operation": str(h.get("operation") or "install"),
                "result": str(h.get("result") or ""),
                "hresult": str(h.get("hresult") or ""),
                "date": str(h.get("date") or ""),
            })
    items.sort(key=lambda x: x["date"], reverse=True)
    return {"history": items[:200]}
