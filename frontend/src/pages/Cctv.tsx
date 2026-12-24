// CCTV: camera grid, full camera view (H.264 with sound) and a full-screen wall for TVs. One page, one look; /cctv?wall=1 opens the wall.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { Camera, ChevronLeft, ChevronRight, Download, LayoutGrid, Maximize, Mic, Pencil, RefreshCw, Volume2, VolumeX, X } from "lucide-react";
import type HlsType from "hls.js";
import { api, svc } from "../api";
import { Modal, PageHeader, Skeleton, useDialogFocus } from "../components/ui";
import { useApp } from "../store";
import "../cctv.css";

interface Cam { ch: number; name: string; mic?: boolean; nvr_name?: string }
type Mode = "auto" | "hd" | "eco";
// the first request waits on the server until the camera has sent two pieces
const LOAD = { default: { maxTimeToFirstByteMs: 18000, maxLoadTimeMs: 25000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 4, retryDelayMs: 700, maxRetryDelayMs: 4000 } } };
type State = "loading" | "ok" | "err";
const MODES: { id: Mode; label: string; tip: string }[] = [
  { id: "auto", label: "Auto", tip: "Best quality in the office, data saver when you are away" },
  { id: "hd", label: "Best", tip: "Full resolution everywhere" },
  { id: "eco", label: "Data saver", tip: "Uses very little mobile data" },
];
const store = (k: string, v?: string) => {
  try { if (v !== undefined) localStorage.setItem(k, v); return localStorage.getItem(k) || ""; } catch { return ""; }
};

function ModeSwitch({ mode, onPick }: { mode: Mode; onPick: (m: Mode) => void }) {
  return (
    <div className="cv-seg" role="group" aria-label="Picture quality">
      {MODES.map(m => <button key={m.id} type="button" title={m.tip} aria-pressed={mode === m.id} className={mode === m.id ? "on" : ""} onClick={() => onPick(m.id)}>{m.label}</button>)}
    </div>
  );
}

/** One moving preview tile. It starts a little after its neighbours and reconnects by itself. */
function Tile({ cam, index, eco, paused, onOpen }: { cam: Cam; index: number; eco: boolean; paused: boolean; onOpen: () => void }) {
  const [state, setState] = useState<State>("loading");
  const [nonce, setNonce] = useState(0);
  const tries = useRef(0);
  const timer = useRef(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (paused) { setNonce(0); return; }
    setState("loading");
    const t = window.setTimeout(() => setNonce(Date.now()), Math.min(index * 90, 1200));
    return () => { clearTimeout(t); clearTimeout(timer.current); };
  }, [paused, eco, index]);
  useEffect(() => {           // the service ends a tile's stream after 5 minutes, so that forgotten ones don't pile up: change over just before
    if (paused || state !== "ok") return;
    const t = window.setTimeout(() => setNonce(Date.now()), 280000);
    return () => clearTimeout(t);
  }, [paused, state, nonce]);
  const again = () => {
    if (pausedRef.current) return;
    tries.current += 1; setState("err"); clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { if (!pausedRef.current) setNonce(Date.now()); }, Math.min(15000, 2000 * tries.current));
  };
  return (
    <button type="button" className={`cv-tile is-${paused ? "paused" : state}`} data-ch={cam.ch} onClick={onOpen} aria-label={`Open ${cam.name}`}>
      {nonce > 0 && <img src={svc("cctv", `mjpeg/${cam.ch}?q=${eco ? "eco" : "sub"}&t=${nonce}`)} alt="" decoding="async"
        onLoad={() => { tries.current = 0; setState("ok"); }} onError={again} />}
      {!paused && state !== "ok" && <span className="cv-note">{state === "err" ? "Reconnecting" : "Connecting"}</span>}
      <span className="cv-name"><i aria-hidden="true" />{cam.name}{cam.mic && <Mic size={13} aria-label="Has a microphone" />}</span>
    </button>
  );
}

