// Chart pop-up: click a graph and it opens large in a window that bounces in. Vanilla DOM so it works for the classic Home cards
// (their graphs are drawn by the legacy card code, which keeps its data on the graph box) and for the console overview bars.
// The big graph is interactive: hover for the exact value and time, switch the range, and it keeps refreshing every 15 s while open.
type Pt = [number, number];
type Gx = { pts: Pt[]; m: [string, string, string]; color: string; range: string };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
let openEl: HTMLElement | null = null;
let activeTeardown: (() => void) | null = null;

function openPop(title: string, sub: string, mount: (host: HTMLElement, close: () => void) => (() => void) | void): void {
  closePop(true);
  const prevFocus = document.activeElement as HTMLElement | null;
  const back = document.createElement("div"); back.className = "cpop-back";
  back.innerHTML = `<section class="cpop" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><div><h2>${esc(title)}</h2>${sub ? `<small>${esc(sub)}</small>` : ""}</div><button class="cpop-x" type="button" aria-label="Close">✕</button></header><div class="cpop-body"></div></section>`;
  document.body.appendChild(back); openEl = back;
  const host = back.querySelector<HTMLElement>(".cpop-body")!, panel = back.querySelector<HTMLElement>(".cpop")!, x = back.querySelector<HTMLButtonElement>(".cpop-x")!;
  let cleanup: (() => void) | void, closed = false;
  const teardown = () => {
    document.removeEventListener("keydown", key, true);
    cleanup?.();
    cleanup = undefined;
    back.remove();
    if (openEl === back) openEl = null;
    if (activeTeardown === teardown) activeTeardown = null;
  };
  const close = () => {
    if (closed) return; closed = true; back.classList.add("out");
    const done = () => { teardown(); prevFocus?.focus?.(); };
    setTimeout(done, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 230);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    if (e.key === "Tab") { const f = [...panel.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])")]; if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  };
  document.addEventListener("keydown", key, true);
  back.addEventListener("pointerdown", e => { if (e.target === back) close(); });
  x.addEventListener("click", close); x.focus({ preventScroll: true });
  activeTeardown = teardown;
  cleanup = mount(host, close);
}
function closePop(_now = false) {
  if (activeTeardown) { const fn = activeTeardown; activeTeardown = null; fn(); }
  if (openEl) { const e = openEl; openEl = null; e.remove(); }
}

/* ---------- the big, interactive time-series graph ---------- */
function niceStep(range: number, n: number) { const raw = range / n, p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }

function bigGraph(host: HTMLElement, st: Gx, name: string) {
  const G = (window as unknown as { GA_GX: { series: (q: string, r: string) => Promise<Pt[]>; fmtNum: (v: number, f: string) => string; RANGES: Record<string, number[]> } }).GA_GX;
  let { pts, range } = st; const { m, color } = st; let alive = true;
  host.innerHTML = `<div class="cpop-stats"></div><div class="cpop-ranges" role="group" aria-label="Time range">${Object.keys(G.RANGES).map(r => `<button type="button" data-r="${r}" class="${r === range ? "on" : ""}">${r}</button>`).join("")}</div><div class="cpop-chart"></div>`;
  const stats = host.querySelector<HTMLElement>(".cpop-stats")!, box = host.querySelector<HTMLElement>(".cpop-chart")!;
  const f = (v: number) => G.fmtNum(v, m[2]);
  const tfmt = (t: number) => { const d = new Date(t * 1000), long = (G.RANGES[range]?.[0] || 3600) > 86400 * 2; return long ? d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: (G.RANGES[range]?.[0] || 3600) <= 3600 ? "2-digit" : undefined }); };

  function paint() {
    if (!alive) return;
    const W = Math.max(320, box.clientWidth || 900), H = Math.max(240, Math.min(520, Math.round(innerHeight * 0.48)));
    if (pts.length < 2) { box.innerHTML = `<div class="gx-empty">No data for this range yet</div>`; return; }
    const vals = pts.map(p => p[1]), lo0 = Math.min(...vals), hi0 = Math.max(...vals), avg = vals.reduce((a, b) => a + b, 0) / vals.length, now = vals[vals.length - 1], delta = now - vals[0];
    const pad = Math.max((hi0 - lo0) * 0.18, Math.abs(hi0) * 0.03, 0.5), lo = lo0 - pad, hi = hi0 + pad;
    const ml = 58, mr = 18, mt = 14, mb = 30, pw = W - ml - mr, ph = H - mt - mb;
    const X = (i: number) => ml + (i / (pts.length - 1)) * pw, Y = (v: number) => mt + (1 - (v - lo) / (hi - lo)) * ph;
    const line = pts.map((p, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p[1]).toFixed(1)).join(" ");
    const step = niceStep(hi - lo, 4), y0 = Math.ceil(lo / step) * step; const yt: number[] = []; for (let v = y0; v <= hi; v += step) yt.push(v);
    const xt = [0, 0.25, 0.5, 0.75, 1].map(k => Math.round(k * (pts.length - 1)));
    const id = "cp" + Math.random().toString(36).slice(2, 7);
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(name)} ${esc(m[0])}, now ${esc(f(now))}">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".45"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      ${yt.map(v => `<line class="g" x1="${ml}" x2="${W - mr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="t" x="${ml - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(f(v))}</text>`).join("")}
      ${xt.map(i => `<text class="t" x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}">${esc(tfmt(pts[i][0]))}</text>`).join("")}
      <line class="avg" x1="${ml}" x2="${W - mr}" y1="${Y(avg).toFixed(1)}" y2="${Y(avg).toFixed(1)}"/><text class="t avgt" x="${W - mr}" y="${(Y(avg) - 5).toFixed(1)}" text-anchor="end">avg ${esc(f(avg))}</text>
      <path d="${line} L ${X(pts.length - 1)} ${mt + ph} L ${ml} ${mt + ph} Z" fill="url(#${id})" class="area"/>
      <path class="ln" d="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" pathLength="1"/>
      <line class="cross" y1="${mt}" y2="${mt + ph}" x1="0" x2="0" style="opacity:0"/><circle class="dot" r="5.5" fill="${color}" cx="0" cy="0" style="opacity:0"/>
      <rect class="hit" x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="transparent"/></svg><div class="cpop-tip" style="opacity:0"></div>`;
    stats.innerHTML = [["Now", f(now)], ["Lowest", f(lo0)], ["Average", f(avg)], ["Highest", f(hi0)], ["Change", (delta >= 0 ? "+" : "") + f(delta)]].map(([k, v], i) => `<div style="--i:${i}"><small>${k}</small><b>${esc(v)}</b></div>`).join("");
    const svg = box.querySelector("svg")!, cross = svg.querySelector<SVGLineElement>(".cross")!, dot = svg.querySelector<SVGCircleElement>(".dot")!, tip = box.querySelector<HTMLElement>(".cpop-tip")!, hit = svg.querySelector<SVGRectElement>(".hit")!;
    const show = (cx: number) => {
      const r = svg.getBoundingClientRect(), x = ((cx - r.left) / r.width) * W, i = Math.max(0, Math.min(pts.length - 1, Math.round(((x - ml) / pw) * (pts.length - 1))));
      const px = X(i), py = Y(pts[i][1]); cross.setAttribute("x1", String(px)); cross.setAttribute("x2", String(px)); cross.style.opacity = "1";
      dot.setAttribute("cx", String(px)); dot.setAttribute("cy", String(py)); dot.style.opacity = "1";
      tip.innerHTML = `<b>${esc(f(pts[i][1]))}</b><small>${esc(tfmt(pts[i][0]))}</small>`; tip.style.opacity = "1";
      tip.style.left = Math.min(Math.max((px / W) * r.width, 70), r.width - 70) + "px"; tip.style.top = Math.max(0, (py / H) * r.height - 58) + "px";
    };
    hit.addEventListener("pointermove", e => show(e.clientX)); hit.addEventListener("pointerdown", e => show(e.clientX));
    hit.addEventListener("pointerleave", () => { cross.style.opacity = "0"; dot.style.opacity = "0"; tip.style.opacity = "0"; });
  }
  host.querySelector(".cpop-ranges")!.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-r]"); if (!b) return;
    range = b.dataset.r!; host.querySelectorAll(".cpop-ranges button").forEach(x => x.classList.toggle("on", x === b));
    try { pts = await G.series(m[1], range); } catch { /* keep what is shown */ } paint();
  });
  const ro = new ResizeObserver(() => paint()); ro.observe(box);
  const timer = setInterval(async () => { if (document.hidden) return; try { pts = await G.series(m[1], range); paint(); } catch { /* try again next time */ } }, 15000);
  paint();
  return () => { alive = false; clearInterval(timer); ro.disconnect(); };
}

/* ---------- click handling ---------- */
function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement | null; if (!t || !t.closest || t.closest(".cpop-back")) return;
  const gx = t.closest<HTMLElement>(".gx-chart, .gx-meta");
  if (gx) {
    const box = gx.closest<HTMLElement>(".gx") as (HTMLElement & { _gx?: Gx }) | null, li = gx.closest<HTMLElement>("li.service[data-name]");
    if (box?._gx && (window as unknown as { GA_GX?: unknown }).GA_GX) {
      e.preventDefault(); e.stopPropagation();
      const st = box._gx, name = li?.dataset.name || "Graph";
      openPop(name, st.m[0], host => bigGraph(host, st, name));
    }
    return;
  }
  const bars = t.closest<HTMLElement>(".panel .bars");                                    // console overview bars: the same bars, bigger
  if (bars && !t.closest("a, button")) {
    const panel = bars.closest<HTMLElement>(".panel"), title = panel?.querySelector("h2")?.textContent || "Chart";
    openPop(title, "", host => { const c = bars.cloneNode(true) as HTMLElement; c.classList.add("cpop-bars"); host.appendChild(c); });
  }
}
export function installChartPop() {
  try { document.addEventListener("click", onClick, true); } catch { /* cosmetic: never break the app */ }
}
