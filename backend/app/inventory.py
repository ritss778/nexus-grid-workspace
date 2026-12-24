"""Stores & inventory — catalogue, stock per store, movements ledger, stock counts, reorder, and the link to requests.

* Stores (warehouses) belong to a site; each has keepers who may move stock there. `feature:stores_admin` (and the
  superadmins) manage the catalogue, the stores, costs and every store.
* Every change of stock is a movement (receive / issue / return / transfer / adjust / count): the ledger is the truth and
  StockLevel.qty is kept in step with it.
* Requests & approvals: the "Stores / material issue", "PPE request" and "Purchase requisition" forms get an optional
  "items from the catalogue" list (field type stock_lines). When the stores step is marked Issued / Received, hooks
  `stock_issue` / `stock_receive` post the movements (refusing if the store is short) and link them to the request ref.
* Low stock: when a level drops to its reorder point the keepers and stores admins are told once (until it recovers);
  "Reorder" turns the low list into a purchase requisition in one step.
"""
import csv, io, logging
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, event, func, or_, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column, with_loader_criteria

from . import authz, teams, workflows as wf
from .auth import audit, client_ip, current
from .db import Base, SessionLocal, get_db
from .models import User, now

log = logging.getLogger("nexus.stock")
router = APIRouter(prefix="/api/stock")
KINDS = {"receive": "Received", "issue": "Issued", "return": "Returned", "transfer_out": "Transfer out", "transfer_in": "Transfer in", "adjust": "Adjustment", "count": "Stock count"}
CATEGORIES = ["Raw material", "Spare parts", "Consumables", "PPE", "Tools", "Packaging", "Chemicals", "Office", "IT", "Cleaning", "Fuel & oil", "Other"]
UNITS = ["pcs", "pair", "box", "set", "kg", "g", "t", "l", "ml", "m", "m²", "roll", "bag", "drum", "pack"]


class Store(Base):
    __tablename__ = "stock_stores"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True)
    name: Mapped[str] = mapped_column(String(128))
    division: Mapped[str] = mapped_column(String(24), default="")      # division key; see StockScope
    site: Mapped[str] = mapped_column(String(64), default="")          # matches the request forms' "Site" values
    keepers: Mapped[list] = mapped_column(JSON, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str] = mapped_column(Text, default="")


