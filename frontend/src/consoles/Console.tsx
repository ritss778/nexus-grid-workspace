import NexusMdm from "../pages/admin/NexusMdm";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { Icon } from "../components/bits";
import { Badge, Confirm, Drawer, Modal, PageHeader, Safe, Skeleton, Tile, UnlockPrompt, uiConfirm, useWindow } from "../components/ui";
import { useApp } from "../store";
import { downloadCsv, localDateIso } from "../lib/safe";
import { SPECS } from "./specs";
import type { Action, Field, Item, Spec, Suggest, Toggle, View } from "./types";
import { lazy, Suspense } from "react";
const MapView = lazy(() => import("./MapView"));
const TreeView = lazy(() => import("./TreeView"));
const Playback = lazy(() => import("./Playback"));
const Enrol = lazy(() => import("./Enrol"));
const Power = lazy(() => import("./Power"));
const Scripts = lazy(() => import("./Scripts"));
const GpoManager = lazy(() => import("./ADTools").then(m => ({ default: m.GpoManager })));
const UserWizard = lazy(() => import("./ADTools").then(m => ({ default: m.UserWizard })));
const AdAdvanced = lazy(() => import("./ADTools").then(m => ({ default: m.AdAdvanced })));
const PasswordReset = lazy(() => import("./ADTools").then(m => ({ default: m.PasswordReset })));
const KIND_VIEW: Record<string, string> = { user: "users", group: "groups", computer: "computers", ou: "ous" };

const RANK = { none: 0, read: 1, modify: 2, full: 3 } as const;

export function fmtVal(v: unknown, f?: string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (f === "bool") return v ? "Yes" : "No";
  if (f === "list") return Array.isArray(v) ? (v.length ? v.map(x => (typeof x === "object" ? (x as Item).name ?? JSON.stringify(x) : x)).join(", ") : "—") : String(v);
  if (typeof v === "number") {
    if (f === "bytes") { let n = v, i = 0; const u = ["B", "KB", "MB", "GB", "TB", "PB"]; while (Math.abs(n) >= 1024 && i < 5) { n /= 1024; i++; } return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; }
    if (f === "pct") return `${v.toFixed(v < 10 ? 1 : 0)}%`;
    if (f === "secs") return v >= 86400 ? `${(v / 86400).toFixed(1)} d` : v >= 3600 ? `${(v / 3600).toFixed(1)} h` : `${Math.round(v / 60)} min`;
    if (f === "ms") return `${Math.round(v)} ms`;
    if (f === "money") return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
    if (f === "ago" || f === "epoch") { const t = v > 1e12 ? v / 1000 : v; if (f === "epoch") return new Date(t * 1000).toLocaleString(); const s = Date.now() / 1000 - t; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; }
    return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (f === "ago" || f === "date") { const d = new Date(String(v)); if (!isNaN(+d)) return f === "date" ? d.toLocaleString() : fmtVal(d.getTime() / 1000, "ago"); }
  if (typeof v === "object") return Array.isArray(v) ? `${v.length} items` : JSON.stringify(v);
  return String(v);
}
const get = (it: Item, f: Field) => (typeof f.key === "function" ? f.key(it) : f.key.split(".").reduce<unknown>((o, k) => (o as Item)?.[k], it));

export default function Console({ area: areaProp, embedded }: { area?: string; embedded?: boolean } = {}) {
  const { area: routeArea = "" } = useParams();
  const area = areaProp || routeArea;   // the Unified MDM page embeds the Windows and Android consoles as tabs
  const spec0 = SPECS[area];
  // inside Unified MDM the Windows tab keeps its own name, not the combined console's
  const spec = embedded && area === "mdm" && spec0 ? { ...spec0, title: "Windows PCs", sub: "Fleet + MeshCentral · PCs, policies, software, scripts, remote control" } : spec0;
  const { me } = useApp();
  const nav = useNavigate();
  const lvl = me.consoles[area]?.level || "none";
  const [state, setState] = useState<{ unlocked: boolean; seconds_left: number } | null>(null);
  const [err, setErr] = useState("");
  const check = useCallback(() => {
    if (area === "nexusmdm") { setState({ unlocked: true, seconds_left: 0 }); return Promise.resolve(); }   // our own MDM: the app's own login and roles
    let tries = 0;
    const go = (): Promise<void> => api.get<{ unlocked: boolean; seconds_left: number }>(`/api/console/${area}/state`).then(setState).catch(e => {
      if ((e.status === undefined || e.status >= 500) && tries++ < 4) return new Promise<void>(r => setTimeout(r, 1200 * tries)).then(go);   // flaky mobile networks
      setErr(e.message);
    });
    return go();
  }, [area]);
  useEffect(() => { setState(null); setErr(""); check(); }, [check]);
  if (!spec || lvl === "none") return <div className="page"><PageHeader title="Console not available" sub="You don't have access to this console." /></div>;
  if (err) return <div className="page"><PageHeader title={spec.title} icon={spec.icon} color={spec.color} /><div className="glass empty err">{err}<div style={{ marginTop: 10 }}><button className="btn sm" onClick={() => { setErr(""); check(); }}><Icon name="refresh" size={14} />Try again</button></div></div></div>;
  if (!state) return <div className="page"><PageHeader title={spec.title} sub={spec.sub} icon={spec.icon} color={spec.color} /><Skeleton cards={8} /><Slow /></div>;
  if (area === "nexusmdm") return <NexusMdm level={lvl} />;
  if (!state.unlocked) return <div className="page"><PageHeader title={spec.title} sub={spec.sub} icon={spec.icon} color={spec.color} /><UnlockPrompt label={spec.title} onDone={check} onCancel={() => nav(-1)} /></div>;
  return <div className={embedded ? "c-embedded" : undefined} style={{ display: "contents" }}><ConsoleBody spec={spec} level={lvl} onLocked={() => setState(s => s && { ...s, unlocked: false })} /></div>;
}

function ConsoleBody({ spec, level, onLocked }: { spec: Spec; level: string; onLocked: () => void }) {
  useEffect(() => {   // remember recently opened consoles (Control Center shows them first)
    try { const r: string[] = JSON.parse(localStorage.getItem("nexus-recent-consoles") || "[]"); localStorage.setItem("nexus-recent-consoles", JSON.stringify([spec.area, ...r.filter(x => x !== spec.area)].slice(0, 8))); } catch { /* private */ }
  }, [spec.area]);
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("v") || (spec.overview ? "overview" : spec.views[0].key);
  const setTab = (v: string) => setSp(p => { p.set("v", v); p.delete("q"); return p; });
  const { toast } = useApp();
  const call = useCallback(async <T,>(method: "GET" | "POST", route: string, body?: Item): Promise<T> => {
    try { return method === "GET" ? await api.get<T>(`/api/console/${spec.area}/${route}`) : await api.post<T>(`/api/console/${spec.area}/${route}`, body); }
    catch (e) { if (e instanceof ApiError && e.status === 423) { onLocked(); toast("Locked — confirm your password again."); } throw e; }
  }, [spec.area, onLocked, toast]);
  const lock = async () => { await api.post("/api/console/lock"); onLocked(); };
  const view = spec.views.find(v => v.key === tab);
  // sections are the first row of tabs; the views of the open section are the second row
  const secs = useMemo(() => {
    const out: { name: string; icon?: string; views: View[] }[] = [];
    for (const v of spec.views) { const nm = v.section || v.label; const s = out.find(x => x.name === nm); if (s) s.views.push(v); else out.push({ name: nm, icon: v.icon, views: [v] }); }
    return out;
  }, [spec]);
  const curSec = secs.find(s => s.views.some(v => v.key === tab));
  return (
    <div className="page cpage" style={{ ["--c1" as string]: spec.color[0], ["--c2" as string]: spec.color[1] }}>
      <PageHeader title={spec.title} sub={<>{spec.sub} · <span className={`pill lv-${level}`}>{level}</span></>} icon={spec.icon} color={spec.color}
        actions={<button className="btn sm" onClick={lock} title="Lock every control centre now"><Icon name="lock" size={14} />Lock</button>} />
      <nav className="ctabs anim-in" aria-label={`${spec.title} sections`}>
        {spec.overview && <button className={tab === "overview" ? "on" : ""} onClick={() => setTab("overview")}><Icon name="dashboard" size={16} /><span>Overview</span></button>}
        {secs.map(s => <button key={s.name} className={curSec === s ? "on" : ""} onClick={() => setTab(s.views[0].key)}><Icon name={s.icon || spec.icon} size={16} /><span>{s.name}</span>{s.views.length > 1 && <small>{s.views.length}</small>}</button>)}
        <button className={tab === "activity" ? "on" : ""} onClick={() => setTab("activity")}><Icon name="history" size={16} /><span>Activity</span></button>
      </nav>
      {curSec && curSec.views.length > 1 && <nav className="ctabs2 anim-in" aria-label={curSec.name}>{curSec.views.map(v => <button key={v.key} className={tab === v.key ? "on" : ""} onClick={() => setTab(v.key)}>{v.icon && <Icon name={v.icon} size={14} />}{v.label}</button>)}</nav>}
      {tab === "overview" && spec.overview && <Safe label="Overview"><OverviewPanel spec={spec} call={call} onOpen={setTab} /></Safe>}
      {view && <Safe key={view.key} label={view.label}><ListView spec={spec} view={view} level={level} call={call} /></Safe>}
      {tab === "activity" && <Safe label="Activity"><Activity call={call} /></Safe>}
    </div>
  );
}

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;

function Slow({ what = "this console" }: { what?: string }) {
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 8000); return () => clearTimeout(t); }, []);
  return late ? <p className="faint" role="status" style={{ textAlign: "center", margin: "10px 0" }}>Still loading {what} — some machines answer slowly. It will appear as soon as they do.</p> : null;
}

