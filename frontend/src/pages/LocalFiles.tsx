// "This device": browse the files on the computer you're using, next to the NAS. Browsers never let a web page list a
// computer's drives on its own — you choose a drive or folder once (e.g. C:\, Desktop, Documents) and the dashboard can
// then show it. Chrome / Edge (File System Access API): folders are remembered on this device, and you can preview,
// create folders, delete and send files to the NAS. Firefox / Safari: pick a folder to read it for this session.
// Nothing on the device leaves it unless you press "Send to NAS".
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { isSafeImageMime } from "../lib/safe";
import { Icon } from "../components/bits";
import { Confirm, Modal } from "../components/ui";
import { ProgressButton, SearchExpand } from "../motion";
import { useApp } from "../store";

type H = FileSystemDirectoryHandle;
interface Ent { name: string; dir: boolean; size: number; mod: number; type: string; handle?: FileSystemHandle; file?: File; label?: string; free?: number; hidden?: boolean }
interface Pc { key: string; name: string; online: boolean; os: string; users: string[]; match: boolean; mine: boolean }
interface Root { id: string; name: string; handle?: H; files?: { f: File; rel: string }[]; pc?: string }

const FSA = typeof window !== "undefined" && "showDirectoryPicker" in window;
const size = (n: number) => { if (!n) return "—"; const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; };
const kind = (e: Ent) => e.dir ? "folder" : /^image\//.test(e.type) ? "file-image" : /^video\//.test(e.type) ? "file-video" : /^audio\//.test(e.type) ? "music" : /pdf$/.test(e.type) ? "file-text" : /zip|rar|7z|tar|gz/.test(e.name) ? "file-archive" : /\.(txt|md|csv|json|log|xml|ini|ps1|bat|py|js|ts|html|css)$/i.test(e.name) ? "file-code" : "file";
const COL: Record<string, string> = { folder: "#ffcc4d", "file-image": "#5ef0b0", "file-video": "#ff6ad5", music: "#bf5af2", "file-text": "#ff6a5c", "file-archive": "#ff9f0a", "file-code": "#64d2ff", file: "#9fb0cf" };
const MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", txt: "text/plain" };
const guess = (n: string, t: string) => t || MIME[n.split(".").pop()?.toLowerCase() || ""] || "";
const safeBlobMime = (m: string) => {
  const clean = (m || "").split(";")[0].trim().toLowerCase();
  if (isSafeImageMime(clean) || /^video\/(mp4|webm|ogg)$/.test(clean) || /^audio\/(mpeg|wav|ogg|webm)$/.test(clean) || clean === "application/pdf" || clean === "text/plain") return clean;
  return "application/octet-stream";
};

// remembered folders (Chrome / Edge keep the permission handle in IndexedDB on this device only)
const idb = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open("nexus-local-files", 1); r.onupgradeneeded = () => r.result.createObjectStore("roots"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function loadRoots(): Promise<Root[]> {
  try { const db = await idb(); return await new Promise(ok => { const out: Root[] = []; const c = db.transaction("roots").objectStore("roots").openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.push({ id: String(cur.key), name: (cur.value as H).name, handle: cur.value as H }); cur.continue(); } else ok(out); }; c.onerror = () => ok([]); }); }
  catch { return []; }
}
async function saveRoot(id: string, h: H | null) { try { const db = await idb(); const tx = db.transaction("roots", "readwrite"); if (h) tx.objectStore("roots").put(h, id); else tx.objectStore("roots").delete(id); } catch { /* private window */ } }

