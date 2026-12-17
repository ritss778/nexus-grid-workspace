// Suggestion box — ideas, problems and thanks for management, optionally without a name. Management answers and tracks them.
// Backend: culture.py /api/suggestions.
import { useState } from "react";
import { api } from "../api";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const CAT: Record<string, string> = { idea: "💡 Idea", problem: "⚠️ Problem", praise: "🙏 Praise", other: "💬 Other" };
const TONE: Record<string, "info" | "warn" | "ok" | "muted"> = { new: "warn", seen: "info", planned: "info", done: "ok", declined: "muted" };

export default function Suggestions() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/suggestions", 60000);
  const [v, setV] = useState({ text: "", category: "idea", anonymous: false }), [busy, setBusy] = useState(false), [reply, setReply] = useState<Record<number, string>>({});
  if (err && !d) return <div className="page"><PageHeader title="Suggestion box" icon="chat" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const send = async () => { if (busy || v.text.trim().length < 5) return; setBusy(true); try { await api.post("/api/suggestions", v); toast(v.anonymous ? "Sent anonymously — thank you" : "Sent — thank you"); setV({ ...v, text: "" }); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const upd = async (s: Item, body: Item) => { if (busy) return; setBusy(true); try { await api.post(`/api/suggestions/${s.id}`, body); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <div className="page">
      <PageHeader title="Suggestion box" sub={d.poster ? `${d.new} new message${d.new === 1 ? "" : "s"} for management` : "Tell management what could be better — or what went well."} icon="chat" color={["#ffd60a", "#ff9f0a"]} />
      <section className="panel glass"><header><h2>Write a message</h2></header>
        <form className="bk-form" onSubmit={e => { e.preventDefault(); void send(); }}>
          <div className="kd-badges" role="radiogroup" aria-label="Type">{Object.entries(CAT).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={v.category === k} className={v.category === k ? "on" : ""} onClick={() => setV({ ...v, category: k })}>{l}</button>)}</div>
          <label className="field"><span>Your message <em aria-hidden="true">*</em></span><textarea required rows={4} maxLength={3000} value={v.text} onChange={e => setV({ ...v, text: e.target.value })} placeholder="What would you change? What should we keep doing?" /></label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={v.anonymous} onChange={e => setV({ ...v, anonymous: e.target.checked })} />Send without my name (management won't see who wrote it, and you won't get a reply)</label>
          <div><button type="submit" className="btn primary" disabled={busy || v.text.trim().length < 5}>{busy ? "Sending…" : "Send"}</button></div></form></section>
      <section className="panel glass"><header><h2>{d.poster ? "Messages" : "Your messages"}</h2><small>{((d.items || []) as Item[]).length}</small></header>
        {!((d.items || []) as Item[]).length ? <div className="faint">{d.poster ? "Nothing yet." : "You haven't sent anything (anonymous messages aren't listed here)."}</div> : <div className="rows">{((d.items || []) as Item[]).map(s => (
          <div key={s.id} className="bk-mine" style={{ display: "block" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><b style={{ flex: 1 }}>{CAT[s.category]}{d.poster ? ` · ${s.from}` : ""}</b><small>{new Date(s.at).toLocaleDateString([], { day: "numeric", month: "short" })}</small><Badge tone={TONE[s.status]}>{s.status}</Badge></div>
            <p style={{ margin: "6px 0", whiteSpace: "pre-wrap" }}>{s.text}</p>
            {s.reply && <p className="faint" style={{ margin: "4px 0" }}>Management: {s.reply}</p>}
            {d.poster && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <select value={s.status} onChange={e => upd(s, { status: e.target.value })} aria-label="Status">{((d.statuses || []) as string[]).map(x => <option key={x}>{x}</option>)}</select>
              <input style={{ flex: 1, minWidth: 180 }} placeholder="Reply (they get a notice if they gave their name)…" value={reply[s.id] ?? ""} onChange={e => setReply({ ...reply, [s.id]: e.target.value })} />
              <button className="btn sm" disabled={!(reply[s.id] || "").trim()} onClick={async () => { await upd(s, { reply: reply[s.id] }); setReply({ ...reply, [s.id]: "" }); }}>Reply</button></div>}
          </div>))}</div>}</section>
    </div>
  );
}
