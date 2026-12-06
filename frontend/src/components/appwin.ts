// Every company web app opens INSIDE the dashboard, docked in the page area like a tab (no floating pop-up) (the classic frame's window manager, shown in the top-bar tray),
// instead of a new browser tab. The apps allow this because their traffic runs through the dashboard server's proxy, which lets only home.example.com frame them.
export interface AppDef { id: string; title: string; url: string; cat: string; color: string; desc: string; icon: string; admin?: boolean }

export const APPS: AppDef[] = [
  { id: "snipe", title: "Inventory (Snipe-IT)", url: "", cat: "Office", color: "#ffd60a,#ff9f0a", desc: "Equipment, licences and who has what", icon: "box" },
  { id: "tickets", title: "tickets (Zammad)", url: "", cat: "Office", color: "#ff6ad5,#bf5af2", desc: "The full ticket system", icon: "ticket" },
  { id: "vault", title: "Vault", url: "", cat: "Office", color: "#5ef0e0,#0a84ff", desc: "Shared passwords", icon: "lock" },
  { id: "pdf", title: "PDF tools", url: "", cat: "Office", color: "#ff6a88,#ff2d55", desc: "Merge, split, compress, sign — in your browser", icon: "file-text" },
  { id: "tasks", title: "Tasks & boards (Vikunja)", url: "", cat: "Office", color: "#5ac8fa,#007aff", desc: "Shared project boards, lists and Gantt", icon: "layout-grid" },
  { id: "wiki", title: "Wiki (BookStack)", url: "", cat: "Office", color: "#ffe066,#ff9f0a", desc: "Company and IT knowledge base", icon: "book-open" },
  { id: "convert", title: "File converter", url: "", cat: "Office", color: "#64d2ff,#0a84ff", desc: "Convert documents, images, audio and video — files are deleted after 2 hours", icon: "refresh" },
  { id: "pair", title: "PairDrop", url: "", cat: "Office", color: "#64d2ff,#0a84ff", desc: "Send files between your phone, laptop and PC — nothing is stored", icon: "share" },
  { id: "kasm", title: "Workspaces (Kasm)", url: "", cat: "Servers & network", color: "#bf5af2,#5e5ce6", desc: "Browsers and desktops that run in a window (IT admins)", icon: "monitor", admin: true },
  { id: "status", title: "Uptime Kuma", url: "", cat: "Monitoring", color: "#30d158,#00a86b", desc: "Monitors and the public status page", icon: "activity", admin: true },
  { id: "grafana", title: "Grafana", url: "", cat: "Monitoring", color: "#ff9f0a,#ff2d55", desc: "Charts and logs for the whole estate", icon: "activity", admin: true },
  { id: "pve", title: "Proxmox", url: "", cat: "Servers & network", color: "#ff9f0a,#e5540a", desc: "Virtual machines and containers", icon: "server", admin: true },
  { id: "nas", title: "TrueNAS", url: "", cat: "Servers & network", color: "#5ef0e0,#0a84ff", desc: "Storage, shares and snapshots", icon: "database", admin: true },
  { id: "fw", title: "OPNsense firewall", url: "", cat: "Servers & network", color: "#ff9f0a,#ff6a3d", desc: "Firewall and routing", icon: "shield", admin: true },
  { id: "netbox", title: "IP addresses (NetBox)", url: "", cat: "Servers & network", color: "#5cf08a,#00a86b", desc: "IP address management", icon: "network", admin: true },
  { id: "fog", title: "Imaging (FOG)", url: "", cat: "Devices", color: "#bf5af2,#5e5ce6", desc: "PC imaging and deployment", icon: "disc", admin: true },
  { id: "fleet", title: "Windows MDM (Fleet)", url: "", cat: "Devices", color: "#5ef0e0,#0a84ff", desc: "Managed Windows PCs", icon: "laptop", admin: true },
  { id: "traccar", title: "GPS tracking (Traccar)", url: "", cat: "Devices", color: "#30d158,#00a86b", desc: "Tablets and vehicles on a map", icon: "map-pin", admin: true },
  { id: "pbx", title: "Phone system", url: "", cat: "Devices", color: "#5cf08a,#00a86b", desc: "Grandstream PBX", icon: "phone", admin: true },
  { id: "n8n", title: "Automation (n8n)", url: "", cat: "Automation", color: "#ff6a88,#ff9f0a", desc: "Workflows (superadmins)", icon: "zap", admin: true },
  { id: "sso", title: "Single sign-on admin", url: "", cat: "Automation", color: "#8e8cff,#4a3cff", desc: "Authentik users and applications", icon: "key", admin: true },
];

// tile id -> [module id, which address of it] — filled from /api/product (the installation's settings) at start-up
const TILE: Record<string, [string, string?, string?]> = {
  snipe: ["assets", "SNIPE_URL"], tickets: ["tickets", "ZAMMAD_URL"], vault: ["vault"], pdf: ["pdf-tools"], tasks: ["tasks", "VIKUNJA_API_URL"],
  wiki: ["wiki"], kasm: ["workspaces", "KASM_URL"], status: ["uptime"], grafana: ["dashboards"], pve: ["hypervisor"], nas: ["storage", "TRUENAS_URL"],
  fw: ["firewall", "OPN_URL"], netbox: ["ipam", "NETBOX_URL"], fog: ["imaging", "FOG_URL", "/management/"], fleet: ["windows-mdm", "FLEET_URL"],
  traccar: ["android-mdm", "TRACCAR_URL"], pbx: ["phones", "PBX_URL"], n8n: ["automation", "N8N_URL"], sso: ["sso-admin", "AUTHENTIK_URL", "/if/admin/"],
};
type Links = Record<string, { url: string; urls: Record<string, string> }>;
let HOSTS = new Set<string>();

