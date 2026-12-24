// Tabs for a page family (core/navigation.ts `kids`): related pages share one sidebar entry and switch here, at the top of each page.
// Remembers the last page used in each family, so the sidebar entry reopens it. Same tabs in both dashboards and in the KILO-Workspace app.
import { Link } from "react-router-dom";
import type { NavEntry } from "../core/navigation";
import { safeHref } from "../lib/safe";
import { Icon } from "./bits";

const KEY = (id: string) => `ga-fam:${id}`;
export function rememberFamily(id: string | undefined, to: string) { if (id && to) try { localStorage.setItem(KEY(id), to); } catch { /* private */ } }
/** Where a family's sidebar entry should go: the page last used in it (if still allowed), else its first page. */
export function familyTarget(f: NavEntry): string {
  if (!f.kids?.length) return f.to;
  try { const t = localStorage.getItem(KEY(f.id || "")); if (t && f.kids.some(k => k.to === t)) return t; } catch { /* private */ }
  return f.kids[0].to;
}

export default function FamilyTabs({ fam, cur }: { fam: NavEntry; cur: string }) {
  if (!fam.kids || fam.kids.length < 2) return null;
  return (
    <nav className="fam-tabs" aria-label={fam.label}>
      <span className="fam-name"><Icon name={fam.icon} size={14} />{fam.label}</span>
      <div className="fam-list" role="tablist">
        {fam.kids.map(k => k.ext
          ? <a key={k.to} href={safeHref(k.to) || undefined} target="_blank" rel="noopener noreferrer" role="tab" aria-selected={false} title={k.tip}>{k.label}<Icon name="external" size={11} /></a>
          : <Link key={k.to} to={k.to} role="tab" aria-selected={k.to === cur} className={k.to === cur ? "on" : ""} title={k.tip} onClick={() => rememberFamily(fam.id, k.to)}>{k.label}{k.badge != null && <i className="fam-n">{k.badge}</i>}</Link>)}
      </div>
    </nav>
  );
}
