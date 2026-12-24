import type { TouchEvent as ReactTouchEvent } from "react";
import { inLauncher, inPlainApp, maybeNative, onLauncherEvent } from "../lib/launcher";
import { markTourSeen, startTour, tourSeen } from "../lib/tours";
import { safeHref } from "../lib/safe";
import NextChrome, { type CreateItem } from "../next/NextChrome";

/** Pull down on the top bar (inside the KILO-Workspace app) opens quick settings - the phone's own pull-down can be switched off by IT. */
function pullDown(open: () => void) {
  let y0 = -1, x0 = 0;
  return {
    onTouchStart: (e: ReactTouchEvent) => { if (!e.touches.length) return; y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; },
    onTouchMove: (e: ReactTouchEvent) => {
      if (y0 < 0 || !e.touches.length) return;
      const dy = e.touches[0].clientY - y0, dx = Math.abs(e.touches[0].clientX - x0);
      if (dy > 48 && dy > dx * 1.5) { y0 = -1; open(); }
    },
    onTouchEnd: () => { y0 = -1; },
  };
}
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { api, inApp } from "../api";
import { CONSOLE_META } from "../consoles/meta";
import { breadcrumbFor, buildNavigation, familyFor } from "../core/navigation";
import FamilyTabs, { rememberFamily } from "./FamilyTabs";
import {
  applyThemeTokens,
  getLocalVisualPrefs,
  presetById,
  saveLocalVisualPrefs,
} from "../core/themes";
import { installBridge, publishAlerts } from "../legacy/bridge";
import { isMusicAllowedUser } from "../lib/musicAllow";
import { dndSummaryText, getVisibleAlerts, isNotifyMutedNow, readNotifyState, saveNotifyState, useNotices } from "../lib/notifyState";
import { trackRecentPlace } from "../lib/recentPlaces";
import { useApp, usePoll } from "../store";
import type { Alerts } from "../types";
import { APPS } from "./appwin";
import { Icon } from "./bits";
import ContextMenu from "./ContextMenu";
import type { LConsole, LItem } from "./Launcher";
import LiveWallpaper from "./LiveWallpaper";
import { useNotificationWatcher } from "./NotifyWatcher";
import { Safe, useWindow, WindowHost } from "./ui";
import { useChat } from "../chat/ChatStore";
import { phone } from "../lib/phone";
import { usePhone } from "../lib/usePhone";
const CallLayer = lazy(() => import("../chat/CallLayer"));
const QuickReply = lazy(() => import("../chat/QuickReply"));
const Softphone = lazy(() => import("./Softphone"));

const ControlCentre = lazy(() => import("./ControlCentre"));
const Extras = lazy(() => import("./Extras"));
const Launcher = lazy(() => import("./Launcher"));
const MusicPlayer = lazy(() => import("./MusicPlayer"));
const MusicTopbarPill = lazy(() => import("./MusicPlayer").then(m => ({ default: m.MusicTopbarPill })));
const NotifyAsk = lazy(() => import("./NotifyAsk").then(m => ({ default: m.NotifyAsk })));
const NoticePopups = lazy(() => import("./NoticePopups").then(m => ({ default: m.NoticePopups })));
const Kilo = lazy(() => import("./kilo/Kilo"));
const Notifications = lazy(() => import("./Notifications"));
const OverviewDrawer = lazy(() => import("./OverviewDrawer"));
import Palette from "./Palette";
const Shortcuts = lazy(() => import("./Shortcuts"));

