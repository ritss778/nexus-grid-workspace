import { inLauncher, inPlainApp } from "../lib/launcher";
// Canonical Navigation, Category Reorganization, Breadcrumbs & Unified Search Catalog
// Single source of truth for Sidebar (StudioShell/NextChrome), App Launcher, App Centre, Command Palette (Ctrl+K), and Department Custom Tabs.
//
// IA REORGANIZATION PLAN (Task B):
//   Regrouped into 8 clean, non-overlapping domains while keeping every page reachable and preserving every permission gate:
//   1. Home & Today (pinned)       — Home (/), Today (/today), Inbox (/inbox), Android apps (/android in launcher)
//   2. Work                        — Tasks & tickets (Tickets, Boards, Notes), Requests (/requests),
//                                    Meetings & calendar (Meetings, Calendar, Rooms & cars, Visitors),
//                                    Files & workspace (Files, Documents, Downloads, Passwords, Remote desktops)
//   3. People & HR                 — Me (My HR, Attendance, Leave, My training, My equipment, My phone bill, Notifications, Settings),
//                                    Team & HR (My team, Team attendance, Door terminal, HR desk, Training admin, Expiry, Joiners, Leavers, Equipment forms),
//                                    Directory (Directory, Birthdays), Engagement (Progress, Shout-outs, Ideas, Suggestion box, Pulse, Rewards)
//   4. Communication               — Chat & calls (/chat), Announcements (/announcements), Polls (/polls), Translate (/translate)
//   5. Operations & Assets         — Plant & sites (Shift handover, Sites & plants), Fleet & stock (Stores & inventory, Fleet & drivers, Travel & flights, Phone bills),
//                                    Devices & cameras (staff-only: Devices, CCTV, Task manager)
//   6. Infrastructure & Security   — (staff-only) Overview (Executive, Estate report, Ecosystem), Monitoring (Alerts, Incidents, Maintenance, Capacity, Speed, Logs),
//                                    Maps (Map, 3D stack), Security & safety (Compliance, SSO, Backups & safety),
//                                    Runbooks (Checklist, Runbooks, Toolbox), Estate views (/t/*), Consoles (/control, /consoles/*)
//   7. Company                     — Knowledge & policies (Wiki, How-to guides, Policies, Links),
//                                    Utilities (Data explorer, File converter, PDF tools, Service status)
//   8. Admin                       — (strictly gated) Access & permissions (/manage/rules), Department designs (/manage/layouts),
//                                    Workflow designer (/manage/workflows), Automations (/automations), API gateway (/gateway)
//
//   Changes made:
//   - Moved Workflow designer (/manage/workflows) out of Work → Requests into Admin.
//   - Moved Chat & calls, Announcements, Polls, and Translate into a dedicated Communication domain (no more overlap with News/Tools).
//   - Moved Devices, CCTV, and Task manager into Operations & Assets (keeping staff/tab/feature gates unchanged).
//   - Added all /settings?tab=... tabs (with Admin tab gated identically to pages/Settings.tsx) to searchEntries for Ctrl+K.
//   - No route URLs were renamed or removed, so all existing deep links continue to work without breaking.
//
import { inApp, toPage, winProps } from "../api";
import { CONSOLE_GROUPS, CONSOLE_META } from "../consoles/meta";
import type { Me, Tab } from "../types";

export interface NavEntry {
  to: string;
  label: string;
  icon: string;
  tip?: string;
  badge?: number | string;
  tone?: "crit" | "warn" | "info";
  ext?: boolean;
  end?: boolean;
  color?: [string, string];
  cat?: string;
  /** a family: several related pages under one sidebar entry; the pages show as tabs at the top of each of them */
  id?: string;
  kids?: NavEntry[];
  /** extra path prefixes that belong to this family (e.g. every /consoles/… page belongs to Consoles) */
  match?: string[];
}

export interface NavSection {
  id: string;
  title: string;
  items: NavEntry[];
}

interface SearchEntry {
  label: string;
  hint: string;
  icon: string;
  to: string;
  color?: [string, string];
  external?: boolean;
  openWindow?: boolean;
  cat: string;
  kind: "Page" | "Setting" | "Window" | "Console" | "Action";
}

const SETTINGS_TAB_LABELS: Record<string, string> = {
  appearance: "Appearance",
  sound: "Sound",
  notifications: "Notifications",
  quiet: "Quiet mode",
  accessibility: "Accessibility",
  privacy: "Privacy",
  home: "Home layout",
  admin: "Admin settings",
};

const SKIP_ESTATE_TABS = new Set([
  "home", "for-you", "control-center", "tickets", "taskmgr",
  "howto", "files", "remote-desktops", "help", "vault",
]);

