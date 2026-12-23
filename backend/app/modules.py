"""Feature modules load one at a time, so one broken part cannot take the whole dashboard down (22 Dec 2026).

Why: on 22 Dec a single typo in one module stopped the app from starting at all. Now main.py keeps only the core as normal imports
(database, sign-in, permissions, the division guard, HR scope); every feature module is imported and registered through load().
A module that fails is logged, recorded in STATUS and skipped; whatever depends on it is skipped with it, everything else runs.

Background jobs go through job(): today a job that crashes stops silently until the next restart. Now the crash is recorded and the
job is started again after a back-off (10 minutes, doubling up to 6 hours), so a passing fault (database restart, network) heals.

Admins see the state at /api/modules (superadmins and dashboard admins only)."""
import importlib
import logging
import threading
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException

log = logging.getLogger("nexus.modules")
STATUS: dict[str, dict] = {}        # module name -> {"ok", "error", "routers", "at"}
JOBS: dict[str, dict] = {}          # job name -> {"state", "crashes", "last_error", "since"}
_LOADED: dict[str, object] = {}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load(app, name: str, routers: tuple = ("router",)):
    """Import app.<name> and include the given routers. Returns the module, or None when it could not be loaded."""
    try:
        mod = importlib.import_module(f"{__package__}.{name}")
        n = 0
        for attr in routers:
            r = getattr(mod, attr)                      # a missing router is a programming error: report it like any other
            app.include_router(r)
            n += 1
        STATUS[name] = {"ok": True, "error": "", "routers": n, "at": _now()}
        _LOADED[name] = mod
        return mod
    except Exception as ex:                             # noqa: BLE001 — the point is to keep the rest running
        log.exception("module %s could not be loaded; the rest of the dashboard keeps running", name)
        STATUS[name] = {"ok": False, "error": f"{type(ex).__name__}: {ex}"[:400], "routers": 0, "at": _now()}
        return None


def include(app, name: str, attr: str) -> bool:
    """Include one more router of a module that loaded earlier (keeps the original route order in main.py)."""
    mod = _LOADED.get(name)
    if mod is None:
        return False
    try:
        app.include_router(getattr(mod, attr))
        STATUS[name]["routers"] += 1
        return True
    except Exception as ex:                             # noqa: BLE001
        log.exception("module %s: router %s could not be included", name, attr)
        STATUS[name] = {**STATUS.get(name, {}), "ok": False, "error": f"{attr}: {type(ex).__name__}: {ex}"[:400]}
        return False


def get(name: str):
    """The loaded module, or None if it failed (callers skip what they cannot do)."""
    return _LOADED.get(name)


def job(name: str, target, *, restart: bool = True) -> None:
    """Run target in a daemon thread. If it raises, record it and (for loops) start it again after a back-off.
    A target that returns normally is finished (start-up jobs); it is not started again."""
    if target is None:
        JOBS[name] = {"state": "skipped", "crashes": 0, "last_error": "module not loaded", "since": _now()}
        return

    def run():
        delay = 600
        JOBS[name] = {"state": "running", "crashes": 0, "last_error": "", "since": _now()}
        while True:
            try:
                target()
                JOBS[name]["state"] = "finished"
                return
            except Exception as ex:                     # noqa: BLE001
                j = JOBS[name]
                j.update(crashes=j["crashes"] + 1, last_error=f"{type(ex).__name__}: {ex}"[:400], state="waiting to restart" if restart else "stopped")
                log.exception("background job %s crashed (%d so far)%s", name, j["crashes"], "; restarting later" if restart else "")
                if not restart:
                    return
                time.sleep(delay)
                delay = min(delay * 2, 6 * 3600)
                j.update(state="running", since=_now())
    threading.Thread(target=run, daemon=True, name=name).start()


router = APIRouter(prefix="/api/modules")


def _admin():
    from . import authz
    from .auth import current

    def dep(p: authz.Principal = Depends(current)):
        if not (p.superadmin or p.role == "admin"):
            raise HTTPException(403, "Only dashboard administrators can see this.")
        return p
    return dep


@router.get("")
def modules_status(_=Depends(_admin())):
    bad = {k: v for k, v in STATUS.items() if not v["ok"]}
    sick = {k: v for k, v in JOBS.items() if v["crashes"] or v["state"] in ("waiting to restart", "stopped")}
    return {"ok": not bad and not sick, "modules": STATUS, "jobs": JOBS, "failed_modules": sorted(bad), "troubled_jobs": sorted(sick)}
