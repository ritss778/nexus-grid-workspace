// The GA_* hooks the old dashboard modules call, implemented by the new app (data from the new back end).
import type { Me } from "../types";
import { toPage } from "../api";

declare global { interface Window { [k: string]: any } } // eslint-disable-line @typescript-eslint/no-explicit-any

const pc = new Map<string, { t: number; p: Promise<unknown[]> }>();
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function installBridge(me: Me, nav: (to: string) => void, openWin: (url: string, title?: string) => void) {
  const w = window;
  installFetchShim();
  w.__gaTixTab = true;            // the app has its own Tickets page: no ticket panel under every page
  // links the old modules open in a new tab (control centre "Go to"…): app pages open in the app, helper pages in a window
  if (!w.__nexusOpen) {
    w.__nexusOpen = true;
    const orig = w.open.bind(w);
    w.open = (url?: string | URL, target?: string, features?: string) => {
      const u = String(url || "");
      const path = u.startsWith(location.origin) ? u.slice(location.origin.length) : u;
      if (/^\/portal\/permissions/.test(path)) { nav("/manage/rules"); return null; }
      const to = (w.NEXUS_INAPP ? w.NEXUS_INAPP(path) : path) as string;
      { const pg = toPage(to); if (pg) { nav(pg); return null; } }
      if (/^\/(taskmgr|files|howto|access|tickets)\//.test(to) && w.GA_WIN) { w.GA_WIN.open({ id: "app-" + to, title: to.split("/")[1].replace(/^./, (c: string) => c.toUpperCase()), url: to }); return null; }
      return orig(url, target, features);
    };
  }
  w.GA_ME = { name: me.user.name, user: me.user.username, csrf: me.csrf, role: me.user.role, title: me.user.title, dept: me.user.department_name };
  w.GA_LOC = w.GA_LOC || null;            // set from the Sites page (head office) when known
  w.GA_ZOOM = 1;
  w.GA_NAV = nav;
  w.GA_REPORT = (where: string, e: unknown) => console.warn("[ga]", where, e);
  w.GA_TOAST = (msg: string) => dispatchEvent(new CustomEvent("nexus-toast", { detail: msg }));
  w.GA_ASIDE = (state: string) => dispatchEvent(new CustomEvent("nexus-aside", { detail: state }));
  w.GA_PROM = (q: string, range?: [number, number]) => {
    const now = Math.floor(Date.now() / 1000), k = q + "|" + (range ? range.join(",") : "");
    const hit = pc.get(k); if (hit && Date.now() - hit.t < 20e3) return hit.p;
    const url = range ? `/app/api/prom/query_range?query=${encodeURIComponent(q)}&start=${now - range[0]}&end=${now}&step=${range[1]}` : `/app/api/prom/query?query=${encodeURIComponent(q)}`;
    const p = fetch(url, { credentials: "same-origin" }).then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(j => j.data?.result || []).catch(() => []);
    pc.set(k, { t: Date.now(), p }); if (pc.size > 400) pc.delete(pc.keys().next().value!);
    return p;
  };
  // cards by name, with their Prometheus metrics (pinned cards on Home)
  const cards: Record<string, { m: [string, string, string][]; g: number; href: string }> = {};
  for (const [k, c] of Object.entries(me.cards)) { const m = (me as unknown as { card_metrics?: Record<string, [string, string, string][]> }).card_metrics?.[k]; if (m?.length) cards[c.name] = { m, g: 0, href: c.href }; }
  w.GA_CARDS = cards;
  w.GA_CARDWIN = (name: string) => { const c = Object.values(me.cards).find(x => x.name === name); if (c) openWin(c.href, c.name); };
  // Quick Links store synced per-browser + /api/compat/prefs (used by QuickLinks component & ContextMenu)
  if (!w.GA_QL) {
    type QLItem = { n: string; u: string; c?: string; f?: string; s?: string; i?: string };
    const ctx = () => (me.user.superadmin || me.user.manager ? "dash" : "user");
    const WEB: QLItem[] = [
      { n: "Perplexity", u: "https://www.perplexity.ai/", s: "https://www.perplexity.ai/search?q=%s", c: "#20b8cd", f: "AI" },
      { n: "ChatGPT", u: "https://chatgpt.com/", s: "https://chatgpt.com/?q=%s", c: "#10a37f", f: "AI" },
      { n: "YouTube", u: "https://www.youtube.com/", s: "https://www.youtube.com/results?search_query=%s", c: "#ff3b30", f: "Web" },
      { n: "Wikipedia", u: "https://en.wikipedia.org/", s: "https://en.wikipedia.org/w/index.php?search=%s", c: "#8e8e93", f: "Web" },
      { n: "GitHub", u: "https://github.com/", s: "https://github.com/search?type=repositories&q=%s", c: "#bf5af2", f: "Web" },
      { n: "Maps", u: "https://www.google.com/maps", s: "https://www.google.com/maps/search/%s", c: "#30d158", f: "Web" },
      { n: "Translate", u: "https://translate.google.com/", s: "https://translate.google.com/?sl=auto&tl=en&text=%s", c: "#64d2ff", f: "Web" },
    ];
    const QL_DEF: Record<string, QLItem[]> = {
      dash: [
        { n: "Tasks & boards", u: "/tasks", c: "#5ac8fa" },
        { n: "Wiki", u: "/guides", c: "#30d158" },
        { n: "App Centre", u: "/appcenter", c: "#bf5af2" },
        ...WEB,
        { n: "Assets", u: "https://inventory.example.com/", s: "https://inventory.example.com/hardware?search=%s", c: "#ff6ad5" },
        { n: "Proxmox", u: "https://pve.example.com/", c: "#ff9f0a", f: "Infrastructure" },
        { n: "OPNsense", u: "https://firewall.example.com/", c: "#ff6a3d", f: "Infrastructure" },
        { n: "TrueNAS", u: "https://nas.example.com/", c: "#0a84ff", f: "Infrastructure" },
      ],
      user: WEB.slice(),
    };
    let remoteQL: Record<string, QLItem[]> | null = null;
    const lsGet = (k: string): QLItem[] | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
    const lsSet = (k: string, v: QLItem[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private */ } };
    const readLinks = (): QLItem[] => {
      const c = ctx();
      const rem = remoteQL?.[c];
      if (Array.isArray(rem)) return rem.slice();
      const loc = lsGet(`ga-ql-${c}`);
      if (Array.isArray(loc)) return loc.slice();
      return (QL_DEF[c] || WEB).slice();
    };
    const saveRemote = (c: string, l: QLItem[]) => {
      remoteQL = { ...(remoteQL || {}), [c]: l };
      fetch("/app/api/compat/prefs", { credentials: "same-origin" })
        .then(r => (r.ok ? r.json() : {}) as Promise<Record<string, unknown>>)
        .then(cur => fetch("/app/api/compat/prefs", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": me.csrf || "" },
          body: JSON.stringify({ ...cur, qlinks: { ...((cur?.qlinks as Record<string, QLItem[]>) || {}), [c]: l } }),
        }))
        .catch(() => { /* fallback to localStorage */ });
    };
    fetch("/app/api/compat/prefs", { credentials: "same-origin" })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (j?.qlinks && typeof j.qlinks === "object") {
          remoteQL = j.qlinks;
          dispatchEvent(new Event("ga:ql"));
        }
      })
      .catch(() => { /* ignore */ });
    w.GA_QL = {
      ctx,
      links: () => readLinks(),
      set: (l: QLItem[]) => {
        const c = ctx();
        lsSet(`ga-ql-${c}`, l);
        saveRemote(c, l);
        dispatchEvent(new Event("ga:ql"));
      },
      reset: () => {
        const c = ctx();
        const def = (QL_DEF[c] || WEB).slice();
        lsSet(`ga-ql-${c}`, def);
        saveRemote(c, def);
        dispatchEvent(new Event("ga:ql"));
      },
    };
  }
  // pop-out windows the modules open (a panel drawn larger, CCTV snapshots…)
  w.GA_WIN = {
    open(o: { id: string; title: string; w?: number; h?: number; html?: string; url?: string; mount?: (body: HTMLElement) => void }) {
      document.getElementById("gw-" + o.id)?.remove();
      const scrim = document.createElement("div");
      scrim.className = "scrim center"; scrim.id = "gw-" + o.id;
      const body = o.url ? `<iframe src="${esc(o.url)}" style="width:100%;height:100%;border:0" allow="fullscreen"></iframe>` : (o.html || "");
      const pad = o.url ? "padding:0;overflow:hidden" : "overflow:auto;padding:12px";
      scrim.innerHTML = `<div class="window glass" style="width:min(${o.w || 1000}px,calc(var(--vw1, 100vw) * 0.96));height:min(${(o.h || 560) + 52}px,calc(var(--vh1, 100vh) * 0.92))"><header class="window-h"><button class="ib" data-x title="Back">←</button><b class="window-t">${esc(o.title)}</b><span class="spacer"></span><button class="ib" data-x title="Close (Esc)">✕</button></header><div class="window-b legacy-win" style="${pad}">${body}</div></div>`;
      const close = () => { scrim.remove(); removeEventListener("keydown", key); };
      const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
      scrim.addEventListener("click", e => { if (e.target === scrim || (e.target as HTMLElement).closest("[data-x]")) close(); });
      addEventListener("keydown", key);
      document.body.appendChild(scrim);
      o.mount?.(scrim.querySelector(".window-b") as HTMLElement);
      return { close };
    },
  };
  // the old Android-17 theme switch is a class on <html>
  dispatchEvent(new Event("ga-me"));
}

