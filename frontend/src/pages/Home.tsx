import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useApp } from "../store";
export { ForYou, KpiCards, SpeedTest } from "../components/HomeWidgets";
// Home (and its motion libraries) is its own chunk, so the first paint of other pages stays light
const HomeNext = lazy(() => import("../next/HomeNext"));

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
