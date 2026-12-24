// Incidents — a timeline of everything that went down and came back, recorded by the Down watch automation (backend/app/automations.py).
import { PageHeader, Skeleton } from "../components/ui";
import { useRef, useState } from "react";
import { api } from "../api";
import { usePoll } from "../store";
import "./infra.css";

type I = { id: string; name: string; kind: string; ip: string; start: number; end: number | null };
type D = { incidents: I[]; open: number; month: number; avg_min: number | null; worst: [string, number][]; tracking_since: number | null };
const dur = (s: number) => s < 90 ? Math.round(s) + " s" : s < 5400 ? Math.round(s / 60) + " min" : s < 172800 ? (s / 3600).toFixed(1) + " h" : Math.round(s / 86400) + " days";
const when = (t: number) => new Date(t * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Incidents() {
  const { data: d, error: err, refresh } = usePoll<D>("/api/automations/incidents", 30000);
  const [made, setMade] = useState<Record<string, "busy" | "done">>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const busyRef = useRef<Set<string>>(new Set());
  const mk = async (x: I, k: string) => {
    if (made[k] === "done" || busyRef.current.has(k)) return;
    busyRef.current.add(k);
    setMade(m => ({ ...m, [k]: "busy" }));
    setErrs(m => { const next = { ...m }; delete next[k]; return next; });
    try {
      await api.post("/api/tasks/quick", { title: `Follow up: ${x.name} was down`, desc: `Down since ${when(x.start)}${x.end ? `, back ${when(x.end)}` : " and still down"}.\nAddress: ${x.ip || "—"}\nFrom the Incidents page.` });
      setMade(m => ({ ...m, [k]: "done" }));
    } catch (e) {
      setMade(m => { const next = { ...m }; delete next[k]; return next; });
      setErrs(m => ({ ...m, [k]: (e as Error).message }));
    } finally {
      busyRef.current.delete(k);
    }
  };
  if (err && !d) return <div className="page im"><PageHeader title="Incidents" icon="alert" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const now = Date.now() / 1000;
  const worst = d.worst || [];
  const incidents = d.incidents || [];
  return (
    <div className="page im">
      <PageHeader title="Incidents" sub="Everything that went down and came back — recorded automatically by Down watch." icon="alert" color={["#ff453a", "#ff9f0a"]} />
      <div className="im-kpis">
        <div className={d.open ? "bad" : "ok"}><b>{d.open ?? 0}</b><small>Down right now</small></div>
        <div><b>{d.month ?? 0}</b><small>Incidents, last 30 days</small></div>
        <div><b>{d.avg_min == null ? "—" : d.avg_min < 90 ? d.avg_min + " min" : (d.avg_min / 60).toFixed(1) + " h"}</b><small>Average time to recover</small></div>
        <div><b>{worst[0]?.[0] ? worst[0][1] + "×" : "—"}</b><small>{worst[0]?.[0] || "No repeat offenders"}</small></div>
      </div>
      {worst.length > 1 && <section className="panel glass"><header><h2>Most frequent</h2><small>last 30 days</small></header><div className="im-svcs">{worst.map(([n, c]) => <span key={n}>{n}<small>{c}×</small></span>)}</div></section>}
      <section className="panel glass"><header><h2>Timeline</h2><small>{d.tracking_since ? "tracking since " + when(d.tracking_since) : ""}</small></header>
        {incidents.length ? <div className="rows">{incidents.map(x => {
          const k = `${x.id}:${x.start}`;
          const st = made[k];
          return <div key={k} className="bk-mine" style={{ flexWrap: "wrap", rowGap: 6 }}><span><b><i className={`im-dot ${x.end ? "up" : "down"}`} /> {x.name}</b><small>{x.ip ? x.ip + " · " : ""}down {when(x.start)}{x.end ? ` → back ${when(x.end)}` : " — still down"}</small>{errs[k] && <small className="err">{errs[k]}</small>}</span>
            <small>{x.end ? "lasted " + dur(x.end - x.start) : "for " + dur(now - x.start)}</small><button type="button" className="btn" disabled={st === "busy" || st === "done"} onClick={() => mk(x, k)}>{st === "busy" ? "Adding…" : st === "done" ? "Task added ✓" : "Make a task"}</button></div>;
        })}</div>
          : <p className="faint">No incidents recorded yet. Down watch checks every minute — make sure it is on under Automations.</p>}</section>
    </div>
  );
}
