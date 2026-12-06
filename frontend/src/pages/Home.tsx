import { lazy, Suspense, useEffect, useRef, useState } from "react";
import "../legacy/home.legacy.css";
import { inApp, winProps } from "../api";
import { Icon } from "../components/bits";
import { useApp } from "../store";
import { CardsGrid } from "./TabPage";
// Home (and its motion libraries) is its own chunk, so the first paint of other pages stays light
const HomeNext = lazy(() => import("../next/HomeNext"));

const SPEED = {
  lan: { name: "Office", ping: () => `/files/speed/ping?t=${Math.random()}`, down: (n: number) => `/files/speed/down?bytes=${n}&t=${Math.random()}`, up: "/files/speed/up", size: 100e6, cred: "same-origin" as RequestCredentials },
  wan: { name: "Internet", ping: () => `https://speed.cloudflare.com/__down?bytes=0&t=${Math.random()}`, down: (n: number) => `https://speed.cloudflare.com/__down?bytes=${n}&t=${Math.random()}`, up: "https://speed.cloudflare.com/__up", size: 25e6, cred: "omit" as RequestCredentials },
};
type SpeedRow = { at: number; where: string; down: number; up: number; ping: number; jitter: number };
function Dial({ v, label, max }: { v: number | null; label: string; max: number }) {
  const f = v == null ? 0 : Math.min(1, Math.log10(1 + v) / Math.log10(1 + max)), C = Math.PI * 70;
  return (
    <svg viewBox="0 0 180 110" style={{ width: "100%", maxWidth: 220 }}>
      <path d="M20 95 A70 70 0 0 1 160 95" fill="none" stroke="rgba(128,128,128,.2)" strokeWidth="12" strokeLinecap="round" />
      <path d="M20 95 A70 70 0 0 1 160 95" fill="none" stroke="url(#gsp)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${C * f} ${C}`} style={{ transition: "stroke-dasharray .4s ease" }} />
      <defs><linearGradient id="gsp" x1="0" x2="1"><stop offset="0" stopColor="var(--accent2)" /><stop offset="1" stopColor="var(--accent)" /></linearGradient></defs>
      <text x="90" y="82" textAnchor="middle" fill="currentColor" fontSize="26" fontWeight="800">{v == null ? "—" : v.toFixed(v < 10 ? 2 : 0)}</text>
      <text x="90" y="100" textAnchor="middle" fill="var(--muted)" fontSize="10">Mbps · {label}</text>
    </svg>
  );
}
export function SpeedTest() {
  const [mode, setMode] = useState<"lan" | "wan" | "both">("both");
  const [down, setDown] = useState<number | null>(null), [up, setUp] = useState<number | null>(null);
  const [ping, setPing] = useState<number | null>(null), [jit, setJit] = useState<number | null>(null);
  const [run, setRun] = useState(""), [hist, setHist] = useState<SpeedRow[]>(() => { try { return JSON.parse(localStorage.getItem("nexus-speed") || "[]"); } catch { return []; } });
  const test = async (k: "lan" | "wan") => {
    const t = SPEED[k];
    setRun(`${t.name}: ping`); const ps: number[] = [];
    for (let i = 0; i < 6; i++) { const a = performance.now(); await fetch(t.ping(), { cache: "no-store", credentials: t.cred, mode: "cors" }).catch(() => undefined); ps.push(performance.now() - a); }
    ps.sort((a, b) => a - b); const p = ps[Math.floor(ps.length / 2)], j = ps.slice(1).reduce((s, x, i) => s + Math.abs(x - ps[i]), 0) / (ps.length - 1);
    setPing(p); setJit(j);
    setRun(`${t.name}: download`);
    let a = performance.now(), got = 0;
    const r = await fetch(t.down(t.size), { cache: "no-store", credentials: t.cred });
    const rd = r.body!.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; const s = (performance.now() - a) / 1000; if (s > .2) setDown((got * 8) / s / 1e6); if (s > 12) { rd.cancel(); break; } }
    const dn = (got * 8) / ((performance.now() - a) / 1000) / 1e6; setDown(dn);
    setRun(`${t.name}: upload`);
    const blob = new Blob([new Uint8Array(k === "lan" ? 40e6 : 8e6)], { type: "text/plain" });
    a = performance.now();
    await fetch(`${t.up}?t=${Math.random()}`, { method: "POST", body: blob, credentials: t.cred, cache: "no-store" }).catch(() => undefined);
    const upv = (blob.size * 8) / ((performance.now() - a) / 1000) / 1e6; setUp(upv);
    return { at: Date.now() / 1000, where: t.name, down: dn, up: upv, ping: p, jitter: j };
  };
  const start = async () => {
    const rows: SpeedRow[] = [];
    try { for (const k of mode === "both" ? (["lan", "wan"] as const) : [mode]) { setDown(null); setUp(null); rows.push(await test(k)); } }
    catch { setRun("Test failed — try again"); return; }
    const h = [...rows, ...hist].slice(0, 12); setHist(h); try { localStorage.setItem("nexus-speed", JSON.stringify(h)); } catch { /* private window */ }
    setRun("Done");
  };
  const busy = run !== "" && run !== "Done" && !run.startsWith("Test failed");
  return (
    <>
      <div className="row-flex" style={{ justifyContent: "space-between" }}>
        <div className="seg">{([["lan", "Office"], ["wan", "Internet"], ["both", "Both"]] as const).map(([k, l]) => <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{l}</button>)}</div>
        <button className="btn primary" disabled={busy} onClick={start}>{busy ? run : "Run test"}</button>
      </div>
      <div className="row-flex" style={{ marginTop: 14, justifyContent: "space-around", flexWrap: "wrap" }}>
        <Dial v={down} label="Download" max={mode === "lan" ? 1000 : 500} />
        <Dial v={up} label="Upload" max={mode === "lan" ? 1000 : 500} />
        <div className="kpi"><div className="muted">Ping</div><b>{ping == null ? "—" : ping.toFixed(1) + " ms"}</b><small>Jitter {jit == null ? "—" : jit.toFixed(1) + " ms"}</small></div>
      </div>
      {hist.length > 0 && <table className="t" style={{ marginTop: 14 }}><thead><tr><th>When</th><th>To</th><th>Down</th><th>Up</th><th>Ping</th></tr></thead>
        <tbody>{hist.slice(0, 6).map((r, i) => <tr key={i}><td>{new Date(r.at * 1000).toLocaleTimeString()}</td><td>{r.where}</td><td>{r.down.toFixed(1)} Mb/s</td><td>{r.up.toFixed(1)} Mb/s</td><td>{r.ping.toFixed(1)} ms</td></tr>)}</tbody></table>}
    </>
  );
}

