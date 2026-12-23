"""Asset console extras — export / bulk import (xlsx, csv, xml), QR labels and scan lookup, SIM cards with phone bills.

Snipe-IT stays the only store of equipment; this module reads and writes it through assets.py, which enforces the
company scope from AD. Phone-bill lines (models.BillLine) keep the plan and cost; the SIM's holder lives in Snipe-IT and is
copied to its bill line on every change from either side (sim_to_billing / billing_to_sim), so there is one truth each."""
import base64, csv, io, re
from datetime import date
from xml.sax.saxutils import escape

import segno
from defusedxml import ElementTree as SafeET
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import assets as A, authz
from .auth import current
from .db import get_db
from .models import BillEntry, BillLine, BillMonth, User

router = APIRouter(prefix="/api/assets")
PUBLIC = S.home_url
MAX_BYTES, MAX_ROWS = 5 * 1024 * 1024, 2000
ICCID, ROAMING = "_snipeit_iccid_3", "_snipeit_roaming_4"

# ------------------------------------------------------------------ columns (export headers = import headers)
COLS = {
    "hardware": ["id", "asset_tag", "name", "serial", "model", "category", "manufacturer", "status", "company", "location", "assigned_to",
                 "assigned_name", "supplier", "order_number", "purchase_date", "purchase_cost", "warranty_months", "next_audit_date", "notes"],
    "accessories": ["id", "name", "category", "manufacturer", "company", "location", "qty", "remaining", "min_amt", "model_number", "supplier", "order_number", "purchase_date", "purchase_cost", "notes"],
    "consumables": ["id", "name", "category", "manufacturer", "company", "location", "qty", "remaining", "min_amt", "item_no", "model_number", "supplier", "order_number", "purchase_date", "purchase_cost", "notes"],
    "components": ["id", "name", "category", "manufacturer", "company", "location", "qty", "remaining", "min_amt", "serial", "supplier", "order_number", "purchase_date", "purchase_cost", "notes"],
    "licenses": ["id", "name", "category", "manufacturer", "company", "seats", "free", "license_name", "license_email", "expiration_date", "supplier", "order_number", "purchase_date", "purchase_cost", "notes"],
    "sims": ["id", "asset_tag", "number", "iccid", "carrier", "plan", "monthly_cost", "data_pack", "local_mins", "intl_mins", "status", "roaming", "company", "assigned_to", "assigned_name", "device", "notes"],
}
SAMPLE = {
    "hardware": {"asset_tag": "", "name": "LAPTOP-SHJ-021", "serial": "5CD1234XYZ", "model": "Latitude 5440", "status": "Ready to Deploy", "company": "", "location": "",
                 "assigned_to": "jdoe", "supplier": "", "order_number": "INV-1001", "purchase_date": "2026-12-01", "purchase_cost": "3200", "warranty_months": "36", "notes": "example row - delete me"},
    "accessories": {"name": "USB-C charger 65W", "category": "Chargers", "qty": "10", "min_amt": "2", "notes": "example row - delete me"},
    "consumables": {"name": "Toner HP 26A", "category": "Toner", "qty": "6", "min_amt": "2", "item_no": "CF226A", "notes": "example row - delete me"},
    "components": {"name": "16GB DDR4 SODIMM", "category": "RAM", "qty": "4", "notes": "example row - delete me"},
    "licenses": {"name": "Microsoft 365 Business Standard", "category": "Office", "seats": "10", "expiration_date": "2027-12-31", "notes": "example row - delete me"},
    "sims": {"number": "0501234567", "iccid": "8997101234567890123", "status": "Active", "roaming": "Off", "assigned_to": "jdoe", "notes": "example row - delete me"},
}
LABEL = {"assigned_to": "assigned to (login)", "assigned_name": "assigned to (name)"}


def _norm(s):
    return re.sub(r"[^a-z0-9]", "", str(s or "").lower())


def _phone(s):
    d = re.sub(r"\D", "", str(s or ""))
    if d.startswith("971"):
        d = "0" + d[3:]
    return d


# ------------------------------------------------------------------ SIM cards (Snipe-IT asset + phone-bill line)
def _lines(db):
    return list(db.scalars(select(BillLine)))


def _line_for(a, lines):
    m = re.search(r"BillLine #(\d+)", a.get("notes") or "")
    if m:
        hit = next((l for l in lines if l.id == int(m.group(1))), None)
        if hit:
            return hit
    num = _phone(a.get("serial"))
    return next((l for l in lines if num and _phone(l.number) == num), None) if len(num) >= 7 else None


def _sim_row(a, line, bills, can_bill):
    status = ("Lost" if "lost" in a["status"].lower() else "Suspended" if "suspend" in a["status"].lower()
              else "Active" if a["status_meta"] == "deployed" else "Spare" if a["status_meta"] == "deployable" else a["status"])
    row = {"id": a["id"], "asset_tag": a["tag"], "number": a["serial"], "iccid": a.get("iccid", ""), "roaming": a.get("roaming", ""), "status": status,
           "snipe_status": a["status"], "status_meta": a["status_meta"], "company": a["company"], "company_id": a["company_id"],
           "assigned_to": a["assigned_user"], "assigned_name": a["assigned"] if a["assigned_type"] == "user" else "",
           "device": a["assigned"] if a["assigned_type"] == "asset" else "", "model": a["model"], "notes": a["notes"], "line_id": line.id if line else None,
           "carrier": line.operator if line else (a["manufacturer"] or ""), "plan": line.plan if line else a["model"], "data_pack": line.data_pack if line else "",
           "local_mins": line.local_mins if line else "", "intl_mins": line.intl_mins if line else "", "billing_active": line.active if line else None}
    if can_bill and line:
        row.update({"monthly_cost": line.price, "monthly_cost_vat": round(line.price * 1.05, 2),
                    "bills": sorted(({"month": e.month, "amount": e.amount, "usage": e.usage, "remark": e.remark} for e in bills.get(line.id, [])), key=lambda x: x["month"])[-12:]})
    return row


