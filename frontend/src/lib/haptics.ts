// Gentle haptics for phones and tablets. Short, soft pulses; nothing buzzes harshly.
//  • Android/Chrome: navigator.vibrate (needs a real touch, so we fire on pointerup/click).
//  • iPhone/iPad (iOS 17.4+): Safari has no vibrate(), but toggling a hidden "switch" checkbox gives the system tick.
// Off switch: right-click / long-press menu → Dashboard → Haptics (stored as ga-haptics = "off").
const KEY = "ga-haptics";
let on = true;
try { on = localStorage.getItem(KEY) !== "off"; } catch { /* private mode */ }

const canVibrate = typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
const ios = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent + (navigator.platform || "")) || (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let sw: HTMLInputElement | null = null, lab: HTMLLabelElement | null = null, last = 0;

function ticker() {
  if (lab) return lab;
  lab = document.createElement("label"); lab.setAttribute("aria-hidden", "true");
  lab.style.cssText = "position:fixed;left:-99px;top:-99px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden";
  sw = document.createElement("input"); sw.type = "checkbox"; sw.setAttribute("switch", ""); sw.tabIndex = -1; lab.appendChild(sw); document.body.appendChild(lab);
  return lab;
}

// patterns in milliseconds (vibrate, pause, vibrate …) — all short and soft
const P = {
  tap: 7, select: 10, toggle: [8, 30, 12], open: [10, 25, 6], long: 18, success: [10, 40, 16, 40, 22], warn: [16, 60, 16], error: [22, 50, 14, 50, 22],
} as const;
export type Haptic = keyof typeof P;

export function haptic(kind: Haptic = "tap") {
  if (!on || document.visibilityState !== "visible") return;
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return;     // browsers refuse vibration before the first tap (and log a warning) — e.g. alert toasts on page load
  const now = performance.now(); if (now - last < 35) return; last = now;     // never machine-gun
  try {
    if (canVibrate) navigator.vibrate(P[kind] as number | number[]);
    else if (ios) { const n = Array.isArray(P[kind]) ? Math.ceil((P[kind] as readonly number[]).length / 2) : 1; ticker(); for (let i = 0; i < Math.min(n, 3); i++) setTimeout(() => lab?.click(), i * 70); }
  } catch { /* not allowed here */ }
}
export const hapticsOn = () => on;
export function setHaptics(v: boolean) { on = v; try { localStorage.setItem(KEY, v ? "" : "off"); } catch { /* none */ } if (v) haptic("success"); }

const TAPPABLE = "button,a[href],[role=button],[role=tab],[role=menuitem],[role=switch],[role=option],summary,.ib,.tab,.chip,.hubchip,.gr-it,.tk-check,label.switch,select";
let started = false, down: { x: number; y: number; t: number } | null = null, pressTimer = 0, fired = false;
export function startHaptics() {
  if (started || typeof window === "undefined") return; started = true;
  // light tick when a finger lifts on something tappable (not on scroll or drag)
  addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse") return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() }; fired = false; clearTimeout(pressTimer);
    const el = e.target as HTMLElement | null;
    pressTimer = window.setTimeout(() => { if (down && !el?.closest("input,textarea,[contenteditable]")) { fired = true; haptic("long"); } }, 450);   // long-press → context menu, a firmer-but-soft pulse
  }, { passive: true, capture: true });
  addEventListener("pointermove", e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) { down = null; clearTimeout(pressTimer); } }, { passive: true, capture: true });
  addEventListener("pointercancel", () => { down = null; clearTimeout(pressTimer); }, { passive: true, capture: true });
  addEventListener("pointerup", e => {
    clearTimeout(pressTimer);
    if (e.pointerType === "mouse" || !down) { down = null; return; }
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
    if (moved > 10 || fired) return;
    const t = (e.target as HTMLElement | null)?.closest?.(TAPPABLE) as HTMLElement | null; if (!t || (t as HTMLButtonElement).disabled) return;
    if (t.matches("[role=switch],label.switch,input[type=checkbox],input[type=radio]") || t.querySelector("input[type=checkbox]")) haptic("toggle");
    else if (t.matches("[role=tab],.tab,.chip,.hubchip,[role=option],select")) haptic("select");
    else haptic("tap");
  }, { passive: true, capture: true });
  // switches and checkboxes the finger didn't land on directly (keyboard, label)
  addEventListener("change", e => { const t = e.target as HTMLInputElement; if (t?.type === "checkbox" || t?.type === "radio") { if (!down) haptic("toggle"); } }, { capture: true });
  // dashboard events → outcome pulses
  addEventListener("ga-haptic", e => haptic(((e as CustomEvent).detail as Haptic) || "tap"));
  // pull a hint from toasts: success/error banners that the app shows
  const mo = new MutationObserver(ms => {
    for (const m of ms) for (const n of Array.from(m.addedNodes)) {
      if (!(n instanceof HTMLElement)) continue;
      const c = (n.className || "").toString();
      if (/\b(toast|notice|ga-toast)\b/.test(c)) haptic(/err|fail|bad|crit/.test(c) ? "error" : /warn/.test(c) ? "warn" : "success");
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
}
