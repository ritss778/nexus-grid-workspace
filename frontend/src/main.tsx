import NexusMark from "./icons/NexusMark";
import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import StudioShell from "./components/StudioShell";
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
import "./next/plasma.css";        // "Plasma Glow" theme preset — inert unless data-theme-preset="plasma"
import "./polish3.css";           // motion/UX polish (Claude + Antigravity, 15 Dec 2026) — last so it wins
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
const Tickets = lazy(retry(() => import("./pages/Tickets")));
const ControlHub = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.ControlHub }))));
const Erp = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.Erp }))));
const Downloads = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.Downloads }))));
const Cctv = lazy(retry(() => import("./pages/Hubs").then(m => ({ default: m.Cctv }))));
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
const Reliability = lazy(retry(() => import("./pages/Reliability")));
const Push = lazy(retry(() => import("./pages/Push")));
const Speed = lazy(retry(() => import("./pages/Speed")));
const Translate = lazy(retry(() => import("./pages/Translate")));
const Bookings = lazy(retry(() => import("./pages/Bookings")));
const Leave = lazy(retry(() => import("./pages/Leave")));
const Assistant = lazy(retry(() => import("./pages/Assistant")));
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
const Estate3D = lazy(retry(() => import("./pages/Estate3D")));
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
const Offboarding = lazy(retry(() => import("./pages/Offboarding")));
const Announcements = lazy(retry(() => import("./pages/Announcements")));
const Links = lazy(retry(() => import("./pages/Links")));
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
const Shift = lazy(retry(() => import("./pages/Shift")));
const Stores = lazy(retry(() => import("./pages/Stores")));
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
        <Routes>
          <Route element={<StudioShell />}>
            <Route index element={<Home />} />
            <Route path="t/apps" element={<Wait><AppCenter /></Wait>} />
            <Route path="t/:tab" element={<Wait><TabRedirect /></Wait>} />
            <Route path="control" element={<Wait><ControlHub /></Wait>} />
            <Route path="consoles/cctv" element={<Navigate to="/cctv" replace />} />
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
            <Route path="asset-confirm" element={<Guard area="feature:asset_confirm"><Wait><AssetConfirm /></Wait></Guard>} />
            <Route path="my-assets" element={<Wait><MyAssets /></Wait>} />
            <Route path="inbox" element={<Wait><Inbox /></Wait>} />
            <Route path="people" element={<Wait><People /></Wait>} />
            <Route path="people/:username" element={<Wait><People /></Wait>} />
            <Route path="devices" element={<Guard staff><Wait><Devices /></Wait></Guard>} />
            <Route path="birthdays" element={<Wait><Birthdays /></Wait>} />
            <Route path="reliability" element={<Guard staff><Wait><Reliability /></Wait></Guard>} />
            <Route path="push" element={<Wait><Push /></Wait>} />
            <Route path="speed" element={<Guard staff><Wait><Speed /></Wait></Guard>} />
            <Route path="translate" element={<Wait><Translate /></Wait>} />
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
            <Route path="shift" element={<Wait><Shift /></Wait>} />
            <Route path="stores" element={<Wait><Stores /></Wait>} />
            <Route path="ask" element={<Wait><Assistant /></Wait>} />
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
            <Route path="estate3d" element={<Guard area="feature:estate"><Wait><Estate3D /></Wait></Guard>} />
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
            <Route path="offboarding" element={<Guard hr area="feature:offboard"><Wait><Offboarding /></Wait></Guard>} />
            <Route path="announcements" element={<Wait><Announcements /></Wait>} />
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
      ) : (
        <div className="signin"><div className="box glass">{state === "loading" ? <><span className="gm-wrap spin" style={{ margin: "0 auto 12px" }}><NexusMark size={48} /></span>Loading NEXUS-GRID…</> : <span className="err">{err}</span>}</div></div>
      )}
    </AppProvider>
  );
}

