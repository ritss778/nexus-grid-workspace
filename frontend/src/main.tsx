import NexusMark from "./icons/NexusMark";
import React, { lazy, Suspense, useEffect } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { openKilo } from "./components/kilo/bus";
import StudioShell from "./components/StudioShell";
import { ChatProvider } from "./chat/ChatStore";
import { Icon } from "./components/bits";
import { Skeleton } from "./components/ui";
import Home from "./pages/Home";
import { SignIn } from "./pages/Misc";
import { AppProvider, useApp } from "./store";
import "./styles.css";
import "./polish.css";
import "./perf.css";
import "./polish2.css";
import "./gl3d-mode.css";
import "./chartpop.css";
import "./studio.css";
import "./adaptive.css";
import "./unify.css";
import "./next/next.css";          // the redesigned dashboard; inert unless <html data-ui="next">
import "./polish3.css";           // motion/UX polish (Claude + Antigravity, 15 Dec 2026) — last so it wins
import "./polish4.css";           // 20 Dec 2026 visual layer: colour tokens, readable glass, motion — after polish3 so it wins
import "./motion/motion.css";     // 10 high-craft interactions (shared library)
import "./motion/fluid.css";      // 21 Dec 2026 Apple fluid layer: sheets, materials, type, accessibility — last
import { installMotion } from "./motion";
installMotion();
import "./lib/uimode";            // sets <html data-ui> before the first paint
import { installChartPop } from "./lib/chartpop";
installChartPop();
import { installTvScroll } from "./lib/tvscroll";
installTvScroll();
import { install3D } from "./lib/mode3d";
install3D();
import { applyThemeTokens, getLocalVisualPrefs } from "./core/themes";
// The classic "legacy frame" shell was retired on 28 Nov 2026: everyone uses the Studio shell; old ?shell=legacy links and saved choices are ignored.
try { localStorage.removeItem("ga-shell"); } catch { /* private */ }
document.documentElement.classList.add("st-studio");
applyThemeTokens(getLocalVisualPrefs());
import { startLauncherBridge } from "./lib/launcher";
startLauncherBridge();
import { installAdaptive } from "./lib/adaptive";
installAdaptive();
import { installTabScroll } from "./lib/tabscroll";
installTabScroll();

// After a deploy an open tab may ask for a file that changed: reload once instead of leaving a blank page.
function reloadOnce() {
  try { const t = +(sessionStorage.getItem("nexus-reloaded") || 0); if (Date.now() - t < 30000) return; sessionStorage.setItem("nexus-reloaded", String(Date.now())); } catch { /* private */ }
  location.reload();
}
addEventListener("vite:preloadError", e => { e.preventDefault(); reloadOnce(); });
const retry = <T,>(f: () => Promise<T>) => () => f().catch(err => { reloadOnce(); throw err; });

// every page beyond Home loads only when it is opened
const TabPage = lazy(retry(() => import("./pages/TabPage")));
const Admin = lazy(retry(() => import("./pages/admin/Admin")));
const Console = lazy(retry(() => import("./consoles/Console")));
const HrUpdate = lazy(retry(() => import("./pages/HrUpdate")));
const UnifiedMdm = lazy(retry(() => import("./pages/UnifiedMdm")));
const WinUpdates = lazy(retry(() => import("./pages/WinUpdates")));

