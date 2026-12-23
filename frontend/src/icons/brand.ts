// Which product logo, 3D picture and colour belong to an app. No React here: NEXUS-GRID Shell uses it too (shell/navEntry.ts).
import BRANDS from "./brands.json";
import MAP3D from "./map3d.json";

export type Brand = { title: string; match: string; path?: string; hex?: string; color?: string };
export const BRAND_LIST = BRANDS as Record<string, Brand>;
export const ICON3D = MAP3D as Record<string, string>;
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
