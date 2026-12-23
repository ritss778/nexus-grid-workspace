// Infrastructure 3D — the estate as an exploded stack (diagram-design "exploded axonometric" + "architecture", in WebGL).
// Four tiers, top to bottom: Internet & Cloudflare → Firewall & LAN → Proxmox host & storage → Workloads (zoned by purpose).
// Every system is a small procedural model (no downloaded assets): rack chassis, VM, container, switch, firewall, disk stack, NAS,
// printer, phone, camera, globe, mast, tunnel, site tile. Bodies stay neutral (dashboard tokens); colour carries meaning only:
// status lights, a thin group strip, and ONE accent — the traffic path from the internet down to the host, plus the selection.
// Links are orthogonal: a riser to a bus height in the gap below the target tier, a spine, a branch, a drop. Read-only view.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type INode = { id: string; label: string; kind: string; group: string; status: string; desc?: string; ip?: string; vmid?: string; last_seen?: number | null; metrics?: Record<string, number | null | undefined>; meta?: Record<string, string> };
type IEdge = { a: string; b: string; kind: string };
export type IData = { groups: { key: string; name: string; color: string }[]; nodes: INode[]; edges: IEdge[] };
export type LinkMode = "traffic" | "lan" | "auth" | "sites";
export type View = "iso" | "top" | "front";
export type Theme = { paper: string; ink: string; muted: string; accent: string; ok: string; warn: string; crit: string; dark: boolean };

export const TIERS = [
  { key: "net", name: "Internet & Cloudflare", sub: "ISP, public checks, Cloudflare edge, tunnel, Zero Trust, public sites" },
  { key: "lan", name: "Firewall & LAN", sub: "OPNsense, switching, access points, office devices" },
  { key: "host", name: "Host & storage", sub: "Proxmox host, storage pools, NAS" },
  { key: "work", name: "Workloads", sub: "Every VM and container, grouped by purpose" },
] as const;
export type TierKey = typeof TIERS[number]["key"];

/** Which tier a node lives on; services are not drawn as objects — they are lights on the system that serves them. */
export function tierOf(n: INode): TierKey | null {
  if (n.kind === "svc") return null;
  if (n.group === "cloudflare" || n.kind === "internet") return "net";
  if (n.kind === "host" || n.kind === "pool" || n.kind === "storage") return "host";
  if (n.kind === "ct" || n.kind === "vm") return "work";
  return "lan";
}

