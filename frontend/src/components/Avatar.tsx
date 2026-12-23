// A person's picture: their photo when they have one, otherwise a coloured tile with their initials.
// The photo comes from /api/people/<login>/photo (uploaded in the dashboard or imported from AD); `photo` is a short version string for caching.
import { useEffect, useRef, useState } from "react";
import { api, BASE } from "../api";
import { ProgressButton, Slider } from "../motion";
import { Icon } from "./bits";
import { Modal } from "./ui";
import { useApp } from "../store";

const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const initials = (n = "") => { const w = (n || "").split(/\s+/).filter(Boolean); return ((w[0]?.[0] || "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };

export function Avatar({ name, username, photo, size = 48, dot, round, eager, onEdit }: { name: string; username?: string; photo?: string | null; size?: number; dot?: boolean; round?: boolean; eager?: boolean; onEdit?: () => void }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [photo, username]);
  const h = hue(name || "?"), has = !!(photo && username && !bad);
  return (
    <span className={"av2" + (round ? " round" : "") + (has ? " has" : "")} style={{ width: size, height: size, fontSize: Math.round(size * 0.36), ["--h" as string]: h }} role={onEdit ? "group" : "img"} aria-label={name}>
      {has ? <img src={`${BASE}/api/people/${encodeURIComponent(username!)}/photo?v=${photo}`} alt="" width={size} height={size} loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setBad(true)} /> : <b aria-hidden>{initials(name)}</b>}
      {dot && <i className="av2-dot" title="Uses NEXUS-GRID" />}
      {onEdit && <button className="av2-edit" onClick={e => { e.preventDefault(); e.stopPropagation(); onEdit(); }} title="Change photo" aria-label="Change photo"><Icon name="camera" size={14} /></button>}
    </span>
  );
}

/** Photo editor: choose a picture (or adjust the current one), then move, zoom, turn, straighten, mirror and tune the light.
 *  The preview is pure CSS and the ORIGINAL file goes to the server with the adjustments; the server renders the final square
 *  (backend photos.py). No canvas read-back, so privacy browsers that scramble canvases (Brave) can't spoil the picture. */
type Adj = { zoom: number; x: number; y: number; quarter: number; fine: number; flip: boolean; bright: number; contrast: number; sat: number };
const ADJ0: Adj = { zoom: 1, x: 0, y: 0, quarter: 0, fine: 0, flip: false, bright: 1, contrast: 1, sat: 1 };
const MAX_IN = 12_000_000;

export function PhotoDialog({ username, name, photo, mine, onClose, onChanged }: { username: string; name: string; photo?: string | null; mine: boolean; onClose: () => void; onChanged: (v: string | null) => void }) {
  const { toast, reload } = useApp();
  const [src, setSrc] = useState<{ url: string; data: string; w: number; h: number } | null>(null), [busy, setBusy] = useState(false);
  const [a, setA] = useState<Adj>(ADJ0), [tab, setTab] = useState<"frame" | "light">("frame");
  const file = useRef<HTMLInputElement>(null), frame = useRef<HTMLDivElement>(null), drag = useRef<{ x: number; y: number; ax: number; ay: number; id: number } | null>(null);
  const [view, setView] = useState(280);
  useEffect(() => { const el = frame.current; if (!el) return; const ro = new ResizeObserver(() => setView(el.clientWidth || 280)); ro.observe(el); return () => ro.disconnect(); }, [src]);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src.url); }, [src]);

  const load = (blob: Blob) => {
    if (blob.size > MAX_IN) { toast("That picture is over 12 MB — choose a smaller one."); return; }
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => {
      const fr = new FileReader();
      fr.onload = () => { setSrc({ url, data: String(fr.result), w: img.naturalWidth, h: img.naturalHeight }); setA(ADJ0); setTab("frame"); };
      fr.onerror = () => { URL.revokeObjectURL(url); toast("That picture couldn't be read."); };
      fr.readAsDataURL(blob);
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast(/heic|heif/i.test(blob.type) ? "This browser can't show HEIC photos — choose a JPEG or PNG, or take the photo again." : "That picture couldn't be read."); };
    img.src = url;
  };
  const pick = (f: File | undefined) => { if (!f) return; if (!/^image\//.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) { toast("Please choose a picture."); return; } load(f); };
  const adjustCurrent = async () => {
    try { const r = await fetch(`${BASE}/api/people/${encodeURIComponent(username)}/photo?v=${photo}`, { credentials: "same-origin" }); if (!r.ok) throw new Error(); load(await r.blob()); }
    catch { toast("The current photo couldn't be loaded."); }
  };

  const rot = a.quarter * 90 + a.fine;
  const cover = src ? view / Math.min(src.w, src.h) : 1;
  const set = (p: Partial<Adj>) => setA(o => ({ ...o, ...p }));
  const onDown = (e: React.PointerEvent) => { (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ax: a.x, ay: a.y, id: e.pointerId }; };
  const onMove = (e: React.PointerEvent) => { const d = drag.current; if (!d || d.id !== e.pointerId) return; set({ x: d.ax + e.clientX - d.x, y: d.ay + e.clientY - d.y }); };
  const onUp = () => { drag.current = null; };
  const onWheel = (e: React.WheelEvent) => { if (!src) return; set({ zoom: Math.min(4, Math.max(1, a.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))) }); };
  const onKey = (e: React.KeyboardEvent) => {
    const st = e.shiftKey ? 20 : 4, m: Record<string, Partial<Adj>> = { ArrowLeft: { x: a.x - st }, ArrowRight: { x: a.x + st }, ArrowUp: { y: a.y - st }, ArrowDown: { y: a.y + st }, "+": { zoom: Math.min(4, a.zoom + .1) }, "=": { zoom: Math.min(4, a.zoom + .1) }, "-": { zoom: Math.max(1, a.zoom - .1) } };
    if (m[e.key]) { e.preventDefault(); set(m[e.key]); }
  };

  const save = async (): Promise<boolean> => {
    if (!src) return false; setBusy(true);
    try {
      const adjust = { view, zoom: a.zoom, x: a.x, y: a.y, rot, flip: a.flip, bright: a.bright, contrast: a.contrast, sat: a.sat };
      const r = await api.put<{ v: string }>(mine ? "/api/me/photo" : `/api/people/${encodeURIComponent(username)}/photo`, { data: src.data, adjust });
      toast("Photo saved"); onChanged(r.v); if (mine) reload(); onClose();
      return true;
    } catch (e) { toast((e as Error).message); return false; } finally { setBusy(false); }
  };
  const remove = async () => { setBusy(true); try { await api.del(`/api/people/${encodeURIComponent(username)}/photo`); toast("Photo removed"); onChanged(null); if (mine) reload(); onClose(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };

  const slider = (label: string, k: keyof Adj, min: number, max: number, step: number, fmt: (v: number) => string) => (
    <label className="pe-sl"><span>{label}</span><Slider min={min} max={max} step={step} value={a[k] as number} formatValue={fmt} onChange={e => set({ [k]: +e.target.value } as Partial<Adj>)} /><b>{fmt(a[k] as number)}</b></label>);

  return (
    <Modal title={mine ? "Your photo" : `Photo for ${name}`} onClose={onClose} width={460}
      footer={<>{photo && !src && <button className="btn" disabled={busy} onClick={remove}>Remove photo</button>}<span style={{ flex: 1 }} /><button className="btn" onClick={onClose}>Cancel</button><ProgressButton className="btn primary" disabled={!src || busy} onAction={save} doneLabel="Saved">Save</ProgressButton></>}>
      <div className="pe">
        {src ? <>
          <div ref={frame} className="pe-frame" tabIndex={0} aria-label="Drag to move the picture; arrow keys move, + and − zoom"
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} onKeyDown={onKey}>
            <img src={src.url} alt="" draggable={false} style={{
              width: src.w * cover * a.zoom, height: src.h * cover * a.zoom,
              transform: `translate(-50%, -50%) translate(${a.x}px, ${a.y}px) rotate(${rot}deg) scaleX(${a.flip ? -1 : 1})`,
              filter: `brightness(${a.bright}) contrast(${a.contrast}) saturate(${a.sat})`,
            }} />
            <i className="pe-guide" aria-hidden />
          </div>
          <div className="seg pe-tabs"><button type="button" className={tab === "frame" ? "on" : ""} onClick={() => setTab("frame")}>Position</button><button type="button" className={tab === "light" ? "on" : ""} onClick={() => setTab("light")}>Light &amp; colour</button></div>
          {tab === "frame" ? <div className="pe-ctl">
            {slider("Zoom", "zoom", 1, 4, 0.01, v => `${v.toFixed(1)}×`)}
            {slider("Straighten", "fine", -45, 45, 0.5, v => `${v > 0 ? "+" : ""}${v}°`)}
            <div className="pe-btns">
              <button type="button" className="btn sm" onClick={() => set({ quarter: (a.quarter + 3) % 4 })} title="Turn left"><Icon name="undo" size={14} />Turn left</button>
              <button type="button" className="btn sm" onClick={() => set({ quarter: (a.quarter + 1) % 4 })} title="Turn right"><Icon name="rotate" size={14} />Turn right</button>
              <button type="button" className={`btn sm ${a.flip ? "primary" : ""}`} aria-pressed={a.flip} onClick={() => set({ flip: !a.flip })}><Icon name="swap" size={14} />Mirror</button>
              <button type="button" className="btn sm" onClick={() => set({ x: 0, y: 0, zoom: 1 })}><Icon name="maximize" size={14} />Centre</button>
            </div>
          </div> : <div className="pe-ctl">
            {slider("Brightness", "bright", 0.5, 1.6, 0.01, v => `${Math.round(v * 100)}%`)}
            {slider("Contrast", "contrast", 0.5, 1.6, 0.01, v => `${Math.round(v * 100)}%`)}
            {slider("Colour", "sat", 0, 2, 0.01, v => `${Math.round(v * 100)}%`)}
          </div>}
          <div className="pe-btns"><button type="button" className="btn sm" onClick={() => setA(ADJ0)}><Icon name="refresh" size={14} />Reset changes</button><button type="button" className="btn sm" onClick={() => file.current?.click()}><Icon name="camera" size={14} />Choose another</button></div>
        </> : <>
          <Avatar name={name} username={username} photo={photo} size={160} />
          <div className="pe-btns"><button type="button" className="btn primary" onClick={() => file.current?.click()}><Icon name="camera" size={14} />Choose a picture</button>
            {photo && <button type="button" className="btn" onClick={adjustCurrent}><Icon name="sliders" size={14} />Adjust current photo</button>}</div>
          <small className="faint">Any photo up to 12 MB (JPEG, PNG, WebP or HEIC). After choosing it you can move, zoom, turn and brighten it. It is shown on People, Birthdays and next to your name. Pictures kept in Active Directory (thumbnailPhoto) are picked up automatically unless you upload one here.</small>
        </>}
        <input ref={file} type="file" accept="image/*,.heic,.heif" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </Modal>
  );
}
