// Estate 3D renderer (three.js / WebGL) — built to stay smooth on ordinary office PCs.
//   * every node is ONE instanced sphere + ONE halo points layer (3 draw calls for the whole estate, not hundreds)
//   * all particles are drawn by the GPU from shaders; their count scales with the quality tier (setDrawRange)
//   * auto-quality: measures real frame time and steps Low / Medium / High down (never flaps); software-GL starts on Low
//   * Low = no bloom, 1x pixels, 30 fps cap; Medium = bloom at 1.25x; High = bloom + 4x MSAA at up to 1.75x
//   * pauses when the tab is hidden or the view is scrolled away
//   cortex — glass brain, one lobe per group, pulses on links · vortex — particle torus · core — energy core, orbit per group, CPU bars
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type PNode = { id: string; label: string; group: string; kind: string; status: string; cpu: number | null };
type PEdge = { a: string; b: string; kind: string };
export type SceneData = { nodes: PNode[]; edges: PEdge[]; colors: Record<string, string>; names: Record<string, string> };
export type SceneKind = "cortex" | "vortex" | "core";
export type Quality = "auto" | 0 | 1 | 2;
export type Stats = { fps: number; tier: 0 | 1 | 2; auto: boolean; gl: string };
const TAU = Math.PI * 2, V3 = THREE.Vector3, RED = "#ff453a";
const TIERS = [{ name: "Low", dpr: 1, bloom: false, detail: 0.22, samples: 0 }, { name: "Medium", dpr: 1.25, bloom: true, detail: 0.5, samples: 0 }, { name: "High", dpr: 1.75, bloom: true, detail: 1, samples: 4 }] as const;
export const TIER_NAMES = TIERS.map(t => t.name);
const scaleU = { value: 800 };                       // world-size -> pixel-size factor shared by every point shader

// ------------------------------------------------------------------------------------------------ helpers
function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; }
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const groupsOf = (d: SceneData) => { const m = new Map<string, PNode[]>(); for (const n of d.nodes) { if (!m.has(n.group)) m.set(n.group, []); m.get(n.group)!.push(n); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length); };
const gcol = (d: SceneData, g: string) => new THREE.Color(d.colors[g] || "#64d2ff");
function label(text: string, color: string, cls = "e3-lbl") { const el = document.createElement("div"); el.className = cls; el.textContent = text; el.style.color = color; el.style.borderColor = color; return new CSS2DObject(el); }
function dispose(o: THREE.Object3D) {
  o.traverse(c => { const m = c as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(x => x.dispose()); if (c instanceof CSS2DObject) c.element.remove(); });
}
const POINT_VERT = `uniform float uScale; attribute float aS; attribute vec3 aC; attribute float aA; varying vec3 vC; varying float vA;
  void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=aS*uScale/-mv.z; vC=aC; vA=aA; }`;
const HALO_FRAG = `varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; if(d>1.) discard; float g=exp(-d*d*3.2); gl_FragColor=vec4(vC,g*vA); }`;
const RING_VERT = `uniform float uScale,uT; attribute float aS; attribute vec3 aC; attribute float aPh; varying vec3 vC; varying float vK;
  void main(){ float k=fract(uT*.9+aPh); vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=aS*(2.2+k*6.)*uScale/-mv.z; vC=aC; vK=1.-k; }`;
const RING_FRAG = `varying vec3 vC; varying float vK; void main(){ float d=length(gl_PointCoord-.5)*2.; float r=smoothstep(.78,.88,d)*(1.-smoothstep(.93,1.,d)); if(r<.01) discard; gl_FragColor=vec4(vC,r*vK*.9); }`;
const addBlend = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
/** cheap fake lighting for instanced meshes: key light + rim, tinted by the per-instance colour (values above 1 glow through bloom) */
function litMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: "varying vec3 vN;\nvarying vec3 vC;\nvoid main(){\n  vC = vec3(1.);\n#ifdef USE_INSTANCING_COLOR\n  vC = instanceColor;\n#endif\n  mat4 mv = modelViewMatrix * instanceMatrix;\n  vN = normalize(mat3(mv) * normal);\n  gl_Position = projectionMatrix * mv * vec4(position, 1.);\n}",
    fragmentShader: `varying vec3 vN; varying vec3 vC; void main(){ vec3 n=normalize(vN); float l=.42+.58*max(dot(n,normalize(vec3(-.4,.7,.6))),0.); float rim=pow(1.-max(n.z,0.),2.5); gl_FragColor=vec4(vC*(l+rim*.55),1.); }`,
  });
}

