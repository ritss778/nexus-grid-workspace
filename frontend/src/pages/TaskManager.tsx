import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { Badge, Confirm, Modal, PageHeader, Skeleton, useWide } from "../components/ui";
import { useApp } from "../store";
import "./taskmanager.css";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface TmMe {
  allowed: boolean;
  name?: string;
  full?: boolean;
  scope?: string[];
  cannot?: string[];
}

interface Guest {
  id: string;
  name: string;
  kind: "host" | "vm" | "ct";
  vmid?: number;
  os?: "windows" | "linux";
  status: string;
  cpu?: number | null;
  mem?: number;
  maxmem?: number;
}

interface Disk {
  mount: string;
  size: number;
  free: number;
}

interface Snap {
  cpu?: number | null;
  mem?: { total: number; avail: number };
  disks?: Disk[];
  load?: number[];
  ncpu?: number;
  osname?: string;
  uptime?: number;
  fetched?: number;
  sessions?: Item[];
  history?: Item[];
  procs?: Item[];
  services?: Item[];
  net?: Item[];
}

type TabKey = "ov" | "users" | "procs" | "svc" | "net" | "hist" | "act";

const TABS: [TabKey, string, string, string][] = [
  ["ov", "Overview", "activity", "sess,procs,svc"],
  ["users", "Users", "users", "sess,hist"],
  ["procs", "Processes", "layers", "procs"],
  ["svc", "Services", "settings", "svc"],
  ["net", "Network", "network", "net"],
  ["hist", "Sign-ins", "clock", "hist,sess"],
  ["act", "Activity", "history", ""],
];

const SVC_PORTS: Record<number, string> = {
  22: "SSH", 53: "DNS", 80: "HTTP", 389: "LDAP", 443: "HTTPS", 445: "SMB",
  636: "LDAPS", 1433: "SQL Server", 3389: "Remote Desktop", 5985: "WinRM",
};