/** Redirect that keeps the old link's query (?v=history&device=…) and adds the new tab parameters. */
function KeepQuery({ to, add }: { to: string; add: string }) {
  const { search } = useLocation();
  const q = new URLSearchParams(search);
  new URLSearchParams(add).forEach((v, k) => q.set(k, v));
  return <Navigate to={`${to}?${q}`} replace />;
}
const Tickets = lazy(retry(() => import("./pages/Tickets")));
const ControlHub = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.ControlHub }))));
const Erp = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.Erp }))));
const Downloads = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.Downloads }))));
const Cctv = lazy(retry(() => import("./pages/Cctv")));
const Explorer = lazy(retry(() => import("./pages/Files")));
const Guides = lazy(retry(() => import("./pages/Guides")));
const Onboarding = lazy(retry(() => import("./pages/Onboarding")));
const Sites = lazy(retry(() => import("./pages/Sites")));
const Billing = lazy(retry(() => import("./pages/Billing")));
const AssetConfirm = lazy(retry(() => import("./pages/AssetConfirm")));
const MyAssets = lazy(retry(() => import("./pages/AssetConfirm").then(m => ({ default: m.MyAssets }))));
const Inbox = lazy(retry(() => import("./components/Inbox")));
const People = lazy(retry(() => import("./pages/People")));
const Devices = lazy(retry(() => import("./pages/Devices")));
const Birthdays = lazy(retry(() => import("./pages/Birthdays")));
const Bugs = lazy(retry(() => import("./pages/Bugs")));
const Reliability = lazy(retry(() => import("./pages/Reliability")));
const Push = lazy(retry(() => import("./pages/Push")));
const Settings = lazy(retry(() => import("./pages/Settings")));
const Speed = lazy(retry(() => import("./pages/Speed")));
const Translate = lazy(retry(() => import("./pages/Translate")));
const Chat = lazy(retry(() => import("./pages/Chat")));
const Bookings = lazy(retry(() => import("./pages/Bookings")));
const Leave = lazy(retry(() => import("./pages/Leave")));
// "Ask NEXUS-GRID AI" was replaced by KILO (components/kilo): old /ask links open KILO's chat instead
function AskRedirect() {
  const [sp] = useSearchParams();
  useEffect(() => { const q = sp.get("q") || undefined; setTimeout(() => openKilo("chat", q), 600); }, [sp]);
  return <Navigate to="/" replace />;
}
const Status = lazy(retry(() => import("./pages/Status")));
const Automations = lazy(retry(() => import("./pages/Automations")));
const Incidents = lazy(retry(() => import("./pages/Incidents")));
const Toolbox = lazy(retry(() => import("./pages/Toolbox")));
const Documents = lazy(retry(() => import("./pages/Documents")));
const OfficeEditor = lazy(retry(() => import("./pages/OfficeEditor")));
const Gateway = lazy(retry(() => import("./pages/Gateway")));
const Tasks = lazy(retry(() => import("./pages/Tasks")));
const Ecosystem = lazy(retry(() => import("./pages/Ecosystem")));
const Wiki = lazy(retry(() => import("./pages/Wiki")));
const Sso = lazy(retry(() => import("./pages/Sso")));
const Logs = lazy(retry(() => import("./pages/Logs")));
const Maintenance = lazy(retry(() => import("./pages/Maintenance")));
const Runbooks = lazy(retry(() => import("./pages/Runbooks")));
const EstateReport = lazy(retry(() => import("./pages/EstateReport")));
const Checklist = lazy(retry(() => import("./pages/Checklist")));
const Capacity = lazy(retry(() => import("./pages/Capacity")));
const InfraMap = lazy(retry(() => import("./pages/InfraMap")));
const Infra3D = lazy(retry(() => import("./pages/Infra3D")));
const ExecutiveOverview = lazy(retry(() => import("./pages/Enterprise").then(x => ({ default: x.ExecutiveOverview }))));
const ComplianceCenter = lazy(retry(() => import("./pages/Enterprise").then(x => ({ default: x.ComplianceCenter }))));
const AlertsCenter = lazy(retry(() => import("./pages/Enterprise").then(x => ({ default: x.AlertsCenter }))));
const Visitors = lazy(retry(() => import("./pages/Visitors")));
const Notes = lazy(retry(() => import("./pages/Notes")));
const AppCenter = lazy(retry(() => import("./pages/AppCenter")));
const Policies = lazy(retry(() => import("./pages/Policies")));
const Suggestions = lazy(retry(() => import("./pages/Suggestions")));
const CalendarPage = lazy(retry(() => import("./pages/Calendar")));
const Today = lazy(retry(() => import("./pages/Today")));
const Polls = lazy(retry(() => import("./pages/Polls")));
const Kudos = lazy(retry(() => import("./pages/Kudos")));
const Canteen = lazy(retry(() => import("./pages/Canteen")));
const Emergency = lazy(retry(() => import("./pages/Emergency")));
const Market = lazy(retry(() => import("./pages/Market")));
const Jobs = lazy(retry(() => import("./pages/Jobs")));
const Reviews = lazy(retry(() => import("./pages/Reviews")));
const OneOnOnes = lazy(retry(() => import("./pages/OneOnOnes")));
const Skills = lazy(retry(() => import("./pages/Skills")));
const Governance = lazy(retry(() => import("./pages/Governance")));
const ItOps = lazy(retry(() => import("./pages/ItOps")));
const Ideas = lazy(retry(() => import("./pages/Ideas")));
const Pulse = lazy(retry(() => import("./pages/Pulse")));
const Progress = lazy(retry(() => import("./pages/Progress")));
const Rewards = lazy(retry(() => import("./pages/Rewards")));
const Soc = lazy(retry(() => import("./pages/Soc")));
const Daily = lazy(retry(() => import("./pages/Daily")));
const WarRoom = lazy(retry(() => import("./pages/WarRoom")));
const Wallboard = lazy(retry(() => import("./pages/Wallboard")));
const Workspaces = lazy(retry(() => import("./pages/Workspaces")));
const Lockout = lazy(retry(() => import("./pages/Lockout")));
const Offboarding = lazy(retry(() => import("./pages/Offboarding")));
const Announcements = lazy(retry(() => import("./pages/Announcements")));
const Links = lazy(retry(() => import("./pages/Links")));
const Store = lazy(retry(() => import("./pages/Store")));
const DataExplorer = lazy(retry(() => import("./pages/DataExplorer")));
import { installTilt } from "./components/fx";
installTilt();
const TaskManager = lazy(retry(() => import("./pages/TaskManager")));
const AndroidApps = lazy(retry(() => import("./pages/AndroidApps")));
const Requests = lazy(retry(() => import("./pages/Requests")));
const RequestDetail = lazy(retry(() => import("./pages/RequestDetail")));
const MyHr = lazy(retry(() => import("./pages/MyHr")));
const Attendance = lazy(retry(() => import("./pages/Attendance")));
const Team = lazy(retry(() => import("./pages/Team")));
const HrDesk = lazy(retry(() => import("./pages/HrDesk")));
const Expiry = lazy(retry(() => import("./pages/Expiry")));
const Training = lazy(retry(() => import("./pages/Training")));
const Meetings = lazy(retry(() => import("./pages/Meetings")));
const Fleet = lazy(retry(() => import("./pages/Fleet")));
const Travel = lazy(retry(() => import("./pages/Travel")));
const Shift = lazy(retry(() => import("./pages/Shift")));
const Stores = lazy(retry(() => import("./pages/Stores")));
const ItAssets = lazy(retry(() => import("./pages/ItAssets")));
const Workflows = lazy(retry(() => import("./pages/admin/Workflows")));