// ------------------------------------------------------------------------------------------------ node layer: all nodes in 3 draw calls
interface NV { n: PNode; obj: THREE.Object3D; i: number; r: number; s: number; e: number; a: number; col: THREE.Color; hidden: boolean; wp: THREE.Vector3 }
interface Tgt { id: string; obj: THREE.Object3D; wp: THREE.Vector3; r: number }
class NodeLayer {
  vis = new Map<string, NV>(); list: NV[] = []; targets: Tgt[] = []; inst: THREE.InstancedMesh; halo: THREE.Points; rings: THREE.Points | null = null; ringIdx: number[] = [];
  private hp: Float32Array; private hs: Float32Array; private hc: Float32Array; private ha: Float32Array; private rp: Float32Array | null = null; private m = new THREE.Matrix4(); private c = new THREE.Color(); private q = new THREE.Quaternion(); private sc = new V3(); private ringU = { uScale: scaleU, uT: { value: 0 } };
  constructor(d: SceneData) {
    d.nodes.forEach((n, i) => {
      const down = n.status === "down", col = new THREE.Color(down ? RED : n.status === "unknown" ? "#8e8e93" : d.colors[n.group] || "#64d2ff"), r = n.kind === "host" ? 0.055 : n.kind === "svc" ? 0.02 : 0.032;
      const v: NV = { n, obj: new THREE.Object3D(), i, r, s: 1, e: 1.3, a: 0.4, col, hidden: false, wp: new V3() }; this.vis.set(n.id, v); this.list.push(v); if (down) this.ringIdx.push(i);
    });
    const N = Math.max(1, this.list.length); this.inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), litMaterial(), N); this.inst.frustumCulled = false; this.inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.hp = new Float32Array(N * 3); this.hs = new Float32Array(N); this.hc = new Float32Array(N * 3); this.ha = new Float32Array(N);
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(this.hp, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute("aS", new THREE.BufferAttribute(this.hs, 1).setUsage(THREE.DynamicDrawUsage)); g.setAttribute("aC", new THREE.BufferAttribute(this.hc, 3)); g.setAttribute("aA", new THREE.BufferAttribute(this.ha, 1).setUsage(THREE.DynamicDrawUsage));
    this.list.forEach(v => this.hc.set([v.col.r, v.col.g, v.col.b], v.i * 3));
    this.halo = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { uScale: scaleU }, vertexShader: POINT_VERT, fragmentShader: HALO_FRAG, ...addBlend })); this.halo.frustumCulled = false;
    if (this.ringIdx.length) {
      const k = this.ringIdx.length, rg = new THREE.BufferGeometry(); this.rp = new Float32Array(k * 3); rg.setAttribute("position", new THREE.BufferAttribute(this.rp, 3).setUsage(THREE.DynamicDrawUsage));
      rg.setAttribute("aS", new THREE.BufferAttribute(new Float32Array(this.ringIdx.map(i => this.list[i].r * 2)), 1)); rg.setAttribute("aC", new THREE.BufferAttribute(new Float32Array(k * 3).map((_, j) => (j % 3 === 0 ? 1 : j % 3 === 1 ? 0.27 : 0.23)), 3)); rg.setAttribute("aPh", new THREE.BufferAttribute(new Float32Array(this.ringIdx.map((_, j) => j / k)), 1));
      this.rings = new THREE.Points(rg, new THREE.ShaderMaterial({ uniforms: this.ringU, vertexShader: RING_VERT, fragmentShader: RING_FRAG, ...addBlend })); this.rings.frustumCulled = false;
    }
  }
  attach(parent: THREE.Object3D) { parent.add(this.inst, this.halo); if (this.rings) parent.add(this.rings); }
  update(t: number, st: GLStage) {
    const f = st.focus; this.ringU.uT.value = t;
    for (const v of this.list) {
      const on = st.sel === v.n.id || st.hover === v.n.id, dim = !!f && !f.has(v.n.id), pulse = v.n.status === "down" ? 0.65 + 0.35 * Math.sin(t * 6) : 1;
      v.s += ((on ? 1.7 : 1) - v.s) * 0.18; v.e += ((dim ? 0.2 : 1.3 * pulse) - v.e) * 0.2; v.a += ((dim ? 0.05 : 0.4 * pulse) - v.a) * 0.2;
      v.obj.updateWorldMatrix(true, false); v.wp.setFromMatrixPosition(v.obj.matrixWorld);
      const r = v.hidden ? 0 : v.r * v.s; this.sc.setScalar(r); this.m.compose(v.wp, this.q, this.sc); this.inst.setMatrixAt(v.i, this.m); this.c.copy(v.col).multiplyScalar(v.e); this.inst.setColorAt(v.i, this.c);
      this.hp[v.i * 3] = v.wp.x; this.hp[v.i * 3 + 1] = v.wp.y; this.hp[v.i * 3 + 2] = v.wp.z; this.hs[v.i] = v.hidden ? 0 : v.r * 7 * v.s; this.ha[v.i] = v.a;
    }
    this.inst.instanceMatrix.needsUpdate = true; if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true; const g = this.halo.geometry; g.attributes.position.needsUpdate = true; g.attributes.aS.needsUpdate = true; g.attributes.aA.needsUpdate = true;
    if (this.rings && this.rp) { this.ringIdx.forEach((i, j) => { const w = this.list[i].wp; this.rp![j * 3] = w.x; this.rp![j * 3 + 1] = w.y; this.rp![j * 3 + 2] = w.z; }); this.rings.geometry.attributes.position.needsUpdate = true; }
  }
  /** nearest node/bar under the pointer ray (CPU, no scene traversal) */
  rayPick(ray: THREE.Ray, cam: THREE.Vector3): { id: string; obj: THREE.Object3D } | null {
    let best: { id: string; obj: THREE.Object3D } | null = null, bd = 1e9;
    const test = (id: string, obj: THREE.Object3D, wp: THREE.Vector3, r: number) => { const thr = Math.max(r * 2.8, 0.035); if (ray.distanceSqToPoint(wp) < thr * thr) { const d = wp.distanceToSquared(cam); if (d < bd) { bd = d; best = { id, obj }; } } };
    for (const v of this.list) if (!v.hidden) test(v.n.id, v.obj, v.wp, v.r * v.s);
    for (const t of this.targets) { t.obj.updateWorldMatrix(true, false); t.wp.setFromMatrixPosition(t.obj.matrixWorld); test(t.id, t.obj, t.wp, t.r); }
    return best;
  }
  dispose() { this.inst.geometry.dispose(); (this.inst.material as THREE.Material).dispose(); this.inst.dispose(); }
}

interface Sc { group: THREE.Group; layer: NodeLayer; cam: [number, number, number]; update(t: number, dt: number, st: GLStage): void; setExplode(e: number): void; setDetail(f: number): void; free(): void }

