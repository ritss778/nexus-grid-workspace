// Windows Shell & Device Control: PCs that run KILO-Shell + KILO-Shell Agent, their policies (dock, hardware, software),
// enrolment tokens, the emergency exit PIN and the installer. The server decides who may see and change what
// (division scope, console level, top admins for company-wide policy); this screen only hides what it would refuse.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { Icon } from "../components/bits";
import { Badge, Drawer, Modal, Skeleton, Tile, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import "./win-shell.css";
import { DIV } from "../core/divisions";

const Explorer = lazy(() => import("./Explorer"));

type Dev = {
  device_id: string; hostname: string; domain: string; division: string; os: string; agent_ver: string; shell_ver: string; user: string;
  status: string; online: boolean; last_seen: string | null; enrolled_at: string | null; applied: Record<string, unknown>;
  hw: Record<string, unknown>; model: string; ip: string;
};
type Overview = { devices: Dev[]; online: number; may_edit: boolean; top_admin: boolean; divisions: string[]; exit_pin_set: boolean };
type DockApp = { id: string; name: string; kind: "exe" | "rdp" | "url" | "shell"; target: string; args?: string; remove?: boolean };
type Body = { dock?: { apps: DockApp[] }; hardware?: Record<string, unknown>; software?: Record<string, unknown> };
type PolicyRow = { scope: string; key: string; division: string; body: Body; by: string; at: string };
type Policies = { default: Body; division_erp: Record<string, { id: string; name: string; target: string }>; policies: PolicyRow[]; schema: { hardware: Record<string, unknown>; software: Record<string, unknown> } };
type Token = { id: number; division: string; label: string; uses: number; max_uses: number; by: string; expires_at: string; revoked: boolean; at: string };
type Proc = { pid: number; name: string; session: number; mem_mb: number; cpu: number; path: string; title: string; critical: boolean };
type DeviceFull = Dev & { info: Record<string, unknown>; apps: { name: string; version?: string }[]; policy: Body; commands: { id: number; kind: string; state: string; by: string; at: string }[] };

const err = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
};

