// Home → Estate: the live estate in one native view (20 Dec 2026). Replaces the old legacy "detailed estate metrics" block
// and the 3D explorer. Data: Prometheus through /api/prom (staff only), refreshed every minute while the tab is open.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Icon } from "./bits";
import { HBars, Trend } from "./charts";
import { SpeedTest } from "./HomeWidgets";
import { DiskMaint, WeeklyUpdates } from "./WeeklyUpdates";

type R = { metric: Record<string, string>; value?: [number, string]; values?: [number, string][] };
type Pt = [number, number];
const now = () => Math.floor(Date.now() / 1000);
async function q(expr: string): Promise<R[]> {
  try { return (await api.get<{ data?: { result: R[] } }>(`/api/prom/query?query=${encodeURIComponent(expr)}`)).data?.result || []; } catch { return []; }
}
async function one(expr: string): Promise<number | null> {
  const r = await q(expr); const v = r[0]?.value ? parseFloat(r[0].value[1]) : NaN; return Number.isFinite(v) ? v : null;
}
async function rng(expr: string, span: number, step: number): Promise<Pt[]> {
  const t = now();
  try {
    const j = await api.get<{ data?: { result: R[] } }>(`/api/prom/query_range?query=${encodeURIComponent(expr)}&start=${t - span}&end=${t}&step=${step}`);
    return (j.data?.result?.[0]?.values || []).map(([a, b]) => [a, parseFloat(b)] as Pt).filter(p => Number.isFinite(p[1]));
  } catch { return []; }
}

type Fmt = "n" | "mb" | "p1" | "h" | "gb";
const fmt = (v: number | null, f: Fmt) => v == null ? "—" : f === "mb" ? `${v.toFixed(1)} Mb/s` : f === "p1" ? `${v.toFixed(1)}%` : f === "gb" ? `${Math.round(v).toLocaleString()} GB`
  : f === "h" ? (v < 1 ? `${Math.max(1, Math.round(v * 60))} min` : `${v.toFixed(1)} h`) : Math.round(v).toLocaleString();
const PROBE_UP = "sum(probe_success)", ALERTS = 'sum(grafana_alerting_alerts{state="alerting"}) or vector(0)';
const WAN = (d: "receive" | "transmit") => `rate(opnsense_interface_${d}_bytes_total{interface="pppoe0"}[5m]) * 8 / 1e6`;
//        label               query                                                 format  good when  link
const KPIS: [string, string, Fmt, "" | "high" | "low", string][] = [
  ["Services up", PROBE_UP, "n", "high", "/status"],
  ["Firing alerts", ALERTS, "n", "low", "/alerts"],
  ["AD users", 'samba_ad_users{state="enabled"}', "n", "", "/consoles/ad"],
  ["PCs online", "app_fleet_online", "n", "", "/devices"],
  ["Tablets online", "app_mdm_online", "n", "", "/devices"],
  ["VPN online", "app_vpn_online", "n", "", "/devices"],
  ["Guests running", "count(pve_up == 1)", "n", "high", "/infrastructure"],
  ["Internet down", WAN("receive"), "mb", "", "/speed"],
  ["NAS used", "max(app_nas_pool_used_pct)", "p1", "low", "/capacity"],
  ["Newest SQL backup", "min(app_erp_backup_age_seconds) / 3600", "h", "low", "/reliability"],
  ["In OneDrive", "sum(app_nas_cloudsync_remote_bytes) / 1e9", "gb", "", "/reliability"],
  ["SSO sign-ins 24 h", "app_sso_logins_24h", "n", "", ""],
];

type Kpi = { l: string; v: number | null; pts: number[]; f: Fmt; good: string; link: string };
type Data = {
  health: { score: number; parts: [string, number][] };
  kpis: Kpi[];
  traffic: { cats: string[]; down: (number | null)[]; up: (number | null)[] };
  storage: { label: string; value: number; note?: string }[];
  pipeline: { site: string; sql: number | null; files: number | null; cloud: number | null; unsynced: number | null; running: number | null }[];
  at: number;
};

