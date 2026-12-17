import { IconSettings } from "../icons/IconMenu";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, BASE } from "../api";
import { safeHref } from "../lib/safe";
import {
  ACCENT_PRESETS,
  getLocalVisualPrefs,
  saveLocalVisualPrefs,
  THEME_PRESETS,
  WALLPAPERS,
  type DensitySize,
  type LocalVisualPrefs,
} from "../core/themes";
import {
  getDeviceOverride,
  getDeviceTelemetry,
  setDeviceOverride,
  type DeviceOverride,
} from "../lib/adaptive";
import { getHz, getPerfMode, setPerf, type PerfMode } from "../lib/display";
import { useApp } from "../store";
import { Icon, initials } from "./bits";
import { dndSummaryText, isNotifyMutedNow, readNotifyState, saveNotifyState } from "../lib/notifyState";
import { setSlideshowIds } from "./LiveWallpaper";
import { ProgressButton, Slider } from "../motion";
import { uiConfirm, useDialogFocus } from "./ui";
import { inLauncher, launcher, levelOf, loadNativeRoutes, onLauncherEvent, type LauncherInfo, type PhoneQS } from "../lib/launcher";

/** Turn the app's native screens on or off (pages fall back to the web version when off) - a safety switch during the migration. */
function NativeToggle({ toast }: { toast: (m: string) => void }) {
  const [on, setOn] = useState<boolean | null>(null), [n, setN] = useState(0);
  useEffect(() => { launcher<LauncherInfo & { native?: boolean; nativeCount?: number }>("info").then(i => { setOn(i.native !== false); setN(i.nativeCount || 0); }).catch(() => undefined); }, []);
  if (on === null) return null;
  return (
    <div className="a17-qs-toggles" style={{ marginTop: 8 }}>
      <button type="button" className={`a17-qpill ${on ? "on" : ""}`} onClick={() => launcher<{ enabled: boolean }>("native-toggle", { on: !on })
        .then(d => { setOn(d.enabled); loadNativeRoutes(); toast(d.enabled ? "Native screens on" : "Native screens off - all pages use the web version"); }).catch((e: Error) => toast(e.message || "Could not toggle native screens"))}>
        <Icon name="smartphone" size={15} />
        <div><b>Native screens</b><small>{on ? `On · ${n} page${n === 1 ? "" : "s"}` : "Off (web pages)"}</small></div>
      </button>
    </div>
  );
}

