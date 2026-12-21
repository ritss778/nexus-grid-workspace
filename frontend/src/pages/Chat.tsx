// Chat & calls — NEXUS-GRID's own chat app (21 Dec 2026). Direct chats, groups, division rooms; New chat directory of everyone
// you may reach (with online status); reactions, emoji, replies, edits, forward, delete, voice notes, files / photos
// (attach, paste, drag & drop), mentions, "seen", message search, pinned and muted chats, drafts, chat info with shared
// files and members; voice / video calls, screen share and group meetings (meeting links); message → ticket / task.
// Works on phones (one pane at a time, tap a message for its actions), tablets and desktops.
// Live state: chat/ChatStore (in the shell). Calls: chat/CallLayer. Backend: /api/im (Synapse + LiveKit).
import { ClipboardEvent, DragEvent, KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BASE, api } from "../api";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { Modal, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { Ev, Media, Room, useChat } from "../chat/ChatStore";

type Person = { u: string; name: string; division: string; title: string };
type Member = { u: string; name: string; title: string };

const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const EMOJI = "😀 😁 😂 🤣 😊 😍 😘 😎 🤔 😅 😉 🙂 🙃 😇 🥳 😴 😢 😭 😡 😱 🤯 🥺 😬 🤝 👍 👎 👏 🙌 🙏 💪 👌 ✌️ 🤞 👋 👀 🔥 ✨ 🎉 🎂 💯 ✅ ❌ ⚠️ ❗ ❓ 💡 📌 📎 📞 📹 💻 🖨️ 📧 📅 ⏰ 🚚 🏭 💊 🧾 💰 ☕ 🍽️ 🌍 ❤️ 💙 💚 🧡 💜".split(" ");
const DIV: Record<string, string> = { all: "Every team" };   // team keys come from settings.json structure.divisions
const touch = typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;

const hhmm = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dayLabel = (ts: number) => {
  const d = new Date(ts), t = new Date(), y = new Date(Date.now() - 864e5);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
};
const when = (ts?: number) => !ts ? "" : new Date(ts).toDateString() === new Date().toDateString() ? hhmm(ts) : new Date(ts).toLocaleDateString([], { day: "numeric", month: "short" });
const size = (n?: number) => !n ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const ago = (ms?: number) => { if (ms == null) return ""; const m = Math.round(ms / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const preview = (e?: Ev, me?: string) => {
  if (!e) return "";
  const who = e.sender === me ? "You: " : "";
  if (e.kind === "call") return e.missed ? "Missed call" : e.action === "ring" ? `${e.media === "video" ? "Video" : "Voice"} call` : "Call ended";
  if (e.msgtype === "m.image") return who + "📷 Photo";
  if (e.msgtype === "m.audio") return who + "🎤 Voice message";
  if (e.msgtype === "m.video") return who + "🎬 Video";
  if (e.msgtype && e.msgtype !== "m.text" && e.msgtype !== "m.notice" && e.msgtype !== "deleted") return who + "📎 " + (e.body || "File");
  return who + (e.body || "");
};
const draftKey = (id: string) => "nexus-im-draft:" + id;
const LINK = /(https?:\/\/[^\s<]+|@[A-Za-zÀ-ÿ]+(?: [A-Z][A-Za-zÀ-ÿ]+)?)/g;
function Text({ s, me }: { s: string; me: string }) {
  const parts = s.split(LINK);
  return <>{parts.map((x, i) => i % 2 === 0 ? x : x.startsWith("@") ? <mark key={i} className={"im-mention" + (me && x.toLowerCase().includes(me.split(" ")[0].toLowerCase()) ? " me" : "")}>{x}</mark>
    : <a key={i} href={x} target="_blank" rel="noopener noreferrer">{x}</a>)}</>;
}

// ============================================================================================ page
export default function Chat() {
  const chat = useChat();
  const { toast, me } = useApp();
  const [q, setQ] = useState(""), [people, setPeople] = useState<Person[]>([]);
  const [filter, setFilter] = useState<"all" | "unread" | "people" | "groups">("all");
  const [newChat, setNewChat] = useState(false), [newGroup, setNewGroup] = useState(false), [info, setInfo] = useState(false);
  const [hits, setHits] = useState<(Ev & { room: string })[] | null>(null);
  const [jump, setJump] = useState("");
  const started = useRef(false);

  useEffect(() => { api.get<{ people: Person[] }>("/api/im/people").then(r => setPeople(r.people)).catch(() => undefined); }, []);
  const current = chat?.current || "";
  const setCurrent = chat?.setCurrent;

  const openWith = useCallback(async (u: string, call?: Media) => {
    if (!chat) return;
    try {
      const r = await api.post<{ room: string }>("/api/im/dm", { with: u });
      chat.setCurrent(r.room); setQ(""); setNewChat(false); setHits(null);
      if (call) setTimeout(() => chat.startCall(r.room, call).catch(e => toast((e as Error).message)), 700);
    } catch (e) { toast((e as Error).message); }
  }, [chat, toast]);
  const joinCall = useCallback(async (room: string) => {
    if (!chat || chat.active) return;
    try {
      const j = await api.post<{ url: string; token: string; call_id: string }>(`/api/im/rooms/${encodeURIComponent(room)}/call`, { action: "join", media: "voice" });
      const r = chat.rooms[room];
      chat.setActive({ room, call_id: j.call_id, media: "voice", url: j.url, token: j.token, outgoing: false, title: r?.name || "Meeting", dm: r?.dm, started: Date.now() });
    } catch (e) { toast((e as Error).message); }
  }, [chat, toast]);

  useEffect(() => {                                    // /chat?with=user[&call=voice|video]  /chat?room=id[&join=1]
    if (!chat?.ready || started.current) return;
    started.current = true;
    const sp = new URLSearchParams(location.search), w = sp.get("with"), call = sp.get("call") as Media | null, room = sp.get("room");
    if (w) openWith(w, call === "voice" || call === "video" ? call : undefined);
    else if (room && chat.rooms[room]) { chat.setCurrent(room); if (sp.get("join")) setTimeout(() => joinCall(room), 500); }
    else if (room) toast("That chat is not open to you.");
    if (w || room) history.replaceState(null, "", "/chat");
  }, [chat?.ready]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setCurrent?.(""), [setCurrent]);
  useEffect(() => { setInfo(false); }, [current]);

  const list = useMemo(() => {
    if (!chat) return [];
    const ql = q.trim().toLowerCase();
    return Object.values(chat.rooms)
      .filter(r => !r.encrypted)
      .filter(r => filter === "all" || (filter === "people" ? !!r.dm : filter === "groups" ? !r.dm : r.unread > 0 && !r.muted))
      .filter(r => !ql || r.name.toLowerCase().includes(ql))
      .sort((a, b) => Number(!!b.fav) - Number(!!a.fav) || (b.last?.ts || 0) - (a.last?.ts || 0));
  }, [chat, q, filter]);
  const dmWith = useMemo(() => new Set(Object.values(chat?.rooms || {}).filter(r => r.dm && !r.encrypted).map(r => r.dm!)), [chat?.rooms]);
  const peopleHits = useMemo(() => {
    const ql = q.trim().toLowerCase();
    if (ql.length < 2) return [];
    return people.filter(p => !dmWith.has(p.u) && (p.name.toLowerCase().includes(ql) || p.u.includes(ql) || p.title.toLowerCase().includes(ql))).slice(0, 8);
  }, [q, people, dmWith]);
  const searchMsgs = async () => {
    try { const r = await api.post<{ results: (Ev & { room: string })[] }>("/api/im/search", { q: q.trim() }); setHits(r.results); }
    catch (e) { toast((e as Error).message); }
  };

  if (!chat) return null;
  if (chat.error && !Object.keys(chat.rooms).length) return <div className="im-empty"><Icon name="message" size={40} /><p>{chat.error}</p></div>;
  const room = current ? chat.rooms[current] : undefined;
  const askNotify = () => { try { Notification.requestPermission().then(p => toast(p === "granted" ? "You'll get a pop-up for new messages and calls." : "Pop-ups stay off.")); } catch { /* */ } };
  const notifOff = typeof Notification !== "undefined" && Notification.permission === "default";

  return (
    <div className={"im" + (room ? " has-room" : "") + (info && room ? " has-info" : "")}>
      <aside className="im-side">
        <div className="im-side-h">
          <h1>Chat</h1>
          <span className="sp" />
          {notifOff && <button className="ib" onClick={askNotify} title="Pop-ups for new messages and calls"><Icon name="bell" size={17} /></button>}
          <button className="ib" onClick={() => setNewGroup(true)} title="New group"><Icon name="users" size={17} /></button>
          <button className="im-new" onClick={() => setNewChat(true)} title="New chat — everyone you can reach"><Icon name="plus" size={16} /><span>New chat</span></button>
        </div>
        <label className="im-search"><Icon name="search" size={15} />
          <input value={q} onChange={e => { setQ(e.target.value); setHits(null); }} onKeyDown={e => { if (e.key === "Enter" && q.trim().length > 1) searchMsgs(); }} placeholder="Search chats, people or messages" />
          {q && <button className="ib xs" onClick={() => { setQ(""); setHits(null); }} title="Clear"><Icon name="x" size={13} /></button>}
        </label>
        <div className="im-filters">
          {(["all", "unread", "people", "groups"] as const).map(f => <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}
        </div>
        <div className="im-list">
          {!chat.ready && <p className="im-faint">Connecting…</p>}
          {hits && <>
            <p className="im-sec">Messages matching “{q}” <button className="linklike" onClick={() => setHits(null)}>close</button></p>
            {hits.length === 0 && <p className="im-faint">No messages found.</p>}
            {hits.map(h => (
              <button key={h.id} className="im-item" onClick={() => { chat.setCurrent(h.room); setJump(h.id); setHits(null); setQ(""); }}>
                <Avatar name={h.name} username={h.sender} photo="c" size={34} round />
                <span className="im-item-t"><span className="im-item-n"><b>{chat.rooms[h.room]?.name || h.name}</b><time>{when(h.ts)}</time></span><span className="im-item-p">{h.name}: {h.body}</span></span>
              </button>))}
          </>}
          {!hits && list.map(r => (
            <button key={r.id} className={"im-item" + (r.id === current ? " on" : "") + (r.unread && !r.muted ? " unread" : "")} onClick={() => chat.setCurrent(r.id)}>
              <RoomAvatar r={r} size={42} online={!!(r.dm && chat.presence[r.dm]?.on)} />
              <span className="im-item-t">
                <span className="im-item-n"><b>{r.name}</b>{r.fav && <Icon name="pin" size={12} />}{r.muted && <Icon name="bell-off" size={12} />}<time>{when(r.last?.ts)}</time></span>
                <span className="im-item-p">{r.typing?.length ? <i className="im-typing-t">typing…</i> : preview(r.last, chat.me)}{r.unread > 0 && <em className={r.muted ? "muted" : ""}>{r.unread > 99 ? "99+" : r.unread}</em>}</span>
              </span>
            </button>
          ))}
          {!hits && peopleHits.length > 0 && <p className="im-sec">Start a chat</p>}
          {!hits && peopleHits.map(p => (
            <button key={p.u} className="im-item" onClick={() => openWith(p.u)}>
              <Avatar name={p.name} username={p.u} photo="c" size={42} round dot={chat.presence[p.u]?.on} />
              <span className="im-item-t"><span className="im-item-n"><b>{p.name}</b></span><span className="im-item-p">{p.title || p.u}</span></span>
            </button>
          ))}
          {!hits && q.trim().length > 1 && <button className="im-item im-searchall" onClick={searchMsgs}><Icon name="search" size={16} /> Search messages for “{q.trim()}”</button>}
          {chat.ready && !hits && !list.length && !peopleHits.length && !q && <div className="im-faint">No chats yet. <button className="linklike" onClick={() => setNewChat(true)}>Start one</button></div>}
        </div>
      </aside>
      {room ? <Conversation key={room.id} room={room} people={people} myName={me?.user?.name || ""} jump={jump} onJumped={() => setJump("")}
        onInfo={() => setInfo(v => !v)} onJoin={() => joinCall(room.id)} /> :
        <div className="im-empty">
          <Icon name="message" size={44} />
          <h2>NEXUS-GRID Chat</h2>
          <p>Message, call or video-call anyone you work with. Share your screen, hold group meetings and send files and voice notes.</p>
          <button className="btn primary" onClick={() => setNewChat(true)}><Icon name="plus" size={15} /> New chat</button>
        </div>}
      {info && room && <InfoPanel room={room} people={people} onClose={() => setInfo(false)} />}
      {newChat && <NewChat people={people} onClose={() => setNewChat(false)} onPick={openWith} onGroup={() => { setNewChat(false); setNewGroup(true); }} />}
      {newGroup && <NewGroup people={people} onClose={() => setNewGroup(false)} onMade={id => { setNewGroup(false); chat.setCurrent(id); }} />}
    </div>
  );
}

function RoomAvatar({ r, size, online }: { r: Room; size: number; online?: boolean }) {
  if (r.dm) return <Avatar name={r.name} username={r.dm} photo="c" size={size} round dot={online} />;
  return <span className="im-gav" style={{ width: size, height: size, fontSize: size * 0.4 }}>{r.name.replace(/[^A-Za-zÀ-ÿ0-9]/g, "").slice(0, 1).toUpperCase() || "#"}</span>;
}

// ============================================================================================ conversation
function Conversation({ room, people, myName, jump, onJumped, onInfo, onJoin }: { room: Room; people: Person[]; myName: string; jump: string; onJumped: () => void; onInfo: () => void; onJoin: () => void }) {
  const chat = useChat()!;
  const { toast } = useApp();
  const id = room.id, enc = encodeURIComponent(id);
  const [text, setText] = useState(() => { try { return localStorage.getItem(draftKey(id)) || ""; } catch { return ""; } });
  const [reply, setReply] = useState<Ev | null>(null), [edit, setEdit] = useState<Ev | null>(null);
  const [busy, setBusy] = useState(false), [inCall, setInCall] = useState<{ u: string; name: string }[]>([]), [loading, setLoading] = useState(!room.loaded);
  const [sel, setSel] = useState(""), [emoji, setEmoji] = useState<"" | "composer" | string>(""), [fwd, setFwd] = useState<Ev | null>(null);
  const [drag, setDrag] = useState(false), [atBottom, setAtBottom] = useState(true), [view, setView] = useState<string | null>(null);
  const [rec, setRec] = useState<{ start: number; mr: MediaRecorder } | null>(null), [recT, setRecT] = useState(0);
  const [members, setMembers] = useState<Member[] | null>(null), [mention, setMention] = useState<{ q: string; at: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), ta = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null);
  const stick = useRef(true), typingAt = useRef(0);
  const firstUnread = useRef<string | null>(null);
  const partner = room.dm ? people.find(p => p.u === room.dm) : undefined;
  const pres = room.dm ? chat.presence[room.dm] : undefined;

  if (firstUnread.current === null) {                  // "New messages" line: where you stopped reading
    const n = room.unread || 0;
    const msgs = room.events.filter(e => e.kind === "msg" && e.sender !== chat.me);
    firstUnread.current = n > 0 && msgs.length >= n ? msgs[msgs.length - n].id : "";
  }

  useEffect(() => { chat.openRoom(id).catch(e => toast((e as Error).message)).finally(() => setLoading(false)); }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!document.hidden && atBottom) chat.markRead(id); }, [id, room.events.length, room.unread, atBottom]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = () => { if (!document.hidden) chat.markRead(id); };
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    const look = () => api.get<{ in_call: { u: string; name: string }[] }>(`/api/im/rooms/${enc}/call`).then(r => live && setInCall(r.in_call)).catch(() => undefined);
    look();
    const t = setInterval(look, 12000);
    const off = chat.onCallEvent(rid => { if (rid === id) setTimeout(look, 1500); });
    return () => { live = false; clearInterval(t); off(); };
  }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { if (text) localStorage.setItem(draftKey(id), text); else localStorage.removeItem(draftKey(id)); } catch { /* */ } }, [text, id]);
  useLayoutEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [room.events.length, room.reacts.length, loading]);
  useEffect(() => { if (!touch) ta.current?.focus(); }, [id]);
  useEffect(() => {                                    // jump to a message found by search
    if (!jump || loading) return;
    const el = box.current?.querySelector(`[data-id="${CSS.escape(jump)}"]`) as HTMLElement | null;
    if (el) { stick.current = false; el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2000); }
    else toast("That message is further back — scroll up to load older messages.");
    onJumped();
  }, [jump, loading]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setRecT(Math.floor((Date.now() - rec.start) / 1000)), 250);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => {
    if (room.dm || members) return;
    api.get<{ members: Member[] }>(`/api/im/rooms/${enc}/members`).then(r => setMembers(r.members)).catch(() => setMembers([]));
  }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stick.current = bottom; setAtBottom(bottom);
    if (el.scrollTop < 60 && room.prev) {
      const h = el.scrollHeight;
      chat.older(id).then(() => requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight - h; })).catch(() => undefined);
    }
  };
  const toBottom = () => { const el = box.current; if (el) { el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); stick.current = true; } };

  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      await api.post(`/api/im/rooms/${enc}/send`, { body, reply_to: reply?.id || "", edit: edit?.id || "" });
      setText(""); setReply(null); setEdit(null); setMention(null); stick.current = true;
      api.post(`/api/im/rooms/${enc}/typing`, { on: false }).catch(() => undefined); typingAt.current = 0;
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); if (!touch) ta.current?.focus(); }
  };
  const mentionList = useMemo(() => {
    if (!mention) return [];
    const src: { u: string; name: string }[] = members || [];
    return src.filter(m => m.u !== chat.me && m.name.toLowerCase().includes(mention.q.toLowerCase())).slice(0, 6);
  }, [mention, members, chat.me]);
  const pickMention = (m: { name: string }) => {
    if (!mention) return;
    const first = m.name.split(" ").slice(0, 2).join(" ");
    const nt = text.slice(0, mention.at) + "@" + first + " " + text.slice(mention.at + 1 + mention.q.length);
    setText(nt); setMention(null); ta.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && mentionList.length && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); pickMention(mentionList[0]); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !touch) { e.preventDefault(); send(); }
    if (e.key === "Escape") { setReply(null); setMention(null); setEmoji(""); if (edit) { setEdit(null); setText(""); } }
    if (e.key === "ArrowUp" && !text) {
      const mine = [...room.events].reverse().find(x => x.sender === chat.me && x.kind === "msg" && x.msgtype === "m.text");
      if (mine) { e.preventDefault(); setEdit(mine); setText(mine.body || ""); }
    }
  };
  const onType = (v: string, caret: number) => {
    setText(v);
    const m = /(^|\s)@([A-Za-zÀ-ÿ]{0,20})$/.exec(v.slice(0, caret));
    setMention(!room.dm && m ? { q: m[2], at: caret - m[2].length - 1 } : null);
    if (v && Date.now() - typingAt.current > 5000) { typingAt.current = Date.now(); api.post(`/api/im/rooms/${enc}/typing`, { on: true }).catch(() => undefined); }
  };
  const upload = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      if (f.size > 25 * 1048576) { toast(`${f.name}: files up to 25 MB.`); continue; }
      setBusy(true);
      try {
        const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = rej; r.readAsDataURL(f); });
        await api.post(`/api/im/rooms/${enc}/file`, { name: f.name || `photo-${Date.now()}.png`, mime: f.type || "application/octet-stream", data });
        stick.current = true;
      } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
    }
  };
  const onPaste = (e: ClipboardEvent) => { const fs = Array.from(e.clipboardData.files || []); if (fs.length) { e.preventDefault(); upload(fs); } };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files?.length) upload(e.dataTransfer.files); };

  const startRec = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find(t => (window.MediaRecorder as typeof MediaRecorder)?.isTypeSupported?.(t)) || "";
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        if ((mr as unknown as { cancelled?: boolean }).cancelled || !chunks.length) return;
        const mime = (mr.mimeType || "audio/webm").split(";")[0];
        const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
        upload([new File(chunks, `Voice message ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.${ext}`, { type: mime })]);
      };
      mr.start(); setRec({ start: Date.now(), mr }); setRecT(0);
    } catch { toast("Microphone blocked — allow it in the browser (padlock in the address bar)."); }
  };
  const stopRec = (cancel?: boolean) => { if (!rec) return; if (cancel) (rec.mr as unknown as { cancelled?: boolean }).cancelled = true; rec.mr.stop(); setRec(null); };

  const react = async (e: Ev, key: string) => {
    setEmoji(""); setSel("");
    const mine = room.reacts.find(r => r.of === e.id && r.key === key && r.sender === chat.me);
    try {
      if (mine) await api.del(`/api/im/rooms/${enc}/event/${encodeURIComponent(mine.id)}`);
      else await api.post(`/api/im/rooms/${enc}/react`, { event_id: e.id, key });
    } catch (x) { toast((x as Error).message); }
  };
  const act = async (e: Ev, kind: "ticket" | "task") => {
    setSel("");
    try { const r = await api.post<{ message: string }>("/api/im/action", { room: id, text: e.body || "", kind }); toast(r.message.replace(/ Follow it.*$/, "")); }
    catch (x) { toast((x as Error).message); }
  };
  const del = async (e: Ev) => {
    setSel("");
    if (!(await uiConfirm({ title: "Delete message", text: "Delete this message for everyone?", danger: true, confirmLabel: "Delete" }))) return;
    api.del(`/api/im/rooms/${enc}/event/${encodeURIComponent(e.id)}`).catch(x => toast((x as Error).message));
  };
  const call = (m: Media) => chat.startCall(id, m).catch(e => toast((e as Error).message));

  const byId = useMemo(() => new Map(room.events.map(e => [e.id, e])), [room.events]);
  const reactsBy = useMemo(() => {
    const m = new Map<string, Map<string, Ev[]>>();
    for (const r of room.reacts) { if (!r.of || !r.key) continue; const k = m.get(r.of) || new Map(); k.set(r.key, [...(k.get(r.key) || []), r]); m.set(r.of, k); }
    return m;
  }, [room.reacts]);
  const seenId = useMemo(() => {                       // last of my messages the other person has read (direct chats)
    if (!room.dm || !room.reads?.[room.dm]) return "";
    const idx = room.events.findIndex(e => e.id === room.reads![room.dm!]);
    if (idx < 0) return "";
    const mine = room.events.slice(0, idx + 1).filter(e => e.kind === "msg" && e.sender === chat.me);
    const lastMine = [...room.events].reverse().find(e => e.kind === "msg" && e.sender === chat.me);
    return mine.length && lastMine && mine[mine.length - 1].id === lastMine.id ? lastMine.id : "";
  }, [room.events, room.reads, room.dm, chat.me]);
  const inThisCall = chat.active?.room === id;
  const unreadBelow = atBottom ? 0 : room.unread;
  let lastDay = "", lastSender = "", lastTs = 0;

  return (
    <section className="im-conv" onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }} onDragLeave={e => { if (e.currentTarget === e.target) setDrag(false); }} onDrop={onDrop}>
      <header className="im-conv-h">
        <button className="ib im-back" onClick={() => chat.setCurrent("")} title="Back to chats"><Icon name="arrow-left" size={18} /></button>
        <button className="im-conv-who" onClick={onInfo} title="Chat info">
          <RoomAvatar r={room} size={38} online={!!pres?.on} />
          <span className="im-conv-t">
            <b>{room.name}</b>
            <span>{room.typing?.length ? <i className="im-typing-t">{room.typing.join(", ")} typing…</i> : room.dm ? (pres?.on ? <span className="im-on">● Online</span> : pres?.ago != null ? `Last seen ${ago(pres.ago + (Date.now() - pres.at))}` : partner?.title || "Direct chat") : `${room.members || ""} members${room.topic ? ` · ${room.topic}` : ""}`}</span>
          </span>
        </button>
        <span className="sp" />
        {inCall.length > 0 && !inThisCall && <button className="btn im-join" onClick={onJoin}><Icon name="phone" size={15} /> Join<span className="im-hide-s"> call</span> ({inCall.length})</button>}
        <button className="ib" onClick={() => call("voice")} disabled={!!chat.active} title={room.dm ? "Voice call" : "Start a voice meeting"}><Icon name="phone" size={18} /></button>
        <button className="ib" onClick={() => call("video")} disabled={!!chat.active} title={room.dm ? "Video call" : "Start a video meeting"}><Icon name="video" size={18} /></button>
        <button className="ib im-hide-s" onClick={() => call("screen")} disabled={!!chat.active} title="Share your screen"><Icon name="monitor" size={18} /></button>
        <button className="ib" onClick={onInfo} title="Chat info, files, members"><Icon name="info" size={18} /></button>
      </header>
      <div className="im-tl" ref={box} onScroll={onScroll} onClick={() => { if (touch) setSel(""); }}>
        {room.prev && <button className="im-older" onClick={() => chat.older(id)}>Load earlier messages</button>}
        {loading && <p className="im-faint">Loading…</p>}
        {room.events.map(e => {
          const d = dayLabel(e.ts), out = [];
          if (d !== lastDay) { out.push(<div key={"d" + e.id} className="im-day"><span>{d}</span></div>); lastDay = d; lastSender = ""; }
          if (e.id === firstUnread.current) out.push(<div key={"u" + e.id} className="im-newline"><span>New messages</span></div>);
          if (e.kind === "notice") { lastSender = ""; out.push(<div key={e.id} className="im-notice">{e.body} · {hhmm(e.ts)}</div>); return out; }
          if (e.kind === "call") {
            lastSender = "";
            const txt = e.action === "ring" ? `${e.name} started a ${e.media === "video" ? "video" : e.media === "screen" ? "screen-share" : "voice"} call`
              : e.action === "decline" ? `${e.name} declined the call` : e.missed ? `Missed call from ${e.name}` : `${e.name} left the call`;
            out.push(<div key={e.id} className={"im-call-ev" + (e.missed ? " missed" : "")}><Icon name={e.missed ? "phone-off" : e.media === "video" ? "video" : "phone"} size={14} /> {txt} · {hhmm(e.ts)}
              {e.missed && e.sender !== chat.me && room.dm && <button className="linklike" onClick={() => call("voice")}>Call back</button>}</div>);
            return out;
          }
          const mine = e.sender === chat.me, cont = lastSender === e.sender && e.ts - lastTs < 5 * 60000;
          lastSender = e.sender; lastTs = e.ts;
          const rep = e.reply_to ? byId.get(e.reply_to) : undefined;
          const rx = reactsBy.get(e.id);
          const deleted = e.msgtype === "deleted";
          out.push(
            <div key={e.id} data-id={e.id} className={"im-msg" + (mine ? " mine" : "") + (cont ? " cont" : "") + (sel === e.id ? " sel" : "")}
              onClick={ev => { if (touch && !deleted) { ev.stopPropagation(); setSel(s => s === e.id ? "" : e.id); } }}
              onContextMenu={ev => { if (!deleted) { ev.preventDefault(); setSel(e.id); } }}>
              {!mine && <span className="im-msg-av">{!cont && <Avatar name={e.name} username={e.sender} photo="c" size={32} round />}</span>}
              <div className="im-bub-w">
                {!mine && !cont && !room.dm && <span className="im-msg-n">{e.name}</span>}
                <div className={"im-bub" + (deleted ? " deleted" : "") + (e.msgtype === "m.image" ? " pic" : "") + (/^\p{Extended_Pictographic}{1,3}$/u.test((e.body || "").trim()) && e.msgtype === "m.text" ? " big-emoji" : "")}>
                  {e.fwd && <div className="im-fwd"><Icon name="forward" size={12} /> Forwarded from {e.fwd}</div>}
                  {rep && <button className="im-quote" onClick={ev => { ev.stopPropagation(); const el = box.current?.querySelector(`[data-id="${CSS.escape(rep.id)}"]`) as HTMLElement | null; if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); } }}><b>{rep.name}</b>{preview(rep).slice(0, 140)}</button>}
                  {e.msgtype === "m.image" && e.url ? <img src={BASE + e.url} alt={e.body} loading="lazy" onClick={ev => { ev.stopPropagation(); setView(BASE + e.url); }} style={e.w && e.h ? { aspectRatio: `${e.w}/${e.h}` } : undefined} />
                    : e.msgtype === "m.video" && e.url ? <video src={BASE + e.url} controls preload="metadata" playsInline />
                    : e.msgtype === "m.audio" && e.url ? <span className="im-voice"><Icon name="mic" size={16} /><audio src={BASE + e.url} controls preload="metadata" /></span>
                    : e.url ? <a className="im-file" href={BASE + e.url} download={e.body} onClick={ev => ev.stopPropagation()}><Icon name="file" size={22} /><span><b>{e.body}</b><small>{size(e.size)}</small></span><Icon name="download" size={16} /></a>
                    : <span className="im-text"><Text s={e.body || ""} me={myName} /></span>}
                  <span className="im-meta">{e.edited && "edited · "}{hhmm(e.ts)}{mine && e.id === seenId && <> · <Icon name="check-check" size={12} /> Seen</>}</span>
                </div>
                {rx && rx.size > 0 && <div className="im-rx">{[...rx.entries()].map(([k, l]) => (
                  <button key={k} className={l.some(r => r.sender === chat.me) ? "mine" : ""} title={l.map(r => r.name).join(", ")} onClick={ev => { ev.stopPropagation(); react(e, k); }}>{k} {l.length > 1 && l.length}</button>))}
                </div>}
              </div>
              {!deleted && <div className="im-acts" onClick={ev => ev.stopPropagation()}>
                {QUICK.slice(0, 3).map(k => <button key={k} className="im-q" onClick={() => react(e, k)} title={`React ${k}`}>{k}</button>)}
                <button onClick={() => setEmoji(emoji === e.id ? "" : e.id)} title="More reactions"><Icon name="smile" size={14} /></button>
                <button onClick={() => { setReply(e); setEdit(null); setSel(""); ta.current?.focus(); }} title="Reply"><Icon name="corner-up-left" size={14} /></button>
                <button onClick={() => { setFwd(e); setSel(""); }} title="Forward"><Icon name="forward" size={14} /></button>
                {e.msgtype === "m.text" && <button onClick={() => { navigator.clipboard?.writeText(e.body || "").then(() => toast("Copied")); setSel(""); }} title="Copy"><Icon name="copy" size={14} /></button>}
                {e.msgtype === "m.text" && <button onClick={() => act(e, "ticket")} title="Make a ticket from this"><Icon name="ticket" size={14} /></button>}
                {e.msgtype === "m.text" && <button onClick={() => act(e, "task")} title="Add to my tasks"><Icon name="check-square" size={14} /></button>}
                {mine && e.msgtype === "m.text" && <button onClick={() => { setEdit(e); setReply(null); setText(e.body || ""); setSel(""); ta.current?.focus(); }} title="Edit"><Icon name="pencil" size={14} /></button>}
                {mine && <button onClick={() => del(e)} title="Delete"><Icon name="trash" size={14} /></button>}
                {emoji === e.id && <EmojiGrid onPick={k => react(e, k)} onClose={() => setEmoji("")} />}
              </div>}
            </div>);
          return out;
        })}
      </div>
      {!atBottom && <button className="im-tobottom" onClick={toBottom} title="Latest messages"><Icon name="chevron-down" size={18} />{unreadBelow > 0 && <em>{unreadBelow}</em>}</button>}
      {drag && <div className="im-drop"><Icon name="upload" size={34} /><b>Drop to send</b></div>}
      {(reply || edit) && <div className="im-ctx"><Icon name={edit ? "pencil" : "corner-up-left"} size={14} /><span><b>{edit ? "Editing" : `Reply to ${reply!.name}`}</b> {preview(edit || reply!).slice(0, 120)}</span>
        <button className="ib" onClick={() => { setReply(null); if (edit) { setEdit(null); setText(""); } }} title="Cancel"><Icon name="x" size={14} /></button></div>}
      {mention && mentionList.length > 0 && <div className="im-mentions">{mentionList.map(m => <button key={m.u} onClick={() => pickMention(m)}><Avatar name={m.name} username={m.u} photo="c" size={24} round /> {m.name}</button>)}</div>}
      <footer className="im-comp">
        <input ref={file} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = ""; }} />
        {rec ? <>
          <button className="ib" onClick={() => stopRec(true)} title="Cancel recording"><Icon name="trash" size={18} /></button>
          <div className="im-rec"><i />Recording {Math.floor(recT / 60)}:{String(recT % 60).padStart(2, "0")}</div>
          <button className="im-send" onClick={() => stopRec()} title="Send voice message"><Icon name="send" size={17} /></button>
        </> : <>
          <button className="ib" onClick={() => file.current?.click()} title="Send a file or photo (up to 25 MB)" disabled={busy}><Icon name="clip" size={18} /></button>
          <div className="im-ta-w">
            <textarea ref={ta} rows={1} value={text} onChange={e => onType(e.target.value, e.target.selectionStart)} onKeyDown={onKey} onPaste={onPaste}
              placeholder={`Message ${room.name}`} enterKeyHint={touch ? "enter" : "send"} style={{ height: Math.min(160, 22 + 20 * Math.min(6, text.split("\n").length)) }} />
            <button className="ib im-emo" onClick={() => setEmoji(emoji === "composer" ? "" : "composer")} title="Emoji"><Icon name="smile" size={18} /></button>
            {emoji === "composer" && <EmojiGrid onPick={k => { setText(t => t + k); ta.current?.focus(); }} onClose={() => setEmoji("")} up />}
          </div>
          {text.trim() ? <button className="im-send" onClick={send} disabled={busy} title="Send (Enter)"><Icon name="send" size={17} /></button>
            : <button className="im-send mic" onClick={startRec} disabled={busy} title="Record a voice message"><Icon name="mic" size={18} /></button>}
        </>}
      </footer>
      {view && <div className="im-viewer" onClick={() => setView(null)}><img src={view} alt="" /><a className="btn" href={view} download onClick={e => e.stopPropagation()}><Icon name="download" size={15} /> Download</a></div>}
      {fwd && <Forward ev={fwd} from={id} onClose={() => setFwd(null)} />}
    </section>
  );
}

