// Logs — search the company log store (Loki, container 137) without leaving the dashboard (backend/app/logs.py). IT staff only.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import "./infra.css";

type Meta = { host: string[]; job: string[]; unit: string[]; level: string[] };
type Row = { t: number; host: string; unit: string; level: string; line: string };
type Res = { rows: Row[]; volume: [number, number][]; step: number; logql: string; truncated: boolean };
const RANGES: [number, string][] = [[15, "15 min"], [60, "1 hour"], [360, "6 hours"], [1440, "24 hours"], [10080, "7 days"]];
const lvl = (l: string) => /^(err|error|crit|critical|alert|emerg|fatal)/i.test(l) ? "bad" : /^warn/i.test(l) ? "warn" : /^(debug|trace)/i.test(l) ? "dim" : "";

function Spark({ v }: { v: [number, number][] }) {
  if (v.length < 2) return null;
  const max = Math.max(...v.map(x => x[1]), 1), w = 600, h = 46, bw = w / v.length;
  return <svg className="lg-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-label="Log volume over time">{v.map((x, i) => <rect key={i} x={i * bw + 1} width={Math.max(bw - 2, 1)} y={h - (x[1] / max) * (h - 4) - 2} height={(x[1] / max) * (h - 4) + 2} rx="2" />)}</svg>;
}

export default function Logs() {
  const { toast } = useApp();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [f, setF] = useState({ host: "", unit: "", level: "", q: "", minutes: 60 });
  const [res, setRes] = useState<Res | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [live, setLive] = useState(false), [open, setOpen] = useState<number | null>(null);
  const fr = useRef(f); fr.current = f;
  const runSeq = useRef(0);
  useEffect(() => { api.get<Meta>("/api/logs/meta").then(setMeta).catch(e => setErr((e as Error).message)); }, []);
  const run = useCallback(async () => {
    const seq = ++runSeq.current;
    const x = fr.current, p = new URLSearchParams({ minutes: String(x.minutes), limit: "400" });
    (["host", "unit", "level", "q"] as const).forEach(k => x[k] && p.set(k, x[k]));
    setBusy(true);
    try {
      const data = await api.get<Res>("/api/logs/query?" + p);
      if (seq === runSeq.current) { setRes(data); setErr(""); }
    } catch (e) {
      if (seq === runSeq.current) setErr((e as Error).message);
    } finally {
      if (seq === runSeq.current) setBusy(false);
    }
  }, []);
  useEffect(() => { run(); }, [run, f.host, f.unit, f.level, f.minutes]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => { if (!document.hidden) run(); }, 5000);
    const vis = () => { if (!document.hidden) run(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [live, run]);
  const sel = (k: "host" | "unit" | "level", label: string, opts: string[] | undefined) => <select aria-label={label} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })}><option value="">{label}: all</option>{(opts || []).map(o => <option key={o}>{o}</option>)}</select>;
  const copy = (r: Row) => navigator.clipboard?.writeText(`${new Date(r.t).toISOString()} ${r.host} ${r.unit} ${r.line}`).then(() => toast("Copied line")).catch(() => toast("Copy failed"));
  const dl = () => { if (!res) return; const b = new Blob([res.rows.map(r => `${new Date(r.t).toISOString()}\t${r.host}\t${r.unit}\t${r.level}\t${r.line}`).join("\n")], { type: "text/plain" }), a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "logs.txt"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  return (
    <div className="page lg">
      <PageHeader title="Logs" sub="Search what the servers, firewall, domain controller and apps have written — all in one place." icon="file" color={["#64d2ff", "#5e5ce6"]} />
      <section className="panel glass">
        <form className="lg-bar" onSubmit={e => { e.preventDefault(); run(); }}>
          <input type="search" placeholder="Search the text, e.g. failed password" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} aria-label="Search text" maxLength={200} />
          {sel("host", "Machine", meta?.host)}{sel("unit", "Service", meta?.unit)}{sel("level", "Level", meta?.level)}
          <select aria-label="Time range" value={f.minutes} onChange={e => setF({ ...f, minutes: +e.target.value })}>{RANGES.map(([m, l]) => <option key={m} value={m}>Last {l}</option>)}</select>
          <button className="btn primary" disabled={busy}>{busy ? "Searching…" : "Search"}</button>
          <label className="lg-live"><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} /> Live</label>
          <button type="button" className="btn" onClick={dl} disabled={!res?.rows?.length}>Download</button>
        </form>
        {err && <p className="bad">{err}</p>}
        {res && <><Spark v={res.volume || []} /><small className="faint">{(res.rows || []).length}{res.truncated ? "+" : ""} lines · newest first{res.truncated ? " · showing the latest 400, narrow the search to see more" : ""}</small></>}
      </section>
      <section className="panel glass lg-list" tabIndex={0} aria-label="Log lines">
        {!res && busy && !err && <Skeleton rows={8} />}
        {res && !(res.rows || []).length && <p className="faint">Nothing matched. Try a longer time range or fewer filters.</p>}
        {(res?.rows || []).map((r, i) => (
          <div key={i} className={`lg-row ${lvl(r.level)} ${open === i ? "open" : ""}`} onClick={() => setOpen(open === i ? null : i)}>
            <time>{new Date(r.t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
            <b>{r.host}</b><em>{r.unit}</em><span>{r.line}</span>
            {open === i && <button className="btn" onClick={e => { e.stopPropagation(); copy(r); }}>Copy line</button>}
          </div>))}
      </section>
    </div>
  );
}
