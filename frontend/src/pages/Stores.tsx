import { SearchBar } from "../components/ViewMode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { downloadCsv, localDateOffsetIso } from "../lib/safe";
import { EmptyState, fmt, Icon } from "../components/bits";
import { lookupStockByCode, StockScanButton, type StockLookupItem } from "../components/StockScanner";
import { Confirm, Drawer, Modal, PageHeader, Skeleton } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import "../next/stores.css";
import { useApp } from "../store";

// ------------------------------------------------------------------ Types
export interface StockStore {
  id: number;
  code: string;
  name: string;
  division: string;
  site: string;
  keepers: string[];
  active: boolean;
  notes: string;
  mine: boolean;
}

export interface StockMeta {
  stores: StockStore[];
  categories: string[];
  units: string[];
  kinds: Record<string, string>;
  admin: boolean;
  keeper: boolean;
  sites: string[];
  divisions?: { key: string; name: string }[];
}

interface StockLevelRow {
  store_id: number;
  store: string;
  qty: number;
  bin: string;
  min_qty: number;
  low: boolean;
}

interface StockItemRow {
  id: number;
  division?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  barcode: string;
  min_qty: number;
  reorder_qty: number;
  critical: boolean;
  archived: boolean;
  supplier: string;
  notes: string;
  total: number;
  low: boolean;
  levels: StockLevelRow[];
  unit_cost?: number;
  currency?: string;
  value?: number;
}

interface StockMoveRow {
  id: number;
  at: string;
  kind: string;
  kind_label: string;
  store_id: number;
  store: string;
  item_id: number;
  item: string;
  sku: string;
  unit: string;
  qty: number;
  balance: number;
  ref: string;
  person: string;
  note: string;
  by: string;
  unit_cost?: number;
}

interface StockItemDetail extends StockItemRow {
  moves: StockMoveRow[];
  used_90d: number;
  per_month: number;
  cover_days: number | null;
}

interface OverviewStore {
  id: number;
  name: string;
  code: string;
  site: string;
  items: number;
  low: number;
  value: Record<string, number>;
}

interface OverviewResp {
  stores: OverviewStore[];
  items: number;
  low: number;
  critical_low: number;
  moves_today: number;
  requests_waiting: number;
  top_issued: { item_id: number; name: string; unit: string; qty: number }[];
  dead_stock: {
    item_id: number;
    store: string;
    name: string;
    qty: number;
    unit: string;
    value: number;
    currency: string;
    last_move: string | null;
  }[];
  admin: boolean;
}

interface ReorderRow {
  store_id: number;
  store: string;
  site: string;
  item_id: number;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  min_qty: number;
  suggest: number;
  unit_cost: number;
  currency: string;
  supplier: string;
  critical: boolean;
  days_left: number | null;
  on_order: string[];
}

interface CountSummary {
  id: number;
  store_id: number;
  store: string;
  status: "open" | "closed" | "cancelled";
  scope: string;
  created_by: string;
  created_at: string;
  closed_by: string;
  closed_at: string | null;
  lines_total: number;
  lines_counted: number;
}

interface CountLine {
  item_id: number;
  sku: string;
  name: string;
  unit: string;
  bin: string;
  expected: number;
  counted: number | null;
  diff: number | null;
}

interface CountDetail extends CountSummary {
  lines: CountLine[];
}

type TabKey = "overview" | "items" | "move" | "reorder" | "counts" | "moves" | "stores" | "my";
type MoveKind = "receive" | "issue" | "return" | "transfer" | "adjust";

const CURRENCIES = ["AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR"];

function fmtQty(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 10000) / 10000;
  return fmt(rounded, rounded % 1 === 0 ? 0 : 2);
}

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

function defaultNeededBy(): string {
  return localDateOffsetIso(7);
}

