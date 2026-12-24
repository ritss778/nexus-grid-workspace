// Unified MDM: one console for every managed device. Each tab reuses the existing console for that source
// (Windows = Fleet + MeshCentral, Android = NEXUS-GRID-MDM or Headwind + Traccar), so every source keeps its own unlock,
// permission level and audit. The overview, the cross-OS live map and route history read the same endpoints the
// individual consoles use, with the user's own session: nobody sees a source they could not open on its own.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { Icon } from "../components/bits";
import { Badge, Drawer, Modal, PageHeader, Skeleton, Tile } from "../components/ui";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";
import { escHtml } from "../core/sanitize";
import { downloadLocations } from "../lib/locationXlsx";
import { useApp } from "../store";
import type { Item } from "../consoles/types";
import "./unified-mdm.css";

const Console = lazy(() => import("../consoles/Console"));
const Playback = lazy(() => import("../consoles/Playback"));
const WinShell = lazy(() => import("./WinShell"));

type OS = "windows" | "linux" | "macos" | "ios" | "android";
export const OS_META: Record<OS, { label: string; icon: string; color: string }> = {
  windows: { label: "Windows", icon: "monitor", color: "#3b82f6" },
  linux: { label: "Linux", icon: "terminal", color: "#f59e0b" },
  macos: { label: "macOS", icon: "laptop", color: "#a855f7" },
  ios: { label: "iOS", icon: "smartphone", color: "#64748b" },
  android: { label: "Android", icon: "smartphone", color: "#22c55e" },
};
const TABS: { key: string; label: string; icon: string; color: string }[] = [
  { key: "overview", label: "All devices", icon: "layout-grid", color: "#0369a1" },
  ...(Object.keys(OS_META) as OS[]).map(k => ({ key: k, ...OS_META[k] })),
  { key: "map", label: "Live map & routes", icon: "pin", color: "#ef4444" },
  { key: "winshell", label: "Windows Shell", icon: "layout-grid", color: "#6366f1" },
];
export const osOf = (s?: string): OS => {
  const v = (s || "").toLowerCase();
  if (/ipados|\bios\b|iphone|ipad/.test(v)) return "ios";
  if (/mac ?os|darwin|os x/.test(v)) return "macos";
  if (/android/.test(v)) return "android";
  if (/ubuntu|debian|linux|centos|fedora|rhel|red hat|arch|suse|alpine|mint/.test(v)) return "linux";
  return "windows";
};

interface Dev { key: string; name: string; os: OS; src: string; online: boolean; battery?: number | null; user?: string; seen?: string | number | null; lat?: number | null; lon?: number | null; speed?: number | null; fix?: number | null; state?: string; detail?: string; num?: string }
type Src = { win?: Item; winDevs?: Item[]; hw?: Item; hwLoc?: Item[]; nexus?: Item[]; locked: string[] };

