// Capacity planner — how full each storage pool is, how fast it grows and when it will run out (linear trend over 14 days).
// Backend: /api/infra/capacity (backend/app/infra.py, Prometheus). Read-only.
import { PageHeader, Skeleton } from "../components/ui";
import { usePoll } from "../store";
import "./infra.css";

type P = { name: string; size: number; used: number; pct: number | null; per_day: number | null; days_to_full: number | null; history: [number, number][] };
const gb = (b?: number | null) => b == null ? "—" : b >= 1e12 ? (b / 1e12).toFixed(2) + " TB" : (b / 1e9).toFixed(b >= 1e11 ? 0 : 1) + " GB";
const when = (d: number) => d <= 0 ? "now (full)" : d > 3650 ? "not in the foreseeable future" : d > 365 ? `in about ${(d / 365).toFixed(1)} years` : d > 60 ? `in about ${Math.round(d / 30)} months` : d === 1 ? "in about 1 day" : `in about ${d} days`;
function Spark({ h, tone }: { h: [number, number][]; tone: string }) {
  if (h.length < 2) return null;
  const v = h.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1, W = 320, H = 70;
  const d = h.map((p, i) => `${i ? "L" : "M"}${(i / (h.length - 1) * W).toFixed(1)} ${(H - 6 - (p[1] - lo) / r * (H - 12)).toFixed(1)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="cp-sp" aria-label="Last 30 days"><path d={`${d} L${W} ${H} L0 ${H}Z`} fill={tone} opacity=".18" /><path d={d} fill="none" stroke={tone} strokeWidth="2.4" strokeLinejoin="round" /></svg>;
}

export default function Capacity() {
  const { data: d, error: err, refresh } = usePoll<{ pools: P[] }>("/api/infra/capacity", 120000);
  if (err && !d) return <div className="page im"><PageHeader title="Capacity planner" icon="chart" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const pools = d.pools || [];
  const first = pools.find(p => p.days_to_full != null && p.days_to_full < 3650);
  return (
    <div className="page im">
      <PageHeader title="Capacity planner" sub={first ? `${first.name} is the next to fill: ${when(first.days_to_full!)}.` : "No storage pool is on course to fill up."} icon="chart" color={["#ff9f0a", "#30d158"]} />
      <div className="au-grid">{pools.map(p => {
        const tone = (p.pct ?? 0) > 90 || (p.days_to_full ?? 9999) < 14 ? "var(--st-crit, #ff453a)" : (p.pct ?? 0) > 75 || (p.days_to_full ?? 9999) < 60 ? "var(--st-warn, #ff9f0a)" : "var(--st-ok, #30d158)";
        return <section key={p.name} className="panel glass cp-card" style={{ ["--t" as string]: tone }}>
          <header><h2>{p.name}</h2><b style={{ color: tone }}>{p.pct ?? "?"}%</b></header>
          <div className="im-bar" style={{ gridTemplateColumns: "1fr" }}><i style={{ height: 10 }}><b style={{ width: (p.pct || 0) + "%", background: tone }} /></i></div>
          <p className="cp-n">{gb(p.used)} of {gb(p.size)} · {gb(p.size != null && p.used != null ? p.size - p.used : null)} free</p>
          <Spark h={p.history} tone={tone} /><small className="faint">last 30 days</small>
          <p className="cp-f">{p.per_day == null ? "Not enough history yet." : p.per_day <= 1e6 ? "Not growing — stable." : <>Growing <b>{gb(p.per_day)}</b> a day. {p.days_to_full != null && <>Full <b>{when(p.days_to_full)}</b>.</>}</>}</p>
        </section>; })}</div>
      <p className="faint">Forecast = straight-line trend over the last 14 days. Big one-off changes (a new VM, a deleted backup) shift it, so treat it as a guide.</p>
    </div>
  );
}