export default function LocalFiles({ onWhere }: { onWhere?: (w: { label: string }) => void }) {
  const { toast, me } = useApp();
  const superadmin = !!me.user.superadmin;          // browsing company PCs is for superadmins only
  const [roots, setRoots] = useState<Root[]>([]), [root, setRoot] = useState<Root | null>(null), [path, setPath] = useState<string[]>([]);
  const [items, setItems] = useState<Ent[] | null>(null), [err, setErr] = useState(""), [need, setNeed] = useState(false);
  const [q, setQ] = useState(""), [view, setView] = useState<"list" | "icons">("list"), [sort, setSort] = useState<"name" | "size" | "mod">("name");
  const [sel, setSel] = useState<Set<string>>(new Set()), [prev, setPrev] = useState<{ e: Ent; url: string; text?: string; dl?: string } | null>(null);
  useEffect(() => () => { if (prev?.url.startsWith("blob:")) URL.revokeObjectURL(prev.url); }, [prev]);
  const [del, setDel] = useState<Ent[] | null>(null), [mk, setMk] = useState<string | null>(null), [busy, setBusy] = useState("");
  useEffect(() => { let alive = true; if (FSA) loadRoots().then(r => alive && setRoots(r)); return () => { alive = false; }; }, []);
  // My PC: company PCs reached through their MeshCentral agent — real drives, from anywhere, no picking
  const [pcs, setPcs] = useState<Pc[] | null>(null), [pcAdmin, setPcAdmin] = useState(false), [pcPick, setPcPick] = useState(false), [pcQ, setPcQ] = useState(""), [showHidden, setShowHidden] = useState(false);
  const pcRoot = (x: Pc): Root => ({ id: "pc:" + x.key, name: x.name, pc: x.key });
  useEffect(() => {
    if (!superadmin) return;
    let alive = true;
    api.get<{ pcs: Pc[]; admin: boolean }>("/api/mypc/pcs").then(d => {
      if (!alive) return;
      setPcs(d.pcs); setPcAdmin(d.admin);
      const m = d.pcs.find(x => x.mine && x.online) || (!d.admin ? d.pcs.find(x => x.match && x.online) : undefined);
      if (m) setRoot(r => r || pcRoot(m));
    }).catch(() => { if (alive) setPcs([]); });
    return () => { alive = false; };
  }, [superadmin]);
  const myPcs = (pcs || []).filter(x => x.mine || x.match);
  const choosePc = async (x: Pc) => { await api.post("/api/mypc/choose", { key: x.key }).catch(() => undefined); setPcs(l => (l || []).map(y => ({ ...y, mine: y.key === x.key }))); setPcPick(false); setRoot(pcRoot(x)); setPath([]); };
  const winPath = (p: string[]) => (p.length ? p[0] + p.slice(1).join("\\") : "");
  useEffect(() => { onWhere?.({ label: root ? [root.name, ...path].slice(-1)[0] : "This device" }); }, [root, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const listSeq = useRef(0);
  const dirOf = useCallback(async (r: Root, p: string[]) => { let d = r.handle!; for (const n of p) d = await d.getDirectoryHandle(n); return d; }, []);
  const list = useCallback(async (r: Root, p: string[]) => {
    const seq = ++listSeq.current;
    setItems(null); setErr(""); setSel(new Set());
    try {
      if (r.pc) {
        const d = await api.get<{ items: { n: string; d: number; s: number; f?: number; l?: string; t: number; h?: number }[] }>(`/api/mypc/ls?key=${encodeURIComponent(r.pc)}&path=${encodeURIComponent(winPath(p))}`);
        if (seq !== listSeq.current) return;
        setItems(d.items.map(x => ({ name: x.n, dir: !!x.d, size: x.s || 0, mod: (x.t || 0) * 1000, type: guess(x.n, ""), label: x.l, free: x.f, hidden: !!x.h })));
        return;
      }
      if (r.handle) {
        const perm = await (r.handle as unknown as { queryPermission: (o: object) => Promise<string> }).queryPermission({ mode: "readwrite" });
        if (seq !== listSeq.current) return;
        if (perm !== "granted") { const rp = await (r.handle as unknown as { queryPermission: (o: object) => Promise<string> }).queryPermission({ mode: "read" }); if (seq !== listSeq.current) return; if (rp !== "granted") { setNeed(true); setItems([]); return; } }
        setNeed(false);
        const d = await dirOf(r, p), out: Ent[] = [];
        for await (const h of (d as unknown as { values: () => AsyncIterable<FileSystemHandle> }).values()) {
          if (seq !== listSeq.current) return;
          if (out.length >= 3000) break;
          if (h.kind === "directory") out.push({ name: h.name, dir: true, size: 0, mod: 0, type: "", handle: h });
          else { try { const f = await (h as FileSystemFileHandle).getFile(); out.push({ name: h.name, dir: false, size: f.size, mod: f.lastModified, type: guess(h.name, f.type), handle: h, file: f }); } catch { out.push({ name: h.name, dir: false, size: 0, mod: 0, type: "", handle: h }); } }
        }
        if (seq === listSeq.current) setItems(out);
      } else if (r.files) {
        // Firefox / Safari: a folder picked with <input webkitdirectory> — rebuild its tree from the relative paths
        const pre = [r.name, ...p].join("/") + "/", seen = new Map<string, Ent>();
        for (const { f, rel } of r.files) {
          if (!rel.startsWith(pre)) continue;
          const rest = rel.slice(pre.length), part = rest.split("/")[0];
          if (rest.includes("/")) { const e = seen.get(part) || { name: part, dir: true, size: 0, mod: 0, type: "" }; e.size += f.size; e.mod = Math.max(e.mod, f.lastModified); seen.set(part, e); }
          else seen.set(part, { name: part, dir: false, size: f.size, mod: f.lastModified, type: guess(f.name, f.type), file: f });
        }
        if (seq === listSeq.current) setItems([...seen.values()]);
      }
    } catch (e) { if (seq === listSeq.current) { setErr((e as Error).message); setItems([]); } }
  }, [dirOf]);
  useEffect(() => { if (root) list(root, path); }, [root, path, list]);

  const pick = async () => {
    try {
      const h = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<H> }).showDirectoryPicker({ mode: "readwrite", id: "nexus-local" });
      const r = { id: `${h.name}-${Date.now()}`, name: h.name, handle: h };
      await saveRoot(r.id, h); setRoots(x => [...x, r]); setRoot(r); setPath([]);
    } catch (e) { explain(e as Error); }
  };
  const explain = (e: Error) => {
    if (e.name === "AbortError") return;
    if (e.name === "SecurityError" || e.name === "NotAllowedError" || /system files|not allowed/i.test(e.message))
      setErr("Your browser won't open that folder — whole drives (C:\\) and system folders like Windows, Program Files or your user folder itself are blocked for websites. Pick a folder inside them instead, e.g. Desktop, Documents, Downloads or D:\\Data.");
    else setErr(`Couldn't open it: ${e.message}`);
  };
  const pickFolderInput = (fl: FileList | null) => {
    const files = [...(fl || [])]; if (!files.length) { setErr("That folder looks empty — or the browser didn't share its files. Try a folder with files in it."); return; }
    const list = files.map(f => ({ f, rel: (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name }));
    const top = list[0].rel.split("/")[0];
    const r = { id: `in-${Date.now()}`, name: top, files: list }; setErr(""); setRoots(x => [...x, r]); setRoot(r); setPath([]);
  };
  // drag a folder from Windows Explorer / Finder onto the page (works in Chrome, Edge and Firefox)
  const [dropOn, setDropOn] = useState(false), [reading, setReading] = useState("");
  const onDrop = async (ev: React.DragEvent) => {
    ev.preventDefault(); setDropOn(false);
    const items = [...ev.dataTransfer.items].filter(i => i.kind === "file");
    for (const it of items) {
      const h = await (it as unknown as { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.().catch(() => null);
      if (h && h.kind === "directory") { const r = { id: `${h.name}-${Date.now()}`, name: h.name, handle: h as H }; await saveRoot(r.id, h as H); setErr(""); setRoots(x => [...x, r]); setRoot(r); setPath([]); return; }
      const en = (it as unknown as { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
      if (en && en.isDirectory) {
        const out: { f: File; rel: string }[] = [];
        const walk = async (e: FileSystemEntry, pre: string): Promise<void> => {
          if (out.length >= 20000) return;
          if (e.isFile) { const f = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)); out.push({ f, rel: `${pre}${e.name}` }); if (out.length % 200 === 0) setReading(`Reading… ${out.length} files`); return; }
          const rd = (e as FileSystemDirectoryEntry).createReader();
          for (;;) { const batch = await new Promise<FileSystemEntry[]>((ok, no) => rd.readEntries(ok, no)); if (!batch.length) break; for (const c of batch) await walk(c, `${pre}${e.name}/`); }
        };
        setReading("Reading…"); try { await walk(en, ""); } finally { setReading(""); }
        const r = { id: `in-${Date.now()}`, name: en.name, files: out }; setErr(""); setRoots(x => [...x, r]); setRoot(r); setPath([]);
        if (out.length >= 20000) toast("Showing the first 20,000 files of that folder");
        return;
      }
    }
    setErr("Drop a folder (not single files) to browse it here.");
  };
  const grant = async () => { if (!root?.handle) return; const ok = await (root.handle as unknown as { requestPermission: (o: object) => Promise<string> }).requestPermission({ mode: "readwrite" }); if (ok === "granted") list(root, path); };
  const forget = async (r: Root) => { await saveRoot(r.id, null); setRoots(x => x.filter(y => y.id !== r.id)); if (root?.id === r.id) { setRoot(null); setItems(null); } };

  const shown = useMemo(() => (items || []).filter(e => (showHidden || !e.hidden) && (!q || e.name.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => Number(b.dir) - Number(a.dir) || (sort === "size" ? b.size - a.size : sort === "mod" ? b.mod - a.mod : a.name.localeCompare(b.name, undefined, { numeric: true }))), [items, q, sort, showHidden]);
  const chosen = shown.filter(e => sel.has(e.name));
  const open = async (e: Ent) => {
    if (e.dir) { setPath(p => [...p, e.name]); return; }
    if (root?.pc) {
      setBusy(`Fetching ${e.name} from ${root.name}…`);
      try {
        const r = await api.post<{ token: string; name: string; size: number }>("/api/mypc/get", { key: root.pc, path: winPath([...path, e.name]) });
        const url = `/app/api/mypc/file/${r.token}?inline=1`;
        const text = /file-code/.test(kind(e)) && r.size < 512e3 ? await fetch(url, { credentials: "same-origin" }).then(x => x.text()) : undefined;
        setPrev({ e: { ...e, size: r.size }, url, text, dl: `/app/api/mypc/file/${r.token}` });
      } catch (x) { toast((x as Error).message); } finally { setBusy(""); }
      return;
    }
    const f = e.file || (e.handle ? await (e.handle as FileSystemFileHandle).getFile() : null); if (!f) return;
    const rawMime = guess(f.name, f.type);
    const url = URL.createObjectURL(new Blob([f], { type: safeBlobMime(rawMime) }));
    const text = (/file-code/.test(kind(e)) || /\.svg$/i.test(e.name)) && f.size < 512e3 ? await f.text() : undefined;
    setPrev({ e, url, text });
  };
  const sendToNas = async (setPct?: (p: number | null) => void): Promise<boolean> => {
    const files: File[] = [];
    for (const e of chosen.filter(x => !x.dir)) {
      if (root?.pc) { setBusy(`Fetching ${e.name}…`); try { const r = await api.post<{ token: string }>("/api/mypc/get", { key: root.pc, path: winPath([...path, e.name]) }); const b = await fetch(`/app/api/mypc/file/${r.token}`, { credentials: "same-origin" }).then(x => x.blob()); files.push(new File([b], e.name)); } catch (x) { toast(`${e.name}: ${(x as Error).message}`); } }
      else files.push(e.file || (await (e.handle as FileSystemFileHandle).getFile()));
    }
    setBusy("");
    if (!files.length) { toast("Pick one or more files (folders aren't sent)"); return false; }
    await fetch("/files/api/mkdir", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-GA-Files": "1" }, body: JSON.stringify({ place: "me", path: "", name: "From my devices" }) }).catch(() => undefined);   // already there is fine
    let ok = 0;
    for (const [i, f] of files.entries()) {
      setBusy(`Sending ${i + 1} of ${files.length}: ${f.name}`);
      setPct?.(Math.round((i / files.length) * 100));
      const r = await fetch(`/files/api/upload?place=me&path=${encodeURIComponent("From my devices")}&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f, credentials: "same-origin", headers: { "X-GA-Files": "1" } }).catch(() => null);
      if (r?.status === 401 && !location.pathname.startsWith("/signin")) { location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`; return false; }
      if (r?.ok) ok++;
      setPct?.(Math.round(((i + 1) / files.length) * 100));
    }
    setBusy(""); toast(ok === files.length ? `Sent ${ok} file(s) to My files › From my devices` : `Sent ${ok} of ${files.length} — some failed`);
    return ok > 0;
  };
  const remove = async (list: Ent[]) => {
    if (!root?.handle) return;
    const d = await dirOf(root, path);
    for (const e of list) await (d as unknown as { removeEntry: (n: string, o: object) => Promise<void> }).removeEntry(e.name, { recursive: e.dir });
    toast(`Deleted ${list.length} item(s) from this device`); list.length && listAgain();
  };
  const listAgain = () => root && list(root, path);
  const mkdir = async (name: string) => { if (!root?.handle || !name.trim()) return; const d = await dirOf(root, path); await d.getDirectoryHandle(name.trim(), { create: true }); listAgain(); };
  const writable = !!root?.handle && !need && !root?.pc;

  return (
    <div className="fx-main info lf">
      <aside className="fx-side glass">
        {superadmin && <><div className="fx-sec">My PC</div>
        {pcs === null ? <small className="faint lf-note">Looking for your PC…</small> : <>
          {(myPcs.length ? myPcs : []).map(x => <div key={x.key} className={"fx-place lf-root" + (root?.pc === x.key ? " on" : "")} role="button" tabIndex={0} onClick={() => { setRoot(pcRoot(x)); setPath([]); }} title={x.users.length ? `Signed in: ${x.users.join(", ")}` : ""}>
            <Icon name="monitor" size={16} /><span>{x.name}</span><i className={"live-dot" + (x.online ? " on" : "")} title={x.online ? "online" : "offline"} /></div>)}
          {(pcAdmin || myPcs.length > 1) && <button className="btn xs" onClick={() => setPcPick(true)}><Icon name="search" size={12} />{myPcs.length ? "Another PC…" : "Choose your PC…"}</button>}
          {!myPcs.length && !pcAdmin && <small className="faint lf-note">No company PC is linked to you yet — IT can set it up. You can still open folders on this computer below.</small>}
          {myPcs.length > 0 && <small className="faint lf-note">Real drives through the PC's management agent — works from anywhere while the PC is on.</small>}
        </>}</>}
        <div className="fx-sec">{superadmin ? "This browser" : "This device"}</div>
        {roots.map(r => <div key={r.id} className={"fx-place lf-root" + (root?.id === r.id ? " on" : "")} role="button" tabIndex={0} onClick={() => { setRoot(r); setPath([]); }} onKeyDown={e => e.key === "Enter" && (setRoot(r), setPath([]))}>
          <Icon name={r.handle ? "hard-drive" : "folder"} size={16} /><span>{r.name}</span>{r.handle && <button className="ib xs" title="Forget this folder" aria-label={`Forget folder ${r.name}`} onClick={ev => { ev.stopPropagation(); forget(r); }}><Icon name="x" size={11} /></button>}</div>)}
        {FSA ? <button className="btn sm" onClick={pick}><Icon name="plus" size={14} />Add a drive or folder…</button>
          : <label className="btn sm"><Icon name="folder-open" size={14} />Open a folder…<input type="file" hidden {...{ webkitdirectory: "", directory: "" }} multiple onChange={e => { pickFolderInput(e.target.files); e.target.value = ""; }} /></label>}
        <small className="faint lf-note">{FSA ? "Pick C:\\, D:\\, Desktop or any folder. It stays here on this device until you remove it. Files are read on this computer and only sent to the NAS if you choose." : "This browser can read a folder you pick, for this visit only. For full access (remembered drives, delete, new folders) use Chrome or Edge."}</small>
      </aside>
      <section className={"fx-pane glass" + (dropOn ? " lf-drop" : "")} onDragOver={e => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setDropOn(true); } }} onDragLeave={e => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn(false); }} onDrop={onDrop}>
        {(reading || busy) && <div className="p360-na"><span className="spin-ring sm" />{reading || busy}</div>}
        {err && !root && <div className="empty err" style={{ margin: 10 }}>{err}</div>}
        {!root ? (
          <div className="fx-empty"><Icon name="laptop" size={44} /><h3>Browse the files on this computer</h3>
            <p className="faint">Your browser keeps your files private — choose a folder (or drag one here from Windows Explorer) to show it next to your NAS folders.</p>
            <p className="faint small">Whole drives (C:\) and system folders are blocked by browsers — pick e.g. Desktop, Documents, Downloads or a folder on D:.{!FSA ? " In Firefox the folder is read for this visit only, and Firefox asks you to confirm." : ""}</p>
            {FSA ? <button className="btn primary" onClick={pick}><Icon name="hard-drive" size={15} />Choose a drive or folder</button>
              : <label className="btn primary"><Icon name="folder-open" size={15} />Choose a folder<input type="file" hidden {...{ webkitdirectory: "", directory: "" }} multiple onChange={e => { pickFolderInput(e.target.files); e.target.value = ""; }} /></label>}
          </div>
        ) : <>
          <div className="fx-bar">
            <button className="ib" title="Up" aria-label="Up one folder" disabled={!path.length} onClick={() => setPath(p => p.slice(0, -1))}><Icon name="arrow-up" /></button>
            <div className="fx-crumbs"><button onClick={() => setPath([])}><Icon name="laptop" size={13} />{root.name}</button>{path.map((n, i) => <span key={i}><Icon name="chevron" size={12} /><button onClick={() => setPath(path.slice(0, i + 1))}>{n}</button></span>)}</div>
            <SearchExpand compact align="left" value={q} onChange={setQ} placeholder="Filter…" ariaLabel="Filter files" hint="" />
            <div className="seg xs">{(["name", "size", "mod"] as const).map(s => <button key={s} className={sort === s ? "on" : ""} onClick={() => setSort(s)}>{s === "mod" ? "Date" : s[0].toUpperCase() + s.slice(1)}</button>)}</div>
            <div className="seg xs">{(["list", "icons"] as const).map(v => <button key={v} className={view === v ? "on" : ""} aria-label={v === "list" ? "List view" : "Icons view"} onClick={() => setView(v)}><Icon name={v === "list" ? "list" : "grid"} size={12} /></button>)}</div>
            {root?.pc && <label className="chk sm" title="Show hidden and system files"><input type="checkbox" checked={showHidden} onChange={e => setShowHidden(e.target.checked)} />Hidden</label>}
            <button className="ib" title="Refresh" aria-label="Refresh folder" onClick={listAgain}><Icon name="refresh" size={15} /></button>
          </div>
          <div className="row-flex lf-acts">
            <ProgressButton className="btn sm primary" disabled={!chosen.some(e => !e.dir) || !!busy} onAction={sendToNas} doneLabel="Sent"><Icon name="upload" size={14} />Send to NAS</ProgressButton>
            {writable && <button className="btn sm" onClick={() => setMk("")}><Icon name="folder-plus" size={14} />New folder</button>}
            {writable && <button className="btn sm danger" disabled={!chosen.length} onClick={() => setDel(chosen)}><Icon name="trash" size={14} />Delete</button>}
            <span className="faint small">{items ? `${shown.length} item(s)${chosen.length ? ` · ${chosen.length} selected · ${size(chosen.reduce((a, e) => a + e.size, 0))}` : ""}` : "Reading…"}</span>
          </div>
          {need && <div className="p360-na"><Icon name="lock" size={14} />The browser needs your OK again to open {root.name}. <button className="btn xs primary" onClick={grant}>Allow</button></div>}
          {err && root && <div className="empty err"><p>{err}</p><button className="btn sm" onClick={listAgain}>Retry</button></div>}
          <div className={"fx-list " + view}>
            {!items ? <div className="sk" style={{ height: 200 }} /> : shown.length === 0 ? <div className="fx-empty"><p className="faint">{q ? "Nothing matches." : "This folder is empty."}</p></div> : shown.map(e => (
              <div key={e.name} className={"fx-it" + (sel.has(e.name) ? " sel" : "")} onClick={ev => setSel(s => { const n = new Set(ev.ctrlKey || ev.metaKey ? s : []); if (n.has(e.name) && (ev.ctrlKey || ev.metaKey)) n.delete(e.name); else n.add(e.name); return n; })} onDoubleClick={() => open(e)} title={e.name}>
                <span className="fx-ic" style={{ color: COL[kind(e)] }}><Icon name={kind(e)} size={view === "icons" ? 34 : 18} /></span>
                <span className="fx-n">{e.label ? `${e.label} (${e.name.replace(/\\$/, "")})` : e.name}{e.free != null && <small className="faint"> · {size(e.free)} free of {size(e.free + e.size)}</small>}</span>
                {view === "list" && <><span className="fx-s">{e.dir ? "" : size(e.size)}</span><span className="fx-d">{e.mod ? new Date(e.mod).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</span></>}
                <button type="button" className="fx-more ib sm" aria-label={`Open ${e.name}`} title={e.dir ? "Open folder" : "Open / preview"} onClick={ev => { ev.stopPropagation(); open(e); }}>⋯</button>
              </div>))}
          </div>
        </>}
      </section>
      {prev && (() => {
        const canNewTab = isSafeImageMime(prev.e.type) || /^video\/(mp4|webm|ogg)$/.test(prev.e.type) || /^audio\/(mpeg|wav|ogg|webm)$/.test(prev.e.type) || /pdf$/.test(prev.e.type);
        return <Modal title={prev.e.name} width={900} onClose={() => { if (prev.url.startsWith("blob:")) URL.revokeObjectURL(prev.url); setPrev(null); }} footer={<>{prev.dl && <a className="btn" href={prev.dl}><Icon name="download" size={14} />Download</a>}{canNewTab && <a className="btn" href={prev.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} />Open in a new tab</a>}</>}>
        {isSafeImageMime(prev.e.type) ? <img src={prev.url} alt="" loading="lazy" decoding="async" style={{ maxWidth: "100%", maxHeight: "calc(var(--vh1, 100vh) * 0.7)", display: "block", margin: "auto" }} />
          : /^video\//.test(prev.e.type) ? <video src={prev.url} controls style={{ width: "100%", maxHeight: "calc(var(--vh1, 100vh) * 0.7)" }} />
          : /^audio\//.test(prev.e.type) ? <audio src={prev.url} controls style={{ width: "100%" }} />
          : /pdf$/.test(prev.e.type) ? <iframe title={prev.e.name} src={prev.url} style={{ width: "100%", height: "calc(var(--vh1, 100vh) * 0.7)", border: 0, borderRadius: 12 }} />
          : prev.text != null ? <pre className="lf-text">{prev.text}</pre>
          : <div className="empty">No preview for this kind of file — {size(prev.e.size)}.</div>}
      </Modal>;
      })()}
      {del && <Confirm danger title={`Delete ${del.length} item(s) from this computer?`} text={<>This removes them from <b>{root?.name}</b> on this device (not from the NAS). It can't be undone here — check your Recycle Bin is not involved: the browser deletes directly.</>} onYes={() => remove(del)} onClose={() => setDel(null)} />}
      {pcPick && <Modal title="Choose your PC" onClose={() => setPcPick(false)} width={560}>
        <div className="search2"><Icon name="search" size={14} /><input autoFocus placeholder="PC name or user…" value={pcQ} onChange={e => setPcQ(e.target.value)} /></div>
        <div className="lf-pcs">{(pcs || []).filter(x => !pcQ || `${x.name} ${x.users.join(" ")}`.toLowerCase().includes(pcQ.toLowerCase())).map(x => (
          <button key={x.key} className={"lf-pc" + (x.mine ? " on" : "")} onClick={() => choosePc(x)}><Icon name="monitor" size={16} /><span className="grow"><b>{x.name}</b><small>{[x.users.join(", "), x.os].filter(Boolean).join(" · ")}</small></span>
            {x.match && <span className="chip sm">yours</span>}<i className={"live-dot" + (x.online ? " on" : "")} /></button>))}</div>
        <p className="faint small">Your choice is remembered — this PC opens by itself next time. {pcAdmin ? "As IT you can open any company PC; every access is logged." : ""}</p>
      </Modal>}
      {mk != null && <Modal title="New folder" onClose={() => setMk(null)} footer={<><button className="btn" onClick={() => setMk(null)}>Cancel</button><button className="btn primary" disabled={!mk.trim()} onClick={() => { mkdir(mk.trim()); setMk(null); }}>Create</button></>}>
        <input className="input" autoFocus value={mk} onChange={e => setMk(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && mk.trim()) { mkdir(mk.trim()); setMk(null); } }} placeholder="Folder name" /></Modal>}
    </div>
  );
}