export function breadcrumbFor(path: string, search: string, tabs: Tab[], sections?: NavSection[]): string[] {
  const clean = path.replace(/^\/+/, "");
  if (!clean) return ["Home"];
  const [a, b] = clean.split("/");
  if (a === "hr-update") return ["Employee details form"];                // never show the link's secret token
  const MAP: Record<string, string> = {
    control: "Consoles",
    executive: "Executive",
    compliance: "Compliance",
    tickets: "Tickets",
    tasks: "Boards",
    chat: "Chat & calls",
    bugs: "Report a bug",
    erp: "Remote desktops",
    workspaces: "Workspaces",
    lockout: "Emergency lockout",
    notes: "Notes",
    today: "Today",
    inbox: "Inbox",
    appcenter: "App centre",
    explorer: "Files",
    documents: "Documents",
    doc: "Office editor",
    translate: "Translate",
    downloads: "Downloads",
    people: "Directory",
    bookings: "Rooms & cars",
    leave: "Leave",
    requests: "Requests",
    "my-hr": "My HR",
    attendance: "Attendance",
    team: "My team",
    hr: "HR desk",
    stores: "Stores & inventory",
    expiry: "Expiry register",
    training: "Training",
    meetings: "Meetings & actions",
    fleet: "Fleet & drivers",
    travel: "Travel & flights",
    shift: "Shift handover",
    visitors: "Visitors",
    calendar: "Calendar",
    sites: "Sites & plants",
    announcements: "Announcements",
    birthdays: "Birthdays",
    kudos: "Shout-outs",
    canteen: "Canteen",
    emergency: "Emergency info",
    market: "Noticeboard",
    jobs: "Internal jobs",
    reviews: "Reviews",
    "one-on-ones": "1:1 meetings",
    skills: "Skills directory",
    governance: "Management register",
    itops: "IT on call",
    ideas: "Ideas",
    pulse: "Weekly pulse",
    progress: "My progress",
    rewards: "Rewards",
    polls: "Polls",
    suggestions: "Suggestion box",
    links: "Links",
    store: "KILO Store",
    onboarding: "Joiners",
    offboarding: "Leavers",
    "asset-confirm": "Equipment forms",
    billing: "Phone bills",
    "my-assets": "My equipment",
    push: "Notifications",
    settings: "Settings",
    docs: "Wiki",
    guides: "How-to guides",
    policies: "Policies",
    status: "Service status",
    alerts: "Alerts",
    cctv: "CCTV",
    infrastructure: "Map",
    infra3d: "3D stack",
    "data-explorer": "Data explorer",
    devices: "Devices",
    reliability: "Backups & safety",
    incidents: "Incidents",
    logs: "Logs",
    capacity: "Capacity",
    speed: "Internet speed",
    taskmanager: "Task manager",
    maintenance: "Maintenance",
    runbooks: "Runbooks",
    checklist: "Checklist",
    report: "Estate report",
    toolbox: "Toolbox",
    automations: "Automations",
    gateway: "API gateway",
    sso: "Single sign-on",
    ecosystem: "Ecosystem",
    manage: "Manage",
    admin: "Manage",
    android: "Apps on this phone",
  };
  const SUB: Record<string, string> = {
    users: "People & access",
    layouts: "Department designs",
    rules: "Permissions",
    access: "Access groups",
    launcher: "KILO-Workspace (Android)",
    workflows: "Workflows",
    system: "Sessions & audit",
  };
  if (a === "settings") {
    const tKey = new URLSearchParams(search).get("tab") || "";
    const tLabel = tKey ? SETTINGS_TAB_LABELS[tKey] : undefined;
    return tLabel ? ["People & HR", "Settings", tLabel] : ["People & HR", "Settings"];
  }
  if (a === "consoles") {
    const s = CONSOLE_META[b || ""];
    const vKey = new URLSearchParams(search).get("v");
    const vLabel = vKey ? s?.views.find(v => v.key === vKey)?.label : undefined;
    const base = sections?.some(sec => sec.id === "it") ? ["Infrastructure & Security", "Consoles"] : ["Consoles"];
    return vLabel ? [...base, s?.title || b, vLabel] : [...base, s?.title || b];
  }
  if (sections?.length) {
    const hit = familyFor(sections, path, search);
    if (hit) {
      const sec = sections.find(s => s.items.some(i => i.id === hit.fam.id));
      const kid = hit.fam.kids?.find(k => k.to === hit.cur);
      if (sec) {
        if (kid) {
          const trail = kid.label === hit.fam.label ? [sec.title, kid.label] : [sec.title, hit.fam.label, kid.label];
          if (b && (a === "people" || a === "devices" || a === "requests")) return [...trail, b];
          return trail;
        }
        const sub = b ? (a === "manage" ? SUB[b] || (b[0].toUpperCase() + b.slice(1)) : b) : "";
        return sub ? [sec.title, hit.fam.label, sub] : [sec.title, hit.fam.label];
      }
    }
    for (const sec of sections) {
      const direct = sec.items.find(i => !i.kids?.length && (i.to.split("?")[0] === path || (b && i.to === `/${a}`)));
      if (direct) {
        if (b && a === "manage") return [sec.title, direct.label, SUB[b] || (b[0].toUpperCase() + b.slice(1))];
        if (b) return [sec.title, direct.label, b];
        return [sec.title, direct.label];
      }
    }
  }
  if (a === "t") {
    const t = tabs.find(x => x.key === b);
    const g = new URLSearchParams(search).get("g");
    return g ? [t?.label || b, g] : ["Department", t?.label || b];
  }
  const tail = b ? [SUB[b] || (b[0].toUpperCase() + b.slice(1))] : [];
  return [MAP[a] || a, ...tail];
}

