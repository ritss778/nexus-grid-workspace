// NEXUS-GRID-MDM console: our own Android MDM in one place — devices, live map & routes, profiles (policies), enrolment,
// plus each phone's full information and its files. No camera or microphone control, by design.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { Icon } from "../../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../../components/ui";
import { useApp } from "../../store";

const LauncherDevices = lazy(() => import("./LauncherDevices"));
const MapPage = lazy(() => import("./LauncherMdm").then(m => ({ default: m.MapPage })));
const EnrolPage = lazy(() => import("./LauncherMdm").then(m => ({ default: m.EnrolPage })));
const enc = encodeURIComponent;
const bytes = (n?: number) => { if (n == null || n < 0) return "—"; let v = n, i = 0; const u = ["B", "KB", "MB", "GB", "TB"]; while (v >= 1024 && i < 4) { v /= 1024; i++; } return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; };
const PERM_LABEL: Record<string, string> = {
  allow_wifi: "May change Wi-Fi", allow_bluetooth: "May change Bluetooth", allow_brightness: "May change brightness", allow_volume: "May change volume",
  allow_rotation: "May change rotation", allow_flashlight: "May use the torch", allow_apps: "May open the full app list", allow_settings: "May open Android Settings",
  allow_hotspot: "May use hotspot", allow_location: "May switch location", block_system_panel: "Block the pull-down quick settings",
};

const TABS = [
  { key: "devices", label: "Devices", icon: "smartphone" },
  { key: "map", label: "World map & routes", icon: "pin" },
  { key: "profiles", label: "Profiles", icon: "layers" },
  { key: "enrol", label: "Enrol (QR)", icon: "qr" },
] as const;

