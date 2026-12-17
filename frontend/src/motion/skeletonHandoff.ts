import { prefersReducedMotion } from "./useMagnetic";

const SKEL_SEL = ".sk, .skel";
const MAX_BATCH = 10;

/**
 * Watches DOM swaps where `.sk` / `.skel` placeholders are replaced by real content
 * and applies `.gm-handoff` (250 ms opacity + blur -> sharp) to the arriving nodes.
 */
export function installSkeletonHandoff(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof MutationObserver === "undefined") {
    return () => undefined;
  }

  const recentSkelParents = new WeakMap<Node, number>();
  const cleanupTimers = new WeakMap<HTMLElement, number>();

  const hasSkel = (n: Node): boolean => {
    if (!(n instanceof HTMLElement)) return false;
    return n.matches(SKEL_SEL) || !!n.querySelector(SKEL_SEL);
  };

  const applyHandoff = (el: HTMLElement) => {
    if (prefersReducedMotion()) return;
    if (el.matches(SKEL_SEL) || el.querySelector(SKEL_SEL)) return;
    const prevTimer = cleanupTimers.get(el);
    if (prevTimer) window.clearTimeout(prevTimer);
    el.classList.remove("gm-handoff");
    void el.offsetWidth;
    el.classList.add("gm-handoff");
    const done = () => {
      el.classList.remove("gm-handoff");
      const t = cleanupTimers.get(el);
      if (t) {
        window.clearTimeout(t);
        cleanupTimers.delete(el);
      }
      el.removeEventListener("animationend", done);
    };
    el.addEventListener("animationend", done, { once: true });
    cleanupTimers.set(el, window.setTimeout(done, 340));
  };

  const mo = new MutationObserver((records) => {
    if (prefersReducedMotion()) return;
    const now = performance.now();
    const targets: HTMLElement[] = [];

    for (const r of records) {
      if (r.type !== "childList") continue;
      let removedSkel = false;
      for (const n of r.removedNodes) {
        if (hasSkel(n)) {
          removedSkel = true;
          break;
        }
      }
      if (removedSkel) {
        recentSkelParents.set(r.target, now);
      }
      const lastSkel = recentSkelParents.get(r.target);
      if (!lastSkel || now - lastSkel > 180) continue;

      for (const n of r.addedNodes) {
        if (!(n instanceof HTMLElement)) continue;
        if (n.tagName === "SCRIPT" || n.tagName === "STYLE") continue;
        if (hasSkel(n)) continue;
        if (n.classList.contains("page") && n.children.length > 0 && n.children.length <= MAX_BATCH) {
          for (const ch of Array.from(n.children)) {
            if (ch instanceof HTMLElement && !hasSkel(ch)) targets.push(ch);
          }
        } else {
          targets.push(n);
        }
        if (targets.length >= MAX_BATCH) break;
      }
    }

    if (!targets.length) return;
    const seen = new Set<HTMLElement>();
    for (const el of targets) {
      if (seen.has(el) || !el.isConnected) continue;
      seen.add(el);
      applyHandoff(el);
    }
  });

  const root = document.getElementById("root") || document.body;
  mo.observe(root, { childList: true, subtree: true });

  return () => {
    mo.disconnect();
  };
}
