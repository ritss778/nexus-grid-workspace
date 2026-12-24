// Chat extras (21 Dec 2026): threads, scheduled messages, saved messages, pinned bar, KILO AI summary, stats, translate,
// keyboard shortcuts and export. Used by pages/Chat.tsx.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BASE, api } from "../api";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { Modal } from "../components/ui";
import { useApp } from "../store";
import { Ev, Room, useChat } from "./ChatStore";
import { Rich } from "./Markdown";

const hhmm = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const full = (ts: number) => new Date(ts).toLocaleString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const short = (ts: number) => new Date(ts).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Text without formatting marks, on one line (previews, pinned bar, quick reply). */
export const plain = (t: string) => t.replace(/```[a-z0-9+-]*\n?/gi, "").replace(/\*\*|~~|`/g, "").replace(/(^|\s)[_*]([^_*\n]+)[_*](?=\s|$|[.,!?])/g, "$1$2").replace(/^>\s?/gm, "").replace(/^\s*[-•]\s+/gm, "• ").replace(/\s*\n\s*/g, " ").trim();
export const brief = (e?: Partial<Ev>) => !e ? "" : e.poll ? `📊 ${e.poll.q}` : e.msgtype === "m.image" ? "📷 Photo" : e.msgtype === "m.audio" ? "🎤 Voice message"
  : e.msgtype === "m.video" ? "🎬 Video" : e.url ? `📎 ${e.body || "File"}` : plain(e.body || "");

// ------------------------------------------------------------------ thread panel
export function ThreadPanel({ room, root, myName, onClose }: { room: Room; root: string; myName: string; onClose: () => void }) {
  const { toast } = useApp();
  const [data, setData] = useState<{ root: Ev; events: Ev[] } | null>(null);
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const enc = encodeURIComponent(room.id);
  const load = useCallback(() => api.get<{ root: Ev; events: Ev[] }>(`/api/im/rooms/${enc}/thread/${encodeURIComponent(root)}`).then(setData).catch(e => toast((e as Error).message)), [enc, root, toast]);
  useEffect(() => { load(); }, [load]);
  const live = room.events.filter(e => e.thread === root).length;               // new replies arrive through sync
  useEffect(() => { if (data && live > data.events.length) load(); }, [live]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [data]);
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try { await api.post(`/api/im/rooms/${enc}/send`, { body, thread: root }); setText(""); setTimeout(load, 600); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const list = data ? [data.root, ...data.events.filter(e => e.kind === "msg")] : [];
  return (
    <aside className="im-info im-thread">
      <header><button className="ib im-back-s" onClick={onClose} title="Back"><Icon name="arrow-left" size={16} /></button><b>Thread</b><span className="sp" /><button className="ib" onClick={onClose} title="Close"><Icon name="x" size={16} /></button></header>
      <div className="im-thread-list" ref={box}>
        {!data && <p className="im-faint">Loading…</p>}
        {list.map((e, i) => (
          <div key={e.id} className={"im-tmsg" + (i === 0 ? " root" : "")}>
            <Avatar name={e.name} username={e.sender} photo="c" size={28} round />
            <div>
              <span className="im-tmsg-h"><b>{e.name}</b><time title={full(e.ts)}>{hhmm(e.ts)}</time></span>
              {e.url ? <a href={BASE + e.url} target="_blank" rel="noopener noreferrer">{brief(e)}</a> : <div className="im-text"><Rich s={e.body || ""} me={myName} /></div>}
            </div>
          </div>
        ))}
        {data && !data.events.length && <p className="im-faint">No replies yet — start the thread.</p>}
      </div>
      <footer className="im-comp">
        <div className="im-ta-w"><textarea rows={1} value={text} onChange={e => setText(e.target.value)} placeholder="Reply in thread"
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia("(hover: none)").matches) { e.preventDefault(); send(); } }} /></div>
        <button className="im-send" onClick={send} disabled={busy || !text.trim()} title="Send"><Icon name="send" size={17} /></button>
      </footer>
    </aside>
  );
}

