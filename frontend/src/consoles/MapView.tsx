// Map view for consoles (Android MDM locations, GPS trackers): Leaflet on the dashboard's own cached tile proxy (/tiles/…).
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { Badge } from "../components/ui";
import { escHtml } from "../core/sanitize";
import { downloadLocations } from "../lib/locationXlsx";
import { useApp } from "../store";
import type { Item, View } from "./types";

const LAYERS: Record<string, [string, string?]> = {
  Dark: ["/tiles/dark/{z}/{x}/{y}", "/tiles/darklabels/{z}/{x}/{y}"],
  Streets: ["/tiles/streets/{z}/{x}/{y}"],
  Satellite: ["/tiles/sat/{z}/{x}/{y}", "/tiles/satlabels/{z}/{x}/{y}"],
};
const TONE: Record<string, string> = { ok: "#30d158", warn: "#ff9f0a", crit: "#ff453a", info: "#64d2ff", "": "#8e8e93" };

type Track = { points: [number, number, number][]; stops: { lat: number; lon: number; start: number; end?: number; duration_s: number; address?: string }[]; trips?: { start: number; end: number; distance_m: number; max_kmh: number; avg_kmh: number }[]; stats: Item };
const RANGES: [string, number][] = [["1 h", 1], ["6 h", 6], ["24 h", 24], ["3 d", 72], ["7 d", 168], ["31 d", 744]];

