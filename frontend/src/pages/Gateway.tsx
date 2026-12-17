// API gateway — the one door between the dashboard and the apps' APIs: which services it guards, how much traffic, what it refused (backend/gateway + gatewayapi.py). Superadmins.
import { PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./infra.css";

type Svc = { calls_1h: number; calls_24h: number; errors_24h: number; blocked_24h: number; avg_ms: number; last: number; rate_per_min: number; rules: string[]; secret: string; target: string };
type Row = { t: number; svc: string; who: string; m: string; p: string; s: number; ms: number; o: string };
type D = { services: Record<string, Svc>; consumers: Record<string, number>; recent: Row[]; since: number };
const NAMES: Record<string, string> = { wiki: "Wiki (BookStack)", sso: "Single sign-on (Authentik)", n8n: "Automation (n8n)", kasm: "Workspaces (Kasm)", hc: "Scheduled jobs (Healthchecks)", ollama: "AI models (Ollama)", tasks: "Tasks (Vikunja)" };
const ago = (t: number) => { if (!t) return "never"; const s = Date.now() / 1000 - t; return s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 172800 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " days ago"; };

export default function Gateway() {
  const { me } = useApp();
  const isSuper = !!me.user.superadmin;
  const { data: d, error: err, refresh } = usePoll<D>(isSuper ? "/api/gateway/overview" : null, 10000);
  if (!isSuper) return <div className="page im gwp"><PageHeader title="API gateway" icon="shield" /><div className="glass empty">API gateway is not part of your access.</div></div>;
  if (err && !d) return <div className="page im gwp"><PageHeader title="API gateway" icon="shield" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const svcs = Object.entries(d.services || {}), recent = d.recent || [], tot = svcs.reduce((a, [, v]) => a + v.calls_24h, 0), blocked = svcs.reduce((a, [, v]) => a + v.blocked_24h, 0), errs = svcs.reduce((a, [, v]) => a + v.errors_24h, 0);
  const max = Math.max(1, ...svcs.map(([, v]) => v.calls_24h));
  return (
    <div className="page im gwp">
      <PageHeader title="API gateway" sub="The apps' API keys live only here. Every call is checked against an allow-list, rate-limited and recorded." icon="shield" color={["#30d158", "#0a84ff"]} />
      <div className="im-kpis">
        <div><b>{svcs.length}</b><small>Services guarded</small></div><div><b>{tot}</b><small>Calls in 24 h</small></div>
        <div className={blocked ? "bad" : "ok"}><b>{blocked}</b><small>Refused in 24 h</small></div><div className={errs ? "bad" : "ok"}><b>{errs}</b><small>Errors in 24 h</small></div>
      </div>
      <section className="panel glass"><header><h2>Services</h2><small>tap a row for its rules</small></header>
        <div className="gw-svcs">{svcs.map(([k, v]) => (
          <details key={k} className="gw-svc"><summary><span><b>{NAMES[k] || k}</b><small>{v.target} · credentials: {v.secret}</small></span>
            <i className="sso-bar"><u style={{ width: Math.max(v.calls_24h ? 4 : 0, (v.calls_24h / max) * 100) + "%" }} /></i><em>{v.calls_24h}</em></summary>
            <div className="gw-det"><p><b>{v.calls_1h}</b> in the last hour · <b>{v.avg_ms} ms</b> average · last call {ago(v.last)} · limit {v.rate_per_min}/min per caller{v.blocked_24h ? ` · ${v.blocked_24h} refused` : ""}{v.errors_24h ? ` · ${v.errors_24h} errors` : ""}</p>
              <p className="faint">Allowed calls:</p><ul>{(v.rules || []).map(r => <li key={r}><code>{r}</code></li>)}</ul></div></details>))}</div></section>
      <section className="panel glass"><header><h2>Latest calls</h2><small>{Object.entries(d.consumers || {}).map(([k, n]) => `${k}: ${n}`).join(" · ")}</small></header>
        <div className="gw-log">{recent.map((r, i) => (
          <div key={i} className={`gw-row ${r.o === "ok" ? "" : r.o === "error" ? "err" : "deny"}`}><time>{new Date(r.t * 1000).toLocaleTimeString()}</time><b>{r.who}</b><em>{r.svc}</em><code>{r.m} {r.p}</code><span>{r.o === "ok" ? r.s : r.o}</span><small>{r.ms ? r.ms + " ms" : ""}</small></div>))}
          {!recent.length && <p className="faint">No calls yet.</p>}</div></section>
    </div>
  );
}