/** In the NEXUS-GRID Android app: the phone's own quick settings, in the Control Centre's style (replaces the phone's pull-down panel). */
function PhoneQuickSettings({ toast }: { toast: (m: string) => void }) {
  const [s, setS] = useState<PhoneQS | null>(null);
  const [bright, setBright] = useState<number | null>(null), [vol, setVol] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => { if (!document.hidden) launcher<PhoneQS>("qs").then(d => { if (alive) setS(d); }).catch(() => undefined); };
    load();
    const t = window.setInterval(load, 3000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", vis);
    const offEv = onLauncherEvent("qs-changed", load);
    return () => { alive = false; window.clearInterval(t); document.removeEventListener("visibilitychange", vis); offEv(); };
  }, []);
  if (!s) return null;
  const panel = levelOf(s.controls, "qs_panel");
  const lv = (k: string) => (panel === "hide" ? "hide" : panel === "view" && levelOf(s.controls, k) !== "hide" ? "view" : levelOf(s.controls, k));
  const QS: Record<string, string> = { wifi: "qs_wifi", bt: "qs_bluetooth", torch: "qs_torch", rotate: "qs_rotate", dnd: "qs_dnd", location: "qs_location", saver: "qs_saver",
    airplane: "qs_airplane", hotspot: "qs_hotspot", cast: "qs_cast", lock: "qs_lock", settings: "phone_settings" };
  const al = (k: string) => lv(k) !== "hide";
  const ro = (k: string) => lv(k) === "view";
  const tap = (key: string) => ro(QS[key] || key) ? toast("View only on this device (set by IT).")
    : launcher<PhoneQS>("qs-do", { key }).then(d => d && setS(d)).catch(e => toast((e as Error).message));
  const set = (key: string, value: number) => launcher("qs-set", { key, value }).catch(e => toast((e as Error).message));
  type T = { key: string; icon: string; label: string; on?: boolean; sub: string };
  const tiles: (T | false)[] = [
    al("qs_wifi") && { key: "wifi", icon: "wifi", label: "Internet", on: s.wifi && !s.airplane, sub: s.airplane ? "Aeroplane mode" : s.wifi ? "Wi-Fi on" : "Wi-Fi off" },
    al("qs_bluetooth") && { key: "bt", icon: "bluetooth", label: "Bluetooth", on: s.bt, sub: s.bt ? "On" : "Off" },
    al("qs_torch") && s.hasTorch && { key: "torch", icon: "flashlight", label: "Torch", on: s.torch, sub: s.torch ? "On" : "Off" },
    al("qs_rotate") && { key: "rotate", icon: "rotate", label: "Auto-rotate", on: s.rotate, sub: s.canWrite ? (s.rotate ? "On" : "Locked") : "Tap to allow" },
    al("qs_dnd") && { key: "dnd", icon: "bell-off", label: "Do not disturb", on: s.dnd, sub: s.dndAccess ? (s.dnd ? "On" : "Off") : "Tap to allow" },
    al("qs_location") && { key: "location", icon: "pin", label: "Location", on: s.location, sub: s.location ? "On" : "Off" },
    al("qs_saver") && { key: "saver", icon: "battery", label: "Battery saver", on: s.saver, sub: `${s.battery}%${s.charging ? " · charging" : ""}` },
    al("qs_airplane") && { key: "airplane", icon: "plane", label: "Aeroplane mode", on: s.airplane, sub: s.airplane ? "On" : "Off" },
    al("qs_hotspot") && { key: "hotspot", icon: "hotspot", label: "Hotspot", sub: "Settings" },
    al("qs_cast") && { key: "cast", icon: "cast", label: "Cast screen", sub: "Nearby displays" },
    al("qs_lock") && s.canLock && { key: "lock", icon: "lock", label: "Lock screen", sub: "Now" },
    levelOf(s.controls, "phone_settings") !== "hide" && { key: "settings", icon: "smartphone", label: "Phone settings", sub: "Android" },
  ];
  const b = bright ?? s.brightness, v = vol ?? s.volume;
  return (
    <>
      <h3 style={{ marginTop: 0 }}>This phone{panel === "view" ? " · view only" : ""}</h3>
      <div className="a17-qs-toggles">
        {tiles.filter((t): t is T => !!t).map(t => (
          <button key={t.key} type="button" className={`a17-qpill ${t.on ? "on" : ""} ${ro(QS[t.key] || t.key) ? "ro" : ""}`} onClick={() => tap(t.key)}
            title={ro(QS[t.key] || t.key) ? "View only (set by IT)" : undefined}>
            <Icon name={t.icon} size={15} />
            <div><b>{t.label}</b><small>{t.sub}</small></div>
          </button>
        ))}
      </div>
      <div className="a17-sliders">
        {al("qs_brightness") && (
          <label className="a17-slider">
            <Icon name="sun" size={14} /><span>Screen</span>
            <Slider min={3} max={100} value={Math.round(b * 100)} disabled={ro("qs_brightness")}
              formatValue={val => `${val}%`}
              onChange={e => { const x = Number(e.target.value) / 100; setBright(x); set("brightness", x); }} />
            <em>{Math.round(b * 100)}%</em>
          </label>
        )}
        {al("qs_volume") && (
          <label className="a17-slider">
            <Icon name="volume" size={14} /><span>Media</span>
            <Slider min={0} max={100} value={Math.round(v * 100)} disabled={ro("qs_volume")}
              formatValue={val => `${val}%`}
              onChange={e => { const x = Number(e.target.value) / 100; setVol(x); set("volume", x); }} />
            <em>{Math.round(v * 100)}%</em>
          </label>
        )}
      </div>
      {al("qs_media") && !ro("qs_media") && (
        <div className="a17-media">
          <Icon name="music" size={15} /><span>{s.music ? "Playing" : "Media"}</span>
          <button type="button" className="ib sm" aria-label="Previous" onClick={() => launcher("media", { action: "prev" })}><Icon name="skip-back" size={15} /></button>
          <button type="button" className="ib sm on" aria-label="Play or pause" onClick={() => launcher("media", { action: "play" })}><Icon name={s.music ? "pause" : "play"} size={15} /></button>
          <button type="button" className="ib sm" aria-label="Next" onClick={() => launcher("media", { action: "next" })}><Icon name="skip-forward" size={15} /></button>
        </div>
      )}
      <div className="a17-qs-toggles" style={{ marginTop: 8 }}>
        {levelOf(s.controls, "apps_page") !== "hide" && <Link to="/android" className="a17-qpill"><Icon name="smartphone" size={15} /><div><b>Android apps</b><small>Open an app</small></div></Link>}
        <button type="button" className="a17-qpill" onClick={() => launcher("exit").catch(() => undefined)}><Icon name="logout" size={15} /><div><b>Exit launcher</b><small>Switch home app</small></div></button>
      </div>
      <NativeToggle toast={toast} />
      {s.kiosk && <div className="faint" style={{ fontSize: 11.5, marginBottom: 8 }}>This device is in kiosk mode; IT decides what is available.</div>}
    </>
  );
}

