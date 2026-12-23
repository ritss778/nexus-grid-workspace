"""Personal notices (the bell's "For you" list), monthly mobile & data billing, and asset confirmation forms.

Billing     /api/billing/...        superadmins full, owners read-only (feature:billing); everyone sees their own lines under /mine
Assets      /api/asset-confirm/...  superadmins full, owners read-only (feature:asset_confirm); everyone fills in their own forms
Notices     /api/notices            each person's own list
"""
import base64, calendar, io, json, logging, math, re, secrets, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DB

from . import authz, config, divs
from .auth import audit, client_ip, current
from .db import get_db, session_scope
from .models import AssetRequest, BillEntry, BillFile, BillLine, BillMonth, Group, Notice, ProfileItemRequest, Setting, User

log = logging.getLogger("personal")
router = APIRouter(prefix="/api")
divs.guard(BillLine, who=BillLine.username)          # owner, 22 Dec 2026: everybody with phone-bill access sees only the own division's lines


def _whole_bill(p):
    """An operator's bill, the workbook and publishing cover every division: administrators only."""
    if divs.scope(p) is not None:
        raise HTTPException(403, "The complete bill covers all divisions, so only the administrators handle it. You can edit the lines of your own division.")
VAT = 1.05
_engine = httpx.Client(timeout=60)


def _now():
    return datetime.now(timezone.utc)


def _b64(v, limit):
    try:
        raw = base64.b64decode(v or "", validate=True)
    except (ValueError, TypeError):
        raise HTTPException(400, "That file couldn't be read.")
    if len(raw) > limit:
        raise HTTPException(413, f"That file is too big ({limit // 2**20} MB max).")
    if not raw:
        raise HTTPException(400, "The file is empty.")
    return raw


def _iso(d):
    return d.isoformat() if d else None


def need_feature(area: str, lv: str = "read"):
    def dep(p: authz.Principal = Depends(current)):
        if not authz.can(p, area, lv):
            raise HTTPException(403, "You don't have access to this." if lv == "read" else "Your access here is read-only.")
        return p
    return dep


def notify(db: DB, usernames, kind, title, body="", link="", data=None):
    for u in {x.lower() for x in usernames if x}:
        db.add(Notice(username=u, kind=kind, title=title[:250], body=body, link=link, data=data or {}))


def _admins(db: DB):
    """Who gets the 'review this' notices: the superadmins."""
    return sorted(config.SUPERADMINS)


# ================================================================== notices
@router.get("/notices")
def notices(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(Notice).where(Notice.username == p.username.lower()).order_by(Notice.at.desc()).limit(60)).all()
    return {"unread": sum(1 for n in rows if not n.read_at),
            "items": [{"id": n.id, "at": _iso(n.at), "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "read": bool(n.read_at), "data": n.data} for n in rows]}


@router.post("/notices/read")
def notices_read(body: dict, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    try:
        ids = [int(i) for i in body.get("ids") or []]
    except (TypeError, ValueError):
        raise HTTPException(400, "Invalid notice id.")
    q = select(Notice).where(Notice.username == p.username.lower(), Notice.read_at.is_(None))
    if ids:
        q = q.where(Notice.id.in_(ids))
    for n in db.scalars(q):
        n.read_at = _now()
    db.commit()
    return {"ok": True}


# ================================================================== billing
MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_name) if m}


def _norm_name(s):
    s = re.sub(r"\(.*?\)", " ", s or "")
    s = re.sub(r"[-–]\s*(it|hr|md|ceo|cfo|\d+)\b", " ", s, flags=re.I)
    s = re.sub(r"\b(madam|sir|mr|mrs|ms)\b", " ", s, flags=re.I)
    return [t for t in re.sub(r"[^a-z ]", " ", s.lower()).split() if len(t) > 1]


def _match_user(db: DB, label: str):
    """Best guess at the AD account for a name on the bill sheet; only a single clear match counts."""
    toks = _norm_name(label)
    if not toks:
        return ""
    users = db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True))).all()
    scored = []
    for u in users:
        dn = set(re.sub(r"[^a-z ]", " ", (u.display_name or "").lower()).split())
        hit = sum(1 for t in toks if t in dn)
        if hit and hit == len(toks):
            scored.append((hit, u.username))
        elif len(toks) >= 2 and hit >= 2:
            scored.append((hit - 0.5, u.username))
    if not scored:
        return ""
    scored.sort(reverse=True)
    if len(scored) > 1 and scored[0][0] == scored[1][0]:
        return ""
    return scored[0][1]


def _num(v):
    if v is None or v == "":
        return None
    try:
        x = float(str(v).replace(",", "").strip())
        return round(x, 2) if math.isfinite(x) else None
    except ValueError:
        return None


def _phone(v):
    s = re.sub(r"\D", "", str(int(v)) if isinstance(v, float) else str(v or ""))
    if len(s) == 9 and s.startswith("5"):
        s = "0" + s
    return s