function useFleetData(lv: (a: string) => string, it: boolean) {
  const [d, setD] = useState<Src | null>(null);
  const load = useCallback(async () => {
    const locked: string[] = [], unl: Record<string, Promise<boolean>> = {};
    const get = async <T,>(area: string, url: string): Promise<T | undefined> => {
      if (lv(area) === "none") return undefined;
      const st = await (unl[area] ||= api.get<{ unlocked: boolean }>(`/api/console/${area}/state`).then(r => r.unlocked).catch(() => false));
      if (!st) { if (!locked.includes(area)) locked.push(area); return undefined; }
      try { return await api.get<T>(url); } catch { if (!locked.includes(area)) locked.push(area); return undefined; }
    };
    const [win, winDevs, hw, hwLoc, nexus] = await Promise.all([
      get<Item>("mdm", "/api/console/mdm/overview"), get<Item>("mdm", "/api/console/mdm/devices"),
      get<Item>("android", "/api/console/android/overview"), get<Item>("android", "/api/console/android/locations"),
      it ? api.get<Item>("/api/launcher/geo/locations").catch(() => undefined) : Promise.resolve(undefined),
    ]);
    setD({ win, winDevs: (winDevs?.devices as Item[]) || [], hw, hwLoc: (hwLoc?.rows as Item[]) || [], nexus: (nexus?.rows as Item[]) || [], locked });
  }, [lv, it]);
  useEffect(() => { void load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  return { d, reload: load };
}

function devicesOf(d: Src): Dev[] {
  const out: Dev[] = [];
  for (const w of d.winDevs || []) out.push({ key: `w:${w.key}`, name: w.name, os: osOf(w.fleet?.os || w.mesh?.os), src: w.fleet && w.mesh ? "Fleet + Mesh" : w.fleet ? "Fleet" : "MeshCentral", online: !!w.online,
    user: (w.mesh?.users || [])[0], seen: w.fleet?.seen, detail: w.fleet?.os || w.mesh?.os });
  for (const g of d.nexus || []) out.push({ key: `g:${g.number}`, num: `g:${g.number}`, name: g.name, os: "android", src: "NEXUS-GRID-MDM", online: !!g.online, battery: g.battery, lat: g.lat, lon: g.lon, speed: g.speed != null ? g.speed * 3.6 : g.speed, fix: g.fix, state: g.state, detail: g.model });
  for (const h of d.hwLoc || []) if (h.state !== "unlinked" || h.lat) out.push({ key: `t:${h.number}`, num: `t:${h.number}`, name: h.name || h.number, os: "android", src: "Headwind + Traccar", online: h.state === "live", battery: h.battery, lat: h.lat, lon: h.lon, speed: h.speed, fix: h.fix, state: h.state, detail: h.model });
  return out;
}

export default function UnifiedMdm() {
  const { me } = useApp();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("os") || "overview";
  const setTab = (k: string) => setSp(() => { const p = new URLSearchParams(); p.set("os", k); return p; });
  const lv = useCallback((a: string) => me.consoles[a]?.level || "none", [me.consoles]);
  const admin = !!(me.user.superadmin || me.user.role === "admin");
  const it = !!(me.user.superadmin || ["admin", "siteadmin"].includes(me.user.role));
  const { d, reload } = useFleetData(lv, it);
  const devs = useMemo(() => (d ? devicesOf(d) : []), [d]);
  const androidSrc = sp.get("src") || (lv("nexusmdm") !== "none" ? "nexus" : "headwind");
  const shown = TABS.filter(t => t.key === "overview" || t.key === "map" ? (lv("mdm") !== "none" || lv("android") !== "none" || lv("nexusmdm") !== "none")
    : t.key === "android" ? lv("android") !== "none" || lv("nexusmdm") !== "none" : lv("mdm") !== "none");
  return (
    <div className="page umdm">
      <PageHeader title="Unified MDM" sub="Every managed device in one place: Windows, Linux, macOS, iOS and Android, with one live map and route history" icon="smartphone" color={["#0ea5e9", "#22c55e"]} />
      <nav className="umdm-tabs" role="tablist" aria-label="Device type">
        {shown.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""} style={{ ["--tc" as string]: t.color }} onClick={() => setTab(t.key)}>
            <Icon name={t.icon} size={15} /><span>{t.label}</span>
            {t.key !== "overview" && t.key !== "map" && t.key !== "winshell" && d ? <small>{devs.filter(x => x.os === t.key).length}</small> : null}
          </button>
        ))}
      </nav>
      <Suspense fallback={<Skeleton cards={6} />}>
        {tab === "overview" && <Overview d={d} devs={devs} go={setTab} reload={reload} admin={admin} />}
        {tab === "windows" && <div className="umdm-embed"><Console area="mdm" embedded /></div>}
        {(tab === "linux" || tab === "macos" || tab === "ios") && <OsList os={tab} devs={devs} loading={!d} />}
        {tab === "android" && (
          <>
            <div className="seg umdm-src" role="radiogroup" aria-label="Android source">
              {lv("nexusmdm") !== "none" && <button className={androidSrc === "nexus" ? "on" : ""} onClick={() => setSp(p => { p.set("src", "nexus"); p.delete("v"); return p; })}><Badge tone="ok">NEXUS-GRID-MDM</Badge> phones & tablets</button>}
              {lv("android") !== "none" && <button className={androidSrc === "headwind" ? "on" : ""} onClick={() => setSp(p => { p.set("src", "headwind"); p.delete("v"); return p; })}><Badge tone="info">Headwind + Traccar</Badge> tablets & GPS</button>}
            </div>
            <div className="umdm-embed" key={androidSrc}><Console area={androidSrc === "nexus" ? "nexusmdm" : "android"} embedded /></div>
          </>
        )}
        {tab === "map" && <MapTab devs={devs} loading={!d} locked={d?.locked || []} it={it} />}
        {tab === "winshell" && lv("mdm") !== "none" && <WinShell />}
      </Suspense>
    </div>
  );
}