export function ForYou() {
  const { me, can } = useApp();
  const items: [string, string, string, string][] = [
    ...(can("tab:tickets") ? [
      ["My tasks", "from the ticket system", "/tickets?v=tasks", "tasks"] as [string, string, string, string],
    ] : []),
    ...(can("tab:files") ? [["My files", "your folder on the company NAS", "/explorer", "folder"] as [string, string, string, string]] : []),
    ...(can("tab:vault") ? [["Vault", "your passwords", "https://vault.example.com/", "shield"] as [string, string, string, string]] : []),
    ["How-to guides", "step by step", "/guides", "book-open"],
  ];
  if (can("feature:erp_web")) items.splice(0, 0, ["ERP in the browser", `${me.user.division_label} ERP`, "/erp", "monitor"]);
  return (
    <div className="cards">
      {items.map(([t, s, h, ic]) => (
        <a key={t} className="card" href={inApp(h)} {...winProps(inApp(h), t)}>
          <div className="row"><span className="tile" style={{ width: 40, height: 40, borderRadius: 13, background: "linear-gradient(135deg,var(--accent2),var(--accent))", color: "#fff" }}><Icon name={ic} size={20} /></span>
            <div style={{ minWidth: 0 }}><b>{t}</b><small>{s}</small></div></div>
        </a>
      ))}
    </div>
  );
}

export function KpiCards() {
  const { me } = useApp();
  const home = me.layout.tabs.find(t => t.key === "home");
  const keys = home?.groups.flatMap(g => g.cards) || [];
  return keys.length ? <CardsGrid keys={keys} /> : <div className="empty">No cards here.</div>;
}

export function LegacyHome() {
  const host = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [w, h] = await Promise.all([import("../legacy/widgets.legacy.js"), import("../legacy/home.legacy.js")]);
        w.mount(); h.mount();
        if (!alive || !host.current) return;
        window.GA_HOME_CHECK?.();
        if (window.__GA_HOME_EL) host.current.appendChild(window.__GA_HOME_EL);
        window.GA_HOME_CHECK?.();
      } catch (e) { setErr(String(e)); }
    })();
    return () => { alive = false; window.__GA_HOME_EL?.remove(); };
  }, []);
  return <div ref={host} className="legacy-host">{err && <div className="glass empty err">{err}</div>}</div>;
}

export default function Home() {
  const { can } = useApp();
  return <Suspense fallback={<div className="skel" style={{ height: 320 }} />}><HomeNext staff={can("feature:estate")} /></Suspense>;
}
