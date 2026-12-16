// Infrastructure map — the whole estate on one page: internet → firewall → network → Proxmox host → every container/VM (grouped by purpose),
// with live status, metrics, tags, services and domain state. Data: /api/infra (backend/app/infra.py). Read-only; refreshes every 30 s.
import { Icon } from "../components/bits";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PageHeader, Skeleton } from "../components/ui";
import { usePoll } from "../store";
import { Link } from "react-router-dom";
import { safeHref } from "../lib/safe";
import "./infra.css";

type N = { id: string; label: string; kind: string; group: string; status: string; desc?: string; ip?: string; tags?: string[]; domain?: string; maint?: string; windows?: boolean; link?: string | null; vmid?: string; metrics: Record<string, number | null | undefined>; meta: Record<string, string> };
type E = { a: string; b: string; kind: string };
type G = { key: string; name: string; color: string; icon: string; desc: string };
type D = { cloudflare?: { zone: string; tunnel: string; connections: number; colos: string[]; apps: number; allow: number; bypass: number; sites: number; ssl?: string; dns_records: number; proxied: number } | null; generated: number; groups: G[]; nodes: N[]; edges: E[]; counts: Record<string, number>; pools: { name: string; used: number; size: number; pct: number | null; plugin: string; up: boolean }[]; domain: { name: string; joined: string[]; pending: string[]; windows: string[] } };