type GuardRule = { area?: string | string[]; staff?: boolean; su?: boolean; hr?: boolean };  // su = superadmins only (no other rule matches)
// Pages whose data the server only gives to some people: show a clear "not part of your access" page instead of empty cards.
// (The server still decides; this mirrors its rules so nobody waits on skeletons that will never fill.)
function Guard({ area, staff, hr, children }: GuardRule & { children: JSX.Element }) {
  const { me, can } = useApp();
  const u = me.user;
  const isStaff = u.superadmin || ["admin", "siteadmin", "viewer", "it"].includes(u.role) || can("feature:estate") || Object.keys(me.consoles || {}).length > 0;
  const areas = area === undefined ? [] : Array.isArray(area) ? area : [area];
  const ok = u.superadmin || areas.some(a => can(a)) || (!!staff && isStaff) || (!!hr && Boolean((u as unknown as { hr?: boolean }).hr));
  if (ok) return children;
  return (
    <div className="page"><div className="glass empty" style={{ padding: 32, textAlign: "center" }}>
      <b style={{ fontSize: 17 }}>This page is not part of your access</b>
      <p className="faint" style={{ margin: "8px 0 14px" }}>Access follows your Active Directory groups. If you need it, ask IT to add you to the right group — nothing is wrong with your sign-in.</p>
      <Link className="btn" to="/">Back to Home</Link>
    </div></div>
  );
}
// old addresses keep working
function TabRedirect() {
  const { tab = "" } = useParams();
  const to = { "control-center": "/control", tickets: "/tickets", "remote-desktops": "/erp" }[tab];
  return to ? <Navigate to={to} replace /> : <TabPage />;
}
const Wait = ({ children }: { children: JSX.Element }) => <Suspense fallback={<div className="page"><Skeleton cards={8} /></div>}>{children}</Suspense>;

