// Files — a Dolphin-style file manager for the NAS folders (the dash-files service at /files/api, same rules as before:
// your own folder read-write, department folders for managers read-only, everything for IT).
// Places & favourites, breadcrumbs, back/forward/up, icon / details / compact views, split view, drag & drop (from the
// desktop to upload — folders too — and between folders / panes to move, Ctrl = copy), cut / copy / paste, rename,
// new folder, delete, recursive search, filter, preview panel, folder sizes, multi-download as .tar, keyboard shortcuts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, useWide } from "../components/ui";
import { useApp } from "../store";

const API = "/files/api";
interface Place { key: string; label: string; writable: boolean; unc?: string; smb?: string }
interface NetLoc { label: string; addr: string }
interface Entry { name: string; dir: boolean; size: number; mtime: number; type: string; rel?: string }
interface Pane { place: string; path: string; items: Entry[] | null; err: string; writable: boolean; free: number; back: string[]; fwd: string[]; sel: Set<string>; anchor: string; search: string; results: Entry[] | null }
type View = "icons" | "details" | "compact";
type Sort = "name" | "size" | "mtime" | "type";
interface Xfer { id: number; name: string; size: number; done: number; state: "queued" | "up" | "ok" | "err"; err?: string; xhr?: XMLHttpRequest }
interface Fav { place: string; path: string; label: string }

const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
const parent = (p: string) => p.split("/").slice(0, -1).join("/");
const size = (n: number) => { if (!n) return "0 B"; const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; };
const when = (t: number) => new Date(t * 1000).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const kind = (e: Entry) => e.dir ? "folder" : /^image\//.test(e.type) ? "image" : /^video\//.test(e.type) ? "video" : /^audio\//.test(e.type) ? "audio" : e.type === "application/pdf" ? "pdf"
  : /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/i.test(e.name) ? "archive" : /\.(js|ts|py|json|xml|html|css|sh|ps1|bat|sql|ini|cfg|yml|yaml|md|log|csv|txt)$/i.test(e.name) || /^text\//.test(e.type) ? "text" : "file";
const ICON: Record<string, [string, string]> = { folder: ["folder", "#ffcc4d"], image: ["file-image", "#5ef0b0"], video: ["file-video", "#ff6ad5"], audio: ["music", "#bf5af2"], pdf: ["file-text", "#ff6a5c"], archive: ["file-archive", "#ff9f0a"], text: ["file-code", "#64d2ff"], file: ["file", "#9fb0cf"] };
const ext = (n: string) => (n.includes(".") ? n.split(".").pop()!.toUpperCase() : "");