export default function StudioShell() {
  const { me, can, theme, toast } = useApp();
  const nav = useNavigate();
  const loc = useLocation();
  const { open: openWin } = useWindow();

  const staff = can("feature:estate") || Object.keys(me.consoles).length > 0;
  const alerts = usePoll<Alerts>(can("feature:alerts") ? "/api/live/alerts" : null, 45000).data;
  const unread = useNotices().data?.unread || 0;
  const chatCtx = useChat();
  const chatUnread = chatCtx?.unread || 0;
  const inCall = !!chatCtx?.active, ringing = !!chatCtx?.incoming;
  const phoneLine = usePhone(), [phoneOpen, setPhoneOpen] = useState(false);
  useEffect(() => {                                 // the phone line signs in a moment after the page, so it never slows the first view
    const id = window.setTimeout(() => phone.start(), 3500);
    const open = () => setPhoneOpen(true);
    window.addEventListener("nexus-phone-open", open);
    return () => { clearTimeout(id); window.removeEventListener("nexus-phone-open", open); };
  }, []);
  const [hasLine, setHasLine] = useState(false);

  const [sideOpen, setSideOpen] = useState(() => {
    try { return localStorage.getItem("ga-st-side") !== "0"; } catch { return true; }
  });
  const [mobNav, setMobNav] = useState(false);
  const [closedSecs, setClosedSecs] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("ga-st-closed") || "[]");
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    } catch { return []; }
  });

  const [presetMode, setPresetMode] = useState<"light" | "dark">(
    () => presetById(getLocalVisualPrefs().presetId).mode
  );
  const [pal, setPal] = useState(false);
  const [palQuery, setPalQuery] = useState("");
  const [launch, setLaunch] = useState(false);
  const [cc, setCc] = useState(false);
  useEffect(() => onLauncherEvent("open-quick-settings", () => setCc(true)), []);
  const [bell, setBell] = useState(false);
  const [tel, setTel] = useState(false);
  const [notifyMuted, setNotifyMuted] = useState(() => isNotifyMutedNow());
  const [notifyVer, setNotifyVer] = useState(0);
  const [dismissedNotice, setDismissedNotice] = useState<string>(() => {
    try { return localStorage.getItem("ga-notice-x") || ""; } catch { return ""; }
  });


  // Sync visual theme tokens & document appearance
  useEffect(() => {
    applyThemeTokens(getLocalVisualPrefs(), { accent: theme.accent, accent2: theme.accent2 });
    const onApp = () => {
      setPresetMode(presetById(getLocalVisualPrefs().presetId).mode);
    };
    window.addEventListener("ga-appearance", onApp);
    return () => window.removeEventListener("ga-appearance", onApp);
  }, [theme.accent, theme.accent2]);

  // Sync DND/mute & visible dismissed/snoozed bell state live (only re-render when signature changes)
  const notifySigRef = useRef("");
  useEffect(() => {
    const sigOf = () => {
      const m = isNotifyMutedNow();
      const s = readNotifyState();
      return `${m}|${Object.keys(s.snooze).length}|${Object.keys(s.dismiss).length}|${Object.keys(s.muteRule).length}|${Object.keys(s.muteCat).length}`;
    };
    notifySigRef.current = sigOf();
    const syncMute = (force?: Event) => {
      if (document.hidden && !force) return;
      const nextSig = sigOf();
      if (!force && nextSig === notifySigRef.current) return;
      notifySigRef.current = nextSig;
      setNotifyMuted(isNotifyMutedNow());
      setNotifyVer(v => v + 1);
    };
    window.addEventListener("ga-notify-sync", syncMute);
    const id = setInterval(() => syncMute(), 5000);
    return () => {
      window.removeEventListener("ga-notify-sync", syncMute);
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    api.get<{ lines?: unknown[] }>("/api/billing/mine").then(d => setHasLine((d?.lines?.length || 0) > 0)).catch(() => undefined);
  }, []);

  const navModel = useMemo(
    () => buildNavigation({ me, can, unread, hasLine, chatUnread }),
    [me, can, unread, hasLine, chatUnread]
  );

  // the page family the open page belongs to (its pages show as tabs at the top; the sidebar entry remembers the last one used)
  const famHit = useMemo(() => familyFor(navModel.sections, loc.pathname, loc.search), [navModel.sections, loc.pathname, loc.search]);
  useEffect(() => { if (famHit?.cur) rememberFamily(famHit.fam.id, famHit.cur); }, [famHit]);
  // keep the open page's entry in view in the sidebar (desktop only: on phones the menu is a closed drawer)
  useEffect(() => {
    if (window.innerWidth < 1024) return;
    const t = window.setTimeout(() => document.querySelector<HTMLElement>(".nx-nav .nx-item.on, .st-rail-scroll .st-nav-item.on")?.scrollIntoView({ block: "nearest" }), 60);
    return () => window.clearTimeout(t);
  }, [loc.pathname, loc.search]);

  const lxConsolesAll: LConsole[] = useMemo(
    () =>
      Object.keys(me.consoles)
        .filter(k => CONSOLE_META[k])
        .map(k => ({
          key: k,
          title: CONSOLE_META[k].title,
          sub: CONSOLE_META[k].sub,
          icon: CONSOLE_META[k].icon,
          color: CONSOLE_META[k].color,
          group: CONSOLE_META[k].group || "",
        })),
    [me.consoles]
  );

  useEffect(() => {
    window.NEXUS_INAPP = inApp;
    installBridge(me, to => nav(to), (url, title) => openWin(inApp(url), title));
    window.GA_PAL = (o: boolean) => { setPalQuery(""); setPal(o !== false); };
    // the KILO-Workspace app's profile menu switches dashboards through this (and reads which one is on)
    (window as unknown as { GA_UI?: unknown }).GA_UI = { get: () => "next", set: () => undefined };   // one design since 30 Nov; older app versions still call set()
    // Populate window.GA_NAV so AppCentre, Launcher, and ContextMenu work everywhere in Studio mode
    (window as unknown as { GA_NAV?: unknown }).GA_NAV = {
      items: () => navModel.launcherItems,
      // for the KILO-Workspace app's native top bar, menu and search (same sections, badges and permissions as this sidebar)
      sections: () => [{ id: "pinned", title: "", items: navModel.pinned }, ...navModel.sections],
      search: () => navModel.searchEntries,
      // page families for the KILO-Workspace app: its side menu groups them and its native screens show the same tabs
      families: () => navModel.sections.flatMap(sec => sec.items.filter(i => i.kids?.length).map(f => ({ id: f.id, label: f.label, icon: f.icon, section: sec.title, match: f.match || [],
        kids: (f.kids || []).map(k => ({ to: k.to, label: k.label, icon: k.icon, ext: !!k.ext })) }))),
      consoles: () => lxConsolesAll,
      go: (id: string) => {
        if (id.startsWith("ext:")) { const u = safeHref(id.slice(4)); if (u) window.open(u, "_blank", "noopener,noreferrer"); }
        else nav(id);
      },
    };
  }, [me, nav, openWin, navModel.launcherItems, navModel.pinned, navModel.sections, navModel.searchEntries, lxConsolesAll]);

  const navSectionsRef = useRef(navModel.sections);
  navSectionsRef.current = navModel.sections;
  const tabsRef = useRef(me.layout.tabs);
  tabsRef.current = me.layout.tabs;

  // Track recent destinations & scroll main pane on route change (never on background badge/unread updates)
  useEffect(() => {
    setMobNav(false);
    document.getElementById("st-main")?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
    maybeNative(loc.pathname);              // KILO-Workspace: pages already migrated open as native screens
    // guided tours: any address with ?tour=<name> starts that tour once the page has drawn (the parameter is then removed)
    let tourTimer = 0;
    const want = new URLSearchParams(loc.search).get("tour");
    if (want) {
      const sp = new URLSearchParams(loc.search); sp.delete("tour");
      nav({ pathname: loc.pathname, search: sp.toString() ? `?${sp}` : "" }, { replace: true });
      tourTimer = window.setTimeout(() => { void startTour(want); }, 900);
    } else if (loc.pathname === "/" && !inLauncher() && !tourSeen("home")) {
      // first visit to Home on this browser: offer the tour once (never forced)
      markTourSeen("home");
      tourTimer = window.setTimeout(() => toast("New here? Take a one-minute tour of the dashboard.", { label: "Start tour", run: () => { void startTour("home"); } }), 2500);
    }
    const crumbs = breadcrumbFor(loc.pathname, loc.search, tabsRef.current, navSectionsRef.current);
    const label = crumbs[crumbs.length - 1] || "Home";
    if (loc.pathname !== "/") {
      trackRecentPlace(loc.pathname + loc.search, label, loc.pathname.startsWith("/consoles/") ? "layout-grid" : "chevron");
    }
    return () => { if (tourTimer) window.clearTimeout(tourTimer); };
  }, [loc.pathname, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global keyboard shortcuts (Ctrl+K, Ctrl+Space, Ctrl+Shift+C, [, ], Shift+M)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      const typing = /INPUT|TEXTAREA|SELECT/.test(tag) || !!(e.target as HTMLElement | null)?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalQuery("");
        setPal(v => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
        e.preventDefault();
        setLaunch(v => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setCc(v => !v);
      } else if (e.key === "Escape") {
        setMobNav(false);
      } else if (!typing && e.key === "[") {
        setSideOpen(s => { try { localStorage.setItem("ga-st-side", s ? "0" : "1"); } catch { /* private */ } return !s; });
      } else if (!typing && e.key === "]") {
        setTel(s => !s);
      } else if (!typing && e.key === "M" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const st = readNotifyState();
        const curMuted = isNotifyMutedNow(st);
        st.dnd = curMuted ? 0 : Date.now() + 3600e3;
        saveNotifyState(st);
        toast(isNotifyMutedNow(st) ? `Notifications muted ${dndSummaryText(st)}` : "Notifications back on");
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [toast]);


  useEffect(() => {
    const t = (e: Event) => toast(String((e as CustomEvent).detail));
    window.addEventListener("nexus-toast", t);
    return () => window.removeEventListener("nexus-toast", t);
  }, [toast]);

  useEffect(() => {
    if (alerts) publishAlerts(alerts);
  }, [alerts]);

  const { ToastOverlay } = useNotificationWatcher(alerts || null, () => setBell(true));

  const toggleSide = () => {
    setSideOpen(s => {
      const n = !s;
      try { localStorage.setItem("ga-st-side", n ? "1" : "0"); } catch { /* private */ }
      return n;
    });
  };

  const toggleSec = (id: string) => {
    setClosedSecs(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      try { localStorage.setItem("ga-st-closed", JSON.stringify(next)); } catch { /* private */ }
      return next;
    });
  };

  const quickFlipMode = () => {
    const next = presetMode === "light" ? "dark" : "light";
    saveLocalVisualPrefs({ presetId: next });
  };


  const visibleAlerts = useMemo(() => {
    void notifyVer;
    return getVisibleAlerts(alerts);
  }, [alerts, notifyVer]);
  const critN = visibleAlerts.critical;
  const warnN = visibleAlerts.warning;
  const totalAlertN = visibleAlerts.total;
  useEffect(() => { (window as unknown as { GA_BELL?: unknown }).GA_BELL = { n: totalAlertN || unread, crit: critN, warn: warnN, unread }; }, [totalAlertN, critN, warnN, unread]);
  const crumbs = breadcrumbFor(loc.pathname, loc.search, me.layout.tabs, navModel.sections);

  const staffApps = me.user.superadmin || ["admin", "siteadmin", "viewer"].includes(me.user.role);
  const lxApps = APPS.filter(x => staffApps || !x.admin);

  const noticeText = me.notice || "";
  const showNotice = Boolean(noticeText && noticeText !== dismissedNotice);

  const createItems: CreateItem[] = navModel.createItems;

  const signOut = async () => {
    await api.post("/auth/logout").catch(() => undefined);
    location.href = "/signin?bye=1";
  };

  const musicAllowed = isMusicAllowedUser(me.user.username);

  return (
    <WindowHost>
      <LiveWallpaper />
      {(inCall || ringing) && <Suspense fallback={null}><CallLayer /></Suspense>}
      {(phoneOpen || phoneLine.calls.length > 0) && <Suspense fallback={null}><Softphone open={phoneOpen} onClose={() => setPhoneOpen(false)} /></Suspense>}
      {chatCtx?.lastIncoming && !loc.pathname.startsWith("/chat") && <Suspense fallback={null}><QuickReply /></Suspense>}
      <Suspense fallback={null}>
        <NoticePopups />
        <NotifyAsk />
        <Kilo />
        <Shortcuts />
        <Extras />
        {musicAllowed && <MusicPlayer />}
      </Suspense>
      <ContextMenu />
      {ToastOverlay}

        <NextChrome
          me={{ name: me.user.name, first: me.user.first_name || "", role: me.user.role_label || "", email: me.user.email || "", dept: me.user.department_name || "", username: me.user.username, workspace: me.layout.name || "Workspace" , photo: me.user.photo}}
          pinned={navModel.pinned} sections={navModel.sections} crumbs={crumbs}
          staff={staff} crit={critN} warn={warnN} bellCount={totalAlertN || unread} chatUnread={chatUnread} muted={notifyMuted} dark={presetMode === "dark"} inApp={inLauncher() && !inPlainApp()} lookLabel={inPlainApp() ? "Appearance" : "Appearance & quick settings"}
          sideOpen={sideOpen} mobNav={mobNav} setMobNav={setMobNav} toggleSide={toggleSide} closedSecs={closedSecs} toggleSec={toggleSec}
          create={createItems} famId={famHit?.fam.id || ""} famCur={famHit?.cur || ""} personal={navModel.personal}
          openPalette={(q?: string) => { setPalQuery(typeof q === "string" ? q : ""); setPal(true); }} openLauncher={() => setLaunch(true)} openQuick={() => setCc(true)} openBell={() => setBell(true)} openOverview={() => setTel(true)}
          flipMode={quickFlipMode} startTour={() => nav("/?tour=home")} signOut={signOut}
          phoneBtn={
            <button type="button" className={`nx-ib nx-phone ${phoneLine.status === "ready" ? "on" : ""}`} onClick={() => setPhoneOpen(true)} title={phoneLine.status === "ready" ? `Phone (your number is ${phoneLine.line})` : "Phone"}
              aria-label={phoneLine.status === "ready" ? `Phone, ready, your number is ${phoneLine.line}` : "Phone"}><Icon name="phone" size={16} /></button>
          }
          musicPill={musicAllowed ? <Suspense fallback={null}><MusicTopbarPill /></Suspense> : null} pullDown={inLauncher() && !inPlainApp() ? pullDown(() => setCc(true)) : {}}
          notice={showNotice ? (
            <div className="nx-notice" role="status">
              <Icon name="alert" size={15} /><b>Notice from IT</b><span>{noticeText}</span>
              <button type="button" className="nx-ib" onClick={() => { setDismissedNotice(noticeText); try { localStorage.setItem("ga-notice-x", noticeText); } catch { /* private */ } }} aria-label="Hide notice"><Icon name="x" size={13} /></button>
            </div>
          ) : null}
        >
          <div key={loc.pathname} className="nx-page">
            {famHit && <FamilyTabs fam={famHit.fam} cur={famHit.cur} />}
            <Safe label="This page">
              <Outlet context={{ alerts }} />
            </Safe>
          </div>
        </NextChrome>

      {pal && <Palette initialQuery={palQuery} onClose={() => { setPal(false); setPalQuery(""); }} />}
      <Suspense fallback={null}>
        {launch && (
          <Launcher
            items={navModel.launcherItems as LItem[]}
            consoles={lxConsolesAll}
            apps={lxApps}
            onGo={id => {
              if (id.startsWith("ext:")) { const u = safeHref(id.slice(4)); if (u) window.open(u, "_blank", "noopener,noreferrer"); }
              else nav(id);
            }}
            onClose={() => setLaunch(false)}
          />
        )}
        {cc && <ControlCentre onClose={() => setCc(false)} />}
        {bell && <Notifications alerts={alerts} onClose={() => setBell(false)} />}
        {tel && (
          <OverviewDrawer
            alerts={alerts}
            onOpenNotifications={() => {
              setTel(false);
              setBell(true);
            }}
            onClose={() => setTel(false)}
          />
        )}
      </Suspense>
    </WindowHost>
  );
}