const DEVICE_MODES: { id: DeviceOverride; label: string; sub: string }[] = [
  { id: "auto", label: "Auto", sub: "Detect screen" },
  { id: "phone", label: "Phone", sub: "Compact touch" },
  { id: "foldable", label: "Foldable", sub: "Dual / square" },
  { id: "tablet", label: "Tablet", sub: "Touch slate" },
  { id: "laptop", label: "Laptop", sub: "720p–1080p" },
  { id: "desktop", label: "Desktop", sub: "1080p–1440p" },
  { id: "ultrawide", label: "4K / Wide", sub: "21:9 & UHD" },
  { id: "display", label: "Smart Display", sub: "Counter / Wall" },
  { id: "tv", label: "Smart TV", sub: "10-ft D-pad" },
  { id: "kiosk", label: "Kiosk", sub: "Public terminal" },
];

const PERF_MODES: { id: PerfMode; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "60", label: "60 Hz" },
  { id: "90", label: "90 Hz" },
  { id: "120", label: "120 Hz+" },
  { id: "lite", label: "Lite" },
];

interface MediaWallItem {
  id: string;
  name: string;
  file?: string;
  kind?: "image" | "video";
  poster?: string;
  url?: string;
}

const mediaFile = (w: MediaWallItem): string => w.file || w.url?.split("/").pop() || "";
const mediaSrc = (p?: string): string => (p ? (p.startsWith("/app/") || p.startsWith("http") ? p : `${BASE}/svc${p.startsWith("/") ? "" : "/"}${p}`) : "");

