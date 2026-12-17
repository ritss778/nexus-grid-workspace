// Polls — quick questions to everyone; one vote each; results are anonymous and appear after you vote.
// Backend: engage.py /api/polls (creating needs the feature "Post company announcements").
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default function Polls() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/polls", 30000);
  const [form, setForm] = useState(false), [pick, setPick] = useState<Record<number, number[]>>({}), [busy, setBusy] = useState(false);
  if (err && !d) return <div className="page"><PageHeader title="Polls" icon="chart" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const vote = async (p: Item) => { if (busy) return; setBusy(true); try { await api.post(`/api/polls/${p.id}/vote`, { options: pick[p.id] || [] }); toast("Vote counted"); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const close = async (p: Item) => { if (busy) return; if (!(await uiConfirm({ title: "Close poll", text: `Close “${p.question}” so no more votes are counted?`, danger: true, confirmLabel: "Close poll" }))) return; setBusy(true); try { await api.post(`/api/polls/${p.id}/close`); toast("Poll closed"); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const toggle = (p: Item, i: number) => setPick(s => { const cur = s[p.id] || []; return { ...s, [p.id]: p.multi ? (cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i]) : [i] }; });
  const items = (d.items || []) as Item[];
  return (
    <div className="page">
      <PageHeader title="Polls" sub="Quick questions to the whole company. One vote each; results are anonymous." icon="chart" color={["#bf5af2", "#5e5ce6"]}
        actions={d.maker ? <button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />New poll</button> : undefined} />
      {!items.length ? <section className="panel glass"><div className="faint">No polls yet.</div></section> : items.map(p => {
        const mine = (p.mine || []) as number[];
        const total = p.counts ? p.counts.reduce((a: number, b: number) => a + b, 0) : 0, max = p.counts ? Math.max(...p.counts, 1) : 1, showRes = !!p.counts;
        return (
          <section key={p.id} className="panel glass"><header><h2>{p.question}</h2>{p.closed ? <Badge tone="muted">closed</Badge> : mine.length ? <Badge tone="ok">you voted</Badge> : <Badge tone="warn">open</Badge>}</header>
            <div className="pl-opts">{((p.options || []) as string[]).map((o, i) => showRes
              ? <div key={i} className={"pl-bar" + (mine.includes(i) ? " mine" : "")}><i style={{ width: `${total ? (p.counts[i] / max) * 100 : 0}%` }} /><span>{o}{mine.includes(i) ? " ✓" : ""}</span><b>{p.counts[i]}{total ? ` · ${Math.round(p.counts[i] / total * 100)}%` : ""}</b></div>
              : <label key={i} className={"pl-opt" + ((pick[p.id] || []).includes(i) ? " on" : "")}><input type={p.multi ? "checkbox" : "radio"} name={"p" + p.id} checked={(pick[p.id] || []).includes(i)} onChange={() => toggle(p, i)} /><span>{o}</span></label>)}</div>
            <footer style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><small>{p.by} · {p.voters} vote{p.voters === 1 ? "" : "s"}{p.multi ? " · pick several" : ""}{p.closes && !p.closed ? ` · closes ${new Date(p.closes).toLocaleDateString([], { day: "numeric", month: "short" })}` : ""}</small><span className="spacer" />
              {!p.closed && !mine.length && <button className="btn primary sm" disabled={busy || !(pick[p.id] || []).length} onClick={() => vote(p)}>Vote</button>}{!p.closed && d.maker && <button className="btn sm" disabled={busy} onClick={() => close(p)}>Close poll</button>}</footer>
          </section>);
      })}
      {form && <NewPoll onClose={() => setForm(false)} onDone={() => { setForm(false); refresh(); }} />}
    </div>
  );
}

function NewPoll({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState(""), [opts, setOpts] = useState(["", ""]), [multi, setMulti] = useState(false), [days, setDays] = useState(7), [busy, setBusy] = useState(false);
  const go = async () => { if (busy || q.trim().length < 3 || opts.filter(o => o.trim()).length < 2) return; setBusy(true); try { await api.post("/api/polls", { question: q, options: opts.filter(o => o.trim()), multi, days }); toast("Poll published"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="New poll" onClose={onClose} width={540} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-new-poll" className="btn primary" disabled={busy || q.trim().length < 3 || opts.filter(o => o.trim()).length < 2}>{busy ? "Publishing…" : "Publish"}</button></>}>
      <form id="ga-new-poll" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Question <em aria-hidden="true">*</em></span><input autoFocus required value={q} onChange={e => setQ(e.target.value)} /></label>
        {opts.map((o, i) => <label key={i} className="field"><span>Option {i + 1}</span><input value={o} onChange={e => setOpts(opts.map((x, k) => k === i ? e.target.value : x))} /></label>)}
        {opts.length < 10 && <button className="btn sm" type="button" onClick={() => setOpts([...opts, ""])}>+ add an option</button>}
        <div className="bk-3"><label className="field"><span>Closes after (days, 0 = never)</span><input type="number" min={0} max={90} value={days} onChange={e => setDays(Math.max(0, Math.min(90, Number(e.target.value) || 0)))} /></label>
          <label className="field"><span>Allow several answers</span><input type="checkbox" checked={multi} onChange={e => setMulti(e.target.checked)} /></label></div>
      </form>
    </Modal>
  );
}
