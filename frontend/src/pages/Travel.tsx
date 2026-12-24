import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { EmptyState, fmt, Icon } from "../components/bits";
import { KpiStrip, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { escHtml } from "../core/sanitize";
import { localDateIso, localDateOffsetIso, safeHref } from "../lib/safe";
import { prefersReducedMotion } from "../motion";
import "../next/fleet.css";
import "../next/travel.css";
import { useApp } from "../store";

type TravelTab = "mine" | "upcoming" | "desk" | "request" | "search" | "map";
type CabinClass = "economy" | "premium" | "business" | "first";

interface Airport {
  code: string;
  city: string;
}

interface AirlineMeta {
  code: string;
  icao: string | null;
  name: string;
  url: string;
}

interface TravelAgent {
  name: string;
  url: string;
  phone: string;
  email: string;
}

interface TravelMeta {
  desk: boolean;
  airports: Airport[];
  statuses: string[];
  airlines: AirlineMeta[];
  agents: TravelAgent[];
  home: { lat: number; lon: number };
}

interface TravelLeg {
  flight: string;
  date: string;
  from: string;
  to: string;
  dep: string;
  arr: string;
}

interface TravelHistoryItem {
  at: string;
  by: string;
  action: string;
  note: string;
}

interface TravelTrip {
  id: number;
  ref: string;
  username: string;
  name: string;
  division: string;
  purpose: string;
  origin: string;
  dest: string;
  depart: string;
  ret: string | null;
  travellers: number;
  cabin: CabinClass;
  status: string;
  legs: TravelLeg[];
  pnr: string;
  cost: number | null;
  currency: string;
  booked_via: string;
  notes: string;
  history: TravelHistoryItem[];
  created_by: string;
  created_at: string | null;
  updated_at: string | null;
  can_edit: boolean;
  can_cancel: boolean;
}

interface TripsResp {
  desk: boolean;
  items: TravelTrip[];
  counts: Record<string, number>;
}

interface SearchLink {
  name: string;
  kind: "compare" | "airline";
  url: string;
  code?: string;
}

interface SearchResp {
  links: SearchLink[];
  agents: TravelAgent[];
}

interface AircraftPos {
  callsign: string;
  hex: string | null;
  reg: string;
  type: string;
  lat: number;
  lon: number;
  alt_ft: number;
  on_ground: boolean;
  speed_kt: number | null;
  track: number | null;
  seen_s: number | null;
}

interface FlightLink {
  name: string;
  url: string;
}

interface LiveFlightResp {
  flight: string;
  airline: string;
  callsign: string | null;
  links: FlightLink[];
  state: string;
  position: AircraftPos | null;
  checked_at: string;
}

interface LiveEmployeeFlight extends LiveFlightResp {
  trip: string;
  trip_id: number;
  traveller: string;
  leg: TravelLeg;
}

interface NearbyResp {
  items: AircraftPos[];
  center: { lat: number; lon: number };
  radius_nm: number;
  source: string;
}

const CURRENCIES = ["AED", "INR", "USD", "EUR", "GNF", "SLE", "XOF"];

const CABIN_LABEL: Record<CabinClass, string> = {
  economy: "Economy",
  premium: "Premium economy",
  business: "Business",
  first: "First",
};

const STATUS_META: Record<string, { label: string; pill: string }> = {
  requested: { label: "Requested", pill: "warn" },
  approved: { label: "Approved", pill: "info" },
  booked: { label: "Booked", pill: "ok" },
  completed: { label: "Completed", pill: "done" },
  cancelled: { label: "Cancelled", pill: "cancelled" },
  rejected: { label: "Rejected", pill: "crit" },
};

const IATA_RE = /^[A-Z]{3}$/;
const FLIGHT_RE = /^([A-Z0-9]{2})\s?(\d{1,4}[A-Z]?)$/;

function normIata(v: string): string {
  return v.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
}

function normFlight(v: string): string {
  return v.toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 10);
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function fmtSeen(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const s = Math.max(0, Math.round(sec));
  return s < 5 ? "Just now" : s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}

function safeHttpsHref(u: string | null | undefined): string {
  const s = safeHref(u);
  return s && /^https:\/\//i.test(s) ? s : "";
}

function safeTelHref(phone: string | null | undefined): string {
  const s = String(phone || "").trim();
  if (!s || !/\d/.test(s) || !/^[+\d().\-\s]{3,40}$/.test(s)) return "";
  return `tel:${s.replace(/[^\d+]/g, "")}`;
}

function safeMailHref(email: string | null | undefined): string {
  const s = String(email || "").trim();
  if (!s || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "";
  return safeHref(`mailto:${s}`, { allowMailto: true });
}

function planeDivIcon(track: number | null | undefined, variant: "air" | "ground" | "emp" | "tracked"): L.DivIcon {
  const deg = typeof track === "number" && Number.isFinite(track) ? ((Math.round(track) % 360) + 360) % 360 : 0;
  const fill =
    variant === "tracked"
      ? "#ef4444"
      : variant === "emp"
        ? "#f59e0b"
        : variant === "ground"
          ? "#8e8e93"
          : "#0ea5e9";
  const stroke = variant === "ground" ? "#27272a" : "#0b1020";
  const sz = variant === "tracked" ? 34 : variant === "emp" ? 30 : 24;
  const svgSize = variant === "tracked" ? 22 : variant === "emp" ? 20 : 17;
  const cls = variant === "tracked" ? "tr-plane-pin tracked" : variant === "emp" ? "tr-plane-pin emp" : "tr-plane-pin";
  const html = `<div class="${cls}"><svg viewBox="0 0 24 24" width="${svgSize}" height="${svgSize}" style="display:block;transform:rotate(${deg}deg)" aria-hidden="true"><path d="M12 2L14.2 9.2L21 12.5V14.5L14.2 12.6L14 18.2L17 20.2V21.8L12 20.5L7 21.8V20.2L10 18.2L9.8 12.6L3 14.5V12.5L9.8 9.2L12 2Z" fill="${fill}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/></svg></div>`;
  return L.divIcon({
    className: "tr-plane-icon",
    html,
    iconSize: [sz, sz],
    iconAnchor: [sz / 2, sz / 2],
    popupAnchor: [0, -Math.round(sz / 2)],
  });
}

function buildAircraftPopup(ac: AircraftPos, extra?: { traveller?: string; trip?: string; flight?: string }): string {
  const title = escHtml(ac.callsign || extra?.flight || ac.hex || "Aircraft");
  const alt = ac.on_ground ? "On ground" : `${fmt(ac.alt_ft)} ft`;
  const spd = ac.speed_kt != null && Number.isFinite(ac.speed_kt) ? `${Math.round(ac.speed_kt)} kt` : "—";
  const head = extra?.traveller
    ? `<div style="font-weight:700;margin-bottom:4px">${escHtml(extra.traveller)}${extra.trip ? ` · ${escHtml(extra.trip)}` : ""}</div>`
    : "";
  return `
    <div style="min-width:165px;line-height:1.45;font-size:12.5px">
      ${head}
      <div style="font-weight:700;font-size:13.5px">${title}</div>
      <div>Type: <b>${escHtml(ac.type || "—")}</b> · Reg: <b>${escHtml(ac.reg || "—")}</b></div>
      <div>Alt: <b>${escHtml(alt)}</b> · Speed: <b>${escHtml(spd)}</b></div>
    </div>
  `;
}

// ------------------------------------------------------------------ Trip Card
function TripCard({
  trip,
  desk,
  airportMap,
  rates,
  busyId,
  onCancel,
  onApprove,
  onReject,
  onComplete,
  onBook,
  onLiveFlight,
}: {
  trip: TravelTrip;
  desk: boolean;
  airportMap: Map<string, string>;
  rates: Record<string, number>;
  busyId: number | null;
  onCancel: (t: TravelTrip) => void;
  onApprove: (t: TravelTrip) => void;
  onReject: (t: TravelTrip) => void;
  onComplete: (t: TravelTrip) => void;
  onBook: (t: TravelTrip) => void;
  onLiveFlight: (flight: string) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const st = STATUS_META[trip.status] || { label: trip.status, pill: "muted" };
  const originCity = airportMap.get(trip.origin);
  const destCity = airportMap.get(trip.dest);
  const busy = busyId === trip.id;

  const statusNote = useMemo(() => {
    if (trip.status !== "rejected" && trip.status !== "cancelled") return "";
    const hit = [...(trip.history || [])].reverse().find(h => h.action === trip.status && h.note);
    return hit?.note || "";
  }, [trip.history, trip.status]);

  return (
    <article className={`fl-trip-card tr-trip-card ${trip.status}`}>
      <div className="fl-trip-top">
        <div className="row-flex" style={{ gap: 8 }}>
          <span className="tr-ref">{trip.ref || `#${trip.id}`}</span>
          <span className="fl-trip-time">
            {fmtDate(trip.depart)}
            {trip.ret ? ` → ${fmtDate(trip.ret)}` : " · One way"}
          </span>
        </div>
        <span className={`fl-pill ${st.pill}`}>{st.label}</span>
      </div>

      <div className="tr-route-banner">
        <span className="tr-route-code">{trip.origin}</span>
        <Icon name="arrow-right" size={18} />
        <span className="tr-route-code">{trip.dest}</span>
        {(originCity || destCity) && (
          <span className="tr-route-cities">
            ({originCity || trip.origin} → {destCity || trip.dest})
          </span>
        )}
      </div>

      {trip.purpose && <div style={{ fontSize: 14, color: "var(--st-text)" }}>{trip.purpose}</div>}

      <div className="fl-trip-meta">
        <span>
          <Icon name="user" size={14} />
          <b>{trip.name || trip.username}</b>
          {trip.division ? ` (${trip.division})` : ""}
        </span>
        <span>
          <Icon name="users" size={14} />
          {trip.travellers} {trip.travellers === 1 ? "traveller" : "travellers"}
        </span>
        <span>
          <Icon name="tag" size={14} />
          {CABIN_LABEL[trip.cabin] || trip.cabin}
        </span>
        {trip.pnr && (
          <span>
            <Icon name="badge" size={14} />
            PNR: <b className="mono">{trip.pnr}</b>
          </span>
        )}
        {desk && trip.cost != null && (() => {
          const cur = (trip.currency || "").toUpperCase();
          const r = cur && cur !== "AED" ? rates[cur] : undefined;
          const aed = r != null && Number.isFinite(r) && r > 0 ? Math.round(trip.cost * r) : null;
          return (
            <span>
              <Icon name="coins" size={14} />
              <b className="mono">
                {fmt(trip.cost, 2)} {trip.currency || ""}
              </b>
              {aed != null && (
                <small style={{ color: "var(--st-muted)", marginLeft: 6 }}>
                  about {aed.toLocaleString()} AED
                </small>
              )}
            </span>
          );
        })()}
        {trip.booked_via && (
          <span>
            <Icon name="globe" size={14} />
            Via {trip.booked_via}
          </span>
        )}
      </div>

      {Array.isArray(trip.legs) && trip.legs.length > 0 && (
        <div className="tr-legs" aria-label="Flight legs">
          {trip.legs.map((lg, i) => (
            <div key={`${lg.flight}-${lg.date}-${i}`} className="tr-leg-row">
              <div className="tr-leg-main">
                <span className="tr-flight-pill">{lg.flight}</span>
                <span>{fmtDate(lg.date)}</span>
                {(lg.from || lg.to) && (
                  <span className="mono" style={{ fontWeight: 650 }}>
                    {lg.from || "—"} → {lg.to || "—"}
                  </span>
                )}
                {(lg.dep || lg.arr) && (
                  <span className="mono faint">
                    {lg.dep || "—"} – {lg.arr || "—"}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn sm"
                onClick={() => onLiveFlight(lg.flight)}
                title={`Track ${lg.flight} on live map`}
              >
                <Icon name="hotspot" size={14} />
                <span>Live</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {statusNote && (
        <div className="fl-alert" role="note">
          <Icon name="info" size={16} />
          <span>{statusNote}</span>
        </div>
      )}

      {trip.notes && (
        <div className="faint" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
          {trip.notes}
        </div>
      )}

      {(trip.can_cancel || desk || (trip.history && trip.history.length > 0)) && (
        <div className="fl-trip-acts">
          {desk && trip.status === "requested" && (
            <button type="button" className="btn primary fl-btn-md" disabled={busy} onClick={() => onApprove(trip)}>
              <Icon name="check" size={15} />
              <span>Approve</span>
            </button>
          )}
          {desk && (trip.status === "requested" || trip.status === "approved") && (
            <button type="button" className="btn fl-btn-md" disabled={busy} onClick={() => onReject(trip)}>
              <Icon name="x" size={15} />
              <span>Reject</span>
            </button>
          )}
          {desk && trip.status !== "cancelled" && (
            <button type="button" className="btn fl-btn-md" disabled={busy} onClick={() => onBook(trip)}>
              <Icon name="pencil" size={15} />
              <span>{trip.legs?.length || trip.pnr ? "Edit booking" : "Book"}</span>
            </button>
          )}
          {desk && (trip.status === "booked" || trip.status === "approved") && (
            <button type="button" className="btn fl-btn-md" disabled={busy} onClick={() => onComplete(trip)}>
              <Icon name="check-square" size={15} />
              <span>Mark completed</span>
            </button>
          )}
          {trip.can_cancel && (
            <button type="button" className="btn danger fl-btn-md" disabled={busy} onClick={() => onCancel(trip)}>
              <Icon name="x" size={15} />
              <span>Cancel</span>
            </button>
          )}
          {trip.history && trip.history.length > 0 && (
            <button type="button" className="btn ghost sm" onClick={() => setShowHistory(v => !v)}>
              <Icon name="history" size={14} />
              <span>{showHistory ? "Hide history" : `History (${trip.history.length})`}</span>
            </button>
          )}
        </div>
      )}

      {showHistory && trip.history && trip.history.length > 0 && (
        <div className="tr-history-list">
          {trip.history.map((h, idx) => (
            <div key={`${h.at}-${idx}`}>
              <b>{h.action}</b> by {h.by} · {fmtDateTime(h.at)}
              {h.note ? ` — “${h.note}”` : ""}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

// ------------------------------------------------------------------ Live Map Panel
function LiveMapPanel({
  home,
  initialFlight,
  onClearInitialFlight,
}: {
  home: { lat: number; lon: number };
  initialFlight: string;
  onClearInitialFlight: () => void;
}) {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.LayerGroup | null>(null);
  const nearbyLayerRef = useRef<L.LayerGroup | null>(null);
  const liveLayerRef = useRef<L.LayerGroup | null>(null);

  const [radius, setRadius] = useState<number>(120);
  const [nearby, setNearby] = useState<AircraftPos[]>([]);
  const [nearbyErr, setNearbyErr] = useState("");
  const [nearbyLoading, setNearbyLoading] = useState(true);
  const [liveItems, setLiveItems] = useState<LiveEmployeeFlight[]>([]);
  const [paused, setPaused] = useState(() => (typeof document !== "undefined" ? document.hidden : false));
  const [lastUpdated, setLastUpdated] = useState<number>(0);

  const [flightInput, setFlightInput] = useState(initialFlight);
  const [tracked, setTracked] = useState<LiveFlightResp | null>(null);
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackErr, setTrackErr] = useState("");
  const lastFetchAtRef = useRef(0);
  const trafficReqRef = useRef(0);
  const flightReqRef = useRef(0);

  const applyTiles = useCallback((m: L.Map) => {
    if (!tileLayerRef.current) {
      tileLayerRef.current = L.layerGroup().addTo(m);
    }
    const g = tileLayerRef.current;
    g.clearLayers();
    const light = document.documentElement.classList.contains("st-light");
    L.tileLayer(light ? "/tiles/streets/{z}/{x}/{y}" : "/tiles/dark/{z}/{x}/{y}", { maxZoom: 18 }).addTo(g);
    if (!light) L.tileLayer("/tiles/darklabels/{z}/{x}/{y}", { maxZoom: 18 }).addTo(g);
  }, []);

  // Initialize Leaflet map once while this tab is mounted
  useEffect(() => {
    const el = mapEl.current;
    if (!el) return;
    const m = L.map(el, { zoomControl: true, attributionControl: false }).setView([home.lat, home.lon], 8);
    mapRef.current = m;
    applyTiles(m);
    nearbyLayerRef.current = L.layerGroup().addTo(m);
    liveLayerRef.current = L.layerGroup().addTo(m);

    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el);

    const mo = new MutationObserver(() => applyTiles(m));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-appearance"] });

    return () => {
      mo.disconnect();
      ro.disconnect();
      m.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      nearbyLayerRef.current = null;
      liveLayerRef.current = null;
    };
  }, [home.lat, home.lon, applyTiles]);

  const loadTraffic = useCallback(async (rad: number, silent = false) => {
    const req = ++trafficReqRef.current;
    if (!silent) setNearbyLoading(true);
    try {
      const qs = new URLSearchParams({
        lat: String(home.lat),
        lon: String(home.lon),
        radius: String(rad),
      });
      const [nb, lv] = await Promise.all([
        api.get<NearbyResp>(`/api/travel/nearby?${qs.toString()}`),
        api.get<{ items?: LiveEmployeeFlight[] }>("/api/travel/live").catch(() => ({ items: [] })),
      ]);
      if (req !== trafficReqRef.current) return;
      setNearby(Array.isArray(nb?.items) ? nb.items : []);
      setLiveItems(Array.isArray(lv?.items) ? lv.items : []);
      setNearbyErr("");
      lastFetchAtRef.current = Date.now();
      setLastUpdated(Date.now());
    } catch (ex) {
      if (req !== trafficReqRef.current) return;
      setNearbyErr((ex as Error).message || "Live flight data is not reachable right now.");
    } finally {
      if (req === trafficReqRef.current) setNearbyLoading(false);
    }
  }, [home.lat, home.lon]);

  // Initial load + 30s refresh paused when tab is hidden
  useEffect(() => {
    if (!document.hidden) {
      void loadTraffic(radius);
    }
    const id = window.setInterval(() => {
      if (!document.hidden) {
        void loadTraffic(radius, true);
      }
    }, 30000);
    const onVis = () => {
      const hidden = document.hidden;
      setPaused(hidden);
      if (!hidden && Date.now() - lastFetchAtRef.current >= 25000) {
        void loadTraffic(radius, true);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [radius, loadTraffic]);

  const lookupFlight = useCallback(async (raw: string) => {
    const cleaned = normFlight(raw).trim();
    if (!cleaned) return;
    const req = ++flightReqRef.current;
    setTrackBusy(true);
    setTrackErr("");
    try {
      const res = await api.get<LiveFlightResp>(`/api/travel/flight/${encodeURIComponent(cleaned)}`);
      if (req !== flightReqRef.current) return;
      setTracked(res);
      if (res.position && res.position.lat != null && res.position.lon != null && mapRef.current) {
        const m = mapRef.current;
        m.setView([res.position.lat, res.position.lon], Math.max(m.getZoom(), 9), {
          animate: !prefersReducedMotion(),
        });
      }
    } catch (ex) {
      if (req !== flightReqRef.current) return;
      setTrackErr((ex as Error).message || "Could not look up flight.");
    } finally {
      if (req === flightReqRef.current) setTrackBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!initialFlight) return;
    setFlightInput(initialFlight);
    void lookupFlight(initialFlight);
    onClearInitialFlight();
  }, [initialFlight, lookupFlight, onClearInitialFlight]);

  // Render nearby aircraft markers
  useEffect(() => {
    const g = nearbyLayerRef.current;
    if (!g) return;
    g.clearLayers();
    const empCallsigns = new Set(
      liveItems.map(x => x.position?.callsign || x.callsign || "").filter(Boolean),
    );
    const trackedCs = tracked?.position?.callsign || tracked?.callsign || "";
    for (const ac of nearby) {
      if (ac.lat == null || ac.lon == null) continue;
      if (ac.callsign && (empCallsigns.has(ac.callsign) || (trackedCs && ac.callsign === trackedCs))) continue;
      const icon = planeDivIcon(ac.track, ac.on_ground ? "ground" : "air");
      L.marker([ac.lat, ac.lon], { icon })
        .bindPopup(buildAircraftPopup(ac))
        .addTo(g);
    }
  }, [nearby, liveItems, tracked]);

  // Render highlighted employee flights + tracked flight
  useEffect(() => {
    const g = liveLayerRef.current;
    if (!g) return;
    g.clearLayers();
    const trackedCs = tracked?.position?.callsign || "";
    for (const item of liveItems) {
      const pos = item.position;
      if (!pos || pos.lat == null || pos.lon == null) continue;
      if (trackedCs && pos.callsign === trackedCs) continue;
      const icon = planeDivIcon(pos.track, "emp");
      L.marker([pos.lat, pos.lon], { icon, zIndexOffset: 500 })
        .bindPopup(buildAircraftPopup(pos, { traveller: item.traveller, trip: item.trip, flight: item.flight }))
        .addTo(g);
    }
    if (tracked?.position && tracked.position.lat != null && tracked.position.lon != null) {
      const pos = tracked.position;
      const icon = planeDivIcon(pos.track, "tracked");
      const m = L.marker([pos.lat, pos.lon], { icon, zIndexOffset: 800 })
        .bindPopup(buildAircraftPopup(pos, { flight: tracked.flight }))
        .addTo(g);
      m.openPopup();
    }
  }, [liveItems, tracked]);

  const recenter = () => {
    const m = mapRef.current;
    if (m) {
      const z = radius <= 60 ? 9 : radius <= 120 ? 8 : 7;
      m.setView([home.lat, home.lon], z, { animate: !prefersReducedMotion() });
    }
    void loadTraffic(radius);
  };

  return (
    <div className="fl-page">
      <section className="panel glass" style={{ display: "grid", gap: 12 }}>
        <div className="tr-map-controls">
          <form
            className="tr-track-form"
            onSubmit={e => {
              e.preventDefault();
              void lookupFlight(flightInput);
            }}
          >
            <input
              className="input tr-iata-input"
              style={{ maxWidth: 180 }}
              placeholder="Flight e.g. EK787"
              aria-label="Flight number to track"
              value={flightInput}
              onChange={e => setFlightInput(normFlight(e.target.value))}
            />
            <button type="submit" className="btn primary fl-btn-md" disabled={trackBusy || !flightInput.trim()}>
              <Icon name="search" size={15} />
              <span>{trackBusy ? "Tracking…" : "Track a flight"}</span>
            </button>
          </form>

          <div className="row-flex" style={{ gap: 8 }}>
            <select
              aria-label="Radius in nautical miles"
              className="input"
              style={{ width: 126 }}
              value={radius}
              onChange={e => setRadius(Number(e.target.value))}
            >
              <option value={60}>60 nm</option>
              <option value={120}>120 nm</option>
              <option value={250}>250 nm</option>
            </select>
            <button type="button" className="btn fl-btn-md" onClick={recenter}>
              <Icon name="pin" size={15} />
              <span>Recenter</span>
            </button>
            <button type="button" className="btn fl-btn-md" onClick={() => void loadTraffic(radius)} disabled={nearbyLoading}>
              <Icon name="refresh" size={15} />
              <span>{nearbyLoading ? "Loading…" : "Refresh"}</span>
            </button>
          </div>
        </div>

        {trackErr && (
          <div className="fl-alert" role="alert">
            <Icon name="danger" size={16} />
            <span>{trackErr}</span>
          </div>
        )}

        {tracked && (
          <div className="tr-flight-card">
            <div className="fl-trip-top">
              <div className="row-flex" style={{ gap: 8 }}>
                <span className="tr-flight-pill">{tracked.flight}</span>
                <b>{tracked.airline}</b>
                {tracked.callsign && <span className="faint mono">({tracked.callsign})</span>}
              </div>
              <span
                className={`fl-pill ${
                  tracked.state === "airborne"
                    ? "ok"
                    : tracked.state === "on the ground"
                      ? "warn"
                      : "muted"
                }`}
              >
                {tracked.state}
              </span>
            </div>

            <div className="fl-trip-meta">
              {tracked.position ? (
                <>
                  <span>
                    <Icon name="trend-up" size={14} />
                    Altitude:{" "}
                    <b className="mono">
                      {tracked.position.on_ground ? "On ground" : `${fmt(tracked.position.alt_ft)} ft`}
                    </b>
                  </span>
                  <span>
                    <Icon name="zap" size={14} />
                    Speed:{" "}
                    <b className="mono">
                      {tracked.position.speed_kt != null ? `${Math.round(tracked.position.speed_kt)} kt` : "—"}
                    </b>
                  </span>
                  {tracked.position.type && (
                    <span>
                      Type: <b className="mono">{tracked.position.type}</b>
                    </span>
                  )}
                  {tracked.position.reg && (
                    <span>
                      Reg: <b className="mono">{tracked.position.reg}</b>
                    </span>
                  )}
                  <span>
                    <Icon name="clock" size={14} />
                    Last seen: <b>{fmtSeen(tracked.position.seen_s)}</b>
                  </span>
                </>
              ) : (
                <span className="faint">
                  No live ADS-B position right now. Checked {fmtDateTime(tracked.checked_at)}.
                </span>
              )}
            </div>

            {tracked.links && tracked.links.length > 0 && (
              <div className="fl-trip-acts">
                {tracked.links.map(lk => {
                  const href = safeHref(lk.url);
                  if (!href) return null;
                  return (
                    <a
                      key={lk.name}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn sm"
                    >
                      <span>{lk.name}</span>
                      <Icon name="external" size={13} />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {nearbyErr && (
          <div className="fl-alert warn" role="alert">
            <Icon name="danger" size={16} />
            <span>{nearbyErr}</span>
          </div>
        )}

        <div className="tr-map-wrap">
          <div ref={mapEl} className="tr-map" aria-label="Live aircraft map" />
        </div>

        <div className="tr-map-foot">
          <div className="tr-legend">
            <span className="tr-legend-item">
              <i className="tr-dot" style={{ background: "#0ea5e9" }} />
              <span>Airborne ({nearby.filter(a => !a.on_ground).length})</span>
            </span>
            <span className="tr-legend-item">
              <i className="tr-dot" style={{ background: "#8e8e93" }} />
              <span>On ground ({nearby.filter(a => a.on_ground).length})</span>
            </span>
            <span className="tr-legend-item">
              <i className="tr-dot" style={{ background: "#f59e0b" }} />
              <span>Booked staff flights ({liveItems.filter(x => !!x.position).length})</span>
            </span>
            {tracked?.position && (
              <span className="tr-legend-item">
                <i className="tr-dot" style={{ background: "#ef4444" }} />
                <span>Tracked ({tracked.flight})</span>
              </span>
            )}
          </div>
          <div className="row-flex" style={{ gap: 10 }}>
            <span>
              {paused ? "Paused while tab hidden" : lastUpdated ? `Updated ${fmtDateTime(new Date(lastUpdated).toISOString())}` : ""}
            </span>
            <span>Live data: adsb.lol (ODbL)</span>
          </div>
        </div>
      </section>

      {liveItems.length > 0 && (
        <section className="panel glass" style={{ display: "grid", gap: 10 }}>
          <header>
            <h2>Active booked flights</h2>
            <small>{liveItems.length} today / yesterday</small>
          </header>
          <div className="fl-trips">
            {liveItems.map((it, idx) => (
              <div key={`${it.trip}-${it.flight}-${idx}`} className="tr-leg-row">
                <div className="tr-leg-main">
                  <span className="tr-flight-pill">{it.flight}</span>
                  <b>{it.traveller}</b>
                  <span className="tr-ref">{it.trip}</span>
                  {(it.leg?.from || it.leg?.to) && (
                    <span className="mono">
                      {it.leg.from} → {it.leg.to}
                    </span>
                  )}
                  <span className={`fl-pill ${it.state === "airborne" ? "ok" : it.state === "on the ground" ? "warn" : "muted"}`}>
                    {it.state}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn sm"
                  disabled={trackBusy}
                  onClick={() => {
                    setFlightInput(it.flight);
                    void lookupFlight(it.flight);
                  }}
                >
                  <Icon name="pin" size={13} />
                  <span>Track</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Main Travel Page
export default function Travel() {
  const { me, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTabParam = searchParams.get("tab") as TravelTab | null;
  const initialFlightParam = normFlight(searchParams.get("flight") || "").trim();

  const [tab, setTab] = useState<TravelTab>(
    initialTabParam && ["mine", "upcoming", "desk", "request", "search", "map"].includes(initialTabParam)
      ? initialTabParam
      : "mine",
  );
  const [trackFlightFromCard, setTrackFlightFromCard] = useState(initialFlightParam);

  const [meta, setMeta] = useState<TravelMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaErr, setMetaErr] = useState("");
  const [rates, setRates] = useState<Record<string, number>>({});

  useEffect(() => {
    let alive = true;
    api.get<{ currencies?: { code: string; rate: number | null }[] }>("/api/daily/rates")
      .then(d => {
        if (!alive) return;
        const map: Record<string, number> = {};
        for (const c of d?.currencies || []) {
          if (c.code && typeof c.rate === "number" && Number.isFinite(c.rate) && c.rate > 0) {
            map[c.code.toUpperCase()] = c.rate;
          }
        }
        setRates(map);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  // Trips lists
  const [myTrips, setMyTrips] = useState<TravelTrip[]>([]);
  const [myLoading, setMyLoading] = useState(true);

  const [upcomingTrips, setUpcomingTrips] = useState<TravelTrip[]>([]);
  const [upcomingLoading, setUpcomingLoading] = useState(false);

  const [deskTrips, setDeskTrips] = useState<TravelTrip[]>([]);
  const [deskCounts, setDeskCounts] = useState<Record<string, number>>({});
  const [deskLoading, setDeskLoading] = useState(false);
  const [deskStatusFilter, setDeskStatusFilter] = useState<string>("all");
  const [deskQuery, setDeskQuery] = useState("");

  const [actionBusyId, setActionBusyId] = useState<number | null>(null);

  // Reject modal
  const [rejectTrip, setRejectTrip] = useState<TravelTrip | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [rejectBusy, setRejectBusy] = useState(false);

  // Book modal (PUT /api/travel/trips/{id})
  const [bookModal, setBookModal] = useState<{
    trip: TravelTrip;
    legs: (TravelLeg & { _uid: string })[];
    pnr: string;
    cost: string;
    currency: string;
    booked_via: string;
    notes: string;
  } | null>(null);
  const [bookErr, setBookErr] = useState("");
  const [bookBusy, setBookBusy] = useState(false);

  // Request a trip form
  const [reqOrigin, setReqOrigin] = useState("DXB");
  const [reqDest, setReqDest] = useState("");
  const [reqDepart, setReqDepart] = useState(() => localDateOffsetIso(7));
  const [reqRet, setReqRet] = useState("");
  const [reqTravellers, setReqTravellers] = useState("1");
  const [reqCabin, setReqCabin] = useState<CabinClass>("economy");
  const [reqPurpose, setReqPurpose] = useState("");
  const [reqNotes, setReqNotes] = useState("");
  const [reqUsername, setReqUsername] = useState("");
  const [reqErr, setReqErr] = useState("");
  const [reqBusy, setReqBusy] = useState(false);

  // Search flights tab
  const [srOrigin, setSrOrigin] = useState("DXB");
  const [srDest, setSrDest] = useState("LHR");
  const [srDepart, setSrDepart] = useState(() => localDateOffsetIso(7));
  const [srRet, setSrRet] = useState("");
  const [srAdults, setSrAdults] = useState("1");
  const [srRes, setSrRes] = useState<SearchResp | null>(null);
  const [srErr, setSrErr] = useState("");
  const [srBusy, setSrBusy] = useState(false);

  // Edit agents modal (desk only)
  const [agentsModal, setAgentsModal] = useState<(TravelAgent & { _uid: string })[] | null>(null);
  const rowUidRef = useRef(0);
  const nextUid = (p: string) => `${p}-${++rowUidRef.current}`;
  const [agentsErr, setAgentsErr] = useState("");
  const [agentsBusy, setAgentsBusy] = useState(false);

  const isDesk = Boolean(meta?.desk);
  const isManagerOrDesk = Boolean(meta?.desk || me.user.manager || me.user.superadmin);

  const airportMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of meta?.airports || []) m.set(a.code.toUpperCase(), a.city);
    return m;
  }, [meta?.airports]);

  const loadMeta = useCallback(async () => {
    try {
      const res = await api.get<TravelMeta>("/api/travel/meta");
      setMeta(res);
      setMetaErr("");
    } catch (ex) {
      setMetaErr((ex as Error).message || "Failed to load travel metadata.");
    } finally {
      setMetaLoading(false);
    }
  }, []);

  const loadMyTrips = useCallback(async () => {
    setMyLoading(true);
    try {
      const res = await api.get<TripsResp>("/api/travel/trips?scope=mine");
      setMyTrips(Array.isArray(res?.items) ? res.items : []);
    } catch (ex) {
      toast((ex as Error).message || "Failed to load trips.");
    } finally {
      setMyLoading(false);
    }
  }, [toast]);

  const loadUpcoming = useCallback(async () => {
    setUpcomingLoading(true);
    try {
      const res = await api.get<TripsResp>("/api/travel/trips?scope=upcoming");
      setUpcomingTrips(Array.isArray(res?.items) ? res.items : []);
    } catch (ex) {
      toast((ex as Error).message || "Failed to load upcoming trips.");
    } finally {
      setUpcomingLoading(false);
    }
  }, [toast]);

  const loadDesk = useCallback(async () => {
    setDeskLoading(true);
    try {
      const res = await api.get<TripsResp>("/api/travel/trips?scope=all");
      setDeskTrips(Array.isArray(res?.items) ? res.items : []);
      setDeskCounts(res?.counts || {});
    } catch (ex) {
      toast((ex as Error).message || "Failed to load travel desk trips.");
    } finally {
      setDeskLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadMeta();
    void loadMyTrips();
  }, [loadMeta, loadMyTrips]);

  useEffect(() => {
    if (isDesk) void loadDesk();
  }, [isDesk, loadDesk]);

  useEffect(() => {
    if (tab === "upcoming" && isManagerOrDesk) void loadUpcoming();
  }, [tab, isManagerOrDesk, loadUpcoming]);

  // Guard URL-requested tabs if user isn't eligible
  useEffect(() => {
    if (!meta) return;
    if (tab === "desk" && !isDesk) setTab("mine");
    if (tab === "upcoming" && !isManagerOrDesk) setTab("mine");
  }, [meta, tab, isDesk, isManagerOrDesk]);

  const switchTab = (next: TravelTab) => {
    setTab(next);
    const sp = new URLSearchParams(searchParams);
    if (next === "mine") sp.delete("tab");
    else sp.set("tab", next);
    sp.delete("flight");
    setSearchParams(sp, { replace: true });
  };

  const refreshAll = useCallback(() => {
    void loadMeta();
    void loadMyTrips();
    if (isDesk) void loadDesk();
    if (isManagerOrDesk && tab === "upcoming") void loadUpcoming();
  }, [loadMeta, loadMyTrips, loadDesk, loadUpcoming, isDesk, isManagerOrDesk, tab]);

  const handleLiveFlight = useCallback((flight: string) => {
    setTrackFlightFromCard(normFlight(flight));
    setTab("map");
  }, []);

  // ── Trip status actions
  const handleCancel = async (t: TravelTrip) => {
    if (actionBusyId !== null) return;
    const ok = await uiConfirm({
      title: `Cancel ${t.ref || "trip"}`,
      text: `Cancel trip ${t.origin} → ${t.dest} on ${fmtDate(t.depart)}?`,
      danger: true,
      confirmLabel: "Cancel trip",
    });
    if (!ok) return;
    setActionBusyId(t.id);
    try {
      await api.post(`/api/travel/trips/${t.id}/status`, { status: "cancelled", note: "" });
      toast("Trip cancelled");
      refreshAll();
    } catch (ex) {
      toast((ex as Error).message || "Could not cancel trip.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleApprove = async (t: TravelTrip) => {
    if (actionBusyId !== null) return;
    setActionBusyId(t.id);
    try {
      await api.post(`/api/travel/trips/${t.id}/status`, { status: "approved", note: "" });
      toast(`${t.ref} approved`);
      refreshAll();
    } catch (ex) {
      toast((ex as Error).message || "Could not approve trip.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleComplete = async (t: TravelTrip) => {
    if (actionBusyId !== null) return;
    setActionBusyId(t.id);
    try {
      await api.post(`/api/travel/trips/${t.id}/status`, { status: "completed", note: "" });
      toast(`${t.ref} marked completed`);
      refreshAll();
    } catch (ex) {
      toast((ex as Error).message || "Could not mark trip completed.");
    } finally {
      setActionBusyId(null);
    }
  };

  const submitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTrip || rejectBusy) return;
    setRejectBusy(true);
    try {
      await api.post(`/api/travel/trips/${rejectTrip.id}/status`, {
        status: "rejected",
        note: rejectNote.trim(),
      });
      toast(`${rejectTrip.ref} rejected`);
      setRejectTrip(null);
      setRejectNote("");
      refreshAll();
    } catch (ex) {
      toast((ex as Error).message || "Could not reject trip.");
    } finally {
      setRejectBusy(false);
    }
  };

  // ── Book Modal
  const openBookModal = (t: TravelTrip) => {
    setBookErr("");
    setBookModal({
      trip: t,
      legs: Array.isArray(t.legs) && t.legs.length > 0
        ? t.legs.map(lg => ({ ...lg, _uid: nextUid("lg") }))
        : [{ _uid: nextUid("lg"), flight: "", date: t.depart, from: t.origin, to: t.dest, dep: "", arr: "" }],
      pnr: t.pnr || "",
      cost: t.cost != null ? String(t.cost) : "",
      currency: t.currency || "AED",
      booked_via: t.booked_via || "",
      notes: t.notes || "",
    });
  };

  const addBookLeg = () => {
    if (!bookModal) return;
    const { trip, legs } = bookModal;
    const prev = legs[legs.length - 1];
    const nextLeg: TravelLeg & { _uid: string } =
      legs.length === 0
        ? { _uid: nextUid("lg"), flight: "", date: trip.depart, from: trip.origin, to: trip.dest, dep: "", arr: "" }
        : legs.length === 1 && trip.ret
          ? { _uid: nextUid("lg"), flight: "", date: trip.ret, from: trip.dest, to: trip.origin, dep: "", arr: "" }
          : { _uid: nextUid("lg"), flight: "", date: prev?.date || trip.depart, from: prev?.to || "", to: "", dep: "", arr: "" };
    setBookModal({ ...bookModal, legs: [...legs, nextLeg] });
  };

  const updateBookLeg = (idx: number, patch: Partial<TravelLeg>) => {
    if (!bookModal) return;
    setBookModal({
      ...bookModal,
      legs: bookModal.legs.map((lg, i) => (i === idx ? { ...lg, ...patch } : lg)),
    });
  };

  const removeBookLeg = (idx: number) => {
    if (!bookModal) return;
    setBookModal({ ...bookModal, legs: bookModal.legs.filter((_, i) => i !== idx) });
  };

  const saveBookModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookModal || bookBusy) return;
    for (let i = 0; i < bookModal.legs.length; i++) {
      const lg = bookModal.legs[i];
      const f = lg.flight.trim().toUpperCase().replace(/\s+/g, "");
      if (!FLIGHT_RE.test(f)) {
        setBookErr(`Leg ${i + 1}: enter a flight number like EK787 or FZ1234.`);
        return;
      }
      if (!lg.date) {
        setBookErr(`Leg ${i + 1}: choose a flight date.`);
        return;
      }
      if (lg.from && !IATA_RE.test(lg.from.trim().toUpperCase())) {
        setBookErr(`Leg ${i + 1}: origin code must be 3 letters.`);
        return;
      }
      if (lg.to && !IATA_RE.test(lg.to.trim().toUpperCase())) {
        setBookErr(`Leg ${i + 1}: destination code must be 3 letters.`);
        return;
      }
    }
    const costRaw = bookModal.cost.trim();
    const costNum = costRaw === "" ? null : Number(costRaw);
    if (costNum !== null && (!Number.isFinite(costNum) || costNum < 0 || costNum > 10_000_000)) {
      setBookErr("Enter a valid ticket cost.");
      return;
    }

    setBookBusy(true);
    setBookErr("");
    try {
      await api.put(`/api/travel/trips/${bookModal.trip.id}`, {
        legs: bookModal.legs.map(lg => ({
          flight: lg.flight.trim().toUpperCase().replace(/\s+/g, ""),
          date: lg.date,
          from: lg.from.trim().toUpperCase(),
          to: lg.to.trim().toUpperCase(),
          dep: lg.dep.trim(),
          arr: lg.arr.trim(),
        })),
        pnr: bookModal.pnr.trim().toUpperCase(),
        cost: costNum,
        currency: bookModal.currency.trim().toUpperCase(),
        booked_via: bookModal.booked_via.trim(),
        notes: bookModal.notes.trim(),
      });
      toast("Booking saved");
      setBookModal(null);
      refreshAll();
    } catch (ex) {
      setBookErr((ex as Error).message || "Could not save booking.");
    } finally {
      setBookBusy(false);
    }
  };

  // ── Request a trip submit
  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reqBusy) return;
    const o = normIata(reqOrigin);
    const d = normIata(reqDest);
    if (!IATA_RE.test(o) || !IATA_RE.test(d)) {
      setReqErr("Origin and destination must be 3-letter airport codes, e.g. DXB and LHR.");
      return;
    }
    if (o === d) {
      setReqErr("Origin and destination must be different.");
      return;
    }
    if (!reqDepart) {
      setReqErr("Choose a departure date.");
      return;
    }
    if (reqRet && reqRet < reqDepart) {
      setReqErr("Return date cannot be before departure date.");
      return;
    }
    const trav = Number(reqTravellers);
    if (!Number.isFinite(trav) || trav < 1 || trav > 20) {
      setReqErr("Travellers must be between 1 and 20.");
      return;
    }

    setReqBusy(true);
    setReqErr("");
    try {
      const created = await api.post<TravelTrip>("/api/travel/trips", {
        username: isDesk ? reqUsername.trim() : "",
        origin: o,
        dest: d,
        depart: reqDepart,
        ret: reqRet || null,
        travellers: Math.round(trav),
        cabin: reqCabin,
        purpose: reqPurpose.trim(),
        notes: reqNotes.trim(),
      });
      toast(`Trip ${created.ref} requested`);
      setReqPurpose("");
      setReqNotes("");
      setReqRet("");
      setReqUsername("");
      refreshAll();
      switchTab(isDesk && created.username !== me.user.username.toLowerCase() ? "desk" : "mine");
    } catch (ex) {
      setReqErr((ex as Error).message || "Could not submit trip request.");
    } finally {
      setReqBusy(false);
    }
  };

  // ── Search flights submit
  const runSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (srBusy) return;
    const o = normIata(srOrigin);
    const d = normIata(srDest);
    if (!IATA_RE.test(o) || !IATA_RE.test(d)) {
      setSrErr("Enter 3-letter origin and destination codes, e.g. DXB and LHR.");
      return;
    }
    if (!srDepart) {
      setSrErr("Choose a departure date.");
      return;
    }
    if (srRet && srRet < srDepart) {
      setSrErr("Return date cannot be before departure date.");
      return;
    }
    const adults = Math.max(1, Math.min(9, Math.round(Number(srAdults) || 1)));

    setSrBusy(true);
    setSrErr("");
    try {
      const qs = new URLSearchParams({
        origin: o,
        dest: d,
        depart: srDepart,
        adults: String(adults),
      });
      if (srRet) qs.set("ret", srRet);
      const res = await api.get<SearchResp>(`/api/travel/search?${qs.toString()}`);
      setSrRes(res);
    } catch (ex) {
      setSrErr((ex as Error).message || "Could not build flight search links.");
    } finally {
      setSrBusy(false);
    }
  };

  const prefillRequestFromSearch = () => {
    setReqOrigin(normIata(srOrigin));
    setReqDest(normIata(srDest));
    if (srDepart) setReqDepart(srDepart);
    setReqRet(srRet);
    const adults = Math.max(1, Math.min(20, Math.round(Number(srAdults) || 1)));
    setReqTravellers(String(adults));
    setReqErr("");
    switchTab("request");
  };

  // ── Edit Travel Agents (desk only)
  const openAgentsModal = () => {
    setAgentsErr("");
    const current = srRes?.agents ?? meta?.agents ?? [];
    setAgentsModal(current.map(a => ({ ...a, _uid: nextUid("ag") })));
  };

  const saveAgentsModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentsModal || agentsBusy) return;
    if (agentsModal.length > 30) {
      setAgentsErr("Up to 30 travel agents are allowed.");
      return;
    }
    const cleaned: TravelAgent[] = [];
    for (let i = 0; i < agentsModal.length; i++) {
      const a = agentsModal[i];
      const name = a.name.trim();
      const url = a.url.trim();
      const phone = a.phone.trim();
      const email = a.email.trim();
      if (!name) {
        setAgentsErr(`Agent ${i + 1}: enter a name.`);
        return;
      }
      if (url && (!/^https:\/\/\S+$/i.test(url) || /\s/.test(url))) {
        setAgentsErr(`Agent ${i + 1}: website URL must start with https:// and contain no spaces.`);
        return;
      }
      cleaned.push({ name, url, phone, email });
    }

    setAgentsBusy(true);
    setAgentsErr("");
    try {
      const res = await api.put<{ agents: TravelAgent[] }>("/api/travel/agents", cleaned);
      const nextAgents = Array.isArray(res?.agents) ? res.agents : cleaned;
      setMeta(prev => (prev ? { ...prev, agents: nextAgents } : prev));
      setSrRes(prev => (prev ? { ...prev, agents: nextAgents } : prev));
      setAgentsModal(null);
      toast("Travel agents saved");
    } catch (ex) {
      setAgentsErr((ex as Error).message || "Could not save travel agents.");
    } finally {
      setAgentsBusy(false);
    }
  };

  // Derived lists
  const filteredDeskTrips = useMemo(() => {
    const q = deskQuery.trim().toLowerCase();
    return deskTrips.filter(t => {
      if (deskStatusFilter !== "all" && t.status !== deskStatusFilter) return false;
      if (!q) return true;
      return (
        (t.ref || "").toLowerCase().includes(q) ||
        (t.name || "").toLowerCase().includes(q) ||
        (t.username || "").toLowerCase().includes(q) ||
        (t.origin || "").toLowerCase().includes(q) ||
        (t.dest || "").toLowerCase().includes(q) ||
        (t.pnr || "").toLowerCase().includes(q) ||
        (t.purpose || "").toLowerCase().includes(q)
      );
    });
  }, [deskTrips, deskStatusFilter, deskQuery]);

  const activeMyCount = useMemo(
    () => myTrips.filter(t => t.status === "requested" || t.status === "approved" || t.status === "booked").length,
    [myTrips],
  );
  const requestedCount = deskCounts.requested ?? 0;
  const agents = srRes?.agents ?? meta?.agents ?? [];
  const compareLinks = useMemo(() => (srRes?.links || []).filter(l => l.kind === "compare"), [srRes]);
  const airlineLinks = useMemo(() => (srRes?.links || []).filter(l => l.kind === "airline"), [srRes]);

  if (metaLoading && !meta) {
    return (
      <div className="page fl-page tr-page">
        <PageHeader title="Travel & flights" icon="plane" color={["#0a84ff", "#64d2ff"]} />
        <Skeleton cards={4} />
      </div>
    );
  }

  if (metaErr && !meta) {
    return (
      <div className="page fl-page tr-page">
        <PageHeader title="Travel & flights" icon="plane" color={["#0a84ff", "#64d2ff"]} />
        <div className="glass empty err">
          <p>{metaErr}</p>
          <button type="button" className="btn sm" onClick={() => { setMetaLoading(true); void loadMeta(); }}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page fl-page tr-page">
      <datalist id="travel-airports">
        {(meta?.airports || []).map(a => (
          <option key={a.code} value={a.code}>
            {a.code} — {a.city}
          </option>
        ))}
      </datalist>

      <datalist id="travel-currencies">
        {CURRENCIES.map(c => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <PageHeader
        title="Travel & flights"
        sub={isDesk ? "Trip requests, bookings, flight search and live flight tracking" : "My trips, flight requests, flight search and live flight tracking"}
        icon="plane"
        color={["#0a84ff", "#64d2ff"]}
        actions={
          <div className="row-flex">
            {tab !== "request" && (
              <button type="button" className="btn primary fl-btn-md" onClick={() => switchTab("request")}>
                <Icon name="plus" size={15} />
                <span>Request trip</span>
              </button>
            )}
            <button type="button" className="btn fl-btn-md" onClick={refreshAll}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      <div className="fl-tabs" role="tablist" aria-label="Travel sections">
        <button type="button" role="tab" aria-selected={tab === "mine"} className={`fl-tab${tab === "mine" ? " on" : ""}`} onClick={() => switchTab("mine")}>
          <Icon name="plane" size={16} />
          <span>My trips</span>
          {activeMyCount > 0 && <span className="fl-badge muted">{activeMyCount}</span>}
        </button>

        {isManagerOrDesk && (
          <button type="button" role="tab" aria-selected={tab === "upcoming"} className={`fl-tab${tab === "upcoming" ? " on" : ""}`} onClick={() => switchTab("upcoming")}>
            <Icon name="calendar-clock" size={16} />
            <span>Upcoming</span>
          </button>
        )}

        {isDesk && (
          <button type="button" role="tab" aria-selected={tab === "desk"} className={`fl-tab${tab === "desk" ? " on" : ""}`} onClick={() => switchTab("desk")}>
            <Icon name="clipboard-list" size={16} />
            <span>Desk</span>
            {requestedCount > 0 && <span className="fl-badge warn">{requestedCount}</span>}
          </button>
        )}

        <button type="button" role="tab" aria-selected={tab === "request"} className={`fl-tab${tab === "request" ? " on" : ""}`} onClick={() => switchTab("request")}>
          <Icon name="plus" size={16} />
          <span>Request a trip</span>
        </button>

        <button type="button" role="tab" aria-selected={tab === "search"} className={`fl-tab${tab === "search" ? " on" : ""}`} onClick={() => switchTab("search")}>
          <Icon name="search" size={16} />
          <span>Search flights</span>
        </button>

        <button type="button" role="tab" aria-selected={tab === "map"} className={`fl-tab${tab === "map" ? " on" : ""}`} onClick={() => switchTab("map")}>
          <Icon name="globe" size={16} />
          <span>Live map</span>
        </button>
      </div>

      {/* ── Tab: My trips ── */}
      {tab === "mine" && (
        <div className="fl-page">
          {myLoading && myTrips.length === 0 ? (
            <Skeleton cards={3} />
          ) : myTrips.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="plane"
                title="No trips yet"
                hint="Request a trip when you need flights, or check flight options first."
                action={
                  <button type="button" className="btn primary fl-btn-md" onClick={() => switchTab("request")}>
                    <Icon name="plus" size={15} />
                    <span>Request a trip</span>
                  </button>
                }
              />
            </div>
          ) : (
            <div className="fl-trips">
              {myTrips.map(t => (
                <TripCard
                  key={t.id}
                  trip={t}
                  desk={isDesk}
                  airportMap={airportMap}
                  rates={rates}
                  busyId={actionBusyId}
                  onCancel={handleCancel}
                  onApprove={handleApprove}
                  onReject={tr => { setRejectTrip(tr); setRejectNote(""); }}
                  onComplete={handleComplete}
                  onBook={openBookModal}
                  onLiveFlight={handleLiveFlight}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Upcoming (desk / managers) ── */}
      {tab === "upcoming" && isManagerOrDesk && (
        <div className="fl-page">
          {upcomingLoading && upcomingTrips.length === 0 ? (
            <Skeleton cards={3} />
          ) : upcomingTrips.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="plane"
                title="No upcoming approved or booked trips"
                hint="Approved and booked flights departing soon will appear here."
              />
            </div>
          ) : (
            <div className="fl-trips">
              {upcomingTrips.map(t => (
                <TripCard
                  key={t.id}
                  trip={t}
                  desk={isDesk}
                  airportMap={airportMap}
                  rates={rates}
                  busyId={actionBusyId}
                  onCancel={handleCancel}
                  onApprove={handleApprove}
                  onReject={tr => { setRejectTrip(tr); setRejectNote(""); }}
                  onComplete={handleComplete}
                  onBook={openBookModal}
                  onLiveFlight={handleLiveFlight}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Desk (meta.desk only) ── */}
      {tab === "desk" && isDesk && (
        <div className="fl-page">
          <KpiStrip
            items={[
              { label: "Total trips", value: deskTrips.length, sub: "all records" },
              { label: "Requested", value: deskCounts.requested ?? 0, sub: "awaiting action", tone: (deskCounts.requested ?? 0) > 0 ? "warn" : "" },
              { label: "Approved", value: deskCounts.approved ?? 0, sub: "ready to book" },
              { label: "Booked", value: deskCounts.booked ?? 0, sub: "ticketed", tone: "ok" },
            ]}
          />

          <div className="row-flex" style={{ justifyContent: "space-between", gap: 10 }}>
            <div className="fl-chips">
              <button
                type="button"
                className={`fl-chip${deskStatusFilter === "all" ? " on" : ""}`}
                onClick={() => setDeskStatusFilter("all")}
              >
                <span>All</span>
                <span className="fl-badge muted">{deskTrips.length}</span>
              </button>
              {(meta?.statuses || ["requested", "approved", "booked", "completed", "cancelled", "rejected"]).map(st => (
                <button
                  key={st}
                  type="button"
                  className={`fl-chip${deskStatusFilter === st ? " on" : ""}`}
                  onClick={() => setDeskStatusFilter(st)}
                >
                  <span>{STATUS_META[st]?.label || st}</span>
                  <span className={`fl-badge ${st === "requested" && (deskCounts[st] ?? 0) > 0 ? "warn" : "muted"}`}>
                    {deskCounts[st] ?? 0}
                  </span>
                </button>
              ))}
            </div>

            <input
              type="search"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder="Filter ref, name, airport, PNR…"
              aria-label="Filter desk trips"
              value={deskQuery}
              onChange={e => setDeskQuery(e.target.value)}
            />
          </div>

          {deskLoading && deskTrips.length === 0 ? (
            <Skeleton cards={4} />
          ) : filteredDeskTrips.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="plane"
                title="No trips match this filter"
                hint="Try clearing the status filter or search query."
              />
            </div>
          ) : (
            <div className="fl-trips">
              {filteredDeskTrips.map(t => (
                <TripCard
                  key={t.id}
                  trip={t}
                  desk={isDesk}
                  airportMap={airportMap}
                  rates={rates}
                  busyId={actionBusyId}
                  onCancel={handleCancel}
                  onApprove={handleApprove}
                  onReject={tr => { setRejectTrip(tr); setRejectNote(""); }}
                  onComplete={handleComplete}
                  onBook={openBookModal}
                  onLiveFlight={handleLiveFlight}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Request a trip ── */}
      {tab === "request" && (
        <section className="panel glass" style={{ maxWidth: 760 }}>
          <header>
            <h2>Request a trip</h2>
            <small>Submit flight requirements for approval and booking</small>
          </header>

          <form onSubmit={submitRequest} className="fl-form">
            {reqErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{reqErr}</span>
              </div>
            )}

            <div className="tr-route-inputs">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-orig">From (airport) *</label>
                <input
                  id="tr-req-orig"
                  list="travel-airports"
                  className="input tr-iata-input"
                  maxLength={3}
                  placeholder="DXB"
                  required
                  value={reqOrigin}
                  onChange={e => setReqOrigin(normIata(e.target.value))}
                />
                <span className="tr-city-hint">{airportMap.get(normIata(reqOrigin)) || "3-letter IATA code"}</span>
              </div>

              <button
                type="button"
                className="btn tr-swap-btn"
                style={{ marginBottom: 21 }}
                title="Swap origin and destination"
                aria-label="Swap origin and destination"
                onClick={() => {
                  const o = reqOrigin;
                  setReqOrigin(reqDest);
                  setReqDest(o);
                }}
              >
                <Icon name="swap" size={16} />
              </button>

              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-dest">To (airport) *</label>
                <input
                  id="tr-req-dest"
                  list="travel-airports"
                  className="input tr-iata-input"
                  maxLength={3}
                  placeholder="LHR"
                  required
                  value={reqDest}
                  onChange={e => setReqDest(normIata(e.target.value))}
                />
                <span className="tr-city-hint">{airportMap.get(normIata(reqDest)) || "3-letter IATA code"}</span>
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-dep">Departure date *</label>
                <input
                  id="tr-req-dep"
                  type="date"
                  className="input"
                  min={localDateOffsetIso(-1)}
                  required
                  value={reqDepart}
                  onChange={e => setReqDepart(e.target.value)}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-ret">Return date (optional)</label>
                <input
                  id="tr-req-ret"
                  type="date"
                  className="input"
                  min={reqDepart || localDateIso()}
                  value={reqRet}
                  onChange={e => setReqRet(e.target.value)}
                />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-pax">Travellers</label>
                <input
                  id="tr-req-pax"
                  type="number"
                  inputMode="numeric"
                  className="input"
                  min={1}
                  max={20}
                  required
                  value={reqTravellers}
                  onChange={e => setReqTravellers(e.target.value)}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-cab">Cabin class</label>
                <select
                  id="tr-req-cab"
                  className="input"
                  value={reqCabin}
                  onChange={e => setReqCabin(e.target.value as CabinClass)}
                >
                  <option value="economy">Economy</option>
                  <option value="premium">Premium economy</option>
                  <option value="business">Business</option>
                  <option value="first">First</option>
                </select>
              </div>
            </div>

            {isDesk && (
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-req-user">Employee username (desk only — leave blank for yourself)</label>
                <input
                  id="tr-req-user"
                  className="input"
                  maxLength={128}
                  placeholder="e.g. jsmith"
                  value={reqUsername}
                  onChange={e => setReqUsername(e.target.value)}
                />
              </div>
            )}

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="tr-req-purp">Purpose</label>
              <input
                id="tr-req-purp"
                className="input"
                maxLength={300}
                placeholder="Site visit, client meeting, training…"
                value={reqPurpose}
                onChange={e => setReqPurpose(e.target.value)}
              />
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="tr-req-notes">Notes</label>
              <textarea
                id="tr-req-notes"
                className="input"
                rows={3}
                maxLength={2000}
                placeholder="Preferred departure times, baggage, hotel or visa notes…"
                value={reqNotes}
                onChange={e => setReqNotes(e.target.value)}
              />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="submit" className="btn primary fl-btn-lg" disabled={reqBusy}>
                <Icon name="send" size={16} />
                <span>{reqBusy ? "Submitting…" : "Submit trip request"}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* ── Tab: Search flights ── */}
      {tab === "search" && (
        <div className="fl-page">
          <section className="panel glass">
            <header>
              <h2>Search flights</h2>
              <small>Compare fares on public sites or go straight to an airline</small>
            </header>

            <form onSubmit={runSearch} className="fl-form">
              {srErr && (
                <div className="fl-alert" role="alert">
                  <Icon name="danger" size={18} />
                  <span>{srErr}</span>
                </div>
              )}

              <div className="tr-route-inputs">
                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="tr-sr-orig">From</label>
                  <input
                    id="tr-sr-orig"
                    list="travel-airports"
                    className="input tr-iata-input"
                    maxLength={3}
                    placeholder="DXB"
                    required
                    value={srOrigin}
                    onChange={e => setSrOrigin(normIata(e.target.value))}
                  />
                  <span className="tr-city-hint">{airportMap.get(normIata(srOrigin)) || "3-letter code"}</span>
                </div>

                <button
                  type="button"
                  className="btn tr-swap-btn"
                  style={{ marginBottom: 21 }}
                  title="Swap origin and destination"
                  aria-label="Swap origin and destination"
                  onClick={() => {
                    const o = srOrigin;
                    setSrOrigin(srDest);
                    setSrDest(o);
                  }}
                >
                  <Icon name="swap" size={16} />
                </button>

                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="tr-sr-dest">To</label>
                  <input
                    id="tr-sr-dest"
                    list="travel-airports"
                    className="input tr-iata-input"
                    maxLength={3}
                    placeholder="LHR"
                    required
                    value={srDest}
                    onChange={e => setSrDest(normIata(e.target.value))}
                  />
                  <span className="tr-city-hint">{airportMap.get(normIata(srDest)) || "3-letter code"}</span>
                </div>
              </div>

              <div className="fl-form-2">
                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="tr-sr-dep">Depart</label>
                  <input
                    id="tr-sr-dep"
                    type="date"
                    className="input"
                    required
                    value={srDepart}
                    onChange={e => setSrDepart(e.target.value)}
                  />
                </div>
                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="tr-sr-ret">Return (optional)</label>
                  <input
                    id="tr-sr-ret"
                    type="date"
                    className="input"
                    min={srDepart || undefined}
                    value={srRet}
                    onChange={e => setSrRet(e.target.value)}
                  />
                </div>
                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="tr-sr-ad">Adults</label>
                  <input
                    id="tr-sr-ad"
                    type="number"
                    inputMode="numeric"
                    className="input"
                    min={1}
                    max={9}
                    required
                    value={srAdults}
                    onChange={e => setSrAdults(e.target.value)}
                  />
                </div>
              </div>

              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <button type="button" className="btn fl-btn-md" onClick={prefillRequestFromSearch}>
                  <Icon name="plus" size={15} />
                  <span>Request this trip</span>
                </button>
                <button type="submit" className="btn primary fl-btn-lg" disabled={srBusy}>
                  <Icon name="search" size={16} />
                  <span>{srBusy ? "Searching…" : "Search flights"}</span>
                </button>
              </div>
            </form>
          </section>

          {srRes && (
            <>
              <section className="panel glass" style={{ display: "grid", gap: 12 }}>
                <header>
                  <h2>Compare sites</h2>
                  <small>
                    {normIata(srOrigin)} → {normIata(srDest)} · {fmtDate(srDepart)}
                    {srRet ? ` – ${fmtDate(srRet)}` : ""}
                  </small>
                </header>
                <div className="tr-compare-grid">
                  {compareLinks.map(lk => {
                    const href = safeHref(lk.url);
                    if (!href) return null;
                    return (
                      <a key={lk.name} href={href} target="_blank" rel="noopener noreferrer" className="tr-compare-card">
                        <div>
                          <b>{lk.name}</b>
                          <small>
                            {normIata(srOrigin)} → {normIata(srDest)} · {srAdults} {Number(srAdults) === 1 ? "adult" : "adults"}
                          </small>
                        </div>
                        <Icon name="external" size={16} />
                      </a>
                    );
                  })}
                </div>
              </section>

              <section className="panel glass" style={{ display: "grid", gap: 12 }}>
                <header>
                  <h2>Airlines</h2>
                  <small>{airlineLinks.length} carriers</small>
                </header>
                <div className="tr-airline-grid">
                  {airlineLinks.map(lk => {
                    const href = safeHref(lk.url);
                    if (!href) return null;
                    return (
                      <a key={lk.code || lk.name} href={href} target="_blank" rel="noopener noreferrer" className="tr-airline-card">
                        {lk.code && <span className="tr-iata">{lk.code}</span>}
                        <span style={{ flex: 1, fontWeight: 600, fontSize: 13.5 }}>{lk.name}</span>
                        <Icon name="external" size={14} />
                      </a>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          <section className="panel glass" style={{ display: "grid", gap: 12 }}>
            <header>
              <h2>Travel agents</h2>
              <small>{agents.length} listed</small>
              <span style={{ flex: 1 }} />
              {isDesk && (
                <button type="button" className="btn sm" onClick={openAgentsModal}>
                  <Icon name="pencil" size={14} />
                  <span>Edit agents</span>
                </button>
              )}
            </header>

            {agents.length === 0 ? (
              <EmptyState
                icon="plane"
                title="No travel agents configured"
                hint={isDesk ? "Add approved travel agents for staff to contact." : "The travel desk has not added any external agents yet."}
              />
            ) : (
              <div className="tr-agents-grid">
                {agents.map((ag, i) => {
                  const urlHref = safeHttpsHref(ag.url);
                  const telHref = safeTelHref(ag.phone);
                  const mailHref = safeMailHref(ag.email);
                  return (
                    <div key={`${ag.name}-${i}`} className="tr-agent-card">
                      <b style={{ fontSize: 15 }}>{ag.name}</b>
                      <div className="tr-agent-links">
                        {urlHref && (
                          <a href={urlHref} target="_blank" rel="noopener noreferrer">
                            <Icon name="globe" size={14} />
                            <span>{ag.url.replace(/^https:\/\//i, "")}</span>
                            <Icon name="external" size={12} />
                          </a>
                        )}
                        {telHref && (
                          <a href={telHref}>
                            <Icon name="phone" size={14} />
                            <span>{ag.phone}</span>
                          </a>
                        )}
                        {mailHref && (
                          <a href={mailHref}>
                            <Icon name="mail" size={14} />
                            <span>{ag.email}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── Tab: Live map ── */}
      {tab === "map" && (
        <LiveMapPanel
          home={meta?.home || { lat: 25.25, lon: 55.36 }}
          initialFlight={trackFlightFromCard}
          onClearInitialFlight={() => setTrackFlightFromCard("")}
        />
      )}

      {/* ── Modal: Reject Trip (with note) ── */}
      {rejectTrip && (
        <Modal
          title={`Reject ${rejectTrip.ref || `#${rejectTrip.id}`}`}
          width={480}
          onClose={() => !rejectBusy && setRejectTrip(null)}
        >
          <form onSubmit={submitReject} className="fl-form">
            <p style={{ margin: 0 }}>
              Reject trip <b>{rejectTrip.origin} → {rejectTrip.dest}</b> for <b>{rejectTrip.name || rejectTrip.username}</b>?
            </p>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="tr-rej-note">Reason / note</label>
              <textarea
                id="tr-rej-note"
                className="input"
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Explain why the request is rejected…"
                value={rejectNote}
                onChange={e => setRejectNote(e.target.value)}
              />
            </div>
            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setRejectTrip(null)} disabled={rejectBusy}>
                Cancel
              </button>
              <button type="submit" className="btn danger fl-btn-md" disabled={rejectBusy}>
                {rejectBusy ? "Rejecting…" : "Reject trip"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Modal: Book / Edit Booking (PUT /api/travel/trips/{id}) ── */}
      {bookModal && (
        <Modal
          title={`Book · ${bookModal.trip.ref || `#${bookModal.trip.id}`} (${bookModal.trip.origin} → ${bookModal.trip.dest})`}
          width={760}
          onClose={() => !bookBusy && setBookModal(null)}
        >
          <form onSubmit={saveBookModal} className="fl-form">
            {bookErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{bookErr}</span>
              </div>
            )}

            <div className="faint" style={{ fontSize: 13 }}>
              Traveller: <b>{bookModal.trip.name || bookModal.trip.username}</b> · {fmtDate(bookModal.trip.depart)}
              {bookModal.trip.ret ? ` → ${fmtDate(bookModal.trip.ret)}` : ""}
            </div>

            <div className="fl-field">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <span className="fl-field-lbl">Flight legs</span>
                <button type="button" className="btn sm" onClick={addBookLeg}>
                  <Icon name="plus" size={14} />
                  <span>Add leg</span>
                </button>
              </div>

              {bookModal.legs.length === 0 ? (
                <div className="faint" style={{ fontSize: 13 }}>No flight legs added yet. Click &ldquo;Add leg&rdquo; to enter flight details.</div>
              ) : (
                <div className="tr-leg-edit-list">
                  {bookModal.legs.map((lg, idx) => (
                    <div key={lg._uid} className="tr-leg-edit">
                      <div className="tr-leg-edit-grid">
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-fl-${idx}`}>Flight *</label>
                          <input
                            id={`tr-lg-fl-${idx}`}
                            className="input tr-iata-input"
                            maxLength={10}
                            placeholder="EK787"
                            value={lg.flight}
                            onChange={e => updateBookLeg(idx, { flight: normFlight(e.target.value) })}
                          />
                        </div>
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-dt-${idx}`}>Date *</label>
                          <input
                            id={`tr-lg-dt-${idx}`}
                            type="date"
                            className="input"
                            value={lg.date}
                            onChange={e => updateBookLeg(idx, { date: e.target.value })}
                          />
                        </div>
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-fr-${idx}`}>From</label>
                          <input
                            id={`tr-lg-fr-${idx}`}
                            list="travel-airports"
                            className="input tr-iata-input"
                            maxLength={3}
                            placeholder="DXB"
                            value={lg.from}
                            onChange={e => updateBookLeg(idx, { from: normIata(e.target.value) })}
                          />
                        </div>
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-to-${idx}`}>To</label>
                          <input
                            id={`tr-lg-to-${idx}`}
                            list="travel-airports"
                            className="input tr-iata-input"
                            maxLength={3}
                            placeholder="LHR"
                            value={lg.to}
                            onChange={e => updateBookLeg(idx, { to: normIata(e.target.value) })}
                          />
                        </div>
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-dep-${idx}`}>Dep</label>
                          <input
                            id={`tr-lg-dep-${idx}`}
                            type="time"
                            className="input"
                            value={lg.dep}
                            onChange={e => updateBookLeg(idx, { dep: e.target.value })}
                          />
                        </div>
                        <div className="fl-field">
                          <label className="fl-field-lbl" htmlFor={`tr-lg-arr-${idx}`}>Arr</label>
                          <input
                            id={`tr-lg-arr-${idx}`}
                            type="time"
                            className="input"
                            value={lg.arr}
                            onChange={e => updateBookLeg(idx, { arr: e.target.value })}
                          />
                        </div>
                        <button
                          type="button"
                          className="ib sm"
                          title={`Remove leg ${idx + 1}`}
                          aria-label={`Remove leg ${idx + 1}`}
                          onClick={() => removeBookLeg(idx)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-bk-pnr">PNR / Booking reference</label>
                <input
                  id="tr-bk-pnr"
                  className="input tr-iata-input"
                  maxLength={16}
                  placeholder="ABC123"
                  value={bookModal.pnr}
                  onChange={e => setBookModal({ ...bookModal, pnr: e.target.value.toUpperCase() })}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-bk-via">Booked via</label>
                <input
                  id="tr-bk-via"
                  className="input"
                  maxLength={128}
                  placeholder="Airline website or travel agent"
                  value={bookModal.booked_via}
                  onChange={e => setBookModal({ ...bookModal, booked_via: e.target.value })}
                />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-bk-cost">Total cost</label>
                <input
                  id="tr-bk-cost"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  className="input"
                  placeholder="0.00"
                  value={bookModal.cost}
                  onChange={e => setBookModal({ ...bookModal, cost: e.target.value })}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="tr-bk-cur">Currency</label>
                <select
                  id="tr-bk-cur"
                  className="input tr-iata-input"
                  value={bookModal.currency}
                  onChange={e => setBookModal({ ...bookModal, currency: e.target.value })}
                >
                  {CURRENCIES.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  {bookModal.currency && !CURRENCIES.includes(bookModal.currency) && (
                    <option value={bookModal.currency}>{bookModal.currency}</option>
                  )}
                </select>
              </div>
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="tr-bk-notes">Notes</label>
              <textarea
                id="tr-bk-notes"
                className="input"
                rows={2}
                maxLength={2000}
                value={bookModal.notes}
                onChange={e => setBookModal({ ...bookModal, notes: e.target.value })}
              />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setBookModal(null)} disabled={bookBusy}>
                Cancel
              </button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={bookBusy}>
                <Icon name="check" size={16} />
                <span>{bookBusy ? "Saving…" : "Save booking"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Modal: Edit Travel Agents (desk only) ── */}
      {agentsModal && (
        <Modal
          title="Travel agents"
          width={720}
          onClose={() => !agentsBusy && setAgentsModal(null)}
        >
          <form onSubmit={saveAgentsModal} className="fl-form">
            {agentsErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{agentsErr}</span>
              </div>
            )}

            <div style={{ display: "grid", gap: 10 }}>
              {agentsModal.map((ag, idx) => (
                <div key={ag._uid} className="tr-leg-edit">
                  <div className="fl-form-2">
                    <div className="fl-field">
                      <label className="fl-field-lbl" htmlFor={`tr-ag-n-${idx}`}>Name *</label>
                      <input
                        id={`tr-ag-n-${idx}`}
                        className="input"
                        maxLength={80}
                        placeholder="Agency name"
                        value={ag.name}
                        onChange={e =>
                          setAgentsModal(prev =>
                            prev ? prev.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x)) : prev,
                          )
                        }
                      />
                    </div>
                    <div className="fl-field">
                      <label className="fl-field-lbl" htmlFor={`tr-ag-u-${idx}`}>Website (https://)</label>
                      <input
                        id={`tr-ag-u-${idx}`}
                        className="input"
                        maxLength={300}
                        placeholder="https://example.com"
                        value={ag.url}
                        onChange={e =>
                          setAgentsModal(prev =>
                            prev ? prev.map((x, j) => (j === idx ? { ...x, url: e.target.value } : x)) : prev,
                          )
                        }
                      />
                    </div>
                  </div>
                  <div className="fl-form-2">
                    <div className="fl-field">
                      <label className="fl-field-lbl" htmlFor={`tr-ag-p-${idx}`}>Phone</label>
                      <input
                        id={`tr-ag-p-${idx}`}
                        className="input"
                        maxLength={40}
                        placeholder="+971 4 000 0000"
                        value={ag.phone}
                        onChange={e =>
                          setAgentsModal(prev =>
                            prev ? prev.map((x, j) => (j === idx ? { ...x, phone: e.target.value } : x)) : prev,
                          )
                        }
                      />
                    </div>
                    <div className="fl-field">
                      <label className="fl-field-lbl" htmlFor={`tr-ag-e-${idx}`}>Email</label>
                      <div className="row-flex" style={{ gap: 6 }}>
                        <input
                          id={`tr-ag-e-${idx}`}
                          className="input"
                          maxLength={120}
                          placeholder="desk@example.com"
                          value={ag.email}
                          onChange={e =>
                            setAgentsModal(prev =>
                              prev ? prev.map((x, j) => (j === idx ? { ...x, email: e.target.value } : x)) : prev,
                            )
                          }
                        />
                        <button
                          type="button"
                          className="ib sm"
                          title={`Remove ${ag.name || "agent"}`}
                          aria-label={`Remove ${ag.name || "agent"}`}
                          onClick={() => setAgentsModal(prev => (prev ? prev.filter((_, j) => j !== idx) : prev))}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="row-flex" style={{ justifyContent: "space-between" }}>
              <button
                type="button"
                className="btn sm"
                disabled={agentsModal.length >= 30}
                onClick={() => setAgentsModal(prev => [...(prev || []), { _uid: nextUid("ag"), name: "", url: "", phone: "", email: "" }])}
              >
                <Icon name="plus" size={14} />
                <span>Add agent</span>
              </button>
              <div className="row-flex">
                <button type="button" className="btn fl-btn-md" onClick={() => setAgentsModal(null)} disabled={agentsBusy}>
                  Cancel
                </button>
                <button type="submit" className="btn primary fl-btn-md" disabled={agentsBusy}>
                  {agentsBusy ? "Saving…" : "Save agents"}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