// "Live · updated 4 s ago": a small heartbeat so you can see the numbers are being refreshed
function LiveChip({ stamp }: { stamp: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const t = setInterval(tick, 1000);
    const vis = () => { if (!document.hidden) setNow(Date.now()); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, []);
  const s = Math.max(0, Math.round((now - stamp) / 1000));
  return <div className="live-chip" role="status"><i aria-hidden="true" />Live, updated {s < 2 ? "just now" : s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`}</div>;
}

function OverviewPanel({ spec, call, onOpen }: { spec: Spec; call: Call; onOpen: (v: string) => void }) {
  const [d, setD] = useState<Item | null>(null), [err, setErr] = useState("");
  const { open } = useWindow();
  const [n, setN] = useState(0), [stampO, setStampO] = useState(Date.now());
  useEffect(() => {                                   // live: the overview refreshes itself every 15 s while the tab is visible
    let alive = true;
    const run = () => { if (!document.hidden) call<Item>("GET", spec.overview!.route).then(x => { if (!alive) return; setD(x); setStampO(Date.now()); }).catch(() => undefined); };
    const t = setInterval(run, 15000), v = () => { if (!document.hidden) run(); };
    document.addEventListener("visibilitychange", v);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", v); };
  }, [spec, call]);
  useEffect(() => {
    let alive = true, tries = 0, retryTimer = 0;
    setErr("");
    const go = () => call<Item>("GET", spec.overview!.route).then(d => { if (alive) { setD(d); setStampO(Date.now()); } }).catch(e => {
      if (!alive) return;
      if ((e.status === undefined || e.status >= 500) && tries++ < 3) retryTimer = window.setTimeout(() => { if (alive) go(); }, 1500 * tries); else setErr(e.message);
    });
    go();
    return () => { alive = false; window.clearTimeout(retryTimer); };
  }, [spec, call, n]);
  if (err) return <div className="glass empty err">{err}<div style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setN(x => x + 1)}><Icon name="refresh" size={14} />Try again</button></div></div>;
  if (!d) return <><Skeleton cards={6} /><Slow /></>;
  const tiles = spec.overview!.tiles(d);
  const lists = spec.overview!.lists?.(d) || [];
  const web = spec.web?.(d);
  return (
    <>
      <LiveChip stamp={stampO} />
      <section className="tiles anim-stagger">
        {tiles.map(([l, v, tone, go], i) => <Tile key={i} label={l} value={typeof v === "number" ? v.toLocaleString() : String(v ?? "—")} tone={tone || undefined} onClick={go ? () => onOpen(go) : undefined} />)}
      </section>
      <QuickActions spec={spec} web={web} openWeb={() => web && open(web, spec.title)} />
      <div className="cols anim-stagger">
        {lists.map(l => (
          <section key={l.title} className="panel glass">
            <header><h2>{l.title}</h2><small>{l.rows.length}</small></header>
            {l.rows.length === 0 ? <div className="faint">Nothing here.</div> : (
              (() => {
                const nums = l.rows.map(r => Number(String(r[1]).replace(/[^0-9.]/g, ""))), numeric = l.rows.length > 1 && l.rows.every((r, i) => /^\s*[\d.,]+\s*$/.test(String(r[1])) && Number.isFinite(nums[i]));
                if (!numeric) return <div className="rows">{l.rows.slice(0, 14).map((r, i) => <div key={i} className="row2"><span>{r[0]}</span><b className={r[2] ? `t-${r[2]}` : ""}>{r[1]}</b></div>)}</div>;
                const max = Math.max(...nums, 1), total = nums.reduce((a, b) => a + b, 0) || 1;
                return <div className="bars">{l.rows.slice(0, 14).map((r, i) => <div key={i} className="bar" title={`${r[0]}: ${r[1]} (${Math.round((100 * nums[i]) / total)}%)`} style={{ ["--w" as string]: `${(100 * nums[i]) / max}%`, ["--h" as string]: `${(i * 47) % 360}` }}>
                  <span className="bar-l">{r[0]}</span><span className="bar-t"><i /></span><b>{r[1]}<small>{Math.round((100 * nums[i]) / total)}%</small></b></div>)}</div>;
              })()
            )}
          </section>
        ))}
      </div>
    </>
  );
}

// shortcuts on the overview: every "toolbar" action of every tab (New user, Scan now, Purge cache…) and the custom pages
function QuickActions({ spec, web, openWeb }: { spec: Spec; web?: string; openWeb: () => void }) {
  const [, setSp] = useSearchParams();
  const { me } = useApp();
  const lvl = me.consoles[spec.area]?.level || "read";
  const ok = (a: Action) => RANK[lvl as keyof typeof RANK] >= RANK[a.need || "modify"];
  const acts = spec.views.flatMap(v => (v.toolbar || []).filter(ok).map(a => ({ v, a })));
  const pages = spec.views.filter(v => v.custom && v.custom !== "chart");
  if (!acts.length && !pages.length && !web) return null;
  return (
    <div className="qacts">
      <span className="qacts-t"><Icon name="zap" size={14} />Quick actions</span>
      {acts.map(({ v, a }) => <button key={v.key + a.label} className="qact" onClick={() => setSp(p => { p.set("v", v.key); p.set("act", a.label); return p; })}><Icon name={a.icon || "play"} size={14} />{a.label}</button>)}
      {pages.map(v => <button key={v.key} className="qact alt" onClick={() => setSp(p => { p.set("v", v.key); p.delete("act"); return p; })}><Icon name={v.icon || "arrow-right"} size={14} />{v.label}</button>)}
      {web && <button className="qact ghost" onClick={openWeb}><Icon name="external" size={14} />Original web console</button>}
    </div>
  );
}

function ListView(props: { spec: Spec; view: View; level: string; call: Call }) {
  const { view, call, level } = props;
  if (view.custom && view.custom !== "chart") return (
    <Suspense fallback={<Skeleton cards={6} />}>
      {view.custom === "scripts" ? <Scripts call={call} level={level} /> : view.custom === "power" ? <Power call={call} /> : view.custom === "playback" ? <Playback call={call} /> : view.custom === "adadvanced" ? <AdAdvanced call={call} level={level} /> : view.custom === "gpo" ? <GpoManager call={call} level={level} />
        : <Enrol kind={view.custom.replace("enrol-", "") as "windows" | "android" | "vpn"} call={call} level={level} />}
    </Suspense>
  );
  return <CardsView {...props} />;
}

function CardsView({ spec, view, level, call }: { spec: Spec; view: View; level: string; call: Call }) {
  const [data, setData] = useState<Item | null>(null), [err, setErr] = useState("");
  const [sp, setSp] = useSearchParams();
  const q = sp.get("q") || "";
  const [flt, setFlt] = useState(0);
  const [sort, setSort] = useState(0), [grp, setGrp] = useState(0);
  const [over, setOver] = useState<Record<string, boolean>>({});     // toggles switched here, until the list reloads
  const { toast } = useApp();
  const [sel, setSel] = useState<Item | null>(null);
  const [selView, setSelView] = useState<View>(view);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [act, setAct] = useState<{ a: Action; items: Item[] } | null>(null);
  const [n, setN] = useState(0);
  const route = typeof view.route === "function" ? view.route({}) : view.route;
  const vkey = `nexus-v-${spec.area}-${view.key}`;
  const [mode, setMode] = useState<"cards" | "table">(() => { try { return (localStorage.getItem(vkey + "-mode") as "cards" | "table") || "cards"; } catch { return "cards"; } });
  const [live, setLive] = useState(() => { try { return localStorage.getItem(vkey + "-live") !== "0"; } catch { return true; } });
  const [stamp, setStamp] = useState(0);
  useEffect(() => { try { localStorage.setItem(vkey + "-mode", mode); localStorage.setItem(vkey + "-live", live ? "1" : "0"); } catch { /* private */ } }, [mode, live, vkey]);
  // live (on by default): refresh quietly every 15 s while the page is visible (no flicker, the list stays where it is)
  useEffect(() => {
    if (!live || view.tree) return;
    let alive = true;
    const t = setInterval(() => {
      if (document.hidden) return;
      call<Item>("GET", route).then(d => { if (alive) { setData(d); setOver({}); setStamp(Date.now()); } }).catch(() => undefined);
    }, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [live, route, call, view.tree]);
  useEffect(() => {
    if (view.tree) { setData({}); return; }
    let alive = true, tries = 0, retryTimer = 0;
    setData(null); setErr("");
    const go = () => call<Item>("GET", route).then(d => { if (alive) { setData(d); setOver({}); setStamp(Date.now()); } }).catch(e => {
      if (!alive) return;
      if ((e.status === undefined || e.status >= 500) && tries++ < 3) {
        retryTimer = window.setTimeout(() => { if (alive) go(); }, 1500 * tries);
      } else {
        setErr(e.message);
      }
    });
    go();
    return () => { alive = false; window.clearTimeout(retryTimer); };
  }, [route, call, n]);
  const items = useMemo(() => (data ? view.pick(data) || [] : []), [data, view]);
  const filtered = useMemo(() => {
    const f = view.filters?.[flt - 1]?.[1];
    const ql = q.toLowerCase();
    const out = items.filter(it => (!f || f(it)) && (!ql || JSON.stringify(it).toLowerCase().includes(ql)));
    const sf = view.sorts?.[sort - 1]?.[1];
    return sf ? [...out].sort(sf) : out;
  }, [items, q, flt, view, sort]);
  const groups = useMemo(() => {
    const gf = view.groupBy?.[grp - 1]?.[1];
    if (!gf) return [["", filtered]] as [string, Item[]][];
    const m = new Map<string, Item[]>();
    for (const it of filtered) { const k = gf(it) || "Other"; m.set(k, [...(m.get(k) || []), it]); }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [filtered, grp, view]);
  useEffect(() => {
    const want = sp.get("act");
    if (!want || !data) return;
    const a = (view.toolbar || []).find(x => x.label === want);
    if (a && canDo(a)) setAct({ a, items: [] });
    setSp(p => { p.delete("act"); return p; }, { replace: true });
  }, [data]); // eslint-disable-line
  const flip = async (t: Toggle, it: Item, v: boolean) => {
    const k = `${t.label}:${view.id(it)}`;
    if (!v && t.confirmOff && !(await uiConfirm({ title: t.label, text: t.confirmOff.replace("{name}", view.title(it)), danger: true, confirmLabel: "Switch off" }))) return;
    setOver(o => ({ ...o, [k]: v }));
    try { await call("POST", t.route, t.body(it, v)); toast(`${view.title(it)} · ${t.label} ${v ? "on" : "off"}`); }
    catch (e) { setOver(o => { const n = { ...o }; delete n[k]; return n; }); toast((e as Error).message); }
  };
  const tog = (t: Toggle, it: Item) => { const k = `${t.label}:${view.id(it)}`; return k in over ? over[k] : !!t.on(it); };
  const canDo = (a: Action) => RANK[level as keyof typeof RANK] >= RANK[a.need || "modify"];
  const multi = (view.actions || []).filter(a => a.multi && canDo(a));
  if (err) return <div className="glass empty err">{err}<div style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setN(x => x + 1)}><Icon name="refresh" size={14} />Try again</button></div></div>;
  return (
    <>
      <div className="toolbar glass anim-in">
        <div className="search2"><Icon name="search" size={15} /><input placeholder={`Search ${view.label.toLowerCase()}…`} value={q} onChange={e => setSp(p => { e.target.value ? p.set("q", e.target.value) : p.delete("q"); return p; }, { replace: true })} /></div>
        {view.sorts && <label className="selwrap" title="Sort"><Icon name="sort" size={14} /><select value={sort} onChange={e => setSort(+e.target.value)}><option value={0}>Default order</option>{view.sorts.map(([l], i) => <option key={l} value={i + 1}>{l}</option>)}</select></label>}
        {view.groupBy && <label className="selwrap" title="Group"><Icon name="layers" size={14} /><select value={grp} onChange={e => setGrp(+e.target.value)}><option value={0}>No grouping</option>{view.groupBy.map(([l], i) => <option key={l} value={i + 1}>By {l.toLowerCase()}</option>)}</select></label>}
        {view.filters && <div className="seg">{[["All", null] as const, ...view.filters].map(([l], i) => <button key={l} className={flt === i ? "on" : ""} onClick={() => setFlt(i)}>{l}{i > 0 && data ? ` ${items.filter(view.filters![i - 1][1]).length}` : ""}</button>)}</div>}
        <span className="faint">{data ? `${filtered.length} of ${items.length}` : ""}</span>
        <span className="spacer" />
        {picked.size > 0 && multi.map(a => <button key={a.label} className={"btn sm" + (a.danger ? " danger" : "")} onClick={() => setAct({ a, items: items.filter(it => picked.has(view.id(it))) })}>{a.label} ({picked.size})</button>)}
        {picked.size > 0 && <button className="btn sm" onClick={() => setPicked(new Set())}>Clear selection</button>}
        {(view.toolbar || []).filter(canDo).map(a => <button key={a.label} className="btn sm primary" onClick={() => setAct({ a, items: [] })}>{a.icon && <Icon name={a.icon} size={14} />}{a.label}</button>)}
        {!view.tree && !view.map && <div className="seg" title="Layout"><button className={mode === "cards" ? "on" : ""} onClick={() => setMode("cards")} title="Cards" aria-label="Cards view"><Icon name="grid" size={14} /></button><button className={mode === "table" ? "on" : ""} onClick={() => setMode("table")} title="Table — more on screen" aria-label="Table view"><Icon name="list" size={14} /></button></div>}
        {!view.tree && <button className="ib sm" title="Download as CSV (Excel)" aria-label="Download as CSV" disabled={!filtered.length} onClick={() => exportCsv(spec, view, filtered)}><Icon name="download" size={15} /></button>}
        <label className="sw sm" title="Refresh by itself every 15 seconds"><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} /><i />Live</label>
        {stamp > 0 && <span className="faint upd" title={new Date(stamp).toLocaleString()}>{new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
        <button className="ib" title="Refresh" aria-label="Refresh" onClick={() => setN(x => x + 1)}><Icon name="refresh" /></button>
      </div>
      {view.tree ? (
        <Suspense fallback={<Skeleton rows={8} />}><TreeView call={call} onOpen={it => { setSelView(spec.views.find(v => v.key === KIND_VIEW[it.kind]) || view); setSel(it); }} /></Suspense>
      ) : data && view.map ? (
        <Suspense fallback={<Skeleton rows={8} />}><MapView items={filtered} view={view} onOpen={setSel} track={view.trackRoute ? (it, h) => call("GET", view.trackRoute!(it, h)) : undefined} /></Suspense>
      ) : !data ? <Skeleton cards={9} /> : filtered.length === 0 ? <div className="glass empty">{view.empty || "Nothing to show."}</div> : (
        mode === "table" ? groups.map(([gname, rows]) => <section key={gname || "all"} className="cgroup">{gname && <h3 className="cgroup-h">{gname}<small>{rows.length}</small></h3>}
          <div className="ctable-wrap glass"><table className="ctable"><thead><tr>{multi.length > 0 && <th><input type="checkbox" className="pick" title="Select all shown" checked={rows.length > 0 && rows.every(it => picked.has(view.id(it)))} onChange={e => setPicked(p => { const n = new Set(p); rows.forEach(it => (e.target.checked ? n.add(view.id(it)) : n.delete(view.id(it)))); return n; })} /></th>}<th>Name</th>{view.status && <th>Status</th>}{(view.fields || []).slice(0, 6).map(f => <th key={f.label}>{f.label}</th>)}<th /></tr></thead>
            <tbody>{rows.slice(0, 1000).map(it => { const id = view.id(it), st = view.status?.(it), m = view.meter?.(it);
              const qa = (view.actions || []).filter(a => canDo(a) && (!a.when || a.when(it)) && !a.danger && !a.multi);
              return <tr key={id} className={picked.has(id) ? "picked" : ""} onClick={() => setSel(it)}>
                {multi.length > 0 && <td onClick={e => e.stopPropagation()}><input type="checkbox" className="pick" checked={picked.has(id)} onChange={() => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; })} /></td>}
                <td className="ct-name"><div className="ct-n"><span className="ct-ic" style={{ background: `linear-gradient(135deg, ${spec.color[1]}, ${spec.color[0]})` }}><Icon name={view.icon_of?.(it)?.toLowerCase() || view.icon || spec.icon} size={14} /></span><span><b>{view.title(it) || "—"}</b><small>{view.subtitle?.(it) || ""}</small>{m && <i className="ct-meter" title={m[1]}><i style={{ width: `${Math.min(100, Math.max(0, m[0]))}%`, background: m[0] > 90 ? "var(--crit)" : m[0] > 75 ? "var(--warn)" : undefined }} /></i>}</span></div></td>
                {view.status && <td>{st && <Badge tone={st[1]}>{st[0]}</Badge>}</td>}
                {(view.fields || []).slice(0, 6).map(f => <td key={f.label}>{fmtVal(get(it, f), f.fmt)}</td>)}
                <td className="ct-acts" onClick={e => e.stopPropagation()}>{qa.slice(0, 3).map(a => <button key={a.label} className="ib sm" title={a.label} aria-label={a.label} onClick={() => setAct({ a, items: [it] })}><Icon name={a.icon || "play"} size={14} /></button>)}</td>
              </tr>; })}</tbody></table></div></section>) :
        groups.map(([gname, rows]) => <section key={gname || "all"} className="cgroup">{gname && <h3 className="cgroup-h">{gname}<small>{rows.length}</small></h3>}<div className="cards anim-stagger">
          {rows.slice(0, 300).map(it => {
            const id = view.id(it), st = view.status?.(it), m = view.meter?.(it);
            return (
              <Safe key={id} label={view.title(it) || "Item"} compact><article className={"card xcard" + (picked.has(id) ? " picked" : "")} onClick={() => setSel(it)} tabIndex={0} onKeyDown={e => e.key === "Enter" && setSel(it)}>
                <div className="row">
                  {multi.length > 0 && <input type="checkbox" className="pick" checked={picked.has(id)} onClick={e => e.stopPropagation()} onChange={() => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; })} />}
                  <span className="mdi" style={{ background: `linear-gradient(135deg, ${spec.color[1]}, ${spec.color[0]})` }}><Icon name={view.icon_of?.(it)?.toLowerCase() || view.icon || spec.icon} size={20} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}><b>{view.title(it) || "—"}</b><small>{view.subtitle?.(it) || ""}</small></div>
                  {st && <Badge tone={st[1]}>{st[0]}</Badge>}
                </div>
                {view.badges && <div className="chips sm">{view.badges(it).filter(Boolean).map((b, i) => Array.isArray(b) ? <Badge key={i} tone={b[1]}>{b[0]}</Badge> : <Badge key={i}>{b}</Badge>)}</div>}
                {m && <div className="meter" title={m[1]}><i style={{ width: `${Math.min(100, Math.max(0, m[0]))}%`, background: m[0] > 90 ? "var(--crit)" : m[0] > 75 ? "var(--warn)" : undefined }} /><span>{m[1]}</span></div>}
                {view.fields && <div className="kvs">{view.fields.slice(0, 8).filter(f => f.fmt !== "img").map(f => <div key={f.label}><span>{f.label}</span><b>{fmtVal(get(it, f), f.fmt)}</b></div>)}</div>}
                {(() => {
                  const tg = (view.toggles || []).filter(t => !t.when || t.when(it)), avail = (view.actions || []).filter(a => canDo(a) && (!a.when || a.when(it))), marked = avail.filter(a => a.quick), qa = (marked.length ? marked : avail.filter(a => !a.danger && !a.multi).slice(0, 2)).slice(0, 3);
                  if (!tg.length && !qa.length) return null;
                  return <div className="cfoot" onClick={e => e.stopPropagation()}>
                    {tg.map(t => { const can = RANK[level as keyof typeof RANK] >= RANK[t.need || "modify"]; return <label key={t.label} className="sw sm" title={can ? t.label : "Read-only for you"}><input type="checkbox" disabled={!can} checked={tog(t, it)} onChange={e => flip(t, it, e.target.checked)} /><i />{t.label}</label>; })}
                    <span className="spacer" />
                    {qa.map(a => <button key={a.label} className={"btn xs" + (a.danger ? " danger" : "")} title={a.label} onClick={() => setAct({ a, items: [it] })}><Icon name={a.icon || "play"} size={13} /><span>{a.label}</span></button>)}
                    <button className="ib sm" title="Details" aria-label="Details" onClick={() => setSel(it)}><Icon name="more" size={15} /></button>
                  </div>;
                })()}
              </article></Safe>
            );
          })}
        </div>{rows.length > 300 && <div className="faint small" style={{ marginTop: 8 }}>Showing first 300 of {rows.length} — use search or switch to Table view to see more.</div>}</section>)
      )}
      {(() => { const a = (view.toolbar || []).find(canDo); return a ? createPortal(<button className="fab" style={{ ["--c1" as string]: spec.color[0], ["--c2" as string]: spec.color[1] }} onClick={() => setAct({ a, items: [] })} aria-label={a.label}><Icon name={a.icon || "plus"} size={20} /><span>{a.label}</span></button>, document.body) : null; })()}
      {sel && <Safe label="Details"><Detail spec={spec} view={view.tree ? selView : view} item={sel} call={call} canDo={canDo} onClose={() => setSel(null)} onAction={a => { setAct({ a, items: [sel] }); }}
        pos={view.tree ? undefined : [filtered.findIndex(x => view.id(x) === view.id(sel)), filtered.length]}
        onStep={view.tree ? undefined : d => { const i = filtered.findIndex(x => view.id(x) === view.id(sel)); const nx = filtered[i + d]; if (nx) setSel(nx); }} /></Safe>}
      {act && <ActionRunner spec={spec} data={data || {}} action={act.a} items={act.items} call={call} onClose={() => setAct(null)} onDone={() => { setAct(null); setSel(null); setPicked(new Set()); setN(x => x + 1); }} />}
    </>
  );
}

function Detail({ spec, view, item, call, canDo, onClose, onAction, onStep, pos }: { spec: Spec; view: View; item: Item; call: Call; canDo: (a: Action) => boolean; onClose: () => void; onAction: (a: Action) => void; onStep?: (d: number) => void; pos?: [number, number] }) {
  const [more, setMore] = useState<Item | null>(null);
  const { toast } = useApp();
  useEffect(() => {          // ← → step through the list without closing
    if (!onStep) return;
    const h = (e: KeyboardEvent) => { if (document.querySelector(".modal") || (e.target as HTMLElement)?.closest?.("input, textarea, select")) return; if (e.key === "ArrowLeft") onStep(-1); if (e.key === "ArrowRight") onStep(1); };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [onStep]);
  const copyAll = () => {
    const flat = (o: Item, pre = ""): string[] => Object.entries(o).flatMap(([k, v]) => v === null || v === "" || /pass|secret|token|key$/i.test(k) ? [] : typeof v === "object" && !Array.isArray(v) ? flat(v as Item, pre + k + ".") : [`${pre}${k}: ${Array.isArray(v) ? v.map(x => (typeof x === "object" ? JSON.stringify(x) : x)).join(", ") : v}`]);
    navigator.clipboard?.writeText([view.title(item), view.subtitle?.(item) || "", "", ...flat({ ...item, ...(more || {}) })].join("\n")).then(() => toast("Details copied")).catch(() => toast("Copy failed"));
  };
  const stepper = onStep && pos && pos[1] > 1 ? <div className="dstep"><button className="ib sm" title="Previous (←)" aria-label="Previous item" disabled={pos[0] <= 0} onClick={() => onStep(-1)}><Icon name="arrow-left" size={14} /></button><span>{pos[0] + 1} / {pos[1]}</span><button className="ib sm" title="Next (→)" aria-label="Next item" disabled={pos[0] >= pos[1] - 1} onClick={() => onStep(1)}><Icon name="arrow-right" size={14} /></button><button className="ib sm" title="Copy all details" aria-label="Copy all details" onClick={copyAll}><Icon name="copy" size={14} /></button></div> : <div className="dstep"><button className="ib sm" title="Copy all details" aria-label="Copy all details" onClick={copyAll}><Icon name="copy" size={14} /></button></div>;
  useEffect(() => {
    setMore(null);
    if (!view.detail) return;
    let alive = true;
    const qs = new URLSearchParams(view.detailParam ? view.detailParam(item) : { id: view.id(item) }).toString();
    call<Item>("GET", `${view.detail}?${qs}`).then(d => { if (alive) setMore(d); }).catch(() => { if (alive) setMore({}); });
    return () => { alive = false; };
  }, [item, view, call]);
  const all = { ...item, ...(more || {}) };
  const acts = (view.actions || []).filter(a => canDo(a) && (!a.when || a.when(item)));
  const st = view.status?.(item);
  const small = !view.detail && !(view.panels || []).length && Object.keys(item).length <= 14;
  if (small) return (
    <Modal title={view.title(item)} onClose={onClose} width={620} footer={acts.length ? <div className="row-flex">{acts.map(a => <button key={a.label} className={"btn sm" + (a.danger ? " danger" : "")} onClick={() => onAction(a)}>{a.icon && <Icon name={a.icon} size={14} />}{a.label}</button>)}</div> : <span className="faint">Read-only for you.</span>}>
      {stepper}
      {view.subtitle && <div className="faint" style={{ marginTop: -6, marginBottom: 10 }}>{view.subtitle(item)}</div>}
      {st && <div style={{ marginBottom: 10 }}><Badge tone={st[1]}>{st[0]}</Badge></div>}
      {(view.toggles || []).filter(t => !t.when || t.when(item)).length > 0 && <div className="dtoggles">{(view.toggles || []).filter(t => !t.when || t.when(item)).map(t => <DetailToggle key={`${t.label}-${view.id(item)}`} t={t} item={item} call={call} title={view.title(item)} />)}</div>}
      <KV obj={all} />
    </Modal>
  );
  return (
    <Drawer title={view.title(item)} sub={view.subtitle?.(item)} onClose={onClose} wide
      footer={acts.length ? <div className="row-flex">{acts.map(a => <button key={a.label} className={"btn sm" + (a.danger ? " danger" : "")} onClick={() => onAction(a)}>{a.icon && <Icon name={a.icon} size={14} />}{a.label}</button>)}</div> : <span className="faint">Read-only for you.</span>}>
      {stepper}
      {st && <div style={{ marginBottom: 10 }}><Badge tone={st[1]}>{st[0]}</Badge></div>}
      {(view.toggles || []).filter(t => !t.when || t.when(item)).length > 0 && <div className="dtoggles">{(view.toggles || []).filter(t => !t.when || t.when(item)).map(t => <DetailToggle key={`${t.label}-${view.id(item)}`} t={t} item={item} call={call} title={view.title(item)} />)}</div>}
      {view.fields && <div className="kvs big">{view.fields.map(f => <div key={f.label}><span>{f.label}</span><b>{f.fmt === "img" && String(get(all, f) || "").startsWith("data:image/") ? <img alt="QR code" src={String(get(all, f))} style={{ width: 280, maxWidth: "100%", background: "#fff", padding: 10, borderRadius: 10 }} /> : fmtVal(get(all, f), f.fmt)}</b></div>)}</div>}
      {(view.panels || []).map(pn => <DetailPanel key={pn.title} panel={pn} item={item} call={call} />)}
      <h3 className="dh">All details</h3>
      <KV obj={all} />
      {view.detail && !more && <Skeleton rows={4} />}
      <div className="faint" style={{ fontSize: 11, marginTop: 14 }}>{spec.title} · {view.label}</div>
    </Drawer>
  );
}

// one CSV (opens in Excel) of what the list shows now: name, details, status and every field
function exportCsv(spec: Spec, view: View, rows: Item[]) {
  const cols: [string, (it: Item) => unknown][] = [["Name", it => view.title(it)], ["Details", it => view.subtitle?.(it) || ""], ...(view.status ? [["Status", (it: Item) => view.status?.(it)?.[0] || ""] as [string, (it: Item) => unknown]] : []),
    ...(view.fields || []).map(f => [f.label, (it: Item) => fmtVal(get(it, f), f.fmt)] as [string, (it: Item) => unknown])];
  const clean = (v: unknown) => String(v ?? "").replace(/\r?\n/g, " ");
  const filename = `${spec.title} - ${view.label} - ${localDateIso()}.csv`.replace(/[\\/:*?"<>|]/g, "-");
  downloadCsv(filename, [cols.map(c => clean(c[0])), ...rows.map(it => cols.map(c => clean(c[1](it))))], "\r\n");
}

function DetailToggle({ t, item, call, title }: { t: Toggle; item: Item; call: Call; title: string }) {
  const [v, setV] = useState(!!t.on(item)), [busy, setBusy] = useState(false);
  const { toast } = useApp();
  return <label className="sw"><input type="checkbox" checked={v} disabled={busy} onChange={async e => {
    const nv = e.target.checked;
    if (!nv && t.confirmOff && !(await uiConfirm({ title: t.label, text: t.confirmOff.replace("{name}", title), danger: true, confirmLabel: "Switch off" }))) return;
    setBusy(true); setV(nv);
    try { await call("POST", t.route, t.body(item, nv)); toast(`${title} · ${t.label} ${nv ? "on" : "off"}`); } catch (er) { setV(!nv); toast((er as Error).message); } finally { setBusy(false); }
  }} /><i />{t.label}</label>;
}

function KV({ obj, depth = 0 }: { obj: Item; depth?: number }) {
  const entries = Object.entries(obj).filter(([k, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !/pass|secret|token|key$/i.test(k));
  return (
    <div className="kvgrid">
      {entries.map(([k, v]) => {
        const label = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
        if (Array.isArray(v) && v.length && typeof v[0] === "object") {
          return <div key={k} className="kvfull"><span>{label} · {v.length}</span>
            <div className="mini-table">{v.slice(0, 40).map((x, i) => <div key={i}>{Object.entries(x as Item).filter(([, y]) => y !== null && typeof y !== "object").slice(0, 6).map(([kk, y]) => <span key={kk}><i>{kk}</i> {String(y)}</span>)}</div>)}</div></div>;
        }
        if (typeof v === "string" && v.startsWith("data:image/")) return <div key={k} className="kvfull"><span>{label === "qr" ? "Scan this QR code at the first welcome screen" : label}</span><img alt={label} src={v} style={{ width: 300, maxWidth: "100%", background: "#fff", borderRadius: 8, padding: 8, display: "block" }} /></div>;
        if (v && typeof v === "object" && !Array.isArray(v)) return depth < 1 ? <div key={k} className="kvfull"><span>{label}</span><KV obj={v as Item} depth={depth + 1} /></div> : null;
        const f = /(^|_)(seen|last|created|updated|uploaded|at|time|enrolled|started|finished|boot|lastboot|expiry|first)$|At$/i.test(k) && typeof v === "number" && v > 1e9 ? "epoch"
          : /(bytes|size|memory|mem_total|total|used|free|available|allocated)$/i.test(k) && typeof v === "number" && v > 1e6 ? "bytes"
            : /(uptime|_s)$/i.test(k) && typeof v === "number" ? "secs" : typeof v === "boolean" ? "bool" : Array.isArray(v) ? "list" : undefined;
        return <div key={k}><span>{label}</span><b>{fmtVal(v, f)}</b></div>;
      })}
    </div>
  );
}

function ActionRunner({ spec, data, action, items, call, onClose, onDone }: { spec: Spec; data: Item; action: Action; items: Item[]; call: Call; onClose: () => void; onDone: () => void }) {
  const nav = useNavigate();
  useEffect(() => { if (action.go && items[0]) { nav(action.go(items[0])); onClose(); } }, []); // eslint-disable-line
  if (action.go) return null;
  if (action.custom === "adpassword" && items[0]) return <Suspense fallback={null}><PasswordReset call={call} user={items[0]} onClose={onClose} onDone={() => undefined} /></Suspense>;
  if (action.custom === "aduser") return <Suspense fallback={null}><UserWizard call={call} onClose={onClose} onDone={onDone} /></Suspense>;
  return <ActionForm spec={spec} data={data} action={action} items={items} call={call} onClose={onClose} onDone={onDone} />;
}

function ActionForm({ spec, data, action, items, call, onClose, onDone }: { spec: Spec; data: Item; action: Action; items: Item[]; call: Call; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const { open } = useWindow();
  const it = items[0];
  const [form, setForm] = useState<Item>(() => Object.fromEntries((action.form || []).map(f => [f.key, f.initData ? f.initData(data) : f.init ? f.init(it) : f.type === "checkbox" ? false : ""])));
  const [pending, setPending] = useState<Item[]>(() => (items.length ? items : [{}]));
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const run = async (typed = "") => {
    const targets = pending.length ? pending : [{}];
    let last: Item = {};
    const failed: Item[] = [], reasons: string[] = [];
    for (const t of targets) {
      const b = action.body ? action.body(t, form) : { ...form };
      if (action.confirm === "type") b.confirm = typed;
      try {
        last = action.route ? await call<Item>("POST", action.route, b) : {};
      } catch (e) {
        failed.push(t);
        reasons.push((e as Error).message);
      }
    }
    if (failed.length) {
      const okCount = targets.length - failed.length;
      if (targets.length === 1) throw new Error(reasons[0] || "Action failed");
      setPending(failed);
      SUGGEST_CACHE.clear();
      throw new Error(`${okCount} of ${targets.length} done — ${failed.length} failed: ${reasons[0] || "error"}`);
    }
    const url = action.open?.(last, it);
    if (url) open(url, `${spec.title} · ${it ? (action.confirmName?.(it) || "") : ""}`);
    const dl = last.download as { name: string; mime?: string; b64: string } | undefined;       // a console may hand back a file to save on this computer
    if (dl?.b64) {
      const bin = atob(dl.b64), arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([arr], { type: dl.mime || "application/octet-stream" })); link.download = dl.name;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }
    toast(typeof last.message === "string" && last.message ? last.message : `${action.label} — done${targets.length > 1 ? ` for ${targets.length}` : ""}.`);
    SUGGEST_CACHE.clear();
    onDone();
  };
  // no form, no confirmation: just do it
  useEffect(() => {
    if (!action.form?.length && !action.confirm) { setBusy(true); run().catch(e => { setErr(e.message); setBusy(false); }); }
  }, []); // eslint-disable-line
  if (!action.form?.length && !action.confirm) return busy && !err ? <div className="toast">Working…</div> : err ? <Modal title={action.label} onClose={onClose}><div className="err">{err}</div></Modal> : null;
  if (!action.form?.length) {
    const name = action.confirm === "type" && it ? action.confirmName?.(it) : undefined;
    return <Confirm title={action.label} danger={action.danger} name={name} onClose={onClose} onYes={run}
      text={<>{action.label} {items.length > 1 ? `${items.length} items` : <b>{it ? action.confirmName?.(it) || "" : ""}</b>}?{action.danger && " This cannot be undone."}</>} />;
  }
  const wideForm = (action.form || []).some(f => f.suggest || f.type === "textarea") || (action.form || []).length >= 3;
  const submitForm = async () => {
    if (busy || (action.form || []).some(f => f.required && !form[f.key])) return;
    setBusy(true); setErr("");
    try { await run(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title={action.label} onClose={onClose} width={wideForm ? 640 : 560} footer={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="submit" form="ga-console-action-form" className={"btn " + (action.danger ? "danger" : "primary")} disabled={busy || (action.form || []).some(f => f.required && !form[f.key])}>{busy ? "Working…" : action.label}</button></>}>
      <form id="ga-console-action-form" onSubmit={e => { e.preventDefault(); void submitForm(); }} style={{ display: "grid", gap: 12 }}>
        {items.length > 1 && <div className="muted">For {items.length} selected items.</div>}
        {(action.form || []).map(f => (
          <div className="field" key={f.key}>
            {f.type !== "checkbox" && <label>{f.label}{f.required && " *"}</label>}
            {f.type === "textarea" ? <textarea className="input" rows={5} value={form[f.key]} placeholder={f.placeholder} onChange={e => setForm({ ...form, [f.key]: e.target.value })} />
              : f.type === "select" ? <select className="input" value={form[f.key]} onChange={e => setForm({ ...form, [f.key]: e.target.value })}><option value="">— pick —</option>{f.options?.(data, it).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : f.type === "checkbox" ? <label className="chk"><input type="checkbox" checked={!!form[f.key]} onChange={e => setForm({ ...form, [f.key]: e.target.checked })} />{f.label}</label>
                  : f.suggest ? <SuggestInput s={f.suggest} call={call} value={form[f.key]} onChange={v => setForm({ ...form, [f.key]: v })} />
                  : <input className="input" type={f.type || "text"} value={form[f.key]} placeholder={f.placeholder} onChange={e => setForm({ ...form, [f.key]: f.type === "number" ? (e.target.value === "" ? "" : +e.target.value) : e.target.value })} />}
            {f.hint && <small className="faint">{f.hint}</small>}
          </div>
        ))}
        {err && <div className="err">{err}</div>}
      </form>
    </Modal>
  );
}

// a text box that suggests matching people, groups, folders… as you type; the form gets the picked item's value
const SUGGEST_CACHE = new Map<string, { ts: number; p: Promise<Item> }>();
// one cache per console: two consoles can share a route name ("tree", "list?…") but not their data
const CALL_IDS = new WeakMap<Call, number>();
let callSeq = 0;
const callKey = (call: Call, route: string) => { if (!CALL_IDS.has(call)) CALL_IDS.set(call, ++callSeq); return `${CALL_IDS.get(call)}:${route}`; };
function SuggestInput({ s, call, value, onChange }: { s: Suggest; call: Call; value: string; onChange: (v: string) => void }) {
  const [items, setItems] = useState<Item[]>([]), [q, setQ] = useState(""), [open, setOpen] = useState(false), [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number }>({ left: 0, top: 0, width: 320, maxH: 280 });
  const boxRef = useRef<HTMLDivElement>(null);
  const blurTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);
  useEffect(() => {
    let alive = true;
    const now = Date.now(), key = callKey(call, s.route);
    const cached = SUGGEST_CACHE.get(key);
    if (!cached || now - cached.ts > 10_000) {
      const p = call<Item>("GET", s.route).catch(e => { SUGGEST_CACHE.delete(key); throw e; });
      SUGGEST_CACHE.set(key, { ts: now, p });
    }
    SUGGEST_CACHE.get(key)!.p.then(d => { if (alive) setItems(s.pick(d) || []); }).catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [s, call]);
  const updatePos = useCallback(() => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const goUp = below < 180 && above > below;
    const maxH = Math.max(140, Math.min(340, goUp ? above : below));
    // opening upwards: anchor the list's bottom to the input so a short list doesn't leave a gap
    setPos(goUp ? { left: r.left, bottom: innerHeight - r.top + 4, width: r.width, maxH } : { left: r.left, top: r.bottom + 4, width: r.width, maxH });
  }, []);
  useEffect(() => {
    if (!open) return;
    updatePos();
    addEventListener("resize", updatePos);
    addEventListener("scroll", updatePos, true);
    return () => { removeEventListener("resize", updatePos); removeEventListener("scroll", updatePos, true); };
  }, [open, updatePos]);
  const cur = items.find(x => s.value(x) === value);
  const ql = q.trim().toLowerCase();
  const seen = new Set<string>();
  const hits = items.filter(x => {
    const v = String(s.value(x) || "");
    if (!v || seen.has(v)) return false;
    if (ql && !`${s.label(x)} ${s.sub?.(x) || ""} ${v}`.toLowerCase().includes(ql)) return false;
    seen.add(v);
    return true;
  }).slice(0, 100);
  const pick = (x: Item) => { onChange(s.value(x)); setQ(""); setOpen(false); };
  return (
    <div className="ac" ref={boxRef}>
      <input className="input" value={open ? q : cur ? s.label(cur) : value || ""} placeholder={items.length ? "Type to search…" : "Loading suggestions…"}
        onFocus={() => { window.clearTimeout(blurTimer.current); setOpen(true); setQ(""); setHi(0); updatePos(); }}
        onBlur={() => { blurTimer.current = window.setTimeout(() => setOpen(false), 160); }}
        onChange={e => { setQ(e.target.value); setHi(0); if (!items.length || !e.target.value) onChange(e.target.value); }}
        onKeyDown={e => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } else if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, hits.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); } else if (e.key === "Enter" && hits[hi]) { e.preventDefault(); pick(hits[hi]); } }} />
      {open && createPortal(
        <div className="ac-list glass portal" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }} onMouseDown={e => e.preventDefault()}>
          {hits.length > 0 ? hits.map((x, i) => <button key={s.value(x) + i} type="button" className={i === hi ? "hi" : ""} onMouseDown={() => pick(x)}><span><b>{s.label(x)}</b>{s.sub?.(x) && <small className="faint"> {s.sub(x)}</small>}</span></button>)
            : <div className="faint small" style={{ padding: "8px 10px" }}>{items.length ? "No matching folder or item." : "Loading…"}</div>}
        </div>,
        document.body,
      )}
    </div>
  );
}

function Activity({ call }: { call: Call }) {
  const [rows, setRows] = useState<Item[] | null>(null), [q, setQ] = useState(""), [who, setWho] = useState("");
  useEffect(() => { call<Item[]>("GET", "audit").then(setRows).catch(() => setRows([])); }, [call]);
  if (!rows) return <Skeleton rows={6} />;
  const people = [...new Set(rows.map(r => r.actor).filter(Boolean))];
  const shown = rows.filter(r => (!who || r.actor === who) && (!q || JSON.stringify(r).toLowerCase().includes(q.toLowerCase())));
  const tone = (a: string) => (/delete|remove|disable|stop|kill|expire|reset|off|cancel|unlink|purge/i.test(a) ? "crit" : /create|add|new|enable|start|upload|register|link|on\b|approve/i.test(a) ? "ok" : "info");
  const nice = (a: string) => String(a || "").split(".").slice(1).join(" ").replace(/[_/]/g, " ") || a;
  const byDay = shown.reduce<Record<string, Item[]>>((m, r) => { const d = String(r.ts || "").slice(0, 10) || "—"; (m[d] ||= []).push(r); return m; }, {});
  return (
    <section className="panel glass anim-in">
      <header><h2>Changes made through this console</h2><small>{rows.length} since the console engine started · the full history is in Manage → Sessions & audit</small></header>
      <div className="toolbar flat" style={{ padding: "0 0 10px" }}>
        <div className="search2" style={{ flex: "1 1 220px" }}><Icon name="search" size={15} /><input placeholder="Search changes…" value={q} onChange={e => setQ(e.target.value)} /></div>
        {people.length > 1 && <label className="selwrap"><Icon name="users" size={14} /><select value={who} onChange={e => setWho(e.target.value)}><option value="">Everyone</option>{people.map(p => <option key={p}>{p}</option>)}</select></label>}
      </div>
      {shown.length === 0 ? <div className="faint">No changes{q || who ? " match" : " yet"}.</div> : (
        <div className="tl">{Object.entries(byDay).map(([d, list]) => <div key={d}><h4 className="tl-day">{d === localDateIso() ? "Today" : d}</h4>
          {list.slice(0, 200).map((r, i) => <div key={i} className={"tl-row " + tone(r.action)}><span className="tl-dot" /><div className="tl-b"><b>{nice(r.action)}</b> <span className="tl-t">{r.target}</span>
            <small>{String(r.ts || "").slice(11, 16)} · {r.actor}{r.ip ? ` · ${r.ip}` : ""}{Object.entries(r).filter(([k]) => !["ts", "actor", "ip", "action", "target"].includes(k)).slice(0, 3).map(([k, v]) => ` · ${k}: ${typeof v === "object" ? JSON.stringify(v).slice(0, 60) : v}`).join("")}</small></div></div>)}</div>)}</div>
      )}
    </section>
  );
}


function DetailPanel({ panel, item, call }: { panel: NonNullable<View["panels"]>[number]; item: Item; call: Call }) {
  const [open, setOpen] = useState(false), [d, setD] = useState<unknown>(null), [err, setErr] = useState("");
  const route = panel.route(item);
  useEffect(() => {
    if (!open || !route || d !== null) return;
    let alive = true;
    call<Item>("GET", route).then(r => { if (alive) setD(panel.pick ? panel.pick(r) : r); }).catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [open, route]); // eslint-disable-line
  if (!route) return null;
  const rows = Array.isArray(d) ? (d as Item[]) : null;
  const cols = panel.cols || (rows && rows[0] ? Object.keys(rows[0]).filter(k => typeof rows[0][k] !== "object").slice(0, 6) : []);
  return (
    <details className="dpanel" onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{panel.title}</summary>
      {err ? <div className="err">{err}</div> : d === null ? <Skeleton rows={3} /> : rows ? (
        <div style={{ maxHeight: 340, overflow: "auto" }}><table className="t"><thead><tr>{cols.map(c => <th key={c}>{c.replace(/_/g, " ")}</th>)}</tr></thead>
          <tbody>{rows.slice(0, 300).map((r, i) => <tr key={i}>{cols.map(c => <td key={c}>{fmtVal(r[c], typeof r[c] === "boolean" ? "bool" : undefined)}</td>)}</tr>)}</tbody></table></div>
      ) : <KV obj={(d || {}) as Item} />}
    </details>
  );
}
