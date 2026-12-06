// "Since you were last here" — a quiet card for superadmins on Home: what went down and came back, what the automations told your phone, and what changed.
import { Icon } from "./bits";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../store";
import "../pages/infra.css";

type E = { t: number; kind: "down" | "up" | "push" | "change"; text: string };
type D = { hours: number; events: E[]; counts: Record<string, number> };
const ICON: Record<string, string> = { down: "circle-alert", up: "circle-check", push: "smartphone", change: "wrench" };
const hm = (t: number) => { const d = new Date(t * 1000), same = new Date().toDateString() === d.toDateString(); return (same ? "" : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " ") + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };

export default function Overnight() {
  const { me } = useApp();
  const [d, setD] = useState<D | null>(null), [all, setAll] = useState(false);
  useEffect(() => { if (!me.user.superadmin) return; let live = true; const load = () => api.get<D>("/api/automations/overnight?hours=16").then(x => live && setD(x)).catch(() => { }); load(); const t = setInterval(load, 180000); return () => { live = false; clearInterval(t); }; }, [me.user.superadmin]);
  if (!d || !(d.events || []).length) return null;
  const c = d.counts || {}, shown = all ? d.events : d.events.slice(0, 5);
  return (
    <section className="panel glass on-card">
      <header><h2>Since yesterday</h2><small>last {d.hours} h · {c.down} down · {c.up} recovered · {c.push} phone message{c.push === 1 ? "" : "s"} · {c.change} change{c.change === 1 ? "" : "s"}</small></header>
      <div className="rows">{shown.map((e, i) => <div key={i} className="bk-mine"><span><b className={`ov-ev ${e.kind}`}><Icon name={ICON[e.kind] || "info"} size={13} /> {e.text}</b></span><small>{hm(e.t)}</small></div>)}</div>
      {d.events.length > 5 && <button className="btn" style={{ marginTop: 6 }} onClick={() => setAll(v => !v)}>{all ? "Show less" : `Show all ${d.events.length}`}</button>}
    </section>
  );
}
