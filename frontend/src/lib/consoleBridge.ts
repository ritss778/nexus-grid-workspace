// Console bridge for the NEXUS-GRID Android app's native console screens (batches 34–39).
// The ~30 IT consoles are described by code in consoles/specs.ts (functions decide titles, statuses, actions…). Instead of copying that
// logic into Kotlin, the native screen asks THIS page (loaded underneath it) to run the very same spec and hand back plain, ready-to-draw data.
// So a console changed in specs.ts changes on the web and in the app at once. Server-side permission checks are unchanged (same API calls).
// Only installed inside the KILO-Workspace app; the specs load on first use. Results go back through the bridge op "res".
import { api, ApiError } from "../api";
import type { Action, Field, Item, Spec, View } from "../consoles/types";
import { launcher } from "./launcher";

type Fmt = (v: unknown, f?: string) => string;
let specsP: Promise<Record<string, Spec>> | null = null;
let fmtP: Promise<Fmt> | null = null;
const specs = () => (specsP ||= import("../consoles/specs").then(m => m.SPECS));
const fmt = () => (fmtP ||= import("../consoles/Console").then(m => m.fmtVal));
let meP: Promise<Item> | null = null;
const me = () => (meP ||= api.get<Item>("/api/me").catch(e => { meP = null; throw e; }));
const RANK: Record<string, number> = { none: 0, read: 1, modify: 2, full: 3 };
const cache = new Map<string, Item>();                                         // last data of each console view (details & actions reuse it)
const order = new Map<string, string[]>();
const extra = new Map<string, Item[]>();                                       // items met outside a list (AD tree) so details/actions find them                                     // ids in the order the list was last shown (details step through these)

async function ctx(area: string, vkey?: string) {
  const spec = (await specs())[area];
  if (!spec) throw Object.assign(new Error("Unknown console"), { status: 404 });
  const lvl = String((await me()).consoles?.[area]?.level || "none");
  const view = vkey ? spec.views.find(v => v.key === vkey) : undefined;
  if (vkey && !view) throw Object.assign(new Error("Unknown view"), { status: 404 });
  const can = (need?: string) => RANK[lvl] >= RANK[need || "modify"];
  return { spec, lvl, view: view as View, can, f: await fmt() };
}
const call = <T,>(area: string, m: "GET" | "POST", route: string, body?: Item) =>
  m === "GET" ? api.get<T>(`/api/console/${area}/${route}`) : api.post<T>(`/api/console/${area}/${route}`, body);
const get = (it: Item, f: Field) => (typeof f.key === "function" ? f.key(it) : f.key.split(".").reduce<unknown>((o, k) => (o as Item)?.[k], it));
const routeOf = (v: View) => (typeof v.route === "function" ? v.route({}) : v.route);
// action references: "t<i>" = toolbar action i, "a<i>" = item action i
const actOf = (v: View, ref: string): Action | undefined => (ref[0] === "t" ? v.toolbar : v.actions)?.[+ref.slice(1)];
const kindOf = (a: Action) => (a.go ? "go" : a.custom ? "custom" : a.open ? "open" : "run");
const actMeta = (a: Action, ref: string) => ({ ref, label: a.label, icon: a.icon || "", danger: !!a.danger, confirm: a.confirm || "", form: !!a.form?.length, kind: kindOf(a), custom: a.custom || "", multi: !!a.multi, quick: !!a.quick });

function itemsOf(area: string, v: View): Item[] { const d = cache.get(`${area}/${v.key}`); return d ? v.pick(d) || [] : []; }
function findItem(area: string, v: View, id: string): Item | undefined { return itemsOf(area, v).find(x => v.id(x) === id) || (extra.get(`${area}/${v.key}`) || []).find(x => v.id(x) === id); }
const KIND_VIEW: Record<string, string> = { user: "users", group: "groups", computer: "computers", ou: "ous" };

