// Power manager (superadmins only): the Proxmox host, every VM and container, TrueNAS and the Windows PCs.
// Each action opens a confirmation that says exactly what will happen to which machine, and asks for its name.
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton } from "../components/ui";
import { SearchExpand } from "../motion";
import { useApp } from "../store";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
interface Act { key: string; label: string; icon: string; tone?: "danger" | "warn"; what: string }
const ACTS: Record<string, Act> = {
  start: { key: "start", label: "Start", icon: "play", what: "Boots the machine." },
  resume: { key: "resume", label: "Resume", icon: "play", what: "Unfreezes it; programs carry on where they were." },
  wake: { key: "wake", label: "Wake up", icon: "power", what: "Sends Wake-on-LAN through MeshCentral." },
  shutdown: { key: "shutdown", label: "Shut down", icon: "power", tone: "warn", what: "Asks the operating system to shut down cleanly (programs get to save). Up to 3 minutes." },
  freeze: { key: "freeze", label: "Freeze", icon: "pause", tone: "warn", what: "Pauses it instantly in memory. Nothing runs and nobody can reach it until you resume it." },
  reboot: { key: "reboot", label: "Reboot", icon: "refresh", tone: "warn", what: "Restarts it cleanly through the operating system." },
  reset: { key: "reset", label: "Hard reboot", icon: "zap", tone: "danger", what: "Restarts it immediately, like pressing the reset button. Unsaved work and open files can be lost." },
  stop: { key: "stop", label: "Hard stop", icon: "square", tone: "danger", what: "Cuts power immediately, like pulling the plug. Unsaved work and open files can be lost; databases may need recovery." },
};
const gb = (n?: number) => (n ? `${(n / 1073741824).toFixed(n > 1e11 ? 0 : 1)} GB` : "—");
const up = (s?: number) => (!s ? "—" : s > 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
const ICON: Record<string, string> = { host: "server", vm: "monitor", container: "box", nas: "hard-drive", pc: "laptop" };
const KIND_LABEL: Record<string, string> = { host: "Proxmox host", vm: "Virtual machine", container: "Container", nas: "Storage (TrueNAS)", pc: "Windows PC" };

function actionsFor(m: Item): string[] {
  if (m.kind === "host" || m.kind === "nas") return ["reboot", "shutdown"];
  if (m.kind === "pc") return m.status === "running" ? ["reboot", "shutdown", "freeze", "stop"] : ["wake"];
  if (m.status !== "running") return ["start"];
  if (m.paused) return ["resume", "stop"];
  return ["shutdown", "reboot", "freeze", "reset", "stop"];
}

export default function Power({ call }: { call: Call }) {
  const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [err, setErr] = useState(""), [n, setN] = useState(0);
  const [q, setQ] = useState(""), [flt, setFlt] = useState("all");
  const [ask, setAsk] = useState<{ m: Item; a: Act } | null>(null), [typed, setTyped] = useState(""), [busy, setBusy] = useState(false);
  const postTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(postTimer.current), []);
  useEffect(() => {
    let alive = true;
    const load = (initial = false) => {
      if (!initial && document.hidden) return;
      if (initial) setErr("");
      call<Item>("GET", "overview").then(x => { if (alive) { setD(x); setErr(""); } }).catch(e => { if (alive && initial) setErr(e.message); });
    };
    load(true);
    const t = setInterval(() => load(false), 15000);
    const vis = () => { if (!document.hidden) load(false); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [call, n]);
  const all: Item[] = useMemo(() => (d ? [...d.nodes, ...(d.nas || []), ...d.guests, ...(d.pcs || [])] : []), [d]);
  if (err) return <div className="glass empty err">{err}<div style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setN(x => x + 1)}><Icon name="refresh" size={14} />Try again</button></div></div>;
  if (!d) return <Skeleton cards={8} />;
  const shown = all.filter(m => (flt === "all" || (flt === "running" ? m.status === "running" && !m.paused : flt === "stopped" ? m.status !== "running" : flt === "frozen" ? m.paused : m.kind === flt))
    && (!q || `${m.name} ${m.vmid || ""} ${m.ip || ""} ${(m.tags || []).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const groups: [string, Item[]][] = [["Host", shown.filter(m => m.kind === "host")], ["Storage", shown.filter(m => m.kind === "nas")], ["Virtual machines", shown.filter(m => m.kind === "vm")], ["Containers", shown.filter(m => m.kind === "container")], ["Windows PCs", shown.filter(m => m.kind === "pc")]];
  const count = (f: (m: Item) => boolean) => all.filter(f).length;
  const run = async () => {
    if (!ask || busy) return;
    setBusy(true);
    try { const r = await call<Item>("POST", "act", { id: ask.m.id, action: ask.a.key, confirm: typed }); toast(String(r.message || "Done")); setAsk(null); window.clearTimeout(postTimer.current); postTimer.current = window.setTimeout(() => setN(x => x + 1), 2500); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const needsName = ask && !["start", "resume", "wake"].includes(ask.a.key);
  return (
    <>
      {!d.ready && <div className="panel glass pw-note"><Icon name="circle-alert" size={18} /><div><b>Read-only for now.</b> Power actions need a Proxmox token with power rights (pve-power.env), which hasn't been created yet. Containers and VMs are listed; PCs and TrueNAS already work.</div></div>}
      <section className="tiles anim-stagger">
        {[["All", all.length, "", "all"], ["Running", count(m => m.status === "running" && !m.paused), "ok", "running"], ["Stopped / offline", count(m => m.status !== "running"), "", "stopped"], ["Frozen", count(m => !!m.paused), "warn", "frozen"],
          ["VMs", count(m => m.kind === "vm"), "", "vm"], ["Containers", count(m => m.kind === "container"), "", "container"], ["PCs", count(m => m.kind === "pc"), "", "pc"]].map(([l, v, t, f]) => (
          <button key={String(f)} className={`tile2 ${t || ""}` + (flt === f ? " on" : "")} onClick={() => setFlt(String(f))}><b>{v}</b><span>{l}</span></button>))}
      </section>
      <div className="toolbar glass"><SearchExpand align="left" value={q} onChange={setQ} placeholder="Find a machine, ID, IP or tag…" ariaLabel="Find a machine" hint="" /><span className="faint">{shown.length} of {all.length}</span><span className="spacer" style={{ flex: 1 }} /><button className="ib" title="Refresh" aria-label="Refresh machines" onClick={() => setN(x => x + 1)}><Icon name="refresh" /></button></div>
      {groups.filter(g => g[1].length).map(([g, list]) => (
        <section key={g} className="cgroup"><h3 className="cgroup-h">{g}<small>{list.length}</small></h3>
          <div className="cards pw-cards anim-stagger">{list.map(m => {
            const st: [string, string] = m.paused ? ["Frozen", "warn"] : m.status === "running" ? ["Running", "ok"] : m.status === "offline" ? ["Offline", ""] : [String(m.status || "—"), "crit"];
            const memPct = m.maxmem ? (100 * (m.mem || 0)) / m.maxmem : null;
            return (
              <article key={m.id} className={"card pw-card" + (m.quarantined ? " quar" : "")}>
                <div className="row"><span className={"mdi pw-ic " + (m.paused ? "frozen" : m.status === "running" ? "on" : "off")}><Icon name={ICON[m.kind]} size={20} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><b>{m.name}</b><small>{[KIND_LABEL[m.kind], m.vmid && `ID ${m.vmid}`, m.ip, m.os].filter(Boolean).join(" · ")}</small></div>
                  <Badge tone={st[1]}>{st[0]}</Badge></div>
                {(m.kind === "vm" || m.kind === "container" || m.kind === "host") && m.status === "running" && <>
                  <div className="meter" title="CPU"><span>CPU {m.cpu}%{m.cores ? ` of ${m.cores} cores` : ""}</span><i style={{ width: `${Math.min(100, m.cpu || 0)}%` }} /></div>
                  {memPct !== null && <div className="meter"><span>Memory {gb(m.mem)} of {gb(m.maxmem)}</span><i style={{ width: `${memPct}%`, background: memPct > 90 ? "var(--crit)" : undefined }} /></div>}</>}
                <div className="kvs">
                  {m.uptime ? <div><span>Up for</span><b>{up(m.uptime)}</b></div> : null}
                  {m.kind === "host" && <div><span>Guests running</span><b>{m.guests_running}</b></div>}
                  {m.kind === "pc" && <div><span>Signed in</span><b>{(m.users || []).join(", ") || "—"}</b></div>}
                  {m.kind === "pc" && <div><span>Group</span><b>{m.group || "—"}</b></div>}
                  {m.kind === "vm" && <div><span>Guest agent</span><b>{m.agent ? "Yes" : "No"}</b></div>}
                  {m.lock && <div><span>Locked</span><b>{m.lock}</b></div>}
                  {m.version && <div><span>Version</span><b>{m.version}</b></div>}
                  {(m.tags || []).length > 0 && <div><span>Tags</span><b>{m.tags.join(", ")}</b></div>}
                </div>
                {m.quarantined && <div className="chips sm"><Badge tone="crit">Quarantined</Badge></div>}
                <div className="cfoot pw-acts">{actionsFor(m).map(k => { const a = ACTS[k]; return <button key={k} className={"btn sm" + (a.tone === "danger" ? " danger" : "") + (k === "start" || k === "resume" || k === "wake" ? " primary" : "")} onClick={() => { setTyped(""); setAsk({ m, a }); }} title={a.what}><Icon name={a.icon} size={14} />{a.label}</button>; })}</div>
              </article>
            );
          })}</div>
        </section>
      ))}
      {ask && <Modal title={`${ask.a.label} · ${ask.m.name}`} onClose={() => setAsk(null)} width={520}
        footer={<><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className={"btn " + (ask.a.tone === "danger" ? "danger" : "primary")} disabled={busy || (!!needsName && typed.trim().toLowerCase() !== String(ask.m.name).toLowerCase())} onClick={run}><Icon name={ask.a.icon} size={14} />{busy ? "Sending…" : ask.a.label}</button></>}>
        <div className={"pw-what " + (ask.a.tone || "")}><Icon name={ask.a.tone === "danger" ? "circle-alert" : "info"} size={18} /><span>{ask.a.what}</span></div>
        <div className="kvs big" style={{ margin: "12px 0" }}>
          <div><span>Machine</span><b>{ask.m.name}</b></div><div><span>Type</span><b>{KIND_LABEL[ask.m.kind]}{ask.m.vmid ? ` · ID ${ask.m.vmid}` : ""}</b></div>
          <div><span>Now</span><b>{ask.m.paused ? "Frozen" : ask.m.status}</b></div>
          {ask.m.uptime ? <div><span>Up for</span><b>{up(ask.m.uptime)}</b></div> : null}
          {ask.m.ip && <div><span>Address</span><b>{ask.m.ip}</b></div>}
          {ask.m.kind === "pc" && <div><span>Signed in</span><b>{(ask.m.users || []).join(", ") || "nobody"}</b></div>}
        </div>
        {ask.m.kind === "host" && <p className="err">This is the hypervisor: all {ask.m.guests_running} running VMs and containers (ERP servers, domain controller, this dashboard…) go down with it.</p>}
        {/erp|dc|directory/i.test(ask.m.name) && ask.m.kind !== "host" && <p className="t-warn">This machine serves other people (ERP / sign-in). Expect them to be disconnected.</p>}
        {ask.m.name === "debian" && <p className="t-warn">This container runs this dashboard — the page stops responding until it is back.</p>}
        {needsName && <div className="field"><label>Type <b>{ask.m.name}</b> to confirm</label><input className="input" autoFocus value={typed} onChange={e => setTyped(e.target.value)} onKeyDown={e => e.key === "Enter" && typed.trim().toLowerCase() === String(ask.m.name).toLowerCase() && run()} /></div>}
      </Modal>}
    </>
  );
}
