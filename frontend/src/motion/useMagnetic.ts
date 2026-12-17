/**
 * Shared reduced-motion check + global delegated magnetic pointer controller
 * for primary CTA buttons on fine-pointer hover devices.
 */

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return true;
  }
  const ds = document.documentElement.dataset;
  return ds.effects === "light" || ds.perf === "lite";
}

const MAG_SEL = [
  ".btn.primary",
  ".btn.pri",
  ".st-btn.primary",
  ".nx-btn.primary",
  ".nx-create",
  "button.primary",
].join(", ");

const MAX_OFFSET_PX = 6;

function resetMagnet(el: HTMLElement | null) {
  if (!el) return;
  el.classList.remove("gm-mag-on");
  el.style.removeProperty("--mag-x");
  el.style.removeProperty("--mag-y");
}

/**
 * Installs one global delegated pointer listener for magnetic primary buttons.
 * Active only when `(hover: hover) and (pointer: fine)` and motion is allowed.
 */
export function installMagnetic(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => undefined;

  const hoverFine = typeof window.matchMedia === "function"
    ? window.matchMedia("(hover: hover) and (pointer: fine)")
    : null;

  let active: HTMLElement | null = null;
  let raf = 0;
  let lastX = 0;
  let lastY = 0;

  const clearActive = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    resetMagnet(active);
    active = null;
  };

  const canMagnetize = () => (!hoverFine || hoverFine.matches) && !prefersReducedMotion();

  const applyFrame = () => {
    raf = 0;
    if (!active || !active.isConnected || !canMagnetize()) {
      clearActive();
      return;
    }
    const r = active.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = ((lastX - (r.left + r.width / 2)) / (r.width / 2));
    const ny = ((lastY - (r.top + r.height / 2)) / (r.height / 2));
    const dx = Math.max(-MAX_OFFSET_PX, Math.min(MAX_OFFSET_PX, nx * MAX_OFFSET_PX));
    const dy = Math.max(-MAX_OFFSET_PX, Math.min(MAX_OFFSET_PX, ny * MAX_OFFSET_PX));
    active.classList.add("gm-mag-on");
    active.style.setProperty("--mag-x", `${dx.toFixed(2)}px`);
    active.style.setProperty("--mag-y", `${dy.toFixed(2)}px`);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType && e.pointerType !== "mouse") {
      clearActive();
      return;
    }
    if (!canMagnetize()) {
      clearActive();
      return;
    }
    const target = e.target as HTMLElement | null;
    const btn = target?.closest?.(MAG_SEL) as HTMLElement | null;
    if (!btn || btn.matches(":disabled, [aria-disabled='true'], .gm-hold, .gm-no-mag")) {
      clearActive();
      return;
    }
    if (active && active !== btn) resetMagnet(active);
    active = btn;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!raf) raf = requestAnimationFrame(applyFrame);
  };

  const onPointerDown = () => {
    clearActive();
  };

  const onLeave = (e: Event) => {
    if (e.type === "pointerout") {
      const pe = e as PointerEvent;
      if (pe.relatedTarget && active && active.contains(pe.relatedTarget as Node)) return;
      if (active && pe.target === active) clearActive();
      return;
    }
    clearActive();
  };

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerout", onLeave, { passive: true });
  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("blur", clearActive);
  window.addEventListener("scroll", clearActive, { passive: true, capture: true });

  return () => {
    clearActive();
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerout", onLeave);
    document.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("blur", clearActive);
    window.removeEventListener("scroll", clearActive, true);
  };
}