const SECRET = /pass|secret|token|key$/i;
function kv(obj: Item, f: Fmt, depth = 0): unknown[] {
  return Object.entries(obj).filter(([k, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !SECRET.test(k)).flatMap(([k, v]): unknown[] => {
    const label = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
    if (Array.isArray(v) && v.length && typeof v[0] === "object")
      return [{ t: "rows", label: `${label} · ${v.length}`, rows: v.slice(0, 40).map(x => Object.entries(x as Item).filter(([, y]) => y !== null && typeof y !== "object").slice(0, 6).map(([kk, y]) => `${kk} ${y}`).join(" · ")) }];
    if (v && typeof v === "object" && !Array.isArray(v)) return depth < 1 ? [{ t: "group", label, kv: kv(v as Item, f, depth + 1) }] : [];
    const ff = /(^|_)(seen|last|created|updated|uploaded|at|time|enrolled|started|finished|boot|lastboot|expiry|first)$|At$/i.test(k) && typeof v === "number" && v > 1e9 ? "epoch"
      : /(bytes|size|memory|mem_total|total|used|free|available|allocated)$/i.test(k) && typeof v === "number" && v > 1e6 ? "bytes"
        : /(uptime|_s)$/i.test(k) && typeof v === "number" ? "secs" : typeof v === "boolean" ? "bool" : Array.isArray(v) ? "list" : undefined;
    return [[label, f(v, ff)]];
  });
}

const GA_CON = {
  async meta(area: string) {
    const { spec, lvl, can } = await ctx(area);
    return {
      area, title: spec.title, sub: spec.sub, icon: spec.icon, color: spec.color, level: lvl, overview: !!spec.overview,
      views: spec.views.map(v => ({
        key: v.key, label: v.label, icon: v.icon || "", section: v.section || v.label, custom: v.custom && v.custom !== "chart" ? v.custom : "",
        tree: !!v.tree, map: !!v.map, track: !!v.trackRoute, empty: v.empty || "", filters: (v.filters || []).map(x => x[0]), sorts: (v.sorts || []).map(x => x[0]), groups: (v.groupBy || []).map(x => x[0]),
        toolbar: (v.toolbar || []).map((a, i) => [a, i] as const).filter(([a]) => can(a.need)).map(([a, i]) => actMeta(a, `t${i}`)),
        multi: (v.actions || []).map((a, i) => [a, i] as const).filter(([a]) => a.multi && can(a.need)).map(([a, i]) => actMeta(a, `a${i}`)),
      })),
    };
  },
  state: (area: string) => call<Item>(area, "GET", "state"),
  async overview(area: string) {
    const { spec, can } = await ctx(area);
    if (!spec.overview) return null;
    const d = await call<Item>(area, "GET", spec.overview.route);
    return {
      tiles: spec.overview.tiles(d).map(([l, v, t, go]) => [l, typeof v === "number" ? v.toLocaleString() : String(v ?? "—"), t || "", go || ""]),
      lists: (spec.overview.lists?.(d) || []).map(l => ({ title: l.title, rows: l.rows.slice(0, 14).map(r => [String(r[0]), String(r[1]), r[2] || ""]) })),
      web: spec.web?.(d) || "",
      quick: spec.views.flatMap(v => (v.toolbar || []).map((a, i) => [a, i] as const).filter(([a]) => can(a.need)).map(([a, i]) => ({ view: v.key, ...actMeta(a, `t${i}`) }))),
      pages: spec.views.filter(v => v.custom && v.custom !== "chart").map(v => ({ view: v.key, label: v.label, icon: v.icon || "" })),
    };
  },
  async list(area: string, vkey: string, o: { q?: string; flt?: number; sort?: number; grp?: number } = {}) {
    const { spec, view: v, can, lvl, f } = await ctx(area, vkey);
    const d = await call<Item>(area, "GET", routeOf(v));
    cache.set(`${area}/${vkey}`, d);
    const items = v.pick(d) || [];
    const flt = v.filters?.[(o.flt || 0) - 1]?.[1], ql = (o.q || "").toLowerCase();
    let shown = items.filter(it => (!flt || flt(it)) && (!ql || JSON.stringify(it).toLowerCase().includes(ql)));
    const sf = v.sorts?.[(o.sort || 0) - 1]?.[1]; if (sf) shown = [...shown].sort(sf);
    const gf = v.groupBy?.[(o.grp || 0) - 1]?.[1];
    const groups: [string, Item[]][] = [];
    if (!gf) groups.push(["", shown]); else { const m = new Map<string, Item[]>(); for (const it of shown) { const k = gf(it) || "Other"; m.set(k, [...(m.get(k) || []), it]); } groups.push(...[...m.entries()].sort((a, b) => b[1].length - a[1].length)); }
    const card = (it: Item) => {
      const title = v.title(it) || "—";
      const avail = (v.actions || []).map((a, i) => [a, i] as const).filter(([a]) => can(a.need) && (!a.when || a.when(it)));
      const marked = avail.filter(([a]) => a.quick), qa = (marked.length ? marked : avail.filter(([a]) => !a.danger && !a.multi).slice(0, 2)).slice(0, 3);
      return {
        id: v.id(it), title, subtitle: v.subtitle?.(it) || "", status: v.status?.(it) || null,
        badges: (v.badges?.(it) || []).filter(Boolean).map(b => (Array.isArray(b) ? b : [b, ""])), meter: v.meter?.(it) || null,
        fields: (v.fields || []).slice(0, 8).map(fl => [fl.label, fl.fmt === "img" ? "QR code — open details" : f(get(it, fl), fl.fmt)]),
        icon: v.icon_of?.(it)?.toLowerCase() || v.icon || spec.icon,
        geo: v.map ? [Number(v.map.lat(it)) || 0, Number(v.map.lon(it)) || 0] : null,
        toggles: (v.toggles || []).map((t, i) => [t, i] as const).filter(([t]) => !t.when || t.when(it))
          .map(([t, i]) => ({ i, label: t.label, on: !!t.on(it), can: RANK[lvl] >= RANK[t.need || "modify"], confirmOff: t.confirmOff ? t.confirmOff.replace("{name}", title) : "" })),
        quick: qa.map(([a, i]) => actMeta(a, `a${i}`)),
      };
    };
    order.set(`${area}/${vkey}`, groups.flatMap(([, rows]) => rows.map(it => v.id(it))));
    return { total: items.length, shown: shown.length, counts: (v.filters || []).map(x => items.filter(x[1]).length), groups: groups.map(([name, rows]) => ({ name, count: rows.length, items: rows.slice(0, 300).map(card) })) };
  },
  async detail(area: string, vkey: string, id: string) {
    const { view: v, can, lvl, f } = await ctx(area, vkey);
    const it = findItem(area, v, id); if (!it) throw new Error("This item is no longer in the list — refresh.");
    let more: Item = {};
    if (v.detail) { const qs = new URLSearchParams(v.detailParam ? v.detailParam(it) : { id: v.id(it) }).toString(); more = await call<Item>(area, "GET", `${v.detail}?${qs}`).catch(() => ({})); }
    const all = { ...it, ...more }, title = v.title(it) || "—";
    const ids = order.get(`${area}/${vkey}`) || itemsOf(area, v).map(x => v.id(x)), pos = ids.indexOf(id);
    const flat = (o: Item, pre = ""): string[] => Object.entries(o).flatMap(([k, val]) => val === null || val === "" || SECRET.test(k) ? [] : typeof val === "object" && !Array.isArray(val) ? flat(val as Item, pre + k + ".") : [`${pre}${k}: ${Array.isArray(val) ? val.map(x => (typeof x === "object" ? JSON.stringify(x) : x)).join(", ") : val}`]);
    return {
      id, title, subtitle: v.subtitle?.(it) || "", status: v.status?.(it) || null,
      fields: (v.fields || []).map(fl => { const val = get(all, fl); return fl.fmt === "img" && String(val || "").startsWith("data:image/") ? { label: fl.label, img: String(val) } : [fl.label, f(val, fl.fmt)]; }),
      kv: kv(all, f), panels: (v.panels || []).map((p, i) => ({ i, title: p.title, on: !!p.route(it) })).filter(p => p.on),
      toggles: (v.toggles || []).map((t, i) => [t, i] as const).filter(([t]) => !t.when || t.when(it))
        .map(([t, i]) => ({ i, label: t.label, on: !!t.on(it), can: RANK[lvl] >= RANK[t.need || "modify"], confirmOff: t.confirmOff ? t.confirmOff.replace("{name}", title) : "" })),
      actions: (v.actions || []).map((a, i) => [a, i] as const).filter(([a]) => can(a.need) && (!a.when || a.when(it))).map(([a, i]) => actMeta(a, `a${i}`)),
      prev: pos > 0 ? ids[pos - 1] : "", next: pos >= 0 && pos < ids.length - 1 ? ids[pos + 1] : "", pos: pos + 1, of: ids.length,
      copy: [title, v.subtitle?.(it) || "", "", ...flat(all)].join("\n"),
    };
  },
  async panel(area: string, vkey: string, id: string, i: number) {
    const { view: v, f } = await ctx(area, vkey);
    const it = findItem(area, v, id), p = v.panels?.[i]; if (!it || !p) throw new Error("Not found");
    const route = p.route(it); if (!route) return { kv: [] };
    const r = await call<Item>(area, "GET", route); const d = p.pick ? p.pick(r) : r;
    if (Array.isArray(d)) {
      const rows = d as Item[], cols = p.cols || (rows[0] ? Object.keys(rows[0]).filter(k => typeof rows[0][k] !== "object").slice(0, 6) : []);
      return { cols: cols.map(c => c.replace(/_/g, " ")), rows: rows.slice(0, 300).map(r2 => cols.map(c => f(r2[c], typeof r2[c] === "boolean" ? "bool" : undefined))) };
    }
    return { kv: kv((d || {}) as Item, f) };
  },
  async form(area: string, vkey: string, ref: string, ids: string[]) {
    const { view: v } = await ctx(area, vkey);
    const a = actOf(v, ref); if (!a) throw new Error("Unknown action");
    const it = ids[0] ? findItem(area, v, ids[0]) : undefined, data = cache.get(`${area}/${vkey}`) || {};
    const fields = await Promise.all((a.form || []).map(async fl => {
      let sug: unknown[] | null = null;
      if (fl.suggest) { const s = fl.suggest; sug = await call<Item>(area, "GET", s.route).then(d => (s.pick(d) || []).slice(0, 800).map(x => [s.value(x), s.label(x), s.sub?.(x) || ""])).catch(() => []); }
      const init = fl.init ? fl.init(it) : fl.type === "checkbox" ? false : "";
      return { key: fl.key, label: fl.label, type: fl.type || "text", required: !!fl.required, hint: fl.hint || "", placeholder: fl.placeholder || "", value: init ?? "",
        options: fl.options ? fl.options(data, it) : null, suggest: sug };
    }));
    return { ...actMeta(a, ref), fields, name: it ? a.confirmName?.(it) || v.title(it) || "" : "", count: ids.length };
  },
  async run(area: string, vkey: string, ref: string, ids: string[], form: Item, typed = "") {
    const { view: v, can } = await ctx(area, vkey);
    const a = actOf(v, ref); if (!a || !can(a.need)) throw new Error("Not allowed");
    const its = ids.map(id => findItem(area, v, id)).filter(Boolean) as Item[];
    if (a.go) return { go: its[0] ? a.go(its[0]) : "" };
    for (const fl of a.form || []) if (fl.type === "number" && typeof form[fl.key] === "string" && form[fl.key] !== "") form[fl.key] = +form[fl.key];
    const targets = its.length ? its : [{}];
    let last: Item = {};
    for (const t of targets) {
      const b = a.body ? a.body(t, form) : { ...form };
      if (a.confirm === "type") b.confirm = typed;
      last = a.route ? await call<Item>(area, "POST", a.route, b) : {};
    }
    const dl = last.download as { name: string; mime?: string; b64: string } | undefined;      // a console may hand back a file: save it on the phone
    if (dl?.b64) await launcher("saveFile", { name: dl.name, mime: dl.mime || "application/octet-stream", data: dl.b64 }).catch(() => undefined);
    return { message: typeof last.message === "string" && last.message ? last.message : `${a.label} — done${targets.length > 1 ? ` for ${targets.length}` : ""}.`, saved: !!dl?.b64 };
  },
  async toggle(area: string, vkey: string, id: string, i: number, on: boolean) {
    const { view: v, lvl } = await ctx(area, vkey);
    const it = findItem(area, v, id), t = v.toggles?.[i]; if (!it || !t) throw new Error("Not found");
    if (RANK[lvl] < RANK[t.need || "modify"]) throw new Error("Read-only for you");
    await call(area, "POST", t.route, t.body(it, on));
    return { message: `${v.title(it)} · ${t.label} ${on ? "on" : "off"}` };
  },
  // ---- batch 43/42: a map view's route history for one item (e.g. a tablet's GPS track)
  async track(area: string, vkey: string, id: string, hours: number, from = "", to = "") {
    const { view: v } = await ctx(area, vkey);
    const it = findItem(area, v, id);
    if (it && v.trackRoute) return call<Item>(area, "GET", v.trackRoute(it, hours));
    let qs = `number=${encodeURIComponent(id)}`;                                   // the Location → History view: by device number
    qs += from && to ? `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : `&hours=${hours}`;
    return call<Item>(area, "GET", `track?${qs}`);
  },
  // ---- batch 44: the Scripts tool's ready-made library (kept in consoles/Scripts.tsx)
  async scriptTemplates() { return (await import("../consoles/Scripts")).TEMPLATES; },
  // ---- batch 45: Active Directory as a folder tree; objects opened from it get their own view's details and actions
  tree: (area: string) => call<Item>(area, "GET", "tree"),
  async treeList(area: string, base: string) {
    const { spec, f } = await ctx(area);
    const r = await call<{ items: Item[] }>(area, "GET", `list?base=${encodeURIComponent(base)}`);
    return (r.items || []).map(it => {
      const v = spec.views.find(x => x.key === KIND_VIEW[String(it.kind)]);
      if (!v) return { id: String(it.dn || it.name), view: "", title: String(it.name || it.dn), subtitle: String(it.kind || ""), status: null, icon: "folder" };
      const k = `${area}/${v.key}`, l = (extra.get(k) || []).filter(x => v.id(x) !== v.id(it)); l.push(it); extra.set(k, l.slice(-500));
      return { id: v.id(it), view: v.key, title: v.title(it) || "—", subtitle: v.subtitle?.(it) || "", status: v.status?.(it) || null, icon: v.icon_of?.(it)?.toLowerCase() || v.icon || "folder",
        fields: (v.fields || []).slice(0, 3).map(fl => [fl.label, f(get(it, fl), fl.fmt)]) };
    });
  },
  // ---- batch 45: AD password reset (the web's PasswordReset dialog): who it is, then the reset itself
  async adUser(area: string, vkey: string, id: string) {
    const { view: v } = await ctx(area, vkey); const it = findItem(area, v, id); if (!it) throw new Error("Refresh the list and try again.");
    return { name: String(it.display || it.name || ""), sam: String(it.sam || ""), locked: !!it.locked, disabled: !!it.disabled };
  },
  async adPassword(area: string, vkey: string, id: string, password: string, mustChange: boolean, unlock: boolean) {
    const { view: v, can } = await ctx(area, vkey); if (!can("modify")) throw new Error("Not allowed");
    const it = findItem(area, v, id); if (!it?.dn) throw new Error("Refresh the list and try again.");
    await call(area, "POST", "user/password", { dn: it.dn, password, mustChange, unlock });
    return { ok: true };
  },
  async activity(area: string) {
    const rows = await call<Item[]>(area, "GET", "audit").catch(() => [] as Item[]);
    const tone = (x: string) => (/delete|remove|disable|stop|kill|expire|reset|off|cancel|unlink|purge/i.test(x) ? "crit" : /create|add|new|enable|start|upload|register|link|on\b|approve/i.test(x) ? "ok" : "info");
    return rows.slice(0, 300).map(r => ({ day: String(r.ts || "").slice(0, 10), time: String(r.ts || "").slice(11, 16), action: String(r.action || "").split(".").slice(1).join(" ").replace(/[_/]/g, " ") || r.action,
      target: String(r.target || ""), actor: String(r.actor || ""), ip: String(r.ip || ""), tone: tone(String(r.action || "")),
      extra: Object.entries(r).filter(([k]) => !["ts", "actor", "ip", "action", "target"].includes(k)).slice(0, 3).map(([k, x]) => `${k}: ${typeof x === "object" ? JSON.stringify(x).slice(0, 60) : x}`).join(" · ") }));
  },
};

/** Runs one GA_CON call for the app and posts {ok, data | error, status} back with its request id. */
async function answer(rid: string, fn: () => Promise<unknown>) {
  let r: Item;
  try { r = { ok: true, data: await fn() }; }
  catch (e) { r = { ok: false, error: String((e as Error)?.message || e), status: e instanceof ApiError ? e.status : (e as Item)?.status || 0 }; }
  launcher("res", { rid, data: r }).catch(() => undefined);
}

export function installConsoleBridge() {
  const w = window as unknown as Record<string, unknown>;
  w.GA_CON = GA_CON;
  w.GA_CON_CALL = (rid: string, name: keyof typeof GA_CON, args: unknown[]) => { answer(rid, () => (GA_CON[name] as (...a: unknown[]) => Promise<unknown>)(...args)); return 0; };
}
