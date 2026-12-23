// Infrastructure 3D — the estate as an exploded stack of four tiers (Internet → Firewall & LAN → Host & storage → Workloads).
// Engine: src/lib/stack3d.ts (three.js, procedural models, no downloaded assets). Data: /api/infra (same as the flat map), every 15 s.
// Drag = rotate, wheel/pinch = zoom, right-drag/two fingers = pan, click = details, Esc clears. Read-only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { PageHeader, Skeleton, useEsc } from "../components/ui";
import { Icon } from "../components/bits";
import { Slider } from "../motion";
import { usePoll } from "../store";
import { StackMap, TIERS, readTheme, tierOf, type IData, type INode, type LinkMode, type TierKey, type View } from "../lib/stack3d";
import { apClients, freshnessInfo, kindLabel, lastAnsweredText, normStatus, statusLabel } from "../lib/infraState";
import { safeHref } from "../lib/safe";
import "./infra3d.css";

type N = INode & { link?: string | null; tags?: string[]; meta?: Record<string, string>; maint?: string; last_seen?: number | null };
type D = IData & { nodes: N[]; generated?: number; counts?: { up?: number; down?: number; off?: number; unknown?: number } & Record<string, number> };
const pc = (v?: number | null) => (v == null ? "—" : Math.round(v * 100) + "%");
const LINKS: { k: LinkMode; name: string; tip: string }[] = [
  { k: "traffic", name: "Traffic path", tip: "Internet → firewall → switch → host (the accent line)" },
  { k: "lan", name: "LAN", tip: "Devices plugged into the office network" },
  { k: "auth", name: "Sign-in (AD)", tip: "Systems that sign in through the domain controller" },
  { k: "sites", name: "Public sites", tip: "Which system each public web address reaches" },
];
const INTERNAL = /^\/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files|infrastructure)\b/;

