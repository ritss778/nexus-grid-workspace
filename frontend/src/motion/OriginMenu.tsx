import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { prefersReducedMotion } from "./useMagnetic";

/**
 * Computes CSS transform-origin string relative to `menuEl` from a trigger element or pointer point.
 */
export function computeMenuOrigin(
  menuEl: HTMLElement,
  trigger?: HTMLElement | { x: number; y: number } | null,
): string {
  if (!trigger) return "top left";
  const mr = menuEl.getBoundingClientRect();
  if (!mr.width || !mr.height) return "top left";
  let cx: number;
  let cy: number;
  if ("x" in trigger && "y" in trigger) {
    cx = trigger.x;
    cy = trigger.y;
  } else {
    const tr = trigger.getBoundingClientRect();
    cx = tr.left + tr.width / 2;
    cy = tr.top + tr.height / 2;
  }
  const ox = Math.max(0, Math.min(mr.width, cx - mr.left));
  const oy = Math.max(0, Math.min(mr.height, cy - mr.top));
  return `${ox.toFixed(1)}px ${oy.toFixed(1)}px`;
}

/**
 * Manages a single gliding soft highlight element inside a menu container
 * following hovered or keyboard-highlighted items.
 */
export function useMenuHighlight(
  menuRef: RefObject<HTMLElement | null>,
  itemSelector = "a, button, [role='menuitem'], .ci, .rf-menu-btn, .rf-pop-item",
  activeIndex?: number,
) {
  const hiRef = useRef<HTMLSpanElement | null>(null);
  const currentElRef = useRef<HTMLElement | null>(null);

  const ensureLayer = useCallback((menu: HTMLElement) => {
    if (hiRef.current && hiRef.current.parentElement === menu) return hiRef.current;
    const existing = menu.querySelector<HTMLSpanElement>(":scope > .gm-menu-hi");
    if (existing) {
      hiRef.current = existing;
      return existing;
    }
    const el = document.createElement("span");
    el.className = "gm-menu-hi";
    el.setAttribute("aria-hidden", "true");
    menu.classList.add("gm-menu-host");
    menu.prepend(el);
    hiRef.current = el;
    return el;
  }, []);

  const moveTo = useCallback((target: HTMLElement | null) => {
    const menu = menuRef.current;
    if (!menu) return;
    const layer = ensureLayer(menu);
    currentElRef.current = target;
    if (!target || target.matches(":disabled, [aria-disabled='true'], .off")) {
      layer.style.opacity = "0";
      return;
    }
    const mr = menu.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    if (!tr.width || !tr.height) {
      layer.style.opacity = "0";
      return;
    }
    const x = tr.left - mr.left + menu.scrollLeft;
    const y = tr.top - mr.top + menu.scrollTop;
    layer.style.width = `${tr.width.toFixed(1)}px`;
    layer.style.height = `${tr.height.toFixed(1)}px`;
    layer.style.borderRadius = getComputedStyle(target).borderRadius || "6px";
    layer.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    layer.style.opacity = "1";
  }, [ensureLayer, menuRef]);

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    ensureLayer(menu);

    const onOver = (e: PointerEvent) => {
      const t = (e.target as HTMLElement | null)?.closest?.(itemSelector) as HTMLElement | null;
      if (t && menu.contains(t) && t.closest(".gm-menu-host") === menu) {
        moveTo(t);
      }
    };
    const onLeave = () => {
      moveTo(null);
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = (e.target as HTMLElement | null)?.closest?.(itemSelector) as HTMLElement | null;
      if (t && menu.contains(t) && t.closest(".gm-menu-host") === menu) {
        moveTo(t);
      }
    };

    menu.addEventListener("pointerover", onOver, { passive: true });
    menu.addEventListener("pointerleave", onLeave, { passive: true });
    menu.addEventListener("focusin", onFocusIn);
    return () => {
      menu.removeEventListener("pointerover", onOver);
      menu.removeEventListener("pointerleave", onLeave);
      menu.removeEventListener("focusin", onFocusIn);
    };
  }, [ensureLayer, itemSelector, menuRef, moveTo]);

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu || activeIndex === undefined) return;
    if (activeIndex < 0) {
      moveTo(null);
      return;
    }
    const items = menu.querySelectorAll<HTMLElement>(itemSelector);
    const hit = Array.from(items).filter(x => x.closest(".gm-menu-host") === menu)[activeIndex] || null;
    moveTo(hit);
  }, [activeIndex, itemSelector, menuRef, moveTo]);

  return { moveTo };
}

export interface OriginMenuProps {
  open: boolean;
  triggerRef?: RefObject<HTMLElement | null>;
  className?: string;
  role?: string;
  "aria-label"?: string;
  children: ReactNode;
}

/**
 * Origin-aware popover/menu: opens by scaling/fading from the trigger's position,
 * glides a soft highlight across hovered/focused items, and closes back into the trigger.
 */
export function OriginMenu({
  open,
  triggerRef,
  className = "nx-menu",
  role = "menu",
  "aria-label": ariaLabel,
  children,
}: OriginMenuProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef(0);

  useEffect(() => {
    window.clearTimeout(timerRef.current);
    if (open) {
      setClosing(false);
      setRendered(true);
    } else if (rendered) {
      if (prefersReducedMotion()) {
        setRendered(false);
        setClosing(false);
      } else {
        setClosing(true);
        timerRef.current = window.setTimeout(() => {
          setRendered(false);
          setClosing(false);
        }, 150);
      }
    }
    return () => window.clearTimeout(timerRef.current);
  }, [open, rendered]);

  useLayoutEffect(() => {
    if (!rendered || !menuRef.current) return;
    const origin = computeMenuOrigin(menuRef.current, triggerRef?.current ?? null);
    menuRef.current.style.transformOrigin = origin;
  }, [rendered, open, triggerRef]);

  useMenuHighlight(menuRef);

  if (!rendered) return null;

  return (
    <div
      ref={menuRef}
      role={role}
      aria-label={ariaLabel}
      className={`${className} gm-origin-menu${closing ? " gm-closing" : ""}`}
    >
      {children}
    </div>
  );
}
