// Maintenance windows — planned work. While a window runs, the chosen machines show "in maintenance" on the Infrastructure map
// and Down watch stays quiet about them (backend/app/maintenance.py). Superadmins schedule; IT can read.
import { useState } from "react";
import { api } from "../api";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { usePoll } from "../store";
import "./infra.css";

type W = { id: string; title: string; note: string; start: number; end: number; targets: string[]; by: string };
type D = { windows: W[]; can_edit: boolean; now: number };
type Inf = { nodes: { id: string; label: string; kind: string }[] };
const fmt = (t: number) => new Date(t * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const local = (t: number) => { const d = new Date(t * 1000 - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

export default function Maintenance() {
  const { data: d, error: pollErr, refresh } = usePoll<D>("/api/maintenance", 30000);
  const { data: inf } = usePoll<Inf>("/api/infra", 120000);
  const now0 = Math.ceil(Date.now() / 1800000) * 1800;
  const [title, setTitle] = useState(""), [note, setNote] = useState(""), [start, setStart] = useState(local(now0)), [end, setEnd] = useState(local(now0 + 7200)), [pick, setPick] = useState<string[]>([]), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  if (pollErr && !d) return <div className="page im"><PageHeader title="Maintenance" icon="wrench" /><div className="glass empty err"><p>{pollErr}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const opts = (inf?.nodes || []).filter(n => ["host", "ct", "vm", "svc", "net"].includes(n.kind));
  const add = async () => { if (busy || title.trim().length < 2) return; setBusy(true); setErr(""); try { await api.post("/api/maintenance", { title, note, start: new Date(start).getTime() / 1000, end: new Date(end).getTime() / 1000, targets: pick }); setTitle(""); setNote(""); setPick([]); refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const del = async (id: string) => { if (busy) return; if (!(await uiConfirm({ title: "Remove maintenance window", text: "Remove this maintenance window?", danger: true, confirmLabel: "Remove" }))) return; setBusy(true); try { await api.del(`/api/maintenance/${id}`); refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const st = (w: W) => w.end <= d.now ? ["Finished", "mute"] : w.start <= d.now ? ["Running now", "ok"] : ["Planned", "info"];
  return (
    <div className="page im">
      <PageHeader title="Maintenance windows" sub="Planned work. During a window the chosen systems are marked 'in maintenance' and Down watch stays quiet about them." icon="wrench" color={["#64d2ff", "#5e5ce6"]} />
      {d.can_edit && <form className="panel glass tb" onSubmit={e => { e.preventDefault(); void add(); }}><header><h2>Schedule maintenance</h2></header>
        <div className="tb-row"><input required placeholder="What is being done? e.g. Proxmox update" value={title} onChange={e => setTitle(e.target.value)} aria-label="Title" /></div>
        <div className="tb-row"><label>From <input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></label><label>Until <input type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} /></label></div>
        <div className="tb-row"><input placeholder="Note (optional)" value={note} onChange={e => setNote(e.target.value)} aria-label="Note" /></div>
        <details><summary>Affects: {pick.length ? `${pick.length} system(s)` : "the whole estate"} — choose specific systems</summary>
          <div className="im-svcs" style={{ marginTop: 8 }}>{opts.map(n => <button key={n.id} type="button" className={pick.includes(n.id) ? "on" : ""} aria-pressed={pick.includes(n.id)} onClick={() => setPick(pick.includes(n.id) ? pick.filter(x => x !== n.id) : [...pick, n.id])}>{pick.includes(n.id) ? "✓ " : ""}{n.label}</button>)}</div></details>
        {err && <p className="tb-out bad">{err}</p>}
        <div className="tb-row"><button type="submit" className="btn primary" disabled={busy || title.trim().length < 2}>{busy ? "Scheduling…" : "Schedule"}</button></div></form>}
      <section className="panel glass"><header><h2>Windows</h2><small>this week and later</small></header>
        {(d.windows || []).length ? <div className="rows">{(d.windows || []).map(w => { const [l, t] = st(w); return (
          <div key={w.id} className="bk-mine"><span><b>{w.title}</b><small>{fmt(w.start)} → {fmt(w.end)} · {(w.targets || []).length ? (w.targets || []).length + " system(s)" : "whole estate"}{w.note ? " · " + w.note : ""}</small></span>
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}><span className={`im-pill ${t}`}>{l}</span>{d.can_edit && <button className="ib" disabled={busy} aria-label={`Remove ${w.title}`} onClick={() => del(w.id)}>✕</button>}</span></div>); })}</div>
          : <p className="faint">No maintenance planned.</p>}</section>
    </div>
  );
}
