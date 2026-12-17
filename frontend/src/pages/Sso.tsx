// Single sign-on overview — who signs in, to what, what failed and whether the sources are healthy (single sign-on / Authentik, container 130; backend/app/sso.py). Read-only.
import { PageHeader, Skeleton } from "../components/ui";
import { usePoll } from "../store";
import "./infra.css";

type D = {
  version: string; outdated: boolean; at: string;
  kpi: { users: number; active: number; d1: number; d7: number; d30: number; never: number };
  events24: { login: number; failed: number; apps: number; suspicious: number };
  fails7: [string, number][];
  apps: { name: string; slug: string; provider: string; opens7: number; linked: boolean }[];
  sources: { name: string; kind: string; enabled: boolean; synced: string | null; sync: string }[];
  behind: { name: string; how: string }[]; own: { name: string; how: string }[];
  recent: { t: string; action: string; raw: string; user: string; ip: string; app: string }[];
};
const ago = (iso: string) => { const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); return s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 172800 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " days ago"; };
const tone = (a: string) => a === "login_failed" || a === "suspicious_request" || a === "system_exception" || a === "configuration_error" ? "bad" : a === "login" || a === "authorize_application" ? "ok" : "";

export default function Sso() {
  const { data: d, error: err, refresh } = usePoll<D>("/api/sso/overview", 30000);
  if (err && !d) return <div className="page im sso"><PageHeader title="Single sign-on" icon="key" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const k = d.kpi || { users: 0, active: 0, d1: 0, d7: 0, d30: 0, never: 0 };
  const ev = d.events24 || { login: 0, failed: 0, apps: 0, suspicious: 0 };
  const apps = d.apps || [], sources = d.sources || [], fails7 = d.fails7 || [], behind = d.behind || [], own = d.own || [], recent = d.recent || [];
  const max = Math.max(1, ...apps.map(a => a.opens7));
  const ldap = sources.find(s => /ldap/i.test(s.kind));
  return (
    <div className="page im sso">
      <PageHeader title="Single sign-on" sub={`single sign-on ${d.version || ""}${d.outdated ? " — an update is available" : " — up to date"}. Who signs in, to what, and what failed.`} icon="key" color={["#8e8cff", "#4a3cff"]}
        actions={<button className="btn" onClick={() => window.open("https://sso.example.com/if/admin/", "_blank", "noopener,noreferrer")}>Open SSO admin</button>} />
      <div className="im-kpis">
        <div><b>{k.d1}</b><small>People signed in, last 24 h</small></div>
        <div><b>{k.d7}</b><small>Last 7 days · {k.d30} in 30 days</small></div>
        <div className={ev.failed ? "bad" : "ok"}><b>{ev.failed}</b><small>Failed sign-ins, last 24 h</small></div>
        <div><b>{ev.apps}</b><small>Apps opened today</small></div>
      </div>
      <div className="sso-grid">
        <section className="panel glass"><header><h2>Applications</h2><small>opened in the last 7 days</small></header>
          <div className="sso-apps">{apps.map(a => (
            <div key={a.name + a.provider} className="sso-app"><span><b>{a.name}</b><small>{a.provider}{a.linked ? "" : " · not linked to an app"}</small></span>
              <i className="sso-bar"><u style={{ width: Math.max(a.opens7 ? 6 : 0, (a.opens7 / max) * 100) + "%" }} /></i><em>{a.opens7}</em></div>))}</div>
        </section>
        <div className="sso-col">
          <section className="panel glass"><header><h2>People</h2><small>{k.users} accounts</small></header>
            <div className="sso-ppl"><div><b>{k.active}</b><small>active</small></div><div><b>{k.users - k.active}</b><small>disabled</small></div><div><b>{k.never}</b><small>never signed in through SSO</small></div></div>
            <p className="faint">Accounts come from the company directory. Many people only use apps that sign in by themselves (Windows PCs), so "never signed in" is normal.</p></section>
          <section className="panel glass"><header><h2>Sources</h2><small>where accounts come from</small></header>
            <div className="rows">{sources.map(s => (
              <div key={s.name} className="bk-mine"><span><b><i className={`im-dot ${s.enabled ? "up" : "down"}`} /> {s.name}</b><small>{s.kind}{s.synced ? " · synced " + ago(s.synced) : ""}</small></span><small>{s.sync === "running" ? "syncing…" : s.enabled ? "on" : "off"}</small></div>))}</div>
            {ldap && !ldap.synced && <p className="bad">The directory has not synced yet.</p>}</section>
          <section className="panel glass"><header><h2>Failed sign-ins</h2><small>last 7 days</small></header>
            {fails7.length ? <div className="im-svcs">{fails7.map(([n, c]) => <button key={n}>{n}<small>{c}×</small></button>)}</div> : <p className="faint">None — nothing to worry about.</p>}</section>
        </div>
      </div>
      <section className="panel glass"><header><h2>How each app signs people in</h2><small>{apps.length} apps use SSO directly</small></header>
        <div className="sso-cov"><div><h3>Single sign-on (above)</h3><p className="faint">Every application in the list on this page signs in through single sign-on — OpenID Connect, SAML or a forward-auth proxy. One account, one password, switched off centrally.</p></div>
          <div><h3>Behind the dashboard</h3>{behind.map(x => <p key={x.name}><b>{x.name}</b><small>{x.how}</small></p>)}</div>
          <div><h3>Own login only</h3>{own.map(x => <p key={x.name}><b>{x.name}</b><small>{x.how}</small></p>)}</div></div></section>
      <section className="panel glass"><header><h2>Recent activity</h2><small>latest 40 events</small></header>
        <div className="rows">{recent.map((e, i) => (
          <div key={i} className="bk-mine"><span><b><i className={`im-dot ${tone(e.raw) === "bad" ? "down" : "up"}`} /> {e.action}{e.app ? " — " + e.app : ""}</b><small>{e.user || "system"}{e.ip ? " · " + e.ip.replace("::ffff:", "") : ""}</small></span><small>{ago(e.t)}</small></div>))}</div></section>
    </div>
  );
}
