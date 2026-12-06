// Universal Multi-Device, Display, Resolution, Aspect, Input, DPI/PPI, Foldable, TV & Kiosk Adaptive Engine
// Also exposes a unified platform bridge for Capacitor (Android) and Tauri (Windows/Linux) native wrappers.

export type DeviceClass =
  | "phone"
  | "foldable"
  | "tablet"
  | "laptop"
  | "desktop"
  | "ultrawide"
  | "display"
  | "tv"
  | "kiosk";

export type DeviceOverride = "auto" | DeviceClass;
export type ResolutionTier = "720p" | "1080p" | "1440p" | "4k";
export type InputMode = "touch" | "mouse" | "hybrid" | "remote";
export type DpiTier = "standard" | "hidpi" | "uhdpi";

export interface DeviceTelemetry {
  override: DeviceOverride;
  device: DeviceClass;
  width: number;
  height: number;
  dpr: number;
  dpi: DpiTier;
  res: ResolutionTier;
  orient: "landscape" | "portrait";
  aspect: "portrait" | "square" | "landscape" | "ultrawide";
  input: InputMode;
  platform: "capacitor" | "tauri" | "web";
  browser: "chromium" | "firefox" | "safari" | "other";
  kiosk: boolean;
}

const OVERRIDE_KEY = "ga-device-override";
const VALID_OVERRIDES = new Set<DeviceOverride>([
  "auto",
  "phone",
  "foldable",
  "tablet",
  "laptop",
  "desktop",
  "ultrawide",
  "display",
  "tv",
  "kiosk",
]);

let installed = false;
let lastTelemetry: DeviceTelemetry = {
  override: "auto",
  device: "desktop",
  width: 1280,
  height: 720,
  dpr: 1,
  dpi: "standard",
  res: "720p",
  orient: "landscape",
  aspect: "landscape",
  input: "mouse",
  platform: "web",
  browser: "other",
  kiosk: false,
};

export function platformKind(): "capacitor" | "tauri" | "web" {
  const w = window as unknown as Record<string, unknown>;
  if (w.Capacitor) return "capacitor";
  if (w.__TAURI__ || w.__TAURI_INTERNALS__) return "tauri";
  return "web";
}

function detectBrowser(): "chromium" | "firefox" | "safari" | "other" {
  const ua = navigator.userAgent;
  if (/Firefox\//i.test(ua)) return "firefox";
  if (/Chrome|Chromium|Edg|CriOS/i.test(ua)) return "chromium";
  if (/Safari/i.test(ua)) return "safari";
  return "other";
}

export function getDeviceOverride(): DeviceOverride {
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY) as DeviceOverride | null;
    if (raw && VALID_OVERRIDES.has(raw)) return raw;
    if (localStorage.getItem("ga-kiosk") === "1") return "kiosk";
    if (localStorage.getItem("ga-tv") === "1") return "tv";
  } catch { /* private */ }
  return "auto";
}

export function setDeviceOverride(mode: DeviceOverride): void {
  try {
    if (mode === "auto") {
      localStorage.removeItem(OVERRIDE_KEY);
      localStorage.removeItem("ga-tv");
      localStorage.removeItem("ga-kiosk");
    } else {
      localStorage.setItem(OVERRIDE_KEY, mode);
      if (mode === "tv") localStorage.setItem("ga-tv", "1");
      else localStorage.removeItem("ga-tv");
      if (mode === "kiosk") localStorage.setItem("ga-kiosk", "1");
      else localStorage.removeItem("ga-kiosk");
    }
  } catch { /* private */ }
  window.dispatchEvent(new Event("resize"));
  window.dispatchEvent(new CustomEvent("ga-device-change", { detail: mode }));
}

export function getDeviceTelemetry(): DeviceTelemetry {
  return lastTelemetry;
}