def _sims(db, p, ids):
    can_bill = authz.can(p, "feature:billing", "read")
    lines = _lines(db)
    bills = {}
    if can_bill:
        for e in db.scalars(select(BillEntry)):
            bills.setdefault(e.line_id, []).append(e)
    rows = [a for a in A._mine(ids, A._rows("hardware")) if a.get("sim")]
    out, used = [], set()
    for a in rows:
        ln = _line_for(a, lines)
        if ln:
            used.add(ln.id)
        out.append(_sim_row(a, ln, bills, can_bill))
    orphans = []
    if ids is None and can_bill:                 # bill lines with no SIM in inventory (admins only: they have no company yet)
        orphans = [{"line_id": l.id, "number": l.number, "carrier": l.operator, "plan": l.plan, "assigned_to": l.username, "active": l.active}
                   for l in lines if l.id not in used]
    return out, orphans, can_bill


@router.get("/sims")
def sims(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids, lv = A.scope(p)
    out, orphans, can_bill = _sims(db, p, ids)
    return {"items": out, "unlinked_lines": orphans, "can_bill": authz.can(p, "feature:billing", "full"), "sees_costs": can_bill}


def sim_to_billing(db, aid):
    """Copy a SIM asset's holder and state to its bill line (called after every checkout / check-in / status change)."""
    a = A._asset(A.sn("GET", f"hardware/{aid}"))
    if not a.get("sim"):
        return
    ln = _line_for(a, _lines(db))
    if not ln:
        return
    holder = a["assigned_user"].lower() if a["assigned_type"] == "user" else ""
    changed = False
    if (ln.username or "") != holder:
        ln.username, changed = holder, True
    act = not ("lost" in a["status"].lower() or "suspend" in a["status"].lower() or a["status_meta"] == "archived")
    if ln.active != act:
        ln.active, changed = act, True
    if changed:
        db.commit()


def billing_to_sim(db, line: BillLine, actor: str):
    """Phone bills changed a line's holder or state: make Snipe-IT say the same (called from personal.billing_line)."""
    lines = [line]
    a = next((x for x in A._rows("hardware") if x.get("sim") and _line_for(x, lines)), None)
    if not a:
        A._drop("hardware")
        a = next((x for x in A._rows("hardware") if x.get("sim") and _line_for(x, lines)), None)
    if not a:
        return None
    note = f"from Phone bills by {actor}"
    want = (line.username or "").lower()
    cur = a["assigned_user"].lower() if a["assigned_type"] == "user" else ""
    if want != cur:
        if a["assigned_id"]:
            A.sn("POST", f"hardware/{a['id']}/checkin", {"note": note})
        if want:
            u = next((x for x in A._people() if x["username"].lower() == want), None)
            if u:
                A.sn("POST", f"hardware/{a['id']}/checkout", {"checkout_to_type": "user", "assigned_user": u["id"], "note": note})
    A._drop("hardware", "people")
    return a["id"]


def _status_id(name):
    st = A._cached("statuses", 300, lambda: A._all("statuslabels"))
    want = {"active": None, "spare": "ready to deploy", "suspended": "suspended", "lost": "lost / stolen"}.get(name.lower())
    if want is None:
        return None
    hit = next((s for s in st if (s.get("name") or "").lower() == want), None)
    if not hit:
        raise HTTPException(400, f"Snipe-IT has no '{want}' status.")
    return hit["id"]


@router.post("/sims/{aid}")
def sim_update(aid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    ids = A._need(p, "modify")
    a = A._asset(A._get(f"hardware/{aid}", ids, "That SIM"))
    if not a.get("sim"):
        raise HTTPException(400, "That asset isn't a SIM card.")
    upd = {}
    if "iccid" in body:
        upd[ICCID] = re.sub(r"\s", "", str(body["iccid"] or ""))[:22]
    if "roaming" in body:
        upd[ROAMING] = "On" if str(body["roaming"]).lower() in ("on", "1", "true", "yes") else "Off"
    if "number" in body and _phone(body["number"]):
        upd["serial"] = _phone(body["number"])
    if body.get("status"):
        sid = _status_id(str(body["status"]))
        if sid:
            upd["status_id"] = sid
        if str(body["status"]).lower() == "spare" and a["assigned_id"]:
            A.sn("POST", f"hardware/{aid}/checkin", {"note": A._note(p, {"note": "SIM back to spare"})})
    if upd:
        A.sn("PATCH", f"hardware/{aid}", upd)
    bill = {k: body[k] for k in ("plan", "monthly_cost", "data_pack", "local_mins", "intl_mins", "carrier") if k in body}
    if bill:
        if not authz.can(p, "feature:billing", "full"):
            raise HTTPException(403, "Plan and cost are kept in Phone bills; only the billing admins can change them.")
        ln = _line_for(a, _lines(db))
        if not ln:
            raise HTTPException(409, "This SIM has no phone-bill line yet. Link it first.")
        for k, col in (("plan", "plan"), ("data_pack", "data_pack"), ("local_mins", "local_mins"), ("intl_mins", "intl_mins"), ("carrier", "operator")):
            if k in bill:
                setattr(ln, col, str(bill[k] or "").strip()[:128])
        if "monthly_cost" in bill:
            try:
                ln.price = float(str(bill["monthly_cost"]).replace(",", "") or 0)
            except ValueError:
                raise HTTPException(400, "Monthly cost must be a number.")
        db.commit()
    A._drop("hardware")
    sim_to_billing(db, aid)
    A._log(db, p, req, "sims.update", a["tag"], {k: v for k, v in body.items() if k != "monthly_cost"})
    return {"ok": True}


@router.post("/sims/link/{line_id}")
def sim_link(line_id: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Add a phone-bill line to the inventory as a SIM asset (admins: such lines have no company yet)."""
    ids = A._need(p, "modify")
    if not authz.can(p, "feature:billing", "full"):
        raise HTTPException(403, "Only the billing admins can link bill lines.")
    ln = db.get(BillLine, line_id)
    if not ln:
        raise HTTPException(404, "No such bill line.")
    m = A.meta(p)
    model = next((x for x in m["models"] if _norm(x["name"]) == _norm(ln.plan)), None) or next((x for x in m["models"] if (x["category"] or "").lower() in A.SIM_CATEGORIES), None)
    if not model:
        raise HTTPException(400, "Snipe-IT has no SIM model yet. Add one under Catalogue (category Mobile Network).")
    cid = A._company_for_new(ids, body.get("company_id"))
    b = {"model_id": model["id"], "status_id": _status_id("spare"), "name": f"Company SIM ({ln.operator} {ln.plan})".strip(), "serial": ln.number,
         "notes": f"BillLine #{ln.id}"}
    if cid:
        b["company_id"] = cid
    r = A.sn("POST", "hardware", b)
    aid = (r.get("payload") or {}).get("id")
    A._drop("hardware")
    if ln.username and aid:
        billing_to_sim(db, ln, p.username)
    A._log(db, p, req, "sims.link", ln.number, {"asset": aid})
    return {"ok": True, "id": aid}


# ------------------------------------------------------------------ export
def _rows_for(kind, db, p, ids):
    if kind == "sims":
        return _sims(db, p, ids)[0]
    rows = A._mine(ids, A._rows(kind))
    out = []
    for r in rows:
        if kind == "hardware":
            out.append({"id": r["id"], "asset_tag": r["tag"], "name": r["name"], "serial": r["serial"], "model": r["model"], "category": r["category"],
                        "manufacturer": r["manufacturer"], "status": r["status"], "company": r["company"], "location": r.get("home_location", ""),
                        "assigned_to": r["assigned_user"] if r["assigned_type"] == "user" else "", "assigned_name": r["assigned"], "supplier": r["supplier"],
                        "order_number": r["order"], "purchase_date": r["purchase_date"] or "", "purchase_cost": r["purchase_cost"] or "",
                        "warranty_months": r["warranty_months"] or "", "next_audit_date": r["next_audit"] or "", "notes": r["notes"]})
        elif kind == "licenses":
            out.append({"id": r["id"], "name": r["name"], "category": r["category"], "manufacturer": r["manufacturer"], "company": r["company"], "seats": r["seats"],
                        "free": r["free"], "license_name": r["licensed_to"], "license_email": r["license_email"], "expiration_date": r["expires"] or "",
                        "supplier": r["supplier"], "order_number": r["order"], "purchase_date": r["purchase_date"] or "", "purchase_cost": r["purchase_cost"] or "", "notes": r["notes"]})
        else:
            out.append({**{k: r.get(k, "") for k in COLS[kind]}, "min_amt": r.get("min", ""), "order_number": r.get("order", ""),
                        "purchase_date": r.get("purchase_date") or "", "purchase_cost": r.get("purchase_cost") or ""})
    return out


def _render(kind, rows, fmt):
    cols = COLS[kind] if kind != "sims" else COLS["sims"]
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(cols)
        for r in rows:
            w.writerow([_cell(r.get(c, "")) for c in cols])
        return ("\ufeff" + buf.getvalue()).encode("utf-8"), "text/csv; charset=utf-8"
    if fmt == "xml":
        parts = [f'<?xml version="1.0" encoding="UTF-8"?>\n<assets kind="{kind}" exported="{date.today().isoformat()}">']
        for r in rows:
            parts.append("  <item>" + "".join(f"<{c}>{escape(str(_cell(r.get(c, ''))))}</{c}>" for c in cols) + "</item>")
        parts.append("</assets>\n")
        return "\n".join(parts).encode("utf-8"), "application/xml"
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    wb = Workbook()
    ws = wb.active
    ws.title = kind[:31]
    ws.append(cols)
    for c in ws[1]:
        c.font, c.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F4FE0")
    for r in rows:
        ws.append([_cell(r.get(c, "")) for c in cols])
    for i, c in enumerate(cols, 1):
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(10, min(40, len(c) + 4))
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _cell(v):
    if v is None:
        return ""
    s = str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@") and not re.fullmatch(r"-?\d+(\.\d+)?", s) else v     # no formula injection in Excel


@router.get("/export/{kind}")
def export(kind: str, req: Request, fmt: str = Query("xlsx"), ids: str = "", template: int = 0, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in COLS or fmt not in ("xlsx", "csv", "xml"):
        raise HTTPException(404, "Unknown export.")
    scope_ids, _ = A.scope(p)
    if template:
        rows = [SAMPLE[kind]]
    else:
        rows = _rows_for(kind, db, p, scope_ids)
        if ids:
            want = {int(x) for x in ids.split(",") if x.strip().isdigit()}
            rows = [r for r in rows if r.get("id") in want]
    data, ct = _render(kind, rows, fmt)
    name = f"{'template' if template else 'export'}-{kind}-{date.today().isoformat()}.{fmt}"
    if not template:
        A._log(db, p, req, "export", kind, {"fmt": fmt, "rows": len(rows)})
    return Response(data, media_type=ct, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


# ------------------------------------------------------------------ import (dry run, then commit in chunks)
def _parse(name, raw):
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "The file is larger than 5 MB.")
    ext = (name or "").lower().rsplit(".", 1)[-1]
    rows = []
    if ext == "csv" or (ext not in ("xlsx", "xml") and raw[:5] != b"<?xml"):
        txt = raw.decode("utf-8-sig", "replace")
        try:
            dialect = csv.Sniffer().sniff(txt[:4000], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        rows = [dict(r) for r in csv.DictReader(io.StringIO(txt), dialect=dialect)]
    elif ext == "xlsx":
        from openpyxl import load_workbook
        try:
            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        except Exception:
            raise HTTPException(400, "That isn't a readable Excel (.xlsx) file.")
        ws = wb.worksheets[0]
        it = ws.iter_rows(values_only=True)
        head = [str(h or "").strip() for h in next(it, [])]
        for vals in it:
            if vals and any(v not in (None, "") for v in vals):
                rows.append({head[i]: ("" if v is None else (v.isoformat()[:10] if hasattr(v, "isoformat") else v)) for i, v in enumerate(vals) if i < len(head) and head[i]})
    else:
        try:
            root = SafeET.fromstring(raw)
        except Exception:
            raise HTTPException(400, "That isn't a readable XML file.")
        for item in root:
            rows.append({c.tag: (c.text or "").strip() for c in item})
    if len(rows) > MAX_ROWS:
        raise HTTPException(413, f"At most {MAX_ROWS} rows per file.")
    out = []
    for r in rows:
        clean = {}
        for k, v in r.items():
            if k is None:
                continue
            key = _norm(k).replace("assignedtologin", "assignedto").replace("assignedtoname", "assignedname")
            val = str(v).strip() if v is not None else ""
            if val.startswith("'") and len(val) > 1 and val[1] in "=+-@":
                val = val[1:]
            clean[key] = val
        if "deleteme" in _norm(clean.get("notes", "")) and "example" in _norm(clean.get("notes", "")):
            continue                                       # the template's sample row
        out.append(clean)
    return out


def _g(r, *keys):
    for k in keys:
        v = r.get(_norm(k))
        if v not in (None, ""):
            return str(v)
    return ""


def _resolver(p, ids):
    m = A.meta(p)
    comp = {_norm(c["name"]): c["id"] for c in m["companies"]}
    allcomp = {_norm(c["name"]): c["id"] for c in A._companies()}
    locs = {_norm(l["name"]): l["id"] for l in m["locations"]}
    models = {}
    for x in m["models"]:
        models.setdefault(_norm(x["name"]), x["id"])
        if x["model_number"]:
            models.setdefault(_norm(x["model_number"]), x["id"])
    return {"m": m, "company": comp, "allcomp": allcomp, "location": locs, "model": models,
            "status": {_norm(s["name"]): s["id"] for s in m["statuses"]}, "supplier": {_norm(s["name"]): s["id"] for s in m["suppliers"]},
            "manufacturer": {_norm(s["name"]): s["id"] for s in m["manufacturers"]},
            "category": {(c["type"], _norm(c["name"])): c["id"] for c in m["categories"]},
            "people": {u["username"].lower(): u for u in A._people() if u["username"]}}


def _plan(kind, rows, p, db):
    ids, lv = A.scope(p)
    if authz.RANK[lv] < authz.RANK["modify"]:
        raise HTTPException(403, "Your access to assets is read-only.")
    R = _resolver(p, ids)
    plan = []
    if kind in ("hardware", "sims"):
        every = A._rows("hardware")
        by_id = {a["id"]: a for a in every}
        by_tag = {_norm(a["tag"]): a for a in every if a["tag"]}
        by_ser = {}
        for a in every:
            if a["serial"]:
                by_ser.setdefault(_norm(a["serial"]), []).append(a)
    else:
        every = A._rows(kind)
        by_id = {x["id"]: x for x in every}
    for i, r in enumerate(rows, start=2):
        item = {"row": i, "key": "", "action": "", "changes": {}, "error": "", "body": {}, "assign": None}
        try:
            if kind in ("hardware", "sims"):
                _plan_hw(kind, r, item, R, ids, by_id, by_tag, by_ser)
            else:
                _plan_stock(kind, r, item, R, ids, by_id)
        except HTTPException as e:
            item["action"], item["error"] = "error", str(e.detail)
        plan.append(item)
    return plan


def _company(R, ids, name, required):
    if not name:
        if ids is not None and len(ids) == 1:
            return next(iter(ids))
        if required and ids is not None:
            raise HTTPException(400, "company is missing")
        return None
    cid = R["company"].get(_norm(name))
    if cid is None:
        if _norm(name) in R["allcomp"]:
            raise HTTPException(403, f"company '{name}' is outside your companies")
        raise HTTPException(400, f"unknown company '{name}'")
    return cid


def _lookup(R, table, name, label):
    if not name:
        return None
    v = R[table].get(_norm(name))
    if v is None:
        raise HTTPException(400, f"unknown {label} '{name}' (add it under Catalogue first)")
    return v


def _plan_hw(kind, r, item, R, ids, by_id, by_tag, by_ser):
    rid, tag, ser = _g(r, "id"), _g(r, "asset_tag", "tag"), _g(r, "serial", "number" if kind == "sims" else "serial")
    cur = None
    if rid.isdigit() and int(rid) in by_id:
        cur = by_id[int(rid)]
    elif tag and _norm(tag) in by_tag:
        cur = by_tag[_norm(tag)]
    elif ser and _norm(ser) in by_ser:
        hits = by_ser[_norm(ser)]
        if len(hits) > 1:
            raise HTTPException(400, f"serial {ser} matches {len(hits)} assets — give the asset_tag")
        cur = hits[0]
    elif rid:
        raise HTTPException(404, f"no asset with id {rid}")
    item["key"] = tag or ser or rid
    if cur is not None and not A._in(ids, cur["company_id"]):
        raise HTTPException(403, f"{cur['tag']} belongs to a company you don't manage")
    b = {}
    if kind == "sims":
        if ser and (not cur or _phone(ser) != _phone(cur["serial"])):
            b["serial"] = _phone(ser)
        if _g(r, "iccid") and (not cur or _g(r, "iccid") != cur.get("iccid")):
            b[ICCID] = re.sub(r"\s", "", _g(r, "iccid"))
        if _g(r, "roaming") and (not cur or _g(r, "roaming").capitalize() != cur.get("roaming")):
            b[ROAMING] = "On" if _g(r, "roaming").lower() in ("on", "yes", "1", "true") else "Off"
        st = _g(r, "status")
        if st:
            sid = _status_id(st) if st.lower() in ("spare", "suspended", "lost") else (None if st.lower() == "active" else _lookup(R, "status", st, "status"))
            if sid and (not cur or sid != cur["status_id"]):
                b["status_id"] = sid
        if not cur:
            raise HTTPException(400, "new SIMs are added from Phone bills or as assets; this row matches no SIM")
    else:
        for col, key in (("name", "name"), ("serial", "serial"), ("order_number", "order_number"), ("purchase_date", "purchase_date"),
                         ("purchase_cost", "purchase_cost"), ("warranty_months", "warranty_months"), ("next_audit_date", "next_audit_date"), ("notes", "notes")):
            v = _g(r, col)
            if v:
                old = {"order_number": "order", "next_audit_date": "next_audit"}.get(key, key)
                curv = str((cur or {}).get(old) or "")
                if not cur or _norm(v) != _norm(curv[:10] if "date" in key else curv):
                    b[key] = v
        if tag and not cur:
            b["asset_tag"] = tag
        for col, table, field, label in (("model", "model", "model_id", "model"), ("status", "status", "status_id", "status"),
                                         ("location", "location", "rtd_location_id", "location"), ("supplier", "supplier", "supplier_id", "supplier")):
            v = _lookup(R, table, _g(r, col), label)
            if v and (not cur or v != cur.get({"model_id": "model_id", "status_id": "status_id", "rtd_location_id": "location_id", "supplier_id": "supplier_id"}[field])):
                b[field] = v
        cname = _g(r, "company")
        if cname or not cur:
            cid = _company(R, ids, cname, not cur)
            if cid and (not cur or cid != cur["company_id"]):
                b["company_id"] = cid
        if not cur:
            for need, label in (("model_id", "model"), ("status_id", "status")):
                if need not in b:
                    raise HTTPException(400, f"{label} is required for a new asset")
    who = _g(r, "assigned_to")
    if who:
        u = R["people"].get(who.lower())
        if not u:
            raise HTTPException(400, f"no person '{who}' in Snipe-IT")
        if ids is not None and not (set(u["company_ids"]) & ids):
            raise HTTPException(403, f"{u['name']} isn't in one of your companies")
        if not cur or (cur["assigned_user"] or "").lower() != who.lower():
            item["assign"] = u["id"]
            item["changes"]["assigned_to"] = [(cur or {}).get("assigned_user", ""), who]
    for k, v in b.items():
        item["changes"][k] = [_old(cur, k), v]
    item["body"] = b
    item["id"] = cur["id"] if cur else None
    item["action"] = "update" if cur and (b or item["assign"]) else "create" if not cur else "skip"


def _old(cur, k):
    if not cur:
        return ""
    m = {"model_id": "model", "status_id": "status", "rtd_location_id": "location", "supplier_id": "supplier", "company_id": "company",
         "order_number": "order", "next_audit_date": "next_audit", ICCID: "iccid", ROAMING: "roaming"}
    return str(cur.get(m.get(k, k)) or "")


def _plan_stock(kind, r, item, R, ids, by_id):
    rid, name = _g(r, "id"), _g(r, "name")
    cur = by_id.get(int(rid)) if rid.isdigit() else None
    if rid and not cur:
        raise HTTPException(404, f"no {kind[:-1]} with id {rid}")
    if not cur and name:
        cname = _company(R, ids, _g(r, "company"), False)
        cur = next((x for x in by_id.values() if _norm(x["name"]) == _norm(name) and (cname is None or x["company_id"] == cname)), None)
    item["key"] = name or rid
    if cur is not None and not A._in(ids, cur["company_id"]):
        raise HTTPException(403, f"{cur['name']} belongs to a company you don't manage")
    b = {}
    ctype = {"accessories": "accessory", "consumables": "consumable", "components": "component", "licenses": "license"}[kind]
    cols = [c for c in COLS[kind] if c not in ("id", "category", "manufacturer", "company", "location", "supplier", "remaining", "free")]
    curmap = {"min_amt": "min", "order_number": "order", "license_name": "licensed_to", "expiration_date": "expires"}
    for c in cols:
        v = _g(r, c)
        if v and (not cur or _norm(v) != _norm(str((cur or {}).get(curmap.get(c, c)) or "")[: 10 if "date" in c else None])):
            b["product_key" if c == "serial" and kind == "licenses" else c] = v
    cat = _g(r, "category")
    if cat:
        cid = R["category"].get((ctype, _norm(cat)))
        if cid is None:
            raise HTTPException(400, f"unknown {ctype} category '{cat}' (add it under Catalogue first)")
        if not cur or cid != cur.get("category_id"):
            b["category_id"] = cid
    for col, table, field in (("manufacturer", "manufacturer", "manufacturer_id"), ("supplier", "supplier", "supplier_id")) + ((("location", "location", "location_id"),) if kind != "licenses" else ()):
        v = _lookup(R, table, _g(r, col), col)
        if v and (not cur or v != cur.get(field)):
            b[field] = v
    cname = _g(r, "company")
    if cname or not cur:
        cid = _company(R, ids, cname, not cur)
        if cid and (not cur or cid != cur["company_id"]):
            b["company_id"] = cid
    if not cur:
        if not b.get("name") or not b.get("category_id"):
            raise HTTPException(400, "name and category are required for a new item")
    for k, v in b.items():
        item["changes"][k] = [str((cur or {}).get(curmap.get(k, k), "") or ""), v]
    item["body"], item["id"] = b, (cur["id"] if cur else None)
    item["action"] = "update" if cur and b else "create" if not cur else "skip"


def _public(plan):
    return [{k: v for k, v in x.items() if k not in ("body",)} for x in plan]


@router.post("/import/{kind}")
def import_file(kind: str, body: dict, req: Request, commit: int = 0, start: int = 0, count: int = 25,
                p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if kind not in COLS:
        raise HTTPException(404, "Unknown import.")
    try:
        raw = base64.b64decode(str(body.get("data") or ""), validate=False)
    except Exception:
        raise HTTPException(400, "The file couldn't be read.")
    rows = _parse(str(body.get("name") or ""), raw)
    if not rows:
        raise HTTPException(400, "No rows found. The first row must hold the column names (download the template).")
    plan = _plan(kind, rows, p, db)
    summary = {a: sum(1 for x in plan if x["action"] == a) for a in ("create", "update", "skip", "error")}
    if not commit:
        return {"rows": len(rows), "summary": summary, "plan": _public(plan)}
    ids, _ = A.scope(p)
    results = []
    for x in plan[start:start + max(1, min(count, 50))]:
        res = {"row": x["row"], "key": x["key"], "action": x["action"], "ok": x["action"] == "skip", "error": x["error"]}
        if x["action"] in ("create", "update"):
            try:
                _apply(kind, x, p, db)
                res["ok"] = True
            except HTTPException as e:
                res["error"] = str(e.detail)
        results.append(res)
    A._drop()
    done = start + len(results)
    if done >= len(plan):
        A._log(db, p, req, f"import.{kind}", body.get("name") or "", {"rows": len(plan), **summary})
    return {"results": results, "next": done if done < len(plan) else None, "total": len(plan)}


def _apply(kind, x, p, db):
    b, aid = dict(x["body"]), x.get("id")
    if kind in ("hardware", "sims"):
        if aid:
            if b:
                A.sn("PATCH", f"hardware/{aid}", b)
        else:
            r = A.sn("POST", "hardware", b)
            aid = (r.get("payload") or {}).get("id")
        if x.get("assign") and aid:
            a = A.sn("GET", f"hardware/{aid}")
            if a.get("assigned_to"):
                A.sn("POST", f"hardware/{aid}/checkin", {"note": A._note(p, {"note": "bulk import (moving)"})})
            A.sn("POST", f"hardware/{aid}/checkout", {"checkout_to_type": "user", "assigned_user": x["assign"], "note": A._note(p, {"note": "bulk import"})})
        if aid:
            A._drop("hardware")
            sim_to_billing(db, aid)
    else:
        if aid:
            A.sn("PATCH", f"{kind}/{aid}", b)
        else:
            b.setdefault("qty" if kind != "licenses" else "seats", 1)
            A.sn("POST", kind, b)


# ------------------------------------------------------------------ QR codes, labels, scan lookup
# QR styles: classic (plain squares, best for thermal), dots, rounded, brand (category colour gradient + icon badge)
QR_STYLES = ("classic", "dots", "rounded", "brand")
_PALETTE = [  # (category words, gradient stops, icon)
    (("laptop", "notebook"), ("#2f6bff", "#7b3cff"), "laptop"),
    (("desktop", "pc", "workstation", "server"), ("#0f7bd8", "#24b5c9"), "desktop"),
    (("monitor", "display", "screen", "tv"), ("#5b5bd6", "#c03cdb"), "monitor"),
    (("mobile network", "sim"), ("#00a3a3", "#2f6bff"), "sim"),
    (("mobile", "phone", "tablet"), ("#f58529", "#dd2a7b", "#8134af"), "phone"),
    (("printer", "scanner", "toner"), ("#f0a020", "#e0532a"), "printer"),
    (("keyboard", "mouse", "headset", "accessor"), ("#1aa36b", "#86c232"), "keyboard"),
    (("telecom", "network", "router", "switch", "firewall", "wifi", "ups"), ("#0aa5d8", "#3255d6"), "network"),
]
_DEFAULT = (("#3d4fd6", "#8a3fd1"), "box")
_ICONS = {  # 24-unit, stroke icons
    "laptop": "M4 6h16v10H4z M2 19h20",
    "desktop": "M3 4h18v12H3z M8 20h8 M12 16v4",
    "monitor": "M3 5h18v11H3z M9 20h6 M12 16v4",
    "sim": "M7 3h7l4 4v14H7z M10 11h5v6h-5z",
    "phone": "M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z M11 18h2",
    "printer": "M6 9V3h12v6 M6 18H4v-7h16v7h-2 M7 14h10v7H7z",
    "keyboard": "M2 6h20v12H2z M6 10h0 M10 10h0 M14 10h0 M18 10h0 M7 14h10",
    "network": "M5 12a10 10 0 0 1 14 0 M8.5 15.5a5 5 0 0 1 7 0 M2 8.5a15 15 0 0 1 20 0 M12 19h0",
    "box": "M21 8l-9-5-9 5 9 5 9-5z M3 8v8l9 5 9-5V8 M12 13v8",
}


def _theme(category):
    c = (category or "").lower()
    for words, stops, icon in _PALETTE:
        if any(w in c for w in words):
            return stops, icon
    return _DEFAULT


def _qr_svg(text, style="classic", category=""):
    style = style if style in QR_STYLES else "classic"
    q = segno.make(text, error="h" if style == "brand" else "m", micro=False)
    m = [list(r) for r in q.matrix]
    n = len(m)
    B = 2                                                   # quiet zone (modules)
    W = n + 2 * B
    if style == "classic":
        rects = "".join(f'<rect x="{x + B}" y="{y + B}" width="1" height="1"/>' for y in range(n) for x in range(n) if m[y][x])
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" shape-rendering="crispEdges">'
                f'<rect width="{W}" height="{W}" fill="#fff"/><g fill="#000">{rects}</g></svg>')
    finder = lambda x, y: (x < 7 and y < 7) or (x >= n - 7 and y < 7) or (x < 7 and y >= n - 7)
    stops, icon = _theme(category) if style == "brand" else (("#000", "#000"), "")
    hole = 0
    if style == "brand":                                    # clear the centre for the badge (H level absorbs ~30 %)
        hole = max(5, int(n * 0.24)) | 1
    c0 = (n - hole) // 2
    in_hole = lambda x, y: hole and c0 - 1 <= x <= c0 + hole and c0 - 1 <= y <= c0 + hole
    parts = []
    for y in range(n):
        for x in range(n):
            if not m[y][x] or finder(x, y) or in_hole(x, y):
                continue
            if style == "rounded":
                parts.append(f'<rect x="{x + B + .06:.2f}" y="{y + B + .06:.2f}" width=".88" height=".88" rx=".34"/>')
            else:
                parts.append(f'<circle cx="{x + B + .5}" cy="{y + B + .5}" r="{.47 if style == "dots" else .44}"/>')
    eyes = []
    for fx, fy in ((0, 0), (n - 7, 0), (0, n - 7)):
        X, Y = fx + B, fy + B
        eyes.append(f'<rect x="{X + .5}" y="{Y + .5}" width="6" height="6" rx="{2 if style != "rounded" else 1.6}" fill="none" stroke-width="1"/>'
                    f'<rect x="{X + 2}" y="{Y + 2}" width="3" height="3" rx="{1 if style != "rounded" else .8}" stroke="none"/>')
    gid = "qg" + format(abs(hash((text, category))) % 16**8, "x")       # unique per QR: many sit inline on one page
    fill = f"url(#{gid})" if style == "brand" else "#000"
    grad = ""
    if style == "brand":
        st = "".join(f'<stop offset="{i / (len(stops) - 1):.2f}" stop-color="{c}"/>' for i, c in enumerate(stops))
        grad = f'<defs><linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1">{st}</linearGradient></defs>'
    badge = ""
    if style == "brand":
        bx = c0 + B - .5
        bs = hole + 1
        k = bs / 24 * .62
        off = bx + (bs - 24 * k) / 2
        badge = (f'<rect x="{bx}" y="{bx}" width="{bs}" height="{bs}" rx="{bs * .28:.2f}" fill="url(#{gid})"/>'
                 f'<g transform="translate({off:.2f} {off:.2f}) scale({k:.3f})" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
                 f'<path d="{_ICONS.get(icon, _ICONS["box"])}"/></g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}">{grad}<rect width="{W}" height="{W}" fill="#fff"/>'
            f'<g fill="{fill}">{"".join(parts)}</g><g fill="{fill}" stroke="{fill}">{"".join(eyes)}</g>{badge}</svg>')


def _short_company(name):
    n = name or ""
    if n.lower().startswith("nexus accounting"):
        return "NEXUS-GRID HO"
    return n.replace(" – ", " ").replace(" - ", " ")


def asset_url(aid):
    return f"{PUBLIC}/consoles/assets?asset={aid}"


@router.get("/labels")
def labels(ids: str = "", style: str = "classic", p: authz.Principal = Depends(current)):
    scope_ids, _ = A.scope(p)
    want = [int(x) for x in ids.split(",") if x.strip().isdigit()][:500]
    rows = {a["id"]: a for a in A._mine(scope_ids, A._rows("hardware"))}
    out = []
    for i in want:
        a = rows.get(i)
        if a:
            out.append({"id": a["id"], "tag": a["tag"], "serial": a["serial"], "name": a["name"], "model": a["model"], "company": a["company"],
                        "company_short": _short_company(a["company"]), "category": a["category"], "location": a["location"],
                        "url": asset_url(a["id"]), "qr": _qr_svg(asset_url(a["id"]), style, a["category"])})
    return {"items": out, "skipped": len(want) - len(out)}


@router.get("/find")
def find(q: str, p: authz.Principal = Depends(current)):
    """Turn whatever a scan or the search box gave (dashboard link, Snipe-IT link, tag or serial) into an asset of yours."""
    ids, _ = A.scope(p)
    t = (q or "").strip()[:500]
    m = re.search(r"[?&]asset=(\d+)", t) or re.search(r"/hardware/(\d+)", t)
    rows = A._mine(ids, A._rows("hardware"))
    hit = None
    if m:
        hit = next((a for a in rows if a["id"] == int(m.group(1))), None)
        if not hit and any(a["id"] == int(m.group(1)) for a in A._rows("hardware")):
            raise HTTPException(403, "That asset belongs to a company you don't manage.")
    else:
        n = _norm(t)
        hit = next((a for a in rows if _norm(a["tag"]) == n), None) or next((a for a in rows if n and _norm(a["serial"]) == n), None)
    if not hit:
        raise HTTPException(404, "No asset of yours matches that code.")
    return {"id": hit["id"], "tag": hit["tag"], "name": hit["name"] or hit["model"]}


# ------------------------------------------------------------------ a person's things (People profile)
def snipe_user(u: User):
    """The Snipe-IT user for a dashboard/AD user: login first, then e-mail, then e-mail name, then full name."""
    ppl = A._people()
    un, em = (u.username or "").lower(), (u.email or "").lower()
    for test in (lambda x: x["username"].lower() == un,
                 lambda x: em and x["email"].lower() == em,
                 lambda x: em and x["username"].lower() == em.split("@")[0],
                 lambda x: em and x["email"].lower().split("@")[0] == em.split("@")[0],
                 lambda x: u.display_name and _norm(x["name"]) == _norm(u.display_name)):
        hits = [x for x in ppl if test(x)]
        if len(hits) == 1:
            return hits[0]
    return None


def holdings_for(u: User, viewer: authz.Principal | None):
    su = snipe_user(u)
    if not su:
        return {"items": [], "snipe_id": None, "matched": False}
    view_ids, can_edit = None, False
    if viewer is not None and viewer.username.lower() != u.username.lower():
        try:
            view_ids, lv = A.scope(viewer)
            can_edit = authz.RANK[lv] >= authz.RANK["modify"]
        except HTTPException:
            return {"items": [], "snipe_id": su["id"], "matched": True, "hidden": True}
    elif viewer is not None:
        try:
            _, lv = A.scope(viewer)
            can_edit = authz.RANK[lv] >= authz.RANK["modify"]
        except HTTPException:
            pass
    items = []
    for a in A._rows("hardware"):
        if a["assigned_type"] == "user" and a["assigned_id"] == su["id"] and (view_ids is None or a["company_id"] in view_ids):
            items.append({"kind": "asset", "id": a["id"], "name": a["name"] or a["model"], "tag": a["tag"], "serial": a["serial"], "model": a["model"],
                          "category": a["category"], "manufacturer": a["manufacturer"], "status": a["status"], "status_meta": a["status_meta"],
                          "since": a["last_checkout"], "company": a["company"], "sim": a.get("sim", False), "url": f"/consoles/assets?asset={a['id']}"})
    for kind, path in (("license", "licenses"), ("accessory", "accessories"), ("consumable", "consumables")):
        try:
            for x in A.sn("GET", f"users/{su['id']}/{path}").get("rows", []):
                if view_ids is not None and A._cid(x) not in view_ids:
                    continue
                items.append({"kind": kind, "id": x.get("id"), "name": x.get("name"), "tag": "", "serial": x.get("serial") or "", "model": x.get("model_number") or "",
                              "category": A._n(x.get("category")), "manufacturer": A._n(x.get("manufacturer")), "company": A._n(x.get("company")),
                              "url": f"/consoles/assets?tab={path}"})
        except HTTPException:
            pass
    return {"items": items, "snipe_id": su["id"], "matched": True, "can_edit": can_edit, "console": f"/consoles/assets?person={su['id']}"}