class StockItem(Base):
    __tablename__ = "stock_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    sku: Mapped[str] = mapped_column(String(48), unique=True)
    division: Mapped[str] = mapped_column(String(24), default="")
    name: Mapped[str] = mapped_column(String(256), index=True)
    category: Mapped[str] = mapped_column(String(32), default="Other")
    unit: Mapped[str] = mapped_column(String(16), default="pcs")
    barcode: Mapped[str] = mapped_column(String(64), default="", index=True)
    min_qty: Mapped[float] = mapped_column(Float, default=0)          # reorder point (per store)
    reorder_qty: Mapped[float] = mapped_column(Float, default=0)
    unit_cost: Mapped[float] = mapped_column(Float, default=0)        # moving average, set on receipts
    currency: Mapped[str] = mapped_column(String(3), default="AED")
    supplier: Mapped[str] = mapped_column(String(200), default="")
    critical: Mapped[bool] = mapped_column(Boolean, default=False)    # production stops without it
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class StockLevel(Base):
    __tablename__ = "stock_levels"
    __table_args__ = (UniqueConstraint("store_id", "item_id", name="uq_stock_level"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(ForeignKey("stock_stores.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("stock_items.id", ondelete="CASCADE"), index=True)
    qty: Mapped[float] = mapped_column(Float, default=0)
    bin: Mapped[str] = mapped_column(String(32), default="")
    min_qty: Mapped[float | None] = mapped_column(Float, nullable=True)   # per-store override
    alerted: Mapped[bool] = mapped_column(Boolean, default=False)
    last_move: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StockMove(Base):
    __tablename__ = "stock_moves"
    __table_args__ = (Index("ix_stock_move_item_at", "item_id", "at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    kind: Mapped[str] = mapped_column(String(16))
    store_id: Mapped[int] = mapped_column(Integer, index=True)
    item_id: Mapped[int] = mapped_column(Integer, index=True)
    qty: Mapped[float] = mapped_column(Float)                          # signed: + in, - out
    balance: Mapped[float] = mapped_column(Float, default=0)
    unit_cost: Mapped[float] = mapped_column(Float, default=0)
    ref: Mapped[str] = mapped_column(String(64), default="", index=True)
    person: Mapped[str] = mapped_column(String(128), default="")       # issued to / returned by
    note: Mapped[str] = mapped_column(Text, default="")
    by: Mapped[str] = mapped_column(String(128), default="")


class StockCount(Base):
    __tablename__ = "stock_counts"
    id: Mapped[int] = mapped_column(primary_key=True)
    store_id: Mapped[int] = mapped_column(Integer, index=True)
    status: Mapped[str] = mapped_column(String(12), default="open")    # open | closed | cancelled
    scope: Mapped[str] = mapped_column(String(64), default="")         # category or "" = everything
    lines: Mapped[dict] = mapped_column(JSON, default=dict)            # {item_id: counted}
    expected: Mapped[dict] = mapped_column(JSON, default=dict)         # {item_id: system qty when the count started}
    created_by: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    closed_by: Mapped[str] = mapped_column(String(128), default="")
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ================================================================== divisions (22 Dec 2026, owner: stores are split by division)
DIVISIONS = teams.LiveMap(lambda: {"company": "Head office", **{str(d["key"]).lower(): d.get("label") or d["key"] for d in teams.divisions()}})


def divisions_of(p) -> set | None:
    """Divisions whose stores this person may see; None = all (dashboard admins)."""
    if p.superadmin or p.role == "admin" or not teams.divisions():        # no divisions set up: one organisation, nothing to split
        return None
    out = {d for g, d in authz.ad_delegates().items() if g in p.groups}
    if p.role == "siteadmin" and teams.in_it(p.groups):
        out.add("company")                                     # office IT: head office plus what is delegated to them
    elif p.division:
        out.add(p.division)
    return out & set(DIVISIONS)


@event.listens_for(DB, "do_orm_execute")
def _split_by_division(st):
    """Every stock query on a scoped session sees only the person's divisions, so no single query can forget it."""
    divs = st.session.info.get("stock_divs", None)
    if divs is None or not st.is_select or st.is_column_load or st.execution_options.get("stock_all"):
        return
    ok = sorted(divs) or ["-"]
    mine = select(Store.__table__.c.id).where(Store.__table__.c.division.in_(ok)).scalar_subquery()
    st.statement = st.statement.options(
        with_loader_criteria(Store, Store.division.in_(ok)), with_loader_criteria(StockItem, StockItem.division.in_(ok)),
        with_loader_criteria(StockLevel, StockLevel.store_id.in_(mine)), with_loader_criteria(StockMove, StockMove.store_id.in_(mine)),
        with_loader_criteria(StockCount, StockCount.store_id.in_(mine)))


def _scope(p=Depends(current), db: DB = Depends(get_db)):
    db.info["stock_divs"] = divisions_of(p)


router.dependencies.append(Depends(_scope))


def _scope_actor(db, username):
    u = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
    db.info["stock_divs"] = divisions_of(authz.principal(db, u)) if u else set()


def _division_for(p, wanted):
    """The division a new store or item belongs to: one of the person's own."""
    divs = divisions_of(p)
    d = (wanted or "").strip().lower()
    if not d and divs is not None and len(divs) == 1:
        d = next(iter(divs))
    if d not in DIVISIONS:
        raise HTTPException(400, "Choose the division this belongs to.")
    if divs is not None and d not in divs:
        raise HTTPException(403, "You can only use your own division.")
    return d


# ================================================================== who may do what
def is_admin(p):
    return p.superadmin or authz.can(p, "feature:stores_admin", "full")


def keeper_of(db, p) -> set[int]:
    if is_admin(p):
        return {s.id for s in db.scalars(select(Store))}
    me = p.username.lower()
    return {s.id for s in db.scalars(select(Store).where(Store.active.is_(True))) if me in [k.lower() for k in s.keepers or []]}


def _need_keeper(db, p, store_id):
    if store_id not in keeper_of(db, p):
        raise HTTPException(403, "Only this store's keepers (or stores admins) can move its stock.")


def _need_keeper_name(db, username, st):
    """Stock leaves or enters a store only by that store's keepers or a stores admin, whoever else the approval step allows."""
    u = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
    if not u or st.id not in keeper_of(db, authz.principal(db, u)):
        raise HTTPException(403, f"Only the keepers of {st.name} (or a stores admin) can issue or receive its stock.")


def _store_for_site(db, site: str, store_id=None):
    if store_id:
        s = db.get(Store, int(store_id))
        if s:
            return s
    stores = list(db.scalars(select(Store).where(Store.active.is_(True)).order_by(Store.id)))
    return next((s for s in stores if s.site and s.site == site), None) or (stores[0] if len(stores) == 1 else None)


# ================================================================== the one place stock changes
def _level(db, store_id, item_id) -> StockLevel:
    lv = db.scalar(select(StockLevel).where(StockLevel.store_id == store_id, StockLevel.item_id == item_id).with_for_update())
    if not lv:
        lv = StockLevel(store_id=store_id, item_id=item_id, qty=0)
        db.add(lv)
        db.flush()
    return lv


def move(db, kind, store_id, item_id, qty, by, ref="", person="", note="", unit_cost=None, allow_negative=False):
    """Post one movement (qty signed). Raises 409 when an issue would take the store below zero."""
    it = db.get(StockItem, item_id)
    st = db.get(Store, store_id)
    if not it or not st:
        raise HTTPException(404, "Unknown item or store.")
    if it.division != st.division:
        raise HTTPException(400, f"{it.name} belongs to another division than {st.name}.")
    lv = _level(db, store_id, item_id)
    if lv.qty + qty < -1e-9 and not allow_negative:
        raise HTTPException(409, f"Not enough {it.name} in {st.name}: {lv.qty:g} {it.unit} available, {-qty:g} needed.")
    if qty > 0 and kind == "receive" and unit_cost:
        tot = sum(x.qty for x in db.scalars(select(StockLevel).where(StockLevel.item_id == item_id))) or 0
        it.unit_cost = round(((max(tot, 0) * (it.unit_cost or 0)) + qty * unit_cost) / (max(tot, 0) + qty), 4) if (max(tot, 0) + qty) else unit_cost
    lv.qty = round(lv.qty + qty, 4)
    lv.last_move = now()
    db.add(StockMove(kind=kind, store_id=store_id, item_id=item_id, qty=qty, balance=lv.qty, unit_cost=unit_cost if unit_cost is not None else (it.unit_cost or 0),
                     ref=ref[:64], person=(person or "")[:128], note=(note or "")[:2000], by=by))
    _check_low(db, st, it, lv)
    return lv


def _reorder_point(it, lv):
    return lv.min_qty if lv.min_qty is not None else it.min_qty


def _check_low(db, st, it, lv):
    rp = _reorder_point(it, lv)
    if rp and lv.qty <= rp and not lv.alerted:
        lv.alerted = True
        from .personal import notify
        notify(db, list({*(k.lower() for k in st.keepers or []), *_admins(db, st.division)}), "stock",
               f"{'⚠ Critical item' if it.critical else 'Low stock'}: {it.name} in {st.name}",
               f"{lv.qty:g} {it.unit} left (reorder point {rp:g}). Open Stores → Reorder to raise a purchase request.", "/stores?tab=reorder")
    elif rp and lv.qty > rp and lv.alerted:
        lv.alerted = False


def _admins(db, division=None):
    out = []
    for u in db.scalars(select(User).where(User.enabled.is_(True))):
        try:
            p = authz.principal(db, u)
        except Exception:
            continue
        divs = divisions_of(p)
        if not p.superadmin and authz.can(p, "feature:stores_admin", "full") and (division is None or divs is None or division in divs):
            out.append(u.username.lower())
    return out


# ================================================================== views
def _item(it: StockItem, levels: list, stores: dict, cost: bool):
    tot = sum(l.qty for l in levels)
    out = {"id": it.id, "sku": it.sku, "division": it.division, "name": it.name, "category": it.category, "unit": it.unit, "barcode": it.barcode, "min_qty": it.min_qty,
           "reorder_qty": it.reorder_qty, "critical": it.critical, "archived": it.archived, "supplier": it.supplier, "notes": it.notes, "total": round(tot, 4),
           "low": any(_reorder_point(it, l) and l.qty <= _reorder_point(it, l) for l in levels) or (it.min_qty > 0 and not levels),
           "levels": [{"store_id": l.store_id, "store": stores[l.store_id].name if l.store_id in stores else "?", "qty": l.qty, "bin": l.bin,
                       "min_qty": _reorder_point(it, l), "low": bool(_reorder_point(it, l) and l.qty <= _reorder_point(it, l))} for l in levels]}
    if cost:
        out.update(unit_cost=it.unit_cost, currency=it.currency, value=round(tot * (it.unit_cost or 0), 2))
    return out


def _store_out(s: Store, db, mine):
    return {"id": s.id, "code": s.code, "name": s.name, "division": s.division, "site": s.site, "keepers": s.keepers or [], "active": s.active, "notes": s.notes, "mine": s.id in mine}


@router.get("/meta")
def meta(p=Depends(current), db: DB = Depends(get_db)):
    mine = keeper_of(db, p)
    return {"stores": [_store_out(s, db, mine) for s in db.scalars(select(Store).order_by(Store.code))], "categories": CATEGORIES, "units": UNITS, "kinds": KINDS,
            "divisions": [{"key": k, "name": v} for k, v in DIVISIONS.items() if (divisions_of(p) is None or k in divisions_of(p))],
            "admin": is_admin(p), "keeper": bool(mine), "sites": list(dict.fromkeys(__import__("app.wf_seed", fromlist=["SITES"]).SITES))}


@router.get("/items")
def items(q: str = "", store: int | None = None, category: str = "", low: bool = False, archived: bool = False, p=Depends(current), db: DB = Depends(get_db)):
    cost = is_admin(p) or bool(keeper_of(db, p))
    stmt = select(StockItem).where(StockItem.archived.is_(archived))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(StockItem.name.ilike(like), StockItem.sku.ilike(like), StockItem.barcode == q.strip(), StockItem.supplier.ilike(like)))
    if category:
        stmt = stmt.where(StockItem.category == category)
    its = list(db.scalars(stmt.order_by(StockItem.name).limit(2000)))
    levels = {}
    for l in db.scalars(select(StockLevel).where(StockLevel.item_id.in_([i.id for i in its] or [0]))):
        if store is None or l.store_id == store:
            levels.setdefault(l.item_id, []).append(l)
    stores = {s.id: s for s in db.scalars(select(Store))}
    out = [_item(i, levels.get(i.id, []), stores, cost) for i in its]
    if low:
        out = [x for x in out if x["low"]]
    return {"items": out, "cost": cost}


@router.get("/catalog")
def catalog(q: str = "", site: str = "", p=Depends(current), db: DB = Depends(get_db)):
    """For the request forms: what can be asked for, and how many are in the store of that site (no costs)."""
    st = _store_for_site(db, site) if site else None
    stmt = select(StockItem).where(StockItem.archived.is_(False))
    if q:
        stmt = stmt.where(or_(StockItem.name.ilike(f"%{q}%"), StockItem.sku.ilike(f"%{q}%"), StockItem.barcode == q))
    its = list(db.scalars(stmt.order_by(StockItem.name).limit(300)))
    lv = {(l.store_id, l.item_id): l.qty for l in db.scalars(select(StockLevel))}
    return {"store": {"id": st.id, "name": st.name} if st else None,
            "items": [{"id": i.id, "sku": i.sku, "name": i.name, "unit": i.unit, "category": i.category,
                       "available": lv.get((st.id, i.id), 0) if st else sum(v for (s, k), v in lv.items() if k == i.id)} for i in its]}


@router.get("/lookup")
def lookup(code: str, p=Depends(current), db: DB = Depends(get_db)):
    c = code.strip()
    it = db.scalar(select(StockItem).where(or_(StockItem.barcode == c, func.lower(StockItem.sku) == c.lower())))
    if not it:
        raise HTTPException(404, f"No item with code {c}.")
    return item_detail(it.id, p, db)


@router.get("/items/{iid}")
def item_detail(iid: int, p=Depends(current), db: DB = Depends(get_db)):
    it = db.get(StockItem, iid)
    if not it:
        raise HTTPException(404)
    cost = is_admin(p) or bool(keeper_of(db, p))
    stores = {s.id: s for s in db.scalars(select(Store))}
    lv = list(db.scalars(select(StockLevel).where(StockLevel.item_id == iid)))
    mv = db.scalars(select(StockMove).where(StockMove.item_id == iid).order_by(StockMove.at.desc(), StockMove.id.desc()).limit(100)).all()
    used = db.scalar(select(func.sum(StockMove.qty)).where(StockMove.item_id == iid, StockMove.kind == "issue", StockMove.at >= now() - timedelta(days=90))) or 0
    return {**_item(it, lv, stores, cost), "moves": [_move_out(m, stores, {iid: it}, cost) for m in mv],
            "used_90d": round(-used, 2), "per_month": round(-used / 3, 2), "cover_days": round(sum(l.qty for l in lv) / (-used / 90), 0) if used else None}


def _move_out(m: StockMove, stores, items, cost):
    it = items.get(m.item_id)
    out = {"id": m.id, "at": m.at.isoformat(), "kind": m.kind, "kind_label": KINDS.get(m.kind, m.kind), "store_id": m.store_id, "store": stores[m.store_id].name if m.store_id in stores else "?",
           "item_id": m.item_id, "item": it.name if it else "?", "sku": it.sku if it else "", "unit": it.unit if it else "", "qty": m.qty, "balance": m.balance,
           "ref": m.ref, "person": m.person, "note": m.note, "by": m.by}
    if cost:
        out["unit_cost"] = m.unit_cost
    return out


@router.get("/moves")
def moves(store: int | None = None, item: int | None = None, kind: str = "", ref: str = "", days: int = Query(30, ge=1, le=730), p=Depends(current), db: DB = Depends(get_db)):
    mine = keeper_of(db, p)
    if not mine and not is_admin(p):
        raise HTTPException(403, "Stores keepers and admins only.")
    stmt = select(StockMove).where(StockMove.at >= now() - timedelta(days=days), StockMove.store_id.in_(mine))
    if store:
        stmt = stmt.where(StockMove.store_id == store)
    if item:
        stmt = stmt.where(StockMove.item_id == item)
    if kind:
        stmt = stmt.where(StockMove.kind == kind)
    if ref:
        stmt = stmt.where(StockMove.ref.ilike(f"%{ref}%"))
    mv = list(db.scalars(stmt.order_by(StockMove.at.desc(), StockMove.id.desc()).limit(3000)))
    stores = {s.id: s for s in db.scalars(select(Store))}
    its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.id.in_({m.item_id for m in mv} or {0})))}
    return {"moves": [_move_out(m, stores, its, True) for m in mv]}


@router.get("/export.csv")
def export(req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not keeper_of(db, p) and not is_admin(p):
        raise HTTPException(403)
    stores = {s.id: s for s in db.scalars(select(Store).order_by(Store.code))}
    lv = {}
    for l in db.scalars(select(StockLevel)):
        lv.setdefault(l.item_id, {})[l.store_id] = l
    buf = io.StringIO(); w = wf.SafeCsv(buf)
    w.writerow(["division", "sku", "name", "category", "unit", "barcode", "min_qty", "reorder_qty", "unit_cost", "currency", "supplier", "critical", *[f"qty_{s.code}" for s in stores.values()], "total", "value"])
    for it in db.scalars(select(StockItem).where(StockItem.archived.is_(False)).order_by(StockItem.sku)):
        q = [lv.get(it.id, {}).get(s, None) for s in stores]
        tot = sum(x.qty for x in q if x)
        w.writerow([it.division, it.sku, it.name, it.category, it.unit, it.barcode, it.min_qty, it.reorder_qty, it.unit_cost, it.currency, it.supplier, "yes" if it.critical else "",
                    *[(x.qty if x else 0) for x in q], tot, round(tot * (it.unit_cost or 0), 2)])
    audit(db, p.username, "stock.export", "csv", {}, client_ip(req)); db.commit()
    return Response(buf.getvalue().encode("utf-8-sig"), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="stock_{date.today()}.csv"'})


# ================================================================== catalogue & stores (admin)
class StoreIn(BaseModel):
    id: int | None = None
    code: str = Field(min_length=1, max_length=16)
    name: str = Field(min_length=1, max_length=128)
    division: str = Field("", max_length=24)
    site: str = Field("", max_length=64)
    keepers: list[str] = []
    active: bool = True
    notes: str = Field("", max_length=2000)


@router.put("/stores")
def put_store(b: StoreIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_admin(p):
        raise HTTPException(403, "Stores admins only.")
    code = b.code.strip().upper()
    div = _division_for(p, b.division)
    clash = db.scalar(select(Store).where(Store.code == code).execution_options(stock_all=True))
    if clash and clash.id != b.id:
        raise HTTPException(409, f"Store code {code} is taken.")
    keepers = sorted({k.strip().lower() for k in b.keepers if k.strip()})
    known = {u.lower() for (u,) in db.execute(select(User.username).where(func.lower(User.username).in_(keepers)))}
    if set(keepers) - known:
        raise HTTPException(400, "Unknown accounts: " + ", ".join(sorted(set(keepers) - known)))
    from . import divs as _divs
    _divs.check_people(db, p, keepers)
    s = db.get(Store, b.id) if b.id else Store()
    if b.id and not s:
        raise HTTPException(404)
    if s.id and s.division and s.division != div and db.scalar(select(StockLevel.id).where(StockLevel.store_id == s.id).limit(1)):
        raise HTTPException(409, "This store already holds stock, so its division can't change. Make a new store instead.")
    s.division = div
    s.code, s.name, s.site, s.keepers, s.active, s.notes = code, b.name.strip(), b.site.strip(), keepers, b.active, b.notes
    db.add(s)
    db.flush()
    _sync_keepers(db)
    audit(db, p.username, "stock.store", code, {"keepers": keepers}, client_ip(req))
    db.commit()
    return {"id": s.id}


class ItemIn(BaseModel):
    id: int | None = None
    sku: str = Field("", max_length=48)
    division: str = Field("", max_length=24)
    name: str = Field(min_length=1, max_length=256)
    category: str = "Other"
    unit: str = Field("pcs", max_length=16)
    barcode: str = Field("", max_length=64)
    min_qty: float = Field(0, ge=0)
    reorder_qty: float = Field(0, ge=0)
    unit_cost: float = Field(0, ge=0)
    currency: str = Field("AED", pattern=r"^[A-Z]{3}$")
    supplier: str = Field("", max_length=200)
    critical: bool = False
    archived: bool = False
    notes: str = Field("", max_length=4000)


def _save_item(db, b: ItemIn, p):
    it = db.get(StockItem, b.id) if b.id else None
    if b.id and not it:
        raise HTTPException(404)
    if not it and b.sku.strip():
        it = db.scalar(select(StockItem).where(func.lower(StockItem.sku) == b.sku.strip().lower()))
    it = it or StockItem()
    sku = b.sku.strip().upper()
    if not sku:
        db.flush()
        n = (db.scalar(select(func.max(StockItem.id)).execution_options(stock_all=True)) or 0) + 1
        sku = f"{(b.category or 'ITM')[:3].upper()}-{n:05d}"
    div = _division_for(p, b.division or it.division)
    if it.id and it.division and it.division != div and db.scalar(select(StockLevel.id).where(StockLevel.item_id == it.id).limit(1)):
        raise HTTPException(409, "This item already has stock, so its division can't change.")
    it.division = div
    with db.no_autoflush:
        taken = db.scalar(select(StockItem.id).where(func.lower(StockItem.sku) == sku.lower()).execution_options(stock_all=True))
    if taken and taken != it.id:
        raise HTTPException(409, f"SKU {sku} is already used.")
    if b.barcode.strip():
        bc = db.scalar(select(StockItem).where(StockItem.barcode == b.barcode.strip()))
        if bc and bc.id != it.id:
            raise HTTPException(409, f"Barcode {b.barcode} is already on {bc.name}.")
    for k in ("name", "category", "unit", "barcode", "min_qty", "reorder_qty", "unit_cost", "currency", "supplier", "critical", "archived", "notes"):
        v = getattr(b, k)
        setattr(it, k, v.strip() if isinstance(v, str) else v)
    it.sku = sku
    db.add(it)
    db.flush()
    return it


@router.put("/items")
def put_item(b: ItemIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_admin(p):
        raise HTTPException(403, "Stores admins only.")
    it = _save_item(db, b, p)
    audit(db, p.username, "stock.item", it.sku, {}, client_ip(req))
    db.commit()
    return {"id": it.id, "sku": it.sku}


@router.post("/items/import")
def import_items(body: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """CSV: division,sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical — plus optional
    opening stock columns qty_<STORECODE> (posted as 'Opening balance' adjustments, only for items that have no stock there yet)."""
    if not is_admin(p):
        raise HTTPException(403, "Stores admins only.")
    text = str(body.get("csv") or "")
    if len(text) > 4 * 2**20:
        raise HTTPException(413)
    stores = {s.code.upper(): s for s in db.scalars(select(Store))}
    ok, errors = 0, []
    for i, row in enumerate(csv.DictReader(io.StringIO(text.lstrip("﻿"))), start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items() if k}
        if not row.get("name"):
            continue
        try:
            num = lambda k: float(row[k].replace(",", "")) if row.get(k) else 0.0
            sp = db.begin_nested()
            it = _save_item(db, ItemIn(sku=row.get("sku", ""), name=row["name"], category=row.get("category") or "Other", unit=row.get("unit") or "pcs",
                                       barcode=row.get("barcode", ""), min_qty=num("min_qty"), reorder_qty=num("reorder_qty"), unit_cost=num("unit_cost"),
                                       currency=(row.get("currency") or "AED").upper(), supplier=row.get("supplier", ""), critical=row.get("critical", "").lower() in ("1", "yes", "true", "y"),
                                       division=row.get("division") or str(body.get("division") or "")), p)
            for k, v in row.items():
                if k.startswith("qty_") and v:
                    s = stores.get(k[4:].upper())
                    if not s:
                        raise ValueError(f"no store with code {k[4:].upper()}")
                    have = db.scalar(select(StockLevel).where(StockLevel.store_id == s.id, StockLevel.item_id == it.id))
                    if not have or not have.qty:
                        q = float(v.replace(",", ""))
                        if q:
                            move(db, "adjust", s.id, it.id, q, p.username, ref="OPENING", note="Opening balance (import)")
            sp.commit()
            ok += 1
        except (HTTPException, ValueError) as e:
            sp.rollback()
            errors.append(f"line {i} ({row.get('name')}): {getattr(e, 'detail', e)}")
    audit(db, p.username, "stock.import", "csv", {"ok": ok, "errors": len(errors)}, client_ip(req))
    db.commit()
    return {"ok": ok, "errors": errors[:100]}


class LevelIn(BaseModel):
    store_id: int
    item_id: int
    bin: str = Field("", max_length=32)
    min_qty: float | None = Field(None, ge=0)


@router.put("/levels")
def put_level(b: LevelIn, p=Depends(current), db: DB = Depends(get_db)):
    _need_keeper(db, p, b.store_id)
    it, st = db.get(StockItem, b.item_id), db.get(Store, b.store_id)
    if not it or not st or (it.division or "") != (st.division or ""):
        raise HTTPException(404, "Unknown item for this store.")
    lv = _level(db, b.store_id, b.item_id)
    lv.bin, lv.min_qty = b.bin.strip(), b.min_qty
    _check_low(db, db.get(Store, b.store_id), db.get(StockItem, b.item_id), lv)
    db.commit()
    return {"ok": True}


# ================================================================== movements
class Line(BaseModel):
    item_id: int
    qty: float = Field(gt=0)
    unit_cost: float | None = Field(None, ge=0)


class MoveIn(BaseModel):
    kind: str = Field(pattern="^(receive|issue|return|transfer|adjust)$")
    store_id: int
    to_store_id: int | None = None
    lines: list[Line] = Field(min_length=1, max_length=200)
    direction: str = Field("in", pattern="^(in|out)$")   # adjust only
    ref: str = Field("", max_length=64)
    person: str = Field("", max_length=128)
    note: str = Field("", max_length=2000)


@router.post("/moves")
def post_moves(b: MoveIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need_keeper(db, p, b.store_id)
    if b.kind == "adjust" and not b.note.strip():
        raise HTTPException(400, "Say why the stock is adjusted (damaged, expired, found…).")
    if b.kind == "transfer":
        if not b.to_store_id or b.to_store_id == b.store_id or not db.get(Store, b.to_store_id):
            raise HTTPException(400, "Pick the store to transfer to.")
    out = []
    for ln in b.lines:
        if b.kind == "receive":
            out.append(move(db, "receive", b.store_id, ln.item_id, ln.qty, p.username, b.ref, b.person, b.note, ln.unit_cost))
        elif b.kind == "issue":
            out.append(move(db, "issue", b.store_id, ln.item_id, -ln.qty, p.username, b.ref, b.person or "", b.note))
        elif b.kind == "return":
            out.append(move(db, "return", b.store_id, ln.item_id, ln.qty, p.username, b.ref, b.person, b.note))
        elif b.kind == "adjust":
            out.append(move(db, "adjust", b.store_id, ln.item_id, ln.qty if b.direction == "in" else -ln.qty, p.username, b.ref, "", b.note))
        else:
            ref = b.ref or f"TRF-{datetime.now():%y%m%d%H%M}"
            move(db, "transfer_out", b.store_id, ln.item_id, -ln.qty, p.username, ref, "", b.note)
            out.append(move(db, "transfer_in", b.to_store_id, ln.item_id, ln.qty, p.username, ref, "", b.note))
    if b.kind == "transfer":
        dest = db.get(Store, b.to_store_id)
        from .personal import notify
        notify(db, [k for k in dest.keepers or [] if k != p.username.lower()], "stock", f"Transfer to {dest.name}", f"{len(b.lines)} item(s) sent by {p.name}.", "/stores?tab=moves")
    audit(db, p.username, f"stock.{b.kind}", b.ref or "", {"store": b.store_id, "lines": len(b.lines)}, client_ip(req))
    db.commit()
    return {"ok": True, "balances": [{"item_id": l.item_id, "store_id": l.store_id, "qty": l.qty} for l in out]}


# ================================================================== stock counts
class CountIn(BaseModel):
    store_id: int
    category: str = ""


@router.get("/counts")
def counts(p=Depends(current), db: DB = Depends(get_db)):
    mine = keeper_of(db, p)
    stores = {s.id: s for s in db.scalars(select(Store))}
    rows = db.scalars(select(StockCount).where(StockCount.store_id.in_(mine or {0})).order_by(StockCount.id.desc()).limit(50)).all()
    return {"counts": [_count_out(db, c, stores, detail=False) for c in rows]}


def _count_out(db, c: StockCount, stores, detail=True):
    out = {"id": c.id, "store_id": c.store_id, "store": stores[c.store_id].name if c.store_id in stores else "?", "status": c.status, "scope": c.scope,
           "created_by": c.created_by, "created_at": c.created_at.isoformat(), "closed_by": c.closed_by, "closed_at": c.closed_at.isoformat() if c.closed_at else None,
           "lines_total": len(c.expected or {}), "lines_counted": len(c.lines or {})}
    if detail:
        its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.id.in_([int(k) for k in (c.expected or {})] or [0])))}
        lv = {l.item_id: l for l in db.scalars(select(StockLevel).where(StockLevel.store_id == c.store_id))}
        out["lines"] = sorted([{"item_id": int(k), "sku": its[int(k)].sku if int(k) in its else "", "name": its[int(k)].name if int(k) in its else "?", "unit": its[int(k)].unit if int(k) in its else "",
                                "bin": lv[int(k)].bin if int(k) in lv else "", "expected": v, "counted": (c.lines or {}).get(k),
                                "diff": round((c.lines or {}).get(k) - v, 4) if (c.lines or {}).get(k) is not None else None} for k, v in (c.expected or {}).items()],
                              key=lambda x: (x["bin"], x["name"]))
    return out


@router.post("/counts")
def start_count(b: CountIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    _need_keeper(db, p, b.store_id)
    if db.scalar(select(StockCount.id).where(StockCount.store_id == b.store_id, StockCount.status == "open")):
        raise HTTPException(409, "A count is already open for this store.")
    q = select(StockItem).where(StockItem.archived.is_(False))
    if b.category:
        q = q.where(StockItem.category == b.category)
    lv = {l.item_id: l.qty for l in db.scalars(select(StockLevel).where(StockLevel.store_id == b.store_id))}
    exp = {str(i.id): lv.get(i.id, 0) for i in db.scalars(q) if i.id in lv or i.min_qty}
    c = StockCount(store_id=b.store_id, scope=b.category, expected=exp, lines={}, created_by=p.username)
    db.add(c)
    audit(db, p.username, "stock.count_start", str(b.store_id), {"items": len(exp)}, client_ip(req))
    db.commit()
    return {"id": c.id}


@router.get("/counts/{cid}")
def get_count(cid: int, p=Depends(current), db: DB = Depends(get_db)):
    c = db.get(StockCount, cid)
    if not c:
        raise HTTPException(404)
    _need_keeper(db, p, c.store_id)
    return _count_out(db, c, {s.id: s for s in db.scalars(select(Store))})


@router.put("/counts/{cid}")
def put_count(cid: int, body: dict, p=Depends(current), db: DB = Depends(get_db)):
    """{lines: {item_id: counted}} — merged; null removes a line's count."""
    c = db.get(StockCount, cid)
    if not c or c.status != "open":
        raise HTTPException(404, "No open count.")
    _need_keeper(db, p, c.store_id)
    lines = dict(c.lines or {})
    exp = dict(c.expected or {})
    for k, v in (body.get("lines") or {}).items():
        try:
            k, n = str(int(k)), None if v is None else float(v)
        except (TypeError, ValueError):
            raise HTTPException(400, "A count must be a number.")
        if n is None:
            lines.pop(k, None)
            continue
        if not 0 <= n < 1e12:
            raise HTTPException(400, "Counts cannot be negative.")
        if k not in exp:                                      # found something not on the list
            it = db.get(StockItem, int(k))
            if not it:
                continue
            lv = db.scalar(select(StockLevel).where(StockLevel.store_id == c.store_id, StockLevel.item_id == int(k)))
            exp[k] = lv.qty if lv else 0
        lines[k] = n
    c.lines, c.expected = lines, exp
    db.commit()
    return {"ok": True, "counted": len(lines)}


@router.post("/counts/{cid}/close")
def close_count(cid: int, body: dict, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """Post the differences as count movements. Moves made since the count started are respected: the adjustment is counted − expected."""
    c = db.get(StockCount, cid)
    if not c or c.status != "open":
        raise HTTPException(404, "No open count.")
    _need_keeper(db, p, c.store_id)
    if body.get("cancel"):
        c.status, c.closed_by, c.closed_at = "cancelled", p.username, now()
        db.commit()
        return {"ok": True}
    diffs = 0
    for k, n in (c.lines or {}).items():
        d = round(n - (c.expected or {}).get(k, 0), 4)
        if d:
            move(db, "count", c.store_id, int(k), d, p.username, ref=f"COUNT-{c.id}", note="Stock count difference", allow_negative=True)
            diffs += 1
    c.status, c.closed_by, c.closed_at = "closed", p.username, now()
    audit(db, p.username, "stock.count_close", f"COUNT-{c.id}", {"differences": diffs}, client_ip(req))
    db.commit()
    return {"ok": True, "differences": diffs}


# ================================================================== reorder
@router.get("/reorder")
def reorder(p=Depends(current), db: DB = Depends(get_db)):
    mine = keeper_of(db, p)
    if not mine and not is_admin(p):
        raise HTTPException(403)
    stores = {s.id: s for s in db.scalars(select(Store))}
    its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.archived.is_(False)))}
    since = now() - timedelta(days=90)
    use = {(s, i): -q for s, i, q in db.execute(select(StockMove.store_id, StockMove.item_id, func.sum(StockMove.qty)).where(StockMove.kind == "issue", StockMove.at >= since)
                                                 .group_by(StockMove.store_id, StockMove.item_id))}
    open_pr = {}
    for r in db.scalars(select(wf.WfRequest).where(wf.WfRequest.def_key == "purchase_requisition", wf.WfRequest.status == "open")):
        for ln in (r.data or {}).get("lines") or []:
            open_pr.setdefault(ln.get("item_id"), []).append(r.ref)
    out = []
    for l in db.scalars(select(StockLevel).where(StockLevel.store_id.in_(mine))):
        it = its.get(l.item_id)
        if not it:
            continue
        rp = _reorder_point(it, l)
        if rp and l.qty <= rp:
            daily = use.get((l.store_id, l.item_id), 0) / 90
            sug = it.reorder_qty or max(rp * 2 - l.qty, rp)
            out.append({"store_id": l.store_id, "store": stores[l.store_id].name, "site": stores[l.store_id].site, "item_id": it.id, "sku": it.sku, "name": it.name, "unit": it.unit,
                        "qty": l.qty, "min_qty": rp, "suggest": round(sug, 2), "unit_cost": it.unit_cost, "currency": it.currency, "supplier": it.supplier, "critical": it.critical,
                        "days_left": round(l.qty / daily, 0) if daily else None, "on_order": open_pr.get(it.id, [])})
    return {"items": sorted(out, key=lambda x: (not x["critical"], x["days_left"] if x["days_left"] is not None else 9e9, x["name"]))}


class ReorderIn(BaseModel):
    store_id: int
    lines: list[Line] = Field(min_length=1, max_length=100)
    needed_by: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    supplier: str = Field("", max_length=200)
    note: str = Field("", max_length=2000)
    urgent: bool = False


@router.post("/reorder")
def raise_pr(b: ReorderIn, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    """Turn reorder lines into a purchase requisition (raised by this keeper; the normal approvals follow)."""
    _need_keeper(db, p, b.store_id)
    st = db.get(Store, b.store_id)
    its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.id.in_([l.item_id for l in b.lines])))}
    lines, total, cur = [], 0.0, None
    for l in b.lines:
        it = its.get(l.item_id)
        if not it:
            raise HTTPException(400, f"Unknown item {l.item_id}.")
        if (it.division or "") != (st.division or ""):
            raise HTTPException(400, f"{it.name} belongs to another division's stores.")
        cost = l.unit_cost if l.unit_cost is not None else it.unit_cost
        lines.append({"item_id": it.id, "qty": l.qty, "label": f"{it.name} ({it.sku})", "unit": it.unit, "unit_cost": cost})
        total += l.qty * (cost or 0)
        cur = cur or it.currency
    data = {"lines": lines, "items": b.note,
            "amount": round(total, 2), "currency": cur or "AED", "supplier": b.supplier or next((its[l.item_id].supplier for l in b.lines if its[l.item_id].supplier), ""),
            "needed_by": b.needed_by, "site": st.site or "Other", "cost_centre": f"Stores {st.code}", "urgent": b.urgent, "store_id": st.id}
    res = wf.create(wf.NewReq(def_key="purchase_requisition", data=data), req, p, db)
    return res


# ================================================================== overview
@router.get("/overview")
def overview(p=Depends(current), db: DB = Depends(get_db)):
    mine = keeper_of(db, p)
    if not mine and not is_admin(p):
        raise HTTPException(403, "Stores keepers and admins only.")
    stores = {s.id: s for s in db.scalars(select(Store)) if s.id in mine}
    its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.archived.is_(False)))}
    lv = [l for l in db.scalars(select(StockLevel).where(StockLevel.store_id.in_(mine))) if l.item_id in its]
    val = {}
    for l in lv:
        it = its[l.item_id]
        val.setdefault((l.store_id, it.currency), 0)
        val[(l.store_id, it.currency)] += max(l.qty, 0) * (it.unit_cost or 0)
    low = [l for l in lv if _reorder_point(its[l.item_id], l) and l.qty <= _reorder_point(its[l.item_id], l)]
    since = now() - timedelta(days=30)
    top = db.execute(select(StockMove.item_id, func.sum(StockMove.qty)).where(StockMove.kind == "issue", StockMove.at >= since, StockMove.store_id.in_(mine))
                     .group_by(StockMove.item_id).order_by(func.sum(StockMove.qty)).limit(10)).all()
    today0 = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    todays = db.scalar(select(func.count()).select_from(StockMove).where(StockMove.at >= today0, StockMove.store_id.in_(mine))) or 0
    dead_cut = now() - timedelta(days=90)
    dead = [l for l in lv if l.qty > 0 and (l.last_move is None or l.last_move < dead_cut)]
    pq = select(func.count()).select_from(wf.WfRequest).where(wf.WfRequest.status == "open", wf.WfRequest.def_key.in_(["stores_requisition", "ppe_request"]))
    if divisions_of(p) is not None:
        pq = pq.where(func.lower(wf.WfRequest.requester).in_(select(func.lower(User.username)).where(User.division.in_(sorted(divisions_of(p)) or ["-"]))))
    pend = db.scalar(pq) or 0
    return {"stores": [{"id": s.id, "name": s.name, "code": s.code, "site": s.site, "items": sum(1 for l in lv if l.store_id == s.id and l.qty > 0),
                        "low": sum(1 for l in low if l.store_id == s.id), "value": {c: round(v, 2) for (sid, c), v in val.items() if sid == s.id}} for s in stores.values()],
            "items": len(its), "low": len(low), "critical_low": sum(1 for l in low if its[l.item_id].critical), "moves_today": todays, "requests_waiting": pend,
            "top_issued": [{"item_id": i, "name": its[i].name if i in its else "?", "unit": its[i].unit if i in its else "", "qty": round(-q, 2)} for i, q in top],
            "dead_stock": [{"item_id": l.item_id, "store": stores[l.store_id].name, "name": its[l.item_id].name, "qty": l.qty, "unit": its[l.item_id].unit,
                            "value": round(l.qty * (its[l.item_id].unit_cost or 0), 2), "currency": its[l.item_id].currency,
                            "last_move": l.last_move.isoformat() if l.last_move else None} for l in sorted(dead, key=lambda l: -(l.qty * (its[l.item_id].unit_cost or 0)))[:20]],
            "admin": is_admin(p)}