let lastOpen = 0;
/** The live picture of one camera: video with sound in one-second pieces (HLS), which passes proxies and phone networks. Moving pictures if a browser can't play it. */
function LiveView({ cam, eco, sound, onMute, onSlow }: { cam: Cam; eco: boolean; sound: boolean; onMute: () => void; onSlow: () => void }) {
  const [state, setState] = useState<State>("loading");
  const [nonce, setNonce] = useState(() => Date.now());
  const [pictures, setPictures] = useState(false);
  const vid = useRef<HTMLVideoElement>(null);
  const retry = useRef(0); const stallT = useRef(0); const stalls = useRef<number[]>([]); const fails = useRef(0); const cbFail = useRef<() => void>(() => undefined);
  const cb = useRef({ onMute, onSlow }); cb.current = { onMute, onSlow };
  const reload = useCallback(() => { setState("loading"); setNonce(Date.now()); }, []);
  useEffect(() => () => { clearTimeout(retry.current); clearTimeout(stallT.current); }, []);
  useEffect(() => {
    const v = vid.current; if (!v || pictures) return;
    const src = svc("cctv", `hls/${cam.ch}/${eco ? "eco" : "hd"}/index.m3u8`);
    let hls: HlsType | undefined, gone = false;
    const quick = Date.now() - lastOpen < 2500; lastOpen = Date.now();
    const wait = window.setTimeout(() => { import("hls.js/light").then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) { v.src = src; return; }        // older iPhones play it by themselves
      const h = hls = new Hls({ enableWorker: false, liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 7, maxLiveSyncPlaybackRate: 1.3, backBufferLength: 8, manifestLoadPolicy: LOAD, playlistLoadPolicy: LOAD, fragLoadPolicy: LOAD });
      h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) cbFail.current(); });
      h.loadSource(src); h.attachMedia(v);
    }).catch(() => { if (!gone) cbFail.current(); }); }, quick ? 800 : 0);              // stepping quickly through the cameras must not start each one
    return () => { gone = true; clearTimeout(wait); hls?.destroy(); v.removeAttribute("src"); v.load(); };
  }, [cam.ch, eco, nonce, pictures]);
  useEffect(() => {           // still nothing after 20 s: ask for the lighter stream (Auto only) and try again
    if (state === "ok") return;
    const t = window.setTimeout(() => { cb.current.onSlow(); cbFail.current(); }, 20000);
    return () => clearTimeout(t);
  }, [state, nonce, reload]);
  const keepPlaying = useCallback(() => {   // a browser may pause a video when sound comes on without a tap: carry on muted
    const v = vid.current;
    if (v?.paused) v.play().catch(() => { v.muted = true; cb.current.onMute(); v.play().catch(() => undefined); });
  }, []);
  useEffect(() => { const t = window.setTimeout(keepPlaying, 60); return () => clearTimeout(t); }, [sound, keepPlaying]);
  const onWaiting = () => {   // only a wait of more than 2.5 s counts; tiny waits are normal at the live edge
    clearTimeout(stallT.current);
    stallT.current = window.setTimeout(() => {
      const now = Date.now(); stalls.current = [...stalls.current.filter(x => now - x < 60000), now];
      if (stalls.current.length >= 3) { stalls.current = []; cb.current.onSlow(); }
    }, 2500);
  };
  const failed = () => {
    setState("err"); clearTimeout(retry.current);
    retry.current = window.setTimeout(() => { fails.current += 1; if (fails.current >= 2) setPictures(true); reload(); }, 1500);
  };
  cbFail.current = failed;
  return (
    <div className="cv-stage">
      {state !== "ok" && <img className="cv-pic" src={svc("cctv", `mjpeg/${cam.ch}?q=${eco ? "eco" : "sub"}&t=${nonce}`)} alt="" decoding="async" />}
      {pictures
        ? <img key={nonce} className={`cv-pic live ${state === "ok" ? "ready" : ""}`} src={svc("cctv", `mjpeg/${cam.ch}?q=${eco ? "sub" : "main"}&t=${nonce}`)} alt={cam.name} decoding="async" onLoad={() => setState("ok")} onError={failed} />
        : <video ref={vid} key={nonce} className={`cv-pic live ${state === "ok" ? "ready" : ""}`} aria-label={cam.name} autoPlay playsInline muted={!sound}
          onCanPlay={keepPlaying} onPlaying={() => { clearTimeout(stallT.current); fails.current = 0; setState("ok"); }} onWaiting={onWaiting} onEnded={reload} onError={() => { if (vid.current?.getAttribute("src")) failed(); }} />}
      {state !== "ok" && <span className="cv-badge">{state === "err" ? "Reconnecting" : "Loading full picture"}</span>}
    </div>
  );
}