async function jget<T>(path: string): Promise<T> {
  const r = await fetch(API + path, { credentials: "same-origin" });
  if (r.status === 401 && !location.pathname.startsWith("/signin")) {
    location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Not signed in");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}
async function jpost<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(API + path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-GA-Files": "1" }, body: JSON.stringify(body) });
  if (r.status === 401 && !location.pathname.startsWith("/signin")) {
    location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Not signed in");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}
// Word / Excel / PowerPoint files open in the dashboard's Office editor (view first, Edit on request)
const OFFICE = /\.(docx?|dotx|docm|odt|rtf|xlsx?|xlsm|ods|csv|pptx?|ppsx|pptm|odp)$/i;
const officeApp = (n: string) => (/\.(xls|xlsx|xlsm|ods|csv)$/i.test(n) ? "Excel" : /\.(ppt|pptx|ppsx|pptm|odp)$/i.test(n) ? "PowerPoint" : "Word");
const docUrl = (place: string, path: string, mode = "view") => `/doc?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}&mode=${mode}`;
const fileUrl = (place: string, path: string, inline = false) => `${API}/get?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}${inline ? "&inline=1" : ""}`;
const newPane = (place = "", path = ""): Pane => ({ place, path, items: null, err: "", writable: false, free: 0, back: [], fwd: [], sel: new Set(), anchor: "", search: "", results: null });

export interface ExplorerProps { onDevice?: () => void; active?: boolean; initPlace?: string; initPath?: string; onWhere?: (w: { place: string; path: string; label: string }) => void; headerExtra?: React.ReactNode }
export default function Explorer({ onDevice, active = true, initPlace, initPath, onWhere, headerExtra }: ExplorerProps = {}) {
  useWide();
  const { toast } = useApp();
  const nav = useNavigate();
  const [places, setPlaces] = useState<Place[] | null>(null), [perr, setPerr] = useState("");
  const [panes, setPanes] = useState<Pane[]>([newPane()]);
  const [act, setAct] = useState(0);
  const [split, setSplit] = useState(false);
  const [view, setView] = useState<View>(() => (localStorage.getItem("nexus-files-view") as View) || "icons");
  const [sort, setSort] = useState<[Sort, boolean]>(["name", true]);
  const [filter, setFilter] = useState(""), [showFilter, setShowFilter] = useState(false);
  const [info, setInfo] = useState(() => localStorage.getItem("nexus-files-info") !== "0");
  const [clip, setClip] = useState<{ op: "cut" | "copy"; place: string; paths: string[] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; pane: number; entry: Entry | null } | null>(null);
  const [dlg, setDlg] = useState<{ kind: "rename" | "mkdir" | "delete" | "replace"; pane: number; entry?: Entry; names?: string[]; resolve?: (v: boolean) => void } | null>(null);
  const [dlgText, setDlgText] = useState("");
  const [xfers, setXfers] = useState<Xfer[]>([]);
  const [viewer, setViewer] = useState<{ pane: number; entry: Entry } | null>(null);
  const [dropOn, setDropOn] = useState<string>("");
  const [favs, setFavs] = useState<Fav[]>(() => { try { return JSON.parse(localStorage.getItem("nexus-files-favs") || "[]"); } catch { return []; } });
  const xid = useRef(0);
  const [nets, setNets] = useState<NetLoc[]>(() => { try { return JSON.parse(localStorage.getItem("nexus-files-net") || "[]"); } catch { return []; } });
  const [recent, setRecent] = useState<Fav[]>(() => { try { return JSON.parse(localStorage.getItem("nexus-files-recent") || "[]"); } catch { return []; } });
  const [netDlg, setNetDlg] = useState<{ label: string; addr: string; smb?: string; add?: boolean } | null>(null);
  const cur = panes[act] || panes[0];

  useEffect(() => { try { localStorage.setItem("nexus-files-view", view); localStorage.setItem("nexus-files-info", info ? "1" : "0"); localStorage.setItem("nexus-files-favs", JSON.stringify(favs)); } catch { /* private */ } }, [view, info, favs]);
  const upd = useCallback((i: number, f: (p: Pane) => Pane) => setPanes(ps => ps.map((p, k) => (k === i ? f(p) : p))), []);

  const load = useCallback(async (i: number, place: string, path: string) => {
    upd(i, p => ({ ...p, place, path, items: null, err: "", search: "", results: null }));
    try {
      const r = await jget<{ items: Entry[]; writable: boolean; free: number }>(`/list?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}`);
      upd(i, p => (p.place === place && p.path === path ? { ...p, items: r.items, writable: r.writable, free: r.free, sel: new Set([...p.sel].filter(n => r.items.some(e => e.name === n))) } : p));
    } catch (e) { upd(i, p => ({ ...p, items: [], err: (e as Error).message })); }
  }, [upd]);

  useEffect(() => {
    jget<{ places: Place[] }>("/places").then(r => {
      setPlaces(r.places);
      const u = new URLSearchParams(location.search), pl = initPlace ?? (u.get("place") || r.places[0]?.key || ""), pa = initPath ?? (u.get("path") || "");
      if (pl) load(0, pl, pa);
    }).catch(e => setPerr(e.message));
  }, [load]);
  useEffect(() => { if (split && panes.length < 2) { setPanes(ps => [...ps, newPane(ps[0].place, ps[0].path)]); load(1, cur.place, cur.path); } if (!split && panes.length > 1) { setPanes(ps => [ps[0]]); setAct(0); } }, [split]); // eslint-disable-line
  useEffect(() => { try { localStorage.setItem("nexus-files-net", JSON.stringify(nets)); } catch { /* private */ } }, [nets]);
  useEffect(() => {
    if (!cur.place || !cur.path) return;
    setRecent(r => { const n = [{ place: cur.place, path: cur.path, label: cur.path.split("/").pop() || cur.path }, ...r.filter(x => !(x.place === cur.place && x.path === cur.path))].slice(0, 8); try { localStorage.setItem("nexus-files-recent", JSON.stringify(n)); } catch { /* private */ } return n; });
  }, [cur.place, cur.path]);
  useEffect(() => { if (cur.place && active) history.replaceState(null, "", `/explorer?place=${encodeURIComponent(cur.place)}${cur.path ? `&path=${encodeURIComponent(cur.path)}` : ""}`); }, [cur.place, cur.path, active]);
  useEffect(() => { if (cur.place && places) onWhere?.({ place: cur.place, path: cur.path, label: cur.path.split("/").pop() || places.find(x => x.key === cur.place)?.label || cur.place }); }, [cur.place, cur.path, places]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (i: number, place: string, path: string) => { const p = panes[i]; upd(i, x => ({ ...x, back: [...x.back, `${p.place}\n${p.path}`].slice(-50), fwd: [], sel: new Set() })); load(i, place, path); };
  const goBack = (i: number) => { const p = panes[i]; const b = p.back[p.back.length - 1]; if (!b) return; const [pl, pa] = b.split("\n"); upd(i, x => ({ ...x, back: x.back.slice(0, -1), fwd: [`${p.place}\n${p.path}`, ...x.fwd], sel: new Set() })); load(i, pl, pa); };
  const goFwd = (i: number) => { const p = panes[i]; const f = p.fwd[0]; if (!f) return; const [pl, pa] = f.split("\n"); upd(i, x => ({ ...x, fwd: x.fwd.slice(1), back: [...x.back, `${p.place}\n${p.path}`], sel: new Set() })); load(i, pl, pa); };
  const goUp = (i: number) => { const p = panes[i]; if (p.path) go(i, p.place, parent(p.path)); };
  const refresh = (i = act) => { const p = panes[i]; if (p) load(i, p.place, p.path); panes.forEach((q, k) => k !== i && q.place === p.place && q.path === p.path && load(k, q.place, q.path)); };

  const shown = (p: Pane) => {
    const src = p.results || p.items || [];
    const f = filter.toLowerCase();
    const out = src.filter(e => !f || e.name.toLowerCase().includes(f));
    const [k, asc] = sort, m = asc ? 1 : -1;
    return out.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : m * (k === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : k === "size" ? a.size - b.size : k === "mtime" ? a.mtime - b.mtime : ext(a.name).localeCompare(ext(b.name)) || a.name.localeCompare(b.name))));
  };
  const pathOf = (p: Pane, e: Entry) => (e.rel !== undefined ? join(p.path, e.rel) : join(p.path, e.name));
  const selected = (p: Pane) => shown(p).filter(e => p.sel.has(e.rel ?? e.name));

  // ------------------------------------------------------------ actions
  const open = (i: number, e: Entry) => {
    const p = panes[i];
    if (e.dir) return go(i, p.place, pathOf(p, e));
    if (OFFICE.test(e.name)) return nav(docUrl(p.place, pathOf(p, e)));
    const k = kind(e);
    if (["image", "video", "audio", "pdf", "text"].includes(k)) setViewer({ pane: i, entry: e });
    else download(i, [e]);
  };
  const download = (i: number, list: Entry[]) => {
    const p = panes[i];
    if (!list.length) return;
    const a = document.createElement("a");
    if (list.length === 1 && !list[0].dir) a.href = fileUrl(p.place, pathOf(p, list[0]));
    else if (list.some(e => e.rel)) { toast("Download search results one at a time."); return; }
    else a.href = `${API}/tar?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(p.path)}&names=${encodeURIComponent(list.map(e => e.name).join("\n"))}`;
    a.download = ""; document.body.appendChild(a); a.click(); a.remove();
  };
  const transfer = async (op: "move" | "copy", place: string, paths: string[], to: string, toPlace: string) => {
    if (place !== toPlace) { toast("Moving between different places isn't possible — download and upload instead."); return; }
    if (paths.some(x => x === to || (to + "/").startsWith(x + "/"))) { toast("A folder can't go inside itself."); return; }
    if (op === "move" && paths.every(x => parent(x) === to)) return;
    try { await jpost(`/${op}`, { place, paths, to }); toast(`${op === "move" ? "Moved" : "Copied"} ${paths.length} item${paths.length > 1 ? "s" : ""}`); }
    catch (e) { toast((e as Error).message); }
    panes.forEach((q, k) => load(k, q.place, q.path));
  };
  const paste = (i: number, to?: string) => { if (!clip) return; const p = panes[i]; transfer(clip.op === "cut" ? "move" : "copy", clip.place, clip.paths, to ?? p.path, p.place).then(() => clip.op === "cut" && setClip(null)); };
  const copyCut = (i: number, op: "cut" | "copy") => { const p = panes[i]; const s = selected(p); if (!s.length) return; setClip({ op, place: p.place, paths: s.map(e => pathOf(p, e)) }); toast(`${s.length} item${s.length > 1 ? "s" : ""} ${op === "cut" ? "cut" : "copied"} — paste with Ctrl+V`); };

  // uploads (files, and whole folders from a drag)
  const upload = useCallback(async (i: number, files: { file: File; rel: string }[]) => {
    const p = panes[i];
    if (!p.writable) { toast("This folder is read-only for you."); return; }
    const dirs = [...new Set(files.flatMap(f => { const parts = f.rel.split("/").slice(0, -1); return parts.map((_, k) => parts.slice(0, k + 1).join("/")); }))].sort((a, b) => a.split("/").length - b.split("/").length);
    for (const d of dirs) await jpost("/mkdir", { place: p.place, path: join(p.path, parent(d)), name: d.split("/").pop() }).catch(() => undefined);   // already there is fine
    for (const f of files) {
      const id = ++xid.current;
      setXfers(x => [...x, { id, name: f.rel, size: f.file.size, done: 0, state: "queued" }]);
      const folder = join(p.path, parent(f.rel)), name = f.rel.split("/").pop()!;
      const send = (replace: boolean) => new Promise<number>(res => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${API}/upload?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}${replace ? "&replace=1" : ""}`);
        xhr.setRequestHeader("X-GA-Files", "1");
        xhr.upload.onprogress = ev => setXfers(x => x.map(t => (t.id === id ? { ...t, done: ev.loaded, state: "up" } : t)));
        xhr.onload = () => res(xhr.status); xhr.onerror = () => res(0); xhr.onabort = () => res(-1);
        setXfers(x => x.map(t => (t.id === id ? { ...t, xhr, state: "up" } : t)));
        xhr.send(f.file);
      });
      let st = await send(false);
      if (st === 409) { const ok = await new Promise<boolean>(r => setDlg({ kind: "replace", pane: i, names: [name], resolve: r })); st = ok ? await send(true) : -2; }
      setXfers(x => x.map(t => (t.id === id ? { ...t, done: t.size, state: st === 200 ? "ok" : "err", err: st === -1 ? "Cancelled" : st === -2 ? "Skipped" : st === 0 ? "Network error" : st === 413 ? "Too large" : st >= 400 ? `Refused (${st})` : undefined } : t)));
    }
    refresh(i);
  }, [panes, toast]); // eslint-disable-line

  const fromDrop = async (dt: DataTransfer): Promise<{ file: File; rel: string }[]> => {
    const out: { file: File; rel: string }[] = [];
    const walk = async (en: FileSystemEntry, base: string): Promise<void> => {
      if (en.isFile) { const file = await new Promise<File>((r, j) => (en as FileSystemFileEntry).file(r, j)); out.push({ file, rel: base + file.name }); return; }
      const rd = (en as FileSystemDirectoryEntry).createReader();
      for (;;) { const batch = await new Promise<FileSystemEntry[]>((r, j) => rd.readEntries(r, j)); if (!batch.length) break; for (const c of batch) await walk(c, base + en.name + "/"); }
    };
    const ents = [...dt.items].map(it => it.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
    if (ents.length) { for (const e of ents) await walk(e, ""); return out; }
    return [...dt.files].map(f => ({ file: f, rel: f.name }));
  };

  // ------------------------------------------------------------ drag & drop
  const DT = "application/x-nexus-files";
  const onDragStart = (i: number, e: Entry, ev: React.DragEvent) => {
    const p = panes[i];
    const sel = p.sel.has(e.rel ?? e.name) ? selected(p) : [e];
    if (!p.sel.has(e.rel ?? e.name)) upd(i, x => ({ ...x, sel: new Set([e.rel ?? e.name]) }));
    ev.dataTransfer.setData(DT, JSON.stringify({ place: p.place, paths: sel.map(x => pathOf(p, x)) }));
    ev.dataTransfer.effectAllowed = "copyMove";
  };
  const onDrop = async (i: number, target: string | null, ev: React.DragEvent) => {
    ev.preventDefault(); ev.stopPropagation(); setDropOn("");
    const p = panes[i], to = target ?? p.path;
    const raw = ev.dataTransfer.getData(DT);
    if (raw) { const d = JSON.parse(raw); return transfer(ev.ctrlKey || ev.altKey ? "copy" : "move", d.place, d.paths, to, p.place); }
    if (ev.dataTransfer.files.length || ev.dataTransfer.items.length) {
      const files = await fromDrop(ev.dataTransfer);
      if (target !== null && target !== p.path) { const sub = target.slice(p.path ? p.path.length + 1 : 0); upload(i, files.map(f => ({ ...f, rel: join(sub, f.rel) }))); }
      else upload(i, files);
    }
  };
  const dragOver = (key: string) => (ev: React.DragEvent) => { ev.preventDefault(); ev.dataTransfer.dropEffect = ev.dataTransfer.types.includes(DT) ? (ev.ctrlKey || ev.altKey ? "copy" : "move") : "copy"; if (dropOn !== key) setDropOn(key); };

  // ------------------------------------------------------------ selection & keyboard
  const click = (i: number, e: Entry, ev: React.MouseEvent) => {
    setAct(i);
    const k = e.rel ?? e.name, list = shown(panes[i]).map(x => x.rel ?? x.name);
    upd(i, p => {
      if (ev.shiftKey && p.anchor) { const a = list.indexOf(p.anchor), b = list.indexOf(k); const r = list.slice(Math.min(a, b), Math.max(a, b) + 1); return { ...p, sel: new Set(ev.ctrlKey || ev.metaKey ? [...p.sel, ...r] : r) }; }
      if (ev.ctrlKey || ev.metaKey) { const s = new Set(p.sel); s.has(k) ? s.delete(k) : s.add(k); return { ...p, sel: s, anchor: k }; }
      return { ...p, sel: new Set([k]), anchor: k };
    });
  };
  const keyRef = useRef<(ev: KeyboardEvent) => void>(() => {});
  keyRef.current = (ev: KeyboardEvent) => {
    if (!active) return;
    if ((ev.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]") || dlg || viewer) return;
    const p = panes[act]; if (!p) return;
    const list = shown(p), sel = selected(p), c = ev.ctrlKey || ev.metaKey;
    const k = ev.key;
    if (c && k.toLowerCase() === "a") { ev.preventDefault(); upd(act, x => ({ ...x, sel: new Set(list.map(e => e.rel ?? e.name)) })); }
    else if (c && k.toLowerCase() === "c") copyCut(act, "copy");
    else if (c && k.toLowerCase() === "x") copyCut(act, "cut");
    else if (c && k.toLowerCase() === "v") paste(act);
    else if (c && k.toLowerCase() === "i") { ev.preventDefault(); setShowFilter(true); setTimeout(() => (document.getElementById("fx-filter") as HTMLInputElement)?.focus(), 30); }
    else if (c && ev.shiftKey && k.toLowerCase() === "n") { ev.preventDefault(); setDlgText("New folder"); setDlg({ kind: "mkdir", pane: act }); }
    else if (k === "F2" && sel.length === 1) { setDlgText(sel[0].name); setDlg({ kind: "rename", pane: act, entry: sel[0] }); }
    else if (k === "Delete" && sel.length) setDlg({ kind: "delete", pane: act, names: sel.map(e => e.name) });
    else if (k === "Enter" && sel.length === 1) open(act, sel[0]);
    else if (k === "Backspace" || (ev.altKey && k === "ArrowUp")) { ev.preventDefault(); goUp(act); }
    else if (ev.altKey && k === "ArrowLeft") goBack(act);
    else if (ev.altKey && k === "ArrowRight") goFwd(act);
    else if (k === "F5") { ev.preventDefault(); refresh(); }
    else if (k === "F3") setSplit(s => !s);
    else if (k === "F11" || (c && k === "1")) { /* reserved */ }
    else if (k === "Escape") { upd(act, x => ({ ...x, sel: new Set() })); setMenu(null); }
    else if (k.startsWith("Arrow") && list.length) {
      ev.preventDefault();
      const cols = view === "icons" ? Math.max(1, Math.floor(((document.querySelector(`.fx-pane[data-i="${act}"] .fx-grid`) as HTMLElement)?.clientWidth || 600) / 132)) : 1;
      const idx = Math.max(0, list.findIndex(e => (e.rel ?? e.name) === p.anchor));
      const d = k === "ArrowDown" ? cols : k === "ArrowUp" ? -cols : k === "ArrowRight" ? 1 : -1;
      const n = list[Math.min(list.length - 1, Math.max(0, idx + d))];
      upd(act, x => ({ ...x, sel: new Set([n.rel ?? n.name]), anchor: n.rel ?? n.name }));
    }
  };
  useEffect(() => {
    const h = (ev: KeyboardEvent) => keyRef.current(ev);
    addEventListener("keydown", h);
    return () => removeEventListener("keydown", h);
  }, []);
  useEffect(() => { const h = () => setMenu(null); addEventListener("click", h); addEventListener("scroll", h, true); return () => { removeEventListener("click", h); removeEventListener("scroll", h, true); }; }, [active]);

  const doDialog = async () => {
    if (!dlg) return;
    const p = panes[dlg.pane];
    try {
      if (dlg.kind === "mkdir") { await jpost("/mkdir", { place: p.place, path: p.path, name: dlgText.trim() }); toast("Folder created"); }
      if (dlg.kind === "rename" && dlg.entry) { await jpost("/rename", { place: p.place, path: pathOf(p, dlg.entry), name: dlgText.trim() }); toast("Renamed"); }
      if (dlg.kind === "delete") { const s = selected(p); await jpost("/delete", { place: p.place, paths: s.map(e => pathOf(p, e)) }); toast(`Deleted ${s.length} item${s.length > 1 ? "s" : ""}`); }
      setDlg(null); refresh(dlg.pane);
    } catch (e) { toast((e as Error).message); }
  };
  const search = async (i: number, q: string) => {
    const p = panes[i];
    if (!q.trim()) { upd(i, x => ({ ...x, search: "", results: null })); return; }
    upd(i, x => ({ ...x, search: q, results: null, items: x.items }));
    try { const r = await jget<{ items: Entry[] }>(`/search?place=${encodeURIComponent(p.place)}&path=${encodeURIComponent(p.path)}&q=${encodeURIComponent(q)}`); upd(i, x => ({ ...x, results: r.items, sel: new Set() })); }
    catch (e) { toast((e as Error).message); upd(i, x => ({ ...x, search: "" })); }
  };
  const ctx = (i: number, entry: Entry | null, ev: React.MouseEvent | { clientX: number; clientY: number; preventDefault: () => void }) => {
    ev.preventDefault(); setAct(i);
    if (entry && !panes[i].sel.has(entry.rel ?? entry.name)) upd(i, x => ({ ...x, sel: new Set([entry.rel ?? entry.name]), anchor: entry.rel ?? entry.name }));
    setMenu({ x: Math.max(8, Math.min(ev.clientX, innerWidth - 240)), y: Math.max(8, Math.min(ev.clientY, innerHeight - 380)), pane: i, entry });
  };
  const longPress = useRef<number>();
  const touchProps = (i: number, e: Entry | null) => ({
    onTouchStart: (ev: React.TouchEvent) => { const t = ev.touches[0]; longPress.current = window.setTimeout(() => ctx(i, e, { clientX: t.clientX, clientY: t.clientY, preventDefault: () => undefined }), 550); },
    onTouchEnd: () => clearTimeout(longPress.current), onTouchMove: () => clearTimeout(longPress.current),
  });

  if (perr) return <div className="page"><PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} /><div className="glass empty err">{perr}</div></div>;
  if (!places) return <div className="page"><PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} /><Skeleton cards={8} /></div>;
  if (!places.length) return <div className="page"><PageHeader title="Files" icon="folder" color={["#ffe066", "#ff9f0a"]} /><div className="glass empty">You don't have a folder on the NAS yet. Ask IT.</div></div>;
  const placeLabel = (k: string) => places.find(x => x.key === k)?.label || k;
  const activeSel = selected(cur);
  const selSize = activeSel.reduce((a, e) => a + e.size, 0);
  const up = xfers.filter(x => x.state === "up" || x.state === "queued");

  const renderPane = (p: Pane, i: number) => {
    const list = shown(p), crumbs = p.path ? p.path.split("/") : [];
    return (
      <section key={i} data-i={i} data-drop={p.writable ? `Drop here — ${p.path.split("/").pop() || placeLabel(p.place)}` : "Read-only — can't drop here"} className={"fx-pane glass" + (act === i && split ? " act" : "") + (dropOn === `pane${i}` ? " drop" : "")} onMouseDown={() => setAct(i)}
        onDragOver={dragOver(`pane${i}`)} onDragLeave={e => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn(""); }} onDrop={ev => onDrop(i, null, ev)}
        onContextMenu={ev => { if ((ev.target as HTMLElement).closest(".fx-it")) return; upd(i, x => ({ ...x, sel: new Set() })); ctx(i, null, ev); }}>
        <div className="fx-bar">
          <button className="ib" title="Back (Alt+←)" disabled={!p.back.length} onClick={() => goBack(i)}><Icon name="arrow-left" /></button>
          <button className="ib" title="Forward (Alt+→)" disabled={!p.fwd.length} onClick={() => goFwd(i)}><Icon name="arrow-right" /></button>
          <button className="ib" title="Up (Backspace)" disabled={!p.path} onClick={() => goUp(i)}><Icon name="arrow-up" /></button>
          <div className="fx-crumbs">
            <button onClick={() => go(i, p.place, "")} onDragOver={dragOver(`c${i}:`)} onDrop={ev => onDrop(i, "", ev)} className={dropOn === `c${i}:` ? "drop" : ""}><Icon name="hard-drive" size={14} />{placeLabel(p.place)}</button>
            {crumbs.map((c, k) => { const to = crumbs.slice(0, k + 1).join("/"); return <span key={to}><Icon name="chevron" size={12} /><button onClick={() => go(i, p.place, to)} onDragOver={dragOver(`c${i}:${to}`)} onDrop={ev => onDrop(i, to, ev)} className={dropOn === `c${i}:${to}` ? "drop" : ""}>{c}</button></span>; })}
          </div>
          <div className="search2 fx-search"><Icon name="search" size={14} /><input placeholder="Search in here…" defaultValue={p.search} key={p.place + p.path} onKeyDown={e => e.key === "Enter" && search(i, (e.target as HTMLInputElement).value)} onChange={e => !e.target.value && search(i, "")} /></div>
        </div>
        {p.search && <div className="fx-note">{p.results ? `${p.results.length}${p.results.length >= 400 ? "+" : ""} results for “${p.search}” in ${p.path || placeLabel(p.place)}` : "Searching…"} <button className="btn sm" onClick={() => search(i, "")}>Clear search</button></div>}
        <div className="fx-body" onClick={e => { if (e.target === e.currentTarget) upd(i, x => ({ ...x, sel: new Set() })); }} {...touchProps(i, null)}>
          {p.err ? <div className="empty err">{p.err}</div> : !p.items || (p.search && !p.results) ? <Skeleton rows={6} /> : list.length === 0 ? (
            <div className="fx-empty"><Icon name="folder-open" size={40} /><p>{filter ? "Nothing matches the filter." : p.search ? "No results." : "This folder is empty."}</p>{p.writable && !p.search && <p className="faint">Drop files or folders here to upload them.</p>}</div>
          ) : view === "details" ? (
            <div className="fl-table-wrap"><table className="fx-table">
              <thead><tr>{([["name", "Name"], ["size", "Size"], ["type", "Type"], ["mtime", "Modified"]] as [Sort, string][]).map(([k, l]) => <th key={k} onClick={() => setSort(s => [k, s[0] === k ? !s[1] : true])} className={sort[0] === k ? "on" : ""}>{l}{sort[0] === k && (sort[1] ? " ▲" : " ▼")}</th>)}<th aria-label="Actions" /></tr></thead>
              <tbody>{list.map(e => { const k = e.rel ?? e.name, [ic, col] = ICON[kind(e)]; return (
                <tr key={k} className={"fx-it" + (p.sel.has(k) ? " sel" : "") + (clip?.op === "cut" && clip.paths.includes(pathOf(p, e)) ? " cut" : "") + (dropOn === `i${i}:${k}` ? " drop" : "")} draggable onDragStart={ev => onDragStart(i, e, ev)}
                  onClick={ev => click(i, e, ev)} onDoubleClick={() => open(i, e)} onContextMenu={ev => ctx(i, e, ev)} {...(e.dir ? { onDragOver: dragOver(`i${i}:${k}`), onDrop: (ev: React.DragEvent) => onDrop(i, pathOf(p, e), ev) } : {})} {...touchProps(i, e)}>
                  <td><span className="fx-ic" style={{ color: col }}><Icon name={ic} size={18} /></span>{e.rel ?? e.name}</td><td>{e.dir ? "—" : size(e.size)}</td><td>{e.dir ? "Folder" : ext(e.name) || "File"}</td><td>{when(e.mtime)}</td>
                  <td><button type="button" className="fx-more ib sm" aria-label={`Actions for ${e.rel ?? e.name}`} title="Actions" onClick={ev => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); ctx(i, e, { clientX: r.left, clientY: r.bottom, preventDefault: () => undefined }); }}>⋯</button></td></tr>); })}</tbody>
            </table></div>
          ) : (
            <div className={view === "icons" ? "fx-grid" : "fx-compact"}>
              {list.map(e => { const k = e.rel ?? e.name, kd = kind(e), [ic, col] = ICON[kd]; return (
                <div key={k} className={"fx-it" + (p.sel.has(k) ? " sel" : "") + (clip?.op === "cut" && clip.paths.includes(pathOf(p, e)) ? " cut" : "") + (dropOn === `i${i}:${k}` ? " drop" : "")} draggable tabIndex={-1}
                  onDragStart={ev => onDragStart(i, e, ev)} onClick={ev => click(i, e, ev)} onDoubleClick={() => open(i, e)} onContextMenu={ev => ctx(i, e, ev)} title={`${e.rel ?? e.name}\n${e.dir ? "Folder" : size(e.size)} · ${when(e.mtime)}`}
                  {...(e.dir ? { onDragOver: dragOver(`i${i}:${k}`), onDrop: (ev: React.DragEvent) => onDrop(i, pathOf(p, e), ev) } : {})} {...touchProps(i, e)}>
                  <span className="fx-ic" style={{ color: col }}>{view === "icons" && kd === "image" && e.size < 15e6 ? <img loading="lazy" src={fileUrl(p.place, pathOf(p, e), true)} alt="" draggable={false} /> : <Icon name={ic} size={view === "icons" ? 44 : 18} />}{view === "icons" && !e.dir && ext(e.name) && kd !== "image" && <em>{ext(e.name).slice(0, 4)}</em>}</span>
                  <span className="fx-n">{e.rel ?? e.name}</span>{view === "compact" && <small>{e.dir ? "" : size(e.size)}</small>}
                  <button type="button" className="fx-more ib sm" aria-label={`Actions for ${e.rel ?? e.name}`} title="Actions" onClick={ev => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); ctx(i, e, { clientX: r.left, clientY: r.bottom, preventDefault: () => undefined }); }}>⋯</button>
                </div>); })}
            </div>
          )}
        </div>
        <footer className="fx-status">
          <span>{list.filter(e => e.dir).length} folders · {list.filter(e => !e.dir).length} files</span>
          {p.sel.size > 0 && <span><b>{p.sel.size} selected</b>{act === i && selSize ? ` · ${size(selSize)}` : ""}</span>}
          <span className="spacer" />{!p.writable && <span className="chip2">Read-only</span>}{p.free > 0 && <span>{size(p.free)} free</span>}
        </footer>
      </section>
    );
  };

  const one = activeSel.length === 1 ? activeSel[0] : null;
  return (
    <div className="page fx">
      <PageHeader title="Files" sub="Your folders on the NAS — drag files in from the desktop, between folders, or into the other pane" icon="folder" color={["#ffe066", "#ff9f0a"]}
        actions={<div className="row-flex">{headerExtra}
          {cur.writable && <><label className="btn sm primary"><Icon name="upload" size={14} />Upload files<input type="file" multiple hidden onChange={e => { const fl = [...(e.target.files || [])]; e.target.value = ""; upload(act, fl.map(f => ({ file: f, rel: f.name }))); }} /></label>
            <label className="btn sm"><Icon name="folder-plus" size={14} />Upload folder<input type="file" hidden {...{ webkitdirectory: "", directory: "" }} onChange={e => { const fl = [...(e.target.files || [])]; e.target.value = ""; upload(act, fl.map(f => ({ file: f, rel: (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name }))); }} /></label>
            <button className="btn sm" onClick={() => { setDlgText("New folder"); setDlg({ kind: "mkdir", pane: act }); }}><Icon name="folder-plus" size={14} />New folder</button></>}
        </div>} />
      <div className="fx-tools glass">
        <div className="seg" title="View">{([["icons", "grid", "Icons"], ["compact", "list", "Compact"], ["details", "columns", "Details"]] as [View, string, string][]).map(([v, ic, l]) => <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)} title={l}><Icon name={ic} size={14} /> {l}</button>)}</div>
        <label className="selwrap"><Icon name="sort" size={14} /><select value={sort[0]} onChange={e => setSort([e.target.value as Sort, sort[1]])}><option value="name">Name</option><option value="size">Size</option><option value="mtime">Modified</option><option value="type">Type</option></select></label>
        <button className="ib sm" title={sort[1] ? "Ascending" : "Descending"} onClick={() => setSort([sort[0], !sort[1]])}><Icon name={sort[1] ? "arrow-up" : "chevron-down"} size={15} /></button>
        {(showFilter || filter) && <div className="search2" style={{ maxWidth: 260 }}><Icon name="filter" size={14} /><input id="fx-filter" placeholder="Filter by name (Ctrl+I)" value={filter} onChange={e => setFilter(e.target.value)} /></div>}
        {!showFilter && !filter && <button className="btn sm" onClick={() => setShowFilter(true)}><Icon name="filter" size={14} />Filter</button>}
        <span className="spacer" style={{ flex: 1 }} />
        {clip && <span className="chip2"><Icon name={clip.op === "cut" ? "cut" : "copy"} size={12} /> {clip.paths.length} on clipboard <button className="linkbtn" onClick={() => setClip(null)}>clear</button></span>}
        {clip && cur.writable && <button className="btn sm" onClick={() => paste(act)}><Icon name="paste" size={14} />Paste</button>}
        <button className={"btn sm" + (split ? " on" : "")} onClick={() => setSplit(s => !s)} title="Split view (F3)"><Icon name="columns" size={14} />Split</button>
        <button className={"btn sm" + (info ? " on" : "")} onClick={() => setInfo(s => !s)} title="Information panel"><Icon name="info" size={14} />Info</button>
        <button className="ib sm" title="Refresh (F5)" onClick={() => refresh()}><Icon name="refresh" size={15} /></button>
      </div>
      <div className={"fx-main" + (info ? " info" : "")}>
        <aside className="fx-side glass">
          <h4>Places</h4>
          {places.map(pl => <button key={pl.key} className={"fx-place" + (cur.place === pl.key && !cur.path ? " on" : "")} onClick={() => go(act, pl.key, "")} onDragOver={dragOver(`p:${pl.key}`)} onDrop={ev => { if (pl.key === cur.place) onDrop(act, "", ev); }}>
            <Icon name={pl.key === "me" ? "home" : pl.key === "all" ? "hard-drive" : "users"} size={16} /><span>{pl.label}</span>{!pl.writable && <small>read-only</small>}</button>)}
          {onDevice && <button className="fx-place" onClick={onDevice} title="Open the files on the computer you're using in a new tab"><Icon name="laptop" size={16} /><span>This device</span><small>new tab</small></button>}
          <h4>Favourites <button className="ib sm" title="Add this folder" onClick={() => setFavs(f => (f.some(x => x.place === cur.place && x.path === cur.path) ? f : [...f, { place: cur.place, path: cur.path, label: cur.path.split("/").pop() || placeLabel(cur.place) }]))}><Icon name="plus" size={13} /></button></h4>
          {favs.length === 0 && <small className="faint" style={{ padding: "0 10px" }}>Press + to pin the open folder.</small>}
          {favs.map((f, k) => <div key={k} className="fx-fav"><button className={"fx-place" + (cur.place === f.place && cur.path === f.path ? " on" : "")} onClick={() => go(act, f.place, f.path)} title={`${placeLabel(f.place)} / ${f.path}`}><Icon name="star" size={15} /><span>{f.label}</span></button><button className="ib sm" title="Remove" onClick={() => setFavs(x => x.filter((_, j) => j !== k))}><Icon name="x" size={12} /></button></div>)}
          {recent.length > 0 && <><h4>Recent</h4>{recent.slice(0, 6).map((f, k) => <button key={k} className="fx-place" onClick={() => go(act, f.place, f.path)} title={`${placeLabel(f.place)} / ${f.path}`}><Icon name="history" size={15} /><span>{f.label}</span></button>)}</>}
          <h4>Network <button className="ib sm" title="Add a network location" onClick={() => setNetDlg({ label: "", addr: "", add: true })}><Icon name="plus" size={13} /></button></h4>
          {places.filter(p => p.unc).map(p => <button key={"n" + p.key} className="fx-place" onClick={() => setNetDlg({ label: p.label, addr: p.unc!, smb: p.smb })} title={p.unc}><Icon name="network" size={15} /><span>{p.label} on the NAS</span></button>)}
          {nets.map((n, k) => <div key={"u" + k} className="fx-fav"><button className="fx-place" onClick={() => setNetDlg(n)} title={n.addr}><Icon name="globe" size={15} /><span>{n.label}</span></button><button className="ib sm" title="Remove" onClick={() => setNets(x => x.filter((_, j) => j !== k))}><Icon name="x" size={12} /></button></div>)}
          {xfers.length > 0 && <><h4>Transfers {up.length > 0 && <small>{up.length} running</small>}<button className="linkbtn" onClick={() => setXfers(x => x.filter(t => t.state === "up" || t.state === "queued"))}>clear</button></h4>
            <div className="fx-xfers">{xfers.slice(-30).reverse().map(t => <div key={t.id} className={"fx-x " + t.state}><span title={t.name}>{t.name}</span>
              <div className="pw-meter"><i style={{ width: `${t.size ? (100 * t.done) / t.size : t.state === "ok" ? 100 : 0}%`, background: t.state === "err" ? "var(--crit)" : t.state === "ok" ? "var(--ok)" : undefined }} /></div>
              <small>{t.state === "up" ? `${size(t.done)} of ${size(t.size)}` : t.state === "ok" ? "Done" : t.state === "err" ? t.err || "Failed" : "Waiting"}{t.state === "up" && <button className="linkbtn" onClick={() => t.xhr?.abort()}> cancel</button>}</small></div>)}</div></>}
        </aside>
        <div className={"fx-panes" + (split ? " split" : "")}>{panes.map(renderPane)}</div>
        {info && <aside className="fx-info glass"><Info pane={cur} one={one} count={activeSel.length} selSize={selSize} pathOf={e => pathOf(cur, e)} placeLabel={placeLabel(cur.place)} onOpen={e => open(act, e)} onDownload={() => download(act, activeSel)} /></aside>}
      </div>

      {menu && (() => {
        const p = panes[menu.pane], s = selected(p), w = p.writable;
        const item = (ic: string, l: string, fn: () => void, dis = false, kbd = "") => <button disabled={dis} onClick={() => { setMenu(null); fn(); }}><Icon name={ic} size={15} /><span>{l}</span>{kbd && <kbd>{kbd}</kbd>}</button>;
        return <div className="fx-menu glass" style={{ left: menu.x, top: menu.y }} onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
          {menu.entry ? <>
            {item(menu.entry.dir ? "folder-open" : "eye", menu.entry.dir ? "Open" : OFFICE.test(menu.entry.name) ? `Open in ${officeApp(menu.entry.name)}` : "Open / preview", () => open(menu.pane, menu.entry!), s.length > 1, "Enter")}
            {!menu.entry.dir && OFFICE.test(menu.entry.name) && item("pencil", `Edit in ${officeApp(menu.entry.name)}`, () => nav(docUrl(p.place, pathOf(p, menu.entry!), "edit")), !w || s.length > 1)}
            {split && menu.entry.dir && item("columns", "Open in the other pane", () => go(1 - menu.pane, p.place, pathOf(p, menu.entry!)))}
            {item("download", s.length > 1 || menu.entry.dir ? "Download as .tar" : "Download", () => download(menu.pane, s))}
            <hr />
            {item("cut", "Cut", () => copyCut(menu.pane, "cut"), !w, "Ctrl+X")}
            {item("copy", "Copy", () => copyCut(menu.pane, "copy"), false, "Ctrl+C")}
            {menu.entry.dir && clip && item("paste", "Paste into this folder", () => paste(menu.pane, pathOf(p, menu.entry!)), !w)}
            {item("pencil", "Rename", () => { setDlgText(menu.entry!.name); setDlg({ kind: "rename", pane: menu.pane, entry: menu.entry! }); }, !w || s.length !== 1 || !!menu.entry.rel, "F2")}
            {menu.entry.dir && item("star", "Add to favourites", () => setFavs(f => [...f, { place: p.place, path: pathOf(p, menu.entry!), label: menu.entry!.name }]))}
            <hr />
            {item("trash", `Delete${s.length > 1 ? ` ${s.length} items` : ""}`, () => setDlg({ kind: "delete", pane: menu.pane, names: s.map(e => e.name) }), !w, "Del")}
            {item("info", "Properties", () => setInfo(true))}
          </> : <>
            {item("folder-plus", "New folder", () => { setDlgText("New folder"); setDlg({ kind: "mkdir", pane: menu.pane }); }, !w, "Ctrl+Shift+N")}
            {item("paste", `Paste${clip ? ` ${clip.paths.length} item${clip.paths.length > 1 ? "s" : ""}` : ""}`, () => paste(menu.pane), !w || !clip, "Ctrl+V")}
            {item("check-square", "Select all", () => upd(menu.pane, x => ({ ...x, sel: new Set(shown(x).map(e => e.rel ?? e.name)) })), false, "Ctrl+A")}
            <hr />
            {item("grid", "Icons", () => setView("icons"))}{item("list", "Compact", () => setView("compact"))}{item("columns", "Details", () => setView("details"))}
            <hr />
            {item("refresh", "Refresh", () => refresh(menu.pane), false, "F5")}
          </>}
        </div>;
      })()}

      {dlg && dlg.kind !== "replace" && <Modal title={{ rename: "Rename", mkdir: "New folder", delete: "Delete" }[dlg.kind]} onClose={() => setDlg(null)} width={460}
        footer={<><button className="btn" onClick={() => setDlg(null)}>Cancel</button><button className={"btn " + (dlg.kind === "delete" ? "danger" : "primary")} disabled={dlg.kind !== "delete" && !dlgText.trim()} onClick={doDialog}>{dlg.kind === "delete" ? "Delete" : dlg.kind === "mkdir" ? "Create" : "Rename"}</button></>}>
        {dlg.kind === "delete" ? <p>Delete {dlg.names!.length === 1 ? <b>{dlg.names![0]}</b> : <b>{dlg.names!.length} items</b>}? {dlg.names!.length > 1 && <small className="faint" style={{ display: "block" }}>{dlg.names!.slice(0, 8).join(", ")}{dlg.names!.length > 8 ? "…" : ""}</small>}This can't be undone from here (ask IT for the NAS snapshots).</p>
          : <input className="input" autoFocus value={dlgText} onChange={e => setDlgText(e.target.value)} onFocus={e => { const v = e.target.value, d = v.lastIndexOf("."); e.target.setSelectionRange(0, dlg.kind === "rename" && d > 0 ? d : v.length); }} onKeyDown={e => { if (e.key === "Enter" && dlgText.trim()) doDialog(); }} />}
      </Modal>}
      {dlg && dlg.kind === "replace" && <Modal title="Already there" onClose={() => { dlg.resolve?.(false); setDlg(null); }} width={440}
        footer={<><button className="btn" onClick={() => { dlg.resolve?.(false); setDlg(null); }}>Skip</button><button className="btn primary" onClick={() => { dlg.resolve?.(true); setDlg(null); }}>Replace</button></>}>
        <p><b>{dlg.names?.[0]}</b> already exists in this folder. Replace it with the one you're uploading?</p>
      </Modal>}
      {netDlg && <Modal title={netDlg.add ? "Add a network location" : netDlg.label} onClose={() => setNetDlg(null)} width={560}
        footer={netDlg.add ? <><button className="btn" onClick={() => setNetDlg(null)}>Cancel</button><button className="btn primary" disabled={!netDlg.label.trim() || !netDlg.addr.trim()} onClick={() => { setNets(x => [...x, { label: netDlg.label.trim(), addr: netDlg.addr.trim() }]); setNetDlg(null); }}>Add</button></> : <button className="btn" onClick={() => setNetDlg(null)}>Close</button>}>
        {netDlg.add ? <div style={{ display: "grid", gap: 12 }}>
          <div className="field"><label>Name</label><input className="input" autoFocus placeholder="e.g. Finance shared drive" value={netDlg.label} onChange={e => setNetDlg({ ...netDlg, label: e.target.value })} /></div>
          <div className="field"><label>Address</label><input className="input mono" placeholder="\\192.168.1.10\Share  ·  smb://server/share  ·  https://…" value={netDlg.addr} onChange={e => setNetDlg({ ...netDlg, addr: e.target.value })} /></div>
          <small className="faint">Saved in this browser. Web addresses open directly; network shares show how to connect from each kind of computer.</small></div>
          : <NetHelp addr={netDlg.addr} smb={netDlg.smb} onCopy={t => navigator.clipboard?.writeText(t).then(() => toast("Copied")).catch(() => toast("Copy failed"))} />}
      </Modal>}
      {viewer && <Viewer pane={panes[viewer.pane]} entry={viewer.entry} list={shown(panes[viewer.pane]).filter(e => !e.dir && ["image", "video", "audio", "pdf", "text"].includes(kind(e)))} pathOf={e => pathOf(panes[viewer.pane], e)}
        onClose={() => setViewer(null)} onPick={e => setViewer({ ...viewer, entry: e })} onDownload={e => download(viewer.pane, [e])} />}
    </div>
  );
}

function Info({ pane, one, count, selSize, pathOf, placeLabel, onOpen, onDownload }: { pane: Pane; one: Entry | null; count: number; selSize: number; pathOf: (e: Entry) => string; placeLabel: string; onOpen: (e: Entry) => void; onDownload: () => void }) {
  const [du, setDu] = useState<{ bytes: number; files: number; folders: number } | null>(null), [busy, setBusy] = useState(false);
  const [txt, setTxt] = useState<string | null>(null);
  const key = one ? pathOf(one) : pane.path;
  useEffect(() => { setDu(null); setTxt(null); }, [key]);
  useEffect(() => {
    if (one && kind(one) === "text" && one.size < 256e3) fetch(fileUrl(pane.place, pathOf(one), true), { credentials: "same-origin" }).then(r => (r.ok ? r.text() : "")).then(t => setTxt(t.slice(0, 4000))).catch(() => undefined);
  }, [key]); // eslint-disable-line
  const measure = async (path: string) => { setBusy(true); try { setDu(await jget(`/size?place=${encodeURIComponent(pane.place)}&path=${encodeURIComponent(path)}`)); } catch { /* shown as nothing */ } finally { setBusy(false); } };
  if (count > 1) return <div className="fx-infob"><div className="fx-prev"><Icon name="layers" size={56} /></div><h3>{count} items selected</h3><p className="faint">{size(selSize)} in files</p><button className="btn sm" onClick={onDownload}><Icon name="download" size={14} />Download as .tar</button></div>;
  const e = one, k = e ? kind(e) : "folder", [ic, col] = ICON[k];
  const url = e ? fileUrl(pane.place, pathOf(e), true) : "";
  return (
    <div className="fx-infob">
      <div className="fx-prev" style={{ color: col }}>
        {e && k === "image" ? <img src={url} alt="" /> : e && k === "video" ? <video src={url} controls preload="metadata" /> : e && k === "audio" ? <audio src={url} controls preload="none" /> : e && k === "text" && txt !== null ? <pre>{txt || "(empty)"}</pre> : <Icon name={ic} size={64} />}
      </div>
      <h3 title={e ? e.name : pane.path}>{e ? e.name : pane.path.split("/").pop() || placeLabel}</h3>
      <dl className="fx-props">
        <dt>Type</dt><dd>{e ? (e.dir ? "Folder" : e.type || `${ext(e.name) || "Unknown"} file`) : "Folder"}</dd>
        {e && !e.dir && <><dt>Size</dt><dd>{size(e.size)} <small className="faint">({e.size.toLocaleString()} bytes)</small></dd></>}
        {e && <><dt>Modified</dt><dd>{when(e.mtime)}</dd></>}
        <dt>Location</dt><dd>{placeLabel}{pane.path ? ` / ${e?.rel ? pathOf(e).split("/").slice(0, -1).join(" / ") : pane.path.split("/").join(" / ")}` : ""}</dd>
        {(!e || e.dir) && <><dt>Contents</dt><dd>{du ? `${size(du.bytes)} · ${du.files.toLocaleString()} files · ${du.folders.toLocaleString()} folders` : <button className="linkbtn" disabled={busy} onClick={() => measure(e ? pathOf(e) : pane.path)}>{busy ? "Measuring…" : "Calculate size"}</button>}</dd></>}
        {!e && <><dt>Items</dt><dd>{pane.items?.length ?? "—"}</dd><dt>Access</dt><dd>{pane.writable ? "Read & write" : "Read only"}</dd></>}
      </dl>
      {e && <div className="row-flex"><button className="btn sm primary" onClick={() => onOpen(e)}><Icon name={e.dir ? "folder-open" : "eye"} size={14} />Open</button><button className="btn sm" onClick={onDownload}><Icon name="download" size={14} />Download</button></div>}
    </div>
  );
}

function Viewer({ pane, entry, list, pathOf, onClose, onPick, onDownload }: { pane: Pane; entry: Entry; list: Entry[]; pathOf: (e: Entry) => string; onClose: () => void; onPick: (e: Entry) => void; onDownload: (e: Entry) => void }) {
  const i = list.findIndex(e => e === entry || (e.rel ?? e.name) === (entry.rel ?? entry.name));
  const [txt, setTxt] = useState<string | null>(null);
  const url = fileUrl(pane.place, pathOf(entry), true), k = kind(entry);
  useEffect(() => {
    setTxt(null);
    if (k !== "text") return;
    let alive = true;
    fetch(url, { credentials: "same-origin" })
      .then(r => {
        if (r.status === 401 && !location.pathname.startsWith("/signin")) {
          location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
          throw new Error("Not signed in");
        }
        if (!r.ok) throw new Error(r.statusText);
        return r.text();
      })
      .then(t => { if (alive) setTxt(t.slice(0, 500000)); })
      .catch(() => { if (alive) setTxt("(couldn't read the file)"); });
    return () => { alive = false; };
  }, [url, k]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight" && i < list.length - 1) onPick(list[i + 1]); if (e.key === "ArrowLeft" && i > 0) onPick(list[i - 1]); };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [i, list, onClose, onPick]);
  const big = useMemo(() => k, [k]);
  return (
    <div className="scrim center fx-viewer" onClick={onClose}>
      <div className="fx-vbox" onClick={e => e.stopPropagation()}>
        <header><b>{entry.name}</b><small className="faint">{size(entry.size)} · {i + 1} of {list.length}</small><span className="spacer" style={{ flex: 1 }} />
          <button className="ib" title="Previous (←)" disabled={i <= 0} onClick={() => onPick(list[i - 1])}><Icon name="arrow-left" /></button>
          <button className="ib" title="Next (→)" disabled={i >= list.length - 1} onClick={() => onPick(list[i + 1])}><Icon name="arrow-right" /></button>
          <button className="ib" title="Download" onClick={() => onDownload(entry)}><Icon name="download" /></button>
          <button className="ib" title="Close (Esc)" onClick={onClose}><Icon name="x" /></button></header>
        <div className="fx-vbody">
          {big === "image" ? <img src={url} alt={entry.name} /> : big === "video" ? <video src={url} controls autoPlay /> : big === "audio" ? <audio src={url} controls autoPlay /> : big === "pdf" ? <iframe src={url} title={entry.name} /> : <pre>{txt ?? "Loading…"}</pre>}
        </div>
      </div>
    </div>
  );
}

function NetHelp({ addr, smb, onCopy }: { addr: string; smb?: string; onCopy: (t: string) => void }) {
  const web = /^https?:/i.test(addr);
  const unc = web ? "" : addr.startsWith("smb://") ? "\\\\" + addr.slice(6).replace(/\//g, "\\") : addr;
  const smbUrl = web ? "" : smb || (addr.startsWith("smb://") ? addr : "smb://" + addr.replace(/^\\\\/, "").replace(/\\/g, "/"));
  const [os, setOs] = useState(() => (/Mac/.test(navigator.platform) ? "mac" : /Android/.test(navigator.userAgent) ? "android" : /Linux/.test(navigator.platform) ? "linux" : "windows"));
  if (web) return <div style={{ display: "grid", gap: 10 }}><pre className="code">{addr}</pre><div className="row-flex"><a className="btn sm primary" href={addr} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} />Open</a><button className="btn sm" onClick={() => onCopy(addr)}><Icon name="copy" size={14} />Copy</button></div></div>;
  const steps: Record<string, [string, string[]]> = {
    windows: [unc, ["Press Win+E (File Explorer).", "Paste the address into the address bar and press Enter — or right-click This PC → Map network drive… and paste it as the folder.", "Sign in with your company user name and password if asked (CORP\\username)."]],
    mac: [smbUrl, ["In Finder press Cmd+K (Go → Connect to Server).", "Paste the address and press Connect.", "Choose Registered User and sign in with your company user name and password."]],
    linux: [smbUrl, ["In Files (Nautilus/Dolphin) open Other Locations / Network.", "Paste the address into Connect to Server.", "Sign in with your company account (domain CORP)."]],
    android: [smbUrl, ["Install a file app with SMB support (e.g. CX File Explorer or Solid Explorer).", "Add a network location (SMB) with server 192.168.1.10 and your company account.", "Works on the office Wi-Fi or with the VPN on."]],
  };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="seg">{[["windows", "Windows"], ["mac", "macOS"], ["linux", "Linux"], ["android", "Android"]].map(([k, l]) => <button key={k} className={os === k ? "on" : ""} onClick={() => setOs(k)}>{l}</button>)}</div>
      <pre className="code">{steps[os][0]}</pre>
      <div className="row-flex"><button className="btn sm primary" onClick={() => onCopy(steps[os][0])}><Icon name="copy" size={14} />Copy address</button></div>
      <ol className="en-steps">{steps[os][1].map((t, i) => <li key={i}><span>{i + 1}</span><div>{t}</div></li>)}</ol>
      <small className="faint">Network folders open only in the office or with the VPN connected. Here in the browser the same folders work from anywhere.</small>
    </div>
  );
}
