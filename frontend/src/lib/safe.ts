import { getSoundPrefs, isQuietActive } from "../core/sound";

/** Safe URL validation for `<a href>`, `<Link>`, and `window.open`. */
export function safeHref(
  u: string | null | undefined,
  opts?: { allowMailto?: boolean; allowHash?: boolean },
): string {
  if (u == null) return "";
  const s = String(u).trim();
  if (!s || /[\x00-\x1f\x7f]/.test(s)) return "";
  if (opts?.allowHash && s.startsWith("#")) return s;
  if (s.startsWith("/")) {
    return s.startsWith("//") || s.startsWith("/\\") ? "" : s;
  }
  if (/^https?:\/\//i.test(s)) return s;
  if (opts?.allowMailto && /^mailto:/i.test(s)) return s;
  return "";
}

/** Strict same-origin relative path validator (rejects `//`, `\`, protocols, control chars). */
export function safeInternalPath(p: string | null | undefined, fallback = "/"): string {
  if (p == null) return fallback;
  const s = String(p).trim();
  if (!s || /[\x00-\x1f\x7f]/.test(s)) return fallback;
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\")) return fallback;
  return s;
}

/** Escape a CSV cell and neutralize spreadsheet formula injection (`= + - @ \t \r`). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Format a local calendar date as `YYYY-MM-DD` without UTC day-shift. */
export function localDateIso(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Offset local calendar date by `days` and format as `YYYY-MM-DD`. */
export function localDateOffsetIso(days: number, base: Date = new Date()): string {
  return localDateIso(new Date(base.getFullYear(), base.getMonth(), base.getDate() + days));
}

/** Raster image MIME types safe for inline rendering (excludes SVG). */
const SAFE_IMAGE_MIMES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

export function isSafeImageMime(mime: string | null | undefined): boolean {
  const m = (mime || "").split(";")[0].trim().toLowerCase();
  return SAFE_IMAGE_MIMES.has(m);
}

/** Trigger a browser download for a Blob and revoke the object URL safely afterward. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Export rows as UTF-8 BOM CSV with spreadsheet formula-injection protection (`csvCell`). */
export function downloadCsv(filename: string, rows: unknown[][], lineEnding = "\n"): void {
  const csv = "\ufeff" + rows.map(r => r.map(csvCell).join(",")).join(lineEnding);
  downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
}

export interface FileUploadData {
  name: string;
  mime: string;
  data: string;
  size: number;
}

/** Validate file size before reading and return `{ name, mime, data, size }` (base64 payload by default). */
export function readFileUpload(
  file: File,
  opts?: { maxBytes?: number; keepDataUrl?: boolean; label?: string },
): Promise<FileUploadData> {
  const max = opts?.maxBytes ?? 12 * 1024 * 1024;
  if (file.size > max) {
    const mb = Math.round((max / (1024 * 1024)) * 10) / 10;
    return Promise.reject(new Error(`${opts?.label || file.name} is too large (max ${mb} MB).`));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const data = opts?.keepDataUrl ? raw : (raw.includes(",") ? raw.split(",")[1] || "" : raw);
      resolve({
        name: file.name || "file",
        mime: file.type || "application/octet-stream",
        data,
        size: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

let sharedAudioCtx: AudioContext | null = null;
/** Play a brief chime using a single shared AudioContext, respecting master sound & Quiet mode settings. */
export function playTone(startHz: number, endHz: number, durationSec: number, gainPeak: number): void {
  const prefs = getSoundPrefs();
  if (!prefs.enabled || prefs.volume <= 0.001 || isQuietActive()) return;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") sharedAudioCtx = new AC();
    if (sharedAudioCtx.state === "suspended") void sharedAudioCtx.resume().catch(() => undefined);
    const t0 = sharedAudioCtx.currentTime;
    const dur = Math.max(0.03, Math.min(0.25, durationSec));
    const peak = Math.max(0.0005, Math.min(0.25, gainPeak * prefs.volume));
    const osc = sharedAudioCtx.createOscillator();
    const g = sharedAudioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(startHz, t0);
    osc.frequency.exponentialRampToValueAtTime(endHz, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.01, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(sharedAudioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.005);
  } catch {
    /* audio blocked */
  }
}