async function load(): Promise<Data> {
  const health = api.get<{ score: number; parts: { label: string; pct: number }[] }>("/api/live/estate")      // the same score as the Home header
    .then(h => ({ score: h.score, parts: h.parts.map(p => [p.label, p.pct / 100] as [string, number]) })).catch(() => ({ score: 0, parts: [] as [string, number][] }));
  const kpis = Promise.all(KPIS.map(async ([l, e, f, good, link]) => {
    const [v, pts] = await Promise.all([one(e), rng(e, 86400, 1800)]);
    return { l, v, pts: pts.map(p => p[1]), f, good, link };
  }));
  const traffic = (async () => {
    const [d, u] = await Promise.all([rng(WAN("receive"), 86400, 3600), rng(WAN("transmit"), 86400, 3600)]);
    const um = new Map(u.map(p => [p[0], p[1]]));
    return { cats: d.map(p => new Date(p[0] * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })), down: d.map(p => p[1]), up: d.map(p => um.get(p[0]) ?? null) };
  })();
  const storage = (async () => {
    // every Proxmox storage the exporter reports (deduplicated by name), plus the NAS pool
    const pools = [...new Set((await q("pve_storage_size_bytes > 0")).map(r => r.metric.storage).filter(Boolean))].slice(0, 12).map(s => [s, s] as [string, string]);
    const rows = await Promise.all([["NAS pool", "max(app_nas_pool_used_pct)", "sum(app_nas_pool_size_bytes) / 1e9"] as const,
      ...pools.map(([s, n]) => [n, `100 * pve_storage_used_bytes{storage="${s}"} / pve_storage_size_bytes{storage="${s}"}`, `pve_storage_size_bytes{storage="${s}"} / 1e9`] as const)]
      .map(async ([label, pct, size]) => { const [v, gb] = await Promise.all([one(pct), one(size)]); return v == null ? null : { label, value: v, note: gb ? `${Math.round(gb).toLocaleString()} GB` : undefined }; }));
    return rows.filter((r): r is NonNullable<typeof r> => !!r).sort((a, b) => b.value - a.value);
  })();
  // backup pipeline per site label the backup exporter reports (app_erp_backup_age_seconds{site=...})
  const sites = [...new Set((await q("app_erp_backup_age_seconds")).map(r => r.metric.site).filter(Boolean))].sort().slice(0, 8)
    .map(k => [k, k.charAt(0).toUpperCase() + k.slice(1)] as [string, string]);
  const pipeline = Promise.all(sites.map(async ([k, site]) => {
    const [sql, files, cloud, unsynced, running] = await Promise.all([one(`app_erp_backup_age_seconds{site="${k}"} / 3600`), one(`app_erp_backup_files{site="${k}"}`),
      one(`min(app_nas_cloudsync_last_success_age_seconds{site="${k}"}) / 3600`), one(`sum(app_nas_cloudsync_unsynced_files{site="${k}"})`), one(`sum(app_nas_cloudsync_running{site="${k}"})`)]);
    return { site, sql, files, cloud, unsynced, running };
  }));
  return { health: await health, kpis: await kpis, traffic: await traffic, storage: await storage, pipeline: await pipeline, at: Date.now() };
}

