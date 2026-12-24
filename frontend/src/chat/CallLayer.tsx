// NEXUS-GRID calls — voice, video, screen share and group meetings on LiveKit (21 Dec 2026). Lives in the dashboard shell, so a
// call keeps going while you move between pages; it shrinks to a small floating window. Incoming calls ring on every page.
import { useAnnounce } from "../lib/useAnnounce";
import { useEffect, useRef, useState } from "react";
import { ConnectionQuality, ConnectionState, LocalParticipant, LocalVideoTrack, Participant, RemoteParticipant, Room, RoomEvent, Track, VideoPresets } from "livekit-client";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { useTone } from "../lib/tone";
import { isDnd, useChat } from "./ChatStore";
import { CallChat, CallMsg, CallPeople, Data, Floats, REACTS, chime } from "./CallExtras";

const QBARS: Record<string, number> = { [ConnectionQuality.Excellent]: 3, [ConnectionQuality.Good]: 2, [ConnectionQuality.Poor]: 1, [ConnectionQuality.Lost]: 0 };
function Tile({ p, screen, big, onPin, pinned, hand, quality, vref }: { p: Participant; screen?: boolean; big?: boolean; onPin?: () => void; pinned?: boolean; hand?: boolean; quality?: string; vref?: (el: HTMLVideoElement | null) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const pub = p.getTrackPublication(screen ? Track.Source.ScreenShare : Track.Source.Camera);
  const track = pub && !pub.isMuted ? pub.track : undefined;
  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [track]);
  const mic = p.getTrackPublication(Track.Source.Microphone);
  const muted = !mic || mic.isMuted;
  const name = p.name || p.identity;
  return (
    <div className={"call-tile" + (p.isSpeaking ? " speaking" : "") + (big ? " big" : "") + (screen ? " screen" : "") + (pinned ? " pinned" : "")} onClick={onPin} title={onPin ? (pinned ? "Back to grid" : "Show large") : undefined}>
      {hand && !screen && <span className="call-hand" title="Hand raised">✋</span>}
      {quality && quality !== ConnectionQuality.Unknown && !screen && <span className={"call-q q" + QBARS[quality]} title={`Connection: ${quality}`}><i /><i /><i /></span>}
      {track ? <video ref={el => { (ref as { current: HTMLVideoElement | null }).current = el; vref?.(el); }} autoPlay playsInline muted={p instanceof LocalParticipant} className={p instanceof LocalParticipant && !screen ? "mirror" : ""} />
        : <div className="call-tile-av"><Avatar name={name} username={p.identity} photo="c" size={big ? 96 : 64} round /></div>}
      <span className="call-tile-name">{muted && !screen && <Icon name="mic-off" size={12} />} {screen ? `${name} · screen` : name}{p instanceof LocalParticipant ? " (you)" : ""}</span>
    </div>
  );
}

