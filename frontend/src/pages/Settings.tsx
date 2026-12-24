// Unified Settings hub (/settings) — consolidates Appearance, Sound, Notifications, Quiet mode,
// Accessibility, Privacy, Home layout, and (permission-gated) Admin links.
// Reuses existing storage keys and controls so no saved preference is ever lost.
import { useEffect, useMemo, useState } from "react";
import AccountPanel from "../components/AccountPanel";
import { Link, useSearchParams } from "react-router-dom";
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
  getSoundPrefs,
  playSound,
  saveSoundPrefs,
  SOUND_CATALOG,
  type SoundPrefs,
} from "../core/sound";
import { IconSettings } from "../icons/IconMenu";
import {
  getDeviceOverride,
  getDeviceTelemetry,
  setDeviceOverride,
  type DeviceOverride,
} from "../lib/adaptive";
import { getHz, getPerfMode, setPerf, type PerfMode } from "../lib/display";
import { hapticsOn, setHaptics } from "../lib/haptics";
import {
  dndSummaryText,
  isNotifyMutedNow,
  readNotifyState,
  saveNotifyState,
  showDesktopNotification,
  type NotifyState,
} from "../lib/notifyState";
import { Icon } from "../components/bits";
import { PageHeader, uiConfirm } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { Slider } from "../motion";
import { useApp } from "../store";
import "./settings.css";

type TabId = "account" | "appearance" | "sound" | "notifications" | "quiet" | "accessibility" | "privacy" | "home" | "admin";

interface TabDef {
  id: TabId;
  label: string;
  icon: string;
}

const USER_TABS: TabDef[] = [
  { id: "account", label: "Account", icon: "key" },
  { id: "appearance", label: "Appearance", icon: "sliders" },
  { id: "sound", label: "Sound", icon: "volume" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "quiet", label: "Quiet mode", icon: "bell-off" },
  { id: "accessibility", label: "Accessibility", icon: "eye" },
  { id: "privacy", label: "Privacy", icon: "shield" },
  { id: "home", label: "Home", icon: "home" },
];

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

const OV_PANELS: { key: string; label: string }[] = [
  { key: "status", label: "System status" },
  { key: "tasks", label: "My tasks" },
  { key: "alerts", label: "Active alerts" },
  { key: "pulse", label: "Estate pulse" },
  { key: "backups", label: "Backups" },
  { key: "switches", label: "Switches" },
  { key: "clock", label: "World clocks" },
  { key: "weather", label: "Weather" },
  { key: "recent", label: "Recent places" },
  { key: "notes", label: "Quick notes" },
];

interface SearchItem {
  title: string;
  desc: string;
  tab: TabId;
  keywords?: string;
  adminOnly?: boolean;
}

