// Small API client: same-origin cookies, CSRF header on every change, 401 → sign-in page.
export const BASE = "/app";          // API, helper services and built assets
// pages live at the root of the site (home.example.com/consoles/android); old /app/<page> links still work (nginx redirects them)
export const PAGE_RE = /^\/(?:$|\?|t\/|android|control|consoles\/|tickets|chat|erp|downloads|cctv|alerts|manage|signin|explorer|store(?=\/|\?|$)|guides|onboarding|taskmanager|sites|billing|hr-update\/|asset-confirm|my-assets|inbox|people|devices|birthdays|bugs|infrastructure|infra3d|automations|incidents|capacity|checklist|report|runbooks|maintenance|toolbox|documents|doc|gateway|tasks|ecosystem|docs|sso|logs|reliability|push|speed|translate|bookings|leave|requests|my-hr|attendance|training|meetings|team|hr|expiry|fleet|travel|shift|stores|it-assets|settings|preferences|visitors|notes|appcenter|policies|suggestions|calendar|today|polls|kudos|canteen|emergency|market|jobs|reviews|one-on-ones|skills|governance|itops|offboarding|lockout|workspaces|operations|wallboard|soc|announcements|links|ask|data-explorer|estate3d|executive|compliance|status)/;
export const toPage = (to: string): string | null => {
  if (/^\/app\/(api|svc|assets|auth)\//.test(to)) return null;
  if (to === "/app" || to.startsWith("/app/") || to.startsWith("/app?")) to = to.slice(4) || "/";
  to = to.replace(/^\/admin(?=\/|$)/, "/manage");
  return PAGE_RE.test(to) ? to : null;
};
let csrf = "";
export const setCsrf = (t: string) => { csrf = t; };
export const csrfToken = () => csrf;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(BASE + path, {
    method,
    credentials: "same-origin",
    headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(method !== "GET" ? { "X-CSRF-Token": csrf, ...(path.startsWith("/svc/") ? { "X-GA-Tix": "1" } : {}) } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  window.dispatchEvent(new Event("ga-net-ok"));   // a real answer from the server: the connection works (hides a stale "offline" banner)
  if (r.status === 401 && !path.startsWith("/auth/")) {
    if (!location.pathname.startsWith("/signin")) location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new ApiError(401, "Not signed in");
  }
  if (!r.ok) {
    let msg = r.statusText || `Request failed (${r.status})`;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : typeof j.error === "string" ? j.error : j.detail ? JSON.stringify(j.detail) : msg; } catch { /* not json */ }
    throw new ApiError(r.status, msg);
  }
  if (method !== "GET") announceChange(path, body);
  if (r.status === 204) return undefined as T;
  return r.json() as Promise<T>;
}

// Live sync: every successful change to tasks or tickets is announced, so the Tasks/Tickets pages and KILO's tabs reload at once
// (same backend APIs, no duplicated logic). Finishing work also fires "ga-celebrate" (KILO's celebration).
export type ChangeKind = "tasks" | "tickets" | "grow";
function announceChange(path: string, body: unknown) {
  const kind: ChangeKind | null = path.startsWith("/api/tasks/") ? "tasks" : path.startsWith("/svc/tickets/") ? "tickets"
    : /^\/api\/(ideas|goals|pulse|rewards|kudos|progress)/.test(path) ? "grow" : null;
  if (!kind) return;
  window.dispatchEvent(new CustomEvent("ga-changed", { detail: kind }));
  const b = (body || {}) as Record<string, unknown>;
  const finished = (kind === "tasks" && b.done === true) || (kind === "tickets" && (/\/done$/.test(path) || ["closed", "resolved"].includes(String(b.state || ""))));
  if (finished) window.dispatchEvent(new CustomEvent("ga-celebrate", { detail: kind }));
}
export const onChange = (kinds: ChangeKind[], cb: () => void) => {
  const h = (e: Event) => { if (kinds.includes((e as CustomEvent).detail)) cb(); };
  window.addEventListener("ga-changed", h);
  return () => window.removeEventListener("ga-changed", h);
};

export const api = {
  get: <T,>(p: string) => call<T>("GET", p),
  post: <T,>(p: string, b?: unknown) => call<T>("POST", p, b ?? {}),
  put: <T,>(p: string, b?: unknown) => call<T>("PUT", p, b ?? {}),
  patch: <T,>(p: string, b?: unknown) => call<T>("PATCH", p, b ?? {}),
  del: <T,>(p: string) => call<T>("DELETE", p),
};

// old dashboard helpers and consoles keep working at their own paths; the new app reaches the helper services via /app/svc/
export const svc = (name: string, path: string) => `${BASE}/svc/${name}/${path.replace(/^\//, "")}`;

// links to the old pages open inside the new app instead of leaving it
const CONSOLE_RE = /^\/admin\/(ad|mdm|android|vpn|apps|servers|assets|fog|terminal|truenas|downloads|cloudflare|netscan|vault|pbx|print|paperless|wifi|ipam|jobs|ai|automation|lanwatch|kasm|hosts|posture|authentik|certs|firewall)\b/;
// internal service addresses → published names (same list as /opt/nexus-grid/engine/modules/public_urls.py)
const PUBLIC: [string, string][] = [];          // internal → public addresses are rewritten by the server (public_urls)
export const publicUrl = (u: string) => { for (const [a, b] of PUBLIC) if (u === a || u.startsWith(a + "/") || u.startsWith(a + "?")) return b + u.slice(a.length); return u; };

export const inApp = (href: string) => {
  if (!href) return href;
  href = publicUrl(href);
  const m = href.match(CONSOLE_RE);
  if (m) return `/consoles/${m[1]}`;
  if (/^\/cctv\/?(\?|$)/.test(href)) return `/cctv`;
  if (/^\/tickets\/?/.test(href)) return `/tickets`;
  if (/^\/portal\/guac/.test(href)) return `/erp`;
  if (/^\/portal\/permissions/.test(href)) return `/manage/rules`;
  if (/^\/admin\/?$/.test(href)) return `/control`;
  const w = href.match(/^\/portal\/web\/([a-z]+)(?:\/([a-z-]+))?/);
  if (w) return `${BASE}/api/erp/web?site=${w[1]}${w[2] ? `&app=${w[2]}` : ""}`;
  const r = href.match(/^\/portal\/rdp\/([a-z]+)(?:\/([a-z-]+)-(office|remote))?\.rdp/);
  if (r) return `${BASE}/api/erp/rdp?site=${r[1]}${r[2] ? `&app=${r[2]}&variant=${r[3]}` : ""}`;
  if (/^\/files\/?(\?|$)/.test(href)) return "/explorer";
  if (/^\/taskmgr\/?(\?|$)/.test(href)) return "/taskmanager";
  if (/^\/howto\/?(\?|$)/.test(href)) return "/guides";
  if (/^\/portal\/onboard\/?(\?|$)/.test(href)) return "/onboarding";
  if (href === "/" || href.startsWith("/#")) return `/`;
  return href;
};
// open in the app's window (instead of a new browser tab): external sites and the helper pages
export const winProps = (href: string, title?: string): Record<string, string> =>
  /^https?:/.test(href) || /^\/(taskmgr|access|guacamole)\b/.test(href) || /\/api\/erp\/web/.test(href) ? { "data-win": title || "" } : {};
