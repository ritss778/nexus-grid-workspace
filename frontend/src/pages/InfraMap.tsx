// Infrastructure map — the whole estate on one page: internet → firewall → network → Proxmox host → every container/VM (grouped by purpose),
// with live status, metrics, tags, services and domain state. Data: /api/infra. Read-only; refreshes every 15 s.
import { Icon } from "../components/bits";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { PageHeader, Skeleton, useEsc } from "../components/ui";
import { usePoll } from "../store";
import { Link } from "react-router-dom";
import { safeHref } from "../lib/safe";
import { apClients, freshnessInfo, kindLabel, lastAnsweredText, normStatus, statusLabel, type InfraStatus } from "../lib/infraState";
import InfraNetwork from "./infra-network";
import "./infra.css";

type N = {
  id: string;
  label: string;
  kind: string;
  group: string;
  status: string;
  last_seen?: number | null;
  desc?: string;
  ip?: string;
  tags?: string[];
  domain?: string;
  maint?: string;
  windows?: boolean;
  link?: string | null;
  vmid?: string;
  metrics: Record<string, number | null | undefined>;
  meta: Record<string, string>;
};
type E = { a: string; b: string; kind: string };
type G = { key: string; name: string; color: string; icon: string; desc: string };
type D = {
  cloudflare?: { zone: string; tunnel: string; connections: number; colos: string[]; apps: number; allow: number; bypass: number; sites: number; ssl?: string; dns_records: number; proxied: number } | null;
  generated: number;
  groups: G[];
  nodes: N[];
  edges: E[];
  counts: { up?: number; down?: number; off?: number; unknown?: number } & Record<string, number>;
  pools: { name: string; used: number; size: number; pct: number | null; plugin: string; up: boolean }[];
  domain: { name: string; joined: string[]; pending: string[]; windows: string[] };
};
type StatusFilter = "all" | "up" | "down" | "off";
type ChangeItem = { id: string; nodeId: string; text: string; to: InfraStatus; at: number };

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
const Ic = ({ k, size = 20 }: { k: string; size?: number }) =>
  k === "ap"
    ? <Icon name="wifi" size={size} />
    : <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={GL[k] || GL.other} /></svg>;

const pct = (v?: number | null) => (v == null ? "—" : Math.round(v * 100) + "%");
const upTime = (s?: number | null) => (s == null ? "—" : s > 172800 ? Math.floor(s / 86400) + " days" : s > 7200 ? Math.floor(s / 3600) + " h" : Math.floor(s / 60) + " min");
const DOM: Record<string, [string, string]> = { joined: ["Domain joined", "ok"], pending: ["Join pending", "warn"], dc: ["Domain controller", "info"], windows: ["Windows server · not joined (by policy)", "mute"] };
const FOLD_KEY = "nexus-im-folded";

function readFolded(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(FOLD_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" ? obj : {};
  } catch {
    return {};
  }
}

function barTone(v: number): string {
  if (v > 0.9) return "bad";
  if (v > 0.8) return "warn";
  return "";
}

const Bar = ({ v, label }: { v?: number | null; label: string }) =>
  v == null ? null : (
    <div className="im-bar" title={`${label} ${pct(v)}`}>
      <span>{label}</span>
      <i><b style={{ width: Math.min(100, v * 100) + "%" }} className={barTone(v)} /></i>
      <em>{pct(v)}</em>
    </div>
  );

function groupSummary(list: N[]): string {
  let working = 0, down = 0, off = 0, unk = 0;
  for (const n of list) {
    const s = normStatus(n.status);
    if (s === "up") working++;
    else if (s === "down") down++;
    else if (s === "off") off++;
    else unk++;
  }
  const parts: string[] = [];
  if (working) parts.push(`${working} working`);
  if (down) parts.push(`${down} not responding`);
  if (off) parts.push(`${off} switched off`);
  if (unk) parts.push(`${unk} no data`);
  return parts.length ? parts.join(", ") : "0 devices";
}

function changePhrase(label: string, to: InfraStatus): string {
  if (to === "up") return `${label} is working again`;
  if (to === "down") return `${label} stopped responding`;
  if (to === "off") return `${label} was switched off`;
  return `${label} has no data`;
}

