import { useEffect, useRef, useState } from "react";
import { api, BASE } from "../api";
import { safeHref } from "../lib/safe";
import {
  applyThemeTokens,
  getLocalVisualPrefs,
  presetById,
  type LocalVisualPrefs,
} from "../core/themes";
import { useApp } from "../store";

type WallKind = "off" | "living" | "aurora" | "waves" | "network" | "stars" | "slideshow" | string;

function getSlideshowIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem("ga-wall-slides") || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function setSlideshowIds(files: string[]) {
  try {
    localStorage.setItem("ga-wall-slides", JSON.stringify(files));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event("ga-wall-slides"));
}

export default function LiveWallpaper() {
  const { theme } = useApp();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [vis, setVis] = useState<LocalVisualPrefs>(() => getLocalVisualPrefs());
  const [slideIdx, setSlideIdx] = useState(0);
  const [slides, setSlides] = useState<string[]>(getSlideshowIds);

  useEffect(() => {
    const v = getLocalVisualPrefs();
    setVis(v);
    applyThemeTokens(v, { accent: theme.accent, accent2: theme.accent2 });
    const onApp = () => setVis(getLocalVisualPrefs());
    window.addEventListener("ga-appearance", onApp);
    const onSlides = () => setSlides(getSlideshowIds());
    window.addEventListener("ga-wall-slides", onSlides);
    return () => {
      window.removeEventListener("ga-appearance", onApp);
      window.removeEventListener("ga-wall-slides", onSlides);
    };
  }, [theme.accent, theme.accent2]);

  const raw = theme.wallpaper || "off";
  const wall: WallKind = raw === "media:undefined" ? "off" : raw;
  const calm =
    theme.effects === "light" ||
    (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const isDark = presetById(vis.presetId).mode === "dark";

  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("st-has-wall", wall !== "off");
    html.dataset.wall = wall;
    return () => {
      html.classList.remove("st-has-wall");
      delete html.dataset.wall;
    };
  }, [wall]);

  // Slideshow rotation (if user chose multiple uploaded images)
  useEffect(() => {
    if (wall !== "slideshow") return;
    if (!slides.length) {
      api
        .get<{ items?: { file?: string; url?: string; kind?: string }[] }>("/svc/media/wall/list")
        .then(d => {
          const all = d.items || [];
          const fileOf = (i: { file?: string; url?: string }) => i.file || i.url?.split("/").pop() || "";
          const imgs = all.filter(i => i.kind !== "video").map(fileOf).filter(Boolean);
          const pick = imgs.length ? imgs : all.map(fileOf).filter(Boolean);
          if (pick.length) {
            setSlides(pick);
            setSlideshowIds(pick);
          }
        })
        .catch(() => undefined);
      return;
    }
    const id = setInterval(() => {
      if (!document.hidden) setSlideIdx(i => (i + 1) % slides.length);
    }, 18000);
    return () => clearInterval(id);
  }, [wall, slides.length]);

  const customUrl =
    wall === "slideshow" && slides.length > 0
      ? `${BASE}/svc/media/wall/f/${encodeURIComponent(slides[slideIdx % slides.length])}`
      : wall.startsWith("media:")
      ? `${BASE}/svc/media/wall/f/${encodeURIComponent(wall.slice(6))}`
      : wall.startsWith("url:")
      ? safeHref(wall.slice(4))
      : "";

  const isVideo = /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(customUrl);

  // Effects level (Full / Balanced / Light) drives the CSS motion & blur rules; the wallpaper is also handed to the Android app's native screens.
  const effects = theme.effects || "full";
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.effects = effects;
    if (customUrl && !isVideo) html.dataset.wallUrl = customUrl; else delete html.dataset.wallUrl;
    window.dispatchEvent(new CustomEvent("ga-wall-change"));
  }, [effects, customUrl, isVideo]);

  // Canvas-powered procedural backgrounds ("network", "stars", "waves")
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || (wall !== "network" && wall !== "stars" && wall !== "waves")) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let width = 0;
    let height = 0;
    let mouseX = -9999;
    let mouseY = -9999;

    const dev = document.documentElement.dataset.device;
    const isLargePanel = dev === "display" || dev === "tv" || dev === "kiosk" || document.documentElement.dataset.res === "4k";
    // a soft background does not need full pixel density; in the Android app and on big panels draw at 1x (much less GPU work per frame)
    const inApp = document.documentElement.classList.contains("in-app");
    const dpr = isLargePanel || inApp ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    // while the page scrolls, hold the wallpaper still: the glass panels on top then don't have to re-blur a moving background every frame
    let scrolling = 0;
    const onScroll = () => { scrolling = performance.now(); };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      cv.width = width * dpr;
      cv.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const style = getComputedStyle(document.documentElement);
    const accentRgb = style.getPropertyValue("--st-accent").trim() || style.getPropertyValue("--accent").trim() || "#2563eb";
    const accent2Rgb = style.getPropertyValue("--st-accent2").trim() || style.getPropertyValue("--accent2").trim() || "#4f46e5";

    const nodes = Array.from({ length: wall === "stars" ? 95 : 44 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * (wall === "stars" ? 0.14 : 0.32),
      vy: (Math.random() - 0.5) * (wall === "stars" ? 0.14 : 0.32),
      r: wall === "stars" ? 0.8 + Math.random() * 1.9 : 2 + Math.random() * 2.2,
      a: 0.28 + Math.random() * 0.52,
    }));

    const onMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    };
    const onResize = () => resize();
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("resize", onResize);

    let tick = 0;
    const draw = () => {
      if (performance.now() - scrolling < 220) { if (!calm) raf = requestAnimationFrame(draw); return; }
      tick += 0.012;
      ctx.clearRect(0, 0, width, height);

      if (wall === "waves") {
        // Android 17 Material You layered topographic sine ribbons
        const ribbons = 4;
        for (let r = 0; r < ribbons; r++) {
          const baseY = height * (0.36 + r * 0.15);
          const amp = 26 + r * 9;
          ctx.beginPath();
          ctx.moveTo(0, height);
          for (let x = 0; x <= width + 32; x += 32) {
            const wave =
              Math.sin(x * 0.0032 + tick * (0.7 + r * 0.18) + r * 1.3) * amp +
              Math.cos(x * 0.0017 - tick * 0.45 + r) * (amp * 0.45);
            ctx.lineTo(x, baseY + wave);
          }
          ctx.lineTo(width, height);
          ctx.closePath();
          ctx.globalAlpha = isDark ? 0.22 + r * 0.05 : 0.16 + r * 0.04;
          ctx.fillStyle = r % 2 === 0 ? accentRgb : accent2Rgb;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      } else if (wall === "stars") {
        for (const n of nodes) {
          if (!calm) {
            n.x += n.vx;
            n.y += n.vy;
            if (n.x < 0) n.x = width;
            if (n.x > width) n.x = 0;
            if (n.y < 0) n.y = height;
            if (n.y > height) n.y = 0;
          }
          ctx.globalAlpha = isDark ? Math.min(1, n.a + 0.35) : Math.min(1, n.a * 0.75);
          ctx.fillStyle = isDark ? "#f8fafc" : accentRgb;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      } else {
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (!calm) {
            n.x += n.vx;
            n.y += n.vy;
            if (n.x < 0 || n.x > width) n.vx *= -1;
            if (n.y < 0 || n.y > height) n.vy *= -1;
            const dx = mouseX - n.x;
            const dy = mouseY - n.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 0 && dist < 170) {
              n.x -= (dx / dist) * 0.22;
              n.y -= (dy / dist) * 0.22;
            }
          }
          for (let j = i + 1; j < nodes.length; j++) {
            const m = nodes[j];
            const d = Math.hypot(n.x - m.x, n.y - m.y);
            if (d < 155) {
              ctx.globalAlpha = (1 - d / 155) * (isDark ? 0.45 : 0.34);
              ctx.strokeStyle = accentRgb;
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              ctx.moveTo(n.x, n.y);
              ctx.lineTo(m.x, m.y);
              ctx.stroke();
            }
          }
          ctx.globalAlpha = isDark ? 0.78 : 0.62;
          ctx.fillStyle = accentRgb;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      if (!calm) raf = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("resize", onResize);
    };
  }, [wall, calm, isDark, vis.presetId]);

  const hr = new Date().getHours();
  const timeTone = hr >= 6 && hr < 12 ? "morning" : hr >= 12 && hr < 18 ? "day" : "evening";

  return (
    <div className={`st-wall w-${customUrl ? "custom" : wall} t-${timeTone} ${calm ? "calm" : ""}`} aria-hidden="true">
      {customUrl ? (
        isVideo ? (
          <video
            key={customUrl}
            className="st-wall-media"
            src={customUrl}
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            onCanPlay={e => { e.currentTarget.play().catch(() => undefined); }}
          />
        ) : (
          <img className="st-wall-media" src={customUrl} alt="" />
        )
      ) : (
        <>
          {(wall === "living" || wall === "aurora") && (
            <>
              <div className="st-orb o1" />
              <div className="st-orb o2" />
              <div className="st-orb o3" />
            </>
          )}
          {(wall === "network" || wall === "stars" || wall === "waves") && <canvas ref={canvasRef} className="st-wall-canvas" />}
        </>
      )}
      <div className="st-wall-dim" />
    </div>
  );
}
