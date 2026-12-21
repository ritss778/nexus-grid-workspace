// Ideas board — anyone shares an idea, colleagues vote, management marks it planned/done and the author gets the credit (and points).
// Backend: grow.py /api/ideas. The private suggestion box (/suggestions) stays for things people don't want to say in public.
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { celebrate, CelebrateHost } from "../components/Celebrate";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TONE: Record<string, string> = { open: "info", planned: "warn", done: "ok", declined: "" };
const LABEL: Record<string, string> = { open: "Open", planned: "Accepted", done: "Done ✔", declined: "Not now" };

export default function Ideas() {
  const { toast } = useApp();
  const [sort, setSort] = useState("top");
  const { data: d, error: err, refresh } = usePoll<Item>(`/api/ideas?sort=${sort}`, 60000);
  const [form, setForm] = useState(false), [title, setTitle] = useState(""), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  if (err && !d) return <div className="page"><PageHeader title="Ideas" icon="rocket" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const send = async () => { if (busy || title.trim().length < 5) return; setBusy(true); try { await api.post("/api/ideas", { title, text }); toast("Idea shared 💡 +2 points"); setTitle(""); setText(""); setForm(false); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const vote = async (i: Item) => { try { await api.post(`/api/ideas/${i.id}/vote`, {}); refresh(); } catch (e) { toast((e as Error).message); } };
  const decide = async (i: Item, status: string) => {
    const reply = await uiPrompt({ title: `${LABEL[status]}: ${i.title}`, label: "Message to the author (optional)", defaultValue: i.reply || "" });
    if (reply === null) return;
    try { await api.post(`/api/ideas/${i.id}/status`, { status, reply }); if (status === "done") celebrate(); toast("Saved — the author was told"); refresh(); } catch (e) { toast((e as Error).message); }
  };
  const del = async (i: Item) => { if (!(await uiConfirm({ title: "Remove idea", text: `Remove “${i.title}”?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/ideas/${i.id}`); refresh(); } catch (e) { toast((e as Error).message); } };
  const items = (d.items || []) as Item[];
  return (
    <div className="page">
      <CelebrateHost />
      <PageHeader title="Ideas" sub={`Share ideas, vote for the best ones. ${d.done_total || 0} idea${d.done_total === 1 ? "" : "s"} made real so far.`} icon="rocket" color={["#ffd60a", "#ff9f0a"]}
        actions={<button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />New idea</button>} />
      <div className="tabs2" role="tablist" style={{ marginBottom: 12 }}>{[["top", "Most votes"], ["new", "Newest"], ["done", "Made real"]].map(([k, l]) => <button key={k} role="tab" aria-selected={sort === k} className={sort === k ? "on" : ""} onClick={() => setSort(k)}>{l}</button>)}</div>
      {!items.length && <section className="panel glass"><div className="faint">{sort === "done" ? "No ideas made real yet — yours could be the first." : "No ideas yet. Got one? Share it!"}</div></section>}
      {items.map(i => (
        <section key={i.id} className="panel glass" style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
          <button className={`btn ${i.voted ? "primary" : ""}`} style={{ flexDirection: "column", minWidth: 58, gap: 2 }} disabled={i.status === "done" || i.status === "declined"} onClick={() => vote(i)} aria-pressed={i.voted} aria-label={`Vote (${i.votes})`}>
            <span aria-hidden>▲</span><b>{i.votes}</b></button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <header style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><h2 style={{ margin: 0, fontSize: 16 }}>{i.title}</h2><Badge tone={TONE[i.status]}>{LABEL[i.status]}</Badge></header>
            <small className="faint">by {i.by} · {new Date(i.at).toLocaleDateString()}</small>
            {i.text && <p className="an-body" style={{ margin: "6px 0 0" }}>{i.text}</p>}
            {i.reply && <p style={{ margin: "8px 0 0" }}><b>Management:</b> {i.reply}</p>}
            {(d.manager || i.can_remove) && <footer style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
              {d.manager && ["planned", "done", "declined", "open"].filter(s => s !== i.status).map(s => <button key={s} className="btn sm" onClick={() => decide(i, s)}>{LABEL[s]}</button>)}
              {i.can_remove && <button className="btn sm" onClick={() => del(i)}>Remove</button>}</footer>}
          </div>
        </section>))}
      {form && <Modal title="Share an idea" onClose={() => setForm(false)} footer={<><button className="btn" onClick={() => setForm(false)}>Cancel</button><button className="btn primary" disabled={busy || title.trim().length < 5} onClick={send}>{busy ? "Sharing…" : "Share idea"}</button></>}>
        <label className="field"><span>Your idea in one line <em aria-hidden="true">*</em></span><input className="input" maxLength={160} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Shared car pool for the north site" /></label>
        <label className="field"><span>Why it helps (optional)</span><textarea rows={4} maxLength={3000} value={text} onChange={e => setText(e.target.value)} /></label>
        <small className="faint">Everyone sees your name with it. For something private, use the Suggestion box.</small>
      </Modal>}
    </div>
  );
}
