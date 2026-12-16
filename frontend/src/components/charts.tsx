// Small themed SVG charts (no library): stacked/grouped columns, horizontal bars and a trend line.
// Colours are a validated categorical set (CVD-checked against the dark glass surface); text stays in text inks.
// Every chart has a hover tooltip, a legend when there is more than one series, and a "Table" toggle.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Click a chart (or its expand button) and it opens large in a window that bounces in; the large copy is a fresh instance of the same chart, so it is just as interactive. */
const PopCtx = createContext<{ big: boolean; expand: (() => void) | null }>({ big: false, expand: null });
function Pop({ children, anywhere = true, title }: { children: ReactNode; anywhere?: boolean; title: string }) {
  const [open, setOpen] = useState(false), [out, setOut] = useState(false);
  const closeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const close = () => {
    setOut(true);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => { setOpen(false); setOut(false); }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 230);
  };
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [open]);   // eslint-disable-line
  const ctx = useMemo(() => ({ big: false, expand: () => setOpen(true) }), []);
  return (
    <PopCtx.Provider value={ctx}>
      <div className={anywhere ? "pop-any" : undefined} onClick={anywhere ? e => { if (!(e.target as HTMLElement).closest("button, a, input, select, .viz-table")) setOpen(true); } : undefined}>{children}</div>
      {open && createPortal(
        <div className={`cpop-back ${out ? "out" : ""}`} onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
          <section className="cpop" role="dialog" aria-modal="true" aria-label={title}>
            <header><div><h2>{title}</h2></div><button className="cpop-x" type="button" aria-label="Close" onClick={close} autoFocus>✕</button></header>
            <PopCtx.Provider value={{ big: true, expand: null }}>{children}</PopCtx.Provider>
          </section>
        </div>, document.body)}
    </PopCtx.Provider>
  );
}

/** Draw at the real pixel size of the box (no stretched text): width from a ResizeObserver, height from the screen height. */
function useBox(base: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(220, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const big = useContext(PopCtx).big;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const h0 = vh < 620 ? Math.round(base * 0.62) : vh < 820 ? Math.round(base * 0.8) : vh > 1500 ? Math.round(base * 1.3) : base;
  const h = big ? Math.round(h0 * 1.7) : h0;
  return { ref, W: w, H: h };
}

export const SERIES = ["#1797c8", "#cc7208", "#b45ae8", "#22a86a"];   // slot order is fixed: never cycled
const aed = (v: number) => "AED " + v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
function nice(max: number) {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max))), n = max / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function Frame({ title, sub, legend, table, children }: { title: string; sub?: string; legend?: { name: string; color: string }[]; table: ReactNode; children: ReactNode }) {
  const [tab, setTab] = useState(false), { expand } = useContext(PopCtx);
  return (
    <figure className="viz glass">
      <figcaption>
        <div><b>{title}</b>{sub && <small>{sub}</small>}</div>
        {expand && <button className="chip" onClick={expand} title="Open larger" aria-label={`Open ${title} larger`}>⤢ Larger</button>}
        <button className="chip" onClick={() => setTab(t => !t)} aria-pressed={tab}>{tab ? "Chart" : "Table"}</button>
      </figcaption>
      {legend && legend.length > 1 && <div className="viz-legend">{legend.map(l => <span key={l.name}><i style={{ background: l.color }} />{l.name}</span>)}</div>}
      {tab ? <div className="viz-table">{table}</div> : children}
    </figure>
  );
}

function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.min(Math.max(x, 70), w - 70);
  return <div className="viz-tip" style={{ left, top: y }}>{children}</div>;
}

/** Columns per category (e.g. month), stacked by series (e.g. operator). */
function StackedColumnsBase({ title, sub, cats, series, fmt = aed, onPick, picked }: {
  title: string; sub?: string; cats: string[]; series: { name: string; values: (number | null)[] }[]; fmt?: (v: number) => string;
  onPick?: (i: number) => void; picked?: number;
}) {
  const { ref: box, W, H } = useBox(230);
  const L = 44, B = 24, T = 18, R = 8;
  const totals = cats.map((_, i) => series.reduce((s, x) => s + (x.values[i] || 0), 0));
  const max = nice(Math.max(1, ...totals));
  const bw = Math.min(46, ((W - L - R) / Math.max(1, cats.length)) * 0.62);
  const step = (W - L - R) / Math.max(1, cats.length);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const [hov, setHov] = useState<number | null>(null);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * max);
  return (
    <Frame title={title} sub={sub} legend={series.map((s, i) => ({ name: s.name, color: SERIES[i] }))}
      table={<table><thead><tr><th></th>{series.map(s => <th key={s.name}>{s.name}</th>)}<th>Total</th></tr></thead><tbody>{cats.map((c, i) => <tr key={c}><td>{c}</td>{series.map(s => <td key={s.name}>{s.values[i] != null ? fmt(s.values[i]!) : "—"}</td>)}<td><b>{fmt(totals[i])}</b></td></tr>)}</tbody></table>}>
      <div className="viz-plot" ref={box} onMouseLeave={() => setHov(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} width={W} height={H}>
          {ticks.map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="viz-grid" /><text x={L - 6} y={y(t) + 4} className="viz-ax" textAnchor="end">{t >= 1000 ? `${(t / 1000).toFixed(t % 1000 ? 1 : 0)}k` : t}</text></g>)}
          {cats.map((c, i) => {
            const cx = L + step * i + step / 2;
            let acc = 0;
            return (
              <g key={c} className={"viz-col" + (picked === i ? " on" : "") + (hov === i ? " hov" : "")}>
                <rect x={L + step * i} y={T} width={step} height={H - T - B} className="viz-hit" onMouseEnter={() => setHov(i)} onClick={() => onPick?.(i)} />
                {series.map((s, k) => {
                  const v = s.values[i] || 0;
                  if (!v) return null;
                  const y0 = y(acc), y1 = y(acc + v); acc += v;
                  const top = k === series.length - 1 || series.slice(k + 1).every(z => !(z.values[i] || 0));
                  const h = Math.max(0, y0 - y1 - (k ? 2 : 0));
                  return <path key={s.name} fill={SERIES[k]} pointerEvents="none"
                    d={top ? `M${cx - bw / 2},${y0 - (k ? 2 : 0)} v${-Math.max(0, h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${Math.max(0, h - 4)} z` : `M${cx - bw / 2},${y0 - (k ? 2 : 0)} v${-h} h${bw} v${h} z`} />;
                })}
                {(step >= 44 || i % Math.ceil(44 / step) === 0) && <text x={cx} y={H - 7} className="viz-ax" textAnchor="middle">{c}</text>}
                {(picked === i || hov === i) && totals[i] > 0 && <text x={cx} y={y(totals[i]) - 6} className="viz-val" textAnchor="middle">{fmt(totals[i])}</text>}
              </g>
            );
          })}
        </svg>
        {hov != null && (
          <Tip x={L + step * hov + step / 2} y={8} w={W}>
            <b>{cats[hov]}</b>
            {series.map((s, k) => <div key={s.name}><i style={{ background: SERIES[k] }} />{s.name}<span>{s.values[hov] != null ? fmt(s.values[hov]!) : "—"}</span></div>)}
            <div className="tot">Total<span>{fmt(totals[hov])}</span></div>
          </Tip>
        )}
      </div>
    </Frame>
  );
}

