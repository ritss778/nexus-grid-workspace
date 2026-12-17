// Data Explorer — drag-and-drop charts on live dashboard data or your own file, with Graphic Walker (Kanaries, Apache-2.0, pinned 0.4.82:
// the last release that supports React 18). Everything is computed in the browser; uploaded files never leave this device.
// Datasets come from the same APIs as the pages that show them, so the server's access rules decide what each person can load.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { startTour, tourSeen, markTourSeen } from "../lib/tours";
import "./dataexplorer.css";

// The chart builder itself runs in /app/gw.html inside a sandboxed frame (see src/gw/main.tsx): its chart engine needs eval, which
// the dashboard's security policy forbids; the frame has its own policy with no network access, and no access to the sign-in.

type Row = Record<string, string | number | boolean | null>;
type Field = { fid: string; name: string; semanticType: "quantitative" | "nominal" | "ordinal" | "temporal"; analyticType: "dimension" | "measure" };
type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Source { key: string; label: string; sub: string; icon: string; allowed: boolean; load: () => Promise<Row[]> }

const iso = (t: unknown) => { const n = Number(t); if (!n) return null; return new Date(n > 1e12 ? n : n * 1000).toISOString(); };
const pct = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 1000) / 10);

/** One level of nesting is flattened ("metrics.cpu"); arrays become a comma list. */
function flat(o: Item, pre = ""): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(o)) {
    const key = pre ? `${pre}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) { if (!pre) Object.assign(out, flat(v, key)); }
    else out[key] = Array.isArray(v) ? v.map(x => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ") : (v as Row[string]);
  }
  return out;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;
/** Field types from the values: numbers are measures, ISO dates are temporal, the rest are categories. */
function inferFields(rows: Row[]): Field[] {
  const keys = [...new Set(rows.slice(0, 500).flatMap(r => Object.keys(r)))];
  return keys.map(k => {
    const vals = rows.slice(0, 500).map(r => r[k]).filter(v => v !== null && v !== undefined && v !== "");
    const num = vals.length > 0 && vals.every(v => typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())));
    const date = !num && vals.length > 0 && vals.every(v => typeof v === "string" && DATE_RE.test(v.trim()));
    const idLike = /(^|[._])(id|vmid|number|phone|ip|year)$/i.test(k);
    return num && !idLike ? { fid: k, name: k, semanticType: "quantitative", analyticType: "measure" }
      : { fid: k, name: k, semanticType: date ? "temporal" : "nominal", analyticType: "dimension" };
  });
}
/** Numbers stored as text become numbers, so measures add up. */
function normalise(rows: Row[], fields: Field[]): Row[] {
  const m = new Set(fields.filter(f => f.analyticType === "measure").map(f => f.fid));
  return rows.map(r => { const o: Row = { ...r }; for (const k of m) if (typeof o[k] === "string") o[k] = Number(o[k]); return o; });
}

/** RFC 4180 CSV (quotes, commas and new lines inside quotes; ; or tab separators are detected). */
function parseCsv(text: string): Row[] {
  const src = text.replace(/^﻿/, "");
  const first = src.split(/\r?\n/, 1)[0] || "";
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(cur); out.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); out.push(row); }
  const [head, ...body] = out.filter(r => r.some(x => x.trim() !== ""));
  if (!head) return [];
  const names = head.map((h, i) => h.trim() || `column ${i + 1}`);
  return body.map(r => Object.fromEntries(names.map((n, i) => [n, r[i] === undefined || r[i] === "" ? null : r[i]])));
}

export default function DataExplorer() {
  const { can, toast } = useApp();
  const [src, setSrc] = useState<string>(""), [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [dark, setDark] = useState(() => document.documentElement.dataset.appearance === "dark");
  useEffect(() => { const f = () => setDark(document.documentElement.dataset.appearance === "dark"); addEventListener("ga-appearance", f); return () => removeEventListener("ga-appearance", f); }, []);

  const sources: Source[] = useMemo(() => [
    { key: "infra", label: "Infrastructure", sub: "Every server, container, VM, network device and service — status, CPU, memory, disk", icon: "server", allowed: can("feature:estate"),
      load: async () => { const d = await api.get<Item>("/api/infra"); const g = Object.fromEntries((d.groups || []).map((x: Item) => [x.key, x.name]));
        return (d.nodes || []).map((n: Item) => ({ name: n.label, kind: n.kind, group: g[n.group] || n.group, status: n.status, ip: n.ip || null, vmid: n.vmid || null,
          cpu_pct: pct(n.metrics?.cpu), memory_pct: pct(n.metrics?.mem), disk_pct: pct(n.metrics?.disk), uptime_hours: n.metrics?.uptime ? Math.round(n.metrics.uptime / 360) / 10 : null, maintenance: !!n.maint })); } },
    { key: "alerts", label: "Live alerts", sub: "Open alerts with severity, category and since when", icon: "bell", allowed: can("feature:alerts"),
      load: async () => { const d = await api.get<Item>("/api/live/alerts");
        return (d.items || []).map((a: Item) => ({ title: a.title, severity: a.sev, category: a.cat, rule: a.rule, source: a.src, since: iso(a.since), hours_open: a.since ? Math.round((Date.now() / 1000 - a.since) / 360) / 10 : null })); } },
    { key: "people", label: "People directory", sub: "Everyone with an account — division, department, office, last sign-in", icon: "users", allowed: true,
      load: async () => { const d = await api.get<Item>("/api/people?q=");
        return (d.people || []).map((p: Item) => ({ name: p.name, username: p.username, title: p.title || null, division: p.division || null, department: p.department || null, office: p.ou || null,
          company_sim: !!p.sim, last_sign_in: p.last_login ? iso(Date.parse(p.last_login) / 1000) : null, has_photo: !!p.photo })); } },
    { key: "bills", label: "Mobile & data bills", sub: "Every company SIM, month by month — plan, amount, above plan", icon: "smartphone", allowed: can("feature:billing"),
      load: async () => { const d = await api.get<Item>("/api/billing/summary"); const out: Row[] = [];
        for (const m of d.months || []) for (const l of d.lines || []) { const e = m.entries?.[String(l.id)]; if (!e || e.amount == null) continue;
          out.push({ month: `${m.month}-01`, number: l.number, operator: l.operator, person: l.person || l.label || null, plan: l.plan || null, plan_aed: l.price_vat, amount_aed: e.amount, above_plan_aed: Math.round((e.amount - l.price_vat) * 100) / 100, usage: e.usage || null }); }
        return out; } },
  ], [can]);

  const open = async (s: Source) => {
    setSrc(s.key); setLabel(s.label); setRows(null); setErr(""); setBusy(true);
    try { const r = await s.load(); setRows(r); if (!r.length) setErr("This dataset is empty right now."); }
    catch (e) { setErr((e as Error).message || "Couldn't load this dataset."); }
    finally { setBusy(false); }
  };
  const upload = async (f: File) => {
    if (f.size > 50 * 1024 * 1024) { toast("That file is larger than 50 MB — split it first."); return; }
    setSrc("file"); setLabel(f.name); setRows(null); setErr(""); setBusy(true);
    try {
      const text = await f.text();
      let r: Row[];
      if (/\.json$/i.test(f.name) || /^\s*[[{]/.test(text)) {
        const j = JSON.parse(text); const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.items) ? j.items : Array.isArray(j?.rows) ? j.rows : null;
        if (!arr) throw new Error("The JSON file needs a list of records (an array of objects).");
        r = arr.filter((x: unknown) => x && typeof x === "object").map((x: Item) => flat(x));
      } else r = parseCsv(text);
      if (!r.length) throw new Error("No rows found in that file.");
      setRows(r.slice(0, 200000));
      if (r.length > 200000) toast("Only the first 200,000 rows are used.");
    } catch (e) { setErr((e as Error).message || "Couldn't read that file."); }
    finally { setBusy(false); }
  };
  const fields = useMemo(() => (rows ? inferFields(rows) : []), [rows]);
  const data = useMemo(() => (rows ? normalise(rows, fields) : []), [rows, fields]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {                                    // the frame says "ready" (only messages from our own frame count)
    const on = (e: MessageEvent) => { if (e.source && e.source === frame.current?.contentWindow && e.data?.type === "gw:ready") setReady(true); };
    addEventListener("message", on); return () => removeEventListener("message", on);
  }, []);
  useEffect(() => {                                    // hand the data over (the frame's origin is opaque, so the target is its window object itself)
    if (ready && rows?.length) frame.current?.contentWindow?.postMessage({ type: "gw:data", rows: data, fields, dark, key: `${src}:${label}:${rows.length}` }, "*");
  }, [ready, data, fields, rows, src, label]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ type: "gw:theme", dark }, "*"); }, [dark, ready]);
  useEffect(() => { if (!tourSeen("explorer")) { markTourSeen("explorer"); const t = setTimeout(() => toast("First time here? A 3-step tour shows how it works.", { label: "Show me", run: () => { void startTour("explorer"); } }), 1500); return () => clearTimeout(t); } }, []); // eslint-disable-line

  return (
    <div className="page dx">
      <PageHeader title="Data Explorer" sub="Drag-and-drop charts on live dashboard data or your own CSV / JSON — computed on this device, nothing is uploaded"
        icon="chart" color={["#30d158", "#0a84ff"]} actions={<button className="btn sm" onClick={() => { void startTour("explorer"); }}><Icon name="sparkles" size={14} />Tour</button>} />
      <section className="dx-sources" data-tour="dx-sources">
        {sources.filter(s => s.allowed).map(s => (
          <button key={s.key} type="button" className={"dx-src glass" + (src === s.key ? " on" : "")} onClick={() => { void open(s); }} disabled={busy && src === s.key}>
            <span className="dx-ic"><Icon name={s.icon} size={18} /></span><span className="dx-tx"><b>{s.label}</b><small>{s.sub}</small></span>
          </button>
        ))}
        <label className={"dx-src glass dx-file" + (src === "file" ? " on" : "")}>
          <span className="dx-ic"><Icon name="upload" size={18} /></span><span className="dx-tx"><b>Your own file</b><small>CSV or JSON, up to 50 MB · from Excel: Save As → CSV</small></span>
          <input type="file" accept=".csv,.json,.tsv,.txt,text/csv,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
        </label>
      </section>
      {err && <div className="glass empty err"><p>{err}</p>{(() => { const cur = sources.find(s => s.key === src); return cur ? <button className="btn sm" onClick={() => { void open(cur); }}>Retry</button> : null; })()}</div>}
      {!src && <div className="glass empty dx-hint"><Icon name="chart" size={22} /><div><b>Pick a dataset above to start.</b><p className="faint">Then drag fields onto X and Y. Measures (numbers) are summed; dimensions (categories, dates) split the chart.</p></div></div>}
      {src && (
        <section className="dx-walker" data-tour="dx-walker" style={{ display: err && !rows?.length ? "none" : undefined }}>
          {rows && rows.length > 0 && !busy && <div className="dx-meta faint"><b>{label}</b> · {rows.length.toLocaleString()} rows · {fields.length} fields ({fields.filter(f => f.analyticType === "measure").length} measures)</div>}
          {(busy || !ready || !rows) && <Skeleton cards={2} />}
          <iframe ref={frame} className="dx-frame" src="/app/gw.html" title="Chart builder" sandbox="allow-scripts allow-downloads"
            style={{ visibility: ready && rows && !busy ? "visible" : "hidden", height: ready && rows && !busy ? undefined : 0 }} />
        </section>
      )}
    </div>
  );
}