// ------------------------------------------------------------------------------------------------ scene 1: cortex
const brainPoint = (n: THREE.Vector3, rad = 1) => {
  const fold = 1 + 0.05 * Math.sin(7 * n.x + 3) * Math.sin(6 * n.y) * Math.sin(5 * n.z + 1) + 0.03 * Math.sin(13 * n.x + n.z * 9) * Math.sin(11 * n.y + 2) + (Math.abs(n.x) < 0.09 && n.y > 0 ? -0.07 * (1 - Math.abs(n.x) / 0.09) : 0);
  return new V3(n.x * 1.25, n.y * 0.85, n.z * 0.95).multiplyScalar(fold * rad);
};
function cortex(d: SceneData): Sc {
  const group = new THREE.Group(), layer = new NodeLayer(d), gs = groupsOf(d), n = Math.max(1, gs.length), anchors = new Map<string, THREE.Vector3>();
  gs.forEach(([g], i) => { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(Math.max(0, 1 - y * y)), th = i * 2.399963; anchors.set(g, new V3(r * Math.cos(th), y, r * Math.sin(th)).normalize()); });
  const R = rng(7), keys = gs.map(([g]) => g), P = 10000, pos = new Float32Array(P * 3), off = new Float32Array(P * 3), col = new Float32Array(P * 3), tint = new Float32Array(P), ph = new Float32Array(P);
  for (let i = 0; i < P; i++) {
    const v = new V3(R() * 2 - 1 + (R() - 0.5), R() * 2 - 1 + (R() - 0.5), R() * 2 - 1 + (R() - 0.5)).normalize(); let bi = 0, bd = -2; keys.forEach((k, j) => { const dd = anchors.get(k)!.dot(v); if (dd > bd) { bd = dd; bi = j; } });
    const p = brainPoint(v, 1 + (R() - 0.5) * 0.03), c = gcol(d, keys[bi] || ""), a = anchors.get(keys[bi]) || new V3(0, 0, 0);
    pos.set([p.x, p.y, p.z], i * 3); off.set([a.x, a.y * 0.8, a.z], i * 3); col.set([c.r, c.g, c.b], i * 3); tint[i] = Math.pow(Math.max(0, bd), 5); ph[i] = R() * TAU;
  }
  const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(pos, 3)); pg.setAttribute("aOff", new THREE.BufferAttribute(off, 3)); pg.setAttribute("aCol", new THREE.BufferAttribute(col, 3)); pg.setAttribute("aTint", new THREE.BufferAttribute(tint, 1)); pg.setAttribute("aPh", new THREE.BufferAttribute(ph, 1));
  const pm = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uEx: { value: 0 }, uScale: scaleU, uDim: { value: 1 } }, ...addBlend,
    vertexShader: `uniform float uScale,uT,uEx; attribute vec3 aOff; attribute vec3 aCol; attribute float aTint; attribute float aPh; varying vec3 vC; varying float vA;
      void main(){ vec3 p=position+aOff*uEx*.55; vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float tw=.65+.35*sin(uT*1.4+aPh); gl_PointSize=.012*(1.+aTint*1.1)*uScale/-mv.z; vC=mix(vec3(.45,.75,.85),aCol,aTint); vA=(.15+aTint*.35)*tw; }`,
    fragmentShader: `uniform float uDim; varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; if(d>1.) discard; gl_FragColor=vec4(vC,(1.-d*d)*vA*uDim); }`,
  });
  const brain = new THREE.Points(pg, pm); brain.frustumCulled = false; group.add(brain);
  const sg = new THREE.IcosahedronGeometry(1, 20), sp = sg.attributes.position as THREE.BufferAttribute; for (let i = 0; i < sp.count; i++) { const p = brainPoint(new V3(sp.getX(i), sp.getY(i), sp.getZ(i)).normalize(), 0.985); sp.setXYZ(i, p.x, p.y, p.z); } sg.computeVertexNormals();
  const shell = new THREE.Mesh(sg, new THREE.ShaderMaterial({ ...addBlend, uniforms: { uC: { value: new THREE.Color("#4fd8ff") } },
    vertexShader: `varying vec3 vN,vV; void main(){ vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=-mv.xyz; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uC; varying vec3 vN,vV; void main(){ float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.6); gl_FragColor=vec4(uC*f*.8,f*.4); }` }));
  const wire = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1, 7)), new THREE.LineBasicMaterial({ color: "#8fd8ee", opacity: 0.05, ...addBlend }));
  const wp = wire.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < wp.count; i++) { const p = brainPoint(new V3(wp.getX(i), wp.getY(i), wp.getZ(i)).normalize(), 0.99); wp.setXYZ(i, p.x, p.y, p.z); }
  group.add(shell, wire);
  const place = new Map<string, THREE.Vector3>();
  for (const [g, list] of gs) list.forEach(nd => { const rr = rng(Math.floor(hash(nd.id) * 1e9)), a = anchors.get(g)!, v = new V3(a.x + (rr() - 0.5) * 0.9, a.y + (rr() - 0.5) * 0.9, a.z + (rr() - 0.5) * 0.9).normalize(); place.set(nd.id, brainPoint(v, 0.72 + rr() * 0.22)); });
  const hostId = d.nodes.find(x => x.kind === "host")?.id; if (hostId) place.set(hostId, new V3(0, -0.05, 0));
  layer.attach(group); layer.vis.forEach(v => group.add(v.obj));
  const live = d.edges.filter(e => place.has(e.a) && place.has(e.b) && e.kind !== "serves").slice(0, 420), SEG = 12, lp = new Float32Array(Math.max(1, live.length) * SEG * 6), curves: THREE.Vector3[][] = live.map(() => []);
  const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.BufferAttribute(lp, 3)); const lm = new THREE.LineBasicMaterial({ color: "#5fd0ff", opacity: 0.16, ...addBlend }); const lines = new THREE.LineSegments(lg, lm); lines.frustumCulled = false; group.add(lines);
  const NP = Math.max(1, live.length), pp = new Float32Array(NP * 3), ps = new Float32Array(NP).fill(0.05), pc = new Float32Array(NP * 3), pa = new Float32Array(NP).fill(0.9), pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute("position", new THREE.BufferAttribute(pp, 3).setUsage(THREE.DynamicDrawUsage)); pgeo.setAttribute("aS", new THREE.BufferAttribute(ps, 1)); pgeo.setAttribute("aC", new THREE.BufferAttribute(pc, 3)); pgeo.setAttribute("aA", new THREE.BufferAttribute(pa, 1));
  const pulses = new THREE.Points(pgeo, new THREE.ShaderMaterial({ uniforms: { uScale: scaleU }, vertexShader: POINT_VERT, fragmentShader: HALO_FRAG, ...addBlend })); pulses.frustumCulled = false; group.add(pulses);
  const status = new Map(d.nodes.map(x => [x.id, x.status])), isBad = (e: PEdge) => status.get(e.a) === "down" || status.get(e.b) === "down";
  live.forEach((e, i) => { const c = new THREE.Color(isBad(e) ? RED : "#9ff"); pc.set([c.r, c.g, c.b], i * 3); });
  let ex = 0, layoutDirty = true;
  const layout = () => {
    const at = (id: string) => { const p = place.get(id)!, a = anchors.get(d.nodes.find(x => x.id === id)!.group)!; return p.clone().multiplyScalar(1 + ex * 0.22).addScaledVector(a, ex * 0.5); };
    layer.vis.forEach((v, id) => { if (place.has(id)) v.obj.position.copy(at(id)); });
    live.forEach((e, i) => { const A = at(e.a), B = at(e.b), M = A.clone().add(B).multiplyScalar(0.175), pts = new THREE.QuadraticBezierCurve3(A, M, B).getPoints(SEG); curves[i] = pts; for (let k = 0; k < SEG; k++) lp.set([pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z], (i * SEG + k) * 6); });
    lg.attributes.position.needsUpdate = true; layoutDirty = false;
  };
  const lbl = gs.map(([g]) => { const l = label((d.names[g] || g).toUpperCase(), d.colors[g] || "#64d2ff"); group.add(l); return { l, g }; });
  return {
    group, layer, cam: [0.4, 0.7, 4.4],
    update(t, _dt, st) {
      if (layoutDirty) layout(); pm.uniforms.uT.value = t; pm.uniforms.uEx.value = ex; pm.uniforms.uDim.value = st.focus ? 0.55 : 1; shell.scale.setScalar(1 + ex * 0.1); wire.scale.setScalar(1 + ex * 0.1);
      lm.opacity += ((st.focus ? 0.05 : 0.16) - lm.opacity) * 0.15; layer.update(t, st);
      live.forEach((e, i) => { const pts = curves[i], u = ((t * (isBad(e) ? 0.5 : 0.2) + hash(e.a + e.b)) % 1) * (SEG - 1), k = Math.floor(u), f = u - k, a = pts[k], b = pts[k + 1]; pp[i * 3] = a.x + (b.x - a.x) * f; pp[i * 3 + 1] = a.y + (b.y - a.y) * f; pp[i * 3 + 2] = a.z + (b.z - a.z) * f; });
      pgeo.attributes.position.needsUpdate = true;
      lbl.forEach(({ l, g }) => { const a = anchors.get(g)!; l.position.copy(a).multiplyScalar(1.5 * (1 + ex * 0.45)); l.position.y *= 0.85; });
    },
    setExplode(e) { ex = e; layoutDirty = true; }, setDetail(f) { pg.setDrawRange(0, Math.floor(P * f)); },
    free() { layer.dispose(); dispose(group); },
  };
}