@router.get("/my")
def my_issues(p=Depends(current), db: DB = Depends(get_db)):
    """What the stores issued to me (PPE, tools, materials)."""
    mv = db.scalars(select(StockMove).where(func.lower(StockMove.person) == p.username.lower(), StockMove.kind.in_(["issue", "return"])).order_by(StockMove.at.desc()).limit(200)).all()
    stores = {s.id: s for s in db.scalars(select(Store))}
    its = {i.id: i for i in db.scalars(select(StockItem).where(StockItem.id.in_({m.item_id for m in mv} or {0})))}
    return {"moves": [_move_out(m, stores, its, False) for m in mv]}


# ================================================================== requests & approvals link
def _lines(r):
    return [ln for ln in (r.data or {}).get("lines") or [] if isinstance(ln, dict) and ln.get("item_id")]


@wf.hook("stock_issue")
def _hook_issue(db, r, actor):
    ls = _lines(r)
    if not ls:
        return
    _scope_actor(db, actor)
    st = _store_for_site(db, (r.data or {}).get("site", ""), (r.data or {}).get("store_id"))
    if not st:
        raise HTTPException(409, f"No store is set up for {(r.data or {}).get('site') or 'this site'} — add one in Stores, or tell the requester.")
    _need_keeper_name(db, actor, st)
    for ln in ls:
        move(db, "issue", st.id, int(ln["item_id"]), -float(ln["qty"]), actor, ref=r.ref, person=r.requester, note=r.title)
    db.add(wf.WfEvent(request_id=r.id, actor_name="System", action="stock", label=f"Stock issued from {st.name}", comment=", ".join(f"{float(x['qty']):g} × {x.get('label') or x['item_id']}" for x in ls)))


