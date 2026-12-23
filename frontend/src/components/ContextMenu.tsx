import { getHz, isLite, setPerf } from "../lib/display";
// Right-click menu for the whole dashboard — styled after Nilesoft Shell (dark acrylic panel, icon column, shortcut hints, side sub-menus).
// Smart by place: on a link or card it offers Open / Open in new tab / Copy link / Pin to Quick links; on selected text Copy / Ask / Translate; on a text box Cut / Copy / Paste;
// on an empty area the page actions (Back, Reload, Home, Launcher, Go to ▸, Dashboard ▸, IT tools ▸). Shift + right-click always gives the browser's own menu.
// Left alone on purpose: the Office editors, the terminal, maps and anything marked data-native-menu (they have their own menus).
import { hapticsOn, setHaptics } from "../lib/haptics";
import { openKilo } from "./kilo/bus";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { computeMenuOrigin, prefersReducedMotion, useMenuHighlight } from "../motion";
import { useApp } from "../store";
import "./ctxmenu.css";

type It = { dot?: string; label?: string; icon?: string; kbd?: string; run?: () => void; sub?: It[]; sep?: boolean; off?: boolean; danger?: boolean; head?: string };
type Nav = { items?: () => { id?: string; label?: string; sep?: string }[]; go?: (id: string) => void };
type QL = { n: string; u: string; c?: string; f?: string; s?: string; i?: string };
type Store = { links: () => QL[]; set: (l: QL[]) => void };

const P: Record<string, string> = { bug: "M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V7a3 3 0 0 1 6 0v.1M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 13H3M21 13h-3.5M6 17l-3 2M18 17l3 2M6 9L3 7M18 9l3-2",
  back: "M15 18l-6-6 6-6", fwd: "M9 6l6 6-6 6", reload: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7", home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10", grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  open: "M14 3h7v7M21 3l-9 9M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5", win: "M3 5h18v14H3zM3 9h18", copy: "M9 9h11v11H9zM5 15H4V4h11v1", link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  pin: "M12 17v5M8 3h8l-1 7 3 3H6l3-3z", cut: "M6 3l12 14M18 3L6 17M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", paste: "M9 3h6v3H9zM7 5H5v16h14V5h-2", sel: "M4 4h16v16H4zM8 9h8M8 13h5",
  ask: "M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z", tr: "M4 5h9M8 3v2M6 5c0 4 3 7 7 8M12 5c-1 4-4 7-8 8M14 21l4-9 4 9M15.5 18h5", print: "M7 9V3h10v6M6 18H4v-7h16v7h-2M7 14h10v7H7z", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z", cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.5-2.3 1a7 7 0 0 0-2-1.2L14 3h-4l-.6 2.6a7 7 0 0 0-2 1.2l-2.3-1-2 3.5 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.5 2.3-1a7 7 0 0 0 2 1.2L10 21h4l.6-2.6a7 7 0 0 0 2-1.2l2.3 1 2-3.5-2-1.5c.1-.4.1-.8.1-1.2z",
  img: "M3 5h18v14H3zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 16l-5-5-8 8", out: "M9 21H5V3h4M16 17l5-5-5-5M21 12H9", up: "M18 15l-6-6-6 6", tool: "M14 6a4 4 0 0 0 5 5l-9 9a2.5 2.5 0 0 1-4-4z", bell: "M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7zM10 20a2 2 0 0 0 4 0",
  folder: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", map: "M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14", file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5", search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
};
const Ic = ({ n }: { n?: string }) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{n && P[n] ? <path d={P[n]} /> : null}</svg>;

const NATIVE = "iframe, #oo-editor, .xterm, canvas, .leaflet-container, video, [data-native-menu], [data-hold-btn], .ga-ctx, .gt-term, #ga-term, .rf-pane, .rf-menu";
const okUrl = (u: string) => /^(https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*)$/i.test(u);

