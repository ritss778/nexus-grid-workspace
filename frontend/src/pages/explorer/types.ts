import type { CSSProperties } from "react";

export const API = "/files/api";

export interface Place {
  key: string;
  label: string;
  writable: boolean;
  unc?: string;
  smb?: string;
}

export interface NetLoc {
  label: string;
  addr: string;
  smb?: string;
}

export interface Entry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
  type: string;
  rel?: string;
  /** Archive-internal full entry path when browsing inside an archive */
  archiveEntry?: string;
  /** Source place when displaying virtual Views like Tags */
  vPlace?: string;
  /** Source full path when displaying virtual Views like Tags */
  vPath?: string;
}

export interface ArchiveEntry {
  path: string;
  dir: boolean;
  size: number;
  mtime: number;
  type: string;
}

export interface ArchiveSpec {
  place: string;
  archivePath: string;
  innerPath: string;
  truncated?: boolean;
}

export type SpecialView = null | { kind: "tags"; colour: string | null } | { kind: "trash" };

export interface Pane {
  place: string;
  path: string;
  items: Entry[] | null;
  err: string;
  writable: boolean;
  free: number;
  loadMs: number | null;
  back: string[];
  fwd: string[];
  sel: Set<string>;
  anchor: string;
  search: string;
  results: Entry[] | null;
  archive: ArchiveSpec | null;
  special: SpecialView;
}

export interface TabSession {
  id: string;
  label: string;
  pane: Pane;
}

export type ViewMode = "details" | "grid" | "list" | "columns" | "photos";
export type SortKey = "name" | "size" | "mtime" | "type" | "tag";
export type GroupBy = "none" | "type" | "date" | "size";

export interface Xfer {
  id: number;
  name: string;
  size: number;
  done: number;
  state: "queued" | "up" | "ok" | "err";
  err?: string;
  xhr?: XMLHttpRequest;
}

export interface Fav {
  place: string;
  path: string;
  label: string;
}

export interface ShelfItem {
  place: string;
  path: string;
}

export interface TrashItem {
  id: string;
  place: string;
  path: string;
  name: string;
  deleted: number;
  bytes: number;
}

export interface FolderSizeInfo {
  bytes: number;
  files: number;
  folders: number;
}

export type TagColour = "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "grey";

export const TAG_COLOURS: { id: TagColour; label: string; hex: string }[] = [
  { id: "red", label: "Red", hex: "#ff5c5c" },
  { id: "orange", label: "Orange", hex: "#ff9f43" },
  { id: "yellow", label: "Yellow", hex: "#feca57" },
  { id: "green", label: "Green", hex: "#3dd68c" },
  { id: "blue", label: "Blue", hex: "#54a0ff" },
  { id: "purple", label: "Purple", hex: "#a27bff" },
  { id: "grey", label: "Grey", hex: "#8e96a4" },
];

export type UndoOp =
  | { kind: "mkdir"; label: string; place: string; path: string; name: string }
  | { kind: "rename"; label: string; place: string; dir: string; oldName: string; newName: string }
  | { kind: "bulkrename"; label: string; place: string; pairs: { dir: string; oldName: string; newName: string }[] }
  | { kind: "copy"; label: string; place: string; srcPaths: string[]; to: string; createdNames: string[] }
  | { kind: "move"; label: string; place: string; moves: { fromPath: string; toDir: string; name: string }[] }
  | { kind: "delete"; label: string; place: string; paths: string[]; trashIds: string[] };

export interface ThemeDef {
  id: string;
  name: string;
  bg: string;
  surface: string;
  accent: string;
  light?: boolean;
}

