// 3D mode, part 2 (loaded only when 3D mode is switched on): the live estate as a slow 3D scene BEHIND the dashboard.
// It never receives clicks (pointer-events: none), leans toward the pointer or the tilt of the device, pauses when the tab is hidden,
// and drops its own quality when the device struggles (the same governor as Estate 3D). Nothing in the dashboard is moved or restyled by it.
import { api } from "../api";
import { GLStage, type PNode, type SceneData, type SceneKind } from "./gl3d";

type D = { groups: { key: string; name: string; color: string }[]; nodes: { id: string; label: string; kind: string; group: string; status: string; metrics: Record<string, number | null | undefined> }[]; edges: { a: string; b: string; kind: string }[] };
let host: HTMLDivElement | null = null, stage: GLStage | null = null, timer = 0, offs: (() => void)[] = [], kind: SceneKind = "vortex", dead = false;

const toScene = (d: D): SceneData => ({
  nodes: d.nodes.map<PNode>(n => ({ id: n.id, label: n.label, group: n.group, kind: n.kind, status: n.status, cpu: n.metrics.cpu ?? null })),
  edges: d.edges, colors: Object.fromEntries(d.groups.map(g => [g.key, g.color])), names: Object.fromEntries(d.groups.map(g => [g.key, g.name])),
});
async function refresh() {
  try { const d = await api.get<D>("/api/infra"); if (!dead && stage) stage.setScene(kind, toScene(d)); } catch { /* the scene simply keeps what it has */ }
}
export function setSceneKind(k: SceneKind) { kind = k; try { localStorage.setItem("ga-3d-scene", k); } catch { /* private */ } if (stage) void refresh(); }
export function sceneKind() { return kind; }

export function startAmbient(): boolean {
  if (stage) return true;
  dead = false;
  try { const k = localStorage.getItem("ga-3d-scene"); if (k === "cortex" || k === "vortex" || k === "core") kind = k; } catch { /* private */ }
  host = document.createElement("div"); host.id = "ga-3d-bg"; host.setAttribute("aria-hidden", "true"); document.body.prepend(host);
  try {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    stage = new GLStage(host, reduced); stage.setAmbient(true); stage.setQuality(1); stage.start();
  } catch { stopAmbient(); return false; }                                               // no WebGL: the dashboard stays as it is
  const move = (e: PointerEvent) => { if (stage && e.pointerType !== "touch") { stage.par.x = (e.clientX / innerWidth - 0.5) * 2; stage.par.y = (e.clientY / innerHeight - 0.5) * 2; } };
  const tilt = (e: DeviceOrientationEvent) => { if (stage) { stage.par.x = Math.max(-1, Math.min(1, (e.gamma || 0) / 30)); stage.par.y = Math.max(-1, Math.min(1, ((e.beta || 0) - 45) / 30)); } };
  addEventListener("pointermove", move, { passive: true }); offs.push(() => removeEventListener("pointermove", move));
  if (matchMedia("(pointer: coarse)").matches) { addEventListener("deviceorientation", tilt, { passive: true }); offs.push(() => removeEventListener("deviceorientation", tilt)); }
  void refresh(); timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
  return true;
}
export function stopAmbient() {
  dead = true; clearInterval(timer); offs.forEach(f => f()); offs = [];
  try { stage?.stop(); } catch { /* already gone */ }
  stage = null; host?.remove(); host = null;
}
