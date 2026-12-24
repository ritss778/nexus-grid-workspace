// NEXUS-GRID MDM (our own): remote screen, device commands, enrolment QR, and the location engine (live map, history & routes, geofences, alerts).
import { downloadLocations, historyDevice } from "../../lib/locationXlsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, BASE } from "../../api";
import { ago, Icon } from "../../components/bits";
import { Badge, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../../components/ui";
import { useApp } from "../../store";
import { DIVS } from "../../core/divisions";

const enc = encodeURIComponent;
export const divisionList = () => [...DIVS.slice(1).map(([key, label]) => ({ key, label })), { key: "company", label: "Head office" }];
export const divisionLabel = (key?: string) => divisionList().find(d => d.key === key)?.label || key || "";

interface DirItem { key: string; label: string; sub?: string }
export function PersonPicker({ value, onChange, placeholder = "Search person (optional)", disabled }: { value: string; onChange: (username: string) => void; placeholder?: string; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<DirItem[]>([]);
  const [open, setOpen] = useState(false);
  const seqRef = useRef(0);
  useEffect(() => {
    const trimmed = q.trim();
    if (!open || trimmed.length < 2) { setItems([]); return; }
    const seq = ++seqRef.current;
    const t = window.setTimeout(() => {
      api.get<{ items: DirItem[] }>(`/api/directory/search?kind=user&q=${enc(trimmed)}`)
        .then(r => { if (seq === seqRef.current) setItems(Array.isArray(r.items) ? r.items : []); })
        .catch(() => { if (seq === seqRef.current) setItems([]); });
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, open]);
  return (
    <div style={{ position: "relative", display: "grid", gap: 4 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          className="input"
          disabled={disabled}
          value={open ? q : value}
          placeholder={placeholder}
          aria-label={placeholder}
          onFocus={() => { setOpen(true); setQ(value); }}
          onBlur={() => { window.setTimeout(() => setOpen(false), 150); }}
          onChange={e => { setQ(e.target.value); if (!open) setOpen(true); }}
        />
        {value && (
          <button type="button" className="btn sm" disabled={disabled} onClick={() => { onChange(""); setQ(""); setItems([]); }}>
            Clear
          </button>
        )}
      </div>
      {open && items.length > 0 && (
        <div role="listbox" style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 20, background: "var(--st-card)", border: "1px solid var(--st-line)", borderRadius: 10, maxHeight: 200, overflow: "auto", marginTop: 2, padding: 4 }}>
          {items.map(it => (
            <button
              key={it.key}
              type="button"
              role="option"
              aria-selected={it.key === value}
              style={{ display: "grid", width: "100%", textAlign: "left", padding: "7px 10px", border: 0, borderRadius: 8, background: "transparent", color: "var(--st-text)", cursor: "pointer" }}
              onMouseDown={e => { e.preventDefault(); onChange(it.key); setQ(it.key); setItems([]); setOpen(false); }}
            >
              <b style={{ fontSize: 13 }}>{it.label}</b>
              <small style={{ fontSize: 11.5, color: "var(--st-muted)" }}>{it.key}{it.sub ? ` · ${it.sub}` : ""}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const km = (m: number) => (m / 1000).toFixed(1) + " km";
const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);
const when = (ms: number) => new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ------------------------------------------------------------------------------------------------ device commands (on each device card)
export function DeviceRemote({ id, name, control }: { id: string; name: string; control: boolean }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState("");
  const cmd = async (op: string, text = "") => {
    setBusy(op);
    try { const r = await api.post<{ message: string }>(`/api/launcher/devices/${enc(id)}/command`, { op, text }); toast(r.message || "Sent"); }
    catch (e) { toast((e as Error).message); }
    setBusy("");
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10, alignItems: "center" }}>
      <Link className="btn sm primary" to={`/manage/launcher-screen?device=${enc(id)}&name=${enc(name)}`}><Icon name="monitor" size={13} /> View screen</Link>
      {control && <Link className="btn sm" to={`/manage/launcher-screen?device=${enc(id)}&name=${enc(name)}&control=1`}>View &amp; control</Link>}
      <button className="btn sm" disabled={!!busy} onClick={() => cmd("ring")}>Ring</button>
      <button className="btn sm" disabled={!!busy} onClick={() => cmd("ring_stop")}>Stop ringing</button>
      <button className="btn sm" disabled={!!busy} onClick={() => cmd("locate")}>Locate now</button>
      <button className="btn sm" disabled={!!busy} onClick={() => cmd("lock")}>Lock</button>
      <button className="btn sm" disabled={!!busy} onClick={() => cmd("sync")}>Refresh policy</button>
      <button className="btn sm" disabled={!!busy} onClick={async () => { const t = await uiPrompt({ title: `Message to ${name}`, label: "Shown as a notification on the phone", confirmLabel: "Send" }); if (t?.trim()) cmd("message", t.trim().slice(0, 300)); }}>Message</button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ remote screen page
export function ScreenPage() {
  const [sp] = useSearchParams();
  const id = sp.get("device") || "", name = sp.get("name") || id, control = sp.get("control") === "1";
  const [state, setState] = useState("connecting");
  const [ctl, setCtl] = useState(false);
  const [src, setSrc] = useState("");
  const [text, setText] = useState("");
  const ws = useRef<WebSocket | null>(null);
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${BASE}/api/launcher/screen/${enc(id)}?control=${control ? 1 : 0}`);
    s.binaryType = "blob"; ws.current = s;
    let last = "";
    s.onmessage = ev => {
      if (typeof ev.data !== "string") { const u = URL.createObjectURL(ev.data as Blob); setSrc(u); if (last) URL.revokeObjectURL(last); last = u; setState("sharing"); return; }
      try { const o = JSON.parse(ev.data); if (o.op === "screen.state") { setState(o.state); if ("control" in o) setCtl(!!o.control); } if (o.op === "control.state") setCtl(!!o.on); } catch { /* ignore */ }
    };
    s.onclose = e => setState(st => (e.code === 4403 ? "denied" : st === "sharing" || st === "asking" || st === "connecting" ? "closed" : st));
    return () => { s.close(); if (last) URL.revokeObjectURL(last); };
  }, [id, control]);
  const send = (o: object) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(o));
  const pos = (e: React.MouseEvent) => { const r = img.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const msg: Record<string, string> = {
    connecting: "Connecting…", waking: "Waking the phone up (it reconnects within a few seconds if it is on and online)…", asking: "Waiting for the person on the phone to tap Start…", sharing: control ? (ctl ? "Live — click to tap, drag to swipe" : "Live — remote control needs the NEXUS-GRID Full app with NEXUS-GRID remote support switched on (Accessibility)") : "Live — view only",
    declined: "The person declined.", stopped: "Sharing was stopped on the phone.", offline: "The phone did not connect (switched off, no internet, or its battery saver is blocking NEXUS-GRID). Press Ask again in a moment.", denied: "Not allowed for your account.", closed: "Connection closed.",
  };
  return (
    <div className="page">
      <PageHeader title={`Screen · ${name}`} sub={msg[state] || state} icon="monitor" color={["#0a84ff", "#5e5ce6"]} />
      <section className="panel glass" style={{ display: "grid", gap: 10, justifyItems: "center" }}>
        <div style={{ background: "#000", borderRadius: 18, minHeight: 360, width: "100%", display: "grid", placeItems: "center", padding: 8 }}>
          {src ? <img ref={img} src={src} alt="Phone screen" draggable={false} style={{ maxHeight: "72vh", maxWidth: "100%", cursor: control ? "pointer" : "default", userSelect: "none" }}
            onMouseDown={e => { if (control) down.current = { ...pos(e), t: Date.now() }; }}
            onMouseUp={e => {
              if (!control || !down.current) return; const a = down.current, b = pos(e); down.current = null;
              if (Math.hypot(b.x - a.x, b.y - a.y) > 0.02) send({ op: "swipe", x: a.x, y: a.y, x2: b.x, y2: b.y, ms: Math.min(1500, Math.max(120, Date.now() - a.t)) });
              else send({ op: "tap", x: a.x, y: a.y, long: Date.now() - a.t > 600 });
            }} />
            : <p className="faint" style={{ color: "#ccc" }}>{state === "asking" ? "The phone shows Android's screen-sharing prompt. Ask them to tap Start." : "No picture yet"}</p>}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "center" }}>
          {control && <><button className="btn sm" onClick={() => send({ op: "key", key: "back" })}>Back</button><button className="btn sm" onClick={() => send({ op: "key", key: "home" })}>Home</button>
            <button className="btn sm" onClick={() => send({ op: "key", key: "recents" })}>Recents</button></>}
          {["declined", "stopped", "offline", "closed"].includes(state) && <button className="btn sm primary" onClick={() => send({ op: "retry" })}>Ask again</button>}
          <button className="btn sm" onClick={() => send({ op: "quality", max: 1080, fps: 4 })}>Sharper</button>
          <button className="btn sm" onClick={() => send({ op: "quality", max: 540, fps: 8 })}>Faster</button>
        </div>
        {control && <form style={{ display: "flex", gap: 6 }} onSubmit={e => { e.preventDefault(); if (text) { send({ op: "text", text }); setText(""); } }}>
          <input className="input" placeholder="Type on the phone" value={text} maxLength={200} onChange={e => setText(e.target.value)} /><button className="btn sm">Send</button></form>}
        <small className="faint">The phone shows a notification with a Stop button for the whole session. Every session is written to the audit log.</small>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ enrolment QR page
interface Code { id: number; name: string; profile: Record<string, unknown>; wifi_ssid: string; uses: number; max_uses: number; expires: string | null; expired: boolean; created_by: string; username?: string; division?: string }
export function EnrolPage() {
  const { toast } = useApp();
  const [d, setD] = useState<{ items: Code[]; how: string } | null>(null);
  const [show, setShow] = useState<Code | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", wifi_ssid: "", wifi_password: "", max_uses: 0, days: 30, kiosk_mode: false, track_location: true, hide_status_bar: true, remote_control: false, username: "", division: "" });
  const load = useCallback(() => api.get<{ items: Code[]; how: string }>("/api/launcher/enrol-codes").then(setD).catch(e => toast((e as Error).message)), [toast]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    if (busy) return;
    if (!f.name.trim()) return toast("Give it a name");
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        name: f.name.trim(),
        wifi_ssid: f.wifi_ssid.trim(),
        wifi_password: f.wifi_password,
        max_uses: f.max_uses,
        days: f.days,
        profile: { kiosk_mode: f.kiosk_mode, track_location: f.track_location, hide_status_bar: f.hide_status_bar, remote_control: f.remote_control },
      };
      if (f.username.trim()) body.username = f.username.trim();
      if (f.division) body.division = f.division;
      const c = await api.post<Code>("/api/launcher/enrol-codes", body);
      setShow(c); setF({ ...f, name: "", wifi_password: "", username: "", division: "" }); load();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const chip = (k: keyof typeof f, label: string) => <button type="button" className={`chip ${f[k] ? "on" : ""}`} onClick={() => setF({ ...f, [k]: !f[k] })}>{f[k] ? "✓ " : "✕ "}{label}</button>;
  return (
    <div className="page">
      <PageHeader title="Enrolment QR" sub="One scan turns a factory-reset phone into a managed NEXUS-GRID device — no typing, no Google account" icon="qr" color={["#34c759", "#0a84ff"]} />
      {show && <section className="panel glass" style={{ display: "grid", justifyItems: "center", gap: 10, marginBottom: 16 }}>
        <h2>{show.name}</h2>
        <img src={`${BASE}/api/launcher/enrol-codes/${show.id}/qr`} alt="Enrolment QR" style={{ width: 320, maxWidth: "90%", background: "#fff", borderRadius: 16, padding: 8 }} />
        <ol style={{ maxWidth: 520 }}><li>Factory reset the phone.</li><li>On the first welcome screen, tap 6 times in the same spot.</li><li>Connect to Wi-Fi if asked, then scan this QR.</li><li>Wait — NEXUS-GRID installs itself, becomes the device owner and sets everything up.</li></ol>
        <div style={{ display: "flex", gap: 8 }}><button className="btn sm" onClick={() => window.print()}>Print</button><button className="btn sm" onClick={() => setShow(null)}>Close</button></div>
      </section>}
      <section className="panel glass" style={{ marginBottom: 16 }}>
        <header><h2>New QR</h2><small>Settings every phone enrolled with it gets (change them per device later)</small></header>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))" }}>
          <input className="input" placeholder="Name (site or batch, e.g. field drivers)" value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} />
          <input className="input" placeholder="Wi-Fi name (recommended: the phone connects by itself)" value={f.wifi_ssid} maxLength={64} onChange={e => setF({ ...f, wifi_ssid: e.target.value })} />
          {f.wifi_ssid && <input className="input" placeholder="Wi-Fi password (exact, case-sensitive)" value={f.wifi_password} maxLength={64} onChange={e => setF({ ...f, wifi_password: e.target.value })} />}
          <select className="input" value={f.days} onChange={e => setF({ ...f, days: +e.target.value })}><option value={7}>Valid 7 days</option><option value={30}>Valid 30 days</option><option value={365}>Valid 1 year</option><option value={0}>Never expires</option></select>
          <select className="input" value={f.max_uses} onChange={e => setF({ ...f, max_uses: +e.target.value })}><option value={0}>Any number of phones</option><option value={1}>1 phone</option><option value={10}>10 phones</option><option value={50}>50 phones</option></select>
        </div>
        <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
          <b style={{ fontSize: 13 }}>Who is it for? <span className="faint" style={{ fontWeight: 400 }}>(optional)</span></b>
          <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))" }}>
            <PersonPicker value={f.username} onChange={u => setF({ ...f, username: u })} placeholder="Search person…" />
            <select className="input" aria-label="Division" value={f.division} onChange={e => setF({ ...f, division: e.target.value })}>
              <option value="">No division</option>
              {divisionList().map(dv => <option key={dv.key} value={dv.key}>{dv.label}</option>)}
            </select>
          </div>
          <small className="faint">A phone with a division is only visible to that division's IT.</small>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "10px 0" }}>
          {chip("kiosk_mode", "Kiosk mode")}{chip("track_location", "Location sharing")}{chip("hide_status_bar", "Hide Android's status bar, panel & quick settings")}{chip("remote_control", "IT may tap/type during screen share")}
        </div>
        <button className="btn primary" disabled={busy} onClick={create}>{busy ? "Creating…" : "Create QR"}</button>
        <small className="faint" style={{ display: "block", marginTop: 8 }}>Phones download NEXUS-GRID from this server during setup, so the phone needs internet (Wi-Fi in the QR, or mobile data).</small>
      </section>
      {!d && <Skeleton cards={2} />}
      {d && <section className="panel glass"><header><h2>QR codes</h2></header>
        {d.items.length === 0 && <p className="faint">None yet.</p>}
        {d.items.map(c => <div key={c.id} className="row" style={{ display: "flex", gap: 8, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
          <div style={{ flex: 1 }}>
            <b>{c.name}</b>{" "}
            {c.username && <Badge>{c.username}</Badge>}{" "}
            {c.division && <Badge tone="info">{divisionLabel(c.division)}</Badge>}{" "}
            <span className="faint">· used {c.uses}{c.max_uses ? ` of ${c.max_uses}` : ""} · {c.expires ? (c.expired ? "expired" : `until ${new Date(c.expires).toLocaleDateString()}`) : "no expiry"}{c.wifi_ssid ? ` · Wi-Fi ${c.wifi_ssid}` : ""} · by {c.created_by}</span>
          </div>
          <button className="btn sm" onClick={() => setShow(c)}>Show QR</button>
          <button className="btn sm danger" onClick={async () => { if (await uiConfirm({ title: `Delete ${c.name}?`, text: "Phones already enrolled stay managed. The QR stops working.", danger: true })) { try { await api.del(`/api/launcher/enrol-codes/${c.id}`); load(); } catch (e) { toast((e as Error).message); } } }}>Delete</button>
        </div>)}
      </section>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ map page: live, history & routes, geofences, alerts
interface Row { number: string; name: string; state: string; lat: number | null; lon: number | null; fix: number | null; battery: number | null; online: boolean; tracking: boolean }
interface Fence { id: number; name: string; lat: number; lon: number; radius_m: number; notify: string[]; on_enter: boolean; on_exit: boolean; active: boolean; inside: { id: string; name: string }[] }
interface Track { points: [number, number, number, number, number | null][]; stats: { distance_m: number; moving_s: number; max_kmh: number; points: number; first: number | null; last: number | null };
  stops: { lat: number; lon: number; start: number; end: number; duration_s: number }[]; trips: { start: number; end: number; distance_m: number; duration_s: number; max_kmh: number; avg_kmh: number }[];
  events: { kind: string; fence: string; t: number; lat: number; lon: number }[] }
interface Ev { id: number; device: string; device_id: string; fence: string; kind: string; t: number }

function useMap(el: React.RefObject<HTMLDivElement | null>) {
  const map = useRef<L.Map>();
  const layer = useRef<L.LayerGroup>();
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: false }).setView([12, 5], 4);
    L.tileLayer("/tiles/streets/{z}/{x}/{y}", { maxZoom: 19 }).addTo(m);
    map.current = m; layer.current = L.layerGroup().addTo(m);
    return () => { m.remove(); map.current = undefined; layer.current = undefined; };
  }, [el]);
  return { map, layer };
}

export function MapPage() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") || (sp.get("device") ? "history" : "live");
  const { toast } = useApp();
  const el = useRef<HTMLDivElement>(null);
  const { map, layer } = useMap(el);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fences, setFences] = useState<Fence[]>([]);
  const [events, setEvents] = useState<Ev[]>([]);
  const [dev, setDev] = useState(sp.get("device") || "");
  const [hours, setHours] = useState(24);
  const [tr, setTr] = useState<Track | null>(null);
  const [idx, setIdx] = useState(0);
  const [play, setPlay] = useState(false);
  const [pick, setPick] = useState<{ lat: number; lon: number } | null>(null);
  const [fname, setFname] = useState(""); const [radius, setRadius] = useState(200);
  const loadRows = useCallback(() => api.get<{ rows: Row[] }>("/api/launcher/geo/locations").then(r => setRows(r.rows)).catch(e => toast((e as Error).message)), [toast]);
  const loadFences = useCallback(() => api.get<{ items: Fence[] }>("/api/launcher/geo/fences").then(r => setFences(r.items)).catch(() => {}), []);
  useEffect(() => { loadRows(); loadFences(); api.get<{ items: Ev[] }>("/api/launcher/geo/events?hours=168").then(r => setEvents(r.items)).catch(() => {}); const t = setInterval(loadRows, 30000); return () => clearInterval(t); }, [loadRows, loadFences]);
  useEffect(() => { if (!dev && rows?.length) setDev((rows.find(r => r.lat != null) || rows[0]).number); }, [rows, dev]);
  useEffect(() => {
    if (tab !== "history" || !dev) return;
    let alive = true;
    setTr(null); setIdx(0); setPlay(false);
    api.get<Track>(`/api/launcher/geo/track?number=${enc(dev)}&hours=${hours}`).then(r => { if (alive) setTr(r); }).catch(e => { if (alive) toast((e as Error).message); });
    return () => { alive = false; };
  }, [tab, dev, hours, toast]);
  useEffect(() => { if (!play || !tr) return; const t = setInterval(() => setIdx(i => { const n = Math.min(tr.points.length - 1, i + Math.max(1, Math.floor(tr.points.length / 400))); if (n >= tr.points.length - 1) setPlay(false); return n; }), 80); return () => clearInterval(t); }, [play, tr]);
  // pick a spot for a new geofence by clicking the map
  useEffect(() => { const m = map.current; if (!m) return; const h = (e: L.LeafletMouseEvent) => { if (tab === "fences") setPick({ lat: e.latlng.lat, lon: e.latlng.lng }); }; m.on("click", h); return () => { m.off("click", h); }; }, [map, tab]);
  // draw
  useEffect(() => {
    const m = map.current, g = layer.current; if (!m || !g) return; g.clearLayers();
    const pts: L.LatLngExpression[] = [];
    const color = (s: string) => (s === "live" ? "#30d158" : s === "today" ? "#ff9f0a" : "#8e8e93");
    if (tab === "live") (rows || []).filter(r => r.lat != null).forEach(r => {
      pts.push([r.lat!, r.lon!]);
      L.circleMarker([r.lat!, r.lon!], { radius: 8, color: "#fff", weight: 2, fillColor: color(r.state), fillOpacity: 1 }).addTo(g)
        .bindTooltip(`${r.name}${r.fix ? " · " + ago(Math.floor(r.fix / 1000)) : ""}`).on("click", () => { setDev(r.number); setSp({ tab: "history", device: r.number }); });
    });
    if (tab === "history" && tr) {
      const ll = tr.points.map(p => [p[0], p[1]] as L.LatLngTuple); pts.push(...ll);
      if (ll.length > 1) L.polyline(ll, { color: "#0a84ff", weight: 4, opacity: .8 }).addTo(g);
      tr.stops.forEach(s => L.circleMarker([s.lat, s.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#ff9f0a", fillOpacity: 1 }).addTo(g).bindTooltip(`Stopped ${dur(s.duration_s)} · ${when(s.start)}`));
      tr.events.forEach(e => L.circleMarker([e.lat, e.lon], { radius: 6, color: "#fff", weight: 2, fillColor: e.kind === "enter" ? "#30d158" : "#ff453a", fillOpacity: 1 }).addTo(g).bindTooltip(`${e.kind === "enter" ? "Arrived at" : "Left"} ${e.fence} · ${when(e.t)}`));
      const cur = tr.points[idx]; if (cur) L.circleMarker([cur[0], cur[1]], { radius: 9, color: "#fff", weight: 3, fillColor: "#5e5ce6", fillOpacity: 1 }).addTo(g);
    }
    if (tab === "fences" || tab === "history" || tab === "alerts") fences.forEach(f => { L.circle([f.lat, f.lon], { radius: f.radius_m, color: "#5e5ce6", weight: 2, fillOpacity: .12 }).addTo(g).bindTooltip(f.name); if (tab === "fences") pts.push([f.lat, f.lon]); });
    if (tab === "fences" && pick) L.circle([pick.lat, pick.lon], { radius, color: "#30d158", weight: 2, dashArray: "6 4", fillOpacity: .15 }).addTo(g);
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 16 }); else if (pts.length === 1) m.setView(pts[0], 15);
    // the current playback point should not refit the whole map each frame
  }, [tab, rows, tr, fences, pick, radius, map, layer]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const m = map.current, g = layer.current, cur = tr?.points[idx]; if (!m || !g || !cur || tab !== "history") return; m.panTo([cur[0], cur[1]], { animate: false }); }, [idx]);   // eslint-disable-line react-hooks/exhaustive-deps
  const addFence = async () => {
    if (!pick || !fname.trim()) return toast("Click the map, then give the place a name");
    try { await api.post("/api/launcher/geo/fences", { name: fname.trim(), lat: pick.lat, lon: pick.lon, radius_m: radius }); setPick(null); setFname(""); loadFences(); toast("Geofence added — you will get arrive/leave alerts"); }
    catch (e) { toast((e as Error).message); }
  };
  const cur = tr?.points[idx];
  const tabs: [string, string][] = [["live", "Live"], ["history", "History & routes"], ["fences", "Geofences"], ["alerts", "Alerts"]];
  const located = useMemo(() => (rows || []).filter(r => r.lat != null).length, [rows]);
  return (
    <div className="page">
      <PageHeader title="Map, routes & geofences" sub="NEXUS-GRID phones with location sharing on — our own tracking, no extra servers" icon="pin" color={["#30d158", "#0a84ff"]}
        actions={<Link className="btn sm" to="/manage/launcher">Devices</Link>} />
      <div className="chips" style={{ marginBottom: 10 }}>{tabs.map(([k, l]) => <button key={k} className={`chip ${tab === k ? "on" : ""}`} onClick={() => setSp(dev && k === "history" ? { tab: k, device: dev } : { tab: k })}>{l}</button>)}</div>
      <div className="map-split">
        <div ref={el} className="glass" style={{ height: "70vh", minHeight: 380, borderRadius: 18, overflow: "hidden" }} />
        <section className="panel glass" style={{ maxHeight: "70vh", overflow: "auto" }}>
          {tab === "live" && <>{!rows ? <Skeleton cards={2} /> : <>
            <p className="faint">{located} of {rows.length} devices have a position. Click one for its history.</p>
            {located > 0 && <button className="btn sm" style={{ marginBottom: 8 }} onClick={() => downloadLocations({ live: rows.filter(r => r.lat != null).map(r => ({ ...r, speed: (r as { speed?: number }).speed != null ? (r as { speed?: number }).speed! * 3.6 : null })) }).then(() => toast("Excel file ready"), e => toast((e as Error).message))}>Excel · live positions</button>}
            {rows.map(r => <div key={r.number} style={{ padding: "6px 0", borderTop: "1px solid var(--line)", cursor: "pointer" }} onClick={() => { setDev(r.number); setSp({ tab: "history", device: r.number }); }}>
              <b>{r.name}</b> <Badge tone={r.state === "live" ? "ok" : r.state === "today" ? "warn" : undefined}>{({ live: "live", today: "today", stale: "old", nogps: "no fix yet", off: "sharing off" } as Record<string, string>)[r.state]}</Badge>
              {r.online && <Badge tone="info">connected</Badge>}<div className="faint" style={{ fontSize: 12 }}>{r.fix ? ago(Math.floor(r.fix / 1000)) : "—"}{r.battery != null ? ` · ${r.battery}%` : ""}</div></div>)}</>}</>}
          {tab === "history" && <>
            <select className="input" value={dev} onChange={e => { setDev(e.target.value); setSp({ tab: "history", device: e.target.value }); }}>{(rows || []).map(r => <option key={r.number} value={r.number}>{r.name}</option>)}</select>
            <div className="chips sm" style={{ margin: "8px 0" }}>{[[1, "1 h"], [6, "6 h"], [24, "24 h"], [72, "3 d"], [168, "7 d"], [744, "31 d"]].map(([h, l]) => <button key={h} className={`chip ${hours === h ? "on" : ""}`} onClick={() => setHours(h as number)}>{l}</button>)}</div>
            {!tr ? <Skeleton cards={1} /> : tr.points.length === 0 ? <p className="faint">No positions in this period.</p> : <>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}><button className="btn sm" onClick={() => { if (idx >= tr.points.length - 1) setIdx(0); setPlay(!play); }}>{play ? "Pause" : "Play"}</button>
                <input type="range" min={0} max={tr.points.length - 1} value={idx} onChange={e => { setIdx(+e.target.value); setPlay(false); }} style={{ flex: 1 }} /></div>
              {cur && <p className="faint" style={{ fontSize: 12 }}>{when(cur[2])} · {Math.round(cur[3])} km/h{cur[4] != null ? ` · ${cur[4]}%` : ""}</p>}
              <button className="btn sm" onClick={() => downloadLocations({ devices: [historyDevice(rows?.find(r => r.number === dev)?.name || dev, dev, tr)] }).then(() => toast("Excel file ready"), e => toast((e as Error).message))}>Excel · this history</button>
              <p><b>{km(tr.stats.distance_m)}</b> · moving {dur(tr.stats.moving_s)} · top {Math.round(tr.stats.max_kmh)} km/h · {tr.stats.points} positions</p>
              {tr.trips.length > 0 && <><h4>Trips</h4>{tr.trips.map((t, i) => <div key={i} className="faint" style={{ fontSize: 13 }}>{when(t.start)} → {new Date(t.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {km(t.distance_m)} · avg {Math.round(t.avg_kmh)} km/h</div>)}</>}
              {tr.stops.length > 0 && <><h4>Stops</h4>{tr.stops.map((s, i) => <div key={i} className="faint" style={{ fontSize: 13, cursor: "pointer" }} onClick={() => map.current?.setView([s.lat, s.lon], 17)}>{when(s.start)} · stopped {dur(s.duration_s)}</div>)}</>}
              {tr.events.length > 0 && <><h4>Geofence</h4>{tr.events.map((e, i) => <div key={i} className="faint" style={{ fontSize: 13 }}>{when(e.t)} · {e.kind === "enter" ? "arrived at" : "left"} {e.fence}</div>)}</>}
            </>}</>}
          {tab === "fences" && <>
            <p className="faint">Click the map where the place is (office, site gate, warehouse), name it and pick a radius. You get a dashboard notification when a phone arrives or leaves.</p>
            <input className="input" placeholder="Place name" value={fname} maxLength={120} onChange={e => setFname(e.target.value)} />
            <select className="input" value={radius} onChange={e => setRadius(+e.target.value)} style={{ marginTop: 6 }}>{[100, 200, 500, 1000, 5000].map(r => <option key={r} value={r}>{r >= 1000 ? r / 1000 + " km" : r + " m"} radius</option>)}</select>
            <button className="btn primary sm" style={{ marginTop: 6 }} disabled={!pick} onClick={addFence}>{pick ? "Add geofence" : "Click the map first"}</button>
            <h4 style={{ marginTop: 14 }}>Places ({fences.length})</h4>
            {fences.map(f => <div key={f.id} style={{ padding: "6px 0", borderTop: "1px solid var(--line)" }}>
              <b style={{ cursor: "pointer" }} onClick={() => map.current?.setView([f.lat, f.lon], 15)}>{f.name}</b> <span className="faint">· {f.radius_m} m</span>
              <div className="faint" style={{ fontSize: 12 }}>Inside now: {f.inside.length ? f.inside.map(x => x.name).join(", ") : "nobody"} · alerts to {f.notify.join(", ")}</div>
              <button className="btn sm danger" style={{ marginTop: 4 }} onClick={async () => { if (await uiConfirm({ title: `Delete ${f.name}?`, text: "Alerts for this place stop.", danger: true })) { try { await api.del(`/api/launcher/geo/fences/${f.id}`); loadFences(); } catch (e) { toast((e as Error).message); } } }}>Delete</button>
            </div>)}</>}
          {tab === "alerts" && <>{events.length === 0 ? <p className="faint">No arrivals or departures in the last 7 days.</p> : events.map(e =>
            <div key={e.id} style={{ padding: "6px 0", borderTop: "1px solid var(--line)", cursor: "pointer" }} onClick={() => { setDev(e.device_id); setSp({ tab: "history", device: e.device_id }); }}>
              <b>{e.device}</b> {e.kind === "enter" ? "arrived at" : "left"} <b>{e.fence}</b><div className="faint" style={{ fontSize: 12 }}>{ago(e.t)}</div></div>)}</>}
        </section>
      </div>
    </div>
  );
}
