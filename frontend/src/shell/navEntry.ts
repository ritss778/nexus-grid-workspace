// The dashboard's navigation for NEXUS-GRID Shell (the Windows desktop). scripts/build-shell-nav.mjs bundles this file to
// dist/shell-nav.js; the shell runs it with the signed-in person's /api/me, so its menu follows the same permissions as here.
import { breadcrumbFor, buildNavigation, familyFor } from "../core/navigation";
import { CONSOLE_META } from "../consoles/meta";
import { APPS } from "../components/appwin";
import { BRAND_LIST, brandFor, hueFor, ICON3D } from "../icons/brand";
import type { Me } from "../types";

const RANK: Record<string, number> = { none: 0, read: 1, modify: 2, full: 3 };

export function nav(meJson: string, unread: number, chatUnread: number, hasLine: boolean): string {
  const me = JSON.parse(meJson) as Me;
  const can = (area: string, need: "read" | "modify" | "full" = "read") => RANK[me.perms?.[area] || "none"] >= RANK[need];   // as store.tsx
  const consoles = Object.keys(me.consoles || {}).filter(k => CONSOLE_META[k]).map(k => ({ key: k, title: CONSOLE_META[k].title, sub: CONSOLE_META[k].sub, icon: CONSOLE_META[k].icon, color: CONSOLE_META[k].color, group: CONSOLE_META[k].group }));
  const n = buildNavigation({ me, can, unread, chatUnread, hasLine });
  const staff = me.user.superadmin || ["admin", "siteadmin", "viewer"].includes(me.user.role);        // as pages/AppCenter.tsx
  const apps = APPS.filter(a => staff || !a.admin);
  // tile pictures for the launcher and the dock, matched the way icons/AppIcon.tsx does it
  const tiles: Record<string, { brand?: string; d3?: string; hue: string }> = {};
  const add = (id: string, label: string, icon = "") => {
    const b = brandFor(label, id); tiles[id] = { hue: hueFor(id), ...(b ? { brand: b } : {}), ...(ICON3D[icon] ? { d3: ICON3D[icon] } : {}) };
  };
  for (const x of n.launcherItems) if (x.id && x.label) add(x.id, x.label, x.icon);
  for (const a of apps) add("ext:" + a.url, a.title, a.icon);
  for (const c of consoles) add("/consoles/" + c.key, c.title, c.icon);
  last = { tabs: me.layout?.tabs || [], sections: n.sections };
  return JSON.stringify({ ...n, consoles, apps, tiles });
}

let last: { tabs: Me["layout"]["tabs"]; sections: ReturnType<typeof buildNavigation>["sections"] } = { tabs: [], sections: [] };
/** the breadcrumb and page family of a path, after nav() */
export function where(path: string, search: string): string {
  const f = familyFor(last.sections, path, search);
  return JSON.stringify({ crumbs: breadcrumbFor(path, search, last.tabs, last.sections), fam: f?.fam || null, cur: f?.cur || "" });
}

/** every product logo and 3D picture, for the shell's tiles and its icon picker */
export const icons = () => JSON.stringify({ brands: BRAND_LIST, d3: ICON3D });
