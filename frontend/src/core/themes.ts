// Android 17 Material 3 Expressive Theme Catalog & Dynamic Surface Token Engine
interface ThemePreset {
  id: string;
  name: string;
  subtitle: string;
  mode: "light" | "dark";
  bg: string;
  bg2: string;
  card: string;
  cardSoft: string;
  glass: string;
  text: string;
  text2: string;
  muted: string;
  line: string;
  accent: string;
  accent2: string;
  ok: string;
  warn: string;
  crit: string;
  info: string;
}

interface AccentPreset {
  id: string;
  name: string;
  accent: string;
  accent2: string;
}

interface WallpaperDef {
  id: string;
  name: string;
  subtitle: string;
  darkPreferred?: boolean;
}

export type DensitySize = "compact" | "studio" | "comfortable" | "large" | "huge";

export interface LocalVisualPrefs {
  presetId: string;
  bright: number; // 0.35 - 1.0
  dim: number;    // 0 - 0.8
  glass: number;  // 0.25 - 0.95
  tilt: boolean;
  blur: boolean;
  size: DensitySize;
}

// Two themes only (owner decision 20 Dec 2026): Light and Dark. Retired preset ids map to the one with the same mode.
export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "light",
    name: "Light",
    subtitle: "Bright, clean workspace",
    mode: "light",
    bg: "#f4f6fb",
    bg2: "#eaeff7",
    card: "#ffffff",
    cardSoft: "#f8fafd",
    glass: "rgba(255, 255, 255, 0.82)",
    text: "#0f172a",
    text2: "#334155",
    muted: "#4e5d73",
    line: "rgba(15, 23, 42, 0.085)",
    accent: "#2563eb",
    accent2: "#4f46e5",
    ok: "#04694b",
    warn: "#8f3f05",
    crit: "#c81e1e",
    info: "#0369a1",
  },
  {
    id: "dark",
    name: "Dark",
    subtitle: "Low-glare navy",
    mode: "dark",
    bg: "#0b1120",
    bg2: "#111a2e",
    card: "#141f36",
    cardSoft: "#1a2744",
    glass: "rgba(17, 27, 48, 0.80)",
    text: "#f8fafc",
    text2: "#cbd5e1",
    muted: "#94a3b8",
    line: "rgba(148, 163, 184, 0.14)",
    accent: "#3b82f6",
    accent2: "#6366f1",
    ok: "#22c55e",
    warn: "#f59e0b",
    crit: "#ef4444",
    info: "#38bdf8",
  },
];
const RETIRED_DARK = ["midnight", "graphite", "espresso", "frost", "emerald", "cyberpunk", "plasma", "android17"];

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "cobalt", name: "Cobalt Blue", accent: "#2563eb", accent2: "#4f46e5" },
  { id: "sky", name: "Clear Sky", accent: "#0ea5e9", accent2: "#2563eb" },
  { id: "teal", name: "Mineral Teal", accent: "#0d9488", accent2: "#0284c7" },
  { id: "emerald", name: "Emerald", accent: "#059669", accent2: "#10b981" },
  { id: "indigo", name: "Executive Indigo", accent: "#4f46e5", accent2: "#7c3aed" },
  { id: "plum", name: "Royal Plum", accent: "#7c3aed", accent2: "#a855f7" },
  { id: "amber", name: "Warm Amber", accent: "#d97706", accent2: "#ea580c" },
  { id: "rose", name: "Ruby Rose", accent: "#e11d48", accent2: "#db2777" },
  { id: "sage", name: "Botanical Sage", accent: "#15803d", accent2: "#0d9488" },
  { id: "slate", name: "Cool Slate", accent: "#475569", accent2: "#334155" },
];

export const WALLPAPERS: WallpaperDef[] = [
  { id: "off", name: "Clean Studio", subtitle: "Solid architectural matte" },
  { id: "living", name: "Living Sky", subtitle: "Adapts smoothly to time of day" },
  { id: "aurora", name: "Soft Aurora", subtitle: "Subtle flowing M3 pastel mesh" },
  { id: "waves", name: "Material Waves", subtitle: "Topographic tonal ribbons" },
  { id: "network", name: "3D Mesh", subtitle: "Interactive geometric constellation" },
  { id: "stars", name: "Horizon Stars", subtitle: "Calm evening starfield", darkPreferred: true },
];

