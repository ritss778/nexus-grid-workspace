// Chat status — Available / Busy / Do not disturb / In a meeting / Travelling / Away + a short text (21 Dec 2026).
// Shared by the chat page, the shell's user area, profiles (ChatButtons) and the New chat directory.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { useApp } from "../store";
import { Presence, StatusState, useChat } from "./ChatStore";

export const STATUS: Record<StatusState, { label: string; color: string; hint?: string }> = {
  available: { label: "Available", color: "#22a06b" },
  busy: { label: "Busy", color: "#e5484d" },
  dnd: { label: "Do not disturb", color: "#c4141a", hint: "No pop-ups or sounds" },
  meeting: { label: "In a meeting", color: "#8e4ec6" },
  travel: { label: "Travelling", color: "#3e7bfa" },
  away: { label: "Away", color: "#f0a43a" },
};
const ORDER: StatusState[] = ["available", "busy", "dnd", "meeting", "travel", "away"];
type P = Presence[string] | undefined;

const ago = (ms?: number) => { if (ms == null) return ""; const m = Math.round(ms / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/** Colour for someone's dot, or "" when nothing is known / they are offline with no status. */
export function statusColor(p: P): string {
  if (!p) return "";
  if (p.state && p.state !== "available") return STATUS[p.state].color;
  return p.on ? STATUS.available.color : "";
}
/** Plain words: "Busy — at the plant", "Online", "Last seen 2 h ago". */
export function statusLabel(p: P): string {
  if (!p) return "";
  const st = p.state && p.state !== "available" ? STATUS[p.state].label : p.on ? "Online" : "";
  const base = st || (p.ago != null ? `Last seen ${ago(p.ago + (Date.now() - p.at))}` : "");
  return p.text ? (base ? `${base} — ${p.text}` : p.text) : base;
}

export function StatusDot({ p, size = 10, ring }: { p: P; size?: number; ring?: boolean }) {
  const c = statusColor(p);
  if (!c) return null;
  return <i className={"im-sdot" + (ring ? " ring" : "") + (p?.state === "dnd" ? " dnd" : "")} style={{ width: size, height: size, background: c }} title={statusLabel(p)} />;
}

/** My status picker (popover). */
export function StatusMenu({ onClose, up }: { onClose: () => void; up?: boolean }) {
  const chat = useChat();
  const { toast } = useApp();
  const [text, setText] = useState(chat?.myStatus.text || "");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const c = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", k);
    const t = setTimeout(() => window.addEventListener("mousedown", c), 0);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("mousedown", c); clearTimeout(t); };
  }, [onClose]);
  if (!chat) return null;
  const set = (state: StatusState, t = text) => chat.setMyStatus({ state, text: t.trim().slice(0, 100) })
    .then(() => { toast(`Status: ${STATUS[state].label}${t.trim() ? ` — ${t.trim()}` : ""}`); onClose(); })
    .catch(e => toast((e as Error).message));
  return (
    <div ref={box} className={"im-status-menu" + (up ? " up" : "")} onClick={e => e.stopPropagation()} role="menu">
      <p className="im-sec">Your status</p>
      {ORDER.map(s => (
        <button key={s} role="menuitem" className={chat.myStatus.state === s ? "on" : ""} onClick={() => set(s)}>
          <i className="im-sdot" style={{ background: STATUS[s].color, width: 10, height: 10 }} />
          <span><b>{STATUS[s].label}</b>{STATUS[s].hint && <small>{STATUS[s].hint}</small>}</span>
          {chat.myStatus.state === s && <Icon name="check" size={14} />}
        </button>
      ))}
      <div className="im-status-text">
        <input value={text} onChange={e => setText(e.target.value)} maxLength={100} placeholder="What are you up to? (optional)"
          onKeyDown={e => { if (e.key === "Enter") set(chat.myStatus.state); }} />
        <button className="btn primary" onClick={() => set(chat.myStatus.state)}>Save</button>
      </div>
      {(chat.myStatus.state !== "available" || chat.myStatus.text) && <button className="im-status-clear" onClick={() => { setText(""); set("available", ""); }}>Clear status</button>}
    </div>
  );
}

/** My avatar-side dot that opens the picker (used in the chat sidebar and the shell). */
export function MyStatusButton({ size = 12, up, className }: { size?: number; up?: boolean; className?: string }) {
  const chat = useChat();
  const [open, setOpen] = useState(false);
  if (!chat) return null;
  const s = chat.myStatus;
  return (
    <span className={"im-mystatus " + (className || "")}>
      <button className="im-mystatus-b" onClick={e => { e.stopPropagation(); setOpen(o => !o); }} title={`Status: ${STATUS[s.state].label}${s.text ? ` — ${s.text}` : ""} (click to change)`} aria-label="Change your status">
        <i className={"im-sdot ring" + (s.state === "dnd" ? " dnd" : "")} style={{ width: size, height: size, background: STATUS[s.state].color }} />
      </button>
      {open && <StatusMenu onClose={() => setOpen(false)} up={up} />}
    </span>
  );
}