def _txt(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def parse_workbook(raw: bytes):
    """The 'Network Monthly Bills' workbook: one sheet per month, an e& block and a du block, one row per line."""
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
    out = []
    for ws in wb.worksheets:
        rows = list(ws.iter_rows(values_only=True))
        title = " ".join(_txt(c) for c in (rows[0] if rows else []) if c)
        m = re.search(r"(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})", title, re.I) \
            or re.search(r"(january|february|march|april|may|june|july|august|september|october|november|december)", ws.title, re.I)
        if not m:
            continue
        year = int(m.group(2)) if m.lastindex and m.lastindex >= 2 else datetime.now().year
        month = f"{year}-{MONTHS[m.group(1).lower()]:02d}"
        op, lines = None, []
        for r in rows:
            c0, c1 = r[0] if r else None, r[1] if len(r) > 1 else None
            s0 = _txt(c0).lower()
            if "e&" in s0 or "etisalat" in s0:
                op = "e&"; continue
            if s0.startswith("du "):
                op = "du"; continue
            if op and isinstance(c0, (int, float)) and c1 and isinstance(c1, str):
                g = lambda i: r[i] if len(r) > i else None
                lines.append({"operator": op, "number": _phone(c0), "label": c1.strip(), "price": _num(g(2)) or 0.0, "plan": _txt(g(3)),
                              "intl_mins": _txt(g(4)), "data_pack": _txt(g(5)), "local_mins": _txt(g(6)), "amount": _num(g(7)),
                              "usage": _txt(g(8)), "remark": _txt(g(10))})
        out.append({"month": month, "lines": lines})
    return out


def import_workbook(db: DB, raw: bytes, actor: str):
    sheets = parse_workbook(raw)
    sheets.sort(key=lambda s: s["month"])
    by_num = {l.number: l for l in db.scalars(select(BillLine))}
    n_lines = n_entries = 0
    months = []
    for i, sh in enumerate(sheets):
        for k, x in enumerate(sh["lines"]):
            ln = by_num.get(x["number"])
            if not ln:
                ln = BillLine(number=x["number"], operator=x["operator"], label=x["label"], username=_match_user(db, x["label"]), sort=k)
                db.add(ln); db.flush(); by_num[ln.number] = ln; n_lines += 1
            # the latest sheet wins for the plan details
            ln.operator, ln.label, ln.plan, ln.price = x["operator"], x["label"], x["plan"], x["price"]
            ln.data_pack, ln.local_mins, ln.intl_mins = x["data_pack"], x["local_mins"], x["intl_mins"]
            if x["amount"] is None:
                continue
            e = db.scalar(select(BillEntry).where(BillEntry.month == sh["month"], BillEntry.line_id == ln.id))
            if not e:
                e = BillEntry(month=sh["month"], line_id=ln.id); db.add(e)
            e.amount, e.usage, e.remark = x["amount"], x["usage"], x["remark"]
            e.snapshot = {"plan": ln.plan, "price": ln.price, "label": ln.label, "username": ln.username, "operator": ln.operator}
            n_entries += 1
        if any(x["amount"] is not None for x in sh["lines"]):
            bm = db.get(BillMonth, sh["month"]) or BillMonth(month=sh["month"])
            db.add(bm); months.append(sh["month"])
    audit(db, actor, "billing.import", f"{len(months)} months", {"lines_new": n_lines, "entries": n_entries})
    db.commit()
    return {"months": months, "new_lines": n_lines, "entries": n_entries}


def _line(l: BillLine, names):
    return {"id": l.id, "number": l.number, "operator": l.operator, "label": l.label, "username": l.username, "person": names.get(l.username, ""),
            "plan": l.plan, "price": l.price, "price_vat": round(l.price * VAT, 2), "data_pack": l.data_pack, "local_mins": l.local_mins,
            "intl_mins": l.intl_mins, "active": l.active, "notes": l.notes}


def _names(db: DB, usernames):
    us = [u for u in usernames if u]
    if not us:
        return {}
    return {u.username: u.display_name or u.username for u in db.scalars(select(User).where(User.username.in_(us)))}


@router.get("/billing/summary")
def billing_summary(p: authz.Principal = Depends(need_feature("feature:billing")), db: DB = Depends(get_db)):
    lines = db.scalars(select(BillLine).order_by(BillLine.operator, BillLine.sort, BillLine.id)).all()
    names = _names(db, [l.username for l in lines])
    seen, every = {l.id for l in lines}, divs.scope(p) is None
    entries = [e for e in db.scalars(select(BillEntry)) if e.line_id in seen]
    months = {m.month: m for m in db.scalars(select(BillMonth))}
    allm = sorted(set(months) | {e.month for e in entries})
    out_m = []
    for m in allm:
        es = [e for e in entries if e.month == m]
        bm = months.get(m)
        out_m.append({"month": m, "status": bm.status if bm else "draft", "published_at": _iso(bm.published_at) if bm else None,
                      "published_by": bm.published_by if bm else "", "notes": bm.notes if bm and every else "", "files": bm.files if bm and every else {},
                      "entries": {str(e.line_id): {"amount": e.amount, "usage": e.usage, "remark": e.remark} for e in es}})
    return {"lines": [_line(l, names) for l in lines], "months": out_m, "can_edit": authz.can(p, "feature:billing", "full"), "whole_bill": every, "vat": VAT}


@router.put("/billing/month/{month}")
def billing_save(month: str, body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        raise HTTPException(400, "Month must look like 2026-11.")
    bm = db.get(BillMonth, month) or BillMonth(month=month)
    db.add(bm)
    if "notes" in body and divs.scope(p) is None:
        bm.notes = str(body["notes"] or "")[:2000]
    lines = {l.id: l for l in db.scalars(select(BillLine))}
    n = 0
    for lid, v in (body.get("entries") or {}).items():
        try:
            ln = lines.get(int(lid))
        except (TypeError, ValueError):
            continue
        if not ln or not isinstance(v, dict):
            continue
        e = db.scalar(select(BillEntry).where(BillEntry.month == month, BillEntry.line_id == ln.id))
        amt = _num(v.get("amount"))
        if amt is None and not v.get("usage") and not v.get("remark"):
            if e:
                db.delete(e)
            continue
        if not e:
            e = BillEntry(month=month, line_id=ln.id); db.add(e)
        e.amount, e.usage, e.remark = amt, str(v.get("usage") or "")[:250], str(v.get("remark") or "")[:250]
        e.snapshot = {"plan": ln.plan, "price": ln.price, "label": ln.label, "username": ln.username, "operator": ln.operator}
        n += 1
    audit(db, p.username, "billing.save", month, {"entries": n}, client_ip(req))
    db.commit()
    return {"ok": True, "entries": n}


@router.post("/billing/line")
def billing_line(body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    ln = db.get(BillLine, int(body["id"])) if body.get("id") else None
    if divs.scope(p) is not None:
        who = db.scalar(select(User).where(func.lower(User.username) == str(body.get("username", ln.username if ln else "") or "").strip().lower()))
        if not who or not divs.sees(p, who.division):
            raise HTTPException(400, "Choose the person of your own division who uses this line.")
    if not ln:
        num = _phone(body.get("number") or "")
        if len(num) < 7:
            raise HTTPException(400, "Give the phone number.")
        if db.scalar(select(BillLine.id).where(BillLine.number == num).execution_options(all_divisions=True)):
            raise HTTPException(409, "That number is already in the list.")
        ln = BillLine(number=num); db.add(ln)
    for k in ("operator", "label", "username", "plan", "data_pack", "local_mins", "intl_mins", "notes"):
        if k in body:
            setattr(ln, k, str(body[k] or "").strip()[:250])
    if "price" in body:
        ln.price = _num(body["price"]) or 0.0
    if "active" in body:
        ln.active = bool(body["active"])
    audit(db, p.username, "billing.line", ln.number, {k: v for k, v in body.items() if k != "id"}, client_ip(req))
    db.commit()
    if "username" in body:                 # keep the SIM's holder in Snipe-IT the same as here (22 Dec 2026)
        try:
            from . import assets_io
            assets_io.billing_to_sim(db, ln, p.username)
        except Exception as e:
            log.warning("billing -> Snipe-IT SIM sync failed for %s: %s", ln.number, e)
    return {"ok": True, "id": ln.id}


@router.delete("/billing/line/{lid}")
def billing_line_delete(lid: int, req: Request, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    ln = db.get(BillLine, lid)
    if ln:
        audit(db, p.username, "billing.line.delete", ln.number, {}, client_ip(req))
        db.delete(ln); db.commit()
    return {"ok": True}


@router.post("/billing/import")
def billing_import(body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    _whole_bill(p)
    raw = _b64(body.get("data"), 15 * 2**20)
    try:
        return import_workbook(db, raw, p.username)
    except Exception as e:
        log.exception("billing import")
        raise HTTPException(400, f"Couldn't read that workbook: {e}")


def _pdf_guess(raw: bytes, lines):
    """Best effort: find each line's number in the PDF text and the first amount after it."""
    from pypdf import PdfReader
    text = "\n".join((pg.extract_text() or "") for pg in PdfReader(io.BytesIO(raw)).pages[:80])
    flat = re.sub(r"[ \t]+", " ", text)
    out = {}
    for l in lines:
        tail = l.number.lstrip("0")[-8:]
        for m in re.finditer(r"(?:\+?971|0)?\s?" + r"\s?".join(tail), flat):
            win = flat[m.end(): m.end() + 260]
            amt = re.search(r"(?<![\d.])(\d{1,5}(?:,\d{3})*\.\d{2})(?![\d])", win)
            if amt:
                out[str(l.id)] = float(amt.group(1).replace(",", ""))
                break
    total = None
    t = re.search(r"(?:total\s+(?:amount\s+)?(?:due|payable)|amount\s+due)[^\d]{0,40}(\d{1,6}(?:,\d{3})*\.\d{2})", flat, re.I)
    if t:
        total = float(t.group(1).replace(",", ""))
    return out, total, len(text)


@router.post("/billing/month/{month}/file")
def billing_file(month: str, body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        raise HTTPException(400, "Bad month.")
    _whole_bill(p)
    raw = _b64(body.get("data"), 25 * 2**20)
    name = re.sub(r"[^\w.() -]", "_", str(body.get("name") or "bill.pdf"))[:200]
    if name.lower().endswith((".xlsx", ".xlsm")):
        return {"workbook": import_workbook(db, raw, p.username)}
    if not raw.startswith(b"%PDF"):
        raise HTTPException(400, "Upload the operator's PDF bill (or the billing workbook).")
    op = str(body.get("operator") or "")[:16]
    db.add(BillFile(month=month, operator=op, name=name, content=raw, by=p.username))
    bm = db.get(BillMonth, month) or BillMonth(month=month)
    db.add(bm)
    files = dict(bm.files or {})
    files[op or name] = {"name": name, "size": len(raw), "at": _now().isoformat(), "by": p.username}
    bm.files = files
    audit(db, p.username, "billing.file", month, {"name": name, "operator": op}, client_ip(req))
    db.commit()
    lines = db.scalars(select(BillLine).where(BillLine.active.is_(True))).all()
    if op:
        lines = [l for l in lines if l.operator == op]
    try:
        found, total, chars = _pdf_guess(raw, lines)
    except Exception as e:
        log.warning("pdf parse: %s", e)
        found, total, chars = {}, None, 0
    return {"ok": True, "found": found, "total": total, "readable": chars > 50}


@router.get("/billing/month/{month}/files")
def billing_files(month: str, p: authz.Principal = Depends(need_feature("feature:billing")), db: DB = Depends(get_db)):
    if divs.scope(p) is not None:
        return {"files": []}
    return {"files": [{"id": f.id, "name": f.name, "operator": f.operator, "size": len(f.content), "at": _iso(f.at), "by": f.by}
                      for f in db.scalars(select(BillFile).where(BillFile.month == month).order_by(BillFile.at.desc()))]}


@router.get("/billing/file/{fid}")
def billing_file_get(fid: int, p: authz.Principal = Depends(need_feature("feature:billing")), db: DB = Depends(get_db)):
    _whole_bill(p)
    f = db.get(BillFile, fid)
    if not f:
        raise HTTPException(404, "Not found")
    from .workflows import file_headers
    return Response(f.content, media_type="application/pdf", headers=file_headers(f.name, "application/pdf"))


def _mon(m):
    y, mm = m.split("-")
    return f"{calendar.month_name[int(mm)]} {y}"


def publish_month(db: DB, month: str, actor: str):
    bm = db.get(BillMonth, month) or BillMonth(month=month)
    db.add(bm)
    es = db.scalars(select(BillEntry).where(BillEntry.month == month)).all()
    lines = {l.id: l for l in db.scalars(select(BillLine))}
    sent = 0
    total = 0.0
    again = bm.status == "published"
    for e in es:
        ln = lines.get(e.line_id)
        if not ln or e.amount is None:
            continue
        total += e.amount
        if not ln.username:
            continue
        plan = round(ln.price * VAT, 2)
        extra = round(e.amount - plan, 2)
        body = (f"Line {ln.number} ({ln.operator} · {ln.plan or 'plan'}). Plan AED {plan:.2f} incl. VAT"
                + (f"; extra AED {extra:.2f}" + (f" — {e.usage}" if e.usage else "") if extra > 0.009 else "; no extra charges")
                + (f". Note: {e.remark}" if e.remark else "") + ".")
        notify(db, [ln.username], "bill", f"{'Updated: ' if again else ''}Your {_mon(month)} mobile bill: AED {e.amount:,.2f}", body,
               f"/billing?m={month}", {"month": month, "line": ln.number, "amount": e.amount, "plan": plan, "extra": extra})
        sent += 1
    bm.status, bm.published_at, bm.published_by = "published", _now(), actor
    audit(db, actor, "billing.publish", month, {"notified": sent, "total": round(total, 2)})
    db.commit()
    return {"ok": True, "notified": sent, "total": round(total, 2)}


@router.post("/billing/month/{month}/publish")
def billing_publish(month: str, p: authz.Principal = Depends(need_feature("feature:billing", "full")), db: DB = Depends(get_db)):
    _whole_bill(p)
    return publish_month(db, month, p.username)


@router.get("/billing/mine")
def billing_mine(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    lines = db.scalars(select(BillLine).where(BillLine.username == p.username.lower())).all()
    pub = {m.month for m in db.scalars(select(BillMonth).where(BillMonth.status == "published"))}
    ids = [l.id for l in lines]
    es = db.scalars(select(BillEntry).where(BillEntry.line_id.in_(ids))).all() if ids else []
    return {"lines": [_line(l, {}) for l in lines],
            "bills": sorted([{"month": e.month, "line_id": e.line_id, "amount": e.amount, "usage": e.usage, "remark": e.remark} for e in es if e.month in pub],
                            key=lambda x: x["month"])}


# ================================================================== asset confirmation
def _eng(route, user, method="GET", params=None, body=None):
    r = _engine.request(method, f"http://127.0.0.1:8201/assets/{route}", params=params, content=json.dumps(body).encode() if body is not None else None,
                        headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": user, "X-Nexus-IP": "127.0.0.1", "Content-Type": "application/json"})
    try:
        d = r.json()
    except ValueError:
        d = {"error": r.text[:200]}
    if r.status_code >= 400:
        raise HTTPException(r.status_code if r.status_code < 500 else 502, d.get("error") or "Snipe-IT error")
    return d


class Reach:
    """Which equipment and which people an asset reviewer (or someone listing their own kit) may see. The engine behind _eng is
    unscoped, so every read and write below goes through this. Divisions never see each other (22 Dec 2026).
    Admins: everything. IT site admins and owners: their Assets-console companies. Division HR and everyone else: their division."""
    def __init__(self, db, p):
        from . import assets as A
        self.A, self.me = A, p.username.lower()
        self.all = bool(p.superadmin or p.role == "admin")
        self.ids, self.people = set(), {self.me}
        if self.all:
            return
        it = p.role == "siteadmin"
        try:
            got = A.scope(p)[0]
            self.ids = set(got or ())
        except HTTPException as e:
            if e.status_code != 403:
                raise
            if not it:
                pre = A.DIV_PREFIX.get(p.division)
                self.ids = {c["id"] for c in A._companies() if pre and A._fold(c["name"]).startswith(pre)}
                if p.division == "company":
                    self.ids.add(A.HEAD_OFFICE)
        self.by_holder = not it
        if it:
            self.people |= {u["username"].lower() for u in A._people() if u["username"] and set(u["company_ids"]) & self.ids}
        elif p.division:
            self.people |= {u.lower() for u in db.scalars(select(User.username).where(User.division == p.division))}

    def person(self, username):
        return self.all or str(username or "").lower() in self.people

    def item(self, a):
        """a: a row of assets._rows('hardware')"""
        if self.all or a.get("company_id") in self.ids:
            return True
        holder = str(a.get("assigned_user") or "").lower()
        return bool(holder) and (holder == self.me or (self.by_holder and holder in self.people))

    def asset(self, aid):
        """403 unless this asset is within reach."""
        if self.all:
            return
        a = next((x for x in self.A._rows("hardware") if x["id"] == int(aid)), None)
        if not a or not self.item(a):
            raise HTTPException(403, "That item belongs to a company you don't manage.")

    def need_person(self, username):
        if not self.person(username):
            raise HTTPException(404, "Not found")

    def find(self, q, user, free_or_mine=False):
        """Like the engine's 'find', but only what is within reach (free_or_mine: before the 25-item cut)."""
        if self.all:
            return _eng("find", user, params={"q": q, **({"for_user": self.me} if free_or_mine else {})})
        n = q.strip().lower()
        rows = [a for a in self.A._rows("hardware") if self.item(a)
                and (not free_or_mine or not a.get("assigned_id") or str(a.get("assigned_user") or "").lower() == self.me)
                and n in " ".join(str(a.get(k) or "") for k in ("tag", "name", "serial", "model", "category", "manufacturer", "assigned", "assigned_user")).lower()]
        return {"assets": [{**a, "checkout_ok": bool(a.get("can_checkout")), "checkin_ok": bool(a.get("assigned_id"))} for a in rows[:25]]} if n else {"assets": []}


def _req_out(r: AssetRequest, full=True):
    d = {"id": r.id, "batch": r.batch, "username": r.username, "name": r.name, "message": r.message, "due": r.due, "created_at": _iso(r.created_at),
         "created_by": r.created_by, "status": r.status, "submitted_at": _iso(r.submitted_at), "reviewed_at": _iso(r.reviewed_at), "reviewed_by": r.reviewed_by,
         "count": len((r.expected or {}).get("items") or [])}
    if full:
        d.update(expected=r.expected, response=r.response, review=r.review)
    else:
        resp = r.response or {}
        d["missing"] = sum(1 for x in resp.get("items") or [] if x.get("have") == "no")
        d["different"] = sum(1 for x in resp.get("items") or [] if x.get("have") == "different")
        d["extra"] = len(resp.get("extra") or [])
    return d


@router.post("/asset-confirm/send")
def ac_send(body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:asset_confirm", "full")), db: DB = Depends(get_db)):
    names = {str(u).lower() for u in body.get("usernames") or []}
    for gname in body.get("groups") or []:
        g = db.scalar(select(Group).where(Group.name == gname))
        if g:
            names |= {u.username for u in db.scalars(select(User).where(User.groups.contains(g), User.enabled.is_(True)))}
    if body.get("everyone"):
        names |= {u.username for u in db.scalars(select(User).where(User.enabled.is_(True), User.in_ad.is_(True)))}
    names = {n for n in names if not authz.SERVICE_ACCOUNT.search(n)}
    reach = Reach(db, p)
    names = {n for n in names if reach.person(n)}          # only your own division / companies
    if not names:
        raise HTTPException(400, "Pick at least one person or group.")
    if len(names) > 400:
        raise HTTPException(400, "That's more than 400 people — send in smaller groups.")
    users = {u.username: u for u in db.scalars(select(User).where(User.username.in_(names)))}
    batch = time.strftime("%Y%m%d-") + secrets.token_hex(3)
    msg, due = str(body.get("message") or "")[:2000], str(body.get("due") or "")[:10]

    def hold(u):
        try:
            return u, _eng("holdings", p.username, params={"username": u})
        except HTTPException as e:
            return u, {"user_id": None, "items": [], "error": e.detail}
    with ThreadPoolExecutor(8) as ex:
        got = dict(ex.map(hold, sorted(names)))
    for u in sorted(names):
        db.query(AssetRequest).filter(AssetRequest.username == u, AssetRequest.status == "sent").update({"status": "cancelled"})
        h = got.get(u) or {}
        r = AssetRequest(batch=batch, username=u, name=(users[u].display_name if u in users else u), message=msg, due=due, created_by=p.username,
                         expected={"snipe_id": h.get("user_id"), "items": h.get("items") or [], "error": h.get("error")})
        db.add(r); db.flush()
        notify(db, [u], "assets", "Please confirm the IT equipment you have",
               (msg + "\n" if msg else "") + f"{len(r.expected['items'])} item(s) are listed under your name. Tick what you have and add anything missing." + (f" Please reply by {due}." if due else ""),
               f"/my-assets?r={r.id}", {"request": r.id})
    audit(db, p.username, "asset_confirm.send", batch, {"people": len(names)}, client_ip(req))
    db.commit()
    return {"ok": True, "batch": batch, "sent": len(names)}


@router.get("/asset-confirm")
def ac_list(p: authz.Principal = Depends(need_feature("feature:asset_confirm")), db: DB = Depends(get_db)):
    rows = db.scalars(select(AssetRequest).where(AssetRequest.status != "cancelled").order_by(AssetRequest.created_at.desc()).limit(1000)).all()
    reach = Reach(db, p)
    return {"requests": [_req_out(r, False) for r in rows if reach.person(r.username)], "can_edit": authz.can(p, "feature:asset_confirm", "full")}


@router.get("/asset-confirm/mine")
def ac_mine(p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    rows = db.scalars(select(AssetRequest).where(AssetRequest.username == p.username.lower(), AssetRequest.status != "cancelled")
                      .order_by(AssetRequest.created_at.desc()).limit(10)).all()
    return {"requests": [_req_out(r) for r in rows]}


@router.get("/asset-confirm/{rid}")
def ac_get(rid: int, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(AssetRequest, rid)
    if not r or (r.username != p.username.lower() and not authz.can(p, "feature:asset_confirm")):
        raise HTTPException(404, "Not found")
    if r.username != p.username.lower():
        Reach(db, p).need_person(r.username)
    return _req_out(r)


@router.post("/asset-confirm/{rid}/submit")
def ac_submit(rid: int, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(AssetRequest, rid)
    if not r or r.username != p.username.lower():
        raise HTTPException(404, "Not found")
    if r.status not in ("sent", "submitted"):
        raise HTTPException(409, "This form is already closed.")
    keep = lambda d, ks, n=300: {k: str(d.get(k) or "")[:n] for k in ks}
    # answers are matched to the items the server listed (by position); the person can't change which asset an answer is about
    sent = body.get("items") or []
    items = []
    for i, x in enumerate((r.expected or {}).get("items") or []):
        a = sent[i] if i < len(sent) and isinstance(sent[i], dict) else {}
        items.append({"kind": x.get("kind"), "id": x.get("id"), "name": x.get("name"), "tag": x.get("tag"), "serial": x.get("serial"),
                      "category": x.get("category"), "model": x.get("model"), "manufacturer": x.get("manufacturer"),
                      "have": a.get("have") if a.get("have") in ("yes", "no", "different") else "", "note": str(a.get("note") or "")[:300]})
    extra = [keep(x, ("type", "make_model", "serial", "tag", "note")) for x in (body.get("extra") or [])[:50] if isinstance(x, dict) and any(x.values())]
    if any(not x["have"] for x in items):
        raise HTTPException(400, "Answer every item first (yes / no / different).")
    r.response = {"items": items, "extra": extra, "comment": str(body.get("comment") or "")[:2000], "location": str(body.get("location") or "")[:200]}
    r.status, r.submitted_at = "submitted", _now()
    issues = sum(1 for x in items if x["have"] != "yes") + len(extra)
    notify(db, set(_admins(db)) | {r.created_by}, "review", f"{r.name} confirmed their IT equipment" + (f" — {issues} change(s) to review" if issues else " — all correct"),
           f"{len(items)} listed item(s), {sum(1 for x in items if x['have'] == 'yes')} confirmed, {sum(1 for x in items if x['have'] == 'no')} not with them, "
           f"{sum(1 for x in items if x['have'] == 'different')} different, {len(extra)} extra.",
           f"/asset-confirm?review={r.id}", {"request": r.id, "issues": issues, "popup": True})
    for n in db.scalars(select(Notice).where(Notice.username == r.username, Notice.kind == "assets", Notice.read_at.is_(None))):
        if (n.data or {}).get("request") == r.id:
            n.read_at = _now()
    audit(db, p.username, "asset_confirm.submit", str(rid), {"issues": issues}, client_ip(req))
    db.commit()
    return {"ok": True}


@router.post("/asset-confirm/{rid}/review")
def ac_review(rid: int, body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:asset_confirm", "full")), db: DB = Depends(get_db)):
    r = db.get(AssetRequest, rid)
    if not r:
        raise HTTPException(404, "Not found")
    reach = Reach(db, p); reach.need_person(r.username)
    results = []
    for op in (body.get("ops") or [])[:100]:
        kind = op.get("op")
        try:
            if kind in ("checkin", "checkout_user", "note_add", "update", "audit"):
                reach.asset(op["id"])
            if kind == "checkout_user" and not reach.person(op.get("username") or r.username):
                raise HTTPException(403, "That person isn't in your division.")
            if kind == "checkin":
                _eng("checkin", p.username, "POST", body={"id": int(op["id"]), "note": f"{r.name} says they don't have it (asset confirmation #{r.id})"})
            elif kind == "checkout_user":
                _eng("checkout_user", p.username, "POST", body={"id": int(op["id"]), "username": op.get("username") or r.username, "note": f"confirmed by {r.name} (asset confirmation #{r.id})"})
            elif kind == "note_add":
                _eng("note_add", p.username, "POST", body={"id": int(op["id"]), "note": str(op.get("note") or "")[:900]})
            elif kind == "update":
                _eng("update", p.username, "POST", body={k: v for k, v in op.items() if k in ("id", "serial", "name", "notes", "status_id", "location_id")})
            elif kind == "audit":
                _eng("audit", p.username, "POST", body={"id": int(op["id"]), "note": f"Confirmed by {r.name} (asset confirmation #{r.id})"})
            else:
                continue
            results.append({**op, "ok": True})
        except HTTPException as e:
            results.append({**op, "ok": False, "error": e.detail})
        except (KeyError, ValueError, TypeError):
            results.append({**op, "ok": False, "error": "Invalid operation payload"})
    if body.get("close", True):
        r.status, r.reviewed_at, r.reviewed_by = "reviewed", _now(), p.username
    r.review = {"ops": results, "note": str(body.get("note") or "")[:2000]}
    for n in db.scalars(select(Notice).where(Notice.kind == "review", Notice.read_at.is_(None))):
        if (n.data or {}).get("request") == r.id:
            n.read_at = _now()
    audit(db, p.username, "asset_confirm.review", str(rid), {"ops": len(results), "failed": sum(1 for x in results if not x["ok"])}, client_ip(req))
    db.commit()
    return {"ok": True, "results": results}


@router.post("/asset-confirm/{rid}/remind")
def ac_remind(rid: int, p: authz.Principal = Depends(need_feature("feature:asset_confirm", "full")), db: DB = Depends(get_db)):
    r = db.get(AssetRequest, rid)
    if not r or r.status != "sent":
        raise HTTPException(409, "Only open forms can be reminded.")
    Reach(db, p).need_person(r.username)
    notify(db, [r.username], "assets", "Reminder: please confirm the IT equipment you have", r.message or "", f"/my-assets?r={r.id}", {"request": r.id})
    db.commit()
    return {"ok": True}


@router.post("/asset-confirm/{rid}/cancel")
def ac_cancel(rid: int, p: authz.Principal = Depends(need_feature("feature:asset_confirm", "full")), db: DB = Depends(get_db)):
    r = db.get(AssetRequest, rid)
    if r:
        Reach(db, p).need_person(r.username)
        r.status = "cancelled"; db.commit()
    return {"ok": True}


@router.get("/asset-confirm-lookup")
def ac_lookup(q: str, p: authz.Principal = Depends(need_feature("feature:asset_confirm")), db: DB = Depends(get_db)):
    return Reach(db, p).find(q[:80], p.username)


_SUGGEST_KEYS = ("id", "tag", "name", "serial", "category", "model", "model_number", "manufacturer")


@router.get("/my-assets/suggest")
def my_asset_suggest(q: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    """Name/serial suggestions while someone lists their own equipment.

    Asset reviewers (feature:asset_confirm) see their own companies (see Reach). Everyone else only gets items that are free or already
    theirs, with nothing but the identifying fields — no other person's name, SIM number, cost or notes."""
    q = (q or "").strip()[:80]
    privileged = authz.can(p, "feature:asset_confirm")
    if len(q) < (2 if privileged else 3):
        return {"assets": []}
    me = p.username.lower()
    reach = Reach(db, p)
    assets = []
    try:
        assets = (reach.find(q, p.username, not privileged) or {}).get("assets") or []
    except HTTPException:
        assets = []
    if not privileged:
        mine = lambda a: str(a.get("assigned_user") or "").lower() == me
        sim = lambda a: bool(re.search(r"\bsim\b|mobile network", f"{a.get('category') or ''} {a.get('name') or ''}", re.I))
        assets = [{k: a.get(k) for k in _SUGGEST_KEYS} for a in assets
                  if mine(a) or (not a.get("assigned_id") and not sim(a))]
    ql = q.lower()
    seen_serials = {str(a.get("serial") or "").strip().lower() for a in assets if a.get("serial")}
    lines = select(BillLine).where(BillLine.active.is_(True))
    if not privileged:
        lines = lines.where(func.lower(BillLine.username) == me)
    for l in db.scalars(lines).all():
        num = str(l.number or "").strip()
        if not num or num.lower() in seen_serials:
            continue
        if not reach.person(l.username):
            continue
        hay = f"{num} {l.operator or ''} {l.plan or ''} {l.label or ''} {l.username or ''}".lower()
        if ql in hay:
            assets.append({"id": f"sim:{l.id}", "name": f"Company SIM ({l.operator} {l.plan})".strip(), "model": l.plan or "",
                           "manufacturer": l.operator or "", "serial": num, "tag": "", "category": "Mobile Network",
                           "assigned": (l.label or l.username or "") if privileged else ""})
            if len(assets) >= 25:
                break
    return {"assets": assets[:25]}


def _item_req_out(r: ProfileItemRequest) -> dict:
    return {"id": r.id, "username": r.username, "name": r.name, "submitted_by": r.submitted_by, "action": r.action,
            "category": r.category, "item_id": r.item_id, "payload": r.payload or {}, "status": r.status,
            "created_at": _iso(r.created_at), "reviewed_at": _iso(r.reviewed_at), "reviewed_by": r.reviewed_by, "review_note": r.review_note}


@router.get("/people/{username}/item-requests")
def person_item_requests(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    u = username.strip().lower()
    can_approve = authz.can(p, "feature:asset_confirm", "full")
    if u != p.username.lower() and not authz.can(p, "feature:asset_confirm"):
        return {"requests": [], "can_approve": False}
    if u != p.username.lower() and not Reach(db, p).person(u):
        return {"requests": [], "can_approve": False}
    rows = db.scalars(select(ProfileItemRequest).where(ProfileItemRequest.username == u).order_by(ProfileItemRequest.id.desc()).limit(100)).all()
    return {"requests": [_item_req_out(r) for r in rows], "can_approve": can_approve}


@router.post("/people/{username}/item-requests")
def person_item_request_add(username: str, body: dict, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    u = username.strip().lower()
    if u != p.username.lower() and not authz.can(p, "feature:asset_confirm", "full"):
        raise HTTPException(403, "You can only add or modify items on your own profile.")
    reach = Reach(db, p)
    if not reach.person(u):
        raise HTTPException(403, "That person isn't in your division.")
    action = body.get("action") if body.get("action") in ("add", "modify", "remove") else "add"
    category = body.get("category") if body.get("category") in ("equipment", "sim", "software", "phone", "tablet", "other") else "equipment"
    clean = lambda k, n=250: str(body.get(k) or "").strip()[:n]
    payload = {k: clean(k, 400 if k == "note" else 200) for k in ("title", "make_model", "serial", "tag", "number", "license", "note", "original") if clean(k)}
    if body.get("snipe_id"):
        try:
            sid = int(body["snipe_id"])
        except (TypeError, ValueError):
            sid = 0
        if sid > 0:
            reach.asset(sid)
            # What the reviewer sees must be the real Snipe-IT record, not the submitter's wording.
            try:
                a = _eng("asset_brief", p.username, params={"id": sid})
            except HTTPException as e:
                raise HTTPException(404 if e.status_code == 404 else 502,
                                    "Couldn't check that item in Snipe-IT right now. Try again, or describe it without picking it from the list.")
            if a:
                holder = str(a.get("assigned_user") or "").lower()
                if a.get("assigned_id") and holder != u and not authz.can(p, "feature:asset_confirm", "full"):
                    raise HTTPException(409, "That Snipe-IT item is recorded with someone else. Describe it without picking it from the list and IT will check.")
                payload["snipe_id"] = sid
                payload["snipe"] = {k: a.get(k) for k in ("tag", "name", "serial", "model", "category", "assigned")}
    if not any(payload.get(k) for k in ("title", "make_model", "serial", "tag", "number", "license")):
        raise HTTPException(400, "Enter at least a name, model, serial, tag, SIM number, or license.")
    pending = db.scalar(select(func.count()).select_from(ProfileItemRequest).where(
        ProfileItemRequest.submitted_by == p.username, ProfileItemRequest.status == "pending"))
    if pending >= 20 and not authz.can(p, "feature:asset_confirm", "full"):
        raise HTTPException(429, "You already have 20 requests waiting for IT. Please wait until some are reviewed.")
    usr = db.scalar(select(User).where(func.lower(User.username) == u))      # was db.get(User, u): the key is the numeric id -> 500
    if not usr:
        raise HTTPException(404, "No such person.")
    display_name = usr.display_name or u
    r = ProfileItemRequest(username=u, name=display_name, submitted_by=p.username, action=action, category=category,
                           item_id=clean("item_id", 120), payload=payload, status="pending")
    db.add(r); db.flush()
    label = payload.get("title") or payload.get("make_model") or payload.get("number") or payload.get("tag") or category
    notify(db, _admins(db), "review", f"{display_name}: {action} {category} ({label})",
           f"Submitted by {p.username}. Review and approve or decline on {display_name}'s profile or in Asset Confirmation.",
           f"/people/{u}?tab=requests", {"item_request": r.id, "popup": True})
    audit(db, p.username, f"profile_item.{action}", f"{u}:{category}:{label}", {"id": r.id}, client_ip(req))
    db.commit()
    return {"ok": True, "request": _item_req_out(r)}


@router.get("/item-requests")
def all_item_requests(status: str = "", p: authz.Principal = Depends(need_feature("feature:asset_confirm")), db: DB = Depends(get_db)):
    q = select(ProfileItemRequest).order_by(ProfileItemRequest.id.desc()).limit(200)
    if status in ("pending", "approved", "rejected"):
        q = q.where(ProfileItemRequest.status == status)
    reach = Reach(db, p)
    return {"requests": [_item_req_out(r) for r in db.scalars(q).all() if reach.person(r.username)], "can_approve": authz.can(p, "feature:asset_confirm", "full")}


@router.post("/item-requests/{rid}/decide")
def decide_item_request(rid: int, body: dict, req: Request, p: authz.Principal = Depends(need_feature("feature:asset_confirm", "full")), db: DB = Depends(get_db)):
    dec = body.get("decision")
    if dec not in ("approved", "rejected"):
        raise HTTPException(400, "Decision must be approved or rejected.")
    # Lock the row so two reviewers (or a double click) can't decide — and check out in Snipe-IT — twice.
    r = db.scalar(select(ProfileItemRequest).where(ProfileItemRequest.id == rid).with_for_update())
    if not r:
        raise HTTPException(404, "Request not found.")
    if r.status != "pending":
        raise HTTPException(409, f"Already {r.status} by {r.reviewed_by or 'someone else'}.")
    reach = Reach(db, p)
    if not reach.person(r.username):
        raise HTTPException(404, "Request not found.")
    if dec == "approved" and body.get("checkout_snipe") and (r.payload or {}).get("snipe_id"):
        reach.asset(r.payload["snipe_id"])
    note = str(body.get("note") or "")[:500]
    snipe_res = None
    if dec == "approved" and body.get("checkout_snipe") and (r.payload or {}).get("snipe_id"):
        try:
            _eng("checkout_user", p.username, "POST", body={"id": int(r.payload["snipe_id"]), "username": r.username, "note": f"Approved profile request #{r.id} by {p.username}", "only_if_free": True})
            snipe_res = "checked_out"
        except HTTPException as e:
            db.rollback()
            raise HTTPException(409 if e.status_code in (404, 409) else e.status_code,
                                f"Not approved — Snipe-IT refused the assignment: {e.detail} Use Approve (without assigning) or fix it in Assets.")
    r.status, r.reviewed_at, r.reviewed_by, r.review_note = dec, _now(), p.username, note
    for n in db.scalars(select(Notice).where(Notice.kind == "review", Notice.read_at.is_(None))):
        if (n.data or {}).get("item_request") == r.id:
            n.read_at = _now()
    label = (r.payload or {}).get("title") or (r.payload or {}).get("make_model") or (r.payload or {}).get("number") or r.category
    notify(db, [r.username], "assets", f"Your {r.category} {r.action} was {dec}: {label}", note or "", f"/people/{r.username}", {"item_request": r.id})
    audit(db, p.username, f"profile_item.{dec}", f"{r.username}:{r.id}", {"note": note, "snipe": snipe_res}, client_ip(req))
    db.commit()
    return {"ok": True, "request": _item_req_out(r), "snipe": snipe_res}


# ================================================================== monthly reminder
def loop():
    """Once a day: on the 3rd onwards, remind the superadmins to enter last month's bills if they aren't published yet."""
    time.sleep(60)
    while True:
        try:
            today = datetime.now()
            if today.day >= 3:
                y, m = (today.year, today.month - 1) if today.month > 1 else (today.year - 1, 12)
                prev = f"{y}-{m:02d}"
                with session_scope() as db:
                    key = f"bill_remind:{prev}"
                    if not db.get(Setting, key):
                        bm = db.get(BillMonth, prev)
                        if not bm or bm.status != "published":
                            notify(db, config.SUPERADMINS, "info", f"Enter the {_mon(prev)} mobile bills",
                                   "Add the amounts (or upload the e& / du PDF) and publish — everyone with a SIM then gets their bill.", f"/billing?m={prev}&edit=1")
                        db.add(Setting(key=key, value={"at": time.time()}))
        except Exception:
            log.exception("billing reminder")
        time.sleep(6 * 3600)
