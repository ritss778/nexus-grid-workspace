// Extra tools for the Control centre page: pins, view modes, sorting, collapsible groups, usage counts, a live status strip and one-click quick actions.
import AppIcon from "../icons/AppIcon";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Icon } from "./bits";
import { getVisibleAlerts } from "./Notifications";
import { useApp } from "../store";
import "./ccextras.css";

const LS = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const SAVE = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
export type Mode = "grid" | "list" | "big";
export type Sort = "group" | "az" | "used";

export function useCCPrefs() {
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(LS("nexus-cc-pins", "[]")); } catch { return []; } });
  const [mode, setModeS] = useState<Mode>(() => (LS("nexus-cc-mode", "grid") as Mode));
  const [sort, setSortS] = useState<Sort>(() => (LS("nexus-cc-sort", "group") as Sort));
  const [usage, setUsage] = useState<Record<string, number>>(() => { try { return JSON.parse(LS("nexus-cc-usage", "{}")); } catch { return {}; } });
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => { try { return JSON.parse(LS("nexus-cc-collapsed", "{}")); } catch { return {}; } });
  const togglePin = useCallback((k: string) => setPins(p => { const n = p.includes(k) ? p.filter(x => x !== k) : [...p, k]; SAVE("nexus-cc-pins", JSON.stringify(n)); return n; }), []);
  const bump = useCallback((k: string) => setUsage(u => { const n = { ...u, [k]: (u[k] || 0) + 1 }; SAVE("nexus-cc-usage", JSON.stringify(n)); return n; }), []);
  const toggleCollapse = useCallback((g: string) => setCollapsed(c => { const n = { ...c, [g]: !c[g] }; SAVE("nexus-cc-collapsed", JSON.stringify(n)); return n; }), []);
  const collapseAll = useCallback((groups: string[], on: boolean) => setCollapsed(() => { const n: Record<string, boolean> = {}; if (on) groups.forEach(g => { n[g] = true; }); SAVE("nexus-cc-collapsed", JSON.stringify(n)); return n; }), []);
  return { pins, togglePin, mode, setMode: (m: Mode) => { setModeS(m); SAVE("nexus-cc-mode", m); }, sort, setSort: (s: Sort) => { setSortS(s); SAVE("nexus-cc-sort", s); }, usage, bump, collapsed, toggleCollapse, collapseAll };
}

// ----------------------------------------------------------------------------------------------------- live status strip
interface Alerts { items?: { key: string; cat: string; sev: "critical" | "warning" | "info"; title: string; detail: string; rule?: string }[]; counts?: { critical?: number; warning?: number; info?: number }; cats?: Record<string, string>; errors?: string[] }
export function StatusStrip() {
  const { can } = useApp();
  const [a, setA] = useState<Alerts | null>(null), [at, setAt] = useState("");
  const [, setSync] = useState(0);
  useEffect(() => {
    if (!can("feature:alerts")) return;
    let live = true;
    const load = () => api.get<Alerts>("/api/live/alerts").then(d => { if (live) { setA(d); setAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })); } }).catch(() => undefined);
    const onSync = () => setSync(v => v + 1);
    window.addEventListener("ga-notify-sync", onSync);
    load(); const t = setInterval(load, 30000);
    return () => { live = false; clearInterval(t); window.removeEventListener("ga-notify-sync", onSync); };
  }, [can]);
  if (!a) return null;
  const vis = getVisibleAlerts(a as never);
  const c = vis.critical, w = vis.warning, i = vis.info;
  return <div className="cc-strip glass" role="status">
    <span className={"cc-dot " + (c ? "crit" : w ? "warn" : "ok")} />
    <b>{c ? `${c} critical` : w ? "Needs a look" : "All clear"}</b>
    <Link to="/alerts" className="cc-sp crit">{c} critical</Link><Link to="/alerts" className="cc-sp warn">{w} warnings</Link><Link to="/alerts" className="cc-sp info">{i} info</Link>
    <span className="cc-at">checked {at} · refreshes every 30 s</span>
  </div>;
}

