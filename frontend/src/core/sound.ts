// Unified Web Audio sound engine for the NEXUS-GRID dashboard.
// Synthesizes crisp, short (<= 150 ms) tones with smooth gain envelopes — no audio files, no clipping.
// Master On/Off + Volume live in localStorage ("ga-sound"). Automatically unlocks on the first user gesture
// and stays silent during Quiet mode / Do Not Disturb (unless previewing via Test button or critical breakthrough).

export type SoundName = "notify" | "alert" | "success" | "toggle" | "kilo" | "message";

export interface SoundPrefs {
  enabled: boolean;
  volume: number; // 0..1
}

export interface SoundMeta {
  id: SoundName;
  label: string;
  desc: string;
  durationMs: number;
}

export const SOUND_CATALOG: SoundMeta[] = [
  { id: "notify", label: "Notification", desc: "Soft two-note chime for notices and updates", durationMs: 130 },
  { id: "alert", label: "Alert", desc: "Crisp attention pulse for critical warnings", durationMs: 145 },
  { id: "success", label: "Success", desc: "Warm ascending cue when a task or ticket finishes", durationMs: 140 },
  { id: "toggle", label: "Toggle", desc: "Subtle tactile tick for switches and controls", durationMs: 45 },
  { id: "kilo", label: "KILO", desc: "Friendly chirp when KILO responds", durationMs: 120 },
  { id: "message", label: "Message", desc: "Gentle two-note blip for incoming chat messages", durationMs: 110 },
];

const LS_KEY = "ga-sound";
const DEF_PREFS: SoundPrefs = { enabled: true, volume: 0.7 };

let ctx: AudioContext | null = null;
let unlockBound = false;

function clampVol(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return DEF_PREFS.volume;
  return Math.max(0, Math.min(1, n));
}

export function getSoundPrefs(): SoundPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    return {
      enabled: raw.enabled !== false,
      volume: raw.volume === undefined ? DEF_PREFS.volume : clampVol(raw.volume),
    };
  } catch {
    return { ...DEF_PREFS };
  }
}

export function saveSoundPrefs(patch: Partial<SoundPrefs>): SoundPrefs {
  const cur = getSoundPrefs();
  const next: SoundPrefs = {
    enabled: patch.enabled === undefined ? cur.enabled : !!patch.enabled,
    volume: patch.volume === undefined ? cur.volume : clampVol(patch.volume),
  };
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("ga-sound-sync", { detail: next }));
  }
  return next;
}

/** Check Quiet mode / Do Not Disturb directly from localStorage to avoid circular imports. */
export function isQuietActive(allowCritThrough = false): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem("ga-notify") || "{}");
    const dnd = Number(raw.dnd || 0);
    const critThrough = raw.critThrough !== false;
    let inQuiet = false;
    if (raw.quiet?.on) {
      const toMins = (t: string) => {
        const [h, m] = String(t || "0:0").split(":").map(Number);
        return (h || 0) * 60 + (m || 0);
      };
      const d = new Date();
      const now = d.getHours() * 60 + d.getMinutes();
      const a = toMins(raw.quiet.from || "22:00");
      const b = toMins(raw.quiet.to || "07:00");
      inQuiet = a <= b ? now >= a && now < b : now >= a || now < b;
    }
    const muted = dnd === -1 || dnd > Date.now() || inQuiet;
    if (muted && allowCritThrough && critThrough) return false;
    return muted;
  } catch {
    return false;
  }
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    if (!ctx || ctx.state === "closed") ctx = new AC();
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
}

/** Bind a lightweight one-time unlock listener on the first user gesture so audio is never late or blocked. */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  if (ctx && ctx.state === "running") return;
  if (unlockBound) return;
  unlockBound = true;
  const handle = () => {
    const c = ensureContext();
    if (c && c.state === "running") {
      window.removeEventListener("pointerdown", handle, true);
      window.removeEventListener("keydown", handle, true);
      window.removeEventListener("touchstart", handle, true);
      unlockBound = false;
    }
  };
  window.addEventListener("pointerdown", handle, { capture: true, passive: true });
  window.addEventListener("keydown", handle, { capture: true, passive: true });
  window.addEventListener("touchstart", handle, { capture: true, passive: true });
}

function tone(
  c: AudioContext,
  masterGain: number,
  opts: {
    type?: OscillatorType;
    f0: number;
    f1?: number;
    start: number; // offset in sec from ctx.currentTime
    dur: number;   // duration in sec
    peak: number;  // relative 0..1 before masterGain
  },
): void {
  const t0 = c.currentTime + opts.start;
  const t1 = t0 + opts.dur;
  const attack = Math.min(0.008, opts.dur * 0.25);
  const peak = Math.max(0.0005, Math.min(0.28, opts.peak * masterGain));

  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = opts.type || "sine";
  osc.frequency.setValueAtTime(opts.f0, t0);
  if (opts.f1 && opts.f1 !== opts.f0) {
    osc.frequency.exponentialRampToValueAtTime(opts.f1, t1);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t1);

  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(t0);
  osc.stop(t1 + 0.005);
}

/** Play a named synthesized UI sound. Silent when master is off, volume is 0, or Quiet mode/DND is active. */
export function playSound(name: SoundName, opts?: { force?: boolean; allowCritThrough?: boolean }): boolean {
  const prefs = getSoundPrefs();
  if (!opts?.force) {
    if (!prefs.enabled || prefs.volume <= 0.001) return false;
    if (isQuietActive(!!opts?.allowCritThrough)) return false;
  }
  const master = Math.max(0.05, opts?.force ? Math.max(0.35, prefs.volume) : prefs.volume);
  const c = ensureContext();
  if (!c) return false;

  try {
    switch (name) {
      case "notify":
        tone(c, master, { type: "sine", f0: 587.33, start: 0, dur: 0.065, peak: 0.14 });
        tone(c, master, { type: "sine", f0: 880, start: 0.055, dur: 0.075, peak: 0.12 });
        break;
      case "alert":
        tone(c, master, { type: "triangle", f0: 740, start: 0, dur: 0.06, peak: 0.18 });
        tone(c, master, { type: "triangle", f0: 587.33, start: 0.075, dur: 0.07, peak: 0.16 });
        break;
      case "success":
        tone(c, master, { type: "sine", f0: 523.25, start: 0, dur: 0.055, peak: 0.13 });
        tone(c, master, { type: "sine", f0: 659.25, start: 0.045, dur: 0.055, peak: 0.12 });
        tone(c, master, { type: "sine", f0: 783.99, start: 0.085, dur: 0.055, peak: 0.11 });
        break;
      case "toggle":
        tone(c, master, { type: "sine", f0: 460, f1: 620, start: 0, dur: 0.045, peak: 0.1 });
        break;
      case "kilo":
        tone(c, master, { type: "triangle", f0: 660, f1: 990, start: 0, dur: 0.055, peak: 0.11 });
        tone(c, master, { type: "sine", f0: 1174.66, start: 0.055, dur: 0.06, peak: 0.09 });
        break;
      case "message":
        tone(c, master, { type: "sine", f0: 698.46, start: 0, dur: 0.05, peak: 0.11 });
        tone(c, master, { type: "sine", f0: 880, start: 0.045, dur: 0.065, peak: 0.09 });
        break;
    }
    return true;
  } catch {
    return false;
  }
}

// Install gesture unlock automatically when imported in the browser.
if (typeof window !== "undefined") {
  unlockAudio();
}
