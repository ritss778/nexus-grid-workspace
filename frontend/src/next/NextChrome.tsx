// The redesigned dashboard's frame (sidebar, top bar, phone bottom bar). Everything it does comes from StudioShell —
// same navigation model, permissions, search, launcher, alerts, quick settings, tours (data-tour anchors) and shortcuts —
// so switching dashboards never loses a feature. Design: design-taste + corporate-trust (see next.css).
import NexusMark from "../icons/NexusMark";
import { useEffect, useRef, useState, type ReactNode, type TouchEvent as RTouch } from "react";
import { Link, NavLink } from "react-router-dom";
import { Icon } from "../components/bits";
import { Avatar } from "../components/Avatar";
import { familyTarget, rememberFamily } from "../components/FamilyTabs";
import { safeHref } from "../lib/safe";
import { OriginMenu, SearchExpand } from "../motion";
import type { NavEntry, NavSection } from "../core/navigation";

export type CreateItem = { to: string; icon: string; label: string };
export type NextCtx = {
  me: { name: string; first: string; role: string; email: string; dept: string; username: string; workspace: string; photo?: string | null };
  pinned: NavEntry[]; sections: NavSection[]; crumbs: string[];
  staff: boolean; crit: number; warn: number; bellCount: number; muted: boolean; dark: boolean; inApp: boolean;
  sideOpen: boolean; mobNav: boolean; setMobNav: (v: boolean) => void; toggleSide: () => void;
  closedSecs: string[]; toggleSec: (id: string) => void;
  create: CreateItem[]; famId: string; famCur: string; personal: NavEntry[];
  openPalette: (q?: string) => void; openLauncher: () => void; openQuick: () => void; openBell: () => void; openOverview: () => void;
  flipMode: () => void; startTour: () => void; signOut: () => void;
  notice: ReactNode; musicPill: ReactNode; pullDown: Record<string, (e: RTouch) => void>;
  children: ReactNode;
};

function usePop() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const d = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", d); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", d); document.removeEventListener("keydown", k); };
  }, [open]);
  return { open, setOpen, ref, btnRef };
}

