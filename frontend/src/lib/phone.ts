// Calls in the dashboard: the browser signs in to the company phone system (Grandstream UCM, WebRTC) as the person's own line.
// One tab holds the line (Web Locks); the other tabs show the same state and send their button presses to it (BroadcastChannel).
// The library is loaded only when a line is really used. Server side: backend/app/phone.py. Never log what /api/phone/me answers.
import { api } from "../api";

export type CallInfo = {
  id: string; dir: "in" | "out"; peer: string; name: string;
  state: "ringing" | "connecting" | "active" | "ended";
  since: number | null; muted: boolean; held: boolean; note: string;
};
export type PhoneStatus = "off" | "none" | "connecting" | "ready" | "problem";
export type PhoneState = { status: PhoneStatus; line: string; why: string; calls: CallInfo[]; here: boolean };
type Me = { line: string; name: string; ws: string; domain: string; realm: string; ha1: string; why: string };
type Cmd = { op: string; id?: string; a?: string; b?: string; on?: boolean };
type Session = {
  id: string; direction: string; connection?: RTCPeerConnection; remote_identity: { uri: { user: string }; display_name: string };
  answer(o: object): void; terminate(o?: object): void; mute(o: object): void; unmute(o: object): void; hold(): boolean; unhold(): boolean;
  sendDTMF(t: string, o?: object): void; refer(t: string, o?: object): void; on(e: string, f: (d: never) => void): void; isEnded(): boolean;
};
type UA = { start(): void; stop(): void; call(t: string, o: object): Session; on(e: string, f: (d: never) => void): void; isRegistered(): boolean };

