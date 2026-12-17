// Translate — private English ⇄ French / Arabic / Hindi on our own server (LibreTranslate). Nothing leaves the office.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";
import { useApp } from "../store";

const LANGS: [string, string][] = [["en", "English"], ["fr", "French"], ["ar", "Arabic"], ["hi", "Hindi"]];
const name = (c?: string | null) => LANGS.find(l => l[0] === c)?.[1] || c || "";
const PHRASES: [string, string][] = [["Hello, how can I help you?", "Greeting"], ["Please send the invoice by email.", "Invoice"], ["The shipment will arrive tomorrow.", "Shipment"],
  ["Please restart your computer and try again.", "IT help"], ["The meeting is moved to 3 pm.", "Meeting"], ["Thank you for your patience.", "Thanks"]];

export default function Translate() {
  const { toast } = useApp();
  const [src, setSrc] = useState(() => { try { return localStorage.getItem("nexus-tr-src") || "auto"; } catch { return "auto"; } });
  const [dst, setDst] = useState(() => { try { return localStorage.getItem("nexus-tr-dst") || "fr"; } catch { return "fr"; } });
  const [q, setQ] = useState(() => new URLSearchParams(location.search).get("text") || ""), [out, setOut] = useState(""), [det, setDet] = useState<string | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const t = useRef<number>();
  useEffect(() => { try { localStorage.setItem("nexus-tr-src", src); localStorage.setItem("nexus-tr-dst", dst); } catch { /* private */ } }, [src, dst]);
  useEffect(() => {                                              // translate as you type (after a short pause)
    clearTimeout(t.current);
    if (!q.trim()) { setOut(""); setDet(null); setErr(""); return; }
    t.current = window.setTimeout(async () => {
      setBusy(true); setErr("");
      try { const r = await api.post<{ text: string; detected: string | null }>("/api/translate", { q, source: src, target: dst }); setOut(r.text); setDet(r.detected); }
      catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
    }, 600);
    return () => clearTimeout(t.current);
  }, [q, src, dst]);
  const swap = () => { const from = src === "auto" ? det || "en" : src; setSrc(dst); setDst(from); setQ(out); };
  const rtl = (c: string) => c === "ar";
  return (
    <div className="page tr">
      <PageHeader title="Translate" sub="English ⇄ French, Arabic and Hindi — runs on our own server, so private text never leaves the company." icon="globe" color={["#5e5ce6", "#64d2ff"]} />
      <section className="panel glass tr-box">
        <div className="tr-bar">
          <select value={src} onChange={e => setSrc(e.target.value)} aria-label="From"><option value="auto">Detect language{src === "auto" && det ? ` (${name(det)})` : ""}</option>{LANGS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
          <button className="ib tr-swap" onClick={swap} title="Swap languages" aria-label="Swap languages"><Icon name="swap" size={16} /></button>
          <select value={dst} onChange={e => setDst(e.target.value)} aria-label="To">{LANGS.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
        </div>
        <div className="tr-panes">
          <div className="tr-pane"><textarea dir={rtl(src) ? "rtl" : "auto"} placeholder="Type or paste text…" value={q} onChange={e => setQ(e.target.value.slice(0, 20000))} autoFocus />
            <div className="tr-foot"><small>{q.length.toLocaleString()} / 20,000</small>{q && <button className="btn sm" onClick={() => setQ("")}><Icon name="x" size={13} />Clear</button>}</div></div>
          <div className={"tr-pane out" + (busy ? " busy" : "")}><div className="tr-out" dir={rtl(dst) ? "rtl" : "auto"}>{err ? <span className="bad-t">{err}</span> : out || <span className="faint">Translation appears here</span>}</div>
            <div className="tr-foot"><small>{busy ? "Translating…" : out ? name(dst) : ""}</small>{out && <button className="btn sm" onClick={() => navigator.clipboard?.writeText(out).then(() => toast("Copied")).catch(() => toast("Copy failed"))}><Icon name="copy" size={13} />Copy</button>}</div></div>
        </div>
      </section>
      <section className="panel glass">
        <header><h2>Quick phrases</h2><small>tap one to translate it</small></header>
        <div className="tr-chips">{PHRASES.map(([p, l]) => <button key={l} onClick={() => setQ(p)}><b>{l}</b>{p}</button>)}</div>
      </section>
    </div>
  );
}
