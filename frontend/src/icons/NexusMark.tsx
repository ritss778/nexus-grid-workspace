// The NEXUS-GRID mark: a hexagon holding a node network (one hub, six linked nodes), filled with the theme's accent
// colours so it follows every theme (accent → accent2), department/personal accents and the Plasma glow.
// Static copies with fixed colours: public/favicon.svg and installer/ui/mark.svg. Property of NEXUS-GRIDS · Author: Ritesh Vyas
import { useId } from "react";

export const NEXUS_HEX = "M32 3 57 17.5v29L32 61 7 46.5v-29Z";
const NODES: [number, number][] = [[32, 17.5], [32, 46.5], [19.4, 24.8], [44.6, 24.8], [19.4, 39.2], [44.6, 39.2]];

export default function NexusMark({ size = 32, className = "", title = "NEXUS-GRID" }: { size?: number; className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={`nexus-mark ${className}`} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <defs>
        <linearGradient id={`gm${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--gm-a, var(--st-theme-accent, var(--st-accent, #13c8e8)))" }} />
          <stop offset="1" style={{ stopColor: "var(--gm-b, var(--st-theme-accent2, var(--st-accent2, #5b7cff)))" }} />
        </linearGradient>
      </defs>
      <path d={NEXUS_HEX} fill={`url(#gm${id})`} strokeLinejoin="round" strokeWidth="1.5" style={{ stroke: "var(--gm-ring, color-mix(in srgb, var(--st-text, #000) 14%, transparent))" }} />
      <path d="M32 19v26M20.7 25.5l22.6 13M43.3 25.5l-22.6 13" fill="none" strokeWidth="2.8" strokeLinecap="round" style={{ stroke: "var(--gm-fg, #fff)" }} />
      <circle cx="32" cy="32" r="5" style={{ fill: "var(--gm-fg, #fff)" }} />
      {NODES.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="3.4" style={{ fill: "var(--gm-fg, #fff)" }} />)}
    </svg>
  );
}