// ── tiny geometry kit: every part is a non-indexed position/normal geometry with one flat vertex colour ──
type Part = { g: THREE.BufferGeometry; c: THREE.Color; edge?: boolean };
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const cyl = (r: number, h: number, x: number, y: number, z: number, seg = 20) => new THREE.CylinderGeometry(r, r, h, seg).translate(x, y + h / 2, z);
function flat(g: THREE.BufferGeometry, c: THREE.Color) {
  const n = (g.index ? g.toNonIndexed() : g); const out = new THREE.BufferGeometry();
  out.setAttribute("position", n.getAttribute("position")); out.setAttribute("normal", n.getAttribute("normal"));
  const cnt = out.getAttribute("position").count, col = new Float32Array(cnt * 3);
  for (let i = 0; i < cnt; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  out.setAttribute("color", new THREE.BufferAttribute(col, 3)); return out;
}

type Pal = { slab: THREE.Color; zone: THREE.Color; body: THREE.Color; body2: THREE.Color; detail: THREE.Color; accentTint: THREE.Color; ink: THREE.Color; muted: THREE.Color; accent: THREE.Color; ok: THREE.Color; warn: THREE.Color; crit: THREE.Color; unknown: THREE.Color; group: Record<string, THREE.Color> };
const mix = (a: THREE.Color, b: THREE.Color, t: number) => a.clone().lerp(b, t);

/** A model: its parts, footprint (w × d), height, status-light anchor and outline boxes. Coordinates are local, base centred at 0,0,0. */
type Model = { parts: Part[]; w: number; d: number; h: number; led: THREE.Vector3; leds?: THREE.Vector3[] };
function model(n: INode, P: Pal, svcCount: number): Model {
  const B = P.body, D = P.detail, gc = P.group[n.group] || P.muted, parts: Part[] = [];
  const add = (g: THREE.BufferGeometry, c: THREE.Color, edge = false) => parts.push({ g, c, edge });
  const strip = (w: number, d: number, h: number) => add(box(w - 1.2, 0.25, 1.1, 0, h, -d / 2 + 1.1), gc);           // group strip along the back of the top face
  const svcLeds = (w: number, d: number, h: number) => Array.from({ length: Math.min(svcCount, 8) }, (_, i) => new THREE.Vector3(-w / 2 + 1.6 + i * 1.5, h + 0.3, d / 2 - 1.2));
  switch (n.kind) {
    case "host": {
      const w = 56, d = 28, h = 12;
      add(box(w, h, d, 0, 0, 0), P.accentTint, true);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 10; c++) add(box(4.2, 2, 0.5, -w / 2 + 4.6 + c * 5.2, 1.6 + r * 3.1, d / 2 + 0.2), D);   // drive bays
      add(box(w - 6, 0.3, d - 8, 0, h, 1), mix(P.accentTint, P.accent, 0.18));                                      // lid panel
      const leds = Array.from({ length: Math.min(svcCount, 12) }, (_, i) => new THREE.Vector3(-w / 2 + 4 + i * 2.2, h + 0.3, -d / 2 + 2.4));
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 3, h + 0.3, d / 2 - 2.5), leds };
    }
    case "vm": {
      const w = 9, d = 8, h = 6;
      add(box(w, h, d, 0, 0, 0), B, true); add(box(w - 2.4, 0.3, d - 3.4, 0, h, 0.4), D); strip(w, d, h);
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 1.2, h + 0.3, d / 2 - 1.2), leds: svcLeds(w, d, h) };
    }
    case "ct": {
      const w = 8, d = 8, h = 5;
      add(box(w, h, d, 0, 0, 0), B, true);
      for (let i = 0; i < 3; i++) add(box(w - 2, 0.5, 0.55, 0, h, -0.6 + i * 1.5), D);                              // container ribs
      strip(w, d, h);
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 1.2, h + 0.3, d / 2 - 1.2), leds: svcLeds(w, d, h) };
    }
    case "pool": {
      const used = Math.max(0, Math.min(1, n.metrics?.disk ?? 0)), filled = Math.round(used * 5);
      const hot = used > 0.9 ? P.crit : used > 0.75 ? P.warn : D;
      for (let i = 0; i < 5; i++) add(cyl(4, 1.4, 0, i * 2, 0, 28), i < filled ? (i === filled - 1 ? hot : D) : B, true);
      add(cyl(0.7, 10, 0, 0, 0, 10), P.muted);
      return { parts, w: 9, d: 9, h: 10, led: new THREE.Vector3(3.4, 10.2, 3.4) };
    }
    case "storage": {
      const w = 16, d = 12, h = 10;
      add(box(w, h, d, 0, 0, 0), B, true);
      for (let i = 0; i < 4; i++) add(box(2.6, h - 3, 0.5, -w / 2 + 2.6 + i * 3.6, 1.5, d / 2 + 0.2), D);
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 1.5, h + 0.3, d / 2 - 1.5) };
    }
    case "net": {
      const core = /OPNsense|firewall|Core/i.test(n.label), fw = /OPNsense|firewall/i.test(n.label);
      const w = fw ? 28 : core ? 24 : 16, d = fw ? 14 : core ? 10 : 8, h = fw ? 6 : 3.2;
      add(box(w, h, d, 0, 0, 0), B, true);
      if (fw) for (let r = 0; r < 2; r++) for (let c = 0; c < 5 - r; c++) add(box(4.2, 0.35, 2.2, -10.4 + (r ? 2.6 : 0) + c * 5.2, h, -2 + r * 3.4), D);   // brick top
      const ports = fw ? 6 : core ? 12 : 6;
      for (let i = 0; i < ports; i++) add(box(1.2, 1, 0.5, -w / 2 + 2 + i * ((w - 4) / ports), 0.9, d / 2 + 0.2), D);
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 1.4, h + 0.3, d / 2 - 1.4) };
    }
    case "ap": {
      add(cyl(4.2, 1.3, 0, 0, 0, 24), B, true);
      add(cyl(2.4, 0.25, 0, 1.3, 0, 20), mix(B, gc, 0.28));
      add(cyl(0.6, 0.35, 0, 1.45, 0, 12), D);
      return { parts, w: 9, d: 9, h: 1.8, led: new THREE.Vector3(2.8, 1.4, 2.8) };
    }
    case "printer": {
      const w = 10, d = 9, h = 6;
      add(box(w, h, d, 0, 0, 0), B, true); add(box(7, 0.3, 3, 0, h, -1.8), D); add(box(8, 0.6, 3, 0, 2, d / 2 + 1.5), B, true);
      return { parts, w, d: d + 3, h, led: new THREE.Vector3(w / 2 - 1.2, h + 0.3, d / 2 - 1.2) };
    }
    case "phone": {
      add(box(7, 1.6, 8, 0, 0, 0), B, true); add(box(6.4, 1.4, 2.2, 0, 1.6, -2.4), D, true); add(box(4, 0.2, 3, 0.6, 1.6, 1.6), D);
      return { parts, w: 7, d: 8, h: 3, led: new THREE.Vector3(2.6, 1.9, 3) };
    }
    case "cctv": {
      add(box(4, 1, 4, 0, 0, 0), B, true); add(cyl(0.6, 4, 0, 1, 0, 8), D);
      add(new THREE.CylinderGeometry(1.7, 1.7, 6, 16).rotateX(Math.PI / 2).translate(0, 6, 1.4), B, true); add(cyl(1.1, 0.3, 0, 5.5, 4.5, 12).rotateX(0), D);
      return { parts, w: 4, d: 8, h: 8, led: new THREE.Vector3(1.4, 1.3, 1.4) };
    }
    case "internet": {
      if (/ISP|PPPoE/i.test(n.label)) {                                                     // mast
        add(box(6, 1, 6, 0, 0, 0), B, true); add(cyl(0.6, 13, 0, 1, 0, 8), D);
        add(box(6, 0.5, 0.5, 0, 11, 0), D); add(box(4, 0.5, 0.5, 0, 8.5, 0), D);
        return { parts, w: 6, d: 6, h: 14, led: new THREE.Vector3(0, 14.4, 0) };
      }
      add(new THREE.IcosahedronGeometry(4, 1).translate(0, 4.4, 0), B, true); add(cyl(2.2, 0.6, 0, 0, 0, 16), D);   // globe on a foot
      return { parts, w: 8, d: 8, h: 9, led: new THREE.Vector3(2.6, 8.4, 2.6) };
    }
    case "cloud": {
      const g = [new THREE.SphereGeometry(5, 18, 12).scale(1, 0.62, 1).translate(-3, 4.4, 0), new THREE.SphereGeometry(6.2, 18, 12).scale(1, 0.7, 1).translate(3.4, 5, -0.6), new THREE.SphereGeometry(4.2, 18, 12).scale(1, 0.6, 1).translate(8.6, 3.8, 0.6)];
      add(box(26, 1.4, 14, 2.4, 0, 0), B, true); g.forEach(x => add(x, mix(B, gc, 0.22)));
      return { parts, w: 26, d: 14, h: 10, led: new THREE.Vector3(14, 1.7, 5.6) };
    }
    case "access": {
      const w = 12, d = 10, h = 7;
      add(box(w, h, d, 0, 0, 0), B, true); add(new THREE.CylinderGeometry(1.1, 1.1, 0.5, 14).rotateX(Math.PI / 2).translate(0, 4.4, d / 2 + 0.2), D); add(box(0.9, 2.2, 0.5, 0, 2.2, d / 2 + 0.2), D);
      return { parts, w, d, h, led: new THREE.Vector3(w / 2 - 1.3, h + 0.3, d / 2 - 1.3) };
    }
    case "tunnel": {
      add(box(16, 1, 8, 0, 0, 0), B, true);
      add(new THREE.TorusGeometry(5.4, 1.4, 10, 24, Math.PI).translate(0, 1, 0), mix(B, gc, 0.25), true);
      return { parts, w: 16, d: 8, h: 8, led: new THREE.Vector3(6.6, 1.3, 2.6) };
    }
    case "site": {
      add(box(6, 1.2, 6, 0, 0, 0), B, true);
      return { parts, w: 6, d: 6, h: 1.2, led: new THREE.Vector3(1.6, 1.5, 1.6) };
    }
    default: {
      add(box(7, 5, 7, 0, 0, 0), B, true);
      return { parts, w: 7, d: 7, h: 5, led: new THREE.Vector3(2.4, 5.3, 2.4) };
    }
  }
}

