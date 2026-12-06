// Tab strips and chip rows that scroll sideways (Home view switcher, Task Manager tabs and machines, palette tabs …):
// when a tab is picked — by touch, mouse, keyboard or TV remote — it slides fully into view instead of staying half-clipped at the edge.
// Also lets arrow keys move between tabs of a role="tablist". Cheap: one capture listener, nothing per element.
const STRIP = ".st-seg, .tm-tabs, .tm-machines, .h3d-modes, .pal-tabs, .gn-chips, .gn-cats, .cc-seg, .ctabs2, [role=tablist]";
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.effects === "light";

function reveal(el: HTMLElement) {
  const strip = el.closest<HTMLElement>(STRIP);
  if (!strip || strip.scrollWidth <= strip.clientWidth + 2) return;
  const s = strip.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = 32;
  let dx = 0;
  if (r.left < s.left + pad) dx = r.left - s.left - pad;
  else if (r.right > s.right - pad) dx = r.right - s.right + pad;
  if (dx) strip.scrollBy({ left: dx, behavior: reduce() ? "auto" : "smooth" });     // horizontal only: the page never jumps vertically
}

let started = false;
export function installTabScroll() {
  if (started || typeof window === "undefined") return; started = true;
  addEventListener("click", e => {
    const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("button, a, [role=tab]");
    if (b) requestAnimationFrame(() => reveal(b));
  }, { capture: true, passive: true });
  addEventListener("focusin", e => { const t = e.target as HTMLElement; if (t?.closest?.(STRIP)) reveal(t); }, { passive: true });
  addEventListener("keydown", e => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const t = e.target as HTMLElement | null; const list = t?.closest?.<HTMLElement>("[role=tablist]");
    if (!t || !list || t.closest("input, textarea, select, [contenteditable=true]")) return;
    const tabs = [...list.querySelectorAll<HTMLElement>("button:not([disabled]), [role=tab]")];
    const i = tabs.indexOf(t.closest("button, [role=tab]") as HTMLElement); if (i < 0) return;
    const n = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    e.preventDefault(); n.focus(); n.click();
  });
  // a page that opens on a later tab (e.g. Task Manager → Services) shows it, not just the first ones
  const check = () => document.querySelectorAll<HTMLElement>(".st-seg .on, .tm-tabs .on, .tm-machines .on, [role=tablist] [aria-selected=true]").forEach(reveal);
  // (only once per page change — never fights someone scrolling the strip by hand while live numbers tick)
  let seen = "", t = 0;
  new MutationObserver(() => {
    if (location.pathname === seen) return;
    clearTimeout(t); t = window.setTimeout(() => { seen = location.pathname; check(); }, 900);
  }).observe(document.body, { childList: true, subtree: true });
}