// ------------------------------------------------------------------------------------------------ scene 2: vortex
function vortex(d: SceneData): Sc {
  const group = new THREE.Group(), layer = new NodeLayer(d), gs = groupsOf(d), total = d.nodes.length || 1; let acc = 0;
  const w = gs.map(([, l]) => Math.max(0.06, l.length / total)), sum = w.reduce((a, b) => a + b, 0), sect = gs.map(([g, l], i) => { const a0 = acc / sum * TAU; acc += w[i]; return { g, l, a0, a1: acc / sum * TAU, mid: (a0 + acc / sum * TAU) / 2 }; });
  const R = rng(11), P = 24000, aU = new Float32Array(P), aV = new Float32Array(P), aR = new Float32Array(P), aS = new Float32Array(P), aMid = new Float32Array(P), aC = new Float32Array(P * 3), pos = new Float32Array(P * 3);
  for (let i = 0; i < P; i++) { const u = R() * TAU, si = Math.max(0, sect.findIndex(s => u >= s.a0 && u < s.a1)), c = gcol(d, sect[si].g); aU[i] = u; aV[i] = R() * TAU; aR[i] = 0.05 + 0.3 * Math.sqrt(R()); aS[i] = 0.4 + R() * 1.2; aMid[i] = sect[si].mid; aC.set([c.r, c.g, c.b], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  [["aU", aU, 1], ["aV", aV, 1], ["aR", aR, 1], ["aS", aS, 1], ["aMid", aMid, 1], ["aC", aC, 3]].forEach(([k, a, n]) => g.setAttribute(k as string, new THREE.BufferAttribute(a as Float32Array, n as number)));
  const sa = { value: new THREE.Vector2(0, 0) };
  const mat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uEx: { value: 0 }, uScale: scaleU, uFa: sa }, ...addBlend,
    vertexShader: `uniform float uScale,uT,uEx; uniform vec2 uFa; attribute float aU,aV,aR,aS,aMid; attribute vec3 aC; varying vec3 vC; varying float vA;
      void main(){ float u=aU+uT*aS*.06; float v=aV+uT*aS*.5; float r=aR+.02*sin(uT*1.3+aU*9.); float q=1.15+r*cos(v); vec3 p=vec3(q*cos(u),r*sin(v)*.95,q*sin(u)); p+=vec3(cos(aMid),0.,sin(aMid))*uEx*.7; p.y+=sin(aMid*3.)*uEx*.25;
        vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; gl_PointSize=.0085*(.6+aS*.5)*uScale/-mv.z; float inF=step(uFa.x,aMid)*step(aMid,uFa.y); float f=uFa.y>0.?mix(.18,1.6,inF):1.; vC=aC; vA=(.5+.3*sin(v*2.+uT))*f; }`,
    fragmentShader: `varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; if(d>1.) discard; gl_FragColor=vec4(vC,(1.-d*d)*vA); }` });
  const torus = new THREE.Points(g, mat); torus.frustumCulled = false; group.add(torus);
  const guide = new THREE.Group(); for (const v0 of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) { const pts: THREE.Vector3[] = [], q = 1.15 + 0.38 * Math.cos(v0); for (let i = 0; i <= 120; i++) { const u = i / 120 * TAU; pts.push(new V3(q * Math.cos(u), 0.38 * Math.sin(v0) * 0.95, q * Math.sin(u))); } guide.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: "#7fe0ff", opacity: 0.12, ...addBlend }))); }
  group.add(guide);
  const slot = new Map<string, { u: number; v: number; mid: number }>(); sect.forEach(s => s.l.forEach((nd, i) => slot.set(nd.id, { u: s.a0 + (s.a1 - s.a0) * (0.12 + 0.76 * (i + 0.5) / s.l.length), v: hash(nd.id) * TAU, mid: s.mid })));
  layer.attach(group); layer.vis.forEach(v => group.add(v.obj)); let ex = 0;
  const lbl = sect.map(s => { const l = label(`${(d.names[s.g] || s.g).toUpperCase()} · ${s.l.length}`, d.colors[s.g] || "#64d2ff"); group.add(l); return { l, s }; });
  return {
    group, layer, cam: [0, 2.4, 3.6],
    update(t, _dt, st) {
      mat.uniforms.uT.value = t; mat.uniforms.uEx.value = ex; const f = st.sel || st.hover, gk = f ? d.nodes.find(x => x.id === f)?.group : null, s = sect.find(x => x.g === gk); sa.value.set(s ? s.a0 : 0, s ? s.a1 : 0);
      layer.vis.forEach((v, id) => { const z = slot.get(id)!, u = z.u + t * 0.02, q = 1.15 + 0.4 * Math.cos(z.v + t * 0.2); v.obj.position.set(q * Math.cos(u) + Math.cos(z.mid) * ex * 0.7, 0.38 * Math.sin(z.v + t * 0.2) + Math.sin(z.mid * 3) * ex * 0.25, q * Math.sin(u) + Math.sin(z.mid) * ex * 0.7); });
      layer.update(t, st); lbl.forEach(({ l, s: z }) => l.position.set(Math.cos(z.mid) * (1.95 + ex * 0.7), 0.1, Math.sin(z.mid) * (1.95 + ex * 0.7)));
    },
    setExplode(e) { ex = e; }, setDetail(f) { g.setDrawRange(0, Math.floor(P * f)); }, free() { layer.dispose(); dispose(group); },
  };
}

