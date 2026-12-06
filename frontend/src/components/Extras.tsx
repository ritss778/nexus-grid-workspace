// Small touches for the whole dashboard: a thin "estate health" light along the top edge (green / amber / red, from the live alerts) and a back-to-top button on long pages.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getVisibleAlerts } from "./Notifications";
import { useApp } from "../store";
import type { Alerts } from "../types";
import "./extras.css";
import { startDisplay } from "../lib/display";
import { startFeel } from "../lib/feel";
import { startHaptics } from "../lib/haptics";

export default function Extras() {
  const { can } = useApp();
  const [lvl, setLvl] = useState<"ok" | "warn" | "crit" | null>(null), [tip, setTip] = useState("");
  const [top, setTop] = useState(false);
  const raw = useRef<Alerts | null>(null);
  useEffect(() => { startHaptics(); startDisplay(); startFeel(); }, []);
  const scroller = useRef<HTMLElement | Document | null>(null);
  useEffect(() => {
    if (!can("feature:alerts")) return;
    let live = true;
    const apply = (d: Alerts | null) => {
      if (!live || !d) return;
      const v = getVisibleAlerts(d);
      setLvl(v.critical ? "crit" : v.warning ? "warn" : "ok");
      setTip(v.critical ? `${v.critical} critical alert${v.critical > 1 ? "s" : ""}` : v.warning ? `${v.warning} warning${v.warning > 1 ? "s" : ""}` : "All clear");
    };
    const load = () => api.get<Alerts>("/api/live/alerts").then(d => { raw.current = d; apply(d); }).catch(() => { });
    const sync = () => apply(raw.current);
    load();
    const t = setInterval(load, 60000);
    window.addEventListener("ga-notify-sync", sync);
    return () => { live = false; clearInterval(t); window.removeEventListener("ga-notify-sync", sync); };
  }, [can]);
  useEffect(() => {
    const on = (e: Event) => { const t = e.target as HTMLElement | Document; const y = t instanceof Document ? scrollY : (t as HTMLElement).scrollTop; if (y > 500 || (scroller.current === t && y > 500)) { scroller.current = t; setTop(true); } else if (scroller.current === t || scroller.current === null) { setTop(false); } };
    addEventListener("scroll", on, true); return () => removeEventListener("scroll", on, true);
  }, []);
  return <>
    {lvl && <div className={"ga-pulse " + lvl} title={`Estate: ${tip}`} aria-hidden />}
    {top && <button className="ga-totop" aria-label="Back to top" title="Back to top" onClick={() => { const s = scroller.current; if (s instanceof HTMLElement) s.scrollTo({ top: 0, behavior: "smooth" }); else scrollTo({ top: 0, behavior: "smooth" }); setTop(false); }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6" /></svg></button>}
  </>;
}
