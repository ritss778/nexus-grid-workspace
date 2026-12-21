// Weekly pulse — one anonymous question: "How was your week?". Answers are stored without names; results show only when 5+ people answered.
// Backend: grow.py /api/pulse.
import { useState } from "react";
import { api } from "../api";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const FACES: [number, string, string, string][] = [[3, "😀", "Good", "#30d158"], [2, "😐", "OK", "#ffd60a"], [1, "🙁", "Not great", "#ff453a"]];

export function PulseAsk({ onDone, compact }: { onDone: () => void; compact?: boolean }) {
  const { toast } = useApp();
  const [score, setScore] = useState(0), [comment, setComment] = useState(""), [busy, setBusy] = useState(false);
  const send = async (s: number) => { if (busy) return; setBusy(true); try { await api.post("/api/pulse", { score: s, comment }); toast("Thanks — answered anonymously 💬 +2 points"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return <div>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>{FACES.map(([s, f, l, c]) => <button key={s} className={`btn ${score === s ? "primary" : ""}`} style={{ fontSize: compact ? 15 : 18, borderColor: c }} disabled={busy} onClick={() => compact ? void send(s) : setScore(s)} aria-label={l}><span aria-hidden>{f}</span> {l}</button>)}</div>
    {!compact && <>
      <label className="field" style={{ marginTop: 10 }}><span>Anything to add? (optional, anonymous)</span><textarea rows={2} maxLength={500} value={comment} onChange={e => setComment(e.target.value)} placeholder="What would make next week better?" /></label>
      <button className="btn primary" disabled={!score || busy} onClick={() => send(score)}>{busy ? "Sending…" : "Send"}</button></>}
  </div>;
}

export default function Pulse() {
  const { data: d, error: err, refresh } = usePoll<Item>("/api/pulse", 120000);
  if (err && !d) return <div className="page"><PageHeader title="Weekly pulse" icon="heart-pulse" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={2} /></div>;
  const trend = (d.company || []) as Item[];
  return (
    <div className="page">
      <PageHeader title="Weekly pulse" sub="One question a week. Anonymous: nobody can see who answered what." icon="heart-pulse" color={["#ff6a88", "#bf5af2"]} />
      <section className="panel glass"><header><h2>How was your week?</h2>{d.done && <Badge tone="ok">answered</Badge>}</header>
        {d.done ? <div className="faint">Thanks for answering this week. A new question opens on Monday.</div> : <PulseAsk onDone={refresh} />}</section>
      <section className="panel glass"><header><h2>Company mood</h2><small>last 8 weeks · shown when {d.min_group}+ people answered</small></header>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 150, padding: "8px 0" }}>
          {trend.map(t => <div key={t.week} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" }} title={t.score == null ? `${t.week}: not enough answers` : `${t.week}: ${t.score}/100 from ${t.n} people`}>
            <small style={{ fontWeight: 700 }}>{t.score ?? "–"}</small>
            <div style={{ width: "100%", maxWidth: 38, height: `${Math.max(4, t.score ?? 4)}%`, borderRadius: 6, background: t.score == null ? "var(--line, #444)" : t.score >= 66 ? "#30d158" : t.score >= 40 ? "#ffd60a" : "#ff453a" }} />
            <small className="faint">{t.week.slice(5)}</small></div>)}
        </div></section>
      {d.manager && <section className="panel glass"><header><h2>This week by department</h2><small>management only</small></header>
        <div className="rows">{((d.departments || []) as Item[]).map(x => <div key={x.dept} className="bk-mine"><span><b>{x.dept}</b><small>{x.n == null ? `fewer than ${d.min_group} answers — hidden to protect anonymity` : `${x.n} answers · 😀 ${x.good} · 😐 ${x.ok} · 🙁 ${x.bad}`}</small></span>{x.score != null && <Badge tone={x.score >= 66 ? "ok" : x.score >= 40 ? "warn" : "crit"}>{x.score}/100</Badge>}</div>)}
          {!(d.departments || []).length && <div className="faint">No answers yet this week.</div>}</div>
        {((d.comments || []) as string[]).length > 0 && <><h3 style={{ marginTop: 14 }}>Anonymous comments</h3><div className="rows">{(d.comments as string[]).map((c, i) => <div key={i} className="bk-mine"><span>{c}</span></div>)}</div></>}
      </section>}
    </div>
  );
}