export const NUMBER = /^[0-9*#+]{2,20}$/;
const PREF = "nexus-phone-on";
const WHY: Record<string, string> = {
  Busy: "Busy", Rejected: "Declined", Canceled: "Cancelled", "Not Found": "This number doesn't exist", Unavailable: "Not available right now", "No Answer": "No answer", Expires: "No answer",
  "User Denied Media Access": "The microphone is not allowed. Allow it in the browser, then try again.", "WebRTC Error": "The microphone could not be used.",
  "Connection Error": "The connection to the phone system was lost.", "RTP Timeout": "The sound connection was lost.", "Request Timeout": "The phone system did not answer.",
};

class Phone {
  private state: PhoneState = { status: "off", line: "", why: "", calls: [], here: false };
  private subs = new Set<() => void>();
  private ua: UA | null = null;
  private me: Me | null = null;
  private sessions = new Map<string, Session>();
  private audio = new Map<string, HTMLAudioElement>();
  private bus: BroadcastChannel | null = null;
  private release: (() => void) | null = null;
  private abort: AbortController | null = null;
  private names = new Map<string, string>();
  private retry = 0;
  private timer = 0;

  get = (): PhoneState => this.state;
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  /** Names for numbers, from the phone board, so an incoming call shows who it is. */
  learn(list: { ext: string; name: string }[]) { for (const x of list) if (x.name) this.names.set(x.ext, x.name); }
  wanted(): boolean { try { return localStorage.getItem(PREF) !== "0"; } catch { return true; } }

  private set(p: Partial<PhoneState>) {
    this.state = { ...this.state, ...p };
    this.subs.forEach(f => f());
    if (this.state.here) this.bus?.postMessage({ state: { ...this.state, here: false } });
  }
  private patch(id: string, p: Partial<CallInfo>) { this.set({ calls: this.state.calls.map(c => (c.id === id ? { ...c, ...p } : c)) }); }

  /** Call once after sign-in. Safe to call again. */
  start() {
    if (this.bus || !this.wanted() || typeof BroadcastChannel !== "function" || !navigator.locks || !navigator.mediaDevices || typeof RTCPeerConnection !== "function") return;
    this.bus = new BroadcastChannel("nexus-phone");
    this.bus.onmessage = e => {
      const d = e.data as { state?: PhoneState; cmd?: Cmd; ask?: boolean };
      if (d.state && !this.state.here) { this.state = { ...d.state, here: false }; this.subs.forEach(f => f()); }
      if (d.ask && this.state.here) this.set({});
      if (d.cmd && this.state.here) void this.run(d.cmd);
    };
    this.bus.postMessage({ ask: true });
    this.abort = new AbortController();
    void navigator.locks.request("nexus-phone-line", { signal: this.abort.signal }, () => new Promise<void>(done => {
      this.release = done;                              // this tab holds the line until it closes or the line is switched off
      this.state = { status: "connecting", line: "", why: "", calls: [], here: true };
      void this.connect();
    })).catch(() => undefined);
  }

  /** Switch the line off (or on again) in this browser. */
  async power(on: boolean) {
    try { localStorage.setItem(PREF, on ? "1" : "0"); } catch { /* private window */ }
    if (on) { this.start(); return; }
    if (this.state.here) this.drop(); else this.bus?.postMessage({ cmd: { op: "off" } });
    this.close();
  }
  private close() {
    this.abort?.abort(); this.abort = null; this.release?.(); this.release = null; this.bus?.close(); this.bus = null; clearTimeout(this.timer);
    this.state = { status: "off", line: "", why: "", calls: [], here: false }; this.subs.forEach(f => f());
  }
  private drop() { for (const s of this.sessions.values()) { try { s.terminate(); } catch { /* already over */ } } try { this.ua?.stop(); } catch { /* not started */ } this.ua = null; }

  private later() { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.connect(), Math.min(60_000, 4000 * 2 ** this.retry++)); }

  private async connect() {
    if (!this.state.here) return;
    this.drop();
    this.set({ status: "connecting", why: "" });
    let me: Me;
    try { me = await api.get<Me>("/api/phone/me"); } catch (e) { this.set({ status: "problem", why: (e as Error).message }); this.later(); return; }
    if (!me.line) { this.set({ status: "none", line: "", why: me.why }); return; }
    this.me = me;
    try {
      const J = (await import("jssip")).default as unknown as { UA: new (c: object) => UA; WebSocketInterface: new (u: string) => object };
      const ua = new J.UA({
        sockets: [new J.WebSocketInterface(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${me.ws}`)], uri: `sip:${me.line}@${me.domain}`, authorization_user: me.line, ha1: me.ha1, realm: me.realm,
        display_name: me.name.replace(/["\\]/g, ""), register: true, register_expires: 90, session_timers: false, user_agent: "NEXUS-GRID dashboard", connection_recovery_min_interval: 3, connection_recovery_max_interval: 40,
      });
      const mine = () => this.ua === ua;
      ua.on("registered", () => { if (mine()) { this.retry = 0; this.set({ status: "ready", line: me.line, why: "" }); } });
      ua.on("unregistered", () => { if (mine()) this.set({ status: "connecting" }); });
      ua.on("disconnected", () => { if (mine()) this.set({ status: "connecting", why: "Connecting to the phone system…" }); });
      ua.on("registrationFailed", (d: { cause?: string }) => { if (mine()) { this.set({ status: "problem", line: me.line, why: `The phone system refused the sign-in (${d.cause || "unknown"}).` }); this.later(); } });
      ua.on("newRTCSession", (d: { session: Session; originator: string }) => { if (mine()) this.adopt(d.session, d.originator === "remote"); });
      this.ua = ua;
      ua.start();
    } catch { this.set({ status: "problem", why: "Calling could not be started in this browser." }); this.later(); }
  }

  private adopt(s: Session, incoming: boolean) {
    const id = s.id, peer = s.remote_identity.uri.user, busy = this.state.calls.some(c => c.state !== "ended");
    if (incoming && this.state.calls.filter(c => c.state !== "ended").length >= 2) { s.terminate({ status_code: 486 }); return; }
    this.sessions.set(id, s);
    const name = this.names.get(peer) || (s.remote_identity.display_name || "").replace(/^"|"$/g, "") || "";
    this.set({ calls: [...this.state.calls.filter(c => c.state !== "ended"), { id, dir: incoming ? "in" : "out", peer, name, state: incoming ? "ringing" : "connecting", since: null, muted: false, held: false, note: incoming && busy ? "Second call" : "" }] });
    const wire = (pc: RTCPeerConnection) => { pc.addEventListener("track", e => this.play(id, e.streams[0] || new MediaStream([e.track])));
      pc.addEventListener("iceconnectionstatechange", () => { if (pc.iceConnectionState === "failed") this.patch(id, { note: "No sound gets through. Calls work in the office network or over the VPN." }); }); };
    if (s.connection) wire(s.connection);
    s.on("peerconnection", (d: { peerconnection: RTCPeerConnection }) => wire(d.peerconnection));
    s.on("sdp", (d: { originator: string; sdp: string }) => { if (d.originator === "remote") d.sdp = d.sdp.replace(/a=rtpmap:2 [^\r\n]*\r?\n/g, ""); });      // G726 from the PBX's default list makes Chrome refuse the whole call
    let ice = 0;                                      // the office network answers at once: don't wait for the browser's full search
    s.on("icecandidate", (d: { ready: () => void }) => { clearTimeout(ice); ice = window.setTimeout(() => d.ready(), 400); });
    s.on("progress", () => { if (!incoming) this.patch(id, { state: "ringing" }); });
    s.on("confirmed", () => this.patch(id, { state: "active", since: Date.now(), note: "" }));
    s.on("hold", () => this.patch(id, { held: true }));
    s.on("unhold", () => this.patch(id, { held: false }));
    s.on("muted", () => this.patch(id, { muted: true }));
    s.on("unmuted", () => this.patch(id, { muted: false }));
    const over = (cause?: string, bad?: boolean) => {
      clearTimeout(ice); this.sessions.delete(id); const a = this.audio.get(id); if (a) { a.srcObject = null; a.remove(); this.audio.delete(id); }
      this.patch(id, { state: "ended", note: bad ? WHY[cause || ""] || "The call did not go through." : "Call ended" });
      window.setTimeout(() => this.set({ calls: this.state.calls.filter(c => c.id !== id) }), bad ? 5000 : 1800);
    };
    s.on("ended", () => over());
    s.on("failed", (d: { cause?: string }) => over(d.cause, !(incoming && d.cause === "Canceled")));
  }
  private play(id: string, stream: MediaStream) {
    let a = this.audio.get(id);
    if (!a) { a = document.createElement("audio"); a.autoplay = true; a.hidden = true; document.body.appendChild(a); this.audio.set(id, a); }
    a.srcObject = stream; void a.play().catch(() => undefined);
  }
  private media() { return { mediaConstraints: { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }, pcConfig: { iceServers: [], rtcpMuxPolicy: "require" as const } }; }

  private async run(c: Cmd) {
    if (!this.state.here) { this.bus?.postMessage({ cmd: c }); return; }
    const s = c.id ? this.sessions.get(c.id) : undefined;
    const quiet = (keep?: string) => { for (const [k, x] of this.sessions) if (k !== keep && this.state.calls.find(q => q.id === k)?.state === "active") x.hold(); };      // only one call is heard at a time
    try {
      if (c.op === "off") { this.drop(); this.close(); }
      else if (c.op === "retry") { this.retry = 0; await this.connect(); }
      else if (c.op === "call" && c.a && this.ua && this.me) { if (c.b) this.names.set(c.a, c.b); quiet(); this.ua.call(`sip:${encodeURIComponent(c.a).replace(/%2B/g, "+").replace(/%2A/g, "*")}@${this.me.domain}`, this.media()); }
      else if (c.op === "answer" && s) { quiet(c.id); this.patch(c.id!, { state: "connecting" }); s.answer(this.media()); }
      else if (c.op === "hangup" && s) s.terminate(this.state.calls.find(q => q.id === c.id)?.state === "ringing" && s.direction === "incoming" ? { status_code: 486 } : undefined);
      else if (c.op === "mute" && s) { if (c.on) s.mute({ audio: true }); else s.unmute({ audio: true }); }
      else if (c.op === "hold" && s) { if (c.on) s.hold(); else { quiet(c.id); s.unhold(); } }
      else if (c.op === "dtmf" && s && c.a) s.sendDTMF(c.a, { transportType: "RFC2833" });
      else if (c.op === "transfer" && s && c.a && this.me) {
        const id = c.id!, h = { requestSucceeded: () => this.patch(id, { note: "Transferring…" }), accepted: () => { try { s.terminate(); } catch { /* the PBX was faster */ } }, failed: () => this.patch(id, { note: "The transfer did not work." }), requestFailed: () => this.patch(id, { note: "The transfer did not work." }) };
        s.refer(`sip:${c.a}@${this.me.domain}`, { eventHandlers: h });
      }
    } catch { if (c.id) this.patch(c.id, { note: "That did not work." }); }
  }
  call(number: string, name = "") { const n = number.replace(/[\s()./-]/g, ""); if (NUMBER.test(n)) void this.run({ op: "call", a: n, b: name }); }
  answer(id: string) { void this.run({ op: "answer", id }); }
  hangup(id: string) { void this.run({ op: "hangup", id }); }
  mute(id: string, on: boolean) { void this.run({ op: "mute", id, on }); }
  hold(id: string, on: boolean) { void this.run({ op: "hold", id, on }); }
  dtmf(id: string, key: string) { if (/^[0-9*#]$/.test(key)) void this.run({ op: "dtmf", id, a: key }); }
  transfer(id: string, to: string) { if (NUMBER.test(to)) void this.run({ op: "transfer", id, a: to }); }
  reconnect() { void this.run({ op: "retry" }); }
  /** Sound level of a call for a small meter, and proof that sound really flows. */
  async stats(id: string): Promise<{ sent: number; got: number; lost: number } | null> {
    const pc = this.sessions.get(id)?.connection; if (!pc) return null;
    const r = { sent: 0, got: 0, lost: 0 };
    (await pc.getStats()).forEach(x => { if (x.type === "outbound-rtp" && x.kind === "audio") r.sent += x.packetsSent || 0; if (x.type === "inbound-rtp" && x.kind === "audio") { r.got += x.packetsReceived || 0; r.lost += x.packetsLost || 0; } });
    return r;
  }
}
export const phone = new Phone();
