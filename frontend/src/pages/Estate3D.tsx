// Estate 3D — the live infrastructure as three interactive 3D scenes (Cortex, Vortex, Core). Data: /api/infra (same as the Infrastructure map). Read-only.
// Drag = orbit, wheel / + − = zoom, click a node = details, Esc clears. Teardown slider pulls the scene apart.
import { Icon } from "../components/bits";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader, Skeleton } from "../components/ui";
import { usePoll } from "../store";
import { GLStage, TIER_NAMES, type PNode, type Quality, type SceneData, type SceneKind, type Stats } from "../lib/gl3d";
import { safeHref } from "../lib/safe";
import "./estate3d.css";

type N = { id: string; label: string; kind: string; group: string; status: string; desc?: string; ip?: string; link?: string | null; vmid?: string; metrics: Record<string, number | null | undefined> };
type D = { groups: { key: string; name: string; color: string }[]; nodes: N[]; edges: { a: string; b: string; kind: string }[]; counts: Record<string, number>; pools: { name: string; pct: number | null }[] };

const SCENES: { k: SceneKind; name: string; sub: string }[] = [
  { k: "cortex", name: "Cortex", sub: "Every system as a brain: one lobe per group, links carry live pulses." },
  { k: "vortex", name: "Vortex", sub: "A particle ring; each group owns a segment, trouble throws red sparks." },
  { k: "core", name: "Core", sub: "The host as a glowing core, an orbit per group and a CPU bar per server." },
];
const pc = (v?: number | null) => (v == null ? "—" : Math.round(v * 100) + "%");

