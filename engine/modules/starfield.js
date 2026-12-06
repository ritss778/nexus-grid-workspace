/*
 * NEXUS-GRID WORKSPACE (Ritesh Vyas)
 * Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
 * Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
 * Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
 */
/* your organisation live wallpaper v2 — calm starfield, shared by the login page and dashboards.
   Robust: survives context loss, DOM re-renders, tab sleep/bfcache; reduced-motion => still image. */
(() => {
  if (window.__gaStars) return;
  window.__gaStars = true;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let c, ctx, w, h, dpr, stars = [], last = 0, lastDraw = 0, shooting = null, raf = 0;

  function ensureCanvas() {
    c = document.getElementById("ga-stars");
    if (!c) {
      c = document.createElement("canvas");
      c.id = "ga-stars";
      c.setAttribute("aria-hidden", "true");
      Object.assign(c.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh",
        zIndex: "0", pointerEvents: "none", opacity: "0.9" });
      document.body.prepend(c);
      c.addEventListener("contextlost", e => e.preventDefault());
      c.addEventListener("contextrestored", () => { ctx = c.getContext("2d"); draw(performance.now(), true); });
    }
    ctx = c.getContext("2d");
  }

  function resize() {
    ensureCanvas();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = c.width = Math.round(innerWidth * dpr);
    h = c.height = Math.round(innerHeight * dpr);
    const n = Math.round((innerWidth * innerHeight) / 4200);
    stars = Array.from({ length: n }, () => {
      const z = Math.random() ** 1.6;                         // most stars far away, a few near
      return { x: Math.random() * w, y: Math.random() * h, z,
               r: (0.55 + z * 1.15) * dpr,                       // never sub-pixel
               a: 0.45 + z * 0.5,
               p: Math.random() * 6.283, k: 0.2 + Math.random() * 0.5,
               hue: Math.random() < 0.12 ? 212 : Math.random() < 0.06 ? 32 : 0 };
    });
    draw(performance.now(), true);
  }

  function draw(t, force) {
    if (!ctx) return;
    const dt = force ? 0 : Math.min((t - last) / 1000, 0.1);
    last = t; lastDraw = t;
    ctx.clearRect(0, 0, w, h);
    const still = reduce.matches;
    for (const s of stars) {
      if (!still) { s.x -= (0.6 + s.z * 4) * dpr * dt; if (s.x < -2) s.x += w + 4; }
      const tw = still ? 1 : 0.82 + 0.18 * Math.sin(t / 1000 * s.k + s.p);   // gentle twinkle, never fades out
      const a = s.a * tw;
      ctx.fillStyle = s.hue ? `hsla(${s.hue},90%,86%,${a})` : `rgba(255,255,255,${a})`;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
      if (s.z > 0.8) {                                         // soft glow on the nearest stars
        ctx.fillStyle = s.hue ? `hsla(${s.hue},90%,80%,${a * 0.12})` : `rgba(200,220,255,${a * 0.12})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 4, 0, 6.283); ctx.fill();
      }
    }
    if (!still) {
      if (!shooting && Math.random() < dt / 45)
        shooting = { x: (0.35 + Math.random() * 0.65) * w, y: Math.random() * h * 0.45, life: 0 };
      if (shooting) {
        shooting.life += dt;
        const k = shooting.life / 1.2, len = 140 * dpr, x = shooting.x - k * 520 * dpr, y = shooting.y + k * 230 * dpr;
        const g = ctx.createLinearGradient(x, y, x + len, y - len * 0.44);
        g.addColorStop(0, `rgba(255,255,255,${0.45 * Math.sin(Math.PI * Math.min(k, 1))})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g; ctx.lineWidth = 1.3 * dpr;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y - len * 0.44); ctx.stroke();
        if (k >= 1) shooting = null;
      }
    }
  }

  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (document.hidden || reduce.matches || /^(living|off)$/.test(document.documentElement.dataset.wall || "")) return;   // hidden behind another wallpaper
    if (t - lastDraw >= 33) draw(t);                           // ~30 fps is plenty
  }

  function start() { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(loop); }

  // Watchdog: re-attach if anything removed the canvas, restart if the loop stalled.
  setInterval(() => {
    if (!document.getElementById("ga-stars") || !c.isConnected) { resize(); start(); return; }
    if (!document.hidden && !reduce.matches && performance.now() - lastDraw > 2000) start();
  }, 2000);

  addEventListener("resize", resize, { passive: true });
  addEventListener("pageshow", () => { resize(); start(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { draw(performance.now(), true); start(); } });
  reduce.addEventListener?.("change", () => { resize(); start(); });

  const boot = () => { resize(); start(); };
  document.body ? boot() : addEventListener("DOMContentLoaded", boot);
})();
