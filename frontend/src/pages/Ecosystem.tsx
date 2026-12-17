// Ecosystem — every app and service of the company stack in one picture: what it does, whether it is up, how people sign in, where to use it
// inside the dashboard and what it is connected to (backend/app/ecosystem.py).
import AppIcon from "../icons/AppIcon";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader, Skeleton } from "../components/ui";
import { safeHref } from "../lib/safe";
import { usePoll } from "../store";
import "./infra.css";

type A = { id: string; name: string; group: string; what: string; where: string; up: boolean | null; route: string; signin: string; links: string[] };
type D = { apps: A[]; flows: { name: string; text: string }[]; up: number; checked: number; down: string[] };
const GROUPS = ["Identity", "Work", "Knowledge", "Devices", "Network", "Monitoring", "Automation"];
const COLORS: Record<string, string> = { Identity: "#8e8cff", Work: "#5ac8fa", Knowledge: "#30d158", Devices: "#ff6a88", Network: "#64d2ff", Monitoring: "#ff9f0a", Automation: "#bf5af2" };

export default function Ecosystem() {
  const { data: d, error: err, refresh } = usePoll<D>("/api/ecosystem/overview", 30000);
  const nav = useNavigate(), [sel, setSel] = useState<string | null>(null);
  if (err && !d) return <div className="page im eco"><PageHeader title="Ecosystem" icon="network" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const appList = d.apps || [], downList = d.down || [], flowList = d.flows || [];
  const by = Object.fromEntries(appList.map(a => [a.id, a])), cur = sel ? by[sel] : null;
  const rel = new Set(cur ? [cur.id, ...(cur.links || []), ...appList.filter(a => (a.links || []).includes(cur.id)).map(a => a.id)] : []);
  const go = (r: string) => { if (r.startsWith("ext:")) { const u = safeHref(r.slice(4)); if (u) window.open(u, "_blank", "noopener,noreferrer"); } else nav(r); };
  return (
    <div className="page im eco">
      <PageHeader title="Ecosystem" sub={`${appList.length} apps working together${d.checked ? ` · ${d.up} of ${d.checked} monitored are up` : ""}. Tap one to see what it is connected to.`} icon="network" color={["#bf5af2", "#5e5ce6"]} />
      {downList.length > 0 && <section className="panel glass"><p className="bad">Not answering right now: {downList.join(", ")}.</p></section>}
      {GROUPS.map(g => {
        const apps = appList.filter(a => a.group === g); if (!apps.length) return null;
        return <section key={g} className="panel glass"><header><h2 style={{ borderColor: COLORS[g] }}>{g}</h2><small>{apps.length}</small></header>
          <div className="eco-grid">{apps.map(a => (
            <div key={a.id} className={`eco-card ${sel === a.id ? "sel" : ""} ${sel && !rel.has(a.id) ? "dim" : ""}`} onClick={() => setSel(sel === a.id ? null : a.id)} style={{ ["--c" as string]: COLORS[g] }}>
              <b className="eco-h"><AppIcon id={a.route} label={a.name} icon="app" hue={COLORS[g]} size={32} /><span>{a.name}</span><i className={`im-dot ${a.up === null ? "" : a.up ? "up" : "down"}`} title={a.up === null ? "" : a.up ? "Running" : "Not answering"} /></b><small>{a.what}</small>
              <em>{a.where} · sign-in: {a.signin}</em>
              <button className="btn" onClick={e => { e.stopPropagation(); go(a.route); }}>Open</button></div>))}</div></section>;
      })}
      {cur && <section className="panel glass"><header><h2>{cur.name}</h2><small>connected to</small></header>
        <div className="im-svcs">{[...new Set([...(cur.links || []), ...appList.filter(a => (a.links || []).includes(cur.id)).map(a => a.id)])].map(id => by[id] && <button key={id} onClick={() => setSel(id)}>{by[id].name}</button>)}
          {!(cur.links || []).length && !appList.some(a => (a.links || []).includes(cur.id)) && <span className="faint">Works on its own.</span>}</div></section>}
      <section className="panel glass"><header><h2>How the pieces work together</h2></header>
        <div className="rows">{flowList.map(f => <div key={f.name} className="bk-mine"><span><b>{f.name}</b><small>{f.text}</small></span></div>)}</div></section>
    </div>
  );
}
