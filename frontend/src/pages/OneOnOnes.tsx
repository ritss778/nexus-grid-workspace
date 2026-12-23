// 1:1 meetings between a line manager and a direct report: shared agenda, notes and actions, private to the two. Backend: oneonone.py.
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { errText, fmtDay, today, useLoad } from "./night2lib";
import "./night1.css";
import "./night2.css";

type Owner = "manager" | "report";
type Act = { text: string; owner: Owner; done: boolean };
type Item = { id: number; day: string; agenda: string; notes: string; actions: Act[]; role: Owner; with: string; with_name: string };
type Data = { items: Item[]; reports: { username: string; name: string }[]; manager: { username: string; name: string } | null };

function Meeting({ m, onSaved, onDeleted }: { m: Item; onSaved: () => void; onDeleted: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState({ day: m.day, agenda: m.agenda, notes: m.notes, actions: m.actions });
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [txt, setTxt] = useState(""), [mine, setMine] = useState(true);
  const other: Owner = m.role === "manager" ? "report" : "manager";
  const upd = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setDirty(true); };
  const save = async () => {
    setBusy(true);
    try { await api.put(`/api/one-on-ones/${m.id}`, { ...(m.role === "manager" ? { day: f.day } : {}), agenda: f.agenda, notes: f.notes, actions: f.actions }); toast("Saved."); setDirty(false); onSaved(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!(await uiConfirm({ title: "Delete this 1:1", text: `Delete the 1:1 with ${m.with_name} on ${fmtDay(m.day)}, with its notes and actions?`, confirmLabel: "Delete", danger: true }))) return;
    try { await api.del(`/api/one-on-ones/${m.id}`); toast("Deleted."); onDeleted(); } catch (e) { toast(errText(e)); }
  };
  const add = () => { if (!txt.trim()) return; upd({ actions: [...f.actions, { text: txt.trim().slice(0, 300), owner: mine ? m.role : other, done: false }] }); setTxt(""); };
  return (
    <section className="panel glass n1-card" aria-label={`1:1 with ${m.with_name}`}>
      <div className="n1-row">
        <div><h3>1:1 with {m.with_name}</h3><p className="n2-note" style={{ margin: 0 }}><Icon name="lock" size={13} /> Only you and {m.with_name} can see this.</p></div>
        {m.role === "manager" ? <label className="field" style={{ margin: 0 }}><span className="n2-sr">Date</span><input className="input" type="date" value={f.day} onChange={e => upd({ day: e.target.value })} /></label> : <span className="n1-chip">{fmtDay(m.day)}</span>}
      </div>
      <label className="field"><span>Agenda: topics to talk about</span><textarea className="input" rows={4} maxLength={6000} value={f.agenda} onChange={e => upd({ agenda: e.target.value })} placeholder="Both of you can add topics before the meeting" /></label>
      <label className="field"><span>Notes</span><textarea className="input" rows={6} maxLength={12000} value={f.notes} onChange={e => upd({ notes: e.target.value })} placeholder="What you talked about and agreed" /></label>
      <div className="n2-sect"><h4>Actions</h4>
        {f.actions.length ? <ul className="n2-acts">{f.actions.map((a, i) => (
          <li key={i} className={a.done ? "done" : ""}>
            <input type="checkbox" checked={a.done} aria-label={`Done: ${a.text}`} onChange={() => upd({ actions: f.actions.map((x, j) => j === i ? { ...x, done: !x.done } : x) })} />
            <span className="t">{a.text}</span>
            <span className={`n1-chip${a.owner === m.role ? " on" : ""}`}>{a.owner === m.role ? "You" : "Them"}</span>
            <button type="button" className="btn xs" aria-label={`Remove: ${a.text}`} onClick={() => upd({ actions: f.actions.filter((_, j) => j !== i) })}><Icon name="x" size={12} /></button>
          </li>))}</ul> : <p className="n1-muted" style={{ margin: 0 }}>No actions yet. Unfinished actions move to the next 1:1 by themselves.</p>}
        <div className="n2-add">
          <input className="input" maxLength={300} value={txt} placeholder="Add an action" aria-label="New action" onChange={e => setTxt(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <div className="seg" role="group" aria-label="Who does it"><button type="button" className={mine ? "on" : ""} aria-pressed={mine} onClick={() => setMine(true)}>Me</button><button type="button" className={!mine ? "on" : ""} aria-pressed={!mine} onClick={() => setMine(false)}>Them</button></div>
          <button type="button" className="btn sm" onClick={add} disabled={!txt.trim()}><Icon name="plus" size={13} /> Add</button>
        </div>
      </div>
      <div className="n1-row">
        <span className="n1-muted" aria-live="polite">{dirty ? "Unsaved changes" : ""}</span>
        <span style={{ display: "flex", gap: 8 }}>
          {m.role === "manager" && <button type="button" className="btn" onClick={() => void del()}>Delete</button>}
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
        </span>
      </div>
    </section>
  );
}

export default function OneOnOnes() {
  const { toast } = useApp();
  const d = useLoad<Data>("/api/one-on-ones");
  const [sel, setSel] = useState<number | null>(null), [nw, setNw] = useState<{ report: string; day: string } | null>(null), [busy, setBusy] = useState(false);
  const t = today();
  const groups = useMemo(() => {
    const by = new Map<string, Item[]>();
    for (const i of d.data?.items || []) by.set(i.with, [...(by.get(i.with) || []), i]);
    const out = [...by.entries()].map(([who, xs]) => {
      const up = xs.filter(x => x.day >= t).sort((a, b) => a.day.localeCompare(b.day)), past = xs.filter(x => x.day < t).sort((a, b) => b.day.localeCompare(a.day));
      return { who, name: xs[0].with_name, items: [...up, ...past], next: up[0]?.day || "9999" };
    });
    return out.sort((a, b) => a.next.localeCompare(b.next) || a.name.localeCompare(b.name));
  }, [d.data, t]);
  useEffect(() => { if (sel === null && groups[0]) setSel(groups[0].items[0].id); }, [groups, sel]);
  const cur = d.data?.items.find(i => i.id === sel) || null;
  const create = async () => {
    if (!nw) return;
    setBusy(true);
    try { const r = await api.post<{ id: number }>("/api/one-on-ones", nw); toast("1:1 planned. They've been told."); setNw(null); setSel(r.id); d.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const data = d.data;
  return (
    <div className="page">
      <PageHeader title="1:1 meetings" sub="Regular one-to-one time with your manager or your team: a shared agenda, notes and actions." icon="message"
        actions={data?.reports.length ? <button type="button" className="btn primary sm" onClick={() => setNw({ report: data.reports[0].username, day: t })}><Icon name="plus" size={14} /> Plan a 1:1</button> : undefined} />
      {!data ? (d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={2} />)
        : !data.items.length ? <EmptyState icon="message" title="No 1:1 meetings yet"
            hint={data.reports.length ? "Plan one with someone in your team. They can add topics before you meet." : data.manager ? `${data.manager.name} can plan a 1:1 with you. It will appear here.` : "Your line manager can plan a 1:1 with you. It will appear here."}
            action={data.reports.length ? <button type="button" className="btn primary" onClick={() => setNw({ report: data.reports[0].username, day: t })}>Plan a 1:1</button> : undefined} />
        : <div className="n2-split">
            <nav className="panel glass n1-card" aria-label="Meetings">
              {groups.map(g => (
                <div key={g.who}>
                  <div className="n2-group">{g.name}</div>
                  <ul className="n2-people">{g.items.map(i => (
                    <li key={i.id}><button type="button" className={i.id === sel ? "sel" : ""} aria-current={i.id === sel ? "true" : undefined} onClick={() => setSel(i.id)}>
                      <span className="who"><b>{fmtDay(i.day)}</b><span className="n1-muted">{i.day >= t ? (i.day === t ? "Today" : "Coming up") : `${i.actions.filter(a => !a.done).length} open actions`}</span></span>
                      {i.role === "manager" ? <span className="n1-chip">Your report</span> : <span className="n1-chip">Your manager</span>}
                    </button></li>))}</ul>
                </div>))}
            </nav>
            {cur ? <Meeting key={`${cur.id}-${cur.day}`} m={cur} onSaved={d.reload} onDeleted={() => { setSel(null); d.reload(); }} /> : <EmptyState icon="message" title="Pick a meeting" />}
          </div>}
      {nw && data && (
        <Modal title="Plan a 1:1" onClose={() => setNw(null)}
          footer={<><button type="button" className="btn" onClick={() => setNw(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void create()} disabled={busy || !nw.report || !nw.day}>{busy ? "Planning…" : "Plan"}</button></>}>
          <div className="n2-form">
            <label className="field"><span>With</span><select className="input" value={nw.report} onChange={e => setNw({ ...nw, report: e.target.value })}>{data.reports.map(r => <option key={r.username} value={r.username}>{r.name}</option>)}</select></label>
            <label className="field"><span>Date</span><input className="input" type="date" value={nw.day} onChange={e => setNw({ ...nw, day: e.target.value })} /></label>
            <p className="n2-note"><Icon name="info" size={13} /> Unfinished actions from your last 1:1 with them carry over.</p>
          </div>
        </Modal>)}
    </div>
  );
}