function ActiveCallView() {
  const chat = useChat()!;
  const a = chat.active!;
  const [room] = useState(() => new Room({ adaptiveStream: true, dynacast: true, videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, publishDefaults: { simulcast: true } }));
  const [pin, setPin] = useState(""), [menu, setMenu] = useState(false), [devs, setDevs] = useState<{ mic: MediaDeviceInfo[]; cam: MediaDeviceInfo[] }>({ mic: [], cam: [] });
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const wrap = useRef<HTMLDivElement>(null);
  const [, bump] = useState(0);
  const [state, setState] = useState<string>("connecting");
  const [min, setMin] = useState(false), [err, setErr] = useState("");
  const [secs, setSecs] = useState(0);
  const joinedOther = useRef(false);
  const [side, setSide] = useState<"" | "chat" | "people">(""), [msgs, setMsgs] = useState<CallMsg[]>([]), [unseen, setUnseen] = useState(0);
  const [hands, setHands] = useState<Set<string>>(new Set()), [floats, setFloats] = useState<{ id: string; e: string; name: string; x: number }[]>([]);
  const [rx, setRx] = useState(false), [quality, setQuality] = useState<Record<string, string>>({}), [ptt, setPtt] = useState(false);
  const sideRef = useRef(side);
  sideRef.current = side;
  const mainVideo = useRef<HTMLVideoElement | null>(null);
  const audioBox = useRef<HTMLDivElement>(null);
  const floatTimers = useRef<number[]>([]);
  useEffect(() => () => { floatTimers.current.forEach(id => clearTimeout(id)); floatTimers.current = []; }, []);

  useEffect(() => {
    let alive = true;
    const re = () => alive && bump(x => x + 1);
    room
      .on(RoomEvent.ParticipantConnected, () => { joinedOther.current = true; re(); })
      .on(RoomEvent.ParticipantDisconnected, () => {
        re();
        if (a.dm && joinedOther.current && room.remoteParticipants.size === 0) chat.hangUp();     // 1:1 call: the other side hung up
      })
      .on(RoomEvent.TrackSubscribed, (t) => { if (t.kind === Track.Kind.Audio && audioBox.current) audioBox.current.appendChild(t.attach()); re(); })
      .on(RoomEvent.TrackUnsubscribed, (t) => { t.detach().forEach(el => el.remove()); re(); })
      .on(RoomEvent.TrackMuted, re).on(RoomEvent.TrackUnmuted, re).on(RoomEvent.LocalTrackPublished, re).on(RoomEvent.LocalTrackUnpublished, re)
      .on(RoomEvent.ActiveSpeakersChanged, re)
      .on(RoomEvent.ConnectionQualityChanged, (q: ConnectionQuality, p: Participant) => { if (alive) setQuality(x => ({ ...x, [p.identity]: q })); })
      .on(RoomEvent.DataReceived, (payload: Uint8Array, p?: RemoteParticipant) => { if (alive && p) onData(p.identity, p.name || p.identity, payload); })
      .on(RoomEvent.ConnectionStateChanged, (s: ConnectionState) => { if (alive) setState(s); })
      .on(RoomEvent.MediaDevicesChanged, () => { loadDevs(); })
      .on(RoomEvent.Disconnected, () => { if (alive) setState("disconnected"); });
    (async () => {
      try {
        await room.connect(a.url, a.token);
        if (room.remoteParticipants.size > 0) joinedOther.current = true;
        await room.localParticipant.setMicrophoneEnabled(true).catch(() => setErr("Microphone blocked — allow it in the browser (padlock in the address bar)."));
        if (a.media === "video") await room.localParticipant.setCameraEnabled(true).catch(() => setErr("Camera blocked — allow it in the browser."));
        if (a.media === "screen") await room.localParticipant.setScreenShareEnabled(true, { audio: true }).catch(() => undefined);
        await room.startAudio().catch(() => undefined);
        re();
      } catch (e) { if (alive) setErr("Could not connect the call: " + (e as Error).message); }
    })();
    const t = setInterval(() => alive && setSecs(Math.floor((Date.now() - a.started) / 1000)), 1000);
    return () => { alive = false; clearInterval(t); room.removeAllListeners(); room.disconnect(); };
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const enc = new TextEncoder(), dec = new TextDecoder();
  function onData(who: string, name: string, payload: Uint8Array) {
    let d: Data;
    try { d = JSON.parse(dec.decode(payload)); } catch { return; }
    if (d.t === "msg" && typeof d.text === "string") {
      setMsgs(m => [...m.slice(-199), { id: `${who}-${Date.now()}-${Math.random()}`, from: who, name, text: d.text.slice(0, 2000), ts: Date.now() }]);
      if (sideRef.current !== "chat") setUnseen(n => n + 1);
    } else if (d.t === "hand") {
      setHands(h => { const n = new Set(h); if (d.on) n.add(who); else n.delete(who); return n; });
      if (d.on) chime();
    } else if (d.t === "react" && REACTS.includes(d.e)) float(d.e, name);
  }
  function float(e: string, name: string) {
    const id = `${Date.now()}-${Math.random()}`;
    setFloats(f => [...f.slice(-15), { id, e, name, x: 10 + Math.random() * 75 }]);
    const tid = window.setTimeout(() => { floatTimers.current = floatTimers.current.filter(x => x !== tid); setFloats(f => f.filter(x => x.id !== id)); }, 3200);
    floatTimers.current.push(tid);
  }
  const sendData = (d: Data) => room.localParticipant.publishData(enc.encode(JSON.stringify(d)), { reliable: true }).catch(() => setErr("Could not reach the others — check your connection."));
  const sendMsg = (text: string) => { sendData({ t: "msg", text }); setMsgs(m => [...m.slice(-199), { id: `me-${Date.now()}`, from: room.localParticipant.identity, name: "You", text, ts: Date.now() }]); };
  const myHand = hands.has(room.localParticipant.identity);
  const toggleHand = () => { const on = !myHand; sendData({ t: "hand", on }); setHands(h => { const n = new Set(h); if (on) n.add(room.localParticipant.identity); else n.delete(room.localParticipant.identity); return n; }); };
  const sendReact = (e: string) => { sendData({ t: "react", e }); float(e, "You"); setRx(false); };
  const pip = async () => {
    const v = mainVideo.current || (wrap.current?.querySelector(".call-tile:not(.local) video, .call-tile video") as HTMLVideoElement | null);
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else if (v) await v.requestPictureInPicture(); else setErr("Nobody's video is on yet."); }
    catch (e) { setErr("Picture-in-picture: " + (e as Error).message); }
  };
  const pipOk = typeof document !== "undefined" && "pictureInPictureEnabled" in document && (document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled;
  useEffect(() => {                                   // hold Space to talk while muted
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || t.tagName === "BUTTON")) return;
      if (room.localParticipant.isMicrophoneEnabled) return;
      e.preventDefault(); setPtt(true);
      room.localParticipant.setMicrophoneEnabled(true).then(() => bump(x => x + 1)).catch(() => undefined);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      setPtt(p => { if (p) room.localParticipant.setMicrophoneEnabled(false).then(() => bump(x => x + 1)).catch(() => undefined); return false; });
    };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [room]);
  const loadDevs = () => Promise.all([Room.getLocalDevices("audioinput"), Room.getLocalDevices("videoinput")]).then(([mic, cam]) => setDevs({ mic, cam })).catch(() => undefined);
  useEffect(() => { if (menu) loadDevs(); }, [menu]);  // eslint-disable-line react-hooks/exhaustive-deps
  const flip = async () => {                          // phones: front ↔ back camera
    const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const t = pub?.track as LocalVideoTrack | undefined;
    const next = facing === "user" ? "environment" : "user";
    try { if (t) await t.restartTrack({ facingMode: next }); else await room.localParticipant.setCameraEnabled(true, { facingMode: next }); setFacing(next); bump(x => x + 1); }
    catch (e) { setErr("Camera: " + (e as Error).message); }
  };
  const full = () => { const el = wrap.current; if (!el) return; if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined); else el.requestFullscreen?.().catch(() => undefined); };
  const multiCam = devs.cam.length > 1 || /Android|iPhone|iPad/i.test(navigator.userAgent);

  useEffect(() => {                                   // 1:1: no answer in 45 s → missed call
    if (!a.outgoing || !a.dm) return;
    const t = setTimeout(() => { if (!joinedOther.current) chat.hangUp(true); }, 45_000);
    return () => clearTimeout(t);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let hangTimer = 0;
    const off = chat.onCallEvent((rid, e) => {       // the other side declined
      if (rid === a.room && e.call_id === a.call_id && e.action === "decline" && a.dm && !joinedOther.current) {
        setErr(`${e.name} declined the call.`);
        clearTimeout(hangTimer);
        hangTimer = window.setTimeout(() => chat.hangUp(), 1500);
      }
    });
    return () => { off(); clearTimeout(hangTimer); };
  }, [chat, a]);

  const waiting = a.outgoing && !joinedOther.current && room.remoteParticipants.size === 0;
  useTone(waiting && a.dm && state === "connected" ? "back" : null);

  const lp = room.localParticipant;
  const parts: Participant[] = [lp, ...Array.from(room.remoteParticipants.values()) as RemoteParticipant[]];
  const screens = parts.filter(p => { const s = p.getTrackPublication(Track.Source.ScreenShare); return s && !s.isMuted; });
  const micOn = lp.isMicrophoneEnabled, camOn = lp.isCameraEnabled, scrOn = lp.isScreenShareEnabled;
  const mmss = secs >= 3600 ? `${Math.floor(secs / 3600)}:${String(Math.floor(secs / 60) % 60).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const toggle = (f: () => Promise<unknown>, what: string) => f().then(() => bump(x => x + 1)).catch(e => setErr(`${what}: ${(e as Error).message}`));

  return (
    <div ref={wrap} className={"call-wrap" + (min ? " min" : "")} role="dialog" aria-label="Call">
      <div ref={audioBox} hidden />
      <header className="call-h">
        <span className="call-dot" data-s={state} />
        <b>{a.title}</b>
        <span className="call-sub">{waiting ? (a.dm ? "Ringing…" : "Waiting for others to join…") : state === "connected" ? `${mmss} · ${parts.length} in call` : state}</span>
        <span className="sp" />
        {!min && pipOk && <button className="ib" onClick={pip} title="Picture-in-picture (keeps the video on top of other windows)" aria-label="Picture-in-picture"><Icon name="pip" size={16} /></button>}
        {!min && <button className="ib" onClick={full} title="Full screen" aria-label="Full screen"><Icon name="fullscreen" size={16} /></button>}
        <button className="ib" onClick={() => setMin(m => !m)} title={min ? "Make bigger" : "Make smaller (keep working)"} aria-label={min ? "Make bigger" : "Make smaller"}><Icon name={min ? "maximize" : "minimize"} size={16} /></button>
      </header>
      {state === "reconnecting" && <p className="call-err warn">Connection lost — reconnecting…</p>}
      {err && <p className="call-err">{err}</p>}
      {menu && !min && <div className="call-menu" onClick={e => e.stopPropagation()}>
        <label>Microphone<select onChange={e => room.switchActiveDevice("audioinput", e.target.value).catch(x => setErr((x as Error).message))} defaultValue={room.getActiveDevice("audioinput") || ""}>
          {devs.mic.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || "Microphone"}</option>)}</select></label>
        <label>Camera<select onChange={e => room.switchActiveDevice("videoinput", e.target.value).catch(x => setErr((x as Error).message))} defaultValue={room.getActiveDevice("videoinput") || ""}>
          {devs.cam.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || "Camera"}</option>)}</select></label>
        <p className="call-people"><b>In this call ({parts.length})</b>{parts.map(p => <span key={p.identity}>{p.name || p.identity}{p === lp ? " (you)" : ""}{p.getTrackPublication(Track.Source.Microphone)?.isMuted !== false ? " · muted" : ""}</span>)}</p>
      </div>}
      {(() => {
        const pinnedP = pin ? parts.find(p => p.identity === pin) : undefined;
        const vr = (p: Participant) => (el: HTMLVideoElement | null) => { if (el && p !== lp) mainVideo.current = el; };
        const stage = screens.length ? screens.map(p => <Tile key={"s" + p.identity} p={p} screen big vref={vr(p)} />)
          : pinnedP ? [<Tile key={"p" + pinnedP.identity} p={pinnedP} big pinned onPin={() => setPin("")} hand={hands.has(pinnedP.identity)} quality={quality[pinnedP.identity]} vref={vr(pinnedP)} />] : [];
        const rest = pinnedP && !screens.length ? parts.filter(p => p !== pinnedP) : parts;
        return <div className={"call-stage" + (stage.length ? " has-screen" : "")}>
          {stage}
          <div className="call-grid" data-n={Math.min(rest.length, 9)}>
            {rest.map(p => <Tile key={p.identity} p={p} big={!stage.length && parts.length <= 2 && p !== lp} onPin={parts.length > 1 ? () => setPin(p.identity) : undefined}
              hand={hands.has(p.identity)} quality={quality[p.identity]} vref={p !== lp && !stage.length ? vr(p) : undefined} />)}
          </div>
          {!min && <Floats items={floats} />}
        </div>;
      })()}
      {!min && side === "chat" && <CallChat msgs={msgs} me={lp.identity} onSend={sendMsg} onClose={() => setSide("")} />}
      {!min && side === "people" && <CallPeople room={a.room} hands={hands} onClose={() => setSide("")}
        inCall={parts.map(p => ({ id: p.identity, name: (p.name || p.identity) + (p === lp ? " (you)" : ""), muted: p.getTrackPublication(Track.Source.Microphone)?.isMuted !== false }))} />}
      {!min && !micOn && !ptt && !/Android|iPhone|iPad/i.test(navigator.userAgent) && state === "connected" && <p className="call-ptt">Muted · hold <kbd>Space</kbd> to talk</p>}
      {ptt && <p className="call-ptt on">Talking…</p>}
      {rx && !min && <div className="call-rx" onClick={e => e.stopPropagation()}>{REACTS.map(e => <button key={e} onClick={() => sendReact(e)}>{e}</button>)}</div>}
      <footer className="call-bar">
        <button className={"call-btn" + (micOn ? "" : " off")} onClick={() => toggle(() => lp.setMicrophoneEnabled(!micOn), "Microphone")} title={micOn ? "Mute" : "Unmute"} aria-label={micOn ? "Mute" : "Unmute"}><Icon name={micOn ? "mic" : "mic-off"} size={20} /></button>
        <button className={"call-btn" + (camOn ? "" : " off")} onClick={() => toggle(() => lp.setCameraEnabled(!camOn), "Camera")} title={camOn ? "Camera off" : "Camera on"} aria-label={camOn ? "Camera off" : "Camera on"}><Icon name={camOn ? "video" : "video-off"} size={20} /></button>
        {camOn && multiCam && <button className="call-btn" onClick={flip} title="Switch camera" aria-label="Switch camera"><Icon name="switch-camera" size={20} /></button>}
        {"getDisplayMedia" in (navigator.mediaDevices || {}) && <button className={"call-btn" + (scrOn ? " on" : "")} onClick={() => toggle(() => lp.setScreenShareEnabled(!scrOn, { audio: true }), "Screen share")} title={scrOn ? "Stop sharing" : "Share your screen"} aria-label={scrOn ? "Stop sharing" : "Share your screen"}><Icon name="monitor" size={20} /></button>}
        {!min && <button className={"call-btn" + (myHand ? " on" : "")} onClick={toggleHand} title={myHand ? "Lower hand" : "Raise hand"} aria-label={myHand ? "Lower hand" : "Raise hand"}><Icon name="hand" size={20} /></button>}
        {!min && <button className={"call-btn" + (rx ? " on" : "")} onClick={() => setRx(v => !v)} title="Send a reaction" aria-label="Send a reaction"><Icon name="smile" size={20} /></button>}
        {!min && <button className={"call-btn" + (side === "chat" ? " on" : "")} onClick={() => { setSide(v => v === "chat" ? "" : "chat"); setUnseen(0); }} title="Chat in this call" aria-label="Chat in this call">
          <Icon name="message" size={20} />{unseen > 0 && side !== "chat" && <em className="call-badge">{unseen}</em>}</button>}
        {!min && <button className={"call-btn" + (side === "people" ? " on" : "")} onClick={() => setSide(v => v === "people" ? "" : "people")} title="People and meeting link" aria-label="People and meeting link"><Icon name="users" size={20} />{hands.size > 0 && <em className="call-badge">✋{hands.size}</em>}</button>}
        {!min && <button className={"call-btn" + (menu ? " on" : "")} onClick={() => setMenu(m => !m)} title="Microphone and camera" aria-label="Microphone and camera"><Icon name="settings-2" size={20} /></button>}
        <button className="call-btn end" onClick={() => chat.hangUp(waiting && !!a.dm)} title="Leave call" aria-label="Leave call"><Icon name="phone-off" size={20} /></button>
      </footer>
    </div>
  );
}

function IncomingCard() {
  const chat = useChat()!;
  const i = chat.incoming!;
  useTone(isDnd() ? null : "ring");
  const group = i.title !== i.name ? i.title : "";
  useAnnounce(i.media === "screen" ? `${i.name} wants to share a screen with you` : group ? `${i.name} is starting a ${i.media === "video" ? "video " : ""}meeting in ${group}` : `${i.name} is ${i.media === "video" ? "video " : ""}calling you`, !isDnd());
  return (
    <div className="call-in" role="alertdialog" aria-label={`${i.name} is calling`}>
      <Avatar name={i.name} username={i.from} photo="c" size={52} round />
      <div className="call-in-t">
        <b>{i.name}</b>
        <span>{i.media === "video" ? "Video call" : i.media === "screen" ? "Wants to share a screen" : "Voice call"}{i.title !== i.name ? ` · ${i.title}` : ""}</span>
      </div>
      <button className="call-btn end" onClick={() => chat.decline()} title="Decline" aria-label="Decline"><Icon name="phone-off" size={20} /></button>
      <button className="call-btn ok" onClick={() => chat.accept()} title="Answer" aria-label="Answer"><Icon name={i.media === "video" ? "video" : "phone"} size={20} /></button>
    </div>
  );
}

export default function CallLayer() {
  const chat = useChat();
  if (!chat) return null;
  return (
    <>
      {chat.active && <ActiveCallView key={chat.active.call_id} />}
      {chat.incoming && !chat.active && <IncomingCard />}
    </>
  );
}
