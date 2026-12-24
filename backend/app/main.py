"""NEXUS-GRID web app — FastAPI entry point. Serves the API under /app/api and the built React app under /app/."""
import contextlib, logging, os

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

# Core: without these nothing works, so they stay normal imports (a fault here should stop the start, loudly).
from . import ad, api, auth, authz, cal, divs, hr, inventory, live, modules, personal, seed, wf_seed  # noqa: F401
from .db import Base, SessionLocal, engine

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
STATIC = os.environ.get("NEXUS_STATIC", "/opt/nexus-grid/frontend/dist")

@contextlib.asynccontextmanager
async def _lifespan(_app):
    startup()          # schema, seed data and the background loops (defined below)
    yield


app = FastAPI(title="NEXUS-GRID", docs_url=None, redoc_url=None, openapi_url=None, root_path="", lifespan=_lifespan)
# Core routers are included directly; every feature module goes through
# modules.load(), so one that fails to import is skipped (and shown at /api/modules) while the rest of the dashboard keeps running.
CORE = {"auth": auth, "api": api, "live": live, "personal": personal, "cal": cal, "hr": hr, "inventory": inventory}
ROUTE_ORDER = [
    "auth", "leavelinks", "api", "live", "consoles", "erp", "switches", "compat", "onboarding", "personal", "people",
    "devices", "birthdays", "mypc", "reliability", "infra", "automations", "toolbox", "logs", "sso", "wiki", "ecosystem", "tasks",
    "gatewayapi", "office", "maintenance", "runbooks", "checklist", "push", "extras", "bugs",
    "chatapp", "notes", "board", "lifecycle", "engage", "grow", "kilo", "cal", "photos", "access_groups", "culture",
    "knowledge", "launcher", "launcher_track", "locxlsx", "notifyhub", "launcher_link", "launcher_mdm", "launcher_enrol", "mecards", "appauth", "workflows", "fleet",
    "travel", "shift", "registers", "empdata", "hr", "inventory", "attendance", "training", "meetings", "assets", "assets_io",
    "assets_link", "documents_hub", "lockout", "flows", "joiners", "hub", "ops", "auditchain", "soc", "daily", "phone", "kiloact",
    "canteen", "emergency", "market", "jobs", "reviews", "oneonone", "skills", "govern", "itops", "pwexpiry", "winctl", "winupdates", "appstore",
]
for _name in ROUTE_ORDER:
    if _name in CORE:
        app.include_router(CORE[_name].router)
    else:
        modules.load(app, _name)
modules.load(app, "recipients", ("router", "internal"))
modules.include(app, "flows", "hook")
for _name in ("chat", "kilosearch"):      # background work only, no routes of their own
    modules.load(app, _name, ())
app.include_router(modules.router)


def startup():
    Base.metadata.create_all(engine)
    from . import indexes
    indexes.ensure(engine)
    with engine.begin() as c:   # columns added after the first release
        for col, typ in (("unlock_blob", "BYTEA"), ("unlock_at", "TIMESTAMPTZ"), ("unlock_t0", "TIMESTAMPTZ")):
            c.exec_driver_sql(f"ALTER TABLE sessions ADD COLUMN IF NOT EXISTS {col} {typ}")
        for tbl in ("stock_stores", "stock_items"):             # stores are split by division
            c.exec_driver_sql(f"ALTER TABLE {tbl} ADD COLUMN IF NOT EXISTS division VARCHAR(24) NOT NULL DEFAULT ''")
        c.exec_driver_sql("ALTER TABLE fleet_drivers ADD COLUMN IF NOT EXISTS auto VARCHAR(8) NOT NULL DEFAULT ''")
        c.exec_driver_sql("ALTER TABLE hr_profiles ADD COLUMN IF NOT EXISTS sick_days DOUBLE PRECISION NOT NULL DEFAULT 15")
    from . import perf_indexes
    perf_indexes.ensure(engine)
    def _wf():
        with SessionLocal() as _db:
            wf_seed.seed(_db)
    for _label, _fn in (("seed", seed.run), ("calendar seed", cal.seed), ("workflow seed", _wf)):
        try:
            _fn()
        except Exception as ex:                  # noqa: BLE001 — a seed problem must not keep the dashboard offline
            logging.getLogger("nexus").exception("start-up step %s failed; continuing", _label)
            modules.STATUS[f"startup:{_label}"] = {"ok": False, "error": f"{type(ex).__name__}: {ex}"[:400], "routers": 0, "at": ""}
    def _fn(mod, attr):
        m = mod if not isinstance(mod, str) else modules.get(mod)
        return getattr(m, attr, None) if m is not None else None
    # (thread name, module, function, restart after a crash?) — same jobs and names as before
    for _tname, _mod, _attr, _again in (
            ("ad-sync", ad, "loop", True), ("bill-remind", personal, "loop", True), ("birthdays", "birthdays", "loop", True),
            ("mypc-sweeper", "mypc", "sweeper", True), ("push", "push", "loop", True), ("notify", "notifyhub", "loop", True), ("audit-chain", "auditchain", "loop", True),
            ("rates", "daily", "rates_loop", True), ("phone-lines", "phone", "loop", True), ("kilo-search", "kilosearch", "loop", True),
            ("lifecycle", "lifecycle", "loop", True), ("automations", "automations", "loop", True), ("wf-sweep", "workflows", "loop", True),
            ("fleet", "fleet", "loop", True), ("expiry", "registers", "loop", True), ("hr", hr, "loop", True),
            ("stock-init", inventory, "startup", False), ("att-init", "attendance", "startup", False), ("training", "training", "loop", True),
            ("actions", "meetings", "loop", True), ("loc-prune", "launcher_track", "loop", True), ("chat-bot", "chat", "loop", True),
            ("pw-expiry", "pwexpiry", "sweeper", True)):
        modules.job(_tname, _fn(_mod, _attr), restart=_again)


@app.middleware("http")
async def headers(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path.startswith("/api/") and not (request.url.path.endswith("/photo") and request.method == "GET" and resp.status_code == 200):
        resp.headers["Cache-Control"] = "no-store"          # profile pictures keep their own private caching (they are versioned in the URL)
    return resp


@app.get("/healthz")
def healthz():
    return {"ok": True, "ad": ad.last_sync}


@app.exception_handler(404)
async def spa(request: Request, exc):
    p = request.url.path
    if p.startswith("/api/") or p.startswith("/auth/"):
        return JSONResponse({"detail": getattr(exc, "detail", "Not found")}, status_code=404)
    index = os.path.join(STATIC, "index.html")
    if os.path.exists(index):
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"detail": "frontend not built"}, status_code=404)


if os.path.isdir(os.path.join(STATIC, "assets")):
    app.mount("/assets", StaticFiles(directory=os.path.join(STATIC, "assets")), name="assets")