export default function InfraMap() {
  const { data: d, error: err, refresh, mutate } = usePoll<D>("/api/infra", 15000);
  const { data: rb } = usePoll<{ runbooks: { id: string; title: string; targets: string[] }[] }>("/api/runbooks", 300000);
  const [view, setView] = useState<"map" | "groups">("map");
  const [q, setQ] = useState("");
  const [gf, setGf] = useState<string>("all");
  const [sf, setSf] = useState<StatusFilter>("all");
  const [sel, setSel] = useState<string | null>(null);
  const [hov, setHov] = useState<string | null>(null);
  const [canTerminal, setCanTerminal] = useState(false);
  const [folded, setFolded] = useState<Record<string, boolean>>(readFolded);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErr, setRefreshErr] = useState("");
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [changes, setChanges] = useState<ChangeItem[]>([]);
  const [changedIds, setChangedIds] = useState<Record<string, number>>({});
  const [liveMsg, setLiveMsg] = useState("");
  const prevStatus = useRef<Map<string, InfraStatus> | null>(null);

  const handleTerminal = useCallback((v: boolean) => setCanTerminal(v), []);
  const stage = useRef<HTMLDivElement>(null), refs = useRef<Record<string, HTMLElement | null>>({});
  const [paths, setPaths] = useState<{ d: string; k: string; a: string; b: string }[]>([]);

  useEffect(() => {
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!d?.nodes) return;
    const nextMap = new Map<string, InfraStatus>();
    for (const n of d.nodes) nextMap.set(n.id, normStatus(n.status));
    const prev = prevStatus.current;
    prevStatus.current = nextMap;
    if (!prev) return;
    const now = Date.now();
    const detected: ChangeItem[] = [];
    const hit: Record<string, number> = {};
    for (const n of d.nodes) {
      const oldS = prev.get(n.id);
      const newS = nextMap.get(n.id)!;
      if (oldS && oldS !== newS) {
        const text = changePhrase(n.label, newS);
        detected.push({ id: `${n.id}-${now}-${newS}`, nodeId: n.id, text, to: newS, at: now });
        hit[n.id] = now;
      }
    }
    if (detected.length) {
      setChanges(cur => [...detected, ...cur].slice(0, 5));
      setChangedIds(cur => ({ ...cur, ...hit }));
      setLiveMsg(detected.map(x => x.text).join(". "));
      window.setTimeout(() => {
        setChangedIds(cur => {
          const copy = { ...cur };
          for (const k of Object.keys(hit)) if (copy[k] === hit[k]) delete copy[k];
          return copy;
        });
      }, 2200);
    }
  }, [d]);

  const manualRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshErr("");
    try {
      const fresh = await api.get<D>("/api/infra");
      mutate(fresh);
      setNowSec(Math.floor(Date.now() / 1000));
    } catch (e) {
      setRefreshErr((e as Error).message || "Could not refresh.");
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, mutate]);

  const toggleFold = useCallback((key: string) => {
    setFolded(prev => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const G = useMemo(() => Object.fromEntries((d?.groups || []).map(g => [g.key, g])), [d]);
  const by = useMemo(() => Object.fromEntries((d?.nodes || []).map(n => [n.id, n])), [d]);
  const qNorm = q.trim().toLowerCase();
  const hitsSearch = (n: N) => !qNorm || (n.label + " " + (n.desc || "") + " " + (n.ip || "") + " " + (n.tags || []).join(" ")).toLowerCase().includes(qNorm);
  const match = (n: N) => {
    if (gf !== "all" && n.group !== gf) return false;
    const s = normStatus(n.status);
    if (sf === "up") return s === "up";
    if (sf === "down") return s === "down";
    if (sf === "off") return s === "off";
    return true;
  };
  const svcOf = (id: string) => (d?.edges || []).filter(e => e.a === id && e.kind === "serves").map(e => by[e.b]).filter(Boolean);
  const oneHopNames = useCallback((id: string) => {
    const names: string[] = [];
    const seen = new Set<string>([id]);
    for (const e of d?.edges || []) {
      const other = e.a === id ? e.b : e.b === id ? e.a : null;
      if (!other || seen.has(other)) continue;
      seen.add(other);
      const node = by[other];
      if (node) names.push(node.label);
    }
    return names;
  }, [d, by]);

  const linked = useMemo(() => {
    const s = new Set<string>();
    const f = sel || hov;
    if (f) {
      s.add(f);
      (d?.edges || []).forEach(e => {
        if (e.a === f) s.add(e.b);
        if (e.b === f) s.add(e.a);
      });
    }
    return s;
  }, [d, sel, hov]);
  const focus = sel || hov;
  const tier = (grp: string[]) => (d?.nodes || []).filter(n => grp.includes(n.group) && !(n.kind === "svc" && by["host"] && (d?.edges || []).some(e => e.b === n.id && e.kind === "serves")) && match(n));
  const edge = tier(["edge"]), net = tier(["network"]).filter(n => n.kind === "net" || n.kind === "ap"), hostN = tier(["compute"]).filter(n => n.kind === "host" || n.kind === "pool" || n.kind === "storage"), dev = tier(["devices"]), cfn = tier(["cloudflare"]);
  const guests = (d?.nodes || []).filter(n => (n.kind === "ct" || n.kind === "vm") && match(n));
  const gcl = ["identity", "business", "endpoint", "platform", "tools"]
    .map(k => [k, guests.filter(n => n.group === k)] as const)
    .filter(([, l]) => l.length)
    .sort(([, a], [, b]) => {
      const da = a.some(n => normStatus(n.status) === "down") ? 1 : 0;
      const db = b.some(n => normStatus(n.status) === "down") ? 1 : 0;
      return db - da;
    });

  useLayoutEffect(() => {
    const draw = () => {
      const st = stage.current; if (!st || !d || view !== "map") return; const o = st.getBoundingClientRect(), out: typeof paths = [];
      for (const e of (d.edges || [])) {
        if (!["wan", "lan", "runs", "storage", "cf"].includes(e.kind) && !(focus && (e.a === focus || e.b === focus))) continue;
        const A = refs.current[e.a], B = refs.current[e.b]; if (!A || !B) continue;
        const a = A.getBoundingClientRect(), b = B.getBoundingClientRect();
        if (!a.width || !b.width) continue;
        const down = b.top >= a.bottom - 4;
        const x1 = a.left + a.width / 2 - o.left, y1 = (down ? a.bottom : a.top) - o.top, x2 = b.left + b.width / 2 - o.left, y2 = (down ? b.top : b.bottom) - o.top, m = Math.max(24, Math.abs(y2 - y1) / 2);
        out.push({ d: `M${x1} ${y1} C${x1} ${y1 + (down ? m : -m)} ${x2} ${y2 + (down ? -m : m)} ${x2} ${y2}`, k: e.kind, a: e.a, b: e.b });
      }
      setPaths(out);
    };
    draw(); const ro = new ResizeObserver(draw); if (stage.current) ro.observe(stage.current); window.addEventListener("resize", draw);
    const t = setTimeout(draw, 400); return () => { ro.disconnect(); window.removeEventListener("resize", draw); clearTimeout(t); };
  }, [d, view, q, gf, sf, focus, folded]);
  useEsc(() => setSel(null), !!sel);

  if (err && !d) return <div className="page im"><PageHeader title="Infrastructure map" icon="network" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={6} /></div>;

  const S = sel ? by[sel] : null;
  const allNodes = d.nodes || [];
  const upCount = d.counts?.up ?? allNodes.filter(n => normStatus(n.status) === "up").length;
  const downNodes = allNodes.filter(n => normStatus(n.status) === "down");
  const downCount = d.counts?.down ?? downNodes.length;
  const offCount = d.counts?.off ?? allNodes.filter(n => normStatus(n.status) === "off").length;
  const fresh = freshnessInfo(d.generated, nowSec);
  const shownErr = refreshErr || err;

  const card = (n: N, small = false) => {
    const g = G[n.group];
    const ns = normStatus(n.status);
    const qHit = hitsSearch(n);
    const dim = (focus && !linked.has(n.id)) || (!!qNorm && !qHit);
    const sv = svcOf(n.id);
    const changed = Boolean(changedIds[n.id]);
    const isAp = n.kind === "ap";
    const showLastSeen = ns === "down" || ns === "off";
    return (
      <button
        key={n.id}
        type="button"
        ref={el => { refs.current[n.id] = el; }}
        className={`im-card ${ns} ${sel === n.id || (!!qNorm && qHit) ? "sel" : ""} ${dim ? "dim" : ""} ${small ? "sm" : ""} ${changed ? "changed" : ""}`}
        style={{ ["--gc" as string]: g?.color }}
        onClick={() => setSel(sel === n.id ? null : n.id)}
        onMouseEnter={() => setHov(n.id)}
        onMouseLeave={() => setHov(null)}
        aria-pressed={sel === n.id}
      >
        <span className="im-ic"><Ic k={n.kind === "net" ? "net" : n.kind} /></span>
        <span className="im-tx">
          <b>{n.label}</b>
          <small>{n.ip || n.desc || "—"}</small>
        </span>
        <span className={`im-st-chip ${ns}`}>
          <i className={`im-dot ${ns}`} aria-hidden="true" />
          <span>{statusLabel(ns)}</span>
        </span>
        {showLastSeen && <span className="im-last">{lastAnsweredText(n.last_seen, nowSec)}</span>}
        {isAp && (
          <span className="im-mini">
            <span className="im-ap-meta">Connected devices: <b>{apClients(n)}</b></span>
            <Bar v={n.metrics?.cpu} label="CPU" />
            <Bar v={n.metrics?.mem} label="RAM" />
          </span>
        )}
        {!small && !isAp && (n.metrics.cpu != null || n.metrics.mem != null) && (
          <span className="im-mini"><Bar v={n.metrics.cpu} label="CPU" /><Bar v={n.metrics.mem} label="RAM" /></span>
        )}
        {!small && (
          <span className="im-chips">
            {n.maint && <em className="warn" title={n.maint}><Icon name="wrench" size={11} /> Maintenance</em>}
            {n.vmid && <em>{n.kind === "vm" ? "VM" : "CT"} {n.vmid}</em>}
            {n.domain && DOM[n.domain] && <em className={DOM[n.domain][1]}>{n.domain === "joined" ? "AD" : n.domain === "pending" ? "AD soon" : n.domain === "dc" ? "DC" : "Windows"}</em>}
            {sv.length > 0 && <em>{sv.length} service{sv.length > 1 ? "s" : ""}</em>}
          </span>
        )}
      </button>
    );
  };

  const renderGroupSection = (key: string, title: string, desc: string, color: string, icon: string, list: N[], smallCards = false) => {
    const isFolded = Boolean(folded[key]);
    const hasDown = list.some(n => normStatus(n.status) === "down");
    return (
      <section key={key} className={`im-cl ${hasDown ? "has-down" : ""}`} style={{ ["--gc" as string]: color }}>
        <header>
          <button
            type="button"
            className="im-cl-toggle"
            onClick={() => toggleFold(key)}
            aria-expanded={!isFolded}
          >
            <span className="im-cl-ic"><Ic k={icon} size={16} /></span>
            <span className="im-cl-title">
              <h3>{title}</h3>
              <small>{desc}</small>
            </span>
            <span className="im-cl-count">{groupSummary(list)}</span>
            <span className={`im-chev ${isFolded ? "folded" : ""}`} aria-hidden="true">
              <Icon name="chevron-down" size={16} />
            </span>
          </button>
        </header>
        {!isFolded && <div className="im-cg">{list.map(n => card(n, smallCards))}</div>}
      </section>
    );
  };

  const lane = (title: string, sub: string, list: N[], key: string, small = true) => {
    if (!list.length) return null;
    const isFolded = Boolean(folded[key]);
    const hasDown = list.some(n => normStatus(n.status) === "down");
    return (
      <section className={`im-lane ${hasDown ? "has-down" : ""}`} key={key}>
        <header>
          <button
            type="button"
            className="im-lane-toggle"
            onClick={() => toggleFold(key)}
            aria-expanded={!isFolded}
          >
            <h3>{title}</h3>
            <small>{sub}</small>
            <span className="im-cl-count">{groupSummary(list)}</span>
            <span className={`im-chev ${isFolded ? "folded" : ""}`} aria-hidden="true">
              <Icon name="chevron-down" size={16} />
            </span>
          </button>
        </header>
        {!isFolded && <div className="im-row">{list.map(n => card(n, small))}</div>}
      </section>
    );
  };

  const groupedList = (d.groups || [])
    .map(g => ({ g, l: allNodes.filter(n => n.group === g.key && match(n)) }))
    .filter(x => x.l.length > 0)
    .sort((a, b) => {
      const da = a.l.some(n => normStatus(n.status) === "down") ? 1 : 0;
      const db = b.l.some(n => normStatus(n.status) === "down") ? 1 : 0;
      return db - da;
    });

  return (
    <div className="page im">
      <div role="status" aria-live="polite" className="im-sr">{liveMsg}</div>
      <PageHeader
        title={<span className="im-title-wrap">Infrastructure map <span className={`im-fresh ${fresh.stale ? "stale" : ""}`} role="status">{fresh.text}</span></span>}
        sub="Every system, how it connects and whether it is healthy — click anything for details."
        icon="network"
        color={["#5e5ce6", "#64d2ff"]}
        actions={<>
          <Link className="btn" to="/infra3d">3D view</Link>
          <button className="btn" type="button" onClick={() => void manualRefresh()} disabled={refreshing} aria-busy={refreshing} aria-label="Refresh map">
            <span className={refreshing ? "im-spin" : ""}><Icon name="refresh" size={14} /></span>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </>}
      />

      {shownErr && (
        <div className="im-err" role="alert">
          <Icon name="alert" size={15} />
          <span>Refresh failed: {shownErr}. Showing last good data.</span>
          <button type="button" className="btn sm" onClick={() => void manualRefresh()} disabled={refreshing}>Retry</button>
        </div>
      )}

      <div className="im-kpis" role="group" aria-label="Filter by status">
        <button type="button" className={`im-kpi ${sf === "all" ? "on" : ""}`} aria-pressed={sf === "all"} onClick={() => setSf("all")}>
          <b>{allNodes.length}</b>
          <small>All</small>
        </button>
        <button type="button" className={`im-kpi ok ${sf === "up" ? "on" : ""}`} aria-pressed={sf === "up"} onClick={() => setSf(sf === "up" ? "all" : "up")}>
          <b>{upCount}</b>
          <small>Working</small>
        </button>
        <button type="button" className={`im-kpi ${downCount ? "bad" : "calm"} ${sf === "down" ? "on" : ""}`} aria-pressed={sf === "down"} onClick={() => setSf(sf === "down" ? "all" : "down")}>
          <b>{downCount}</b>
          <small>Not responding</small>
        </button>
        <button type="button" className={`im-kpi off ${sf === "off" ? "on" : ""}`} aria-pressed={sf === "off"} onClick={() => setSf(sf === "off" ? "all" : "off")}>
          <b>{offCount}</b>
          <small>Switched off</small>
        </button>
      </div>

      {downNodes.length > 0 && (
        <section className="im-attn" aria-label="Needs attention">
          <header>
            <Icon name="alert" size={16} />
            <h2>Needs attention ({downNodes.length})</h2>
          </header>
          <div className="im-attn-list">
            {downNodes.map(n => {
              const deps = oneHopNames(n.id);
              const shown = deps.slice(0, 3);
              const extra = deps.length - shown.length;
              return (
                <button key={n.id} type="button" className="im-attn-item" onClick={() => setSel(n.id)}>
                  <div className="im-attn-top">
                    <b>{n.label}</b>
                    <span>{n.ip || "—"}</span>
                    <em>{kindLabel(n.kind)}</em>
                  </div>
                  <div className="im-attn-meta">
                    <span>{lastAnsweredText(n.last_seen, nowSec)}</span>
                    {shown.length > 0 && (
                      <span>Depends on / linked: {shown.join(", ")}{extra > 0 ? ` +${extra} more` : ""}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {changes.length > 0 && (
        <section className="im-justnow" aria-label="Just now">
          <header>
            <h3>Just now</h3>
            <button type="button" className="im-justnow-clear" onClick={() => setChanges([])}>Clear</button>
          </header>
          <ul>
            {changes.map(ch => (
              <li key={ch.id}>
                <button type="button" onClick={() => setSel(ch.nodeId)}>
                  <i className={`im-dot ${ch.to}`} aria-hidden="true" />
                  <span>{ch.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="im-bar2">
        <div className="im-seg" role="tablist" aria-label="View mode">
          <button type="button" role="tab" aria-selected={view === "map"} className={view === "map" ? "on" : ""} onClick={() => setView("map")}>Flow map</button>
          <button type="button" role="tab" aria-selected={view === "groups"} className={view === "groups" ? "on" : ""} onClick={() => setView("groups")}>By purpose</button>
        </div>
        <input type="search" placeholder="Search name, IP, tag…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
        <label className="im-tg">
          <input type="checkbox" checked={sf === "down"} onChange={e => setSf(e.target.checked ? "down" : "all")} />
          Problems only
        </label>
        <div className="im-fil">
          <button type="button" className={gf === "all" ? "on" : ""} aria-pressed={gf === "all"} onClick={() => setGf("all")}>All groups</button>
          {(d.groups || []).map(g => (
            <button key={g.key} type="button" className={gf === g.key ? "on" : ""} aria-pressed={gf === g.key} style={{ ["--gc" as string]: g.color }} onClick={() => setGf(gf === g.key ? "all" : g.key)}>
              <i aria-hidden="true" />{g.name}
            </button>
          ))}
        </div>
      </div>

      {sf === "down" && (
        <div className="im-prob-note" role="status">
          <span>
            {downCount === 0
              ? "Everything that should be on is working."
              : `${downCount} device${downCount === 1 ? " is" : "s are"} not responding.`}
            {offCount > 0 && ` ${offCount} device${offCount === 1 ? " is" : "s are"} switched off.`}
          </span>
          {offCount > 0 && (
            <button type="button" className="btn sm" onClick={() => setSf("off")}>
              Show switched off
            </button>
          )}
        </div>
      )}

      <div className="im-main">
        <div className="im-stage" ref={stage} onClick={e => { if (e.target === e.currentTarget) setSel(null); }}>
          {view === "map" ? <>
            <svg className="im-wires" aria-hidden="true">{paths.map((p, i) => <path key={i} d={p.d} className={`${p.k} ${focus && (p.a === focus || p.b === focus) ? "hot" : focus ? "cold" : ""}`} />)}</svg>
            {lane("Internet & edge", "ISP links and reachability", edge, "e")}
            {lane("Cloudflare", d.cloudflare ? `${d.cloudflare.zone} · tunnel ${d.cloudflare.tunnel} · ${d.cloudflare.sites} public sites · ${d.cloudflare.apps} Access apps` : "Public DNS, tunnel and Zero Trust Access", cfn, "c")}
            {lane("Network", "Firewall, switches and access points", net, "n")}
            {lane("Proxmox host & storage", "The hypervisor runs every VM and container", hostN, "h", false)}
            <div className="im-clusters">
              {gcl.map(([k, l]) => renderGroupSection(k, G[k]?.name || k, G[k]?.desc || "", G[k]?.color || "var(--st-accent)", G[k]?.icon || "other", l, false))}
            </div>
            {lane("Office devices", "Printers, phones, cameras, other devices", dev, "d")}
          </> : (
            <div className="im-groups">
              {groupedList.map(({ g, l }) => renderGroupSection(g.key, g.name, g.desc, g.color, g.icon, l, false))}
            </div>
          )}
          {!allNodes.some(n => match(n) && hitsSearch(n)) && (
            <p className="im-empty">
              {sf === "down" && downCount === 0 ? "Everything that should be on is working." : "Nothing matches your filters."}
            </p>
          )}
        </div>

        <aside className={`im-side ${S ? "open" : ""}`} aria-live="polite">
          {S ? (() => {
            const ns = normStatus(S.status);
            return <>
              <button type="button" className="im-x" onClick={() => setSel(null)} aria-label="Close">✕</button>
              <div className="im-hd" style={{ ["--gc" as string]: G[S.group]?.color }}>
                <span className="im-ic big"><Ic k={S.kind === "net" ? "net" : S.kind} size={26} /></span>
                <div>
                  <h2>{S.label}</h2>
                  <small>{kindLabel(S.kind)}{G[S.group] ? ` · ${G[S.group].name}` : ""}</small>
                </div>
              </div>
              {S.maint && <p className="im-pill warn"><Icon name="wrench" size={13} /> In maintenance: {S.maint}</p>}
              <p className={`im-st ${ns}`}>
                <i className={`im-dot ${ns}`} aria-hidden="true" />
                {statusLabel(ns)}
              </p>
              {(ns === "down" || ns === "off") && <p className="im-last-det">{lastAnsweredText(S.last_seen, nowSec)}</p>}
              {S.desc && <p>{S.desc}</p>}
              <dl>
                {S.ip && <><dt>Address</dt><dd>{S.ip}</dd></>}
                {S.vmid && <><dt>ID</dt><dd>{S.kind === "vm" ? "VM" : "Container"} {S.vmid}</dd></>}
                {S.kind === "ap" && <><dt>Connected devices</dt><dd>{apClients(S)}</dd></>}
                {S.metrics.uptime != null && <><dt>Uptime</dt><dd>{upTime(S.metrics.uptime)}</dd></>}
                {S.domain && DOM[S.domain] && <><dt>Domain</dt><dd><span className={`im-pill ${DOM[S.domain][1]}`}>{DOM[S.domain][0]}</span> <small>{d.domain.name}</small></dd></>}
                {Object.entries(S.meta || {}).filter(([k, v]) => v && k !== "ID").map(([k, v]) => (
                  <div key={k} className="im-dl-row"><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
              <div className="im-bars">
                <Bar v={S.metrics.cpu} label="CPU" />
                <Bar v={S.metrics.mem} label="Memory" />
                <Bar v={S.metrics.disk} label={S.kind === "pool" ? "Used" : "Disk"} />
              </div>
              {!!S.tags?.length && <div className="im-tags">{S.tags.map(t => <span key={t}>#{t}</span>)}</div>}
              {(() => { const s = svcOf(S.id); return s.length ? <><h4>Services it runs</h4><div className="im-svcs">{s.map(x => { const xs = normStatus(x.status); return <button key={x.id} type="button" className={xs} onClick={() => setSel(x.id)}><i className={`im-dot ${xs}`} aria-hidden="true" />{x.label} · {statusLabel(xs)}</button>; })}</div></> : null; })()}
              {(() => { const rel = d.edges.filter(e => (e.a === S.id || e.b === S.id) && e.kind !== "serves").map(e => ({ n: by[e.a === S.id ? e.b : e.a], k: e.kind, out: e.a === S.id })).filter(r => r.n); return rel.length ? <><h4>Connected to</h4><div className="im-svcs">{rel.slice(0, 30).map((r, i) => { const rs = normStatus(r.n.status); return <button key={i} type="button" className={rs} onClick={() => setSel(r.n.id)}><i className={`im-dot ${rs}`} aria-hidden="true" />{r.n.label}<small>{statusLabel(rs)} · {r.k === "runs" ? (r.out ? "runs" : "runs on") : r.k.startsWith("auth") ? "AD login" : r.k}</small></button>; })}</div></> : null; })()}
              {(() => { const r = (rb?.runbooks || []).filter(x => x.targets.includes(S.id)); return r.length ? <><h4>Runbooks</h4><div className="im-svcs">{r.map(x => <Link key={x.id} to={`/runbooks?open=${x.id}`} className="im-link"><Icon name="book-open" size={13} /> {x.title}</Link>)}</div></> : null; })()}
              <div className="im-side-act">
                {canTerminal && (S.kind === "ct" || S.kind === "vm") && (
                  <Link className="btn" to="/consoles/terminal?v=targets">
                    <Icon name="terminal" size={14} /> Open terminal
                  </Link>
                )}
                {S.link && safeHref(S.link) && (/^\/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files)\b/.test(S.link)
                  ? <Link className="btn primary" to={safeHref(S.link)}>Open</Link>
                  : <a className="btn primary" href={safeHref(S.link)} target={S.link.startsWith("/") ? undefined : "_blank"} rel="noopener noreferrer">Open</a>)}
              </div>
            </>;
          })() : (
            <div className="im-hint">
              <b>Pick anything on the map</b>
              <p className="faint">Its connections light up and the details appear here. Esc clears the selection.</p>
              <h4>Storage pools</h4>
              {(d.pools || []).map(p => <Bar key={p.name} v={p.pct == null ? null : p.pct / 100} label={p.name} />)}
              <h4>Legend</h4>
              <div className="im-leg">
                <span><i className="im-dot up" aria-hidden="true" />Working</span>
                <span><i className="im-dot down" aria-hidden="true" />Not responding</span>
                <span><i className="im-dot off" aria-hidden="true" />Switched off</span>
                <span><i className="im-dot unknown" aria-hidden="true" />No data</span>
              </div>
            </div>
          )}
        </aside>
      </div>
      <InfraNetwork onTerminal={handleTerminal} />
    </div>
  );
}
