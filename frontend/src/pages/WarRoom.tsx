// War Room (/operations/war-room) — 3D dot-matrix globe (with Leaflet flat-map fallback),
// grouped site list, live local times, open/closed status, and site detail drawer.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Badge, Drawer, PageHeader, Skeleton } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { Globe, canUseWebGLGlobe, readGlobeTheme, type GlobeArc, type GlobeSite } from "../lib/globe";
import "./war-room.css";

type SiteAttendance = {
  in: number;
  late: number;
  expected: number;
  leave: number;
};

type SiteStats = {
  people: number;
  pcs: number;
  pcs_online: number;
  vpn: number;
  vpn_online: number;
  last_seen: number | null; // ms
  requests: number;
  attendance: SiteAttendance | null;
};

type WarSite = {
  key: string;
  name: string;
  country: string;
  tz: string;
  lat: number;
  lon: number;
  hours: string;
  days: string;
  kind: "office" | "plant" | "mine" | "trading";
  company?: string;
  approx?: boolean;
  division?: string;
  visible: boolean;
  cameras?: boolean;
  stats: SiteStats | null;
};

type WarArc = {
  from: string;
  to: string;
  online: number;
  total: number;
};

type WarRoomResp = {
  at: number | string;
  partial: boolean;
  not_placed: { devices: number | null; people: number };
  sites: WarSite[];
  arcs: WarArc[];
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAP_PREF_KEY = "nexus-warroom-flat";

// Copied from Sites.tsx (do not edit Sites.tsx)
function openNow(s: { tz: string; days?: string; hours?: string }, now: Date): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: s.tz,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const wd = parts.find(p => p.type === "weekday")?.value || "Mon";
    const hh = +(parts.find(p => p.type === "hour")?.value || 0);
    const mm = +(parts.find(p => p.type === "minute")?.value || 0);
    const [d0, d1] = String(s.days || "Mon-Fri").split("-");
    const i = DAYS.indexOf(wd);
    const a = DAYS.indexOf(d0);
    const b = DAYS.indexOf(d1 || d0);
    const day = a <= b ? i >= a && i <= b : i >= a || i <= b;
    const [h0, h1] = String(s.hours || "08:00-17:00")
      .split("-")
      .map(x => {
        const [h, m] = x.split(":").map(Number);
        return h * 60 + (m || 0);
      });
    const t = hh * 60 + mm;
    return day && t >= h0 && t < h1;
  } catch {
    return false;
  }
}