// ----------------------------------------------------------------------------------------------------- deep view shortcuts (only console sub-views not already top-level)
interface QA { label: string; icon: string; to: string; need?: string; perm?: string; super?: boolean; hint: string }
const ACTIONS: QA[] = [
  { label: "Run a script on PCs", icon: "terminal", to: "/consoles/mdm?v=run", need: "mdm", hint: "PowerShell on any number of Windows PCs" },
  { label: "Script library", icon: "file-code", to: "/consoles/mdm?v=scripts", need: "mdm", hint: "Ready-made scripts, labelled by type" },
  { label: "AD Users", icon: "users", to: "/consoles/ad?v=users", need: "ad", hint: "Create, reset or inspect Active Directory accounts" },
  { label: "Live GPS Map", icon: "map-pin", to: "/consoles/android?v=locations", need: "android", hint: "Track tablets & vehicles in real time" },
  { label: "Power & Reboot", icon: "power", to: "/consoles/power?v=machines", need: "power", hint: "Start, stop or reboot VMs & hosts" },
  { label: "Web SSH Shell", icon: "terminal", to: "/consoles/terminal?v=targets", need: "terminal", hint: "Browser SSH into Linux hosts" },
  { label: "Firewall Rules", icon: "shield", to: "/consoles/firewall?v=rules", need: "firewall", hint: "Rules, port forwards & DHCP reservations" },
];
export function QuickActions({ onGo }: { onGo?: (to: string) => void }) {
  const { me, can } = useApp();
  const staff = Object.keys(me.consoles || {}).length > 0;
  const list = ACTIONS.filter(a => (a.super ? !!me.user.superadmin : a.perm ? can(a.perm) : a.need ? !!me.consoles?.[a.need] : staff));
  const [open, setOpen] = useState(() => LS("nexus-cc-qa", "1") === "1");
  if (!list.length) return null;
  return <section className="cc-qa">
    <div className="group-title">Quick actions <small>{list.length}</small>
      <button className="cc-mini" onClick={() => { setOpen(o => { SAVE("nexus-cc-qa", o ? "0" : "1"); return !o; }); }}>{open ? "Hide" : "Show"}</button></div>
    {open && <div className="cc-qrow anim-stagger">{list.map(a => <Link key={a.to} to={a.to} className="cc-qbtn" title={a.hint} onClick={() => onGo?.(a.to)}>
      <AppIcon className="qa-ic" id={a.to} label={a.label} icon={a.icon} size={32} /><div><b>{a.label}</b><small>{a.hint}</small></div></Link>)}</div>}
  </section>;
}

// ----------------------------------------------------------------------------------------------------- toolbar: view mode, sort, collapse
export function CCToolbar({ P, groups }: { P: ReturnType<typeof useCCPrefs>; groups: string[] }) {
  const allClosed = groups.length > 0 && groups.every(g => P.collapsed[g]);
  return <div className="cc-tools" role="toolbar" aria-label="Control centre view">
    <div className="cc-seg" role="group" aria-label="Layout">{(["grid", "list", "big"] as Mode[]).map(m => <button key={m} className={P.mode === m ? "on" : ""} onClick={() => P.setMode(m)} aria-pressed={P.mode === m} aria-label={{ grid: "Cards view", list: "Compact list view", big: "Large cards view" }[m]} title={{ grid: "Cards", list: "Compact list", big: "Large cards" }[m]}>
      <Icon name={{ grid: "grid", list: "list", big: "layout-grid" }[m]} size={15} /></button>)}</div>
    <label className="cc-sort">Sort <select value={P.sort} onChange={e => P.setSort(e.target.value as Sort)}><option value="group">By category</option><option value="az">A to Z</option><option value="used">Most used</option></select></label>
    <button className="cc-mini" onClick={() => P.collapseAll(groups, !allClosed)}>{allClosed ? "Expand all" : "Collapse all"}</button>
    <span className="cc-hint"><kbd>/</kbd> search · <kbd>1</kbd>-<kbd>9</kbd> open a pinned one</span>
  </div>;
}
