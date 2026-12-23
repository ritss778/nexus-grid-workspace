// In-call extras (21 Dec 2026): chat panel, raise hand, live reactions, people panel with the meeting link.
// Messages travel on LiveKit's data channel only — nothing is stored.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { playSound } from "../core/sound";

export type CallMsg = { id: string; from: string; name: string; text: string; ts: number };
export type Data = { t: "msg"; text: string } | { t: "hand"; on: boolean } | { t: "react"; e: string };
export const REACTS = ["👍", "👏", "😂", "❤️", "🎉", "😮"];

export function CallChat({ msgs, me, onSend, onClose }: { msgs: CallMsg[]; me: string; onSend: (t: string) => void; onClose: () => void }) {
  const [t, setT] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length]);
  const go = () => { const v = t.trim(); if (v) { onSend(v.slice(0, 2000)); setT(""); } };
  return (
    <div className="call-side" onClick={e => e.stopPropagation()}>
      <header><b>Chat in this call</b><span className="sp" /><button className="ib" onClick={onClose} title="Close"><Icon name="x" size={15} /></button></header>
      <div className="call-side-list" ref={box}>
        {!msgs.length && <p className="call-faint">Messages here are only seen by people in the call and are not saved.</p>}
        {msgs.map(m => (
          <div key={m.id} className={"call-cmsg" + (m.from === me ? " mine" : "")}>
            <small>{m.from === me ? "You" : m.name} · {new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
            <span>{m.text}</span>
          </div>
        ))}
      </div>
      <footer>
        <input value={t} onChange={e => setT(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") go(); }} placeholder="Message everyone" maxLength={2000} />
        <button className="call-btn sm" onClick={go} title="Send"><Icon name="send" size={16} /></button>
      </footer>
    </div>
  );
}

type Member = { u: string; name: string; title: string };
export function CallPeople({ room, inCall, hands, onClose }: { room: string; inCall: { id: string; name: string; muted: boolean }[]; hands: Set<string>; onClose: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null), [ok, setOk] = useState(false);
  useEffect(() => { api.get<{ members: Member[] }>(`/api/im/rooms/${encodeURIComponent(room)}/members`).then(r => setMembers(r.members)).catch(() => setMembers([])); }, [room]);
  const link = `${location.origin}/chat?room=${encodeURIComponent(room)}&join=1`;
  const here = new Set(inCall.map(p => p.id));
  const sorted = [...inCall].sort((a, b) => Number(hands.has(b.id)) - Number(hands.has(a.id)));
  const missing = (members || []).filter(m => !here.has(m.u));
  return (
    <div className="call-side" onClick={e => e.stopPropagation()}>
      <header><b>People</b><span className="sp" /><button className="ib" onClick={onClose} title="Close"><Icon name="x" size={15} /></button></header>
      <div className="call-side-list">
        <p className="call-sec">In the call ({inCall.length})</p>
        {sorted.map(p => <div key={p.id} className="call-prow"><Avatar name={p.name} username={p.id} photo="c" size={26} round /><span>{p.name}</span>{hands.has(p.id) && <b title="Hand raised">✋</b>}{p.muted && <Icon name="mic-off" size={13} />}</div>)}
        {missing.length > 0 && <p className="call-sec">Not here yet ({missing.length})</p>}
        {missing.map(m => <div key={m.u} className="call-prow dim"><Avatar name={m.name} username={m.u} photo="c" size={26} round /><span>{m.name}</span></div>)}
        <p className="call-sec">Meeting link</p>
        <p className="call-faint">Anyone in this chat can open it to join.</p>
        <div className="call-link"><input readOnly value={link} onFocus={e => e.target.select()} />
          <button className="call-btn sm" onClick={() => navigator.clipboard?.writeText(link).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); })} title="Copy link"><Icon name={ok ? "check" : "copy"} size={15} /></button></div>
      </div>
    </div>
  );
}

/** Floating emoji over the call stage. */
export function Floats({ items }: { items: { id: string; e: string; name: string; x: number }[] }) {
  return <div className="call-floats" aria-hidden>{items.map(f => <span key={f.id} style={{ left: `${f.x}%` }}><b>{f.e}</b><small>{f.name}</small></span>)}</div>;
}

export function chime() {
  playSound("notify");
}
