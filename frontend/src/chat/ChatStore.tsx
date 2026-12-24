// NEXUS-GRID Chat — live state for the whole dashboard (21 Dec 2026). One long-poll to /api/im/sync keeps rooms, messages,
// unread counts and calls current on every page, so calls ring wherever you are in NEXUS-GRID. Backend: chatapp.py (Synapse + LiveKit).
import { pushOn } from "../lib/notifyDevice";
import { showDesktopNotification } from "../lib/notifyState";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";

export type Ev = {
  id: string; sender: string; name: string; ts: number; kind: "msg" | "call" | "notice" | "edit" | "react" | "redact"; key?: string; fwd?: string; poll?: Poll; thread?: string; md?: boolean;
  msgtype?: string; body?: string; url?: string; size?: number; mime?: string; w?: number; h?: number; reply_to?: string; of?: string; edited?: boolean;
  action?: string; call_id?: string; media?: string; missed?: boolean;
};
export type Room = {
  id: string; name: string; dm?: string; members?: number; unread: number; topic?: string; typing?: string[]; encrypted?: boolean;
  events: Ev[]; loaded: boolean; prev?: string | null; last?: Ev;
  reacts: Ev[]; reads?: Record<string, string>; fav?: boolean; muted?: boolean; archived?: boolean;
};
export type StatusState = "available" | "busy" | "dnd" | "away" | "meeting" | "travel";
export type Presence = Record<string, { on: boolean; ago?: number; at: number; state?: StatusState | ""; text?: string }>;
export type MyStatus = { state: StatusState; text: string };
export type Poll = { q: string; options: string[]; multi: boolean; anon: boolean };
export type Media = "voice" | "video" | "screen";
export type ActiveCall = { room: string; call_id: string; media: Media; url: string; token: string; outgoing: boolean; title: string; dm?: string; started: number };
export type Incoming = { room: string; call_id: string; media: Media; from: string; name: string; title: string; at: number };

type SyncRoom = Partial<Room> & { id: string; events: Ev[]; limited?: boolean; prev?: string | null };
type SyncOut = { next: string; initial: boolean; rooms: SyncRoom[]; left: string[]; me: string; presence?: Record<string, { on: boolean; ago?: number; state?: StatusState | ""; text?: string }> };

type Ctx = {
  ready: boolean; error: string; me: string; rooms: Record<string, Room>; unread: number; presence: Presence;
  openRoom: (id: string) => Promise<void>; older: (id: string) => Promise<void>; markRead: (id: string) => void;
  current: string; setCurrent: (id: string) => void;
  active: ActiveCall | null; incoming: Incoming | null;
  startCall: (room: string, media: Media) => Promise<void>; answer: (room: string, callId: string, media: Media, ask?: boolean) => Promise<void>; accept: () => Promise<void>; decline: () => Promise<void>;
  hangUp: (missed?: boolean) => Promise<void>; setActive: (a: ActiveCall | null) => void;
  onCallEvent: (cb: (room: string, e: Ev) => void) => () => void;
  myStatus: MyStatus; setMyStatus: (s: MyStatus) => Promise<void>;
  lastIncoming: { room: string; e: Ev; at: number } | null; clearIncoming: () => void;
};
const C = createContext<Ctx | null>(null);
export const useChat = () => useContext(C);

const isMsg = (e: Ev) => e.kind === "msg";
const lastOf = (evs: Ev[]) => [...evs].reverse().find(e => e.kind === "msg" || e.kind === "call");

function mergeReacts(old: Ev[], add: Ev[]): Ev[] {
  let out = old;
  for (const e of add) {
    if (e.kind === "react" && !out.some(x => x.id === e.id)) out = [...out, e];
    if (e.kind === "redact") out = out.filter(x => x.id !== e.of);
  }
  return out;
}
function merge(old: Ev[], add: Ev[]): Ev[] {
  add = add.filter(e => e.kind !== "react");
  if (!add.length) return old;
  const ids = new Set(old.map(e => e.id));
  let out = [...old];
  for (const e of add) {
    if (e.kind === "edit") { out = out.map(x => x.id === e.of ? { ...x, body: e.body, edited: true } : x); continue; }
    if (e.kind === "redact") { out = out.map(x => x.id === e.of ? { ...x, msgtype: "deleted", body: "This message was deleted.", url: undefined } : x); continue; }
    if (ids.has(e.id)) { out = out.map(x => x.id === e.id ? { ...x, ...e } : x); continue; }
    out.push(e); ids.add(e.id);
  }
  return out;
}