/** Ranked horizontal bars, one series. */
function HBarsBase({ title, sub, rows, fmt = aed, color = SERIES[0], empty = "Nothing to show." }: { title: string; sub?: string; rows: { label: string; value: number; note?: string }[]; fmt?: (v: number) => string; color?: string; empty?: string }) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <Frame title={title} sub={sub} table={<table><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}</td><td>{fmt(r.value)}</td><td className="faint">{r.note || ""}</td></tr>)}</tbody></table>}>
      {rows.length === 0 ? <div className="empty" style={{ padding: 18 }}>{empty}</div> : (
        <ul className="hbars">
          {rows.map(r => (
            <li key={r.label} title={`${r.label}: ${fmt(r.value)}${r.note ? " · " + r.note : ""}`}>
              <span className="hb-l">{r.label}</span>
              <span className="hb-t"><i style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: color }} /></span>
              <span className="hb-v">{fmt(r.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

/** One measure over time, with crosshair tooltip. */
function TrendBase({ title, sub, cats, values, fmt = aed, color = SERIES[0] }: { title: string; sub?: string; cats: string[]; values: (number | null)[]; fmt?: (v: number) => string; color?: string }) {
  const { ref: box, W, H } = useBox(190);
  const L = 44, B = 24, T = 14, R = 14;
  const max = nice(Math.max(1, ...values.map(v => v || 0)));
  const x = (i: number) => L + (cats.length < 2 ? (W - L - R) / 2 : ((W - L - R) * i) / (cats.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const pts = values.map((v, i) => (v == null ? null : [x(i), y(v)] as const));
  const path = useMemo(() => { let d = "", pen = false; pts.forEach(p => { if (!p) { pen = false; return; } d += (pen ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); pen = true; }); return d; }, [pts]);
  const [hov, setHov] = useState<number | null>(null);
  const pick = (clientX: number) => {
    if (!box.current) return;
    const r = box.current.getBoundingClientRect();
    const px = clientX - r.left;
    let best = 0;
    cats.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    setHov(best);
  };
  return (
    <Frame title={title} sub={sub} table={<table><tbody>{cats.map((c, i) => <tr key={c}><td>{c}</td><td>{values[i] != null ? fmt(values[i]!) : "—"}</td></tr>)}</tbody></table>}>
      <div className="viz-plot" ref={box} onPointerLeave={() => setHov(null)}
        onPointerDown={e => pick(e.clientX)}
        onPointerMove={e => pick(e.clientX)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} width={W} height={H}>
          {[0, 0.5, 1].map(f => <g key={f}><line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} className="viz-grid" /><text x={L - 6} y={y(f * max) + 4} className="viz-ax" textAnchor="end">{Math.round(f * max)}</text></g>)}
          <path d={path + (pts.length ? "" : "")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={hov === i ? 5 : 3.5} fill={color} stroke="var(--viz-surface)" strokeWidth={2} />)}
          {hov != null && <line x1={x(hov)} x2={x(hov)} y1={T} y2={H - B} className="viz-cross" />}
          {cats.map((c, i) => (cats.length * 44 <= W - L - R || i % Math.ceil((cats.length * 44) / (W - L - R)) === 0) && <text key={c} x={x(i)} y={H - 7} className="viz-ax" textAnchor="middle">{c}</text>)}
        </svg>
        {hov != null && <Tip x={x(hov)} y={8} w={W}><b>{cats[hov]}</b><div>{values[hov] != null ? fmt(values[hov]!) : "No bill"}</div></Tip>}
      </div>
    </Frame>
  );
}

type SCp = Parameters<typeof StackedColumnsBase>[0];
type HBp = Parameters<typeof HBarsBase>[0];
type TRp = Parameters<typeof TrendBase>[0];
export function StackedColumns(p: SCp) { return <Pop anywhere={false} title={p.title}><StackedColumnsBase {...p} /></Pop>; }   // columns are clickable (filters): only the "Larger" button opens it
export function HBars(p: HBp) { return <Pop title={p.title}><HBarsBase {...p} /></Pop>; }
export function Trend(p: TRp) { return <Pop title={p.title}><TrendBase {...p} /></Pop>; }
