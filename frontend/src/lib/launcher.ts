// Bridge to the KILO-Workspace Android launcher (only present when the dashboard runs inside the KILO-Workspace app).
// The app injects window.NexusLauncher with an origin lock (WebViewCompat.addWebMessageListener, home.example.com only).
export interface DeviceApp { pkg: string; label: string; icon?: string; state: "show" | "hide" | "block" | "remove"; system?: boolean; version?: string }
export interface RequiredApp { pkg: string; name: string; url?: string; installed: boolean }
export interface LauncherInfo { deviceId: string; model: string; version: string; deviceOwner: boolean; kiosk: boolean; tracking: boolean; locationAllowed: boolean; label: string; headwind?: boolean; controls?: Record<string, string> }

type Port = { postMessage(s: string): void; onmessage: ((e: { data: string }) => void) | null };
const port = (): Port | undefined => (window as unknown as { NexusLauncher?: Port }).NexusLauncher;
export const inLauncher = () => !!port();
/** The normal KILO-Workspace (no launcher): it knows nothing about other apps or the phone's switches. */
export const inPlainApp = () => / NexusApp\//.test(navigator.userAgent);

let seq = 0;
const pending = new Map<number, (m: { ok: boolean; data?: unknown; error?: string }) => void>();
let wired = false;
function wire() {
  const p = port();
  if (!p || wired) return;
  wired = true;
  p.onmessage = (e) => {
    try {
      const m = JSON.parse(e.data);
      if (m.event) { window.dispatchEvent(new CustomEvent("nexus-launcher", { detail: m })); return; }
      pending.get(m.id)?.(m); pending.delete(m.id);
    } catch { /* not ours */ }
  };
}

export function launcher<T = unknown>(op: string, args: Record<string, unknown> = {}, timeoutMs = 20000): Promise<T> {
  const p = port();
  if (!p) return Promise.reject(new Error("Only available in the KILO-Workspace app"));
  wire();
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => { pending.delete(id); reject(new Error("The KILO-Workspace app did not answer")); }, timeoutMs);
    pending.set(id, m => { window.clearTimeout(t); m.ok ? resolve(m.data as T) : reject(new Error(m.error || "Failed")); });
    p.postMessage(JSON.stringify({ id, op, ...args }));
  });
}

/** Listen to events the KILO-Workspace app pushes (apps-changed, display-changed, open-quick-settings). */
export function onLauncherEvent(name: string, fn: () => void): () => void {
  const h = (e: Event) => { if ((e as CustomEvent).detail?.event === name) fn(); };
  window.addEventListener("nexus-launcher", h);
  return () => window.removeEventListener("nexus-launcher", h);
}

export interface PhoneQS {
  wifi: boolean; bt: boolean; dnd: boolean; location: boolean; saver: boolean; airplane: boolean; rotate: boolean; torch: boolean; hasTorch: boolean;
  battery: number; charging: boolean; brightness: number; volume: number; music: boolean; canWrite: boolean; dndAccess: boolean; canLock: boolean; kiosk: boolean;
  allowed: Record<string, boolean>;
  controls?: Record<string, string>;       // hide | view | change, set by IT in the dashboard
}

/** What IT allows on this device (hide / view / change). Missing = change (older app builds). */
export const levelOf = (controls: Record<string, string> | undefined, key: string) => controls?.[key] || "change";

// ---- native migration: pages the KILO-Workspace app now draws natively (the app sends the list; everything else stays web)
let nativeRoutes: RegExp[] = [];
let lastNative = "";
export function loadNativeRoutes() {
  return launcher<{ patterns: string[]; enabled: boolean }>("routes").then(d => {
    nativeRoutes = (Array.isArray(d.patterns) ? d.patterns : []).map(p => { try { return new RegExp(p); } catch { return null; } }).filter((r): r is RegExp => !!r);
    maybeNative(location.pathname, true);
  }).catch(() => { nativeRoutes = []; });
}
/** Called on every page change: hand the page to the app when it has a native version. */
export function maybeNative(path: string, force = false) {
  if (!inLauncher() || !nativeRoutes.length) return;
  const p = path.replace(/\/+$/, "") || "/";
  // ?web=1: the app asked for the full web page (a native screen's "Open the full version") — don't hand it back
  if (new URLSearchParams(location.search).has("web")) { lastNative = ""; return; }
  if (!nativeRoutes.some(r => r.test(p))) { lastNative = ""; return; }
  if (p === lastNative && !force) return;
  lastNative = p;
  launcher("native", { path: p + location.search }).catch(() => undefined);
}