function Overview({ d, devs, go, reload, admin }: { d: Src | null; devs: Dev[]; go: (k: string) => void; reload: () => void; admin: boolean }) {
  if (!d) return <Skeleton cards={8} />;
  const by = (os: OS) => devs.filter(x => x.os === os);
  const online = devs.filter(x => x.online).length, low = devs.filter(x => x.battery != null && x.battery < 20).length;
  const issues = (d.win?.counts?.issues || 0) + (d.hw?.counts?.install_fail || 0);
  const compliant = d.win?.counts?.mdm_on != null && d.win?.counts?.total ? Math.round((100 * d.win.counts.mdm_on) / d.win.counts.total) : null;
  return (
    <>
      {d.locked.length > 0 && <div className="glass umdm-note"><Icon name="lock" size={15} /> Some sources are locked ({d.locked.map(a => (a === "mdm" ? "Windows" : "Headwind")).join(", ")}). Open their tab and unlock to include them. <button className="btn xs" onClick={reload}>Refresh</button></div>}
      <div className="tiles">
        <Tile label="Total devices" value={devs.length} />
        <Tile label="Online" value={online} tone="ok" />
        <Tile label="Offline" value={devs.length - online} tone={devs.length - online ? "warn" : undefined} />
        <Tile label="Alerts / issues" value={issues} tone={issues ? "warn" : undefined} />
        <Tile label="Low battery" value={low} tone={low ? "warn" : undefined} />
        <Tile label="Policy compliance" value={compliant == null ? "—" : `${compliant}%`} hint="Windows PCs with MDM on" />
      </div>
      {admin && <StaleReview onRemoved={reload} />}
      <div className="umdm-os">
        {(Object.keys(OS_META) as OS[]).map(os => {
          const l = by(os), m = OS_META[os];
          return (
            <button key={os} className="glass umdm-oscard" style={{ ["--tc" as string]: m.color }} onClick={() => go(os)}>
              <span className="umdm-osic"><Icon name={m.icon} size={20} /></span>
              <b>{m.label}</b>
              <span className="umdm-big">{l.length}</span>
              <small>{l.filter(x => x.online).length} online · {l.length - l.filter(x => x.online).length} offline</small>
            </button>
          );
        })}
      </div>
    </>
  );
}

interface StaleItem {
  key: string;
  name: string;
  fleet_id: number;
  confirm: string;
  seen: string | number | null;
  days: number | null;
  model: string;
  why: string;
}

function fmtStaleSeen(v: string | number | null, days: number | null): string {
  if (!v) return days != null ? `${days} days ago` : "—";
  const ms = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v);
  if (!Number.isFinite(ms)) return days != null ? `${days} days ago` : "—";
  const d = new Date(ms).toLocaleDateString();
  return days != null ? `${d} (${days}d ago)` : d;
}