/** Point the tiles at this installation's apps; tiles of apps that are not connected are removed. */
export function applyLinks(links: Links) {
  for (let i = APPS.length - 1; i >= 0; i--) {
    const a = APPS[i], t = TILE[a.id], l = t && links[t[0]];
    const base = l ? (t[1] && l.urls[t[1]]) || l.url : "";
    if (base) a.url = base.replace(/\/$/, "") + (t[2] || "/");
    else APPS.splice(i, 1);
  }
  HOSTS = new Set(Object.values(links).flatMap(l => Object.values(l.urls)).map(u => { try { return new URL(u).hostname; } catch { return ""; } }).filter(Boolean));
}
if (typeof window !== "undefined") {
  fetch("/app/api/product", { credentials: "same-origin" }).then(r => (r.ok ? r.json() : null)).then(d => { if (d) { applyLinks(d.links || {}); window.dispatchEvent(new Event("nx-links")); } }).catch(() => undefined);
}

// is this address one of the organisation's own apps? (everything else — Google, Play Store, a file download — keeps opening normally)
export function isCompany(u: string): boolean {
  try {
    const x = new URL(u, location.href);
    if (x.origin === location.origin) return /^\/(wiki|n8n|ipam|translate|convert)(\/|$)/.test(x.pathname);
    return HOSTS.has(x.hostname);
  } catch { return false; }
}

export function appFor(u: string): AppDef | undefined {
  try {
    const x = new URL(u, location.href);
    return APPS.find(a => { const y = new URL(a.url, location.href); return y.hostname === x.hostname && (y.origin !== location.origin || x.pathname.startsWith("/" + y.pathname.split("/")[1])); });
  } catch { return undefined; }
}

declare global { interface Window { __gaOpen?: typeof window.open } }

// ---- Cloudflare Access: its sign-in page cannot be shown inside a frame, so an app you have not signed in to yet would be a blank window.
// A browser cannot tell from the outside whether you are signed in, so the first time an app is opened (and again after ~11 hours, the length of
// an Access session) a small panel offers the one-time sign-in in a pop-up window; "already signed in" skips it and is remembered the same way.
const OPEN_HOSTS = /^$/;                                    // hosts with no access gateway in front (none by default)
const KEY = (h: string) => "ga-access-" + h;
const fresh = (h: string) => { try { return Date.now() - +(localStorage.getItem(KEY(h)) || 0) < 11 * 3600 * 1000; } catch { return false; } };
const remember = (h: string) => { try { localStorage.setItem(KEY(h), String(Date.now())); } catch { /* private mode */ } };

function guardAccess(body: HTMLElement, url: string, host: string, title: string) {
  if (OPEN_HOSTS.test(host) || fresh(host) || !body.isConnected) return;
  if (getComputedStyle(body).position === "static") body.style.position = "relative";
  const ov = document.createElement("div"); ov.className = "gw-signin";
  ov.innerHTML = `<div><b>${title.replace(/[<>&]/g, "")}</b><p>Apps like this one ask you to sign in once; it then stays signed in for about 12 hours. Press <b>Sign in</b>: a small window opens and signs you in with your NEXUS-GRID account. Close it when you see the app, and this window loads it.</p>
    <div class="gw-si-a"><button type="button" class="btn primary" data-go>Sign in</button><button type="button" class="btn" data-skip>I'm already signed in</button></div><small data-msg></small></div>`;
  body.appendChild(ov);
  const msg = ov.querySelector("[data-msg]") as HTMLElement, reload = () => { const f = body.querySelector("iframe"); if (f) f.src = f.src; };
  const done = () => { remember(host); ov.remove(); reload(); };
  (ov.querySelector("[data-skip]") as HTMLElement).onclick = done;
  (ov.querySelector("[data-go]") as HTMLElement).onclick = () => {
    const open = (window.__gaOpen || window.open).bind(window), pop = open(url, "ga-signin", "width=620,height=760,menubar=no,toolbar=no");
    if (!pop) { msg.textContent = "Your browser blocked the pop-up. Allow pop-ups for this site and try again."; return; }
    msg.textContent = "Sign in in the small window, then close it…";
    const t = setInterval(() => { if (!ov.isConnected) { clearInterval(t); return; } if (pop.closed) { clearInterval(t); done(); } }, 700);
  };
}

/** Open a company URL in a dashboard window. Returns false when the window manager isn't there (the caller then opens a tab). */
export function openApp(url: string, title?: string): boolean {
  const gw = (window as unknown as { GA_WIN?: { open: (o: Record<string, unknown>) => unknown } }).GA_WIN; if (!gw) return false;
  const abs = new URL(url, location.href), a = appFor(abs.href), id = "app-" + abs.hostname + (abs.origin === location.origin ? abs.pathname.split("/")[1] : "");
  const external = abs.origin !== location.origin, t = title || a?.title || abs.hostname;
  gw.open({ id, title: t, url: abs.href, c: a?.color || "#64d2ff,#5e5ce6", w: 1280, h: 800, dock: true, mount: external ? (body: HTMLElement) => guardAccess(body, abs.href, abs.hostname, t) : undefined });
  return true;
}

