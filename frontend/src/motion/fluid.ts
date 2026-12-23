// Fluid panels (21 Dec 2026) — Apple "Designing Fluid Interfaces" (WWDC 2018) applied to every shared Drawer and Modal.
// · Enter and exit along the same path: a drawer comes in from the right and leaves to the right; a phone sheet rises
//   from the bottom and drops back down; a desktop modal grows from and shrinks to the centre.
// · One numeric offset per panel is the "presentation value": every animation starts from it, so a panel can be
//   grabbed mid-flight (interruptible) and the dim behind it always matches where the panel really is.
// · Phone sheets drag 1:1 from the header/handle, rubber-band past the top, and on release project the flick's
//   momentum (Apple's projection function) to decide close vs. stay, handing the finger's velocity to the spring.
// · Springs are critically damped (bounce 0) unless a flick preceded them; reduced motion = a short cross-fade.
import { animate } from "motion";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

type Ctl = { stop: () => void };
export const prefersReducedMotion = () =>
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ||
  document.documentElement.dataset.effects === "light" || document.documentElement.dataset.perf === "lite";
const isPhone = () => typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches;

/** Apple's momentum projection: how far a flick would travel if it decelerated like a scroll view. */
export function project(velocity: number, rate = 0.998) { return ((velocity / 1000) * rate) / (1 - rate); }
/** Progressive resistance past a boundary (real things slow before they stop). */
export function rubberband(over: number, dim: number, c = 0.55) { return (over * dim * c) / (dim + c * Math.abs(over)); }

type Kind = "drawer" | "modal";

export function useFluidPanel(kind: Kind, panel: RefObject<HTMLElement | null>, onClose: () => void) {
  const off = useRef(1);                 // 0 = open, 1 = fully away (in "panel sizes")
  const ctl = useRef<Ctl | null>(null);
  const closing = useRef(false);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const mode = useRef<"sheet" | "side" | "pop">("pop");

  const size = () => {
    const el = panel.current; if (!el) return 1;
    return mode.current === "sheet" ? el.offsetHeight + 24 : mode.current === "side" ? el.offsetWidth + 24 : 1;
  };
  const paint = useCallback(() => {
    const el = panel.current; if (!el) return;
    const o = off.current, scrim = el.parentElement;
    if (prefersReducedMotion()) { el.style.transform = ""; el.style.opacity = String(Math.max(0, 1 - o)); }
    else if (mode.current === "sheet") el.style.transform = `translate3d(0, ${o * size()}px, 0)`;
    else if (mode.current === "side") el.style.transform = `translate3d(${o * size()}px, 0, 0)`;
    else { el.style.transform = `scale(${1 - 0.04 * Math.max(0, o)})`; el.style.opacity = String(Math.max(0, 1 - o)); }
    if (mode.current !== "pop" && !prefersReducedMotion()) el.style.opacity = "";
    scrim?.style.setProperty("--fl-p", String(Math.min(1, Math.max(0, 1 - o))));
  }, [panel]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback((to: number, opts: { velocity?: number; bounce?: number; duration?: number; done?: () => void } = {}) => {
    ctl.current?.stop();
    const reduce = prefersReducedMotion();
    const c = animate(off.current, to, reduce
      ? { duration: 0.16, ease: "easeOut", onUpdate: v => { off.current = v; paint(); }, onComplete: opts.done }
      : { type: "spring", bounce: opts.bounce ?? 0, duration: opts.duration ?? 0.4, velocity: opts.velocity ?? 0,
          onUpdate: v => { off.current = v; paint(); }, onComplete: opts.done });
    ctl.current = c;
  }, [paint]);

  // enter: from off-screen (or invisible) to open — on the first frame, before paint
  useLayoutEffect(() => {
    const el = panel.current; if (!el) return;
    mode.current = isPhone() ? "sheet" : kind === "drawer" ? "side" : "pop";
    el.classList.add("fl", `fl-${mode.current}`);
    el.parentElement?.classList.add("fl-s");
    off.current = 1; paint();
    run(0, { duration: mode.current === "pop" ? 0.3 : 0.42 });
    return () => ctl.current?.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Animated close (same path it came in on); calls the real onClose when the panel is away. */
  const close = useCallback((velocity = 0) => {
    if (closing.current) return;
    closing.current = true;
    const el = panel.current;
    if (el) el.style.pointerEvents = "none";
    run(1, { velocity, duration: mode.current === "pop" ? 0.22 : 0.32, done: () => closeRef.current() });
  }, [run, panel]);

  // drag to dismiss (phone sheets): from the header or grab handle, never from a control inside it
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (mode.current !== "sheet" || closing.current || e.button > 0) return;
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, [role=button]")) return;
    const el = panel.current; if (!el) return;
    ctl.current?.stop();                                   // grab it mid-flight: continue from where it is now
    const h = size(), start = e.clientY, base = off.current * h;
    const hist: { t: number; y: number }[] = [{ t: e.timeStamp, y: e.clientY }];
    let live = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - start;
      if (!live && Math.abs(dy) < 6) return;              // hysteresis before committing to a drag
      live = true;
      const px = base + dy;
      off.current = (px >= 0 ? px : -rubberband(-px, h)) / h;
      hist.push({ t: ev.timeStamp, y: ev.clientY }); while (hist.length > 2 && ev.timeStamp - hist[0].t > 100) hist.shift();
      paint();
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      if (!live) { run(0, { duration: 0.3 }); return; }
      const a = hist[0], b = hist[hist.length - 1], dt = Math.max(1, b.t - a.t);
      const v = ((b.y - a.y) / dt) * 1000;                // px/s, + = downwards
      const landing = off.current * h + project(v);
      if (ev.type !== "pointercancel" && landing > h * 0.45) close(v / h);
      else run(0, { velocity: v / h, bounce: Math.abs(v) > 300 ? 0.18 : 0, duration: 0.35 });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  }, [close, paint, run, panel]); // eslint-disable-line react-hooks/exhaustive-deps

  return { close, onPointerDown };
}
