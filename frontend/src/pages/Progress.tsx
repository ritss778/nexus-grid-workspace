// My progress — badges (progress against yourself, never a ranking), personal and team goals, points history.
// Backend: grow.py /api/progress, /api/goals.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { celebrate, CelebrateHost } from "../components/Celebrate";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function GoalBar({ g }: { g: Item }) {
  return <div style={{ marginTop: 6 }}>
    <div style={{ height: 10, borderRadius: 6, background: "rgba(127,127,127,.2)", overflow: "hidden" }} role="progressbar" aria-valuenow={g.pct} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${g.pct}%`, height: "100%", borderRadius: 6, background: g.done ? "#30d158" : "linear-gradient(90deg,#5ac8fa,#5e5ce6)", transition: "width .5s" }} /></div>
    <small className="faint">{g.current} / {g.target} {g.unit} · {g.pct}%{g.due ? ` · due ${new Date(g.due + "T12:00").toLocaleDateString()}` : ""}</small></div>;
}

export default function Progress() {
  const { toast } = useApp();
  const nav = useNavigate();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/progress", 60000);
  const [form, setForm] = useState<"me" | "team" | "company" | null>(null), [f, setF] = useState({ title: "", target: 100, unit: "%", due: "" }), [busy, setBusy] = useState(false);
  if (err && !d) return <div className="page"><PageHeader title="My progress" icon="flag" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const goals = d.goals || {}, bs = (d.badges || []) as Item[];
  const save = async () => { if (busy || f.title.trim().length < 3) return; setBusy(true); try { await api.post("/api/goals", { ...f, scope: form }); toast("Goal added"); setForm(null); setF({ title: "", target: 100, unit: "%", due: "" }); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const step = async (g: Item) => {
    const v = await uiPrompt({ title: g.title, label: `How far are you? (out of ${g.target} ${g.unit})`, defaultValue: String(g.current) });
    if (v === null) return; const n = Number(v); if (!Number.isFinite(n) || n < 0) return toast("Numbers only");
    try { const r = await api.post<Item>(`/api/goals/${g.id}`, { current: n }); if (r.done && !g.done) { celebrate(); toast("🎯 Goal reached — well done!"); } refresh(); } catch (e) { toast((e as Error).message); }
  };
  const del = async (g: Item) => { if (!(await uiConfirm({ title: "Remove goal", text: `Remove “${g.title}”?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/goals/${g.id}`); refresh(); } catch (e) { toast((e as Error).message); } };
  const goalList = (rows: Item[], empty: string) => rows.length ? <div className="rows">{rows.map(g => <div key={g.id} style={{ padding: "8px 0", borderBottom: "1px solid rgba(127,127,127,.15)" }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ flex: 1 }}>{g.done ? "✅ " : ""}{g.title}</b>{g.scope !== "me" && <Badge tone="info">{g.scope === "company" ? "company" : g.owner}</Badge>}
      {g.edit && !g.done && <button className="btn sm" onClick={() => step(g)}>Update</button>}{g.edit && <button className="btn sm" aria-label="Remove goal" onClick={() => del(g)}><Icon name="trash" size={13} /></button>}</div>
    <GoalBar g={g} /></div>)}</div> : <div className="faint">{empty}</div>;
  const earned = bs.filter(b => b.earned).length;
  return (
    <div className="page">
      <CelebrateHost />
      <PageHeader title="My progress" sub="Your badges, goals and points. Only you see this page." icon="flag" color={["#30d158", "#5ac8fa"]}
        actions={<button className="btn" onClick={() => nav("/rewards")}><Icon name="coins" size={14} />Rewards</button>} />
      <div className="td-grid">
        <section className="panel glass"><header><h2>Points</h2></header>
          <div style={{ fontSize: 42, fontWeight: 800, lineHeight: 1.1 }}>{d.points}</div><small className="faint">+{d.month} in the last 30 days</small>
          <div style={{ marginTop: 10 }}><button className="btn sm primary" onClick={() => nav("/rewards")}>Spend points</button></div></section>
        <section className="panel glass"><header><h2>How to earn</h2></header><div className="rows" style={{ fontSize: 13 }}>
          {[["Shout-out from a colleague", d.rules?.kudos_in], ["Thank a colleague (3 a week)", d.rules?.kudos_out], ["Finish a training course", d.rules?.training], ["Share an idea", d.rules?.idea], ["Idea accepted", d.rules?.idea_planned], ["Idea made real", d.rules?.idea_done], ["Answer the weekly pulse", d.rules?.pulse], ["Reach a goal", d.rules?.goal]].map(([l, v]) =>
            <div key={l as string} className="bk-mine"><span>{l}</span><Badge tone="ok">+{v}</Badge></div>)}</div></section>
      </div>
      <section className="panel glass"><header><h2>Badges</h2><small>{earned} of {bs.length} earned</small></header>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 10 }}>
          {bs.map(b => <div key={b.key} className="glass" style={{ padding: 12, borderRadius: 14, textAlign: "center", opacity: b.earned ? 1 : .55, filter: b.earned ? "none" : "grayscale(.8)" }} title={b.desc}>
            <div style={{ fontSize: 32 }} aria-hidden>{b.icon}</div><b style={{ display: "block" }}>{b.title}</b><small className="faint">{b.desc}</small>
            {!b.earned && <div style={{ height: 6, borderRadius: 4, background: "rgba(127,127,127,.2)", marginTop: 6 }}><div style={{ width: `${Math.round(100 * b.have / b.need)}%`, height: "100%", borderRadius: 4, background: "#5ac8fa" }} /></div>}
            {!b.earned && <small className="faint">{b.have} / {b.need}</small>}</div>)}
        </div></section>
      <div className="td-grid">
        <section className="panel glass"><header><h2>My goals</h2><button className="btn sm" onClick={() => setForm("me")}><Icon name="plus" size={13} />Add</button></header>{goalList(goals.mine || [], "No personal goals yet. Add one — small ones count too.")}</section>
        <section className="panel glass"><header><h2>Team & company goals</h2>{goals.manager && <button className="btn sm" onClick={() => setForm("team")}><Icon name="plus" size={13} />Add</button>}</header>{goalList(goals.team || [], "No team goals yet.")}</section>
      </div>
      <section className="panel glass"><header><h2>Points history</h2></header><div className="rows">
        {((d.history || []) as Item[]).map((h, i) => <div key={i} className="bk-mine"><span><b>{h.reason}</b><small>{new Date(h.at).toLocaleDateString()}</small></span><Badge tone={h.points > 0 ? "ok" : "warn"}>{h.points > 0 ? "+" : ""}{h.points}</Badge></div>)}
        {!(d.history || []).length && <div className="faint">Nothing yet — thank a colleague or share an idea to get started.</div>}</div></section>
      {form && <Modal title={form === "me" ? "New personal goal" : "New team or company goal"} onClose={() => setForm(null)} footer={<><button className="btn" onClick={() => setForm(null)}>Cancel</button><button className="btn primary" disabled={busy || f.title.trim().length < 3} onClick={save}>Add goal</button></>}>
        {form !== "me" && <div className="tabs2" role="tablist" style={{ marginBottom: 8 }}>{(["team", "company"] as const).map(s => <button key={s} role="tab" aria-selected={form === s} className={form === s ? "on" : ""} onClick={() => setForm(s)}>{s === "team" ? `My team (${goals.my_team_name || "—"})` : "Whole company"}</button>)}</div>}
        <label className="field"><span>Goal <em aria-hidden="true">*</em></span><input className="input" maxLength={200} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder={form === "me" ? "e.g. Finish the forklift safety course" : "e.g. 95% on-time deliveries this month"} /></label>
        <div style={{ display: "flex", gap: 8 }}>
          <label className="field" style={{ flex: 1 }}><span>Target</span><input className="input" type="number" min={1} value={f.target} onChange={e => setF({ ...f, target: +e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}><span>Unit</span><input className="input" maxLength={24} value={f.unit} onChange={e => setF({ ...f, unit: e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}><span>Due (optional)</span><input className="input" type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /></label></div>
      </Modal>}
    </div>
  );
}