@wf.hook("stock_receive")
def _hook_receive(db, r, actor):
    ls = _lines(r)
    if not ls:
        return
    _scope_actor(db, actor)
    st = _store_for_site(db, (r.data or {}).get("site", ""), (r.data or {}).get("store_id"))
    if not st:
        raise HTTPException(409, f"No store is set up for {(r.data or {}).get('site') or 'this site'} — add one in Stores first.")
    _need_keeper_name(db, actor, st)
    ref = (r.data or {}).get("grn_no") or r.ref
    for ln in ls:
        move(db, "receive", st.id, int(ln["item_id"]), float(ln["qty"]), actor, ref=f"{r.ref} {ref}"[:64] if ref != r.ref else r.ref, note=f"PO {(r.data or {}).get('po_no', '')}".strip(),
             unit_cost=float(ln["unit_cost"]) if ln.get("unit_cost") else None)
    db.add(wf.WfEvent(request_id=r.id, actor_name="System", action="stock", label=f"Stock received into {st.name}", comment=", ".join(f"{float(x['qty']):g} × {x.get('label') or x['item_id']}" for x in ls)))


LINES_FIELD = {"key": "lines", "label": "Items from the stores catalogue", "type": "stock_lines", "help": "Pick items and quantities; the stores issue them straight from stock."}