export default function ControlCentre({ onClose }: { onClose: () => void }) {
  const { me, prefs, savePrefs, theme, toast } = useApp();
  const [appearance, setAppearance] = useState("change");
  useEffect(() => { if (inLauncher()) launcher<LauncherInfo>("info").then(i => setAppearance(levelOf(i.controls, "cc_appearance"))).catch(() => undefined); }, []);
  const locked = !!me.layout?.theme?.lock;
  const setTheme = (t: Record<string, unknown>) => savePrefs({ theme: { ...(prefs.theme || {}), ...t } });

  const [vis, setVis] = useState<LocalVisualPrefs>(getLocalVisualPrefs);
  const [walls, setWalls] = useState<MediaWallItem[]>([]);
  const [notifyMuted, setNotifyMuted] = useState(() => isNotifyMutedNow());
  const [deviceMode, setDeviceMode] = useState<DeviceOverride>(() => getDeviceOverride());
  const [perfMode, setPerfMode] = useState<PerfMode>(() => getPerfMode());
  const [telemetry, setTelemetry] = useState(() => getDeviceTelemetry());
  const [hz, setHz] = useState(() => getHz());

  const sheetRef = useRef<HTMLDivElement>(null);
  const aliveRef = useRef(true);
  useDialogFocus(sheetRef, onClose);

  const loadWalls = () => {
    api
      .get<{ items?: MediaWallItem[] }>("/svc/media/wall/list")
      .then(d => { if (aliveRef.current) setWalls(d.items || []); })
      .catch(() => undefined);
  };

  useEffect(() => {
    aliveRef.current = true;
    loadWalls();
    const sync = () => {
      setDeviceMode(getDeviceOverride());
      setTelemetry(getDeviceTelemetry());
      setPerfMode(getPerfMode());
      setHz(getHz());
    };
    window.addEventListener("resize", sync);
    window.addEventListener("ga-device-change", sync);
    window.addEventListener("ga-hz-change", sync);
    return () => {
      aliveRef.current = false;
      window.removeEventListener("resize", sync);
      window.removeEventListener("ga-device-change", sync);
      window.removeEventListener("ga-hz-change", sync);
    };
  }, []);

  const updateVis = (patch: Partial<LocalVisualPrefs>) => {
    setVis(saveLocalVisualPrefs(patch));
  };

  const changeDevice = (mode: DeviceOverride) => {
    setDeviceOverride(mode);
    setDeviceMode(mode);
    setTelemetry(getDeviceTelemetry());
    const label = DEVICE_MODES.find(m => m.id === mode)?.label || mode;
    toast(mode === "auto" ? `Device mode: Auto (${getDeviceTelemetry().device})` : `Device mode: ${label}`);
  };

  const changePerf = (mode: PerfMode) => {
    setPerf(mode);
    setPerfMode(mode);
    setHz(getHz());
    toast(mode === "auto" ? `Refresh rate: Auto (${getHz()} Hz)` : mode === "lite" ? "Smoothness: Lite (battery saver)" : `Refresh target: ${mode} Hz`);
  };

  const toggleDnd = () => {
    const st = readNotifyState();
    const currentlyMuted = isNotifyMutedNow(st);
    st.dnd = currentlyMuted ? 0 : Date.now() + 3600e3;
    saveNotifyState(st);
    setNotifyMuted(isNotifyMutedNow(st));
    toast(isNotifyMutedNow(st) ? `Notifications muted ${dndSummaryText(st)}` : "Notifications active");
  };

  const uploadWallpaper = async (files: FileList, setPct: (p: number | null) => void): Promise<boolean> => {
    const file = files?.[0];
    if (!file) return false;
    if (file.size > 200 * 1048576) {
      toast("File too large (200 MB maximum)");
      return false;
    }
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${BASE}/svc/media/wall/upload?name=${encodeURIComponent(file.name)}`);
        xhr.withCredentials = true;
        xhr.setRequestHeader("X-GA-Media", "1");
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = ev => {
          if (ev.lengthComputable && ev.total > 0) setPct(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => resolve(xhr.status);
        xhr.onerror = () => reject(new Error("Upload failed"));
        xhr.send(file);
      });
      if (status === 401 && !location.pathname.startsWith("/signin")) {
        location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
        throw new Error("Not signed in");
      }
      if (status < 200 || status >= 300) throw new Error(`Upload failed (${status})`);
      const list = await api.get<{ items?: MediaWallItem[] }>("/svc/media/wall/list");
      const next = list.items || [];
      setWalls(next);
      const newest = next[next.length - 1];
      const nf = newest ? mediaFile(newest) : "";
      if (nf) setTheme({ wallpaper: `media:${nf}` });
      toast("Wallpaper uploaded");
      return true;
    } catch (err) {
      toast((err as Error).message);
      return false;
    }
  };

  const removeWallpaper = async (w: MediaWallItem) => {
    if (!(await uiConfirm({ title: "Remove wallpaper", text: "Remove this uploaded wallpaper?", danger: true, confirmLabel: "Remove" }))) return;
    try {
      const r = await fetch(`${BASE}/svc/media/wall/delete`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-GA-Media": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ id: w.id }),
      });
      if (r.status === 401 && !location.pathname.startsWith("/signin")) {
        location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
        throw new Error("Not signed in");
      }
      if (!r.ok) throw new Error("Delete failed");
      if (theme.wallpaper === `media:${mediaFile(w)}`) setTheme({ wallpaper: "off" });
      loadWalls();
      toast("Wallpaper removed");
    } catch {
      toast("Could not remove wallpaper");
    }
  };

  const startSlideshow = () => {
    const imgs = walls.filter(w => w.kind !== "video").map(mediaFile).filter(Boolean);
    if (!imgs.length) return;
    setSlideshowIds(imgs);
    setTheme({ wallpaper: "slideshow" });
    toast(`Slideshow active (${imgs.length} images)`);
  };

  const resetDefaults = async () => {
    if (!(await uiConfirm({ title: "Reset appearance", text: "Reset Studio appearance and visual preferences to defaults?", danger: true, confirmLabel: "Reset" }))) return;
    updateVis({ presetId: "porcelain", bright: 1, dim: 0, glass: 0.78, tilt: true, blur: true, size: "studio" });
    setTheme({ accent: undefined, accent2: undefined, wallpaper: "off", effects: "full" });
    savePrefs({ compact: false });
    setDeviceOverride("auto");
    setPerf("auto");
    toast("Appearance & display settings reset to defaults");
  };

  const activeWall = theme.wallpaper || "off";
  const brightPct = Math.round(((vis.bright - 0.35) / 0.65) * 100);
  const dimPct = Math.round((vis.dim / 0.8) * 100);
  const glassPct = Math.round(((vis.glass - 0.25) / 0.7) * 100);
  const lightThemes = THEME_PRESETS.filter(t => t.mode === "light");
  const darkThemes = THEME_PRESETS.filter(t => t.mode === "dark");

  return (
    <div className="scrim clear" onClick={onClose}>
      <div ref={sheetRef} tabIndex={-1} className="sheet glass anim-pop st-cc a17-sheet" role="dialog" aria-modal="true" aria-label="Appearance & Android 17 Quick Settings" onClick={e => e.stopPropagation()}>
        <div className="row-flex" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <div className="row-flex">
            <span className="avatar" style={{ width: 42, height: 42 }}>{initials(me.user.name)}</span>
            <div>
              <b>{me.user.name}</b>
              <div className="muted" style={{ fontSize: 12 }}>{me.user.email || me.user.username} · {me.user.role_label}</div>
              <div className="faint" style={{ fontSize: 11.5 }}>{[me.user.division_label, me.user.department_name, me.user.title].filter(Boolean).join(" · ")}</div>
            </div>
          </div>
          <button type="button" className="ib sm" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>

        {inLauncher() && <PhoneQuickSettings toast={toast} />}
        {inLauncher() && appearance !== "change" && <div className="faint" style={{ fontSize: 12, margin: "4px 0 10px" }}>{appearance === "hide" ? "Dashboard appearance is managed by IT on this device." : "Dashboard appearance is view-only on this device."}</div>}
        {(!inLauncher() || appearance !== "hide") && <div className={inLauncher() && appearance === "view" ? "cc-locked" : undefined}>

        {/* Android 17 Quick Toggle Pills */}
        {inLauncher() && <h3>Dashboard</h3>}
        <div className="a17-qs-toggles">
          <button
            type="button"
            className={`a17-qpill ${notifyMuted ? "on" : ""}`}
            onClick={toggleDnd}
            title="Pause pop-ups & notification sound (Shift+M)"
          >
            <Icon name={notifyMuted ? "bell-off" : "bell"} size={15} />
            <div><b>{notifyMuted ? "Muted (DND)" : "Alerts Live"}</b><small>{notifyMuted ? "Tap to unmute" : "Tap for 1h mute"}</small></div>
          </button>
          <button
            type="button"
            className={`a17-qpill ${vis.tilt ? "on" : ""}`}
            onClick={() => updateVis({ tilt: !vis.tilt })}
          >
            <Icon name="layers" size={15} />
            <div><b>3D Motion Tilt</b><small>{vis.tilt ? "Enabled" : "Flat cards"}</small></div>
          </button>
          <button
            type="button"
            className={`a17-qpill ${vis.blur ? "on" : ""}`}
            onClick={() => updateVis({ blur: !vis.blur })}
          >
            <Icon name="sparkles" size={15} />
            <div><b>M3 Glass Blur</b><small>{vis.blur ? "Frosted" : "Opaque"}</small></div>
          </button>
          
        </div>

        {/* Android 17 Quick Sliders */}
        <h3>Display &amp; Surface Levels</h3>
        <div className="a17-sliders">
          <label className="a17-slider">
            <Icon name="sun" size={14} />
            <span>Brightness</span>
            <Slider
              min={35}
              max={100}
              value={Math.round(vis.bright * 100)}
              formatValue={v => `${Math.round(((v / 100 - 0.35) / 0.65) * 100)}%`}
              onChange={e => updateVis({ bright: Number(e.target.value) / 100 })}
            />
            <em>{brightPct}%</em>
          </label>
          <label className="a17-slider">
            <Icon name="moon" size={14} />
            <span>Backdrop dim</span>
            <Slider
              min={0}
              max={80}
              value={Math.round(vis.dim * 100)}
              formatValue={v => `${Math.round((v / 80) * 100)}%`}
              onChange={e => updateVis({ dim: Number(e.target.value) / 100 })}
            />
            <em>{dimPct}%</em>
          </label>
          <label className="a17-slider">
            <Icon name="eye" size={14} />
            <span>Panel opacity</span>
            <Slider
              min={25}
              max={95}
              value={Math.round(vis.glass * 100)}
              formatValue={v => `${Math.round(((v / 100 - 0.25) / 0.7) * 100)}%`}
              onChange={e => updateVis({ glass: Number(e.target.value) / 100 })}
            />
            <em>{glassPct}%</em>
          </label>
        </div>

        {/* Curated Android 17 Office Themes */}
        <h3>Office Themes · Light</h3>
        <div className="a17-theme-grid">
          {lightThemes.map(t => (
            <button
              key={t.id}
              type="button"
              className={`a17-tcard ${vis.presetId === t.id ? "on" : ""}`}
              onClick={() => updateVis({ presetId: t.id })}
            >
              <span className="a17-tpreview" style={{ background: t.bg, borderColor: t.line }}>
                <i style={{ background: t.card }} />
                <u style={{ background: t.accent }} />
              </span>
              <b>{t.name}</b>
              <small>{t.subtitle}</small>
            </button>
          ))}
        </div>

        <h3>Office Themes · Dark</h3>
        <div className="a17-theme-grid">
          {darkThemes.map(t => (
            <button
              key={t.id}
              type="button"
              className={`a17-tcard ${vis.presetId === t.id ? "on" : ""}`}
              onClick={() => updateVis({ presetId: t.id })}
            >
              <span className="a17-tpreview" style={{ background: t.bg, borderColor: t.line }}>
                <i style={{ background: t.card }} />
                <u style={{ background: t.accent }} />
              </span>
              <b>{t.name}</b>
              <small>{t.subtitle}</small>
            </button>
          ))}
        </div>

        {/* Accent Swatches + Custom Color Picker */}
        <h3>Accent Colour</h3>
        {locked && <div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>Your department's accent is locked by IT policy.</div>}
        <div className="swatches">
          <button
            type="button"
            disabled={locked}
            className={"swatch" + (!prefs.theme?.accent ? " on" : "")}
            title="Theme default accent"
            style={{ ["--a" as string]: me.layout?.theme?.accent || "#2563eb", ["--b" as string]: me.layout?.theme?.accent2 || "#4f46e5" }}
            onClick={() => setTheme({ accent: undefined, accent2: undefined })}
          />
          {ACCENT_PRESETS.map(ap => (
            <button
              type="button"
              disabled={locked}
              key={ap.id}
              title={ap.name}
              className={"swatch" + (prefs.theme?.accent === ap.accent ? " on" : "")}
              style={{ ["--a" as string]: ap.accent, ["--b" as string]: ap.accent2 }}
              onClick={() => setTheme({ accent: ap.accent, accent2: ap.accent2 })}
            />
          ))}
          {!locked && (
            <label className="a17-cpick" title="Custom accent colour">
              <input
                type="color"
                value={prefs.theme?.accent || "#2563eb"}
                onChange={e => setTheme({ accent: e.target.value, accent2: e.target.value })}
              />
              <Icon name="pencil" size={12} />
            </label>
          )}
        </div>

        <IconSettings />

        {/* Live & Uploaded Wallpapers */}
        <h3>Live Wallpaper</h3>
        <div className="st-wall-grid">
          {WALLPAPERS.map(w => (
            <button
              key={w.id}
              type="button"
              className={"st-wall-opt" + (activeWall === w.id ? " on" : "")}
              onClick={() => setTheme({ wallpaper: w.id })}
              title={w.subtitle}
            >
              <b>{w.name}</b>
              <small>{w.subtitle}</small>
            </button>
          ))}
        </div>

        <div className="row-flex" style={{ justifyContent: "space-between", marginTop: 12, marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Uploaded Wallpapers &amp; Video</h3>
          <div className="row-flex" style={{ gap: 6 }}>
            {walls.filter(w => w.kind !== "video").length > 1 && (
              <button type="button" className={`btn xs ${activeWall === "slideshow" ? "primary" : ""}`} onClick={startSlideshow}>
                Slideshow
              </button>
            )}
            <ProgressButton
              className="btn xs primary"
              accept="image/*,video/*"
              onFiles={uploadWallpaper}
              doneLabel="Uploaded"
            >
              + Upload
            </ProgressButton>
          </div>
        </div>
        {walls.length > 0 && (
          <div className="a17-walls-thumbs">
            {walls.map(w => {
              const f = mediaFile(w);
              const thumb = safeHref(mediaSrc(w.poster || w.url) || `${BASE}/svc/media/wall/f/${encodeURIComponent(f)}`);
              return (
              <div key={w.id} className={`a17-wthumb ${activeWall === `media:${f}` ? "on" : ""}`}>
                <button
                  type="button"
                  onClick={() => f && setTheme({ wallpaper: `media:${f}` })}
                  style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}
                  title={w.name}
                  aria-label={`Set wallpaper ${w.name}`}
                >
                  {w.kind === "video" && <Icon name="play" size={14} />}
                </button>
                <button type="button" className="a17-wrm" onClick={() => removeWallpaper(w)} title="Remove" aria-label={`Remove wallpaper ${w.name}`}><Icon name="x" size={10} /></button>
              </div>
              );
            })}
          </div>
        )}

        {/* Motion, Typography Scale & Hardware Form Factor */}
        <h3>Device &amp; Display Type</h3>
        <div className="a17-telemetry">
          Active: <b>{telemetry.device}</b> · {telemetry.width}×{telemetry.height} ({telemetry.res.toUpperCase()}) · {telemetry.orient} · {telemetry.dpr}× {telemetry.dpi.toUpperCase()} · {telemetry.input} · {hz} Hz
        </div>
        <div className="a17-dev-grid" role="radiogroup" aria-label="Device or display type">
          {DEVICE_MODES.map(m => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={deviceMode === m.id}
              className={`a17-dev-opt ${deviceMode === m.id ? "on" : ""}`}
              onClick={() => changeDevice(m.id)}
            >
              <b>{m.label}</b>
              <small>{m.sub}</small>
            </button>
          ))}
        </div>

        <h3>Refresh Rate &amp; Smoothness</h3>
        <div className="seg" style={{ marginBottom: 8 }}>
          {PERF_MODES.map(p => (
            <button key={p.id} type="button" className={perfMode === p.id ? "on" : ""} onClick={() => changePerf(p.id)}>
              {p.label}
            </button>
          ))}
        </div>

        <h3>Effects &amp; Scale</h3>
        <div className="seg" style={{ marginBottom: 8 }}>
          {(["full", "balanced", "light"] as const).map(e => (
            <button key={e} type="button" className={(theme.effects || "full") === e ? "on" : ""} onClick={() => setTheme({ effects: e })}>
              {e[0].toUpperCase() + e.slice(1)}
            </button>
          ))}
        </div>
        <div className="seg" style={{ marginBottom: 10 }}>
          {(["compact", "studio", "comfortable", "large", "huge"] as DensitySize[]).map(sz => (
            <button key={sz} type="button" className={vis.size === sz ? "on" : ""} onClick={() => updateVis({ size: sz })}>
              {sz[0].toUpperCase() + sz.slice(1)}
            </button>
          ))}
        </div>
        <div style={{ display: "grid", gap: 6 }}>
          <label className="chk"><input type="checkbox" checked={!!prefs.compact} onChange={e => { const on = e.target.checked; savePrefs({ compact: on }); document.documentElement.classList.toggle("ga-compact", on); try { localStorage.setItem("ga-compact", on ? "1" : ""); } catch { /* private */ } }} /> Compact card spacing</label>
        </div>

        <div className="faint" style={{ fontSize: 11.5, marginTop: 12 }}>
          Shortcuts: <kbd>Ctrl K</kbd> search · <kbd>Ctrl Space</kbd> launcher · <kbd>[</kbd> sidebar · <kbd>]</kbd> overview · <kbd>Shift M</kbd> mute alerts
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          {me.user.manager && <Link className="btn sm" to="/manage/layouts" onClick={onClose}>Department designs</Link>}
          <button type="button" className="btn sm" onClick={resetDefaults}>Reset defaults</button>
        </div>
        </div>}
      </div>
    </div>
  );
}
