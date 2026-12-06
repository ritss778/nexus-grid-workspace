import { inLauncher } from "../lib/launcher";
// Canonical Navigation, Category Reorganization, Breadcrumbs & Unified Search Catalog
// Single source of truth for Sidebar (StudioShell), App Launcher, App Centre, Command Palette (Ctrl+K), and Department Custom Tabs.
import { inApp, toPage, winProps } from "../api";
import { CONSOLE_GROUPS, SPECS } from "../consoles/specs";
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

export interface SearchEntry {
  label: string;
  hint: string;
  icon: string;
  to: string;
  color?: [string, string];
  external?: boolean;
  openWindow?: boolean;
  cat: string;
  kind: "Page" | "Window" | "Console" | "Action";
}

const SKIP_ESTATE_TABS = new Set([
  "home", "for-you", "control-center", "tickets", "taskmgr",
  "howto", "files", "remote-desktops", "help", "vault",
]);

export function breadcrumbFor(path: string, search: string, tabs: Tab[]): string[] {
  const clean = path.replace(/^\/+/, "");
  if (!clean) return ["Home"];
  const [a, b] = clean.split("/");
  if (a === "t") {
    const t = tabs.find(x => x.key === b);
    const g = new URLSearchParams(search).get("g");
    return g ? [t?.label || b, g] : ["Department", t?.label || b];
  }
  if (a === "consoles") {
    const s = SPECS[b || ""];
    const vKey = new URLSearchParams(search).get("v");
    const vLabel = vKey ? s?.views.find(v => v.key === vKey)?.label : undefined;
    return vLabel ? ["Control Center", s?.title || b, vLabel] : ["Control Center", s?.title || b];
  }
  const MAP: Record<string, string> = {
    control: "Control Center",
    executive: "Executive Overview",
    compliance: "Compliance & Audit",
    tickets: "Tickets",
    tasks: "Tasks & Boards",
    erp: "Remote Desktops",
    notes: "Notes & Focus",
    today: "Today",
    inbox: "Inbox",
    appcenter: "App Centre",
    explorer: "My Files",
    documents: "Office Suite",
    doc: "Office Editor",
    translate: "Translate",
    downloads: "Downloads",
    people: "People Directory",
    bookings: "Room Booking",
    leave: "Leave Planner",
    visitors: "Visitors",
    calendar: "Company Calendar",
    sites: "Sites & Plants",
    announcements: "Announcements",
    birthdays: "Birthdays",
    kudos: "Shout-outs",
    polls: "Polls",
    suggestions: "Suggestion Box",
    links: "Company Links",
    onboarding: "Onboarding",
    offboarding: "Leaving",
    "asset-confirm": "Asset Confirmation",
    billing: "Mobile Billing",
    "my-assets": "My Equipment",
    push: "Phone Alerts",
    ask: "Ask AI Assistant",
    docs: "Wiki",
    guides: "How-To Guides",
    policies: "Policies",
    status: "Service Status",
    alerts: "Alerts Center",
    cctv: "CCTV Live",
    infrastructure: "Infrastructure Map",
    estate3d: "Estate 3D",
    infra3d: "Infrastructure 3D",
    "data-explorer": "Data Explorer",
    devices: "Devices 360",
    reliability: "Reliability & Backups",
    incidents: "Incidents",
    logs: "Logs",
    capacity: "Capacity Planner",
    speed: "Internet Speed",
    taskmanager: "Task Manager",
    maintenance: "Maintenance",
    runbooks: "Runbooks",
    checklist: "IT Checklist",
    report: "Estate Report",
    toolbox: "IT Toolbox",
    automations: "Automations",
    gateway: "API Gateway",
    sso: "Single Sign-On",
    ecosystem: "Ecosystem",
    manage: "Manage",
    admin: "Manage",
  };
  const SUB: Record<string, string> = {
    users: "People & Access",
    layouts: "Department Designs",
    rules: "Permissions",
    system: "Sessions & Audit",
  };
  const tail = b ? [SUB[b] || (b[0].toUpperCase() + b.slice(1))] : [];
  return [MAP[a] || a, ...tail];
}

