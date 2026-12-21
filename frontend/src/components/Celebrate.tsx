// A short confetti burst for real achievements (goal reached, idea adopted, reward). Respects reduced motion via .confetti CSS.
import { useEffect, useState } from "react";

const COLS = ["#ffd60a", "#30d158", "#5ac8fa", "#ff6a88", "#bf5af2", "#ff9f0a"];
let fire: (() => void) | null = null;
export const celebrate = () => fire?.();

export function CelebrateHost() {
  const [on, setOn] = useState(0);
  useEffect(() => { fire = () => setOn(Date.now()); return () => { fire = null; }; }, []);
  useEffect(() => { if (!on) return; const t = setTimeout(() => setOn(0), 2600); return () => clearTimeout(t); }, [on]);
  if (!on) return null;
  const bits = Array.from({ length: 60 }, (_, i) => ({ l: (i * 37) % 100, d: (i % 10) * 0.08, t: 1.6 + (i % 5) * 0.2, c: COLS[i % COLS.length], r: (i * 47) % 360, w: 6 + (i % 4) * 2 }));
  return <div className="confetti" aria-hidden style={{ position: "fixed", zIndex: 9999 }}>{bits.map((b, i) => <i key={i} style={{ left: `${b.l}%`, animationDelay: `${b.d}s`, animationDuration: `${b.t}s`, animationIterationCount: 1, background: b.c, transform: `rotate(${b.r}deg)`, width: b.w, height: b.w * 0.45 }} />)}</div>;
}
