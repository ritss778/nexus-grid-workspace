// Launcher admin extras: app control (show / hide / block / remove, allow-list mode, required apps) and device location.
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../../api";
import { ago, Icon } from "../../components/bits";

export interface InvApp { pkg: string; label: string; version?: string; system?: boolean }
export interface ReqApp { pkg: string; name: string; url?: string }
export interface Loc { lat: number; lon: number; acc?: number; t: number }
const STATES: [string, string][] = [["", "Default"], ["show", "Show"], ["hide", "Hide"], ["block", "Block"], ["remove", "Remove"]];

export function AppRules({ inventory, rules, mode, inheritMode, onRules, onMode, busy }: {
  inventory: InvApp[]; rules: Record<string, string>; mode?: string; inheritMode?: boolean; busy?: boolean;
  onRules: (patch: Record<string, string>) => void; onMode: (m: string) => void;
}) {
  const [q, setQ] = useState(""), [sys, setSys] = useState(false), [extra, setExtra] = useState("");
  const list = useMemo(() => {
    const known = new Map(inventory.map(a => [a.pkg, a]));
    Object.keys(rules).forEach(p => { if (!known.has(p)) known.set(p, { pkg: p, label: p }); });
    return [...known.values()].filter(a => (sys || !a.system || rules[a.pkg]) && (!q || `${a.label} ${a.pkg}`.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [inventory, rules, q, sys]);
  return (
    <div className="lx-apps">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <span className="faint" style={{ fontSize: 12 }}>Mode</span>
        <select className="input" value={mode || (inheritMode ? "inherit" : "all")} disabled={busy} onChange={e => onMode(e.target.value)}>
          {inheritMode && <option value="inherit">Same as default</option>}
          <option value="all">All apps allowed (except hidden / blocked)</option>
          <option value="allowlist">Only apps marked Show (allow-list)</option>
        </select>
        <div className="search2" style={{ flex: "1 1 180px" }}><Icon name="search" size={14} /><input placeholder="Find an app…" value={q} onChange={e => setQ(e.target.value)} /></div>
        <label className="faint" style={{ fontSize: 12 }}><input type="checkbox" checked={sys} onChange={e => setSys(e.target.checked)} /> system apps</label>
      </div>
      <div className="fl-table-wrap" style={{ maxHeight: 340, overflow: "auto" }}>
        <table className="t"><tbody>
          {list.map(a => (
            <tr key={a.pkg}>
              <td><b>{a.label}</b><div className="faint" style={{ fontSize: 11 }}>{a.pkg}{a.version ? ` · ${a.version}` : ""}{a.system ? " · system" : ""}</div></td>
              <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                <span className="pm-seg">{STATES.map(([v, l]) => (
                  <button key={v} type="button" disabled={busy} className={(rules[a.pkg] || "") === v ? "on" : ""} onClick={() => onRules({ [a.pkg]: v })}>{l}</button>
                ))}</span>
              </td>
            </tr>
          ))}
          {!list.length && <tr><td className="faint">No apps reported yet - the device sends its app list on the next sync.</td></tr>}
        </tbody></table>
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
        <input className="input" placeholder="Add a rule by package name, e.g. com.facebook.katana" value={extra} onChange={e => setExtra(e.target.value.trim())} style={{ flex: 1 }} />
        <button type="button" className="btn sm" disabled={!/^[A-Za-z0-9_.]{2,160}$/.test(extra) || busy} onClick={() => { onRules({ [extra]: "block" }); setExtra(""); }}>Block it</button>
      </div>
    </div>
  );
}

export function RequiredApps({ list, onSave, busy }: { list: ReqApp[]; onSave: (l: ReqApp[]) => void; busy?: boolean }) {
  const [pkg, setPkg] = useState(""), [name, setName] = useState(""), [url, setUrl] = useState("");
  const ok = /^[A-Za-z0-9_.]{2,160}$/.test(pkg) && (!url || url.startsWith("https://"));
  return (
    <div>
      <div className="chips" style={{ marginBottom: 6 }}>
        {list.map(r => <span key={r.pkg} className="chip on">{r.name || r.pkg}{r.url ? " (APK)" : " (Play)"}
          <button type="button" className="ib sm" title="Remove" aria-label={`Remove ${r.name || r.pkg}`} disabled={busy} onClick={() => onSave(list.filter(x => x.pkg !== r.pkg))}><Icon name="x" size={12} /></button></span>)}
        {!list.length && <span className="faint" style={{ fontSize: 12 }}>None</span>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input className="input" placeholder="package (e.g. com.google.android.apps.authenticator2)" value={pkg} onChange={e => setPkg(e.target.value.trim())} style={{ flex: "2 1 220px" }} />
        <input className="input" placeholder="name" value={name} onChange={e => setName(e.target.value)} style={{ flex: "1 1 120px" }} />
        <input className="input" placeholder="https APK link (optional)" value={url} onChange={e => setUrl(e.target.value.trim())} style={{ flex: "2 1 200px" }} />
        <button type="button" className="btn sm" disabled={!ok || busy} onClick={() => { onSave([...list.filter(x => x.pkg !== pkg), { pkg, name, url }]); setPkg(""); setName(""); setUrl(""); }}>Add</button>
      </div>
      <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>Managed devices (Device Owner) install APK links silently and can't uninstall required apps; other phones get an install button on their Android apps page.</div>
    </div>
  );
}

export function LocationMap({ deviceId, last }: { deviceId: string; last?: Loc }) {
  const el = useRef<HTMLDivElement>(null);
  const [hours, setHours] = useState(24), [pts, setPts] = useState<Loc[] | null>(null), [err, setErr] = useState(""), [rev, setRev] = useState(0);
  const [light, setLight] = useState(() => document.documentElement.dataset.appearance !== "dark");
  useEffect(() => {
    const sync = () => setLight(document.documentElement.dataset.appearance !== "dark");
    window.addEventListener("ga-appearance", sync);
    return () => window.removeEventListener("ga-appearance", sync);
  }, []);
  useEffect(() => {
    let alive = true;
    setErr("");
    api.get<{ points: Loc[] }>(`/api/launcher/devices/${encodeURIComponent(deviceId)}/locations?hours=${hours}`)
      .then(d => alive && setPts(Array.isArray(d.points) ? d.points : [])).catch(e => alive && setErr((e as Error).message));
    return () => { alive = false; };
  }, [deviceId, hours, rev]);
  useEffect(() => {
    if (!el.current || !pts) return;
    const map = L.map(el.current, { zoomControl: true, attributionControl: false });
    L.tileLayer(light ? "/tiles/streets/{z}/{x}/{y}" : "/tiles/dark/{z}/{x}/{y}", { maxZoom: 18 }).addTo(map);
    const all = pts.length ? pts : last ? [last] : [];
    if (!all.length) { map.setView([25.2, 55.3], 9); return () => { map.remove(); }; }
    const ll = all.map(p => [p.lat, p.lon] as [number, number]);
    if (ll.length > 1) L.polyline(ll, { weight: 3, opacity: .7 }).addTo(map);
    const p = all[all.length - 1];
    L.circle([p.lat, p.lon], { radius: Math.max(p.acc || 0, 10), weight: 1 }).addTo(map);
    L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "site-pin", html: "<span>📍</span>", iconSize: [30, 30] }) }).addTo(map)
      .bindPopup(`Last seen ${new Date(p.t * 1000).toLocaleString()}${p.acc ? ` · ±${Math.round(p.acc)} m` : ""}`);
    if (ll.length > 1) map.fitBounds(L.latLngBounds(ll), { padding: [24, 24], maxZoom: 16 }); else map.setView(ll[0], 15);
    return () => { map.remove(); };
  }, [pts, last, light]);
  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
        <span className="faint" style={{ fontSize: 12 }}>{last ? `Last location ${ago(last.t)}${last.acc ? ` · ±${Math.round(last.acc)} m` : ""}` : "No location reported yet"}</span>
        <select className="input" value={hours} onChange={e => setHours(+e.target.value)} style={{ marginLeft: "auto" }}>
          <option value={1}>Last hour</option><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option><option value={744}>Last 31 days</option>
        </select>
        {last && <a className="btn sm" href={`https://www.openstreetmap.org/?mlat=${last.lat}&mlon=${last.lon}#map=16/${last.lat}/${last.lon}`} target="_blank" rel="noopener noreferrer">Open map</a>}
      </div>
      {err ? <div className="glass empty err"><p>{err}</p><button type="button" className="btn sm" onClick={() => setRev(v => v + 1)}>Retry</button></div> : <div ref={el} style={{ height: 300, borderRadius: 16, overflow: "hidden" }} />}
    </div>
  );
}