function Signed() {
  return (
    <AppProvider>
      {(state, err) => state === "ok" ? (
        <>
          <Routes>
          <Route element={<ChatProvider><StudioShell /></ChatProvider>}>
            <Route index element={<Home />} />
            <Route path="t/apps" element={<Wait><AppCenter /></Wait>} />
            <Route path="t/:tab" element={<Wait><TabRedirect /></Wait>} />
            <Route path="control" element={<Wait><ControlHub /></Wait>} />
            <Route path="consoles/cctv" element={<Navigate to="/cctv" replace />} />
            <Route path="consoles/mdm" element={<Wait><UnifiedMdm /></Wait>} />
            <Route path="consoles/nexusmdm" element={<KeepQuery to="/consoles/mdm" add="os=android&src=nexus" />} />
            <Route path="consoles/android" element={<KeepQuery to="/consoles/mdm" add="os=android&src=headwind" />} />
            <Route path="consoles/assets" element={<Wait><ItAssets /></Wait>} />
            <Route path="consoles/winupdates" element={<Wait><WinUpdates /></Wait>} />
            <Route path="consoles/:area" element={<Wait><Console /></Wait>} />
            <Route path="tickets" element={<Guard area="tab:tickets"><Wait><Tickets /></Wait></Guard>} />
            <Route path="erp" element={<Wait><Erp /></Wait>} />
            <Route path="downloads" element={<Guard area="feature:downloads_page"><Wait><Downloads /></Wait></Guard>} />
            <Route path="cctv" element={<Guard area="feature:cctv"><Wait><Cctv /></Wait></Guard>} />
            <Route path="alerts" element={<Guard area="feature:alerts"><Wait><AlertsCenter /></Wait></Guard>} />
            <Route path="explorer" element={<Guard area="tab:files"><Wait><Explorer /></Wait></Guard>} />
            <Route path="guides" element={<Wait><Guides /></Wait>} />
            <Route path="onboarding" element={<Guard hr area="feature:estate"><Wait><Onboarding /></Wait></Guard>} />
            <Route path="sites" element={<Wait><Sites /></Wait>} />
            <Route path="billing" element={<Guard area="feature:billing"><Wait><Billing /></Wait></Guard>} />
            <Route path="hr-update/:token" element={<Wait><HrUpdate /></Wait>} />
            <Route path="asset-confirm" element={<Guard area="feature:asset_confirm"><Wait><AssetConfirm /></Wait></Guard>} />
            <Route path="my-assets" element={<Wait><MyAssets /></Wait>} />
            <Route path="inbox" element={<Wait><Inbox /></Wait>} />
            <Route path="people" element={<Wait><People /></Wait>} />
            <Route path="people/:username" element={<Wait><People /></Wait>} />
            <Route path="devices" element={<Guard staff><Wait><Devices /></Wait></Guard>} />
            <Route path="birthdays" element={<Wait><Birthdays /></Wait>} />
            <Route path="bugs" element={<Wait><Bugs /></Wait>} />
            <Route path="reliability" element={<Guard staff><Wait><Reliability /></Wait></Guard>} />
            <Route path="push" element={<Wait><Push /></Wait>} />
            <Route path="settings" element={<Wait><Settings /></Wait>} />
            <Route path="preferences" element={<KeepQuery to="/settings" add="" />} />
            <Route path="speed" element={<Guard staff><Wait><Speed /></Wait></Guard>} />
            <Route path="translate" element={<Wait><Translate /></Wait>} />
            <Route path="chat" element={<Wait><Chat /></Wait>} />
            <Route path="bookings" element={<Wait><Bookings /></Wait>} />
            <Route path="leave" element={<Wait><Leave /></Wait>} />
            <Route path="requests" element={<Wait><Requests /></Wait>} />
            <Route path="requests/:id" element={<Wait><RequestDetail /></Wait>} />
            <Route path="my-hr" element={<Wait><MyHr /></Wait>} />
            <Route path="attendance" element={<Wait><Attendance /></Wait>} />
            <Route path="team" element={<Wait><Team /></Wait>} />
            <Route path="hr" element={<Wait><HrDesk /></Wait>} />
            <Route path="expiry" element={<Wait><Expiry /></Wait>} />
            <Route path="training" element={<Wait><Training /></Wait>} />
            <Route path="meetings" element={<Wait><Meetings /></Wait>} />
            <Route path="fleet" element={<Wait><Fleet /></Wait>} />
            <Route path="travel" element={<Wait><Travel /></Wait>} />
            <Route path="shift" element={<Wait><Shift /></Wait>} />
            <Route path="stores" element={<Wait><Stores /></Wait>} />
            <Route path="it-assets" element={<KeepQuery to="/consoles/assets" add="" />} />
            <Route path="ask" element={<AskRedirect />} />
            <Route path="status" element={<Wait><Status /></Wait>} />
            <Route path="automations" element={<Guard su><Wait><Automations /></Wait></Guard>} />
            <Route path="incidents" element={<Guard area="feature:estate"><Wait><Incidents /></Wait></Guard>} />
            <Route path="toolbox" element={<Wait><Toolbox /></Wait>} />
            <Route path="documents" element={<Wait><Documents /></Wait>} />
            <Route path="doc" element={<Wait><OfficeEditor /></Wait>} />
            <Route path="gateway" element={<Guard su><Wait><Gateway /></Wait></Guard>} />
            <Route path="tasks" element={<Wait><Tasks /></Wait>} />
            <Route path="ecosystem" element={<Wait><Ecosystem /></Wait>} />
            <Route path="docs" element={<Wait><Wiki /></Wait>} />
            <Route path="sso" element={<Guard area="feature:estate"><Wait><Sso /></Wait></Guard>} />
            <Route path="logs" element={<Guard area="feature:estate"><Wait><Logs /></Wait></Guard>} />
            <Route path="maintenance" element={<Guard area="feature:estate"><Wait><Maintenance /></Wait></Guard>} />
            <Route path="runbooks" element={<Guard area="feature:estate"><Wait><Runbooks /></Wait></Guard>} />
            <Route path="report" element={<Guard area="feature:estate"><Wait><EstateReport /></Wait></Guard>} />
            <Route path="checklist" element={<Guard area="feature:estate"><Wait><Checklist /></Wait></Guard>} />
            <Route path="capacity" element={<Guard area="feature:estate"><Wait><Capacity /></Wait></Guard>} />
            <Route path="infrastructure" element={<Guard area="feature:estate"><Wait><InfraMap /></Wait></Guard>} />
            <Route path="estate3d" element={<Navigate to="/infra3d" replace />} />
            <Route path="infra3d" element={<Guard area="feature:estate"><Wait><Infra3D /></Wait></Guard>} />
            <Route path="executive" element={<Guard area="feature:estate"><Wait><ExecutiveOverview /></Wait></Guard>} />
            <Route path="compliance" element={<Wait><ComplianceCenter /></Wait>} />
            <Route path="visitors" element={<Guard area="feature:visitors"><Wait><Visitors /></Wait></Guard>} />
            <Route path="notes" element={<Wait><Notes /></Wait>} />
            <Route path="appcenter" element={<Wait><AppCenter /></Wait>} />
            <Route path="policies" element={<Wait><Policies /></Wait>} />
            <Route path="suggestions" element={<Wait><Suggestions /></Wait>} />
            <Route path="calendar" element={<Wait><CalendarPage /></Wait>} />
            <Route path="today" element={<Wait><Today /></Wait>} />
            <Route path="polls" element={<Wait><Polls /></Wait>} />
            <Route path="kudos" element={<Wait><Kudos /></Wait>} />
            <Route path="canteen" element={<Wait><Canteen /></Wait>} />
            <Route path="emergency" element={<Wait><Emergency /></Wait>} />
            <Route path="market" element={<Wait><Market /></Wait>} />
            <Route path="jobs" element={<Wait><Jobs /></Wait>} />
            <Route path="reviews" element={<Wait><Reviews /></Wait>} />
            <Route path="one-on-ones" element={<Wait><OneOnOnes /></Wait>} />
            <Route path="skills" element={<Wait><Skills /></Wait>} />
            <Route path="governance" element={<Wait><Governance /></Wait>} />
            <Route path="itops" element={<Wait><ItOps /></Wait>} />
            <Route path="ideas" element={<Wait><Ideas /></Wait>} />
            <Route path="pulse" element={<Wait><Pulse /></Wait>} />
            <Route path="progress" element={<Wait><Progress /></Wait>} />
            <Route path="rewards" element={<Wait><Rewards /></Wait>} />
            <Route path="operations/war-room" element={<Wait><WarRoom /></Wait>} />
            <Route path="soc" element={<Wait><Soc /></Wait>} />
            <Route path="operations" element={<Wait><Daily /></Wait>} />
            <Route path="wallboard" element={<Wait><Wallboard /></Wait>} />
            <Route path="workspaces" element={<Wait><Workspaces /></Wait>} />
            <Route path="lockout" element={<Wait><Lockout /></Wait>} />
            <Route path="offboarding" element={<Guard hr area="feature:offboard"><Wait><Offboarding /></Wait></Guard>} />
            <Route path="announcements" element={<Wait><Announcements /></Wait>} />
            <Route path="store" element={<Wait><Store /></Wait>} />
            <Route path="links" element={<Wait><Links /></Wait>} />
            <Route path="data-explorer" element={<Wait><DataExplorer /></Wait>} />
            <Route path="devices/:id" element={<Guard staff><Wait><Devices /></Wait></Guard>} />
            <Route path="taskmanager" element={<Guard area="tab:taskmgr"><Wait><TaskManager /></Wait></Guard>} />
            <Route path="android" element={<Wait><AndroidApps /></Wait>} />
            <Route path="manage" element={<Wait><Admin /></Wait>} />
            <Route path="manage/workflows" element={<Wait><Workflows /></Wait>} />
            <Route path="manage/:page" element={<Wait><Admin /></Wait>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        <NewsGate />
        </>
      ) : (
        <div className="signin"><div className="box glass">{state === "loading" ? <><span className="gm-wrap spin" style={{ margin: "0 auto 12px" }}><NexusMark size={48} /></span>Loading NEXUS-GRID…</> : <span className="err">{err}</span>}</div></div>
      )}
    </AppProvider>
  );
}

// connection banner: tells people when the network drops and when it is back (pages keep the last data meanwhile).
// navigator.onLine is unreliable on Android (VPN, private DNS, app web views report "offline" while online), so the
// banner only shows after a real request to the server fails; any successful API answer hides it; it can be dismissed.
async function reachable(): Promise<boolean> {
  const c = new AbortController(); const t = window.setTimeout(() => c.abort(), 8000);
  try {
    await fetch(`/app/healthz?t=${Date.now()}`, { cache: "no-store", credentials: "same-origin", signal: c.signal });
    return true;           // any HTTP answer (even an error status) means the network works
  } catch { return false; } finally { clearTimeout(t); }
}
function NetBanner() {
  const [st, setSt] = React.useState<"" | "off" | "back">("");
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    let t = 0, poll = 0, live = true, off = false;
    const goOn = () => { if (!off) return; off = false; clearInterval(poll); setHidden(false); setSt("back"); clearTimeout(t); t = window.setTimeout(() => live && setSt(""), 3500); };
    const check = async () => {
      if (await reachable()) { goOn(); return; }
      if (!live || off) return;
      off = true; clearTimeout(t); setSt("off");
      clearInterval(poll); poll = window.setInterval(async () => { if (await reachable()) goOn(); }, 10000);
    };
    const onOffline = () => { void check(); };
    const onOnline = () => { void check(); };
    const onOk = () => goOn();
    if (!navigator.onLine) void check();
    addEventListener("offline", onOffline); addEventListener("online", onOnline); addEventListener("ga-net-ok", onOk);
    return () => { live = false; removeEventListener("offline", onOffline); removeEventListener("online", onOnline); removeEventListener("ga-net-ok", onOk); clearTimeout(t); clearInterval(poll); };
  }, []);
  if (!st || hidden) return null;
  return <div className={"netbanner " + st} role="status">
    {st === "off" ? "You're offline — showing the last data. It updates again by itself when the connection is back." : "Back online"}
    {st === "off" && <button type="button" className="netbanner-x" aria-label="Dismiss" onClick={() => setHidden(true)}>×</button>}
  </div>;
}

