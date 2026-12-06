// Android 17 Material 3 Expressive Theme Catalog & Dynamic Surface Token Engine
export interface ThemePreset {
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

export interface AccentPreset {
  id: string;
  name: string;
  accent: string;
  accent2: string;
}

export interface WallpaperDef {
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

export const THEME_PRESETS: ThemePreset[] = [
  // ---- Light Office Themes (5)
  {
    id: "porcelain",
    name: "Daylight Porcelain",
    subtitle: "Crisp white & cobalt slate",
    mode: "light",
    bg: "#f4f6fb",
    bg2: "#eaeff7",
    card: "#ffffff",
    cardSoft: "#f8fafd",
    glass: "rgba(255, 255, 255, 0.82)",
    text: "#0f172a",
    text2: "#334155",
    muted: "#64748b",
    line: "rgba(15, 23, 42, 0.085)",
    accent: "#2563eb",
    accent2: "#4f46e5",
    ok: "#059669",
    warn: "#d97706",
    crit: "#dc2626",
    info: "#0284c7",
  },
  {
    id: "sandstone",
    name: "Warm Sandstone",
    subtitle: "Architectural travertine",
    mode: "light",
    bg: "#f6f2ea",
    bg2: "#ece6da",
    card: "#fffefb",
    cardSoft: "#faf6ee",
    glass: "rgba(255, 254, 251, 0.84)",
    text: "#1e1915",
    text2: "#4a4036",
    muted: "#726557",
    line: "rgba(74, 64, 54, 0.11)",
    accent: "#c2410c",
    accent2: "#d97706",
    ok: "#15803d",
    warn: "#b45309",
    crit: "#dc2626",
    info: "#0369a1",
  },
  {
    id: "sapphire",
    name: "Nordic Sapphire",
    subtitle: "Cool fjord ice glass",
    mode: "light",
    bg: "#ebf2fc",
    bg2: "#dfe9f8",
    card: "#ffffff",
    cardSoft: "#f4f8ff",
    glass: "rgba(255, 255, 255, 0.82)",
    text: "#0b1f3a",
    text2: "#2c4669",
    muted: "#516b8f",
    line: "rgba(11, 31, 58, 0.095)",
    accent: "#1d4ed8",
    accent2: "#0284c7",
    ok: "#059669",
    warn: "#d97706",
    crit: "#e11d48",
    info: "#0284c7",
  },
  {
    id: "sage",
    name: "Sage Botanical",
    subtitle: "Quiet mineral eucalyptus",
    mode: "light",
    bg: "#edf3ef",
    bg2: "#e1ece5",
    card: "#ffffff",
    cardSoft: "#f4f9f6",
    glass: "rgba(255, 255, 255, 0.82)",
    text: "#12261c",
    text2: "#2f4e3f",
    muted: "#537061",
    line: "rgba(18, 38, 28, 0.095)",
    accent: "#0f766e",
    accent2: "#059669",
    ok: "#059669",
    warn: "#d97706",
    crit: "#dc2626",
    info: "#0284c7",
  },
  {
    id: "lavender",
    name: "Morning Mist (M3)",
    subtitle: "Expressive pastel alabaster",
    mode: "light",
    bg: "#f4f2fa",
    bg2: "#eae5f5",
    card: "#ffffff",
    cardSoft: "#f9f7fd",
    glass: "rgba(255, 255, 255, 0.82)",
    text: "#1d182d",
    text2: "#443d5e",
    muted: "#6d658a",
    line: "rgba(45, 34, 84, 0.095)",
    accent: "#6d28d9",
    accent2: "#4f46e5",
    ok: "#059669",
    warn: "#d97706",
    crit: "#e11d48",
    info: "#0284c7",
  },

  // ---- Dark Executive Themes (5)
  {
    id: "midnight",
    name: "Executive Midnight",
    subtitle: "Low-glare navy slate",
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
  {
    id: "graphite",
    name: "Obsidian Graphite",
    subtitle: "Neutral carbon studio",
    mode: "dark",
    bg: "#101216",
    bg2: "#171a20",
    card: "#1b1f27",
    cardSoft: "#222731",
    glass: "rgba(25, 29, 37, 0.82)",
    text: "#f3f4f6",
    text2: "#d1d5db",
    muted: "#9ca3af",
    line: "rgba(255, 255, 255, 0.095)",
    accent: "#38bdf8",
    accent2: "#3b82f6",
    ok: "#22c55e",
    warn: "#f59e0b",
    crit: "#ef4444",
    info: "#38bdf8",
  },
  {
    id: "espresso",
    name: "Warm Espresso",
    subtitle: "Executive walnut & bronze",
    mode: "dark",
    bg: "#141110",
    bg2: "#1c1714",
    card: "#211b18",
    cardSoft: "#29221e",
    glass: "rgba(33, 27, 24, 0.82)",
    text: "#f8f4ee",
    text2: "#ded4c9",
    muted: "#b3a497",
    line: "rgba(248, 244, 238, 0.105)",
    accent: "#f59e0b",
    accent2: "#ea580c",
    ok: "#22c55e",
    warn: "#fbbf24",
    crit: "#f87171",
    info: "#38bdf8",
  },
  {
    id: "frost",
    name: "Glacier Slate",
    subtitle: "Deep steel blue dark",
    mode: "dark",
    bg: "#09131d",
    bg2: "#0e1b29",
    card: "#112131",
    cardSoft: "#172b3f",
    glass: "rgba(17, 33, 49, 0.82)",
    text: "#f0f6fc",
    text2: "#c9d9ea",
    muted: "#8ba4be",
    line: "rgba(139, 164, 190, 0.15)",
    accent: "#0ea5e9",
    accent2: "#2563eb",
    ok: "#22c55e",
    warn: "#f59e0b",
    crit: "#ef4444",
    info: "#38bdf8",
  },
  {
    id: "emerald",
    name: "Deep Forest (M3)",
    subtitle: "Calm botanical obsidian",
    mode: "dark",
    bg: "#091410",
    bg2: "#0e1f19",
    card: "#12261f",
    cardSoft: "#183128",
    glass: "rgba(18, 38, 31, 0.82)",
    text: "#eef7f2",
    text2: "#c6dfd2",
    muted: "#8bb09e",
    line: "rgba(139, 176, 158, 0.14)",
    accent: "#10b981",
    accent2: "#0d9488",
    ok: "#34d399",
    warn: "#fbbf24",
    crit: "#f87171",
    info: "#38bdf8",
  },
  {
    id: "cyberpunk",
    name: "Neon Cyberpunk",
    subtitle: "Neon glassy cybernetic",
    mode: "dark",
    bg: "#060714",
    bg2: "#0d0f28",
    card: "#0e122a",
    cardSoft: "#161c3d",
    glass: "rgba(14, 18, 42, 0.72)",
    text: "#f0f9ff",
    text2: "#b8d4ff",
    muted: "#7c93c3",
    line: "rgba(0, 240, 255, 0.24)",
    accent: "#00f0ff",
    accent2: "#ff2a85",
    ok: "#00ffa3",
    warn: "#ffe600",
    crit: "#ff2a6d",
    info: "#00f0ff",
  },
  {
    id: "plasma",
    name: "Plasma Glow",
    subtitle: "AI console — aurora light bleeding under every tile",
    mode: "dark",
    bg: "#07060d",
    bg2: "#0b0914",
    card: "#100d1a",
    cardSoft: "#171327",
    glass: "rgba(16, 13, 26, 0.86)",
    text: "#f3f0ff",
    text2: "#d2cbeb",
    muted: "#9d95bd",
    line: "rgba(176, 124, 255, 0.16)",
    accent: "#b07cff",
    accent2: "#ff4fd8",
    ok: "#3ee8a6",
    warn: "#fbbf24",
    crit: "#ff6b8b",
    info: "#2ee6ff",
  },
  {
    id: "android17",
    name: "Android 17",
    subtitle: "Material 3 Expressive",
    mode: "dark",
    bg: "#0f0d18",
    bg2: "#171424",
    card: "#1c182c",
    cardSoft: "#25203a",
    glass: "rgba(28, 24, 44, 0.78)",
    text: "#f5f2ff",
    text2: "#d8d1f5",
    muted: "#a39bc7",
    line: "rgba(192, 132, 252, 0.20)",
    accent: "#c084fc",
    accent2: "#60a5fa",
    ok: "#4ade80",
    warn: "#fbbf24",
    crit: "#fb7185",
    info: "#60a5fa",
  },
];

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
  { id: "slate", name: "Steel Slate", accent: "#475569", accent2: "#334155" },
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
  if (id === "light") return THEME_PRESETS[0];
  if (id === "dark") return THEME_PRESETS[5];
  return THEME_PRESETS.find(p => p.id === id) || THEME_PRESETS[0];
}

export function getSavedPresetId(): string {
  try {
    const p = localStorage.getItem(LS_PRESET);
    if (p && THEME_PRESETS.some(t => t.id === p)) return p;
    const old = localStorage.getItem("ga-studio-mode");
    if (old === "dark") return "midnight";
    if (old === "light") return "porcelain";
  } catch { /* private */ }
  return "porcelain";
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
export function accentInk(accent: string, bg: string, dark: boolean): string {
  const a = rgbOf(accent), b = rgbOf(bg); if (!a || !b) return accent;
  const to = dark ? 255 : 0;
  for (let k = 0; k <= 0.8; k += 0.08) {
    const c: [number, number, number] = [a[0] + (to - a[0]) * k, a[1] + (to - a[1]) * k, a[2] + (to - a[2]) * k];
    if (contrast(c, b) >= 4.5) return hex(c);
  }
  return dark ? "#f8fafc" : "#0f172a";
}
/** White or near-black text, whichever reads better on both ends of an accent gradient. */
export function onAccent(a1: string, a2: string): string {
  const x = rgbOf(a1), y = rgbOf(a2); if (!x) return "#ffffff";
  const W: [number, number, number] = [255, 255, 255], D: [number, number, number] = [11, 18, 32];
  const w = Math.min(contrast(W, x), y ? contrast(W, y) : 99), d = Math.min(contrast(D, x), y ? contrast(D, y) : 99);
  return w >= 3 || w >= d ? "#ffffff" : "#0b1220";
}

export function applyThemeTokens(vis?: LocalVisualPrefs, accentOverride?: { accent?: string; accent2?: string }): void {
  const v = vis || getLocalVisualPrefs();
  const p = presetById(v.presetId);
  const html = document.documentElement;

  html.dataset.themePreset = p.id;
  html.dataset.appearance = p.mode;
  html.classList.toggle("st-dark", p.mode === "dark");
  html.classList.toggle("st-light", p.mode === "light");
  html.classList.toggle("ga-notilt", !v.tilt);
  html.classList.toggle("ga-noblur", !v.blur);
  html.dataset.density = v.size;

  const a1 = accentOverride?.accent || p.accent;
  const a2 = accentOverride?.accent2 || p.accent2;
  const lineHi = withAlpha(a1, 0.36);

  const s = html.style;
  s.setProperty("--st-bg", p.bg);
  s.setProperty("--st-bg-2", p.bg2);
  s.setProperty("--st-card", p.card);
  s.setProperty("--st-card-soft", p.cardSoft);
  s.setProperty("--st-glass", withAlpha(p.card, v.glass));
  s.setProperty("--st-text", p.text);
  s.setProperty("--st-text-2", p.text2);
  s.setProperty("--st-muted", p.muted);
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