// ------------------------------------------------------------------ Page
export default function Stores() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [meta, setMeta] = useState<StockMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaErr, setMetaErr] = useState("");

  const loadMeta = useCallback(async () => {
    try {
      const m = await api.get<StockMeta>("/api/stock/meta");
      setMeta(m);
      setMetaErr("");
    } catch (e) {
      setMetaErr((e as Error).message);
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const stores = useMemo(() => (Array.isArray(meta?.stores) ? meta.stores : []), [meta]);
  const mineStores = useMemo(() => stores.filter(s => s.mine), [stores]);
  const isAdmin = Boolean(meta?.admin);
  const isKeeper = Boolean(meta?.keeper || mineStores.length > 0);

  // Overview state (also provides badge counts)
  const [overview, setOverview] = useState<OverviewResp | null>(null);
  const [ovLoading, setOvLoading] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!isKeeper && !isAdmin) return;
    setOvLoading(true);
    try {
      const d = await api.get<OverviewResp>("/api/stock/overview");
      setOverview(d);
    } catch {
      // Overview may 403 if admin has 0 stores yet
    } finally {
      setOvLoading(false);
    }
  }, [isKeeper, isAdmin]);

  useEffect(() => {
    if (meta && (isKeeper || isAdmin)) void loadOverview();
  }, [meta, isKeeper, isAdmin, loadOverview]);

  // Visible tabs based on role
  const visibleTabs = useMemo(() => {
    const out: { key: TabKey; label: string; icon: string; badge?: number; tone?: "warn" | "crit" }[] = [];
    if (isKeeper || isAdmin) out.push({ key: "overview", label: "Overview", icon: "dashboard" });
    out.push({ key: "items", label: "Items", icon: "package" });
    if (isKeeper && mineStores.length > 0) out.push({ key: "move", label: "Move stock", icon: "swap" });
    if (isKeeper) {
      const lowBadge = (overview?.low ?? 0) > 0 ? overview?.low : undefined;
      out.push({
        key: "reorder",
        label: "Reorder",
        icon: "shopping-cart",
        badge: lowBadge,
        tone: (overview?.critical_low ?? 0) > 0 ? "crit" : lowBadge ? "warn" : undefined,
      });
      out.push({ key: "counts", label: "Counts", icon: "clipboard-check" });
      out.push({ key: "moves", label: "Movements", icon: "history" });
    }
    if (isAdmin) out.push({ key: "stores", label: "Stores", icon: "warehouse" });
    out.push({ key: "my", label: "Issued to me", icon: "user" });
    return out;
  }, [isKeeper, isAdmin, mineStores.length, overview]);

  const rawTab = (searchParams.get("tab") || "").toLowerCase();
  const mappedTab = rawTab === "movements" ? "moves" : rawTab;
  const activeTab: TabKey = useMemo(() => {
    if (visibleTabs.some(t => t.key === mappedTab)) return mappedTab as TabKey;
    return visibleTabs[0]?.key || "items";
  }, [visibleTabs, mappedTab]);

  const setTab = useCallback(
    (next: TabKey) => {
      const p = new URLSearchParams(searchParams);
      p.set("tab", next);
      setSearchParams(p, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // ------------------------------------------------------------------ Item Drawer state
  const [itemDrawerId, setItemDrawerId] = useState<number | null>(null);
  const [itemDetail, setItemDetail] = useState<StockItemDetail | null>(null);
  const [itemDetailLoading, setItemDetailLoading] = useState(false);
  const [levelEdits, setLevelEdits] = useState<Record<number, { bin: string; min_qty: string }>>({});
  const [levelSaving, setLevelSaving] = useState<number | null>(null);
  const itemDrawerReqRef = useRef(0);
  const itemsReqRef = useRef(0);
  const movesReqRef = useRef(0);
  const countDetailReqRef = useRef(0);

  const openItemDrawer = useCallback(
    async (id: number) => {
      const req = ++itemDrawerReqRef.current;
      setItemDrawerId(id);
      setItemDetail(null);
      setItemDetailLoading(true);
      try {
        const d = await api.get<StockItemDetail>(`/api/stock/items/${id}`);
        if (req !== itemDrawerReqRef.current) return;
        setItemDetail(d);
        const edits: Record<number, { bin: string; min_qty: string }> = {};
        for (const s of stores) {
          const lv = (d.levels || []).find(l => l.store_id === s.id);
          edits[s.id] = {
            bin: lv?.bin || "",
            min_qty: lv ? String(lv.min_qty) : String(d.min_qty ?? 0),
          };
        }
        setLevelEdits(edits);
      } catch (e) {
        if (req !== itemDrawerReqRef.current) return;
        toast((e as Error).message);
        setItemDrawerId(null);
      } finally {
        if (req === itemDrawerReqRef.current) setItemDetailLoading(false);
      }
    },
    [stores, toast],
  );

  // ------------------------------------------------------------------ Items Tab state
  const [itemQ, setItemQ] = useState("");
  const [itemCat, setItemCat] = useState("");
  const [itemStore, setItemStore] = useState("");
  const [itemLowOnly, setItemLowOnly] = useState(() => searchParams.get("low") === "1");
  const [items, setItems] = useState<StockItemRow[]>([]);
  const [itemsCost, setItemsCost] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(false);

  const loadItems = useCallback(async () => {
    const req = ++itemsReqRef.current;
    setItemsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (itemQ.trim()) qs.set("q", itemQ.trim());
      if (itemCat) qs.set("category", itemCat);
      if (itemStore) qs.set("store", itemStore);
      if (itemLowOnly) qs.set("low", "true");
      const res = await api.get<{ items: StockItemRow[]; cost: boolean }>(`/api/stock/items?${qs.toString()}`);
      if (req !== itemsReqRef.current) return;
      setItems(Array.isArray(res?.items) ? res.items : []);
      setItemsCost(Boolean(res?.cost));
    } catch (e) {
      if (req !== itemsReqRef.current) return;
      toast((e as Error).message);
    } finally {
      if (req === itemsReqRef.current) setItemsLoading(false);
    }
  }, [itemQ, itemCat, itemStore, itemLowOnly, toast]);

  useEffect(() => {
    if (activeTab !== "items") return;
    const t = window.setTimeout(() => void loadItems(), itemQ ? 180 : 0);
    return () => window.clearTimeout(t);
  }, [activeTab, itemQ, itemCat, itemStore, itemLowOnly, loadItems]);

  const handleItemScan = async (code: string) => {
    try {
      const it = await lookupStockByCode(code);
      void openItemDrawer(it.id);
    } catch (e) {
      setItemQ(code);
      toast((e as Error).message);
    }
  };

  const saveLevel = async (storeId: number) => {
    if (!itemDetail || levelSaving !== null) return;
    const ed = levelEdits[storeId];
    if (!ed) return;
    const minVal = ed.min_qty.trim() === "" ? null : Number(ed.min_qty);
    if (minVal !== null && (!Number.isFinite(minVal) || minVal < 0)) {
      toast("Min qty must be 0 or greater.");
      return;
    }
    const savedItemId = itemDetail.id;
    const savedBin = ed.bin.trim();
    setLevelSaving(storeId);
    try {
      await api.put("/api/stock/levels", {
        store_id: storeId,
        item_id: savedItemId,
        bin: savedBin,
        min_qty: minVal,
      });
      toast("Store bin & min updated");
      setItemDetail(prev => {
        if (!prev || prev.id !== savedItemId) return prev;
        const levels = [...(prev.levels || [])];
        const idx = levels.findIndex(l => l.store_id === storeId);
        if (idx >= 0) {
          levels[idx] = { ...levels[idx], bin: savedBin, min_qty: minVal ?? prev.min_qty ?? 0 };
        }
        return { ...prev, levels };
      });
      if (activeTab === "items") void loadItems();
      void loadOverview();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setLevelSaving(null);
    }
  };

  // ------------------------------------------------------------------ Item Form Modal (Admin)
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const [itemSaving, setItemSaving] = useState(false);
  const [itemForm, setItemForm] = useState({
    id: null as number | null,
    division: "",
    sku: "",
    name: "",
    category: "Other",
    unit: "pcs",
    barcode: "",
    min_qty: "0",
    reorder_qty: "0",
    unit_cost: "0",
    currency: "AED",
    supplier: "",
    critical: false,
    archived: false,
    notes: "",
  });

  const openNewItem = () => {
    setItemForm({
      id: null,
      division: meta?.divisions?.length === 1 ? meta.divisions[0].key : "",
      sku: "",
      name: "",
      category: meta?.categories?.[0] || "Other",
      unit: meta?.units?.[0] || "pcs",
      barcode: "",
      min_qty: "0",
      reorder_qty: "0",
      unit_cost: "0",
      currency: "AED",
      supplier: "",
      critical: false,
      archived: false,
      notes: "",
    });
    setItemFormOpen(true);
  };

  const openEditItem = (it: StockItemRow) => {
    setItemForm({
      id: it.id,
      division: it.division || "",
      sku: it.sku || "",
      name: it.name || "",
      category: it.category || "Other",
      unit: it.unit || "pcs",
      barcode: it.barcode || "",
      min_qty: String(it.min_qty ?? 0),
      reorder_qty: String(it.reorder_qty ?? 0),
      unit_cost: String(it.unit_cost ?? 0),
      currency: it.currency || "AED",
      supplier: it.supplier || "",
      critical: Boolean(it.critical),
      archived: Boolean(it.archived),
      notes: it.notes || "",
    });
    setItemFormOpen(true);
  };

  const saveItemForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemForm.name.trim() || itemSaving) return;
    const cur = itemForm.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) {
      toast("Currency must be a 3-letter code (e.g. AED).");
      return;
    }
    setItemSaving(true);
    try {
      const res = await api.put<{ id: number; sku: string }>("/api/stock/items", {
        id: itemForm.id,
        division: itemForm.division,
        sku: itemForm.sku.trim(),
        name: itemForm.name.trim(),
        category: itemForm.category,
        unit: itemForm.unit,
        barcode: itemForm.barcode.trim(),
        min_qty: Math.max(0, Number(itemForm.min_qty) || 0),
        reorder_qty: Math.max(0, Number(itemForm.reorder_qty) || 0),
        unit_cost: Math.max(0, Number(itemForm.unit_cost) || 0),
        currency: cur,
        supplier: itemForm.supplier.trim(),
        critical: itemForm.critical,
        archived: itemForm.archived,
        notes: itemForm.notes,
      });
      toast(`Saved ${res.sku}`);
      setItemFormOpen(false);
      void loadItems();
      void loadOverview();
      if (itemDrawerId === res.id) void openItemDrawer(res.id);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setItemSaving(false);
    }
  };

  // ------------------------------------------------------------------ CSV Import Modal (Admin)
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importRes, setImportRes] = useState<{ ok: number; errors: string[] } | null>(null);

  const downloadCsvTemplate = () => {
    const baseCols = [
      "sku",
      "name",
      "category",
      "unit",
      "barcode",
      "min_qty",
      "reorder_qty",
      "unit_cost",
      "currency",
      "supplier",
      "critical",
    ];
    const storeCols = stores.map(s => `qty_${s.code}`);
    const sample = [
      "",
      "Safety Helmet White",
      meta?.categories?.includes("PPE") ? "PPE" : meta?.categories?.[0] || "Other",
      "pcs",
      "",
      "10",
      "20",
      "25",
      "AED",
      "Safety Co",
      "no",
      ...stores.map(() => "0"),
    ];
    downloadCsv("stock_import_template.csv", [[...baseCols, ...storeCols], sample]);
  };

  const handleImportFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) {
      toast("CSV file is too large (max 4 MB).");
      return;
    }
    try {
      setCsvText(await f.text());
    } catch {
      toast("Could not read CSV file.");
    }
  };

  const runImport = async () => {
    if (!csvText.trim() || importing) return;
    setImporting(true);
    setImportRes(null);
    try {
      const res = await api.post<{ ok: number; errors: string[] }>("/api/stock/items/import", { csv: csvText });
      setImportRes({ ok: res.ok ?? 0, errors: Array.isArray(res.errors) ? res.errors : [] });
      if ((res.ok ?? 0) > 0) {
        toast(`Imported ${res.ok} item${res.ok === 1 ? "" : "s"}`);
        void loadItems();
        void loadOverview();
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  // ------------------------------------------------------------------ Move stock Tab state
  interface MoveLineDraft {
    item_id: number;
    sku: string;
    name: string;
    unit: string;
    qty: number;
    qtyText?: string;
    unit_cost: string;
    available?: number;
  }

  const [moveKind, setMoveKind] = useState<MoveKind>("issue");
  const [moveStoreId, setMoveStoreId] = useState<number>(0);
  const [moveToStoreId, setMoveToStoreId] = useState<number>(0);
  const [moveDir, setMoveDir] = useState<"in" | "out">("in");
  const [moveRef, setMoveRef] = useState("");
  const [movePerson, setMovePerson] = useState("");
  const [moveNote, setMoveNote] = useState("");
  const [moveLines, setMoveLines] = useState<MoveLineDraft[]>([]);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveErr, setMoveErr] = useState("");

  // Move picker modal
  const [movePickerOpen, setMovePickerOpen] = useState(false);
  const [movePickQ, setMovePickQ] = useState("");
  const [movePickHits, setMovePickHits] = useState<StockItemRow[]>([]);
  const [movePickLoading, setMovePickLoading] = useState(false);

  useEffect(() => {
    if (mineStores.length === 0) return;
    if (!mineStores.some(s => s.id === moveStoreId)) {
      const activeFirst = mineStores.find(s => s.active) || mineStores[0];
      if (activeFirst) setMoveStoreId(activeFirst.id);
    }
  }, [mineStores, moveStoreId]);

  useEffect(() => {
    const candidates = stores.filter(s => s.active && s.id !== moveStoreId);
    if (candidates.length > 0 && !candidates.some(s => s.id === moveToStoreId)) {
      setMoveToStoreId(candidates[0].id);
    }
  }, [stores, moveStoreId, moveToStoreId]);

  useEffect(() => {
    if (!movePickerOpen) return;
    let alive = true;
    setMovePickLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (movePickQ.trim()) qs.set("q", movePickQ.trim());
        if (moveStoreId) qs.set("store", String(moveStoreId));
        const res = await api.get<{ items: StockItemRow[] }>(`/api/stock/items?${qs.toString()}`);
        if (alive) setMovePickHits(Array.isArray(res?.items) ? res.items : []);
      } catch {
        if (alive) setMovePickHits([]);
      } finally {
        if (alive) setMovePickLoading(false);
      }
    }, movePickQ ? 160 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [movePickerOpen, movePickQ, moveStoreId]);

  const addMoveLine = (it: { id: number; sku: string; name: string; unit: string; unit_cost?: number; total?: number; levels?: StockLevelRow[] }) => {
    const lv = (it.levels || []).find(l => l.store_id === moveStoreId);
    const avail = lv ? lv.qty : it.total;
    setMoveLines(prev => {
      const hit = prev.find(x => x.item_id === it.id);
      if (hit) {
        return prev.map(x => {
          if (x.item_id !== it.id) return x;
          const nextQty = Math.round((x.qty + 1) * 10000) / 10000;
          return { ...x, qty: nextQty, qtyText: String(nextQty) };
        });
      }
      return [
        ...prev,
        {
          item_id: it.id,
          sku: it.sku,
          name: it.name,
          unit: it.unit || "pcs",
          qty: 1,
          qtyText: "1",
          unit_cost: it.unit_cost ? String(it.unit_cost) : "",
          available: avail,
        },
      ];
    });
    setMoveErr("");
  };

  const handleMoveScan = async (code: string) => {
    try {
      const it: StockLookupItem = await lookupStockByCode(code);
      addMoveLine(it);
      toast(`Added ${it.name}`);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const submitMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (moveBusy) return;
    setMoveErr("");
    if (!moveStoreId) {
      setMoveErr("Pick a store.");
      return;
    }
    if (moveLines.length === 0) {
      setMoveErr("Add at least one item.");
      return;
    }
    if (moveKind === "transfer" && (!moveToStoreId || moveToStoreId === moveStoreId)) {
      setMoveErr("Pick a destination store different from the source store.");
      return;
    }
    if (moveKind === "adjust" && !moveNote.trim()) {
      setMoveErr("Say why the stock is adjusted (damaged, expired, found…).");
      return;
    }
    const badLine = moveLines.find(ln => {
      const n = ln.qtyText !== undefined ? Number(ln.qtyText) : ln.qty;
      return !Number.isFinite(n) || n <= 0;
    });
    if (badLine) {
      setMoveErr(`Enter a valid quantity greater than 0 for ${badLine.name}.`);
      return;
    }

    setMoveBusy(true);
    try {
      await api.post("/api/stock/moves", {
        kind: moveKind,
        store_id: moveStoreId,
        to_store_id: moveKind === "transfer" ? moveToStoreId : null,
        direction: moveKind === "adjust" ? moveDir : "in",
        ref: moveRef.trim(),
        person: moveKind === "issue" || moveKind === "return" ? movePerson.trim() : "",
        note: moveNote.trim(),
        lines: moveLines.map(ln => ({
          item_id: ln.item_id,
          qty: ln.qtyText !== undefined ? Number(ln.qtyText) : ln.qty,
          unit_cost:
            moveKind === "receive" && ln.unit_cost.trim() !== ""
              ? Math.max(0, Number(ln.unit_cost) || 0)
              : null,
        })),
      });
      toast("Stock movement posted");
      setMoveLines([]);
      setMoveRef("");
      setMoveNote("");
      setMovePerson("");
      void loadOverview();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : (err as Error).message;
      setMoveErr(msg);
      toast(msg);
    } finally {
      setMoveBusy(false);
    }
  };

  // ------------------------------------------------------------------ Reorder Tab state
  const [reorderItems, setReorderItems] = useState<ReorderRow[]>([]);
  const [reorderLoading, setReorderLoading] = useState(false);
  const [reorderSel, setReorderSel] = useState<Record<string, boolean>>({});
  const [reorderQty, setReorderQty] = useState<Record<string, string>>({});
  const [prModalStore, setPrModalStore] = useState<{ store_id: number; store: string; rows: ReorderRow[] } | null>(null);
  const [prNeededBy, setPrNeededBy] = useState(defaultNeededBy);
  const [prSupplier, setPrSupplier] = useState("");
  const [prNote, setPrNote] = useState("");
  const [prUrgent, setPrUrgent] = useState(false);
  const [prBusy, setPrBusy] = useState(false);

  const loadReorder = useCallback(async () => {
    if (!isKeeper) return;
    setReorderLoading(true);
    try {
      const res = await api.get<{ items: ReorderRow[] }>("/api/stock/reorder");
      const list = Array.isArray(res?.items) ? res.items : [];
      setReorderItems(list);
      const qtyMap: Record<string, string> = {};
      for (const r of list) qtyMap[`${r.store_id}:${r.item_id}`] = String(r.suggest);
      setReorderQty(qtyMap);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setReorderLoading(false);
    }
  }, [isKeeper, toast]);

  useEffect(() => {
    if (activeTab === "reorder" && isKeeper) void loadReorder();
  }, [activeTab, isKeeper, loadReorder]);

  const reorderGroups = useMemo(() => {
    const map = new Map<number, { store_id: number; store: string; site: string; rows: ReorderRow[] }>();
    for (const r of reorderItems) {
      let g = map.get(r.store_id);
      if (!g) {
        g = { store_id: r.store_id, store: r.store, site: r.site, rows: [] };
        map.set(r.store_id, g);
      }
      g.rows.push(r);
    }
    return Array.from(map.values());
  }, [reorderItems]);

  const openPrDialog = (group: { store_id: number; store: string; rows: ReorderRow[] }) => {
    const chosen = group.rows.filter(r => reorderSel[`${r.store_id}:${r.item_id}`]);
    if (chosen.length === 0) return;
    setPrNeededBy(defaultNeededBy());
    setPrSupplier(chosen.find(r => r.supplier)?.supplier || "");
    setPrNote(`Reorder for ${group.store}`);
    setPrUrgent(chosen.some(r => r.critical));
    setPrModalStore({ store_id: group.store_id, store: group.store, rows: chosen });
  };

  const submitPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prModalStore || prBusy) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(prNeededBy)) {
      toast("Pick a valid needed-by date.");
      return;
    }
    const lines = prModalStore.rows
      .map(r => ({
        item_id: r.item_id,
        qty: Number(reorderQty[`${r.store_id}:${r.item_id}`] ?? r.suggest),
        unit_cost: r.unit_cost,
      }))
      .filter(l => Number.isFinite(l.qty) && l.qty > 0);
    if (lines.length === 0) {
      toast("Quantities must be greater than 0.");
      return;
    }
    setPrBusy(true);
    try {
      const res = await api.post<{ ok: boolean; id: number; ref: string }>("/api/stock/reorder", {
        store_id: prModalStore.store_id,
        lines,
        needed_by: prNeededBy,
        supplier: prSupplier.trim(),
        note: prNote.trim(),
        urgent: prUrgent,
      });
      toast(`Purchase request ${res.ref || ""} created`);
      setPrModalStore(null);
      nav(`/requests/${res.id}`);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setPrBusy(false);
    }
  };

  // ------------------------------------------------------------------ Counts Tab state
  const [countsList, setCountsList] = useState<CountSummary[]>([]);
  const [countsLoading, setCountsLoading] = useState(false);
  const [countStoreId, setCountStoreId] = useState<number>(0);
  const [countCategory, setCountCategory] = useState("");
  const [startingCount, setStartingCount] = useState(false);

  const [openCount, setOpenCount] = useState<CountDetail | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const [countSaveState, setCountSaveState] = useState<"" | "saving" | "saved" | "err">("");
  const pendingCountRef = useRef<Record<string, number | null>>({});
  const countDebounceRef = useRef<number>(0);
  const inFlightCountPutRef = useRef<Promise<void> | null>(null);
  const openCountIdRef = useRef<number | null>(null);
  openCountIdRef.current = openCount && openCount.status === "open" ? openCount.id : null;
  const [closeConfirm, setCloseConfirm] = useState<"close" | "cancel" | null>(null);

  useEffect(() => {
    if (mineStores.length > 0 && !mineStores.some(s => s.id === countStoreId)) {
      setCountStoreId(mineStores[0].id);
    }
  }, [mineStores, countStoreId]);

  const loadCounts = useCallback(async () => {
    if (!isKeeper) return;
    setCountsLoading(true);
    try {
      const res = await api.get<{ counts: CountSummary[] }>("/api/stock/counts");
      setCountsList(Array.isArray(res?.counts) ? res.counts : []);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setCountsLoading(false);
    }
  }, [isKeeper, toast]);

  useEffect(() => {
    if (activeTab === "counts" && isKeeper && !openCount) void loadCounts();
  }, [activeTab, isKeeper, openCount, loadCounts]);

  const flushCountChanges = useCallback(async (cid: number) => {
    window.clearTimeout(countDebounceRef.current);
    while (inFlightCountPutRef.current) {
      await inFlightCountPutRef.current.catch(() => undefined);
    }
    while (Object.keys(pendingCountRef.current).length > 0) {
      const patch = { ...pendingCountRef.current };
      pendingCountRef.current = {};
      setCountSaveState("saving");
      const req = api.put(`/api/stock/counts/${cid}`, { lines: patch })
        .then(() => {
          setCountSaveState(Object.keys(pendingCountRef.current).length ? "saving" : "saved");
        })
        .catch(e => {
          pendingCountRef.current = { ...patch, ...pendingCountRef.current };
          setCountSaveState("err");
          toast((e as Error).message);
          throw e;
        });
      inFlightCountPutRef.current = req;
      try {
        await req;
      } finally {
        if (inFlightCountPutRef.current === req) inFlightCountPutRef.current = null;
      }
    }
  }, [toast]);

  const loadCountDetail = useCallback(
    async (cid: number) => {
      const prevId = openCountIdRef.current;
      if (prevId && Object.keys(pendingCountRef.current).length > 0) {
        await flushCountChanges(prevId).catch(() => undefined);
      }
      const req = ++countDetailReqRef.current;
      setCountLoading(true);
      try {
        const d = await api.get<CountDetail>(`/api/stock/counts/${cid}`);
        if (req !== countDetailReqRef.current) return;
        setOpenCount(d);
        setCountSaveState("");
        pendingCountRef.current = {};
      } catch (e) {
        if (req !== countDetailReqRef.current) return;
        toast((e as Error).message);
      } finally {
        if (req === countDetailReqRef.current) setCountLoading(false);
      }
    },
    [toast, flushCountChanges],
  );

  useEffect(() => {
    return () => {
      window.clearTimeout(countDebounceRef.current);
      const cid = openCountIdRef.current;
      const patch = { ...pendingCountRef.current };
      if (cid && Object.keys(patch).length > 0) {
        pendingCountRef.current = {};
        void api.put(`/api/stock/counts/${cid}`, { lines: patch }).catch(() => undefined);
      }
    };
  }, []);

  const updateCountLine = (itemId: number, raw: string) => {
    if (!openCount || openCount.status !== "open") return;
    const trimmed = raw.trim();
    const val: number | null = trimmed === "" ? null : Number(trimmed);
    if (val !== null && (!Number.isFinite(val) || val < 0)) return;

    setOpenCount(prev => {
      if (!prev) return prev;
      const lines = prev.lines.map(l =>
        l.item_id === itemId
          ? {
              ...l,
              counted: val,
              diff: val === null ? null : Math.round((val - l.expected) * 10000) / 10000,
            }
          : l,
      );
      return {
        ...prev,
        lines,
        lines_counted: lines.filter(l => l.counted !== null).length,
      };
    });

    pendingCountRef.current[String(itemId)] = val;
    setCountSaveState("saving");
    const cid = openCount.id;
    window.clearTimeout(countDebounceRef.current);
    countDebounceRef.current = window.setTimeout(() => {
      void flushCountChanges(cid).catch(() => undefined);
    }, 450);
  };

  const startNewCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!countStoreId || startingCount) return;
    setStartingCount(true);
    try {
      const res = await api.post<{ id: number }>("/api/stock/counts", {
        store_id: countStoreId,
        category: countCategory,
      });
      toast("Stock count started");
      await loadCountDetail(res.id);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setStartingCount(false);
    }
  };

  const [countClosing, setCountClosing] = useState(false);
  const runCountClose = async (cancel: boolean) => {
    if (!openCount || countClosing) return;
    setCountClosing(true);
    try {
      if (!cancel) await flushCountChanges(openCount.id);
      const res = await api.post<{ ok: boolean; differences?: number }>(
        `/api/stock/counts/${openCount.id}/close`,
        cancel ? { cancel: true } : {},
      );
      toast(
        cancel
          ? "Stock count cancelled"
          : `Count closed (${res.differences ?? 0} difference${res.differences === 1 ? "" : "s"} posted)`,
      );
      setOpenCount(null);
      void loadCounts();
      void loadOverview();
    } catch (e) {
      toast((e as Error).message || "Could not update stock count");
      throw e;
    } finally {
      setCountClosing(false);
    }
  };

  // ------------------------------------------------------------------ Movements Tab state
  const [mvStore, setMvStore] = useState("");
  const [mvKind, setMvKind] = useState("");
  const [mvDays, setMvDays] = useState("30");
  const [mvRef, setMvRef] = useState("");
  const [mvRows, setMvRows] = useState<StockMoveRow[]>([]);
  const [mvLoading, setMvLoading] = useState(false);

  const loadMoves = useCallback(async () => {
    if (!isKeeper) return;
    const req = ++movesReqRef.current;
    setMvLoading(true);
    try {
      const qs = new URLSearchParams();
      if (mvStore) qs.set("store", mvStore);
      if (mvKind) qs.set("kind", mvKind);
      if (mvDays) qs.set("days", mvDays);
      if (mvRef.trim()) qs.set("ref", mvRef.trim());
      const res = await api.get<{ moves: StockMoveRow[] }>(`/api/stock/moves?${qs.toString()}`);
      if (req !== movesReqRef.current) return;
      setMvRows(Array.isArray(res?.moves) ? res.moves : []);
    } catch (e) {
      if (req !== movesReqRef.current) return;
      toast((e as Error).message);
    } finally {
      if (req === movesReqRef.current) setMvLoading(false);
    }
  }, [isKeeper, mvStore, mvKind, mvDays, mvRef, toast]);

  useEffect(() => {
    if (activeTab !== "moves" || !isKeeper) return;
    const t = window.setTimeout(() => void loadMoves(), mvRef ? 180 : 0);
    return () => window.clearTimeout(t);
  }, [activeTab, isKeeper, mvStore, mvKind, mvDays, mvRef, loadMoves]);

  // ------------------------------------------------------------------ Stores Admin Drawer state
  const [storeDrawerOpen, setStoreDrawerOpen] = useState(false);
  const [storeSaving, setStoreSaving] = useState(false);
  const [storeForm, setStoreForm] = useState({
    id: null as number | null,
    code: "",
    name: "",
    division: "",
    site: "",
    keepers: [] as string[],
    active: true,
    notes: "",
  });

  const openNewStore = () => {
    setStoreForm({
      id: null,
      code: "",
      name: "",
      division: meta?.divisions?.length === 1 ? meta.divisions[0].key : "",
      site: meta?.sites?.[0] || "",
      keepers: [],
      active: true,
      notes: "",
    });
    setStoreDrawerOpen(true);
  };

  const openEditStore = (s: StockStore) => {
    setStoreForm({
      id: s.id,
      code: s.code,
      name: s.name,
      division: s.division || "",
      site: s.site || "",
      keepers: Array.isArray(s.keepers) ? [...s.keepers] : [],
      active: Boolean(s.active),
      notes: s.notes || "",
    });
    setStoreDrawerOpen(true);
  };

  const saveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeForm.code.trim() || !storeForm.name.trim() || storeSaving) return;
    setStoreSaving(true);
    try {
      await api.put("/api/stock/stores", {
        id: storeForm.id,
        code: storeForm.code.trim().toUpperCase(),
        name: storeForm.name.trim(),
        division: storeForm.division,
        site: storeForm.site.trim(),
        keepers: storeForm.keepers,
        active: storeForm.active,
        notes: storeForm.notes,
      });
      toast(`Store ${storeForm.code.trim().toUpperCase()} saved`);
      setStoreDrawerOpen(false);
      await loadMeta();
      void loadOverview();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setStoreSaving(false);
    }
  };

  // ------------------------------------------------------------------ Issued to me Tab state
  const [myMoves, setMyMoves] = useState<StockMoveRow[]>([]);
  const [myLoading, setMyLoading] = useState(false);

  const loadMyMoves = useCallback(async () => {
    setMyLoading(true);
    try {
      const res = await api.get<{ moves: StockMoveRow[] }>("/api/stock/my");
      setMyMoves(Array.isArray(res?.moves) ? res.moves : []);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setMyLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (activeTab === "my") void loadMyMoves();
  }, [activeTab, loadMyMoves]);

  // ------------------------------------------------------------------ Render
  if (metaLoading) {
    return (
      <div className="page st-page">
        <PageHeader title="Stores & inventory" icon="package" />
        <Skeleton cards={4} />
      </div>
    );
  }

  if (metaErr) {
    return (
      <div className="page st-page">
        <PageHeader title="Stores & inventory" icon="package" />
        <div className="glass empty err">{metaErr} <button type="button" className="btn sm" onClick={() => { setMetaLoading(true); void loadMeta(); }}>Retry</button></div>
      </div>
    );
  }

  return (
    <div className="page st-page">
      <PageHeader
        title="Stores & inventory"
        sub={
          stores.length > 0
            ? `${stores.filter(s => s.active).length} active store${stores.filter(s => s.active).length === 1 ? "" : "s"}`
            : "Warehouse stock, counts & requests"
        }
        icon="package"
        actions={
          <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
            {isKeeper && mineStores.length > 0 && activeTab !== "move" && (
              <button type="button" className="btn sm primary" onClick={() => setTab("move")}>
                <Icon name="swap" size={14} />
                <span>Move stock</span>
              </button>
            )}
            <Link to="/requests?new=stores_requisition" className="btn sm">
              <Icon name="plus" size={14} />
              <span>Request items</span>
            </Link>
          </div>
        }
      />

      {stores.length === 0 && isAdmin && (
        <section className="panel glass" style={{ display: "grid", gap: 10, justifyItems: "start" }}>
          <b style={{ fontSize: 16 }}>No stores configured yet</b>
          <p className="faint" style={{ margin: 0 }}>
            Create your first warehouse or store to start tracking stock levels, movements, and counts.
          </p>
          <button type="button" className="btn primary" onClick={openNewStore}>
            <Icon name="plus" size={15} />
            <span>Create your first store</span>
          </button>
        </section>
      )}

      {/* Tabs */}
      <nav className="st-tabs" aria-label="Stores sections">
        {visibleTabs.map(t => (
          <button
            key={t.key}
            type="button"
            className={`st-tab${activeTab === t.key ? " on" : ""}`}
            onClick={() => {
              if (t.key !== "counts") {
                const cid = openCountIdRef.current;
                if (cid && Object.keys(pendingCountRef.current).length > 0) {
                  void flushCountChanges(cid).catch(() => undefined);
                }
                setOpenCount(null);
              }
              setTab(t.key);
            }}
          >
            <Icon name={t.icon} size={15} />
            <span>{t.label}</span>
            {t.badge !== undefined && t.badge > 0 && (
              <span className={`st-tab-badge ${t.tone || ""}`}>{t.badge}</span>
            )}
          </button>
        ))}
      </nav>

      {/* ============================================================ OVERVIEW */}
      {activeTab === "overview" && (isKeeper || isAdmin) && (
        <div style={{ display: "grid", gap: 16 }}>
          {ovLoading && !overview ? (
            <Skeleton cards={4} />
          ) : overview ? (
            <>
              <div className="st-kpis">
                <button
                  type="button"
                  className="st-kpi"
                  onClick={() => {
                    setItemLowOnly(false);
                    setTab("items");
                  }}
                >
                  <small>Catalogue items</small>
                  <b>{overview.items}</b>
                  <span>Active SKUs</span>
                </button>
                <button
                  type="button"
                  className={`st-kpi${overview.low > 0 ? " warn" : ""}`}
                  onClick={() => {
                    setItemLowOnly(true);
                    setTab("items");
                  }}
                >
                  <small>Low stock</small>
                  <b>{overview.low}</b>
                  <span>At or below min</span>
                </button>
                <button
                  type="button"
                  className={`st-kpi${overview.critical_low > 0 ? " crit" : ""}`}
                  onClick={() => setTab("reorder")}
                >
                  <small>Critical low</small>
                  <b>{overview.critical_low}</b>
                  <span>Production risk</span>
                </button>
                <button type="button" className="st-kpi" onClick={() => setTab("moves")}>
                  <small>Moves today</small>
                  <b>{overview.moves_today}</b>
                  <span>Receipts & issues</span>
                </button>
                <Link to="/requests?box=todo" className={`st-kpi${overview.requests_waiting > 0 ? " warn" : ""}`}>
                  <small>Requests waiting</small>
                  <b>{overview.requests_waiting}</b>
                  <span>Stores & PPE queue →</span>
                </Link>
              </div>

              {overview.stores.length > 0 && (
                <section className="panel glass">
                  <header>
                    <h2>Stores</h2>
                    <small>{overview.stores.length} store{overview.stores.length === 1 ? "" : "s"}</small>
                  </header>
                  <div className="st-stores-grid">
                    {overview.stores.map(s => {
                      const vals = Object.entries(s.value || {});
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className="st-store-card"
                          onClick={() => {
                            setItemStore(String(s.id));
                            setItemLowOnly(false);
                            setTab("items");
                          }}
                        >
                          <div className="st-store-head">
                            <div>
                              <b style={{ fontSize: 15 }}>{s.name}</b>
                              <div className="faint" style={{ fontSize: 12 }}>
                                <span className="mono">{s.code}</span>
                                {s.site ? ` · ${s.site}` : ""}
                              </div>
                            </div>
                            {s.low > 0 && <span className="st-pill warn">{s.low} low</span>}
                          </div>
                          <div className="faint" style={{ fontSize: 13 }}>
                            <b style={{ color: "var(--st-text)" }}>{s.items}</b> item{s.items === 1 ? "" : "s"} in stock
                          </div>
                          {vals.length > 0 && (
                            <div className="st-store-vals">
                              {vals.map(([cur, v]) => (
                                <span key={cur} className="st-val-pill">
                                  {fmt(v, 2)} {cur}
                                </span>
                              ))}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <div className="st-overview-grid">
                <section className="panel glass">
                  <header>
                    <h2>Top issued (30 days)</h2>
                    <small>{overview.top_issued.length}</small>
                  </header>
                  {overview.top_issued.length === 0 ? (
                    <div className="faint">No issues recorded in the last 30 days.</div>
                  ) : (
                    <div className="st-item-list">
                      {overview.top_issued.map(it => (
                        <button
                          key={it.item_id}
                          type="button"
                          className="st-item-row"
                          onClick={() => void openItemDrawer(it.item_id)}
                        >
                          <div className="st-item-main">
                            <span className="st-item-name">{it.name}</span>
                          </div>
                          <div className="st-item-right">
                            <span className="st-qty">
                              {fmtQty(it.qty)} {it.unit}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="panel glass">
                  <header>
                    <h2>Dead stock (90+ days)</h2>
                    <small>{overview.dead_stock.length}</small>
                  </header>
                  {overview.dead_stock.length === 0 ? (
                    <div className="faint">No idle stock over 90 days.</div>
                  ) : (
                    <div className="st-item-list">
                      {overview.dead_stock.map((d, idx) => (
                        <button
                          key={`${d.item_id}-${d.store}-${idx}`}
                          type="button"
                          className="st-item-row"
                          onClick={() => void openItemDrawer(d.item_id)}
                        >
                          <div className="st-item-main">
                            <span className="st-item-name">{d.name}</span>
                            <div className="st-item-meta">
                              <span>{d.store}</span>
                              <span>Last move: {fmtDateShort(d.last_move)}</span>
                            </div>
                          </div>
                          <div className="st-item-right">
                            <span className="st-qty">
                              {fmtQty(d.qty)} {d.unit}
                            </span>
                            {d.value > 0 && (
                              <small className="faint">
                                {fmt(d.value, 2)} {d.currency}
                              </small>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="glass"><EmptyState icon="warehouse" title="No store data yet" hint="Create a store and add stock items to see live inventory figures here." /></div>
          )}
        </div>
      )}

      {/* ============================================================ ITEMS */}
      {activeTab === "items" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="st-toolbar">
            <SearchBar value={itemQ} onChange={setItemQ} placeholder="Search name, SKU, barcode or supplier…" debounce={0} className="grow" />
            <StockScanButton onCode={code => void handleItemScan(code)} className="btn sm" />
            <select
              aria-label="Filter by store"
              className="input"
              style={{ width: "auto", minWidth: 150 }}
              value={itemStore}
              onChange={e => setItemStore(e.target.value)}
            >
              <option value="">All stores</option>
              {stores.map(s => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`st-chip warn${itemLowOnly ? " on" : ""}`}
              aria-pressed={itemLowOnly}
              onClick={() => setItemLowOnly(v => !v)}
            >
              <Icon name="alert" size={14} />
              <span>Low only</span>
            </button>
            {isAdmin && (
              <>
                <button type="button" className="btn sm primary" onClick={openNewItem}>
                  <Icon name="plus" size={14} />
                  <span>New item</span>
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    setImportRes(null);
                    setImportOpen(true);
                  }}
                >
                  <Icon name="upload" size={14} />
                  <span>Import CSV</span>
                </button>
              </>
            )}
            {(isAdmin || isKeeper) && (
              <a className="btn sm" href="/app/api/stock/export.csv" download>
                <Icon name="download" size={14} />
                <span>Export</span>
              </a>
            )}
          </div>

          <div className="st-chips" role="group" aria-label="Filter by category">
            <button
              type="button"
              className={`st-chip${itemCat === "" ? " on" : ""}`}
              onClick={() => setItemCat("")}
            >
              All
            </button>
            {(meta?.categories || []).map(cat => (
              <button
                key={cat}
                type="button"
                className={`st-chip${itemCat === cat ? " on" : ""}`}
                onClick={() => setItemCat(itemCat === cat ? "" : cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          {itemsLoading && items.length === 0 ? (
            <Skeleton rows={6} />
          ) : items.length === 0 ? (
            <div className="glass"><EmptyState icon="package" title="No matching items found" hint="Try clearing your search, store, or category filter." /></div>
          ) : (
            <div className="st-item-list">
              {items.map(it => (
                <button
                  key={it.id}
                  type="button"
                  className={`st-item-row${it.low && it.critical ? " crit" : it.low ? " low" : ""}`}
                  onClick={() => void openItemDrawer(it.id)}
                >
                  <div className="st-item-main">
                    <div className="st-item-head">
                      <span className="st-item-name">{it.name}</span>
                      {it.critical && <span className="st-pill crit">Critical</span>}
                      {it.low && <span className="st-pill warn">Low</span>}
                    </div>
                    <div className="st-item-meta">
                      <span className="mono">{it.sku}</span>
                      <span>{it.category}</span>
                      {it.supplier && <span>{it.supplier}</span>}
                      {it.levels.length > 0 && (
                        <span>
                          {it.levels.map(l => `${l.store}: ${fmtQty(l.qty)}${l.bin ? ` (${l.bin})` : ""}`).join(" · ")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="st-item-right">
                    <span className="st-qty">
                      {fmtQty(it.total)} {it.unit}
                    </span>
                    {itemsCost && it.value !== undefined && (
                      <small className="faint">
                        {fmt(it.value, 2)} {it.currency || "AED"}
                      </small>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ MOVE STOCK */}
      {activeTab === "move" && isKeeper && mineStores.length > 0 && (
        <section className="panel glass" style={{ maxWidth: 820 }}>
          <header>
            <h2>Move stock</h2>
            <small>Post a receipt, issue, return, transfer or adjustment</small>
          </header>
          <form onSubmit={submitMove} className="st-form">
            <div className="st-field">
              <span className="st-field-lbl">Movement type</span>
              <div className="st-seg" role="group" aria-label="Movement type">
                {(
                  [
                    ["receive", "Receive", "ok", "download"],
                    ["issue", "Issue", "crit", "upload"],
                    ["return", "Return", "ok", "undo"],
                    ["transfer", "Transfer", "", "swap"],
                    ["adjust", "Adjust", "warn", "sliders"],
                  ] as [MoveKind, string, string, string][]
                ).map(([k, lbl, tone, ic]) => (
                  <button
                    key={k}
                    type="button"
                    className={`st-seg-btn${moveKind === k ? ` on ${tone}` : ""}`}
                    onClick={() => {
                      setMoveKind(k);
                      setMoveErr("");
                    }}
                  >
                    <Icon name={ic} size={16} />
                    <span>{lbl}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-mv-store">
                  {moveKind === "transfer" ? "From store" : "Store"}
                </label>
                <select
                  id="st-mv-store"
                  className="input"
                  value={String(moveStoreId)}
                  onChange={e => {
                    const nextStore = Number(e.target.value);
                    setMoveStoreId(nextStore);
                    setMoveLines(prev => prev.map(x => ({ ...x, available: undefined })));
                    setMoveErr("");
                  }}
                >
                  {mineStores.map(s => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>

              {moveKind === "transfer" && (
                <div className="st-field">
                  <label className="st-field-lbl" htmlFor="st-mv-to">
                    To store
                  </label>
                  <select
                    id="st-mv-to"
                    className="input"
                    value={String(moveToStoreId)}
                    onChange={e => setMoveToStoreId(Number(e.target.value))}
                  >
                    {stores
                      .filter(s => s.active && s.id !== moveStoreId)
                      .map(s => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {moveKind === "adjust" && (
                <div className="st-field">
                  <span className="st-field-lbl">Direction</span>
                  <div className="st-seg">
                    <button
                      type="button"
                      className={`st-seg-btn${moveDir === "in" ? " on ok" : ""}`}
                      onClick={() => setMoveDir("in")}
                    >
                      + Add (in)
                    </button>
                    <button
                      type="button"
                      className={`st-seg-btn${moveDir === "out" ? " on crit" : ""}`}
                      onClick={() => setMoveDir("out")}
                    >
                      − Remove (out)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Lines */}
            <div className="st-field">
              <span className="st-field-lbl">Items *</span>
              <div className="st-lines">
                {moveLines.length > 0 && (
                  <div className="st-lines-list">
                    {moveLines.map((ln, idx) => (
                      <div key={ln.item_id} className="st-line-row">
                        <div className="st-line-info">
                          <b>{ln.name}</b>
                          <small className="faint">
                            <span className="mono">{ln.sku}</span> · {ln.unit}
                            {ln.available !== undefined ? ` · ${fmtQty(ln.available)} in store` : ""}
                          </small>
                        </div>
                        {moveKind === "receive" && (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            aria-label={`Unit cost for ${ln.name}`}
                            className="input"
                            style={{ width: 108 }}
                            placeholder="Unit cost"
                            value={ln.unit_cost}
                            onChange={e =>
                              setMoveLines(prev =>
                                prev.map((x, i) => (i === idx ? { ...x, unit_cost: e.target.value } : x)),
                              )
                            }
                          />
                        )}
                        <div className="st-stepper">
                          <button
                            type="button"
                            className="st-step-btn"
                            aria-label={`Decrease ${ln.name}`}
                            onClick={() =>
                              setMoveLines(prev =>
                                prev.map((x, i) => {
                                  if (i !== idx) return x;
                                  const nextQty = Math.max(1, Math.round((x.qty - 1) * 10000) / 10000);
                                  return { ...x, qty: nextQty, qtyText: String(nextQty) };
                                }),
                              )
                            }
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            aria-label={`Quantity for ${ln.name}`}
                            className="input st-step-in"
                            value={ln.qtyText !== undefined ? ln.qtyText : String(ln.qty)}
                            onChange={e => {
                              const raw = e.target.value;
                              const n = Number(raw);
                              setMoveLines(prev =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? { ...x, qtyText: raw, ...(Number.isFinite(n) && n > 0 ? { qty: n } : {}) }
                                    : x,
                                ),
                              );
                            }}
                          />
                          <button
                            type="button"
                            className="st-step-btn"
                            aria-label={`Increase ${ln.name}`}
                            onClick={() =>
                              setMoveLines(prev =>
                                prev.map((x, i) => {
                                  if (i !== idx) return x;
                                  const nextQty = Math.round((x.qty + 1) * 10000) / 10000;
                                  return { ...x, qty: nextQty, qtyText: String(nextQty) };
                                }),
                              )
                            }
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          className="ib sm"
                          aria-label={`Remove ${ln.name}`}
                          onClick={() => setMoveLines(prev => prev.filter((_, i) => i !== idx))}
                        >
                          <Icon name="x" size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setMovePickQ("");
                      setMovePickerOpen(true);
                    }}
                  >
                    <Icon name="plus" size={15} />
                    <span>Add item</span>
                  </button>
                  <StockScanButton onCode={code => void handleMoveScan(code)} className="btn" />
                </div>
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-mv-ref">
                  Reference (PO / GRN / Request ref)
                </label>
                <input
                  id="st-mv-ref"
                  className="input"
                  maxLength={64}
                  placeholder="e.g. PO-1042 or SR-2026-0012"
                  value={moveRef}
                  onChange={e => setMoveRef(e.target.value)}
                />
              </div>

              {(moveKind === "issue" || moveKind === "return") && (
                <div className="st-field">
                  <span className="st-field-lbl">
                    {moveKind === "issue" ? "Issued to" : "Returned by"}
                  </span>
                  <WfPersonPicker
                    value={movePerson}
                    onChange={u => setMovePerson(u)}
                    placeholder="Search colleague…"
                  />
                </div>
              )}
            </div>

            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-mv-note">
                {moveKind === "adjust" ? "Reason (required) *" : "Note (optional)"}
              </label>
              <textarea
                id="st-mv-note"
                className="input"
                rows={2}
                maxLength={2000}
                placeholder={
                  moveKind === "adjust"
                    ? "Damaged, expired, found during check…"
                    : "Optional remarks…"
                }
                value={moveNote}
                onChange={e => setMoveNote(e.target.value)}
              />
            </div>

            {moveErr && (
              <div className="st-alert" role="alert">
                <Icon name="alert" size={17} />
                <span>{moveErr}</span>
              </div>
            )}

            <div className="row-flex" style={{ gap: 10 }}>
              <button type="submit" className="btn primary" disabled={moveBusy || moveLines.length === 0}>
                <Icon name="check" size={16} />
                <span>{moveBusy ? "Posting…" : "Post movement"}</span>
              </button>
              {moveLines.length > 0 && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setMoveLines([]);
                    setMoveErr("");
                  }}
                >
                  Clear lines
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {/* ============================================================ REORDER */}
      {activeTab === "reorder" && isKeeper && (
        <div style={{ display: "grid", gap: 16 }}>
          {reorderLoading && reorderItems.length === 0 ? (
            <Skeleton rows={5} />
          ) : reorderGroups.length === 0 ? (
            <div className="glass"><EmptyState icon="check" title="Stock levels look healthy" hint="All tracked items are currently above their reorder points." /></div>
          ) : (
            reorderGroups.map(group => {
              const selectedCount = group.rows.filter(r => reorderSel[`${r.store_id}:${r.item_id}`]).length;
              return (
                <section key={group.store_id} className="panel glass">
                  <header style={{ flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <h2>{group.store}</h2>
                      <small>
                        {group.site ? `${group.site} · ` : ""}
                        {group.rows.length} item{group.rows.length === 1 ? "" : "s"} to reorder
                      </small>
                    </div>
                    <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          const allSelected = selectedCount === group.rows.length;
                          setReorderSel(prev => {
                            const next = { ...prev };
                            for (const r of group.rows) {
                              next[`${r.store_id}:${r.item_id}`] = !allSelected;
                            }
                            return next;
                          });
                        }}
                      >
                        {selectedCount === group.rows.length ? "Clear" : "Select all"}
                      </button>
                      <button
                        type="button"
                        className="btn sm primary"
                        disabled={selectedCount === 0}
                        onClick={() => openPrDialog(group)}
                      >
                        <Icon name="shopping-cart" size={14} />
                        <span>Raise purchase request{selectedCount > 0 ? ` (${selectedCount})` : ""}</span>
                      </button>
                    </div>
                  </header>

                  <div className="st-item-list">
                    {group.rows.map(r => {
                      const k = `${r.store_id}:${r.item_id}`;
                      const checked = Boolean(reorderSel[k]);
                      return (
                        <div key={k} className={`st-reorder-row${checked ? " on" : ""}`}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.name}`}
                            checked={checked}
                            onChange={e => setReorderSel(prev => ({ ...prev, [k]: e.target.checked }))}
                          />
                          <div className="st-item-main">
                            <div className="st-item-head">
                              <button
                                type="button"
                                style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 650, color: "inherit", cursor: "pointer", textAlign: "left" }}
                                onClick={() => void openItemDrawer(r.item_id)}
                              >
                                {r.name}
                              </button>
                              {r.critical && <span className="st-pill crit">Critical</span>}
                            </div>
                            <div className="st-item-meta">
                              <span className="mono">{r.sku}</span>
                              <span>
                                Stock: <b>{fmtQty(r.qty)}</b> / min {fmtQty(r.min_qty)} {r.unit}
                              </span>
                              <span>
                                {r.days_left !== null ? `~${fmtQty(r.days_left)} d left` : "No 90d usage"}
                              </span>
                              {r.supplier && <span>{r.supplier}</span>}
                              {r.on_order.length > 0 && (
                                <span style={{ color: "var(--st-accent-ink, var(--st-accent))" }}>
                                  On order: {r.on_order.join(", ")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="st-reorder-qty">
                            <label className="faint" htmlFor={`ro-q-${k}`} style={{ fontSize: 12 }}>
                              Order ({r.unit})
                            </label>
                            <input
                              id={`ro-q-${k}`}
                              type="number"
                              min="0.01"
                              step="any"
                              className="input"
                              style={{ width: 92, textAlign: "center", fontFamily: "var(--nx-mono, monospace)", fontWeight: 700 }}
                              value={reorderQty[k] ?? String(r.suggest)}
                              onChange={e => setReorderQty(prev => ({ ...prev, [k]: e.target.value }))}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* ============================================================ COUNTS */}
      {activeTab === "counts" && isKeeper && (
        <div style={{ display: "grid", gap: 16 }}>
          {openCount ? (
            <section className="panel glass" style={{ display: "grid", gap: 14 }}>
              <header style={{ flexWrap: "wrap", gap: 10 }}>
                <div className="row-flex" style={{ gap: 10 }}>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={async () => {
                      if (openCount.status === "open") {
                        await flushCountChanges(openCount.id).catch(() => undefined);
                      }
                      setOpenCount(null);
                      void loadCounts();
                    }}
                  >
                    <Icon name="arrow-left" size={14} />
                    <span>All counts</span>
                  </button>
                  <div>
                    <h2 style={{ margin: 0 }}>
                      Count #{openCount.id} · {openCount.store}
                    </h2>
                    <small>
                      {openCount.scope || "All categories"} · Started by {openCount.created_by} on{" "}
                      {fmtDt(openCount.created_at)}
                    </small>
                  </div>
                </div>
                <div className="row-flex" style={{ gap: 8 }}>
                  <span className={`st-pill ${openCount.status}`}>{openCount.status}</span>
                  {openCount.status === "open" && countSaveState && (
                    <span className="faint" style={{ fontSize: 12.5 }}>
                      {countSaveState === "saving"
                        ? "Saving…"
                        : countSaveState === "saved"
                          ? "Saved"
                          : "Save error"}
                    </span>
                  )}
                </div>
              </header>

              {/* Progress bar */}
              <div style={{ display: "grid", gap: 6 }}>
                <div className="row-flex" style={{ justifyContent: "space-between", fontSize: 13 }}>
                  <span>
                    Counted <b>{openCount.lines_counted}</b> of <b>{openCount.lines_total}</b> items
                  </span>
                  <span className="mono">
                    {openCount.lines_total > 0
                      ? Math.round((openCount.lines_counted / openCount.lines_total) * 100)
                      : 0}
                    %
                  </span>
                </div>
                <div className="st-count-bar">
                  <div
                    className="st-count-fill"
                    style={{
                      width: `${
                        openCount.lines_total > 0
                          ? Math.min(100, (openCount.lines_counted / openCount.lines_total) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>

              {openCount.status === "open" && (
                <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn primary" onClick={() => setCloseConfirm("close")}>
                    <Icon name="check" size={15} />
                    <span>Close and post differences</span>
                  </button>
                  <button type="button" className="btn danger" onClick={() => setCloseConfirm("cancel")}>
                    <Icon name="x" size={15} />
                    <span>Cancel count</span>
                  </button>
                </div>
              )}

              {countLoading ? (
                <Skeleton rows={6} />
              ) : openCount.lines.length === 0 ? (
                <div className="faint">No items in this count scope.</div>
              ) : (
                <div className="st-count-list">
                  {openCount.lines.map(ln => {
                    const diffClass =
                      ln.diff === null || ln.diff === 0 ? "" : ln.diff > 0 ? " diff-pos" : " diff-neg";
                    return (
                      <div key={ln.item_id} className={`st-count-row${diffClass}`}>
                        <div className="st-item-main">
                          <div className="st-item-head">
                            {ln.bin && <span className="st-pill info">Bin {ln.bin}</span>}
                            <span className="st-item-name">{ln.name}</span>
                          </div>
                          <div className="st-item-meta">
                            <span className="mono">{ln.sku}</span>
                            <span>
                              Expected: <b>{fmtQty(ln.expected)}</b> {ln.unit}
                            </span>
                            {ln.diff !== null && (
                              <span
                                style={{
                                  fontWeight: 700,
                                  color:
                                    ln.diff === 0
                                      ? "var(--st-ok)"
                                      : ln.diff > 0
                                        ? "var(--st-ok)"
                                        : "var(--st-crit)",
                                }}
                              >
                                Diff: {ln.diff > 0 ? `+${fmtQty(ln.diff)}` : fmtQty(ln.diff)} {ln.unit}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="row-flex" style={{ gap: 8, alignItems: "center" }}>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            disabled={openCount.status !== "open"}
                            aria-label={`Counted quantity for ${ln.name}`}
                            className="input st-count-input"
                            placeholder="—"
                            value={ln.counted === null || ln.counted === undefined ? "" : String(ln.counted)}
                            onChange={e => updateCountLine(ln.item_id, e.target.value)}
                          />
                          <span className="faint" style={{ minWidth: 32 }}>
                            {ln.unit}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <>
              {mineStores.length > 0 && (
                <section className="panel glass">
                  <header>
                    <h2>Start stock count</h2>
                    <small>Snapshot expected quantities and count by bin</small>
                  </header>
                  <form onSubmit={startNewCount} className="row-flex" style={{ gap: 10, flexWrap: "wrap", alignItems: "end" }}>
                    <div className="st-field" style={{ flex: "1 1 190px" }}>
                      <label className="st-field-lbl" htmlFor="st-cnt-store">
                        Store
                      </label>
                      <select
                        id="st-cnt-store"
                        className="input"
                        value={String(countStoreId)}
                        onChange={e => setCountStoreId(Number(e.target.value))}
                      >
                        {mineStores.map(s => (
                          <option key={s.id} value={String(s.id)}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="st-field" style={{ flex: "1 1 190px" }}>
                      <label className="st-field-lbl" htmlFor="st-cnt-cat">
                        Category (optional)
                      </label>
                      <select
                        id="st-cnt-cat"
                        className="input"
                        value={countCategory}
                        onChange={e => setCountCategory(e.target.value)}
                      >
                        <option value="">All categories</option>
                        {(meta?.categories || []).map(c => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button type="submit" className="btn primary" disabled={startingCount || !countStoreId}>
                      <Icon name="clipboard-check" size={15} />
                      <span>{startingCount ? "Starting…" : "Start count"}</span>
                    </button>
                  </form>
                </section>
              )}

              <section className="panel glass">
                <header>
                  <h2>Stock counts</h2>
                  <small>{countsList.length}</small>
                </header>
                {countsLoading && countsList.length === 0 ? (
                  <Skeleton rows={4} />
                ) : countsList.length === 0 ? (
                  <div className="faint">No stock counts yet.</div>
                ) : (
                  <div className="st-item-list">
                    {countsList.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        className="st-item-row"
                        onClick={() => void loadCountDetail(c.id)}
                      >
                        <div className="st-item-main">
                          <div className="st-item-head">
                            <span className="st-item-name">
                              Count #{c.id} · {c.store}
                            </span>
                            <span className={`st-pill ${c.status}`}>{c.status}</span>
                          </div>
                          <div className="st-item-meta">
                            <span>{c.scope || "All categories"}</span>
                            <span>By {c.created_by}</span>
                            <span>{fmtDt(c.created_at)}</span>
                          </div>
                        </div>
                        <div className="st-item-right">
                          <span className="st-qty">
                            {c.lines_counted}/{c.lines_total}
                          </span>
                          <small className="faint">counted</small>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ============================================================ MOVEMENTS */}
      {activeTab === "moves" && isKeeper && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="st-toolbar">
            <select
              aria-label="Store filter"
              className="input"
              style={{ width: "auto", minWidth: 150 }}
              value={mvStore}
              onChange={e => setMvStore(e.target.value)}
            >
              <option value="">All my stores</option>
              {mineStores.map(s => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
            <select
              aria-label="Movement kind filter"
              className="input"
              style={{ width: "auto", minWidth: 140 }}
              value={mvKind}
              onChange={e => setMvKind(e.target.value)}
            >
              <option value="">All types</option>
              {Object.entries(meta?.kinds || {}).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
            <select
              aria-label="Days filter"
              className="input"
              style={{ width: "auto" }}
              value={mvDays}
              onChange={e => setMvDays(e.target.value)}
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="365">Last 365 days</option>
            </select>
            <div className="wf-search" style={{ minWidth: 180 }}>
              <Icon name="search" size={15} />
              <input
                placeholder="Filter by reference…"
                value={mvRef}
                onChange={e => setMvRef(e.target.value)}
              />
            </div>
          </div>

          {mvLoading && mvRows.length === 0 ? (
            <Skeleton rows={6} />
          ) : mvRows.length === 0 ? (
            <div className="glass"><EmptyState icon="package" title="No movements match this filter" hint="Try widening the date range or clearing the store filter." /></div>
          ) : (
            <div className="panel glass st-table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Type</th>
                    <th>Item</th>
                    <th>Store</th>
                    <th>Qty</th>
                    <th>Bal</th>
                    <th>Ref</th>
                    <th>Person</th>
                    <th>By</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {mvRows.map(m => (
                    <tr key={m.id}>
                      <td style={{ whiteSpace: "nowrap" }}>{fmtDt(m.at)}</td>
                      <td>
                        <span className={`st-pill ${m.kind}`}>{m.kind_label}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 600, color: "inherit", cursor: "pointer", textAlign: "left" }}
                          onClick={() => void openItemDrawer(m.item_id)}
                        >
                          {m.item}
                        </button>
                        {m.sku && (
                          <div className="faint mono" style={{ fontSize: 11.5 }}>
                            {m.sku}
                          </div>
                        )}
                      </td>
                      <td>{m.store}</td>
                      <td
                        className="mono"
                        style={{
                          fontWeight: 700,
                          color: m.qty >= 0 ? "var(--st-ok)" : "var(--st-crit)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {m.qty > 0 ? `+${fmtQty(m.qty)}` : fmtQty(m.qty)} {m.unit}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {fmtQty(m.balance)} {m.unit}
                      </td>
                      <td className="mono">{m.ref || "—"}</td>
                      <td>{m.person || "—"}</td>
                      <td className="faint">{m.by}</td>
                      <td style={{ maxWidth: 220 }}>{m.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ STORES (Admin) */}
      {activeTab === "stores" && isAdmin && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="row-flex" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <div className="faint" style={{ fontSize: 13 }}>
              {stores.length} store{stores.length === 1 ? "" : "s"}
            </div>
            <button type="button" className="btn sm primary" onClick={openNewStore}>
              <Icon name="plus" size={14} />
              <span>New store</span>
            </button>
          </div>

          {stores.length === 0 ? (
            <div className="glass"><EmptyState icon="warehouse" title="No stores yet" hint='Click "New store" above to set up your first warehouse or store.' /></div>
          ) : (
            <div className="st-item-list">
              {stores.map(s => (
                <button key={s.id} type="button" className="st-item-row" onClick={() => openEditStore(s)}>
                  <div className="st-item-main">
                    <div className="st-item-head">
                      <span className="st-item-name">{s.name}</span>
                      <span className="st-pill info mono">{s.code}</span>
                      <span className={`st-pill ${s.active ? "ok" : "muted"}`}>
                        {s.active ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <div className="st-item-meta">
                      {s.division && <span>{meta?.divisions?.find(d => d.key === s.division)?.name || s.division}</span>}
                      {s.site && <span>Site: {s.site}</span>}
                      <span>
                        Keepers: {s.keepers.length > 0 ? s.keepers.join(", ") : "Admins only"}
                      </span>
                      {s.notes && <span>{s.notes}</span>}
                    </div>
                  </div>
                  <div className="st-item-right">
                    <Icon name="pencil" size={16} />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ ISSUED TO ME */}
      {activeTab === "my" && (
        <div style={{ display: "grid", gap: 12 }}>
          {myLoading && myMoves.length === 0 ? (
            <Skeleton rows={5} />
          ) : myMoves.length === 0 ? (
            <div className="glass"><EmptyState icon="package" title="Nothing issued to you yet" hint="Items checked out to your name from stores will appear here." /></div>
          ) : (
            <div className="st-item-list">
              {myMoves.map(m => (
                <div key={m.id} className="st-item-row" style={{ cursor: "default" }}>
                  <div className="st-item-main">
                    <div className="st-item-head">
                      <span className="st-item-name">{m.item}</span>
                      <span className={`st-pill ${m.kind}`}>{m.kind_label}</span>
                    </div>
                    <div className="st-item-meta">
                      {m.sku && <span className="mono">{m.sku}</span>}
                      <span>{m.store}</span>
                      <span>{fmtDt(m.at)}</span>
                      {m.ref && <span className="mono">Ref: {m.ref}</span>}
                      {m.note && <span>{m.note}</span>}
                    </div>
                  </div>
                  <div className="st-item-right">
                    <span
                      className="st-qty"
                      style={{ color: m.kind === "return" ? "var(--st-ok)" : "var(--st-text)" }}
                    >
                      {fmtQty(Math.abs(m.qty))} {m.unit}
                    </span>
                    <small className="faint">by {m.by}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ ITEM DETAIL DRAWER */}
      {itemDrawerId !== null && (
        <Drawer
          wide
          title={itemDetail ? itemDetail.name : "Item details"}
          sub={
            itemDetail ? (
              <span>
                <span className="mono">{itemDetail.sku}</span> · {itemDetail.category} · {itemDetail.unit}
              </span>
            ) : undefined
          }
          onClose={() => setItemDrawerId(null)}
          footer={
            <div className="row-flex" style={{ justifyContent: "space-between", width: "100%" }}>
              {isAdmin && itemDetail ? (
                <button type="button" className="btn" onClick={() => openEditItem(itemDetail)}>
                  <Icon name="pencil" size={14} />
                  <span>Edit item</span>
                </button>
              ) : (
                <span />
              )}
              <button type="button" className="btn" onClick={() => setItemDrawerId(null)}>
                Close
              </button>
            </div>
          }
        >
          {itemDetailLoading || !itemDetail ? (
            <Skeleton rows={6} />
          ) : (
            <div style={{ display: "grid", gap: 16 }}>
              <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
                {itemDetail.critical && <span className="st-pill crit">Critical</span>}
                {itemDetail.low && <span className="st-pill warn">Low stock</span>}
                {itemDetail.archived && <span className="st-pill muted">Archived</span>}
                {itemDetail.barcode && <span className="st-pill mono">Barcode: {itemDetail.barcode}</span>}
                {itemDetail.supplier && <span className="st-pill">Supplier: {itemDetail.supplier}</span>}
              </div>

              <div className="st-kpis">
                <div className="st-kpi">
                  <small>Total stock</small>
                  <b>
                    {fmtQty(itemDetail.total)} <span style={{ fontSize: 13 }}>{itemDetail.unit}</span>
                  </b>
                  <span>Default min {fmtQty(itemDetail.min_qty)}</span>
                </div>
                <div className="st-kpi">
                  <small>Used (90 days)</small>
                  <b>{fmtQty(itemDetail.used_90d)}</b>
                  <span>~{fmtQty(itemDetail.per_month)} / month</span>
                </div>
                <div className="st-kpi">
                  <small>Stock cover</small>
                  <b>{itemDetail.cover_days != null ? `${fmtQty(itemDetail.cover_days)}d` : "—"}</b>
                  <span>At 90d issue rate</span>
                </div>
                {itemDetail.unit_cost !== undefined && (
                  <div className="st-kpi">
                    <small>Value</small>
                    <b>{fmt(itemDetail.value ?? 0, 2)}</b>
                    <span>
                      {fmt(itemDetail.unit_cost, 2)} {itemDetail.currency || "AED"} / {itemDetail.unit}
                    </span>
                  </div>
                )}
              </div>

              {itemDetail.notes && (
                <div className="faint" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                  {itemDetail.notes}
                </div>
              )}

              {/* Levels per store */}
              <section style={{ display: "grid", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Stock by store</h3>
                {stores.length === 0 ? (
                  <div className="faint">No stores configured.</div>
                ) : (
                  <div className="st-item-list">
                    {stores
                      .filter(s => s.mine || itemDetail.levels.some(l => l.store_id === s.id))
                      .map(s => {
                        const lv = itemDetail.levels.find(l => l.store_id === s.id);
                        const qty = lv?.qty ?? 0;
                        const ed = levelEdits[s.id] || {
                          bin: lv?.bin || "",
                          min_qty: lv ? String(lv.min_qty) : String(itemDetail.min_qty ?? 0),
                        };
                        return (
                          <div key={s.id} className="st-line-row" style={{ background: "var(--st-card)" }}>
                            <div className="st-line-info">
                              <div className="row-flex" style={{ gap: 6 }}>
                                <b>{s.name}</b>
                                {lv?.low && <span className="st-pill warn">Low</span>}
                              </div>
                              <small className="faint">
                                Qty: <b style={{ color: "var(--st-text)" }}>{fmtQty(qty)}</b> {itemDetail.unit}
                                {!s.mine && lv?.bin ? ` · Bin ${lv.bin}` : ""}
                                {!s.mine && lv ? ` · Min ${fmtQty(lv.min_qty)}` : ""}
                              </small>
                            </div>
                            {s.mine && (
                              <div className="row-flex" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                                <input
                                  className="input"
                                  style={{ width: 92, minHeight: 36 }}
                                  placeholder="Bin"
                                  aria-label={`Bin in ${s.name}`}
                                  value={ed.bin}
                                  onChange={e =>
                                    setLevelEdits(prev => ({
                                      ...prev,
                                      [s.id]: { ...ed, bin: e.target.value },
                                    }))
                                  }
                                />
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  className="input"
                                  style={{ width: 84, minHeight: 36 }}
                                  placeholder="Min"
                                  aria-label={`Min qty in ${s.name}`}
                                  value={ed.min_qty}
                                  onChange={e =>
                                    setLevelEdits(prev => ({
                                      ...prev,
                                      [s.id]: { ...ed, min_qty: e.target.value },
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={levelSaving !== null}
                                  onClick={() => void saveLevel(s.id)}
                                >
                                  {levelSaving === s.id ? "Saving…" : "Save"}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </section>

              {/* Movement history */}
              <section style={{ display: "grid", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Recent movements</h3>
                {itemDetail.moves.length === 0 ? (
                  <div className="faint">No movements recorded yet.</div>
                ) : (
                  <div className="st-item-list">
                    {itemDetail.moves.map(m => (
                      <div key={m.id} className="st-line-row" style={{ background: "var(--st-card)" }}>
                        <div className="st-line-info">
                          <div className="row-flex" style={{ gap: 6 }}>
                            <span className={`st-pill ${m.kind}`}>{m.kind_label}</span>
                            <b>{m.store}</b>
                          </div>
                          <small className="faint">
                            {fmtDt(m.at)} · by {m.by}
                            {m.person ? ` · ${m.person}` : ""}
                            {m.ref ? ` · ${m.ref}` : ""}
                            {m.note ? ` · ${m.note}` : ""}
                          </small>
                        </div>
                        <div className="st-item-right">
                          <span
                            className="st-qty"
                            style={{ color: m.qty >= 0 ? "var(--st-ok)" : "var(--st-crit)" }}
                          >
                            {m.qty > 0 ? `+${fmtQty(m.qty)}` : fmtQty(m.qty)} {itemDetail.unit}
                          </span>
                          <small className="faint">bal {fmtQty(m.balance)}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </Drawer>
      )}

      {/* ============================================================ MOVE PICKER MODAL */}
      {movePickerOpen && (
        <Modal
          title="Add item to movement"
          width={560}
          onClose={() => setMovePickerOpen(false)}
          footer={
            <button type="button" className="btn" onClick={() => setMovePickerOpen(false)}>
              Close
            </button>
          }
        >
          <div className="st-form">
            <div className="wf-search">
              <Icon name="search" size={15} />
              <input
                autoFocus
                placeholder="Search by item name, SKU or barcode…"
                value={movePickQ}
                onChange={e => setMovePickQ(e.target.value)}
              />
            </div>
            <div className="st-pick-list">
              {movePickLoading && movePickHits.length === 0 ? (
                <div style={{ padding: 14 }}>
                  <Skeleton rows={4} />
                </div>
              ) : movePickHits.length === 0 ? (
                <div className="faint" style={{ padding: 14, textAlign: "center" }}>
                  No matching items.
                </div>
              ) : (
                movePickHits.map(it => {
                  const lv = (it.levels || []).find(l => l.store_id === moveStoreId);
                  const qty = lv?.qty ?? 0;
                  return (
                    <button
                      key={it.id}
                      type="button"
                      className="st-pick-row"
                      onClick={() => {
                        addMoveLine(it);
                        setMovePickerOpen(false);
                      }}
                    >
                      <div className="st-pick-main">
                        <b>{it.name}</b>
                        <small>
                          <span className="mono">{it.sku}</span> · {it.category}
                          {lv?.bin ? ` · Bin ${lv.bin}` : ""}
                        </small>
                      </div>
                      <span className={`st-avail ${qty > 0 ? "ok" : "zero"}`}>
                        {qty > 0 ? `${fmtQty(qty)} ${it.unit}` : "0 in store"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* ============================================================ ADMIN ITEM FORM MODAL */}
      {itemFormOpen && (
        <Modal
          title={itemForm.id ? "Edit catalogue item" : "New catalogue item"}
          width={620}
          onClose={() => { if (!itemSaving) setItemFormOpen(false); }}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setItemFormOpen(false)} disabled={itemSaving}>
                Cancel
              </button>
              <button type="submit" form="st-item-form" className="btn primary" disabled={itemSaving || !itemForm.name.trim()}>
                {itemSaving ? "Saving…" : "Save item"}
              </button>
            </>
          }
        >
          <form id="st-item-form" onSubmit={saveItemForm} className="st-form">
            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-division">Division *</label>
                <select id="st-it-division" className="input" required value={itemForm.division} onChange={e => setItemForm(f => ({ ...f, division: e.target.value }))}>
                  <option value="">Choose the division…</option>
                  {(meta?.divisions || []).map(d => <option key={d.key} value={d.key}>{d.name}</option>)}
                </select>
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-name">
                  Name *
                </label>
                <input
                  id="st-it-name"
                  className="input"
                  required
                  maxLength={256}
                  value={itemForm.name}
                  onChange={e => setItemForm(f => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-sku">
                  SKU (auto if blank)
                </label>
                <input
                  id="st-it-sku"
                  className="input mono"
                  maxLength={48}
                  placeholder="Auto-generated"
                  value={itemForm.sku}
                  onChange={e => setItemForm(f => ({ ...f, sku: e.target.value }))}
                />
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-cat">
                  Category
                </label>
                <select
                  id="st-it-cat"
                  className="input"
                  value={itemForm.category}
                  onChange={e => setItemForm(f => ({ ...f, category: e.target.value }))}
                >
                  {(meta?.categories || ["Other"]).map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-unit">
                  Unit
                </label>
                <select
                  id="st-it-unit"
                  className="input"
                  value={itemForm.unit}
                  onChange={e => setItemForm(f => ({ ...f, unit: e.target.value }))}
                >
                  {(meta?.units || ["pcs"]).map(u => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-bc">
                  Barcode
                </label>
                <div className="row-flex" style={{ gap: 6 }}>
                  <input
                    id="st-it-bc"
                    className="input mono"
                    maxLength={64}
                    value={itemForm.barcode}
                    onChange={e => setItemForm(f => ({ ...f, barcode: e.target.value }))}
                  />
                  <StockScanButton
                    label=""
                    className="btn sm"
                    onCode={code => setItemForm(f => ({ ...f, barcode: code }))}
                  />
                </div>
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-sup">
                  Supplier
                </label>
                <input
                  id="st-it-sup"
                  className="input"
                  maxLength={200}
                  value={itemForm.supplier}
                  onChange={e => setItemForm(f => ({ ...f, supplier: e.target.value }))}
                />
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-min">
                  Min qty (reorder point)
                </label>
                <input
                  id="st-it-min"
                  type="number"
                  min="0"
                  step="any"
                  className="input"
                  value={itemForm.min_qty}
                  onChange={e => setItemForm(f => ({ ...f, min_qty: e.target.value }))}
                />
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-ro">
                  Default reorder qty
                </label>
                <input
                  id="st-it-ro"
                  type="number"
                  min="0"
                  step="any"
                  className="input"
                  value={itemForm.reorder_qty}
                  onChange={e => setItemForm(f => ({ ...f, reorder_qty: e.target.value }))}
                />
              </div>
            </div>

            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-cost">
                  Unit cost
                </label>
                <input
                  id="st-it-cost"
                  type="number"
                  min="0"
                  step="any"
                  className="input"
                  value={itemForm.unit_cost}
                  onChange={e => setItemForm(f => ({ ...f, unit_cost: e.target.value }))}
                />
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-it-cur">
                  Currency
                </label>
                <input
                  id="st-it-cur"
                  list="st-currency-list"
                  className="input mono"
                  maxLength={3}
                  value={itemForm.currency}
                  onChange={e => setItemForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))}
                />
                <datalist id="st-currency-list">
                  {CURRENCIES.map(c => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="row-flex" style={{ gap: 16, flexWrap: "wrap" }}>
              <label className="wf-check">
                <input
                  type="checkbox"
                  checked={itemForm.critical}
                  onChange={e => setItemForm(f => ({ ...f, critical: e.target.checked }))}
                />
                <span>Critical item (production stops without it)</span>
              </label>
              {itemForm.id !== null && (
                <label className="wf-check">
                  <input
                    type="checkbox"
                    checked={itemForm.archived}
                    onChange={e => setItemForm(f => ({ ...f, archived: e.target.checked }))}
                  />
                  <span>Archived</span>
                </label>
              )}
            </div>

            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-it-notes">
                Notes
              </label>
              <textarea
                id="st-it-notes"
                className="input"
                rows={3}
                maxLength={4000}
                value={itemForm.notes}
                onChange={e => setItemForm(f => ({ ...f, notes: e.target.value }))}
              />
            </div>
          </form>
        </Modal>
      )}

      {/* ============================================================ CSV IMPORT MODAL */}
      {importOpen && (
        <Modal
          title="Import items (CSV)"
          width={640}
          onClose={() => { if (!importing) setImportOpen(false); }}
          footer={
            <div className="row-flex" style={{ justifyContent: "space-between", width: "100%", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="btn sm" onClick={downloadCsvTemplate}>
                <Icon name="download" size={14} />
                <span>Download template</span>
              </button>
              <div className="row-flex" style={{ gap: 8 }}>
                <button type="button" className="btn" disabled={importing} onClick={() => setImportOpen(false)}>
                  Close
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={importing || !csvText.trim()}
                  onClick={() => void runImport()}
                >
                  <Icon name="upload" size={14} />
                  <span>{importing ? "Importing…" : "Import CSV"}</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="st-form">
            <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
              Columns: <code>division,sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical</code>
              {stores.length > 0 && (
                <>
                  {" "}
                  plus opening stock{" "}
                  <code>{stores.map(s => `qty_${s.code}`).join(", ")}</code>
                </>
              )}
              .
            </p>
            <div className="wf-file-acts">
              <label className="wf-file-btn">
                <Icon name="file-text" size={14} />
                <span>Choose .csv file</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={e => {
                    void handleImportFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <textarea
              className="input"
              rows={8}
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              placeholder="division,sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical"
              style={{ fontFamily: "var(--nx-mono, monospace)", fontSize: 12 }}
            />
            {importRes && (
              <div style={{ display: "grid", gap: 8 }}>
                <div className={`st-pill ${importRes.errors.length === 0 ? "ok" : "warn"}`} style={{ width: "fit-content" }}>
                  Imported {importRes.ok} item{importRes.ok === 1 ? "" : "s"} · {importRes.errors.length} error
                  {importRes.errors.length === 1 ? "" : "s"}
                </div>
                {importRes.errors.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--st-crit)" }}>
                    {importRes.errors.map((er, i) => (
                      <li key={i}>{er}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ============================================================ REORDER PR MODAL */}
      {prModalStore && (
        <Modal
          title={`Raise purchase request · ${prModalStore.store}`}
          width={560}
          onClose={() => { if (!prBusy) setPrModalStore(null); }}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPrModalStore(null)} disabled={prBusy}>
                Cancel
              </button>
              <button type="submit" form="st-pr-form" className="btn primary" disabled={prBusy}>
                {prBusy ? "Creating…" : "Raise purchase request"}
              </button>
            </>
          }
        >
          <form id="st-pr-form" onSubmit={submitPr} className="st-form">
            <div className="faint" style={{ fontSize: 13 }}>
              {prModalStore.rows.length} item{prModalStore.rows.length === 1 ? "" : "s"} selected · Est. total{" "}
              <b>
                {Object.entries(
                  prModalStore.rows.reduce((acc: Record<string, number>, r) => {
                    const q = Number(reorderQty[`${r.store_id}:${r.item_id}`] ?? r.suggest) || 0;
                    const cur = r.currency || "AED";
                    acc[cur] = (acc[cur] || 0) + q * (r.unit_cost || 0);
                    return acc;
                  }, {}),
                )
                  .map(([cur, total]) => `${fmt(total, 2)} ${cur}`)
                  .join(" + ")}
              </b>
            </div>
            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-pr-date">
                  Needed by *
                </label>
                <input
                  id="st-pr-date"
                  type="date"
                  required
                  className="input"
                  value={prNeededBy}
                  onChange={e => setPrNeededBy(e.target.value)}
                />
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-pr-sup">
                  Supplier
                </label>
                <input
                  id="st-pr-sup"
                  className="input"
                  maxLength={200}
                  value={prSupplier}
                  onChange={e => setPrSupplier(e.target.value)}
                />
              </div>
            </div>
            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-pr-note">
                Note
              </label>
              <textarea
                id="st-pr-note"
                className="input"
                rows={3}
                maxLength={2000}
                value={prNote}
                onChange={e => setPrNote(e.target.value)}
              />
            </div>
            <label className="wf-check">
              <input type="checkbox" checked={prUrgent} onChange={e => setPrUrgent(e.target.checked)} />
              <span>Urgent</span>
            </label>
          </form>
        </Modal>
      )}

      {/* ============================================================ COUNT CLOSE CONFIRM */}
      {closeConfirm && openCount && (
        <Confirm
          title={closeConfirm === "cancel" ? "Cancel stock count" : "Close and post differences"}
          danger={closeConfirm === "cancel"}
          text={
            closeConfirm === "cancel"
              ? `Cancel count #${openCount.id} for ${openCount.store}? No stock levels will be changed.`
              : `Close count #${openCount.id} for ${openCount.store} and post ${
                  openCount.lines.filter(l => l.diff !== null && l.diff !== 0).length
                } difference(s) to the stock ledger?`
          }
          onClose={() => { if (!countClosing) setCloseConfirm(null); }}
          onYes={() => runCountClose(closeConfirm === "cancel")}
        />
      )}

      {/* ============================================================ STORE ADMIN DRAWER */}
      {storeDrawerOpen && (
        <Drawer
          title={storeForm.id ? `Edit store · ${storeForm.code}` : "New store"}
          onClose={() => { if (!storeSaving) setStoreDrawerOpen(false); }}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setStoreDrawerOpen(false)} disabled={storeSaving}>
                Cancel
              </button>
              <button
                type="submit"
                form="st-store-form"
                className="btn primary"
                disabled={storeSaving || !storeForm.code.trim() || !storeForm.name.trim()}
              >
                {storeSaving ? "Saving…" : "Save store"}
              </button>
            </>
          }
        >
          <form id="st-store-form" onSubmit={saveStore} className="st-form">
            <div className="st-form-2">
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-st-code">
                  Code *
                </label>
                <input
                  id="st-st-code"
                  className="input mono"
                  required
                  maxLength={16}
                  placeholder="e.g. SHJ-MAIN"
                  value={storeForm.code}
                  onChange={e => setStoreForm(f => ({ ...f, code: e.target.value.toUpperCase() }))}
                />
              </div>
              <div className="st-field">
                <label className="st-field-lbl" htmlFor="st-st-site">
                  Site
                </label>
                <select
                  id="st-st-site"
                  className="input"
                  value={storeForm.site}
                  onChange={e => setStoreForm(f => ({ ...f, site: e.target.value }))}
                >
                  <option value="">— Any / None —</option>
                  {(meta?.sites || []).map(site => (
                    <option key={site} value={site}>
                      {site}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-st-division">Division *</label>
              <select id="st-st-division" className="input" required value={storeForm.division} onChange={e => setStoreForm(f => ({ ...f, division: e.target.value }))}>
                <option value="">Choose the division…</option>
                {(meta?.divisions || []).map(d => <option key={d.key} value={d.key}>{d.name}</option>)}
              </select>
            </div>

            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-st-name">
                Store name *
              </label>
              <input
                id="st-st-name"
                className="input"
                required
                maxLength={128}
                placeholder="e.g. Main Warehouse"
                value={storeForm.name}
                onChange={e => setStoreForm(f => ({ ...f, name: e.target.value }))}
              />
            </div>

            <div className="st-field">
              <span className="st-field-lbl">Storekeepers</span>
              {storeForm.keepers.length > 0 && (
                <div className="st-person-chips">
                  {storeForm.keepers.map(k => (
                    <span key={k} className="st-person-chip">
                      <span>{k}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${k}`}
                        onClick={() =>
                          setStoreForm(f => ({ ...f, keepers: f.keepers.filter(x => x !== k) }))
                        }
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <WfPersonPicker
                value=""
                onChange={u => {
                  const clean = u.trim().toLowerCase();
                  if (!clean) return;
                  setStoreForm(f =>
                    f.keepers.includes(clean) ? f : { ...f, keepers: [...f.keepers, clean] },
                  );
                }}
                placeholder="Add storekeeper (min 2 letters)…"
              />
            </div>

            <label className="wf-check">
              <input
                type="checkbox"
                checked={storeForm.active}
                onChange={e => setStoreForm(f => ({ ...f, active: e.target.checked }))}
              />
              <span>Active store</span>
            </label>

            <div className="st-field">
              <label className="st-field-lbl" htmlFor="st-st-notes">
                Notes
              </label>
              <textarea
                id="st-st-notes"
                className="input"
                rows={3}
                maxLength={2000}
                value={storeForm.notes}
                onChange={e => setStoreForm(f => ({ ...f, notes: e.target.value }))}
              />
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}
