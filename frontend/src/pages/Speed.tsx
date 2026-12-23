// Internet speed — tests to a nearby server every 3 hours (nexus-speedtest), history + "Run now". Backend: extras.py /api/speed.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { SERIES } from "../components/charts";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const RANGES: [string, number][] = [["24 h", 1], ["7 days", 7], ["30 days", 30]];
const dt = (t: number) => new Date(t * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Speed() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/speed", 60000);
  const [days, setDays] = useState(7), [busy, setBusy] = useState(false);
  const pollTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(pollTimer.current), []);
  const pts = useMemo(() => ((d?.history || []) as Item[]).filter(r => r.ok && Date.now() / 1000 - r.t < days * 86400), [d, days]);
  if (err && !d) return <div className="page speed"><PageHeader title="Internet speed" icon="signal" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const L = d.latest, run = async () => { if (busy) return; setBusy(true); try { const r = await api.post<Item>("/api/speed/run"); toast(r.message); window.clearTimeout(pollTimer.current); pollTimer.current = window.setTimeout(refresh, 70000); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const tone = (v?: number | null) => (v == null ? "" : v >= 100 ? "ok" : v >= 50 ? "warn" : "bad");
  return (
    <div className="page speed">
      <PageHeader title="Internet speed" sub={`Speed tests to ${d.server || "the nearest test server"} every ${d.every} — so slow days and ISP problems are on record.`} icon="signal" color={["#30d158", "#64d2ff"]}
        actions={<button className="btn primary" disabled={busy || d.running} onClick={run}><Icon name="play" size={14} />{d.running ? "Running…" : busy ? "Starting…" : "Run a test now"}</button>} />
      <div className="sp-kpis">
        <div className="panel glass sp-k"><small>Download</small><b className={tone(L?.down)}>{L ? L.down.toFixed(0) : "—"}<i>Mbit/s</i></b><span>7-day average {d.avg?.down?.d7 ?? "—"}</span></div>
        <div className="panel glass sp-k"><small>Upload</small><b>{L ? L.up.toFixed(0) : "—"}<i>Mbit/s</i></b><span>7-day average {d.avg?.up?.d7 ?? "—"}</span></div>
        <div className="panel glass sp-k"><small>Ping</small><b className={L && L.ping > 60 ? "warn" : ""}>{L ? L.ping.toFixed(0) : "—"}<i>ms</i></b><span>7-day average {d.avg?.ping?.d7 ?? "—"}</span></div>
        <div className="panel glass sp-k"><small>Last test</small><b className="sm">{L ? dt(L.t) : "never"}</b><span>{d.tests ?? 0} tests · {d.failures_7d ?? 0} failed in 7 days · {L?.isp || ""}</span></div>
      </div>
      <section className="panel glass">
        <header><h2>Speed over time</h2><small>Mbit/s · one point per test</small>
          <div className="seg" style={{ marginLeft: "auto" }}>{RANGES.map(([l, n]) => <button key={n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{l}</button>)}</div></header>
        {pts.length < 2 ? <div className="faint" style={{ padding: 20 }}>Not enough tests yet in this range — one runs every 3 hours.</div> : <Chart pts={pts} />}
      </section>
      <section className="panel glass">
        <header><h2>Recent tests</h2><small>newest first</small></header>
        <div className="ctable-wrap" tabIndex={0} role="region" aria-label="Table, scrollable"><table className="ctable"><thead><tr><th>When</th><th>Download</th><th>Upload</th><th>Ping</th><th>Server</th></tr></thead>
          <tbody>{((d.history || []) as Item[]).slice(-40).reverse().map(r => <tr key={r.t}><td>{dt(r.t)}</td>{r.ok ? <><td><b>{r.down.toFixed(1)}</b> Mbit/s</td><td>{r.up.toFixed(1)} Mbit/s</td><td>{r.ping.toFixed(0)} ms</td><td className="faint">{r.server}</td></>
            : <td colSpan={4} className="bad-t">Failed: {r.error}</td>}</tr>)}</tbody></table></div>
      </section>
    </div>
  );
}

function Chart({ pts }: { pts: Item[] }) {
  const W = 900, H = 260, P = { l: 44, r: 12, t: 12, b: 26 };
  const [hov, setHov] = useState<number | null>(null), ref = useRef<SVGSVGElement>(null);
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t, max = Math.max(...pts.map(p => Math.max(p.down, p.up))) * 1.1 || 1;
  const x = (t: number) => P.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r), y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const line = (k: string) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(max * f));
  const move = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(), mx = ((e.clientX - b.left) / b.width) * W;
    let best = 0; pts.forEach((p, i) => { if (Math.abs(x(p.t) - mx) < Math.abs(x(pts[best].t) - mx)) best = i; }); setHov(best); };
  const h = hov != null ? pts[hov] : null;
  return (
    <div className="sp-chart">
      <div className="sp-legend"><span style={{ ["--c" as string]: SERIES[0] }}>Download</span><span style={{ ["--c" as string]: SERIES[1] }}>Upload</span></div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Download and upload speed over time" onPointerMove={move} onPointerLeave={() => setHov(null)}>
        {ticks.map(v => <g key={v}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="grid" /><text x={P.l - 6} y={y(v) + 4} textAnchor="end" className="ax">{v}</text></g>)}
        <text x={P.l} y={H - 6} className="ax">{new Date(t0 * 1000).toLocaleDateString([], { day: "numeric", month: "short" })}</text>
        <text x={W - P.r} y={H - 6} textAnchor="end" className="ax">{new Date(t1 * 1000).toLocaleDateString([], { day: "numeric", month: "short" })}</text>
        <path d={line("down")} fill="none" stroke={SERIES[0]} strokeWidth="2" strokeLinejoin="round" />
        <path d={line("up")} fill="none" stroke={SERIES[1]} strokeWidth="2" strokeLinejoin="round" />
        {h && <g><line x1={x(h.t)} x2={x(h.t)} y1={P.t} y2={H - P.b} className="cross" />
          <circle cx={x(h.t)} cy={y(h.down)} r="5" fill={SERIES[0]} className="dot" /><circle cx={x(h.t)} cy={y(h.up)} r="5" fill={SERIES[1]} className="dot" /></g>}
      </svg>
      {h && <div className="sp-tip" style={{ left: `${(x(h.t) / W) * 100}%` }}><b>{dt(h.t)}</b><span><i style={{ background: SERIES[0] }} />Download {h.down.toFixed(1)}</span><span><i style={{ background: SERIES[1] }} />Upload {h.up.toFixed(1)}</span><span className="faint">Ping {h.ping.toFixed(0)} ms</span></div>}
    </div>
  );
}
