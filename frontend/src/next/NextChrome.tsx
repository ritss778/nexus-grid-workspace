// The redesigned dashboard's frame (sidebar, top bar, phone bottom bar). Everything it does comes from StudioShell —
// same navigation model, permissions, search, launcher, alerts, quick settings, tours (data-tour anchors) and shortcuts —
// so switching dashboards never loses a feature. Design: design-taste + corporate-trust (see next.css).
import NexusMark from "../icons/NexusMark";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent as RTouch } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Icon } from "../components/bits";
import { Avatar } from "../components/Avatar";
import { MyStatusButton } from "../chat/Status";
import { familyTarget, rememberFamily } from "../components/FamilyTabs";
import { safeHref } from "../lib/safe";
import { OriginMenu, SearchExpand } from "../motion";
import type { NavEntry, NavSection } from "../core/navigation";

export type CreateItem = { to: string; icon: string; label: string };
export type NextCtx = {
  me: { name: string; first: string; role: string; email: string; dept: string; username: string; workspace: string; photo?: string | null };
  pinned: NavEntry[]; sections: NavSection[]; crumbs: string[];
  staff: boolean; crit: number; warn: number; bellCount: number; chatUnread?: number; muted: boolean; dark: boolean; inApp: boolean;
  sideOpen: boolean; mobNav: boolean; setMobNav: (v: boolean) => void; toggleSide: () => void;
  closedSecs: string[]; toggleSec: (id: string) => void;
  create: CreateItem[]; famId: string; famCur: string; personal: NavEntry[];
  openPalette: (q?: string) => void; openLauncher: () => void; openQuick: () => void; lookLabel: string; openBell: () => void; openOverview: () => void;
  flipMode: () => void; startTour: () => void; signOut: () => void;
  notice: ReactNode; musicPill: ReactNode; phoneBtn: ReactNode; pullDown: Record<string, (e: RTouch) => void>;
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

const FAVS_KEY = "ga-nav-favs";
const MAX_FAVS = 8;

function readFavs(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVS_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export default function NextChrome(c: NextCtx) {
  const loc = useLocation();
  const mk = usePop(), um = usePop();
  const [filter, setFilter] = useState("");
  const [topSearch, setTopSearch] = useState("");
  const [favs, setFavs] = useState<string[]>(readFavs);
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);

  const toggleFav = useCallback((to: string) => {
    setFavs(prev => {
      const next = prev.includes(to) ? prev.filter(x => x !== to) : [to, ...prev].slice(0, MAX_FAVS);
      try { localStorage.setItem(FAVS_KEY, JSON.stringify(next)); } catch { /* private */ }
      return next;
    });
  }, []);

  // Permission-safe lookup: only entries currently allowed in c.pinned / c.sections can render as favourites.
  const allowedByRoute = useMemo(() => {
    const m = new Map<string, NavEntry>();
    for (const p of c.pinned) if (!p.ext) m.set(p.to, p);
    for (const s of c.sections) {
      for (const it of s.items) {
        if (it.kids?.length) {
          for (const k of it.kids) if (!k.ext && !m.has(k.to)) m.set(k.to, k);
        } else if (!it.ext && !m.has(it.to)) {
          m.set(it.to, it);
        }
      }
    }
    return m;
  }, [c.pinned, c.sections]);

  const favEntries = useMemo(
    () => favs.map(to => allowedByRoute.get(to)).filter((x): x is NavEntry => !!x),
    [favs, allowedByRoute]
  );

  // Gliding active indicator inside .nx-nav (compositor-only transform: translateY + scaleY)
  useLayoutEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    if (!nav || !pill) return;
    const update = () => {
      const active = nav.querySelector<HTMLElement>(".nx-kid.on, .nx-item.on:not(.in-fam-open)");
      const fallback = active || nav.querySelector<HTMLElement>(".nx-item.on");
      if (!fallback || fallback.offsetParent === null) {
        pill.style.opacity = "0";
        return;
      }
      const nRect = nav.getBoundingClientRect();
      const aRect = fallback.getBoundingClientRect();
      const y = aRect.top - nRect.top + nav.scrollTop;
      const h = Math.max(20, aRect.height - 8);
      pill.style.opacity = "1";
      pill.style.transform = `translate3d(0, ${y + 4}px, 0) scaleY(${h / 24})`;
    };
    update();
    const raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [loc.pathname, loc.search, c.famId, c.famCur, c.closedSecs, filter, favs.length, c.sideOpen]);

  // Smooth 1:1 touch drag-to-close on mobile drawer (no React re-renders per frame)
  const dragRef = useRef<{ id: number; x0: number; y0: number; locked: "" | "h" | "v"; hist: [number, number][] } | null>(null);
  const onDrawerTouchStart = (e: RTouch<HTMLElement>) => {
    if (!c.mobNav || window.innerWidth >= 1024 || !e.touches.length) return;
    const t = e.touches[0];
    dragRef.current = { id: t.identifier, x0: t.clientX, y0: t.clientY, locked: "", hist: [[t.clientX, performance.now()]] };
  };
  const onDrawerTouchMove = (e: RTouch<HTMLElement>) => {
    const d = dragRef.current;
    const side = sideRef.current;
    if (!d || !side) return;
    const t = Array.from(e.touches).find(x => x.identifier === d.id);
    if (!t) return;
    const dx = t.clientX - d.x0;
    const dy = t.clientY - d.y0;
    if (!d.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      d.locked = Math.abs(dx) > Math.abs(dy) && dx < 0 ? "h" : "v";
      if (d.locked === "h") side.style.transition = "none";
    }
    if (d.locked !== "h") return;
    const clampX = Math.min(0, dx);
    side.style.transform = `translate3d(${clampX}px, 0, 0)`;
    if (scrimRef.current) {
      const pct = Math.max(0, 1 + clampX / Math.max(1, side.offsetWidth));
      scrimRef.current.style.transition = "none";
      scrimRef.current.style.opacity = String(pct);
    }
    const now = performance.now();
    d.hist.push([t.clientX, now]);
    if (d.hist.length > 5) d.hist.shift();
  };
  const onDrawerTouchEnd = () => {
    const d = dragRef.current;
    dragRef.current = null;
    const side = sideRef.current;
    const scrim = scrimRef.current;
    if (!d || !side) return;
    if (d.locked !== "h") return;
    const [lastX, lastT] = d.hist[d.hist.length - 1];
    const [firstX, firstT] = d.hist[0];
    const dt = Math.max(1, lastT - firstT);
    const vx = (lastX - firstX) / dt; // px/ms
    const dx = lastX - d.x0;
    const projected = dx + vx * 160;
    side.style.transition = "";
    side.style.transform = "";
    if (scrim) { scrim.style.transition = ""; scrim.style.opacity = ""; }
    if (projected < -85) c.setMobNav(false);
  };

  const fq = filter.trim().toLowerCase();
  const sections = fq ? c.sections.map(s => ({ ...s, items: s.items.filter(i => `${i.label} ${i.tip || ""} ${(i.kids || []).map(k => k.label).join(" ")}`.toLowerCase().includes(fq)) })).filter(s => s.items.length) : c.sections;
  const status = !c.staff ? null : c.crit ? { t: `${c.crit} critical`, k: "crit" } : c.warn ? { t: `${c.warn} warning${c.warn === 1 ? "" : "s"}`, k: "warn" } : { t: "All clear", k: "ok" };

  const pinBtn = (to: string, label: string) => {
    const pinned = favs.includes(to);
    return (
      <button
        type="button"
        className={`nx-pin ${pinned ? "on" : ""}`}
        aria-label={pinned ? `Unpin ${label} from favourites` : `Pin ${label} to favourites`}
        title={pinned ? "Unpin" : "Pin to favourites"}
        onClick={e => { e.preventDefault(); e.stopPropagation(); toggleFav(to); }}
      >
        <Icon name={pinned ? "pin-off" : "pushpin"} size={12} />
      </button>
    );
  };

  const item = (it: NavEntry, size = 16, allowPin = true) => it.kids?.length
    ? <div key={it.id} className={"nx-fam" + (c.famId === it.id ? " open" : "")}>
        <Link to={familyTarget(it)} className={"nx-item" + (c.famId === it.id ? " on in-fam-open" : "")} title={it.tip || it.label} aria-expanded={c.famId === it.id}>
          <Icon name={it.icon} size={size} /><span>{it.label}</span>{it.badge != null ? <em className="nx-badge">{it.badge}</em> : <Icon name={c.famId === it.id ? "chevron-down" : "chevron"} size={12} />}
        </Link>
        {(c.famId === it.id || fq) && <div className="nx-kids">
          {it.kids.filter(k => !fq || `${k.label} ${k.tip || ""} ${it.label}`.toLowerCase().includes(fq)).map(k => k.ext
            ? <a key={k.to} href={safeHref(k.to) || undefined} target="_blank" rel="noopener noreferrer" className="nx-kid">{k.label}<Icon name="external" size={11} /></a>
            : <div key={k.to} className="nx-row-pin">
                <Link to={k.to} className={"nx-kid" + (c.famCur === k.to ? " on" : "")} onClick={() => rememberFamily(it.id, k.to)}><span>{k.label}</span></Link>
                {allowPin && pinBtn(k.to, k.label)}
              </div>)}
        </div>}
      </div>
    : it.ext
    ? <a key={it.to} href={safeHref(it.to) || undefined} target="_blank" rel="noopener noreferrer" className="nx-item" title={it.tip || it.label}><Icon name={it.icon} size={size} /><span>{it.label}</span><Icon name="external" size={12} /></a>
    : <div key={it.to} className="nx-row-pin">
        <NavLink to={it.to} end={it.end} className={({ isActive }) => "nx-item" + (isActive ? " on" : "")} title={it.tip || it.label}>
          <Icon name={it.icon} size={size} /><span>{it.label}</span>{it.badge != null && <em className={`nx-badge ${it.tone || ""}`}>{it.badge}</em>}
        </NavLink>
        {allowPin && pinBtn(it.to, it.label)}
      </div>;

  return (
    <div className={`nx-shell ${c.sideOpen ? "" : "mini"} ${c.mobNav ? "mob-open" : ""}`}>
      {c.mobNav && <div ref={scrimRef} className="nx-scrim" onClick={() => c.setMobNav(false)} />}

      <aside
        ref={sideRef}
        className="nx-side"
        aria-label="Workspace navigation"
        data-tour="sidebar"
        onTouchStart={onDrawerTouchStart}
        onTouchMove={onDrawerTouchMove}
        onTouchEnd={onDrawerTouchEnd}
        onTouchCancel={onDrawerTouchEnd}
      >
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

        <nav ref={navRef} className="nx-nav">
          <div ref={pillRef} className="nx-active-pill" aria-hidden="true" />
          <div className="nx-group">{c.pinned.map(i => item(i, 16, false))}</div>
          {favEntries.length > 0 && !fq && (
            <div className="nx-sec nx-favs">
              <div className="nx-sec-h nx-favs-h"><span>Favourites</span><small>{favEntries.length}</small></div>
              <div className="nx-group">
                {favEntries.map(f => (
                  <div key={`fav:${f.to}`} className="nx-row-pin">
                    <NavLink to={f.to} end={f.end} className={({ isActive }) => "nx-item nx-fav-item" + (isActive ? " on" : "")} title={f.tip || f.label}>
                      <Icon name={f.icon} size={15} /><span>{f.label}</span>
                    </NavLink>
                    {pinBtn(f.to, f.label)}
                  </div>
                ))}
              </div>
            </div>
          )}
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
            <MyStatusButton className="nx-me-status" size={11} up />
            <OriginMenu open={um.open} triggerRef={um.btnRef} className="nx-menu up" role="menu">
              <div className="nx-menu-head"><b>{c.me.name}</b><small>{c.me.email || c.me.username}{c.me.dept ? ` · ${c.me.dept}` : ""}</small></div>
              <Link role="menuitem" to={`/people/${c.me.username}`} onClick={() => um.setOpen(false)}><Icon name="user" size={15} />My profile</Link>
              <Link role="menuitem" to="/my-assets" onClick={() => um.setOpen(false)}><Icon name="laptop" size={15} />My equipment</Link>
              <Link role="menuitem" to="/chat?view=saved" onClick={() => um.setOpen(false)}><Icon name="bookmark" size={15} />Saved messages</Link>
              <Link role="menuitem" to="/chat?view=scheduled" onClick={() => um.setOpen(false)}><Icon name="clock" size={15} />Scheduled messages</Link>
              {c.personal.some(x => x.to === "/billing") && <Link role="menuitem" to="/billing" onClick={() => um.setOpen(false)}><Icon name="phone" size={15} />My phone bill</Link>}
              <Link role="menuitem" to="/settings" onClick={() => um.setOpen(false)}><Icon name="settings" size={15} />Settings</Link>
              <Link role="menuitem" to="/push" onClick={() => um.setOpen(false)}><Icon name="bell" size={15} />Notifications</Link>
              <button type="button" role="menuitem" onClick={() => { um.setOpen(false); c.openQuick(); }}><Icon name="sliders" size={15} />{c.lookLabel}</button>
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
            {c.phoneBtn}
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
            <button type="button" className="nx-ib" data-tour="theme" onClick={c.openQuick} aria-label={c.lookLabel.replace("&", "and")} title={`${c.lookLabel} (Ctrl Shift C)`}><Icon name="sliders" size={17} /></button>
          </div>
        </header>
        {c.notice}
        <main id="st-main" className="nx-main">{c.children}</main>
      </div>

      <nav className="nx-tabbar" aria-label="Quick navigation" data-tour="mobbar">
        <NavLink to="/" end className={({ isActive }) => (isActive ? "on" : "")}><Icon name="home" size={19} /><span>Home</span></NavLink>
        <NavLink to="/today" className={({ isActive }) => (isActive ? "on" : "")}><Icon name="sun" size={19} /><span>Today</span></NavLink>
        <NavLink to="/chat" className={({ isActive }) => "nx-tab-chat" + (isActive ? " on" : "")}>
          <span className="nx-tab-ic"><Icon name="message" size={19} />{!!c.chatUnread && <em className="nx-tab-dot">{c.chatUnread > 99 ? "99+" : c.chatUnread}</em>}</span>
          <span>Chat</span>
        </NavLink>
        <button type="button" onClick={() => c.openPalette()} aria-label="Search"><Icon name="search" size={19} /><span>Search</span></button>
        <button type="button" onClick={() => c.setMobNav(!c.mobNav)} aria-label="Open menu" aria-expanded={c.mobNav}><Icon name="list" size={19} /><span>Menu</span></button>
      </nav>
    </div>
  );
}