// ------------------------------------------------------------------------------------------------ scene 3: core
function core(d: SceneData): Sc {
  const group = new THREE.Group(), layer = new NodeLayer(d), gs = groupsOf(d).filter(([, l]) => l.length), down = d.nodes.filter(n => n.status === "down").length, healthy = down === 0;
  const cc = new THREE.Color(healthy ? "#4fd8ff" : "#ffa21f"), servers = d.nodes.filter(n => n.kind === "ct" || n.kind === "vm").sort((a, b) => (a.group + a.label).localeCompare(b.group + b.label));
  const hot = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(1.1) }));
  const fres = (c: THREE.Color, p: number, s: number) => new THREE.ShaderMaterial({ ...addBlend, uniforms: { uC: { value: c }, uT: { value: 0 } },
    vertexShader: `varying vec3 vN,vV,vP; void main(){ vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=-mv.xyz; vP=position; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uC; uniform float uT; varying vec3 vN,vV,vP; void main(){ float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),${p.toFixed(1)}); float w=.75+.25*sin(vP.y*18.+uT*3.)*sin(vP.x*14.-uT*2.); gl_FragColor=vec4(uC*f*w*${s.toFixed(1)},f); }` });
  const sh1 = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 24), fres(cc.clone(), 1.8, 1.1)), sh2 = new THREE.Mesh(new THREE.SphereGeometry(0.46, 32, 24), fres(cc.clone(), 3.2, 0.7));
  const wireO = new THREE.Mesh(new THREE.IcosahedronGeometry(0.38, 2), new THREE.MeshBasicMaterial({ color: cc, wireframe: true, opacity: 0.3, ...addBlend }));
  const mkPts = (n: number, f: (i: number) => [number, number, number, number, number, number, number, number]) => { const p = new Float32Array(n * 3), s = new Float32Array(n), c = new Float32Array(n * 3), a = new Float32Array(n); for (let i = 0; i < n; i++) { const r = f(i); p.set([r[0], r[1], r[2]], i * 3); s[i] = r[3]; c.set([r[4], r[5], r[6]], i * 3); a[i] = r[7]; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute("aS", new THREE.BufferAttribute(s, 1)); g.setAttribute("aC", new THREE.BufferAttribute(c, 3)); g.setAttribute("aA", new THREE.BufferAttribute(a, 1));
    const o = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { uScale: scaleU }, vertexShader: POINT_VERT, fragmentShader: HALO_FRAG, ...addBlend })); o.frustumCulled = false; return { o, p }; };
  const glow = mkPts(2, i => [0, 0, 0, i ? 0.7 : 2.2, i ? 1 : cc.r, i ? 1 : cc.g, i ? 1 : cc.b, i ? 0.45 : 0.28]); group.add(hot, sh1, sh2, wireO, glow.o);
  const R = rng(5), dust = mkPts(700, () => { const v = new V3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(0.26 + R() * 0.3); return [v.x, v.y, v.z, 0.012, 0.8, 0.9, 1, 0.5]; }); group.add(dust.o);
  const SP = 50, sparks = mkPts(SP, () => [0, 0, 0, 0.03, 0.85, 1, 0.98, 0.9]); group.add(sparks.o);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 3, 8, 1, true), new THREE.MeshBasicMaterial({ color: "#9ffff0", opacity: 0.55, ...addBlend })), shaft2 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3, 16, 1, true), new THREE.MeshBasicMaterial({ color: "#5fe8d8", opacity: 0.06, side: THREE.DoubleSide, ...addBlend })); group.add(shaft, shaft2);
  layer.attach(group);
  const rings: { g: THREE.Group; spd: number; i: number }[] = [];
  gs.forEach(([gk, list], gi) => {
    const rad = 0.78 + gi * 0.2, rg = new THREE.Group(), c = gcol(d, gk); rg.rotation.x = (gi % 2 ? 1 : -1) * (0.16 + 0.05 * gi);
    const spin = new THREE.Group(), ring = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.004, 6, 160), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(1.1), opacity: 0.55, ...addBlend })); ring.rotation.x = Math.PI / 2; spin.add(ring);
    list.forEach((nd, i) => { const v = layer.vis.get(nd.id)!, a = i / list.length * TAU; v.obj.position.set(rad * Math.cos(a), 0, rad * Math.sin(a)); spin.add(v.obj); });
    rg.add(spin); group.add(rg); rings.push({ g: spin, spd: (gi % 2 ? -1 : 1) * 0.42 / (1 + gi * 0.22), i: gi });
    const l = label((d.names[gk] || gk).toUpperCase(), d.colors[gk] || "#64d2ff"); l.position.set(rad * Math.cos(gi * 1.15 + 0.6), 0.05, rad * Math.sin(gi * 1.15 + 0.6)); spin.add(l);
  });
  const hostV = [...layer.vis.values()].find(v => v.n.kind === "host"); if (hostV) hostV.hidden = true;
  const FY = -1, floor = new THREE.Group(); floor.position.y = FY; const grid = new THREE.PolarGridHelper(1.7, 12, 6, 64, "#2b6a8a", "#14384c"); (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.5; floor.add(grid);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.7, 48), new THREE.MeshBasicMaterial({ color: "#07202f", transparent: true, opacity: 0.55, depthWrite: false })); disc.rotation.x = -Math.PI / 2; disc.position.y = -0.002; floor.add(disc);
  const NB = Math.max(1, servers.length), bi = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), litMaterial(), NB); bi.frustumCulled = false; bi.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NB * 3), 3); floor.add(bi);
  const bars = servers.map((nd, i) => { const a = i / Math.max(1, servers.length) * TAU, rr = 1.05 + 0.4 * (i % 2), obj = new THREE.Object3D(), c = new THREE.Color(nd.status === "down" ? RED : d.colors[nd.group] || "#64d2ff"); obj.position.set(rr * Math.cos(a), 0.1, rr * Math.sin(a)); floor.add(obj); layer.targets.push({ id: nd.id, obj, wp: new V3(), r: 0.05 }); return { nd, obj, c, x: obj.position.x, z: obj.position.z, target: 0.06 + (nd.cpu ?? 0.04) * 0.9, h: 0.001 }; });
  group.add(floor); const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), pp = new V3(), ss = new V3(), cc2 = new THREE.Color();
  const sl = label(healthy ? "ALL SYSTEMS NOMINAL" : `${down} DOWN`, healthy ? "#4fd8ff" : "#ffa21f", "e3-lbl big"); sl.position.set(0, -0.62, 0); group.add(sl);
  let ex = 0;
  return {
    group, layer, cam: [0.2, 1.1, 4.4],
    update(t, dt, st) {
      (sh1.material as THREE.ShaderMaterial).uniforms.uT.value = t; (sh2.material as THREE.ShaderMaterial).uniforms.uT.value = t; wireO.rotation.y = t * 0.25; wireO.rotation.x = t * 0.15; dust.o.rotation.y = t * 0.3;
      sh1.scale.setScalar(1 + 0.05 * Math.sin(t * 2.2));
      for (let i = 0; i < SP; i++) { const k = (t * 0.3 + i / SP) % 1; sparks.p[i * 3] = Math.sin(i * 12.9) * 0.03; sparks.p[i * 3 + 1] = 1.5 - k * 2.5; sparks.p[i * 3 + 2] = Math.cos(i * 7.7) * 0.03; } sparks.o.geometry.attributes.position.needsUpdate = true;
      rings.forEach(r => { r.g.rotation.y += dt * r.spd; r.g.scale.setScalar(1 + ex * 0.35 * r.i * 0.5 + ex * 0.2); });
      const f = st.focus; bars.forEach((b, i) => { const on = st.sel === b.nd.id || st.hover === b.nd.id, dim = !!f && !f.has(b.nd.id); b.h += (b.target - b.h) * Math.min(1, dt * 3 + (dt ? 0 : 1)); const h = Math.max(0.001, b.h * (on ? 1.15 : 1)); b.obj.position.y = h;
        pp.set(b.x, h / 2, b.z); ss.set(0.055, h, 0.055); mm.compose(pp, qq, ss); bi.setMatrixAt(i, mm); cc2.copy(b.c).multiplyScalar(dim ? 0.15 : on ? 1.7 : 0.85); bi.setColorAt(i, cc2); });
      bi.instanceMatrix.needsUpdate = true; if (bi.instanceColor) bi.instanceColor.needsUpdate = true; layer.update(t, st);
    },
    setExplode(e) { ex = e; floor.position.y = FY - e * 0.3; }, setDetail(f) { dust.o.geometry.setDrawRange(0, Math.max(60, Math.floor(700 * f))); },
    free() { layer.dispose(); dispose(group); },
  };
}

