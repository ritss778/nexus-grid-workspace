// Icon settings (per device, like the other Appearance settings): which icon pack the app tiles use, how product logos
// look, how tiles are tinted, and per-app choices. Changing them fires "ga-icons" so every tile re-renders at once.
import { useEffect, useState } from "react";

export type IconPack = "line" | "3d" | "auto";          // auto = line in light themes, 3D in dark ones
export type LogoMode = "theme" | "brand" | "off";       // product logos in the theme colour, in their own colours, or not at all
export type TileTint = "app" | "accent" | "mono";       // tile colour from each app, from the theme accent, or neutral
export type IconChoice =
  | { kind: "line"; name: string }
  | { kind: "3d"; name: string }
  | { kind: "brand"; key: string; colour?: boolean };

export interface IconPrefs { pack: IconPack; logos: LogoMode; tint: TileTint; overrides: Record<string, IconChoice> }

const KEY = "ga-icons";
const DEF: IconPrefs = { pack: "line", logos: "theme", tint: "app", overrides: {} };

export function getIconPrefs(): IconPrefs {
  try { const raw = localStorage.getItem(KEY); if (raw) { const p = JSON.parse(raw); return { ...DEF, ...p, overrides: p.overrides || {} }; } } catch { /* private mode */ }
  return DEF;
}

export function saveIconPrefs(patch: Partial<IconPrefs>): IconPrefs {
  const next = { ...getIconPrefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  document.documentElement.dataset.iconPack = next.pack;
  window.dispatchEvent(new Event("ga-icons"));
  return next;
}

export function setIconOverride(id: string, choice: IconChoice | null) {
  const o = { ...getIconPrefs().overrides };
  if (choice) o[id] = choice; else delete o[id];
  saveIconPrefs({ overrides: o });
}

/** current prefs + whether the theme is dark; re-renders on icon or theme changes */
export function useIconPrefs(): [IconPrefs, boolean] {
  const read = () => document.documentElement.dataset.appearance === "dark";
  const [p, setP] = useState(getIconPrefs), [dark, setDark] = useState(read);
  useEffect(() => {
    const on = () => { setP(getIconPrefs()); setDark(read()); };
    window.addEventListener("ga-icons", on); window.addEventListener("ga-appearance", on);
    const mo = new MutationObserver(() => setDark(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance"] });
    return () => { window.removeEventListener("ga-icons", on); window.removeEventListener("ga-appearance", on); mo.disconnect(); };
  }, []);
  return [p, dark];
}