export default function MapView({ items, view, onOpen, track }: { items: Item[]; view: View; onOpen: (it: Item) => void; track?: (it: Item, hours: number) => Promise<Track> }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const base = useRef<L.LayerGroup>();
  const marks = useRef<L.LayerGroup>();
  const trackLayer = useRef<L.LayerGroup>();
  const [layer, setLayer] = useState(() => {
    try {
      const saved = localStorage.getItem("nexus-map-layer");
      if (saved && LAYERS[saved]) return saved;
    } catch { /* private */ }
    return document.documentElement.dataset.appearance === "light" ? "Streets" : "Dark";
  });
  const { toast } = useApp();
  const [sel, setSel] = useState<Item | null>(null);
  const [tr, setTr] = useState<Track | null>(null);
  const [busy, setBusy] = useState(false);
  const [hours, setHours] = useState(24);
  const trackSeq = useRef(0);
  const geo = view.map!;
  const placed = useMemo(() => items.filter(it => Number.isFinite(Number(geo.lat(it))) && Number.isFinite(Number(geo.lon(it))) && Number(geo.lat(it)) !== 0), [items, geo]);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, attributionControl: false, worldCopyJump: true }).setView([25.2, 55.27], 3);
    base.current = L.layerGroup().addTo(map.current);
    marks.current = L.layerGroup().addTo(map.current);
    trackLayer.current = L.layerGroup().addTo(map.current);
    const ro = new ResizeObserver(() => map.current?.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); map.current?.remove(); map.current = undefined; };
  }, []);
  useEffect(() => {
    if (!base.current) return;
    base.current.clearLayers();
    LAYERS[layer].forEach(u => u && L.tileLayer(u, { maxZoom: 19 }).addTo(base.current!));
    try { localStorage.setItem("nexus-map-layer", layer); } catch { /* private */ }
  }, [layer]);
  useEffect(() => {
    if (!marks.current || !map.current) return;
    marks.current.clearLayers();
    const pts: L.LatLngExpression[] = [];
    for (const it of placed) {
      const st = view.status?.(it), col = TONE[st?.[1] || ""];
      const ll: L.LatLngExpression = [Number(geo.lat(it)), Number(geo.lon(it))];
      pts.push(ll);
      L.circleMarker(ll, { radius: 8, color: "#fff", weight: 2, fillColor: col, fillOpacity: .95 })
        .bindTooltip(`<b>${escHtml(view.title(it))}</b><br>${escHtml(view.subtitle?.(it) || "")}${st ? `<br>${escHtml(st[0])}` : ""}`, { direction: "top" })
        .on("click", () => setSel(it)).addTo(marks.current);
    }
    if (pts.length && !tr) map.current.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 15 });
  }, [placed, view, geo, tr]);
  const showTrack = async (it: Item, h = hours) => {
    if (!track || !trackLayer.current || !map.current) return;
    const seq = ++trackSeq.current;
    setBusy(true);
    try {
      const t = await track(it, h);
      if (seq !== trackSeq.current || !trackLayer.current || !map.current) return;
      setTr(t);
      trackLayer.current.clearLayers();
      const line = (t.points || []).map(p => [p[0], p[1]] as L.LatLngTuple);
      if (line.length) {
        L.polyline(line, { color: "#64d2ff", weight: 4, opacity: .9 }).addTo(trackLayer.current);
        L.circleMarker(line[0], { radius: 6, color: "#30d158", fillOpacity: 1 }).bindTooltip("Start").addTo(trackLayer.current);
        L.circleMarker(line[line.length - 1], { radius: 7, color: "#ff453a", fillOpacity: 1 }).bindTooltip("Latest").addTo(trackLayer.current);
        map.current.fitBounds(L.latLngBounds(line).pad(0.15));
      }
      for (const s of t.stops || []) L.circleMarker([s.lat, s.lon], { radius: 5, color: "#ffd60a", fillOpacity: .9 }).bindTooltip(`Stopped ${Math.round(s.duration_s / 60)} min${s.address ? `<br>${escHtml(s.address)}` : ""}`).addTo(trackLayer.current);
    } catch (e) { if (seq === trackSeq.current) toast((e as Error).message || "Could not load route"); }
    finally { if (seq === trackSeq.current) setBusy(false); }
  };
  return (
    <div className="mapwrap">
      <div className="map glass" ref={el} />
      <aside className="maplist glass">
        <div className="seg" style={{ margin: 8 }}>{Object.keys(LAYERS).map(l => <button key={l} className={layer === l ? "on" : ""} onClick={() => setLayer(l)}>{l}</button>)}</div>
        <div className="faint" style={{ fontSize: 12, padding: "0 10px 6px" }}>{placed.length} of {items.length} have a position{placed.length > 0 && <button className="btn xs" style={{ float: "right" }} title="Newest positions with latitude and longitude" onClick={() => downloadLocations({ live: placed.map(it => ({ name: view.title(it), number: String(it.number || view.id(it)), model: it.model, lat: Number(geo.lat(it)), lon: Number(geo.lon(it)), fix: it.fix, speed: it.speed, battery: it.battery, accuracy: it.accuracy, address: it.address, state: it.state })) }).then(() => toast("Excel file ready"), e => toast((e as Error).message))}><Icon name="download" size={12} /> Excel</button>}</div>
        {tr && <div className="maptrack"><b>Route · last {RANGES.find(r => r[1] === hours)?.[0]}</b><span>{((tr.stats?.distance_m || 0) / 1000).toFixed(1)} km · moving {Math.round((tr.stats?.moving_s || 0) / 60)} min · max {tr.stats?.max_kmh || 0} km/h · {(tr.stops || []).length} stops</span>
          <div className="seg">{RANGES.map(([l, h]) => <button key={l} className={hours === h ? "on" : ""} onClick={() => { setHours(h); if (sel) showTrack(sel, h); }}>{l}</button>)}</div>
          {(tr.trips || []).length > 0 && <details><summary>{(tr.trips || []).length} trips</summary>{(tr.trips || []).map((x, i) => <div key={i} className="faint" style={{ fontSize: 11.5 }}>{new Date(x.start).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} → {new Date(x.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {(x.distance_m / 1000).toFixed(1)} km · max {x.max_kmh} km/h</div>)}</details>}
          {(tr.stops || []).length > 0 && <details><summary>{(tr.stops || []).length} stops</summary>{(tr.stops || []).map((x, i) => <div key={i} className="faint" style={{ fontSize: 11.5, cursor: "pointer" }} onClick={() => map.current?.setView([x.lat, x.lon], 17)}>{new Date(x.start).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {Math.round(x.duration_s / 60)} min{x.address ? ` · ${x.address}` : ""}</div>)}</details>}
          <button className="btn sm" onClick={() => { setTr(null); trackLayer.current?.clearLayers(); }}>Clear route</button></div>}
        <div className="maprows">
          {items.map(it => {
            const st = view.status?.(it), has = placed.includes(it);
            return (
              <div key={view.id(it)} className={"maprow" + (sel === it ? " on" : "")} onClick={() => { setSel(it); if (has) map.current?.setView([Number(geo.lat(it)), Number(geo.lon(it))], 15); }}>
                <div className="row-flex" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}><b>{view.title(it)}</b>{st && <Badge tone={st[1]}>{st[0]}</Badge>}</div>
                <small>{view.subtitle?.(it)}</small>
                {sel === it && (
                  <div className="row-flex" style={{ marginTop: 6 }}>
                    <button className="btn sm" onClick={e => { e.stopPropagation(); onOpen(it); }}><Icon name="eye" size={13} />Details</button>
                    {track && <button className="btn sm primary" disabled={busy} onClick={e => { e.stopPropagation(); showTrack(it); }}><Icon name="activity" size={13} />{busy ? "Loading…" : `Route & history`}</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
