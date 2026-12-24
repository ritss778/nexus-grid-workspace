// History & routes: pick a device and a time range, then replay where it went — play, pause, rewind, forward,
// jump to the previous / next stop, stop. Uses the same Traccar report the console engine cleans (android "track").
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { escHtml } from "../core/sanitize";
import { Badge, Skeleton } from "../components/ui";
import { Slider } from "../motion";
import { downloadLocations, historyDevice, type HistoryDevice } from "../lib/locationXlsx";
import { useApp } from "../store";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
type Pt = [number, number, number, number?, number?];   // lat, lon, time ms, speed km/h, battery %
interface Stop { lat: number; lon: number; start: number; end?: number; duration_s: number; address?: string }
interface Trip { start: number; end: number; distance_m: number; max_kmh: number; avg_kmh: number }
interface Track { points: Pt[]; stops: Stop[]; trips?: Trip[]; stats: Item }

const LAYERS: Record<string, string[]> = { Dark: ["/tiles/dark/{z}/{x}/{y}", "/tiles/darklabels/{z}/{x}/{y}"], Streets: ["/tiles/streets/{z}/{x}/{y}"], Satellite: ["/tiles/sat/{z}/{x}/{y}", "/tiles/satlabels/{z}/{x}/{y}"] };
const RANGES: [string, number][] = [["1 h", 1], ["6 h", 6], ["Today", -1], ["24 h", 24], ["3 days", 72], ["7 days", 168], ["31 days", 744]];
const SPEEDS = [1, 2, 5, 10, 60, 240, 900];
const tfmt = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);
function save(name: string, type: string, text: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const xml = (v: string) => v.replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
function exportTrack(t: Track, name: string, kind: "csv" | "gpx") {
  const base = `${name.replace(/[^\w.-]+/g, "_")}-${new Date(t.points[0]?.[2] || Date.now()).toISOString().slice(0, 10)}`;
  if (kind === "csv") return save(`${base}.csv`, "text/csv", "time,lat,lon,speed_kmh,battery\n" + t.points.map(p => [new Date(p[2]).toISOString(), p[0], p[1], p[3] ?? "", p[4] ?? ""].join(",")).join("\n"));
  save(`${base}.gpx`, "application/gpx+xml", `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="NEXUS-GRID dashboard" xmlns="http://www.topografix.com/GPX/1/1">\n`
    + t.stops.map(s => `<wpt lat="${s.lat}" lon="${s.lon}"><time>${new Date(s.start).toISOString()}</time><name>Stop ${Math.round(s.duration_s / 60)} min</name>${s.address ? `<desc>${xml(s.address)}</desc>` : ""}</wpt>`).join("\n")
    + `\n<trk><name>${xml(name)}</name><trkseg>\n` + t.points.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(p[2]).toISOString()}</time></trkpt>`).join("\n") + "\n</trkseg></trk></gpx>\n");
}
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export default function Playback({ call }: { call: Call }) {
  const [devs, setDevs] = useState<Item[] | null>(null), [err, setErr] = useState("");
  const [num, setNum] = useState(() => new URLSearchParams(location.search).get("device") || "");
  const [range, setRange] = useState(24);
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [tr, setTr] = useState<Track | null>(null), [busy, setBusy] = useState(false);
  const [i, setI] = useState(0), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(60);
  const [layer, setLayer] = useState(() => {
    try {
      const saved = localStorage.getItem("nexus-map-layer");
      if (saved && LAYERS[saved]) return saved;
    } catch { /* private */ }
    return document.documentElement.dataset.appearance === "light" ? "Streets" : "Dark";
  });
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>(), base = useRef<L.LayerGroup>(), lay = useRef<L.LayerGroup>(), dot = useRef<L.CircleMarker>(), done = useRef<L.Polyline>();
  const simT = useRef(0), iRef = useRef(0);
  iRef.current = i;
  const hasDevs = !!devs;
  const { toast } = useApp();
  const [xls, setXls] = useState("");

  useEffect(() => {
    call<{ rows: Item[] }>("GET", "locations").then(r => {
      const rows = (r.rows || []).filter(x => x.state !== "unlinked");
      setDevs(rows);
      rows.sort((a, b) => (b.fix || 0) - (a.fix || 0));                       // most recent position first
      if (!num && rows.length) setNum((rows.find(x => x.lat && x.state !== "nogps") || rows[0]).number);
    }).catch(e => setErr(e.message));
  }, [call]); // eslint-disable-line

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, attributionControl: false }).setView([25.2, 55.27], 11);
    base.current = L.layerGroup().addTo(map.current); lay.current = L.layerGroup().addTo(map.current);
    const ro = new ResizeObserver(() => map.current?.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); map.current?.remove(); map.current = undefined; };
  }, [hasDevs]);
  useEffect(() => {
    if (!base.current) return;
    base.current.clearLayers(); LAYERS[layer].forEach(u => L.tileLayer(u, { maxZoom: 19 }).addTo(base.current!));
    try { localStorage.setItem("nexus-map-layer", layer); } catch { /* private window */ }
  }, [layer, hasDevs]);

  const loadSeq = useRef(0);
  const query = (n: string) => {
    let qs = `number=${encodeURIComponent(n)}`;
    if (from && to) {
      const fd = new Date(from), td = new Date(to);
      if (Number.isNaN(fd.getTime()) || Number.isNaN(td.getTime())) throw new Error("Choose valid start and end dates.");
      qs += `&from=${fd.toISOString()}&to=${td.toISOString()}`;
    } else if (range === -1) { const d = new Date(); d.setHours(0, 0, 0, 0); qs += `&from=${d.toISOString()}&to=${new Date().toISOString()}`; }
    else qs += `&hours=${range}`;
    return `track?${qs}`;
  };
  // Excel: this phone as shown, or the same time range for every phone (one after the other, so the tracking server is not flooded)
  const excel = async (all: boolean) => {
    if (xls) return;
    try {
      const out: HistoryDevice[] = [];
      let failed = 0;
      if (!all) { if (tr) out.push(historyDevice(dev?.name || num, num, tr)); }
      else {
        const list = (devs || []).filter(d => d.fix || d.lat);
        for (const [k, d] of list.entries()) {
          setXls(`${k + 1} of ${list.length}`);
          try { const t = await call<Track>("GET", query(d.number)); if (t.points.length) out.push(historyDevice(d.name || d.number, d.number, t)); } catch { failed++; }
        }
      }
      if (!out.length) { toast(failed ? `The history of ${failed} phone(s) could not be loaded` : "No positions in this time range"); return; }
      setXls("Writing");
      await downloadLocations({ devices: out });
      toast(failed ? `Excel file ready. ${failed} phone(s) could not be loaded and are missing in it.` : `Excel file ready: ${out.length} phone(s)`);
    } catch (e) { toast((e as Error).message); } finally { setXls(""); }
  };
  const load = async () => {
    if (!num) return;
    const seq = ++loadSeq.current;
    setBusy(true); setErr(""); setPlaying(false);
    try {
      const t = await call<Track>("GET", query(num));
      if (seq !== loadSeq.current) return;
      setTr(t); setI(0); simT.current = t.points[0]?.[2] || 0;
    } catch (e) { if (seq === loadSeq.current) { setErr((e as Error).message); setTr(null); } } finally { if (seq === loadSeq.current) setBusy(false); }
  };
  // a device whose last position is older than the chosen range: widen the range so there is something to replay
  useEffect(() => {
    const d = devs?.find(x => x.number === num);
    if (!d?.fix || from) return;
    const ageH = (Date.now() - (d.fix > 1e12 ? d.fix : d.fix * 1000)) / 3600e3;
    if (range !== -1 && ageH > range) { const r = [24, 72, 168, 744].find(h => h > ageH + 1) || 744; if (r !== range) setRange(r); }
  }, [num, devs]); // eslint-disable-line
  useEffect(() => { if (num && devs) load(); }, [num, range, devs]); // eslint-disable-line

  // draw the route, stops and the moving dot
  useEffect(() => {
    const g = lay.current, m = map.current;
    if (!g || !m) return;
    g.clearLayers(); dot.current = undefined;
    if (!tr || !tr.points.length) return;
    const line = tr.points.map(p => [p[0], p[1]] as L.LatLngTuple);
    L.polyline(line, { color: "#8e8cff", weight: 5, opacity: .45 }).addTo(g);
    // direction arrows: about 12 along the route, each turned to the heading between its two fixes
    const every = Math.max(1, Math.floor(line.length / 12));
    for (let k = every; k < line.length; k += every) {
      const [a1, o1] = line[k - 1], [a2, o2] = line[k];
      if (a1 === a2 && o1 === o2) continue;
      const deg = (Math.atan2((o2 - o1) * Math.cos((a1 * Math.PI) / 180), a2 - a1) * 180) / Math.PI;
      L.marker([(a1 + a2) / 2, (o1 + o2) / 2], { interactive: false, icon: L.divIcon({ className: "pb-arrow", html: `<span style="transform:rotate(${deg.toFixed(0)}deg)">▲</span>`, iconSize: [14, 14] }) }).addTo(g);
    }
    done.current = L.polyline([], { color: "#64d2ff", weight: 5, opacity: .95 }).addTo(g);
    L.circleMarker(line[0], { radius: 7, color: "#fff", weight: 2, fillColor: "#30d158", fillOpacity: 1 }).bindTooltip("Start · " + tfmt(tr.points[0][2])).addTo(g);
    L.circleMarker(line[line.length - 1], { radius: 7, color: "#fff", weight: 2, fillColor: "#ff453a", fillOpacity: 1 }).bindTooltip("End · " + tfmt(tr.points[tr.points.length - 1][2])).addTo(g);
    tr.stops.forEach((s, k) => L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "pb-stop", html: `<span>${k + 1}</span>`, iconSize: [22, 22] }) })
      .bindTooltip(`Stop ${k + 1} · ${escHtml(dur(s.duration_s))}<br>${escHtml(tfmt(s.start))}${s.address ? `<br>${escHtml(s.address)}` : ""}`).on("click", () => jumpTo(s.start)).addTo(g));
    dot.current = L.circleMarker(line[0], { radius: 9, color: "#fff", weight: 3, fillColor: "#0a84ff", fillOpacity: 1 }).addTo(g);
    m.fitBounds(L.latLngBounds(line).pad(0.15));
  }, [tr]); // eslint-disable-line

  useEffect(() => {
    if (!tr || !dot.current) return;
    const p = tr.points[Math.min(i, tr.points.length - 1)];
    dot.current.setLatLng([p[0], p[1]]);
    done.current?.setLatLngs(tr.points.slice(0, i + 1).map(q => [q[0], q[1]] as L.LatLngTuple));
    if (playing && map.current && !map.current.getBounds().pad(-0.15).contains([p[0], p[1]])) map.current.panTo([p[0], p[1]]);
  }, [i, tr, playing]);

  // the clock: simulated time advances speed× real time; the dot follows the last point before it
  useEffect(() => {
    if (!playing || !tr || !tr.points.length) return;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      simT.current += (now - last) * speed; last = now;
      let k = iRef.current;
      while (k < tr.points.length - 1 && tr.points[k + 1][2] <= simT.current) k++;
      if (k >= tr.points.length - 1) { iRef.current = tr.points.length - 1; setI(tr.points.length - 1); setPlaying(false); return; }
      if (k !== iRef.current) { iRef.current = k; setI(k); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, tr]);

  const idxAt = (t: number) => { if (!tr) return 0; let k = 0; while (k < tr.points.length - 1 && tr.points[k + 1][2] <= t) k++; return k; };
  const jumpTo = (t: number) => { simT.current = t; const k = idxAt(t); iRef.current = k; setI(k); };
  const stopTimes = useMemo(() => (tr?.stops || []).map(s => s.start).sort((a, b) => a - b), [tr]);
  const cur = tr?.points[Math.min(i, (tr?.points.length || 1) - 1)];
  const curT = cur?.[2] || 0;
  const prevStop = () => { const t = [...stopTimes].reverse().find(s => s < curT - 1000); jumpTo(t ?? tr?.points[0]?.[2] ?? 0); };
  const nextStop = () => { const t = stopTimes.find(s => s > curT + 1000); if (t !== undefined) jumpTo(t); else if (tr?.points.length) jumpTo(tr.points[tr.points.length - 1][2]); };
  const step = (sec: number) => jumpTo(Math.max(tr?.points[0]?.[2] || 0, curT + sec * 1000));
  const stopAll = () => { setPlaying(false); if (tr?.points.length) jumpTo(tr.points[0][2]); };
  const t0 = tr?.points[0]?.[2] || 0, t1 = tr?.points[tr.points.length - 1]?.[2] || 1;
  const dev = devs?.find(d => d.number === num);
  const nearStop = tr?.stops.find(s => curT >= s.start && curT <= (s.end || s.start + s.duration_s * 1000));

  if (err && !devs) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => { setErr(""); call<{ rows: Item[] }>("GET", "locations").then(r => { const rows = (r.rows || []).filter(x => x.state !== "unlinked"); setDevs(rows); rows.sort((a, b) => (b.fix || 0) - (a.fix || 0)); if (!num && rows.length) setNum((rows.find(x => x.lat && x.state !== "nogps") || rows[0]).number); }).catch(e => setErr(e.message)); }}>Retry</button></div>;
  if (!devs) return <Skeleton rows={8} />;
  return (
    <div className="pb">
      <div className="toolbar glass">
        <select className="input" style={{ maxWidth: 300 }} value={num} onChange={e => setNum(e.target.value)} aria-label="Device">
          {devs.map(d => <option key={d.number} value={d.number}>{d.name || d.number} · {({ live: "live", today: "today", stale: "old fix", nogps: "no GPS" } as Item)[d.state] || d.state}</option>)}
        </select>
        <div className="seg">{RANGES.map(([l, h]) => <button key={l} className={range === h && !from ? "on" : ""} onClick={() => { setFrom(""); setTo(""); setRange(h); }}>{l}</button>)}</div>
        <details className="pb-custom"><summary className="btn sm"><Icon name="calendar" size={14} />Custom range</summary>
          <div className="pb-pop glass">
            <label>From<input className="input" type="datetime-local" value={from} max={local(new Date())} onChange={e => setFrom(e.target.value)} /></label>
            <label>To<input className="input" type="datetime-local" value={to} max={local(new Date())} onChange={e => setTo(e.target.value)} /></label>
            <button className="btn sm primary" disabled={!from || !to || busy} onClick={load}>Show</button><small className="faint">At most 31 days.</small>
          </div></details>
        <button className="btn sm" disabled={!!xls} title="Location history of every phone in this time range, with latitude and longitude" onClick={() => void excel(true)}><Icon name="download" size={14} />{xls ? `Excel · ${xls}…` : "Excel · all phones"}</button>
        <span className="spacer" />
        <div className="seg">{Object.keys(LAYERS).map(l => <button key={l} className={layer === l ? "on" : ""} onClick={() => setLayer(l)}>{l}</button>)}</div>
      </div>
      <div className="pb-main">
        <div className="pb-mapbox glass">
          <div className="map" ref={el} />
          {busy && <div className="pb-busy"><Skeleton rows={2} /></div>}
          {!busy && tr && !tr.points.length && <div className="pb-busy"><div className="glass empty">No positions for {dev?.name || num} in this range. Try a longer range.</div></div>}
          {err && <div className="pb-busy"><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div></div>}
        </div>
        <aside className="pb-side glass">
          <h3>{dev?.name || num}</h3>
          <small className="faint">{[dev?.number, dev?.model, dev?.address].filter(Boolean).join(" · ")}</small>
          {tr && <div className="kvs" style={{ marginTop: 10 }}>
            <div><span>Distance</span><b>{((tr.stats.distance_m || 0) / 1000).toFixed(1)} km</b></div>
            <div><span>Moving</span><b>{dur(tr.stats.moving_s || 0)}</b></div>
            <div><span>Top speed</span><b>{tr.stats.max_kmh || 0} km/h</b></div>
            <div><span>Stops</span><b>{tr.stops.length}</b></div>
            <div><span>Trips</span><b>{(tr.trips || []).length}</b></div>
            <div><span>Fixes</span><b>{tr.points.length}</b></div>
            <div><span>Idle</span><b>{dur(tr.stops.reduce((a, x) => a + (x.duration_s || 0), 0))}</b></div>
            <div><span>Avg speed</span><b>{tr.stats.avg_kmh ?? (tr.stats.moving_s ? Math.round((tr.stats.distance_m || 0) / 1000 / (tr.stats.moving_s / 3600)) : 0)} km/h</b></div>
          </div>}
          {tr && tr.points.length > 0 && <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
            <button className="btn xs primary" disabled={!!xls} onClick={() => void excel(false)}><Icon name="download" size={13} /> Excel</button>
            <button className="btn xs" onClick={() => exportTrack(tr, dev?.name || num, "csv")}><Icon name="download" size={13} /> CSV</button>
            <button className="btn xs" onClick={() => exportTrack(tr, dev?.name || num, "gpx")}><Icon name="download" size={13} /> GPX</button>
          </div>}
          {tr && (tr.trips || []).length > 0 && <><h4>Trips</h4><div className="pb-list">{(tr.trips || []).map((x, k) => <button key={k} className={"pb-item" + (curT >= x.start && curT <= x.end ? " on" : "")} onClick={() => jumpTo(x.start)}>
            <b>{new Date(x.start).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} → {new Date(x.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b><small>{(x.distance_m / 1000).toFixed(1)} km · avg {x.avg_kmh} · max {x.max_kmh} km/h</small></button>)}</div></>}
          {tr && tr.stops.length > 0 && <><h4>Stops</h4><div className="pb-list">{tr.stops.map((s, k) => <button key={k} className={"pb-item" + (nearStop === s ? " on" : "")} onClick={() => { jumpTo(s.start); map.current?.setView([s.lat, s.lon], 17); }}>
            <b><span className="pb-n">{k + 1}</span>{dur(s.duration_s)} · {new Date(s.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b><small>{s.address || `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`}</small></button>)}</div></>}
        </aside>
      </div>
      {tr && tr.points.length > 0 && (
        <div className="pb-ctl glass">
          <div className="pb-btns">
            <button className="ib" title="Previous stop" aria-label="Previous stop" onClick={prevStop}><Icon name="skip-back" /></button>
            <button className="ib" title="Rewind 5 minutes" aria-label="Rewind 5 minutes" onClick={() => step(-300)}><Icon name="rewind" /></button>
            <button className="ib pb-play" title={playing ? "Pause" : "Play"} aria-label={playing ? "Pause" : "Play"} onClick={() => { if (i >= tr.points.length - 1) jumpTo(t0); setPlaying(p => !p); }}><Icon name={playing ? "pause" : "play"} /></button>
            <button className="ib" title="Forward 5 minutes" aria-label="Forward 5 minutes" onClick={() => step(300)}><Icon name="fast-forward" /></button>
            <button className="ib" title="Next stop" aria-label="Next stop" onClick={nextStop}><Icon name="skip-forward" /></button>
            <button className="ib" title="Stop (back to the start)" aria-label="Stop" onClick={stopAll}><Icon name="square" /></button>
          </div>
          <div className="pb-time">
            <Slider min={t0} max={t1} value={curT} step={1000} aria-label="Timeline" formatValue={tfmt} onChange={e => { setPlaying(false); jumpTo(+e.target.value); }}
              style={{ ["--p" as string]: `${(100 * (curT - t0)) / Math.max(1, t1 - t0)}%` }} />
            <div className="pb-marks">{tr.stops.map((s, k) => <i key={k} title={`Stop ${k + 1}`} style={{ left: `${(100 * (s.start - t0)) / Math.max(1, t1 - t0)}%` }} />)}</div>
            <div className="pb-read"><b>{tfmt(curT)}</b><span>{cur?.[3] != null ? `${cur[3]} km/h` : ""}</span>{cur?.[4] != null && <span>battery {cur[4]}%</span>}{nearStop && <Badge tone="warn">Stopped {dur(nearStop.duration_s)}</Badge>}</div>
          </div>
          <div className="seg" title="Playback speed">{SPEEDS.map(s => <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>{s}×</button>)}</div>
        </div>
      )}
    </div>
  );
}
