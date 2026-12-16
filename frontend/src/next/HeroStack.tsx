// Home's signature 3D moment (staff): the live estate as a small, turning version of Infrastructure 3D (lib/stack3d.ts, mini mode).
// Drag to turn it (mouse), hover a system to name it, click to open the full 3D map. Status lights are live; the accent line is the
// traffic path. Touch screens: it turns by itself and a tap opens the map, so a finger never gets stuck scrolling it. Reduced motion:
// it holds still. Without WebGL it falls back to the plain status panel (children only).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { IData, StackMap } from "../lib/stack3d";
import { usePoll } from "../store";
import { reducedMotion } from "./motion";

export default function HeroStack({ tone, children }: { tone: "ok" | "warn" | "crit" | "calm"; children: ReactNode }) {
  const nav = useNavigate();
  const { data } = usePoll<IData>("/api/infra", 30000);
  const host = useRef<HTMLDivElement>(null), map = useRef<StackMap | null>(null);
  const [failed, setFailed] = useState(false), [hov, setHov] = useState<string | null>(null);
  const names = useMemo(() => new Map((data?.nodes || []).map(n => [n.id, n])), [data]);

  useEffect(() => {
    if (!host.current || !data) return;
    let disposed = false;
    let m: StackMap | null = null;
    let dog = 0;
    const th = () => { void import("../lib/stack3d").then(mod => m?.setTheme(mod.readTheme())); };
    void import("../lib/stack3d")
      .then(({ readTheme, StackMap: StackMapCtor }) => {
        if (disposed || !host.current) return;
        try {
          m = new StackMapCtor(host.current, readTheme(), reducedMotion(), { mini: true });
        } catch {
          setFailed(true);
          return;
        }
        m.onLost = () => setFailed(true);
        // watchdog: if the browser gives a context but nothing ever draws (seen on some phones / strict privacy shields), use the plain panel
        dog = window.setTimeout(() => {
          const r = host.current?.getBoundingClientRect();
          if (m && (!m.usable || (r && r.width > 0 && r.bottom > 0 && r.top < innerHeight && m.frames === 0))) setFailed(true);
        }, 4000);
        m.onPick = () => nav("/infra3d");
        m.onHover = setHov;
        m.start();
        m.setData(data);
        m.setModes(["traffic"]);
        map.current = m;
        addEventListener("ga-appearance", th);
      })
      .catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      clearTimeout(dog);
      removeEventListener("ga-appearance", th);
      m?.dispose();
      map.current = null;
    };
  }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (map.current && data) { map.current.setData(data); map.current.setModes(["traffic"]); } }, [data]);

  const h = hov ? names.get(hov) : undefined;
  return (
    <div className={`nx-hero3d ${tone} ${failed ? "flat" : ""}`}>
      {!failed && <div ref={host} className="nx-hero3d-stage" role="img" aria-label="The estate in 3D — select to open the Infrastructure 3D map" tabIndex={0}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nav("/infra3d"); } }} />}
      {h && <span className={`nx-hero3d-tag ${h.status}`}><i />{h.label}</span>}
      <div className="nx-hero3d-fg">{children}</div>
    </div>
  );
}
