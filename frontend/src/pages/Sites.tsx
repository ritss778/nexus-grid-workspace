// Sites: the organisation's offices, plants and branches — local time, open or closed, weather and
// forecast, sunrise/sunset, a map, and the company tablets near each site. Managers can add or edit sites.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { escHtml } from "../core/sanitize";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const WX: Record<number, [string, string]> = { 0: ["☀️", "Clear"], 1: ["🌤️", "Mostly clear"], 2: ["⛅", "Partly cloudy"], 3: ["☁️", "Cloudy"], 45: ["🌫️", "Fog"], 48: ["🌫️", "Fog"], 51: ["🌦️", "Drizzle"], 53: ["🌦️", "Drizzle"], 55: ["🌦️", "Drizzle"],
  61: ["🌧️", "Rain"], 63: ["🌧️", "Rain"], 65: ["🌧️", "Heavy rain"], 80: ["🌦️", "Showers"], 81: ["🌧️", "Showers"], 82: ["⛈️", "Violent showers"], 95: ["⛈️", "Thunderstorm"], 96: ["⛈️", "Thunderstorm, hail"], 99: ["⛈️", "Thunderstorm, hail"] };
const wx = (c?: number) => WX[c ?? -1] || ["🌡️", "—"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const km = (a: number[], b: number[]) => { const R = 6371, r = Math.PI / 180, dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r; const x = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };

function openNow(s: Item, now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: s.tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const wd = parts.find(p => p.type === "weekday")?.value || "Mon", hh = +(parts.find(p => p.type === "hour")?.value || 0), mm = +(parts.find(p => p.type === "minute")?.value || 0);
  const [d0, d1] = String(s.days || "Mon-Fri").split("-"), i = DAYS.indexOf(wd), a = DAYS.indexOf(d0), b = DAYS.indexOf(d1 || d0);
  const day = a <= b ? i >= a && i <= b : i >= a || i <= b;
  const [h0, h1] = String(s.hours || "08:00-17:00").split("-").map(x => { const [h, m] = x.split(":").map(Number); return h * 60 + (m || 0); });
  const t = hh * 60 + mm;
  return day && t >= h0 && t < h1;
}

export default function Sites() {
  const { toast } = useApp();
  const [d, setD] = useState<{ sites: Item[]; can_edit: boolean } | null>(null), [err, setErr] = useState("");
  const [now, setNow] = useState(new Date()), [tabs, setTabs] = useState<Item[]>([]), [edit, setEdit] = useState<Item[] | null>(null), [sel, setSel] = useState("");
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>();
  const load = () => api.get<{ sites: Item[]; can_edit: boolean }>("/api/live/sites").then(setD).catch(e => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(() => setNow(new Date()), 30000), w = setInterval(load, 600000); return () => { clearInterval(t); clearInterval(w); }; }, []); // weather every 10 min
  useEffect(() => { api.get<{ rows: Item[] }>("/api/console/android/locations").then(r => setTabs(r.rows || [])).catch(() => undefined); }, []);   // only works when the consoles are unlocked
  useEffect(() => {
    if (!d || !el.current) return;
    if (!map.current) {
      const light = document.documentElement.classList.contains("st-light");
      map.current = L.map(el.current, { zoomControl: true, attributionControl: false });
      L.tileLayer(light ? "/tiles/streets/{z}/{x}/{y}" : "/tiles/dark/{z}/{x}/{y}", { maxZoom: 18 }).addTo(map.current);
      if (!light) L.tileLayer("/tiles/darklabels/{z}/{x}/{y}", { maxZoom: 18 }).addTo(map.current);
    }
    const g = L.layerGroup().addTo(map.current);
    const sites = d.sites || [];
    sites.forEach(s => L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "site-pin", html: `<span class="${escHtml(s.kind)}">${s.kind === "plant" ? "🏭" : "🏢"}</span>`, iconSize: [34, 34] }) }).bindTooltip(`<b>${escHtml(s.name)}</b><br>${escHtml(s.country)}`).on("click", () => setSel(s.key)).addTo(g));
    tabs.filter(t => t.lat && t.lon).forEach(t => L.circleMarker([t.lat, t.lon], { radius: 4, color: "#64d2ff", fillOpacity: .9 }).bindTooltip(escHtml(t.name || t.number)).addTo(g));
    if (sites.length) map.current.fitBounds(L.latLngBounds(sites.map(s => [s.lat, s.lon] as L.LatLngTuple)).pad(0.25));
    const ro = new ResizeObserver(() => map.current?.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); g.remove(); };
  }, [d, tabs]);
  useEffect(() => () => { map.current?.remove(); map.current = undefined; }, []);
  if (err) return <div className="page"><PageHeader title="Sites" icon="building" /><div className="glass empty err">{err}</div></div>;
  if (!d) return <div className="page"><PageHeader title="Sites" icon="building" /><Skeleton cards={3} /></div>;
  const near = (s: Item) => tabs.filter(t => t.lat && t.lon && km([s.lat, s.lon], [t.lat, t.lon]) < 60);
  return (
    <div className="page">
      <PageHeader title="Sites" sub="Your offices, plants and branches — local time, working hours, weather and devices" icon="building" color={["#30d158", "#ff9f0a"]}
        actions={d.can_edit ? <button className="btn sm" onClick={() => setEdit((d.sites || []).map(s => ({ ...s })))}><Icon name="pencil" size={14} />Edit sites</button> : null} />
      <div className="sites-top">
        <div className="map glass sites-map" ref={el} />
        <div className="sites-clocks glass">{(d.sites || []).map(s => { const o = openNow(s, now); return (
          <button key={s.key} className={"sclock" + (sel === s.key ? " on" : "")} onClick={() => { setSel(s.key); map.current?.setView([s.lat, s.lon], 11); document.getElementById(`site-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }}>
            <b>{now.toLocaleTimeString([], { timeZone: s.tz, hour: "2-digit", minute: "2-digit" })}</b><span>{s.name}</span><small>{now.toLocaleDateString([], { timeZone: s.tz, weekday: "short", day: "numeric", month: "short" })} · <i className={o ? "t-ok" : "faint"}>{o ? "open" : "closed"}</i></small></button>); })}</div>
      </div>
      <div className="cards sites anim-stagger">
        {(d.sites || []).map(s => {
          const w = s.weather || {}, c = w.current || {}, dl = w.daily || {}, [ic, txt] = wx(c.weather_code), o = openNow(s, now), nb = near(s);
          const hot = (c.temperature_2m ?? 0) >= 38, storm = [95, 96, 99, 82].includes(c.weather_code);
          return (
            <article key={s.key} id={`site-${s.key}`} className={"card site" + (sel === s.key ? " picked" : "")}>
              <div className="row"><span className="mdi" style={{ background: s.kind === "plant" ? "linear-gradient(135deg,#ff9f0a,#ff6a3d)" : "linear-gradient(135deg,#64d2ff,#5e5ce6)" }}><Icon name={s.kind === "plant" ? "zap" : "building"} size={20} /></span>
                <div style={{ flex: 1, minWidth: 0 }}><b>{s.name}</b><small>{[s.country, s.kind === "plant" ? "Factory / plant" : "Office"].join(" · ")}</small></div>
                <Badge tone={o ? "ok" : ""}>{o ? "Open" : "Closed"}</Badge></div>
              <div className="site-now"><span className="site-ic">{ic}</span><div><b>{c.temperature_2m != null ? `${Math.round(c.temperature_2m)}°` : "—"}</b><small>{txt} · feels {c.apparent_temperature != null ? Math.round(c.apparent_temperature) + "°" : "—"}</small></div>
                <div className="kvs" style={{ flex: 1 }}><div><span>Humidity</span><b>{c.relative_humidity_2m ?? "—"}%</b></div><div><span>Wind km/h</span><b>{c.wind_speed_10m != null ? Math.round(c.wind_speed_10m) : "—"}</b></div><div><span>Rain now</span><b>{c.precipitation ?? 0} mm</b></div><div><span>UV today</span><b>{dl.uv_index_max?.[0] ?? "—"}</b></div></div></div>
              {(hot || storm) && <div className="chips sm">{hot && <Badge tone="warn">Heat — check staff breaks & cooling</Badge>}{storm && <Badge tone="crit">Storm — power and network may drop</Badge>}</div>}
              <div className="site-fc">{(dl.time || []).slice(0, 4).map((t: string, i: number) => <div key={t}><span>{i === 0 ? "Today" : DAYS[new Date(t + "T12:00").getDay()]}</span><i>{wx(dl.weather_code?.[i])[0]}</i><b>{Math.round(dl.temperature_2m_max?.[i])}°</b><small>{Math.round(dl.temperature_2m_min?.[i])}° · {dl.precipitation_probability_max?.[i] ?? 0}%</small></div>)}</div>
              <div className="kvs"><div><span>Local time</span><b>{now.toLocaleTimeString([], { timeZone: s.tz, hour: "2-digit", minute: "2-digit" })} ({s.tz.split("/")[1]?.replace("_", " ")})</b></div><div><span>Hours</span><b>{s.days} · {s.hours}</b></div>
                <div><span>Sunrise / sunset</span><b>{dl.sunrise?.[0]?.slice(11) || "—"} / {dl.sunset?.[0]?.slice(11) || "—"}</b></div><div><span>Tablets nearby</span><b>{tabs.length ? nb.length : "—"}</b></div></div>
              <div className="cfoot"><button className="btn xs" onClick={() => { setSel(s.key); map.current?.setView([s.lat, s.lon], 12); }}><Icon name="pin" size={13} /><span>On the map</span></button>
                {nb.length > 0 && <Link className="btn xs" to="/consoles/android?v=locations"><Icon name="smartphone" size={13} /><span>{nb.length} tablets</span></Link>}
                <Link className="btn xs" to="/tickets?new=ticket"><Icon name="help" size={13} /><span>Report an issue</span></Link></div>
            </article>
          );
        })}
      </div>
      {edit && <Modal title="Sites" onClose={() => setEdit(null)} width={760} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button>
        <button className="btn primary" onClick={async () => { try { await api.put("/api/live/sites", { sites: edit }); toast("Sites saved"); setEdit(null); load(); } catch (e) { toast((e as Error).message); } }}>Save</button></>}>
        <div style={{ display: "grid", gap: 10 }}>
          {edit.map((s, i) => <div key={i} className="site-edit">
            <input className="input" placeholder="Name" value={s.name} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input className="input" placeholder="Country" value={s.country} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, country: e.target.value } : x)))} />
            <select className="input" value={s.kind} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}><option value="office">Office</option><option value="plant">Factory / plant</option></select>
            <input className="input mono" placeholder="Latitude" value={s.lat} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, lat: e.target.value } : x)))} />
            <input className="input mono" placeholder="Longitude" value={s.lon} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, lon: e.target.value } : x)))} />
            <input className="input" placeholder="Time zone e.g. Europe/London" value={s.tz} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, tz: e.target.value } : x)))} />
            <input className="input" placeholder="Hours 07:00-17:00" value={s.hours} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
            <input className="input" placeholder="Days Mon-Sat" value={s.days} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} />
            <button className="ib sm" title="Remove" onClick={() => setEdit(edit.filter((_, j) => j !== i))}><Icon name="trash" size={14} /></button>
          </div>)}
          <button className="btn sm" onClick={() => setEdit([...edit, { key: `site${Date.now()}`, name: "", country: "", kind: "office", lat: 0, lon: 0, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, hours: "07:00-17:00", days: "Mon-Sat" }])}><Icon name="plus" size={14} />Add a site</button>
          <small className="faint">Tip: right-click a place in Google Maps to copy its latitude and longitude.</small>
        </div>
      </Modal>}
    </div>
  );
}
