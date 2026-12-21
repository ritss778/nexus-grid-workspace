import { lazy, Suspense } from "react";
import { Skeleton } from "../components/ui";
import { useApp } from "../store";
export { ForYou, KpiCards, SpeedTest } from "../components/HomeWidgets";
// Home (and its motion libraries) is its own chunk, so the first paint of other pages stays light
const HomeNext = lazy(() => import("../next/HomeNext"));

export default function Home() {
  const { can } = useApp();
  return <Suspense fallback={<div className="page"><Skeleton cards={6} /></div>}><HomeNext staff={can("feature:estate")} /></Suspense>;
}