// Same shape the old notification module publishes: the list of alerts (it also publishes after you dismiss one).
export function publishAlerts(a: { items?: unknown[] } | null) {
  const items = (a?.items || []).filter((i: any) => i.sev !== "task"); // eslint-disable-line @typescript-eslint/no-explicit-any
  window.GA_ALERTS = items;
  dispatchEvent(new CustomEvent("ga-alerts", { detail: items }));
}

// Old addresses the modules call → the new back end. Installed once, before any module runs.
const MAP: [RegExp, string][] = [
  [/^\/whoami(?=\?|$)/, "/app/api/compat/whoami"], [/^\/portal\/prefs(?=\?|$)/, "/app/api/compat/prefs"], [/^\/portal\/look(?=\?|$)/, "/app/api/compat/look"],
  [/^\/portal\/notify(?=\?|$)/, "/app/api/live/alerts"], [/^\/portal\/switches(?=\?|$)/, "/app/api/switches"],
  [/^\/admin\/ad\/api\/state(?=\?|$)/, "/app/api/compat/adstate"], [/^\/admin\/ad\/api\/lock(?=\?|$)/, "/app/api/console/lock"], [/^\/prom\/api\/v1\//, "/app/api/prom/"],
];
export function installFetchShim() {
  const w = window;
  if (w.__nexusFetch) return;
  const orig = w.fetch.bind(w);
  w.__nexusFetch = true;
  w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    try { const u = new URL(url, location.href); if (u.origin === location.origin) url = u.pathname + u.search; } catch { /* keep */ }
    const m = MAP.find(([re]) => re.test(url));
    if (!m) return orig(input, init);
    const next = url.replace(m[0], m[1]);
    const h = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    if (h.has("X-CSRF") && !h.has("X-CSRF-Token")) h.set("X-CSRF-Token", h.get("X-CSRF") || "");
    if ((init?.method || "GET").toUpperCase() !== "GET" && !h.has("X-CSRF-Token") && w.GA_ME?.csrf) h.set("X-CSRF-Token", w.GA_ME.csrf);
    return orig(next, { ...init, headers: h, credentials: "same-origin" });
  };
}