function localTime(tz: string, now: Date): string {
  try {
    return now.toLocaleTimeString([], { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

function timeAgoMs(ms: number | null | undefined, nowMs: number): string {
  if (ms == null || !isFinite(ms)) return "—";
  const s = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

function siteStatus(s: WarSite, isOpen: boolean): { tone: GlobeSite["status"]; label: string } {
  if (!s.visible) return { tone: "dim", label: "Restricted" };
  if (!s.stats) return { tone: "none", label: "No data" };
  if (s.stats.requests >= 5) return { tone: "warn", label: isOpen ? "Open · Busy" : "Closed · Busy" };
  return { tone: isOpen ? "ok" : "dim", label: isOpen ? "Open" : "Closed" };
}

function SiteDetailBody({ site, now, onClose }: { site: WarSite; now: Date; onClose?: () => void }) {
  const open = openNow(site, now);
  const st = site.stats;
  return (
    <>
      <div className="wr-det-head">
        <div style={{ minWidth: 0 }}>
          <h2>{site.name}</h2>
          <div className="wr-det-sub">
            {[site.company, site.country].filter(Boolean).join(" · ") || "—"}
          </div>
        </div>
        {onClose && (
          <button type="button" className="ib sm" aria-label="Close details" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Badge tone={open ? "ok" : ""}>{open ? "Open" : "Closed"}</Badge>
        <span style={{ fontSize: 12.5, color: "var(--st-muted)", fontVariantNumeric: "tabular-nums" }}>
          {localTime(site.tz, now)} · {site.days} {site.hours}
        </span>
      </div>

      {!site.visible ? (
        <p className="wr-det-msg">You don&apos;t have access to this site&apos;s numbers.</p>
      ) : st === null ? (
        <p className="wr-det-msg">No data yet. Nobody is on record for this site in the directory.</p>
      ) : (
        <>
          <div className="wr-det-grid">
            <div className="wr-det-kv">
              <span>People</span>
              <b>{st.people}</b>
            </div>
            <div className="wr-det-kv">
              <span>Open requests</span>
              <b>{st.requests}</b>
            </div>
            <div className="wr-det-kv">
              <span>PCs online</span>
              <b>{st.pcs_online} / {st.pcs}</b>
            </div>
            <div className="wr-det-kv">
              <span>VPN online</span>
              <b>{st.vpn_online} / {st.vpn}</b>
            </div>
            <div className="wr-det-kv" style={{ gridColumn: "1 / -1" }}>
              <span>Last device seen</span>
              <b>{timeAgoMs(st.last_seen, now.getTime())}</b>
            </div>
          </div>
          {st.attendance !== null && (
            <div className="wr-det-att">
              <small>Attendance today</small>
              <b>
                {st.attendance.in} of {st.attendance.expected} in, {st.attendance.late} late, {st.attendance.leave} on leave
              </b>
            </div>
          )}
        </>
      )}

      {site.approx && <p className="wr-det-approx">Position is approximate.</p>}

      <div className="wr-det-actions">
        <Link className="btn sm" to="/sites">Site page</Link>
        <Link className="btn sm" to="/requests">Requests</Link>
        {site.cameras === true && <Link className="btn sm" to="/cctv">Cameras</Link>}
        {st?.attendance != null && <Link className="btn sm" to="/attendance">Attendance</Link>}
      </div>
    </>
  );
}

export default function WarRoom() {
  const [params, setParams] = useSearchParams();
  const selKey = params.get("site");

  const [data, setData] = useState<WarRoomResp | null>(null);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [q, setQ] = useState("");
  const [cluster, setCluster] = useState<GlobeSite[] | null>(null);
  const [narrow, setNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 700 : false));
  const [webglOk, setWebglOk] = useState(() => canUseWebGLGlobe());
  const [flatPref, setFlatPref] = useState(() => {
    try { return localStorage.getItem(MAP_PREF_KEY) === "1"; } catch { return false; }
  });

  const globeHost = useRef<HTMLDivElement>(null);
  const globeRef = useRef<Globe | null>(null);
  const mapHost = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const reduced = useMemo(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  const useFlat = narrow || !webglOk || flatPref;

  const pickSite = useCallback((key: string | null) => {
    setCluster(null);
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (key) next.set("site", key);
      else next.delete("site");
      return next;
    }, { replace: true });
  }, [setParams]);

  const toggleFlat = useCallback(() => {
    setFlatPref(prev => {
      const next = !prev;
      try { localStorage.setItem(MAP_PREF_KEY, next ? "1" : "0"); } catch { /* private mode */ }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await api.get<WarRoomResp>("/api/ops/war-room");
      setData(res);
      setError("");
      setForbidden(false);
    } catch (e) {
      const msg = (e as Error).message || "Could not load war room data.";
      if (/\b403\b|forbidden|access denied/i.test(msg)) {
        setForbidden(true);
      } else {
        setError(msg);
      }
    }
  }, []);

  // Poll every 60 s while visible, clock tick every 30 s
  useEffect(() => {
    load();
    const poll = setInterval(() => {
      if (!document.hidden) load();
    }, 60000);
    const clock = setInterval(() => setNow(new Date()), 30000);
    const onVis = () => { if (!document.hidden) { setNow(new Date()); load(); } };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  // Watch viewport width for automatic flat-map fallback under 700 px
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 700);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const sites = useMemo(() => data?.sites || [], [data]);
  const selectedSite = useMemo(() => sites.find(s => s.key === selKey) || null, [sites, selKey]);

  const globeSites: GlobeSite[] = useMemo(
    () =>
      sites.map(s => {
        const isOpen = openNow(s, now);
        const st = siteStatus(s, isOpen);
        return {
          key: s.key,
          name: s.name,
          lat: s.lat,
          lon: s.lon,
          visible: s.visible,
          open: isOpen,
          kind: s.kind,
          status: st.tone,
        };
      }),
    [sites, now],
  );

  const globeArcs: GlobeArc[] = useMemo(() => data?.arcs || [], [data]);

  // Create 3D Globe once when visible and WebGL is active
  useEffect(() => {
    if (useFlat || !globeHost.current || !data) return;
    let g: Globe;
    try {
      g = new Globe(globeHost.current, readGlobeTheme(), reduced);
    } catch {
      setWebglOk(false);
      return;
    }
    g.onPickSite = key => pickSite(key);
    g.onPickCluster = list => setCluster(list);
    g.onLost = () => setWebglOk(false);
    globeRef.current = g;

    const applyTheme = () => g.setTheme(readGlobeTheme());
    window.addEventListener("ga-appearance", applyTheme);
    const mo = new MutationObserver(applyTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance", "data-theme", "class"] });

    return () => {
      window.removeEventListener("ga-appearance", applyTheme);
      mo.disconnect();
      g.dispose();
      globeRef.current = null;
    };
  }, [useFlat, reduced, !!data, pickSite]); // eslint-disable-line react-hooks/exhaustive-deps

  // Push updated data to existing Globe without rebuilding it
  useEffect(() => {
    globeRef.current?.setData(globeSites, globeArcs);
  }, [globeSites, globeArcs]);

  useEffect(() => {
    const g = globeRef.current;
    if (!g) return;
    g.setSelected(selKey);
    const s = selKey ? sites.find(x => x.key === selKey) : null;      // also when the page is opened with ?site=
    if (s) g.focusSite(s.lat, s.lon, 2.3);
  }, [selKey, useFlat, !!data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaflet fallback map
  useEffect(() => {
    if (!useFlat || !mapHost.current || !data) return;
    if (!mapRef.current) {
      const light =
        document.documentElement.classList.contains("st-light") ||
        document.documentElement.dataset.appearance === "light";
      const m = L.map(mapHost.current, { zoomControl: true, attributionControl: false });
      L.tileLayer(light ? "/tiles/streets/{z}/{x}/{y}" : "/tiles/dark/{z}/{x}/{y}", { maxZoom: 18 }).addTo(m);
      if (!light) L.tileLayer("/tiles/darklabels/{z}/{x}/{y}", { maxZoom: 18 }).addTo(m);
      mapRef.current = m;
      markersRef.current = L.layerGroup().addTo(m);
      if (sites.length) {
        m.fitBounds(
          L.latLngBounds(sites.map(s => [s.lat, s.lon] as L.LatLngTuple)).pad(0.25),
          { maxZoom: 10 },
        );
      }
    }
    const group = markersRef.current;
    if (group) {
      group.clearLayers();
      for (const gs of globeSites) {
        const cls = `wr-lpin ${gs.status}${gs.key === selKey ? " sel" : ""}`;
        const tip = document.createElement("span");
        tip.textContent = gs.name;
        L.marker([gs.lat, gs.lon], {
          title: gs.name,
          alt: gs.name,
          icon: L.divIcon({
            className: cls,
            html: `<span role="img" aria-label="${gs.name.replace(/[&<>"]/g, "")}"></span>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        })
          .bindTooltip(tip)
          .on("click", () => pickSite(gs.key))
          .addTo(group);
      }
    }
    const ro = new ResizeObserver(() => mapRef.current?.invalidateSize());
    ro.observe(mapHost.current);
    return () => { ro.disconnect(); };
  }, [useFlat, data, globeSites, selKey, pickSite, sites]);

  useEffect(() => {
    if (!useFlat && mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      markersRef.current = null;
    }
  }, [useFlat]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      markersRef.current = null;
    };
  }, []);

  const handleSelectList = useCallback((site: WarSite) => {
    pickSite(site.key);
    if (globeRef.current) {
      globeRef.current.focusSite(site.lat, site.lon, 2.3);
    } else if (mapRef.current) {
      mapRef.current.setView([site.lat, site.lon], 11);
    }
  }, [pickSite]);

  // Top summary strip (computed only from the sites received)
  const summary = useMemo(() => {
    let openCount = 0;
    let peopleSum = 0;
    let peopleHas = false;
    let devOnline = 0;
    let devTotal = 0;
    let devHas = false;
    let attIn = 0;
    let attExpected = 0;
    let attHas = false;

    for (const s of sites) {
      if (openNow(s, now)) openCount++;
      if (!s.visible || !s.stats) continue;
      peopleSum += s.stats.people;
      peopleHas = true;
      devOnline += s.stats.pcs_online + s.stats.vpn_online;
      devTotal += s.stats.pcs + s.stats.vpn;
      devHas = true;
      if (s.stats.attendance) {
        attIn += s.stats.attendance.in;
        attExpected += s.stats.attendance.expected;
        attHas = true;
      }
    }
    return { openCount, peopleSum, peopleHas, devOnline, devTotal, devHas, attIn, attExpected, attHas };
  }, [sites, now]);

  const grouped = useMemo(() => {
    const query = q.trim().toLowerCase();
    const filtered = query
      ? sites.filter(s => `${s.name} ${s.country} ${s.company || ""}`.toLowerCase().includes(query))
      : sites;
    const map = new Map<string, WarSite[]>();
    for (const s of filtered) {
      const c = s.country || "Other";
      const list = map.get(c);
      if (list) list.push(s);
      else map.set(c, [s]);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [sites, q]);

  if (forbidden) {
    return (
      <div className="page wr-page">
        <PageHeader title="War room" icon="globe" />
        <EmptyState icon="lock" title="This page is for IT and the owners." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page wr-page">
        <PageHeader title="War room" icon="globe" />
        <EmptyState
          icon="alert"
          title="Could not load war room"
          hint={error}
          action={<button type="button" className="btn sm" onClick={load}>Retry</button>}
        />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page wr-page">
        <PageHeader title="War room" icon="globe" />
        <Skeleton cards={4} />
      </div>
    );
  }

  const unlinked = data.not_placed?.devices;

  return (
    <div className="page wr-page">
      <PageHeader
        title="War room"
        sub="Live view of sites, people, devices, and attendance."
        icon="globe"
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {!narrow && webglOk && (
              <button
                type="button"
                className="btn sm wr-view-toggle"
                aria-pressed={flatPref}
                onClick={toggleFlat}
              >
                <Icon name={flatPref ? "globe" : "pin"} size={14} />
                <span>{flatPref ? "3D globe" : "Flat map"}</span>
              </button>
            )}
            <Link className="btn sm wr-view-toggle" to="/wallboard">
              <Icon name="monitor" size={14} />
              <span>Wallboard</span>
            </Link>
          </div>
        }
      />

      <section className="wr-strip" aria-label="Site totals">
        <div className="wr-kpi">
          <span>Sites open now</span>
          <b>{summary.openCount}</b>
          <small>of {sites.length}</small>
        </div>
        <div className="wr-kpi">
          <span>People</span>
          <b>{summary.peopleHas ? summary.peopleSum : "No data"}</b>
          <small>{summary.peopleHas ? "across visible sites" : "—"}</small>
        </div>
        <div className="wr-kpi">
          <span>Devices online</span>
          <b>{summary.devHas ? summary.devOnline : "No data"}</b>
          <small>{summary.devHas ? `of ${summary.devTotal} known` : "—"}</small>
        </div>
        <div className="wr-kpi">
          <span>Attendance today</span>
          <b>{summary.attHas ? `${summary.attIn} / ${summary.attExpected}` : "No data"}</b>
          <small>{summary.attHas ? "checked in" : "—"}</small>
        </div>
      </section>

      {(data.partial || (unlinked != null && unlinked > 0)) && (
        <div className="wr-notes">
          {data.partial && <span className="wr-note-warn">Some sources did not answer.</span>}
          {unlinked != null && unlinked > 0 && (
            <span>
              {unlinked} devices are not linked to a person yet, so they are not counted here.{" "}
              <Link className="wr-note-link" to="/consoles/assets?link=1">Link devices</Link>
            </span>
          )}
        </div>
      )}

      <div className={`wr-layout${selectedSite && !narrow ? " has-detail" : ""}`}>
        <aside className="wr-list-panel" aria-label="Sites by country">
          <div className="wr-list-head">
            <h2>Sites ({sites.length})</h2>
          </div>
          <SearchBar value={q} onChange={setQ} placeholder="Find a site or country" />
          {grouped.length === 0 ? (
            <EmptyState icon="search" title="No matching sites" />
          ) : (
            grouped.map(([country, list]) => (
              <div className="wr-country" key={country}>
                <h3>{country}</h3>
                {list.map(s => {
                  const open = openNow(s, now);
                  const st = siteStatus(s, open);
                  const active = s.key === selKey;
                  return (
                    <button
                      type="button"
                      key={s.key}
                      className={`wr-site-btn${active ? " on" : ""}${!s.visible ? " dim" : ""}`}
                      aria-current={active ? "true" : undefined}
                      onClick={() => handleSelectList(s)}
                    >
                      <span className="wr-site-row">
                        <span className="wr-site-name">{s.name}</span>
                        <span className="wr-site-time">{localTime(s.tz, now)}</span>
                      </span>
                      <span className="wr-site-meta">
                        <span className={`wr-site-state ${st.tone}`}>{st.label}</span>
                        <span>
                          {s.visible && s.stats ? `${s.stats.people} people` : "—"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </aside>

        <div className="wr-stage">
          {useFlat ? (
            <div ref={mapHost} className="wr-map-host" aria-label="Flat map of sites" />
          ) : (
            <>
              <div ref={globeHost} className="wr-globe-host" />
              <div className="wr-stage-ctl" aria-label="Globe controls">
                <button
                  type="button"
                  className="wr-ctl-btn"
                  aria-label="Zoom in"
                  onClick={() => globeRef.current?.zoomBy(0.8)}
                >
                  <Icon name="plus" size={16} />
                </button>
                <button
                  type="button"
                  className="wr-ctl-btn"
                  aria-label="Zoom out"
                  onClick={() => globeRef.current?.zoomBy(1.25)}
                >
                  −
                </button>
                <button
                  type="button"
                  className="wr-ctl-btn"
                  aria-label="Reset view"
                  onClick={() => globeRef.current?.resetView()}
                >
                  <Icon name="refresh" size={16} />
                </button>
              </div>
              {cluster && cluster.length > 0 && (
                <div className="wr-cluster-pop" role="dialog" aria-label="Choose a site">
                  <div className="wr-cluster-head">
                    <span>{cluster.length} sites here</span>
                    <button
                      type="button"
                      className="wr-cluster-close"
                      aria-label="Close site chooser"
                      onClick={() => setCluster(null)}
                    >
                      ✕
                    </button>
                  </div>
                  {cluster.map(cs => (
                    <button
                      type="button"
                      key={cs.key}
                      className="wr-site-btn"
                      onClick={() => {
                        const found = sites.find(x => x.key === cs.key);
                        if (found) handleSelectList(found);
                      }}
                    >
                      <span className="wr-site-row">
                        <span className="wr-site-name">{cs.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {selectedSite && !narrow && (
          <aside className="wr-detail" aria-label="Selected site details">
            <SiteDetailBody site={selectedSite} now={now} onClose={() => pickSite(null)} />
          </aside>
        )}
      </div>

      {selectedSite && narrow && (
        <Drawer title={selectedSite.name} sub={selectedSite.country} onClose={() => pickSite(null)}>
          <SiteDetailBody site={selectedSite} now={now} />
        </Drawer>
      )}
    </div>
  );
}