export default function ContextMenu() {
  const nav = useNavigate(), loc = useLocation(), { me } = useApp();
  const [m, setM] = useState<{ x: number; y: number; items: It[] } | null>(null);
  const [closing, setClosing] = useState(false);
  const [toast, setToast] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const toastTimer = useRef(0);
  const closeTimer = useRef(0);
  useEffect(() => () => { window.clearTimeout(toastTimer.current); window.clearTimeout(closeTimer.current); }, []);
  const closeMenu = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    if (prefersReducedMotion()) {
      setM(null);
      setClosing(false);
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      setM(null);
      setClosing(false);
    }, 145);
  }, []);
  const say = (t: string) => {
    setToast(t);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1600);
  };
  const w = window as unknown as { GA_NAV?: Nav; GA_PAL?: (o: boolean) => void; GA_CC?: { open?: () => void; toggle?: () => void }; GA_WIN?: { open: (o: unknown) => void }; GA_QL?: Store };
  const sa = !!me.user.superadmin, staff = sa || ["admin", "siteadmin", "viewer"].includes(me.user.role);

  const copy = useCallback(async (t: string, ok = "Copied") => { try { await navigator.clipboard.writeText(t); say(ok); } catch { say("Copy is blocked here"); } }, []);   // eslint-disable-line
  const abs = (u: string) => { try { return new URL(u, location.href).href; } catch { return u; } };
  const goto = useCallback((u: string, blank = false) => { const target = safeHref(blank ? abs(u) : u, { allowHash: !blank }); if (!target) return; if (blank) window.open(target, "_blank", "noopener,noreferrer"); else if (target.startsWith("/")) nav(target); else window.open(target, "_blank", "noopener,noreferrer"); }, [nav]);

  const pin = (name: string, url: string) => {
    const s = w.GA_QL; if (!s) return say("Quick links aren't ready yet");
    const l = s.links(); if (l.some(x => x.u === url)) return say("Already in Quick links");
    s.set([...l, { n: name.trim().slice(0, 40) || url, u: url.slice(0, 500) }]); dispatchEvent(new Event("ga:ql")); say("Added to Quick links on Home");
  };

  const goTo = (): It[] => {
    const raw = w.GA_NAV?.items?.() || []; const out: It[] = []; let cur: It | null = null;
    for (const x of raw) {
      if (x.sep !== undefined) { cur = x.sep ? { label: x.sep, icon: "folder", sub: [] } : null; if (cur) out.push(cur); continue; }
      if (x.id && x.label && x.id !== "/" ) { const it: It = { label: x.label, icon: cur ? undefined : "grid", run: () => (w.GA_NAV?.go ? w.GA_NAV.go(x.id!) : nav(x.id!)) }; (cur ? cur.sub! : out).push(it); }
    }
    return out.filter(i => !i.sub || i.sub.length);
  };

  const build = (t: HTMLElement): It[] => {
    const items: It[] = [];
    const sel = (window.getSelection()?.toString() || "").trim();
    const inp = (t.isContentEditable ? t.closest("[contenteditable]") : t.closest("input, textarea, [contenteditable]")) as HTMLInputElement | null;
    const a = t.closest("a[href]") as HTMLAnchorElement | null;
    const img = t.closest("img") as HTMLImageElement | null;
    const card = t.closest("button, [role='button'], [role='link'], .ql-card, .lx-card, .gr-it, .panel-link, [data-href]") as HTMLElement | null;
    if (inp) {
      const ro = (inp as HTMLInputElement).readOnly || (inp as HTMLInputElement).disabled;
      const has = !!(inp.value !== undefined ? (inp.selectionStart !== inp.selectionEnd) : sel);
      items.push({ label: "Cut", icon: "cut", kbd: "Ctrl+X", off: ro || !has, run: () => { inp.focus(); document.execCommand("cut"); } },
        { label: "Copy", icon: "copy", kbd: "Ctrl+C", off: !has, run: () => { inp.focus(); document.execCommand("copy"); } },
        { label: "Paste", icon: "paste", kbd: "Ctrl+V", off: ro, run: async () => { inp.focus(); try { const tx = await navigator.clipboard.readText(); document.execCommand("insertText", false, tx); } catch { say("Press Ctrl+V — the browser blocks paste from here"); } } },
        { label: "Select all", icon: "sel", kbd: "Ctrl+A", run: () => { inp.focus(); (inp as HTMLInputElement).select?.(); if (!(inp as HTMLInputElement).select) document.execCommand("selectAll"); } }, { sep: true });
    }
    if (sel && !inp) {
      const short = sel.length > 24 ? sel.slice(0, 24) + "…" : sel;
      items.push({ label: "Copy", icon: "copy", kbd: "Ctrl+C", run: () => copy(sel) },
        { label: `Ask KILO: “${short}”`, icon: "ask", run: () => openKilo("chat", sel.slice(0, 300)) },
        { label: "Translate", icon: "tr", run: () => nav("/translate?text=" + encodeURIComponent(sel.slice(0, 1000))) },
        { label: "Search the web", icon: "search", run: () => window.open("https://www.google.com/search?q=" + encodeURIComponent(sel.slice(0, 200)), "_blank", "noopener,noreferrer") }, { sep: true });
    }
    if (a && okUrl(a.getAttribute("href") || "") && !a.getAttribute("href")!.startsWith("#")) {
      const href = a.getAttribute("href")!, label = (a.textContent || href).trim().replace(/\s+/g, " ").slice(0, 40);
      items.push({ label: "Open", icon: "open", run: () => goto(href) }, { label: "Open in new tab", icon: "win", run: () => goto(href, true) },
        { label: "Copy link address", icon: "link", run: () => copy(abs(href), "Link copied") }, { label: "Add to Quick links", icon: "pin", run: () => pin(label, href.startsWith("/") ? href : abs(href)) }, { sep: true });
    } else if (card && !inp && card.textContent?.trim() && !card.closest("#ga-bar .ib")) {
      const label = (card.textContent || "").trim().replace(/\s+/g, " ").slice(0, 36);
      items.push({ label: `Open “${label.length > 22 ? label.slice(0, 22) + "…" : label}”`, icon: "open", run: () => card.click() }, { sep: true });
    }
    if (img && img.src && safeHref(img.src)) items.push({ label: "Open image in new tab", icon: "img", run: () => window.open(safeHref(img.src), "_blank", "noopener,noreferrer") }, { label: "Copy image address", icon: "link", run: () => copy(img.src, "Address copied") }, { sep: true });

    const path = loc.pathname + loc.search;
    items.push({ label: "Back", icon: "back", kbd: "Alt+←", run: () => history.back() }, { label: "Forward", icon: "fwd", kbd: "Alt+→", run: () => history.forward() }, { label: "Reload", icon: "reload", kbd: "F5", run: () => location.reload() }, { sep: true });
    items.push({ label: "Home", icon: "home", run: () => nav("/") }, { label: "Launcher", icon: "grid", kbd: "Ctrl+Space", run: () => dispatchEvent(new Event("ga:launcher")) },
      { label: "Search everything…", icon: "search", kbd: "Ctrl+K", run: () => w.GA_PAL?.(true) });
    const g = goTo(); if (g.length) items.push({ label: "Go to", icon: "folder", sub: g });
    items.push({ sep: true });
    items.push({ label: "This page", icon: "file", sub: [
      { label: "Add page to Quick links", icon: "pin", run: () => pin(document.title.replace(/^.*?[·|-]\s*/, "") || "Page", path) },
      { label: "Copy page link", icon: "link", run: () => copy(location.href, "Page link copied") },
      { label: "Open in new tab", icon: "win", run: () => window.open(location.href, "_blank", "noopener,noreferrer") },
      { label: "Print…", icon: "print", kbd: "Ctrl+P", run: () => setTimeout(() => print(), 50) }] });
    const HUES: [string, number][] = [["Ocean", 235], ["Violet", 290], ["Rose", 350], ["Orange", 45], ["Gold", 85], ["Emerald", 155], ["Teal", 195]];
    const setHue = (h: number | null) => { try { const c = JSON.parse(localStorage.getItem("ga-a17") || "{}"); localStorage.setItem("ga-a17", JSON.stringify({ ...c, src: h === null ? "wall" : "manual", ...(h === null ? {} : { hue: h }) })); } catch { /* private mode */ } if (h !== null) document.documentElement.style.setProperty("--m3-h", String(h)); else location.reload(); };
    const compact = document.documentElement.classList.contains("ga-compact");
    items.push({ label: "Dashboard", icon: "cog", sub: [
      { label: "Accent colour", icon: "star", sub: [{ label: "Follow the wallpaper", icon: "img", run: () => setHue(null) }, ...HUES.map(([n, h]) => ({ label: n, dot: "hsl(" + h + " 80% 62%)", run: () => setHue(h) }) as It)] },
      { label: compact ? "Comfortable layout" : "Compact layout", icon: "sel", run: () => { const on = !compact; document.documentElement.classList.toggle("ga-compact", on); try { localStorage.setItem("ga-compact", on ? "1" : ""); } catch { /* private mode */ } } },
      { label: hapticsOn() ? "Haptics: on (tap to turn off)" : "Haptics: off (tap to turn on)", icon: "bell", run: () => setHaptics(!hapticsOn()) },
      { label: isLite() ? `Smoothness: Lite (${getHz()} Hz) — switch to Full` : `Smoothness: Full (${getHz()} Hz display) — switch to Lite`, icon: "sel", run: () => setPerf(isLite() ? "" : "lite") },
      { label: "All settings…", icon: "cog", run: () => nav("/settings") },
      { label: "Style, wallpaper & display…", icon: "cog", kbd: "Ctrl+Shift+C", run: () => (w.GA_CC?.toggle ? w.GA_CC.toggle() : dispatchEvent(new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true }))) },
      { label: document.fullscreenElement ? "Leave full screen" : "Full screen", icon: "full", kbd: "F11", run: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) },
      { label: "Keyboard shortcuts", icon: "sel", kbd: "?", run: () => dispatchEvent(new KeyboardEvent("keydown", { key: "?" })) }, { label: "Phone alerts", icon: "bell", run: () => nav("/push") }, { label: "How to guides", icon: "file", run: () => nav("/guides") }, { label: "Scroll to top", icon: "up", run: () => scrollTo({ top: 0, behavior: "smooth" }) }] });
    if (staff) items.push({ label: "IT tools", icon: "tool", sub: [
      { label: "Control Center", icon: "cog", run: () => nav("/control") }, { label: "Infrastructure map", icon: "map", run: () => nav("/infrastructure") }, { label: "Alerts", icon: "bell", run: () => nav("/alerts") },
      { label: "Linux hosts", icon: "tool", run: () => nav("/consoles/hosts") }, { label: "Logs", icon: "file", run: () => nav("/logs") }, { label: "IT toolbox", icon: "tool", run: () => nav("/toolbox") },
      ...(sa ? [{ label: "Automations & IT desk", icon: "star", run: () => nav("/automations") } as It] : [])] });
    items.push({ sep: true }, { label: "Report a bug here", icon: "bug", run: () => nav(`/bugs?from=${encodeURIComponent(location.pathname + location.search)}`) });
    items.push({ sep: true }, { label: "Sign out", icon: "out", danger: true, run: () => { api.post("/auth/logout").finally(() => { location.href = "/signin?bye=1"; }); } });
    return items;
  };

  useEffect(() => { try { document.documentElement.classList.toggle("ga-compact", !!localStorage.getItem("ga-compact")); } catch { /* none */ } }, []);
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null; if (!t || !(t instanceof HTMLElement)) return;
      if (e.shiftKey || t.closest(NATIVE) || location.pathname.startsWith("/doc")) { setM(null); setClosing(false); return; }
      e.preventDefault(); e.stopPropagation();
      window.clearTimeout(closeTimer.current);
      setClosing(false);
      setM({ x: e.clientX, y: e.clientY, items: build(t) });
    };
    const close = () => closeMenu(), key = (e: KeyboardEvent) => { if (e.key === "Escape") closeMenu(); };
    document.addEventListener("contextmenu", on, true); addEventListener("blur", close); addEventListener("resize", close); addEventListener("scroll", close, true); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("contextmenu", on, true); removeEventListener("blur", close); removeEventListener("resize", close); removeEventListener("scroll", close, true); document.removeEventListener("keydown", key, true); };
  }, [loc.pathname, loc.search, me.user.role, closeMenu]);       // eslint-disable-line react-hooks/exhaustive-deps

  return <>
    {m && <Menu key={m.x + "," + m.y} x={m.x} y={m.y} items={m.items} closing={closing} onClose={closeMenu} rootRef={ref} />}
    {toast && <div className="ga-ctx-toast" role="status">{toast}</div>}
  </>;
}