function EmojiGrid({ onPick, onClose, up }: { onPick: (k: string) => void; onClose: () => void; up?: boolean }) {
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const c = () => onClose();
    window.addEventListener("keydown", k);
    const t = setTimeout(() => window.addEventListener("click", c), 0);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("click", c); clearTimeout(t); };
  }, [onClose]);
  return <div className={"im-emoji" + (up ? " up" : "")} onClick={e => e.stopPropagation()}>{EMOJI.map(k => <button key={k} onClick={() => onPick(k)}>{k}</button>)}</div>;
}

// ============================================================================================ dialogs & panels
function NewChat({ people, onClose, onPick, onGroup }: { people: Person[]; onClose: () => void; onPick: (u: string, call?: Media) => void; onGroup: () => void }) {
  const chat = useChat()!;
  const [q, setQ] = useState(""), [div, setDiv] = useState("");
  const ql = q.trim().toLowerCase();
  const shown = people.filter(p => (!div || (div === "online" ? chat.presence[p.u]?.on : p.division === div)) && (!ql || p.name.toLowerCase().includes(ql) || p.title.toLowerCase().includes(ql) || p.u.includes(ql)));
  const groups = useMemo(() => {
    const m = new Map<string, Person[]>();
    for (const p of shown) { const k = p.name[0]?.toUpperCase() || "#"; m.set(k, [...(m.get(k) || []), p]); }
    return [...m.entries()];
  }, [shown]);
  const divs = [...new Set(people.map(p => p.division))];
  const online = people.filter(p => chat.presence[p.u]?.on).length;
  return (
    <Modal title="New chat" onClose={onClose} width={560}>
      <label className="im-search"><Icon name="search" size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, job title or login" autoFocus={!touch} /></label>
      <div className="im-filters wrap">
        <button className={!div ? "on" : ""} onClick={() => setDiv("")}>Everyone ({people.length})</button>
        <button className={div === "online" ? "on" : ""} onClick={() => setDiv("online")}>● Online ({online})</button>
        {divs.length > 1 && divs.map(d => <button key={d} className={div === d ? "on" : ""} onClick={() => setDiv(d)}>{DIV[d] || d}</button>)}
      </div>
      <button className="im-item im-newgroup" onClick={onGroup}><span className="im-gav" style={{ width: 40, height: 40 }}><Icon name="users" size={18} /></span><span className="im-item-t"><b>New group</b><span className="im-item-p">Chat and meet with several people</span></span></button>
      <div className="im-dir">
        {groups.map(([k, l]) => <div key={k}>
          <p className="im-sec">{k}</p>
          {l.map(p => (
            <div key={p.u} className="im-dir-row">
              <button className="im-dir-who" onClick={() => onPick(p.u)}>
                <Avatar name={p.name} username={p.u} photo="c" size={40} round dot={chat.presence[p.u]?.on} />
                <span><b>{p.name}</b><small>{p.title || p.u}{chat.presence[p.u]?.on ? " · online" : ""}</small></span>
              </button>
              <button className="ib" onClick={() => onPick(p.u)} title={`Message ${p.name}`}><Icon name="message" size={17} /></button>
              <button className="ib" onClick={() => onPick(p.u, "voice")} title={`Call ${p.name}`}><Icon name="phone" size={17} /></button>
              <button className="ib" onClick={() => onPick(p.u, "video")} title={`Video call ${p.name}`}><Icon name="video" size={17} /></button>
            </div>))}
        </div>)}
        {!shown.length && <p className="im-faint">Nobody found.</p>}
      </div>
    </Modal>
  );
}

