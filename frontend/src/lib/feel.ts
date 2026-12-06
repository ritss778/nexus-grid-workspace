// How the dashboard "feels": a soft ripple where you press, and a thin progress line at the top while the page is waiting for the server.
// Both are cheap (one absolutely-positioned element / one transform) and honour "reduce motion" and the Lite smoothness setting.
const REDUCE = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)");
const lite = () => document.documentElement.dataset.perf === "lite";
const TARGET = "button:not([disabled]),.btn,.ib,.chip,.tab,.hubchip,.gr-it,[role=tab],[role=button],a.card-link,.tile2,.cc-tile";
let started = false;

export function startFeel() {
  if (started || typeof window === "undefined") return; started = true;
  // ---- ripple: starts at the finger / pointer, fades in 450 ms, removes itself
  addEventListener("pointerdown", e => {
    if (REDUCE && REDUCE.matches || lite() || e.button > 0) return;
    const el = (e.target as HTMLElement | null)?.closest?.(TARGET) as HTMLElement | null; if (!el || el.closest(".no-ripple,input,textarea,select")) return;
    const r = el.getBoundingClientRect(); if (r.width > 520 || r.height > 220) return;          // big cards and panels stay still
    const d = Math.max(r.width, r.height) * 2, s = document.createElement("span");
    s.className = "ga-ripple"; s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    const cs = getComputedStyle(el); if (cs.position === "static") el.style.position = "relative"; if (cs.overflow === "visible") el.classList.add("ga-clip");
    el.appendChild(s); setTimeout(() => s.remove(), 520);
  }, { passive: true, capture: true });

  // ---- progress line: counts requests that are waiting for the server (fetch resolves at the headers, so long streams never stick)
  const bar = document.createElement("div"); bar.className = "ga-prog"; bar.setAttribute("aria-hidden", "true"); document.body.appendChild(bar);
  let n = 0, show = 0, hide = 0, pct = 0, tick = 0;
  const grow = () => { pct += (92 - pct) * 0.08; bar.style.transform = `scaleX(${pct / 100})`; tick = window.setTimeout(grow, 120); };
  const begin = () => { if (++n !== 1) return; clearTimeout(hide); show = window.setTimeout(() => { pct = 8; bar.style.opacity = "1"; bar.style.transition = "transform .2s ease-out, opacity .2s"; grow(); }, 160); };   // quick calls never flash the bar
  const end = () => { if (--n > 0) return; n = 0; clearTimeout(show); clearTimeout(tick); if (bar.style.opacity !== "1") return; bar.style.transform = "scaleX(1)"; hide = window.setTimeout(() => { bar.style.opacity = "0"; setTimeout(() => { bar.style.transition = "none"; bar.style.transform = "scaleX(0)"; }, 260); }, 180); };
  const f = window.fetch.bind(window);
  window.fetch = (...a: Parameters<typeof fetch>) => {
    const u = String(typeof a[0] === "string" ? a[0] : (a[0] as Request).url || "");
    if (!u.includes("/api/")) return f(...a);
    begin(); let done = false; const fin = () => { if (!done) { done = true; end(); } }; setTimeout(fin, 8000);        // never wait longer than 8 s for a single call
    return f(...a).then(r => { fin(); return r; }, err => { fin(); throw err; });
  };
}