function Viewer({ cams, cam, eco, mode, onMode, onStep, onPick, onSlow, onClose }: { cams: Cam[]; cam: Cam; eco: boolean; mode: Mode; onMode: (m: Mode) => void; onStep: (d: number) => void; onPick: (c: Cam) => void; onSlow: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState(false);
  const [round, setRound] = useState(0);
  useDialogFocus(box, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "ArrowLeft") onStep(-1); else if (e.key === "ArrowRight") onStep(1); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onStep]);
  useEffect(() => { box.current?.querySelector(".cv-strip .on")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [cam.ch]);
  const full = () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined); else box.current?.requestFullscreen?.().catch(() => undefined); };
  return createPortal(
    <div className="cv-viewer" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={cam.name}>
      <header>
        <button type="button" className="cv-ib" onClick={onClose} aria-label="Close" title="Close (Esc)"><X size={20} /></button>
        <div className="cv-title"><b>{cam.name}</b><small>{eco ? "Data saver" : "Full resolution"}, camera {cam.ch}</small></div>
        <ModeSwitch mode={mode} onPick={onMode} />
        {cam.mic && <button type="button" className={`cv-ib ${sound ? "on" : ""}`} aria-pressed={sound} aria-label="Sound" onClick={() => setSound(v => !v)} title={sound ? "Turn sound off" : "Listen to this camera"}>{sound ? <Volume2 size={19} /> : <VolumeX size={19} />}</button>}
        <a className="cv-ib" href={svc("cctv", `snap/${cam.ch}`)} download={`${cam.name}.jpg`} aria-label="Save a picture" title="Save a picture"><Download size={19} /></a>
        <button type="button" className="cv-ib" onClick={() => setRound(r => r + 1)} aria-label="Reload" title="Reload the picture"><RefreshCw size={18} /></button>
        <button type="button" className="cv-ib cv-wide" onClick={full} aria-label="Full screen" title="Full screen"><Maximize size={18} /></button>
      </header>
      <div className="cv-main">
        <LiveView key={`${cam.ch}-${eco}-${round}`} cam={cam} eco={eco} sound={sound && !!cam.mic} onMute={() => setSound(false)} onSlow={onSlow} />
        <button type="button" className="cv-step prev" onClick={() => onStep(-1)} aria-label="Previous camera" title="Previous camera (←)"><ChevronLeft size={26} /></button>
        <button type="button" className="cv-step next" onClick={() => onStep(1)} aria-label="Next camera" title="Next camera (→)"><ChevronRight size={26} /></button>
      </div>
      <nav className="cv-strip" aria-label="Cameras">
        {cams.map(c => <button key={c.ch} type="button" className={c.ch === cam.ch ? "on" : ""} aria-current={c.ch === cam.ch} onClick={() => onPick(c)}><img src={svc("cctv", `snap/${c.ch}`)} alt="" loading="lazy" decoding="async" /><span>{c.name}</span></button>)}
      </nav>
    </div>, document.body);
}