function Spark({ pts, tone }: { pts: number[]; tone: string }) {
  if (pts.length < 2) return null;
  const lo = Math.min(...pts), hi = Math.max(...pts), sp = hi - lo || 1, n = pts.length - 1;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(i / n * 100).toFixed(1)} ${(28 - (p - lo) / sp * 24).toFixed(1)}`).join("");
  return <svg className={"es-spark " + tone} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path d={d + "L100 30L0 30Z"} className="a" /><path d={d} className="l" /></svg>;
}

function Ring({ score }: { score: number }) {
  const C = 2 * Math.PI * 52, tone = score >= 85 ? "ok" : score >= 65 ? "warn" : "bad";
  return (
    <div className={"es-ring " + tone}>
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" className="bg" /><circle cx="60" cy="60" r="52" className="fg" strokeDasharray={`${C * score / 100} ${C}`} /></svg>
      <div><b>{score}</b><small>{score >= 85 ? "Healthy" : score >= 65 ? "Needs a look" : "Attention"}</small></div>
    </div>
  );
}

const ageTone = (h: number | null, ok: number, warn: number) => h == null ? "" : h <= ok ? "ok" : h <= warn ? "warn" : "bad";

export default function EstatePanel() {
  const [d, setD] = useState<Data | null>(null), [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const refresh = useCallback(async () => { setBusy(true); try { const x = await load(); if (alive.current) setD(x); } finally { if (alive.current) setBusy(false); } }, []);
  useEffect(() => {
    alive.current = true; void refresh();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 60000);
    return () => { alive.current = false; window.clearInterval(t); };
  }, [refresh]);

  if (!d) return <div className="es"><div className="skel" style={{ height: 180 }} /><div className="skel" style={{ height: 320, marginTop: 12 }} /></div>;
  return (
    <div className="es">
      <section className="st-card es-health">
        <Ring score={d.health.score} />
        <div className="es-hb">
          <header><h3>Estate health</h3><button type="button" className="nx-btn ghost sm" onClick={refresh} disabled={busy} aria-label="Refresh"><Icon name="refresh" size={14} />{busy ? "Updating…" : `Updated ${new Date(d.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}</button></header>
          <p className="faint">Weighted score from services up, monitoring targets, firing alerts, SQL backups and the OneDrive copy.</p>
          <div className="es-parts">{d.health.parts.map(([n, v]) => <span key={n} className={v >= .99 ? "ok" : v >= .5 ? "warn" : "bad"}><i />{n}<b>{Math.round(v * 100)}%</b></span>)}</div>
        </div>
      </section>

      <section className="es-kpis">{d.kpis.map(k => {
        const delta = k.v != null && k.pts.length > 1 ? k.v - k.pts[0] : 0, small = Math.abs(delta) < ({ n: 1, mb: 0.1, p1: 0.1, h: 0.05, gb: 0.5 } as Record<Fmt, number>)[k.f];
        const better = k.good === "high" ? delta > 0 : k.good === "low" ? delta < 0 : null;
        const tone = small || better == null ? "" : better ? "good" : "bad";
        const body = (<>
          <small>{k.l}</small><b>{fmt(k.v, k.f)}</b>
          <em className={tone}>{small ? "steady · 24 h" : <>{delta > 0 ? "▲" : "▼"} {fmt(Math.abs(delta), k.f)} <span>vs 24 h</span></>}</em>
          <Spark pts={k.pts} tone={tone || "n"} />
        </>);
        return k.link ? <Link key={k.l} to={k.link} className="st-card es-k">{body}</Link> : <div key={k.l} className="st-card es-k">{body}</div>;
      })}</section>

      <div className="es-row">
        <section className="st-card es-c">
          {d.traffic.down.length ? <Trend title="Internet download · 24 h" sub="Office WAN, Mb/s, hourly average" cats={d.traffic.cats} values={d.traffic.down} fmt={v => `${v.toFixed(1)}`} />
            : <p className="faint">No traffic data.</p>}
        </section>
        <section className="st-card es-c">
          <HBars title="Storage capacity" sub="How full each pool is" rows={d.storage} fmt={v => `${v.toFixed(0)}%`} empty="No storage data." />
        </section>
      </div>

      <div className="es-row">
        <section className="st-card es-c es-pipe">
          <header><h3>Backup pipeline</h3><Link to="/reliability" className="nx-btn ghost sm">Details<Icon name="arrow-right" size={13} /></Link></header>
          <p className="faint">ERP SQL Server → NAS → OneDrive, per company</p>
          <div className="es-pipes">{d.pipeline.map(p => (
            <div key={p.site} className="es-pipe-r">
              <b>{p.site}</b>
              <span className={ageTone(p.sql, 3, 8)}><small>SQL</small>{p.sql == null ? "—" : fmt(p.sql, "h") + " ago"}</span>
              <span><small>NAS files</small>{p.files == null ? "—" : Math.round(p.files).toLocaleString()}</span>
              <span className={p.running ? "info" : ageTone(p.cloud, 3, 12)}><small>OneDrive</small>{p.running ? "copying now" : p.cloud == null ? "—" : fmt(p.cloud, "h") + " ago"}</span>
              <span className={p.unsynced ? "warn" : "ok"}><small>Waiting</small>{p.unsynced == null ? "—" : `${Math.round(p.unsynced)} file${Math.round(p.unsynced) === 1 ? "" : "s"}`}</span>
            </div>))}</div>
        </section>
        <section className="st-card es-c es-speed">
          <header><h3>Speed test</h3><Link to="/speed" className="nx-btn ghost sm">History<Icon name="arrow-right" size={13} /></Link></header>
          <p className="faint">From this device to the office server (Office) and to the internet (Internet).</p>
          <SpeedTest />
        </section>
      </div>
      <WeeklyUpdates />
      <DiskMaint />
    </div>
  );
}
