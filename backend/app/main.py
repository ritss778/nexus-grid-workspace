"""NEXUS-GRID web app — FastAPI entry point. Serves the API under /app/api and the built React app under /app/."""
import contextlib, logging, os, threading

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import access_groups, appauth, office, gatewayapi, tasks, ecosystem, wiki, sso, logs, checklist, runbooks, maintenance, toolbox, automations, infra, ad, api, auth, birthdays, compat, consoles, devices, erp, live, mypc, onboarding, reliability, people, personal, seed, switches, push, extras, knowledge, notes, board, lifecycle, leavelinks, engage, cal, photos, culture, launcher, workflows, fleet, shift, wf_seed, registers, hr, inventory, attendance, training, meetings, travel
from .db import Base, SessionLocal, engine
from . import empdata  # noqa: E402  employee data updates (HR link + approval)
from . import bugs  # noqa: E402  bug reports
from . import chat  # noqa: E402  chat bot + people/teams sync
from . import chatapp  # noqa: E402  the dashboard's own chat / calls app (Synapse + LiveKit)
from . import mecards  # noqa: E402  personal Home cards (settings.json personal_cards)
from . import grow, kilo, launcher_enrol, launcher_link, launcher_mdm, launcher_track  # noqa: E402  engagement, KILO assistant, own MDM

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
STATIC = os.environ.get("NEXUS_STATIC", "/opt/nexus-grid/frontend/dist")

@contextlib.asynccontextmanager
async def _lifespan(_app):
    startup()          # schema, seed data and the background loops (defined below)
    yield


app = FastAPI(title="NEXUS-GRID", docs_url=None, redoc_url=None, openapi_url=None, root_path="", lifespan=_lifespan)
app.include_router(auth.router)
app.include_router(leavelinks.router)
app.include_router(api.router)
app.include_router(live.router)
app.include_router(consoles.router)
app.include_router(erp.router)
app.include_router(switches.router)
app.include_router(compat.router)
app.include_router(onboarding.router)
app.include_router(personal.router)
app.include_router(people.router)
app.include_router(devices.router)
app.include_router(birthdays.router)
app.include_router(mypc.router)
app.include_router(reliability.router)
app.include_router(infra.router)
app.include_router(automations.router)
app.include_router(toolbox.router)
app.include_router(logs.router)
app.include_router(sso.router)
app.include_router(wiki.router)
app.include_router(ecosystem.router)
app.include_router(tasks.router)
app.include_router(gatewayapi.router)
app.include_router(office.router)
app.include_router(maintenance.router)
app.include_router(runbooks.router)
app.include_router(checklist.router)
app.include_router(push.router)
app.include_router(extras.router)
app.include_router(bugs.router)
app.include_router(chatapp.router)
app.include_router(notes.router)
app.include_router(board.router)
app.include_router(lifecycle.router)
app.include_router(engage.router)
app.include_router(grow.router)
app.include_router(kilo.router)
app.include_router(cal.router)
app.include_router(photos.router)
app.include_router(access_groups.router)
app.include_router(culture.router)
app.include_router(knowledge.router)
app.include_router(launcher.router)
app.include_router(launcher_track.router)
app.include_router(launcher_link.router)
app.include_router(launcher_mdm.router)
app.include_router(launcher_enrol.router)
app.include_router(appauth.router)
app.include_router(workflows.router)
app.include_router(fleet.router)
app.include_router(travel.router)
app.include_router(shift.router)
app.include_router(registers.router)
app.include_router(empdata.router)
app.include_router(hr.router)
app.include_router(inventory.router)
app.include_router(attendance.router)
app.include_router(training.router)
app.include_router(meetings.router)
app.include_router(mecards.router)


def startup():
    Base.metadata.create_all(engine)
    from . import indexes
    indexes.ensure(engine)
    with engine.begin() as c:   # columns added after the first release
        for col, typ in (("unlock_blob", "BYTEA"), ("unlock_at", "TIMESTAMPTZ"), ("unlock_t0", "TIMESTAMPTZ")):
            c.exec_driver_sql(f"ALTER TABLE sessions ADD COLUMN IF NOT EXISTS {col} {typ}")
    from . import perf_indexes
    perf_indexes.ensure(engine)
    seed.run()
    cal.seed()
    with SessionLocal() as _db:
        wf_seed.seed(_db)
    threading.Thread(target=ad.loop, daemon=True, name="ad-sync").start()
    threading.Thread(target=personal.loop, daemon=True, name="bill-remind").start()
    threading.Thread(target=birthdays.loop, daemon=True, name="birthdays").start()
    threading.Thread(target=mypc.sweeper, daemon=True, name="mypc-sweeper").start()
    threading.Thread(target=push.loop, daemon=True, name="push").start()
    threading.Thread(target=lifecycle.loop, daemon=True, name="lifecycle").start()
    threading.Thread(target=automations.loop, daemon=True, name="automations").start()
    threading.Thread(target=workflows.loop, daemon=True, name="wf-sweep").start()
    threading.Thread(target=fleet.loop, daemon=True, name="fleet").start()
    threading.Thread(target=registers.loop, daemon=True, name="expiry").start()
    threading.Thread(target=hr.loop, daemon=True, name="hr").start()
    threading.Thread(target=inventory.startup, daemon=True, name="stock-init").start()
    threading.Thread(target=attendance.startup, daemon=True, name="att-init").start()
    threading.Thread(target=training.loop, daemon=True, name="training").start()
    threading.Thread(target=meetings.loop, daemon=True, name="actions").start()
    threading.Thread(target=launcher_track.loop, daemon=True, name="loc-prune").start()
    threading.Thread(target=chat.loop, daemon=True, name="chat-bot").start()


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