function Menu({ x, y, items, closing, onClose, rootRef, sub }: { x: number; y: number; items: It[]; closing?: boolean; onClose: () => void; rootRef?: React.RefObject<HTMLDivElement | null>; sub?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y }), [open, setOpen] = useState(-1), [hi, setHi] = useState(-1), [sp, setSp] = useState({ x: 0, y: 0 });
  const openSub = (i: number, row: HTMLElement) => { const r = row.getBoundingClientRect(), par = el.current?.getBoundingClientRect(); setSp({ x: (par?.right ?? r.right) - 4, y: r.top - 6 }); setOpen(i); };
  useLayoutEffect(() => {
    const node = el.current!;
    const r = node.getBoundingClientRect(); let nx = x, ny = y;
    if (sub) { if (nx + r.width > innerWidth - 6) nx = Math.max(6, nx - r.width - 232); }
    else if (nx + r.width > innerWidth - 6) nx = Math.max(6, x - r.width);
    if (ny + r.height > innerHeight - 6) ny = Math.max(6, innerHeight - r.height - 6);
    setPos({ x: nx, y: ny });
    node.style.transformOrigin = computeMenuOrigin(node, { x: x - nx + (node.offsetLeft || nx), y: y - ny + (node.offsetTop || ny) });
    // Direct origin relative to adjusted (nx, ny):
    const ox = Math.max(0, Math.min(r.width, x - nx));
    const oy = Math.max(0, Math.min(r.height, y - ny));
    node.style.transformOrigin = `${ox.toFixed(1)}px ${oy.toFixed(1)}px`;
  }, [x, y, sub]);
  const activeCi = hi >= 0 ? items.slice(0, hi).filter(it => !it.sep).length : open >= 0 ? items.slice(0, open).filter(it => !it.sep).length : -1;
  useMenuHighlight(el, ".ci", activeCi);
  useEffect(() => {
    if (sub) return;
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest?.(".ga-ctx")) onClose(); };
    const k = (e: KeyboardEvent) => {
      const idx = items.map((it, i) => (it.sep || it.off ? -1 : i)).filter(i => i >= 0);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const p = idx.indexOf(hi); setHi(idx[(p + (e.key === "ArrowDown" ? 1 : -1) + idx.length) % idx.length]); }
      else if (e.key === "ArrowRight" && items[hi]?.sub) { const row = el.current?.querySelectorAll(".ci")[items.slice(0, hi).filter(x => !x.sep).length] as HTMLElement | undefined; if (row) openSub(hi, row); }
      else if (e.key === "ArrowLeft") setOpen(-1);
      else if (e.key === "Enter" && hi >= 0) { e.preventDefault(); const it = items[hi]; if (it.sub) { const row = el.current?.querySelectorAll(".ci")[items.slice(0, hi).filter(x => !x.sep).length] as HTMLElement | undefined; if (row) openSub(hi, row); } else { onClose(); it.run?.(); } }
    };
    document.addEventListener("mousedown", down, true); document.addEventListener("keydown", k, true);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("keydown", k, true); };
  }, [hi, items, onClose, sub]);
  return (
    <div ref={sub ? el : (n => { (el as React.MutableRefObject<HTMLDivElement | null>).current = n; if (rootRef) (rootRef as React.MutableRefObject<HTMLDivElement | null>).current = n; })} className={"ga-ctx gm-origin-menu" + (sub ? " sub" : "") + (closing ? " gm-closing" : "")} role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) => it.sep ? <hr key={i} /> : (
        <div key={i} className={`ci${it.off ? " off" : ""}${it.danger ? " bad" : ""}${hi === i || open === i ? " on" : ""}`} role="menuitem" aria-disabled={it.off}
          onMouseEnter={e => { setHi(i); if (it.sub) openSub(i, e.currentTarget); else setOpen(-1); }} onClick={e => { if (it.off) return; if (it.sub) { openSub(i, e.currentTarget); return; } onClose(); it.run?.(); }}>
          <span className="ic">{it.dot ? <i className="dot" style={{ background: it.dot }} /> : <Ic n={it.icon} />}</span><span className="tx">{it.label}</span>{it.kbd && <kbd>{it.kbd}</kbd>}{it.sub && <span className="ar"><Ic n="fwd" /></span>}
          {it.sub && open === i && createPortal(<Menu x={sp.x} y={sp.y} items={it.sub} onClose={onClose} sub />, document.body)}
        </div>))}
    </div>
  );
}
