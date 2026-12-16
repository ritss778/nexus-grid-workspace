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
export const SAFE_IMAGE_MIMES: ReadonlySet<string> = new Set([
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
