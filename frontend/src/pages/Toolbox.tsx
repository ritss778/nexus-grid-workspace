// IT toolbox — ping / port / DNS checks on the company network (backend/app/toolbox.py), plus offline helpers that never leave your browser:
// subnet calculator and a passphrase / password generator.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { PageHeader } from "../components/ui";
import { Slider } from "../motion";
import { useApp } from "../store";
import "./infra.css";

const ip2n = (s: string) => { const p = s.trim().split("."); if (p.length !== 4 || p.some(x => !/^\d+$/.test(x) || +x > 255)) return null; return p.reduce((a, x) => a * 256 + +x, 0); };
const n2ip = (n: number) => [24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) % 256).join(".");
const WORDS = "amber anchor apple arrow aspen atlas badge basil beach birch bison blaze bloom bridge cedar cliff cloud cobalt comet coral crane daisy delta dune eagle ember falcon fern flint forest frost garnet glade grove harbor hazel heron iris island ivory jade jasper juniper kettle lagoon lantern lemon lilac lotus maple marble meadow mist moss nectar oak ocean olive onyx opal orchid otter pearl pebble pine plum quartz raven reef ridge river robin sage sierra silver slate spruce summit sunset thistle tulip valley velvet willow zephyr".split(" ");
const rnd = (n: number) => { const a = new Uint32Array(1); let x: number; do { crypto.getRandomValues(a); x = a[0]; } while (x >= 4294967296 - (4294967296 % n)); return x % n; };

function Net() {
  const [host, setHost] = useState(""), [port, setPort] = useState("443"), [out, setOut] = useState<{ t: string; ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const go = async (kind: "ping" | "port" | "dns") => {
    if (busy || !host.trim()) return;
    setBusy(true); setOut(null);
    try {
      const r = await api.post<Record<string, any>>(`/api/tools/${kind}`, { host, ...(kind === "port" ? { port: +port } : {}) }); // eslint-disable-line @typescript-eslint/no-explicit-any
      setOut(kind === "ping" ? { t: "Ping " + r.ip, ok: r.ok, text: r.out } : kind === "port" ? { t: `${r.ip}:${r.port}`, ok: r.ok, text: r.ok ? `Open — answered in ${r.ms} ms` : `Closed or filtered (${r.why})` }
        : { t: "DNS " + host, ok: r.ok, text: r.ok ? r.addrs.join("\n") + (r.reverse ? "\nreverse: " + r.reverse : "") : "No answer" });
    } catch (e) { setOut({ t: "Could not check", ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  return <form className="panel glass tb" onSubmit={e => { e.preventDefault(); void go("ping"); }}><header><h2>Network check</h2><small>company network only</small></header>
    <div className="tb-row"><input placeholder="Name or IP, e.g. 192.168.1.20 or dc" value={host} onChange={e => setHost(e.target.value)} aria-label="Host" /><input className="tb-port" inputMode="numeric" value={port} onChange={e => setPort(e.target.value.replace(/\D/g, ""))} aria-label="Port" /></div>
    <div className="tb-row"><button type="submit" className="btn" disabled={busy || !host.trim()}>Ping</button><button type="button" className="btn" disabled={busy || !host.trim() || !port} onClick={() => go("port")}>Test port</button><button type="button" className="btn" disabled={busy || !host.trim()} onClick={() => go("dns")}>DNS lookup</button></div>
    {out && <pre className={`tb-out ${out.ok ? "ok" : "bad"}`}><b>{out.t}</b>{"\n" + out.text}</pre>}</form>;
}
function Subnet() {
  const [v, setV] = useState("192.168.1.0/24");
  const r = useMemo(() => { const [a, c] = v.trim().split("/"), ip = ip2n(a), m = +c; if (ip == null || !/^\d+$/.test(c || "") || m < 0 || m > 32) return null;
    const size = 2 ** (32 - m), net = Math.floor(ip / size) * size, bc = net + size - 1; return { mask: n2ip(m === 0 ? 0 : (2 ** 32 - size)), net: n2ip(net), bc: n2ip(bc), first: m >= 31 ? n2ip(net) : n2ip(net + 1), last: m >= 31 ? n2ip(bc) : n2ip(bc - 1), hosts: m >= 31 ? size : Math.max(0, size - 2) }; }, [v]);
  return <section className="panel glass tb"><header><h2>Subnet calculator</h2><small>offline</small></header><div className="tb-row"><input value={v} onChange={e => setV(e.target.value)} aria-label="Network in CIDR form" /></div>
    {r ? <dl className="tb-dl"><dt>Network</dt><dd>{r.net}</dd><dt>Mask</dt><dd>{r.mask}</dd><dt>Usable range</dt><dd>{r.first} – {r.last}</dd><dt>Broadcast</dt><dd>{r.bc}</dd><dt>Usable hosts</dt><dd>{r.hosts.toLocaleString()}</dd></dl> : <p className="faint">Type a network like 192.168.1.0/24.</p>}</section>;
}
function Gen() {
  const { toast } = useApp();
  const [n, setN] = useState(4), [kind, setKind] = useState<"phrase" | "pw">("phrase"), [seed, setSeed] = useState(0), [copied, setCopied] = useState(false);
  const copyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const val = useMemo(() => { void seed; if (kind === "phrase") return Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]).join("-") + "-" + (10 + rnd(90));
    const set = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_"; return Array.from({ length: n + 12 }, () => set[rnd(set.length)]).join(""); }, [n, kind, seed]);
  return <section className="panel glass tb"><header><h2>Password generator</h2><small>made in your browser — never sent anywhere</small></header>
    <div className="tb-row"><div className="im-seg"><button className={kind === "phrase" ? "on" : ""} onClick={() => setKind("phrase")}>Passphrase</button><button className={kind === "pw" ? "on" : ""} onClick={() => setKind("pw")}>Random</button></div>
      <label className="tb-len">{kind === "phrase" ? "Words" : "Extra length"} <Slider min={3} max={kind === "phrase" ? 8 : 20} value={n} onChange={e => setN(+e.target.value)} /> {n}</label></div>
    <code className="tb-val">{val}</code><div className="tb-row"><button className="btn" onClick={() => setSeed(seed + 1)}>New</button><button className="btn primary" onClick={() => { navigator.clipboard?.writeText(val).then(() => { setCopied(true); window.clearTimeout(copyTimer.current); copyTimer.current = window.setTimeout(() => setCopied(false), 1500); }).catch(() => toast("Copy failed")); }}>{copied ? "Copied ✓" : "Copy"}</button></div></section>;
}
export default function Toolbox() {
  return <div className="page im"><PageHeader title="IT toolbox" sub="Quick checks and helpers for day-to-day IT work." icon="wrench" color={["#ffd60a", "#ff9f0a"]} />
    <div className="au-grid"><Net /><Subnet /><Gen /></div></div>;
}