function NewGroup({ people, onClose, onMade }: { people: Person[]; onClose: () => void; onMade: (id: string) => void }) {
  const { toast } = useApp();
  const [name, setName] = useState(""), [q, setQ] = useState(""), [sel, setSel] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false);
  const hits = people.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase()) || p.title.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  const make = async () => {
    setBusy(true);
    try { const r = await api.post<{ room: string }>("/api/im/group", { name: name.trim(), members: [...sel] }); toast("Group created"); onMade(r.room); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="New group" onClose={onClose} width={520}
      footer={<><span className="im-faint">{sel.size} selected</span><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || name.trim().length < 2 || !sel.size} onClick={make}>Create group</button></>}>
      <label className="im-field">Group name<input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Steel — Sales team" maxLength={80} autoFocus={!touch} /></label>
      {sel.size > 0 && <div className="im-chips">{[...sel].map(u => <button key={u} onClick={() => setSel(s => { const n = new Set(s); n.delete(u); return n; })}>{people.find(p => p.u === u)?.name || u} <Icon name="x" size={11} /></button>)}</div>}
      <label className="im-search"><Icon name="search" size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find people" /></label>
      <div className="im-pick">
        {hits.map(p => (
          <label key={p.u} className={sel.has(p.u) ? "on" : ""}>
            <input type="checkbox" checked={sel.has(p.u)} onChange={() => setSel(s => { const n = new Set(s); if (n.has(p.u)) n.delete(p.u); else n.add(p.u); return n; })} />
            <Avatar name={p.name} username={p.u} photo="c" size={30} round /><span><b>{p.name}</b><small>{p.title}</small></span>
          </label>
        ))}
      </div>
    </Modal>
  );
}