function StaleReview({ onRemoved }: { onRemoved: () => void }) {
  const { toast } = useApp();
  const [items, setItems] = useState<StaleItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [target, setTarget] = useState<StaleItem | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [locked, setLocked] = useState(false);

  const loadStale = useCallback(async () => {
    try {
      const r = await api.get<{ items: StaleItem[]; errors?: Record<string, string> }>("/api/devices/stale");
      setItems(r.items || []);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void loadStale();
  }, [loadStale]);

  if (!items.length) return null;

  const openRemove = (it: StaleItem) => {
    setTarget(it);
    setTyped("");
    setErr("");
    setLocked(false);
  };

  const confirmRemove = async () => {
    if (!target || busy || typed !== target.confirm) return;
    setBusy(true);
    setErr("");
    setLocked(false);
    try {
      await api.post("/api/console/mdm/fleet/delete", { id: target.fleet_id, confirm: typed });
      setItems(prev => prev.filter(x => x.key !== target.key));
      toast(`Removed ${target.name || "entry"} from Fleet.`);
      setTarget(null);
      setTyped("");
      onRemoved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) {
        setLocked(true);
        setErr("Unlock Windows MDM first");
      } else {
        setErr((e as Error).message || "Couldn't remove entry.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="umdm-stale-card" role="region" aria-label="Old entries to review">
        <div className="umdm-stale-info">
          <Icon name="clock" size={16} />
          <span><b>{items.length} old entr{items.length === 1 ? "y" : "ies"} to review</b></span>
        </div>
        <button type="button" className="btn sm" onClick={() => setDrawerOpen(true)}>Review</button>
      </div>

      {drawerOpen && (
        <Drawer title={`${items.length} old entr${items.length === 1 ? "y" : "ies"} to review`} onClose={() => setDrawerOpen(false)} wide>
          <div className="umdm-stale-list">
            {items.map(it => (
              <div key={it.key} className="umdm-stale-row">
                <div className="umdm-stale-main">
                  <b>{it.name || "—"}</b>
                  <small>Model: {it.model || "—"} · Last seen: {fmtStaleSeen(it.seen, it.days)}</small>
                  <small>{it.why || "—"}</small>
                </div>
                <button type="button" className="btn sm" onClick={() => openRemove(it)}>Remove from Fleet…</button>
              </div>
            ))}
          </div>
        </Drawer>
      )}

      {target && (
        <Modal
          title={`Remove ${target.name || "entry"} from Fleet`}
          onClose={() => !busy && setTarget(null)}
          width={480}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setTarget(null)} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="btn danger"
                disabled={busy || typed !== target.confirm}
                onClick={() => void confirmRemove()}
              >
                {busy ? "Removing…" : "Remove from Fleet"}
              </button>
            </>
          }
        >
          <div className="umdm-stale-modal">
            <p>This removes the record only. A PC that is still in use will add itself again.</p>
            <label className="umdm-stale-label">
              <span>Type <b>{target.confirm}</b> to confirm</span>
              <input
                className="input"
                type="text"
                autoFocus
                value={typed}
                onChange={e => setTyped(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && typed === target.confirm && !busy) {
                    e.preventDefault();
                    void confirmRemove();
                  }
                }}
              />
            </label>
            {err && (
              <div className="umdm-stale-err" role="alert">
                <span>{err}</span>
                {locked && (
                  <Link className="btn sm" to="?os=windows" onClick={() => { setTarget(null); setDrawerOpen(false); }}>
                    Open Windows MDM
                  </Link>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function OsList({ os, devs, loading }: { os: OS; devs: Dev[]; loading: boolean }) {
  const [q, setQ] = useState(""), [mode, setMode] = useViewMode(`mdm-${os}`);
  const list = devs.filter(x => x.os === os && (!q || `${x.name} ${x.detail} ${x.user}`.toLowerCase().includes(q.toLowerCase())));
  const m = OS_META[os];
  if (loading) return <Skeleton cards={6} />;
  return (
    <>
      <div className="umdm-bar"><SearchBar value={q} onChange={setQ} placeholder={`Search ${m.label} devices`} /><ViewModeToggle mode={mode} onChange={setMode} /></div>
      {list.length ? <DevList list={list} mode={mode} /> : (
        <div className="glass empty umdm-empty">
          <Icon name={m.icon} size={28} />
          <p><b>No {m.label} devices enrolled yet.</b></p>
          {os === "ios" ? <p className="muted">iPhones and iPads need Apple MDM: an Apple Push (APNs) certificate, made free with a company Apple ID, then Apple MDM turned on in Fleet. Once that is done, enrolled devices appear here.</p>
            : <p className="muted">{m.label} computers are managed by the same Fleet agent as Windows. Build the {os === "macos" ? ".pkg" : ".deb / .rpm"} installer in <b>Windows → Enrol &amp; agents</b> and run it on the {m.label} machine; it shows up here within a few minutes. Remote shell and scripts then work from the same tools.</p>}
        </div>
      )}
    </>
  );
}

function DevList({ list, mode, onPick }: { list: Dev[]; mode: "cards" | "list"; onPick?: (d: Dev) => void }) {
  const ago = (v?: string | number | null) => { if (!v) return "—"; const t = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v); if (!Number.isFinite(t)) return "—"; const s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? "now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
  if (mode === "list") return (
    <div className="glass umdm-table" role="table">
      {list.map(x => (
        <button key={x.key} role="row" className="umdm-row" onClick={() => onPick?.(x)}>
          <span className={`dot ${x.online ? "ok" : ""}`} /><b>{x.name}</b><span className="muted">{x.detail || ""}</span>
          <Badge>{x.src}</Badge><span className="muted">{x.battery != null ? `${x.battery}%` : ""}</span><span className="faint">{ago(x.fix || x.seen)}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="umdm-cards">
      {list.map(x => (
        <button key={x.key} className="glass umdm-dev" style={{ ["--tc" as string]: OS_META[x.os].color }} onClick={() => onPick?.(x)}>
          <div className="umdm-devh"><span className="umdm-osic sm"><Icon name={OS_META[x.os].icon} size={15} /></span><b>{x.name}</b><span className={`dot ${x.online ? "ok" : ""}`} /></div>
          <small className="muted">{x.detail || OS_META[x.os].label}</small>
          <div className="umdm-devf"><Badge>{x.src}</Badge>{x.battery != null && <span>{x.battery}%</span>}<span className="faint">{ago(x.fix || x.seen)}</span></div>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- live map & routes
const LAYERS: Record<string, string[]> = { Streets: ["/tiles/streets/{z}/{x}/{y}"], Dark: ["/tiles/dark/{z}/{x}/{y}", "/tiles/darklabels/{z}/{x}/{y}"], Satellite: ["/tiles/sat/{z}/{x}/{y}", "/tiles/satlabels/{z}/{x}/{y}"] };

function MapTab({ devs, loading, locked, it }: { devs: Dev[]; loading: boolean; locked: string[]; it: boolean }) {
  const [sp, setSp] = useSearchParams();
  const sub = sp.get("m") || "live";
  const call = useCallback(async <T,>(_m: "GET" | "POST", r: string): Promise<T> => {
    // Playback speaks the console protocol ("locations", "devices", "track?number=…"); route each device to its source
    if (r === "locations" || r === "devices") {
      const rows = devs.filter(x => x.num).map(x => ({ number: x.num, name: `${x.name} · ${x.src === "NEXUS-GRID-MDM" ? "NEXUS-GRID" : "Traccar"}`, lat: x.lat, lon: x.lon, fix: x.fix, state: x.state }));
      return (r === "devices" ? { devices: rows.map(x => ({ id: x.number, name: x.name })) } : { rows }) as T;
    }
    const p = new URLSearchParams(r.split("?")[1] || ""), n = p.get("number") || "";
    p.set("number", n.slice(2));
    return api.get<T>(n.startsWith("g:") ? `/api/launcher/geo/track?${p}` : `/api/console/android/track?${p}`);
  }, [devs]);
  if (loading) return <Skeleton cards={4} />;
  return (
    <>
      <div className="seg umdm-src" role="tablist">
        <button className={sub === "live" ? "on" : ""} onClick={() => setSp(p => { p.set("m", "live"); return p; })}><Icon name="pin" size={14} /> Live map</button>
        <button className={sub === "history" ? "on" : ""} onClick={() => setSp(p => { p.set("m", "history"); return p; })}><Icon name="route" size={14} /> Location history & routes</button>
      </div>
      {locked.includes("android") && <div className="glass umdm-note"><Icon name="lock" size={15} /> Traccar devices are hidden until the Headwind console is unlocked (Android tab).</div>}
      {sub === "live" ? <LiveMap devs={devs} it={it} onHistory={x => setSp(p => { p.set("m", "history"); p.set("device", x.num || ""); return p; })} />
        : <Suspense fallback={<Skeleton cards={3} />}><Playback call={call} /></Suspense>}
    </>
  );
}

function LiveMap({ devs, it, onHistory }: { devs: Dev[]; it: boolean; onHistory: (d: Dev) => void }) {
  const { toast } = useApp();
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>(), base = useRef<L.LayerGroup>(), marks = useRef<L.LayerGroup>(), fences = useRef<L.LayerGroup>();
  const [layer, setLayer] = useState(() => (document.documentElement.dataset.appearance === "dark" ? "Dark" : "Streets"));
  const [osF, setOsF] = useState<string>(""), [stF, setStF] = useState(""), [sel, setSel] = useState<Dev | null>(null), [zoom, setZoom] = useState(3), [fitted, setFitted] = useState(false);
  const placed = devs.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon) && x.lat !== 0 && (!osF || x.os === osF)
    && (!stF || (stF === "online" ? x.online : stF === "moving" ? (x.speed || 0) > 3 : !x.online)));
  useEffect(() => {
    if (!el.current || map.current) return;
    let alive = true;
    map.current = L.map(el.current, { attributionControl: false, worldCopyJump: true }).setView([12, 0], 3);
    base.current = L.layerGroup().addTo(map.current); fences.current = L.layerGroup().addTo(map.current); marks.current = L.layerGroup().addTo(map.current);
    map.current.on("zoomend", () => setZoom(map.current!.getZoom()));
    if (it) api.get<Item>("/api/launcher/geo/fences").then(r => { if (!alive || !fences.current) return; ((r.fences || r) as Item[]).forEach(f => f.active !== false && L.circle([f.lat, f.lon], { radius: f.radius_m, color: "#ef4444", weight: 1, fillOpacity: .08 }).bindTooltip(escHtml(f.name)).addTo(fences.current!)); }).catch(() => undefined);
    const ro = new ResizeObserver(() => map.current?.invalidateSize()); ro.observe(el.current);
    return () => { alive = false; ro.disconnect(); map.current?.remove(); map.current = undefined; };
  }, []);
  useEffect(() => { base.current?.clearLayers(); LAYERS[layer].forEach(u => L.tileLayer(u, { maxZoom: 19 }).addTo(base.current!)); }, [layer]);
  useEffect(() => {
    if (!marks.current || !map.current) return;
    marks.current.clearLayers();
    // simple grid clustering: devices closer than ~40 px at this zoom share one bubble
    const cell = 40 / 2 ** zoom * 360 / 256, groups = new Map<string, Dev[]>();
    for (const x of placed) { const k = zoom >= 14 ? x.key : `${Math.round(x.lat! / cell)}:${Math.round(x.lon! / cell)}`; groups.set(k, [...(groups.get(k) || []), x]); }
    for (const g of groups.values()) {
      if (g.length > 1) {
        const lat = g.reduce((a, x) => a + x.lat!, 0) / g.length, lon = g.reduce((a, x) => a + x.lon!, 0) / g.length;
        L.marker([lat, lon], { icon: L.divIcon({ className: "umdm-cluster", html: `<span>${g.length}</span>`, iconSize: [34, 34] }) })
          .on("click", () => map.current!.setView([lat, lon], Math.min(zoom + 3, 16))).addTo(marks.current);
        continue;
      }
      const x = g[0], col = OS_META[x.os].color;
      L.circleMarker([x.lat!, x.lon!], { radius: 8, color: x.online ? "#fff" : "#94a3b8", weight: 2, fillColor: col, fillOpacity: x.online ? .95 : .5 })
        .bindTooltip(`<b>${escHtml(x.name)}</b><br>${escHtml(OS_META[x.os].label)} · ${escHtml(x.src)}`, { direction: "top" }).on("click", () => setSel(x)).addTo(marks.current);
    }
  }, [placed, zoom]);
  useEffect(() => { if (!fitted && placed.length && map.current) { map.current.fitBounds(L.latLngBounds(placed.map(x => [x.lat!, x.lon!] as L.LatLngTuple)).pad(.2), { maxZoom: 13 }); setFitted(true); } }, [placed, fitted]);
  const noGps = devs.filter(x => !Number.isFinite(x.lat) || !x.lat);
  return (
    <div className="umdm-map">
      <div className="umdm-bar">
        <div className="seg">{["", ...Object.keys(OS_META)].map(o => <button key={o} className={osF === o ? "on" : ""} onClick={() => setOsF(o)}>{o ? OS_META[o as OS].label : "All"}</button>)}</div>
        <div className="seg">{[["", "Any"], ["online", "Online"], ["moving", "Moving"], ["offline", "Offline"]].map(([k, l]) => <button key={k} className={stF === k ? "on" : ""} onClick={() => setStF(k)}>{l}</button>)}</div>
        <div className="seg">{Object.keys(LAYERS).map(l => <button key={l} className={layer === l ? "on" : ""} onClick={() => setLayer(l)}>{l}</button>)}</div>
        {placed.length > 0 && <button className="btn sm" title="The newest position of every phone shown, with latitude and longitude" onClick={() => downloadLocations({ live: placed.map(x => ({ name: x.name, number: (x.num || "").slice(2), model: x.detail, lat: x.lat, lon: x.lon, fix: x.fix, speed: x.speed, battery: x.battery, state: x.state })) }).then(() => toast("Excel file ready"), e => toast((e as Error).message))}><Icon name="download" size={14} /> Excel</button>}
      </div>
      <div className="umdm-mapwrap">
        <div ref={el} className="umdm-leaf" />
        {sel && (
          <div className="glass umdm-qcard">
            <button className="ib sm" style={{ float: "right" }} onClick={() => setSel(null)} aria-label="Close"><Icon name="x" /></button>
            <b>{sel.name}</b>
            <div className="muted">{OS_META[sel.os].label} · {sel.src}{sel.detail ? ` · ${sel.detail}` : ""}</div>
            <dl>
              <dt>Status</dt><dd>{sel.online ? "Online" : "Offline"}</dd>
              <dt>Last fix</dt><dd>{sel.fix ? new Date(sel.fix < 1e12 ? sel.fix * 1000 : sel.fix).toLocaleString() : "—"}</dd>
              <dt>Speed</dt><dd>{sel.speed != null ? `${Math.round(sel.speed)} km/h` : "—"}</dd>
              <dt>Battery</dt><dd>{sel.battery != null ? `${sel.battery}%` : "—"}</dd>
            </dl>
            {sel.num && <button className="btn sm primary" onClick={() => onHistory(sel)}><Icon name="route" size={14} /> Route history</button>}
          </div>
        )}
        <div className="umdm-legend">{(Object.keys(OS_META) as OS[]).map(o => <span key={o}><i style={{ background: OS_META[o].color }} />{OS_META[o].label}</span>)}</div>
      </div>
      <p className="faint" style={{ fontSize: 12 }}>{placed.length} on the map · {noGps.length} without a location{noGps.some(x => x.os !== "android") ? " (PCs and laptops report no GPS; they are listed under their own tab)" : ""}.</p>
    </div>
  );
}