function buildScene(kind: SceneKind, d: SceneData): Sc { return kind === "vortex" ? vortex(d) : kind === "core" ? core(d) : cortex(d); }

// ------------------------------------------------------------------------------------------------ stage: renderer, camera, adaptive quality, input
export class GLStage {
  readonly renderer: THREE.WebGLRenderer; readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 60); readonly three = new THREE.Scene();
  private css = new CSS2DRenderer(); private composer: EffectComposer | null = null; private envRT: THREE.WebGLRenderTarget | null = null; private controls: OrbitControls; private ray = new THREE.Raycaster(); private ptr = new THREE.Vector2(); private movedPtr = false; private down: { x: number; y: number } | null = null;
  private cur: Sc | null = null; private data: SceneData | null = null; private raf = 0; private last = 0; private lastRender = 0; private t = 0; private ro: ResizeObserver; private io: IntersectionObserver; private visible = true; private off: (() => void)[] = []; private tag: CSS2DObject;
  private fk = ""; private exApplied = -1; private hoverObj: THREE.Object3D | null = null; private selObj: { id: string; obj: THREE.Object3D } | null = null; private tagHost: THREE.Object3D | null = null; private tagId: string | null = null; private cssFlip = 0;
  private tier: 0 | 1 | 2 = 1; private cap: 0 | 1 | 2 = 2; private mode: Quality = "auto"; private frames = 0; private acc = 0; private cool = 0; private fast = 0; private glName = "";
  ambient = false; par = { x: 0, y: 0 };      // ambient: a wallpaper behind the dashboard (no controls, no labels, no picking; the scene leans toward the pointer)
  sel: string | null = null; hover: string | null = null; focus: Set<string> | null = null; explode = 0; private _auto = true;
  onPick: (id: string | null) => void = () => undefined; onHover: (id: string | null) => void = () => undefined; onStats: (s: Stats) => void = () => undefined;
  constructor(readonly host: HTMLElement, readonly reduced: boolean) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance", stencil: false }); this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 0.95; this.renderer.setClearColor("#02060f", 1);
    host.appendChild(this.renderer.domElement); this.renderer.domElement.className = "e3-gl"; this.css.domElement.className = "e3-css"; host.appendChild(this.css.domElement);
    const gl = this.renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info"), name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ""; this.glName = name; const de = document.documentElement.dataset; if (/swiftshader|llvmpipe|software|basic render/i.test(name) || de.perf === "lite" || de.effects === "light") { this.tier = 0; this.cap = 0; }   // weak GPU or the user chose Lite / Light effects
    this.three.fog = new THREE.FogExp2("#030914", 0.03);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.three.environment = this.envRT.texture;
    pmrem.dispose();
    const bd = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 12), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: "varying vec3 vP; void main(){ vec3 d=normalize(vP); float g=smoothstep(-.2,.9,d.y); vec3 c=mix(vec3(.004,.016,.04),vec3(.02,.09,.15),g*.8+.1*pow(1.-abs(d.y),3.)); gl_FragColor=vec4(c,1.); }" })); bd.renderOrder = -10; this.three.add(bd);
    const R = rng(3), N = 700, sp = new Float32Array(N * 3), ss = new Float32Array(N), sc = new Float32Array(N * 3), sa = new Float32Array(N); for (let i = 0; i < N; i++) { const v = new V3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(14 + R() * 12); sp.set([v.x, v.y, v.z], i * 3); ss[i] = 0.05 + R() * 0.07; sc.set([0.6, 0.8, 1], i * 3); sa[i] = 0.2 + R() * 0.5; }
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3)); sg.setAttribute("aS", new THREE.BufferAttribute(ss, 1)); sg.setAttribute("aC", new THREE.BufferAttribute(sc, 3)); sg.setAttribute("aA", new THREE.BufferAttribute(sa, 1));
    const stars = new THREE.Points(sg, new THREE.ShaderMaterial({ uniforms: { uScale: scaleU }, vertexShader: POINT_VERT, fragmentShader: HALO_FRAG, fog: false, ...addBlend })); stars.frustumCulled = false; this.three.add(stars);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement); Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.07, enablePan: false, minDistance: 1.8, maxDistance: 9, autoRotateSpeed: 0.7, autoRotate: !reduced });
    const el = document.createElement("div"); el.className = "e3-tag"; this.tag = new CSS2DObject(el);
    this.ro = new ResizeObserver(() => this.applyTier()); this.ro.observe(host); this.io = new IntersectionObserver(e => { this.visible = e[0]?.isIntersecting ?? true; this.last = 0; }); this.io.observe(host); this.applyTier();
    const cv = this.renderer.domElement, on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) => { cv.addEventListener(k, f as EventListener); this.off.push(() => cv.removeEventListener(k, f as EventListener)); };
    on("pointerdown", e => { this.down = { x: e.clientX, y: e.clientY }; });
    on("pointermove", e => { const r = cv.getBoundingClientRect(); this.ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); this.movedPtr = true; });
    on("pointerup", e => { const d = this.down; this.down = null; if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) { this.hit(); this.selObj = this.hover && this.hoverObj ? { id: this.hover, obj: this.hoverObj } : null; this.onPick(this.hover); } });
    on("pointerleave", () => { this.movedPtr = false; if (this.hover) { this.hover = null; this.hoverObj = null; this.onHover(null); } });
    const vis = () => { this.last = 0; }; document.addEventListener("visibilitychange", vis); this.off.push(() => document.removeEventListener("visibilitychange", vis));
  }
  setAmbient(on: boolean) { this.ambient = on; this.controls.enabled = !on; this.css.domElement.style.display = on ? "none" : ""; this.renderer.domElement.style.pointerEvents = on ? "none" : ""; if (on) { this.controls.autoRotate = !this.reduced; this.controls.autoRotateSpeed = 0.35; } }
  get auto() { return this._auto; } set auto(v: boolean) { this._auto = v; this.controls.autoRotate = v && !this.reduced; }
  setQuality(q: Quality) { this.mode = q; if (q === "auto") { this.cap = /swiftshader|llvmpipe|software|basic render/i.test(this.glName) || document.documentElement.dataset.perf === "lite" ? 0 : 2; this.tier = Math.min(this.tier, this.cap) as 0 | 1 | 2; } else { this.tier = q; this.cap = q; } this.cool = 90; this.applyTier(); this.emit(60); }
  private applyTier() {
    const T = TIERS[this.tier], w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight), dpr = Math.min(T.dpr, devicePixelRatio || 1);
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false); this.css.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); scaleU.value = (h * dpr) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.composer?.dispose(); this.composer = null;
    {                                                           // colour pass always (same look on every tier); bloom only above Low
      const rt = new THREE.WebGLRenderTarget(w * dpr, h * dpr, { type: T.bloom ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: T.samples }); this.composer = new EffectComposer(this.renderer, rt); this.composer.setPixelRatio(dpr); this.composer.setSize(w, h);
      this.composer.addPass(new RenderPass(this.three, this.camera)); if (T.bloom) this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(w * dpr * 0.5, h * dpr * 0.5), 0.5, 0.55, 0.62)); this.composer.addPass(new OutputPass());
    }
    this.cur?.setDetail(T.detail);
  }
  zoomBy(f: number) { const o = this.controls.target, v = this.camera.position.clone().sub(o), l = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, v.length() / f)); this.camera.position.copy(o).add(v.setLength(l)); }
  reset() { const c = this.cur?.cam ?? [0.4, 0.7, 4.4]; this.camera.position.set(c[0], c[1], c[2]); this.controls.target.set(0, 0, 0); this.controls.update(); }
  setScene(kind: SceneKind, d: SceneData) {
    if (this.cur) { this.three.remove(this.cur.group); this.cur.free(); } this.data = d; this.tagHost = null; this.tagId = null; this.fk = ""; this.selObj = null;
    this.cur = buildScene(kind, d); this.three.add(this.cur.group); this.cur.setDetail(TIERS[this.tier].detail); this.cur.setExplode(this.explode); this.exApplied = this.explode; this.reset();
  }
  private hit() {
    if (!this.cur) return; this.ray.setFromCamera(this.ptr, this.camera); const h = this.cur.layer.rayPick(this.ray.ray, this.camera.position), id = h ? h.id : null;
    this.hoverObj = h ? h.obj : null; if (id !== this.hover) { this.hover = id; this.renderer.domElement.style.cursor = id ? "pointer" : "grab"; this.onHover(id); }
  }
  private focusSet() {
    const f = this.sel || this.hover, key = (f || "") + "|" + (this.data?.edges.length ?? 0); if (key === this.fk) return; this.fk = key;
    if (!f || !this.data) { this.focus = null; return; } const s = new Set<string>([f]); for (const e of this.data.edges) { if (e.a === f) s.add(e.b); if (e.b === f) s.add(e.a); } this.focus = s;
  }
  private updateTag() {
    const f = this.hover || this.sel, v = f ? this.cur?.layer.vis.get(f) : null;
    if (!f || !v) { if (this.tag.parent) this.tag.parent.remove(this.tag); this.tagHost = null; this.tagId = null; return; }
    const host = this.hover ? this.hoverObj ?? v.obj : this.selObj && this.selObj.id === f ? this.selObj.obj : v.obj;
    if (this.tagId !== f || this.tagHost !== host) { host.add(this.tag); this.tagHost = host; this.tagId = f; const el = this.tag.element; el.style.borderColor = "#" + v.col.getHexString(); el.textContent = ""; const b = document.createElement("b"); b.textContent = v.n.label; el.appendChild(b); if (v.n.cpu != null) { const s = document.createElement("span"); s.textContent = ` ${Math.round(v.n.cpu * 100)}%`; el.appendChild(s); } }
  }
  private emit(n: number) { const fps = this.acc ? Math.round((1000 * n) / this.acc) : 0; this.onStats({ fps, tier: this.tier, auto: this.mode === "auto", gl: this.glName }); }
  /** auto quality: step down when the real frame time is poor; step up once only if it has been very fast for a long while */
  private govern(ms: number) {
    this.frames++; this.acc += ms; if (this.frames < 60) return; const avg = this.acc / this.frames, n = this.frames; this.emit(n); this.frames = 0; this.acc = 0;
    if (this.mode !== "auto") return; if (this.cool > 0) { this.cool -= n; return; }
    if (avg > 24 && this.tier > 0) { this.cap = (this.tier - 1) as 0 | 1 | 2; this.tier = this.cap; this.fast = 0; this.cool = 120; this.applyTier(); this.emit(n); }
    else if (avg < 11 && this.tier < this.cap) { if (++this.fast >= 4) { this.tier = (this.tier + 1) as 0 | 1 | 2; this.fast = 0; this.cool = 120; this.applyTier(); } } else this.fast = 0;
  }
  start() {
    const loop = (ts: number) => {
      this.raf = requestAnimationFrame(loop); if (document.hidden || !this.cur || !this.visible) return;
      if (this.tier === 0 && ts - this.lastRender < 31) return;                       // Low tier: 30 fps cap
      const raw = this.last ? ts - this.last : 16, dt = Math.min(0.05, raw / 1000); this.last = ts; this.lastRender = ts; if (!this.reduced) this.t += dt; if (raw < 500) this.govern(raw);
      if (this.movedPtr && !this.down && !this.ambient) { this.hit(); this.movedPtr = false; }
      if (this.ambient) { const k = Math.min(1, dt * 3); this.three.rotation.y += (this.par.x * 0.22 - this.three.rotation.y) * k; this.three.rotation.x += (this.par.y * 0.1 - this.three.rotation.x) * k; }
      this.focusSet(); if (this.explode !== this.exApplied) { this.exApplied = this.explode; this.cur.setExplode(this.explode); }
      this.controls.update(); this.cur.update(this.t, this.reduced ? 0 : dt, this); this.updateTag();
      if (this.composer) this.composer.render(); else this.renderer.render(this.three, this.camera);
      if (!this.ambient && (this.tier > 0 || (this.cssFlip ^= 1))) this.css.render(this.three, this.camera);          // labels every frame except on Low (every 2nd)
    };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); this.off.forEach(f => f()); this.cur?.free(); this.envRT?.dispose(); this.envRT = null; this.three.environment = null; this.controls.dispose(); this.composer?.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); this.css.domElement.remove(); }
}