export function buildNavigation(opts: {
  me: Me;
  can: (area: string, need?: "read" | "modify" | "full") => boolean;
  unread: number;
  chatUnread?: number;
  hasLine: boolean;
}) {
  const { me, can, unread, hasLine, chatUnread = 0 } = opts;
  const tabs = me.layout.tabs;
  const hasTab = (k: string) => tabs.some(t => t.key === k);
  const consolesCount = Object.keys(me.consoles).filter(k => CONSOLE_META[k]).length;
  const staff = can("feature:estate") || consolesCount > 0;
  const isHr = Boolean((me.user as unknown as { hr?: boolean }).hr);
  const isWfAdmin = Boolean(me.user.superadmin || can("feature:workflows_admin", "full"));

  // Single source of truth for navigation: related pages form a family (one sidebar entry, its pages as tabs at the top).
  // Every permission/role condition from before is preserved; empty families and sections are omitted automatically.
  const fam = (id: string, label: string, icon: string, tip: string, kids: NavEntry[], match?: string[]): NavEntry[] => {
    const k = kids.filter(Boolean);
    if (!k.length) return [];
    if (k.length === 1 && !match) return [{ ...k[0], tip: k[0].tip || tip }];
    return [{ id, to: k[0].to, label, icon, tip, kids: k, match }];
  };
  const when = <T,>(ok: unknown, v: T): T[] => (ok ? [v] : []);
  const admin = me.user.superadmin || me.user.role === "admin" || me.user.manager || can("feature:permissions");
  const designer = me.user.superadmin || me.user.role === "admin" || me.user.manager || can("feature:layout_edit");

  const pinned: NavEntry[] = [
    { to: "/", label: "Home", icon: "home", end: true, tip: "Your day, live health and shortcuts" },
    { to: "/today", label: "Today", icon: "sun", tip: "Meetings, leave, visitors and birthdays today" },
    { to: "/inbox", label: "Inbox", icon: "inbox", badge: unread || undefined, tone: unread ? "info" : undefined, tip: "Bills, equipment confirmations and notices for you" },
    ...(inLauncher() && !inPlainApp() ? [{ to: "/android", label: "Apps on this phone", icon: "smartphone", tip: "Apps on this phone or tablet" }] : []),
  ];

  const rawSections: NavSection[] = [];

  rawSections.push({ id: "my-work", title: "Work", items: [
    ...fam("f-tasks", "Tasks & tickets", "tasks", "Support tickets, project boards and personal notes", [
      ...when(hasTab("tickets"), { to: "/tickets", label: "Tickets", icon: "ticket", tip: "IT and company support tickets, and tasks" }),
      { to: "/itops", label: "IT on call", icon: "calendar", tip: "Who to call for urgent IT problems; for IT also the rota and change requests" },
      { to: "/tasks", label: "Boards", icon: "tasks", tip: "Project boards and lists" },
      { to: "/notes", label: "Notes", icon: "pencil", tip: "Private notes, checklists and the focus timer" },
    ]),
    { to: "/requests", label: "Requests", icon: "clipboard-check", tip: "Submit requests and approve what is waiting for you" },
    ...when(Boolean((me.user as unknown as { gov?: boolean }).gov), { to: "/governance", label: "Management register", icon: "briefcase", tip: "Risks and decisions for your division" }),
    ...fam("f-calendar", "Meetings & calendar", "calendar", "Meetings, company calendar, rooms, pool cars and visitors", [
      { to: "/meetings", label: "Meetings & actions", icon: "clipboard-list", tip: "Minutes, decisions and the actions you owe" },
      { to: "/calendar", label: "Calendar", icon: "calendar", tip: "Holidays, milestones and deadlines" },
      { to: "/bookings", label: "Rooms & cars", icon: "calendar", tip: "Meeting rooms, projector and pool vehicles" },
      { to: "/visitors", label: "Visitors", icon: "user-plus", tip: "Reception log and expected guests" },
    ]),
    ...fam("f-files", "Files & workspace", "folder", "Your files, Office documents, downloads, passwords and remote desktops", [
      ...when(can("tab:files"), { to: "/explorer", label: "Files", icon: "folder", tip: "NAS folders and this device" }),
      { to: "/documents", label: "Documents", icon: "file-text", tip: "Create and edit Word, Excel and PowerPoint files" },
      ...when(can("feature:downloads_page"), { to: "/downloads", label: "Downloads", icon: "download", tip: "Published software, forms and installers" }),
      ...when(hasTab("vault"), { to: "/t/vault", label: "Passwords", icon: "shield", tip: "Shared company passwords (Password manager)" }),
      ...when(can("feature:erp_web"), { to: "/erp", label: "Remote desktops", icon: "monitor", tip: "ERP sessions in the browser or as .rdp" }),
    ]),
  ] });

  rawSections.push({ id: "people-hr", title: "People & HR", items: [
    ...fam("f-me", "Me", "user", "Your HR record, attendance, leave, equipment and phone alerts", [
      { to: "/my-hr", label: "My HR", icon: "user", tip: "Your profile, attendance, leave, payslips and HR documents" },
      { to: "/attendance", label: "Attendance", icon: "clock", tip: "Your daily check-ins, hours and attendance log" },
      { to: "/leave", label: "Leave", icon: "calendar-clock", tip: "Request leave and see who is away" },
      { to: "/training", label: "My training", icon: "book-open", tip: "Courses you must take, certificates and renewals" },
      { to: "/my-assets", label: "My equipment", icon: "laptop", tip: "Review and confirm the IT equipment you hold" },
      ...when(!can("feature:billing") && hasLine, { to: "/billing", label: "My phone bill", icon: "phone", tip: "Your SIM usage and bills" }),
      { to: "/push", label: "Notifications", icon: "bell", tip: "Calls, messages and alerts on this browser and your phone" },
      { to: "/settings", label: "Settings", icon: "settings", tip: "Appearance, sound, notifications, quiet mode, privacy and Home layout" },
    ]),
    ...fam("f-team", "Team & HR", "users", "Team attendance, leave schedule, HR desk and people lifecycle", [
      { to: "/team", label: "My team", icon: "users", tip: "Your team's attendance, leave calendar and birthdays" },
      { to: "/reviews", label: "Reviews", icon: "star", tip: "Your performance review, your team's reviews and HR review cycles" },
      { to: "/one-on-ones", label: "1:1 meetings", icon: "message", tip: "Private agenda, notes and actions with your manager or team" },
      { to: "/attendance?tab=sheet", label: "Team attendance", icon: "clipboard-list", tip: "Monthly attendance sheet for your team" },
      ...when(isHr || can("feature:leave_admin", "full") || me.user.role === "viewer", { to: "/hr", label: "HR desk", icon: "badge", tip: "HR analytics, people records and monthly payslips" }),
      ...when(isHr || can("feature:training_admin", "full"), { to: "/training?tab=admin", label: "Training admin", icon: "book-open", tip: "Courses, assignments, verification and compliance matrix" }),
      { to: "/expiry", label: "Expiry register", icon: "calendar-clock", tip: "Passports, visas, licences, contracts and renewal reminders" },
      ...when(isHr || me.user.role === "siteadmin", { to: "/onboarding", label: "Joiners", icon: "user-plus", tip: "New joiner setup and account requests" }),
      ...when(isHr, { to: "/offboarding", label: "Leavers", icon: "leave", tip: "Leaving checklists and access removal" }),
      ...when(can("feature:asset_confirm"), { to: "/asset-confirm", label: "Equipment forms", icon: "check", tip: "Send and audit staff equipment forms" }),
    ]),
    ...fam("f-people", "Directory", "users", "Who is who and birthdays", [
      ...when(consolesCount > 0, { to: "/people", label: "Directory", icon: "users", tip: "Everyone, with their account, devices, SIMs and equipment" }),
      { to: "/birthdays", label: "Birthdays", icon: "cake", tip: "Colleagues celebrating this month" },
      { to: "/skills", label: "Skills directory", icon: "sparkles", tip: "Find who speaks a language, runs a machine or knows a tool" },
    ], ["/people/"]),
    ...fam("f-grow", "Engagement", "rocket", "Shout-outs, ideas, suggestions, weekly pulse, your progress and rewards", [
      { to: "/progress", label: "My progress", icon: "flag", tip: "Your badges, goals and points" },
      { to: "/kudos", label: "Shout-outs", icon: "star", tip: "Thank and recognise colleagues" },
      { to: "/market", label: "Noticeboard", icon: "tag", tip: "Buy, sell, give away, lost and found, carpools" },
      { to: "/jobs", label: "Internal jobs", icon: "briefcase", tip: "Open positions inside the group: apply or refer someone" },
      { to: "/ideas", label: "Ideas", icon: "rocket", tip: "Share ideas and vote for the best ones" },
      { to: "/suggestions", label: "Suggestion box", icon: "message", tip: "Private feedback for management" },
      { to: "/pulse", label: "Weekly pulse", icon: "heart-pulse", tip: "One anonymous question a week" },
      { to: "/rewards", label: "Rewards", icon: "coins", tip: "Spend your points on small rewards" },
    ]),
  ] });

  rawSections.push({ id: "comm", title: "Communication", items: [
    ...when(can("tab:chat"), { to: "/chat", label: "Chat & calls", icon: "message", badge: chatUnread || undefined, tone: chatUnread ? ("info" as const) : undefined, tip: "Message, voice and video call colleagues; !ticket and !task in IT Help" }),
    ...fam("f-news", "News & polls", "bell", "Announcements and polls", [
      { to: "/announcements", label: "Announcements", icon: "bell", tip: "Company notices and urgent bulletins" },
      { to: "/polls", label: "Polls", icon: "chart", tip: "Anonymous votes and surveys" },
    ]),
    { to: "/translate", label: "Translate", icon: "languages", tip: "Private translator" },
  ] });

  rawSections.push({ id: "operations", title: "Operations & Assets", items: [
    ...fam("f-plant", "Plant & sites", "factory", "Shift handover and sites & plants", [
      { to: "/shift", label: "Shift handover", icon: "clipboard-list", tip: "Shift handover logs, safety and production numbers" },
      ...when(Boolean((me.user as unknown as { ops?: boolean }).ops), { to: "/operations/war-room", label: "War room", icon: "globe", tip: "All sites on a globe: people, devices, attendance, requests" }),
      ...when(Boolean((me.user as unknown as { ops?: boolean }).ops), { to: "/wallboard", label: "Wallboard", icon: "monitor", tip: "Full-screen panels for the office TV" }),
      { to: "/operations", label: "Daily operations", icon: "phone", tip: "Phone board, safety log and costs" },
      { to: "/sites", label: "Sites & plants", icon: "globe", tip: "Head office, plants, mines & trading in UAE & West Africa: time, weather, devices" },
      { to: "/canteen", label: "Canteen", icon: "utensils", tip: "Today's menu and telling the kitchen you'll eat" },
      { to: "/emergency", label: "Emergency info", icon: "alert-triangle", tip: "Emergency numbers, muster points and first-aiders per site" },
    ]),
    ...fam("f-ops-assets", "Inventory & fleet", "package", "Stores, fleet, travel and phone bills", [
      { to: "/stores", label: "Stores & inventory", icon: "package", tip: "Stock catalogue, movements, counts and reorder" },
      { to: "/fleet", label: "Fleet & drivers", icon: "car", tip: "Trips, vehicles, fuel, checks and defects" },
      { to: "/travel", label: "Travel & flights", icon: "plane", tip: "Trip requests, bookings, flight search and live flight map" },
      ...when(can("feature:billing"), { to: "/billing", label: "Phone bills", icon: "phone", tip: "e& and du SIM bills and analytics" }),
    ]),
    ...(staff ? fam("f-devices", "Devices & cameras", "laptop", "Devices, CCTV cameras and live task manager", [
      { to: "/devices", label: "Devices", icon: "laptop", tip: "Every computer, phone and tablet: Fleet, MeshCentral, Headwind and Snipe-IT" },
      ...when(can("feature:cctv"), { to: "/cctv", label: "CCTV", icon: "camera", tip: "Live cameras and motion events" }),
      ...when(can("tab:taskmgr"), { to: "/taskmanager", label: "Task manager", icon: "activity", tip: "Live sessions, processes and services" }),
    ], ["/devices/"]) : []),
  ] });

  if (staff) {
    const estateTabs = tabs.filter(t => !SKIP_ESTATE_TABS.has(t.key) && t.groups.length > 0);
    const conGroups = CONSOLE_GROUPS.filter(([g]) => Object.keys(me.consoles).some(k => CONSOLE_META[k]?.group === g));
    rawSections.push({ id: "it", title: "Infrastructure & Security", items: [
      ...fam("f-overview", "Overview", "gauge", "Estate SLA, printable report and service ecosystem", [
        { to: "/executive", label: "Executive", icon: "gauge", tip: "SLA, site health and risk" },
        { to: "/report", label: "Estate report", icon: "file-text", tip: "Printable infrastructure summary" },
        { to: "/ecosystem", label: "Ecosystem", icon: "grid", tip: "How all 40+ services fit together" },
      ]),
      ...fam("f-monitoring", "Monitoring", "bell", "Live alerts, incidents, maintenance, capacity, internet speed and logs", [
        ...when(can("feature:alerts"), { to: "/alerts", label: "Alerts", icon: "bell", tip: "Active monitoring alerts" }),
        { to: "/incidents", label: "Incidents", icon: "danger", tip: "Downtime and recovery timeline" },
        { to: "/maintenance", label: "Maintenance", icon: "wrench", tip: "Planned windows that silence alerts" },
        { to: "/capacity", label: "Capacity", icon: "trend-up", tip: "Disk growth and exhaustion forecasts" },
        { to: "/speed", label: "Internet speed", icon: "zap", tip: "WAN and LAN benchmarks" },
        { to: "/logs", label: "Logs", icon: "file-text", tip: "Search system and app logs" },
      ]),
      ...fam("f-maps", "Maps", "network", "Infrastructure topology and 3D views", [
        { to: "/infrastructure", label: "Map", icon: "network", tip: "Topology and by-purpose map" },
        { to: "/infra3d", label: "3D stack", icon: "layers", tip: "The estate as an exploded 3D stack" },
      ]),
      ...fam("f-security", "Security & safety", "shield-check", "Compliance, single sign-on and backups & safety", [
        ...when(me.user.superadmin || me.user.role === "admin", { to: "/soc", label: "Security centre", icon: "shield", tip: "Attacks, sign-ins, unknown devices, weaknesses, antivirus and the audit check" }),
        { to: "/compliance", label: "Compliance", icon: "shield-check", tip: "Certificate expiry and audit log" },
        { to: "/sso", label: "Single sign-on", icon: "key", tip: "Sign-in service health" },
        { to: "/reliability", label: "Backups & safety", icon: "shield-check", tip: "SQL, NAS and OneDrive backups and the safety score" },
      ]),
      ...fam("f-runbooks", "Runbooks", "book-open", "Daily IT checks, runbooks and IT toolbox", [
        { to: "/checklist", label: "Checklist", icon: "check", tip: "Daily, weekly and monthly IT checks" },
        { to: "/runbooks", label: "Runbooks", icon: "book-open", tip: "Standard operating procedures" },
        { to: "/toolbox", label: "Toolbox", icon: "sliders", tip: "Ping, port scan, DNS lookup and subnet calculator" },
      ]),
      ...fam("f-estate", "Estate views", "layers", "Live service cards by area", estateTabs.map(t => ({
        to: `/t/${t.key}`, label: t.label, icon: t.icon || "layers", tip: `${t.label}: live service cards`,
      })), ["/t/"]),
      ...(consolesCount > 0 ? fam("f-consoles", "Consoles", "layout-grid", `${consolesCount} admin consoles, grouped by what they manage`, [
        { to: "/control", label: "All", icon: "layout-grid", tip: "Every console you can open", badge: consolesCount },
        ...when(me.user.superadmin || me.user.role === "admin", { to: "/consoles/winupdates", label: "Windows updates", icon: "download", tip: "Approve Windows updates and drivers, rings, deadlines and history" }),
        ...conGroups.map(([g, label]) => ({ to: `/control?cat=${g}`, label, icon: "layout-grid", tip: `${label} consoles`, badge: Object.keys(me.consoles).filter(k => CONSOLE_META[k]?.group === g).length })),
      ], ["/consoles/"]).map(e => ({ ...e, badge: consolesCount })) : []),
    ] });

  }

  rawSections.push({ id: "co", title: "Company", items: [
    { to: "/store", label: "KILO Store", icon: "package", tip: "Install company apps on your phone or PC" },
    ...fam("f-knowledge", "Knowledge & policies", "book-open", "Wiki, how-to guides, policies and useful links", [
      { to: "/docs", label: "Knowledge", icon: "book-open", tip: "One search over policies, guides, documents, runbooks and the wiki" },
      { to: "/guides", label: "How-to guides", icon: "book-open", tip: "Step-by-step manuals" },
      { to: "/policies", label: "Policies, Compliance & SOPs", icon: "shield", tip: "Company policies, IT compliance and SOPs (PDF), with read confirmations" },
      { to: "/links", label: "Links", icon: "link", tip: "Essential internal and external sites" },
    ]),
    ...fam("f-tools", "Utilities", "wrench", "Charts on your data, file and PDF tools, and service status", [
      { to: "/data-explorer", label: "Data explorer", icon: "chart", tip: "Drag-and-drop charts on dashboard data or your own file" },
      ...when(can("console:kasm"), { to: "/workspaces", label: "Workspaces", icon: "monitor", tip: "A browser or desktop that runs on the server" }),
      { to: "/convert/", label: "File converter", icon: "refresh", ext: true, tip: "Convert documents, audio, video and images" },
      { to: "https://pdf.example.com/", label: "PDF tools", icon: "file-text", ext: true, tip: "Merge, split, sign and compress PDFs" },
      { to: "/status", label: "Service status", icon: "activity", tip: "Is everything up? Live service status" },
    ]),
  ] });

  if ((staff && (admin || designer)) || isWfAdmin) {
    rawSections.push({ id: "admin", title: "Admin", items: [
      ...fam("f-admin", "Manage", "settings", "Who can do what, department designs, workflows and the audit log", [
        ...(staff && admin ? [
          { to: "/manage/rules", label: "Access & permissions", icon: "lock", tip: "People and their effective access, rules, groups, department templates, sessions and audit" },
        ] : []),
        ...when(staff && designer && !admin, { to: "/manage/layouts", label: "Department designs", icon: "layout-grid", tip: "Tabs, panels and colours per department" }),   // admins reach it as a tab of Access & permissions
        ...when(isWfAdmin, { to: "/manage/workflows", label: "Workflow designer", icon: "sliders", tip: "Request forms, approval chains and webhooks" }),
        ...(staff && me.user.superadmin ? [
          { to: "/lockout", label: "Emergency lockout", icon: "lock", tip: "Block one person everywhere at once, and undo it" },
          { to: "/automations", label: "Automations", icon: "zap", tip: "Watchers, approvals and work logs" },
          { to: "/gateway", label: "API gateway", icon: "layers", tip: "Service API allow-lists and rate limits" },
        ] : []),
      ], ["/manage/"]),
    ] });
  }

  const sections = rawSections.filter(s => s.items.length > 0);

  // My profile lives in the bottom user menu; keep personal items available for NextChrome and search/launcher without duplicating sidebar entries
  const profileEntry: NavEntry = { to: `/people/${me.user.username}`, label: "My profile", icon: "user", tip: "Your account, devices, equipment and tickets" };
  const personal: NavEntry[] = [
    profileEntry,
    { to: "/my-assets", label: "My equipment", icon: "laptop", tip: "Review and confirm the IT equipment you hold" },
    ...when(!can("feature:billing") && hasLine, { to: "/billing", label: "My phone bill", icon: "phone", tip: "Your SIM usage and bills" }),
    { to: "/push", label: "Notifications", icon: "bell", tip: "Calls, messages and alerts on this browser and your phone" },
    { to: "/settings", label: "Settings", icon: "settings", tip: "Appearance, sound, notifications, quiet mode, privacy and Home layout" },
  ];

  const createItems: { to: string; icon: string; label: string }[] = [
    ...(can("tab:tickets") ? [{ to: "/tickets?new=ticket", icon: "ticket", label: "Ticket" }] : []),
    { to: "/tasks", icon: "tasks", label: "Task or card" },
    { to: "/bookings", icon: "calendar", label: "Room booking" },
    { to: "/leave", icon: "clock", label: "Leave request" },
    { to: "/notes", icon: "pencil", label: "Note" },
    { to: "/visitors", icon: "user-plus", label: "Expected visitor" },
    { to: "/documents?new=word", icon: "file-text", label: "Office document" },
  ];

  // Deduplicate & build flat catalog for Search Palette, App Launcher & App Centre
  const seenLauncherRoutes = new Set<string>();
  const launcherItems: { id?: string; sep?: string; label?: string; icon?: string; c?: string; tip?: string }[] = [];

  const flat = (xs: NavEntry[]) => xs.flatMap(x => (x.kids?.length ? x.kids : [x]));
  const catalogSections = [{ id: "pinned", title: "Pinned", items: pinned }, ...sections];
  for (const s of catalogSections) {
    const entries = s.id === "people-hr" ? [...flat(s.items), profileEntry] : flat(s.items);
    const chunk: { id: string; label: string; icon: string; tip?: string; cat: string }[] = [];
    for (const it of entries) {
      if (seenLauncherRoutes.has(it.to)) continue;
      seenLauncherRoutes.add(it.to);
      chunk.push({
        id: it.ext ? `ext:${it.to}` : it.to,
        label: it.label,
        icon: it.icon,
        tip: it.tip,
        cat: s.title,
      });
    }
    if (chunk.length) {
      launcherItems.push({ sep: s.title });
      for (const c of chunk) launcherItems.push(c as never);
    }
  }

  const seenSearchRoutes = new Set<string>();
  const seenSearchKeys = new Set<string>();
  const searchEntries: SearchEntry[] = [];
  const pushSearch = (e: SearchEntry, uniqueRoute = false) => {
    if (uniqueRoute && seenSearchRoutes.has(e.to)) return;
    const key = e.to + "|" + e.label;
    if (seenSearchKeys.has(key)) return;
    seenSearchRoutes.add(e.to);
    seenSearchKeys.add(key);
    searchEntries.push(e);
  };

  for (const p of pinned) {
    pushSearch({ label: p.label, hint: p.tip || "Pinned", icon: p.icon, to: p.to, cat: "Pinned", kind: "Page" }, true);
  }
  for (const sec of sections) {
    const entries = sec.id === "people-hr" ? [...flat(sec.items), profileEntry] : flat(sec.items);
    for (const it of entries) {
      pushSearch({
        label: it.label,
        hint: `${sec.title}${it.tip ? ` · ${it.tip}` : ""}`,
        icon: it.icon,
        to: it.to,
        external: it.ext,
        cat: sec.title,
        kind: it.ext ? "Window" : "Page",
      }, true);
    }
  }
  for (const [k, c] of Object.entries(me.consoles)) {
    const sp = CONSOLE_META[k];
    if (!sp) continue;
    pushSearch({ label: sp.title, hint: `Console · ${sp.sub}`, icon: sp.icon, to: `/consoles/${k}`, color: sp.color, cat: "IT", kind: "Console" });
    for (const v of sp.views) {
      pushSearch({ label: `${sp.title} › ${v.label}`, hint: "Console view", icon: v.icon || sp.icon, to: `/consoles/${k}?v=${v.key}`, color: sp.color, cat: "IT", kind: "Console" });
      if (c.level !== "read") {
        for (const a of v.toolbar || []) {
          pushSearch({
            label: `${a.label} (${sp.title})`,
            hint: "Console quick action",
            icon: a.icon || "plus",
            to: `/consoles/${k}?v=${v.key}&act=${encodeURIComponent(a.label)}`,
            color: sp.color,
            cat: "Actions",
            kind: "Action",
          });
        }
      }
    }
  }
  // Department tabs cards
  for (const t of tabs) {
    for (const g of t.groups) {
      for (const k of g.cards) {
        const c = me.cards[k];
        if (!c) continue;
        const h = inApp(c.href);
        const pg = toPage(h);
        pushSearch({
          label: c.name,
          hint: `${t.label} · ${g.name}`,
          icon: "chevron",
          to: pg || h,
          openWindow: !pg && Object.prototype.hasOwnProperty.call(winProps(h), "data-win"),
          cat: t.label,
          kind: pg ? "Page" : "Window",
        });
      }
    }
  }

  // Settings tabs (/settings?tab=...) — mirrors pages/Settings.tsx permission gate for Admin tab
  const showSettingsAdmin = Boolean(admin || designer || isWfAdmin || me.user.superadmin);
  const settingsTabs: { id: string; label: string; hint: string; icon: string; adminOnly?: boolean }[] = [
    { id: "appearance", label: "Settings › Appearance", hint: "Theme, accent colour, wallpaper, display & opacity", icon: "sliders" },
    { id: "sound", label: "Settings › Sound", hint: "Master volume, chimes & test tones", icon: "volume" },
    { id: "notifications", label: "Settings › Notifications", hint: "Desktop pop-ups, severities & push alerts", icon: "bell" },
    { id: "quiet", label: "Settings › Quiet mode", hint: "Do not disturb timer & mute rules", icon: "bell-off" },
    { id: "accessibility", label: "Settings › Accessibility", hint: "Reduced motion, contrast, text size & haptics", icon: "eye" },
    { id: "privacy", label: "Settings › Privacy", hint: "Local cache, recents & history", icon: "shield" },
    { id: "home", label: "Settings › Home layout", hint: "Overview panels & Home preferences", icon: "home" },
    { id: "admin", label: "Settings › Admin", hint: "Admin shortcuts, workflows & permissions", icon: "lock", adminOnly: true },
  ];
  for (const st of settingsTabs) {
    if (st.adminOnly && !showSettingsAdmin) continue;
    pushSearch({
      label: st.label,
      hint: st.hint,
      icon: st.icon,
      to: `/settings?tab=${st.id}`,
      cat: "Settings",
      kind: "Setting",
    }, true);
  }

  // guided tours (lib/tours.ts): any page with ?tour=<name> starts one
  pushSearch({ label: "Take the dashboard tour", hint: "One-minute guided tour of Home and the menus", icon: "sparkles", to: "/?tour=home", cat: "Help", kind: "Page" });
  pushSearch({ label: "Data Explorer tour", hint: "How to build a chart in three steps", icon: "sparkles", to: "/data-explorer?tour=explorer", cat: "Help", kind: "Page" });

  return { pinned, sections, searchEntries, launcherItems, personal, createItems };
}


