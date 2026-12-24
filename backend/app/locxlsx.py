"""Phone locations as an Excel file (bug report #6): live positions of all phones, or the location history with stops.

The page sends the rows it already shows (each source keeps its own division check: launcher_track.py, mdm_scope.py), this only writes the
workbook. So nobody can export a phone they cannot open. Every export is in the audit log."""
import io
import math
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session as DB

from . import authz, teams
from .auth import audit, client_ip, current
from .db import get_db

router = APIRouter(prefix="/api/locations")
TZ, MAX_ROWS = teams.tz(), 200_000
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
STATE = {"live": "Live", "today": "Today", "stale": "Old position", "nogps": "No position yet", "off": "Sharing off"}


class Live(BaseModel):
    name: str = Field("", max_length=300)
    number: str = Field("", max_length=200)
    model: str = Field("", max_length=300)
    lat: float | None = Field(None, ge=-90, le=90)
    lon: float | None = Field(None, ge=-180, le=180)
    fix: float | None = None                    # ms
    speed: float | None = None                  # km/h
    battery: float | None = None
    accuracy: float | None = None
    state: str = Field("", max_length=40)
    address: str = Field("", max_length=600)


class Stop(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    start: float
    duration_s: float = 0
    address: str | None = Field("", max_length=600)


class Device(BaseModel):
    name: str = Field("", max_length=300)
    number: str = Field("", max_length=200)
    points: list[list[float | None]] = Field(default_factory=list, max_length=MAX_ROWS)       # lat, lon, ms, km/h, battery
    stops: list[Stop] = Field(default_factory=list, max_length=20_000)


class Book(BaseModel):
    live: list[Live] = Field(default_factory=list, max_length=5000)
    devices: list[Device] = Field(default_factory=list, max_length=1000)


def may(p):
    return p.superadmin or p.role in ("admin", "siteadmin") or any(authz.can(p, f"console:{a}", "read") for a in ("android", "mdm"))


def _txt(s):
    s = "".join(c for c in str(s or "") if c >= " ")
    return "'" + s if s[:1] in "=+-@" and s else s                # a phone name must never run as a formula


def _num(v, d=0):
    return round(v, d) if v is not None and math.isfinite(v) else None


def _when(ms):
    try:
        return datetime.fromtimestamp(ms / 1000, timezone.utc).astimezone(TZ).replace(tzinfo=None) if ms else None
    except (OverflowError, OSError, ValueError):
        return None


def workbook(b: Book) -> bytes:
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font, PatternFill
    wb = Workbook(write_only=True)

    def sheet(title, cols):
        ws = wb.create_sheet(title)
        ws.freeze_panes = "A2"
        for i, (_, w) in enumerate(cols):
            ws.column_dimensions[chr(65 + i)].width = w
        head = []
        for name, _ in cols:
            c = WriteOnlyCell(ws, name)
            c.font, c.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F4FE0")
            head.append(c)
        ws.append(head)

        def fmt(v, f):
            c = WriteOnlyCell(ws, v)
            c.number_format = f
            return c

        def link(lat, lon):
            c = WriteOnlyCell(ws, f'=HYPERLINK("https://www.google.com/maps?q={lat:.6f},{lon:.6f}","Open map")')
            c.font = Font(color="0563C1", underline="single")
            return c
        return ws, (lambda v: fmt(v, "0.000000")), (lambda ms: fmt(_when(ms), "dd-mmm-yyyy hh:mm:ss")), link

    if b.live:
        ws, deg, at, link = sheet("Live location", [("Phone", 30), ("ID", 22), ("Model", 24), ("Latitude", 13), ("Longitude", 13), ("Position time (local)", 21), ("Status", 16),
                                                    ("Speed km/h", 11), ("Battery %", 10), ("Accuracy m", 11), ("Address", 44), ("Map", 11)])
        for r in b.live:
            has = r.lat is not None and r.lon is not None
            ws.append([_txt(r.name), _txt(r.number), _txt(r.model), deg(r.lat) if has else None, deg(r.lon) if has else None, at(r.fix), STATE.get(r.state, _txt(r.state)),
                       _num(r.speed, 1), r.battery, _num(r.accuracy), _txt(r.address), link(r.lat, r.lon) if has else None])
    if b.devices:
        ws, deg, at, link = sheet("Location history", [("Phone", 30), ("ID", 22), ("Time (local)", 21), ("Latitude", 13), ("Longitude", 13), ("Speed km/h", 11), ("Battery %", 10)])
        for d in b.devices:
            for x in d.points:
                x = (list(x) + [None] * 5)[:5]
                if x[0] is not None and x[1] is not None:
                    ws.append([_txt(d.name), _txt(d.number), at(x[2]), deg(x[0]), deg(x[1]), x[3], x[4]])
        ws, deg, at, link = sheet("Stops", [("Phone", 30), ("ID", 22), ("Arrived (local)", 21), ("Minutes", 10), ("Latitude", 13), ("Longitude", 13), ("Address", 44), ("Map", 11)])
        for d in b.devices:
            for s in d.stops:
                ws.append([_txt(d.name), _txt(d.number), at(s.start), _num(s.duration_s / 60), deg(s.lat), deg(s.lon), _txt(s.address), link(s.lat, s.lon)])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@router.post("/xlsx")
def xlsx(b: Book, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not may(p):
        raise HTTPException(403, "Phone locations are for people with the Android console.")
    n = sum(len(d.points) + len(d.stops) for d in b.devices)
    if not b.live and not b.devices:
        raise HTTPException(400, "There is nothing to export.")
    if n > MAX_ROWS:
        raise HTTPException(413, "That is more than 200,000 positions. Pick a shorter time range.")
    audit(db, p.username, "locations.export", "live" if b.live else "history",
          {"devices": [x.number or x.name for x in (b.live or b.devices)][:200], "positions": n}, client_ip(req))
    db.commit()
    name = f"nexus-{'live-locations' if b.live else 'location-history'}-{datetime.now(TZ):%Y-%m-%d-%H%M}.xlsx"
    return Response(workbook(b), media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