export interface ControlSpec { key: string; label: string; group: string; levels: string[]; default: string }
const LV_LABEL: Record<string, string> = { hide: "Hide", view: "View", change: "Change", block: "Block", allow: "Allow" };

/** What people may see and change on the device: Hide / View / Change (system rules: Block / Allow), per group. */
export function ControlsMatrix({ catalog, values, inherited, onChange, busy }: {
  catalog: ControlSpec[]; values: Record<string, string>; inherited?: Record<string, string>; busy?: boolean;
  onChange: (patch: Record<string, string>) => void;
}) {
  const groups = useMemo(() => catalog.reduce<Record<string, ControlSpec[]>>((m, c) => ((m[c.group] ||= []).push(c), m), {}), [catalog]);
  return (
    <div className="lx-ctl">
      {Object.entries(groups).map(([g, list]) => (
        <div key={g} style={{ marginBottom: 10 }}>
          <h4 style={{ margin: "8px 0 4px" }}>{g}{g.startsWith("System") && <small className="faint" style={{ fontWeight: 400 }}> · enforced by Android only when NEXUS-GRID is Device Owner</small>}</h4>
          <div className="fl-table-wrap"><table className="t"><tbody>
            {list.map(c => {
              const own = values[c.key] || "";
              const base = inherited?.[c.key] || c.default;
              return (
                <tr key={c.key}>
                  <td>{c.label}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <span className="pm-seg">
                      {inherited && <button type="button" disabled={busy} className={own === "" ? "on" : ""} title={`Same as default: ${LV_LABEL[base] || base}`}
                        onClick={() => onChange({ [c.key]: "" })}>Default · {LV_LABEL[base] || base}</button>}
                      {c.levels.map(l => (
                        <button key={l} type="button" disabled={busy} className={(own || (!inherited ? base : "")) === l ? "on" : ""} onClick={() => onChange({ [c.key]: l })}>{LV_LABEL[l] || l}</button>
                      ))}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody></table></div>
        </div>
      ))}
    </div>
  );
}
