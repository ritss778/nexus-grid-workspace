import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Skeleton } from "../components/ui";
import { useApp } from "../store";
export { ForYou, KpiCards, SpeedTest } from "../components/HomeWidgets";
// Home (and its motion libraries) is its own chunk, so the first paint of other pages stays light
const HomeNext = lazy(() => import("../next/HomeNext"));

export function LegacyHome() {
  const host = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    setErr("");
    (async () => {
      try {
        const [w, h] = await Promise.all([import("../legacy/widgets.legacy.js"), import("../legacy/home.legacy.js")]);
        w.mount(); h.mount();
        if (!alive || !host.current) return;
        window.GA_HOME_CHECK?.();
        if (window.__GA_HOME_EL) host.current.appendChild(window.__GA_HOME_EL);
        window.GA_HOME_CHECK?.();
      } catch (e) { if (alive) setErr(String(e)); }
    })();
    return () => { alive = false; window.__GA_HOME_EL?.remove(); };
  }, [rev]);
  return <div ref={host} className="legacy-host">{err && <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setRev(r => r + 1)}>Retry</button></div>}</div>;
}

export default function Home() {
  const { can } = useApp();
  return <Suspense fallback={<div className="page"><Skeleton cards={6} /></div>}><HomeNext staff={can("feature:estate")} /></Suspense>;
}
