import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { api, publicUrl } from "../api";
import { isCompany, openApp } from "./appwin";
import { safeHref } from "../lib/safe";
import { HoldButton } from "../motion/HoldButton";
import { useFluidPanel } from "../motion/fluid";
import { Icon } from "./bits";

// ---------------------------------------------------------------- page header: back + close on every page
export function PageHeader({ title, sub, icon, color, actions, back = true }: { title: ReactNode; sub?: ReactNode; icon?: string; color?: [string, string]; actions?: ReactNode; back?: boolean }) {
  const nav = useNavigate();
  const hdr = useRef<HTMLElement>(null);
  useEffect(() => {      // the whole page takes on the header icon's colours (buttons, tabs, switches, highlights)
    const pg = hdr.current?.parentElement;
    if (!pg || !color || pg.classList.contains("cpage")) return;
    pg.classList.add("tpage");
    pg.style.setProperty("--c1", color[0]); pg.style.setProperty("--c2", color[1]);
    pg.style.setProperty("--accent", color[0]); pg.style.setProperty("--accent2", color[1]);
  }, [color?.[0], color?.[1]]); // eslint-disable-line
  useEffect(() => { if (typeof title === "string") { const prev = document.title; document.title = `${title} · NEXUS-GRID`; return () => { document.title = prev; }; } }, [title]);
  return (
    <header ref={hdr} className="phead glass anim-in">
      {back && <button className="ib" title="Back (Alt ←)" aria-label="Back" onClick={() => (history.length > 1 ? nav(-1) : nav("/"))}><Icon name="arrow-left" /></button>}
      {icon && <span className="phead-ic" style={color ? { background: `linear-gradient(135deg, ${color[1]}, ${color[0]})` } : undefined}><Icon name={icon} size={22} /></span>}
      <div className="phead-t"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      <div className="phead-a">{actions}</div>
      <button className="ib" title="Close (Esc)" aria-label="Close" onClick={() => nav("/")}><Icon name="x" /></button>
    </header>
  );
}

// ---------------------------------------------------------------- overlays + shared LIFO dialog stack
type StackItem = { id: symbol; fn: () => void };
const escStack: StackItem[] = [];
function onStackKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || escStack.length === 0) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  escStack[escStack.length - 1].fn();
}

function pushEsc(fnRef: { current: () => void }) {
  const id = Symbol();
  if (escStack.length === 0) window.addEventListener("keydown", onStackKeyDown);
  escStack.push({ id, fn: () => fnRef.current() });
  return () => {
    const idx = escStack.findIndex(x => x.id === id);
    if (idx !== -1) escStack.splice(idx, 1);
    if (escStack.length === 0) window.removeEventListener("keydown", onStackKeyDown);
  };
}

const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && !el.closest("[hidden],[inert]");
  });
}

export function useDialogFocus(ref: RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return;
    const id = Symbol();
    if (escStack.length === 0) window.addEventListener("keydown", onStackKeyDown);
    escStack.push({ id, fn: () => closeRef.current() });

    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = ref.current;
    const raf = requestAnimationFrame(() => {
      const box = ref.current;
      if (!box) return;
      if (!box.contains(document.activeElement)) {
        const list = focusables(box);
        (list[0] || box).focus({ preventScroll: true });
      }
    });

    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || escStack[escStack.length - 1]?.id !== id) return;
      const box = ref.current;
      if (!box) return;
      const list = focusables(box);
      if (list.length === 0) {
        e.preventDefault();
        box.focus({ preventScroll: true });
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const cur = document.activeElement;
      if (e.shiftKey) {
        if (cur === first || cur === box || !box.contains(cur)) {
          e.preventDefault();
          last.focus();
        }
      } else if (cur === last || !box.contains(cur)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onTab);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onTab);
      const idx = escStack.findIndex(x => x.id === id);
      if (idx !== -1) escStack.splice(idx, 1);
      if (escStack.length === 0) window.removeEventListener("keydown", onStackKeyDown);
      if (prev && prev.isConnected && !el?.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [active, ref]);
}

