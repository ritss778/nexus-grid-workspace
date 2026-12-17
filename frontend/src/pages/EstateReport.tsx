// Estate report — one printable page that sums up the infrastructure for owners and managers: health, servers, incidents, backups,
// storage, domain, planned work. Built from the existing read-only APIs; "Print / PDF" uses the browser, "Copy as text" for e-mail.
import { useEffect, useRef, useState } from "react";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./infra.css";

type A = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const dur = (m: number | null) => m == null ? "—" : m < 90 ? Math.round(m) + " min" : (m / 60).toFixed(1) + " h";

export default function EstateReport() {
  const { toast } = useApp();
  const { data: inf, error: err, refresh } = usePoll<A>("/api/infra", 60000), { data: inc } = usePoll<A>("/api/automations/incidents", 60000), { data: rel } = usePoll<A>("/api/reliability", 120000), { data: mt } = usePoll<A>("/api/maintenance", 120000);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  if (err && !inf) return <div className="page im"><PageHeader title="Estate report" icon="file-text" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!inf) return <div className="page"><Skeleton cards={4} /></div>;
  const nodes: A[] = inf.nodes || [], pools: A[] = inf.pools || [], srv = nodes.filter(n => n.kind === "ct" || n.kind === "vm"), down = nodes.filter(n => n.status === "down" && n.kind !== "pool");
  const d = inf.domain || { joined: [], pending: [], windows: [] }, joined = d.joined || [], pending = d.pending || [], windows = d.windows || [];
  const today = new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const planned = (mt?.windows || []).filter((w: A) => w.end > Date.now() / 1000);
  const lines = [`NEXUS-GRID estate report — ${today}`, "",
    `Servers: ${srv.filter(n => n.status === "up").length} of ${srv.length} up. Services: ${nodes.filter(n => n.kind === "svc" && n.status === "up").length} of ${nodes.filter(n => n.kind === "svc").length} up.`,
    down.length ? "Down now: " + down.map(n => n.label).join(", ") : "Nothing is down.",
    inc ? `Incidents (30 days): ${inc.month ?? 0}; average recovery ${dur(inc.avg_min)}.` : "", rel ? `Safety score ${rel.score ?? 0}/100; ${rel.backups?.covered ?? 0}/${rel.backups?.total ?? 0} machines backed up.` : "",
    "Storage: " + pools.map((p: A) => `${p.name} ${p.pct ?? "?"}%`).join(", "), `Linux joined to the domain: ${joined.length} of ${joined.length + pending.length}${pending.length ? " (waiting: " + pending.join(", ") + ")" : ""}. Windows servers (not joined by policy): ${windows.join(", ")}.`,
    planned.length ? "Planned work: " + planned.map((w: A) => w.title).join("; ") : "No maintenance planned."].filter(x => x !== "");
  const copy = () => navigator.clipboard?.writeText(lines.join("\n")).then(() => { setCopied(true); window.clearTimeout(copyTimer.current); copyTimer.current = window.setTimeout(() => setCopied(false), 1500); }).catch(() => toast("Copy failed"));
  return (
    <div className="page im er">
      <PageHeader title="Estate report" sub={today} icon="chart" color={["#0a84ff", "#5e5ce6"]} actions={<span className="er-noprint" style={{ display: "flex", gap: 8 }}><button className="btn" onClick={copy}>{copied ? "Copied ✓" : "Copy as text"}</button><button className="btn primary" onClick={() => window.print()}>Print / PDF</button></span>} />
      <div className="im-kpis">
        <div className={down.length ? "bad" : "ok"}><b>{down.length ? down.length : "All up"}</b><small>{down.length ? "Down right now" : "Nothing down"}</small></div>
        <div><b>{srv.filter(n => n.status === "up").length}<em>/{srv.length}</em></b><small>Servers up</small></div>
        <div><b>{rel ? (rel.score ?? "—") : "—"}</b><small>Safety score</small></div>
        <div><b>{inc ? (inc.month ?? 0) : "—"}</b><small>Incidents, 30 days</small></div>
        <div><b>{inc ? dur(inc.avg_min) : "—"}</b><small>Average recovery</small></div>
      </div>
      <div className="er-grid">
        <section className="panel glass"><header><h2>Needs attention</h2></header>{down.length ? <div className="rows">{down.map(n => <div key={n.id} className="bk-mine"><span><b><i className="im-dot down" /> {n.label}</b><small>{n.desc}{n.ip ? " · " + n.ip : ""}</small></span></div>)}</div> : <p className="faint">Nothing is down.</p>}</section>
        <section className="panel glass"><header><h2>Storage</h2></header><div className="im-bars">{pools.map((p: A) => <div key={p.name} className="im-bar"><span style={{ width: 120 }}>{p.name}</span><i><b style={{ width: (p.pct || 0) + "%" }} className={p.pct > 90 ? "bad" : p.pct > 75 ? "warn" : ""} /></i><em>{p.pct ?? "?"}%</em></div>)}</div></section>
        <section className="panel glass"><header><h2>Domain</h2><small>{d.name || ""}</small></header><p><b>{joined.length}</b> Linux machines joined{pending.length ? <>, <b>{pending.length}</b> waiting: {pending.join(", ")}</> : ""}.</p><p className="faint">Windows servers are not joined by policy: {windows.join(", ")}.</p></section>
        <section className="panel glass"><header><h2>Backups</h2></header>{rel ? <p><b>{rel.backups?.covered}/{rel.backups?.total}</b> machines covered. Average uptime (30 days): <b>{rel.summary?.avg30}%</b>.</p> : <p className="faint">Not available.</p>}</section>
        <section className="panel glass"><header><h2>Planned work</h2></header>{planned.length ? <div className="rows">{planned.map((w: A) => <div key={w.id} className="bk-mine"><span><b>{w.title}</b><small>{new Date(w.start * 1000).toLocaleString()} → {new Date(w.end * 1000).toLocaleString()}</small></span></div>)}</div> : <p className="faint">No maintenance planned.</p>}</section>
        <section className="panel glass"><header><h2>Most frequent problems</h2><small>30 days</small></header>{inc?.worst?.length ? <div className="im-svcs">{inc.worst.map(([n, c]: [string, number]) => <button key={n}>{n}<small>{c}×</small></button>)}</div> : <p className="faint">No repeat problems.</p>}</section>
      </div>
    </div>
  );
}