/** Every camera edge to edge, sized to fit the screen. The bar hides after a few seconds. */
function Wall({ cams, eco, paused, onOpen, onClose }: { cams: Cam[]; eco: boolean; paused: boolean; onOpen: (c: Cam) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  const [idle, setIdle] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useDialogFocus(box, onClose, !paused);
  useEffect(() => {
    const fit = () => {
      const W = innerWidth, H = innerHeight, n = cams.length || 1; let best = 1, bw = 0;
      for (let c = 1; c <= n; c++) { const w = Math.min(W / c, (H / Math.ceil(n / c)) * 16 / 9); if (w > bw + .5) { bw = w; best = c; } }
      setCols(best);
    };
    fit(); addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [cams.length]);
  useEffect(() => {
    let t = 0; const wake = () => { setIdle(false); clearTimeout(t); t = window.setTimeout(() => setIdle(true), 4000); };
    const evs = ["pointermove", "pointerdown", "keydown"] as const; evs.forEach(e => addEventListener(e, wake, { passive: true })); wake();
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    let lock: { release: () => Promise<void> } | undefined, alive = true;
    const awake = () => { if (!document.hidden) (navigator as Navigator & { wakeLock?: { request: (k: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").then(l => { if (!alive) { l.release().catch(() => undefined); return; } lock?.release().catch(() => undefined); lock = l; }).catch(() => undefined); };
    awake(); document.addEventListener("visibilitychange", awake);
    return () => { alive = false; clearTimeout(t); clearInterval(clock); evs.forEach(e => removeEventListener(e, wake)); document.removeEventListener("visibilitychange", awake); lock?.release().catch(() => undefined); };
  }, []);
  return createPortal(
    <div className={`cv-wall ${idle ? "idle" : ""}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Camera wall">
      <div className="cv-wallgrid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {cams.map((c, i) => <Tile key={c.ch} cam={c} index={i} eco={eco} paused={paused} onOpen={() => onOpen(c)} />)}
      </div>
      <div className="cv-wallbar">
        <b>{now.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</b>
        <button type="button" className="cv-ib" onClick={() => document.fullscreenElement ? document.exitFullscreen?.().catch(() => undefined) : document.documentElement.requestFullscreen?.().catch(() => undefined)} aria-label="Full screen" title="Full screen"><Maximize size={18} /></button>
        <button type="button" className="cv-ib" onClick={onClose} aria-label="Leave the wall" title="Leave the wall (Esc)"><X size={20} /></button>
      </div>
    </div>, document.body);
}

function Names({ cams, onClose, onSaved }: { cams: Cam[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp();
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(cams.map(c => [String(c.ch), c.name])));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.put("/api/live/cctv/names", { names }); toast("Camera names saved"); onSaved(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Camera names" onClose={onClose} width={560} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving" : "Save names"}</button></>}>
      <p className="faint" style={{ marginTop: 0 }}>Shown everywhere in the dashboard. Leave a name empty to use the recorder's own name.</p>
      <div className="cv-names">
        {cams.map(c => (
          <label key={c.ch}><img src={svc("cctv", `snap/${c.ch}`)} alt="" loading="lazy" decoding="async" /><span>Camera {c.ch}</span>
            <input className="input" value={names[String(c.ch)] ?? ""} placeholder={c.nvr_name} onChange={e => setNames({ ...names, [String(c.ch)]: e.target.value })} /></label>
        ))}
      </div>
    </Modal>
  );
}

export default function Cctv() {
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const [cams, setCams] = useState<Cam[] | null>(null);
  const [error, setError] = useState("");
  const [canRename, setCanRename] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [size, setSize] = useState(() => store("ga-cctv-size") || "m");
  const [mode, setMode] = useState<Mode>(() => { const m = store("ga-cctv-mode"); return m === "hd" || m === "eco" ? m : "auto"; });
  const [office, setOffice] = useState<boolean | null>(null);
  const [slow, setSlow] = useState(false);
  const [visible, setVisible] = useState(!document.hidden);
  const wall = params.get("wall") === "1" || params.get("tv") === "1";
  const open = cams?.find(c => String(c.ch) === params.get("cam")) || null;
  const eco = mode === "eco" || (mode === "auto" && (office === false || slow));

  const go = useCallback((next: Record<string, string | null>, replace = false) => setParams(p => {
    const n = new URLSearchParams(p); Object.entries(next).forEach(([k, v]) => v === null ? n.delete(k) : n.set(k, v)); return n;
  }, { replace }), [setParams]);
  const load = useCallback(() => {
    setError("");
    api.get<{ cameras: Cam[]; can_rename?: boolean }>("/api/live/cctv/cameras").then(d => { setCams(d.cameras); setCanRename(!!d.can_rename); }).catch((e: Error) => { setError(e.message || "The cameras could not be loaded."); setCams([]); });
  }, []);
  useEffect(load, [load]);
  useEffect(() => { fetch(svc("cctv", "api/net")).then(r => r.json()).then(d => setOffice(!!d.office)).catch(() => setOffice(false)); }, []);
  useEffect(() => { const f = () => setVisible(!document.hidden); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);

  const pickMode = (m: Mode) => { setMode(m); setSlow(false); store("ga-cctv-mode", m); };
  const pickSize = (s: string) => { setSize(s); store("ga-cctv-size", s); };
  const onSlow = useCallback(() => { if (mode === "auto" && !eco) { setSlow(true); toast("Slow connection: switched to data saver"); } }, [mode, eco, toast]);
  const step = useCallback((d: number) => { if (cams?.length && open) { const i = cams.findIndex(c => c.ch === open.ch); go({ cam: String(cams[(i + d + cams.length) % cams.length].ch) }, true); } }, [cams, open, go]);
  const ready = office !== null || mode !== "auto";
  const where = mode !== "auto" ? "" : office === null ? "" : office ? "You are on the office connection." : "You are away from the office.";

  return (
    <div className="page">
      <PageHeader title="CCTV" icon="camera" color={["#0ea5e9", "#0369a1"]}
        sub={cams?.length ? `${cams.length} cameras. ${eco ? "Data saver is on." : "Full quality."} ${where}` : undefined}
        actions={<div className="cv-actions">
          <ModeSwitch mode={mode} onPick={pickMode} />
          <div className="cv-seg cv-sizes" role="group" aria-label="Tile size">
            {[["s", "Small"], ["m", "Medium"], ["l", "Large"]].map(([k, l]) => <button key={k} type="button" aria-pressed={size === k} className={size === k ? "on" : ""} onClick={() => pickSize(k)}>{l}</button>)}
          </div>
          {canRename && !!cams?.length && <button type="button" className="btn sm" onClick={() => setRenaming(true)}><Pencil size={14} /> Rename</button>}
          {!!cams?.length && <button type="button" className="btn sm primary" onClick={() => go({ wall: "1" })}><LayoutGrid size={14} /> Wall</button>}
        </div>} />
      {error ? <div className="glass empty err"><p>{error}</p><button type="button" className="btn sm" onClick={load}>Try again</button></div>
        : !cams || !ready ? <Skeleton cards={6} />
          : !cams.length ? <div className="glass empty"><Camera size={28} /><p>No cameras are connected yet.</p></div>
            : <div className={`cv-grid ${size}`}>{cams.map((c, i) => <Tile key={c.ch} cam={c} index={i} eco={eco} paused={!visible || !!open || wall || renaming} onOpen={() => go({ cam: String(c.ch) })} />)}</div>}
      {wall && !!cams?.length && ready && <Wall cams={cams} eco={eco} paused={!visible || !!open} onOpen={c => go({ cam: String(c.ch) })} onClose={() => go({ wall: null, tv: null })} />}
      {open && cams && ready && visible && <Viewer cams={cams} cam={open} eco={eco} mode={mode} onMode={pickMode} onStep={step} onPick={c => go({ cam: String(c.ch) }, true)} onSlow={onSlow} onClose={() => go({ cam: null }, true)} />}
      {renaming && cams && <Names cams={cams} onClose={() => setRenaming(false)} onSaved={() => { setRenaming(false); load(); }} />}
    </div>
  );
}
