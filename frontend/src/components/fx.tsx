import { fpsFor, getHz } from "../lib/display";
// Motion & depth: count-up numbers, the 3D "orbit" of connected services, and a pointer-driven 3D tilt + light sheen on
// cards (mouse/trackpad only; off for touch screens and for people who ask for reduced motion).
import { useEffect, useRef, useState } from "react";
import { Icon } from "./bits";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A number that counts up to its value (eased), and re-animates when the value changes. */
export function CountUp({ v, d = 0, ms = 900 }: { v: number; d?: number; ms?: number }) {
  const [x, setX] = useState(reduced() ? v : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) { setX(v); return; }
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); setX(a + (v - a) * e); if (k < 1) raf = requestAnimationFrame(step); else from.current = v; };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v, ms]);
  return <span className="countup">{x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}</span>;
}

export interface OrbitNode { key: string; label: string; icon: string; color: string; value: number }

/** The person (or anything) in the middle, the services it is connected to circling it in 3D; click a node to jump. */
export function Orbit({ center, hue, nodes, onPick }: { center: string; hue: number; nodes: OrbitNode[]; onPick?: (k: string) => void }) {
  const [a, setA] = useState(0);
  const hold = useRef(false);
  useEffect(() => {
    if (reduced()) return;
    let raf = 0, last = performance.now();
    const fps = fpsFor(60); const tick = (t: number) => { if (t - last < 1000 / fps - 500 / getHz()) { raf = requestAnimationFrame(tick); return; } if (!hold.current && !document.hidden) setA(x => x + (t - last) * 0.00012); last = t; raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const R = 42, tilt = nodes.length > 6 ? 0.58 : 0.46;
  return (
    <div className="orbit" style={{ ["--h" as string]: hue }} onMouseEnter={() => (hold.current = true)} onMouseLeave={() => (hold.current = false)} role="group" aria-label="Connected services">
      <div className="orbit-ring" /><div className="orbit-ring r2" />
      <div className="orbit-core"><span>{center}</span></div>
      {nodes.map((n, i) => {
        const t = a + (i / nodes.length) * Math.PI * 2;
        const x = Math.cos(t) * R, y = Math.sin(t) * R * tilt, z = Math.sin(t);       // z: -1 far … 1 near
        const s = 0.74 + (z + 1) * 0.17;
        return (
          <button key={n.key} className={"orbit-node" + (n.value < 0 ? " na" : n.value === 0 ? " zero" : "")} onClick={() => onPick?.(n.key)}
            style={{ left: `${50 + x}%`, top: `${50 + y}%`, transform: `translate(-50%,-50%) scale(${s})`, zIndex: Math.round(10 + z * 10), opacity: 0.55 + (z + 1) * 0.225, ["--c" as string]: n.color }}
            title={`${n.label}: ${n.value < 0 ? "unavailable" : n.value}`}>
            <span className="ic3d"><Icon name={n.icon} size={16} /></span>
            <b>{n.value < 0 ? "–" : n.value}</b><small>{n.label}</small>
          </button>
        );
      })}
    </div>
  );
}

/** Installs the 3D tilt + sheen on cards app-wide (event delegation, one listener, one frame per move). */
export function installTilt() {
  if (typeof window === "undefined" || !matchMedia("(hover: hover) and (pointer: fine)").matches || reduced()) return;
  const SEL = ".kpi-tile, .viz, .p360-card, .pcard, .mybill, .xcard, .card.glass, .site-card, .tile2, .p360-hero";
  let cur: HTMLElement | null = null, raf = 0, ev: PointerEvent | null = null;
  const reset = (el: HTMLElement) => { el.style.removeProperty("--rx"); el.style.removeProperty("--ry"); el.classList.remove("tilting"); };
  const frame = () => {
    raf = 0;
    if (!ev || !cur) return;
    const r = cur.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width, py = (ev.clientY - r.top) / r.height;
    const big = r.width > 700 ? 0.35 : 1;           // wide panels tilt less
    cur.style.setProperty("--rx", `${((0.5 - py) * 7 * big).toFixed(2)}deg`);
    cur.style.setProperty("--ry", `${((px - 0.5) * 9 * big).toFixed(2)}deg`);
    cur.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    cur.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  };
  document.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse") return;
    const el = (e.target as Element)?.closest?.(SEL) as HTMLElement | null;
    if (el !== cur) { if (cur) reset(cur); cur = el; if (cur) cur.classList.add("tilting"); }
    ev = e;
    if (cur && !raf) raf = requestAnimationFrame(frame);
  }, { passive: true });
  document.addEventListener("pointerleave", () => { if (cur) reset(cur); cur = null; }, { passive: true });
}
