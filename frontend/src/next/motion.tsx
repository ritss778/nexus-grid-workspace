// Motion for the redesigned dashboard — small, purposeful, and off when the person prefers reduced motion or "light" effects.
// · CountUp      — a number eases to its NEW value when it changes (Motion Primitives' animated-number; shown as-is on load:
//                  Operate-mode rule — product screens load into the task, motion only reports a change of state)
// · UnderlineTabs— the active-tab line slides between tabs (Motion Primitives' animated-background pattern, `layoutId`)
// · PulseTile    — a living status surface (Paper Shaders MeshGradient) whose colours ARE the status: calm, warning, critical
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { animate, motion } from "motion/react";

export const reducedMotion = () =>
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) || document.documentElement.dataset.effects === "light" || document.documentElement.dataset.perf === "lite";

export function CountUp({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null), last = useRef<number | null>(null);
  const fmt = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const from = last.current; last.current = value;
    if (from === null || from === value || reducedMotion()) { el.textContent = fmt(value); return; }
    const c = animate(from, value, { duration: 0.5, ease: [0.23, 1, 0.32, 1], onUpdate: v => { el.textContent = fmt(v); } });
    return () => { c.stop(); el.textContent = fmt(value); };
  }, [value, decimals, suffix]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={ref} className="nx-num">{fmt(value)}</span>;
}

export function UnderlineTabs<T extends string>({ tabs, value, onChange, label }: { tabs: { k: T; name: string }[]; value: T; onChange: (k: T) => void; label: string }) {
  const id = useId();
  return (
    <div className="nx-tabs" role="tablist" aria-label={label}>
      {tabs.map(t => (
        <button key={t.k} type="button" role="tab" aria-selected={value === t.k} className={value === t.k ? "on" : ""} onClick={() => onChange(t.k)}>
          {t.name}
          {value === t.k && <motion.i layoutId={`tab-${id}`} className="nx-tab-line" transition={reducedMotion() ? { duration: 0 } : { type: "spring", duration: 0.25, bounce: 0 }} />}
        </button>
      ))}
    </div>
  );
}

const Mesh = lazy(() => import("@paper-design/shaders-react").then(m => ({ default: m.MeshGradient })));
const PAL: Record<string, string[]> = {
  ok: ["#1f4fe0", "#5b8cff", "#c9d8ff", "#0f2a8a"],
  warn: ["#b45309", "#f0a43a", "#ffe2b8", "#7c3a06"],
  crit: ["#b42318", "#f0645a", "#ffd2cc", "#6e1510"],
  calm: ["#1f4fe0", "#7aa2ff", "#e1e9ff", "#24356b"],
};
function webgl() { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } }

/** A small surface that breathes in the status colour. Static (no animation) for reduced motion, plain gradient without WebGL. */
export function PulseTile({ tone, children }: { tone: "ok" | "warn" | "crit" | "calm"; children: ReactNode }) {
  const [gl] = useState(webgl), still = reducedMotion(), cols = PAL[tone] || PAL.calm;
  return (
    <div className={`nx-pulse ${tone}`}>
      <div className="nx-pulse-bg" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${cols[3]}, ${cols[0]} 45%, ${cols[1]})` }}>
        {gl && <Suspense fallback={null}><Mesh colors={cols} distortion={0.8} swirl={0.35} speed={still ? 0 : tone === "crit" ? 0.5 : 0.22} grainMixer={0} grainOverlay={0} maxPixelCount={640 * 480} style={{ position: "absolute", inset: 0 }} /></Suspense>}
      </div>
      <div className="nx-pulse-fg">{children}</div>
    </div>
  );
}

/** Gentle 3D tilt toward the pointer for the tiles inside a container (mouse only, never for reduced motion or touch).
 *  Max 4°, springs back on leave. Decorative pointer-tracking is where a spring-like follow belongs (Emil Kowalski). */
export function useTilt<T extends HTMLElement>(ref: React.RefObject<T>, selector = ":scope > *") {
  useEffect(() => {
    const box = ref.current;
    if (!box || reducedMotion() || !(typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches)) return;
    let cur: HTMLElement | null = null, raf = 0;
    const reset = (el: HTMLElement | null) => { if (el) { el.style.transform = ""; el.classList.remove("nx-tilting"); } };
    const move = (e: PointerEvent) => {
      const tile = [...box.querySelectorAll<HTMLElement>(selector)].find(x => x.contains(e.target as Node)) || null;
      if (tile !== cur) { reset(cur); cur = tile; }
      if (!tile) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = tile.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        tile.classList.add("nx-tilting");
        tile.style.transform = `perspective(700px) rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 4).toFixed(2)}deg) translateZ(6px)`;
      });
    };
    const leave = () => { cancelAnimationFrame(raf); reset(cur); cur = null; };
    box.addEventListener("pointermove", move); box.addEventListener("pointerleave", leave);
    return () => { box.removeEventListener("pointermove", move); box.removeEventListener("pointerleave", leave); leave(); };
  }, [ref, selector]);
}
