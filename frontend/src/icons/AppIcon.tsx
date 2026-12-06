// One icon tile for every app, page, console and card. What it shows follows the person's icon settings (iconPrefs.ts):
//   1. their own choice for this app (Icon menu → per-app), if any
//   2. the product's logo (Simple Icons shape in the theme colour, or the full-colour logo), when one matches
//   3. the icon pack: 3D (Fluent 3D, MIT) or line (lucide) — "auto" = line in light themes, 3D in dark ones
// The tile colour comes from the theme (icons.css): each app's own hue, the theme accent, or neutral.
import { memo } from "react";
import { Icon } from "../components/bits";
import BRANDS from "./brands.json";
import MAP3D from "./map3d.json";
import { type IconChoice, type IconPrefs, useIconPrefs } from "./iconPrefs";
import "./icons.css";

export type Brand = { title: string; match: string; path?: string; hex?: string; color?: string };
export const BRAND_LIST = BRANDS as Record<string, Brand>;
export const ICON3D = MAP3D as Record<string, string>;
const BASE = "/app";
const RX = Object.entries(BRAND_LIST).map(([k, b]) => [k, new RegExp(b.match, "i")] as const);

/** the product behind an app, from its name and address (not its description, which mentions other products) */
export function brandFor(label = "", id = ""): string | null {
  const hay = `${label} ${id}`.toLowerCase();
  for (const [k, rx] of RX) if (rx.test(hay)) return k;
  return null;
}

/** apps without a colour of their own get one from a fixed palette, stable per app (a person's accent can be black) */
const PALETTE = ["#3b82f6", "#8b5cf6", "#14b8a6", "#22c55e", "#f59e0b", "#f43f5e", "#06b6d4", "#6366f1"];
export function hueFor(id: string) { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return PALETTE[Math.abs(h) % PALETTE.length]; }

type Resolved = { kind: "line"; name: string } | { kind: "3d"; slug: string } | { kind: "logo"; key: string; colour: boolean };

export function resolveIcon(p: IconPrefs, dark: boolean, id: string, label: string, line: string): Resolved {
  const o: IconChoice | undefined = p.overrides[id];
  if (o?.kind === "line") return { kind: "line", name: o.name };
  if (o?.kind === "3d" && ICON3D[o.name]) return { kind: "3d", slug: ICON3D[o.name] };
  if (o?.kind === "brand" && BRAND_LIST[o.key]) return { kind: "logo", key: o.key, colour: !!o.colour };
  if (p.logos !== "off") {
    const b = brandFor(label, id);
    // logos that only exist in full colour can't be recoloured cleanly (as a shape they fill in), so they keep their colours on a neutral plate
    if (b) return { kind: "logo", key: b, colour: p.logos === "brand" || !BRAND_LIST[b].path };
  }
  const use3d = p.pack === "3d" || (p.pack === "auto" && dark);
  if (use3d && ICON3D[line]) return { kind: "3d", slug: ICON3D[line] };
  return { kind: "line", name: line };
}

export function Glyph({ r, size }: { r: Resolved; size: number }) {
  if (r.kind === "3d") return <img className="ga-ic-3d" src={`${BASE}/icons/3d/${r.slug}.webp`} alt="" loading="lazy" decoding="async" draggable={false} />;
  if (r.kind === "logo") {
    const b = BRAND_LIST[r.key];
    if (r.colour && b.color) return <img className="ga-ic-logo" src={BASE + b.color} alt="" loading="lazy" decoding="async" draggable={false} />;
    if (b.path) return <svg className="ga-ic-svg" viewBox="0 0 24 24" aria-hidden="true"><path d={b.path} fill={r.colour && b.hex ? b.hex : "currentColor"} /></svg>;
    if (b.color) { const u = `url(${BASE + b.color})`; return <span className="ga-ic-mask" style={{ WebkitMaskImage: u, maskImage: u }} />; }
  }
  return <Icon name={r.kind === "line" ? r.name : "app"} size={Math.round(size * 0.46)} />;
}

export interface AppIconProps {
  /** stable id (route, url or key): per-app choices are stored under it */
  id: string; label: string; /** line icon key (components/bits ICONS) used by the line and 3D packs */ icon?: string;
  /** this app's own colour (tile tint "app") */ hue?: string; size?: number; className?: string; title?: string;
}

function AppIconImpl({ id, label, icon = "app", hue, size = 44, className = "", title }: AppIconProps) {
  const [p, dark] = useIconPrefs();
  const r = resolveIcon(p, dark, id, label, icon);
  const tint = p.tint === "accent" ? "var(--st-accent)" : p.tint === "mono" ? "var(--st-muted)" : hue || hueFor(id);
  return (
    <i className={`ga-ic ${className}`} data-k={r.kind === "logo" ? (r.colour ? "logo-c" : "logo") : r.kind} data-tint={p.tint} title={title}
      style={{ ["--ic-hue" as string]: tint, ["--ic-s" as string]: `${size}px` }} aria-hidden={title ? undefined : true}>
      <Glyph r={r} size={size} />
    </i>
  );
}
export const AppIcon = memo(AppIconImpl);
export default AppIcon;
