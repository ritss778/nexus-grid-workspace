// Shared motion constants, timing helpers, and subtle pointer-driven 3D tilt.
// One source of truth aligned with CSS custom properties in unify.css / polish4.css.
// All motion animates ONLY transform & opacity and honours prefers-reduced-motion.
import { useEffect, type CSSProperties, type RefObject } from "react";

/** Fixed duration scale (ms) — matches CSS tokens --dur-fast / --dur-base / --dur-slow. */
export const DUR = {
  press: 100,
  fast: 140,
  base: 220,
  slow: 360,
  exit: 150,
  staggerStep: 35,
  staggerMaxItems: 6,
} as const;

/** Custom easing curves — matches CSS tokens in unify.css / polish4.css. */
export const EASE = {
  /** Fast in, calm tail — default for UI entrances and state shifts. */
  out: "cubic-bezier(0.22, 1, 0.36, 1)",
  /** Crisp UI interaction curve (hover, press, popover). */
  uiOut: "cubic-bezier(0.23, 1, 0.32, 1)",
  /** Snappy exit — exits are faster than entrances. */
  exit: "cubic-bezier(0.4, 0, 1, 1)",
  /** iOS-style drawer / sheet settle curve. */
  drawer: "cubic-bezier(0.32, 0.72, 0, 1)",
  /** Subtle overshoot for physical feedback (never on loops). */
  spring: "cubic-bezier(0.34, 1.36, 0.64, 1)",
} as const;

/** Apple-style spring configs (critically damped by default; bounce only on momentum). */
export const SPRING = {
  ui: { type: "spring" as const, duration: 0.28, bounce: 0 },
  panel: { type: "spring" as const, duration: 0.36, bounce: 0 },
  momentum: { type: "spring" as const, duration: 0.4, bounce: 0.16 },
  tab: { type: "spring" as const, duration: 0.24, bounce: 0 },
} as const;

/** True when the user asked for reduced motion or the dashboard is in Lite / Light effects mode. */
export function isReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  const de = document.documentElement.dataset;
  if (de.effects === "light" || de.perf === "lite") return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** True only on fine-pointer hover-capable devices (never phones/tablets/touch). */
export function supportsPointerTilt(): boolean {
  if (typeof window === "undefined" || isReducedMotion()) return false;
  const de = document.documentElement.dataset;
  if (de.effects === "balanced" || de.effects === "light" || de.perf === "lite") return false;
  return typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * Stagger delay style for lists and card grids.
 * Caps at 6 staggered items (35 ms apart) so long lists never feel sluggish.
 */
export function staggerStyle(index: number): CSSProperties {
  const clamped = Math.max(0, Math.min(index, DUR.staggerMaxItems - 1));
  return { ["--ga-stagger-i" as string]: clamped };
}

/** Inline delay string in ms (capped at 6 items, 35 ms step). */
export function staggerDelayMs(index: number): number {
  return Math.max(0, Math.min(index, DUR.staggerMaxItems - 1)) * DUR.staggerStep;
}

/**
 * Subtle pointer-driven 3D tilt/depth effect for KPI tiles and home cards.
 * - Transform only (60fps compositor layer)
 * - Springs back smoothly on pointer leave via CSS transition
 * - Automatically disabled on touch devices, reduced motion, and balanced/light effects modes
 * - Writes directly to element.style (zero React re-renders per frame)
 */
export function useCardTilt<T extends HTMLElement>(
  ref: RefObject<T | null>,
  opts: { selector?: string; maxDeg?: number; liftPx?: number } = {}
): void {
  const { selector = ":scope > *", maxDeg = 4, liftPx = 4 } = opts;
  useEffect(() => {
    const box = ref.current;
    if (!box || !supportsPointerTilt()) return;
    let cur: HTMLElement | null = null;
    let raf = 0;

    const reset = (el: HTMLElement | null) => {
      if (!el) return;
      el.classList.remove("ga-tilting");
      el.style.transform = "";
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const target = e.target as Node | null;
      const tile = target
        ? Array.from(box.querySelectorAll<HTMLElement>(selector)).find(x => x.contains(target)) || null
        : null;
      if (tile !== cur) {
        reset(cur);
        cur = tile;
      }
      if (!tile) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = tile.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const px = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
        const py = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
        tile.classList.add("ga-tilting");
        tile.style.transform = `perspective(760px) rotateX(${(-py * maxDeg).toFixed(2)}deg) rotateY(${(px * maxDeg).toFixed(2)}deg) translate3d(0, -1px, ${liftPx}px)`;
      });
    };

    const onLeave = () => {
      cancelAnimationFrame(raf);
      reset(cur);
      cur = null;
    };

    box.addEventListener("pointermove", onMove, { passive: true });
    box.addEventListener("pointerleave", onLeave, { passive: true });
    box.addEventListener("pointercancel", onLeave, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      box.removeEventListener("pointermove", onMove);
      box.removeEventListener("pointerleave", onLeave);
      box.removeEventListener("pointercancel", onLeave);
      reset(cur);
    };
  }, [ref, selector, maxDeg, liftPx]);
}

let tiltInstalled = false;

/**
 * Installs a single delegated pointer-tilt handler for KPI tiles and opted-in cards
 * (`[data-tilt]`, `.kpi-tile`, `.st-kpi-card`, `.nx-kpi`). Safe to call once at startup.
 * Automatically inert on touch, reduced motion, and balanced/light effects.
 */
export function installTileTilt(): () => void {
  if (tiltInstalled || typeof document === "undefined") return () => {};
  tiltInstalled = true;
  const SEL = "[data-tilt], .kpi-tile, .st-kpi-card, .nx-kpi";
  let cur: HTMLElement | null = null;
  let raf = 0;

  const reset = (el: HTMLElement | null) => {
    if (!el) return;
    el.classList.remove("ga-tilting");
    el.style.transform = "";
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    if (!supportsPointerTilt()) {
      if (cur) { reset(cur); cur = null; }
      return;
    }
    const target = e.target as Element | null;
    const tile = target?.closest?.(SEL) as HTMLElement | null;
    if (tile !== cur) {
      reset(cur);
      cur = tile;
    }
    if (!tile) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const r = tile.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const px = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
      const py = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
      tile.classList.add("ga-tilting");
      tile.style.transform = `perspective(760px) rotateX(${(-py * 3.5).toFixed(2)}deg) rotateY(${(px * 3.5).toFixed(2)}deg) translate3d(0, -1px, 4px)`;
    });
  };

  const onLeave = () => {
    cancelAnimationFrame(raf);
    reset(cur);
    cur = null;
  };

  document.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave, { passive: true });
  document.addEventListener("visibilitychange", onLeave);

  return () => {
    cancelAnimationFrame(raf);
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onLeave);
    reset(cur);
    tiltInstalled = false;
  };
}