let dndOn = false;                                    // Do Not Disturb: no pop-ups or ring sound (calls still show a card)
export const isDnd = () => dndOn;
export const soundOn = () => { try { return localStorage.getItem("nexus-im-sound") !== "0"; } catch { return true; } };
let blipCtx: AudioContext | null = null;
function blip() {                                     // soft two-note "new message" sound
  try {
    if (dndOn || !soundOn()) return;
    blipCtx = blipCtx || new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const c = blipCtx;
    [660, 990].forEach((f, i) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t = c.currentTime + i * 0.09;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.18);
    });
  } catch { /* audio not allowed yet */ }
}
function notifyDesktop(title: string, body: string) {
  if (dndOn || pushOn() || !document.hidden) return;    // the worker shows it (nexus-sw.js), or the page is in front
  void showDesktopNotification(title, body.slice(0, 140), "nexus-chat", "/chat");
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const [rooms, setRooms] = useState<Record<string, Room>>({});
  const [ready, setReady] = useState(false), [error, setError] = useState(""), [me, setMe] = useState("");
  const [current, setCurrent] = useState("");
  const [active, setActive] = useState<ActiveCall | null>(null);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [presence, setPresence] = useState<Presence>({});
  const [lastIncoming, setLastIncoming] = useState<{ room: string; e: Ev; at: number } | null>(null);
  const clearIncoming = useCallback(() => setLastIncoming(null), []);
  const [myStatus, setStatusState] = useState<MyStatus>({ state: "available", text: "" });
  useEffect(() => { api.get<MyStatus>("/api/im/status").then(s => { dndOn = s.state === "dnd"; setStatusState(s); }).catch(() => undefined); }, []);
  const setMyStatus = useCallback(async (s: MyStatus) => { await api.post("/api/im/status", s); dndOn = s.state === "dnd"; setStatusState(s); }, []);
  const cur = useRef(""), act = useRef<ActiveCall | null>(null), inc = useRef<Incoming | null>(null), roomsRef = useRef(rooms), callBusy = useRef(false);
  const subs = useRef(new Set<(room: string, e: Ev) => void>());
  cur.current = current; act.current = active; inc.current = incoming; roomsRef.current = rooms;

  const apply = useCallback((s: SyncOut) => {
    setMe(s.me);
    if (s.presence && Object.keys(s.presence).length) {
      const at = Date.now();
      setPresence(p => { const n = { ...p }; for (const [u, v] of Object.entries(s.presence!)) n[u] = { ...v, at }; return n; });
    }
    const fresh: { room: string; e: Ev }[] = [];
    setRooms(prev => {
      const next = s.initial ? {} as Record<string, Room> : { ...prev };
      for (const r of s.rooms) {
        const o = next[r.id];
        const evs = r.events || [];
        if (!s.initial) for (const e of evs) fresh.push({ room: r.id, e });
        let events = o ? merge(o.events, evs) : merge([], evs);
        let reacts = mergeReacts(o?.reacts || [], evs);
        let loaded = o?.loaded ?? false;
        if (r.limited && o?.loaded) { events = merge([], evs); reacts = mergeReacts([], evs); loaded = false; }      // a gap: reload this room when opened
        const name = r.name || o?.name || "Chat";
        next[r.id] = {
          id: r.id, name, dm: r.dm ?? o?.dm, members: r.members ?? o?.members, topic: r.topic ?? o?.topic,
          encrypted: r.encrypted ?? o?.encrypted, typing: r.typing ?? o?.typing, unread: r.unread ?? o?.unread ?? 0,
          events, loaded, prev: o?.loaded ? o.prev : (r.prev ?? o?.prev), last: lastOf(events) || o?.last,
          archived: r.archived ?? o?.archived, reacts, reads: r.reads ? { ...(o?.reads || {}), ...r.reads } : o?.reads, fav: r.fav ?? o?.fav, muted: r.muted ?? o?.muted,
        };
      }
      for (const id of s.left || []) delete next[id];
      return next;
    });
    setReady(true); setError("");
    const now = Date.now();
    const incomingRooms = new Map<string, SyncRoom>();
    for (const r of s.rooms) incomingRooms.set(r.id, r);
    const roomOf = (id: string) => {
      const o = roomsRef.current[id];
      const nr = incomingRooms.get(id);
      if (!nr) return o;
      return {
        ...o,
        name: nr.name || o?.name || "Chat",
        dm: nr.dm ?? o?.dm,
        muted: nr.muted ?? o?.muted,
        archived: nr.archived ?? o?.archived,
      };
    };
    for (const { room, e } of fresh) {
      subs.current.forEach(cb => cb(room, e));
      if (e.kind === "call" && now - e.ts < 90_000) {
        if (e.action === "ring" && e.sender !== s.me && !act.current && !inc.current) {
          const r = roomOf(room);
          setIncoming({ room, call_id: e.call_id || "", media: (e.media as Media) || "voice", from: e.sender, name: e.name, title: r?.dm ? e.name : r?.name || e.name, at: now });
          notifyDesktop(`${e.name} is calling`, r?.dm ? "NEXUS-GRID Chat" : `in ${r?.name || "a group"}`);
        }
        if ((e.action === "end" || e.action === "decline") && inc.current && inc.current.call_id === e.call_id && (e.sender === inc.current.from || e.action === "end")) setIncoming(null);
      }
      if (isMsg(e) && e.sender !== s.me && (document.hidden || cur.current !== room)) {
        const r = roomOf(room);
        if (r?.muted || r?.archived) continue;
        blip();
        if (!dndOn) setLastIncoming({ room, e, at: now });
        notifyDesktop(r?.dm ? e.name : `${e.name} · ${r?.name || "Chat"}`, e.msgtype === "m.text" ? e.body || "" : `sent ${e.body || "a file"}`);
      }
    }
  }, []);

  useEffect(() => {                                   // the live loop
    let stop = false, since = "", fails = 0;
    const run = async () => {
      while (!stop) {
        try {
          const s = await api.get<SyncOut>(`/api/im/sync${since ? `?since=${encodeURIComponent(since)}` : ""}`);
          if (stop) return;
          since = s.next || since; fails = 0; apply(s);
        } catch (e) {
          if (stop) return;
          const st = (e as { status?: number }).status;
          if (st === 403) { setError((e as Error).message); setReady(true); return; }      // not a staff account
          fails++; setError(fails > 2 ? "Chat is reconnecting…" : "");
          await new Promise(r => setTimeout(r, Math.min(30000, 2000 * fails)));
        }
      }
    };
    run();
    return () => { stop = true; };
  }, [apply]);

  const openRoom = useCallback(async (id: string) => {
    const r = roomsRef.current[id];
    if (!r || r.loaded) return;
    const j = await api.get<{ events: Ev[]; end: string | null }>(`/api/im/rooms/${encodeURIComponent(id)}/messages`);
    setRooms(p => p[id] ? { ...p, [id]: { ...p[id], events: merge(merge([], j.events), p[id].events.filter(e => !j.events.some(x => x.id === e.id))), reacts: mergeReacts(p[id].reacts, j.events), loaded: true, prev: j.end } } : p);
  }, []);
  const older = useCallback(async (id: string) => {
    const r = roomsRef.current[id];
    if (!r?.prev) return;
    const j = await api.get<{ events: Ev[]; end: string | null }>(`/api/im/rooms/${encodeURIComponent(id)}/messages?from=${encodeURIComponent(r.prev)}`);
    setRooms(p => p[id] ? { ...p, [id]: { ...p[id], events: merge(merge([], j.events), p[id].events), reacts: mergeReacts(p[id].reacts, j.events), prev: j.end && j.events.length ? j.end : null } } : p);
  }, []);
  const markRead = useCallback((id: string) => {
    const r = roomsRef.current[id];
    const last = r && [...r.events].reverse().find(e => !e.id.startsWith("local"));
    if (!r || !last || r.unread === 0) return;
    setRooms(p => p[id] ? { ...p, [id]: { ...p[id], unread: 0 } } : p);
    api.post(`/api/im/rooms/${encodeURIComponent(id)}/read`, { event_id: last.id }).catch(() => undefined);
  }, []);

  const startCall = useCallback(async (room: string, media: Media) => {
    if (act.current || callBusy.current) return;
    callBusy.current = true;
    try {
      const r = roomsRef.current[room];
      const j = await api.post<{ url: string; token: string; call_id: string }>(`/api/im/rooms/${encodeURIComponent(room)}/call`, { action: "start", media });
      setActive({ room, call_id: j.call_id, media, url: j.url, token: j.token, outgoing: true, title: r?.name || "Call", dm: r?.dm, started: Date.now() });
    } finally {
      callBusy.current = false;
    }
  }, []);
  const accept = useCallback(async () => {
    const i = inc.current;
    if (!i || callBusy.current) return;
    callBusy.current = true;
    setIncoming(null);
    try {
      const j = await api.post<{ url: string; token: string; call_id: string }>(`/api/im/rooms/${encodeURIComponent(i.room)}/call`, { action: "join", media: i.media, call_id: i.call_id });
      const r = roomsRef.current[i.room];
      setActive({ room: i.room, call_id: j.call_id, media: i.media, url: j.url, token: j.token, outgoing: false, title: i.title, dm: r?.dm, started: Date.now() });
    } finally {
      callBusy.current = false;
    }
  }, []);
  /** Answered from a notification: join without the ringing card (the page may just have been opened). */
  const answer = useCallback(async (room: string, callId: string, media: Media, ask = false) => {
    if (act.current || callBusy.current) return;
    callBusy.current = true;
    try {
      if (!ask) setIncoming(null);
      const st = await api.get<{ in_call: { u: string; name: string }[] }>(`/api/im/rooms/${encodeURIComponent(room)}/call`);
      if (!st.in_call.length) throw new Error("This call has already ended.");
      if (ask) {       // opened by a link: a link alone never switches on a microphone, the person taps Answer (which the browser needs for sound, too)
        const g = roomsRef.current[room], who = st.in_call[0];
        setIncoming({ room, call_id: callId, media, from: who.u, name: who.name, title: g && !g.dm ? g.name : who.name, at: Date.now() });
        return;
      }
      const j = await api.post<{ url: string; token: string; call_id: string }>(`/api/im/rooms/${encodeURIComponent(room)}/call`, { action: "join", media, call_id: callId });
      const r = roomsRef.current[room];
      setActive({ room, call_id: j.call_id, media, url: j.url, token: j.token, outgoing: false, title: r?.name || st.in_call[0].name, dm: r?.dm, started: Date.now() });
    } finally {
      callBusy.current = false;
    }
  }, []);
  const decline = useCallback(async () => {
    const i = inc.current;
    if (!i) return;
    setIncoming(null);
    await api.post(`/api/im/rooms/${encodeURIComponent(i.room)}/call`, { action: "decline", media: i.media, call_id: i.call_id }).catch(() => undefined);
  }, []);
  const hangUp = useCallback(async (missed?: boolean) => {
    const a = act.current;
    if (!a) return;
    setActive(null);
    await api.post(`/api/im/rooms/${encodeURIComponent(a.room)}/call`, { action: missed ? "cancel" : "end", media: a.media, call_id: a.call_id }).catch(() => undefined);
  }, []);
  const onCallEvent = useCallback((cb: (room: string, e: Ev) => void) => { subs.current.add(cb); return () => { subs.current.delete(cb); }; }, []);

  useEffect(() => {                                   // an unanswered incoming call stops ringing after 50 s
    if (!incoming) return;
    const t = setTimeout(() => setIncoming(x => x === incoming ? null : x), 50_000);
    return () => clearTimeout(t);
  }, [incoming]);

  const unread = useMemo(() => Object.values(rooms).reduce((n, r) => n + (r.muted || r.archived ? 0 : r.unread || 0), 0), [rooms]);
  const v = useMemo<Ctx>(() => ({ ready, error, me, rooms, unread, presence, openRoom, older, markRead, current, setCurrent, active, incoming, startCall, answer, accept, decline, hangUp, setActive, onCallEvent, myStatus, setMyStatus, lastIncoming, clearIncoming }),
    [ready, error, me, rooms, unread, presence, openRoom, older, markRead, current, active, incoming, startCall, answer, accept, decline, hangUp, onCallEvent, myStatus, setMyStatus, lastIncoming, clearIncoming]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