export default function Infra3D() {
  const nav = useNavigate();
  const { data: d, error: err, refresh, mutate } = usePoll<D>("/api/infra", 15000);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErr, setRefreshErr] = useState("");
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLDivElement>(null), st = useRef<StackMap | null>(null), first = useRef(true);
  const [sel, setSel] = useState<string | null>(null), [hov, setHov] = useState<string | null>(null), [noGL, setNoGL] = useState(false), [fs, setFs] = useState(false);
  const [modes, setModes] = useState<LinkMode[]>(() => { try { const v = JSON.parse(localStorage.getItem("nexus-i3-links") || "null"); return Array.isArray(v) ? v.filter((x: string) => LINKS.some(l => l.k === x)) : ["traffic"]; } catch { return ["traffic"]; } });
  const [spread, setSpread] = useState(45), [q, setQ] = useState("");
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const by = useMemo(() => new Map<string, N>(((d?.nodes || []) as N[]).map(n => [n.id, n])), [d]);
  const svcOf = useMemo(() => { const m = new Map<string, N[]>(); for (const e of d?.edges || []) if (e.kind === "serves") { const s = by.get(e.b); if (s) m.set(e.a, [...(m.get(e.a) || []), s]); } return m; }, [d, by]);
  const hostOf = useMemo(() => { const m = new Map<string, string>(); for (const [h, l] of svcOf) for (const s of l) m.set(s.id, h); return m; }, [svcOf]);
  const G = useMemo(() => Object.fromEntries((d?.groups || []).map(g => [g.key, g])), [d]);

  useEffect(() => {
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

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

  useEffect(() => {                                            // one engine for the life of the page
    if (!cv.current || !d) return;
    let s: StackMap; try { s = new StackMap(cv.current, readTheme(), reduced); } catch { setNoGL(true); return; }
    s.onPick = id => setSel(p => (id && id === p ? null : id)); s.onHover = setHov; st.current = s; s.start();
    const th = () => s.setTheme(readTheme()); addEventListener("ga-appearance", th);
    const mo = new MutationObserver(th); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance", "data-theme"] });
    return () => { removeEventListener("ga-appearance", th); mo.disconnect(); s.dispose(); st.current = null; first.current = true; };
  }, [reduced, !!d]);                                          // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = st.current; if (!s || !d) return;
    s.setData(d);
    if (first.current) { first.current = false; s.setModes(modes); s.setSpread(spread / 100); s.reveal(); }
  }, [d]);                                                     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { st.current?.setModes(modes); try { localStorage.setItem("nexus-i3-links", JSON.stringify(modes)); } catch { /* private mode */ } }, [modes]);
  useEffect(() => { st.current?.select(sel); }, [sel]);
  useEsc(() => setSel(null), !!sel);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);

  if (err && !d) return <div className="page i3"><PageHeader title="Infrastructure 3D" icon="network" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;

  const fresh = freshnessInfo(d.generated, nowSec);
  const drawn = d.nodes.filter(n => tierOf(n));
  const down = d.nodes.filter(n => normStatus(n.status) === "down");
  const offCount = d.counts?.off ?? d.nodes.filter(n => normStatus(n.status) === "off").length;
  const byTier = (k: TierKey) => drawn.filter(n => tierOf(n) === k);
  const S = sel ? by.get(sel) : undefined, H = hov && hov !== sel ? by.get(hov) : undefined;
  const pick = (id: string) => { setSel(id); st.current?.focus(hostOf.get(id) || id); };
  const find = (text: string) => {
    const t = text.trim().toLowerCase(); if (!t) return;
    const hit = d.nodes.find(n => n.label.toLowerCase() === t) || d.nodes.find(n => n.label.toLowerCase().includes(t) || (n.ip || "").includes(t) || (n.vmid || "") === t);
    if (hit) pick(hit.id);
  };
  const toggle = (k: LinkMode) => setModes(m => (m.includes(k) ? m.filter(x => x !== k) : [...m, k]));
  const view = (v: View) => st.current?.view(v);
  const open = (n: N) => {
    const ext = safeHref(n.link);
    return ext ? (INTERNAL.test(ext) || ext === "/"
      ? <Link className="btn primary" to={ext}>Open</Link>
      : <a className="btn primary" href={ext} target="_blank" rel="noopener noreferrer">Open</a>) : null;
  };
  const shownErr = refreshErr || err;

  return (
    <div className="page i3">
      <PageHeader
        title={<span style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>Infrastructure 3D <span className={`i3-fresh ${fresh.stale ? "stale" : ""}`} role="status">{fresh.text}</span></span>}
        sub="The whole estate as one exploded stack — internet at the top, every server at the bottom. Drag to turn it, click anything for details."
        icon="network"
        color={["#0a84ff", "#5e5ce6"]}
        actions={<>
          <Link className="btn" to="/infrastructure">Flat map</Link>
          <button className="btn" onClick={() => nav("/infra3d?tour=infra3d")}>Tour</button>
          <button className="btn" type="button" onClick={() => void manualRefresh()} disabled={refreshing} aria-busy={refreshing} aria-label="Refresh map">
            <span className={refreshing ? "i3-spin" : ""}><Icon name="refresh" size={14} /></span>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </>}
      />

      {shownErr && (
        <div className="i3-err" role="alert">
          <Icon name="alert" size={15} />
          <span>Refresh failed: {shownErr}. Showing last good data.</span>
          <button type="button" className="btn sm" onClick={() => void manualRefresh()} disabled={refreshing}>Retry</button>
        </div>
      )}

      <div className="i3-bar" data-tour="i3-bar">
        <div className="i3-chips" role="group" aria-label="Links to show">
          {LINKS.map(l => <button key={l.k} className={`i3-chip ${l.k} ${modes.includes(l.k) ? "on" : ""}`} aria-pressed={modes.includes(l.k)} title={l.tip} onClick={() => toggle(l.k)}><i />{l.name}</button>)}
        </div>
        <form className="i3-find" role="search" onSubmit={e => { e.preventDefault(); find(q); }}>
          <input value={q} onChange={e => setQ(e.target.value)} list="i3-names" placeholder="Find a system, IP or VM ID" aria-label="Find a system" />
          <datalist id="i3-names">{d.nodes.map(n => <option key={n.id} value={n.label} />)}</datalist>
          <button className="btn" type="submit">Find</button>
        </form>
        <div className="i3-views" role="group" aria-label="Camera">
          <button onClick={() => view("iso")} title="Three-quarter view">3D</button><button onClick={() => view("top")} title="Plan view from above">Top</button><button onClick={() => view("front")} title="Front elevation">Front</button>
        </div>
      </div>

      <div className="i3-main">
        <div>
          <div className={`i3-stage ${fs ? "fs" : ""}`} ref={box} data-tour="i3-stage">
            <div ref={cv} className="i3-cv" role="img" aria-label={`3D stack of ${drawn.length} systems in four tiers; ${down.length} not responding, ${offCount} switched off. The same systems are listed beside the map.`} />
            {noGL && <p className="i3-nogl">This browser can't draw 3D (WebGL is off). The <Link to="/infrastructure">flat Infrastructure map</Link> shows the same systems.</p>}
            <div className={`i3-pill ${down.length ? "bad" : "ok"}`}><i />{down.length ? `${down.length} not responding` : "Everything that should be on is working"}</div>
            {H && <div className="i3-hover"><b>{H.label}</b><small>{kindLabel(H.kind)}{G[H.group] ? ` · ${G[H.group].name}` : ""}{H.ip ? ` · ${H.ip}` : ""}</small><em className={normStatus(H.status)}>{statusLabel(H.status)}</em>{(normStatus(H.status) === "down" || normStatus(H.status) === "off") && <small>{lastAnsweredText(H.last_seen, nowSec)}</small>}</div>}
            <div className="i3-ctl">
              <button onClick={() => st.current?.zoomBy(1.25)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" size={16} /></button>
              <button onClick={() => st.current?.zoomBy(0.8)} aria-label="Zoom out" title="Zoom out">−</button>
              <button onClick={() => { view("iso"); setSel(null); }} aria-label="Reset view" title="Reset view"><Icon name="refresh" size={16} /></button>
              <button onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else box.current?.requestFullscreen?.().catch(() => undefined); }} aria-label="Full screen" title="Full screen"><Icon name={fs ? "minimize" : "maximize"} size={16} /></button>
            </div>
            <label className="i3-spread" title="Pull the tiers apart or press them together">
              <span>Spread</span><Slider min={0} max={100} value={spread} formatValue={v => `${v}%`} onChange={e => { setSpread(+e.target.value); st.current?.setSpread(+e.target.value / 100); }} aria-label="Spread between tiers" />
            </label>
          </div>
          <ul className="i3-legend" aria-label="Legend">
            <li><i className="dot ok" />Working</li>
            <li><i className="dot crit" />Not responding</li>
            <li><i className="dot off" />Switched off</li>
            <li><i className="dot unk" />No data</li>
            <li><i className="dot warn" />Public site without sign-in</li>
            <li><i className="ln accent" />Traffic path</li>
            <li><i className="ln muted" />Other links</li>
            <li><i className="strip" />Group colour</li>
            <li className="faint">Small lights on a server are its monitored services. Disk stacks fill as the pool fills.</li>
          </ul>
        </div>

        <aside className="i3-side" aria-live="polite">
          <div className="i3-kpis">
            <div><b>{drawn.length}</b><small>Systems</small></div>
            <div className="ok"><b>{d.nodes.filter(n => n.kind === "svc").length}</b><small>Services</small></div>
            <div className={down.length ? "bad" : ""}><b>{down.length}</b><small>Not responding</small></div>
            <div><b>{offCount}</b><small>Switched off</small></div>
          </div>

          {S ? <section className="i3-det">
            <header><h2>{S.label}</h2><button onClick={() => setSel(null)} aria-label="Close details">✕</button></header>
            <small>{kindLabel(S.kind)}{G[S.group] ? ` · ${G[S.group].name}` : ""}{S.vmid ? ` · ${S.kind === "vm" ? "VM" : "CT"} ${S.vmid}` : ""}</small>
            <p className={`i3-st ${normStatus(S.status)}`}><i />{statusLabel(S.status)}{S.maint ? ` · maintenance: ${S.maint}` : ""}</p>
            {(normStatus(S.status) === "down" || normStatus(S.status) === "off") && <p className="i3-last">{lastAnsweredText(S.last_seen, nowSec)}</p>}
            {S.kind === "ap" && <p className="i3-last">Connected devices: <b>{apClients(S)}</b></p>}
            {S.kind === "svc" && hostOf.get(S.id) && <p>Runs on <button className="i3-link" onClick={() => pick(hostOf.get(S.id)!)}>{by.get(hostOf.get(S.id)!)?.label}</button></p>}
            {S.desc && <p>{S.desc}</p>}
            {S.ip && <p className="mono">{S.ip}</p>}
            {(["cpu", "mem", "disk"] as const).map(k => S.metrics?.[k] != null && <div className="i3-m" key={k}><span>{k === "cpu" ? "CPU" : k === "mem" ? "Memory" : "Disk"}</span><i><b className={(S.metrics![k] || 0) > 0.9 ? "bad" : (S.metrics![k] || 0) > 0.8 ? "warn" : ""} style={{ width: Math.min(100, (S.metrics![k] || 0) * 100) + "%" }} /></i><em>{pc(S.metrics![k])}</em></div>)}
            {!!svcOf.get(S.id)?.length && <><h3>Services</h3><ul className="i3-svcs">{svcOf.get(S.id)!.map(s => <li key={s.id} className={normStatus(s.status)}><i />{s.label} — {statusLabel(s.status)}</li>)}</ul></>}
            {S.meta && Object.keys(S.meta).length > 0 && <dl className="i3-meta">{Object.entries(S.meta).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>}
            <div className="i3-act">{open(S)}<Link className="btn" to="/infrastructure">Flat map</Link></div>
          </section> : <>
            {!!down.length && <section><h3>Needs attention</h3>{down.slice(0, 8).map(n => <button key={n.id} className="i3-row bad" onClick={() => pick(n.id)}><i /><span className="i3-row-tx"><span>{n.label}</span><small>{lastAnsweredText(n.last_seen, nowSec)}</small></span><small>{kindLabel(n.kind)}</small></button>)}</section>}
            <section data-tour="i3-tiers"><h3>Tiers</h3>
              {TIERS.map((t, i) => {
                const list = byTier(t.key);
                const dn = list.filter(n => normStatus(n.status) === "down").length;
                const of = list.filter(n => normStatus(n.status) === "off").length;
                return <button key={t.key} className={`i3-tier-row ${dn ? "bad" : ""}`} onClick={() => st.current?.focusTier(t.key)}><b>L{i + 1}</b><span>{t.name}<small>{t.sub}</small></span><em>{list.length}{dn ? ` · ${dn} not responding` : ""}{of ? ` · ${of} off` : ""}</em></button>;
              })}
            </section>
            <p className="faint i3-tip">Click a system to see its details and links. Esc clears. Turn on Sign-in (AD) or Public sites above to see who connects to what.</p>
          </>}

          <details className="i3-all">
            <summary>Every system, as a list</summary>
            {TIERS.map(t => <div key={t.key}><h4>{t.name}</h4><ul>{byTier(t.key).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })).map(n => {
              const ns = normStatus(n.status);
              return <li key={n.id}><button className={`i3-row ${ns === "down" ? "bad" : ns}`} onClick={() => pick(n.id)}><i /><span>{n.label}</span><small>{statusLabel(ns)}{n.ip ? ` · ${n.ip}` : ""}</small></button></li>;
            })}</ul></div>)}
          </details>
        </aside>
      </div>
    </div>
  );
}