export function buildNavigation(opts: {
  me: Me;
  can: (area: string, need?: "read" | "modify" | "full") => boolean;
  unread: number;
  hasLine: boolean;
}) {
  const { me, can, unread, hasLine } = opts;
  const tabs = me.layout.tabs;
  const hasTab = (k: string) => tabs.some(t => t.key === k);
  const consolesCount = Object.keys(me.consoles).filter(k => SPECS[k]).length;
  const staff = can("feature:estate") || consolesCount > 0;
  const isHr = Boolean((me.user as unknown as { hr?: boolean }).hr);

  // ── Information architecture (Impeccable "distill" + "clarify"): five plain groups, one entry per job; related pages are a FAMILY —
  // one sidebar entry, its pages as tabs at the top of each page (components/FamilyTabs) and in the NEXUS-GRID app. Nothing was removed:
  // every page keeps its address, permissions decide what is listed, and a family with one visible page is a plain link.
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
    ...(inLauncher() ? [{ to: "/android", label: "Apps on this phone", icon: "smartphone", tip: "Apps on this phone or tablet" }] : []),
  ];

  const sections: NavSection[] = [];

  sections.push({ id: "work", title: "Work", items: [
    ...fam("f-tickets", "Tickets & boards", "ticket", "Support tickets, tasks people send you, and project boards", [
      ...when(hasTab("tickets"), { to: "/tickets", label: "Tickets", icon: "ticket", tip: "IT and company support tickets, and tasks" }),
      { to: "/tasks", label: "Boards", icon: "tasks", tip: "Project boards and lists" },
    ]),
    { to: "/notes", label: "Notes", icon: "pencil", tip: "Private notes, checklists and the focus timer" },
    ...fam("f-calendar", "Calendar & rooms", "calendar", "Company calendar, room and car booking, leave and visitors", [
      { to: "/calendar", label: "Calendar", icon: "calendar", tip: "Holidays, milestones and deadlines" },
      { to: "/bookings", label: "Rooms & cars", icon: "calendar", tip: "Meeting rooms, projector and pool vehicles" },
      { to: "/leave", label: "Leave", icon: "clock", tip: "Request leave and see who is away" },
      { to: "/visitors", label: "Visitors", icon: "user-plus", tip: "Reception log and expected guests" },
    ]),
    ...fam("f-files", "Files & documents", "folder", "Your files, Office documents and published downloads", [
      ...when(can("tab:files"), { to: "/explorer", label: "Files", icon: "folder", tip: "NAS folders and this device" }),
      { to: "/documents", label: "Documents", icon: "file-text", tip: "Create and edit Word, Excel and PowerPoint files" },
      ...when(can("feature:downloads_page"), { to: "/downloads", label: "Downloads", icon: "download", tip: "Published software, forms and installers" }),
    ]),
    ...when(hasTab("vault"), { to: "/t/vault", label: "Passwords", icon: "shield", tip: "Shared company passwords (Vault)" }),
    ...when(can("feature:erp_web"), { to: "/erp", label: "Remote desktops", icon: "monitor", tip: "ERP sessions in the browser or as .rdp" }),
  ] });

  sections.push({ id: "company", title: "Company", items: [
    ...fam("f-people", "People", "users", "Who is who, birthdays and shout-outs", [
      ...when(consolesCount > 0, { to: "/people", label: "Directory", icon: "users", tip: "Everyone, with their account, devices, SIMs and equipment" }),
      { to: "/birthdays", label: "Birthdays", icon: "cake", tip: "Colleagues celebrating this month" },
      { to: "/kudos", label: "Shout-outs", icon: "star", tip: "Thank and recognise colleagues" },
    ], ["/people/"]),
    ...fam("f-news", "News & feedback", "bell", "Announcements, polls and the suggestion box", [
      { to: "/announcements", label: "Announcements", icon: "bell", tip: "Company notices and urgent bulletins" },
      { to: "/polls", label: "Polls", icon: "chart", tip: "Anonymous votes and surveys" },
      { to: "/suggestions", label: "Suggestions", icon: "message", tip: "Ideas and feedback for management" },
    ]),
    { to: "/sites", label: "Sites", icon: "globe", tip: "Your offices and sites: local time, weather and health" },
    ...fam("f-hr", "HR & equipment", "user-plus", "Joiners, leavers, equipment forms and phone bills", [
      ...(isHr ? [
        { to: "/onboarding", label: "Joiners", icon: "user-plus", tip: "New joiner setup and account requests" },
        { to: "/offboarding", label: "Leavers", icon: "leave", tip: "Leaving checklists and access removal" },
      ] : []),
      ...when(can("feature:asset_confirm"), { to: "/asset-confirm", label: "Equipment forms", icon: "check", tip: "Send and audit staff equipment forms" }),
      ...when(can("feature:billing"), { to: "/billing", label: "Phone bills", icon: "phone", tip: "e& and du SIM bills and analytics" }),
    ]),
  ] });

  sections.push({ id: "knowledge", title: "Knowledge", items: [
    { to: "/ask", label: "Ask NEXUS-GRID AI", icon: "sparkles", tip: "The company's private AI assistant" },
    ...fam("f-wiki", "Wiki & guides", "book-open", "Knowledge base, how-to guides, policies and useful links", [
      { to: "/docs", label: "Wiki", icon: "book-open", tip: "Company and IT knowledge base" },
      { to: "/guides", label: "How-to guides", icon: "book-open", tip: "Step-by-step manuals" },
      { to: "/policies", label: "Policies", icon: "shield", tip: "Company policies and acknowledgements" },
      { to: "/links", label: "Links", icon: "link", tip: "Essential internal and external sites" },
    ]),
    ...fam("f-tools", "Tools", "wrench", "Charts on your data, translation, file and PDF tools", [
      { to: "/data-explorer", label: "Data explorer", icon: "chart", tip: "Drag-and-drop charts on dashboard data or your own file" },
      { to: "/translate", label: "Translate", icon: "message", tip: "Private translator" },
      { to: "/convert/", label: "File converter", icon: "refresh", ext: true, tip: "Convert documents, audio, video and images" },
      { to: "https://pdf.example.com/", label: "PDF tools", icon: "file-text", ext: true, tip: "Merge, split, sign and compress PDFs" },
    ]),
    { to: "/status", label: "Service status", icon: "activity", tip: "Is everything up? Live service status" },
  ] });

  if (staff) {
    const estateTabs = tabs.filter(t => !SKIP_ESTATE_TABS.has(t.key) && t.groups.length > 0);
    const conGroups = CONSOLE_GROUPS.filter(([g]) => Object.keys(me.consoles).some(k => SPECS[k]?.group === g));
    sections.push({ id: "ops", title: "IT operations", items: [
      ...fam("f-overview", "Overview", "gauge", "Estate SLA, the printable report and the service map", [
        { to: "/executive", label: "Executive", icon: "gauge", tip: "SLA, site health and risk" },
        { to: "/report", label: "Estate report", icon: "file-text", tip: "Printable infrastructure summary" },
        { to: "/ecosystem", label: "Ecosystem", icon: "grid", tip: "How all 40+ services fit together" },
      ]),
      ...fam("f-alerts", "Alerts & incidents", "bell", "Live alerts, the incident timeline and maintenance windows", [
        ...when(can("feature:alerts"), { to: "/alerts", label: "Alerts", icon: "bell", tip: "Active monitoring alerts" }),
        { to: "/incidents", label: "Incidents", icon: "danger", tip: "Downtime and recovery timeline" },
        { to: "/maintenance", label: "Maintenance", icon: "wrench", tip: "Planned windows that silence alerts" },
      ]),
      ...fam("f-infra", "Infrastructure", "network", "Maps, 3D views, capacity, speed and live servers", [
        { to: "/infrastructure", label: "Map", icon: "network", tip: "Topology and by-purpose map" },
        { to: "/infra3d", label: "3D stack", icon: "layers", tip: "The estate as an exploded 3D stack" },
        { to: "/estate3d", label: "Estate 3D", icon: "globe", tip: "Interactive 3D scenes" },
        { to: "/capacity", label: "Capacity", icon: "trend-up", tip: "Disk growth and exhaustion forecasts" },
        { to: "/speed", label: "Internet speed", icon: "zap", tip: "WAN and LAN benchmarks" },
        ...when(can("tab:taskmgr"), { to: "/taskmanager", label: "Task manager", icon: "activity", tip: "Live sessions, processes and services" }),
      ]),
      { to: "/devices", label: "Devices", icon: "laptop", tip: "Every computer, phone and tablet: Fleet, MeshCentral, Headwind and Snipe-IT" },
      ...fam("f-security", "Security", "shield-check", "Cameras, compliance and single sign-on", [
        ...when(can("feature:cctv"), { to: "/cctv", label: "CCTV", icon: "camera", tip: "Live cameras and motion events" }),
        { to: "/compliance", label: "Compliance", icon: "shield-check", tip: "Certificate expiry and audit log" },
        { to: "/sso", label: "Single sign-on", icon: "key", tip: "Sign-in service health" },
      ]),
      ...fam("f-reliability", "Reliability", "shield-check", "Backups, logs, daily checks, runbooks and IT tools", [
        { to: "/reliability", label: "Backups & safety", icon: "shield-check", tip: "SQL, NAS and OneDrive backups and the safety score" },
        { to: "/logs", label: "Logs", icon: "file-text", tip: "Search system and app logs" },
        { to: "/checklist", label: "Checklist", icon: "check", tip: "Daily, weekly and monthly IT checks" },
        { to: "/runbooks", label: "Runbooks", icon: "book-open", tip: "Standard operating procedures" },
        { to: "/toolbox", label: "Toolbox", icon: "sliders", tip: "Ping, port scan, DNS lookup and subnet calculator" },
      ]),
      ...fam("f-estate", "Estate views", "layers", "Live service cards by area", estateTabs.map(t => ({
        to: `/t/${t.key}`, label: t.label, icon: t.icon || "layers", tip: `${t.label}: live service cards`,
      })), ["/t/"]),
      ...(consolesCount > 0 ? fam("f-consoles", "Consoles", "layout-grid", `${consolesCount} admin consoles, grouped by what they manage`, [
        { to: "/control", label: "All", icon: "layout-grid", tip: "Every console you can open", badge: consolesCount },
        ...conGroups.map(([g, label]) => ({ to: `/control?cat=${g}`, label, icon: "layout-grid", tip: `${label} consoles`, badge: Object.keys(me.consoles).filter(k => SPECS[k]?.group === g).length })),
      ], ["/consoles/"]).map(e => ({ ...e, badge: consolesCount })) : []),
    ] });

    if (admin || designer) {
      sections.push({ id: "admin", title: "Admin", items: [
        ...fam("f-admin", "Dashboard admin", "settings", "Who can do what, department designs, the Android launcher and the audit log", [
          ...(admin ? [
            { to: "/manage/users", label: "People & access", icon: "users", tip: "AD users, groups and what they can open" },
            { to: "/manage/rules", label: "Permissions", icon: "lock", tip: "Grant or restrict consoles, pages and features" },
            { to: "/manage/access", label: "Access groups", icon: "key", tip: "AD groups per console, page and feature: add a person to grant read-only, interact or modify" },
          ] : []),
          ...when(designer, { to: "/manage/layouts", label: "Department designs", icon: "layout-grid", tip: "Tabs, panels and colours per department" }),
          ...(admin ? [
            { to: "/manage/launcher", label: "Android launcher", icon: "smartphone", tip: "Quick settings and kiosk control per device" },
            { to: "/manage/system", label: "Sessions & audit", icon: "settings", tip: "Active sessions, break-glass switches and the audit log" },
          ] : []),
          ...(me.user.superadmin ? [
            { to: "/automations", label: "Automations", icon: "zap", tip: "Watchers, approvals and work logs" },
            { to: "/gateway", label: "API gateway", icon: "layers", tip: "Service API allow-lists and rate limits" },
          ] : []),
        ], ["/manage/"]),
      ] });
    }
  }

  // personal pages live in the profile menu; they stay searchable and in the launcher
  const personal: NavEntry[] = [
    { to: `/people/${me.user.username}`, label: "My profile", icon: "user", tip: "Your account, devices, equipment and tickets" },
    { to: "/my-assets", label: "My equipment", icon: "laptop", tip: "Review and confirm the IT equipment you hold" },
    ...when(!can("feature:billing") && hasLine, { to: "/billing", label: "My phone bill", icon: "phone", tip: "Your SIM usage and bills" }),
    { to: "/push", label: "Phone alerts", icon: "send", tip: "Alerts to the ntfy app on your phone" },
  ];

  // Deduplicate & build flat catalog for Search Palette, App Launcher & App Centre
  const seenRoutes = new Set<string>();
  const launcherItems: { id?: string; sep?: string; label?: string; icon?: string; c?: string; tip?: string }[] = [];

  const flat = (xs: NavEntry[]) => xs.flatMap(x => (x.kids?.length ? x.kids : [x]));
  for (const s of [...sections, { id: "me", title: "Me", items: personal }]) {
    if (s.id === "control") continue; // Consoles are passed separately to Launcher
    launcherItems.push({ sep: s.title });
    for (const it of flat(s.items)) {
      if (seenRoutes.has(it.to)) continue;
      seenRoutes.add(it.to);
      launcherItems.push({
        id: it.ext ? `ext:${it.to}` : it.to,
        label: it.label,
        icon: it.icon,
        tip: it.tip,
        cat: s.title,
      } as never);
    }
  }

  const searchEntries: SearchEntry[] = [];
  const pushSearch = (e: SearchEntry) => {
    if (!seenRoutes.has(e.to + "|" + e.label)) {
      seenRoutes.add(e.to + "|" + e.label);
      searchEntries.push(e);
    }
  };

  for (const p of pinned) {
    pushSearch({ label: p.label, hint: p.tip || "Pinned", icon: p.icon, to: p.to, cat: "Pinned", kind: "Page" });
  }
  for (const sec of [...sections, { id: "me", title: "Me", items: personal }]) {
    if (sec.id === "control") continue;
    for (const it of flat(sec.items)) {
      pushSearch({
        label: it.label,
        hint: `${sec.title}${it.tip ? ` · ${it.tip}` : ""}`,
        icon: it.icon,
        to: it.to,
        external: it.ext,
        cat: sec.title,
        kind: it.ext ? "Window" : "Page",
      });
    }
  }
  for (const [k, c] of Object.entries(me.consoles)) {
    const sp = SPECS[k];
    if (!sp) continue;
    pushSearch({ label: sp.title, hint: `Console · ${sp.sub}`, icon: sp.icon, to: `/consoles/${k}`, color: sp.color, cat: "Control Center", kind: "Console" });
    for (const v of sp.views) {
      pushSearch({ label: `${sp.title} › ${v.label}`, hint: "Console view", icon: v.icon || sp.icon, to: `/consoles/${k}?v=${v.key}`, color: sp.color, cat: "Control Center", kind: "Console" });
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

  // guided tours (lib/tours.ts): any page with ?tour=<name> starts one
  pushSearch({ label: "Take the dashboard tour", hint: "One-minute guided tour of Home and the menus", icon: "sparkles", to: "/?tour=home", cat: "Help", kind: "Page" });
  pushSearch({ label: "Data Explorer tour", hint: "How to build a chart in three steps", icon: "sparkles", to: "/data-explorer?tour=explorer", cat: "Help", kind: "Page" });

  return { pinned, sections, searchEntries, launcherItems, personal };
}


/** The family the current page belongs to (for the tabs at the top of a page), and which of its pages is open. */
export function familyFor(sections: NavSection[], path: string, search: string): { fam: NavEntry; cur: string } | null {
  const sp = new URLSearchParams(search);
  for (const sec of sections) for (const f of sec.items) {
    if (!f.kids?.length) continue;
    const exact = f.kids.find(k => { const [kp, kq] = k.to.split("?"); if (kp !== path) return false; if (!kq) return !(path === "/control" && sp.get("cat")); const want = new URLSearchParams(kq); return [...want].every(([a, b]) => sp.get(a) === b); });
    if (exact) return { fam: f, cur: exact.to };
    const owns = f.kids.some(k => k.to.split("?")[0] === path) || (f.match || []).some(m => path.startsWith(m));
    if (owns) {
      const con = path.match(/^\/consoles\/([a-z0-9_]+)/)?.[1], grp = con ? SPECS[con]?.group : undefined;   // a console page lights its group's tab
      const viaGroup = grp ? f.kids.find(k => k.to === `/control?cat=${grp}`)?.to : undefined;
      return { fam: f, cur: viaGroup || f.kids.find(k => k.to.split("?")[0] === path)?.to || "" };
    }
  }
  return null;
}
