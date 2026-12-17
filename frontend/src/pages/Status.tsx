// Service status — what is up and what is down, for everyone. Data comes from the public status page IT keeps in Uptime Kuma
// (backend extras.py /api/status); nothing here exposes more than that page does.
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, PageHeader, Skeleton, Tile } from "../components/ui";
import { usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TONE: Record<string, string> = { up: "ok", down: "crit", pending: "warn", maintenance: "info", unknown: "" };
const LABEL: Record<string, string> = { up: "Working", down: "Down", pending: "Checking", maintenance: "Maintenance", unknown: "No data" };

export default function Status() {
  const { data: d, error: err, refresh } = usePoll<Item>("/api/status", 30000);
  void api;
  if (err && !d) return <div className="page"><PageHeader title="Service status" icon="activity" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  if (!d.configured) return (
    <div className="page"><PageHeader title="Service status" sub="Is everything working?" icon="activity" color={["#30d158", "#00a86b"]} />
      <section className="panel glass" style={{ textAlign: "center", padding: 30 }}><Icon name="activity" size={30} />
        <h2>{d.reason === "unreachable" ? "The status service isn't answering" : "The status page isn't set up yet"}</h2>
        <p className="faint" style={{ maxWidth: 520, margin: "6px auto" }}>{d.reason === "setup" ? "Uptime Kuma has not been set up yet: open it once, choose SQLite and create the admin account." :
          d.reason === "no-page" ? <>In Uptime Kuma open <b>Status Pages → New</b>, use the address <code>{d.slug}</code>, and add the monitors you want people to see.</> : "IT is looking at it."}</p>
        <a className="btn primary" href="https://status.example.com/" target="_blank" rel="noopener noreferrer">Open Uptime Kuma</a></section></div>);
  const all = (d.groups as Item[]).flatMap(g => g.monitors as Item[]);
  return (
    <div className="page">
      <PageHeader title={d.title || "Service status"} sub="Live view of the company's systems — refreshes every 30 seconds." icon="activity" color={d.down ? ["#ff453a", "#ff9f0a"] : ["#30d158", "#00a86b"]} />
      <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><a className="btn" href={`https://status.example.com/status/${d.slug}`} target="_blank" rel="noopener noreferrer">Public status page</a><a className="btn" href="https://status.example.com/dashboard" target="_blank" rel="noopener noreferrer">Manage monitors (Uptime Kuma)</a></p>
      {d.incident && <section className="panel glass"><b>{d.incident.title}</b><p style={{ margin: "6px 0 0" }}>{d.incident.content}</p></section>}
      <div className="tiles"><Tile label="Working" value={d.up} tone="ok" /><Tile label="Down" value={d.down} tone={d.down ? "crit" : undefined} /><Tile label="Overall" value={d.down ? "Problems" : "All good"} tone={d.down ? "crit" : "ok"} /></div>
      {(d.groups as Item[]).map(g => (
        <section key={g.name} className="panel glass"><header><h2>{g.name || "Services"}</h2><small>{g.monitors.length}</small></header>
          <div className="rows">{(g.monitors as Item[]).map(m => (
            <div key={m.id} className="bk-mine"><span><b>{m.name}</b><small>{m.status === "down" && m.msg ? m.msg : `${m.uptime24.toFixed(m.uptime24 === 100 ? 0 : 2)}% up in 24 h${m.ping != null ? ` · ${m.ping} ms` : ""}`}</small></span>
              <span aria-hidden style={{ display: "flex", gap: 2 }}>{(m.history as number[]).map((s, i) => <i key={i} style={{ width: 4, height: 16, borderRadius: 2, background: s === 1 ? "#30d158" : s === 0 ? "#ff453a" : "#ff9f0a" }} />)}</span>
              <Badge tone={TONE[m.status]}>{LABEL[m.status]}</Badge></div>))}</div></section>))}
      {!all.length && <p className="faint">The status page has no monitors yet — add some in Uptime Kuma.</p>}
    </div>
  );
}
