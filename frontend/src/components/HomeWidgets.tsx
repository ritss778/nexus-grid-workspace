import { useEffect, useRef, useState } from "react";
import { inApp, winProps } from "../api";
import { useApp } from "../store";
import { ProgressButton } from "../motion";
import { EmptyState, Icon } from "./bits";
import { CardsGrid } from "./CardsGrid";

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
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);
  const test = async (k: "lan" | "wan") => {
    const t = SPEED[k];
    if (aliveRef.current) setRun(`${t.name}: ping`); const ps: number[] = [];
    for (let i = 0; i < 6; i++) { const a = performance.now(); await fetch(t.ping(), { cache: "no-store", credentials: t.cred, mode: "cors" }).catch(() => undefined); ps.push(performance.now() - a); if (!aliveRef.current) return null; }
    ps.sort((a, b) => a - b); const p = ps[Math.floor(ps.length / 2)], j = ps.slice(1).reduce((s, x, i) => s + Math.abs(x - ps[i]), 0) / (ps.length - 1);
    if (aliveRef.current) { setPing(p); setJit(j); setRun(`${t.name}: download`); }
    let a = performance.now(), got = 0;
    const r = await fetch(t.down(t.size), { cache: "no-store", credentials: t.cred });
    if (!r.body) throw new Error("No response stream");
    const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (!aliveRef.current) { rd.cancel().catch(() => undefined); return null; } if (done) break; got += value.length; const s = (performance.now() - a) / 1000; if (s > .2) setDown((got * 8) / s / 1e6); if (s > 12) { rd.cancel().catch(() => undefined); break; } }
    const dn = (got * 8) / ((performance.now() - a) / 1000) / 1e6;
    if (aliveRef.current) { setDown(dn); setRun(`${t.name}: upload`); }
    const blob = new Blob([new Uint8Array(k === "lan" ? 40e6 : 8e6)], { type: "text/plain" });
    a = performance.now();
    await fetch(`${t.up}?t=${Math.random()}`, { method: "POST", body: blob, credentials: t.cred, cache: "no-store" }).catch(() => undefined);
    if (!aliveRef.current) return null;
    const upv = (blob.size * 8) / ((performance.now() - a) / 1000) / 1e6; setUp(upv);
    return { at: Date.now() / 1000, where: t.name, down: dn, up: upv, ping: p, jitter: j };
  };
  const busy = run !== "" && run !== "Done" && !run.startsWith("Test failed");
  const start = async () => {
    if (busy) return;
    const rows: SpeedRow[] = [];
    try { for (const k of mode === "both" ? (["lan", "wan"] as const) : [mode]) { if (!aliveRef.current) return; setDown(null); setUp(null); const row = await test(k); if (!row || !aliveRef.current) return; rows.push(row); } }
    catch { if (aliveRef.current) setRun("Test failed — try again"); return; }
    if (!aliveRef.current) return;
    const h = [...rows, ...hist].slice(0, 12); setHist(h); try { localStorage.setItem("nexus-speed", JSON.stringify(h)); } catch { /* private window */ }
    setRun("Done");
  };
  return (
    <>
      <div className="row-flex" style={{ justifyContent: "space-between" }}>
        <div className="seg">{([["lan", "Office"], ["wan", "Internet"], ["both", "Both"]] as const).map(([k, l]) => <button key={k} disabled={busy} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{l}</button>)}</div>
        <ProgressButton className="btn primary" state={busy ? "running" : run === "Done" ? "done" : "idle"} disabled={busy} onClick={start} doneLabel="Done">Run test</ProgressButton>
      </div>
      <div className="row-flex" style={{ marginTop: 14, justifyContent: "space-around", flexWrap: "wrap" }}>
        <Dial v={down} label="Download" max={mode === "lan" ? 1000 : 500} />
        <Dial v={up} label="Upload" max={mode === "lan" ? 1000 : 500} />
        <div className="kpi"><div className="muted">Ping</div><b>{ping == null ? "—" : ping.toFixed(1) + " ms"}</b><small>Jitter {jit == null ? "—" : jit.toFixed(1) + " ms"}</small></div>
      </div>
      {hist.length > 0 && <div className="fl-table-wrap" style={{ marginTop: 14 }}><table className="t"><thead><tr><th>When</th><th>To</th><th>Down</th><th>Up</th><th>Ping</th></tr></thead>
        <tbody>{hist.slice(0, 6).map((r, i) => <tr key={i}><td>{new Date(r.at * 1000).toLocaleTimeString()}</td><td>{r.where}</td><td>{r.down.toFixed(1)} Mb/s</td><td>{r.up.toFixed(1)} Mb/s</td><td>{r.ping.toFixed(1)} ms</td></tr>)}</tbody></table></div>}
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
  return keys.length ? <CardsGrid keys={keys} /> : <EmptyState icon="activity" title="No cards pinned yet" hint="Choose cards for your Home layout to see live numbers here." />;
}
