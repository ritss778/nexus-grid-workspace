// TV scroll buttons: many TV browsers have no scroll wheel or touch, so the dashboard cannot be scrolled. On a TV (the dashboard's own TV
// detection, a TV-like screen with no mouse or touch, or when switched on in the account menu) two large focusable buttons appear on the right:
// up and down (hold to keep scrolling), plus "top". They scroll whatever is scrollable under the middle of the screen, or the open pop-up.
// Setting: localStorage "ga-tvscroll" = "auto" (default) | "on" | "off".
const html = document.documentElement;
let root: HTMLDivElement | null = null, timer = 0;
const mode = () => { try { return localStorage.getItem("ga-tvscroll") || "auto"; } catch { return "auto"; } };

function looksLikeTV(): boolean {
  if (html.dataset.device === "tv") return true;                                                // the dashboard's own detection (or the TV display-type override)
  const noMouse = matchMedia("(hover: none)").matches && !(navigator.maxTouchPoints > 0);       // no hover and no touch: a remote control
  return noMouse && innerWidth >= 1100;
}
const wanted = () => mode() === "on" || (mode() === "auto" && looksLikeTV());

function scrollable(el: Element | null): HTMLElement | null {
  for (let e = el as HTMLElement | null; e && e !== document.body && e !== html; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (/(auto|scroll|overlay)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4) return e;
  }
  return null;
}
function target(): HTMLElement | Window {
  const open = document.querySelector<HTMLElement>(".cpop, dialog[open], .modal, [role=dialog]");                   // an open pop-up scrolls first
  const probe = (x: number, y: number) => scrollable(document.elementFromPoint(x, y));
  if (open) { const s = scrollable(open) || (open.scrollHeight > open.clientHeight + 4 ? open : null); if (s) return s; }
  const mid = probe(innerWidth * 0.5, innerHeight * 0.5) || probe(innerWidth * 0.62, innerHeight * 0.5) || probe(innerWidth * 0.38, innerHeight * 0.5);
  if (mid) return mid;
  let best: HTMLElement | null = null, bestH = 0;                                                                // otherwise the largest scrollable block on the page
  document.querySelectorAll<HTMLElement>("main, .content, [class*=scroll], [class*=page], #ga-home, section, div").forEach(e => {
    if (e.closest("#tv-scroll")) return; const cs = getComputedStyle(e);
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientHeight > bestH) { best = e; bestH = e.clientHeight; }
  });
  return best || window;
}
function go(dir: -1 | 1 | "top") {
  const t = target(), h = t === window ? innerHeight : (t as HTMLElement).clientHeight;
  const opts: ScrollToOptions = dir === "top" ? { top: 0 } : { top: (t === window ? scrollY : (t as HTMLElement).scrollTop) + dir * Math.round(h * 0.8) };
  opts.behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  (t as HTMLElement).scrollTo(opts);
}

function build() {
  if (root) return;
  root = document.createElement("div"); root.id = "tv-scroll"; root.setAttribute("role", "group"); root.setAttribute("aria-label", "Scroll");
  root.innerHTML = `<button type="button" data-d="-1" aria-label="Scroll up"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>
    <button type="button" data-d="top" class="top" aria-label="Back to top"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14M6 15l6-6 6 6"/></svg></button>
    <button type="button" data-d="1" aria-label="Scroll down"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>`;
  root.addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-d]"); if (!b) return; const d = b.dataset.d!; go(d === "top" ? "top" : (+d as -1 | 1)); });
  root.addEventListener("pointerdown", e => {                                                                    // hold to keep scrolling
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-d]"); if (!b || b.dataset.d === "top") return;
    clearInterval(timer); timer = window.setInterval(() => go(+b.dataset.d! as -1 | 1), 450);
  });
  const stop = () => clearInterval(timer);
  addEventListener("pointerup", stop); addEventListener("pointercancel", stop); root.addEventListener("pointerleave", stop);
  document.body.appendChild(root);
  html.classList.add("ga-tvscroll");                                                              // pages keep a right-hand gutter so the buttons never cover a card
}
function sync() {
  if (wanted()) build(); else if (root) { clearInterval(timer); root.remove(); root = null; html.classList.remove("ga-tvscroll"); }
}
export function installTvScroll() {
  try {
    sync(); addEventListener("resize", sync); addEventListener("ga-tvscroll", sync);
    new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ["data-res", "data-device"] });
    (window as unknown as { GA_TVSCROLL: unknown }).GA_TVSCROLL = { mode, set(v: string) { try { localStorage.setItem("ga-tvscroll", v); } catch { /* private */ } dispatchEvent(new Event("ga-tvscroll")); } };
  } catch { /* cosmetic: never break the app */ }
}
