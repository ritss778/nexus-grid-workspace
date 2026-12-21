// Shared "Cards | List" switch and one search bar for every collection page. The choice is remembered per page
// (localStorage); each page keeps its own default until someone switches it.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./bits";

export type ViewMode = "cards" | "list";
const KEY = (page: string) => `ga-view-${page}`;

export function useViewMode(page: string, initial: ViewMode = "cards"): [ViewMode, (m: ViewMode) => void] {
  const [m, setM] = useState<ViewMode>(() => {
    try { return (localStorage.getItem(KEY(page)) || initial) as ViewMode; } catch { return initial; }
  });
  const set = (v: ViewMode) => {
    // morph between cards and list with the browser's view transition (skipped when motion is reduced or unsupported)
    const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (d.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) d.startViewTransition(() => flushSync(() => setM(v))); else setM(v);
    try { localStorage.setItem(KEY(page), v); } catch { /* private mode */ }
  };
  return [m === "list" ? "list" : "cards", set];
}

export function ViewModeToggle({ mode, onChange }: { mode: ViewMode; onChange: (m: ViewMode) => void }) {
  return (
    <div className="seg vm-toggle" role="radiogroup" aria-label="Show as">
      {(["cards", "list"] as const).map(m => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => onChange(m)} title={m === "cards" ? "Cards" : "List"}>
          <Icon name={m === "cards" ? "layout-grid" : "list"} size={14} /><span>{m === "cards" ? "Cards" : "List"}</span>
        </button>
      ))}
    </div>
  );
}

/** One search field for the whole app: fixed height, icon, clear button, shortcut hint, debounced onChange. */
export function SearchBar({ value, onChange, placeholder = "Search…", hint = "/", debounce = 150, autoFocus, className = "" }:
  { value: string; onChange: (v: string) => void; placeholder?: string; hint?: string; debounce?: number; autoFocus?: boolean; className?: string }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setV(value), [value]);
  useEffect(() => { if (v === value) return; const t = setTimeout(() => onChange(v), debounce); return () => clearTimeout(t); }, [v]); // eslint-disable-line
  useEffect(() => {
    if (hint !== "/") return;
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !t.isContentEditable && ref.current?.offsetParent) { e.preventDefault(); ref.current.focus(); }
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [hint]);
  return (
    <label className={`ga-search ${className}`}>
      <Icon name="search" size={15} />
      <input ref={ref} type="search" value={v} placeholder={placeholder} autoFocus={autoFocus} aria-label={placeholder}
        onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === "Escape" && v) { e.stopPropagation(); setV(""); onChange(""); } }} />
      {v ? <button type="button" className="ga-search-x" aria-label="Clear search" onClick={() => { setV(""); onChange(""); ref.current?.focus(); }}><Icon name="x" size={13} /></button>
        : hint ? <kbd className="ga-search-k">{hint}</kbd> : null}
    </label>
  );
}