export default function WinShell() {
  const [view, setView] = useState<"pcs" | "policies" | "enrol" | "setup">("pcs");
  const [o, setO] = useState<Overview | null>(null);
  const [fail, setFail] = useState("");
  const loadSeqRef = useRef(0);
  const load = useCallback(() => {
    const seq = ++loadSeqRef.current;
    return api.get<Overview>("/api/winctl").then(
      d => { if (seq === loadSeqRef.current) { setO(d); setFail(""); } },
      e => { if (seq === loadSeqRef.current) setFail(err(e)); },
    );
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  if (fail && !o) return <div className="glass ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {fail} <button className="btn sm" onClick={load}><Icon name="refresh" size={14} /> Try again</button></div>;
  if (!o) return <Skeleton cards={4} />;
  const views: [typeof view, string, string][] = [["pcs", "PCs", "monitor"], ["policies", "Policies", "sliders"], ...(o.may_edit ? [["enrol", "Enrolment", "key"] as [typeof view, string, string]] : []), ["setup", "Installer & emergency PIN", "download"]];
  return (
    <div className="ws">
      {fail && <div className="glass ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {fail} <button className="btn sm" onClick={load}><Icon name="refresh" size={14} /> Try again</button></div>}
      <div className="seg ws-views" role="tablist" aria-label="Windows Shell">
        {views.map(([k, label, icon]) => (
          <button key={k} role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => setView(k)}><Icon name={icon} size={14} /> {label}</button>
        ))}
      </div>
      {view === "pcs" && <Pcs o={o} reload={load} />}
      {view === "policies" && <PolicyEditor o={o} />}
      {view === "enrol" && o.may_edit && <Enrolment o={o} />}
      {view === "setup" && <Setup o={o} reload={load} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------------ PCs
function Pcs({ o, reload }: { o: Overview; reload: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const shown = o.devices.filter(d => !q || `${d.hostname} ${d.user} ${d.model} ${d.ip}`.toLowerCase().includes(q.toLowerCase()));
  const running = o.devices.filter(d => d.online && d.hw?.shell_running).length;
  const attention = o.devices.filter(d => d.online && ((d.user && !d.hw?.shell_running && !d.hw?.user_exempt) || d.hw?.breakglass)).length;
  return (
    <>
      <div className="ws-tiles">
        <Tile label="PCs enrolled" value={o.devices.length} />
        <Tile label="Online now" value={o.online} tone={o.online ? "ok" : undefined} />
        <Tile label="KILO-Shell running" value={running} tone="info" />
        <Tile label="Need a look" value={attention} tone={attention ? "warn" : undefined} hint="KILO-Shell is not running for a signed-in person, or the emergency exit is open" />
      </div>
      {o.devices.length === 0 ? (
        <div className="glass ws-empty">
          <Icon name="monitor" size={28} />
          <h3>No PCs yet</h3>
          <p className="faint">Install KILO-Shell with an enrolment token and the PC appears here within a minute. See <b>Installer &amp; emergency PIN</b>.</p>
        </div>
      ) : (
        <div className="glass ws-card">
          <div className="ws-row-head">
            <input className="input" placeholder="Search PCs, people, models" value={q} onChange={e => setQ(e.target.value)} aria-label="Search PCs" />
            <button className="btn sm" onClick={reload}><Icon name="refresh" size={14} /> Refresh</button>
          </div>
          <div className="ws-table-wrap">
          <table className="t ws-table">
            <thead><tr><th>PC</th><th>Division</th><th>Signed in</th><th>KILO-Shell</th><th>Version</th><th>Last seen</th></tr></thead>
            <tbody>
              {shown.map(d => (
                <tr key={d.device_id} onClick={() => setSel(d.device_id)} tabIndex={0} onKeyDown={e => e.key === "Enter" && setSel(d.device_id)}>
                  <td><span className={`ws-dot ${d.online ? "on" : ""}`} aria-label={d.online ? "online" : "offline"} /> <b>{d.hostname}</b><div className="faint ws-sub">{d.model || d.os}</div></td>
                  <td>{DIV[d.division] ?? d.division}</td>
                  <td>{d.user || <span className="faint">nobody</span>}{d.hw?.user_exempt ? <> <Badge tone="info">IT</Badge></> : null}</td>
                  <td>{!d.online ? <span className="faint">offline</span> : d.hw?.breakglass ? <Badge tone="crit">Emergency exit open</Badge> : d.hw?.shell_running ? <Badge tone="ok">Running</Badge> : d.user ? <Badge tone="warn">Not running</Badge> : <span className="faint">—</span>}</td>
                  <td className="faint">{d.shell_ver || d.agent_ver || "—"}</td>
                  <td className="faint">{ago(d.last_seen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
      {sel && <DeviceDrawer id={sel} o={o} onClose={() => setSel(null)} reload={reload} />}
    </>
  );
}

function DeviceDrawer({ id, o, onClose, reload }: { id: string; o: Overview; onClose: () => void; reload: () => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<DeviceFull | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [procs, setProcs] = useState<Proc[] | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [files, setFiles] = useState(false);
  const reqRef = useRef(0);
  const get = useCallback(() => {
    const seq = ++reqRef.current;
    setLoadErr("");
    return api.get<DeviceFull>(`/api/winctl/devices/${id}`).then(
      res => { if (seq === reqRef.current) setD(res); },
      e => { if (seq === reqRef.current) { const m = err(e); setLoadErr(m); toast(m); } },
    );
  }, [id, toast]);
  useEffect(() => { setD(null); setProcs(null); setLoadErr(""); void get(); }, [get]);
  const run = async (kind: string, extra: Record<string, unknown> = {}, done?: string): Promise<boolean> => {
    setBusy(kind);
    try {
      const r = await api.post<{ data: { items?: Proc[] } }>(`/api/winctl/devices/${id}/command`, { kind, ...extra });
      if (kind === "processes") setProcs(r.data?.items || []);
      if (done) toast(done);
      if (kind === "kill") await run("processes");
      return true;
    } catch (e) { toast(err(e)); return false; } finally { setBusy(""); }
  };
  const revoke = async () => {
    if (!d || busy || !(await uiConfirm({ title: `Remove ${d.hostname}?`, text: "The PC loses its connection to the dashboard. To bring it back, install again with a new enrolment token.", danger: true, confirmLabel: "Remove PC" }))) return;
    setBusy("revoke");
    try { await api.post(`/api/winctl/devices/${id}/revoke`); toast(`${d.hostname} removed.`); reload(); onClose(); } catch (e) { toast(err(e)); } finally { setBusy(""); }
  };
  const move = async (division: string) => {
    if (!d || busy || division === d.division) return;
    if (!(await uiConfirm({ title: `Move ${d.hostname} to ${DIV[division]}?`, text: "Its division policy and ERP shortcut change at once, and only that division's IT can see it afterwards." }))) return;
    setBusy("move");
    try { await api.put(`/api/winctl/devices/${id}/division`, { division }); toast("Moved."); void get(); reload(); } catch (e) { toast(err(e)); } finally { setBusy(""); }
  };
  const info = (d?.info || {}) as Record<string, unknown>;
  const hw = (d?.hw || {}) as Record<string, unknown>;
  return (
    <Drawer title={d?.hostname || "PC"} sub={d ? `${DIV[d.division] ?? d.division} · ${d.online ? "online" : "offline, last seen " + ago(d.last_seen)}` : ""} onClose={onClose} wide>
      {loadErr && !d ? <div className="ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {loadErr} <button className="btn sm" onClick={() => void get()}><Icon name="refresh" size={14} /> Try again</button></div> : !d ? <Skeleton rows={6} /> : (
        <div className="ws-drawer">
          <section>
            <h4>This PC</h4>
            <dl className="ws-dl">
              <dt>Model</dt><dd>{String(info.manufacturer || "")} {String(info.model || "")}</dd>
              <dt>Serial</dt><dd>{String(info.serial || "—")}</dd>
              <dt>Windows</dt><dd>{d.os}</dd>
              <dt>Processor</dt><dd>{String(info.cpu || "—")}</dd>
              <dt>Memory</dt><dd>{info.ram_gb ? `${info.ram_gb} GB` : "—"}</dd>
              <dt>Address</dt><dd>{(info.ips as string[] | undefined)?.join(", ") || d.ip || "—"}</dd>
              <dt>Signed in</dt><dd>{d.user || "nobody"}{hw.user_exempt ? " (IT, not restricted)" : ""}</dd>
              <dt>Versions</dt><dd>Agent {d.agent_ver || "—"} · Shell {d.shell_ver || "—"}</dd>
            </dl>
          </section>
          <section>
            <h4>Files</h4>
            {d.online && d.user ? (
              <>
                <p className="faint ws-sub">Desktop, Documents, Downloads, Pictures, Music and Videos of {d.user} on this PC. The C: drive and system folders are never shown.</p>
                <button className="btn sm primary" onClick={() => setFiles(true)}><Icon name="folder" size={14} /> Browse files</button>
              </>
            ) : (
              <p className="faint">{!d.online ? "The PC is offline, so its files can't be opened now." : "Nobody is signed in to this PC, so there are no folders to open."}</p>
            )}
          </section>
          <section>
            <h4>Hardware now</h4>
            <div className="ws-chips">
              {(["wifi", "bluetooth", "usb_storage", "camera", "microphone", "printing", "brightness"] as const).map(k => hw[k] != null && <span key={k} className="ws-chip"><b>{k}</b> {String(hw[k])}</span>)}
              {hw.battery != null && <span className="ws-chip"><b>battery</b> {String(hw.battery)}%</span>}
            </div>
          </section>
          <section>
            <h4>Dock on this PC</h4>
            <div className="ws-chips">{(d.policy?.dock?.apps || []).map(a => <span key={a.id} className="ws-chip"><Icon name={a.kind === "rdp" ? "server" : a.kind === "url" ? "globe" : "app"} size={12} /> {a.name}</span>)}</div>
          </section>
          <section>
            <h4>Actions</h4>
            <div className="ws-actions">
              <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("processes")}><Icon name="activity" size={14} /> Running programs</button>
              <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("refresh", {}, "Asked the PC to report in.")}><Icon name="refresh" size={14} /> Refresh</button>
              {o.may_edit && <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("apply", {}, "Policy sent again.")}><Icon name="sliders" size={14} /> Re-send policy</button>}
              {o.may_edit && <button className="btn sm" disabled={!d.online || !!busy || !d.user} onClick={() => run("lock", {}, "Screen locked.")}><Icon name="lock" size={14} /> Lock screen</button>}
            </div>
            {o.may_edit && d.online && d.user && (
              <div className="ws-row-head">
                <input className="input" maxLength={300} placeholder={`Message to ${d.user}`} value={msg} onChange={e => setMsg(e.target.value)} aria-label="Message" />
                <button className="btn sm primary" disabled={!msg.trim() || !!busy} onClick={async () => { const ok = await run("message", { text: msg.trim() }, "Message shown on the PC."); if (ok) setMsg(""); }}><Icon name="send" size={14} /> Send</button>
              </div>
            )}
          </section>
          {procs && (
            <section>
              <h4>Running programs <span className="faint">({procs.length})</span></h4>
              <div className="ws-scroll">
                <table className="t ws-table">
                  <thead><tr><th>Program</th><th>CPU</th><th>Memory</th><th /></tr></thead>
                  <tbody>{procs.map(p => (
                    <tr key={p.pid}>
                      <td><b>{p.name}</b>{p.title ? <div className="faint ws-sub">{p.title}</div> : null}</td>
                      <td>{p.cpu}%</td><td>{p.mem_mb} MB</td>
                      <td>{o.may_edit && !p.critical && <button className="btn xs danger" disabled={!!busy} onClick={async () => { if (await uiConfirm({ title: `End ${p.name}?`, text: "Unsaved work in that program is lost.", danger: true, confirmLabel: "End program" })) run("kill", { pid: p.pid, name: p.name }, `${p.name} ended.`); }}>End</button>}</td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <section>
            <h4>Recent actions</h4>
            {d.commands.length === 0 ? <p className="faint">None yet.</p> : (
              <ul className="ws-log">{d.commands.slice(0, 8).map(c => <li key={c.id}><b>{c.kind}</b> by {c.by} · {ago(c.at)} · <span className="faint">{c.state}</span></li>)}</ul>
            )}
          </section>
          {o.may_edit && (
            <section className="ws-danger">
              {o.top_admin && (
                <label className="ws-inline">Division
                  <select className="input" disabled={!!busy} value={d.division} onChange={e => move(e.target.value)}>{Object.entries(DIV).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </label>
              )}
              <button className="btn sm danger" disabled={!!busy} onClick={revoke}><Icon name="trash" size={14} /> Remove PC</button>
            </section>
          )}
        </div>
      )}
      {files && d && (
        <Modal title={`Files on ${d.hostname}`} onClose={() => setFiles(false)} width={1320}>
          <p className="ws-files-note"><Icon name="shield" size={14} /> Every folder you open and every file you touch here is written to the audit log.</p>
          <div className="ws-files">
            <Suspense fallback={<Skeleton rows={8} />}>
              <Explorer embedded lockDevice={d.device_id} active />
            </Suspense>
          </div>
        </Modal>
      )}
    </Drawer>
  );
}

// ------------------------------------------------------------------------------------------------------------------ policies
const HW_FIELDS: [string, string, string[]][] = [
  ["wifi", "Wi-Fi", ["user", "on", "off"]], ["bluetooth", "Bluetooth", ["user", "on", "off"]], ["bluetooth_pairing", "Bluetooth pairing", ["allowed", "locked"]],
  ["usb_storage", "USB drives", ["allowed", "readonly", "blocked"]], ["camera", "Camera", ["allowed", "blocked"]], ["microphone", "Microphone", ["allowed", "blocked"]],
  ["printers", "Printing", ["allowed", "blocked"]], ["brightness", "Brightness", ["user", "fixed"]],
];
const HW_NUM: [string, string, number, number][] = [["max_volume", "Highest volume %", 0, 100], ["brightness_value", "Fixed brightness %", 10, 100], ["sleep_minutes", "Sleep after (min, 0 = never)", 0, 600], ["screen_off_minutes", "Screen off after (min)", 0, 600]];
const SW_FIELDS: [string, string, string[]][] = [["kiosk", "Kiosk level", ["off", "standard", "strict"]], ["update_ring", "Windows updates", ["default", "fast", "deferred-30", "deferred-90", "paused"]]];
const SW_BOOL: [string, string][] = [["hide_os_drive", "Hide the C: drive"], ["block_task_manager", "Block Task Manager"], ["block_run", "Block Run (Win+R)"], ["block_cmd", "Block Command Prompt & PowerShell"], ["block_registry", "Block Registry Editor"], ["block_settings", "Block Settings & Control Panel"]];
const LABEL: Record<string, string> = { user: "Person decides", on: "Always on", off: "Always off", allowed: "Allowed", readonly: "Read only", blocked: "Blocked", locked: "Locked", fixed: "Fixed", standard: "Standard", strict: "Strict", default: "Normal", fast: "Early", "deferred-30": "30 days late", "deferred-90": "90 days late", paused: "Paused" };

function PolicyEditor({ o }: { o: Overview }) {
  const { toast } = useApp();
  const [p, setP] = useState<Policies | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [scope, setScope] = useState(o.top_admin ? "default" : "division");
  const [key, setKey] = useState(o.top_admin ? "" : o.divisions[0] ?? "");
  const [body, setBody] = useState<Body>({});
  const [appKeys, setAppKeys] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const appSeqRef = useRef(0);
  const nextAppKey = () => `app-${++appSeqRef.current}`;
  const load = useCallback(() => {
    setLoadErr("");
    return api.get<Policies>("/api/winctl/policies").then(setP, e => { const m = err(e); setLoadErr(m); toast(m); });
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  const row = useMemo(() => p?.policies.find(r => r.scope === scope && r.key === key), [p, scope, key]);
  useEffect(() => {
    const next = JSON.parse(JSON.stringify(row?.body || {})) as Body;
    setBody(next);
    setAppKeys((next.dock?.apps || []).map(() => nextAppKey()));
  }, [row, scope, key]);
  if (loadErr && !p) return <div className="glass ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {loadErr} <button className="btn sm" onClick={() => void load()}><Icon name="refresh" size={14} /> Try again</button></div>;
  if (!p) return <Skeleton rows={6} />;
  const scopes: [string, string][] = [...(o.top_admin ? [["default", "Everyone"] as [string, string]] : []), ["division", "Division"], ...(o.top_admin ? [["group", "AD group"] as [string, string]] : []), ["user", "Person"], ["device", "One PC"]];
  const editable = o.may_edit && (scope !== "default" && scope !== "group" ? !!key : o.top_admin) && (scope === "default" || !!key);
  const setHw = (k: string, v: unknown) => setBody(b => { const h = { ...(b.hardware || {}) }; if (v === "" || v == null) delete h[k]; else h[k] = v; return { ...b, hardware: h }; });
  const setSw = (k: string, v: unknown) => setBody(b => { const s = { ...(b.software || {}) }; if (v === "" || v == null) delete s[k]; else s[k] = v; return { ...b, software: s }; });
  const apps = body.dock?.apps || [];
  const setApps = (a: DockApp[]) => setBody(b => ({ ...b, dock: { apps: a } }));
  const base = (k: string, sect: "hardware" | "software") => String((p.default[sect] || {})[k] ?? p.schema[sect][k]);
  const clean = (b: Body): Body => {
    const out: Body = {};
    if (b.dock?.apps?.length) out.dock = { apps: b.dock.apps.map(a => ({ ...a, id: a.id || a.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") })) };
    if (b.hardware && Object.keys(b.hardware).length) out.hardware = b.hardware;
    if (b.software && Object.keys(b.software).length) out.software = b.software;
    return out;
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await api.put<{ pushed: number }>(`/api/winctl/policies/${scope}?key=${encodeURIComponent(key.trim())}`, clean(body));
      toast(`Saved. Sent to ${r.pushed} online PC${r.pushed === 1 ? "" : "s"}.`); load();
    } catch (e) { toast(err(e)); } finally { setSaving(false); }
  };
  const drop = async () => {
    if (saving || !(await uiConfirm({ title: "Remove this policy level?", text: "The PCs fall back to the levels above it.", danger: true, confirmLabel: "Remove" }))) return;
    setSaving(true);
    try { await api.del(`/api/winctl/policies/${scope}?key=${encodeURIComponent(key.trim())}`); toast("Removed."); load(); } catch (e) { toast(err(e)); } finally { setSaving(false); }
  };
  return (
    <div className="ws-pol">
      <div className="glass ws-card">
        <p className="faint ws-lead">Each level only overrides what it sets: <b>Everyone → Division → AD group → Person → One PC</b>. Leave a setting on <i>inherit</i> to keep the level above.</p>
        <div className="ws-row-head">
          <div className="seg" role="radiogroup" aria-label="Policy level">
            {scopes.map(([k, label]) => <button key={k} className={scope === k ? "on" : ""} onClick={() => { setScope(k); setKey(k === "division" ? o.divisions[0] ?? "" : ""); }}>{label}</button>)}
          </div>
          {scope === "division" && <select className="input" value={key} onChange={e => setKey(e.target.value)} aria-label="Division">{o.divisions.map(d => <option key={d} value={d}>{DIV[d] ?? d}</option>)}</select>}
          {scope === "device" && <select className="input" value={key} onChange={e => setKey(e.target.value)} aria-label="PC"><option value="">Choose a PC</option>{o.devices.map(d => <option key={d.device_id} value={d.device_id}>{d.hostname}</option>)}</select>}
          {(scope === "user" || scope === "group") && <input className="input" value={key} onChange={e => setKey(e.target.value)} placeholder={scope === "user" ? "Username, e.g. jdoe" : "AD group, e.g. sg-sales-accounts"} aria-label={scope === "user" ? "Username" : "AD group"} />}
        </div>
        {row && <p className="faint ws-sub">Last changed by {row.by} · {ago(row.at)}</p>}
        {scope === "division" && p.division_erp[key] && <p className="ws-sub"><Icon name="server" size={13} /> Every {DIV[key]} PC also gets <b>{p.division_erp[key].name}</b> (Remote Desktop to the division's ERP server) on its dock.</p>}
      </div>

      <div className="glass ws-card">
        <h4>Dock apps</h4>
        <p className="faint ws-sub">Apps added here join the ones above. Tick <i>remove</i> to take an inherited app off (use the same id).</p>
        {scope === "default" && <div className="ws-chips">{(p.default.dock?.apps || []).map(a => <span key={a.id} className="ws-chip">{a.name}</span>)}</div>}
        {apps.map((a, i) => (
          <div key={appKeys[i] || `app-fb-${i}`} className="ws-app">
            <input className="input" value={a.name} maxLength={40} placeholder="Name" aria-label="App name" disabled={!editable} onChange={e => setApps(apps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <select className="input" value={a.kind} aria-label="Kind" disabled={!editable} onChange={e => setApps(apps.map((x, j) => (j === i ? { ...x, kind: e.target.value as DockApp["kind"] } : x)))}>
              <option value="exe">Program</option><option value="rdp">Remote Desktop</option><option value="url">Web page</option><option value="shell">KILO-Shell page</option>
            </select>
            <input className="input" value={a.target} maxLength={260} aria-label="Target" disabled={!editable} placeholder={a.kind === "rdp" ? "Server name or IP" : a.kind === "url" ? "https://…" : a.kind === "shell" ? "files, settings, dashboard or snip" : "%ProgramFiles%\\App\\app.exe"} onChange={e => setApps(apps.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))} />
            <label className="ws-inline"><input type="checkbox" checked={!!a.remove} disabled={!editable} onChange={e => setApps(apps.map((x, j) => (j === i ? { ...x, remove: e.target.checked } : x)))} /> remove</label>
            {editable && <button className="btn xs" aria-label="Delete row" onClick={() => { setApps(apps.filter((_, j) => j !== i)); setAppKeys(ks => ks.filter((_, j) => j !== i)); }}><Icon name="x" size={13} /></button>}
          </div>
        ))}
        {editable && <button className="btn sm" onClick={() => { setApps([...apps, { id: "", name: "", kind: "exe", target: "" }]); setAppKeys(ks => [...ks, nextAppKey()]); }}><Icon name="plus" size={14} /> Add app</button>}
      </div>

      <div className="ws-two">
        <div className="glass ws-card">
          <h4>Hardware</h4>
          {HW_FIELDS.map(([k, label, opts]) => (
            <label key={k} className="ws-field">{label}
              <select className="input" value={String(body.hardware?.[k] ?? "")} disabled={!editable} onChange={e => setHw(k, e.target.value)}>
                <option value="">inherit ({LABEL[base(k, "hardware")] ?? base(k, "hardware")})</option>
                {opts.map(v => <option key={v} value={v}>{LABEL[v] ?? v}</option>)}
              </select>
            </label>
          ))}
          {HW_NUM.map(([k, label, min, max]) => (
            <label key={k} className="ws-field">{label}
              <input className="input" type="number" min={min} max={max} placeholder={`inherit (${base(k, "hardware")})`} value={body.hardware?.[k] == null ? "" : String(body.hardware[k])} disabled={!editable}
                onChange={e => setHw(k, e.target.value === "" ? "" : Math.max(min, Math.min(max, Number(e.target.value))))} />
            </label>
          ))}
          <label className="ws-field">Volume lock
            <select className="input" value={body.hardware?.mute_lock == null ? "" : String(body.hardware.mute_lock)} disabled={!editable} onChange={e => setHw("mute_lock", e.target.value === "" ? "" : e.target.value === "true")}>
              <option value="">inherit</option><option value="false">Person can change volume</option><option value="true">Locked</option>
            </select>
          </label>
          <label className="ws-field">Allowed Wi-Fi networks
            <input className="input" disabled={!editable} placeholder="inherit (any) · comma separated" value={((body.hardware?.wifi_allowed_ssids as string[] | undefined) || []).join(", ")}
              onChange={e => setHw("wifi_allowed_ssids", e.target.value.trim() ? e.target.value.split(",").map(s => s.trim()).filter(Boolean).slice(0, 20) : "")} />
          </label>
        </div>
        <div className="glass ws-card">
          <h4>Software & lockdown</h4>
          {SW_FIELDS.map(([k, label, opts]) => (
            <label key={k} className="ws-field">{label}
              <select className="input" value={String(body.software?.[k] ?? "")} disabled={!editable} onChange={e => setSw(k, e.target.value)}>
                <option value="">inherit ({LABEL[base(k, "software")] ?? base(k, "software")})</option>
                {opts.map(v => <option key={v} value={v}>{LABEL[v] ?? v}</option>)}
              </select>
            </label>
          ))}
          {SW_BOOL.map(([k, label]) => (
            <label key={k} className="ws-field">{label}
              <select className="input" value={body.software?.[k] == null ? "" : String(body.software[k])} disabled={!editable} onChange={e => setSw(k, e.target.value === "" ? "" : e.target.value === "true")}>
                <option value="">inherit ({base(k, "software") === "true" ? "yes" : "no"})</option><option value="true">Yes</option><option value="false">No</option>
              </select>
            </label>
          ))}
          <p className="faint ws-sub">IT administrators (Domain Admins, sg-dashboard-admins) are never restricted, whatever is set here.</p>
        </div>
      </div>
      {editable && (
        <div className="ws-save">
          {row && <button className="btn danger" disabled={saving} onClick={drop}><Icon name="trash" size={14} /> Remove this level</button>}
          <button className="btn primary" disabled={saving} onClick={save}><Icon name="check" size={14} /> {saving ? "Saving…" : "Save and send to PCs"}</button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------------ enrolment
function Enrolment({ o }: { o: Overview }) {
  const { toast } = useApp();
  const [items, setItems] = useState<Token[] | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [form, setForm] = useState({ division: o.divisions[0] ?? "", label: "", days: 7, max_uses: 25 });
  const [shown, setShown] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoadErr("");
    return api.get<{ tokens: Token[] }>("/api/winctl/enroll-tokens").then(r => setItems(r.tokens), e => { const m = err(e); setLoadErr(m); toast(m); });
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    if (creating) return;
    setCreating(true);
    try { const r = await api.post<{ token: string }>("/api/winctl/enroll-tokens", form); setShown(r.token); setForm(f => ({ ...f, label: "" })); load(); } catch (e) { toast(err(e)); } finally { setCreating(false); }
  };
  const revoke = async (t: Token) => {
    if (revokingId || !(await uiConfirm({ title: `Stop "${t.label}"?`, text: "PCs already enrolled keep working; new installs with this token are refused.", danger: true, confirmLabel: "Stop token" }))) return;
    setRevokingId(String(t.id));
    try { await api.post(`/api/winctl/enroll-tokens/${t.id}/revoke`); load(); } catch (e) { toast(err(e)); } finally { setRevokingId(null); }
  };
  return (
    <div className="ws-two">
      <div className="glass ws-card">
        <h4>New enrolment token</h4>
        <p className="faint ws-sub">A PC installed with this token joins the division you pick here. It is shown once.</p>
        <label className="ws-field">Division<select className="input" value={form.division} onChange={e => setForm({ ...form, division: e.target.value })}>{o.divisions.map(d => <option key={d} value={d}>{DIV[d] ?? d}</option>)}</select></label>
        <label className="ws-field">Label<input className="input" maxLength={120} placeholder="e.g. London office PCs, December" value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} /></label>
        <label className="ws-field">Valid for (days)<input className="input" type="number" min={1} max={90} value={form.days} onChange={e => setForm({ ...form, days: Math.max(1, Math.min(90, Number(e.target.value) || 1)) })} /></label>
        <label className="ws-field">Number of PCs<input className="input" type="number" min={1} max={2000} value={form.max_uses} onChange={e => setForm({ ...form, max_uses: Math.max(1, Math.min(2000, Number(e.target.value) || 1)) })} /></label>
        <button className="btn primary" disabled={creating || form.label.trim().length < 2} onClick={create}><Icon name="key" size={14} /> {creating ? "Creating…" : "Create token"}</button>
      </div>
      <div className="glass ws-card">
        <h4>Tokens</h4>
        {loadErr && !items ? <div className="ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {loadErr} <button className="btn sm" onClick={() => void load()}><Icon name="refresh" size={14} /> Try again</button></div> : !items ? <Skeleton rows={3} /> : items.length === 0 ? <p className="faint">None yet.</p> : (
          <div className="ws-table-wrap">
          <table className="t ws-table">
            <thead><tr><th>Label</th><th>Division</th><th>Used</th><th>Expires</th><th /></tr></thead>
            <tbody>{items.map(t => {
              const dead = t.revoked || new Date(t.expires_at) < new Date() || t.uses >= t.max_uses;
              return (
                <tr key={t.id} className={dead ? "ws-dead" : ""}>
                  <td><b>{t.label}</b><div className="faint ws-sub">by {t.by}</div></td>
                  <td>{DIV[t.division] ?? t.division}</td><td>{t.uses} / {t.max_uses}</td>
                  <td>{t.revoked ? <Badge>stopped</Badge> : new Date(t.expires_at).toLocaleDateString()}</td>
                  <td>{!dead && <button className="btn xs danger" disabled={!!revokingId} onClick={() => revoke(t)}>Stop</button>}</td>
                </tr>
              );
            })}</tbody>
          </table>
          </div>
        )}
      </div>
      {shown && (
        <Modal title="Enrolment token" onClose={() => setShown(null)} footer={<button className="btn primary" onClick={() => setShown(null)}>Done</button>}>
          <p>Copy it now: it is not shown again.</p>
          <div className="ws-secret"><code>{shown}</code><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(shown).then(() => toast("Copied."), () => toast("Copy failed.")); }}><Icon name="copy" size={14} /> Copy</button></div>
          <p className="faint ws-sub">Install: <code>msiexec /i NexusShell.msi ENROLLTOKEN=&lt;token&gt; /qn</code></p>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------------ installer & PIN
function Setup({ o, reload }: { o: Overview; reload: () => void }) {
  const { toast } = useApp();
  const [dl, setDl] = useState<{ msi: { file?: string; version?: string; sha256?: string; size?: number; built?: string }; url: string; sysvol: string; install: string } | null>(null);
  const [pin, setPin] = useState(""), [pin2, setPin2] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { api.get<typeof dl>("/api/winctl/downloads").then(setDl, () => setDl({ msi: {}, url: "", sysvol: "", install: "" })); }, []);
  const strong = pin.length >= 10;
  const rotate = async () => {
    if (pin !== pin2) { toast("The two entries don't match."); return; }
    if (!(await uiConfirm({ title: "Change the emergency PIN?", text: "Every KILO-Shell PC gets the new PIN within seconds. The old one stops working." }))) return;
    setBusy(true);
    try {
      const r = await api.post<{ pushed: number; weak: boolean }>("/api/winctl/exit-pin", { pin });
      toast(r.weak ? "PIN changed. It is short: use 10 or more characters for real PCs." : `PIN changed and sent to ${r.pushed} PC${r.pushed === 1 ? "" : "s"}.`);
      setPin(""); setPin2(""); reload();
    } catch (e) { toast(err(e)); } finally { setBusy(false); }
  };
  return (
    <div className="ws-two">
      <div className="glass ws-card">
        <h4>KILO-Shell installer</h4>
        {!dl ? <Skeleton rows={3} /> : !dl.msi.file ? <p className="faint">No installer has been published yet.</p> : (
          <>
            <dl className="ws-dl">
              <dt>Version</dt><dd>{dl.msi.version}</dd>
              <dt>Size</dt><dd>{dl.msi.size ? `${(dl.msi.size / 1048576).toFixed(1)} MB` : "—"}</dd>
              <dt>Built</dt><dd>{dl.msi.built ? new Date(dl.msi.built).toLocaleString() : "—"}</dd>
              <dt>SHA-256</dt><dd><code className="ws-hash">{dl.msi.sha256}</code></dd>
            </dl>
            <a className="btn primary" href={dl.url} download><Icon name="download" size={14} /> Download {dl.msi.file}</a>
            <p className="faint ws-sub">Also on the domain: <code>{dl.sysvol}</code></p>
            <p className="faint ws-sub">Silent install: <code>{dl.install}</code></p>
            <p className="faint ws-sub">Group Policy installs it automatically on PCs in the <b>Test-Shell</b> OU only.</p>
          </>
        )}
      </div>
      <div className="glass ws-card">
        <h4>Emergency exit</h4>
        <p className="ws-sub">On a KILO-Shell PC, <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> asks for this PIN, then opens File Explorer, Task Manager or an admin PowerShell for 15 minutes. Every use is in the audit log and you get a notification.</p>
        <p className="ws-sub">{o.exit_pin_set ? <Badge tone="ok">PIN is set</Badge> : <Badge tone="warn">No PIN set: the emergency exit is off</Badge>}</p>
        <p className="faint ws-sub">Only a salted hash is stored. PCs keep the hash where only Windows and administrators can read it; 5 wrong tries lock it for 15 minutes.</p>
        {o.top_admin && (
          <>
            <label className="ws-field">New PIN or passphrase<input className="input" type="password" autoComplete="new-password" maxLength={64} value={pin} onChange={e => setPin(e.target.value)} /></label>
            <label className="ws-field">Again<input className="input" type="password" autoComplete="new-password" maxLength={64} value={pin2} onChange={e => setPin2(e.target.value)} /></label>
            {pin && !strong && <p className="ws-warn"><Icon name="alert-triangle" size={13} /> Short PINs can be guessed by anyone with admin rights on a PC. Use 10 or more characters.</p>}
            <button className="btn primary" disabled={busy || pin.length < 6 || !/^[0-9A-Za-z!@#$%*+=._-]+$/.test(pin)} onClick={rotate}><Icon name="key" size={14} /> Change PIN</button>
          </>
        )}
      </div>
    </div>
  );
}