/** Inside the app: mark the page, keep the app's native screens in the dashboard's colours, and keep its refresh rate in step. */
// Files the page builds itself (CSV exports and the like: a Blob behind <a download>) never reach Android's download manager, which can
// only fetch real addresses. Inside the app, remember each Blob the page creates and hand the file to the app, which saves it to Downloads.
const blobs = new Map<string, Blob>();
function installSaveHook() {
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (o: Blob | MediaSource) => {
    const u = make(o);
    if (o instanceof Blob) { blobs.set(u, o); if (blobs.size > 40) blobs.delete(blobs.keys().next().value as string); }
    return u;
  };
  const send = (name: string, mime: string, data: string) =>
    launcher("saveFile", { name, mime, data }, 60000).catch(() => undefined);   // the app shows its own "Saved" / error notice
  const save = (a: HTMLAnchorElement): boolean => {
    const href = a.getAttribute("href") || "", name = a.download || "download";
    if (href.startsWith("blob:")) {
      const b = blobs.get(href);
      if (!b || b.size > 25e6) return false;
      const r = new FileReader();
      r.onload = () => { const s = String(r.result); send(name, b.type || "application/octet-stream", s.slice(s.indexOf(",") + 1)); };
      r.readAsDataURL(b);
      return true;
    }
    const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(href);
    if (!m) return false;
    const b64 = /;base64/i.test(m[2]) ? m[3] : btoa(Array.from(new TextEncoder().encode(decodeURIComponent(m[3])), c => String.fromCharCode(c)).join(""));
    send(name, m[1] || "application/octet-stream", b64);
    return true;
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { if (this.hasAttribute("download") && save(this)) return; click.call(this); };
  document.addEventListener("click", e => {
    const a = (e.target as Element | null)?.closest?.("a[download]") as HTMLAnchorElement | null;
    if (a && save(a)) e.preventDefault();
  }, true);
}

export function startLauncherBridge() {
  if (!inLauncher()) return;
  wire();
  installSaveHook();
  setTimeout(() => { loadNativeRoutes(); }, 200);
  document.documentElement.classList.add("in-app");
  import("./consoleBridge").then(m => m.installConsoleBridge()).catch(() => undefined);      // native console screens (app 2.16+)
  const sendTheme = () => {
    const s = getComputedStyle(document.documentElement);
    const v = (n: string) => s.getPropertyValue(n).trim();
    const d = document.documentElement.dataset;
    const wall = d.wallUrl ? new URL(d.wallUrl, location.origin).href : "";
    launcher("theme", { theme: { mode: d.appearance === "dark" ? "dark" : "light", bg: v("--st-bg"), card: v("--st-card"), text: v("--st-text"),
      muted: v("--st-muted"), line: v("--st-line"), accent: v("--st-accent"), accent2: v("--st-accent2"), markA: v("--st-theme-accent"), markB: v("--st-theme-accent2"),
      // same status colours, wallpaper, glass, effects level, size and smoothness as the web page, so native screens match it
      ok: v("--st-ok"), warn: v("--st-warn"), crit: v("--st-crit"), info: v("--st-info"), ink: v("--st-accent-ink"), onAccent: v("--st-on-accent"),
      wall: wall.startsWith(location.origin) ? wall : "", wallKind: d.wall || "off", dim: +(v("--st-wall-dim") || 0), glass: +(v("--st-glass-a") || 0.78),
      effects: d.effects || "full", density: d.density || "studio", perf: d.perf || "full",
      // which dashboard design is on: the app restyles its native screens to match (flat accent, hairlines, tighter corners)
      ui: d.ui === "next" ? "next" : "classic" } }).catch(() => undefined);
  };
  let tq = 0;
  const queue = () => { clearTimeout(tq); tq = window.setTimeout(sendTheme, 60); };
  window.addEventListener("ga-appearance", queue);
  window.addEventListener("ga-ui", queue);
  window.addEventListener("ga-wall-change", queue);
  window.addEventListener("ga-hz-change", queue);
  setTimeout(sendTheme, 300);
}
