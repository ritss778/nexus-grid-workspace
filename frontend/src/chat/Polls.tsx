// Chat polls (21 Dec 2026): create, vote, live counts. Votes live in the dashboard database (im_votes); the poll itself
// is a normal chat message carrying `poll`.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Modal } from "../components/ui";
import { useApp } from "../store";
import { Ev } from "./ChatStore";

export type Tally = { counts: Record<string, number>; mine: number[]; voters: number; who: Record<string, string[]> };
type Tallies = Record<string, Tally>;

/** Keeps the counts of the polls loaded in a chat fresh (every 15 s while the chat is open). */
export function usePolls(room: string, events: Ev[]) {
  const [t, setT] = useState<Tallies>({});
  const ids = events.filter(e => e.poll && e.msgtype !== "deleted").map(e => e.id).slice(-40).join(",");
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const load = useCallback(() => {
    if (!idsRef.current) return;
    api.get<{ polls: Tallies }>(`/api/im/rooms/${encodeURIComponent(room)}/polls?ids=${encodeURIComponent(idsRef.current)}`)
      .then(r => setT(p => ({ ...p, ...r.polls }))).catch(() => undefined);
  }, [room]);
  useEffect(() => {
    if (!ids) return;
    load();
    const i = setInterval(() => { if (!document.hidden) load(); }, 15000);
    return () => clearInterval(i);
  }, [ids, load]);
  const merge = useCallback((x: Tallies) => setT(p => ({ ...p, ...x })), []);
  return { tallies: t, merge };
}

export function PollCard({ e, room, tally, onTally }: { e: Ev; room: string; tally?: Tally; onTally: (x: Tallies) => void }) {
  const { toast } = useApp();
  const pl = e.poll!;
  const [busy, setBusy] = useState(false);
  const mine = tally?.mine || [];
  const total = Object.values(tally?.counts || {}).reduce((a, b) => a + b, 0);
  const vote = async (i: number) => {
    if (busy) return;
    const next = pl.multi ? (mine.includes(i) ? mine.filter(x => x !== i) : [...mine, i]) : (mine.includes(i) ? [] : [i]);
    setBusy(true);
    try { const r = await api.post<{ polls: Tallies }>(`/api/im/rooms/${encodeURIComponent(room)}/vote`, { event_id: e.id, options: next }); onTally(r.polls); }
    catch (x) { toast((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="im-poll" onClick={ev => ev.stopPropagation()}>
      <b className="im-poll-q"><Icon name="vote" size={15} /> {pl.q}</b>
      <small className="im-poll-sub">{pl.multi ? "Pick one or more" : "Pick one"}{pl.anon ? " · anonymous" : ""}</small>
      {pl.options.map((o, i) => {
        const n = tally?.counts[String(i)] || 0, pct = total ? Math.round((n / total) * 100) : 0, on = mine.includes(i);
        const who = tally?.who[String(i)];
        return (
          <button key={i} className={"im-poll-opt" + (on ? " on" : "")} disabled={busy} onClick={() => vote(i)} title={who?.length ? who.join(", ") : undefined}>
            <span className="im-poll-bar" style={{ width: `${pct}%` }} />
            <span className="im-poll-l">{on ? <Icon name="circle-check" size={15} /> : <i className={"im-poll-box" + (pl.multi ? " sq" : "")} />}{o}</span>
            <span className="im-poll-n">{n > 0 && `${pct}% · ${n}`}</span>
          </button>
        );
      })}
      <small className="im-poll-sub">{tally ? `${tally.voters} ${tally.voters === 1 ? "person" : "people"} voted` : "Loading votes…"}{mine.length > 0 && " · tap your answer again to take it back"}</small>
    </div>
  );
}

export function PollModal({ room, onClose }: { room: string; onClose: () => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState(""), [opts, setOpts] = useState(["", ""]), [multi, setMulti] = useState(false), [anon, setAnon] = useState(false), [busy, setBusy] = useState(false);
  const good = opts.filter(o => o.trim());
  const make = async () => {
    setBusy(true);
    try { await api.post(`/api/im/rooms/${encodeURIComponent(room)}/poll`, { q: q.trim(), options: good, multi, anon }); toast("Poll posted"); onClose(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="New poll" onClose={onClose} width={480}
      footer={<><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || q.trim().length < 2 || good.length < 2} onClick={make}>Post poll</button></>}>
      <label className="im-field">Question<input value={q} onChange={e => setQ(e.target.value)} maxLength={300} placeholder="e.g. Which day suits the safety training?" autoFocus /></label>
      <p className="im-sec">Answers</p>
      <div className="im-poll-edit">
        {opts.map((o, i) => (
          <div key={i}>
            <input value={o} maxLength={120} placeholder={`Answer ${i + 1}`} onChange={e => setOpts(p => p.map((x, j) => j === i ? e.target.value : x))}
              onKeyDown={e => { if (e.key === "Enter" && i === opts.length - 1 && opts.length < 12) setOpts(p => [...p, ""]); }} />
            {opts.length > 2 && <button className="ib" onClick={() => setOpts(p => p.filter((_, j) => j !== i))} title="Remove"><Icon name="x" size={14} /></button>}
          </div>
        ))}
        {opts.length < 12 && <button className="linklike" onClick={() => setOpts(p => [...p, ""])}><Icon name="plus" size={13} /> Add answer</button>}
      </div>
      <label className="im-check"><input type="checkbox" checked={multi} onChange={e => setMulti(e.target.checked)} /> Allow several answers</label>
      <label className="im-check"><input type="checkbox" checked={anon} onChange={e => setAnon(e.target.checked)} /> Anonymous (hide who voted for what)</label>
    </Modal>
  );
}
