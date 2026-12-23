import { Link } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { api, BASE } from "../../api";
import { ago, Icon } from "../../components/bits";
import { Badge, PageHeader, Skeleton, uiConfirm } from "../../components/ui";
import { useApp } from "../../store";
import { DeviceRemote, divisionLabel, divisionList, PersonPicker } from "./LauncherMdm";
import { DeviceMdmExtras } from "./NexusMdm";
import { AppRules, ControlsMatrix, LocationMap, RequiredApps, type ControlSpec, type InvApp, type Loc, type ReqApp } from "./LauncherExtras";

interface Perms {
  allow_wifi: boolean;
  allow_bluetooth: boolean;
  allow_brightness: boolean;
  allow_volume: boolean;
  allow_rotation: boolean;
  allow_flashlight: boolean;
  allow_apps: boolean;
  allow_settings: boolean;
  allow_hotspot?: boolean;
  allow_location?: boolean;
  block_system_panel?: boolean;
}

interface Policy {
  kiosk_mode: boolean;
  admin_pin: string;
  permissions: Perms;
  app_mode?: string;
  app_rules?: Record<string, string>;
  required_apps?: ReqApp[];
  track_location?: boolean;
  location_interval?: number;
  track_seconds?: number;
  hide_status_bar?: boolean;
  remote_control?: boolean;
  controls?: Record<string, string>;
}

interface LauncherDevice {
  device_id: string;
  label: string;
  manufacturer?: string;
  model?: string;
  os_version?: string;
  app_version?: string;
  battery?: number;
  wifi_ssid?: string;
  is_device_owner?: boolean;
  is_default_launcher?: boolean;
  first_seen?: number;
  last_seen?: number;
  kiosk_mode: boolean;
  admin_pin: string;
  permissions: Perms;
  app_mode?: string;
  app_rules?: Record<string, string>;
  required_apps?: ReqApp[];
  track_location?: boolean;
  location_interval?: number;
  track_seconds?: number;
  hide_status_bar?: boolean;
  remote_control?: boolean;
  serial?: string;
  enrolled_by?: string;
  username?: string;
  division?: string;
  inventory?: InvApp[];
  controls?: Record<string, string>;
  mdm?: string;
  inventory_at?: number;
  last_location?: Loc;
}

