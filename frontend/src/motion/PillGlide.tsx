import { useLayoutEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "./useMagnetic";

const HOST_SEL = [
  ".seg",
  ".st-seg",
  ".cc-seg",
  ".fl-seg",
  ".im-seg",
  ".e3-seg",
  ".pm-seg",
  ".nt-modes",
  ".pal-tabs",
  ".ctabs",
  ".ctabs2",
  ".tabs2",
  ".cc-cats",
  ".tm-tabs",
  ".h3d-modes",
  ".rf-seg",
  ".fam-list",
  "[data-pill-glide]",
].join(", ");

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  active: HTMLElement | null;
}

interface Entry {
  pill: HTMLSpanElement;
  prev: Box | null;
  anim: Animation | null;
  ro: ResizeObserver | null;
}

function findActive(host: HTMLElement): HTMLElement | null {
  return (
    host.querySelector<HTMLElement>(":scope > .on") ||
    host.querySelector<HTMLElement>(":scope > [aria-selected='true']") ||
    host.querySelector<HTMLElement>(":scope > [aria-pressed='true']")
  );
}

function syncHost(host: HTMLElement, entry: Entry, animate: boolean) {
  if (!host.isConnected) return;
  const active = findActive(host);
  const pill = entry.pill;

  if (!active) {
    pill.style.opacity = "0";
    host.classList.remove("gm-pg-ready");
    entry.prev = null;
    return;
  }

  const hostRect = host.getBoundingClientRect();
  const actRect = active.getBoundingClientRect();
  if (hostRect.width <= 0 || actRect.width <= 0 || actRect.height <= 0) {
    pill.style.opacity = "0";
    return;
  }

  const isUnderline = host.classList.contains("fam-list");
  pill.dataset.mode = isUnderline ? "underline" : "pill";

  const tone = active.classList.contains("ok")
    ? "ok"
    : active.classList.contains("warn")
    ? "warn"
    : active.classList.contains("crit")
    ? "crit"
    : active.classList.contains("accent")
    ? "accent"
    : "";
  pill.dataset.tone = tone;

  const cs = getComputedStyle(active);
  if (!isUnderline) {
    pill.style.borderRadius = cs.borderRadius;
  } else {
    pill.style.borderRadius = "2px";
  }

  let x = actRect.left - hostRect.left + host.scrollLeft;
  let y = actRect.top - hostRect.top + host.scrollTop;
  let w = actRect.width;
  let h = actRect.height;

  if (isUnderline) {
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    x += padL;
    w = Math.max(8, w - padL - padR);
    y = Math.max(0, host.clientHeight - 2);
    h = 2;
  }

  const prev = entry.prev;
  const changed = !prev || Math.abs(prev.x - x) > 0.5 || Math.abs(prev.y - y) > 0.5 || Math.abs(prev.w - w) > 0.5 || Math.abs(prev.h - h) > 0.5;
  const switchedItem = !!prev && prev.active !== active;

  host.classList.add("gm-pg-host", "gm-pg-ready");
  pill.style.opacity = "1";
  pill.style.width = `${w.toFixed(2)}px`;
  pill.style.height = `${h.toFixed(2)}px`;
  pill.style.transformOrigin = "top left";
  pill.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;

  if (animate && switchedItem && changed && prev && !prefersReducedMotion() && typeof pill.animate === "function") {
    if (entry.anim) {
      try {
        entry.anim.cancel();
      } catch {
        /* ignore */
      }
    }
    const sx = prev.w / Math.max(1, w);
    const sy = prev.h / Math.max(1, h);
    entry.anim = pill.animate(
      [
        { transform: `translate3d(${prev.x.toFixed(2)}px, ${prev.y.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})` },
        { transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(1, 1)` },
      ],
      { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
    );
    entry.anim.onfinish = () => {
      entry.anim = null;
    };
  }

  entry.prev = { x, y, w, h, active };
}

/**
 * Installs a lightweight global enhancer that gives every segmented control and tab bar
 * a single sliding & resizing indicator pill.
 */
export function installPillGlide(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => undefined;

  const entries = new WeakMap<HTMLElement, Entry>();
  const tracked = new Set<HTMLElement>();
  let scheduled = false;
  const pendingHosts = new Set<HTMLElement>();

  const ensureHost = (host: HTMLElement): Entry => {
    let e = entries.get(host);
    if (e) return e;
    const pill = document.createElement("span");
    pill.className = "gm-pg-pill";
    pill.setAttribute("aria-hidden", "true");
    host.classList.add("gm-pg-host");
    host.prepend(pill);

    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          const cur = entries.get(host);
          if (cur) syncHost(host, cur, false);
        })
      : null;
    ro?.observe(host);

    e = { pill, prev: null, anim: null, ro };
    entries.set(host, e);
    tracked.add(host);
    syncHost(host, e, false);
    return e;
  };

  const scanAll = () => {
    document.querySelectorAll<HTMLElement>(HOST_SEL).forEach(h => ensureHost(h));
  };

  const flush = () => {
    scheduled = false;
    for (const h of pendingHosts) {
      if (!h.isConnected) {
        const e = entries.get(h);
        e?.ro?.disconnect();
        tracked.delete(h);
        continue;
      }
      const e = ensureHost(h);
      syncHost(h, e, true);
    }
    pendingHosts.clear();
  };

  const queueHost = (host: HTMLElement | null) => {
    if (!host) return;
    pendingHosts.add(host);
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  };

  scanAll();

  const mo = typeof MutationObserver !== "undefined"
    ? new MutationObserver((records) => {
        for (const r of records) {
          if (r.target instanceof HTMLElement && r.target.classList.contains("gm-pg-pill")) continue;
          if (r.type === "attributes" && r.target instanceof HTMLElement) {
            const host = r.target.parentElement?.closest<HTMLElement>(HOST_SEL);
            if (host) queueHost(host);
          } else if (r.type === "childList") {
            if (r.target instanceof HTMLElement) {
              const host = r.target.closest<HTMLElement>(HOST_SEL);
              if (host) queueHost(host);
            }
            for (const n of r.addedNodes) {
              if (!(n instanceof HTMLElement) || n.classList.contains("gm-pg-pill")) continue;
              if (n.matches(HOST_SEL)) queueHost(n);
              n.querySelectorAll?.<HTMLElement>(HOST_SEL).forEach(h => queueHost(h));
            }
          }
        }
      })
    : null;

  const root = document.getElementById("root") || document.body;
  mo?.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "aria-selected", "aria-pressed"],
  });

  const onResize = () => {
    for (const h of tracked) {
      if (!h.isConnected) {
        entries.get(h)?.ro?.disconnect();
        tracked.delete(h);
        continue;
      }
      const e = entries.get(h);
      if (e) syncHost(h, e, false);
    }
  };
  window.addEventListener("resize", onResize, { passive: true });

  return () => {
    mo?.disconnect();
    window.removeEventListener("resize", onResize);
    for (const h of tracked) {
      const e = entries.get(h);
      e?.ro?.disconnect();
      e?.anim?.cancel();
      e?.pill.remove();
      h.classList.remove("gm-pg-host", "gm-pg-ready");
    }
    tracked.clear();
  };
}

/**
 * Optional declarative wrapper for segmented controls / tab bars.
 */
export function PillGlide({
  children,
  className = "seg",
  activeKey,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  activeKey?: string | number;
  role?: string;
  "aria-label"?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Trigger attribute check on children if needed by global controller
    el.dataset.pillKey = String(activeKey ?? "");
  }, [activeKey]);

  return (
    <div ref={ref} data-pill-glide="1" className={className} {...rest}>
      {children}
    </div>
  );
}