// ── layout: rows of items centred on the tier; blocks (zones, the sites grid) hold their own sub-layout ──
type Placed = { n: INode; m: Model; x: number; z: number };
type Block = { w: number; d: number; items: { n: INode; m: Model; x: number; z: number }[]; zone?: { key: string; label: string } };
function grid(list: { n: INode; m: Model }[], cols: number, pitchX?: number, pitchZ?: number, pad = 0): Block {
  const cw = pitchX ?? Math.max(...list.map(i => i.m.w)) + 4, cd = pitchZ ?? Math.max(...list.map(i => i.m.d)) + 4;
  const c = Math.max(1, Math.min(cols, list.length)), r = Math.ceil(list.length / c);
  const w = c * cw - 4 + pad * 2, d = r * cd - 4 + pad * 2;
  return { w, d, items: list.map((it, i) => ({ ...it, x: -w / 2 + pad + (i % c) * cw + (cw - 4) / 2, z: -d / 2 + pad + Math.floor(i / c) * cd + (cd - 4) / 2 })) };
}
function rows(blocks: Block[][], gapX = 8, gapZ = 10) {
  const out: { b: Block; x: number; z: number }[] = []; const H = blocks.map(r => Math.max(0, ...r.map(b => b.d)));
  let z = -(H.reduce((a, b) => a + b, 0) + gapZ * Math.max(0, H.length - 1)) / 2;
  blocks.forEach((r, i) => { const W = r.reduce((a, b) => a + b.w, 0) + gapX * Math.max(0, r.length - 1); let x = -W / 2; r.forEach(b => { out.push({ b, x: x + b.w / 2, z: z + H[i] / 2 }); x += b.w + gapX; }); z += H[i] + gapZ; });
  const W = Math.max(0, ...blocks.map(r => r.reduce((a, b) => a + b.w, 0) + gapX * Math.max(0, r.length - 1)));
  return { out, W, D: H.reduce((a, b) => a + b, 0) + gapZ * Math.max(0, H.length - 1) };
}
/** Shelf-pack blocks into rows no wider than maxW. */
function shelves(bs: Block[], maxW: number, gap = 8) {
  const r: Block[][] = [[]]; let w = 0;
  for (const b of bs) { if (w && w + gap + b.w > maxW) { r.push([]); w = 0; } r[r.length - 1].push(b); w += (w ? gap : 0) + b.w; }
  return r;
}

type TierBuilt = { key: TierKey; group: THREE.Group; W: number; D: number; placed: Placed[]; zones: { key: string; label: string; x: number; z: number; w: number; d: number }[] };
const SLAB_T = 3, PAD = 12;

export class StackMap {
  onPick: (id: string | null) => void = () => undefined;
  onHover: (id: string | null) => void = () => undefined;
  private host: HTMLElement; private reduced: boolean;
  private renderer: THREE.WebGLRenderer; private css: CSS2DRenderer; private scene = new THREE.Scene(); private envRT: THREE.WebGLRenderTarget | null = null;
  private cam: THREE.OrthographicCamera; private controls: OrbitControls;
  private root = new THREE.Group(); private tiers: TierBuilt[] = []; private byId = new Map<string, Placed & { tier: TierKey }>();
  private pickables: THREE.Object3D[] = []; private leds: { mesh: THREE.InstancedMesh; ids: (string | null)[]; svc: (string | null)[] }[] = [];
  private labels = new Map<string, CSS2DObject>(); private links: THREE.Object3D[] = []; private pulses: THREE.InstancedMesh | null = null;
  private path: THREE.Vector3[][] = []; private hoverRing: THREE.LineLoop; private selRing: THREE.LineLoop;
  private data: IData | null = null; private sig = ""; private P!: Pal; private theme!: Theme;
  private spread = 0.45; private anim: { from: number; to: number; t0: number; dur: number } | null = null;
  private modes = new Set<LinkMode>(["traffic"]); private sel: string | null = null; private hov: string | null = null;
  private ro: ResizeObserver; private io: IntersectionObserver; private visible = true; private raf = 0; private dirty = true; private svcOf = new Map<string, INode[]>();
  private bounds = new THREE.Box3(); private lineMats: LineMaterial[] = [];
  private col: HTMLDivElement; private leaders: SVGSVGElement; private tierEls = new Map<TierKey, HTMLDivElement>(); private occluders: THREE.Mesh[] = []; private want = new Map<CSS2DObject, boolean>();