const SEARCH_INDEX: SearchItem[] = [
  { tab: "appearance", title: "Theme (Light / Dark)", desc: "Switch between Light and Dark studio themes", keywords: "mode night day color" },
  { tab: "appearance", title: "Accent colour", desc: "Choose a preset or custom accent colour", keywords: "palette highlight" },
  { tab: "appearance", title: "Icons & logos", desc: "Icon pack, brand logos and tile colours", keywords: "3d line brand" },
  { tab: "appearance", title: "Wallpaper", desc: "Studio matte, living sky, aurora, waves, mesh or stars", keywords: "background image" },
  { tab: "appearance", title: "Display brightness, dim & panel opacity", desc: "Tune legibility over wallpapers", keywords: "contrast glass transparency" },
  { tab: "appearance", title: "Reset appearance defaults", desc: "Restore default theme, wallpaper and spacing", keywords: "restore" },
  { tab: "sound", title: "Master sound On / Off", desc: "Turn all synthesized interface sounds on or off", keywords: "audio mute volume" },
  { tab: "sound", title: "Master volume", desc: "Adjust interface sound loudness (0–100%)", keywords: "loudness level audio" },
  { tab: "sound", title: "Sound test buttons", desc: "Preview notify, alert, success, toggle, kilo and message tones", keywords: "beep chime preview" },
  { tab: "sound", title: "Critical alert chime", desc: "Play a tone when critical alerts arrive", keywords: "notify bell" },
  { tab: "sound", title: "Chat message sounds", desc: "Soft two-note blip for new incoming messages", keywords: "im chat blip" },
  { tab: "notifications", title: "Desktop browser notifications", desc: "Allow system pop-ups from NEXUS-GRID", keywords: "browser permission popup" },
  { tab: "notifications", title: "Alert severities", desc: "Show or hide critical, warning, info and task alerts", keywords: "filter bell" },
  { tab: "notifications", title: "Phone push alerts (ntfy)", desc: "Configure mobile push notifications", keywords: "mobile android iphone" },
  { tab: "quiet", title: "Do Not Disturb (DND)", desc: "Pause pop-ups and sounds for 1h, 4h, until 8:00 or indefinitely", keywords: "mute silence pause" },
  { tab: "quiet", title: "Daily quiet hours", desc: "Automatically silence alerts between two times every day", keywords: "schedule sleep night" },
  { tab: "quiet", title: "Critical alert breakthrough", desc: "Allow critical alerts even during Quiet mode", keywords: "urgent override" },
  { tab: "quiet", title: "KILO quiet mode", desc: "Pause KILO pop-up bubbles and idle skits", keywords: "assistant robot" },
  { tab: "accessibility", title: "Text & spacing size", desc: "Compact, Studio, Comfortable, Large or Huge", keywords: "font scale zoom readable" },
  { tab: "accessibility", title: "Compact card spacing", desc: "Tighter density for information-heavy views", keywords: "density layout" },
  { tab: "accessibility", title: "Animation level & reduced motion", desc: "Full, Balanced or Light effects; honours OS reduced-motion", keywords: "motion vestibular" },
  { tab: "accessibility", title: "Smoothness / refresh rate", desc: "Auto, 60 Hz, 90 Hz, 120 Hz+ or Lite battery saver", keywords: "fps performance" },
  { tab: "accessibility", title: "Card tilt & glass blur", desc: "Disable 3D tilt or translucent blur for clarity", keywords: "transparency contrast" },
  { tab: "accessibility", title: "Touch haptics", desc: "Gentle vibration feedback on phones and tablets", keywords: "vibrate" },
  { tab: "accessibility", title: "Screen type override", desc: "Auto, Phone, Tablet, Laptop, Desktop, TV or Kiosk", keywords: "device responsive" },
  { tab: "privacy", title: "Browser notification permission", desc: "Check current desktop notification access", keywords: "permissions" },
  { tab: "privacy", title: "Chat presence & Do Not Disturb", desc: "Control visibility and silence in Chat", keywords: "status online" },
  { tab: "privacy", title: "Clear recent places", desc: "Remove locally saved navigation history", keywords: "history local data" },
  { tab: "privacy", title: "Clear overview quick notes", desc: "Erase scratch notes stored on this browser", keywords: "delete local storage" },
  { tab: "home", title: "Arrange Home cards", desc: "Reorder cards on your personal Home dashboard", keywords: "layout widgets" },
  { tab: "home", title: "Reset Home layout", desc: "Return to the company or standard Home layout", keywords: "default restore" },
  { tab: "home", title: "Sidebar default state", desc: "Start with the navigation sidebar expanded or collapsed", keywords: "menu rail" },
  { tab: "home", title: "Overview drawer panels", desc: "Choose which panels show when you press ]", keywords: "telemetry drawer" },
  { tab: "home", title: "Language & translation", desc: "Interface language info and private Translate tool", keywords: "arabic french hindi english" },
  { tab: "admin", title: "People & effective access", desc: "AD users and what each person can access", keywords: "users directory", adminOnly: true },
  { tab: "admin", title: "Permission rules", desc: "Manage role, group, department and user rules", keywords: "security rbac", adminOnly: true },
  { tab: "admin", title: "Groups & roles", desc: "Manage access groups and role mappings", keywords: "ad groups", adminOnly: true },
  { tab: "admin", title: "Department templates", desc: "Tabs, panels and colours per department", keywords: "layouts designs", adminOnly: true },
  { tab: "admin", title: "Sessions & audit log", desc: "Active sign-ins, switches and audit history", keywords: "security audit", adminOnly: true },
  { tab: "admin", title: "Workflow designer", desc: "Request forms, approval chains and webhooks", keywords: "approvals", adminOnly: true },
  { tab: "admin", title: "Android launcher", desc: "Managed launcher devices, map and enrolment", keywords: "mdm kiosk", adminOnly: true },
  { tab: "admin", title: "Automations & API gateway", desc: "Superadmin watchers and gateway controls", keywords: "superadmin", adminOnly: true },
];

function validTab(raw: string | null, showAdmin: boolean): TabId {
  const allowed: TabId[] = ["account", "appearance", "sound", "notifications", "quiet", "accessibility", "privacy", "home"];
  if (showAdmin) allowed.push("admin");
  if (raw && allowed.includes(raw as TabId)) return raw as TabId;
  return "account";
}

function readKiloQuiet(): boolean {
  try { return localStorage.getItem("kilo-quiet") === "1"; } catch { return false; }
}

function readImSound(): boolean {
  try { return localStorage.getItem("nexus-im-sound") !== "0"; } catch { return true; }
}

function readSideDefault(): boolean {
  try { return localStorage.getItem("ga-st-side") !== "0"; } catch { return true; }
}

function readOvPanels(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem("ga-ov-panels") || "null");
    if (Array.isArray(saved) && saved.length) return saved.filter((x): x is string => typeof x === "string");
  } catch { /* private */ }
  return OV_PANELS.map(p => p.key);
}

