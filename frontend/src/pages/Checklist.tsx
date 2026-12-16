// IT checklist — recurring routine checks (daily / weekly / monthly) with one-click done, who and when (backend/app/checklist.py).
import { useState } from "react";
import { api } from "../api";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { usePoll } from "../store";
import "./infra.css";

type T = { id: string; title: string; every: "daily" | "weekly" | "monthly"; note: string; done: boolean; by: string | null; at: number | null };
type D = { tasks: T[]; can_edit: boolean };
const EV = { daily: "Every day", weekly: "Every week", monthly: "Every month" } as const;

export default function Checklist() {
  const { data: d, error: pollErr, refresh } = usePoll<D>("/api/checklist", 30000);
  const [title, setTitle] = useState(""), [every, setEvery] = useState<T["every"]>("weekly"), [note, setNote] = useState(""), [err, setErr] = useState("");
  if (pollErr && !d) return <div className="page im"><PageHeader title="IT checklist" icon="speed" /><div className="glass empty err">{pollErr}</div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const tick = async (t: T) => { setErr(""); try { await api.post(`/api/checklist/${t.id}/done`, { done: !t.done }); refresh(); } catch (e) { setErr((e as Error).message); } };
  const add = async () => { setErr(""); try { await api.post("/api/checklist", { title, every, note }); setTitle(""); setNote(""); refresh(); } catch (e) { setErr((e as Error).message); } };
  const del = async (t: T) => { if (await uiConfirm({ title: "Remove check", text: `Remove “${t.title}”?`, danger: true, confirmLabel: "Remove" })) { setErr(""); try { await api.del(`/api/checklist/${t.id}`); refresh(); } catch (e) { setErr((e as Error).message); } } };
  const tasks = d.tasks || [];
  const left = tasks.filter(t => !t.done).length;
  return (
    <div className="page im">
      <PageHeader title="IT checklist" sub={left ? `${left} check${left === 1 ? "" : "s"} still to do this period.` : "All checks done for this period. 🎉"} icon="speed" color={["#30d158", "#64d2ff"]} />
      {(["daily", "weekly", "monthly"] as const).map(e => { const l = tasks.filter(t => t.every === e); return l.length ? (
        <section key={e} className="panel glass"><header><h2>{EV[e]}</h2><small>{l.filter(t => t.done).length}/{l.length} done</small></header>
          <div className="rows">{l.map(t => (
            <label key={t.id} className={`ck ${t.done ? "done" : ""}`}><input type="checkbox" checked={t.done} onChange={() => tick(t)} /><i /><span><b>{t.title}</b><small>{t.done ? `Done by ${t.by} · ${new Date((t.at || 0) * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : t.note}</small></span>
              {d.can_edit && <button type="button" className="ib" aria-label={`Remove ${t.title}`} onClick={ev => { ev.preventDefault(); del(t); }}>✕</button>}</label>))}</div></section>) : null; })}
      {d.can_edit && <section className="panel glass tb"><header><h2>Add a check</h2></header>
        <div className="tb-row"><input placeholder="What should be checked?" value={title} onChange={e => setTitle(e.target.value)} aria-label="Title" /><select value={every} onChange={e => setEvery(e.target.value as T["every"])} aria-label="How often"><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></div>
        <div className="tb-row"><input placeholder="Hint (optional)" value={note} onChange={e => setNote(e.target.value)} aria-label="Hint" /></div>
        {err && <p className="tb-out bad">{err}</p>}<div className="tb-row"><button className="btn primary" disabled={title.trim().length < 2} onClick={add}>Add</button></div></section>}
    </div>
  );
}
