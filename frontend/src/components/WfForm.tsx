import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useApp } from "../store";
import { isSafeImageMime, localDateIso } from "../lib/safe";
import { Icon, initials } from "./bits";
import { StockScanButton, lookupStockByCode } from "./StockScanner";
import { Modal } from "./ui";

export const WF_MAX_FILE_BYTES = 12 * 1024 * 1024;
const DEFAULT_CURRENCIES = ["AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR"];

export interface StockLineValue {
  item_id: number;
  qty: number;
  label: string;
  unit: string;
  unit_cost?: number;
}

export interface WfField {
  key: string;
  label?: string;
  type?: string;
  required?: boolean;
  options?: string[];
  help?: string;
  min?: number;
  max?: number;
  placeholder?: string;
}

export interface WfFileUpload {
  name: string;
  mime: string;
  data: string;
  size?: number;
  field?: string;      // the file field it was attached to (the server uses it for rules such as "no receipt")
}

export interface WfCatalogStep {
  name: string;
  who: string;
  conditional: boolean;
}

export interface WfCatalogItem {
  key: string;
  name: string;
  category: string;
  icon: string;
  description: string;
  fields: WfField[];
  amount?: string | null;
  steps: WfCatalogStep[];
}

export interface WfRequestBrief {
  id: number;
  ref: string;
  def: string;
  name: string;
  icon: string;
  category: string;
  title: string;
  requester: string;
  requester_name: string;
  division: string;
  status: string;
  amount: number | null;
  currency: string;
  step: { index: number; key?: string; name?: string; kind?: string; who: string } | null;
  steps_total: number;
  created_at: string | null;
  step_since: string | null;
  closed_at: string | null;
  overdue: boolean;
  can_act?: boolean;
}

export interface WfStepState {
  index: number;
  key?: string;
  name?: string;
  kind: string;
  who: string;
  skipped: boolean;
  state: "done" | "current" | "waiting";
}

export interface WfAction {
  key: string;
  label: string;
  outcome?: string;
  style?: string;
  comment?: string;
  hook?: string;
}

export interface WfEvent {
  at: string | null;
  actor: string;
  actor_name: string;
  step: string;
  action: string;
  label: string;
  comment: string;
  data: Record<string, unknown>;
}

export interface WfFileItem {
  id: number;
  name: string;
  mime: string;
  size: number;
  by: string;
  at: string | null;
}

export interface WfRequestDetail extends WfRequestBrief {
  data: Record<string, unknown>;
  fields: WfField[];
  watchers: string[];
  steps: WfStepState[];
  actions: WfAction[];
  action_fields: WfField[];
  can_cancel: boolean;
  events: WfEvent[];
  files: WfFileItem[];
}

export interface WfStepSpec {
  key?: string;
  name?: string;
  kind?: "approve" | "act" | "confirm" | string;
  who?: Record<string, unknown>;
  when?: Record<string, unknown>;
  sla_hours?: number;
  escalate?: Record<string, unknown>;
  notify?: string;
  fields?: WfField[];
  actions?: WfAction[];
}

export interface WfSpec {
  name?: string;
  category?: string;
  icon?: string;
  description?: string;
  prefix?: string;
  title?: string;
  amount?: string;
  currency?: string;
  start?: Record<string, unknown>;
  viewers?: Record<string, unknown>;
  fields?: WfField[];
  steps?: WfStepSpec[];
  on_create?: string[];
  on_complete?: string[];
  on_reject?: string[];
  on_cancel?: string[];
  [key: string]: unknown;
}

export interface WfDefItem {
  key: string;
  enabled: boolean;
  builtin: boolean;
  spec: WfSpec;
  updated_at: string | null;
  updated_by: string;
  open: number;
}

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  returned: "Needs changes",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export function StatusPill({ status, overdue }: { status: string; overdue?: boolean }) {
  return (
    <>
      <span className={`wf-pill ${status || "open"}`}>{STATUS_LABEL[status] || status}</span>
      {overdue && status === "open" && <span className="wf-pill overdue">Overdue</span>}
    </>
  );
}