const GL: Record<string, string> = {
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  network: "M12 4v6M5 20v-4h14v4M12 10v6M4 16h16M9 4h6v4H9z",
  server: "M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01",
  shield: "M12 3l8 3v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6z",
  briefcase: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  laptop: "M5 6h14v9H5zM2 19h20",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  wrench: "M14 6a4 4 0 0 0 5 5l-9 9a2.5 2.5 0 0 1-4-4z",
  printer: "M7 9V4h10v5M6 17H4v-6h16v6h-2M7 14h10v6H7z",
  ct: "M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10",
  vm: "M3 5h18v11H3zM8 20h8M12 16v4",
  host: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  pool: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  net: "M3 14c5-6 13-6 18 0M6 17c3-3.5 9-3.5 12 0M12 20h.01",
  phone: "M6 3h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 6a2 2 0 0 1 2-3z",
  cctv: "M3 8l10-3 2 5-10 3zM15 9l6-2v6l-6-2M8 15v5",
  storage: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6",
  internet: "M3 17a5 5 0 0 1 3-9 6 6 0 0 1 11 1 4 4 0 0 1 1 8z",
  cloud: "M3 17a5 5 0 0 1 3-9 6 6 0 0 1 11 1 4 4 0 0 1 1 8zM9 13l2 2 4-4",
  tunnel: "M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4",
  access: "M12 3l8 3v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6zM9.5 12.5l2 2 3.5-4",
  site: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  svc: "M5 12h14M12 5v14",
  other: "M12 12h.01M5 12h.01M19 12h.01",
};
const Ic = ({ k, size = 20 }: { k: string; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={GL[k] || GL.other} /></svg>;
const pct = (v?: number | null) => (v == null ? "—" : Math.round(v * 100) + "%");
const up = (s?: number | null) => (s == null ? "—" : s > 172800 ? Math.floor(s / 86400) + " days" : s > 7200 ? Math.floor(s / 3600) + " h" : Math.floor(s / 60) + " min");
const DOM: Record<string, [string, string]> = { joined: ["Domain joined", "ok"], pending: ["Join pending", "warn"], dc: ["Domain controller", "info"], windows: ["Windows server · not joined (by policy)", "mute"] };
const Bar = ({ v, label }: { v?: number | null; label: string }) => v == null ? null : <div className="im-bar" title={`${label} ${pct(v)}`}><span>{label}</span><i><b style={{ width: Math.min(100, v * 100) + "%" }} className={v > 0.9 ? "bad" : v > 0.75 ? "warn" : ""} /></i><em>{pct(v)}</em></div>;

export default function InfraMap() {
  const { data: d, error: err, refresh } = usePoll<D>("/api/infra", 15000);
  const { data: rb } = usePoll<{ runbooks: { id: string; title: string; targets: string[] }[] }>("/api/runbooks", 300000);
  const [view, setView] = useState<"map" | "groups">("map"), [q, setQ] = useState(""), [gf, setGf] = useState<string>("all"), [bad, setBad] = useState(false), [sel, setSel] = useState<string | null>(null), [hov, setHov] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null), refs = useRef<Record<string, HTMLElement | null>>({});
  const [paths, setPaths] = useState<{ d: string; k: string; a: string; b: string }[]>([]);
  const G = useMemo(() => Object.fromEntries((d?.groups || []).map(g => [g.key, g])), [d]);
  const by = useMemo(() => Object.fromEntries((d?.nodes || []).map(n => [n.id, n])), [d]);
  const match = (n: N) => (gf === "all" || n.group === gf) && (!bad || n.status !== "up") && (!q || (n.label + " " + (n.desc || "") + " " + (n.ip || "") + " " + (n.tags || []).join(" ")).toLowerCase().includes(q.toLowerCase()));
  const svcOf = (id: string) => (d?.edges || []).filter(e => e.a === id && e.kind === "serves").map(e => by[e.b]).filter(Boolean);
  const linked = useMemo(() => { const s = new Set<string>(); const f = sel || hov; if (f) { s.add(f); (d?.edges || []).forEach(e => { if (e.a === f) s.add(e.b); if (e.b === f) s.add(e.a); }); } return s; }, [d, sel, hov]);
  const focus = sel || hov;
  const tier = (grp: string[]) => (d?.nodes || []).filter(n => grp.includes(n.group) && !(n.kind === "svc" && by["host"] && (d?.edges || []).some(e => e.b === n.id && e.kind === "serves")) && match(n));
  const edge = tier(["edge"]), net = tier(["network"]).filter(n => n.kind === "net"), hostN = tier(["compute"]).filter(n => n.kind === "host" || n.kind === "pool" || n.kind === "storage"), dev = tier(["devices"]), cfn = tier(["cloudflare"]);
  const guests = (d?.nodes || []).filter(n => (n.kind === "ct" || n.kind === "vm") && match(n));
  const gcl = ["identity", "business", "endpoint", "platform", "tools"].map(k => [k, guests.filter(n => n.group === k)] as const).filter(([, l]) => l.length);

  useLayoutEffect(() => {
    const draw = () => {
      const st = stage.current; if (!st || !d || view !== "map") return; const o = st.getBoundingClientRect(), out: typeof paths = [];
      for (const e of (d.edges || [])) {
        if (!["wan", "lan", "runs", "storage", "cf"].includes(e.kind) && !(focus && (e.a === focus || e.b === focus))) continue;
        const A = refs.current[e.a], B = refs.current[e.b]; if (!A || !B) continue;
        const a = A.getBoundingClientRect(), b = B.getBoundingClientRect(); const down = b.top >= a.bottom - 4;
        const x1 = a.left + a.width / 2 - o.left, y1 = (down ? a.bottom : a.top) - o.top, x2 = b.left + b.width / 2 - o.left, y2 = (down ? b.top : b.bottom) - o.top, m = Math.max(24, Math.abs(y2 - y1) / 2);
        out.push({ d: `M${x1} ${y1} C${x1} ${y1 + (down ? m : -m)} ${x2} ${y2 + (down ? -m : m)} ${x2} ${y2}`, k: e.kind, a: e.a, b: e.b });
      }
      setPaths(out);
    };
    draw(); const ro = new ResizeObserver(draw); if (stage.current) ro.observe(stage.current); window.addEventListener("resize", draw);
    const t = setTimeout(draw, 400); return () => { ro.disconnect(); window.removeEventListener("resize", draw); clearTimeout(t); };
  }, [d, view, q, gf, bad, focus]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);

  if (err && !d) return <div className="page im"><PageHeader title="Infrastructure map" icon="network" /><div className="glass empty err">{err}</div></div>;
  if (!d) return <div className="page"><Skeleton cards={6} /></div>;
  const S = sel ? by[sel] : null, c = d.counts || { up: 0, down: 0 };
  const card = (n: N, small = false) => {
    const g = G[n.group], dim = focus && !linked.has(n.id), sv = svcOf(n.id), wi = n.windows;
    return (
      <button key={n.id} ref={el => { refs.current[n.id] = el; }} className={`im-card ${n.status} ${sel === n.id ? "sel" : ""} ${dim ? "dim" : ""} ${small ? "sm" : ""}`} style={{ ["--gc" as string]: g?.color }}
        onClick={() => setSel(sel === n.id ? null : n.id)} onMouseEnter={() => setHov(n.id)} onMouseLeave={() => setHov(null)} aria-pressed={sel === n.id}>
        <span className="im-ic"><Ic k={n.kind === "net" ? "net" : n.kind} /></span>
        <span className="im-tx"><b>{n.label}</b><small>{n.ip || n.desc || ""}</small></span>
        <i className={`im-dot ${n.status}`} title={n.status} />
        {!small && (n.metrics.cpu != null || n.metrics.mem != null) && <span className="im-mini"><Bar v={n.metrics.cpu} label="CPU" /><Bar v={n.metrics.mem} label="RAM" /></span>}
        {!small && <span className="im-chips">{n.maint && <em className="warn" title={n.maint}><Icon name="wrench" size={11} /> Maintenance</em>}{n.vmid && <em>{n.kind === "vm" ? "VM" : "CT"} {n.vmid}</em>}{n.domain && DOM[n.domain] && <em className={DOM[n.domain][1]}>{n.domain === "joined" ? "AD" : n.domain === "pending" ? "AD soon" : n.domain === "dc" ? "DC" : "Windows"}</em>}{wi && null}{sv.length > 0 && <em>{sv.length} service{sv.length > 1 ? "s" : ""}</em>}</span>}
      </button>);
  };
  const lane = (title: string, sub: string, list: N[], key: string, small = true) => list.length ? <section className="im-lane" key={key}><header><h3>{title}</h3><small>{sub}</small></header><div className="im-row">{list.map(n => card(n, small))}</div></section> : null;
  return (
    <div className="page im">
      <PageHeader title="Infrastructure map" sub="Every system, how it connects and whether it is healthy — click anything for details." icon="network" color={["#5e5ce6", "#64d2ff"]}
        actions={<><Link className="btn" to="/estate3d">3D view</Link><button className="ib" title="Refresh" onClick={refresh}>↻</button></>} />
      <div className="im-kpis">
        <div><b>{(d.nodes || []).filter(n => n.kind === "ct" || n.kind === "vm").length}</b><small>Servers (VM + CT)</small></div>
        <div className="ok"><b>{c.up}</b><small>Up</small></div>
        <div className={c.down ? "bad" : ""}><b>{c.down}</b><small>Down</small></div>
        <div><b>{(d.domain?.joined || []).length}<em>/{(d.domain?.joined || []).length + (d.domain?.pending || []).length}</em></b><small>Linux joined to AD</small></div>
        <div><b>{(d.domain?.windows || []).length}</b><small>Windows servers · not joined</small></div>
        <div><b>{(d.nodes || []).filter(n => n.kind === "svc").length}</b><small>Monitored services</small></div>
        {d.cloudflare && <div><b>{d.cloudflare.sites}</b><small>Public sites (Cloudflare)</small></div>}
      </div>
      <div className="im-bar2">
        <div className="im-seg" role="tablist"><button className={view === "map" ? "on" : ""} onClick={() => setView("map")}>Flow map</button><button className={view === "groups" ? "on" : ""} onClick={() => setView("groups")}>By purpose</button></div>
        <input type="search" placeholder="Search name, IP, tag…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
        <label className="im-tg"><input type="checkbox" checked={bad} onChange={e => setBad(e.target.checked)} /> Problems only</label>
        <div className="im-fil"><button className={gf === "all" ? "on" : ""} onClick={() => setGf("all")}>All</button>{(d.groups || []).map(g => <button key={g.key} className={gf === g.key ? "on" : ""} style={{ ["--gc" as string]: g.color }} onClick={() => setGf(gf === g.key ? "all" : g.key)}><i />{g.name}</button>)}</div>
      </div>
      <div className="im-main">
        <div className="im-stage" ref={stage} onClick={e => { if (e.target === e.currentTarget) setSel(null); }}>
          {view === "map" ? <>
            <svg className="im-wires" aria-hidden>{paths.map((p, i) => <path key={i} d={p.d} className={`${p.k} ${focus && (p.a === focus || p.b === focus) ? "hot" : focus ? "cold" : ""}`} />)}</svg>
            {lane("Internet & edge", "ISP links and reachability", edge, "e")}
            {lane("Cloudflare", d.cloudflare ? `${d.cloudflare.zone} · tunnel ${d.cloudflare.tunnel} · ${d.cloudflare.sites} public sites · ${d.cloudflare.apps} Access apps` : "Public DNS, tunnel and Zero Trust Access", cfn, "c")}
            {lane("Network", "Firewall, switches and access points", net, "n")}
            {lane("Proxmox host & storage", "The hypervisor runs every VM and container", hostN, "h", false)}
            <div className="im-clusters">{gcl.map(([k, l]) => <section key={k} className="im-cl" style={{ ["--gc" as string]: G[k]?.color }}><header><span><Ic k={G[k]?.icon} size={16} /></span><div><h3>{G[k]?.name}</h3><small>{G[k]?.desc}</small></div><em>{l.length}</em></header><div className="im-cg">{l.map(n => card(n))}</div></section>)}</div>
            {lane("Office devices", "Printers, phones, cameras, other devices", dev, "d")}
          </> : <div className="im-groups">{(d.groups || []).map(g => { const l = (d.nodes || []).filter(n => n.group === g.key && match(n)); return l.length ? <section key={g.key} className="im-cl" style={{ ["--gc" as string]: g.color }}><header><span><Ic k={g.icon} size={16} /></span><div><h3>{g.name}</h3><small>{g.desc}</small></div><em>{l.length}</em></header><div className="im-cg">{l.map(n => card(n, n.kind === "svc" || n.kind === "net"))}</div></section> : null; })}</div>}
          {!(d.nodes || []).some(match) && <p className="faint" style={{ padding: 24 }}>Nothing matches your filters.</p>}
        </div>
        <aside className={`im-side ${S ? "open" : ""}`} aria-live="polite">
          {S ? <>
            <button className="im-x" onClick={() => setSel(null)} aria-label="Close">✕</button>
            <div className="im-hd" style={{ ["--gc" as string]: G[S.group]?.color }}><span className="im-ic big"><Ic k={S.kind === "net" ? "net" : S.kind} size={26} /></span><div><h2>{S.label}</h2><small>{G[S.group]?.name}</small></div></div>
            {S.maint && <p className="im-pill warn"><Icon name="wrench" size={13} /> In maintenance: {S.maint}</p>}<p className={`im-st ${S.status}`}><i className={`im-dot ${S.status}`} />{S.status === "up" ? "Working" : S.status === "down" ? "Not responding" : "No data"}</p>
            {S.desc && <p>{S.desc}</p>}
            <dl>{S.ip && <><dt>Address</dt><dd>{S.ip}</dd></>}{S.vmid && <><dt>ID</dt><dd>{S.kind === "vm" ? "VM" : "Container"} {S.vmid}</dd></>}{S.metrics.uptime != null && <><dt>Uptime</dt><dd>{up(S.metrics.uptime)}</dd></>}
              {S.domain && DOM[S.domain] && <><dt>Domain</dt><dd><span className={`im-pill ${DOM[S.domain][1]}`}>{DOM[S.domain][0]}</span> <small>{d.domain.name}</small></dd></>}
              {Object.entries(S.meta || {}).filter(([k, v]) => v && k !== "ID").map(([k, v]) => <><dt key={k}>{k}</dt><dd>{v}</dd></>)}</dl>
            <div className="im-bars"><Bar v={S.metrics.cpu} label="CPU" /><Bar v={S.metrics.mem} label="Memory" /><Bar v={S.metrics.disk} label={S.kind === "pool" ? "Used" : "Disk"} /></div>
            {!!S.tags?.length && <div className="im-tags">{S.tags.map(t => <span key={t}>#{t}</span>)}</div>}
            {(() => { const s = svcOf(S.id); return s.length ? <><h4>Services it runs</h4><div className="im-svcs">{s.map(x => <button key={x.id} className={x.status} onClick={() => setSel(x.id)}><i className={`im-dot ${x.status}`} />{x.label}</button>)}</div></> : null; })()}
            {(() => { const rel = d.edges.filter(e => (e.a === S.id || e.b === S.id) && e.kind !== "serves").map(e => ({ n: by[e.a === S.id ? e.b : e.a], k: e.kind, out: e.a === S.id })).filter(r => r.n); return rel.length ? <><h4>Connected to</h4><div className="im-svcs">{rel.slice(0, 30).map((r, i) => <button key={i} className={r.n.status} onClick={() => setSel(r.n.id)}><i className={`im-dot ${r.n.status}`} />{r.n.label}<small>{r.k === "runs" ? (r.out ? "runs" : "runs on") : r.k.startsWith("auth") ? "AD login" : r.k}</small></button>)}</div></> : null; })()}
            {(() => { const r = (rb?.runbooks || []).filter(x => x.targets.includes(S.id)); return r.length ? <><h4>Runbooks</h4><div className="im-svcs">{r.map(x => <Link key={x.id} to={`/runbooks?open=${x.id}`} className="im-link"><Icon name="book-open" size={13} /> {x.title}</Link>)}</div></> : null; })()}
            {S.link && safeHref(S.link) && (/^\/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files)\b/.test(S.link)
              ? <Link className="btn primary" to={safeHref(S.link)}>Open</Link>
              : <a className="btn primary" href={safeHref(S.link)} target={S.link.startsWith("/") ? undefined : "_blank"} rel="noopener noreferrer">Open</a>)}
          </> : <div className="im-hint"><b>Pick anything on the map</b><p className="faint">Its connections light up and the details appear here. Esc clears the selection.</p>
            <h4>Storage pools</h4>{(d.pools || []).map(p => <Bar key={p.name} v={p.pct == null ? null : p.pct / 100} label={p.name} />)}
            <h4>Legend</h4><div className="im-leg"><span><i className="im-dot up" />Working</span><span><i className="im-dot down" />Down</span><span><i className="im-dot unknown" />No data</span></div></div>}
        </aside>
      </div>
    </div>
  );
}