export default function NexusMdm({ level }: { level: string }) {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("v") || "devices";
  const set = (v: string) => { const n = new URLSearchParams(sp); n.set("v", v); setSp(n, { replace: true }); };
  return (
    <div className="page cpage gmdm" style={{ ["--c1" as string]: "#5cf08a", ["--c2" as string]: "#0a84ff" }}>
      <PageHeader title="NEXUS-GRID-MDM" sub={<>Our own Android MDM · devices, world map, routes, profiles, screen, files · <span className={`pill lv-${level}`}>{level}</span></>} icon="smartphone" color={["#5cf08a", "#0a84ff"]} />
      <nav className="ctabs anim-in" aria-label="NEXUS-GRID-MDM sections">
        {TABS.map(t => <button key={t.key} className={tab === t.key ? "on" : ""} onClick={() => set(t.key)}><Icon name={t.icon} size={16} /><span>{t.label}</span></button>)}
      </nav>
      <div className="gmdm-in">
        <Suspense fallback={<Skeleton cards={4} />}>
          {tab === "devices" && <LauncherDevices />}
          {tab === "map" && <MapPage />}
          {tab === "profiles" && <Profiles canEdit={level === "full" || level === "modify"} />}
          {tab === "enrol" && <><EnrolPage /><SetupLog /></>}
        </Suspense>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ profiles (policies)
type Prof = { name: string; description?: string; kiosk_mode?: boolean; admin_pin?: string; pin_set?: boolean; permissions?: Record<string, boolean>; app_mode?: string;
  app_rules?: Record<string, string>; track_location?: boolean; location_interval?: number; track_seconds?: number; hide_status_bar?: boolean; remote_control?: boolean; devices?: number };

function Profiles({ canEdit }: { canEdit: boolean }) {
  const { toast } = useApp();
  const [d, setD] = useState<{ profiles: Prof[]; permission_keys: string[] } | null>(null);
  const [edit, setEdit] = useState<Prof | null>(null);
  const load = useCallback(() => api.get<{ profiles: Prof[]; permission_keys: string[] }>("/api/launcher/profiles").then(setD).catch(e => toast((e as Error).message)), [toast]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Skeleton cards={4} />;
  return (
    <section className="panel glass">
      <header><h2>Profiles</h2><small>A profile is a full set of rules. Give a device a profile on its card (Devices tab) or in an enrolment QR. Editing a profile updates every device on it.</small>
        {canEdit && <button className="btn sm primary" onClick={() => setEdit({ name: "", app_mode: "all", track_location: true, location_interval: 15, track_seconds: 30, remote_control: true, permissions: {} })}><Icon name="plus" size={14} />New profile</button>}</header>
      <div className="cards">
        {d.profiles.map(p => (
          <article key={p.name} className="card glass" style={{ padding: 14 }}>
            <h3 style={{ margin: 0 }}>{p.name} <small className="faint">· {p.devices || 0} device(s)</small></h3>
            <p className="faint" style={{ margin: "4px 0 8px" }}>{p.description || "—"}</p>
            <div className="row-flex" style={{ flexWrap: "wrap", gap: 6 }}>
              <span className="pill">{p.kiosk_mode ? "Kiosk" : "Normal"}</span>
              <span className="pill">{p.app_mode === "allowlist" ? "Only allowed apps" : "All apps"}</span>
              {p.hide_status_bar && <span className="pill">Status bar hidden</span>}
              {p.track_location && <span className="pill">Location every {p.location_interval} min</span>}
              {p.remote_control && <span className="pill">Remote control</span>}
              {p.pin_set && <span className="pill">Own PIN</span>}
            </div>
            {canEdit && <div className="row-flex" style={{ marginTop: 10, gap: 6 }}>
              <button className="btn sm" onClick={() => setEdit(p)}><Icon name="edit" size={13} />Edit</button>
              <button className="btn sm" onClick={async () => { const n = await uiPrompt({ title: `Copy ${p.name}`, label: "Name of the new profile", confirmLabel: "Copy" }); if (n?.trim()) setEdit({ ...p, name: n.trim(), devices: 0 }); }}>Duplicate</button>
              <button className="btn sm danger" onClick={async () => { if (await uiConfirm({ title: `Delete profile ${p.name}?`, text: "Devices must be moved off it first.", danger: true })) api.del(`/api/launcher/profiles/${enc(p.name)}`).then(() => { toast("Deleted"); load(); }).catch(e => toast((e as Error).message)); }}>Delete</button>
            </div>}
          </article>
        ))}
      </div>
      {edit && <ProfileForm p={edit} keys={d.permission_keys} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </section>
  );
}

function ProfileForm({ p, keys, onClose, onSaved }: { p: Prof; keys: string[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp();
  const isNew = !p.devices && !p.description && !p.pin_set && p.name === "";
  const [f, setF] = useState<Prof>({ ...p, admin_pin: "" });
  const [rules, setRules] = useState(Object.entries(p.app_rules || {}).map(([k, v]) => `${k}=${v}`).join("\n"));
  const [busy, setBusy] = useState(false);
  const b = (k: keyof Prof, label: string) => <label className="chk"><input type="checkbox" checked={!!f[k]} onChange={e => setF({ ...f, [k]: e.target.checked })} /> {label}</label>;
  const save = async () => {
    setBusy(true);
    const app_rules: Record<string, string> = {};
    rules.split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(x => { const [k, v] = x.split("="); if (k && v) app_rules[k.trim()] = v.trim(); });
    try {
      const r = await api.put<{ message: string }>("/api/launcher/profiles", { name: f.name, description: f.description || "", kiosk_mode: !!f.kiosk_mode, admin_pin: f.admin_pin || "",
        permissions: f.permissions || {}, app_mode: f.app_mode || "all", app_rules, track_location: !!f.track_location, location_interval: Number(f.location_interval) || 15,
        track_seconds: Number(f.track_seconds) || 30, hide_status_bar: !!f.hide_status_bar, remote_control: !!f.remote_control });
      toast(r.message); onSaved();
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  return (
    <Modal title={isNew ? "New profile" : `Profile ${p.name}`} onClose={onClose} width={640}
      footer={<div className="row-flex"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(f.name)} onClick={save}>Save</button></div>}>
      <div className="form">
        <label>Name<input value={f.name} disabled={!!p.name && !isNew && (p.devices || 0) > 0} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label>Description<input value={f.description || ""} onChange={e => setF({ ...f, description: e.target.value })} /></label>
        <h4>Screen</h4>
        {b("kiosk_mode", "Kiosk: lock the phone to NEXUS-GRID (PIN to exit)")}
        {b("hide_status_bar", "Hide the status bar, notifications and quick settings")}
        <label>Kiosk exit PIN (digits; blank = keep / use the default)<input inputMode="numeric" value={f.admin_pin || ""} onChange={e => setF({ ...f, admin_pin: e.target.value.replace(/\D/g, "").slice(0, 12) })} /></label>
        <h4>Apps</h4>
        <label>Which apps the user sees<select value={f.app_mode || "all"} onChange={e => setF({ ...f, app_mode: e.target.value })}><option value="all">All apps (minus hidden ones)</option><option value="allowlist">Only the apps listed as show</option></select></label>
        <label>App rules — one per line: package=show | hide | block | remove<textarea rows={5} value={rules} onChange={e => setRules(e.target.value)} placeholder={"com.android.chrome=show\ncom.google.android.youtube=block"} /></label>
        <h4>What the user may change</h4>
        {keys.map(k => <label key={k} className="chk"><input type="checkbox" checked={f.permissions?.[k] ?? (k !== "allow_settings" && k !== "allow_hotspot" && k !== "block_system_panel")}
          onChange={e => setF({ ...f, permissions: { ...(f.permissions || {}), [k]: e.target.checked } })} /> {PERM_LABEL[k] || k}</label>)}
        <h4>Location & remote</h4>
        {b("track_location", "Share location (map, history and routes)")}
        <label>Position every (minutes, in the background)<input type="number" min={5} max={1440} value={f.location_interval || 15} onChange={e => setF({ ...f, location_interval: Number(e.target.value) })} /></label>
        <label>While moving, every (seconds)<input type="number" min={5} max={900} value={f.track_seconds || 30} onChange={e => setF({ ...f, track_seconds: Number(e.target.value) })} /></label>
        {b("remote_control", "IT may tap and type during a screen share (the phone always shows it)")}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ per device: profile, info, files
export function DeviceMdmExtras({ id, name, profile }: { id: string; name: string; profile?: string }) {
  const { toast, me } = useApp();
  const [profs, setProfs] = useState<string[]>([]);
  const [cur, setCur] = useState(profile || "");
  const [show, setShow] = useState<"" | "info" | "files">("");
  useEffect(() => { api.get<{ profiles: Prof[] }>("/api/launcher/profiles").then(d => setProfs(d.profiles.map(p => p.name))).catch(() => undefined); }, []);
  const move = async (p: string) => {
    if (!p || p === cur) return;
    if (!(await uiConfirm({ title: `Move ${name} to ${p}?`, text: "Its rules are replaced by the profile's. The phone updates at its next sync.", confirmLabel: "Move" }))) return;
    try { const r = await api.post<{ message: string }>(`/api/launcher/devices/${enc(id)}/profile`, { profile: p }); setCur(p); toast(r.message);
      api.post(`/api/launcher/devices/${enc(id)}/command`, { op: "sync" }).catch(() => undefined); }
    catch (e) { toast((e as Error).message); }
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8, alignItems: "center" }}>
      <label className="faint" style={{ display: "flex", gap: 6, alignItems: "center" }}>Profile
        <select value={cur} onChange={e => move(e.target.value)}><option value="">— custom —</option>{profs.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
      <button className="btn sm" onClick={() => setShow("info")}><Icon name="info" size={13} />Device info</button>
      <button className="btn sm" onClick={() => setShow("files")}><Icon name="folder" size={13} />Files</button>
      {show === "info" && <InfoModal id={id} name={name} onClose={() => setShow("")} />}
      {show === "files" && <FilesModal id={id} name={name} canWrite={!!me.user.superadmin} onClose={() => setShow("")} />}
    </div>
  );
}

function InfoModal({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [d, setD] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.get<Record<string, unknown>>(`/api/launcher/devices/${enc(id)}/info`).then(setD).catch(e => setErr((e as Error).message)); }, [id]);
  const v = (k: string) => d?.[k];
  const yes = (k: string) => (v(k) === true ? "Yes" : v(k) === false ? "No" : "—");
  const rows: [string, string][] = d ? [
    ["Model", `${v("manufacturer")} ${v("model")}`], ["Android", `${v("android")} (SDK ${v("sdk")}) · patch ${v("security_patch")}`], ["Build", String(v("build") || "—")],
    ["Serial", String(v("serial") || "—")], ["Android ID", String(v("android_id") || "—")], ["NEXUS-GRID app", String(v("nexus_version") || "—")],
    ["Managed (device owner)", yes("device_owner")], ["Kiosk on", yes("kiosk")], ["Remote control service", yes("control_service")], ["All files access", yes("files_access")],
    ["Battery", `${v("battery_pct")}%${v("charging") ? " · charging" : ""} · ${v("battery_temp_c")} °C · ${v("battery_health")}`],
    ["Storage", `${bytes(v("storage_free") as number)} free of ${bytes(v("storage_total") as number)}`], ["Memory", `${bytes(v("ram_free") as number)} free of ${bytes(v("ram_total") as number)}`],
    ["Screen on", yes("screen_on")], ["Battery saver", yes("power_saver")], ["Up since", v("uptime_s") ? `${Math.round(Number(v("uptime_s")) / 3600)} h` : "—"],
    ["Network", String(v("network") || "—")], ["Wi-Fi", `${yes("wifi_on")}${v("wifi_ssid") ? ` · ${v("wifi_ssid")} · ${v("wifi_rssi")} dBm · ${v("wifi_link_mbps")} Mbps` : ""}`],
    ["IP addresses", ((v("ip") as string[]) || []).join(", ") || "—"], ["Mobile carrier", `${v("carrier") || "—"} ${v("sim_country") ? `(${String(v("sim_country")).toUpperCase()})` : ""}${v("roaming") ? " · roaming" : ""}`],
    ["Airplane mode", yes("airplane")], ["Bluetooth", yes("bluetooth_on")], ["Location", yes("location_on")], ["Apps", `${v("apps_user")} installed by users · ${v("apps_total")} total`],
  ] : [];
  return (
    <Modal title={`Device info · ${name}`} onClose={onClose} width={640}>
      {err ? <div className="glass empty err">{err}</div> : !d ? <Skeleton cards={2} /> :
        <div className="kvgrid">{rows.map(([k, x]) => <div key={k}><span>{k}</span><b>{x}</b></div>)}</div>}
    </Modal>
  );
}

type FItem = { name: string; dir: boolean; size: number; modified: number };
function FilesModal({ id, name, canWrite, onClose }: { id: string; name: string; canWrite: boolean; onClose: () => void }) {
  const { toast } = useApp();
  const [path, setPath] = useState("/");
  const [d, setD] = useState<{ path: string; items: FItem[]; free?: number; total?: number } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ path: string; text: string } | null>(null);
  const up = useRef<HTMLInputElement>(null);
  const call = useCallback(<T,>(body: Record<string, string>) => api.post<T>(`/api/launcher/devices/${enc(id)}/files`, body), [id]);
  const load = useCallback((p: string) => { setErr(""); setD(null); call<{ path: string; items: FItem[]; free?: number; total?: number }>({ op: "list", path: p }).then(x => { setD(x); setPath(x.path || p); }).catch(e => setErr((e as Error).message)); }, [call]);
  useEffect(() => { load("/"); }, [load]);
  const join = (n: string) => (path.endsWith("/") ? path : path + "/") + n;
  const parts = path.split("/").filter(Boolean);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); load(path); } catch (e) { toast((e as Error).message); } setBusy(false); };
  const download = async (it: FItem) => {
    setBusy(true);
    try {
      const r = await call<{ data: string; name: string }>({ op: "read", path: join(it.name) });
      const bin = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bin])); a.download = it.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const openText = async (it: FItem) => {
    setBusy(true);
    try { const r = await call<{ data: string }>({ op: "read", path: join(it.name) }); setEditing({ path: join(it.name), text: new TextDecoder().decode(Uint8Array.from(atob(r.data), c => c.charCodeAt(0))) }); }
    catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const toB64 = (buf: ArrayBuffer) => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const isText = (n: string) => /\.(txt|log|json|xml|csv|md|ini|conf|cfg|properties|html?|js|css|yml|yaml)$/i.test(n);
  return (
    <Modal title={`Files · ${name}`} onClose={onClose} width={820}
      footer={<span className="faint">The phone shows a notice when IT opens its files. {canWrite ? "Every change is logged." : "Only the superadmin can change files."}</span>}>
      <div className="row-flex" style={{ flexWrap: "wrap", gap: 6, marginBottom: 10, alignItems: "center" }}>
        <button className="btn sm" disabled={path === "/"} onClick={() => load(parts.length > 1 ? "/" + parts.slice(0, -1).join("/") : "/")}><Icon name="arrow-left" size={13} />Up</button>
        <button className="btn sm" onClick={() => load("/")}>Phone storage</button>
        {parts.map((p, i) => <button key={i} className="btn sm ghost" onClick={() => load("/" + parts.slice(0, i + 1).join("/"))}>/ {p}</button>)}
        <span style={{ flex: 1 }} />
        {d?.total ? <small className="faint">{bytes(d.free)} free of {bytes(d.total)}</small> : null}
        <button className="btn sm" onClick={() => load(path)}><Icon name="refresh" size={13} />Refresh</button>
        {canWrite && <>
          <button className="btn sm" disabled={busy} onClick={async () => { const n = await uiPrompt({ title: "New folder", label: "Folder name", confirmLabel: "Create" }); if (n?.trim()) run(() => call({ op: "mkdir", path: join(n.trim()) }), "Folder created"); }}><Icon name="plus" size={13} />Folder</button>
          <button className="btn sm primary" disabled={busy} onClick={() => up.current?.click()}><Icon name="upload" size={13} />Upload</button>
          <input ref={up} type="file" hidden onChange={async e => { const fl = e.target.files?.[0]; e.target.value = ""; if (!fl) return; if (fl.size > 10 * 1024 * 1024) { toast("Max 10 MB per file"); return; }
            run(async () => call({ op: "write", path: join(fl.name), data: toB64(await fl.arrayBuffer()) }), `${fl.name} uploaded`); }} />
        </>}
      </div>
      {err ? <div className="glass empty err">{err}</div> : !d ? <Skeleton cards={3} /> : !d.items.length ? <div className="glass empty">Empty folder</div> :
        <div className="mini-table" style={{ maxHeight: "55vh", overflow: "auto" }}>
          {d.items.map(it => (
            <div key={it.name} style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 4px", borderBottom: "1px solid var(--line, #8882)" }}>
              <Icon name={it.dir ? "folder" : "file"} size={15} />
              <button className="linkish" style={{ flex: 1, textAlign: "left", background: "none", border: 0, color: "inherit", cursor: "pointer" }} onClick={() => (it.dir ? load(join(it.name)) : download(it))}>{it.name}</button>
              <small className="faint" style={{ width: 80, textAlign: "right" }}>{it.dir ? "" : bytes(it.size)}</small>
              <small className="faint" style={{ width: 130 }}>{it.modified ? new Date(it.modified * 1000).toLocaleString([], { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}</small>
              {!it.dir && <button className="btn sm ghost" disabled={busy} onClick={() => download(it)} title="Download"><Icon name="download" size={13} /></button>}
              {canWrite && !it.dir && isText(it.name) && it.size < 1024 * 1024 && <button className="btn sm ghost" disabled={busy} onClick={() => openText(it)} title="Edit"><Icon name="edit" size={13} /></button>}
              {canWrite && <button className="btn sm ghost" disabled={busy} title="Rename" onClick={async () => { const n = await uiPrompt({ title: `Rename ${it.name}`, label: "New name", defaultValue: it.name, confirmLabel: "Rename" }); if (n?.trim() && n.trim() !== it.name) run(() => call({ op: "rename", path: join(it.name), to: join(n.trim()) }), "Renamed"); }}>Aa</button>}
              {canWrite && <button className="btn sm ghost danger" disabled={busy} title="Delete" onClick={async () => { if (await uiConfirm({ title: `Delete ${it.name}?`, text: it.dir ? "The folder and everything in it is deleted from the phone." : "The file is deleted from the phone.", danger: true })) run(() => call({ op: "delete", path: join(it.name) }), "Deleted"); }}><Icon name="trash" size={13} /></button>}
            </div>
          ))}
        </div>}
      {editing && <Modal title={`Edit ${editing.path}`} onClose={() => setEditing(null)} width={760}
        footer={<div className="row-flex"><button className="btn" onClick={() => setEditing(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => run(async () => { await call({ op: "write", path: editing.path, data: toB64(new TextEncoder().encode(editing.text).buffer as ArrayBuffer) }); setEditing(null); }, "Saved on the phone")}>Save to phone</button></div>}>
        <textarea style={{ width: "100%", minHeight: "50vh", fontFamily: "ui-monospace, monospace", fontSize: 13 }} value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} />
      </Modal>}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ what phones report while they set up from a QR
function SetupLog() {
  const [d, setD] = useState<{ t: number; stage: string; model: string; sdk: number; version: string; error: string }[] | null>(null);
  useEffect(() => {
    const go = () => api.get<{ items: typeof d }>("/api/launcher/provision-log").then(x => setD(x.items || [])).catch(() => setD([]));
    go(); const t = setInterval(go, 5000); return () => clearInterval(t);
  }, []);
  const NAMES: Record<string, string> = { mode: "NEXUS-GRID installed, chose 'company device'", compliance: "NEXUS-GRID is setting the phone up", "setup-owner": "Problem granting permissions", enrol: "Problem registering with the server",
    "apply-owner": "Problem applying the policy", services: "Problem starting services", done: "Setup finished", crash: "NEXUS-GRID crashed during setup", "mode-error": "Problem choosing the setup mode", "keep-extras": "Problem reading the QR data" };
  return (
    <section className="panel glass" style={{ marginTop: 12 }}>
      <header><h2>Setup log</h2><small>Live steps from phones being set up with a QR (since the last server restart). Nothing here after a scan means Android stopped before NEXUS-GRID started (download, signature or the phone's security check).</small></header>
      {!d ? <Skeleton cards={1} /> : !d.length ? <div className="glass empty">No setup attempts yet.</div> :
        <div className="mini-table">{d.map((x, i) => <div key={i} style={{ padding: "6px 4px", borderBottom: "1px solid #8882" }}>
          <b>{new Date(x.t * 1000).toLocaleTimeString()}</b> · {x.model} (Android SDK {x.sdk}, NEXUS-GRID {x.version}) · <span className={x.error ? "bad" : "ok"}>{NAMES[x.stage] || x.stage}</span>
          {x.error && <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, margin: "4px 0 0" }}>{x.error}</pre>}</div>)}</div>}
    </section>
  );
}