const LS_PRESET = "ga-studio-preset";
const LS_VIS = "ga-studio-visual";

export function presetById(id?: string): ThemePreset {
  return THEME_PRESETS.find(p => p.id === id) || (id && RETIRED_DARK.includes(id) ? THEME_PRESETS[1] : THEME_PRESETS[0]);
}

function getSavedPresetId(): string {
  try {
    const p = localStorage.getItem(LS_PRESET);
    if (p) return presetById(p).id;
    if (localStorage.getItem("ga-studio-mode") === "dark") return "dark";
  } catch { /* private */ }
  return "light";
}

export function getLocalVisualPrefs(): LocalVisualPrefs {
  const def: LocalVisualPrefs = {
    presetId: getSavedPresetId(),
    bright: 1,
    dim: 0,
    glass: 0.78,
    tilt: true,
    blur: true,
    size: "studio",
  };
  try {
    const raw = localStorage.getItem(LS_VIS);
    if (raw) return { ...def, ...JSON.parse(raw), presetId: getSavedPresetId() };
  } catch { /* private */ }
  return def;
}

export function saveLocalVisualPrefs(patch: Partial<LocalVisualPrefs>): LocalVisualPrefs {
  const next = { ...getLocalVisualPrefs(), ...patch };
  if (patch.presetId) {
    try { localStorage.setItem(LS_PRESET, patch.presetId); } catch { /* private */ }
    const p = presetById(patch.presetId);
    try { localStorage.setItem("ga-studio-mode", p.mode); } catch { /* private */ }
  }
  try { localStorage.setItem(LS_VIS, JSON.stringify(next)); } catch { /* private */ }
  applyThemeTokens(next);
  return next;
}