function Forward({ ev, from, onClose }: { ev: Ev; from: string; onClose: () => void }) {
  const chat = useChat()!;
  const { toast } = useApp();
  const [q, setQ] = useState(""), [sel, setSel] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false);
  const rooms = Object.values(chat.rooms).filter(r => !r.encrypted && r.id !== from && (!q || r.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.last?.ts || 0) - (a.last?.ts || 0));
  const go = async () => {
    setBusy(true);
    try { await api.post(`/api/im/rooms/${encodeURIComponent(from)}/forward`, { event_id: ev.id, to: [...sel] }); toast(`Forwarded to ${sel.size} chat${sel.size > 1 ? "s" : ""}`); onClose(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Forward message" onClose={onClose} width={460}
      footer={<><span className="im-faint">{sel.size} selected (up to 10)</span><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !sel.size} onClick={go}>Forward</button></>}>
      <div className="im-quote static"><b>{ev.name}</b>{preview(ev).slice(0, 160)}</div>
      <label className="im-search"><Icon name="search" size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a chat" /></label>
      <div className="im-pick">
        {rooms.map(r => (
          <label key={r.id} className={sel.has(r.id) ? "on" : ""}>
            <input type="checkbox" checked={sel.has(r.id)} disabled={!sel.has(r.id) && sel.size >= 10} onChange={() => setSel(s => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} />
            <RoomAvatar r={r} size={30} /><span><b>{r.name}</b><small>{r.dm ? "Direct chat" : `${r.members || ""} members`}</small></span>
          </label>))}
      </div>
    </Modal>
  );
}

function InfoPanel({ room, people, onClose }: { room: Room; people: Person[]; onClose: () => void }) {
  const chat = useChat()!;
  const { toast } = useApp();
  const enc = encodeURIComponent(room.id);
  const [tab, setTab] = useState<"about" | "files" | "members">("about");
  const [members, setMembers] = useState<Member[]>([]), [files, setFiles] = useState<Ev[] | null>(null), [meta, setMeta] = useState<{ admin: boolean; fixed: boolean }>({ admin: false, fixed: false });
  const [name, setName] = useState(room.name), [topic, setTopic] = useState(room.topic || ""), [edit, setEdit] = useState(false), [add, setAdd] = useState("");
  const loadMembers = useCallback(() => api.get<{ members: Member[] }>(`/api/im/rooms/${enc}/members`).then(r => setMembers(r.members)).catch(() => undefined), [enc]);
  useEffect(() => { loadMembers(); api.get<{ admin: boolean; fixed: boolean }>(`/api/im/rooms/${enc}/info`).then(setMeta).catch(() => undefined); }, [enc, loadMembers]);
  useEffect(() => { if (tab === "files" && !files) api.get<{ files: Ev[] }>(`/api/im/rooms/${enc}/files`).then(r => setFiles(r.files)).catch(() => setFiles([])); }, [tab, files, enc]);
  const tag = (t: "fav" | "mute", on: boolean) => api.post(`/api/im/rooms/${enc}/tag`, { tag: t, on }).then(() => toast(t === "fav" ? (on ? "Pinned to the top" : "Unpinned") : (on ? "Muted — no pop-ups or counts" : "Unmuted"))).catch(e => toast((e as Error).message));
  const save = () => api.post(`/api/im/rooms/${enc}/settings`, { name, topic }).then(() => { setEdit(false); toast("Saved"); }).catch(e => toast((e as Error).message));
  const leave = async () => {
    if (!(await uiConfirm({ title: "Leave chat", text: `Leave “${room.name}”? You can be added again later.`, danger: true, confirmLabel: "Leave" }))) return;
    api.post(`/api/im/rooms/${enc}/leave`).then(() => chat.setCurrent("")).catch(e => toast((e as Error).message));
  };
  const remove = async (m: Member) => {
    if (!(await uiConfirm({ title: "Remove member", text: `Remove ${m.name} from “${room.name}”?`, danger: true, confirmLabel: "Remove" }))) return;
    api.post(`/api/im/rooms/${enc}/remove`, { user: m.u }).then(() => { toast("Removed"); loadMembers(); }).catch(e => toast((e as Error).message));
  };
  const invite = (u: string) => api.post(`/api/im/rooms/${enc}/invite`, { user: u }).then(() => { toast("Added"); setAdd(""); loadMembers(); }).catch(e => toast((e as Error).message));
  const link = `${location.origin}/chat?room=${encodeURIComponent(room.id)}&join=1`;
  const have = new Set(members.map(m => m.u));
  const addHits = add.length > 1 ? people.filter(p => !have.has(p.u) && p.name.toLowerCase().includes(add.toLowerCase())).slice(0, 6) : [];
  const partner = room.dm ? people.find(p => p.u === room.dm) : undefined;
  return (
    <aside className="im-info">
      <header><b>Chat info</b><span className="sp" /><button className="ib" onClick={onClose} title="Close"><Icon name="x" size={16} /></button></header>
      <div className="im-info-top">
        <RoomAvatar r={room} size={72} online={!!(room.dm && chat.presence[room.dm]?.on)} />
        {edit ? <div className="im-info-edit">
          <input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Group name" />
          <textarea value={topic} onChange={e => setTopic(e.target.value)} maxLength={300} placeholder="Description (optional)" rows={2} />
          <div><button className="btn" onClick={() => setEdit(false)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></div>
        </div> : <>
          <h3>{room.name}</h3>
          <p>{room.dm ? partner?.title || room.dm : room.topic || `${room.members || members.length} members`}</p>
          {!room.dm && meta.admin && <button className="linklike" onClick={() => setEdit(true)}>Rename / description</button>}
        </>}
      </div>
      <div className="im-info-acts">
        <button onClick={() => chat.startCall(room.id, "voice").catch(e => toast((e as Error).message))} disabled={!!chat.active}><Icon name="phone" size={18} /><span>Call</span></button>
        <button onClick={() => chat.startCall(room.id, "video").catch(e => toast((e as Error).message))} disabled={!!chat.active}><Icon name="video" size={18} /><span>Video</span></button>
        <button onClick={() => tag("fav", !room.fav)}><Icon name="pin" size={18} /><span>{room.fav ? "Unpin" : "Pin"}</span></button>
        <button onClick={() => tag("mute", !room.muted)}><Icon name={room.muted ? "bell" : "bell-off"} size={18} /><span>{room.muted ? "Unmute" : "Mute"}</span></button>
        {!room.dm && <button onClick={() => navigator.clipboard?.writeText(link).then(() => toast("Meeting link copied — anyone in this group can open it to join the call."))}><Icon name="link" size={18} /><span>Meeting link</span></button>}
      </div>
      <div className="im-tabs">
        {(["about", "files", ...(room.dm ? [] : ["members"])] as const).map(t => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t as typeof tab)}>{t === "about" ? "About" : t === "files" ? "Files & media" : `Members (${members.length})`}</button>)}
      </div>
      <div className="im-info-body">
        {tab === "about" && <div className="im-about">
          {room.dm && partner && <p><b>Division</b> {DIV[partner.division] || partner.division}</p>}
          <p><b>Messages</b> stored on NEXUS-GRID's own server. Use ⋯ on a message (or tap it on a phone) to react, reply, forward, or turn it into a ticket or task.</p>
          {!room.dm && !meta.fixed && <button className="btn danger" onClick={leave}><Icon name="logout" size={15} /> Leave chat</button>}
          {meta.fixed && <p className="im-faint">This company room follows the division list.</p>}
        </div>}
        {tab === "files" && <div className="im-files">
          {files === null && <p className="im-faint">Loading…</p>}
          {files && !files.length && <p className="im-faint">No files shared yet.</p>}
          {files && files.filter(f => f.msgtype === "m.image").length > 0 && <div className="im-media">{files.filter(f => f.msgtype === "m.image").map(f => <a key={f.id} href={BASE + f.url} target="_blank" rel="noopener"><img src={BASE + f.url} alt={f.body} loading="lazy" /></a>)}</div>}
          {files && files.filter(f => f.msgtype !== "m.image").map(f => <a key={f.id} className="im-file row" href={BASE + f.url} download={f.body}><Icon name={f.msgtype === "m.audio" ? "mic" : "file"} size={20} /><span><b>{f.body}</b><small>{f.name} · {when(f.ts)} · {size(f.size)}</small></span><Icon name="download" size={15} /></a>)}
        </div>}
        {tab === "members" && <div>
          {!meta.fixed && <label className="im-search"><Icon name="user-plus" size={15} /><input value={add} onChange={e => setAdd(e.target.value)} placeholder="Add someone" /></label>}
          {addHits.map(p => <button key={p.u} className="im-item" onClick={() => invite(p.u)}><Avatar name={p.name} username={p.u} photo="c" size={30} round /><span className="im-item-t"><b>{p.name}</b><span className="im-item-p">{p.title}</span></span><Icon name="plus" size={15} /></button>)}
          {members.map(m => <div key={m.u} className="im-mem">
            <Avatar name={m.name} username={m.u} photo="c" size={32} round dot={chat.presence[m.u]?.on} />
            <span><b>{m.name}{m.u === chat.me ? " (you)" : ""}</b><small>{m.title}</small></span>
            {m.u !== chat.me && <button className="ib" onClick={() => api.post<{ room: string }>("/api/im/dm", { with: m.u }).then(r => chat.setCurrent(r.room)).catch(e => toast((e as Error).message))} title="Message"><Icon name="message" size={15} /></button>}
            {meta.admin && !meta.fixed && m.u !== chat.me && <button className="ib" onClick={() => remove(m)} title="Remove from group"><Icon name="user-minus" size={15} /></button>}
          </div>)}
        </div>}
      </div>
    </aside>
  );
}