  /** Mini mode (Home's hero): no labels or label column, no zoom or pan (the page keeps scrolling), a slow turn; drag-to-turn with a mouse only. */
  private mini: boolean;
  constructor(host: HTMLElement, theme: Theme, reduced: boolean, opts: { mini?: boolean } = {}) {
    this.host = host; this.reduced = reduced; this.theme = theme; this.mini = !!opts.mini;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = "i3-gl"; host.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener("webglcontextlost", () => { this.lost = true; this.onLost?.(); });
    this.css = new CSS2DRenderer(); this.css.domElement.className = "i3-css"; host.appendChild(this.css.domElement);
    this.leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg"); this.leaders.setAttribute("class", "i3-leaders"); this.leaders.setAttribute("aria-hidden", "true"); host.appendChild(this.leaders);
    this.col = document.createElement("div"); this.col.className = "i3-col"; host.appendChild(this.col);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 4000);
    this.controls = new OrbitControls(this.cam, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: !reduced, dampingFactor: 0.09, minZoom: 0.5, maxZoom: 8, maxPolarAngle: Math.PI * 0.49, screenSpacePanning: true, zoomToCursor: true });
    if (this.mini) {
      const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
      Object.assign(this.controls, { enableZoom: false, enablePan: false, enableRotate: !touch, autoRotate: !reduced, autoRotateSpeed: 0.55, minPolarAngle: Math.PI * 0.2, maxPolarAngle: Math.PI * 0.42 });
      this.css.domElement.style.display = "none"; this.col.style.display = "none"; this.leaders.style.display = "none";
      if (touch) this.renderer.domElement.style.touchAction = "pan-y";      // a finger scrolls the page; a tap still picks
    }
    this.controls.addEventListener("change", () => { this.dirty = true; });
    this.scene.add(this.root);
    const hemi = new THREE.HemisphereLight(0xffffff, 0xb8bcc6, 1.9); const dir = new THREE.DirectionalLight(0xffffff, 1.5); dir.position.set(-0.6, 1, 0.45);
    this.scene.add(hemi, dir);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();
    const ringMat = () => new THREE.LineBasicMaterial({ transparent: true, depthTest: false });
    this.hoverRing = new THREE.LineLoop(new THREE.BufferGeometry(), ringMat()); this.selRing = new THREE.LineLoop(new THREE.BufferGeometry(), ringMat());
    this.hoverRing.renderOrder = this.selRing.renderOrder = 10; this.hoverRing.visible = this.selRing.visible = false; this.scene.add(this.hoverRing, this.selRing);
    this.setTheme(theme, false);
    this.bindPointer();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    this.io = new IntersectionObserver(e => { this.visible = e[0]?.isIntersecting ?? true; }); this.io.observe(host);
    this.resize();
  }

  // ── public API ──
  setData(d: IData) {
    this.data = d; this.svcOf.clear();
    const nodes = new Map(d.nodes.map(n => [n.id, n]));
    for (const e of d.edges) if (e.kind === "serves") { const s = nodes.get(e.b); if (s) { const l = this.svcOf.get(e.a) || []; l.push(s); this.svcOf.set(e.a, l); } }
    const sig = d.nodes.filter(n => tierOf(n)).map(n => n.id + ":" + n.kind + ":" + (n.kind === "pool" ? Math.round((n.metrics?.disk ?? 0) * 5) : "")).join("|") + "#" + [...this.svcOf].map(([k, v]) => k + v.length).join(",");
    if (sig !== this.sig) { this.sig = sig; this.build(); } else this.paintStatus();
    this.dirty = true;
  }
  setTheme(t: Theme, rebuild = true) {
    this.theme = t; const C = (s: string) => new THREE.Color(s);
    const paper = C(t.paper), ink = C(t.ink), accent = C(t.accent);
    this.P = {
      slab: mix(paper, ink, t.dark ? 0.07 : 0.025), zone: mix(paper, ink, t.dark ? 0.12 : 0.06), body: mix(paper, ink, t.dark ? 0.16 : 0.035), body2: mix(paper, ink, 0.1),
      detail: mix(paper, ink, t.dark ? 0.5 : 0.62), accentTint: mix(mix(paper, ink, t.dark ? 0.16 : 0.03), accent, t.dark ? 0.22 : 0.12), ink, muted: C(t.muted), accent,
      ok: C(t.ok), warn: C(t.warn), crit: C(t.crit), unknown: mix(C(t.muted), paper, 0.2), group: {},
    };
    for (const g of this.data?.groups || []) this.P.group[g.key] = C(g.color);
    (this.hoverRing.material as THREE.LineBasicMaterial).color.copy(ink); (this.hoverRing.material as THREE.LineBasicMaterial).opacity = 0.5;
    (this.selRing.material as THREE.LineBasicMaterial).color.copy(accent);
    if (rebuild && this.data) this.build();
    this.dirty = true;
  }
  setModes(m: LinkMode[]) { this.modes = new Set(m); this.drawLinks(); this.dirty = true; }
  setSpread(v: number) { this.anim = null; this.spread = Math.max(0, Math.min(1, v)); this.layoutY(); }
  select(id: string | null) { this.sel = id; this.ring(this.selRing, id, 1.6); this.drawLinks(); this.paintLabels(); this.dirty = true; }
  focus(id: string) {
    const p = this.byId.get(id); if (!p) return;
    const t = this.tiers.find(x => x.key === p.tier)!; const target = new THREE.Vector3(p.x, t.group.position.y + p.m.h / 2, p.z);
    const off = this.cam.position.clone().sub(this.controls.target); this.controls.target.copy(target); this.cam.position.copy(target).add(off);
    this.cam.zoom = Math.max(this.cam.zoom, 2.2); this.cam.updateProjectionMatrix(); this.controls.update(); this.dirty = true;
  }
  focusTier(k: TierKey) {
    const t = this.tiers.find(x => x.key === k); if (!t) return;
    const off = this.cam.position.clone().sub(this.controls.target); this.controls.target.set(0, t.group.position.y, 0); this.cam.position.copy(this.controls.target).add(off);
    this.cam.zoom = 1.6; this.cam.updateProjectionMatrix(); this.controls.update(); this.dirty = true;
  }
  zoomBy(f: number) { this.cam.zoom = Math.max(0.5, Math.min(8, this.cam.zoom * f)); this.cam.updateProjectionMatrix(); this.dirty = true; }
  view(v: View) {
    const c = this.bounds.getCenter(new THREE.Vector3()), R = 900;
    this.controls.target.copy(c);
    const dir = v === "top" ? new THREE.Vector3(0, 1, 0.0001) : v === "front" ? new THREE.Vector3(0, 0.12, 1) : new THREE.Vector3(1, 0.82, 1.15);
    this.cam.position.copy(c).add(dir.normalize().multiplyScalar(R)); this.cam.zoom = 1; this.cam.updateProjectionMatrix(); this.controls.update(); this.fit(); this.dirty = true;
  }
  /** set when the browser drops the WebGL context (memory pressure on phones, privacy shields) */
  lost = false; onLost?: () => void;
  /** frames actually rendered so far (a watchdog uses it to fall back when nothing ever draws) */
  get frames() { return this.renderer.info.render.frame; }
  get usable() { return !this.lost && !this.renderer.getContext().isContextLost(); }
  start() { const loop = (t: number) => { this.raf = requestAnimationFrame(loop); this.frame(t); }; this.raf = requestAnimationFrame(loop); }
  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); this.controls.dispose(); this.clear();
    this.envRT?.dispose(); this.envRT = null; this.scene.environment = null;
    this.renderer.dispose(); this.renderer.domElement.remove(); this.css.domElement.remove(); this.leaders.remove(); this.col.remove();
  }
  reveal() {
    if (this.reduced) return;
    this.anim = { from: 0, to: this.spread, t0: performance.now(), dur: 1100 }; this.spread = 0; this.layoutY();
  }
  get spreadValue() { return this.spread; }

  // ── build ──
  private clear() {
    for (const o of [...this.root.children]) { this.root.remove(o); o.traverse(x => { const m = x as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(q => q.dispose()); }); }
    for (const l of this.labels.values()) l.element.remove();
    this.labels.clear(); this.tiers = []; this.byId.clear(); this.pickables = []; this.leds = []; this.links = []; this.pulses = null; this.lineMats = []; this.occluders = []; this.want.clear();
    this.col.textContent = ""; this.tierEls.clear();
  }
  private build() {
    const d = this.data; if (!d) return;
    for (const g of d.groups) this.P.group[g.key] = new THREE.Color(g.color);
    this.clear();
    const by: Record<TierKey, INode[]> = { net: [], lan: [], host: [], work: [] };
    for (const n of d.nodes) { const t = tierOf(n); if (t) by[t].push(n); }
    const svcN = (id: string) => (this.svcOf.get(id) || []).length;
    const M = (n: INode) => ({ n, m: model(n, this.P, svcN(n.id)) });
    const one = (n: INode): Block => { const it = M(n); return { w: it.m.w, d: it.m.d, items: [{ ...it, x: 0, z: 0 }] }; };
    const order = (a: INode, b: INode) => a.label.localeCompare(b.label, undefined, { numeric: true });

    // tier contents
    const L: Record<TierKey, Block[][]> = { net: [], lan: [], host: [], work: [] };
    { const isp = by.net.filter(n => /ISP|PPPoE/i.test(n.label)), checks = by.net.filter(n => n.kind === "internet" && !isp.includes(n));
      const cf = ["cloud", "tunnel", "access"].map(k => by.net.find(n => n.kind === k)).filter(Boolean) as INode[];
      const sites = by.net.filter(n => n.kind === "site").sort(order);
      L.net = [[...isp.map(one), ...checks.map(one), ...cf.map(one), ...(sites.length ? [grid(sites.map(M), 8, 8, 8)] : [])]]; }
    { const fw = by.lan.filter(n => /OPNsense|firewall/i.test(n.label)), core = by.lan.filter(n => /Core/i.test(n.label) && !fw.includes(n));
      const net = by.lan.filter(n => n.kind === "net" && !fw.includes(n) && !core.includes(n)).sort(order), dev = by.lan.filter(n => n.kind !== "net").sort((a, b) => a.kind.localeCompare(b.kind) || order(a, b));
      L.lan = [[...fw.map(one), ...core.map(one), ...(net.length ? [grid(net.map(M), 3)] : []), ...(dev.length ? [grid(dev.map(M), 5)] : [])]]; }
    { const hostN = by.host.filter(n => n.kind === "host"), pools = by.host.filter(n => n.kind === "pool").sort(order), nas = by.host.filter(n => n.kind === "storage");
      L.host = [[...(pools.length ? [grid(pools.map(M), 5, 14, 14)] : []), ...hostN.map(one), ...nas.map(one)]]; }
    { const groups = d.groups.filter(g => by.work.some(n => n.group === g.key));
      const zones = groups.map(g => { const list = by.work.filter(n => n.group === g.key).sort((a, b) => +(a.vmid || 0) - +(b.vmid || 0)); const b = grid(list.map(M), Math.ceil(Math.sqrt(list.length * 1.6)), 13, 13, 5); b.d += 6; b.items.forEach(i => { i.z += 3; }); b.zone = { key: g.key, label: g.name }; return b; })
        .sort((a, b) => b.items.length - a.items.length);
      L.work = shelves(zones, 190, 8); }

    const laid = TIERS.map(t => ({ t, ...rows(L[t.key]) }));
    const slabGeo = (w: number, d: number) => box(w, SLAB_T, d, 0, -SLAB_T, 0);
    for (const l of laid) {
      const W = Math.max(l.W + PAD * 2, 96), D = Math.max(l.D + PAD * 2, 56);
      const g = new THREE.Group(); g.name = l.t.key; this.root.add(g);
      const parts: Part[] = [{ g: slabGeo(W, D), c: this.P.slab, edge: true }];
      const placed: Placed[] = [], zones: TierBuilt["zones"] = [];
      for (const { b, x, z } of l.out) {
        if (b.zone) { zones.push({ ...b.zone, x, z, w: b.w, d: b.d }); parts.push({ g: box(b.w, 0.12, b.d, x, 0, z), c: mix(this.P.zone, this.P.group[b.zone.key] || this.P.muted, this.theme.dark ? 0.1 : 0.07), edge: true }); }
        for (const it of b.items) placed.push({ n: it.n, m: it.m, x: x + it.x, z: z + it.z });
      }
      // models → one merged mesh + one merged outline per tier; an invisible pick box per system
      const edgesGeo: THREE.BufferGeometry[] = [], geos: THREE.BufferGeometry[] = [];
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const ledPos: THREE.Vector3[] = [], ledIds: (string | null)[] = [], ledSvc: (string | null)[] = [];
      for (const p of placed) {
        for (const part of p.m.parts) { const gg = part.g.clone().translate(p.x, 0, p.z); geos.push(flat(gg, part.c)); if (part.edge) edgesGeo.push(new THREE.EdgesGeometry(gg, 30)); gg.dispose(); }
        const pick = new THREE.Mesh(new THREE.BoxGeometry(p.m.w + 1, p.m.h + 1, p.m.d + 1).translate(p.x, p.m.h / 2, p.z), pickMat); pick.userData.id = p.n.id; g.add(pick); this.pickables.push(pick);
        ledPos.push(p.m.led.clone().add(new THREE.Vector3(p.x, 0, p.z))); ledIds.push(p.n.id); ledSvc.push(null);
        const sv = this.svcOf.get(p.n.id) || []; (p.m.leds || []).forEach((v, i) => { if (sv[i]) { ledPos.push(v.clone().add(new THREE.Vector3(p.x, 0, p.z))); ledIds.push(null); ledSvc.push(sv[i].id); } });
        this.byId.set(p.n.id, { ...p, tier: l.t.key });
        for (const s of sv) this.byId.set(s.id, { ...p, tier: l.t.key });
      }
      for (const part of parts) { geos.push(flat(part.g, part.c)); if (part.edge) edgesGeo.push(new THREE.EdgesGeometry(part.g, 30)); }
      const mesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshLambertMaterial({ vertexColors: true })); g.add(mesh); geos.forEach(x => x.dispose());
      if (edgesGeo.length) { const eg = mergeGeometries(edgesGeo); edgesGeo.forEach(x => x.dispose()); g.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: this.P.ink, transparent: true, opacity: this.theme.dark ? 0.32 : 0.34 }))); }
      if (ledPos.length) {
        const led = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 1), new THREE.MeshBasicMaterial(), ledPos.length); const m4 = new THREE.Matrix4();
        ledPos.forEach((v, i) => { m4.makeTranslation(v.x, v.y + 0.3, v.z); if (ledSvc[i]) m4.scale(new THREE.Vector3(0.7, 1, 0.7)); led.setMatrixAt(i, m4); led.setColorAt(i, this.P.unknown); });
        g.add(led); this.leds.push({ mesh: led, ids: ledIds, svc: ledSvc });
      }
      // tier label: an HTML column at the right of the stage, joined by a leader (see placeColumn); the slab also occludes labels behind it
      const el = document.createElement("div"); el.className = "i3-tier"; const idx = TIERS.indexOf(l.t) + 1;
      el.innerHTML = `<small></small><b></b><span></span>`;
      (el.children[0] as HTMLElement).textContent = `L${idx}`; (el.children[1] as HTMLElement).textContent = l.t.name; this.col.appendChild(el); this.tierEls.set(l.t.key, el);
      const occ = new THREE.Mesh(new THREE.BoxGeometry(W, SLAB_T, D).translate(0, -SLAB_T / 2, 0), new THREE.MeshBasicMaterial({ visible: false })); occ.userData.tier = l.t.key; g.add(occ); this.occluders.push(occ);
      for (const z of zones) {
        const ze = document.createElement("div"); ze.className = "i3-zone"; ze.style.setProperty("--gc", this.data?.groups.find(x => x.key === z.key)?.color || "");
        ze.textContent = `${z.label} · ${placed.filter(p => p.n.group === z.key).length}`;
        const zo = new CSS2DObject(ze); zo.position.set(z.x - z.w / 2 + 2, 0.4, z.z - z.d / 2 + 2.6); zo.center.set(0, 0.5); g.add(zo); this.labels.set("zone:" + z.key, zo);
      }
      for (const p of placed) {
        const ne = document.createElement("div"); ne.className = "i3-lbl"; ne.textContent = p.n.label;
        const no = new CSS2DObject(ne); no.userData.id = p.n.id; no.position.set(p.x, p.m.h + 2.2, p.z); no.center.set(0.5, 1); no.visible = false; g.add(no); this.labels.set(p.n.id, no);
      }
      this.tiers.push({ key: l.t.key, group: g, W, D, placed, zones });
      for (const o of g.children) if (o instanceof CSS2DObject && !this.want.has(o)) this.want.set(o, true);
    }
    this.layoutY(); this.paintStatus(); this.ring(this.selRing, this.sel, 1.6);
    if (this.cam.position.lengthSq() < 1) this.view("iso"); else this.fit();
  }

  private gapNow() { return 22 + this.spread * 54; }
  private layoutY() {
    const gap = this.gapNow();
    this.tiers.forEach(t => { const i = TIERS.findIndex(x => x.key === t.key); t.group.position.y = (TIERS.length - 1 - i) * gap; });
    this.root.updateMatrixWorld(true);
    this.bounds.setFromObject(this.root, true);
    this.drawLinks(); this.ring(this.selRing, this.sel, 1.6); this.ring(this.hoverRing, this.hov, 1); this.dirty = true;
  }

  // ── status lights and labels ──
  private paintStatus() {
    const st = new Map((this.data?.nodes || []).map(n => [n.id, n]));
    const col = (n?: INode) => !n ? this.P.unknown : n.status === "down" ? this.P.crit : n.status === "off" ? this.P.unknown : n.status === "up" ? (n.kind === "site" && /^NOT behind Access/.test(n.desc || "") ? this.P.warn : this.P.ok) : this.P.unknown;
    for (const L of this.leds) { L.ids.forEach((id, i) => L.mesh.setColorAt(i, col(st.get((id || L.svc[i])!)))); if (L.mesh.instanceColor) L.mesh.instanceColor.needsUpdate = true; }
    for (const t of this.tiers) {
      const el = this.tierEls.get(t.key); if (!el) continue;
      const down = t.placed.filter(p => st.get(p.n.id)?.status === "down").length;
      const off = t.placed.filter(p => st.get(p.n.id)?.status === "off").length;
      const cnt = t.placed.length;
      el.classList.toggle("bad", !!down);
      (el.children[2] as HTMLElement).textContent = `${cnt} system${cnt === 1 ? "" : "s"}${down ? ` · ${down} not responding` : ""}${off ? ` · ${off} off` : ""}`;
    }
    this.paintLabels(); this.dirty = true;
  }
  private paintLabels() {
    const st = new Map((this.data?.nodes || []).map(n => [n.id, n]));
    const KEY = /^(Cloudflare|Zero Trust Access|Tunnel|ISP next hop|OPNsense firewall|Core web switch|NAS)/;
    for (const t of this.tiers) for (const p of t.placed) {
      const lo = this.labels.get(p.n.id); if (!lo) continue; const n = st.get(p.n.id) || p.n;
      const down = n.status === "down", off = n.status === "off", key = p.n.kind === "host" || KEY.test(p.n.label);
      this.want.set(lo, down || key || p.n.id === this.sel || p.n.id === this.hov);
      lo.element.classList.toggle("bad", down);
      lo.element.classList.toggle("off", off);
      lo.element.classList.toggle("on", p.n.id === this.sel);
    }
  }
  private ring(r: THREE.LineLoop, id: string | null, pad: number) {
    const p = id ? this.byId.get(id) : null; if (!p) { r.visible = false; this.dirty = true; return; }
    const t = this.tiers.find(x => x.key === p.tier)!; const y = t.group.position.y + 0.25, w = p.m.w / 2 + pad, d = p.m.d / 2 + pad;
    r.geometry.dispose(); r.geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x - w, y, p.z - d), new THREE.Vector3(p.x + w, y, p.z - d), new THREE.Vector3(p.x + w, y, p.z + d), new THREE.Vector3(p.x - w, y, p.z + d)]);
    r.visible = true; this.dirty = true;
  }

  // ── links: orthogonal risers / spines / branches ──
  private anchor(id: string, top: boolean) {
    const p = this.byId.get(id); if (!p) return null; const t = this.tiers.find(x => x.key === p.tier)!;
    return { p, t, v: new THREE.Vector3(p.x, t.group.position.y + (top ? p.m.h : 0), p.z) };
  }
  private route(a: string, b: string, lane: number): THREE.Vector3[] | null {
    const A = this.anchor(a, true), B0 = this.anchor(b, false); if (!A || !B0 || A.p === B0.p) return null;
    const ia = TIERS.findIndex(x => x.key === A.t.key), ib = TIERS.findIndex(x => x.key === B0.t.key), gap = this.gapNow();
    const pts: THREE.Vector3[] = [];
    if (ia === ib) {                                                                     // same tier: a low bus over the slab
      const y = A.t.group.position.y + Math.max(A.p.m.h, B0.p.m.h) + 3 + lane * 0.8;
      const s = new THREE.Vector3(A.v.x, A.p.m.h + A.t.group.position.y, A.v.z), e = new THREE.Vector3(B0.v.x, B0.t.group.position.y + B0.p.m.h, B0.v.z);
      pts.push(s, new THREE.Vector3(s.x, y, s.z), new THREE.Vector3(e.x, y, s.z), new THREE.Vector3(e.x, y, e.z), e);
      return pts;
    }
    const down = ia < ib;                                                                // tiers are listed top → bottom
    const lowerTop = down ? B0.t.group.position.y : A.t.group.position.y;               // slab top of the lower tier
    const busY = lowerTop + Math.min(gap - SLAB_T - 4, 14 + lane * 1.1);
    const s = new THREE.Vector3(A.v.x, down ? A.t.group.position.y : A.v.y, A.v.z), e = new THREE.Vector3(B0.v.x, down ? B0.t.group.position.y + B0.p.m.h : B0.t.group.position.y - SLAB_T, B0.v.z);
    pts.push(s, new THREE.Vector3(s.x, busY, s.z), new THREE.Vector3(e.x, busY, s.z), new THREE.Vector3(e.x, busY, e.z), e);
    return pts;
  }
  private drawLinks() {
    for (const o of this.links) { this.scene.remove(o); o.traverse(x => { const m = x as THREE.Mesh; m.geometry?.dispose?.(); (m.material as THREE.Material | undefined)?.dispose?.(); }); }
    this.links = []; this.lineMats = []; this.path = []; this.pulses = null;
    const d = this.data; if (!d || !this.tiers.length) return;
    const byLab = new Map(d.nodes.map(n => [n.label, n.id]));
    const fw = byLab.get("OPNsense firewall"), core = byLab.get("Core web switch"), isp = d.nodes.find(n => /ISP next hop/.test(n.label))?.id;
    const traffic: [string, string][] = [];
    if (isp && fw) traffic.push([isp, fw]);
    if (d.nodes.some(n => n.id === "cf:tunnel") && fw) traffic.push(["cf:edge", "cf:tunnel"], ["cf:tunnel", fw]);
    if (fw && core) traffic.push([fw, core]);
    if (core || fw) traffic.push([(core || fw)!, "host"]);
    const sets: { pairs: [string, string][]; color: THREE.Color; width: number; opacity: number; dash?: boolean }[] = [];
    const want = (k: string) => (k === "lan" && this.modes.has("lan")) || ((k === "auth" || k === "auth-pending") && this.modes.has("auth")) || (k === "cf-site" && this.modes.has("sites"));
    const other = d.edges.filter(e => want(e.kind) && !(e.kind === "cf-site" && e.a === "cf:tunnel")).map(e => [e.a, e.b] as [string, string]);
    if (other.length) sets.push({ pairs: other, color: this.P.muted, width: 1.1, opacity: this.theme.dark ? 0.75 : 0.7 });
    if (this.sel) {
      const svcHost = this.byId.get(this.sel); const ids = new Set([this.sel]);
      if (svcHost) for (const [k, v] of this.byId) if (v === svcHost) ids.add(k);
      const mine = d.edges.filter(e => (ids.has(e.a) || ids.has(e.b)) && e.kind !== "serves" && e.kind !== "runs" && e.kind !== "storage").map(e => [e.a, e.b] as [string, string]);
      if (mine.length) sets.push({ pairs: mine, color: this.P.ink, width: 1.2, opacity: this.theme.dark ? 0.6 : 0.5 });
    }
    if (this.modes.has("traffic") && traffic.length) sets.push({ pairs: traffic, color: this.P.accent, width: 2.6, opacity: 1 });
    const lanes = new Map<string, number>();
    for (const s of sets) {
      const seg: number[] = [];
      for (const [a, b] of s.pairs) {
        const k = a + ">" + (this.byId.get(b)?.tier || ""), lane = lanes.get(k) ?? lanes.size % 6; lanes.set(k, lane);
        const pts = this.route(a, b, lane); if (!pts) continue;
        for (let i = 0; i < pts.length - 1; i++) { if (pts[i].distanceToSquared(pts[i + 1]) < 1e-4) continue; seg.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z); }
        // a small square "via" where a riser passes through a slab
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i], p1 = pts[i + 1]; if (Math.abs(p0.x - p1.x) > 1e-3 || Math.abs(p0.z - p1.z) > 1e-3) continue;
          for (const t of this.tiers) { const y = t.group.position.y; const lo = Math.min(p0.y, p1.y), hi = Math.max(p0.y, p1.y); if (y > lo + 0.5 && y < hi - 0.5 || (y - SLAB_T > lo + 0.5 && y - SLAB_T < hi - 0.5)) { const v = 1.3, yy = y + 0.2;
            const sq = [[-v, -v], [v, -v], [v, v], [-v, v]]; for (let q = 0; q < 4; q++) { const [x0, z0] = sq[q], [x1, z1] = sq[(q + 1) % 4]; seg.push(p0.x + x0, yy, p0.z + z0, p0.x + x1, yy, p0.z + z1); } } }
        }
        if (s.color === this.P.accent) this.path.push(pts);
      }
      if (!seg.length) continue;
      const g = new LineSegmentsGeometry(); g.setPositions(seg);
      const m = new LineMaterial({ color: s.color.getHex(), linewidth: s.width, transparent: s.opacity < 1, opacity: s.opacity, worldUnits: false });
      m.resolution.set(this.host.clientWidth || 1, this.host.clientHeight || 1); this.lineMats.push(m);
      const line = new LineSegments2(g, m); line.renderOrder = 2; this.scene.add(line); this.links.push(line);
    }
    if (this.path.length && !this.reduced) {                                              // packets flowing down the traffic path
      const n = this.path.length * 3; const pm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.9, 10, 8), new THREE.MeshBasicMaterial({ color: this.P.accent }), n);
      pm.renderOrder = 3; this.scene.add(pm); this.links.push(pm); this.pulses = pm;
    }
    this.dirty = true;
  }

  // ── camera, input, frame ──
  private colW() { return this.mini ? 0 : (this.host.clientWidth || 800) < 640 ? 112 : 172; }
  private placed = "";
  private fit() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    if (!this.tiers.length) return;
    const sp = this.anim ? this.anim.to : this.spread, gap = 22 + sp * 54, b = new THREE.Box3();       // frame the settled layout, not a frame of the lift
    for (const t of this.tiers) { const y = (TIERS.length - 1 - TIERS.findIndex(x => x.key === t.key)) * gap; b.expandByPoint(new THREE.Vector3(-t.W / 2, y - SLAB_T, -t.D / 2)); b.expandByPoint(new THREE.Vector3(t.W / 2, y + 15, t.D / 2)); }
    this.cam.updateMatrixWorld(); const inv = this.cam.matrixWorldInverse, v = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const X of [b.min.x, b.max.x]) for (const Y of [b.min.y, b.max.y]) for (const Z of [b.min.z, b.max.z]) { v.set(X, Y, Z).applyMatrix4(inv); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    const padPx = w < 640 ? 10 : 24, avail = Math.max(120, w - this.colW() - padPx * 2), availH = Math.max(120, h - padPx * 2 - 40);
    const s = Math.max((x1 - x0) / avail, (y1 - y0) / availH);                     // world units per pixel
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, shiftPx = -this.colW() / 2 + 0;   // content centred in the space left of the column
    this.cam.left = cx - (w / 2 + shiftPx) * s; this.cam.right = cx + (w / 2 - shiftPx) * s; this.cam.top = cy + (h / 2 - 8) * s; this.cam.bottom = cy - (h / 2 + 8) * s;
    this.cam.zoom = 1; this.cam.updateProjectionMatrix(); this.dirty = true;
  }
  /** Tier labels in a right-hand column at the height of each slab, orthogonal leaders, never closer than one label apart. */
  private placeColumn() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.placed = w + "x" + h; this.col.style.width = this.colW() + "px";
    const colX = w - this.colW() + 6, minGap = w < 640 ? 34 : 46, v = new THREE.Vector3(), rows: { k: TierKey; ax: number; ay: number; y: number }[] = [];
    for (const t of this.tiers) {
      let ax = -Infinity, ay = 0; const y = t.group.position.y - SLAB_T / 2;
      for (const X of [-t.W / 2, t.W / 2]) for (const Z of [-t.D / 2, t.D / 2]) { v.set(X, y, Z).project(this.cam); const sx = (v.x + 1) / 2 * w, sy = (1 - v.y) / 2 * h; if (sx > ax) { ax = sx; ay = sy; } }
      rows.push({ k: t.key, ax, ay, y: ay });
    }
    rows.sort((a, b) => a.ay - b.ay);
    const hh = (k: TierKey) => Math.max(minGap - 8, this.tierEls.get(k)?.offsetHeight || 0);
    const need = (a: TierKey, b: TierKey) => hh(a) / 2 + hh(b) / 2 + 8;
    for (let i = 1; i < rows.length; i++) rows[i].y = Math.max(rows[i].y, rows[i - 1].y + need(rows[i - 1].k, rows[i].k));
    const over = rows.length ? rows[rows.length - 1].y + hh(rows[rows.length - 1].k) / 2 - (h - 8) : 0; if (over > 0) for (const r of rows) r.y -= over;
    for (let i = rows.length - 2; i >= 0; i--) rows[i].y = Math.min(rows[i].y, rows[i + 1].y - need(rows[i].k, rows[i + 1].k));
    let d = "";
    for (const r of rows) {
      const el = this.tierEls.get(r.k); if (!el) continue;
      el.style.transform = `translateY(${Math.round(r.y)}px) translateY(-50%)`;
      if (r.ax < colX - 14) d += Math.abs(r.y - r.ay) < 1 ? `M${r.ax + 4},${r.ay}H${colX - 4}` : `M${r.ax + 4},${r.ay}H${colX - 16}V${r.y}H${colX - 4}`;
      d += "";
    }
    this.leaders.setAttribute("viewBox", `0 0 ${w} ${h}`);
    this.leaders.innerHTML = d ? `<path d="${d}" />` : "";
    for (const r of rows) if (r.ax < colX - 14) { const c = document.createElementNS("http://www.w3.org/2000/svg", "circle"); c.setAttribute("cx", String(r.ax + 2)); c.setAttribute("cy", String(r.ay)); c.setAttribute("r", "2"); this.leaders.appendChild(c); }
  }
  /** Labels behind a slab (seen from the camera) are hidden; a label only shows when its logic wants it and nothing covers it. */
  private occlude() {
    const dir = new THREE.Vector3(); this.cam.getWorldDirection(dir).negate(); const ray = new THREE.Raycaster(); const p = new THREE.Vector3();
    const w = this.host.clientWidth, h = this.host.clientHeight, colX = w - this.colW();
    const st = new Map((this.data?.nodes || []).map(n => [n.id, n]));
    // Priority: down first (0), then selected (1), then hovered (2), then host (3), then key nodes (4), then zone labels (5)
    const prio = (o: CSS2DObject) => {
      const id = o.userData.id as string | undefined;
      if (!id) return 5;
      const n = st.get(id);
      if (n?.status === "down") return 0;
      if (id === this.sel) return 1;
      if (id === this.hov) return 2;
      if (n?.kind === "host") return 3;
      return 4;
    };
    const list = [...this.want].filter(([o, want]) => { if (!want) o.visible = false; return want; }).map(([o]) => o).sort((a, b) => prio(a) - prio(b));
    const uiTaken: [number, number, number, number][] = w < 640                                       // stage controls, spread slider, status pill
      ? [[w - 4 * 46 - 16, h - 60, w, h], [0, h - 60, 190, h], [w - 230, 0, w, 52]]
      : [[0, h - 64 - 4 * 46, 60, h], [0, h - 60, 300, h], [w - 230, 0, w, 52]];
    const placed: [number, number, number, number][] = [];
    for (const o of list) {
      o.getWorldPosition(p); ray.set(p.clone().addScaledVector(dir, 0.6), dir);
      if (ray.intersectObjects(this.occluders, false).length) { o.visible = false; continue; }
      const v = p.project(this.cam), sx = (v.x + 1) / 2 * w, sy = (1 - v.y) / 2 * h;
      const el = o.element as HTMLElement & { _wh?: [number, number] };
      if (!el._wh || !el._wh[0]) { const prev = el.style.display; el.style.display = ""; el._wh = [el.offsetWidth, el.offsetHeight]; el.style.display = prev; }
      const [ew, eh] = el._wh, x0 = sx - ew * o.center.x, y0 = sy - eh * o.center.y, r: [number, number, number, number] = [x0 - 3, y0 - 3, x0 + ew + 3, y0 + eh + 3];
      const overlapsLabel = placed.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
      const overlapsUi = r[2] > colX - 4 || uiTaken.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
      const pr = prio(o);
      // Never allow two node/zone labels to overlap each other; hide lower-priority labels.
      o.visible = !overlapsLabel && (!overlapsUi || pr <= 1);
      if (o.visible) placed.push(r);
    }
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.css.setSize(w, h); for (const m of this.lineMats) m.resolution.set(w, h); this.fit();
  }
  private ray = new THREE.Raycaster(); private ptr = new THREE.Vector2();
  private hit(e: PointerEvent): string | null {
    const r = this.renderer.domElement.getBoundingClientRect(); this.ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.cam); const h = this.ray.intersectObjects(this.pickables, false)[0]; return (h?.object.userData.id as string) || null;
  }
  private bindPointer() {
    const el = this.renderer.domElement; let down: { x: number; y: number } | null = null; let q: PointerEvent | null = null;
    el.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener("pointerup", e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) this.onPick(this.hit(e)); down = null; });
    el.addEventListener("pointermove", e => { if (e.pointerType !== "mouse" || down) return; q = e; });
    el.addEventListener("pointerleave", () => { q = null; if (this.hov) { this.hov = null; this.ring(this.hoverRing, null, 1); this.paintLabels(); this.onHover(null); } });
    this.hoverPoll = () => { if (!q) return; const id = this.hit(q); q = null; if (id !== this.hov) { this.hov = id; this.ring(this.hoverRing, id, 1); this.paintLabels(); el.style.cursor = id ? "pointer" : ""; this.onHover(id); } };
  }
  private hoverPoll: () => void = () => undefined;
  private frame(now: number) {
    if (!this.visible || document.hidden) return;
    this.hoverPoll();
    if (this.placed !== (this.host.clientWidth + "x" + this.host.clientHeight)) { this.resize(); this.dirty = true; }
    if (this.anim) {
      const k = Math.min(1, (now - this.anim.t0) / this.anim.dur), e = 1 - Math.pow(1 - k, 3);
      this.spread = this.anim.from + (this.anim.to - this.anim.from) * e; if (k >= 1) this.anim = null; this.layoutY();
    }
    if (this.controls.enableDamping || this.controls.autoRotate) this.controls.update();
    if (this.pulses && this.path.length) {
      const m4 = new THREE.Matrix4(), per = 3;
      this.path.forEach((pts, pi) => {
        const lens = pts.slice(1).map((p, i) => p.distanceTo(pts[i])), L = lens.reduce((a, b) => a + b, 0) || 1;
        for (let j = 0; j < per; j++) {
          let t = (((now / 2600) + j / per + pi * 0.17) % 1) * L, i = 0; while (i < lens.length - 1 && t > lens[i]) { t -= lens[i]; i++; }
          const p = pts[i].clone().lerp(pts[i + 1], lens[i] ? t / lens[i] : 0); m4.makeTranslation(p.x, p.y, p.z); this.pulses!.setMatrixAt(pi * per + j, m4);
        }
      });
      this.pulses.instanceMatrix.needsUpdate = true; this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false; this.renderer.render(this.scene, this.cam);
    if (!this.mini) { this.occlude(); this.css.render(this.scene, this.cam); this.placeColumn(); }
    else this.placed = this.host.clientWidth + "x" + this.host.clientHeight;      // (placeColumn records the size in full mode)
  }
}

/** Read the dashboard's live theme tokens (they change with the theme picker). */
export function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement), cx = document.createElement("canvas").getContext("2d");
  const norm = (v: string, fb: string) => { if (!cx) return fb; cx.fillStyle = fb; cx.fillStyle = v.trim() || fb; const s = String(cx.fillStyle); const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return s; const [r, g, b] = m[1].split(",").map(x => parseFloat(x)); return "#" + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, "0")).join(""); };
  const get = (k: string, fb: string) => norm(cs.getPropertyValue(k), fb);
  const dark = document.documentElement.dataset.appearance === "dark";
  return { paper: get("--st-card", dark ? "#161b26" : "#ffffff"), ink: get("--st-text", dark ? "#f1f5f9" : "#0f172a"), muted: get("--st-muted", "#64748b"), accent: get("--st-accent", "#2563eb"),
    ok: get("--st-ok", "#059669"), warn: get("--st-warn", "#d97706"), crit: get("--st-crit", "#dc2626"), dark };
}