export default function NextChrome(c: NextCtx) {
  const mk = usePop(), um = usePop();
  const [filter, setFilter] = useState("");
  const [topSearch, setTopSearch] = useState("");
  const fq = filter.trim().toLowerCase();
  const sections = fq ? c.sections.map(s => ({ ...s, items: s.items.filter(i => `${i.label} ${i.tip || ""} ${(i.kids || []).map(k => k.label).join(" ")}`.toLowerCase().includes(fq)) })).filter(s => s.items.length) : c.sections;
  const status = !c.staff ? null : c.crit ? { t: `${c.crit} critical`, k: "crit" } : c.warn ? { t: `${c.warn} warning${c.warn === 1 ? "" : "s"}`, k: "warn" } : { t: "All clear", k: "ok" };
  const item = (it: NavEntry, size = 16) => it.kids?.length
    ? <div key={it.id} className={"nx-fam" + (c.famId === it.id ? " open" : "")}>
        <Link to={familyTarget(it)} className={"nx-item" + (c.famId === it.id ? " on" : "")} title={it.tip || it.label} aria-expanded={c.famId === it.id}>
          <Icon name={it.icon} size={size} /><span>{it.label}</span>{it.badge != null ? <em className="nx-badge">{it.badge}</em> : <Icon name={c.famId === it.id ? "chevron-down" : "chevron"} size={12} />}
        </Link>
        {(c.famId === it.id || fq) && <div className="nx-kids">
          {it.kids.filter(k => !fq || `${k.label} ${k.tip || ""} ${it.label}`.toLowerCase().includes(fq)).map(k => k.ext
            ? <a key={k.to} href={safeHref(k.to) || undefined} target="_blank" rel="noopener noreferrer" className="nx-kid">{k.label}<Icon name="external" size={11} /></a>
            : <Link key={k.to} to={k.to} className={"nx-kid" + (c.famCur === k.to ? " on" : "")} onClick={() => rememberFamily(it.id, k.to)}>{k.label}</Link>)}
        </div>}
      </div>
    : it.ext
    ? <a key={it.to} href={safeHref(it.to) || undefined} target="_blank" rel="noopener noreferrer" className="nx-item" title={it.tip || it.label}><Icon name={it.icon} size={size} /><span>{it.label}</span><Icon name="external" size={12} /></a>
    : <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => "nx-item" + (isActive ? " on" : "")} title={it.tip || it.label}>
        <Icon name={it.icon} size={size} /><span>{it.label}</span>{it.badge != null && <em className={`nx-badge ${it.tone || ""}`}>{it.badge}</em>}
      </NavLink>;

  return (
    <div className={`nx-shell ${c.sideOpen ? "" : "mini"} ${c.mobNav ? "mob-open" : ""}`}>
      {c.mobNav && <div className="nx-scrim" onClick={() => c.setMobNav(false)} />}

      <aside className="nx-side" aria-label="Workspace navigation" data-tour="sidebar">
        <div className="nx-brand">
          <Link to="/" className="nx-mark" aria-label="NEXUS-GRID home"><NexusMark size={30} title="NEXUS-GRID" /></Link>
          <div className="nx-brand-t"><b>NEXUS-GRID</b><small>{c.me.workspace}</small></div>
          <button type="button" className="nx-ib nx-collapse" onClick={c.toggleSide} title="Collapse sidebar ( [ )" aria-label="Collapse sidebar"><Icon name="panel-left" size={16} /></button>
        </div>

        <button type="button" className="nx-search" data-tour="omnibar" onClick={() => c.openPalette()} title="Search everything (Ctrl K)">
          <Icon name="search" size={15} /><span>Search or jump to…</span><kbd>Ctrl K</kbd>
        </button>

        <div className="nx-pop-wrap" ref={mk.ref}>
          <button ref={mk.btnRef} type="button" className="nx-create" data-tour="new" onClick={() => mk.setOpen(!mk.open)} aria-expanded={mk.open} aria-haspopup="menu">
            <Icon name="plus" size={15} /><span>Create</span><Icon name="chevron-down" size={13} />
          </button>
          <OriginMenu open={mk.open} triggerRef={mk.btnRef} className="nx-menu" role="menu">
            <div className="nx-menu-h">Create</div>
            {c.create.map(x => <Link key={x.to} role="menuitem" to={x.to} onClick={() => mk.setOpen(false)}><Icon name={x.icon} size={15} />{x.label}</Link>)}
          </OriginMenu>
        </div>

        <nav className="nx-nav">
          <div className="nx-group">{c.pinned.map(i => item(i))}</div>
          <label className="nx-filter"><Icon name="filter" size={13} /><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter menu" aria-label="Filter menu" />{filter && <button type="button" onClick={() => setFilter("")} aria-label="Clear filter">×</button>}</label>
          {sections.map(s => {
            const closed = !fq && c.closedSecs.includes(s.id);
            return <div key={s.id} className="nx-sec">
              <button type="button" className="nx-sec-h" onClick={() => c.toggleSec(s.id)} aria-expanded={!closed}><span>{s.title}</span><Icon name={closed ? "chevron" : "chevron-down"} size={12} /></button>
              {!closed && <div className="nx-group">{s.items.map(i => item(i))}</div>}
            </div>;
          })}
        </nav>

        <div className="nx-foot">
          <div className="nx-pop-wrap" ref={um.ref}>
            <button ref={um.btnRef} type="button" className="nx-me" data-tour="me" onClick={() => um.setOpen(!um.open)} aria-expanded={um.open} aria-haspopup="menu">
              <Avatar name={c.me.name} username={c.me.username} photo={c.me.photo} size={30} round eager />
              <span className="nx-me-t"><b>{c.me.first || c.me.name}</b><small>{c.me.role}</small></span>
              <Icon name="more" size={15} />
            </button>
            <OriginMenu open={um.open} triggerRef={um.btnRef} className="nx-menu up" role="menu">
              <div className="nx-menu-head"><b>{c.me.name}</b><small>{c.me.email || c.me.username}{c.me.dept ? ` · ${c.me.dept}` : ""}</small></div>
              <Link role="menuitem" to={`/people/${c.me.username}`} onClick={() => um.setOpen(false)}><Icon name="user" size={15} />My profile</Link>
              <Link role="menuitem" to="/my-assets" onClick={() => um.setOpen(false)}><Icon name="laptop" size={15} />My equipment</Link>
              {c.personal.some(x => x.to === "/billing") && <Link role="menuitem" to="/billing" onClick={() => um.setOpen(false)}><Icon name="phone" size={15} />My phone bill</Link>}
              <Link role="menuitem" to="/push" onClick={() => um.setOpen(false)}><Icon name="send" size={15} />Phone alerts</Link>
              <button type="button" role="menuitem" onClick={() => { um.setOpen(false); c.openQuick(); }}><Icon name="sliders" size={15} />Appearance &amp; quick settings</button>
              <button type="button" role="menuitem" onClick={() => { um.setOpen(false); c.openOverview(); }}><Icon name="activity" size={15} />Overview drawer</button>
              <button type="button" role="menuitem" onClick={() => { um.setOpen(false); c.startTour(); }}><Icon name="help" size={15} />Take the tour</button>
              <Link role="menuitem" to={`/bugs?from=${encodeURIComponent(location.pathname + location.search)}`} onClick={() => um.setOpen(false)}><Icon name="alert" size={15} />Report a bug</Link>
              <div className="nx-sep" />
              <button type="button" role="menuitem" className="danger" onClick={c.signOut}><Icon name="logout" size={15} />Sign out</button>
            </OriginMenu>
          </div>
        </div>
      </aside>

      <div className="nx-body">
        <header className="nx-top" {...c.pullDown}>
          <button type="button" className="nx-ib nx-menu-btn" onClick={() => c.setMobNav(!c.mobNav)} aria-label="Open menu"><Icon name="panel-left" size={18} /></button>
          {!c.sideOpen && <button type="button" className="nx-ib nx-expand" onClick={c.toggleSide} aria-label="Expand sidebar" title="Expand sidebar ( [ )"><Icon name="panel-right" size={16} /></button>}
          <Link to="/" className="nx-mark sm nx-top-mark" aria-label="NEXUS-GRID home"><NexusMark size={26} title="NEXUS-GRID" /></Link>
          <nav className="nx-crumb" aria-label="Breadcrumb">
            {c.crumbs.map((x, i) => <span key={i}>{i > 0 && <i aria-hidden="true">/</i>}<b className={i === c.crumbs.length - 1 ? "cur" : ""}>{x}</b></span>)}
          </nav>
          <div className="nx-top-r">
            {c.musicPill}
            {status && <button type="button" className={`nx-status ${status.k}`} onClick={c.openOverview} title="Overview ( ] )"><i />{status.t}</button>}
            <SearchExpand
              value={topSearch}
              onChange={setTopSearch}
              placeholder="Search or jump to…"
              ariaLabel="Search"
              hint="palette"
              onSubmit={val => {
                c.openPalette(val.trim());
                setTopSearch("");
              }}
            />
            {c.inApp && <button type="button" className="nx-ib" onClick={c.openQuick} aria-label="Quick settings"><Icon name="settings" size={17} /></button>}
            <button type="button" className="nx-ib" data-tour="launcher" onClick={c.openLauncher} title="All apps (Ctrl Space)" aria-label="All apps"><Icon name="grid" size={17} /></button>
            <button type="button" className={`nx-ib nx-bell ${c.crit ? "crit" : c.warn ? "warn" : ""}`} data-tour="bell" onClick={c.openBell} aria-label={`Notifications${c.bellCount ? `, ${c.bellCount}` : ""}`} title={c.muted ? "Notifications muted (Shift M)" : "Notifications"}>
              <Icon name={c.muted ? "bell-off" : "bell"} size={17} />{c.bellCount > 0 && <em>{c.bellCount > 99 ? "99+" : c.bellCount}</em>}
            </button>
            <button type="button" className="nx-ib" onClick={c.flipMode} aria-label="Toggle Light/Dark Mode" title={c.dark ? "Light mode" : "Dark mode"}><Icon name={c.dark ? "sun" : "moon"} size={17} /></button>
            <button type="button" className="nx-ib" data-tour="theme" onClick={c.openQuick} aria-label="Appearance and quick settings" title="Appearance & quick settings (Ctrl Shift C)"><Icon name="sliders" size={17} /></button>
          </div>
        </header>
        {c.notice}
        <main id="st-main" className="nx-main">{c.children}</main>
      </div>

      <nav className="nx-tabbar" aria-label="Quick navigation" data-tour="mobbar">
        <NavLink to="/" end className={({ isActive }) => (isActive ? "on" : "")}><Icon name="home" size={19} /><span>Home</span></NavLink>
        <NavLink to="/today" className={({ isActive }) => (isActive ? "on" : "")}><Icon name="sun" size={19} /><span>Today</span></NavLink>
        <button type="button" onClick={() => c.openPalette()}><Icon name="search" size={19} /><span>Search</span></button>
        <NavLink to="/inbox" className={({ isActive }) => (isActive ? "on" : "")}><Icon name="inbox" size={19} /><span>Inbox</span></NavLink>
        <button type="button" onClick={() => c.setMobNav(!c.mobNav)}><Icon name="list" size={19} /><span>Menu</span></button>
      </nav>
    </div>
  );
}