/** The family the current page belongs to (for the tabs at the top of a page), and which of its pages is open. */
export function familyFor(sections: NavSection[], path: string, search: string): { fam: NavEntry; cur: string } | null {
  const sp = new URLSearchParams(search);
  const matchKid = (k: NavEntry, requireQuery: boolean): boolean => {
    const [kp, kq] = k.to.split("?");
    if (kp !== path) return false;
    if (requireQuery) {
      if (!kq) return false;
      const want = new URLSearchParams(kq);
      return [...want].every(([a, b]) => sp.get(a) === b);
    }
    if (kq) return false;
    return !(path === "/control" && sp.get("cat"));
  };
  for (const requireQuery of [true, false]) {
    for (const sec of sections) for (const f of sec.items) {
      if (!f.kids?.length) continue;
      const exact = f.kids.find(k => matchKid(k, requireQuery));
      if (exact) return { fam: f, cur: exact.to };
    }
  }
  for (const sec of sections) for (const f of sec.items) {
    if (!f.kids?.length) continue;
    const owns = f.kids.some(k => k.to.split("?")[0] === path) || (f.match || []).some(m => path.startsWith(m));
    if (owns) {
      const con = path.match(/^\/consoles\/([a-z0-9_]+)/)?.[1], grp = con ? CONSOLE_META[con]?.group : undefined;   // a console page lights its group's tab
      const viaGroup = grp ? f.kids.find(k => k.to === `/control?cat=${grp}`)?.to : undefined;
      return { fam: f, cur: viaGroup || f.kids.find(k => k.to.split("?")[0] === path)?.to || "" };
    }
  }
  return null;
}