function withAlpha(color: string, alpha: number): string {
  const m = color.match(/^rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(",").map(s => s.trim());
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha.toFixed(2)})`;
  }
  const hex = color.replace("#", "");
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  }
  return color;
}

// ---- contrast helpers: keep accent-coloured text and text on accent buttons readable whatever accent a person or department picks
function rgbOf(c: string): [number, number, number] | null {
  const h = c.trim().replace("#", "");
  if (/^[0-9a-f]{6}$/i.test(h)) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  if (/^[0-9a-f]{3}$/i.test(h)) return [0, 1, 2].map(i => parseInt(h[i] + h[i], 16)) as [number, number, number];
  const m = c.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function lum([r, g, b]: [number, number, number]): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const hex = (c: [number, number, number]) => "#" + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
/** The accent shifted toward black (light themes) or white (dark themes) until it reads at 4.5:1 on the page background. */
/** the same hue, darkened (light theme) or lightened (dark theme) until it reaches `min` contrast with the background */
function accentInk(accent: string, bg: string, dark: boolean, min = 4.5): string {
  const a = rgbOf(accent), b = rgbOf(bg); if (!a || !b) return accent;
  const to = dark ? 255 : 0;
  for (let k = 0; k <= 0.8; k += 0.04) {
    const c: [number, number, number] = [a[0] + (to - a[0]) * k, a[1] + (to - a[1]) * k, a[2] + (to - a[2]) * k];
    if (contrast(c, b) >= min) return k ? hex(c) : accent;
  }
  return dark ? "#f8fafc" : "#0f172a";
}
/** White or near-black text, whichever reads better on both ends of an accent gradient. */
export function onAccent(a1: string, a2: string): string {
  const x = rgbOf(a1), y = rgbOf(a2); if (!x) return "#ffffff";
  const W: [number, number, number] = [255, 255, 255], D: [number, number, number] = [11, 18, 32];
  const w = Math.min(contrast(W, x), y ? contrast(W, y) : 99), d = Math.min(contrast(D, x), y ? contrast(D, y) : 99);
  return w >= 4.5 || w >= d ? "#ffffff" : "#0b1220";
}

let lastAccent: { accent?: string; accent2?: string } = {};
export function applyThemeTokens(vis?: LocalVisualPrefs, accentOverride?: { accent?: string; accent2?: string }): void {
  if (accentOverride) lastAccent = accentOverride; else accentOverride = lastAccent;
  const v = vis || getLocalVisualPrefs();
  const p = presetById(v.presetId);
  const html = document.documentElement;

  html.dataset.themePreset = p.id;
  if (html.dataset.appearance && html.dataset.appearance !== p.mode) {      // ease dark <-> light instead of a flash (Apple HIG)
    html.classList.add("fl-theme-shift");
    window.setTimeout(() => html.classList.remove("fl-theme-shift"), 420);
  }
  html.dataset.appearance = p.mode;
  html.classList.toggle("st-dark", p.mode === "dark");
  html.classList.toggle("st-light", p.mode === "light");
  html.classList.toggle("ga-notilt", !v.tilt);
  html.classList.toggle("ga-noblur", !v.blur);
  html.dataset.density = v.size;

  // any accent (department default, preset or custom pick) is nudged until it stays readable on this theme's background
  const dk = p.mode === "dark";
  const a1 = accentInk(accentOverride?.accent || p.accent, p.bg, dk, dk ? 3 : 5.6);        // light: also readable as text and behind white text
  const a2 = accentInk(accentOverride?.accent2 || accentOverride?.accent || p.accent2, p.bg, dk, dk ? 3 : 5.6);
  const lineHi = withAlpha(a1, 0.36);

  const s = html.style;
  s.setProperty("--st-bg", p.bg);
  s.setProperty("--st-bg-2", p.bg2);
  s.setProperty("--st-card", p.card);
  s.setProperty("--st-card-soft", p.cardSoft);
  // panels never go below 70% opacity, so text and muted labels stay readable over busy wallpapers
  s.setProperty("--st-glass", withAlpha(p.card, Math.max(0.7, v.glass)));
  s.setProperty("--st-text", p.text);
  s.setProperty("--st-text-2", p.text2);
  s.setProperty("--st-muted", p.muted);
  s.setProperty("--faint", p.muted);                // the old "fainter than muted" grey was too pale to read
  s.setProperty("--st-line", p.line);
  s.setProperty("--st-line-hi", lineHi);
  s.setProperty("--st-accent", a1);
  s.setProperty("--st-theme-accent", p.accent);     // the theme's own colours (the NEXUS-GRID mark and icon fallbacks), even when a person picks another accent
  s.setProperty("--st-theme-accent2", p.accent2);
  s.setProperty("--st-accent2", a2);
  s.setProperty("--st-ok", p.ok);
  s.setProperty("--st-warn", p.warn);
  s.setProperty("--st-crit", p.crit);
  s.setProperty("--st-info", p.info);
  s.setProperty("--accent", a1);
  s.setProperty("--accent2", a2);
  s.setProperty("--st-accent-ink", accentInk(a1, p.bg, p.mode === "dark"));
  s.setProperty("--st-on-accent", onAccent(a1, a2));
  for (const [k, c] of [["ok", p.ok], ["warn", p.warn], ["crit", p.crit], ["info", p.info]] as const) {
    s.setProperty(`--st-on-${k}`, onAccent(c, c));                                         // text on a filled status colour
  }
  s.setProperty("--st-glass-a", String(v.glass));
  s.setProperty("--st-wall-dim", String(Math.max(0, Math.min(0.85, v.dim))));

  // Brightness dimmer overlay (safe: pointer-events none, fixed layer)
  if (typeof document !== "undefined" && document.body) {
    let dimEl = document.getElementById("st-bright-dim");
    if (v.bright >= 0.99) {
      dimEl?.remove();
    } else {
      if (!dimEl) {
        dimEl = document.createElement("div");
        dimEl.id = "st-bright-dim";
        dimEl.setAttribute("aria-hidden", "true");
        document.body.appendChild(dimEl);
      }
      dimEl.style.opacity = ((1 - v.bright) * 0.72).toFixed(3);
    }
  }

  window.dispatchEvent(new CustomEvent("ga-appearance", { detail: { preset: p, visual: v } }));
}
