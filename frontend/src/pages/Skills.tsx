// Skills directory: who here speaks French, can weld, knows AutoCAD. People list their own skills; search shows own division and head office only. Backend: skills.py.
import { useEffect, useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { errText, useLoad } from "./night2lib";
import "./night1.css";
import "./night2.css";

type Mine = { id: number; name: string; level: number; note: string };
type Hit = { username: string; name: string; title: string; skill: string; level: number; note: string };
type Data = { mine: Mine[]; levels: Record<string, string>; suggest: string[]; popular: { name: string; count: number }[]; results?: Hit[] };

const Dots = ({ level, label }: { level: number; label: string }) => (
  <span className="n2-dots" role="img" aria-label={label}>{[1, 2, 3].map(i => <i key={i} className={i <= level ? "on" : ""} />)}</span>
);

export default function Skills() {
  const { toast } = useApp();
  const [q, setQ] = useState(""), [dq, setDq] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setDq(q.trim()), 300); return () => window.clearTimeout(t); }, [q]);
  const d = useLoad<Data>(`/api/skills${dq ? `?q=${encodeURIComponent(dq)}` : ""}`);
  const [f, setF] = useState({ name: "", level: 2, note: "" }), [busy, setBusy] = useState(false);
  const lv = (n: number) => d.data?.levels[String(n)] || ["", "Learning", "Good", "Expert"][n] || "";
  const add = async () => {
    setBusy(true);
    try { await api.post("/api/skills", { ...f, name: f.name.trim() }); toast("Added to your skills."); setF({ name: "", level: 2, note: "" }); d.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const remove = async (s: Mine) => { try { await api.del(`/api/skills/${s.id}`); toast(`Removed ${s.name}.`); d.reload(); } catch (e) { toast(errText(e)); } };
  const data = d.data;
  return (
    <div className="page">
      <PageHeader title="Skills directory" sub="Find colleagues who know something, and list what you know so they can find you." icon="sparkles" />
      <label className="field"><span className="n2-sr">Search skills</span>
        <input className="input n2-search" type="search" value={q} maxLength={80} onChange={e => setQ(e.target.value)} placeholder="Who knows… French, welding, AutoCAD, first aid" /></label>
      {!data ? (d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={3} />) : <>
        {dq ? (
          <section aria-live="polite" style={{ margin: "12px 0 18px" }}>
            {!data.results?.length ? <EmptyState icon="search" title={`Nobody has listed “${dq}” yet`} hint="Try a shorter word, or ask in chat." />
              : <div className="n1-grid">{data.results.map((h, i) => (
                  <article key={`${h.username}-${i}`} className="panel glass n1-card">
                    <div className="n1-row"><b>{h.name}</b><Dots level={h.level} label={lv(h.level)} /></div>
                    {h.title && <span className="n1-muted">{h.title}</span>}
                    <div className="n1-row" style={{ justifyContent: "flex-start", gap: 6 }}><span className="n1-chip on">{h.skill}</span><span className="n1-muted">{lv(h.level)}</span></div>
                    {h.note && <p className="n1-body n1-muted">{h.note}</p>}
                  </article>))}</div>}
          </section>
        ) : data.popular.length ? (
          <div style={{ margin: "10px 0 18px" }}><div className="n2-group">Popular here</div>
            <div className="n1-chips">{data.popular.map(p => <button key={p.name} type="button" className="n1-chip" onClick={() => setQ(p.name)}>{p.name} · {p.count}</button>)}</div></div>
        ) : null}
        <section className="panel glass n1-card">
          <h3>My skills</h3>
          {data.mine.length ? <div className="n1-chips">{data.mine.map(s => (
            <span key={s.id} className="n2-skill" title={s.note || undefined}>{s.name} <Dots level={s.level} label={lv(s.level)} />
              <button type="button" aria-label={`Remove ${s.name}`} onClick={() => void remove(s)}><Icon name="x" size={12} /></button></span>))}</div>
            : <p className="n1-muted" style={{ margin: 0 }}>You haven't listed any skills yet. Languages, machines, software, licences: anything a colleague might need.</p>}
          <div className="n2-two" style={{ alignItems: "end" }}>
            <label className="field"><span>Skill</span><input className="input" list="n2-skill-suggest" maxLength={80} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} onKeyDown={e => { if (e.key === "Enter" && f.name.trim().length >= 2) { e.preventDefault(); void add(); } }} placeholder="e.g. French" /></label>
            <label className="field"><span>Level</span><select className="input" value={f.level} onChange={e => setF({ ...f, level: Number(e.target.value) })}>{[1, 2, 3].map(n => <option key={n} value={n}>{lv(n)}</option>)}</select></label>
            <label className="field"><span>Note (optional)</span><input className="input" maxLength={200} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. certified 2024" /></label>
            <button type="button" className="btn primary" style={{ minHeight: 44 }} disabled={busy || f.name.trim().length < 2} onClick={() => void add()}><Icon name="plus" size={14} /> Add</button>
          </div>
          <datalist id="n2-skill-suggest">{data.suggest.map(s => <option key={s} value={s} />)}</datalist>
          <p className="n2-note" style={{ margin: 0 }}><Icon name="info" size={13} /> Colleagues in your division and head office can find you by these.</p>
        </section>
      </>}
    </div>
  );
}
