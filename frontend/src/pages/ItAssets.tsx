// Consoles → Assets — Snipe-IT inside the dashboard (route /consoles/assets; /it-assets redirects here). The server (backend/app/assets.py) limits everything to the companies
// the person manages (from AD); this page only shows what it is given and offers the actions their level allows.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Drawer, KpiStrip, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { ExportMenu, ImportModal, LabelModal, QrBox, ScanModal, type IoKind } from "../components/assets/AssetTools";
import { LinkWizard } from "../components/assets/LinkWizard";
import { useLocation } from "react-router-dom";
import "../next/itassets.css";
import { useApp } from "../store";

type Row = Record<string, any>;
type Opt = { id: number; name: string; sub?: string };
interface Meta {
  level: string; all_companies: boolean; companies: Opt[]; locations: Row[]; models: Row[]; categories: Row[];
  manufacturers: Opt[]; suppliers: Opt[]; statuses: Row[]; can: { write: boolean; delete: boolean; catalogue_delete: boolean };
}
type Tab = "overview" | "hardware" | "sims" | "accessories" | "consumables" | "components" | "licenses" | "people" | "catalogue";
const TABS: [Tab, string, string][] = [["overview", "Overview", "chart"], ["hardware", "Assets", "laptop"], ["sims", "SIM cards", "sim"], ["accessories", "Accessories", "package"],
  ["consumables", "Consumables", "layers"], ["components", "Components", "cpu"], ["licenses", "Licences", "key"], ["people", "People", "users"], ["catalogue", "Catalogue", "book-open"]];
const STOCK_LABEL: Record<string, string> = { accessories: "accessory", consumables: "consumable", components: "component", licenses: "licence" };
const CAT_TYPE: Record<string, string> = { hardware: "asset", accessories: "accessory", consumables: "consumable", components: "component", licenses: "license" };
const MAINT = ["Maintenance", "Repair", "Upgrade", "Calibration", "Software Support", "Hardware Support", "PAT Test"];

// ------------------------------------------------------------------ form pieces
type Field = { key: string; label: string; type?: "text" | "number" | "date" | "textarea" | "pick" | "check"; opts?: Opt[]; optsKey?: "people" | "hardware"; required?: boolean; hint?: string; init?: any };

function Pick({ value, onChange, opts, placeholder }: { value: string; onChange: (v: string) => void; opts: Opt[]; placeholder?: string }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const blurTimer = useRef<number | null>(null);
  useEffect(() => () => { if (blurTimer.current !== null) clearTimeout(blurTimer.current); }, []);
  const cur = opts.find(o => String(o.id) === String(value));
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? opts.filter(o => `${o.name} ${o.sub || ""}`.toLowerCase().includes(s)) : opts).slice(0, 40);
  }, [q, opts]);
  return (
    <div className="ia-pick">
      <input className="input" value={open ? q : cur ? cur.name : ""} placeholder={placeholder || "Type to search…"}
        onFocus={() => { if (blurTimer.current !== null) { clearTimeout(blurTimer.current); blurTimer.current = null; } setOpen(true); setQ(""); }}
        onBlur={() => { if (blurTimer.current !== null) clearTimeout(blurTimer.current); blurTimer.current = window.setTimeout(() => { setOpen(false); blurTimer.current = null; }, 160); }}
        onChange={e => setQ(e.target.value)} />
      {cur && !open && <button type="button" className="ia-pick-x" aria-label="Clear" onClick={() => onChange("")}><Icon name="x" size={14} /></button>}
      {open && (
        <div className="ia-pick-list" role="listbox">
          {hits.length ? hits.map(o => (
            <button type="button" key={o.id} className={String(o.id) === String(value) ? "on" : ""} onMouseDown={e => { e.preventDefault(); onChange(String(o.id)); setOpen(false); }}>
              <b>{o.name}</b>{o.sub && <small>{o.sub}</small>}
            </button>
          )) : <p className="faint">No match</p>}
        </div>
      )}
    </div>
  );
}

function FormModal({ title, fields, submit, onClose, onDone, label = "Save", dynOpts }: { title: string; fields: Field[]; submit: (v: Row) => Promise<unknown>; onClose: () => void; onDone: () => void; label?: string; dynOpts?: Record<string, Opt[]> }) {
  const [v, setV] = useState<Row>(() => Object.fromEntries(fields.map(f => [f.key, f.init ?? (f.type === "check" ? false : "")])));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const miss = fields.find(f => f.required && (v[f.key] === "" || v[f.key] == null));
    if (miss) return setErr(`${miss.label} is required.`);
    setBusy(true); setErr("");
    try { await submit(v); onDone(); } catch (e) { setErr((e as Error).message || "That didn't work."); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} width={620}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? "Saving…" : label}</button></>}>
      <div className="ia-form">
        {fields.map(f => (
          <label key={f.key} className={`ia-field${f.type === "textarea" ? " wide" : ""}${f.type === "check" ? " check" : ""}`}>
            {f.type !== "check" && <span>{f.label}{f.required && <i> *</i>}</span>}
            {f.type === "pick" ? <Pick value={v[f.key]} opts={(f.optsKey ? dynOpts?.[f.optsKey] : f.opts) || []} onChange={x => setV(s => ({ ...s, [f.key]: x }))} />
              : f.type === "textarea" ? <textarea className="input" rows={3} value={v[f.key]} onChange={e => setV(s => ({ ...s, [f.key]: e.target.value }))} />
              : f.type === "check" ? <><input type="checkbox" checked={!!v[f.key]} onChange={e => setV(s => ({ ...s, [f.key]: e.target.checked }))} /> <span>{f.label}</span></>
              : <input className="input" type={f.type || "text"} value={v[f.key]} onChange={e => setV(s => ({ ...s, [f.key]: e.target.value }))} />}
            {f.hint && <small className="faint">{f.hint}</small>}
          </label>
        ))}
      </div>
      {err && <p className="ia-err" role="alert">{err}</p>}
    </Modal>
  );
}

const IO: string[] = ["hardware", "sims", "accessories", "consumables", "components", "licenses"];
const simTone = (st: string) => (st === "Active" ? "ok" : st === "Spare" ? "info" : st === "Suspended" ? "warn" : "crit");
const tone = (meta: string) => (meta === "deployed" ? "ok" : meta === "deployable" ? "info" : meta === "pending" ? "warn" : "crit");
const day = (s?: string | null) => (s ? String(s).slice(0, 10) : "—");

// ------------------------------------------------------------------ page
/** A new link to this page (palette, profile, QR) opens its item even when the page is already open. */
export default function ItAssets() { return <AssetsPage key={useLocation().key} />; }

