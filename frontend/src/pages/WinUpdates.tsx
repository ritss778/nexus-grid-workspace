// Windows Updates & Drivers ("our WSUS"): admin-only console for managing software updates, drivers, rings (Test, Early, Everyone),
// approvals, deadlines and install history across managed KILO-Shell Agent PCs. Non-agent PCs from Fleet appear as read only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { Icon } from "../components/bits";
import { Badge, Drawer, Modal, Skeleton, Tile, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import "./win-shell.css";
import { DIV } from "../core/divisions";

type Ring = "test" | "early" | "everyone";

type DeviceRow = {
  device_id: string;
  hostname: string;
  division: string;
  os: string;
  user: string;
  online: boolean;
  managed: boolean;
  read_only: boolean;
  source: string;
  ring: string;
  pending_count: number;
  approved_count: number;
  problem_drivers: number;
  pending_restart: boolean;
  last_search: string;
};

type Overview = {
  devices: DeviceRow[];
  managed_count: number;
  readonly_count: number;
  online_count: number;
  pending_restart_count: number;
  problem_driver_pcs: number;
  updates_count: number;
  may_edit: boolean;
  top_admin: boolean;
  divisions: string[];
  rings: Ring[];
};

type RingApproval = { id: number; action: "approve" | "decline"; deadline: string; by: string; at: string; division: string };
type MergedUpdate = {
  key: string;
  id: string;
  kb: string[];
  title: string;
  type: "software" | "driver";
  severity: string;
  size: number;
  needs_restart: boolean;
  need_count: number;
  installed_count: number;
  failed_count: number;
  need_pcs: { device_id: string; hostname: string; division: string; ring: string }[];
  rings: Partial<Record<Ring, RingApproval>>;
};

type DriverRow = {
  device_id: string;
  name: string;
  provider: string;
  version: string;
  date: string;
  signed: boolean;
  has_problem: boolean;
  error_code: number;
  problem: string;
};

type HistoryRow = {
  device_id?: string;
  hostname?: string;
  division?: string;
  title: string;
  operation: string;
  result: string;
  hresult: string;
  date: string;
};

type DeviceFull = DeviceRow & {
  pending_updates: { id: string; kb?: string[]; title: string; type: string; severity: string; size: number; needs_restart: boolean }[];
  drivers: DriverRow[];
  problem_devices: DriverRow[];
  history: HistoryRow[];
  sdio: { status?: string; message?: string; licence_kept?: boolean; licence_file?: string };
  jobs: { id: number; kind: string; state: string; by: string; at: string; result: string }[];
};

const RING_LABEL: Record<Ring, string> = { test: "Test", early: "Early", everyone: "Everyone" };
const err = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");
const bytes = (n: number) => {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i < 2 || v >= 100 ? 0 : 1)} ${u[i]}`;
};
const ago = (iso?: string) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
};

export default function WinUpdates() {
  const [view, setView] = useState<"updates" | "pcs" | "history">("updates");
  const [o, setO] = useState<Overview | null>(null);
  const [updates, setUpdates] = useState<MergedUpdate[] | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [fail, setFail] = useState("");

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const [ov, up, hi] = await Promise.all([
        api.get<Overview>("/api/winupdates"),
        api.get<{ updates: MergedUpdate[] }>("/api/winupdates/updates"),
        api.get<{ history: HistoryRow[] }>("/api/winupdates/history"),
      ]);
      if (seq !== loadSeqRef.current) return;
      setO(ov);
      setUpdates(up.updates || []);
      setHistory(hi.history || []);
      setFail("");
    } catch (e) {
      if (seq === loadSeqRef.current) setFail(err(e));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  if (fail && (!o || !updates || !history)) {
    return (
      <div className="glass ws-note" role="alert">
        <Icon name="alert-triangle" size={15} /> {fail}
        <button className="btn sm" onClick={load}><Icon name="refresh" size={14} /> Try again</button>
      </div>
    );
  }
  if (!o || !updates || !history) return <Skeleton cards={4} />;

  const tabs: [typeof view, string, string][] = [
    ["updates", "Updates", "download"],
    ["pcs", "PCs & rings", "monitor"],
    ["history", "History", "clock"],
  ];

  return (
    <div className="ws">
      {fail && (
        <div className="glass ws-note" role="alert">
          <Icon name="alert-triangle" size={15} /> {fail}
          <button className="btn sm" onClick={load}><Icon name="refresh" size={14} /> Try again</button>
        </div>
      )}
      <div className="ws-tiles">
        <Tile label="Managed PCs" value={o.managed_count} hint={`${o.online_count} online now`} />
        <Tile label="Read only (Fleet)" value={o.readonly_count} tone={o.readonly_count ? "info" : undefined} />
        <Tile label="Updates found" value={o.updates_count} tone={o.updates_count ? "warn" : "ok"} />
        <Tile label="Waiting for restart" value={o.pending_restart_count} tone={o.pending_restart_count ? "warn" : undefined} />
        <Tile label="PCs with driver issues" value={o.problem_driver_pcs} tone={o.problem_driver_pcs ? "crit" : "ok"} />
      </div>

      <div className="ws-row-head">
        <div className="seg ws-views" role="tablist" aria-label="Windows updates">
          {tabs.map(([k, label, icon]) => (
            <button
              key={k}
              role="tab"
              aria-selected={view === k}
              className={view === k ? "on" : ""}
              onClick={() => setView(k)}
            >
              <Icon name={icon} size={14} /> {label}
            </button>
          ))}
        </div>
        <button className="btn sm" onClick={load}><Icon name="refresh" size={14} /> Refresh</button>
      </div>

      {view === "updates" && <UpdatesTab o={o} updates={updates} reload={load} />}
      {view === "pcs" && <PcsTab o={o} reload={load} />}
      {view === "history" && <HistoryTab history={history} />}
    </div>
  );
}

function UpdatesTab({ o, updates, reload }: { o: Overview; updates: MergedUpdate[]; reload: () => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "software" | "driver">("all");
  const [editing, setEditing] = useState<{ item: MergedUpdate; ring: Ring; action: "approve" | "decline" } | null>(null);
  const [deadline, setDeadline] = useState("");
  const [division, setDivision] = useState(o.top_admin ? "" : o.divisions[0] ?? "");
  const [saving, setSaving] = useState(false);

  const shown = useMemo(
    () => updates.filter(u => (kind === "all" || u.type === kind) && (!q || `${u.title} ${u.key} ${u.kb.join(" ")}`.toLowerCase().includes(q.toLowerCase()))),
    [updates, kind, q],
  );

  const submitApproval = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const r = await api.post<{ pushed: number }>("/api/winupdates/approvals", {
        update_key: editing.item.key,
        kb: editing.item.kb[0] || "",
        title: editing.item.title,
        update_type: editing.item.type,
        ring: editing.ring,
        division,
        action: editing.action,
        deadline,
      });
      toast(`${editing.action === "approve" ? "Approved" : "Declined"} for ${RING_LABEL[editing.ring]}. Sent to ${r.pushed} online PC${r.pushed === 1 ? "" : "s"}.`);
      setEditing(null);
      setDeadline("");
      reload();
    } catch (e) {
      toast(err(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass ws-card">
      <div className="ws-row-head">
        <input className="input" placeholder="Search updates or KB numbers" value={q} onChange={e => setQ(e.target.value)} aria-label="Search updates" />
        <div className="seg" role="radiogroup" aria-label="Filter update type">
          {(["all", "software", "driver"] as const).map(k => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{k === "all" ? "All" : k === "software" ? "Windows" : "Drivers"}</button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="ws-empty">
          <Icon name="check-circle" size={28} />
          <h3>No updates waiting</h3>
          <p className="faint">Scan a managed PC in the PCs &amp; rings tab to see available Windows and driver updates.</p>
        </div>
      ) : (
        <div className="ws-table-wrap">
        <table className="t ws-table">
          <thead>
            <tr>
              <th>Update</th>
              <th>Type</th>
              <th>Size</th>
              <th>Need / Done / Failed</th>
              <th>Test</th>
              <th>Early</th>
              <th>Everyone</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(u => (
              <tr key={u.key}>
                <td>
                  <b>{u.title}</b>
                  <div className="faint ws-sub">{u.kb.join(", ") || u.key}{u.severity ? ` · ${u.severity}` : ""}{u.needs_restart ? " · Restart needed" : ""}</div>
                </td>
                <td><Badge tone={u.type === "driver" ? "info" : undefined}>{u.type === "driver" ? "Driver" : "Software"}</Badge></td>
                <td className="faint">{bytes(u.size)}</td>
                <td>
                  <Badge tone={u.need_count ? "warn" : undefined}>{u.need_count} need</Badge>{" "}
                  <Badge tone={u.installed_count ? "ok" : undefined}>{u.installed_count} done</Badge>{" "}
                  {u.failed_count > 0 && <Badge tone="crit">{u.failed_count} failed</Badge>}
                </td>
                {(["test", "early", "everyone"] as Ring[]).map(ring => {
                  const st = u.rings?.[ring];
                  return (
                    <td key={ring}>
                      {st ? (
                        <div>
                          <Badge tone={st.action === "approve" ? "ok" : "crit"}>{st.action === "approve" ? "Approved" : "Declined"}</Badge>
                          {st.deadline && <div className="faint ws-sub">Due {new Date(st.deadline).toLocaleDateString()}</div>}
                        </div>
                      ) : (
                        <span className="faint">Not set</span>
                      )}
                      {o.may_edit && (
                        <div className="ws-actions" style={{ marginTop: 4 }}>
                          <button className="btn xs" onClick={() => { setEditing({ item: u, ring, action: "approve" }); setDeadline(st?.deadline || ""); }}>Approve</button>
                          <button className="btn xs danger" onClick={() => { setEditing({ item: u, ring, action: "decline" }); setDeadline(""); }}>Decline</button>
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {editing && (
        <Modal
          title={`${editing.action === "approve" ? "Approve" : "Decline"} for ${RING_LABEL[editing.ring]}`}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
              <button className={`btn ${editing.action === "decline" ? "danger" : "primary"}`} disabled={saving} onClick={submitApproval}>
                {saving ? "Saving…" : editing.action === "approve" ? "Approve update" : "Decline update"}
              </button>
            </>
          }
        >
          <p><b>{editing.item.title}</b></p>
          <p className="faint ws-sub">{editing.item.kb.join(", ") || editing.item.key}</p>
          <label className="ws-field">Division
            <select className="input" value={division} onChange={e => setDivision(e.target.value)}>
              {o.top_admin && <option value="">All divisions</option>}
              {o.divisions.filter(d => d !== "").map(d => <option key={d} value={d}>{DIV[d] ?? d}</option>)}
            </select>
          </label>
          {editing.action === "approve" && (
            <label className="ws-field">Restart deadline (optional)
              <input className="input" type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)} />
            </label>
          )}
        </Modal>
      )}
    </div>
  );
}

function PcsTab({ o, reload }: { o: Overview; reload: () => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [ringBusyId, setRingBusyId] = useState<string | null>(null);
  const shown = o.devices.filter(d => !q || `${d.hostname} ${d.user} ${d.os}`.toLowerCase().includes(q.toLowerCase()));

  const changeRing = async (d: DeviceRow, ring: Ring) => {
    if (ringBusyId) return;
    setRingBusyId(d.device_id);
    try {
      await api.put(`/api/winupdates/devices/${d.device_id}/ring`, { ring });
      toast(`${d.hostname} moved to ${RING_LABEL[ring]}.`);
      reload();
    } catch (e) {
      toast(err(e));
    } finally {
      setRingBusyId(null);
    }
  };

  return (
    <div className="glass ws-card">
      <div className="ws-row-head">
        <input className="input" placeholder="Search PCs or people" value={q} onChange={e => setQ(e.target.value)} aria-label="Search PCs" />
      </div>
      {shown.length === 0 ? (
        <div className="ws-empty">
          <Icon name="monitor" size={28} />
          <h3>No PCs found</h3>
          <p className="faint">Install KILO-Shell Agent on Windows PCs to manage updates and drivers here.</p>
        </div>
      ) : (
        <div className="ws-table-wrap">
        <table className="t ws-table">
          <thead>
            <tr>
              <th>PC</th>
              <th>Division</th>
              <th>Source</th>
              <th>Ring</th>
              <th>Waiting</th>
              <th>Driver issues</th>
              <th>Last check</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(d => (
              <tr
                key={d.device_id}
                tabIndex={d.managed ? 0 : -1}
                onClick={() => d.managed && setSel(d.device_id)}
                onKeyDown={e => { if (d.managed && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setSel(d.device_id); } }}
              >
                <td>
                  <span className={`ws-dot ${d.online ? "on" : ""}`} aria-label={d.online ? "online" : "offline"} /> <b>{d.hostname}</b>
                  <div className="faint ws-sub">{d.os || d.user || "—"}</div>
                </td>
                <td>{DIV[d.division] ?? d.division}</td>
                <td>{d.managed ? <Badge tone="ok">Managed</Badge> : <Badge tone="info">Read only (Fleet)</Badge>}</td>
                <td onClick={e => e.stopPropagation()}>
                  {d.managed && o.may_edit ? (
                    <select className="input" disabled={ringBusyId === d.device_id} aria-label={`Ring for ${d.hostname}`} value={d.ring || "everyone"} onChange={e => changeRing(d, e.target.value as Ring)}>
                      {(["test", "early", "everyone"] as Ring[]).map(r => <option key={r} value={r}>{RING_LABEL[r]}</option>)}
                    </select>
                  ) : (
                    <span className="faint">{d.managed ? RING_LABEL[(d.ring as Ring) || "everyone"] : "—"}</span>
                  )}
                </td>
                <td>
                  {d.pending_count > 0 ? <Badge tone="warn">{d.pending_count}</Badge> : <span className="faint">0</span>}
                  {d.pending_restart && <> <Badge tone="warn">Restart</Badge></>}
                </td>
                <td>{d.problem_drivers > 0 ? <Badge tone="crit">{d.problem_drivers}</Badge> : <span className="faint">0</span>}</td>
                <td className="faint">{ago(d.last_search)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {sel && <DeviceUpdateDrawer id={sel} mayEdit={o.may_edit} onClose={() => setSel(null)} reload={reload} />}
    </div>
  );
}

function DeviceUpdateDrawer({ id, mayEdit, onClose, reload }: { id: string; mayEdit: boolean; onClose: () => void; reload: () => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<DeviceFull | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const seq = ++reqRef.current;
    setLoadErr("");
    return api.get<DeviceFull>(`/api/winupdates/devices/${id}`).then(
      res => { if (seq === reqRef.current) setD(res); },
      e => { if (seq === reqRef.current) { const m = err(e); setLoadErr(m); toast(m); } },
    );
  }, [id, toast]);
  useEffect(() => { setD(null); setPicked([]); setLoadErr(""); void load(); }, [load]);

  const run = async (what: "scan" | "install" | "drivers" | "drivers_install") => {
    setBusy(what);
    try {
      if (what === "scan") {
        await api.post(`/api/winupdates/devices/${id}/scan`);
        toast("Update scan finished.");
      } else if (what === "install") {
        const r = await api.post<{ started?: boolean }>(`/api/winupdates/devices/${id}/install`, { ids: picked });
        toast(r.started ? "The PC is installing. The result appears under Recent jobs." : "Installed.");
        setPicked([]);
      } else if (what === "drivers") {
        await api.post(`/api/winupdates/devices/${id}/drivers`);
        toast("Driver list refreshed.");
      } else if (what === "drivers_install") {
        if (!(await uiConfirm({ title: `Install drivers on ${d?.hostname}?`, text: "Only devices without a working driver are changed. A restore point is made first if Windows allows it. Driver packs come over BitTorrent, so your network filter may show an alert.", confirmLabel: "Install drivers" }))) return;
        const r = await api.post<{ started?: boolean }>(`/api/winupdates/devices/${id}/drivers/install`);
        toast(r.started ? "The PC is looking for drivers. The result appears under Recent jobs." : "Driver installation finished.");
      }
      await load();
      reload();
    } catch (e) {
      toast(err(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <Drawer title={d?.hostname || "PC updates"} sub={d ? `${DIV[d.division] ?? d.division} · ${d.online ? "online" : "offline"}` : ""} onClose={onClose} wide>
      {loadErr && !d ? <div className="ws-note" role="alert"><Icon name="alert-triangle" size={15} /> {loadErr} <button className="btn sm" onClick={() => void load()}><Icon name="refresh" size={14} /> Try again</button></div> : !d ? <Skeleton rows={6} /> : (
        <div className="ws-drawer">
          <section>
            <h4>Actions</h4>
            <div className="ws-actions">
              <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("scan")}><Icon name="refresh" size={14} /> Check for updates</button>
              <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("drivers")}><Icon name="cpu" size={14} /> Refresh drivers</button>
              {mayEdit && picked.length > 0 && (
                <button className="btn sm primary" disabled={!d.online || !!busy} onClick={() => run("install")}><Icon name="download" size={14} /> Install now ({picked.length})</button>
              )}
              {mayEdit && (
                <button className="btn sm" disabled={!d.online || !!busy} onClick={() => run("drivers_install")}><Icon name="wrench" size={14} /> Run driver tool</button>
              )}
            </div>
            {d.pending_restart && <p className="ws-warn"><Icon name="alert-triangle" size={13} /> This PC needs a restart to finish installing updates.</p>}
          </section>

          <section>
            <h4>Waiting updates ({d.pending_updates.length})</h4>
            {d.pending_updates.length === 0 ? <p className="faint">No waiting updates reported yet.</p> : (
              <div className="ws-table-wrap">
              <table className="t ws-table">
                <thead><tr>{mayEdit && <th />}<th>Title</th><th>Type</th><th>Size</th></tr></thead>
                <tbody>
                  {d.pending_updates.map(u => {
                    const checked = picked.includes(u.id);
                    return (
                      <tr key={u.id}>
                        {mayEdit && (
                          <td>
                            <input
                              type="checkbox"
                              checked={checked}
                              aria-label={`Select ${u.title}`}
                              onChange={() => setPicked(p => checked ? p.filter(x => x !== u.id) : [...p, u.id])}
                            />
                          </td>
                        )}
                        <td><b>{u.title}</b><div className="faint ws-sub">{(u.kb || []).join(", ")}</div></td>
                        <td>{u.type}</td>
                        <td className="faint">{bytes(u.size)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </section>

          <section>
            <h4>Devices with problems ({d.problem_devices.length})</h4>
            {d.problem_devices.length === 0 ? <p className="faint">No driver problems found.</p> : (
              <ul className="ws-log">
                {d.problem_devices.map(dr => (
                  <li key={dr.device_id}><b>{dr.name}</b> · code {dr.error_code} · <span className="faint">{dr.problem}</span></li>
                ))}
              </ul>
            )}
          </section>

          {d.jobs.length > 0 && (
            <section>
              <h4>Recent jobs</h4>
              <ul className="ws-list">
                {d.jobs.slice(0, 8).map(j => (
                  <li key={j.id}>
                    <Badge tone={j.state === "done" ? "ok" : j.state === "failed" ? "crit" : "warn"}>{j.state === "sent" ? "Running" : j.state === "done" ? "Done" : "Failed"}</Badge>{" "}
                    {({ updates_list: "Update scan", updates_install: "Install updates", drivers_list: "Read drivers", drivers_install: "Install drivers" } as Record<string, string>)[j.kind] ?? j.kind}
                    <span className="faint"> · {j.by} · {new Date(j.at).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h4>Installed drivers ({d.drivers.length})</h4>
            {d.sdio?.message && <p className="faint ws-sub">{d.sdio.message}</p>}
            {d.drivers.length === 0 ? <p className="faint">Click Refresh drivers to read the list from this PC.</p> : (
              <div className="ws-scroll">
                <table className="t ws-table">
                  <thead><tr><th>Device</th><th>Provider</th><th>Version</th><th>Date</th></tr></thead>
                  <tbody>
                    {d.drivers.slice(0, 100).map(dr => (
                      <tr key={dr.device_id}>
                        <td><b>{dr.name}</b>{dr.has_problem && <> <Badge tone="crit">Problem</Badge></>}</td>
                        <td className="faint">{dr.provider || "—"}</td>
                        <td className="faint">{dr.version || "—"}</td>
                        <td className="faint">{dr.date || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}

function HistoryTab({ history }: { history: HistoryRow[] }) {
  if (history.length === 0) {
    return (
      <div className="glass ws-empty">
        <Icon name="clock" size={28} />
        <h3>No update history yet</h3>
        <p className="faint">History appears here after managed PCs report their Windows Update results.</p>
      </div>
    );
  }
  return (
    <div className="glass ws-card">
      <div className="ws-table-wrap">
      <table className="t ws-table">
        <thead><tr><th>PC</th><th>Update</th><th>Result</th><th>When</th></tr></thead>
        <tbody>
          {history.map((h, idx) => (
            <tr key={`${h.device_id || "pc"}-${idx}`}>
              <td><b>{h.hostname || "—"}</b><div className="faint ws-sub">{DIV[h.division || ""] ?? h.division}</div></td>
              <td>{h.title}</td>
              <td>
                <Badge tone={h.result === "succeeded" ? "ok" : h.result === "failed" ? "crit" : "warn"}>
                  {h.result.replace(/_/g, " ")}
                </Badge>
              </td>
              <td className="faint">{h.date ? new Date(h.date).toLocaleString() : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