export default function LauncherDevices() {
  const { toast } = useApp();
  const [devices, setDevices] = useState<LauncherDevice[] | null>(null);
  const [defaults, setDefaults] = useState<Policy | null>(null);
  const [apkReady, setApkReady] = useState(false);
  const [hmdmReady, setHmdmReady] = useState(false);
  const [catalog, setCatalog] = useState<ControlSpec[]>([]);
  useEffect(() => { api.get<{ controls: ControlSpec[] }>("/api/launcher/catalog").then(d => setCatalog(Array.isArray(d.controls) ? d.controls : [])).catch(() => undefined); }, []);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [divFilter, setDivFilter] = useState("all");

  const load = useCallback(() => {
    api.get<{ devices: LauncherDevice[]; defaults: Policy; apk_ready: boolean; apk_hmdm_ready?: boolean }>("/api/launcher/devices")
      .then(r => {
        setDevices(r.devices || []);
        setDefaults(r.defaults);
        setApkReady(!!r.apk_ready);
        setHmdmReady(!!r.apk_hmdm_ready);
        setErr("");
      })
      .catch(e => setErr((e as Error).message));
  }, []);

  useEffect(() => { load(); }, [load]);

  const updateDevice = async (dev: LauncherDevice, patch: Partial<LauncherDevice> & Record<string, unknown>) => {
    setBusy(dev.device_id);
    try {
      await api.put(`/api/launcher/devices/${encodeURIComponent(dev.device_id)}`, patch);
      toast(`Updated ${dev.label || dev.device_id}`);
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const togglePerm = (dev: LauncherDevice, k: keyof Perms) => {
    updateDevice(dev, { permissions: { ...dev.permissions, [k]: !dev.permissions[k] } });
  };

  const updateDefaults = async (patch: Partial<Policy> & Record<string, unknown>) => {
    setBusy("defaults");
    try {
      await api.put("/api/launcher/defaults", patch);
      toast("Saved default launcher policy");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const removeDevice = async (dev: LauncherDevice) => {
    if (!(await uiConfirm({ title: "Remove device", text: `Remove ${dev.label || dev.device_id} from the list?`, danger: true, confirmLabel: "Remove" }))) return;
    setBusy(dev.device_id);
    try {
      await api.del(`/api/launcher/devices/${encodeURIComponent(dev.device_id)}`);
      toast("Removed device");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Android Launcher & Kiosk"
        sub="Control which devices can use Wi-Fi, Bluetooth, Brightness, Volume, App Drawer & System Settings inside NEXUS-GRID Launcher"
        icon="smartphone"
        color={["#2563eb", "#7c3aed"]}
        actions={<>
          <Link className="btn sm primary" to="/consoles/nexusmdm?v=enrol"><Icon name="qr" size={13} /> Enrolment QR</Link>
          <Link className="btn sm" to="/consoles/nexusmdm?v=map"><Icon name="pin" size={13} /> Map &amp; geofences</Link>
          {apkReady && (
            <a className="btn primary" href={`${BASE}/api/launcher/apk`} download title="NEXUS-GRID is the home screen; can be Device Owner on managed devices">
              <Icon name="download" size={14} /> Download NEXUS-GRID (standard)
            </a>
          )}
          {apkReady && (
            <a className="btn" href={`${BASE}/api/launcher/apk/full`} download title="Adds remote tap/type control and phone notifications. Google Play Protect blocks it unless Play Protect scanning is switched off on the phone (Play Store → Play Protect → settings)">
              <Icon name="download" size={13} /> NEXUS-GRID Full (remote control)</a>
          )}
          {hmdmReady && (
            <a className="btn" href={`${BASE}/api/launcher/apk/hmdm`} download title="For phones managed by Headwind MDM: upload to Headwind > Applications, use as the kiosk app">
              <Icon name="download" size={14} /> Download NEXUS-GRID for Headwind MDM
            </a>
          )}
        </>}
      />

      {err && <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div>}
      {!devices && !err && <Skeleton cards={3} />}

      {defaults && (
        <section className="panel glass" style={{ marginBottom: 16 }}>
          <header>
            <h2>Default policy for new devices</h2>
            <small>Applied automatically when a phone or tablet first opens NEXUS-GRID Launcher</small>
          </header>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            <button
              type="button"
              disabled={busy === "defaults"}
              className={`chip ${defaults.kiosk_mode ? "on" : ""}`}
              onClick={() => updateDefaults({ kiosk_mode: !defaults.kiosk_mode })}
            >
              {defaults.kiosk_mode ? <><Icon name="lock" size={13} /> Kiosk mode: on</> : "Kiosk mode: off"}
            </button>
            <button type="button" disabled={busy === "defaults"} className={`chip ${defaults.permissions.block_system_panel ? "on" : ""}`}
              onClick={() => updateDefaults({ permissions: { ...defaults.permissions, block_system_panel: !defaults.permissions.block_system_panel } })}>
              {defaults.permissions.block_system_panel ? "✓ " : "✕ "}Block phone's own pull-down (Device Owner only)
            </button>
            <button type="button" disabled={busy === "defaults"} className={`chip ${defaults.hide_status_bar ? "on" : ""}`} onClick={() => updateDefaults({ hide_status_bar: !defaults.hide_status_bar })}>
              {defaults.hide_status_bar ? "✓ " : "✕ "}Hide Android's status bar &amp; quick settings</button>
            <button type="button" disabled={busy === "defaults"} className={`chip ${defaults.remote_control ? "on" : ""}`} onClick={() => updateDefaults({ remote_control: !defaults.remote_control })}>
              {defaults.remote_control ? "✓ " : "✕ "}IT may tap/type during screen share</button>
          </div>
          <details style={{ margin: "6px 0 10px" }}>
            <summary className="muted" style={{ cursor: "pointer" }}>What people can see and change (quick settings, settings, apps, system)</summary>
            <ControlsMatrix catalog={catalog} values={defaults.controls || {}} busy={busy === "defaults"} onChange={c => updateDefaults({ controls: c })} />
          </details>
          <details style={{ margin: "6px 0 10px" }}>
            <summary className="muted" style={{ cursor: "pointer" }}>Apps for every device (rules, allow-list, required apps)</summary>
            <AppRules inventory={(devices || []).flatMap(d => d.inventory || []).filter((a, i, arr) => arr.findIndex(x => x.pkg === a.pkg) === i)}
              rules={defaults.app_rules || {}} mode={defaults.app_mode} busy={busy === "defaults"}
              onRules={r => updateDefaults({ app_rules: r })} onMode={m => updateDefaults({ app_mode: m })} />
            <h4 style={{ margin: "10px 0 4px" }}>Required on every device</h4>
            <RequiredApps list={defaults.required_apps || []} busy={busy === "defaults"} onSave={l => updateDefaults({ required_apps: l })} />
          </details>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button type="button" disabled={busy === "defaults"} className={`chip ${defaults.track_location ? "on" : ""}`}
              onClick={() => updateDefaults({ track_location: !defaults.track_location })}><Icon name="pin" size={13} /> Location sharing for new devices: {defaults.track_location ? "on" : "off"}</button>
            {defaults.track_location && <select className="input" value={defaults.track_seconds || 30} disabled={busy === "defaults"} onChange={e => updateDefaults({ track_seconds: +e.target.value })}>
              <option value={10}>Moving: every 10 s</option><option value={30}>Moving: every 30 s</option><option value={60}>Moving: every minute</option><option value={120}>Moving: every 2 min</option><option value={300}>Moving: every 5 min</option>
            </select>}
            <span className="faint" style={{ fontSize: 12 }}>Default Admin PIN:</span>
            <input
              className="input"
              style={{ width: 110 }}
              defaultValue={defaults.admin_pin}
              maxLength={12}
              onBlur={e => {
                const v = e.target.value.trim();
                if (v && v !== defaults.admin_pin) updateDefaults({ admin_pin: v });
              }}
            />
          </div>
        </section>
      )}

      {devices && devices.length === 0 && (
        <section className="panel glass empty">
          No Android Launcher devices registered yet. Install <b>NexusWorkspace.apk</b> on your phone and open it once — it will appear here automatically.
        </section>
      )}

      {devices && devices.length > 0 && (
        <section className="panel glass" style={{ marginBottom: 12, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <span className="faint">Division</span>
            <select className="input" aria-label="Filter by division" value={divFilter} onChange={e => setDivFilter(e.target.value)}>
              <option value="all">All divisions</option>
              <option value="none">Not assigned</option>
              {divisionList().map(dv => <option key={dv.key} value={dv.key}>{dv.label}</option>)}
            </select>
          </label>
          <small className="faint">A phone with a division is only visible to that division's IT.</small>
        </section>
      )}

      {devices && devices.length > 0 && (
        <div style={{ display: "grid", gap: 12 }}>
          {devices.filter(dev => divFilter === "all" ? true : divFilter === "none" ? !dev.division : dev.division === divFilter).map(dev => (
            <section key={dev.device_id} className="panel glass">
              <header style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <div style={{ flex: "1 1 240px" }}>
                  <input
                    className="input"
                    style={{ fontWeight: 700, fontSize: 15, marginBottom: 4, maxWidth: 280 }}
                    defaultValue={dev.label}
                    onBlur={e => {
                      const v = e.target.value.trim();
                      if (v && v !== dev.label) updateDevice(dev, { label: v });
                    }}
                  />
                  <div className="faint" style={{ fontSize: 12 }}>
                    {dev.manufacturer} {dev.model} · {dev.os_version || "Android"} · ID: <code>{dev.device_id}</code>
                    {dev.last_seen ? ` · seen ${ago(dev.last_seen)}` : ""}
                  </div>
                  {(dev.username || dev.division) && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                      {dev.username && <Badge>{dev.username}</Badge>}
                      {dev.division && <Badge tone="info">{divisionLabel(dev.division)}</Badge>}
                    </div>
                  )}
                </div>
                <div className="chips sm">
                  {dev.battery != null && dev.battery >= 0 && <Badge>{dev.battery}% battery</Badge>}
                  {dev.wifi_ssid && <Badge tone="info">Wi-Fi: {dev.wifi_ssid}</Badge>}
                  {dev.is_default_launcher && <Badge tone="ok">Default Home</Badge>}
                  {dev.is_device_owner && <Badge tone="ok">Device Owner</Badge>}
                  {dev.mdm === "headwind" && <Badge tone="info">Headwind build</Badge>}
                  {dev.mdm === "nexus+headwind" && <Badge tone="warn">Headwind also installed</Badge>}
                  <button type="button" className="btn sm danger" onClick={() => removeDevice(dev)} disabled={busy === dev.device_id}>
                    Remove
                  </button>
                </div>
              </header>

              <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", marginTop: 10 }}>
                <PersonPicker
                  value={dev.username || ""}
                  disabled={busy === dev.device_id}
                  placeholder="Assigned person…"
                  onChange={u => updateDevice(dev, { username: u })}
                />
                <select
                  className="input"
                  aria-label={`Division for ${dev.label || dev.device_id}`}
                  value={dev.division || ""}
                  disabled={busy === dev.device_id}
                  onChange={e => updateDevice(dev, { division: e.target.value })}
                >
                  <option value="">No division</option>
                  {divisionList().map(dv => <option key={dv.key} value={dv.key}>{dv.label}</option>)}
                </select>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                <button
                  type="button"
                  disabled={busy === dev.device_id}
                  className={`chip ${dev.kiosk_mode ? "on" : ""}`}
                  onClick={() => updateDevice(dev, { kiosk_mode: !dev.kiosk_mode })}
                >
                  {dev.kiosk_mode ? <><Icon name="lock" size={13} /> Kiosk mode: on</> : "Kiosk mode: off"}
                </button>
                <button type="button" disabled={busy === dev.device_id} className={`chip ${dev.permissions?.block_system_panel ? "on" : ""}`}
                  onClick={() => togglePerm(dev, "block_system_panel")}>
                  {dev.permissions?.block_system_panel ? "✓ " : "✕ "}Block phone's own pull-down
                </button>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: "auto", fontSize: 12 }}>
                  <span className="faint">Admin PIN</span>
                  <input
                    className="input"
                    style={{ width: 90 }}
                    defaultValue={dev.admin_pin || "2468"}
                    maxLength={12}
                    onBlur={e => {
                      const v = e.target.value.trim();
                      if (v && v !== dev.admin_pin) updateDevice(dev, { admin_pin: v });
                    }}
                  />
                </label>
              </div>
              <DeviceRemote id={dev.device_id} name={dev.label || dev.device_id} control={!!dev.remote_control} />
              <DeviceMdmExtras id={dev.device_id} name={dev.label || dev.device_id} profile={(dev as { profile?: string }).profile} />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                <button type="button" disabled={busy === dev.device_id} className={`chip ${dev.hide_status_bar ? "on" : ""}`} title="Managed (QR-enrolled) phones: Android's status bar, notification panel and quick settings are switched off; notifications show in NEXUS-GRID's control centre"
                  onClick={() => updateDevice(dev, { hide_status_bar: !dev.hide_status_bar })}>{dev.hide_status_bar ? "✓ " : "✕ "}Hide Android's status bar &amp; quick settings</button>
                <button type="button" disabled={busy === dev.device_id} className={`chip ${dev.remote_control ? "on" : ""}`}
                  onClick={() => updateDevice(dev, { remote_control: !dev.remote_control })}>{dev.remote_control ? "✓ " : "✕ "}IT may tap/type during screen share</button>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10, alignItems: "center" }}>
                <button type="button" disabled={busy === dev.device_id} className={`chip ${dev.track_location ? "on" : ""}`}
                  onClick={() => updateDevice(dev, { track_location: !dev.track_location })}><Icon name="pin" size={13} /> Location sharing: {dev.track_location ? "on" : "off"}</button>
                {dev.track_location && <select className="input" value={dev.track_seconds || 30} disabled={busy === dev.device_id} title="How often the phone records its position while it is moving"
                  onChange={e => updateDevice(dev, { track_seconds: +e.target.value })}>
                  <option value={10}>Moving: every 10 s</option><option value={30}>Moving: every 30 s</option><option value={60}>Moving: every minute</option><option value={120}>Moving: every 2 min</option><option value={300}>Moving: every 5 min</option>
                </select>}
                {dev.track_location && <select className="input" value={dev.location_interval || 15} disabled={busy === dev.device_id} title="When the phone is not moving, one position every…"
                  onChange={e => updateDevice(dev, { location_interval: +e.target.value })}>
                  <option value={5}>Still: every 5 min</option><option value={15}>Still: every 15 min</option><option value={30}>Still: every 30 min</option><option value={60}>Still: every hour</option>
                </select>}
                {dev.track_location && <Link className="btn sm" to={`/manage/launcher-map?tab=history&device=${encodeURIComponent(dev.device_id)}`}><Icon name="route" size={13} /> History &amp; routes</Link>}
                <span className="faint" style={{ fontSize: 12 }}>{dev.inventory ? `${dev.inventory.length} apps reported ${dev.inventory_at ? ago(dev.inventory_at) : ""}` : "App list not reported yet"}</span>
              </div>
              {(dev.track_location || dev.last_location) && (
                <details style={{ marginTop: 8 }}><summary className="muted" style={{ cursor: "pointer" }}>Location {dev.last_location ? `· ${ago(dev.last_location.t)}` : ""}</summary>
                  <LocationMap deviceId={dev.device_id} last={dev.last_location} /></details>
              )}
              <details style={{ marginTop: 8 }}>
                <summary className="muted" style={{ cursor: "pointer" }}>What people can see and change on this device</summary>
                <ControlsMatrix catalog={catalog} values={dev.controls || {}} inherited={defaults?.controls || {}} busy={busy === dev.device_id}
                  onChange={c => updateDevice(dev, { controls: c })} />
              </details>
              <details style={{ marginTop: 8 }}>
                <summary className="muted" style={{ cursor: "pointer" }}>Apps on this device</summary>
                <AppRules inventory={dev.inventory || []} rules={dev.app_rules || {}} mode={dev.app_mode} inheritMode busy={busy === dev.device_id}
                  onRules={r => updateDevice(dev, { app_rules: r })} onMode={m => updateDevice(dev, { app_mode: m })} />
                <h4 style={{ margin: "10px 0 4px" }}>Required on this device</h4>
                <RequiredApps list={dev.required_apps || []} busy={busy === dev.device_id} onSave={l => updateDevice(dev, { required_apps: l })} />
              </details>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
