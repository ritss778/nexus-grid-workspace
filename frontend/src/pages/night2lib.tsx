// Shared bits for the overnight batch-2 pages (Reviews, 1:1s, Skills, Management register, IT on-call & changes).
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";

/** GET a path and keep the HTTP status, so a page can tell "not for you" (403) from a real error. Keeps old data while reloading. */
export function useLoad<T>(path: string | null) {
  const [s, set] = useState<{ data: T | null; status: number; error: string; loading: boolean }>({ data: null, status: 0, error: "", loading: !!path });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) { set({ data: null, status: 0, error: "", loading: false }); return; }
    let live = true;
    set(p => ({ ...p, loading: true }));
    api.get<T>(path)
      .then(d => { if (live) set({ data: d, status: 200, error: "", loading: false }); })
      .catch((e: unknown) => { if (live) set(p => ({ data: e instanceof ApiError && e.status === 403 ? null : p.data, status: e instanceof ApiError ? e.status : 0, error: (e as Error).message || "Couldn't load", loading: false })); });
    return () => { live = false; };
  }, [path, n]);
  const reload = useCallback(() => setN(x => x + 1), []);
  return { ...s, reload };
}

export { DIVS, divName } from "../core/divisions";
export const errText = (e: unknown) => (e as Error)?.message || "Something went wrong";

/** "2026-12-28" or a full ISO time → "28 Dec 2026" (dates without a time are read as local days, not UTC). */
export function fmtDay(iso?: string | null, withYear = true) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString([], { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) });
}
export function fmtTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** 1–5 stars as a radio group: arrow keys work, each star has a name. */
export function Stars({ value, onChange, label }: { value: number | null | undefined; onChange?: (v: number) => void; label: string }) {
  const v = value || 0;
  if (!onChange) return <span className="n2-stars ro" role="img" aria-label={v ? `${label}: ${v} of 5` : `${label}: not given`}>{[1, 2, 3, 4, 5].map(i => <span key={i} className={i <= v ? "on" : ""} aria-hidden="true">★</span>)}</span>;
  return (
    <span className="n2-stars" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map(i => (
        <button key={i} type="button" role="radio" aria-checked={v === i} aria-label={`${i} of 5`} className={i <= v ? "on" : ""} tabIndex={v ? (v === i ? 0 : -1) : i === 1 ? 0 : -1}
          onClick={() => onChange(i)}
          onKeyDown={e => { if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); onChange(Math.min(5, v + 1)); } if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); onChange(Math.max(1, v - 1)); } }}>★</button>))}
    </span>
  );
}

/** A labelled progress bar. */
export function Progress({ value, total, label }: { value: number; total: number; label: string }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <div className="n2-prog">
      <div className="n1-row"><span className="n1-muted">{label}</span><b>{value} / {total}</b></div>
      <div className="n2-prog-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}><i style={{ transform: `scaleX(${pct / 100})` }} /></div>
    </div>
  );
}