export default function Estate3D() {
  const { data: d, error: err } = usePoll<D>("/api/infra", 15000);
  const [scene, setScene] = useState<SceneKind>("cortex"), [sel, setSel] = useState<string | null>(null), [hov, setHov] = useState<string | null>(null);
  const [auto, setAuto] = useState(true), [ex, setEx] = useState(0), [fs, setFs] = useState(false);
  const cv = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), st = useRef<GLStage | null>(null), [noGL, setNoGL] = useState(false), [stats, setStats] = useState<Stats | null>(null), [q, setQ] = useState<Quality>(() => { try { const v = localStorage.getItem("nexus-3d-q"); return v === "0" || v === "1" || v === "2" ? (+v as Quality) : "auto"; } catch { return "auto"; } });
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const data = useMemo<SceneData | null>(() => d ? ({
    nodes: (d.nodes || []).map<PNode>(n => ({ id: n.id, label: n.label, group: n.group, kind: n.kind, status: n.status, cpu: n.metrics?.cpu ?? null })),
    edges: d.edges || [], colors: Object.fromEntries((d.groups || []).map(g => [g.key, g.color])), names: Object.fromEntries((d.groups || []).map(g => [g.key, g.name])),
  }) : null, [d]);
  const by = useMemo(() => Object.fromEntries((d?.nodes || []).map(n => [n.id, n])), [d]);
  const S = sel ? by[sel] : null, H = hov ? by[hov] : null;

  useEffect(() => {                                         // one stage for the life of the page
    if (!cv.current) return; let s: GLStage; try { s = new GLStage(cv.current, reduced); } catch { setNoGL(true); return; }
    s.onPick = id => setSel(p => (id && id === p ? null : id)); s.onHover = setHov; s.onStats = setStats; s.setQuality(q); st.current = s; s.start(); return () => { s.stop(); st.current = null; };
  }, [reduced, !!d]);                                       // eslint-disable-line
  useEffect(() => { if (st.current && data) st.current.setScene(scene, data); }, [scene, data, !!d]);          // eslint-disable-line
  useEffect(() => { if (st.current) st.current.sel = sel; }, [sel]);
  useEffect(() => { st.current?.setQuality(q); try { localStorage.setItem("nexus-3d-q", String(q)); } catch { /* private mode */ } }, [q]);
  useEffect(() => { if (st.current) st.current.auto = auto && !reduced; }, [auto, reduced]);
  useEffect(() => { if (st.current) st.current.explode = ex / 100; }, [ex]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);

  if (err && !d) return <div className="page e3"><PageHeader title="Estate 3D" icon="network" /><div className="glass empty err">{err}</div></div>;
  if (!d || !data) return <div className="page"><Skeleton cards={4} /></div>;
  const nodesList = d.nodes || [], edgesList = d.edges || [], groupsList = d.groups || [];
  const servers = nodesList.filter(n => n.kind === "ct" || n.kind === "vm"), down = nodesList.filter(n => n.status === "down"), top = [...servers].filter(n => n.metrics?.cpu != null).sort((a, b) => (b.metrics.cpu || 0) - (a.metrics.cpu || 0)).slice(0, 6);
  const G = Object.fromEntries(groupsList.map(g => [g.key, g])), cur = SCENES.find(s => s.k === scene)!, shown = S || H;
  return (
    <div className="page e3">
      <PageHeader title="Estate 3D" sub="The live estate as an interactive 3D view — drag to orbit, scroll to zoom, click anything for details." icon="network" color={["#64d2ff", "#5e5ce6"]}
        actions={<Link className="btn" to="/infrastructure">Flat map</Link>} />
      <div className="e3-bar">
        <div className="e3-seg" role="tablist" aria-label="Scene">{SCENES.map(s => <button key={s.k} role="tab" aria-selected={scene === s.k} className={scene === s.k ? "on" : ""} onClick={() => setScene(s.k)}>{s.name}</button>)}</div>
        <span className="e3-sub">{cur.sub}</span>
      </div>
      <div className="e3-main">
        <div className={`e3-stage ${fs ? "fs" : ""}`} ref={box}>
          <div ref={cv} className="e3-cv" role="img" aria-label={`3D ${cur.name} view of ${nodesList.length} systems; ${down.length} down`} />
          {noGL && <p className="e3-nogl">This browser cannot show 3D (WebGL is off). Use the flat Infrastructure map instead.</p>}
          <div className="e3-hud tl"><b>{cur.name.toUpperCase()}</b><span>{nodesList.length} nodes · {edgesList.length} links</span></div>
          <button className="e3-q" onClick={() => setQ(v => (v === "auto" ? 0 : v === 0 ? 1 : v === 1 ? 2 : "auto"))} title="Graphics quality — click to change (Auto adapts to your PC)">{stats ? `${stats.fps} fps · ` : ""}{q === "auto" ? `Auto${stats ? ` (${TIER_NAMES[stats.tier]})` : ""}` : TIER_NAMES[q]}</button>
          <div className={`e3-hud tr ${down.length ? "bad" : "ok"}`}><i />{down.length ? `${down.length} down` : "All systems up"}</div>
          <div className="e3-ctl">
            <button onClick={() => st.current?.zoomBy(1.2)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" size={16} /></button>
            <button onClick={() => st.current?.zoomBy(1 / 1.2)} aria-label="Zoom out" title="Zoom out">−</button>
            <button onClick={() => { st.current?.reset(); setEx(0); }} title="Reset view" aria-label="Reset view"><Icon name="refresh" size={16} /></button>
            <button className={auto ? "on" : ""} onClick={() => setAuto(a => !a)} title="Auto-rotate" aria-pressed={auto} aria-label="Auto-rotate"><Icon name="rotate" size={16} /></button>
            <button onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else box.current?.requestFullscreen?.().catch(() => undefined); }} title="Full screen" aria-label="Full screen"><Icon name="maximize" size={16} /></button>
          </div>
          <label className="e3-ex" title="Pull the scene apart"><span>Teardown</span><input type="range" min={0} max={100} value={ex} onChange={e => setEx(+e.target.value)} aria-label="Teardown" /></label>
          {shown && <div className="e3-card" style={{ ["--gc" as string]: G[shown.group]?.color }}>
            <b>{shown.label}</b><small>{G[shown.group]?.name}{shown.ip ? ` · ${shown.ip}` : ""}</small>
            <em className={shown.status}>{shown.status === "up" ? "Working" : shown.status === "down" ? "Not responding" : "No data"}</em>
          </div>}
        </div>
        <aside className="e3-side" aria-live="polite">
          <div className="e3-kpis">
            <div><b>{servers.length}</b><small>Servers</small></div>
            <div className="ok"><b>{d.counts?.up ?? 0}</b><small>Up</small></div>
            <div className={down.length ? "bad" : ""}><b>{down.length}</b><small>Down</small></div>
          </div>
          {S ? <section className="e3-det" style={{ ["--gc" as string]: G[S.group]?.color }}>
            <header><h2>{S.label}</h2><button onClick={() => setSel(null)} aria-label="Close">✕</button></header>
            <small>{G[S.group]?.name}{S.vmid ? ` · ${S.kind === "vm" ? "VM" : "CT"} ${S.vmid}` : ""}</small>
            {S.desc && <p>{S.desc}</p>}
            {S.ip && <p className="mono">{S.ip}</p>}
            {(["cpu", "mem", "disk"] as const).map(k => S.metrics[k] != null && <div className="e3-m" key={k}><span>{k === "cpu" ? "CPU" : k === "mem" ? "Memory" : "Disk"}</span><i><b className={(S.metrics[k] || 0) > 0.9 ? "bad" : (S.metrics[k] || 0) > 0.75 ? "warn" : ""} style={{ width: Math.min(100, (S.metrics[k] || 0) * 100) + "%" }} /></i><em>{pc(S.metrics[k])}</em></div>)}
            {S.link && safeHref(S.link) && (/^\/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files)\b/.test(S.link)
              ? <Link className="btn primary" to={safeHref(S.link)}>Open</Link>
              : <a className="btn primary" href={safeHref(S.link)} target={S.link.startsWith("/") ? undefined : "_blank"} rel="noopener noreferrer">Open</a>)}
          </section> : <>
            {!!down.length && <section><h3>Needs attention</h3>{down.slice(0, 8).map(n => <button key={n.id} className="e3-row bad" onClick={() => setSel(n.id)}><i />{n.label}<small>{G[n.group]?.name}</small></button>)}</section>}
            <section><h3>Busiest servers</h3>{top.map(n => <button key={n.id} className="e3-row" onClick={() => setSel(n.id)} style={{ ["--gc" as string]: G[n.group]?.color }}><i />{n.label}<em>{pc(n.metrics.cpu)}</em></button>)}</section>
            <section><h3>Storage</h3>{(d.pools || []).slice(0, 4).map(p => <div className="e3-m" key={p.name}><span>{p.name}</span><i><b className={(p.pct || 0) > 90 ? "bad" : (p.pct || 0) > 75 ? "warn" : ""} style={{ width: (p.pct || 0) + "%" }} /></i><em>{p.pct == null ? "—" : Math.round(p.pct) + "%"}</em></div>)}</section>
            <p className="faint e3-tip">Click a glowing node to inspect it. Esc clears. Colours are the groups; red means not responding.</p>
          </>}
        </aside>
      </div>
    </div>
  );
}