function AssetsPage() {
  const { me, toast } = useApp();
  const admin = !!(me.user.superadmin || me.user.role === "admin");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [err, setErr] = useState("");
  const qs0 = useMemo(() => new URLSearchParams(location.search), []);
  const [tab, setTab] = useState<Tab>(() => {
    const t = (qs0.get("tab") || qs0.get("v") || "") as string;
    const map: Record<string, Tab> = { assets: "hardware", unregistered: "hardware", maint: "hardware", warranty: "hardware", idle: "hardware", value: "overview", locations: "catalogue", sim: "sims" };
    const v = (map[t] || t) as Tab;
    return TABS.some(x => x[0] === v) ? v : qs0.get("asset") ? "hardware" : qs0.get("person") || qs0.get("give") ? "people" : "overview";
  });
  const [view, setView] = useState<"cards" | "table">(() => (localStorage.getItem("ia.view") as "cards" | "table") || "cards");
  const [sel, setSel] = useState<number[] | null>(null);
  const [importKind, setImportKind] = useState<IoKind | null>(null);
  const [labelIds, setLabelIds] = useState<number[] | null>(null);
  const [scan, setScan] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [unlinked, setUnlinked] = useState<Row[]>([]);
  const [simMeta, setSimMeta] = useState<{ can_bill: boolean; sees_costs: boolean }>({ can_bill: false, sees_costs: false });
  const [co, setCo] = useState<number | 0>(0);
  const [lists, setLists] = useState<Record<string, Row[] | undefined>>({});
  const [ov, setOv] = useState<Row | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [form, setForm] = useState<{ title: string; fields: Field[]; submit: (v: Row) => Promise<unknown>; label?: string } | null>(null);
  const [open, setOpen] = useState<{ kind: string; row: Row; rev?: number } | null>(null);
  const [auditing, setAuditing] = useState(false);

  const loadMeta = useCallback(async () => {
    try { setMeta(await api.get<Meta>("/api/assets/meta")); setErr(""); } catch (e) { setErr((e as Error).message); }
  }, []);
  const load = useCallback(async (k: string, force = false) => {
    if (k === "overview") { setOv(await api.get<Row>("/api/assets/overview").catch(e => ({ error: (e as Error).message }))); return; }
    if (k === "catalogue") return;
    if (!force && lists[k]) return;
    if (k === "sims") {
      try { const r = await api.get<{ items: Row[]; unlinked_lines: Row[]; can_bill: boolean; sees_costs: boolean }>("/api/assets/sims"); setLists(s => ({ ...s, sims: r.items })); setUnlinked(r.unlinked_lines || []); setSimMeta({ can_bill: r.can_bill, sees_costs: r.sees_costs }); }
      catch (e) { toast((e as Error).message); setLists(s => ({ ...s, sims: [] })); }
      return;
    }
    try { const r = await api.get<{ items: Row[] }>(`/api/assets/list/${k}`); setLists(s => ({ ...s, [k]: r.items })); }
    catch (e) { toast((e as Error).message); setLists(s => ({ ...s, [k]: [] })); }
  }, [lists, toast]);

  useEffect(() => { void loadMeta(); }, [loadMeta]);
  useEffect(() => { if (meta) void load(tab); setQ(""); setFilter(""); setSel(null); }, [tab, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const u = new URL(location.href); u.searchParams.set("tab", tab); ["v", "asset", "person", "give"].forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, "", u); }, [tab]);
  useEffect(() => { if (meta && (tab === "hardware" || tab === "components" || tab === "sims")) void load("people"); }, [tab, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem("ia.view", view); }, [view]);
  // deep links from People profiles, QR codes and old bookmarks: ?asset=ID · ?person=ID · ?give=ID
  useEffect(() => {
    if (!meta) return;
    const aid = Number(qs0.get("asset")), pid = Number(qs0.get("person")), give = Number(qs0.get("give"));
    if (aid) setOpen({ kind: "hardware", row: { id: aid } });
    else if (pid) setOpen({ kind: "people", row: { id: pid, name: "" } });
    else if (give) void Promise.all([load("people"), load("hardware")]).then(() => setGiveTo(give));
    if (admin && qs0.get("link") === "1") setLinkOpen(true);
  }, [meta, admin]); // eslint-disable-line react-hooks/exhaustive-deps
  const [giveTo, setGiveTo] = useState<number | null>(null);

  const reload = async (...kinds: string[]) => {
    await api.post("/api/assets/refresh").catch(() => null);
    await Promise.all([...new Set([...kinds, tab])].map(k => load(k, true)));
    if (kinds.includes("meta")) await loadMeta();
  };

  if (err) return <div className="page ia-page"><PageHeader title="Assets" icon="box" /><EmptyState icon="lock" title="No access" hint={err} /></div>;
  if (!meta) return <div className="page ia-page"><PageHeader title="Assets" icon="box" /><Skeleton rows={6} /></div>;

  const can = meta.can;
  const coOpts: Opt[] = meta.companies.map(c => ({ id: c.id, name: c.name }));
  const coInit = co || (coOpts.length === 1 ? coOpts[0].id : "");
  const locOpts: Opt[] = meta.locations.map(l => ({ id: l.id, name: l.name, sub: [l.parent, l.city].filter(Boolean).join(" · ") }));
  const supOpts: Opt[] = meta.suppliers;
  const makerOpts: Opt[] = meta.manufacturers;
  const catOpts = (t: string): Opt[] => meta.categories.filter(c => c.type === t).map(c => ({ id: c.id, name: c.name }));
  const modelOpts: Opt[] = meta.models.map(m => ({ id: m.id, name: m.name, sub: [m.manufacturer, m.category, m.model_number].filter(Boolean).join(" · ") }));
  const statusOpts: Opt[] = meta.statuses.map(s => ({ id: s.id, name: s.name, sub: s.type }));
  const people = lists.people || [];
  const personOpts: Opt[] = people.map(p => ({ id: p.id, name: p.name, sub: [p.username, p.department, p.company].filter(Boolean).join(" · ") }));
  const assetOpts: Opt[] = (lists.hardware || []).map(a => ({ id: a.id, name: `${a.tag} ${a.name || a.model}`.trim(), sub: [a.model, a.assigned && `→ ${a.assigned}`].filter(Boolean).join(" · ") }));
  const coField = (init?: any): Field[] => (coOpts.length > 1 ? [{ key: "company_id", label: "Company", type: "pick", opts: coOpts, required: true, init: init ?? coInit }] : []);
  const ask = (title: string, fields: Field[], submit: (v: Row) => Promise<unknown>, label?: string) => setForm({ title, fields, submit, label });

  const scoped = (rows?: Row[]) => {
    let r = rows || [];
    if (co) r = r.filter(x => x.company_id === co || (x.company_ids || []).includes(co));
    const s = q.trim().toLowerCase();
    if (s) r = r.filter(x => Object.values(x).some(v => typeof v === "string" && v.toLowerCase().includes(s)));
    return r;
  };

  // ---------------- actions
  const newAsset = () => { void load("people"); ask("New asset", [
    ...coField(),
    { key: "model_id", label: "Model", type: "pick", opts: modelOpts, required: true, hint: "Not in the list? Add it under Catalogue." },
    { key: "status_id", label: "Status", type: "pick", opts: statusOpts, required: true, init: meta.statuses.find(s => s.meta === "deployable")?.id },
    { key: "asset_tag", label: "Asset tag", hint: "Leave empty to number it automatically" }, { key: "name", label: "Name (PC / device name)" },
    { key: "serial", label: "Serial number" }, { key: "rtd_location_id", label: "Location", type: "pick", opts: locOpts },
    { key: "supplier_id", label: "Supplier", type: "pick", opts: supOpts }, { key: "order_number", label: "Order / invoice no." },
    { key: "purchase_date", label: "Purchase date", type: "date" }, { key: "purchase_cost", label: "Cost", type: "number" },
    { key: "warranty_months", label: "Warranty (months)", type: "number" }, { key: "assign_to", label: "Assign to (optional)", type: "pick", optsKey: "people", opts: personOpts },
    { key: "count", label: "How many identical", type: "number", init: 1, hint: "More than 1: tags are numbered automatically, no serial" },
    { key: "notes", label: "Notes", type: "textarea" },
  ], v => api.post("/api/assets/hardware", v).then(r => { toast("Asset added"); void reload("hardware", "overview"); return r; }), "Add asset"); };

  const editAsset = (a: Row) => ask(`Edit ${a.tag}`, [
    ...coField(a.company_id),
    { key: "name", label: "Name", init: a.name }, { key: "asset_tag", label: "Asset tag", init: a.tag }, { key: "serial", label: "Serial", init: a.serial },
    { key: "model_id", label: "Model", type: "pick", opts: modelOpts, init: a.model_id }, { key: "status_id", label: "Status", type: "pick", opts: statusOpts, init: a.status_id },
    { key: "rtd_location_id", label: "Location", type: "pick", opts: locOpts, init: a.location_id }, { key: "supplier_id", label: "Supplier", type: "pick", opts: supOpts, init: a.supplier_id },
    { key: "order_number", label: "Order / invoice no.", init: a.order }, { key: "purchase_date", label: "Purchase date", type: "date", init: day(a.purchase_date).replace("—", "") },
    { key: "purchase_cost", label: "Cost", type: "number", init: a.purchase_cost ? String(a.purchase_cost).replace(/[^0-9.]/g, "") : "" },
    { key: "warranty_months", label: "Warranty (months)", type: "number", init: a.warranty_months || "" }, { key: "next_audit_date", label: "Next audit", type: "date", init: day(a.next_audit).replace("—", "") },
    { key: "notes", label: "Notes", type: "textarea", init: a.notes },
  ], v => api.post(`/api/assets/hardware/${a.id}`, v).then(() => { toast("Saved"); void reload("hardware"); setOpen(null); }));

  const assign = (a: Row) => { void load("people"); void load("hardware"); ask(a.assigned ? `Move ${a.tag} (now with ${a.assigned})` : `Assign ${a.tag}`, [
    { key: "user_id", label: "To a person", type: "pick", optsKey: "people", opts: personOpts, hint: "Or pick a location / asset below instead" },
    { key: "location_id", label: "…or to a location", type: "pick", opts: locOpts }, { key: "asset_id", label: "…or to another asset", type: "pick", opts: assetOpts.filter(o => o.id !== a.id) },
    { key: "expected_checkin", label: "Expected back (optional)", type: "date" }, { key: "note", label: "Note" },
  ], v => {
    const to = v.user_id ? "user" : v.location_id ? "location" : v.asset_id ? "asset" : "";
    if (!to) return Promise.reject(new Error("Choose a person, a location or an asset."));
    return api.post(`/api/assets/hardware/${a.id}/checkout`, { ...v, to, move: !!a.assigned }).then(() => { toast("Assigned"); void reload("hardware", "people"); setOpen(null); });
  }, a.assigned ? "Move" : "Assign"); };

  const giveBack = (a: Row) => ask(`Return ${a.tag} from ${a.assigned}`, [
    { key: "status_id", label: "Status after return", type: "pick", opts: statusOpts }, { key: "location_id", label: "Back to location", type: "pick", opts: locOpts, init: a.location_id }, { key: "note", label: "Note" },
  ], v => api.post(`/api/assets/hardware/${a.id}/checkin`, v).then(() => { toast("Returned"); void reload("hardware", "people"); setOpen(null); }), "Return");

  const maint = (a: Row) => ask(`Maintenance on ${a.tag}`, [
    { key: "title", label: "What was done", required: true }, { key: "type", label: "Type", type: "pick", opts: MAINT.map((m, i) => ({ id: i, name: m })), init: 0 },
    { key: "supplier_id", label: "Supplier / repairer", type: "pick", opts: supOpts }, { key: "start", label: "Started", type: "date", init: new Date().toLocaleDateString("en-CA") },
    { key: "done", label: "Finished", type: "date" }, { key: "cost", label: "Cost", type: "number" }, { key: "warranty", label: "Covered by warranty", type: "check" }, { key: "note", label: "Notes", type: "textarea" },
  ], v => api.post(`/api/assets/hardware/${a.id}/maintenance`, { ...v, type: MAINT[Number(v.type) || 0] }).then(() => { toast("Logged"); setOpen(o => (o ? { ...o, rev: (o.rev || 0) + 1 } : o)); }));

  const auditOne = async (a: Row) => {
    if (auditing) return;
    setAuditing(true);
    try { await api.post("/api/assets/audit", { ids: [a.id] }); toast("Marked audited"); void reload("hardware"); }
    catch (e) { toast((e as Error).message); }
    finally { setAuditing(false); }
  };
  const delAsset = async (a: Row) => {
    if (!(await uiConfirm({ title: `Delete ${a.tag}?`, text: "It is removed from Snipe-IT (Snipe-IT keeps it in its deleted list).", danger: true, confirmLabel: "Delete" }))) return;
    await api.post(`/api/assets/hardware/${a.id}/delete`).then(() => { toast("Deleted"); setOpen(null); void reload("hardware", "overview"); }).catch(e => toast((e as Error).message));
  };

  const stockFields = (kind: string, x?: Row): Field[] => [
    ...coField(x?.company_id),
    { key: "name", label: "Name", required: true, init: x?.name }, { key: "category_id", label: "Category", type: "pick", opts: catOpts(CAT_TYPE[kind]), required: true, init: x?.category_id, hint: "Not listed? Add it under Catalogue." },
    { key: "manufacturer_id", label: "Manufacturer", type: "pick", opts: makerOpts, init: x?.manufacturer_id },
    ...(kind === "licenses" ? [{ key: "seats", label: "Seats", type: "number" as const, required: true, init: x?.seats ?? 1 }, { key: "serial", label: "Product key" },
      { key: "license_name", label: "Licensed to", init: x?.licensed_to }, { key: "license_email", label: "Licence e-mail", init: x?.license_email }, { key: "expiration_date", label: "Expires", type: "date" as const, init: day(x?.expires).replace("—", "") }]
      : [{ key: "qty", label: "Quantity", type: "number" as const, required: true, init: x?.qty ?? 1 }, { key: "min_amt", label: "Warn below", type: "number" as const, init: x?.min || "" },
        { key: "location_id", label: "Location", type: "pick" as const, opts: locOpts, init: x?.location_id }]),
    ...(kind === "consumables" ? [{ key: "item_no", label: "Item no.", init: x?.item_no }] : []), ...(kind === "accessories" || kind === "consumables" ? [{ key: "model_number", label: "Model no.", init: x?.model_number }] : []),
    ...(kind === "components" ? [{ key: "serial", label: "Serial", init: x?.serial }] : []),
    { key: "supplier_id", label: "Supplier", type: "pick", opts: supOpts, init: x?.supplier_id }, { key: "order_number", label: "Order no.", init: x?.order },
    { key: "purchase_date", label: "Purchase date", type: "date", init: day(x?.purchase_date).replace("—", "") }, { key: "purchase_cost", label: "Cost each", type: "number", init: x?.purchase_cost ? String(x.purchase_cost).replace(/[^0-9.]/g, "") : "" },
    { key: "notes", label: "Notes", type: "textarea", init: x?.notes },
  ];
  const newStock = (kind: string) => ask(`New ${STOCK_LABEL[kind]}`, stockFields(kind), v => api.post(`/api/assets/stock/${kind}`, v).then(() => { toast("Added"); void reload(kind, "overview"); }), "Add");
  const editStock = (kind: string, x: Row) => ask(`Edit ${x.name}`, stockFields(kind, x), v => api.post(`/api/assets/stock/${kind}/${x.id}`, v).then(() => { toast("Saved"); void reload(kind); setOpen(null); }));
  const handOut = (kind: string, x: Row) => { void load("people"); void load("hardware"); ask(kind === "licenses" ? `Give a seat of ${x.name}` : kind === "components" ? `Fit ${x.name} into an asset` : `Hand out ${x.name}`,
    kind === "components" ? [{ key: "asset_id", label: "Asset", type: "pick", optsKey: "hardware", opts: assetOpts, required: true }, { key: "qty", label: "How many", type: "number", init: 1 }, { key: "note", label: "Note" }]
      : [{ key: "user_id", label: "To person", type: "pick", optsKey: "people", opts: personOpts, required: true }, ...(kind === "licenses" ? [] : [{ key: "qty", label: "How many", type: "number" as const, init: 1 }]), { key: "note", label: "Note" }],
    v => api.post(`/api/assets/stock/${kind}/${x.id}/checkout`, v).then(() => { toast("Done"); void reload(kind, "people"); }), kind === "licenses" ? "Give seat" : "Hand out"); };
  const delStock = async (kind: string, x: Row) => {
    if (!(await uiConfirm({ title: `Delete ${x.name}?`, text: "It is removed from Snipe-IT.", danger: true, confirmLabel: "Delete" }))) return;
    await api.post(`/api/assets/stock/${kind}/${x.id}/delete`).then(() => { toast("Deleted"); setOpen(null); void reload(kind); }).catch(e => toast((e as Error).message));
  };

  // ---------------- render
  const header = (
    <PageHeader title="Assets" icon="box" color={["#ffd60a", "#ff9f0a"]}
      sub={meta.all_companies ? "Snipe-IT · every company" : `Snipe-IT · ${meta.companies.map(c => c.name).join(", ")}${can.write ? "" : " · view only"}`}
      actions={<>
        {admin && <button className="btn" onClick={() => setLinkOpen(true)}><Icon name="link" size={15} /> Link devices</button>}
        <button className="btn" onClick={() => setScan(true)} title="Scan a QR code or barcode"><Icon name="qr" size={15} /> Scan</button>
        {can.write && tab !== "people" && tab !== "catalogue" && tab !== "sims" && (tab === "overview" || tab === "hardware"
          ? <button className="btn primary" onClick={newAsset}><Icon name="plus" size={15} /> New asset</button>
          : <button className="btn primary" onClick={() => newStock(tab)}><Icon name="plus" size={15} /> New</button>)}
      </>} />
  );

  return (
    <div className="page ia-page">
      {header}
      <div className="ia-tabs" role="tablist">
        {TABS.map(([k, l, ic]) => <button key={k} role="tab" aria-selected={tab === k} className={`ia-tab${tab === k ? " on" : ""}`} onClick={() => setTab(k)}><Icon name={ic} size={15} /> {l}</button>)}
      </div>
      {coOpts.length > 1 && tab !== "catalogue" && (
        <div className="ia-chips">
          <button className={`ia-chip${!co ? " on" : ""}`} onClick={() => setCo(0)}>All companies</button>
          {coOpts.map(c => <button key={c.id} className={`ia-chip${co === c.id ? " on" : ""}`} onClick={() => setCo(c.id)}>{c.name}</button>)}
        </div>
      )}

      {tab === "overview" && <Overview ov={ov} go={setTab} />}

      {tab !== "overview" && tab !== "catalogue" && (
        <div className="ia-bar">
          <SearchBar value={q} onChange={setQ} placeholder="Search name, tag, serial, person…" debounce={0} className="grow" />
          {tab === "sims" && ["", "Active", "Spare", "Suspended", "Lost"].map(f => (
            <button key={f || "all"} className={`ia-chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>{f || "All"}</button>
          ))}
          {tab === "hardware" && ["", "deployed", "deployable", "other"].map(f => (
            <button key={f} className={`ia-chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>{{ "": "All", deployed: "Assigned", deployable: "Ready", other: "Other" }[f]}</button>
          ))}
          <div className="ia-bar-r">
            {IO.includes(tab) && <ExportMenu kind={tab as IoKind} selected={sel || undefined} canImport={can.write} onImport={() => setImportKind(tab as IoKind)} />}
            {(tab === "hardware" || tab === "sims") && <button className={`btn sm${sel ? " on" : ""}`} aria-pressed={!!sel} onClick={() => setSel(sel ? null : [])}><Icon name="check-square" size={14} /> Select</button>}
            <div className="ia-seg" role="group" aria-label="View">
              <button className={view === "cards" ? "on" : ""} aria-pressed={view === "cards"} onClick={() => setView("cards")} title="Cards"><Icon name="grid" size={14} /></button>
              <button className={view === "table" ? "on" : ""} aria-pressed={view === "table"} onClick={() => setView("table")} title="List"><Icon name="list" size={14} /></button>
            </div>
            <button className="btn sm" onClick={() => reload(tab)} title="Reload from Snipe-IT" aria-label="Reload"><Icon name="refresh" size={14} /></button>
          </div>
        </div>
      )}
      {sel && (
        <div className="ia-selbar" role="toolbar">
          <b>{sel.length} selected</b>
          <button className="btn sm" onClick={() => { const all = (tab === "sims" ? scoped(lists.sims) : scoped(lists.hardware)).map(r => r.id); setSel(sel.length === all.length ? [] : all); }}>All / none</button>
          {tab === "hardware" && <button className="btn sm primary" disabled={!sel.length} onClick={() => setLabelIds(sel)}><Icon name="printer" size={14} /> Print labels</button>}
          {can.write && <button className="btn sm" disabled={!sel.length || auditing} onClick={async () => { if (auditing) return; setAuditing(true); try { const r = await api.post<{ audited: number }>("/api/assets/audit", { ids: sel }); toast(`${r.audited} marked audited`); void reload(tab); } catch (e) { toast((e as Error).message); } finally { setAuditing(false); } }}><Icon name="check" size={14} /> Mark audited</button>}
          <button className="btn sm" onClick={() => setSel(null)}>Done</button>
        </div>
      )}

      {tab === "hardware" && (lists.hardware ? (
        <List rows={scoped(lists.hardware).filter(a => !filter || (filter === "other" ? !["deployed", "deployable"].includes(a.status_meta) : a.status_meta === filter))}
          empty="No assets here yet." onOpen={r => setOpen({ kind: "hardware", row: r })} view={view} sel={sel} setSel={setSel}
          cols={[["Tag", a => a.tag], ["Name", a => a.name || a.model], ["Serial", a => a.serial], ["Status", a => <span className={`ia-badge ${tone(a.status_meta)}`}>{a.status}</span>], ["With", a => a.assigned], ["Company", a => a.company]]}
          render={a => <>
            <div className="ia-row-main"><b>{a.name || a.model}</b><small>{[a.tag, a.model, a.serial].filter(Boolean).join(" · ")}</small></div>
            <div className="ia-row-side"><span className={`ia-badge ${tone(a.status_meta)}`}>{a.status}</span>{a.assigned && <small>→ {a.assigned}</small>}{!co && coOpts.length > 1 && <small className="faint">{a.company}</small>}</div>
          </>} />
      ) : <Skeleton rows={6} />)}

      {(tab === "accessories" || tab === "consumables" || tab === "components") && (lists[tab] ? (
        <List rows={scoped(lists[tab])} empty={`No ${tab} here yet.`} onOpen={r => setOpen({ kind: tab, row: r })} view={view}
          cols={[["Name", x => x.name], ["Category", x => x.category], ["Left", x => `${x.remaining} / ${x.qty}`], ["Location", x => x.location], ["Company", x => x.company]]}
          render={x => <>
            <div className="ia-row-main"><b>{x.name}</b><small>{[x.category, x.manufacturer, x.location].filter(Boolean).join(" · ")}</small></div>
            <div className="ia-row-side"><span className={`ia-badge ${x.low ? "warn" : x.remaining ? "ok" : "crit"}`}>{x.remaining} of {x.qty} left</span></div>
          </>} />
      ) : <Skeleton rows={5} />)}

      {tab === "licenses" && (lists.licenses ? (
        <List rows={scoped(lists.licenses)} empty="No licences here yet." onOpen={r => setOpen({ kind: "licenses", row: r })} view={view}
          cols={[["Name", x => x.name], ["Seats free", x => `${x.free} / ${x.seats}`], ["Expires", x => day(x.expires)], ["Company", x => x.company]]}
          render={x => <>
            <div className="ia-row-main"><b>{x.name}</b><small>{[x.manufacturer, x.category, x.expires && `expires ${day(x.expires)}`].filter(Boolean).join(" · ")}</small></div>
            <div className="ia-row-side"><span className={`ia-badge ${x.days_left != null && x.days_left < 0 ? "crit" : x.free ? "ok" : "warn"}`}>{x.free} of {x.seats} free</span></div>
          </>} />
      ) : <Skeleton rows={5} />)}

      {tab === "sims" && (lists.sims ? (<>
        <List rows={scoped(lists.sims).filter(x => !filter || x.status === filter)} empty="No SIM cards in your companies." onOpen={r => setOpen({ kind: "sims", row: r })} view={view} sel={sel} setSel={setSel}
          cols={[["Number", x => x.number], ["Carrier", x => x.carrier], ["Plan", x => x.plan], ["Status", x => <span className={`ia-badge ${simTone(x.status)}`}>{x.status}</span>], ["With", x => x.assigned_name || x.device], ["Company", x => x.company]]}
          render={x => <>
            <div className="ia-row-main"><b className="mono">{x.number || x.asset_tag}</b><small>{[x.carrier, x.plan, x.data_pack, x.asset_tag].filter(Boolean).join(" · ")}</small></div>
            <div className="ia-row-side"><span className={`ia-badge ${simTone(x.status)}`}>{x.status}</span>{(x.assigned_name || x.device) && <small>→ {x.assigned_name || x.device}</small>}</div>
          </>} />
        {unlinked.length > 0 && <section className="panel glass ia-unlinked"><h3>Phone-bill lines not in the inventory ({unlinked.length})</h3>
          {unlinked.map(l => <div key={l.line_id} className="ia-hist ia-seat"><div><b className="mono">{l.number}</b><small>{[l.carrier, l.plan, l.assigned_to].filter(Boolean).join(" · ")}</small></div>
            {can.write && simMeta.can_bill && <button className="btn sm" onClick={() => ask(`Add ${l.number} to the inventory`, coField(), v => api.post(`/api/assets/sims/link/${l.line_id}`, v).then(() => { toast("SIM added"); void reload("sims", "hardware"); }), "Add SIM")}>Add to inventory</button>}</div>)}
        </section>}
      </>) : <Skeleton rows={6} />)}

      {tab === "people" && (lists.people ? (
        <List rows={scoped(lists.people)} empty="Nobody in your companies is in Snipe-IT yet." onOpen={r => setOpen({ kind: "people", row: r })} view={view}
          cols={[["Name", p => p.name], ["Login", p => p.username], ["Department", p => p.department], ["Assets", p => p.assets], ["Company", p => p.company]]}
          render={p => <>
            <div className="ia-row-main"><b>{p.name}</b><small>{[p.username, p.title, p.department].filter(Boolean).join(" · ")}</small></div>
            <div className="ia-row-side">{p.assets > 0 && <span className="ia-badge info">{p.assets} asset{p.assets === 1 ? "" : "s"}</span>}{p.licenses > 0 && <small>{p.licenses} licence(s)</small>}</div>
          </>} />
      ) : <Skeleton rows={6} />)}

      {tab === "catalogue" && <Catalogue meta={meta} can={can} ask={ask} done={() => reload("meta")} toast={toast} catOpts={catOpts} makerOpts={makerOpts} locOpts={locOpts} />}

      {open?.kind === "hardware" && <AssetDrawer a={open.row} rev={open.rev || 0} can={can} onClose={() => setOpen(null)} edit={editAsset} assign={assign} giveBack={giveBack} maint={maint} audit={auditOne} del={delAsset} label={id => setLabelIds([id])} />}
      {open?.kind === "sims" && <SimDrawer x={open.row} can={can} canBill={simMeta.can_bill} seesCosts={simMeta.sees_costs} onClose={() => setOpen(null)}
        assign={() => { void load("people"); assign({ id: open.row.id, tag: open.row.number || open.row.asset_tag, assigned: open.row.assigned_name || open.row.device }); }}
        giveBack={() => giveBack({ id: open.row.id, tag: open.row.number || open.row.asset_tag, assigned: open.row.assigned_name || open.row.device })}
        edit={() => ask(`SIM ${open.row.number}`, [
          { key: "number", label: "Phone number (MSISDN)", init: open.row.number }, { key: "iccid", label: "ICCID", init: open.row.iccid },
          { key: "status", label: "Status", type: "pick", opts: ["Active", "Spare", "Suspended", "Lost"].map((n, i) => ({ id: i, name: n })), init: Math.max(0, ["Active", "Spare", "Suspended", "Lost"].indexOf(open.row.status)) },
          { key: "roaming", label: "Roaming on", type: "check", init: open.row.roaming === "On" },
          ...(simMeta.can_bill ? [{ key: "plan", label: "Plan", init: open.row.plan }, { key: "monthly_cost", label: "Monthly cost (excl. VAT)", type: "number" as const, init: open.row.monthly_cost ?? "" },
            { key: "data_pack", label: "Data", init: open.row.data_pack }, { key: "local_mins", label: "Local minutes", init: open.row.local_mins }, { key: "intl_mins", label: "International minutes", init: open.row.intl_mins }] : []),
        ], v => api.post(`/api/assets/sims/${open.row.id}`, { ...v, status: ["Active", "Spare", "Suspended", "Lost"][Number(v.status) || 0], roaming: v.roaming ? "On" : "Off" }).then(() => { toast("Saved — Phone bills updated too"); setOpen(null); void reload("sims", "hardware"); }))} />}
      {importKind && <ImportModal kind={importKind} label={TABS.find(t => t[0] === importKind)?.[1] || importKind} onClose={() => setImportKind(null)} onDone={() => void reload(importKind === "sims" ? "sims" : importKind, "overview")} />}
      {labelIds && <LabelModal ids={labelIds} onClose={() => setLabelIds(null)} />}
      {scan && <ScanModal onClose={() => setScan(false)} onFound={id => { setScan(false); setTab("hardware"); setOpen({ kind: "hardware", row: { id } }); }} />}
      {admin && linkOpen && <LinkWizard onClose={() => setLinkOpen(false)} onDone={() => void reload("hardware", "overview")} />}
      {giveTo && lists.people && lists.hardware && can.write && (() => {
        const who = lists.people!.find(p => p.id === giveTo);
        const ready = (lists.hardware || []).filter(a => a.can_checkout).map(a => ({ id: a.id, name: `${a.tag} ${a.name || a.model}`.trim(), sub: [a.model, a.category].filter(Boolean).join(" · ") }));
        return <FormModal title={`Give equipment to ${who?.name || "this person"}`} label="Assign" onClose={() => setGiveTo(null)} onDone={() => setGiveTo(null)}
          fields={[{ key: "asset_id", label: "Asset", type: "pick", opts: ready, required: true, hint: "Ready-to-deploy assets in your companies" }, { key: "note", label: "Note" }]}
          submit={v => api.post(`/api/assets/hardware/${v.asset_id}/checkout`, { to: "user", user_id: giveTo, note: v.note }).then(() => { toast("Assigned"); void reload("hardware", "people"); })} />;
      })()}
      {open && ["accessories", "consumables", "components", "licenses"].includes(open.kind) && (
        <StockDrawer kind={open.kind} x={open.row} can={can} onClose={() => setOpen(null)} edit={editStock} handOut={handOut} del={delStock} toast={toast} reload={() => reload(open.kind, "people")} />
      )}
      {open?.kind === "people" && <PersonDrawer p={open.row} onClose={() => setOpen(null)} give={can.write ? id => { setOpen(null); void load("people"); void load("hardware"); setGiveTo(id); } : undefined} />}
      {form && <FormModal title={form.title} fields={form.fields} submit={form.submit} label={form.label} dynOpts={{ people: personOpts, hardware: assetOpts }} onClose={() => setForm(null)} onDone={() => setForm(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ parts
type Col = [string, (r: Row) => React.ReactNode];
function List({ rows, render, onOpen, empty, view = "cards", cols, sel, setSel }: { rows: Row[]; render: (r: Row) => React.ReactNode; onOpen: (r: Row) => void; empty: string; view?: "cards" | "table"; cols?: Col[]; sel?: number[] | null; setSel?: (v: number[]) => void }) {
  const [n, setN] = useState(60);
  if (!rows.length) return <EmptyState icon="inbox" title={empty} />;
  const pick = (id: number) => sel && setSel && setSel(sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id]);
  const click = (r: Row) => (sel ? pick(r.id) : onOpen(r));
  const more = rows.length > n && <button className="btn" onClick={() => setN(n + 100)}>Show more ({rows.length - n})</button>;
  if (view === "table" && cols) return (
    <div className="ia-list">
      <div className="ia-table-wrap glass"><table className="ia-table hover">
        <thead><tr>{sel && <th aria-label="Select" />}{cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice(0, n).map(r => (
          <tr key={r.id} onClick={() => click(r)} className={sel?.includes(r.id) ? "sel" : ""} tabIndex={0} onKeyDown={e => { if (e.key === "Enter") click(r); }}>
            {sel && <td><input type="checkbox" checked={sel.includes(r.id)} readOnly aria-label="Select" /></td>}
            {cols.map(([h, f]) => <td key={h}>{f(r)}</td>)}
          </tr>
        ))}</tbody>
      </table></div>
      {more}<p className="faint ia-count">{rows.length} item{rows.length === 1 ? "" : "s"}</p>
    </div>
  );
  return (
    <div className="ia-list">
      {rows.slice(0, n).map(r => <button key={r.id} className={`ia-row glass${sel?.includes(r.id) ? " sel" : ""}`} onClick={() => click(r)} aria-pressed={sel ? sel.includes(r.id) : undefined}>
        {sel && <input type="checkbox" checked={sel.includes(r.id)} readOnly tabIndex={-1} aria-hidden />}{render(r)}<Icon name="chevron" size={15} /></button>)}
      {more}
      <p className="faint ia-count">{rows.length} item{rows.length === 1 ? "" : "s"}</p>
    </div>
  );
}

function Overview({ ov, go }: { ov: Row | null; go: (t: Tab) => void }) {
  if (!ov) return <Skeleton rows={4} cards={4} />;
  if (ov.error) return <EmptyState icon="danger" title="Couldn't load" hint={ov.error} />;
  const c = ov.counts || {};
  return (
    <div className="ia-ov">
      <KpiStrip items={[
        { label: "Assets", value: c.assets }, { label: "Assigned", value: c.deployed, tone: "ok" }, { label: "Ready to give", value: c.ready },
        { label: "Broken / archived", value: c.broken, tone: c.broken ? "warn" : "" }, { label: "Audit due", value: c.audit_due, tone: c.audit_due ? "warn" : "" },
        { label: "Warranty ends ≤90 d", value: c.warranty_90, tone: c.warranty_90 ? "warn" : "" }, { label: "Licences", value: c.licenses },
        { label: "Low stock", value: c.low_stock, tone: c.low_stock ? "warn" : "" }, { label: "People", value: c.people },
      ]} />
      <div className="ia-quick">{([["hardware", "Assets"], ["licenses", "Licences"], ["accessories", "Accessories"], ["people", "People"]] as [Tab, string][]).map(([k, l]) => <button key={k} className="ia-chip" onClick={() => go(k)}>{l} →</button>)}</div>
      <div className="ia-ov-grid">
        <section className="panel glass"><h3>By category</h3>{(ov.by_category || []).map(([k, v]: [string, number]) => <div key={k} className="ia-kv"><span>{k}</span><b>{v}</b></div>)}</section>
        <section className="panel glass"><h3>By company</h3>{(ov.by_company || []).map(([k, v]: [string, number]) => <div key={k} className="ia-kv"><span>{k}</span><b>{v}</b></div>)}</section>
      </div>
    </div>
  );
}

function Kv({ rows }: { rows: [string, any][] }) {
  return <div className="ia-kvs">{rows.filter(([, v]) => v != null && v !== "" && v !== "—").map(([k, v]) => <div key={k} className="ia-kv"><span>{k}</span><b>{v}</b></div>)}</div>;
}

function AssetDrawer({ a, rev = 0, can, onClose, edit, assign, giveBack, maint, audit, del, label }: { a: Row; rev?: number; can: Meta["can"]; onClose: () => void; edit: (a: Row) => void; assign: (a: Row) => void; giveBack: (a: Row) => void; maint: (a: Row) => void; audit: (a: Row) => void; del: (a: Row) => void; label: (id: number) => void }) {
  const [d, setD] = useState<Row | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    setD(null); setErr("");
    api.get<Row>(`/api/assets/hardware/${a.id}`).then(res => { if (alive) setD(res); }).catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [a.id, rev]);
  const x = d?.asset || a;
  return (
    <Drawer title={x.name || x.model || (d ? "" : "Loading…")} sub={[x.tag, x.model].filter(Boolean).join(" · ")} onClose={onClose} wide
      footer={can.write && d ? <div className="ia-acts">
        <button className="btn primary" onClick={() => assign(x)}><Icon name="upload" size={14} /> {x.assigned ? "Move" : "Assign"}</button>
        {x.assigned && <button className="btn" onClick={() => giveBack(x)}><Icon name="download" size={14} /> Return</button>}
        <button className="btn" onClick={() => edit(x)}><Icon name="pencil" size={14} /> Edit</button>
        <button className="btn" onClick={() => audit(x)}><Icon name="check" size={14} /> Audited</button>
        <button className="btn" onClick={() => maint(x)}><Icon name="wrench" size={14} /> Maintenance</button>
        {can.delete && <button className="btn danger" aria-label={`Delete ${x.tag || x.name}`} onClick={() => del(x)}><Icon name="trash" size={14} /></button>}
      </div> : undefined}>
      <div className="ia-status"><span className={`ia-badge ${tone(x.status_meta)}`}>{x.status}</span>{x.assigned && <span>with <b>{x.assigned}</b>{x.last_checkout && <small className="faint"> since {day(x.last_checkout)}</small>}</span>}</div>
      <Kv rows={[["Company", x.company], ["Asset tag", x.tag], ["Serial", x.serial], ["Model", [x.manufacturer, x.model, x.model_number].filter(Boolean).join(" ")], ["Category", x.category],
        ["Location", x.location], ["Supplier", x.supplier], ["Order no.", x.order], ["Bought", day(x.purchase_date)], ["Cost", x.purchase_cost], ["Book value", x.book_value],
        ["Warranty until", day(x.warranty_expires)], ["Expected back", day(x.expected_checkin)], ["Last audit", day(x.last_audit)], ["Next audit", day(x.next_audit)], ["End of life", day(x.eol)]]} />
      {x.notes && <p className="ia-notes">{x.notes}</p>}
      {err && <p className="ia-err">{err}</p>}
      {!d && !err && <Skeleton rows={3} />}
      {d && <QrBox id={x.id} tag={x.tag} onPrint={() => label(x.id)} />}
      {d?.maintenance?.length > 0 && <><h4 className="ia-h">Maintenance</h4>{d!.maintenance.map((m: Row) => <div key={m.id} className="ia-hist"><b>{m.title}</b><small>{[m.type, day(m.start), m.done ? `done ${day(m.done)}` : "in progress", m.cost].filter(Boolean).join(" · ")}</small></div>)}</>}
      {d?.history?.length > 0 && <><h4 className="ia-h">History</h4>{d!.history.map((h: Row, i: number) => <div key={i} className="ia-hist"><b>{h.action}{h.target && ` → ${h.target}`}</b><small>{[String(h.at || "").slice(0, 16), h.by, h.note].filter(Boolean).join(" · ")}</small></div>)}</>}
    </Drawer>
  );
}

function StockDrawer({ kind, x, can, onClose, edit, handOut, del, toast, reload }: { kind: string; x: Row; can: Meta["can"]; onClose: () => void; edit: (k: string, x: Row) => void; handOut: (k: string, x: Row) => void; del: (k: string, x: Row) => void; toast: (m: string) => void; reload: () => void }) {
  const [seats, setSeats] = useState<Row[] | null>(null);
  const [seatErr, setSeatErr] = useState("");
  const seatSeq = useRef(0);
  const loadSeats = useCallback(() => {
    if (kind !== "licenses") return;
    const seq = ++seatSeq.current;
    setSeats(null); setSeatErr("");
    api.get<{ items: Row[] }>(`/api/assets/license/${x.id}/seats`)
      .then(r => { if (seq === seatSeq.current) setSeats(r.items || []); })
      .catch(e => { if (seq === seatSeq.current) { const m = (e as Error).message; setSeatErr(m); toast(m); } });
  }, [kind, x.id, toast]);
  useEffect(loadSeats, [loadSeats]);
  const free = async (s: Row) => {
    if (!(await uiConfirm({ title: "Free this seat?", text: `${s.user || s.asset} loses this licence seat.`, confirmLabel: "Free seat" }))) return;
    await api.post(`/api/assets/license/${x.id}/seats/${s.id}/free`, {}).then(() => { toast("Seat freed"); loadSeats(); reload(); }).catch(e => toast((e as Error).message));
  };
  const lic = kind === "licenses";
  return (
    <Drawer title={x.name} sub={[x.category, x.manufacturer].filter(Boolean).join(" · ")} onClose={onClose}
      footer={can.write ? <div className="ia-acts">
        <button className="btn primary" disabled={lic ? !x.free : !x.remaining} onClick={() => handOut(kind, x)}><Icon name="upload" size={14} /> {lic ? "Give a seat" : kind === "components" ? "Fit into asset" : "Hand out"}</button>
        <button className="btn" onClick={() => edit(kind, x)}><Icon name="pencil" size={14} /> Edit</button>
        {can.delete && <button className="btn danger" aria-label={`Delete ${x.tag || x.name}`} onClick={() => del(kind, x)}><Icon name="trash" size={14} /></button>}
      </div> : undefined}>
      <Kv rows={lic ? [["Company", x.company], ["Seats", `${x.free} free of ${x.seats}`], ["Expires", day(x.expires)], ["Licensed to", x.licensed_to], ["E-mail", x.license_email], ["Supplier", x.supplier], ["Order no.", x.order], ["Bought", day(x.purchase_date)], ["Cost", x.purchase_cost]]
        : [["Company", x.company], ["In stock", `${x.remaining} of ${x.qty}`], ["Warn below", x.min || ""], ["Location", x.location], ["Model no.", x.model_number], ["Item no.", x.item_no], ["Serial", x.serial], ["Supplier", x.supplier], ["Order no.", x.order], ["Bought", day(x.purchase_date)], ["Cost each", x.purchase_cost]]} />
      {x.notes && <p className="ia-notes">{x.notes}</p>}
      {lic && <><h4 className="ia-h">Seats</h4>{seatErr ? <p className="ia-err">{seatErr}</p> : !seats ? <Skeleton rows={3} /> : seats.map(s => (
        <div key={s.id} className="ia-hist ia-seat"><div><b>{s.free ? "Free" : s.user || s.asset}</b><small>{s.name}</small></div>{!s.free && can.write && <button className="btn sm" onClick={() => free(s)}>Free</button>}</div>
      ))}</>}
    </Drawer>
  );
}

function SimDrawer({ x, can, canBill, seesCosts, onClose, assign, giveBack, edit }: { x: Row; can: Meta["can"]; canBill: boolean; seesCosts: boolean; onClose: () => void; assign: () => void; giveBack: () => void; edit: () => void }) {
  const holder = x.assigned_name || x.device;
  return (
    <Drawer title={x.number || x.asset_tag} sub={[x.carrier, x.plan, x.asset_tag].filter(Boolean).join(" · ")} onClose={onClose}
      footer={can.write ? <div className="ia-acts">
        <button className="btn primary" onClick={assign}><Icon name="upload" size={14} /> {holder ? "Move" : "Assign"}</button>
        {holder && <button className="btn" onClick={giveBack}><Icon name="download" size={14} /> Return</button>}
        <button className="btn" onClick={edit}><Icon name="pencil" size={14} /> {canBill ? "Edit SIM & plan" : "Edit SIM"}</button>
      </div> : undefined}>
      <div className="ia-status"><span className={`ia-badge ${simTone(x.status)}`}>{x.status}</span>{holder && <span>with <b>{holder}</b></span>}{x.roaming === "On" && <span className="ia-badge warn">Roaming on</span>}</div>
      <Kv rows={[["Phone number", x.number], ["ICCID", x.iccid], ["Carrier", x.carrier], ["Company", x.company], ["Asset tag", x.asset_tag], ["In device", x.device]]} />
      <h4 className="ia-h">Plan</h4>
      {x.line_id ? <Kv rows={[["Plan", x.plan], ["Data", x.data_pack], ["Local minutes", x.local_mins], ["International minutes", x.intl_mins],
        ...(seesCosts ? [["Monthly cost", x.monthly_cost != null ? `${x.monthly_cost} AED (+VAT ${x.monthly_cost_vat})` : ""], ["Billed", x.billing_active === false ? "No (suspended / lost)" : "Yes"]] as [string, any][] : [])]} />
        : <p className="faint">No phone-bill line is linked to this SIM.</p>}
      {seesCosts && x.bills?.length > 0 && <><h4 className="ia-h">Recent bills</h4><div className="ia-bills">{x.bills.slice().reverse().map((b: Row) => <div key={b.month} className="ia-kv"><span>{b.month}</span><b>{b.amount != null ? `${b.amount} AED` : "—"}{b.remark ? ` · ${b.remark}` : ""}</b></div>)}</div></>}
      <p className="faint ia-sync">Changes here and in Phone bills are kept in step: the holder lives in Snipe-IT, the plan and cost in Phone bills.</p>
    </Drawer>
  );
}

function PersonDrawer({ p: p0, onClose, give }: { p: Row; onClose: () => void; give?: (id: number) => void }) {
  const [d, setD] = useState<Row | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    setD(null); setErr("");
    api.get<Row>(`/api/assets/person/${p0.id}`).then(res => { if (alive) setD(res); }).catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [p0.id]);
  const p = d?.person || p0;
  return (
    <Drawer title={p.name || "…"} sub={[p.username, p.title, p.department].filter(Boolean).join(" · ")} onClose={onClose}
      footer={give && d ? <div className="ia-acts"><button className="btn primary" onClick={() => give(p.id)}><Icon name="plus" size={14} /> Give equipment</button></div> : undefined}>
      <Kv rows={[["Company", p.company], ["E-mail", p.email], ["Location", p.location]]} />
      <h4 className="ia-h">Everything they hold</h4>
      {err && <p className="ia-err">{err}</p>}
      {!d && !err ? <Skeleton rows={3} /> : d && (d.items.length ? d.items.map((it: Row, i: number) => (
        <div key={i} className="ia-hist"><b>{it.name}</b><small>{[it.kind, it.tag, it.serial, it.category, it.company].filter(Boolean).join(" · ")}</small></div>
      )) : <p className="faint">Nothing assigned.</p>)}
    </Drawer>
  );
}

function Catalogue({ meta, can, ask, done, toast, catOpts, makerOpts, locOpts }: { meta: Meta; can: Meta["can"]; ask: (t: string, f: Field[], s: (v: Row) => Promise<unknown>, l?: string) => void; done: () => void; toast: (m: string) => void; catOpts: (t: string) => Opt[]; makerOpts: Opt[]; locOpts: Opt[] }) {
  const [sec, setSec] = useState<"models" | "categories" | "manufacturers" | "suppliers" | "locations">("models");
  const [q, setQ] = useState("");
  const add = (kind: string, title: string, fields: Field[]) => ask(title, fields, v => api.post(`/api/assets/catalogue/${kind}`, v).then(() => { toast("Added"); done(); }), "Add");
  const typeOpts: Opt[] = ["asset", "accessory", "consumable", "component", "license"].map((t, i) => ({ id: i, name: t === "license" ? "licence" : t }));
  const adders: Record<string, () => void> = {
    models: () => add("models", "New model", [{ key: "name", label: "Model name", required: true, hint: "e.g. Latitude 5440" }, { key: "category_id", label: "Category", type: "pick", opts: catOpts("asset"), required: true },
      { key: "manufacturer_id", label: "Manufacturer", type: "pick", opts: makerOpts }, { key: "model_number", label: "Model number" }, { key: "eol", label: "End of life (months)", type: "number" }]),
    categories: () => ask("New category", [{ key: "name", label: "Name", required: true }, { key: "category_type", label: "Used for", type: "pick", opts: typeOpts, required: true, init: 0 }],
      v => api.post("/api/assets/catalogue/categories", { name: v.name, category_type: ["asset", "accessory", "consumable", "component", "license"][Number(v.category_type) || 0] }).then(() => { toast("Added"); done(); }), "Add"),
    manufacturers: () => add("manufacturers", "New manufacturer", [{ key: "name", label: "Name", required: true }, { key: "url", label: "Website" }, { key: "support_phone", label: "Support phone" }, { key: "support_email", label: "Support e-mail" }]),
    suppliers: () => add("suppliers", "New supplier", [{ key: "name", label: "Name", required: true }, { key: "contact", label: "Contact person" }, { key: "phone", label: "Phone" }, { key: "email", label: "E-mail" }, { key: "city", label: "City" }, { key: "country", label: "Country" }]),
    locations: () => add("locations", "New location", [{ key: "name", label: "Name", required: true }, { key: "parent_id", label: "Inside", type: "pick", opts: locOpts, required: !meta.all_companies }, { key: "city", label: "City" }, { key: "country", label: "Country" }]),
  };
  const rows: Row[] = sec === "models" ? meta.models.map(m => ({ id: m.id, name: m.name, sub: [m.manufacturer, m.category, m.model_number].filter(Boolean).join(" · ") }))
    : sec === "categories" ? meta.categories.map(c => ({ id: c.id, name: c.name, sub: c.type }))
    : sec === "locations" ? meta.locations.map(l => ({ id: l.id, name: l.name, sub: [l.parent, l.city, `${l.assets} assets`].filter(Boolean).join(" · ") }))
    : (meta[sec] as Opt[]).map(x => ({ id: x.id, name: x.name, sub: "" }));
  const s = q.trim().toLowerCase();
  const shown = s ? rows.filter(r => `${r.name} ${r.sub}`.toLowerCase().includes(s)) : rows;
  const del = async (r: Row) => {
    if (!(await uiConfirm({ title: `Delete ${r.name}?`, text: "Snipe-IT refuses if anything still uses it.", danger: true, confirmLabel: "Delete" }))) return;
    await api.post(`/api/assets/catalogue/${sec}/${r.id}/delete`).then(() => { toast("Deleted"); done(); }).catch(e => toast((e as Error).message));
  };
  return (
    <div className="ia-cat">
      <div className="ia-bar">
        {(["models", "categories", "manufacturers", "suppliers", "locations"] as const).map(k => <button key={k} className={`ia-chip${sec === k ? " on" : ""}`} onClick={() => setSec(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}
        <div className="ia-search"><Icon name="search" size={15} /><input className="input" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} /></div>
        {can.write && <button className="btn primary" onClick={adders[sec]}><Icon name="plus" size={14} /> Add</button>}
      </div>
      <p className="faint">Models, categories, manufacturers and suppliers are shared by every company.{sec === "locations" && !meta.all_companies ? " You see your own locations." : ""}</p>
      <div className="ia-list">
        {shown.map(r => <div key={r.id} className="ia-row glass static"><div className="ia-row-main"><b>{r.name}</b>{r.sub && <small>{r.sub}</small>}</div>{can.catalogue_delete && <button className="btn sm danger" onClick={() => del(r)} aria-label="Delete"><Icon name="trash" size={13} /></button>}</div>)}
        {!shown.length && <EmptyState icon="inbox" title="Nothing here" />}
      </div>
    </div>
  );
}