def _sync_keepers(db):
    """Store keepers (and stores admins) become the approvers of the stores steps, next to the AD titles/groups."""
    keepers = {}                                              # each with the divisions of their own stores: a keeper never sees another division's requests
    for s in db.scalars(select(Store).where(Store.active.is_(True)).execution_options(stock_all=True)):
        for k in s.keepers or []:
            keepers.setdefault(k.lower(), set()).add((s.division or "").lower())
    keepers = {k: sorted(v) for k, v in sorted(keepers.items())}
    for key in ("stores_requisition", "ppe_request", "purchase_requisition"):
        d = db.get(wf.WfDefinition, key)
        if not d:
            continue
        spec = dict(d.spec)
        steps = [dict(x) for x in spec.get("steps") or []]
        ch = False
        for s in steps:
            if s.get("key") in ("issue", "grn"):
                who = dict(s.get("who") or {})
                if who.get("users") or (who.get("keepers") or {}) != keepers or "feature:stores_admin" not in (who.get("areas") or []):
                    who["users"], who["keepers"], who["areas"] = [], keepers, sorted({*(who.get("areas") or []), "feature:stores_admin"})
                    s["who"], ch = who, True
        if ch:
            spec["steps"] = steps
            d.spec = spec


def ensure_defs(db):
    """Add the catalogue list and the stock hooks to the built-in stores / PPE / purchase forms (once; edited forms are left alone)."""
    for key, hook, act in (("stores_requisition", "stock_issue", "issued"), ("ppe_request", "stock_issue", "issued"), ("purchase_requisition", "stock_receive", "received")):
        d = db.get(wf.WfDefinition, key)
        if not d or (d.spec or {}).get("stock_linked"):
            continue
        spec = dict(d.spec)
        if d.updated_by not in ("system", ""):
            continue
        fields = [dict(f) for f in spec.get("fields") or []]
        if not any(f.get("type") == "stock_lines" for f in fields):
            i = next((n for n, f in enumerate(fields) if f.get("key") == "items"), -1)
            fields.insert(i + 1 if i >= 0 else 0, dict(LINES_FIELD))
            for f in fields:
                if f.get("key") == "items":
                    f["required"] = False
                    if f.get("type") != "multiselect":
                        f["label"] = "Other items / details (not in the catalogue)"
        steps = []
        for s in spec.get("steps") or []:
            s = dict(s)
            if s.get("key") in ("issue", "grn"):
                s["actions"] = [dict(a, hook=hook) if a.get("key") == act else dict(a) for a in s.get("actions") or []]
            steps.append(s)
        spec.update(fields=fields, steps=steps, stock_linked=True)
        if key != "ppe_request":
            spec["title"] = spec.get("title", "").replace("{items}", "{lines} {items}") if "{lines}" not in spec.get("title", "") else spec["title"]
        d.spec = spec
    _sync_keepers(db)
    db.commit()


def startup():
    try:
        with SessionLocal() as db:
            ensure_defs(db)
    except Exception:
        log.exception("stock ensure_defs failed")