export function installAdaptive(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const html = document.documentElement;
  let idleTimer = 0;

  const detect = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const aspect = w / Math.max(1, h);

    // Query overrides (?tv=1, ?tv=0, ?kiosk=1, ?kiosk=0, ?device=...)
    try {
      const sp = new URLSearchParams(location.search);
      if (sp.get("tv") === "1") localStorage.setItem("ga-tv", "1");
      else if (sp.get("tv") === "0") localStorage.removeItem("ga-tv");
      if (sp.get("kiosk") === "1") localStorage.setItem("ga-kiosk", "1");
      else if (sp.get("kiosk") === "0") localStorage.removeItem("ga-kiosk");
      const qdev = sp.get("device") as DeviceOverride | null;
      if (qdev && VALID_OVERRIDES.has(qdev)) {
        if (qdev === "auto") localStorage.removeItem(OVERRIDE_KEY);
        else localStorage.setItem(OVERRIDE_KEY, qdev);
      }
    } catch { /* private */ }

    const override = getDeviceOverride();
    let tvForced = override === "tv";
    let kioskForced = override === "kiosk";
    try {
      if (localStorage.getItem("ga-tv") === "1") tvForced = true;
      if (localStorage.getItem("ga-kiosk") === "1") kioskForced = true;
    } catch { /* private */ }

    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const fine = window.matchMedia("(pointer: fine)").matches;
    const anyCoarse = window.matchMedia("(any-pointer: coarse)").matches;
    const hoverNone = window.matchMedia("(hover: none)").matches;
    const foldableMedia =
      window.matchMedia("(horizontal-viewport-segments: 2)").matches ||
      window.matchMedia("(vertical-viewport-segments: 2)").matches;

    const isTv = tvForced || (override === "auto" && w >= 1100 && hoverNone && !anyCoarse);

    let device: DeviceClass = "desktop";
    if (override !== "auto") {
      device = override;
    } else if (isTv) {
      device = "tv";
    } else if (foldableMedia || ((coarse || anyCoarse) && w >= 540 && w <= 920 && aspect >= 0.85 && aspect <= 1.25)) {
      device = "foldable";
    } else if (w < 640) {
      device = "phone";
    } else if (w < 1024) {
      device = "tablet";
    } else if (w >= 1150 && coarse && !window.matchMedia("(any-pointer: fine)").matches) {
      // Large interactive touch screens (e.g. 55"-86" Hikvision interactive flat panels). Touch must be the only pointer:
      // a touchscreen laptop also has a trackpad and stays a laptop / desktop.
      device = "display";
    } else if (w < 1560) {
      device = "laptop";
    } else if (aspect >= 2.08 || w >= 2300) {
      device = "ultrawide";
    }

    const longEdge = Math.max(w, h);
    const shortEdge = Math.min(w, h);
    const physLong = longEdge * dpr;
    let res: ResolutionTier = "1080p";
    if (longEdge >= 2800 || shortEdge >= 1800 || physLong >= 3400) res = "4k";
    else if (longEdge >= 2200 || shortEdge >= 1300) res = "1440p";
    else if (longEdge <= 1366 && shortEdge <= 768) res = "720p";

    const orient: "landscape" | "portrait" = w >= h ? "landscape" : "portrait";
    const aspectTier: DeviceTelemetry["aspect"] =
      aspect < 0.85 ? "portrait" : aspect <= 1.25 ? "square" : aspect >= 2.05 ? "ultrawide" : "landscape";

    let input: InputMode = "mouse";
    if (device === "tv" || (hoverNone && !coarse && !anyCoarse)) input = "remote";
    else if ((coarse && fine) || (anyCoarse && fine)) input = "hybrid";
    else if (coarse || device === "phone" || device === "tablet" || device === "display") input = "touch";

    const dpi: DpiTier = dpr >= 2.5 ? "uhdpi" : dpr >= 1.5 ? "hidpi" : "standard";
    const platform = platformKind();
    const browser = detectBrowser();

    html.dataset.device = device;
    html.dataset.deviceOverride = override;
    html.dataset.res = res;
    html.dataset.orient = orient;
    html.dataset.aspect = aspectTier;
    html.dataset.input = input;
    html.dataset.dpi = dpi;
    html.dataset.platform = platform;
    html.dataset.browser = browser;
    html.dataset.kiosk = kioskForced || device === "kiosk" ? "1" : "0";

    lastTelemetry = {
      override,
      device,
      width: w,
      height: h,
      dpr: Math.round(dpr * 100) / 100,
      dpi,
      res,
      orient,
      aspect: aspectTier,
      input,
      platform,
      browser,
      kiosk: html.dataset.kiosk === "1",
    };
  };

  const bumpIdle = (): void => {
    html.classList.remove("ga-idle");
    clearTimeout(idleTimer);
    if (html.dataset.kiosk === "1" || html.dataset.device === "tv") {
      idleTimer = window.setTimeout(() => html.classList.add("ga-idle"), 4500);
    }
  };

  detect();
  window.addEventListener("resize", detect, { passive: true });
  window.addEventListener("orientationchange", detect, { passive: true });
  document.addEventListener("pointermove", bumpIdle, { passive: true });
  document.addEventListener("keydown", bumpIdle, { passive: true });

  // Request screen wake lock in kiosk/TV/display mode when visible
  const tryWake = (): void => {
    if ((html.dataset.kiosk === "1" || html.dataset.device === "tv" || html.dataset.device === "display") && !document.hidden) {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<unknown> } };
      nav.wakeLock?.request("screen").catch(() => undefined);
    }
  };
  document.addEventListener("visibilitychange", tryWake);
  tryWake();
}