// connection banner: tells people when the network drops and when it is back (pages keep the last data meanwhile)
function NetBanner() {
  const [st, setSt] = React.useState<"" | "off" | "back">(navigator.onLine ? "" : "off");
  React.useEffect(() => {
    let t = 0;
    const off = () => { clearTimeout(t); setSt("off"); };
    const on = () => { setSt("back"); t = window.setTimeout(() => setSt(""), 3500); };
    addEventListener("offline", off); addEventListener("online", on);
    return () => { removeEventListener("offline", off); removeEventListener("online", on); clearTimeout(t); };
  }, []);
  if (!st) return null;
  return <div className={"netbanner " + st} role="status">{st === "off" ? "You're offline — showing the last data. It updates again by itself when the connection is back." : "Back online"}</div>;
}

// keyboard: "?" shows the cheat sheet; "g" then a letter jumps to a page (like Gmail / GitHub)
const GO: [string, string, string][] = [["h", "/", "Home"], ["c", "/control", "Control Center"], ["t", "/tickets", "Tickets & tasks"], ["f", "/explorer", "My files"], ["s", "/sites", "Sites & plants"],
  ["m", "/consoles/mdm", "Windows MDM"], ["a", "/consoles/android", "Android MDM"], ["p", "/consoles/power", "Power manager"], ["k", "/taskmanager", "Task Manager"], ["r", "/manage/rules", "Permissions"], ["v", "/cctv", "CCTV"], ["?", "/guides", "How-to guides"]];
function Keys() {
  const nav = useNavigate();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let g = 0;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t?.closest?.("input, textarea, select, [contenteditable=true], iframe")) return;
      if (e.key === "?" && !g) { e.preventDefault(); setOpen(o => !o); return; }
      if (e.key === "Escape") { setOpen(false); return; }
      if (e.key === "g") { g = Date.now(); return; }
      if (g && Date.now() - g < 1200) { const hit = GO.find(x => x[0] === e.key); g = 0; if (hit) { e.preventDefault(); setOpen(false); nav(hit[1]); } }
    };
    addEventListener("keydown", h);
    return () => removeEventListener("keydown", h);
  }, [nav]);
  if (!open) return null;
  return (
    <div className="scrim center" onClick={() => setOpen(false)}>
      <div className="keys glass" onClick={e => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <header><b>Keyboard shortcuts</b><button className="ib" onClick={() => setOpen(false)} aria-label="Close">✕</button></header>
        <div className="keys-g">
          <section><h4>Anywhere</h4>
            {[["Ctrl K", "Search cards, consoles, pages and actions"], ["?", "This list"], ["Esc", "Close a window, panel or dialog"], ["Alt ←", "Back"]].map(([k, l]) => <div key={k}><kbd>{k}</kbd><span>{l}</span></div>)}</section>
          <section><h4>Go to — press g, then</h4>{GO.map(([k, , l]) => <div key={k}><kbd>g</kbd><kbd>{k}</kbd><span>{l}</span></div>)}</section>
          <section><h4>Files</h4>{[["Ctrl A / C / X / V", "Select all · copy · cut · paste"], ["F2", "Rename"], ["Del", "Delete"], ["Ctrl Shift N", "New folder"], ["Ctrl I", "Filter"], ["F3", "Split view"], ["F5", "Refresh"], ["Backspace", "Up a folder"]].map(([k, l]) => <div key={k}><kbd>{k}</kbd><span>{l}</span></div>)}</section>
          <section><h4>Lists & forms</h4>{[["↑ ↓ Enter", "Pick a suggestion"], ["Enter", "Open the selected card"], ["Tab", "Indent (script editor)"]].map(([k, l]) => <div key={k}><kbd>{k}</kbd><span>{l}</span></div>)}</section>
        </div>
      </div>
    </div>
  );
}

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
  return <><Signed /><NewsGate /></>;
}

function NewsGate() {   // only for people who have consoles (the features above are theirs)
  const [ok, setOk] = React.useState(false);
  React.useEffect(() => { fetch("/app/api/me", { credentials: "same-origin" }).then(r => (r.ok ? r.json() : null)).then(m => setOk(!!m && Object.keys(m.consoles || {}).length > 0)).catch(() => undefined); }, []);
  return ok ? <WhatsNew /> : null;
}

// an old page shown inside the app that navigates back "home" must not show the app inside itself
if (window.top && window.top !== window.self) window.top.location.href = window.location.href;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter><Root /><NetBanner /><Keys /></BrowserRouter>
  </React.StrictMode>,
);
