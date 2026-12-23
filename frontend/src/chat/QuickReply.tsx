// Quick reply (21 Dec 2026): a small card for a new chat message while you're on another page — reply without leaving.
// Hidden on /chat, for muted/archived chats and in Do not disturb (ChatStore decides what reaches here).
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { useApp } from "../store";
import { useChat } from "./ChatStore";
import { brief } from "./Extras";

export default function QuickReply() {
  const chat = useChat();
  const { toast } = useApp();
  const nav = useNavigate();
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [hold, setHold] = useState(false);
  const inp = useRef<HTMLInputElement>(null);
  const li = chat?.lastIncoming;
  useEffect(() => { setText(""); setHold(false); }, [li?.at]);
  useEffect(() => {
    if (!li || hold) return;
    const t = setTimeout(() => chat?.clearIncoming(), 8000);
    return () => clearTimeout(t);
  }, [li?.at, hold]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!chat || !li) return null;
  const r = chat.rooms[li.room];
  const close = () => chat.clearIncoming();
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try { await api.post(`/api/im/rooms/${encodeURIComponent(li.room)}/send`, { body }); toast(`Sent to ${r?.name || li.e.name}`); close(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="im-qr" role="status" onMouseEnter={() => setHold(true)} onFocus={() => setHold(true)}>
      <Avatar name={li.e.name} username={li.e.sender} photo="c" size={36} round />
      <div className="im-qr-b">
        <span className="im-qr-h"><b>{li.e.name}</b>{r && !r.dm && <small> · {r.name}</small>}</span>
        <p>{brief(li.e)}</p>
        <div className="im-qr-in">
          <input ref={inp} value={text} onChange={e => setText(e.target.value)} placeholder="Reply…" maxLength={20000}
            onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") send(); if (e.key === "Escape") close(); }} />
          <button className="ib" onClick={send} disabled={busy || !text.trim()} title="Send"><Icon name="send" size={15} /></button>
        </div>
      </div>
      <div className="im-qr-a">
        <button className="ib" onClick={close} title="Dismiss"><Icon name="x" size={15} /></button>
        <button className="ib" onClick={() => { close(); nav(`/chat?room=${encodeURIComponent(li.room)}`); }} title="Open the chat"><Icon name="external" size={15} /></button>
      </div>
    </div>
  );
}
