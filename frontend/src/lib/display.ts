// Refresh-rate awareness. Measures the real display rate (60, 90, 120, 144 Hz …) and paces the dashboard to it:
//  • ambient canvas animations run at an even divisor of the refresh rate (e.g. 30 fps on 60 Hz, 40 or 60 fps on 120 Hz) — no uneven "judder" like 24 fps on 60 Hz
//  • html[data-hz] / --hz / --frame let CSS adapt; weaker devices or "Smoothness: Lite" lighten blur so 60 Hz stays at 60
//  • users can also lock refresh-rate target (Auto, 60Hz, 90Hz, 120Hz, Lite) in Settings
import { inLauncher, launcher, onLauncherEvent } from "./launcher";
const KEY = "ga-perf";                      // "" | "auto" · "60" · "90" · "120" · "lite"
export type PerfMode = "auto" | "60" | "90" | "120" | "lite";

let hz = 60, detectedHz = 60, measuring = false;
const root = () => document.documentElement;

function snap(v: number) { const c = [24, 30, 48, 50, 60, 75, 90, 100, 120, 144, 165, 180, 240]; return c.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a); }

export function getPerfMode(): PerfMode {
  try {
    const raw = localStorage.getItem(KEY) || "";
    if (raw === "60" || raw === "90" || raw === "120" || raw === "lite") return raw;
  } catch { /* none */ }
  return "auto";
}

export function measureHz(): Promise<number> {
  if (measuring) return Promise.resolve(hz); measuring = true;
  return new Promise(res => {
    const d: number[] = []; let last = 0, n = 0;
    const step = (t: number) => {
      if (document.hidden) { measuring = false; res(hz); return; }
      if (last) d.push(t - last); last = t;
      if (++n < 46) requestAnimationFrame(step);
      else {
        d.shift(); d.sort((a, b) => a - b); const med = d[Math.floor(d.length / 2)] || 16.7;     // median ignores hiccups
        measuring = false;
        detectedHz = Math.max(60, snap(1000 / med));
        apply();
        res(hz);
      }
    };
    requestAnimationFrame(step);
  });
}

function lite(): boolean {
  if (getPerfMode() === "lite") return true;
  if (getPerfMode() !== "auto") return false;
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return !!(n.connection?.saveData || (n.deviceMemory && n.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2));
}

function apply() {
  const mode = getPerfMode();
  hz = mode === "60" ? 60 : mode === "90" ? 90 : mode === "120" ? 120 : detectedHz;
  const r = root();
  r.dataset.hz = String(hz);
  r.dataset.perfMode = mode;
  r.style.setProperty("--hz", String(hz));
  r.style.setProperty("--frame", (1000 / hz).toFixed(2) + "ms");
  r.dataset.perf = lite() ? "lite" : "full";
  r.classList.toggle("ga-hi", hz >= 90 && !lite());
  window.dispatchEvent(new CustomEvent("ga-hz-change", { detail: { hz, mode } }));
}

/** Pick the animation rate that evenly divides the display rate, closest to (and not above) what was asked for. */
export function fpsFor(want: number): number {
  let best = hz, bd = 1e9;
  for (let k = 1; k <= 12; k++) { const f = hz / k; if (f > want * 1.34) continue; const dd = Math.abs(f - want); if (dd < bd) { bd = dd; best = f; } }
  return lite() ? Math.min(best, hz / Math.ceil(hz / 30)) : best;
}
/** True when it is time to draw the next ambient frame (half-frame tolerance, so jitter never skips a whole beat). */
export function frameDue(now: number, last: number, fps: number): boolean { return now - last >= 1000 / fps - 500 / hz; }
export const getHz = () => hz;
export const isLite = lite;
export function setPerf(v: "" | "lite" | PerfMode) {
  try {
    if (!v || v === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch { /* none */ }
  apply();
  syncPhone();
}

/** In the NEXUS-GRID Android app: ask the phone for the matching screen mode (Android keeps many apps at 60 Hz unless asked), then re-measure. */
function syncPhone() {
  if (!inLauncher()) return;
  launcher("display", { mode: getPerfMode() }).catch(() => undefined);
}

let started = false;
export function startDisplay() {
  if (started) return; started = true; apply();
  const w = window as unknown as Record<string, unknown>; w.GA_FPS = fpsFor; w.GA_DUE = frameDue; w.GA_HZ = getHz;
  const again = () => { setTimeout(() => { measureHz(); }, 400); };
  measureHz();
  if (inLauncher()) { syncPhone(); onLauncherEvent("display-changed", again); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) again(); });
  // dragging the window to a monitor with a different pixel ratio / rate
  const mq = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => { again(); mq(); }, { once: true }); mq();
  addEventListener("resize", (() => { let t = 0; return () => { clearTimeout(t); t = window.setTimeout(again, 1200); }; })());
  try { (navigator as Navigator & { getBattery?: () => Promise<EventTarget & { charging: boolean }> }).getBattery?.().then(b => b.addEventListener("chargingchange", () => apply())); } catch { /* none */ }
}