export const THEMES: ThemeDef[] = [
  { id: "charcoal", name: "Charcoal", bg: "#1B1C1F", surface: "#232428", accent: "#F0A64A" },
  { id: "deep-tide", name: "Deep Tide", bg: "#0E1A24", surface: "#152633", accent: "#3DD6C6" },
  { id: "ink", name: "Ink", bg: "#12151C", surface: "#1A1F29", accent: "#6E9BFF" },
  { id: "graphite", name: "Graphite", bg: "#202226", surface: "#2A2C31", accent: "#7CC4B8" },
  { id: "onyx", name: "Onyx", bg: "#19181A", surface: "#222024", accent: "#E3B964" },
  { id: "obsidian", name: "Obsidian", bg: "#15141B", surface: "#1E1C26", accent: "#9D7CFF" },
  { id: "carbon", name: "Carbon", bg: "#1C1C1C", surface: "#252525", accent: "#A3D96B" },
  { id: "glacier", name: "Glacier", bg: "#E9EEF3", surface: "#FFFFFF", accent: "#1F5FBF", light: true },
  { id: "paper", name: "Paper", bg: "#F3EFE7", surface: "#FFFEFB", accent: "#B4532A", light: true },
];

export function themeVarsStyle(theme: ThemeDef): CSSProperties {
  const isLight = !!theme.light;
  const onAccent = isLight ? "#FFFFFF" : "#111214";
  return {
    "--rf-bg": theme.bg,
    "--rf-surface": theme.surface,
    "--rf-surface-2": isLight ? "rgba(0,0,0,0.045)" : "rgba(255,255,255,0.04)",
    "--rf-surface-3": isLight ? "rgba(0,0,0,0.075)" : "rgba(255,255,255,0.075)",
    "--rf-elev": isLight ? "#FFFFFF" : `color-mix(in srgb, ${theme.surface} 90%, #ffffff 10%)`,
    "--rf-accent": theme.accent,
    "--rf-on-accent": onAccent,
    "--rf-accent-soft": `color-mix(in srgb, ${theme.accent} ${isLight ? "14%" : "18%"}, transparent)`,
    "--rf-accent-border": `color-mix(in srgb, ${theme.accent} 52%, transparent)`,
    "--rf-text": isLight ? "#181B20" : "#ECEDF0",
    "--rf-muted": isLight ? "#5B6370" : "#9BA1AE",
    "--rf-faint": isLight ? "#848D9A" : "#676D79",
    "--rf-border": isLight ? "rgba(20, 26, 36, 0.12)" : "rgba(255, 255, 255, 0.085)",
    "--rf-border-strong": isLight ? "rgba(20, 26, 36, 0.2)" : "rgba(255, 255, 255, 0.15)",
    "--rf-hover": isLight ? "rgba(18, 24, 38, 0.055)" : "rgba(255, 255, 255, 0.055)",
    "--rf-sel": `color-mix(in srgb, ${theme.accent} ${isLight ? "16%" : "22%"}, transparent)`,
    "--rf-danger": isLight ? "#C6362F" : "#FF645C",
    "--rf-ok": isLight ? "#1F8A4C" : "#44D17A",
    "--rf-warn": isLight ? "#B56E08" : "#F5B841",
    "--rf-shadow": isLight ? "0 14px 36px rgba(15, 23, 42, 0.14)" : "0 18px 44px rgba(0, 0, 0, 0.56)",
    colorScheme: isLight ? "light" : "dark",
  } as CSSProperties;
}

export const join = (a: string, b: string) => (a ? (b ? `${a}/${b}` : a) : b);
export const parent = (p: string) => p.split("/").filter(Boolean).slice(0, -1).join("/");
export const basename = (p: string) => p.split("/").filter(Boolean).pop() || "";
export const tagKey = (place: string, path: string) => `${place}|${path}`;

export const formatSize = (n: number): string => {
  if (!n || n <= 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < 4) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
};

export const formatWhen = (t: number): string => {
  if (!t) return "—";
  return new Date(t * 1000).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz|iso|gz)$/i;
export const isArchiveName = (name: string) => ARCHIVE_EXT_RE.test(name);