// ------------------------------------------------------------------ scheduled messages
const pad = (n: number) => String(n).padStart(2, "0");
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export function ScheduleModal({ room, text, onClose, onDone }: { room: Room; text: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [body, setBody] = useState(text), [at, setAt] = useState(() => local(new Date(Date.now() + 3600e3))), [busy, setBusy] = useState(false);
  const picks = useMemo(() => {
    const t9 = new Date(); t9.setDate(t9.getDate() + 1); t9.setHours(9, 0, 0, 0);
    const mon = new Date(); mon.setDate(mon.getDate() + ((8 - mon.getDay()) % 7 || 7)); mon.setHours(9, 0, 0, 0);
    return [["In 1 hour", new Date(Date.now() + 3600e3)], ["Tomorrow 9:00", t9], ["Monday 9:00", mon]] as [string, Date][];
  }, []);
  const go = async () => {
    setBusy(true);
    try { await api.post(`/api/im/rooms/${encodeURIComponent(room.id)}/schedule`, { body: body.trim(), at: new Date(at).getTime() }); toast(`Scheduled for ${short(new Date(at).getTime())}`); onDone(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Schedule a message to ${room.name}`} onClose={onClose} width={460}
      footer={<><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !body.trim() || !at} onClick={go}><Icon name="clock" size={14} /> Schedule</button></>}>
      <label className="im-field">Message<textarea rows={4} value={body} onChange={e => setBody(e.target.value)} maxLength={20000} /></label>
      <label className="im-field">Send at<input type="datetime-local" value={at} min={local(new Date(Date.now() + 60e3))} onChange={e => setAt(e.target.value)} /></label>
      <div className="im-chips">{picks.map(([l, d]) => <button key={l} onClick={() => setAt(local(d))}>{l}</button>)}</div>
    </Modal>
  );
}

type Sched = { id: number; room: string; body: string; at: number; state: string; error: string };
export function ScheduledList({ onOpen }: { onOpen: (room: string) => void }) {
  const chat = useChat()!;
  const { toast } = useApp();
  const [items, setItems] = useState<Sched[] | null>(null);
  const load = useCallback(() => api.get<{ items: Sched[] }>("/api/im/scheduled").then(r => setItems(r.items)).catch(() => setItems([])), []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const cancel = (id: number) => api.del(`/api/im/scheduled/${id}`).then(() => { toast("Cancelled"); load(); }).catch(e => toast((e as Error).message));
  if (!items) return <p className="im-faint">Loading…</p>;
  if (!items.length) return <p className="im-faint">Nothing scheduled. Use + → Schedule message in a chat.</p>;
  return <>{items.map(x => (
    <div key={x.id} className="im-item im-sched">
      <button className="im-item-t" onClick={() => onOpen(x.room)}>
        <span className="im-item-n"><b>{chat.rooms[x.room]?.name || "Chat"}</b><time>{short(x.at)}</time></span>
        <span className="im-item-p">{x.state === "failed" ? `⚠ Not sent: ${x.error}` : x.body}</span>
      </button>
      <button className="ib" onClick={() => cancel(x.id)} title="Cancel"><Icon name="trash" size={15} /></button>
    </div>))}</>;
}

// ------------------------------------------------------------------ saved messages
type Saved = { id: string; room: string; sender: string; name: string; ts: number; body?: string; msgtype?: string; url?: string };
export function SavedList({ onJump }: { onJump: (room: string, id: string) => void }) {
  const chat = useChat()!;
  const { toast } = useApp();
  const [items, setItems] = useState<Saved[] | null>(null);
  const load = useCallback(() => api.get<{ items: Saved[] }>("/api/im/saved").then(r => setItems(r.items)).catch(() => setItems([])), []);
  useEffect(() => { load(); }, [load]);
  const un = (x: Saved) => api.post("/api/im/saved", { room: x.room, event_id: x.id, on: false }).then(load).catch(e => toast((e as Error).message));
  if (!items) return <p className="im-faint">Loading…</p>;
  if (!items.length) return <p className="im-faint">No saved messages. Use the bookmark on any message to keep it here.</p>;
  return <>{items.map(x => (
    <div key={x.id} className="im-item im-sched">
      <Avatar name={x.name} username={x.sender} photo="c" size={34} round />
      <button className="im-item-t" onClick={() => onJump(x.room, x.id)}>
        <span className="im-item-n"><b>{x.name}</b><time>{short(x.ts)}</time></span>
        <span className="im-item-p">{brief(x)}</span>
        <small className="im-faint-s">in {chat.rooms[x.room]?.name || "a chat"}</small>
      </button>
      <button className="ib" onClick={() => un(x)} title="Remove from saved"><Icon name="x" size={15} /></button>
    </div>))}</>;
}

// ------------------------------------------------------------------ pinned bar
export function PinBar({ pins, onJump }: { pins: Ev[]; onJump: (id: string) => void }) {
  const [i, setI] = useState(0);
  if (!pins.length) return null;
  const k = i % pins.length, e = pins[k];
  return (
    <button className="im-pinbar" onClick={() => { onJump(e.id); setI(k + 1); }} title="Jump to the pinned message (click again for the next one)">
      <Icon name="pushpin" size={14} />
      <span><b>Pinned{pins.length > 1 ? ` · ${k + 1} of ${pins.length}` : ""}</b> {e.name}: {brief(e).slice(0, 140)}</span>
    </button>
  );
}

// ------------------------------------------------------------------ KILO AI summary
export function SummaryModal({ room, onClose }: { room: Room; onClose: () => void }) {
  const { toast } = useApp();
  const [hours, setHours] = useState(24), [busy, setBusy] = useState(false), [res, setRes] = useState<{ text: string; count?: number } | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const go = async (h: number) => {
    setHours(h); setBusy(true); setRes(null);
    try {
      const { job } = await api.post<{ job: string }>(`/api/im/rooms/${encodeURIComponent(room.id)}/summary`, { hours: h });
      const t0 = Date.now();
      for (;;) {                                         // the AI box can need a few minutes: ask every 3 s
        const j = await api.get<{ state: string; text: string; count: number }>(`/api/im/summary/${job}`);
        if (j.state === "error") throw new Error(j.text);
        if (j.state === "done" || !alive.current) { if (alive.current) setRes(j); break; }
        if (j.text && alive.current) setRes({ text: j.text + " …", count: j.count });
        if (Date.now() - t0 > 10 * 60000) throw new Error("KILO AI took too long. Try again later.");
        await new Promise(r => setTimeout(r, 3000));
      }
    }
    catch (e) { toast((e as Error).message); } finally { if (alive.current) setBusy(false); }
  };
  return (
    <Modal title={`Summary of ${room.name}`} onClose={onClose} width={520}
      footer={<><span className="im-faint">KILO AI runs on NEXUS-GRID's own server — nothing leaves the company.</span><span className="sp" />
        {res && <button className="btn" onClick={() => navigator.clipboard?.writeText(res.text).then(() => toast("Copied"))}><Icon name="copy" size={14} /> Copy</button>}
        <button className="btn" onClick={onClose}>Close</button></>}>
      <div className="im-chips">{[[24, "Last 24 hours"], [72, "3 days"], [168, "7 days"]].map(([h, l]) =>
        <button key={h} className={hours === h && (busy || res) ? "on" : ""} disabled={busy} onClick={() => go(h as number)}>{l}</button>)}</div>
      {busy && !res && <div className="im-ai-wait"><span className="im-spin" /> KILO AI is reading the chat… this can take a few minutes — keep this window open.</div>}
      {res && <div className="im-ai-out">{res.count != null && <small className="im-faint">{res.count} messages read</small>}<Rich s={res.text} me="" /></div>}
      {!busy && !res && <p className="im-faint">Pick a period to get the key points, decisions and who has to do what.</p>}
    </Modal>
  );
}

// ------------------------------------------------------------------ stats tab
type Stats = { messages: number; files: number; top: [string, number][]; days: [string, number][] };
export function StatsTab({ room }: { room: Room }) {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => { api.get<Stats>(`/api/im/rooms/${encodeURIComponent(room.id)}/stats`).then(setS).catch(() => setS({ messages: 0, files: 0, top: [], days: [] })); }, [room.id]);
  if (!s) return <p className="im-faint">Counting…</p>;
  const maxT = Math.max(1, ...s.top.map(t => t[1])), maxD = Math.max(1, ...s.days.map(d => d[1]));
  return (
    <div className="im-stats">
      <div className="im-stat-k"><div><b>{s.messages}</b><small>messages</small></div><div><b>{s.files}</b><small>files</small></div><div><b>{s.top.length}</b><small>people posting</small></div></div>
      <p className="im-sec">Most active</p>
      {s.top.map(([n, c]) => <div key={n} className="im-hbar"><span>{n}</span><i style={{ width: `${(c / maxT) * 100}%` }} /><b>{c}</b></div>)}
      {!s.top.length && <p className="im-faint">No messages yet.</p>}
      {s.days.length > 0 && <><p className="im-sec">Messages per day</p>
        <div className="im-days">{s.days.map(([d, c]) => <i key={d} style={{ height: `${Math.max(6, (c / maxD) * 100)}%` }} title={`${d}: ${c}`} />)}</div>
        <div className="im-days-l"><small>{s.days[0][0].slice(5)}</small><small>{s.days[s.days.length - 1][0].slice(5)}</small></div></>}
      <p className="im-faint">Based on the latest 500 messages.</p>
    </div>
  );
}

// ------------------------------------------------------------------ translate
const LANGS = ["en", "fr", "ar", "es", "pt", "zh", "ru", "hi"];
const LNAME: Record<string, string> = { en: "English", fr: "French", ar: "Arabic", es: "Spanish", pt: "Portuguese", zh: "Chinese", ru: "Russian", hi: "Hindi" };
export async function translate(text: string): Promise<{ text: string; from: string }> {
  const nav = (navigator.language || "en").slice(0, 2);
  let target = LANGS.includes(nav) ? nav : "en";
  let r = await api.post<{ text: string; detected?: string }>("/api/translate", { q: text, source: "auto", target });
  if (r.detected === target) {
    target = target === "fr" ? "en" : target === "en" ? "fr" : "en";
    r = await api.post<{ text: string; detected?: string }>("/api/translate", { q: text, source: "auto", target });
  }
  return { text: r.text, from: LNAME[r.detected || ""] || r.detected || "another language" };
}

// ------------------------------------------------------------------ keyboard shortcuts
export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const rows: [string, string][] = [
    ["Enter", "Send"], ["Shift + Enter", "New line"], ["↑ (empty box)", "Edit your last message"], ["Esc", "Cancel reply / edit, close panels"],
    [`${mod} + B`, "Bold"], [`${mod} + I`, "Italic"], ["Alt + ↑ / ↓", "Previous / next chat"], ["Alt + Shift + ↓", "Next unread chat"],
    ["@name", "Mention someone (groups)"], [`${mod} + /`, "This list"], ["Hold Space (in a call, muted)", "Talk while held"],
  ];
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={420}>
      <div className="im-keys">{rows.map(([k, v]) => <div key={k}><kbd>{k}</kbd><span>{v}</span></div>)}</div>
      <p className="im-faint">Formatting: **bold**, _italic_, ~~strike~~, `code`, ```code block```, “&gt; ” quote, “- ” list.</p>
    </Modal>
  );
}

// ------------------------------------------------------------------ export
export function exportChat(room: Room) {
  const lines = room.events.filter(e => e.kind === "msg" || e.kind === "call" || e.kind === "notice").map(e => {
    const t = new Date(e.ts).toLocaleString();
    if (e.kind === "call") return `[${t}] ${e.name}: (${e.missed ? "missed call" : e.action === "ring" ? "started a call" : "call event"})`;
    if (e.kind === "notice") return `[${t}] — ${e.body}`;
    return `[${t}] ${e.name}: ${e.poll ? `[poll] ${e.poll.q} — ${e.poll.options.join(" / ")}` : e.url ? `[file] ${e.body}` : e.body}`;
  });
  const head = `${room.name}\nExported from NEXUS-GRID Chat on ${new Date().toLocaleString()} (${lines.length} messages loaded)\n\n`;
  const blob = new Blob([head + lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${room.name.replace(/[\\/:*?"<>|]/g, "-")} - ${new Date().toLocaleDateString("en-CA")}.txt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