export function fmtWfTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtBytes(n: number | undefined): string {
  if (!n || !Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateWfFields(
  fields: WfField[],
  data: Record<string, unknown>,
  files: WfFileUpload[],
  partial = false,
): string | null {
  for (const f of fields) {
    if (!f.key) continue;
    const label = f.label || f.key;
    const t = f.type || "text";
    if (t === "file") {
      if (f.required && !partial && !files.some(x => (x.field || f.key) === f.key)) return `${label} is required`;
      continue;
    }
    const v = data[f.key];
    const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (f.required && !partial && t !== "checkbox") return `${label} is required`;
      continue;
    }
    if (t === "stock_lines") {
      const rows = Array.isArray(v) ? v : [];
      if (f.required && !partial && rows.length === 0) return `${label} is required`;
      if (
        !partial &&
        rows.some(r => !r || typeof r !== "object" || !(Number((r as { qty?: unknown }).qty) > 0))
      ) {
        return `${label}: quantity must be greater than 0`;
      }
      continue;
    }
    if (t === "number" || t === "money") {
      const n = Number(v);
      if (!Number.isFinite(n)) return `${label} must be a number`;
      if (f.min !== undefined && f.min !== null && n < Number(f.min)) return `${label} must be at least ${f.min}`;
      if (f.max !== undefined && f.max !== null && n > Number(f.max)) return `${label} must be at most ${f.max}`;
    }
  }
  return null;
}

interface PersonHit {
  username: string;
  name: string;
  title?: string;
}

export function WfPersonPicker({
  value,
  onChange,
  placeholder = "Search person (min 2 letters)…",
}: {
  value: string;
  onChange: (username: string, name?: string) => void;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<PersonHit[]>([]);
  const [pickedName, setPickedName] = useState("");
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const res = await api.get<PersonHit[]>(`/api/tasks/people?q=${encodeURIComponent(trimmed)}`);
        if (alive) setHits(Array.isArray(res) ? res : []);
      } catch {
        try {
          const dir = await api.get<{ items?: { key: string; label: string; sub?: string }[] }>(
            `/api/directory/search?kind=user&limit=10&q=${encodeURIComponent(trimmed)}`,
          );
          if (alive) {
            setHits(
              (Array.isArray(dir?.items) ? dir.items : []).map(x => ({
                username: x.key,
                name: x.label,
                title: x.sub || "",
              })),
            );
          }
        } catch {
          if (alive) setHits([]);
        }
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q]);

  const pick = (h: PersonHit) => {
    setPickedName(h.name || h.username);
    onChange(h.username, h.name || h.username);
    setQ("");
    setHits([]);
    setOpen(false);
  };

  if (value && !open) {
    const shown = pickedName || value;
    return (
      <div className="wf-person-val">
        <span className="wf-person-av">{initials(shown)}</span>
        <span className="wf-person-info">
          <b>{shown}</b>
          <small>{value}</small>
        </span>
        <button type="button" className="ib sm" title="Change" aria-label="Change person" onClick={() => setOpen(true)}>
          <Icon name="pencil" size={13} />
        </button>
        <button
          type="button"
          className="ib sm"
          title="Clear"
          aria-label="Clear person"
          onClick={() => {
            setPickedName("");
            onChange("", "");
          }}
        >
          <Icon name="x" size={13} />
        </button>
      </div>
    );
  }

  return (
    <div className="wf-person">
      <input
        type="text"
        className="input"
        autoFocus={open}
        placeholder={placeholder}
        value={q}
        onChange={e => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 160)}
        onKeyDown={e => {
          if (e.key === "ArrowDown" && hits.length) {
            e.preventDefault();
            setIdx(i => Math.min(i + 1, hits.length - 1));
          } else if (e.key === "ArrowUp" && hits.length) {
            e.preventDefault();
            setIdx(i => Math.max(0, i - 1));
          } else if (e.key === "Enter" && hits[idx]) {
            e.preventDefault();
            pick(hits[idx]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {hits.length > 0 && (
        <ul className="wf-person-list">
          {hits.map((h, i) => (
            <li key={h.username}>
              <button type="button" className={i === idx ? "on" : ""} onMouseDown={e => { e.preventDefault(); pick(h); }}>
                <span className="wf-person-av">{initials(h.name || h.username)}</span>
                <span>
                  <b>{h.name || h.username}</b>
                  <small>{h.username}{h.title ? ` · ${h.title}` : ""}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function readAsFileUpload(file: File): Promise<WfFileUpload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const b64 = raw.includes(",") ? raw.split(",")[1] || "" : raw;
      resolve({
        name: file.name || "file",
        mime: file.type || "application/octet-stream",
        data: b64,
        size: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function WfFileInput({
  files,
  onChange,
}: {
  files: WfFileUpload[];
  onChange: (next: WfFileUpload[]) => void;
}) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);

  const handleFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    try {
      const next = [...files];
      for (const f of Array.from(list)) {
        if (next.length >= 10) {
          toast("At most 10 files per submission.");
          break;
        }
        if (f.size > WF_MAX_FILE_BYTES) {
          toast(`${f.name} is over 12 MB.`);
          continue;
        }
        const item = await readAsFileUpload(f);
        next.push(item);
      }
      onChange(next);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="wf-file-acts">
        <label className="wf-file-btn">
          <Icon name="upload" size={14} />
          <span>{busy ? "Reading…" : "Choose files"}</span>
          <input
            type="file"
            multiple
            accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
            onChange={e => {
              void handleFiles(e.target.files);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <label className="wf-file-btn">
          <Icon name="camera" size={14} />
          <span>Take photo</span>
          <input
            type="file"
            accept="image/*,application/pdf"
            capture="environment"
            onChange={e => {
              void handleFiles(e.target.files);
              e.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      {files.length > 0 && (
        <div className="wf-file-list">
          {files.map((f, i) => (
            <div key={`${f.name}-${i}`} className="wf-file-item">
              {isSafeImageMime(f.mime) ? (
                <img className="wf-file-thumb" src={`data:${f.mime};base64,${f.data}`} alt={f.name} />
              ) : (
                <span className="wf-file-ic">
                  <Icon name="file-text" size={18} />
                </span>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {f.name}
                </div>
                <small className="faint">{fmtBytes(f.size) || f.mime}</small>
              </div>
              <button
                type="button"
                className="ib sm"
                aria-label={`Remove ${f.name}`}
                onClick={() => onChange(files.filter((_, idx) => idx !== i))}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface CatalogHit {
  id: number;
  sku: string;
  name: string;
  unit: string;
  category: string;
  available: number;
}

interface CatalogResp {
  store: { id: number; name: string } | null;
  items: CatalogHit[];
}

function fmtLineQty(n: number): string {
  return Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : "0";
}

function StockLinesInput({
  value,
  onChange,
  site,
}: {
  value: unknown;
  onChange: (next: StockLineValue[]) => void;
  site: string;
}) {
  const { toast } = useApp();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [storeName, setStoreName] = useState<string>("");
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [scanBusy, setScanBusy] = useState(false);

  const rows: StockLineValue[] = useMemo(() => {
    if (!Array.isArray(value)) return [];
    return value
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .map(x => ({
        item_id: Number(x.item_id) || 0,
        qty: Number(x.qty) > 0 ? Number(x.qty) : 1,
        label: String(x.label || x.name || `#${x.item_id ?? ""}`),
        unit: String(x.unit || "pcs"),
        ...(x.unit_cost !== undefined ? { unit_cost: Number(x.unit_cost) } : {}),
      }))
      .filter(x => x.item_id > 0);
  }, [value]);

  useEffect(() => {
    if (!pickerOpen) return;
    let alive = true;
    setLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await api.get<CatalogResp>(
          `/api/stock/catalog?q=${encodeURIComponent(q.trim())}&site=${encodeURIComponent(site.trim())}`,
        );
        if (!alive) return;
        setStoreName(res?.store?.name || "");
        setHits(Array.isArray(res?.items) ? res.items : []);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setLoading(false);
      }
    }, q ? 160 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [pickerOpen, q, site]);

  const upsertLine = (item: { id: number; sku?: string; name: string; unit?: string }) => {
    const label = item.sku ? `${item.name} (${item.sku})` : item.name;
    const unit = item.unit || "pcs";
    const existing = rows.find(r => r.item_id === item.id);
    if (existing) {
      onChange(rows.map(r => (r.item_id === item.id ? { ...r, qty: Math.round((r.qty + 1) * 10000) / 10000 } : r)));
    } else {
      onChange([...rows, { item_id: item.id, qty: 1, label, unit }]);
    }
  };

  const setQty = (idx: number, nextQty: number) => {
    if (!Number.isFinite(nextQty) || nextQty <= 0) return;
    const rounded = Math.round(nextQty * 10000) / 10000;
    onChange(rows.map((r, i) => (i === idx ? { ...r, qty: rounded } : r)));
  };

  const stepQty = (idx: number, delta: number) => {
    const cur = rows[idx]?.qty ?? 1;
    const next = Math.max(1, Math.round((cur + delta) * 10000) / 10000);
    setQty(idx, next);
  };

  const handleScanCode = async (code: string) => {
    if (scanBusy) return;
    setScanBusy(true);
    try {
      const it = await lookupStockByCode(code);
      upsertLine(it);
      toast(`Added ${it.name}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setScanBusy(false);
    }
  };

  return (
    <div className="st-lines">
      {rows.length > 0 && (
        <div className="st-lines-list">
          {rows.map((r, idx) => (
            <div key={`${r.item_id}-${idx}`} className="st-line-row">
              <div className="st-line-info">
                <b>{r.label}</b>
                <small className="faint">{r.unit}</small>
              </div>
              <div className="st-stepper">
                <button
                  type="button"
                  className="st-step-btn"
                  aria-label={`Decrease ${r.label}`}
                  onClick={() => stepQty(idx, -1)}
                >
                  −
                </button>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  aria-label={`Quantity for ${r.label}`}
                  className="input st-step-in"
                  value={fmtLineQty(r.qty)}
                  onChange={e => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n > 0) setQty(idx, n);
                  }}
                />
                <button
                  type="button"
                  className="st-step-btn"
                  aria-label={`Increase ${r.label}`}
                  onClick={() => stepQty(idx, 1)}
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className="ib sm"
                title="Remove item"
                aria-label={`Remove ${r.label}`}
                onClick={() => onChange(rows.filter((_, i) => i !== idx))}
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
          className="btn sm"
          onClick={() => {
            setQ("");
            setPickerOpen(true);
          }}
        >
          <Icon name="plus" size={14} />
          <span>Add item</span>
        </button>
        <StockScanButton
          onCode={code => void handleScanCode(code)}
          label={scanBusy ? "Looking up…" : "Scan"}
          className="btn sm"
        />
      </div>

      {pickerOpen && (
        <Modal
          title="Add item from catalogue"
          width={560}
          onClose={() => setPickerOpen(false)}
          footer={
            <button type="button" className="btn" onClick={() => setPickerOpen(false)}>
              Close
            </button>
          }
        >
          <div className="wf-form">
            <div className="wf-search">
              <Icon name="search" size={15} />
              <input
                autoFocus
                placeholder="Search by item name, SKU or barcode…"
                value={q}
                onChange={e => setQ(e.target.value)}
              />
              {q && (
                <button type="button" className="ib sm" aria-label="Clear search" onClick={() => setQ("")}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
            {storeName && (
              <div className="faint" style={{ fontSize: 12 }}>
                Availability shown for <b>{storeName}</b>
              </div>
            )}
            <div className="st-pick-list">
              {loading && hits.length === 0 ? (
                <div className="faint" style={{ padding: 14, textAlign: "center" }}>Loading catalogue…</div>
              ) : hits.length === 0 ? (
                <div className="faint" style={{ padding: 14, textAlign: "center" }}>No matching items found.</div>
              ) : (
                hits.map(item => {
                  const avail = Number(item.available) || 0;
                  const existing = rows.find(r => r.item_id === item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="st-pick-row"
                      onClick={() => {
                        upsertLine(item);
                        setPickerOpen(false);
                      }}
                    >
                      <div className="st-pick-main">
                        <b>{item.name}</b>
                        <small>
                          <span className="mono">{item.sku}</span>
                          {item.category ? ` · ${item.category}` : ""}
                          {existing ? ` · In list: ${fmtLineQty(existing.qty)} ${existing.unit}` : ""}
                        </small>
                      </div>
                      <span className={`st-avail ${avail > 0 ? "ok" : "zero"}`}>
                        {avail > 0 ? `available ${fmtLineQty(avail)} ${item.unit}` : "0 in stock"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

interface FleetOption {
  value: string;
  label: string;
}

function normalizeFleetList(raw: unknown, kind: "vehicle" | "driver"): FleetOption[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as Record<string, unknown>).items ||
          (raw as Record<string, unknown>)[kind === "vehicle" ? "vehicles" : "drivers"] ||
          [])
      : [];
  if (!Array.isArray(arr)) return [];
  return arr
    .map(item => {
      if (typeof item === "string") return { value: item, label: item };
      if (!item || typeof item !== "object") return null;
      const o = item as Record<string, unknown>;
      const val = String(o.id ?? o.key ?? o.code ?? o.plate ?? o.reg ?? o.username ?? o.name ?? "").trim();
      if (!val) return null;
      const parts = [o.name, o.plate || o.reg || o.registration, o.model || o.make, o.phone]
        .filter(x => x !== undefined && x !== null && String(x).trim() !== "")
        .map(String);
      return { value: val, label: parts.length ? parts.join(" · ") : val };
    })
    .filter((x): x is FleetOption => x !== null);
}

export function WfForm({
  fields,
  value,
  onChange,
  files = [],
  onFilesChange,
}: {
  fields: WfField[];
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  files?: WfFileUpload[];
  onFilesChange?: (next: WfFileUpload[]) => void;
}) {
  const safeFields = useMemo(() => (Array.isArray(fields) ? fields : []), [fields]);
  const currencyField = useMemo(() => safeFields.find(f => f.key === "currency"), [safeFields]);
  const hasMoneyField = useMemo(() => safeFields.some(f => f.type === "money"), [safeFields]);
  const needsVehicles = useMemo(() => safeFields.some(f => f.type === "vehicle"), [safeFields]);
  const needsDrivers = useMemo(() => safeFields.some(f => f.type === "driver"), [safeFields]);

  const [vehicles, setVehicles] = useState<FleetOption[] | null>(null);
  const [drivers, setDrivers] = useState<FleetOption[] | null>(null);

  useEffect(() => {
    if (!needsVehicles) return;
    let alive = true;
    api
      .get<unknown>("/api/fleet/vehicles")
      .then(d => {
        if (!alive) return;
        const list = normalizeFleetList(d, "vehicle");
        setVehicles(list.length ? list : null);
      })
      .catch(() => {
        if (alive) setVehicles(null);
      });
    return () => {
      alive = false;
    };
  }, [needsVehicles]);

  useEffect(() => {
    if (!needsDrivers) return;
    let alive = true;
    api
      .get<unknown>("/api/fleet/drivers")
      .then(d => {
        if (!alive) return;
        const list = normalizeFleetList(d, "driver");
        setDrivers(list.length ? list : null);
      })
      .catch(() => {
        if (alive) setDrivers(null);
      });
    return () => {
      alive = false;
    };
  }, [needsDrivers]);

  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });

  if (!safeFields.length) return null;

  return (
    <div className="wf-form">
      {safeFields.map(f => {
        if (!f.key) return null;
        if (f.key === "currency" && hasMoneyField) return null;
        const t = f.type || "text";
        const label = f.label || f.key;
        const cur = value[f.key];
        const rangeHint =
          f.min !== undefined && f.min !== null && f.max !== undefined && f.max !== null
            ? `Between ${f.min} and ${f.max}`
            : f.min !== undefined && f.min !== null
              ? `Min ${f.min}`
              : f.max !== undefined && f.max !== null
                ? `Max ${f.max}`
                : "";
        const helpLine = [f.help, rangeHint].filter(Boolean).join(" · ");

        if (t === "checkbox") {
          return (
            <div key={f.key} className="wf-field">
              <label className="wf-check">
                <input
                  type="checkbox"
                  checked={Boolean(cur)}
                  onChange={e => set(f.key, e.target.checked)}
                />
                <span>
                  {label}
                  {f.required && <span className="wf-req"> *</span>}
                </span>
              </label>
              {helpLine && <span className="wf-help">{helpLine}</span>}
            </div>
          );
        }

        const currencyOpts =
          Array.isArray(currencyField?.options) && currencyField.options.length > 0
            ? currencyField.options
            : DEFAULT_CURRENCIES;

        return (
          <div key={f.key} className="wf-field">
            <label className="wf-field-lbl" htmlFor={`wf-f-${f.key}`}>
              <span>{label}</span>
              {f.required && <span className="wf-req" aria-label="required">*</span>}
            </label>

            {t === "textarea" ? (
              <textarea
                id={`wf-f-${f.key}`}
                className="input"
                rows={3}
                placeholder={f.placeholder || ""}
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              />
            ) : t === "number" ? (
              <input
                id={`wf-f-${f.key}`}
                type="number"
                step="any"
                className="input"
                min={f.min}
                max={f.max}
                placeholder={f.placeholder || ""}
                value={cur === undefined || cur === null ? "" : String(cur)}
                onChange={e => set(f.key, e.target.value)}
              />
            ) : t === "money" ? (
              <div className="wf-money">
                <input
                  id={`wf-f-${f.key}`}
                  type="number"
                  step="0.01"
                  className="input"
                  min={f.min}
                  max={f.max}
                  placeholder={f.placeholder || "0.00"}
                  value={cur === undefined || cur === null ? "" : String(cur)}
                  onChange={e => set(f.key, e.target.value)}
                />
                {currencyField && (
                  <select
                    aria-label={currencyField.label || "Currency"}
                    className="input"
                    value={String(value.currency ?? "")}
                    onChange={e => set("currency", e.target.value)}
                  >
                    <option value="">Currency</option>
                    {currencyOpts.map(o => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                )}
              </div>
            ) : t === "date" ? (
              <input
                id={`wf-f-${f.key}`}
                type="date"
                className="input"
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              />
            ) : t === "datetime" ? (
              <input
                id={`wf-f-${f.key}`}
                type="datetime-local"
                className="input"
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              />
            ) : t === "time" ? (
              <input
                id={`wf-f-${f.key}`}
                type="time"
                className="input"
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              />
            ) : t === "select" ? (
              <select
                id={`wf-f-${f.key}`}
                className="input"
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              >
                <option value="">— Choose —</option>
                {(Array.isArray(f.options) ? f.options : []).map(o => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            ) : t === "multiselect" ? (
              <div className="wf-chips" role="group" aria-label={label}>
                {(Array.isArray(f.options) ? f.options : []).length > 0 ? (
                  (f.options || []).map(o => {
                    const arr = Array.isArray(cur) ? cur.map(String) : [];
                    const on = arr.includes(o);
                    return (
                      <button
                        key={o}
                        type="button"
                        className={`wf-chip${on ? " on" : ""}`}
                        aria-pressed={on}
                        onClick={() => set(f.key, on ? arr.filter(x => x !== o) : [...arr, o])}
                      >
                        {on && <Icon name="check" size={13} />}
                        <span>{o}</span>
                      </button>
                    );
                  })
                ) : (
                  <input
                    id={`wf-f-${f.key}`}
                    type="text"
                    className="input"
                    placeholder="Comma-separated values"
                    value={Array.isArray(cur) ? cur.join(", ") : String(cur ?? "")}
                    onChange={e =>
                      set(
                        f.key,
                        e.target.value
                          .split(",")
                          .map(s => s.trim())
                          .filter(Boolean),
                      )
                    }
                  />
                )}
              </div>
            ) : t === "person" ? (
              <WfPersonPicker
                value={String(cur ?? "")}
                onChange={u => set(f.key, u)}
                placeholder={f.placeholder || "Search person…"}
              />
            ) : t === "file" ? (
              <WfFileInput
                files={files.filter(x => (x.field || f.key) === f.key)}
                onChange={next => {
                  const others = files.filter(x => (x.field || f.key) !== f.key);
                  onFilesChange?.([...others, ...next.map(x => ({ ...x, field: f.key }))]);
                }}
              />
            ) : t === "stock_lines" ? (
              <StockLinesInput
                value={cur}
                onChange={next => set(f.key, next)}
                site={String(value.site ?? "")}
              />
            ) : t === "vehicle" ? (
              vehicles ? (
                <select
                  id={`wf-f-${f.key}`}
                  className="input"
                  value={String(cur ?? "")}
                  onChange={e => set(f.key, e.target.value)}
                >
                  <option value="">— Choose vehicle —</option>
                  {vehicles.map(v => (
                    <option key={v.value} value={v.value}>{v.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={`wf-f-${f.key}`}
                  type="text"
                  className="input"
                  placeholder={f.placeholder || "Vehicle plate or name"}
                  value={String(cur ?? "")}
                  onChange={e => set(f.key, e.target.value)}
                />
              )
            ) : t === "driver" ? (
              drivers ? (
                <select
                  id={`wf-f-${f.key}`}
                  className="input"
                  value={String(cur ?? "")}
                  onChange={e => set(f.key, e.target.value)}
                >
                  <option value="">— Choose driver —</option>
                  {drivers.map(d => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={`wf-f-${f.key}`}
                  type="text"
                  className="input"
                  placeholder={f.placeholder || "Driver name"}
                  value={String(cur ?? "")}
                  onChange={e => set(f.key, e.target.value)}
                />
              )
            ) : (
              <input
                id={`wf-f-${f.key}`}
                type="text"
                className="input"
                placeholder={f.placeholder || ""}
                value={String(cur ?? "")}
                onChange={e => set(f.key, e.target.value)}
              />
            )}

            {helpLine && <span className="wf-help">{helpLine}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function DelegateCard() {
  const { toast } = useApp();
  const [toUser, setToUser] = useState("");
  const [until, setUntil] = useState("");
  const [forMe, setForMe] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = (aliveRef?: { current: boolean }) => {
    api
      .get<{ to_user?: string; until?: string | null; for_me?: string[] }>("/api/wf/delegate")
      .then(d => {
        if (aliveRef && !aliveRef.current) return;
        setToUser(d?.to_user || "");
        setUntil(d?.until ? String(d.until).slice(0, 10) : "");
        setForMe(Array.isArray(d?.for_me) ? d.for_me : []);
        setLoaded(true);
      })
      .catch(() => {
        if (aliveRef && !aliveRef.current) return;
        setLoaded(true);
      });
  };

  useEffect(() => {
    const alive = { current: true };
    load(alive);
    return () => { alive.current = false; };
  }, []);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.put("/api/wf/delegate", { to_user: toUser, until });
      toast(toUser ? `Delegated approvals to ${toUser}` : "Delegation cleared");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.put("/api/wf/delegate", { to_user: "", until: "" });
      setToUser("");
      setUntil("");
      toast("Out-of-office delegation cleared");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const todayStr = localDateIso();

  return (
    <section className="panel glass">
      <header>
        <h2>Out-of-office delegate</h2>
        <small>Someone else can approve for you while you're away</small>
      </header>
      {forMe.length > 0 && (
        <div className="wf-help" style={{ marginBottom: 10, color: "var(--st-accent-ink, var(--st-accent))" }}>
          Currently covering approvals for: <b>{forMe.join(", ")}</b>
        </div>
      )}
      {!loaded ? (
        <div className="skel" style={{ height: 48 }} />
      ) : (
        <div className="row-flex" style={{ alignItems: "end" }}>
          <div className="field" style={{ flex: "1 1 220px", minWidth: 200 }}>
            <label>Delegate to</label>
            <WfPersonPicker value={toUser} onChange={u => setToUser(u)} placeholder="Search colleague…" />
          </div>
          <div className="field" style={{ width: 165 }}>
            <label>Until (max 120 days)</label>
            <input
              type="date"
              className="input"
              min={todayStr}
              value={until}
              onChange={e => setUntil(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !toUser || !until}
            onClick={save}
          >
            {busy ? "Saving…" : "Save delegate"}
          </button>
          {toUser && (
            <button type="button" className="btn" disabled={busy} onClick={clear}>
              Turn off
            </button>
          )}
        </div>
      )}
    </section>
  );
}