export const OFFICE_RE = /\.(docx?|dotx|docm|odt|rtf|xlsx?|xlsm|ods|csv|pptx?|ppsx|pptm|odp)$/i;
export const officeApp = (n: string) =>
  /\.(xls|xlsx|xlsm|ods|csv)$/i.test(n) ? "Excel" : /\.(ppt|pptx|ppsx|pptm|odp)$/i.test(n) ? "PowerPoint" : "Word";

export const docUrl = (place: string, path: string, mode = "view") =>
  `/doc?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}&mode=${mode}`;

export const isImageName = (e: Entry) =>
  !e.dir && (/^image\//.test(e.type) || /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico|heic)$/i.test(e.name));

export const kindOf = (e: Entry): "folder" | "image" | "video" | "audio" | "pdf" | "archive" | "text" | "file" => {
  if (e.dir) return "folder";
  if (/^image\//.test(e.type) || /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i.test(e.name)) return "image";
  if (/^video\//.test(e.type) || /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(e.name)) return "video";
  if (/^audio\//.test(e.type) || /\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(e.name)) return "audio";
  if (e.type === "application/pdf" || /\.pdf$/i.test(e.name)) return "pdf";
  if (isArchiveName(e.name)) return "archive";
  if (
    /\.(js|jsx|ts|tsx|py|json|xml|html|htm|css|scss|sh|bash|ps1|bat|cmd|sql|ini|cfg|conf|toml|yml|yaml|md|markdown|log|csv|txt|rs|go|java|c|cpp|h|hpp|env|gitignore|dockerfile)$/i.test(
      e.name
    ) ||
    /^text\//.test(e.type)
  ) {
    return "text";
  }
  return "file";
};

export const ICON_META: Record<string, [string, string]> = {
  folder: ["folder", "#F0B44A"],
  image: ["file-image", "#4FD9A4"],
  video: ["file-video", "#E573D1"],
  audio: ["music", "#B384FF"],
  pdf: ["file-text", "#FF6E63"],
  archive: ["file-archive", "#F59E42"],
  text: ["file-code", "#62B8FF"],
  file: ["file", "#8D99AE"],
};

export const extOf = (n: string) => (n.includes(".") && !n.startsWith(".") ? n.split(".").pop()!.toUpperCase() : "");

export const fileUrl = (place: string, path: string, inline = false) =>
  `${API}/get?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}${inline ? "&inline=1" : ""}`;

export const archiveFileUrl = (place: string, archivePath: string, entry: string, inline = false) =>
  `${API}/archive/get?place=${encodeURIComponent(place)}&path=${encodeURIComponent(archivePath)}&entry=${encodeURIComponent(entry)}${inline ? "&inline=1" : ""}`;

export const buildUncPath = (placeObj: Place | undefined, relPath: string): string => {
  const unc = placeObj?.unc?.replace(/[\\/]+$/, "");
  if (unc) {
    const winRel = relPath.split("/").filter(Boolean).join("\\");
    return winRel ? `${unc}\\${winRel}` : unc;
  }
  return relPath ? `/${placeObj?.key || ""}/${relPath}` : `/${placeObj?.key || ""}`;
};

export const newPane = (place = "", path = ""): Pane => ({
  place,
  path,
  items: null,
  err: "",
  writable: false,
  free: 0,
  loadMs: null,
  back: [],
  fwd: [],
  sel: new Set(),
  anchor: "",
  search: "",
  results: null,
  archive: null,
  special: null,
});

export async function jget<T>(path: string): Promise<T> {
  const r = await fetch(API + path, { credentials: "same-origin" });
  if (r.status === 401 && !location.pathname.startsWith("/signin")) {
    location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Not signed in");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || r.statusText);
  return j as T;
}

export async function jpost<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(API + path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-GA-Files": "1" },
    body: JSON.stringify(body),
  });
  if (r.status === 401 && !location.pathname.startsWith("/signin")) {
    location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Not signed in");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || r.statusText);
  return j as T;
}