export default function Settings() {
  const { me, can, prefs, savePrefs, theme, toast } = useApp();
  const [sp, setSp] = useSearchParams();

  // Exact same permission checks as navigation.ts and Admin.tsx — never weakened.
  const canAdmin = Boolean(me.user.superadmin || me.user.role === "admin" || me.user.manager || can("feature:permissions"));
  const canDesigner = Boolean(me.user.superadmin || me.user.role === "admin" || me.user.manager || can("feature:layout_edit"));
  const canWfAdmin = Boolean(me.user.superadmin || can("feature:workflows_admin", "full"));
  const showAdminTab = canAdmin || canDesigner || canWfAdmin || !!me.user.superadmin;
  const lockedAccent = !!me.layout?.theme?.lock;

  const activeTab = validTab(sp.get("tab"), showAdminTab);
  const setTab = (t: TabId) => {
    const next = new URLSearchParams(sp);
    next.set("tab", t);
    setSp(next, { replace: true });
  };

  const [query, setQuery] = useState("");
  const [vis, setVis] = useState<LocalVisualPrefs>(getLocalVisualPrefs);
  const [sound, setSound] = useState<SoundPrefs>(getSoundPrefs);
  const [notify, setNotify] = useState<NotifyState>(readNotifyState);
  const [imSound, setImSound] = useState<boolean>(readImSound);
  const [kiloQuiet, setKiloQuiet] = useState<boolean>(readKiloQuiet);
  const [hap, setHap] = useState<boolean>(hapticsOn);
  const [deviceMode, setDeviceMode] = useState<DeviceOverride>(getDeviceOverride);
  const [perfMode, setPerfMode] = useState<PerfMode>(getPerfMode);
  const [hz, setHz] = useState<number>(getHz);
  const [sideOpen, setSideOpen] = useState<boolean>(readSideDefault);
  const [ovPanels, setOvPanels] = useState<string[]>(readOvPanels);
  const [telemetry, setTelemetry] = useState(getDeviceTelemetry);

  const osReducedMotion = useMemo(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  // Stay synced if another tab/panel/shortcut changes theme, sound, or notifications.
  useEffect(() => {
    const onApp = () => setVis(getLocalVisualPrefs());
    const onSound = () => setSound(getSoundPrefs());
    const onNotify = () => setNotify(readNotifyState());
    const onDisp = () => { setPerfMode(getPerfMode()); setDeviceMode(getDeviceOverride()); setHz(getHz()); setTelemetry(getDeviceTelemetry()); };
    window.addEventListener("ga-appearance", onApp);
    window.addEventListener("ga-sound-sync", onSound);
    window.addEventListener("ga-notify-sync", onNotify);
    window.addEventListener("ga-hz-change", onDisp);
    window.addEventListener("ga-device-change", onDisp);
    return () => {
      window.removeEventListener("ga-appearance", onApp);
      window.removeEventListener("ga-sound-sync", onSound);
      window.removeEventListener("ga-notify-sync", onNotify);
      window.removeEventListener("ga-hz-change", onDisp);
      window.removeEventListener("ga-device-change", onDisp);
    };
  }, []);

  const updateVis = (patch: Partial<LocalVisualPrefs>) => {
    setVis(saveLocalVisualPrefs(patch));
  };

  const setTheme = (t: Record<string, unknown>) => savePrefs({ theme: { ...(prefs.theme || {}), ...t } });

  const updateSound = (patch: Partial<SoundPrefs>) => {
    const next = saveSoundPrefs(patch);
    setSound(next);
  };

  const patchNotify = (fn: (draft: NotifyState) => void) => {
    const cur = readNotifyState();
    fn(cur);
    saveNotifyState(cur);
    setNotify(readNotifyState());
  };

  const setDndHours = (hours: number) => {
    patchNotify(d => {
      d.dnd = hours === 0 ? 0 : hours === -1 ? -1 : Date.now() + hours * 3600e3;
    });
    const next = readNotifyState();
    toast(hours === 0 ? "Quiet mode turned off" : `Muted ${dndSummaryText(next)}`);
  };

  const toMorningHours = () => {
    const now = new Date();
    const t = new Date(now);
    t.setHours(8, 0, 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    return Math.max(0.5, (t.getTime() - now.getTime()) / 3600e3);
  };

  const toggleKiloQuiet = (on: boolean) => {
    setKiloQuiet(on);
    try { localStorage.setItem("kilo-quiet", on ? "1" : "0"); } catch { /* private */ }
    toast(on ? "KILO quiet mode on" : "KILO quiet mode off");
  };

  const toggleImSound = (on: boolean) => {
    setImSound(on);
    try { localStorage.setItem("nexus-im-sound", on ? "1" : "0"); } catch { /* private */ }
    if (on) playSound("message");
  };

  const resetAppearance = async () => {
    if (!(await uiConfirm({ title: "Reset appearance", text: "Reset theme, wallpaper, sliders and display overrides to defaults?", danger: true, confirmLabel: "Reset" }))) return;
    updateVis({ presetId: "light", bright: 1, dim: 0, glass: 0.78, tilt: true, blur: true, size: "studio" });
    setTheme({ accent: undefined, accent2: undefined, wallpaper: "off", effects: "full" });
    savePrefs({ compact: false });
    try { localStorage.setItem("ga-compact", ""); } catch { /* private */ }
    document.documentElement.classList.remove("ga-compact");
    setDeviceOverride("auto");
    setPerf("auto");
    toast("Appearance reset to defaults");
  };

  const clearLocalKey = async (key: string, title: string, text: string, done: string) => {
    if (!(await uiConfirm({ title, text, danger: true, confirmLabel: "Clear" }))) return;
    try { localStorage.removeItem(key); } catch { /* private */ }
    toast(done);
  };

  const resetHomeLayout = async () => {
    if (!(await uiConfirm({ title: "Reset Home layout", text: "Return your Home dashboard cards to the company or standard layout?", danger: true, confirmLabel: "Reset" }))) return;
    savePrefs({ home_layout: null });
    toast(me.home_layout_default ? "Home reset to company layout" : "Home reset to standard layout");
  };

  const toggleOvPanel = (key: string) => {
    setOvPanels(prev => {
      const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key];
      const safeNext = next.length ? next : [key];
      try { localStorage.setItem("ga-ov-panels", JSON.stringify(safeNext)); } catch { /* private */ }
      return safeNext;
    });
  };

  const mutedNow = isNotifyMutedNow(notify);
  const activeWall = theme.wallpaper || "off";
  const brightPct = Math.round(((vis.bright - 0.35) / 0.65) * 100);
  const dimPct = Math.round((vis.dim / 0.8) * 100);
  const glassPct = Math.round(((vis.glass - 0.25) / 0.7) * 100);
  const volPct = Math.round(sound.volume * 100);
  const notifPerm = typeof Notification === "undefined" ? "unsupported" : Notification.permission;

  const trimmedQ = query.trim().toLowerCase();
  const searchHits = useMemo(() => {
    if (!trimmedQ) return [];
    return SEARCH_INDEX.filter(item => {
      if (item.adminOnly && !showAdminTab) return false;
      return `${item.title} ${item.desc} ${item.keywords || ""} ${item.tab}`.toLowerCase().includes(trimmedQ);
    });
  }, [trimmedQ, showAdminTab]);

  const tabLabel = (id: TabId) => (id === "admin" ? "Admin" : USER_TABS.find(t => t.id === id)?.label || id);

  const tabs: TabDef[] = showAdminTab ? [...USER_TABS, { id: "admin", label: "Admin", icon: "lock" }] : USER_TABS;

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      setTab(tabs[(idx + 1) % tabs.length].id);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      setTab(tabs[(idx - 1 + tabs.length) % tabs.length].id);
    }
  };

  return (
    <div className="page set-page">
      <PageHeader
        title="Settings"
        sub="Appearance, sound, notifications, quiet mode, accessibility, privacy and Home layout in one place."
        icon="settings"
        color={["#2563eb", "#4f46e5"]}
      />

      <div className="set-toolbar">
        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder="Search settings (theme, sound, quiet, motion, privacy…)"
          hint="/"
          debounce={80}
        />
      </div>

      {trimmedQ ? (
        <section className="panel glass set-card" aria-live="polite">
          <header>
            <h2>Search results</h2>
            <small className="faint">{searchHits.length} match{searchHits.length === 1 ? "" : "es"}</small>
          </header>
          {searchHits.length === 0 ? (
            <div className="empty" style={{ textAlign: "center", padding: "28px 16px" }}>
              <Icon name="search" size={24} />
              <div style={{ fontWeight: 600, marginTop: 8 }}>No matching settings</div>
              <p className="faint" style={{ margin: "6px 0 12px" }}>Nothing matches &ldquo;{query}&rdquo;. Try &ldquo;theme&rdquo;, &ldquo;volume&rdquo;, &ldquo;quiet&rdquo;, &ldquo;text size&rdquo;, or &ldquo;notifications&rdquo;.</p>
              <button type="button" className="btn sm" onClick={() => setQuery("")}>Clear search</button>
            </div>
          ) : (
            <div className="set-search-hits">
              {searchHits.map((h, i) => (
                <button
                  key={`${h.tab}-${i}`}
                  type="button"
                  className="set-hit"
                  onClick={() => {
                    setQuery("");
                    setTab(h.tab);
                  }}
                >
                  <div className="set-hit-meta">
                    <b>{h.title}</b>
                    <small>{h.desc}</small>
                  </div>
                  <span className="set-pill">{tabLabel(h.tab)}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="set-layout">
          <nav className="panel glass set-nav" role="tablist" aria-label="Settings sections">
            {USER_TABS.map((t, i) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                className={`set-tab ${activeTab === t.id ? "on" : ""}`}
                onClick={() => setTab(t.id)}
                onKeyDown={e => onTabKeyDown(e, i)}
              >
                <Icon name={t.icon} size={16} />
                <span>{t.label}</span>
              </button>
            ))}
            {showAdminTab && (
              <>
                <div className="set-tab-sep" aria-hidden="true" />
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "admin"}
                  className={`set-tab ${activeTab === "admin" ? "on" : ""}`}
                  onClick={() => setTab("admin")}
                  onKeyDown={e => onTabKeyDown(e, USER_TABS.length)}
                >
                  <Icon name="lock" size={16} />
                  <span>Admin</span>
                </button>
              </>
            )}
          </nav>

          <div className="set-content" key={activeTab} role="tabpanel">
            {activeTab === "appearance" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Appearance</h2>
                  <button type="button" className="btn sm" onClick={resetAppearance}>Reset defaults</button>
                </header>
                <p className="set-sub">Visual preferences save to this browser and match Control Centre instantly.</p>

                <h3>Theme</h3>
                <div className="a17-theme-grid">
                  {THEME_PRESETS.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      className={`a17-tcard ${vis.presetId === t.id ? "on" : ""}`}
                      onClick={() => updateVis({ presetId: t.id })}
                      aria-pressed={vis.presetId === t.id}
                    >
                      <span className="a17-tpreview" style={{ background: t.bg, borderColor: t.line }}>
                        <i style={{ background: t.card }} />
                        <u style={{ background: prefs.theme?.accent || t.accent }} />
                      </span>
                      <b>{t.name}</b>
                      <small>{t.subtitle}</small>
                    </button>
                  ))}
                </div>

                <h3>Accent colour</h3>
                {lockedAccent && <div className="faint" style={{ fontSize: 12 }}>Your department&apos;s accent is locked by IT policy.</div>}
                <div className="swatches">
                  <button
                    type="button"
                    disabled={lockedAccent}
                    className={"swatch" + (!prefs.theme?.accent ? " on" : "")}
                    title="Theme default accent"
                    style={{ ["--a" as string]: me.layout?.theme?.accent || "#2563eb", ["--b" as string]: me.layout?.theme?.accent2 || "#4f46e5" }}
                    onClick={() => setTheme({ accent: undefined, accent2: undefined })}
                  />
                  {ACCENT_PRESETS.map(ap => (
                    <button
                      key={ap.id}
                      type="button"
                      disabled={lockedAccent}
                      title={ap.name}
                      className={"swatch" + (prefs.theme?.accent === ap.accent ? " on" : "")}
                      style={{ ["--a" as string]: ap.accent, ["--b" as string]: ap.accent2 }}
                      onClick={() => setTheme({ accent: ap.accent, accent2: ap.accent2 })}
                    />
                  ))}
                  {!lockedAccent && (
                    <label className="a17-cpick" title="Custom accent colour">
                      <input
                        type="color"
                        aria-label="Custom accent colour"
                        value={prefs.theme?.accent || "#2563eb"}
                        onChange={e => setTheme({ accent: e.target.value, accent2: e.target.value })}
                      />
                      <Icon name="pencil" size={12} />
                    </label>
                  )}
                </div>

                <IconSettings />

                <h3>Wallpaper</h3>
                <div className="st-wall-grid">
                  {WALLPAPERS.map(w => (
                    <button
                      key={w.id}
                      type="button"
                      className={"st-wall-opt" + (activeWall === w.id ? " on" : "")}
                      onClick={() => setTheme({ wallpaper: w.id })}
                    >
                      <b>{w.name}</b>
                      <small>{w.subtitle}</small>
                    </button>
                  ))}
                </div>
                <p className="set-sub">To upload your own image/video wallpaper or run a slideshow, open Control Centre (<kbd>Ctrl+Shift+C</kbd>).</p>

                <h3>Display legibility</h3>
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
                    <span>Dim wallpaper</span>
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
              </section>
            )}

            {activeTab === "sound" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Sound</h2>
                  <button type="button" className="btn sm" onClick={() => setTab("quiet")}>
                    <Icon name={mutedNow ? "bell-off" : "bell"} size={14} />
                    {mutedNow ? "Quiet mode is on" : "Quiet mode"}
                  </button>
                </header>
                <p className="set-sub">Short synthesized Web Audio cues — no audio files, unlocked on your first interaction, and silent during Quiet mode / Do Not Disturb.</p>

                {mutedNow && (
                  <div className="set-banner" role="status">
                    <Icon name="bell-off" size={16} />
                    <span>
                      <b>Quiet mode is active</b> ({dndSummaryText(notify)}). Regular sounds stay silent until it ends. Test buttons below still preview.
                    </span>
                    {notify.dnd !== 0 && (
                      <button type="button" className="btn xs" onClick={() => setDndHours(0)}>Turn off</button>
                    )}
                  </div>
                )}

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Master sound</b>
                    <small>Turn all NEXUS-GRID dashboard sounds on or off on this device</small>
                  </div>
                  <div className="set-row-ctrl">
                    <label className="set-switch">
                      <input
                        type="checkbox"
                        checked={sound.enabled}
                        onChange={e => {
                          const on = e.target.checked;
                          updateSound({ enabled: on });
                          if (on) playSound("toggle", { force: true });
                        }}
                      />
                      <span>{sound.enabled ? "On" : "Off"}</span>
                    </label>
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Master volume</b>
                    <small>Applies to all dashboard tones and call ring volume</small>
                  </div>
                  <div className="set-row-ctrl" style={{ minWidth: 210, flex: "0 1 280px" }}>
                    <Slider
                      min={0}
                      max={100}
                      value={volPct}
                      disabled={!sound.enabled}
                      formatValue={v => `${v}%`}
                      onChange={e => updateSound({ volume: Number(e.target.value) / 100 })}
                    />
                    <em style={{ minWidth: 38, textAlign: "right", fontStyle: "normal", fontSize: 13 }}>{volPct}%</em>
                  </div>
                </div>

                <h3>Preview sounds</h3>
                <div className="set-sound-list">
                  {SOUND_CATALOG.map(s => (
                    <div key={s.id} className="set-sound-item">
                      <div>
                        <b>{s.label}</b>
                        <small>{s.desc} · {s.durationMs} ms</small>
                      </div>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => playSound(s.id, { force: true })}
                        aria-label={`Test ${s.label} sound`}
                      >
                        <Icon name="volume" size={14} /> Test
                      </button>
                    </div>
                  ))}
                </div>

                <h3>Channel sounds</h3>
                <div className="set-row">
                  <div className="set-row-info">
                    <b>Critical alert chime</b>
                    <small>Play a chime when critical monitoring alerts arrive</small>
                  </div>
                  <label className="set-switch">
                    <input
                      type="checkbox"
                      checked={notify.sound}
                      onChange={e => {
                        const on = e.target.checked;
                        patchNotify(d => { d.sound = on; });
                        if (on) playSound("alert", { force: true });
                      }}
                    />
                    <span>{notify.sound ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Chat message sounds</b>
                    <small>Play a soft blip when a new chat message arrives</small>
                  </div>
                  <label className="set-switch">
                    <input type="checkbox" checked={imSound} onChange={e => toggleImSound(e.target.checked)} />
                    <span>{imSound ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>KILO quiet mode</b>
                    <small>Silence KILO pop-up bubbles and idle skits</small>
                  </div>
                  <label className="set-switch">
                    <input type="checkbox" checked={kiloQuiet} onChange={e => toggleKiloQuiet(e.target.checked)} />
                    <span>{kiloQuiet ? "Quiet" : "Normal"}</span>
                  </label>
                </div>
              </section>
            )}

            {activeTab === "notifications" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Notifications</h2>
                  <Link to="/push" className="btn sm">
                    <Icon name="smartphone" size={14} /> Phone alerts (ntfy)
                  </Link>
                </header>
                <p className="set-sub">Choose which alerts appear on this browser and send a test desktop alert.</p>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Desktop browser notifications</b>
                    <small>Status: {notifPerm === "granted" ? "Allowed" : notifPerm === "denied" ? "Blocked in browser settings" : notifPerm === "unsupported" ? "Not supported here" : "Not requested yet"}</small>
                  </div>
                  <div className="set-row-ctrl">
                    <label className="set-switch">
                      <input
                        type="checkbox"
                        checked={notify.desktop}
                        onChange={async e => {
                          const on = e.target.checked;
                          if (on && typeof Notification !== "undefined" && Notification.permission !== "granted") {
                            try {
                              const res = await Notification.requestPermission();
                              if (res !== "granted") {
                                toast("Browser notification permission denied");
                                return;
                              }
                            } catch {
                              toast("Could not request notification permission");
                              return;
                            }
                          }
                          patchNotify(d => { d.desktop = on; });
                        }}
                      />
                      <span>{notify.desktop ? "On" : "Off"}</span>
                    </label>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={async () => {
                        const res = await showDesktopNotification("NEXUS-GRID · Test", "Desktop notifications are working.", "nexus-test");
                        toast(res.ok ? "Test notification sent" : res.why || "Failed to send notification");
                      }}
                    >
                      Send test
                    </button>
                  </div>
                </div>

                <h3>Alert severities</h3>
                <p className="set-sub">Control which alert levels show inside the notification bell.</p>
                <div className="set-chips">
                  {(["critical", "warning", "info", "task"] as const).map(sev => (
                    <button
                      key={sev}
                      type="button"
                      className={`btn sm ${notify.sev[sev] ? "primary" : ""}`}
                      aria-pressed={!!notify.sev[sev]}
                      onClick={() => patchNotify(d => { d.sev[sev] = !d.sev[sev]; })}
                    >
                      {sev[0].toUpperCase() + sev.slice(1)}
                    </button>
                  ))}
                </div>

                <div className="set-row" style={{ marginTop: 6 }}>
                  <div className="set-row-info">
                    <b>Phone push notifications</b>
                    <small>Receive personal notices and estate alerts on Android or iPhone via our self-hosted ntfy server.</small>
                  </div>
                  <Link to="/push" className="btn sm">Open Notifications <Icon name="chevron" size={14} /></Link>
                </div>
              </section>
            )}

            {activeTab === "quiet" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Quiet mode &amp; Do Not Disturb</h2>
                </header>
                <p className="set-sub">Pause pop-ups, desktop alerts and dashboard sounds. Shortcut: <kbd>Shift</kbd> + <kbd>M</kbd>.</p>

                <div className={`set-banner ${mutedNow ? "" : "ok"}`} role="status">
                  <Icon name={mutedNow ? "bell-off" : "bell"} size={16} />
                  <span>
                    {mutedNow ? (
                      <><b>Muted</b> — {dndSummaryText(notify)}{notify.critThrough ? " · critical alerts break through" : ""}</>
                    ) : (
                      <><b>Active</b> — notifications and sounds follow your normal preferences.</>
                    )}
                  </span>
                  {notify.dnd !== 0 && (
                    <button type="button" className="btn xs" onClick={() => setDndHours(0)}>Resume now</button>
                  )}
                </div>

                <h3>Quick mute</h3>
                <div className="set-chips">
                  <button type="button" className={`btn sm ${notify.dnd === 0 ? "primary" : ""}`} onClick={() => setDndHours(0)}>Off</button>
                  <button type="button" className="btn sm" onClick={() => setDndHours(1)}>1 hour</button>
                  <button type="button" className="btn sm" onClick={() => setDndHours(4)}>4 hours</button>
                  <button type="button" className="btn sm" onClick={() => setDndHours(toMorningHours())}>Until 8:00</button>
                  <button type="button" className={`btn sm ${notify.dnd === -1 ? "primary" : ""}`} onClick={() => setDndHours(-1)}>Until turned on</button>
                </div>

                <div className="set-row" style={{ marginTop: 6 }}>
                  <div className="set-row-info">
                    <b>Daily quiet hours</b>
                    <small>Automatically silence alerts and sounds every day between these times</small>
                  </div>
                  <div className="set-time-row">
                    <label className="set-switch">
                      <input
                        type="checkbox"
                        checked={notify.quiet.on}
                        onChange={e => patchNotify(d => { d.quiet.on = e.target.checked; })}
                      />
                      <span>On</span>
                    </label>
                    <input
                      type="time"
                      aria-label="Quiet hours start"
                      value={notify.quiet.from}
                      onChange={e => patchNotify(d => { d.quiet.from = e.target.value; })}
                    />
                    <span aria-hidden="true">–</span>
                    <input
                      type="time"
                      aria-label="Quiet hours end"
                      value={notify.quiet.to}
                      onChange={e => patchNotify(d => { d.quiet.to = e.target.value; })}
                    />
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Let critical alerts break through</b>
                    <small>Urgent critical outages still alert you during Quiet mode</small>
                  </div>
                  <label className="set-switch">
                    <input
                      type="checkbox"
                      checked={notify.critThrough}
                      onChange={e => patchNotify(d => { d.critThrough = e.target.checked; })}
                    />
                    <span>{notify.critThrough ? "Allowed" : "Silenced"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>KILO quiet mode</b>
                    <small>Stop idle KILO pop-up bubbles and animations</small>
                  </div>
                  <label className="set-switch">
                    <input type="checkbox" checked={kiloQuiet} onChange={e => toggleKiloQuiet(e.target.checked)} />
                    <span>{kiloQuiet ? "Quiet" : "Normal"}</span>
                  </label>
                </div>
              </section>
            )}

            {activeTab === "accessibility" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Accessibility &amp; Display</h2>
                </header>
                <p className="set-sub">Scale text, calm motion, disable blur/tilt for higher contrast, and tune touch feedback.</p>

                {osReducedMotion && (
                  <div className="set-banner ok" role="status">
                    <Icon name="eye" size={16} />
                    <span>Your device has <b>Reduce motion</b> enabled. NEXUS-GRID automatically softens or disables movement.</span>
                  </div>
                )}

                <h3>Text &amp; spacing size</h3>
                <div className="seg" role="radiogroup" aria-label="Text and spacing size">
                  {(["compact", "studio", "comfortable", "large", "huge"] as DensitySize[]).map(sz => (
                    <button
                      key={sz}
                      type="button"
                      role="radio"
                      aria-checked={vis.size === sz}
                      className={vis.size === sz ? "on" : ""}
                      onClick={() => updateVis({ size: sz })}
                    >
                      {sz[0].toUpperCase() + sz.slice(1)}
                    </button>
                  ))}
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Compact card spacing</b>
                    <small>Fit more items on screen with tighter padding</small>
                  </div>
                  <label className="set-switch">
                    <input
                      type="checkbox"
                      checked={!!prefs.compact}
                      onChange={e => {
                        const on = e.target.checked;
                        savePrefs({ compact: on });
                        document.documentElement.classList.toggle("ga-compact", on);
                        try { localStorage.setItem("ga-compact", on ? "1" : ""); } catch { /* private */ }
                      }}
                    />
                    <span>{prefs.compact ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Animation level</b>
                    <small>Reduce decorative motion and transitions across the dashboard</small>
                  </div>
                  <div className="seg" role="radiogroup" aria-label="Animation level">
                    {(["full", "balanced", "light"] as const).map(e => (
                      <button
                        key={e}
                        type="button"
                        role="radio"
                        aria-checked={(theme.effects || "full") === e}
                        className={(theme.effects || "full") === e ? "on" : ""}
                        onClick={() => setTheme({ effects: e })}
                      >
                        {e[0].toUpperCase() + e.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Smoothness / refresh target</b>
                    <small>Detected: {hz} Hz · Lite saves battery on older devices</small>
                  </div>
                  <div className="seg" role="radiogroup" aria-label="Refresh target">
                    {PERF_MODES.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        role="radio"
                        aria-checked={perfMode === p.id}
                        className={perfMode === p.id ? "on" : ""}
                        onClick={() => {
                          setPerf(p.id);
                          setPerfMode(p.id);
                          setHz(getHz());
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Glass blur</b>
                    <small>Turn off for crisper solid surfaces and higher readability</small>
                  </div>
                  <label className="set-switch">
                    <input type="checkbox" checked={vis.blur} onChange={e => updateVis({ blur: e.target.checked })} />
                    <span>{vis.blur ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Card tilt</b>
                    <small>Subtle pointer tilt on dashboard tiles (desktop only)</small>
                  </div>
                  <label className="set-switch">
                    <input type="checkbox" checked={vis.tilt} onChange={e => updateVis({ tilt: e.target.checked })} />
                    <span>{vis.tilt ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Touch haptics</b>
                    <small>Gentle vibration feedback on phones and tablets</small>
                  </div>
                  <label className="set-switch">
                    <input
                      type="checkbox"
                      checked={hap}
                      onChange={e => {
                        setHaptics(e.target.checked);
                        setHap(e.target.checked);
                      }}
                    />
                    <span>{hap ? "On" : "Off"}</span>
                  </label>
                </div>

                <h3>Screen type override</h3>
                <div className="a17-telemetry">
                  Active: <b>{telemetry.device}</b> · {telemetry.width}×{telemetry.height} ({telemetry.res.toUpperCase()}) · {telemetry.orient} · {telemetry.input}
                </div>
                <div className="a17-dev-grid" role="radiogroup" aria-label="Screen type">
                  {DEVICE_MODES.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={deviceMode === m.id}
                      className={`a17-dev-opt ${deviceMode === m.id ? "on" : ""}`}
                      onClick={() => {
                        setDeviceOverride(m.id);
                        setDeviceMode(m.id);
                        setTelemetry(getDeviceTelemetry());
                        toast(m.id === "auto" ? "Screen type: Auto" : `Screen type: ${m.label}`);
                      }}
                    >
                      <b>{m.label}</b>
                      <small>{m.sub}</small>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {activeTab === "account" && <AccountPanel />}

            {activeTab === "privacy" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Privacy &amp; Local Data</h2>
                </header>
                <p className="set-sub">Control what this browser stores and review notification/chat privacy controls.</p>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Browser notification access</b>
                    <small>Current state: <b>{notifPerm}</b>. Manage site permissions via the padlock icon in your browser address bar.</small>
                  </div>
                  <button type="button" className="btn sm" onClick={() => setTab("notifications")}>Manage alerts</button>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Chat presence &amp; Do Not Disturb</b>
                    <small>Change your online/away/DND status from your avatar menu or inside Chat.</small>
                  </div>
                  <Link to="/chat" className="btn sm">Open Chat</Link>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Recent places history</b>
                    <small>Pages visited recently stored only in this browser (<code>ga-recent</code>).</small>
                  </div>
                  <button
                    type="button"
                    className="btn sm danger"
                    onClick={() => clearLocalKey("ga-recent", "Clear recent places", "Remove your locally saved navigation history?", "Recent places cleared")}
                  >
                    Clear history
                  </button>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Overview drawer quick notes</b>
                    <small>Scratchpad text stored only in this browser (<code>ga-notes</code>).</small>
                  </div>
                  <button
                    type="button"
                    className="btn sm danger"
                    onClick={() => clearLocalKey("ga-notes", "Clear quick notes", "Erase the overview drawer scratch notes saved on this browser?", "Quick notes cleared")}
                  >
                    Clear notes
                  </button>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Reset visual preferences</b>
                    <small>Restore default theme, wallpaper, opacity and display overrides on this browser.</small>
                  </div>
                  <button type="button" className="btn sm" onClick={resetAppearance}>Reset defaults</button>
                </div>
              </section>
            )}

            {activeTab === "home" && (
              <section className="panel glass set-card">
                <header>
                  <h2>Home Layout &amp; Language</h2>
                </header>
                <p className="set-sub">Personalize your Home dashboard cards, sidebar behavior, and Overview drawer panels.</p>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Home dashboard cards</b>
                    <small>{prefs.home_layout ? "Using your personal card arrangement." : me.home_layout_default ? "Using the company default layout." : "Using the standard layout."}</small>
                  </div>
                  <div className="set-row-ctrl">
                    <Link to="/" className="btn sm primary">Open Home</Link>
                    {prefs.home_layout && (
                      <button type="button" className="btn sm" onClick={resetHomeLayout}>Reset layout</button>
                    )}
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-row-info">
                    <b>Sidebar expanded by default</b>
                    <small>Remember whether the left navigation rail starts open (shortcut: <kbd>[</kbd>).</small>
                  </div>
                  <label className="set-switch">
                    <input
                      type="checkbox"
                      checked={sideOpen}
                      onChange={e => {
                        const on = e.target.checked;
                        setSideOpen(on);
                        try { localStorage.setItem("ga-st-side", on ? "1" : "0"); } catch { /* private */ }
                        toast("Saved — applies next time you reload");
                      }}
                    />
                    <span>{sideOpen ? "Expanded" : "Collapsed"}</span>
                  </label>
                </div>

                <h3>Overview drawer panels</h3>
                <p className="set-sub">Pick which panels appear when you open the Overview drawer (<kbd>]</kbd>).</p>
                <div className="set-ov-grid">
                  {OV_PANELS.map(p => {
                    const checked = ovPanels.includes(p.key);
                    return (
                      <label key={p.key} className="set-switch">
                        <input type="checkbox" checked={checked} onChange={() => toggleOvPanel(p.key)} />
                        <span>{p.label}</span>
                      </label>
                    );
                  })}
                </div>

                <h3>Language</h3>
                <div className="set-row">
                  <div className="set-row-info">
                    <b>Interface language</b>
                    <small>The NEXUS-GRID dashboard interface is currently in English. Use Translate for documents and messages.</small>
                  </div>
                  <Link to="/translate" className="btn sm">Open Translate <Icon name="chevron" size={14} /></Link>
                </div>
              </section>
            )}

            {activeTab === "admin" && showAdminTab && (
              <section className="panel glass set-card">
                <header>
                  <h2>Admin Settings</h2>
                </header>
                <p className="set-sub">Existing admin consoles and configuration pages permitted for your role. Access checks remain enforced on every page.</p>

                <div className="set-admin-grid">
                  {canAdmin && (
                    <>
                      <Link to="/manage/users" className="set-admin-link">
                        <Icon name="users" size={18} />
                        <div><b>People &amp; effective access</b><small>Inspect AD users and see why they have access.</small></div>
                      </Link>
                      <Link to="/manage/rules" className="set-admin-link">
                        <Icon name="lock" size={18} />
                        <div><b>Permission rules</b><small>Manage role, group, department and user rules.</small></div>
                      </Link>
                      <Link to="/manage/access" className="set-admin-link">
                        <Icon name="key" size={18} />
                        <div><b>Groups &amp; roles</b><small>Configure access groups and privileges.</small></div>
                      </Link>
                      <Link to="/manage/system" className="set-admin-link">
                        <Icon name="clock" size={18} />
                        <div><b>Sessions &amp; audit</b><small>Active sign-ins, break-glass switches and audit log.</small></div>
                      </Link>
                      <Link to="/manage/launcher" className="set-admin-link">
                        <Icon name="smartphone" size={18} />
                        <div><b>Android launcher</b><small>Managed devices, map and enrolment settings.</small></div>
                      </Link>
                    </>
                  )}
                  {canDesigner && (
                    <Link to="/manage/layouts" className="set-admin-link">
                      <Icon name="layout-grid" size={18} />
                      <div><b>Department templates</b><small>Tabs, panels and locked accents per department.</small></div>
                    </Link>
                  )}
                  {canWfAdmin && (
                    <Link to="/manage/workflows" className="set-admin-link">
                      <Icon name="sliders" size={18} />
                      <div><b>Workflow designer</b><small>Request forms, approval chains and webhooks.</small></div>
                    </Link>
                  )}
                  {me.user.superadmin && (
                    <>
                      <Link to="/automations" className="set-admin-link">
                        <Icon name="zap" size={18} />
                        <div><b>Automations</b><small>Watchers, approvals and scheduled jobs.</small></div>
                      </Link>
                      <Link to="/gateway" className="set-admin-link">
                        <Icon name="layers" size={18} />
                        <div><b>API gateway</b><small>Service allow-lists and rate limits.</small></div>
                      </Link>
                    </>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
