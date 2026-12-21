// NEXUS-GRID calls — voice, video, screen share and group meetings on LiveKit (21 Dec 2026). Lives in the dashboard shell, so a
// call keeps going while you move between pages; it shrinks to a small floating window. Incoming calls ring on every page.
import { useEffect, useRef, useState } from "react";
import { ConnectionState, LocalParticipant, LocalVideoTrack, Participant, RemoteParticipant, Room, RoomEvent, Track, VideoPresets } from "livekit-client";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/bits";
import { isDnd, useChat } from "./ChatStore";

// ------------------------------------------------------------------ simple tones (no sound files)
function useTone(kind: "ring" | "back" | null) {
  useEffect(() => {
    if (!kind) return;
    let ctx: AudioContext | null = null;
    try { ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { return; }
    const beep = () => {
      if (!ctx) return;
      const freqs = kind === "ring" ? [880, 660] : [440];
      freqs.forEach((f, i) => {
        const o = ctx!.createOscillator(), g = ctx!.createGain();
        o.frequency.value = f; o.type = "sine"; g.gain.value = kind === "ring" ? 0.12 : 0.05;
        o.connect(g); g.connect(ctx!.destination);
        const t = ctx!.currentTime + i * 0.35; o.start(t); o.stop(t + (kind === "ring" ? 0.3 : 1.0));
      });
    };
    beep();
    const id = setInterval(beep, kind === "ring" ? 1600 : 3000);
    return () => { clearInterval(id); ctx?.close().catch(() => undefined); };
  }, [kind]);
}

function Tile({ p, screen, big, onPin, pinned }: { p: Participant; screen?: boolean; big?: boolean; onPin?: () => void; pinned?: boolean }) {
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
      {track ? <video ref={ref} autoPlay playsInline muted={p instanceof LocalParticipant} className={p instanceof LocalParticipant && !screen ? "mirror" : ""} />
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
  const audioBox = useRef<HTMLDivElement>(null);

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

  useEffect(() => chat.onCallEvent((rid, e) => {       // the other side declined
    if (rid === a.room && e.call_id === a.call_id && e.action === "decline" && a.dm && !joinedOther.current) { setErr(`${e.name} declined the call.`); setTimeout(() => chat.hangUp(), 1500); }
  }), [chat, a]);

  const waiting = a.outgoing && !joinedOther.current && room.remoteParticipants.size === 0;
  useTone(waiting && a.dm && state === "connected" ? "back" : null);

  const lp = room.localParticipant;
  const parts: Participant[] = [lp, ...Array.from(room.remoteParticipants.values()) as RemoteParticipant[]];
  const screens = parts.filter(p => { const s = p.getTrackPublication(Track.Source.ScreenShare); return s && !s.isMuted; });
  const micOn = lp.isMicrophoneEnabled, camOn = lp.isCameraEnabled, scrOn = lp.isScreenShareEnabled;
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const toggle = (f: () => Promise<unknown>, what: string) => f().then(() => bump(x => x + 1)).catch(e => setErr(`${what}: ${(e as Error).message}`));

  return (
    <div ref={wrap} className={"call-wrap" + (min ? " min" : "")} role="dialog" aria-label="Call">
      <div ref={audioBox} hidden />
      <header className="call-h">
        <span className="call-dot" data-s={state} />
        <b>{a.title}</b>
        <span className="call-sub">{waiting ? (a.dm ? "Ringing…" : "Waiting for others to join…") : state === "connected" ? `${mmss} · ${parts.length} in call` : state}</span>
        <span className="sp" />
        {!min && <button className="ib" onClick={full} title="Full screen"><Icon name="fullscreen" size={16} /></button>}
        <button className="ib" onClick={() => setMin(m => !m)} title={min ? "Make bigger" : "Make smaller (keep working)"}><Icon name={min ? "maximize" : "minimize"} size={16} /></button>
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
        const stage = screens.length ? screens.map(p => <Tile key={"s" + p.identity} p={p} screen big />) : pinnedP ? [<Tile key={"p" + pinnedP.identity} p={pinnedP} big pinned onPin={() => setPin("")} />] : [];
        const rest = pinnedP && !screens.length ? parts.filter(p => p !== pinnedP) : parts;
        return <div className={"call-stage" + (stage.length ? " has-screen" : "")}>
          {stage}
          <div className="call-grid" data-n={Math.min(rest.length, 9)}>
            {rest.map(p => <Tile key={p.identity} p={p} big={!stage.length && parts.length <= 2 && p !== lp} onPin={parts.length > 1 ? () => setPin(p.identity) : undefined} />)}
          </div>
        </div>;
      })()}
      <footer className="call-bar">
        <button className={"call-btn" + (micOn ? "" : " off")} onClick={() => toggle(() => lp.setMicrophoneEnabled(!micOn), "Microphone")} title={micOn ? "Mute" : "Unmute"}><Icon name={micOn ? "mic" : "mic-off"} size={20} /></button>
        <button className={"call-btn" + (camOn ? "" : " off")} onClick={() => toggle(() => lp.setCameraEnabled(!camOn), "Camera")} title={camOn ? "Camera off" : "Camera on"}><Icon name={camOn ? "video" : "video-off"} size={20} /></button>
        {camOn && multiCam && <button className="call-btn" onClick={flip} title="Switch camera"><Icon name="switch-camera" size={20} /></button>}
        {"getDisplayMedia" in (navigator.mediaDevices || {}) && <button className={"call-btn" + (scrOn ? " on" : "")} onClick={() => toggle(() => lp.setScreenShareEnabled(!scrOn, { audio: true }), "Screen share")} title={scrOn ? "Stop sharing" : "Share your screen"}><Icon name="monitor" size={20} /></button>}
        {!min && <button className={"call-btn" + (menu ? " on" : "")} onClick={() => setMenu(m => !m)} title="Devices and people"><Icon name="settings-2" size={20} /></button>}
        <button className="call-btn end" onClick={() => chat.hangUp(waiting && !!a.dm)} title="Leave call"><Icon name="phone-off" size={20} /></button>
      </footer>
    </div>
  );
}

function IncomingCard() {
  const chat = useChat()!;
  const i = chat.incoming!;
  useTone(isDnd() ? null : "ring");
  return (
    <div className="call-in" role="alertdialog" aria-label={`${i.name} is calling`}>
      <Avatar name={i.name} username={i.from} photo="c" size={52} round />
      <div className="call-in-t">
        <b>{i.name}</b>
        <span>{i.media === "video" ? "Video call" : i.media === "screen" ? "Wants to share a screen" : "Voice call"}{i.title !== i.name ? ` · ${i.title}` : ""}</span>
      </div>
      <button className="call-btn end" onClick={() => chat.decline()} title="Decline"><Icon name="phone-off" size={20} /></button>
      <button className="call-btn ok" onClick={() => chat.accept()} title="Answer"><Icon name={i.media === "video" ? "video" : "phone"} size={20} /></button>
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
