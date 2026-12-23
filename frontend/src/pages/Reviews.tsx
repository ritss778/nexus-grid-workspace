// Performance reviews: self-review, then the line manager's part; HR of a division opens cycles and follows progress. Backend: reviews.py.
import { useEffect, useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Drawer, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { divName, errText, fmtDay, Progress, Stars, useLoad } from "./night2lib";
import "./night1.css";
import "./night2.css";

type Cycle = { id: number; name: string; due?: string | null; open: boolean };
type R = {
  id: number | null; cycle: Cycle; username: string; name?: string; achievements?: string; improve?: string; next_goals?: string; self_rating?: number | null;
  self_done: string | null; manager_comments?: string; manager_rating?: number | null; manager_done: string | null; manager_name?: string; can_edit_self?: boolean; can_edit_manager?: boolean;
};
type Data = { mine: R[]; team: R[]; is_manager: boolean; is_hr: boolean };
type HrPerson = { username: string; name: string; division: string; self_done: boolean; manager_done: boolean; review_id: number | null };
type HrCycle = { id: number; name: string; division: string; due: string | null; open: boolean; total: number; self_done: number; manager_done: number; people: HrPerson[] };
type HrData = { cycles: HrCycle[]; divisions: string[] };
type Tab = "mine" | "team" | "hr";

const QS: [keyof R & ("achievements" | "improve" | "next_goals"), string, string][] = [
  ["achievements", "What went well this period?", "Results, projects, things you're proud of"],
  ["improve", "What could have gone better?", "And what would help you next time"],
  ["next_goals", "What do you want to focus on next?", "Goals, skills to learn, support you need"],
];

function status(r: { self_done: unknown; manager_done: unknown }, forManager: boolean) {
  if (r.manager_done) return <span className="n2-st done">Done</span>;
  if (r.self_done) return <span className={`n2-st ${forManager ? "turn" : "wait"}`}>{forManager ? "Your turn" : "With manager"}</span>;
  return <span className={`n2-st ${forManager ? "wait" : "turn"}`}>{forManager ? "Waiting for them" : "Not started"}</span>;
}

function ReadOnly({ r }: { r: R }) {
  return (
    <div className="n2-stack">
      {QS.map(([k, q]) => <div key={k} className="n2-sect"><h4>{q}</h4><p className="n2-pre">{r[k] || "—"}</p></div>)}
      <div className="n2-sect"><h4>Own rating</h4><Stars value={r.self_rating} label="Own rating" /></div>
      {r.manager_done ? (
        <div className="panel glass n1-card">
          <div className="n1-row"><b>Manager's comments{r.manager_name ? ` · ${r.manager_name}` : ""}</b><Stars value={r.manager_rating} label="Manager's rating" /></div>
          <p className="n2-pre">{r.manager_comments || "—"}</p>
        </div>) : r.self_done ? <p className="n2-note"><Icon name="clock" size={14} /> Submitted {fmtDay(r.self_done)}. Waiting for the manager's comments.</p> : null}
    </div>
  );
}

function SelfForm({ r, onDone }: { r: R; onDone: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState({ achievements: r.achievements || "", improve: r.improve || "", next_goals: r.next_goals || "", self_rating: r.self_rating ?? null as number | null });
  const [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  const save = async (submit: boolean) => {
    if (submit && !(await uiConfirm({ title: "Submit your review", text: "Your manager will be told. You can't change it after submitting.", confirmLabel: "Submit" }))) return;
    setBusy(true);
    try { await api.put(`/api/reviews/cycles/${r.cycle.id}/self`, { ...f, submit }); toast(submit ? "Submitted. Your manager will add their comments." : "Draft saved."); setDirty(false); onDone(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="n2-form">
      {QS.map(([k, q, hint]) => (
        <label key={k} className="field"><span>{q}</span>
          <textarea className="input" rows={4} maxLength={4000} placeholder={hint} value={f[k]} onChange={e => { setF({ ...f, [k]: e.target.value }); setDirty(true); }} /></label>))}
      <div className="field"><span>How would you rate your own period?</span><Stars value={f.self_rating} label="Own rating" onChange={v => { setF({ ...f, self_rating: v }); setDirty(true); }} /></div>
      <div className="n1-row">
        <span className="n1-muted">{dirty ? "Unsaved changes" : r.id ? "Draft saved" : ""}</span>
        <span style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn" disabled={busy || !dirty} onClick={() => void save(false)}>Save draft</button>
          <button type="button" className="btn primary" disabled={busy || !f.achievements.trim()} onClick={() => void save(true)}>{busy ? "Saving…" : "Submit"}</button>
        </span>
      </div>
    </div>
  );
}

function ManagerDrawer({ r, onClose, onDone }: { r: R; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [c, setC] = useState(r.manager_comments || ""), [rating, setRating] = useState<number | null>(r.manager_rating ?? null), [busy, setBusy] = useState(false);
  const save = async (submit: boolean) => {
    if (submit && !(await uiConfirm({ title: "Finish this review", text: `${r.name || r.username} will see your comments and rating. You can't change them after this.`, confirmLabel: "Finish" }))) return;
    setBusy(true);
    try { await api.put(`/api/reviews/${r.id}/manager`, { manager_comments: c, manager_rating: rating, submit }); toast(submit ? "Review complete." : "Saved."); onDone(); if (submit) onClose(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer title={r.name || r.username} sub={r.cycle.name} onClose={onClose}
      footer={r.can_edit_manager ? <><button type="button" className="btn" disabled={busy} onClick={() => void save(false)}>Save</button><button type="button" className="btn primary" disabled={busy || !c.trim() || !rating} onClick={() => void save(true)}>Finish review</button></> : undefined}>
      <ReadOnly r={{ ...r, manager_done: r.can_edit_manager ? null : r.manager_done }} />
      {r.can_edit_manager && (
        <div className="n2-form" style={{ marginTop: 16 }}>
          <label className="field"><span>Your comments</span><textarea className="input" rows={6} maxLength={4000} value={c} onChange={e => setC(e.target.value)} placeholder="Strengths, what to work on, the support you'll give" /></label>
          <div className="field"><span>Your rating</span><Stars value={rating} label="Your rating" onChange={setRating} /></div>
        </div>)}
    </Drawer>
  );
}

function HrTab() {
  const { toast } = useApp();
  const hr = useLoad<HrData>("/api/reviews/hr");
  const [form, setForm] = useState<{ name: string; division: string; due: string } | null>(null), [busy, setBusy] = useState(false);
  const [view, setView] = useState<R | null>(null);
  const create = async () => {
    if (!form) return;
    setBusy(true);
    try { await api.post("/api/reviews/hr/cycles", { ...form, due: form.due || null }); toast("Review cycle opened. People will see it in Reviews."); setForm(null); hr.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const close = async (c: HrCycle) => {
    if (!(await uiConfirm({ title: "Close review cycle", text: `Close “${c.name}”? Nobody can submit or change their part after this.`, confirmLabel: "Close", danger: true }))) return;
    try { await api.post(`/api/reviews/hr/cycles/${c.id}/close`, {}); toast("Closed."); hr.reload(); } catch (e) { toast(errText(e)); }
  };
  const open = async (id: number) => { try { setView(await api.get<R>(`/api/reviews/hr/review/${id}`)); } catch (e) { toast(errText(e)); } };
  if (hr.status === 403) return <EmptyState icon="star" title="For HR" hint="Only HR of a division can open review cycles." />;
  if (!hr.data) return hr.error ? <p className="n1-err">{hr.error} <button type="button" className="btn sm" onClick={hr.reload}>Try again</button></p> : <Skeleton cards={2} />;
  const divs = hr.data.divisions;
  return (
    <div className="n2-stack">
      <div className="n1-row"><span className="n1-muted">Open a cycle and everyone in that division sees it in their Reviews.</span>
        <button type="button" className="btn primary sm" onClick={() => setForm({ name: `${new Date().getFullYear()} annual review`, division: divs.find(d => d) ?? divs[0] ?? "", due: "" })}><Icon name="plus" size={14} /> New review cycle</button></div>
      {!hr.data.cycles.length ? <EmptyState icon="star" title="No review cycles yet" hint="Start one with “New review cycle”." />
        : hr.data.cycles.map(c => (
          <section key={c.id} className="panel glass n1-card">
            <div className="n1-row"><h3>{c.name}</h3><span className="n1-chips"><span className="n1-chip">{divName(c.division)}</span><span className={`n1-chip${c.open ? " on" : ""}`}>{c.open ? "Open" : "Closed"}</span></span></div>
            <p className="n1-muted" style={{ margin: 0 }}>{c.due ? `Due ${fmtDay(c.due)}` : "No due date"}</p>
            <div className="n2-two"><Progress label="Self-reviews in" value={c.self_done} total={c.total} /><Progress label="Managers finished" value={c.manager_done} total={c.total} /></div>
            <details><summary>People ({c.total})</summary>
              <ul className="n2-people">{c.people.map(p => (
                <li key={p.username}>{p.review_id && p.self_done
                  ? <button type="button" onClick={() => void open(p.review_id as number)}><span className="who"><b>{p.name}</b><span className="n1-muted">{divName(p.division)}</span></span>{status(p, false)}</button>
                  : <div><span className="who"><b>{p.name}</b><span className="n1-muted">{divName(p.division)}</span></span>{status(p, false)}</div>}</li>))}</ul>
            </details>
            {c.open && <div><button type="button" className="btn sm" onClick={() => void close(c)}>Close cycle</button></div>}
          </section>))}
      {form && (
        <Modal title="New review cycle" onClose={() => setForm(null)}
          footer={<><button type="button" className="btn" onClick={() => setForm(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void create()} disabled={busy || form.name.trim().length < 3}>{busy ? "Opening…" : "Open cycle"}</button></>}>
          <div className="n2-form">
            <label className="field"><span>Name</span><input className="input" maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>Who</span><select className="input" value={form.division} onChange={e => setForm({ ...form, division: e.target.value })}>{divs.map(d => <option key={d} value={d}>{divName(d)}</option>)}</select></label>
            <label className="field"><span>Due date (optional)</span><input className="input" type="date" value={form.due} onChange={e => setForm({ ...form, due: e.target.value })} /></label>
          </div>
        </Modal>)}
      {view && <Drawer title={view.name || view.username} sub={view.cycle.name} onClose={() => setView(null)}><ReadOnly r={view} /></Drawer>}
    </div>
  );
}

export default function Reviews() {
  const d = useLoad<Data>("/api/reviews");
  const [tab, setTab] = useState<Tab>("mine"), [mgr, setMgr] = useState<R | null>(null);
  useEffect(() => { if (mgr && d.data) { const fresh = d.data.team.find(t => t.id === mgr.id); if (fresh) setMgr(fresh); } }, [d.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = d.data;
  const tabs: [Tab, string, number][] = data ? [["mine", "My review", 0], ...(data.is_manager ? [["team", "My team", data.team.filter(t => t.self_done && !t.manager_done).length] as [Tab, string, number]] : []), ...(data.is_hr ? [["hr", "HR", 0] as [Tab, string, number]] : [])] : [];
  return (
    <div className="page">
      <PageHeader title="Reviews" sub="Your performance review: what went well, what's next, and your manager's view." icon="star" />
      {!data ? (d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={2} />) : <>
        {tabs.length > 1 && <div className="seg n2-tabs" role="tablist" aria-label="Reviews">{tabs.map(([k, l, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}{n ? <span className={`n1-chip${tab === k ? "" : " on"}`} style={{ marginLeft: 6 }}>{n}</span> : null}</button>))}</div>}
        {tab === "mine" && (!data.mine.length
          ? <EmptyState icon="star" title="No review open for you right now" hint="When HR opens a review cycle, it appears here." />
          : <div className="n2-stack">{data.mine.map(r => (
              <section key={r.cycle.id} className="panel glass n1-card">
                <div className="n1-row"><h3>{r.cycle.name}</h3>{status(r, false)}</div>
                {r.cycle.due && <p className="n1-muted" style={{ margin: 0 }}>Due {fmtDay(r.cycle.due)}</p>}
                {r.can_edit_self ? <SelfForm r={r} onDone={d.reload} /> : <ReadOnly r={r} />}
              </section>))}</div>)}
        {tab === "team" && (!data.team.length
          ? <EmptyState icon="users" title="No reviews for your team yet" hint="Your direct reports appear here when a review cycle is open for them." />
          : <section className="panel glass n1-card"><ul className="n2-people">{data.team.map(r => (
              <li key={`${r.cycle.id}-${r.username}`}>{r.id && r.self_done
                ? <button type="button" onClick={() => setMgr(r)}><span className="who"><b>{r.name || r.username}</b><span className="n1-muted">{r.cycle.name}</span></span>{status(r, true)}</button>
                : <div><span className="who"><b>{r.name || r.username}</b><span className="n1-muted">{r.cycle.name}</span></span>{status(r, true)}</div>}</li>))}</ul></section>)}
        {tab === "hr" && <HrTab />}
      </>}
      {mgr && <ManagerDrawer r={mgr} onClose={() => setMgr(null)} onDone={d.reload} />}
    </div>
  );
}