export function Drawer({ title, sub, onClose, onBack, children, footer, wide }: { title: ReactNode; sub?: ReactNode; onClose: () => void; onBack?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const fl = useFluidPanel("drawer", ref, onClose);
  useDialogFocus(ref, () => fl.close());
  return createPortal(
    <div className="scrim" onClick={() => fl.close()}>
      <aside ref={ref} tabIndex={-1} className={"drawer glass" + (wide ? " wide" : "")} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Dialog"}>
        <i className="fl-grab" aria-hidden="true" onPointerDown={fl.onPointerDown} />
        <header className="drawer-h" onPointerDown={fl.onPointerDown}>
          {onBack && <button className="ib" onClick={onBack} title="Back" aria-label="Back"><Icon name="arrow-left" /></button>}
          <div style={{ minWidth: 0, flex: 1 }}><h2>{title}</h2>{sub && <small>{sub}</small>}</div>
          <button className="ib" onClick={() => fl.close()} title="Close (Esc)" aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="drawer-b">{children}</div>
        {footer && <footer className="drawer-f">{footer}</footer>}
      </aside>
    </div>, document.body);
}

export function Modal({ title, onClose, children, footer, width = 560 }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const fl = useFluidPanel("modal", ref, onClose);
  useDialogFocus(ref, () => fl.close());
  return createPortal(
    <div className="scrim center" onClick={() => fl.close()}>
      <div ref={ref} tabIndex={-1} className="modal glass" style={{ width: `min(${width}px, calc(var(--vw1, 100vw) * 0.94))` }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Dialog"}>
        <i className="fl-grab" aria-hidden="true" onPointerDown={fl.onPointerDown} />
        <header className="drawer-h" onPointerDown={fl.onPointerDown}><h2 style={{ flex: 1 }}>{title}</h2><button className="ib" onClick={() => fl.close()} title="Close (Esc)" aria-label="Close"><Icon name="x" /></button></header>
        <div className="modal-b">{children}</div>
        {footer && <footer className="drawer-f">{footer}</footer>}
      </div>
    </div>, document.body);
}

export function useEsc(fn: () => void, active = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => (active ? pushEsc(ref) : undefined), [active]);
}

// ---------------------------------------------------------------- in-app windows (instead of new browser tabs)
interface Win { url: string; title: string; frame: boolean | null; access?: boolean }
const WinCtx = createContext<{ open: (url: string, title?: string) => void }>({ open: () => undefined });
export const useWindow = () => useContext(WinCtx);

export function WindowHost({ children }: { children: ReactNode }) {
  const [win, setWin] = useState<Win | null>(null);
  const [max, setMax] = useState(false);
  const [key, setKey] = useState(0);
  const open = useCallback((url: string, title?: string) => {
    let abs: URL;
    try {
      abs = new URL(publicUrl(url), location.href);
    } catch {
      return;
    }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return;
    if (isCompany(abs.href) && openApp(abs.href, title)) return;
    const same = abs.origin === location.origin;
    setWin({ url: abs.href, title: title || abs.hostname, frame: same ? true : null });
    setMax(/[?&](viewmode|node|login)=|\/tty\b|\/guacamole\//.test(abs.href) || innerWidth < 900);   // remote desktop, terminal and phones: use the whole screen
    if (!same) api.get<{ frame: boolean; access?: boolean }>(`/api/frameable?url=${encodeURIComponent(abs.href)}`).then(r => setWin(w => (w && w.url === abs.href ? { ...w, frame: r.frame, access: r.access } : w))).catch(() => setWin(w => (w && w.url === abs.href ? { ...w, frame: false } : w)));
  }, []);
  // any link with data-win opens here
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.("a[data-win]") as HTMLAnchorElement | null;
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      open(a.href, a.dataset.win || a.textContent?.trim() || undefined);
    };
    document.addEventListener("click", h);
    return () => document.removeEventListener("click", h);
  }, [open]);
  const winRef = useRef<HTMLDivElement>(null);
  useDialogFocus(winRef, () => setWin(null), !!win);
  return (
    <WinCtx.Provider value={{ open }}>
      {children}
      <DialogHost />
      {win && (
        <div className="scrim center" onClick={() => setWin(null)}>
          <div ref={winRef} tabIndex={-1} className={"window glass" + (max ? " max" : "")} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={win.title}>
            <header className="window-h">
              <button className="ib" title="Back" aria-label="Back" onClick={() => setWin(null)}><Icon name="arrow-left" /></button>
              <b className="window-t">{win.title}</b><span className="faint window-u">{win.url.replace(/^https?:\/\//, "")}</span>
              <span className="spacer" />
              <button className="ib" title="Reload" aria-label="Reload" onClick={() => setKey(k => k + 1)}><Icon name="refresh" /></button>
              <a className="ib" title="Open in a new browser tab" aria-label="Open in a new browser tab" href={safeHref(win.url) || undefined} target="_blank" rel="noopener noreferrer"><Icon name="external" /></a>
              <button className="ib" title={max ? "Restore" : "Full screen"} aria-label={max ? "Restore window" : "Full screen"} onClick={() => setMax(m => !m)}><Icon name={max ? "minimize" : "maximize"} /></button>
              <button className="ib" title="Close (Esc)" aria-label="Close" onClick={() => setWin(null)}><Icon name="x" /></button>
            </header>
            {win.frame === null ? <div className="window-b"><Skeleton rows={6} /></div>
              : win.frame && safeHref(win.url) ? <>{win.access && <div className="window-note">Protected by Cloudflare Access. Blank page? Sign in to it once: <a href={safeHref(win.url)} target="_blank" rel="noopener noreferrer" onClick={() => window.setTimeout(() => setKey(k => k + 1), 4000)}>open in a new tab</a>, then come back and press reload.</div>}<iframe key={key} className="window-b" src={safeHref(win.url)} title={win.title} allow="clipboard-read; clipboard-write; fullscreen" /></>
                : (
                  <div className="window-b empty" style={{ display: "grid", placeItems: "center" }}>
                    <div>
                      <p><b>{win.title}</b> {win.access ? "is protected by Cloudflare Access, whose sign-in page can't be shown inside another page." : "doesn't allow being shown inside another page (its own security setting)."}</p>
                      <a className="btn primary" href={safeHref(win.url) || undefined} target="_blank" rel="noopener noreferrer" onClick={() => setWin(null)}>Open it in a new tab</a>
                    </div>
                  </div>
                )}
          </div>
        </div>
      )}
    </WinCtx.Provider>
  );
}

// ---------------------------------------------------------------- password unlock for control centres
export function UnlockPrompt({ label, onDone, onCancel }: { label: string; onDone: () => void; onCancel: () => void }) {
  const [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { await api.post("/api/console/unlock", { password: pw }); setPw(""); onDone(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="unlock glass anim-pop">
      <span className="unlock-ic"><Icon name="lock" size={26} /></span>
      <h2>Unlock {label}</h2>
      <p className="muted">Control centres make changes with your own AD permissions. Confirm your password to continue. It stays unlocked for 30 minutes of activity, for every control centre.</p>
      <form onSubmit={go} style={{ display: "grid", gap: 10, width: "100%" }}>
        <input className="input big" type="password" autoFocus autoComplete="current-password" aria-label="Your password" placeholder="Your password" value={pw} onChange={e => setPw(e.target.value)} />
        {err && <div className="err">{err}</div>}
        <button className="btn primary big" disabled={!pw || busy} type="submit">{busy ? "Checking…" : "Unlock"}</button>
        <button className="btn ghost" type="button" onClick={onCancel}>← Back</button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- small pieces
export function Skeleton({ rows = 3, cards = 0 }: { rows?: number; cards?: number }) {
  if (cards) return <div className="cards">{Array.from({ length: cards }, (_, i) => <div key={i} className="card sk" style={{ height: 150, animationDelay: `${i * 60}ms` }} />)}</div>;
  return <div style={{ display: "grid", gap: 10 }}>{Array.from({ length: rows }, (_, i) => <div key={i} className="sk" style={{ height: 18, width: `${90 - (i % 3) * 18}%` }} />)}</div>;
}

// numbers count up to their value (skipped when the person prefers reduced motion)
function useCount(v: ReactNode) {
  const target = typeof v === "number" && Number.isFinite(v) ? v : null;
  const [shown, setShown] = useState<number | null>(target);
  const from = useRef<number>(0);
  useEffect(() => {
    if (target == null) { setShown(null); return; }
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(target); from.current = target; return; }
    const a = from.current, t0 = performance.now(), dur = 550; let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); setShown(Math.round(a + (target - a) * e)); if (k < 1) raf = requestAnimationFrame(step); else from.current = target; };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return target == null ? v : shown;
}

export function Tile({ label, value, tone, hint, onClick }: { label: string; value: ReactNode; tone?: "ok" | "warn" | "crit" | "info"; hint?: string; onClick?: () => void }) {
  const shown = useCount(value);
  const prev = useRef<ReactNode>(value), [tick, setTick] = useState(0);
  useEffect(() => { if (prev.current !== value) { prev.current = value; setTick(t => t + 1); } }, [value]);      // a number that changed glows once
  return (
    <button className={`tile2 ${tone || ""}`} onClick={onClick} disabled={!onClick} title={hint}>
      <b key={tick} className={tick ? "tick" : undefined}>{shown}</b><span>{label}</span>
    </button>
  );
}

export function Badge({ children, tone, title }: { children: ReactNode; tone?: string; title?: string }) {
  return <span className={`badge2 ${tone || ""}`} title={title}>{children}</span>;
}

export function Confirm({ title, text, name, danger, confirmLabel, onYes, onClose }: { title: string; text: ReactNode; name?: string; danger?: boolean; confirmLabel?: string; onYes: (typed: string) => Promise<void> | void; onClose: () => void }) {
  const [v, setV] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const ok = !name || v.trim() === name;
  const run = async () => {
    setBusy(true); setErr("");
    try { await onYes(v.trim()); onClose(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const baseLabel = confirmLabel || title;
  const holdText = /^hold\b/i.test(baseLabel) ? baseLabel : `Hold to ${baseLabel.toLowerCase()}`;
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      {danger ? (
        <HoldButton className="btn danger" disabled={!ok || busy} onConfirm={run} aria-label={holdText}>
          {busy ? "Working…" : holdText}
        </HoldButton>
      ) : (
        <button type="button" className="btn primary" disabled={!ok || busy} onClick={run}>{busy ? "Working…" : baseLabel}</button>
      )}
    </>}>
      <div style={{ display: "grid", gap: 10 }}>
        <div>{text}</div>
        {name && <><div className="muted" style={{ fontSize: 12.5 }}>Type <b>{name}</b> to confirm.</div><input className="input" autoFocus value={v} onChange={e => setV(e.target.value)} /></>}
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

export function Prompt({
  title,
  label,
  placeholder,
  defaultValue = "",
  confirmLabel = "Save",
  onYes,
  onClose,
}: {
  title: string;
  label?: ReactNode;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  onYes: (value: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [v, setV] = useState(defaultValue);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    const trimmed = v.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErr("");
    try {
      await onYes(trimmed);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={!v.trim() || busy} onClick={submit}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </>
      }
    >
      <form
        style={{ display: "grid", gap: 10 }}
        onSubmit={e => {
          e.preventDefault();
          void submit();
        }}
      >
        {label && <label className="muted" style={{ fontSize: 13 }}>{label}</label>}
        <input
          className="input"
          autoFocus
          value={v}
          placeholder={placeholder}
          aria-label={typeof label === "string" ? label : title}
          onChange={e => setV(e.target.value)}
        />
        {err && <div className="err">{err}</div>}
      </form>
    </Modal>
  );
}

type DialogReq =
  | { kind: "confirm"; title: string; text: ReactNode; danger?: boolean; confirmLabel?: string; resolve: (v: boolean) => void }
  | { kind: "prompt"; title: string; label?: ReactNode; placeholder?: string; defaultValue?: string; confirmLabel?: string; resolve: (v: string | null) => void };

let pushDialogReq: ((r: DialogReq) => void) | null = null;

/** Promise-based themed replacement for `window.confirm`. */
export function uiConfirm(opts: { title: string; text: ReactNode; danger?: boolean; confirmLabel?: string } | string): Promise<boolean> {
  const o = typeof opts === "string" ? { title: "Confirm", text: opts } : opts;
  if (!pushDialogReq) return Promise.resolve(window.confirm(typeof o.text === "string" ? o.text : o.title));
  return new Promise<boolean>(rawResolve => {
    let settled = false;
    const resolve = (v: boolean) => { if (!settled) { settled = true; rawResolve(v); } };
    pushDialogReq!({ kind: "confirm", ...o, resolve });
  });
}

/** Promise-based themed replacement for `window.prompt`. */
export function uiPrompt(opts: { title: string; label?: ReactNode; placeholder?: string; defaultValue?: string; confirmLabel?: string } | string): Promise<string | null> {
  const o = typeof opts === "string" ? { title: opts } : opts;
  if (!pushDialogReq) return Promise.resolve(window.prompt(o.title, o.defaultValue));
  return new Promise<string | null>(rawResolve => {
    let settled = false;
    const resolve = (v: string | null) => { if (!settled) { settled = true; rawResolve(v); } };
    pushDialogReq!({ kind: "prompt", ...o, resolve });
  });
}

export function DialogHost() {
  const [q, setQ] = useState<DialogReq[]>([]);
  useEffect(() => {
    pushDialogReq = r => setQ(prev => [...prev, r]);
    return () => { pushDialogReq = null; };
  }, []);
  const top = q[0];
  if (!top) return null;
  const pop = () => setQ(prev => prev.slice(1));
  if (top.kind === "confirm") {
    return (
      <Confirm
        title={top.title}
        text={top.text}
        danger={top.danger}
        confirmLabel={top.confirmLabel || "Confirm"}
        onYes={() => { top.resolve(true); }}
        onClose={() => { top.resolve(false); pop(); }}
      />
    );
  }
  return (
    <Prompt
      title={top.title}
      label={top.label}
      placeholder={top.placeholder}
      defaultValue={top.defaultValue}
      confirmLabel={top.confirmLabel}
      onYes={v => { top.resolve(v); }}
      onClose={() => { top.resolve(null); pop(); }}
    />
  );
}

export interface KpiItem {
  key?: string;
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "ok" | "warn" | "crit" | "";
  to?: string;
  big?: boolean;
}

export function KpiStrip({ items, label }: { items: KpiItem[]; label?: string }) {
  return (
    <div className="fl-kpis" aria-label={label}>
      {items.map((it, idx) => {
        const cls = `fl-kpi${it.tone ? ` ${it.tone}` : ""}`;
        const body = (
          <>
            <small>{it.label}</small>
            <b style={it.big ? { fontSize: "2.2rem" } : undefined}>{it.value}</b>
            {it.sub != null && <span>{it.sub}</span>}
          </>
        );
        return it.to ? (
          <Link key={it.key ?? idx} to={it.to} className={cls} style={{ textDecoration: "none" }}>{body}</Link>
        ) : (
          <div key={it.key ?? idx} className={cls}>{body}</div>
        );
      })}
    </div>
  );
}


// ---------------------------------------------------------------- one broken card / panel never takes the page down
import { Component, type ErrorInfo } from "react";
export class Safe extends Component<{ children: ReactNode; label?: string; compact?: boolean }, { err: Error | null; key: number }> {
  state = { err: null as Error | null, key: 0 };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error, info: ErrorInfo) { console.warn("[nexus] part failed:", this.props.label, err, info.componentStack?.slice(0, 400)); }
  render() {
    if (this.state.err) {
      return (
        <div className={"safe-err" + (this.props.compact ? " compact" : "")} role="alert">
          <b>{this.props.label || "This part"} couldn't be shown</b>
          <small>{String(this.state.err.message || this.state.err).slice(0, 160)}</small>
          <button className="btn sm" onClick={() => this.setState(s => ({ err: null, key: s.key + 1 }))}>Retry</button>
        </div>
      );
    }
    return <div key={this.state.key} style={{ display: "contents" }}>{this.props.children}</div>;
  }
}

// wide pages (Task Manager, Files, Permissions): tuck the right-hand Overview panel away while the page is open, put it back after
export function useWide() {
  useEffect(() => {
    const w = window as unknown as { GA_ASIDE?: (s: string, save?: boolean) => void };
    const prev = document.documentElement.dataset.gaAside;
    if (prev === "open") w.GA_ASIDE?.("hidden", false);
    return () => { if (prev === "open" && document.documentElement.dataset.gaAside === "hidden") w.GA_ASIDE?.("open", false); };
  }, []);
}