function fmtBytes(b?: number | null): string {
  if (b == null || !Number.isFinite(b)) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let n = b, i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

function fmtDur(s?: number | null): string {
  if (!s || s < 0) return "—";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

async function tmApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch("/taskmgr/api/" + path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json", "X-TM": "1" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && !location.pathname.startsWith("/signin")) {
    location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Sign in required");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}

export default function TaskManager() {
  useWide();
  const { toast } = useApp();
  const [tmMe, setTmMe] = useState<TmMe | null>(null);
  const [meErr, setMeErr] = useState("");
  const [guests, setGuests] = useState<Guest[]>([]);
  const [curId, setCurId] = useState<string>(() => (location.hash === "#all" ? "__all__" : ""));
  const [tab, setTab] = useState<TabKey>("ov");
  const [snap, setSnap] = useState<Snap | null>(null);
  const [snapErr, setSnapErr] = useState("");
  const [loadingSnap, setLoadingSnap] = useState(false);
  const [audit, setAudit] = useState<Item[] | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [userFilter, setUserFilter] = useState<string>("all");
  const [hideSys, setHideSys] = useState(true);
  const [procSort, setProcSort] = useState<"cpu" | "mem" | "name">("cpu");
  const [svcFilter, setSvcFilter] = useState<"running" | "stopped" | "failed" | "all">("running");
  const [netFilter, setNetFilter] = useState<"est" | "lis">("est");
  const [busyKey, setBusyKey] = useState("");
  const [confirmDlg, setConfirmDlg] = useState<{ key: string; title: string; text: string; danger?: boolean; body: Record<string, unknown> } | null>(null);
  const [msgDlg, setMsgDlg] = useState<{ sid: string; user: string; text: string } | null>(null);
  const snapSeq = useRef(0);

  const [meRetry, setMeRetry] = useState(0);

  const canOp = useCallback((op: string) => !!tmMe && (!!tmMe.full || !(tmMe.cannot || []).includes(op)), [tmMe]);

  useEffect(() => {
    let alive = true;
    setMeErr("");
    tmApi<TmMe>("me")
      .then(m => {
        if (!alive) return;
        setTmMe(m);
        if (m.allowed) {
          return tmApi<{ guests: Guest[] }>("guests").then(g => {
            if (!alive) return;
            const sorted = (g.guests || []).sort((a, b) => (a.vmid || 9999) - (b.vmid || 9999));
            setGuests(sorted);
            setCurId(prev => prev || sorted.find(x => /^ERP/i.test(x.name))?.id || sorted[0]?.id || "__all__");
          });
        }
      })
      .catch(e => { if (alive) setMeErr((e as Error).message); });
    return () => { alive = false; };
  }, [meRetry]);

  // Poll guest list every 20s
  useEffect(() => {
    if (!tmMe?.allowed) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      tmApi<{ guests: Guest[] }>("guests")
        .then(g => setGuests((g.guests || []).sort((a, b) => (a.vmid || 9999) - (b.vmid || 9999))))
        .catch(() => undefined);
    }, 20000);
    return () => clearInterval(id);
  }, [tmMe?.allowed]);

  const cur = useMemo(() => guests.find(g => g.id === curId) || null, [guests, curId]);

  const loadSnap = useCallback(async (force = false) => {
    if (!tmMe?.allowed || !curId || curId === "__all__") return;
    const seq = ++snapSeq.current;
    if (tab === "act") {
      try {
        const r = await tmApi<{ log: Item[] }>("audit");
        if (seq === snapSeq.current) setAudit(r.log || []);
      } catch (e) {
        if (seq === snapSeq.current) toast((e as Error).message);
      }
      return;
    }
    const parts = TABS.find(t => t[0] === tab)?.[3] || "sess,procs,svc";
    setLoadingSnap(true);
    try {
      const r = await tmApi<Snap>(`snap?t=${encodeURIComponent(curId)}&parts=${parts}${force ? "&force=1" : ""}`);
      if (seq !== snapSeq.current) return;
      setSnap(prev => ({ ...(prev || {}), ...r }));
      setSnapErr("");
    } catch (e) {
      if (seq === snapSeq.current) setSnapErr((e as Error).message);
    } finally {
      if (seq === snapSeq.current) setLoadingSnap(false);
    }
  }, [tmMe?.allowed, curId, tab, toast]);

  useEffect(() => {
    setSnap(null);
    setSnapErr("");
    setQ("");
    loadSnap();
  }, [curId, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!tmMe?.allowed || !curId || curId === "__all__") return;
    const id = window.setInterval(() => {
      if (!document.hidden) loadSnap();
    }, 10000);
    return () => clearInterval(id);
  }, [tmMe?.allowed, curId, loadSnap]);

  const runAct = async (key: string, body: Record<string, unknown>) => {
    if (!curId || curId === "__all__") return;
    setBusyKey(key);
    try {
      const r = await tmApi<{ msg?: string }>("act", { t: curId, ...body });
      toast(r.msg || "Done");
      setAudit(null);
      window.setTimeout(() => loadSnap(true), 600);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusyKey("");
    }
  };

  const askAct = (key: string, body: Record<string, unknown>, title?: string, text?: string, danger = false) => {
    if (!title) return void runAct(key, body);
    setConfirmDlg({ key, title, text: text || title, danger, body });
  };

  if (meErr) return <div className="page"><PageHeader title="Task Manager" icon="activity" /><div className="glass empty err">{meErr} <button type="button" className="btn sm" onClick={() => setMeRetry(n => n + 1)}>Retry</button></div></div>;
  if (!tmMe) return <div className="page"><PageHeader title="Task Manager" icon="activity" /><Skeleton cards={4} /></div>;
  if (!tmMe.allowed) return <div className="page"><PageHeader title="Task Manager" icon="activity" /><div className="glass empty">Task Manager isn't enabled for your account. Ask IT.</div></div>;

  const isWin = cur?.os === "windows";
  const memTotal = snap?.mem?.total || 0;
  const memUsed = memTotal ? memTotal - (snap?.mem?.avail || 0) : 0;
  const memPct = memTotal ? Math.round((memUsed / memTotal) * 100) : 0;
  const minDisk = (snap?.disks || []).reduce<Disk | null>((a, d) => (!a || d.free / (d.size || 1) < a.free / (a.size || 1) ? d : a), null);
  const diskPct = minDisk && minDisk.size ? Math.round(((minDisk.size - minDisk.free) / minDisk.size) * 100) : 0;

  const sessions = snap?.sessions || [];
  const procs = snap?.procs || [];
  const svcs = snap?.services || [];
  const nets = snap?.net || [];

  const discCount = sessions.filter(s => s.status === "Disconnected").length;
  const autoStopped = svcs.filter(s => /^(Auto|enabled)$/.test(s.start || "") && !/^(active|Running|reloading|activating)$/.test(s.active || ""));
  const topCpu = [...procs].sort((a, b) => (b.cpu || 0) - (a.cpu || 0)).slice(0, 5);
  const topMem = [...procs].sort((a, b) => (b.mem || 0) - (a.mem || 0)).slice(0, 5);

  const ql = q.trim().toLowerCase();
  const matchQ = (...vals: unknown[]) => !ql || vals.some(v => v != null && String(v).toLowerCase().includes(ql));

  const filteredSessions = sessions.filter(s => (userFilter === "all" || s.status === userFilter) && matchQ(s.user, s.from, s.client, s.via));

  const isSysProc = (p: Item) =>
    isWin
      ? p.sid === 0 || /^(NT AUTHORITY|NT SERVICE|Window Manager|Font Driver Host)/i.test(p.user || "")
      : (p.user === "root" && !p.tty) || /^(systemd-|_|daemon$|messagebus|polkitd|syslog)/.test(p.user || "");

  const filteredProcs = procs
    .filter(p => (!hideSys || !isSysProc(p)) && matchQ(p.name, p.pid, p.user, p.cmd, p.title, p.svc))
    .sort((a, b) => (procSort === "cpu" ? (b.cpu || 0) - (a.cpu || 0) : procSort === "mem" ? (b.mem || 0) - (a.mem || 0) : String(a.name || "").localeCompare(String(b.name || ""))));

  const isSvcRun = (x: Item) => /^(active|Running|reloading|activating)$/.test(x.active || "");
  const isSvcStop = (x: Item) => /^(inactive|Stopped|dead)$/.test(x.active || "");
  const isSvcFail = (x: Item) => x.active === "failed";
  const filteredSvcs = svcs.filter(x => {
    const ok = svcFilter === "all" ? true : svcFilter === "running" ? isSvcRun(x) : svcFilter === "stopped" ? isSvcStop(x) : isSvcFail(x);
    return ok && matchQ(x.name, x.desc, x.runas);
  });

  const filteredNet = nets.filter(x => (netFilter === "est" ? x.state === "Established" : x.state === "Listening") && matchQ(x.proc, x.local, x.peer));

  return (
    <div className="page tm-page">
      <PageHeader
        title="Task Manager"
        sub={`${tmMe.name || ""} · ${tmMe.full ? "every machine" : (tmMe.scope || []).join(", ")}`}
        icon="activity"
        color={["#2563eb", "#4f46e5"]}
        actions={
          <div className="row-flex" style={{ gap: 8 }}>
            <button type="button" className="btn sm" onClick={() => loadSnap(true)} disabled={loadingSnap}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
            <a className="btn sm" href="/taskmgr/" target="_blank" rel="noopener noreferrer" title="Open standalone Task Manager">
              <Icon name="external" size={14} /> Standalone
            </a>
          </div>
        }
      />

      {/* Machine Switcher */}
      <div className="tm-machines glass">
        <button
          type="button"
          className={`tm-m-pill ${curId === "__all__" ? "on" : ""}`}
          onClick={() => setCurId("__all__")}
        >
          <Icon name="grid" size={14} />
          <span>All machines</span>
          <small>{guests.length}</small>
        </button>
        {guests.map(g => {
          const cpu = g.cpu != null ? Math.round(g.cpu * 100) : null;
          const up = g.status === "running";
          return (
            <button
              key={g.id}
              type="button"
              className={`tm-m-pill ${curId === g.id ? "on" : ""}`}
              onClick={() => setCurId(g.id)}
            >
              <i className={`tm-dot ${up ? "ok" : ""}`} />
              <span>{g.name}</span>
              {up && cpu != null && <small>{cpu}%</small>}
            </button>
          );
        })}
      </div>

      {/* Fleet Overview */}
      {curId === "__all__" ? (
        <section className="panel glass">
          <header>
            <h2>All Machines</h2>
            <small>{guests.filter(g => g.status === "running").length} running of {guests.length}</small>
          </header>
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead>
                <tr><th>Machine</th><th>Type</th><th>Status</th><th>CPU</th><th>Memory</th><th /></tr>
              </thead>
              <tbody>
                {guests.map(g => {
                  const cpu = g.cpu != null ? Math.round(g.cpu * 100) : null;
                  const mem = g.maxmem ? Math.round((100 * (g.mem || 0)) / g.maxmem) : null;
                  return (
                    <tr key={g.id} onClick={() => setCurId(g.id)} style={{ cursor: "pointer" }}>
                      <td><b>{g.name}</b></td>
                      <td className="faint">{g.kind === "host" ? "Host" : `${g.kind.toUpperCase()} ${g.vmid || ""}`} · {g.os || "linux"}</td>
                      <td><Badge tone={g.status === "running" ? "ok" : "muted"}>{g.status}</Badge></td>
                      <td>{cpu != null ? `${cpu}%` : "—"}</td>
                      <td>{mem != null ? `${mem}% (${fmtBytes(g.mem)})` : "—"}</td>
                      <td><button type="button" className="btn xs">Inspect</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : cur && (
        <>
          {/* Machine Header & Gauges */}
          <section className="panel glass tm-hero">
            <div className="tm-hero-top">
              <div>
                <h2>{cur.name}</h2>
                <div className="faint" style={{ fontSize: 12.5 }}>
                  {[
                    snap?.osname || (isWin ? "Windows" : "Linux"),
                    cur.kind === "host" ? "Proxmox host" : `${cur.kind.toUpperCase()} ${cur.vmid || ""}`,
                    snap?.uptime ? `up ${fmtDur(snap.uptime)}` : "",
                    snap?.fetched ? `updated ${new Date(snap.fetched * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "",
                  ].filter(Boolean).join(" · ")}
                </div>
              </div>
              {cur.status !== "running" && <Badge tone="crit">{cur.status}</Badge>}
            </div>

            {snap && (
              <div className="tm-kpis">
                <div className="tm-kpi">
                  <small>CPU</small>
                  <b>{snap.cpu != null ? `${Math.round(snap.cpu)}%` : "—"}</b>
                  <div className="tm-bar"><i className={(snap.cpu || 0) > 85 ? "crit" : (snap.cpu || 0) > 65 ? "warn" : ""} style={{ width: `${Math.min(100, snap.cpu || 0)}%` }} /></div>
                </div>
                <div className="tm-kpi">
                  <small>Memory ({memPct}%)</small>
                  <b>{memTotal ? fmtBytes(snap.mem?.avail) + " free" : "—"}</b>
                  <div className="tm-bar"><i className={memPct > 90 ? "crit" : memPct > 75 ? "warn" : ""} style={{ width: `${memPct}%` }} /></div>
                </div>
                <div className="tm-kpi">
                  <small>Disk {minDisk?.mount || ""}</small>
                  <b>{minDisk ? `${fmtBytes(minDisk.free)} free` : "—"}</b>
                  <div className="tm-bar"><i className={diskPct > 90 ? "crit" : diskPct > 80 ? "warn" : ""} style={{ width: `${diskPct}%` }} /></div>
                </div>
                <div className="tm-kpi">
                  <small>Users</small>
                  <b>{sessions.length}</b>
                  <em>{discCount ? `${discCount} disconnected` : "all active"}</em>
                </div>
                <div className="tm-kpi">
                  <small>Processes</small>
                  <b>{procs.length || "—"}</b>
                  <em>{svcs.length ? `${svcs.filter(isSvcRun).length} services running` : "loaded"}</em>
                </div>
              </div>
            )}
          </section>

          {/* Tabs */}
          <nav className="tm-tabs" role="tablist" aria-label="Task Manager sections">
            {TABS.map(([k, label, ic]) => {
              const cnt = k === "users" ? sessions.length : k === "procs" ? procs.length : k === "svc" ? svcs.length : k === "net" ? nets.length : 0;
              return (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
                  <Icon name={ic} size={14} />
                  <span>{label}</span>
                  {cnt > 0 && <small>{cnt}</small>}
                </button>
              );
            })}
          </nav>

          {snapErr && <div className="glass empty err">{snapErr} <button type="button" className="btn sm" onClick={() => { setSnapErr(""); void loadSnap(true); }}>Retry</button></div>}

          {/* Overview Tab */}
          {tab === "ov" && (
            !snap ? <Skeleton cards={4} /> : (
              <div className="tm-grid2">
                <section className="panel glass">
                  <header><h2>Health &amp; Attention</h2></header>
                  <div className="tm-health">
                    {minDisk && diskPct >= 80 && (
                      <div className="tm-hrow warn">
                        <Icon name="hard-drive" size={16} />
                        <div><b>Disk {minDisk.mount} is {diskPct}% full</b><small>{fmtBytes(minDisk.free)} free of {fmtBytes(minDisk.size)}</small></div>
                      </div>
                    )}
                    {autoStopped.length > 0 && (
                      <div className="tm-hrow warn" onClick={() => { setSvcFilter("stopped"); setTab("svc"); }} style={{ cursor: "pointer" }}>
                        <Icon name="settings" size={16} />
                        <div><b>{autoStopped.length} automatic service(s) not running</b><small>{autoStopped.slice(0, 3).map(x => x.desc || x.name).join(", ")}</small></div>
                      </div>
                    )}
                    {discCount > 0 && (
                      <div className="tm-hrow warn" onClick={() => { setUserFilter("Disconnected"); setTab("users"); }} style={{ cursor: "pointer" }}>
                        <Icon name="users" size={16} />
                        <div><b>{discCount} disconnected session(s)</b><small>Still holding memory &amp; licences</small></div>
                      </div>
                    )}
                    {!(minDisk && diskPct >= 80) && !autoStopped.length && !discCount && (
                      <div className="tm-hrow ok"><Icon name="check" size={16} /><div><b>Machine looks healthy</b><small>No disk, service, or session warnings</small></div></div>
                    )}
                  </div>
                </section>

                <section className="panel glass">
                  <header>
                    <h2>Busiest — CPU &amp; RAM</h2>
                    <button type="button" className="btn xs" onClick={() => setTab("procs")}>All processes →</button>
                  </header>
                  <div className="tm-busy">
                    {topCpu.map(p => (
                      <div key={`c-${p.pid}`} className="tm-brow">
                        <span><b>{p.name}</b> <small className="faint">{p.user} · {p.pid}</small></span>
                        <b>{(p.cpu || 0).toFixed(1)}%</b>
                      </div>
                    ))}
                    <div className="tm-sep" />
                    {topMem.slice(0, 3).map(p => (
                      <div key={`m-${p.pid}`} className="tm-brow">
                        <span><b>{p.name}</b> <small className="faint">RAM</small></span>
                        <b>{fmtBytes(p.mem)}</b>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )
          )}

          {/* Users Tab */}
          {tab === "users" && (
            !snap ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <div className="toolbar flat" style={{ padding: "0 0 12px" }}>
                  <div className="search2"><Icon name="search" size={15} /><input placeholder="Search user, IP, or client…" value={q} onChange={e => setQ(e.target.value)} /></div>
                  <div className="seg">
                    {[["all", "All"], ["Connected", "Connected"], ["Idle", "Idle"], ["Disconnected", "Disconnected"]].map(([k, l]) => (
                      <button key={k} type="button" className={userFilter === k ? "on" : ""} onClick={() => setUserFilter(k)}>{l}</button>
                    ))}
                  </div>
                  {isWin && discCount > 0 && canOp("logoutdisc") && (
                    <button type="button" className="btn sm danger" disabled={busyKey === "logoutdisc"} onClick={() => askAct("logoutdisc", { op: "logoutdisc" }, "Sign out disconnected", `Sign out all ${discCount} disconnected session(s) on ${cur.name}?`, true)}>
                      Sign out disconnected ({discCount})
                    </button>
                  )}
                </div>
                {!filteredSessions.length ? <div className="empty">No matching sessions.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>User</th><th>Status</th><th>From</th><th>Idle</th><th /></tr></thead>
                      <tbody>
                        {filteredSessions.map(s => (
                          <tr key={String(s.id)}>
                            <td><b>{s.user}</b><div className="faint" style={{ fontSize: 11.5 }}>{s.tty || `session ${s.id}`}</div></td>
                            <td><Badge tone={s.status === "Connected" ? "ok" : s.status === "Disconnected" ? "warn" : "muted"}>{s.status || "Active"}</Badge></td>
                            <td className="faint">{s.from || s.client || "—"}</td>
                            <td className="faint">{s.idle || "—"}</td>
                            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                              {isWin && s.status !== "Disconnected" && canOp("msg") && (
                                <button type="button" className="btn xs" style={{ marginRight: 6 }} disabled={busyKey === `m-${s.id}`} onClick={() => setMsgDlg({ sid: String(s.id), user: String(s.user), text: "" })}>Message</button>
                              )}
                              {isWin && s.status !== "Disconnected" && canOp("disconnect") && (
                                <button type="button" className="btn xs" style={{ marginRight: 6 }} disabled={busyKey === `d-${s.id}`} onClick={() => askAct(`d-${s.id}`, { op: "disconnect", sid: String(s.id) }, "Disconnect session", `Disconnect ${s.user}?`)}>Disconnect</button>
                              )}
                              {canOp("logout") && (
                                <button type="button" className="btn xs danger" disabled={busyKey === `l-${s.id}`} onClick={() => askAct(`l-${s.id}`, { op: "logout", sid: String(s.id) }, "Sign out session", `Sign out ${s.user} (session ${s.id})?`, true)}>Sign out</button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}

          {/* Processes Tab */}
          {tab === "procs" && (
            !snap ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <div className="toolbar flat" style={{ padding: "0 0 12px" }}>
                  <div className="search2"><Icon name="search" size={15} /><input placeholder="Filter by name, PID, user…" value={q} onChange={e => setQ(e.target.value)} /></div>
                  <label className="chk"><input type="checkbox" checked={hideSys} onChange={e => setHideSys(e.target.checked)} /> Hide system</label>
                  <div className="seg">
                    {([["cpu", "CPU"], ["mem", "RAM"], ["name", "Name"]] as const).map(([k, l]) => (
                      <button key={k} type="button" className={procSort === k ? "on" : ""} onClick={() => setProcSort(k)}>{l}</button>
                    ))}
                  </div>
                </div>
                {!filteredProcs.length ? <div className="empty">No matching processes.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>Name</th><th>PID</th><th>User</th><th>CPU</th><th>Memory</th><th /></tr></thead>
                      <tbody>
                        {filteredProcs.slice(0, 150).map(p => (
                          <tr key={String(p.pid)}>
                            <td><b>{p.name}</b>{p.title && <div className="faint" style={{ fontSize: 11.5 }}>{p.title}</div>}</td>
                            <td className="mono faint">{p.pid}</td>
                            <td className="faint">{p.user || "—"}</td>
                            <td><b>{p.cpu != null ? `${Number(p.cpu).toFixed(1)}%` : "—"}</b></td>
                            <td>{fmtBytes(p.mem)}</td>
                            <td style={{ textAlign: "right" }}>
                              {canOp("kill") && (
                                <button type="button" className="btn xs danger" disabled={busyKey === `k-${p.pid}`} onClick={() => askAct(`k-${p.pid}`, { op: "kill", pid: Number(p.pid), tree: false, sig: "TERM" }, "End process", `End process ${p.name} (PID ${p.pid})?`, true)}>End task</button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}

          {/* Services Tab */}
          {tab === "svc" && (
            !snap ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <div className="toolbar flat" style={{ padding: "0 0 12px" }}>
                  <div className="search2"><Icon name="search" size={15} /><input placeholder="Search service…" value={q} onChange={e => setQ(e.target.value)} /></div>
                  <div className="seg">
                    {([["running", "Running"], ["stopped", "Stopped"], ["failed", "Failed"], ["all", "All"]] as const).map(([k, l]) => (
                      <button key={k} type="button" className={svcFilter === k ? "on" : ""} onClick={() => setSvcFilter(k)}>{l}</button>
                    ))}
                  </div>
                </div>
                {!filteredSvcs.length ? <div className="empty">No matching services.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>Service</th><th>Status</th><th>Startup</th><th>PID</th><th /></tr></thead>
                      <tbody>
                        {filteredSvcs.slice(0, 150).map(s => {
                          const running = isSvcRun(s);
                          return (
                            <tr key={String(s.name)}>
                              <td><b>{s.desc || s.name}</b><div className="faint" style={{ fontSize: 11.5 }}>{s.name}</div></td>
                              <td><Badge tone={running ? "ok" : isSvcFail(s) ? "crit" : "muted"}>{s.active}</Badge></td>
                              <td className="faint">{s.start || "—"}</td>
                              <td className="mono faint">{s.pid || "—"}</td>
                              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                {canOp("svc") && !running && (
                                  <button type="button" className="btn xs primary" disabled={busyKey === `s-${s.name}`} onClick={() => runAct(`s-${s.name}`, { op: "svc", name: s.name, do: "start" })}>Start</button>
                                )}
                                {canOp("svc") && running && (
                                  <>
                                    <button type="button" className="btn xs" style={{ marginRight: 6 }} disabled={busyKey === `r-${s.name}`} onClick={() => askAct(`r-${s.name}`, { op: "svc", name: s.name, do: "restart" }, "Restart service", `Restart ${s.name}?`)}>Restart</button>
                                    <button type="button" className="btn xs danger" disabled={busyKey === `x-${s.name}`} onClick={() => askAct(`x-${s.name}`, { op: "svc", name: s.name, do: "stop" }, "Stop service", `Stop ${s.name}?`, true)}>Stop</button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}

          {/* Network Tab */}
          {tab === "net" && (
            !snap ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <div className="toolbar flat" style={{ padding: "0 0 12px" }}>
                  <div className="search2"><Icon name="search" size={15} /><input placeholder="Filter process, IP, or port…" value={q} onChange={e => setQ(e.target.value)} /></div>
                  <div className="seg">
                    <button type="button" className={netFilter === "est" ? "on" : ""} onClick={() => setNetFilter("est")}>Established</button>
                    <button type="button" className={netFilter === "lis" ? "on" : ""} onClick={() => setNetFilter("lis")}>Listening</button>
                  </div>
                </div>
                {!filteredNet.length ? <div className="empty">No matching sockets.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>Process</th><th>Local</th><th>{netFilter === "est" ? "Peer" : "Service"}</th></tr></thead>
                      <tbody>
                        {filteredNet.slice(0, 150).map((n, idx) => {
                          const port = Number((String(n.local || "").match(/:(\d+)$/) || [])[1] || 0);
                          return (
                            <tr key={idx}>
                              <td><b>{n.proc || "—"}</b></td>
                              <td className="mono">{n.local}</td>
                              <td className="mono faint">{netFilter === "est" ? (n.peer || "—") : (SVC_PORTS[port] || (port ? `Port ${port}` : "—"))}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}

          {/* Sign-ins Tab */}
          {tab === "hist" && (
            !snap ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <div className="toolbar flat" style={{ padding: "0 0 12px" }}>
                  <div className="search2"><Icon name="search" size={15} /><input placeholder="Find a user or IP…" value={q} onChange={e => setQ(e.target.value)} /></div>
                  <small className="faint">{isWin ? "Last 48 hours · Remote Desktop events" : "Last 30 sign-ins (wtmp)"}</small>
                </div>
                {!(snap.history || []).filter(h => matchQ(h.user, h.from, h.event, h.status, h.tty)).length ? <div className="empty">No matching sign-in events.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>When</th><th>{isWin ? "Event" : "Where"}</th><th>User</th><th>From</th><th>{isWin ? "Session" : "Length"}</th></tr></thead>
                      <tbody>
                        {(snap.history || []).filter(h => matchQ(h.user, h.from, h.event, h.status, h.tty)).slice(0, 120).map((h, idx) => (
                          <tr key={idx}>
                            <td className="faint">{h.time ? new Date(h.time * 1000).toLocaleString() : h.start ? new Date(h.start * 1000).toLocaleString() : "—"}</td>
                            <td>{isWin ? <Badge tone={/Logon|Reconnect/i.test(h.event || "") ? "ok" : /Logoff|Disconnect/i.test(h.event || "") ? "warn" : "muted"}>{h.event || "—"}</Badge> : (h.tty || "—")}</td>
                            <td><b>{String(h.user || "—").split("\\").pop()}</b></td>
                            <td className="faint">{h.from || "—"}</td>
                            <td className="faint">{isWin ? (h.session || "—") : (h.dur || "—")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}

          {/* Activity Tab */}
          {tab === "act" && (
            !audit ? <Skeleton cards={4} /> : (
              <section className="panel glass">
                <header><h2>Recent Task Manager Activity</h2><small>{audit.length}</small></header>
                {!audit.length ? <div className="empty">No recorded actions yet.</div> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="t">
                      <thead><tr><th>When</th><th>By</th><th>Machine</th><th>Action</th><th>Target</th><th>Result</th></tr></thead>
                      <tbody>
                        {audit.slice(0, 100).map((a, idx) => (
                          <tr key={idx}>
                            <td className="faint">{a.ts ? new Date(a.ts * 1000).toLocaleString() : "—"}</td>
                            <td><b>{a.by || "—"}</b></td>
                            <td>{a.machine || a.t || "—"}</td>
                            <td>{a.op || "—"}</td>
                            <td className="mono faint">{a.name || "—"}</td>
                            <td className="faint">{a.result || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}
        </>
      )}
      {confirmDlg && (
        <Confirm
          danger={confirmDlg.danger}
          title={confirmDlg.title}
          text={confirmDlg.text}
          onYes={() => runAct(confirmDlg.key, confirmDlg.body)}
          onClose={() => setConfirmDlg(null)}
        />
      )}
      {msgDlg && (
        <Modal
          title={`Message ${msgDlg.user}`}
          width={440}
          onClose={() => setMsgDlg(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMsgDlg(null)}>Cancel</button>
              <button
                type="button"
                className="btn primary"
                disabled={!msgDlg.text.trim()}
                onClick={() => {
                  const { sid, text } = msgDlg;
                  setMsgDlg(null);
                  void runAct(`m-${sid}`, { op: "msg", sid, text: text.trim() });
                }}
              >
                Send
              </button>
            </>
          }
        >
          <input
            className="input"
            autoFocus
            placeholder="Message shown on their screen…"
            value={msgDlg.text}
            onChange={e => setMsgDlg({ ...msgDlg, text: e.target.value })}
            onKeyDown={e => {
              if (e.key === "Enter" && msgDlg.text.trim()) {
                const { sid, text } = msgDlg;
                setMsgDlg(null);
                void runAct(`m-${sid}`, { op: "msg", sid, text: text.trim() });
              }
            }}
          />
        </Modal>
      )}
    </div>
  );
}
