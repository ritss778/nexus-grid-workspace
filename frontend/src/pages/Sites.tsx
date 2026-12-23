// Sites: the organisation's offices, plants and branches — local time, open or closed, weather and
// forecast, sunrise/sunset, a map, and the company tablets near each site. Managers can add or edit sites.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { escHtml } from "../core/sanitize";
import { safeHref } from "../lib/safe";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { DIVS } from "../core/divisions";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type GroupInfo = { name?: string; holding?: string; web?: string; note?: string };
type SitesResp = { sites: Item[]; can_edit: boolean; group?: GroupInfo; kinds?: string[]; companies?: Item[] };

/** Expandable company profile: cached photo, summary, quick facts and the full description (public sources). */
function Profile({ s }: { s: Item }) {
  const pr = s.profile as Item;
  const facts: [string, string][] = [["Company", pr.company], ["Sector", pr.sector], ["Country / city", pr.country], ...Object.entries((pr.facts || {}) as Record<string, string>)];
  return (
    <div className="site-prof">
      <div className="site-photo"><img src={pr.image} alt={`${pr.company} — ${s.name}`} loading="lazy" decoding="async" onError={e => { (e.currentTarget.parentElement as HTMLElement).classList.add("nophoto"); }} /></div>
      <p className="site-sum">{pr.summary}</p>
      <dl className="site-facts">{facts.filter(f => f[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {(pr.details || []).length > 0 && <details className="site-more"><summary>Full description</summary>{(pr.details as string[]).map((t, i) => <p key={i}>{t}</p>)}</details>}
      {pr.url && <a className="faint" style={{ fontSize: 12 }} href={safeHref(pr.url)} target="_blank" rel="noopener noreferrer">Source: {String(pr.url).replace(/^https?:\/\//, "").split("/")[0]}</a>}
    </div>
  );
}

function Companies({ list }: { list: Item[] }) {
  const [q, setQ] = useState(""), [mode, setMode] = useViewMode("companies");
  const f = list.filter(c => !q || `${c.name} ${c.sector} ${c.country}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section style={{ marginTop: 22 }}>
      <div className="row-flex" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Group companies <small className="faint">({list.length})</small></h2>
        <div className="row-flex" style={{ gap: 8, flex: "1 1 320px", justifyContent: "flex-end" }}><SearchBar value={q} onChange={setQ} placeholder="Search companies" className="grow" /><ViewModeToggle mode={mode} onChange={setMode} /></div>
      </div>
      <div className={mode === "cards" ? "co-cards" : "co-list glass"}>
        {f.map(c => (
          <article key={c.slug} className={mode === "cards" ? "card co-card" : "co-row"}>
            {mode === "cards" && <img src={c.image} alt="" loading="lazy" decoding="async" />}
            <div className="co-body"><b>{c.name}</b><small className="muted">{c.sector} · {c.country}</small>{mode === "cards" && <p>{c.summary}</p>}</div>
          </article>
        ))}
      </div>
    </section>
  );
}

const KINDS: Record<string, { icon: string; grad: string; label: string; pin: string }> = {
  office:  { icon: "building", grad: "linear-gradient(135deg,#64d2ff,#5e5ce6)", label: "Office",         pin: "🏢" },
  plant:   { icon: "zap",      grad: "linear-gradient(135deg,#ff9f0a,#ff6a3d)", label: "Factory / plant", pin: "🏭" },
  mine:    { icon: "pickaxe",  grad: "linear-gradient(135deg,#a2845e,#ff9f0a)", label: "Mine / quarry",  pin: "⛏️" },
  trading: { icon: "truck",    grad: "linear-gradient(135deg,#30d158,#0a84ff)", label: "Trading office", pin: "🚚" },
};
const kindOf = (k?: string) => KINDS[k || ""] || KINDS.office;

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
  const [d, setD] = useState<SitesResp | null>(null), [err, setErr] = useState("");
  const [openP, setOpenP] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(new Date()), [tabs, setTabs] = useState<Item[]>([]), [edit, setEdit] = useState<Item[] | null>(null), [sel, setSel] = useState(""), [country, setCountry] = useState(""), [saving, setSaving] = useState(false);
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>();
  const load = () => { setErr(""); api.get<SitesResp>("/api/live/sites").then(setD).catch(e => setErr(e.message)); };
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
    const allSites = d.sites || [];
    const active = country && allSites.some(s => s.country === country) ? country : "";
    const sites = active ? allSites.filter(s => s.country === active) : allSites;
    sites.forEach(s => {
      const k = kindOf(s.kind);
      L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "site-pin", html: `<span class="${escHtml(s.kind)}">${k.pin}</span>`, iconSize: [34, 34] }) })
        .bindTooltip(`<b>${escHtml(s.name)}</b><br>${escHtml(s.country)}`).on("click", () => setSel(s.key)).addTo(g);
    });
    tabs.filter(t => t.lat && t.lon).forEach(t => L.circleMarker([t.lat, t.lon], { radius: 4, color: "#64d2ff", fillOpacity: .9 }).bindTooltip(escHtml(t.name || t.number)).addTo(g));
    if (sites.length) map.current.fitBounds(L.latLngBounds(sites.map(s => [s.lat, s.lon] as L.LatLngTuple)).pad(0.25), { maxZoom: 12 });
    const ro = new ResizeObserver(() => map.current?.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); g.remove(); };
  }, [d, tabs, country]);
  useEffect(() => () => { map.current?.remove(); map.current = undefined; }, []);
  if (err) return <div className="page"><PageHeader title="Sites & plants" icon="building" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div></div>;
  if (!d) return <div className="page"><PageHeader title="Sites & plants" icon="building" /><Skeleton cards={3} /></div>;
  const near = (s: Item) => tabs.filter(t => t.lat && t.lon && km([s.lat, s.lon], [t.lat, t.lon]) < 60);
  const allSites = d.sites || [];
  const countryMap = new Map<string, number>();
  const tzMap = new Map<string, Item[]>();
  for (const s of allSites) {
    const c = String(s.country || "");
    if (c) countryMap.set(c, (countryMap.get(c) || 0) + 1);
    const k = String(s.tz || "UTC");
    const list = tzMap.get(k);
    if (list) list.push(s); else tzMap.set(k, [s]);
  }
  const countries = Array.from(countryMap.entries());
  const activeCountry = country && countryMap.has(country) ? country : "";
  const shown = activeCountry ? allSites.filter(s => s.country === activeCountry) : allSites;
  const clocks = Array.from(tzMap.entries()).map(([tz, list]) => {
    const cs = Array.from(new Set(list.map(x => String(x.country || "")).filter(Boolean)));
    return { tz, country: cs[0] || "", label: cs.join(" / ") || tz, count: list.length, open: list.some(x => openNow(x, now)) };
  });
  const grp = d.group && (d.group.name || d.group.holding || d.group.web || d.group.note) ? d.group : null;
  const webHref = grp ? safeHref(grp.web) : "";
  const upd = (i: number, patch: Partial<Item>) => setEdit(prev => (prev ? prev.map((x, j) => (j === i ? { ...x, ...patch } : x)) : prev));
  return (
    <div className="page">
      <PageHeader title="Sites & plants" sub="Your offices, plants and branches — local time, working hours, weather and devices" icon="building" color={["#30d158", "#ff9f0a"]}
        actions={d.can_edit ? <button className="btn sm" onClick={() => setEdit(allSites.map(s => ({ ...s })))}><Icon name="pencil" size={14} />Edit sites</button> : null} />
      {grp && (
        <div className="row-flex muted" style={{ fontSize: 12.5, padding: "0 4px" }}>
          {(grp.name || grp.holding) && <span>{grp.name}{grp.holding ? ` · holding ${grp.holding}` : ""}</span>}
          {webHref && <a href={webHref} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>{String(grp.web).replace(/^https?:\/\//, "")}</a>}
          {grp.note && <span className="faint">{grp.note}</span>}
        </div>
      )}
      <div className="sites-top">
        <div className="map glass sites-map" ref={el} />
        <div className="sites-clocks glass">{clocks.map(c => (
          <button key={c.tz} className={"sclock" + (activeCountry && activeCountry === c.country ? " on" : "")} onClick={() => setCountry(c.country)}>
            <b>{now.toLocaleTimeString([], { timeZone: c.tz, hour: "2-digit", minute: "2-digit" })}</b>
            <span>{c.label}{c.count > 1 ? ` · ${c.count} sites` : ""}</span>
            <small>{now.toLocaleDateString([], { timeZone: c.tz, weekday: "short", day: "numeric", month: "short" })} · <i className={c.open ? "t-ok" : "faint"}>{c.open ? "open" : "closed"}</i></small>
          </button>
        ))}</div>
      </div>
      <div className="chips" style={{ marginBottom: 0 }}>
        <button type="button" className={"chip" + (!activeCountry ? " on" : "")} onClick={() => setCountry("")}>All ({allSites.length})</button>
        {countries.map(([c, n]) => (
          <button type="button" key={c} className={"chip" + (activeCountry === c ? " on" : "")} onClick={() => setCountry(c)}>{c} ({n})</button>
        ))}
      </div>
      <div className="cards sites anim-stagger">
        {shown.map(s => {
          const w = s.weather || {}, c = w.current || {}, dl = w.daily || {}, [ic, txt] = wx(c.weather_code), o = openNow(s, now), nb = near(s), k = kindOf(s.kind);
          const hot = (c.temperature_2m ?? 0) >= 38, storm = [95, 96, 99, 82].includes(c.weather_code);
          return (
            <article key={s.key} id={`site-${s.key}`} className={"card site" + (sel === s.key ? " picked" : "")}>
              <div className="row"><span className="mdi" style={{ background: k.grad }}><Icon name={k.icon} size={20} /></span>
                <div style={{ flex: 1, minWidth: 0 }}><b>{s.name}</b><small>{[s.country, k.label].filter(Boolean).join(" · ")}</small></div>
                <Badge tone={o ? "ok" : ""}>{o ? "Open" : "Closed"}</Badge></div>
              {(s.company || s.business || s.products || s.approx) && (
                <div className="site-meta">
                  {s.company && <div className="site-co">{s.company}</div>}
                  {s.business && <div>{s.business}</div>}
                  {s.products && <div><span className="faint">Products: </span>{s.products}</div>}
                  {s.approx && <div className="chips sm"><Badge title="Pin is town-level — a manager can set the exact spot in Edit sites">Approx. location</Badge></div>}
                </div>
              )}
              <div className="site-now"><span className="site-ic">{ic}</span><div><b>{c.temperature_2m != null ? `${Math.round(c.temperature_2m)}°` : "—"}</b><small>{txt} · feels {c.apparent_temperature != null ? Math.round(c.apparent_temperature) + "°" : "—"}</small></div>
                <div className="kvs" style={{ flex: 1 }}><div><span>Humidity</span><b>{c.relative_humidity_2m ?? "—"}%</b></div><div><span>Wind km/h</span><b>{c.wind_speed_10m != null ? Math.round(c.wind_speed_10m) : "—"}</b></div><div><span>Rain now</span><b>{c.precipitation ?? 0} mm</b></div><div><span>UV today</span><b>{dl.uv_index_max?.[0] ?? "—"}</b></div></div></div>
              {(hot || storm) && <div className="chips sm">{hot && <Badge tone="warn">Heat — check staff breaks & cooling</Badge>}{storm && <Badge tone="crit">Storm — power and network may drop</Badge>}</div>}
              <div className="site-fc">{(dl.time || []).slice(0, 4).map((t: string, i: number) => <div key={t}><span>{i === 0 ? "Today" : DAYS[new Date(t + "T12:00").getDay()]}</span><i>{wx(dl.weather_code?.[i])[0]}</i><b>{Math.round(dl.temperature_2m_max?.[i])}°</b><small>{Math.round(dl.temperature_2m_min?.[i])}° · {dl.precipitation_probability_max?.[i] ?? 0}%</small></div>)}</div>
              <div className="kvs"><div><span>Local time</span><b>{now.toLocaleTimeString([], { timeZone: s.tz, hour: "2-digit", minute: "2-digit" })} ({s.tz.split("/")[1]?.replace("_", " ")})</b></div><div><span>Hours</span><b>{s.days} · {s.hours}</b></div>
                <div><span>Sunrise / sunset</span><b>{dl.sunrise?.[0]?.slice(11) || "—"} / {dl.sunset?.[0]?.slice(11) || "—"}</b></div><div><span>Tablets nearby</span><b>{tabs.length ? nb.length : "—"}</b></div></div>
              {s.note && <div className="site-note">{s.note}</div>}
              {s.profile && openP.has(s.key) && <Profile s={s} />}
              <div className="cfoot"><button className="btn xs" onClick={() => { setSel(s.key); map.current?.setView([s.lat, s.lon], 12); }}><Icon name="pin" size={13} /><span>On the map</span></button>
                {s.profile && <button className={"btn xs" + (openP.has(s.key) ? " primary" : "")} aria-expanded={openP.has(s.key)} onClick={() => setOpenP(p => { const n = new Set(p); n.has(s.key) ? n.delete(s.key) : n.add(s.key); return n; })}><Icon name="info" size={13} /><span>{openP.has(s.key) ? "Hide details" : "Description"}</span></button>}
                {nb.length > 0 && <Link className="btn xs" to="/consoles/mdm?os=map"><Icon name="smartphone" size={13} /><span>{nb.length} tablets</span></Link>}
                <Link className="btn xs" to="/tickets?new=ticket"><Icon name="help" size={13} /><span>Report an issue</span></Link></div>
            </article>
          );
        })}
      </div>
      {(d.companies || []).length > 0 && <Companies list={d.companies || []} />}
      {edit && <Modal title="Sites & plants" onClose={() => setEdit(null)} width={760} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button>
        <button className="btn primary" disabled={saving} onClick={async () => { if (saving) return; setSaving(true); try { await api.put("/api/live/sites", { sites: edit }); toast("Sites saved"); setEdit(null); load(); } catch (e) { toast((e as Error).message); } finally { setSaving(false); } }}>{saving ? "Saving…" : "Save"}</button></>}>
        <div style={{ display: "grid", gap: 10 }}>
          {edit.map((s, i) => <div key={s.key || i} className="site-edit">
            <div className="site-edit-top">
              <input className="input" placeholder="Name" value={s.name || ""} onChange={e => upd(i, { name: e.target.value })} />
              <input className="input" placeholder="Country" value={s.country || ""} onChange={e => upd(i, { country: e.target.value })} />
              <select className="input" value={s.kind || "plant"} onChange={e => upd(i, { kind: e.target.value })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
              <button className="ib sm" title="Remove" aria-label={`Remove ${s.name || "site"}`} onClick={async () => { if (await uiConfirm({ title: "Remove site", text: `Remove ${s.name || "this site"} from the list?`, danger: true, confirmLabel: "Remove" })) setEdit(edit.filter((_, j) => j !== i)); }}><Icon name="trash" size={14} /></button>
            </div>
            <div className="site-edit-g">
              <input className="input mono" placeholder="Latitude" value={s.lat ?? ""} onChange={e => upd(i, { lat: e.target.value })} />
              <input className="input mono" placeholder="Longitude" value={s.lon ?? ""} onChange={e => upd(i, { lon: e.target.value })} />
              <input className="input" placeholder="Time zone e.g. Europe/London" value={s.tz || ""} onChange={e => upd(i, { tz: e.target.value })} />
              <input className="input" placeholder="Hours 07:00-17:00" value={s.hours || ""} onChange={e => upd(i, { hours: e.target.value })} />
              <input className="input" placeholder="Days Mon-Sat" value={s.days || ""} onChange={e => upd(i, { days: e.target.value })} />
            </div>
            <div className="site-edit-g">
              <input className="input" placeholder="Company" value={s.company || ""} onChange={e => upd(i, { company: e.target.value })} />
              <input className="input" placeholder="Business" value={s.business || ""} onChange={e => upd(i, { business: e.target.value })} />
              <input className="input" placeholder="Products" value={s.products || ""} onChange={e => upd(i, { products: e.target.value })} />
            </div>
            {DIVS.length > 1 && <div className="site-edit-g">
              <label className="field"><span>Division</span><select className="input" value={s.division || ""} onChange={e => upd(i, { division: e.target.value })}>{DIVS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label className="field"><span>Directory folders of the people here</span><input className="input" placeholder="division / folder, separated by commas" defaultValue={(s.folders || []).join(", ")} onBlur={e => upd(i, { folders: e.target.value.split(",").map(x => x.trim()).filter(Boolean) })} /></label>
            </div>}
            <div className="site-edit-foot">
              <textarea className="input" rows={2} placeholder="Note" value={s.note || ""} onChange={e => upd(i, { note: e.target.value })} />
              <label className="site-edit-chk"><input type="checkbox" checked={!!s.approx} onChange={e => upd(i, { approx: e.target.checked })} />Approximate location</label>
              <label className="site-edit-chk"><input type="checkbox" checked={!!s.main} onChange={e => setEdit(edit.map((x, j) => ({ ...x, main: j === i && e.target.checked })))} />Head office</label>
            </div>
          </div>)}
          <button className="btn sm" onClick={() => setEdit([...edit, { key: `site${Date.now()}`, name: "", company: "", country: "", kind: "office", business: "", products: "", note: "", approx: false, lat: 0, lon: 0, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, hours: "07:00-17:00", days: "Mon-Sat" }])}><Icon name="plus" size={14} />Add a site</button>
          <small className="faint">Tip: right-click a place in Google Maps to copy its latitude and longitude.</small>
        </div>
      </Modal>}
    </div>
  );
}