/* Keyboard shortcuts UI is rendered by Shortcuts inside StudioShell. */

// "What's new" — shown once per release to people who can use the consoles
const NEWS_ID = "2026-11-19";
const NEWS: [string, string, string][] = [
  ["Table view, CSV export & Live", "Every console list: switch cards ⇄ table, download what you see as CSV, or turn on Live to refresh every 30 s.", "/consoles/mdm?v=devices"],
  ["Quick actions", "Each console's Overview has one-click actions (New user, Scan now, Purge cache…) and bar charts.", "/consoles/mdm"],
  ["Run scripts on PCs", "Windows MDM → Scripts: PowerShell or batch on many PCs, instant or queued, with a ready-made library.", "/consoles/mdm?v=run"],
  ["Power manager", "Start, shut down, freeze, reboot or stop every VM, container, the host, TrueNAS and PCs — with confirmations.", "/consoles/power"],
  ["Sites", "Your offices and sites: local time, open/closed, weather and devices nearby.", "/sites"],
  ["Keyboard shortcuts", "Press ? for the list; g then a letter jumps to a page (g h Home, g f Files, g p Power…).", ""],
  ["Step through details", "In any item's details use ← → to move to the previous/next one, and copy everything with one click.", ""],
];
function WhatsNew() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [show, setShow] = React.useState(() => { try { return localStorage.getItem("nexus-news") !== NEWS_ID; } catch { return false; } });
  const close = () => { setShow(false); try { localStorage.setItem("nexus-news", NEWS_ID); } catch { /* private */ } };
  if (!show || pathname.startsWith("/signin")) return null;
  return (
    <div className="news glass" role="dialog" aria-label="What's new">
      <header><b className="row-flex" style={{ gap: 6 }}><Icon name="sparkles" size={16} />What's new</b><button className="ib sm" onClick={close} aria-label="Close">✕</button></header>
      <div className="news-l">{NEWS.map(([t, d, to]) => <button key={t} className="news-i" onClick={() => { if (to) { nav(to); } }} disabled={!to}><b>{t}</b><span>{d}</span></button>)}</div>
      <footer><button className="btn sm primary" onClick={close}>Got it</button></footer>
    </div>
  );
}

function Root() {
  const loc = useLocation();
  if (loc.pathname.startsWith("/signin")) return <><div className="wall"><div className="blob b1" /><div className="blob b2" /><div className="blob b3" /><div className="shade" /></div><SignIn /></>;
  return <Signed />;
}

function NewsGate() {   // only for people who have consoles (the features above are theirs)
  const { me } = useApp();
  return Object.keys(me.consoles || {}).length > 0 ? <WhatsNew /> : null;
}

// an old page shown inside the app that navigates back "home" must not show the app inside itself
if (window.top && window.top !== window.self) window.top.location.href = window.location.href;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter><Root /><NetBanner /></BrowserRouter>
  </React.StrictMode>,
);
