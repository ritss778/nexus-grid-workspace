// 3D Globe engine for the War Room — Land dots sampled from Natural Earth 1:110m (src/lib/land110.json),
// real-time solar day/night shading, soft atmosphere rim, great-circle arcs with moving pulses for online sites,
// screen-space pin clustering, drag/wheel/pinch inertia, gentle idle drift (stopped on first touch),
// theme reactivity, visibility/offscreen pause, DPR capped at 2, full disposal.
import * as THREE from "three";
import landData from "./land110.json";

export type GlobeTheme = {
  bg: string;
  card: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  ok: string;
  warn: string;
  crit: string;
  dark: boolean;
};

export type GlobeSite = {
  key: string;
  name: string;
  lat: number;
  lon: number;
  visible: boolean;
  open: boolean;
  kind: string;
  status: "ok" | "warn" | "crit" | "dim" | "none";
};

export type GlobeArc = {
  from: string;
  to: string;
  online: number;
  total: number;
};

export type GlobeCluster = {
  id: string;
  x: number;
  y: number;
  sites: GlobeSite[];
};

const DEG = Math.PI / 180;
const GLOBE_R = 1;
const MIN_DIST = 1.45;
const MAX_DIST = 4.6;
const DEFAULT_DIST = 3.5;
// First view, before the sites are known
const DEFAULT_LAT = 16;
const DEFAULT_LON = 18;
const CLUSTER_PX = 25;

type Ring = [number, number][];
const LAND_RINGS: Ring[] = (((landData as unknown) as { rings?: number[][][] }).rings || [])
  .filter(r => r.length >= 3)
  .map(r => r.map(p => [p[0] ?? 0, p[1] ?? 0] as [number, number]));

// Precompute ring bounding boxes once for fast point-in-polygon sampling
type RingBox = { ring: Ring; minLon: number; maxLon: number; minLat: number; maxLat: number };
let cachedLandPositions: Float32Array | null = null;

function buildLandPoints(): Float32Array {
  if (cachedLandPositions) return cachedLandPositions;
  const boxes: RingBox[] = LAND_RINGS.map(ring => {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return { ring, minLon, maxLon, minLat, maxLat };
  });

  const inRing = (lon: number, lat: number, ring: Ring): boolean => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const coords: number[] = [];
  const stepLat = 1.5;
  for (let lat = -84; lat <= 84; lat += stepLat) {
    const cosLat = Math.max(0.24, Math.cos(lat * DEG));
    const stepLon = stepLat / cosLat;
    for (let lon = -180; lon < 180; lon += stepLon) {
      let hit = false;
      for (let b = 0; b < boxes.length; b++) {
        const bx = boxes[b];
        if (lat < bx.minLat || lat > bx.maxLat || lon < bx.minLon || lon > bx.maxLon) continue;
        if (inRing(lon, lat, bx.ring)) { hit = !hit; }
      }
      if (hit) {
        const v = latLonToVec3(lat, lon, GLOBE_R * 1.003);
        coords.push(v.x, v.y, v.z);
      }
    }
  }
  cachedLandPositions = new Float32Array(coords);
  return cachedLandPositions;
}

/** Convert geographic lat/lon (degrees) to right-handed Y-up 3D coordinates. */
export function latLonToVec3(lat: number, lon: number, r = GLOBE_R): THREE.Vector3 {
  const phi = (90 - lat) * DEG;
  const theta = (lon + 180) * DEG;
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta),
  );
}

/** Real sun direction unit vector in globe coordinates for a given Date. */
function sunDirection(now: Date): THREE.Vector3 {
  const start = Date.UTC(now.getUTCFullYear(), 0, 0);
  const dayOfYear = (now.getTime() - start) / 86400000;
  // Approximate solar declination (degrees)
  const decl = -23.44 * Math.cos(((360 / 365) * (dayOfYear + 10)) * DEG);
  // Subsolar longitude: at 12:00 UTC sun is at 0°, moving west at 15°/hour
  const hours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const sunLon = (12 - hours) * 15;
  return latLonToVec3(decl, sunLon, 1).normalize();
}

/** Read current dashboard CSS variables into a GlobeTheme object. */
export function readGlobeTheme(): GlobeTheme {
  const cs = getComputedStyle(document.documentElement);
  const cx = document.createElement("canvas").getContext("2d");
  const norm = (v: string, fb: string) => {
    if (!cx) return fb;
    cx.fillStyle = fb;
    cx.fillStyle = v.trim() || fb;
    const s = String(cx.fillStyle);
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return s;
    const [r, g, b] = m[1].split(",").map(x => parseFloat(x));
    return "#" + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, "0")).join("");
  };
  const get = (k: string, fb: string) => norm(cs.getPropertyValue(k), fb);
  const dark =
    document.documentElement.dataset.appearance === "dark" ||
    (!document.documentElement.classList.contains("st-light") &&
      document.documentElement.dataset.appearance !== "light");
  return {
    bg: get("--st-card", dark ? "#0f172a" : "#f1f5f9"),
    card: get("--st-card", dark ? "#161b26" : "#ffffff"),
    text: get("--st-text", dark ? "#f1f5f9" : "#0f172a"),
    muted: get("--st-muted", dark ? "#94a3b8" : "#64748b"),
    line: get("--st-line", dark ? "#334155" : "#cbd5e1"),
    accent: get("--st-accent", "#3b82f6"),
    ok: get("--st-ok", "#22c55e"),
    warn: get("--st-warn", "#f59e0b"),
    crit: get("--st-crit", "#ef4444"),
    dark,
  };
}

/** Detect whether WebGL is available and not a slow software renderer. */
export function canUseWebGLGlobe(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) {
      const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
      if (/swiftshader|llvmpipe|software|mesa offscreen|basic render driver/i.test(renderer)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const OCEAN_VERT = `
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosWorld = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAG = `
  uniform vec3 uDayColor;
  uniform vec3 uNightColor;
  uniform vec3 uRimColor;
  uniform vec3 uSunDir;
  uniform float uRimStrength;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vPosWorld);
    float ndl = dot(N, normalize(uSunDir));
    float day = smoothstep(-0.22, 0.25, ndl);
    vec3 col = mix(uNightColor, uDayColor, day);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    col = mix(col, uRimColor, rim * uRimStrength);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const DOTS_VERT = `
  uniform float uPointSize;
  uniform float uDpr;
  varying vec3 vNormalWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(wp.xyz);
    vec4 mv = viewMatrix * wp;
    gl_PointSize = clamp(uPointSize * uDpr * (2.6 / max(0.8, -mv.z)), 1.5, 6.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const DOTS_FRAG = `
  uniform vec3 uDayDot;
  uniform vec3 uNightDot;
  uniform vec3 uSunDir;
  varying vec3 vNormalWorld;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = dot(c, c);
    if (d > 0.25) discard;
    float alpha = smoothstep(0.25, 0.08, d);
    float ndl = dot(normalize(vNormalWorld), normalize(uSunDir));
    float day = smoothstep(-0.25, 0.28, ndl);
    vec3 col = mix(uNightDot, uDayDot, day);
    gl_FragColor = vec4(col, alpha * mix(0.62, 0.96, day));
  }
`;

const ATMO_VERT = `
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosWorld = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ATMO_FRAG = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vPosWorld);
    float intensity = pow(max(0.0, 0.68 - dot(N, V)), 3.0);
    gl_FragColor = vec4(uColor, intensity * uOpacity);
  }
`;

type ArcEntry = {
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Line;
  online: number;
  total: number;
  phase: number;
};

export class Globe {
  onPickSite: (key: string) => void = () => undefined;
  onPickCluster: (sites: GlobeSite[]) => void = () => undefined;
  onLost: () => void = () => undefined;

  private host: HTMLElement;
  private reduced: boolean;
  private theme: GlobeTheme;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam: THREE.PerspectiveCamera;
  private overlay: HTMLDivElement;

  private oceanMat: THREE.ShaderMaterial;
  private dotsMat: THREE.ShaderMaterial;
  private atmoMat: THREE.ShaderMaterial;
  private graticuleMat: THREE.LineBasicMaterial;
  private arcGroup = new THREE.Group();
  private arcs: ArcEntry[] = [];
  private pulses: THREE.Points | null = null;
  private pulsePos: Float32Array | null = null;
  private pulseMat: THREE.PointsMaterial;

  private sites: GlobeSite[] = [];
  private rawArcs: GlobeArc[] = [];
  private selectedKey: string | null = null;

  // Spherical camera state
  private lat = DEFAULT_LAT;
  private lon = DEFAULT_LON;
  private dist = DEFAULT_DIST;
  private targetLat = DEFAULT_LAT;
  private targetLon = DEFAULT_LON;
  private targetDist = DEFAULT_DIST;
  private velLat = 0;
  private velLon = 0;
  private idleDrift = true;

  // Interaction
  private pointers = new Map<number, { x: number; y: number }>();
  private lastDrag: { x: number; y: number; t: number } | null = null;
  private pinchDist = 0;

  // Lifecycle & perf
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private visible = true;
  private raf = 0;
  private lastFrame = 0;
  private lastSunUpdate = 0;
  private dirty = true;
  private disposed = false;
  private width = 1;
  private height = 1;
  private pinEls = new Map<string, HTMLButtonElement>();
  private tmpV = new THREE.Vector3();
  private tmpCamDir = new THREE.Vector3();

  constructor(host: HTMLElement, theme: GlobeTheme, reduced: boolean) {
    this.host = host;
    this.theme = theme;
    this.reduced = reduced;
    this.idleDrift = !reduced;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    const canvas = this.renderer.domElement;
    canvas.className = "wr-globe-cv";
    canvas.setAttribute("aria-hidden", "true");
    host.appendChild(canvas);

    canvas.addEventListener("webglcontextlost", this.handleContextLost);

    this.overlay = document.createElement("div");
    this.overlay.className = "wr-globe-pins";
    this.overlay.setAttribute("aria-hidden", "true");
    host.appendChild(this.overlay);

    this.cam = new THREE.PerspectiveCamera(36, 1, 0.1, 20);
    const sun = sunDirection(new Date());

    // Ocean sphere with day/night shading
    this.oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERT,
      fragmentShader: OCEAN_FRAG,
      uniforms: {
        uDayColor: { value: new THREE.Color() },
        uNightColor: { value: new THREE.Color() },
        uRimColor: { value: new THREE.Color() },
        uSunDir: { value: sun.clone() },
        uRimStrength: { value: 0.35 },
      },
    });
    const ocean = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R, 64, 48), this.oceanMat);
    this.scene.add(ocean);

    // Subtle graticule lines
    this.graticuleMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.08 });
    this.scene.add(this.buildGraticule());

    // Land dots sampled once from Natural Earth 1:110m
    const landGeo = new THREE.BufferGeometry();
    landGeo.setAttribute("position", new THREE.BufferAttribute(buildLandPoints(), 3));
    this.dotsMat = new THREE.ShaderMaterial({
      vertexShader: DOTS_VERT,
      fragmentShader: DOTS_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uDayDot: { value: new THREE.Color() },
        uNightDot: { value: new THREE.Color() },
        uSunDir: { value: sun.clone() },
        uPointSize: { value: 2.3 },
        uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
    });
    this.scene.add(new THREE.Points(landGeo, this.dotsMat));

    // Soft atmosphere rim
    this.atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uOpacity: { value: 0.45 },
      },
    });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R * 1.13, 48, 36), this.atmoMat);
    this.scene.add(atmo);

    const dot = document.createElement("canvas"); dot.width = dot.height = 32;          // round light, not a square
    const dc = dot.getContext("2d"); if (dc) { dc.fillStyle = "#fff"; dc.beginPath(); dc.arc(16, 16, 14, 0, Math.PI * 2); dc.fill(); }
    this.pulseMat = new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(dot),
      alphaTest: 0.2,
      size: 0.042,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.scene.add(this.arcGroup);

    this.setTheme(theme);
    this.updateCamera();
    this.bindEvents();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(entries => {
      this.visible = entries[0]?.isIntersecting ?? true;
      if (this.visible) this.dirty = true;
    });
    this.io.observe(host);

    this.resize();
    this.lastFrame = performance.now();
    this.lastSunUpdate = this.lastFrame;
    this.start();
  }

  private buildGraticule(): THREE.LineSegments {
    const pts: number[] = [];
    const r = GLOBE_R * 1.001;
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 6) {
        const a = latLonToVec3(lat, lon, r);
        const b = latLonToVec3(lat, lon + 6, r);
        pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -84; lat < 84; lat += 6) {
        const a = latLonToVec3(lat, lon, r);
        const b = latLonToVec3(lat + 6, lon, r);
        pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return new THREE.LineSegments(g, this.graticuleMat);
  }

  setTheme(theme: GlobeTheme) {
    this.theme = theme;
    const accent = new THREE.Color(theme.accent);
    const muted = new THREE.Color(theme.muted);
    const text = new THREE.Color(theme.text);

    if (theme.dark) {
      this.oceanMat.uniforms.uDayColor.value.set("#1a2740");
      this.oceanMat.uniforms.uNightColor.value.set("#0a1020");
      this.oceanMat.uniforms.uRimColor.value.copy(accent).lerp(new THREE.Color("#64b5f6"), 0.4);
      this.oceanMat.uniforms.uRimStrength.value = 0.42;
      this.dotsMat.uniforms.uDayDot.value.copy(text).lerp(accent, 0.25);
      this.dotsMat.uniforms.uNightDot.value.copy(muted).multiplyScalar(0.58);
      this.atmoMat.uniforms.uColor.value.copy(accent).lerp(new THREE.Color("#60a5fa"), 0.35);
      this.atmoMat.uniforms.uOpacity.value = 0.48;
      this.graticuleMat.color.copy(muted);
      this.graticuleMat.opacity = 0.12;
    } else {
      this.oceanMat.uniforms.uDayColor.value.set("#e6eef7");
      this.oceanMat.uniforms.uNightColor.value.set("#c5d2e3");
      this.oceanMat.uniforms.uRimColor.value.copy(accent).lerp(new THREE.Color("#93c5fd"), 0.5);
      this.oceanMat.uniforms.uRimStrength.value = 0.32;
      this.dotsMat.uniforms.uDayDot.value.copy(text).lerp(accent, 0.28);
      this.dotsMat.uniforms.uNightDot.value.copy(muted).lerp(text, 0.25);
      this.atmoMat.uniforms.uColor.value.copy(accent).lerp(new THREE.Color("#60a5fa"), 0.4);
      this.atmoMat.uniforms.uOpacity.value = 0.32;
      this.graticuleMat.color.copy(muted);
      this.graticuleMat.opacity = 0.18;
    }
    this.pulseMat.color.copy(accent);
    this.rebuildArcs();
    this.dirty = true;
  }

  setData(sites: GlobeSite[], arcs: GlobeArc[]) {
    this.sites = sites;
    this.rawArcs = arcs;
    this.rebuildArcs();
    this.dirty = true;
  }

  setSelected(key: string | null) {
    this.selectedKey = key;
    this.dirty = true;
  }

  focusSite(lat: number, lon: number, dist = 2.05) {
    this.idleDrift = false;
    this.velLat = 0;
    this.velLon = 0;
    this.targetLat = Math.max(-72, Math.min(72, lat));
    this.targetLon = lon;
    this.targetDist = Math.max(MIN_DIST, Math.min(MAX_DIST, dist));
    if (this.reduced) {
      this.lat = this.targetLat;
      this.lon = this.targetLon;
      this.dist = this.targetDist;
      this.updateCamera();
    }
    this.dirty = true;
  }

  zoomBy(factor: number) {
    this.idleDrift = false;
    this.targetDist = Math.max(MIN_DIST, Math.min(MAX_DIST, this.targetDist * factor));
    if (this.reduced) {
      this.dist = this.targetDist;
      this.updateCamera();
    }
    this.dirty = true;
  }

  resetView() {
    this.focusSite(DEFAULT_LAT, DEFAULT_LON, DEFAULT_DIST);
  }

  private rebuildArcs() {
    for (const child of [...this.arcGroup.children]) {
      this.arcGroup.remove(child);
      if (child instanceof THREE.Line || child instanceof THREE.Points) {
        child.geometry.dispose();
        if (child instanceof THREE.Line) (child.material as THREE.Material).dispose();
      }
    }
    this.arcs = [];
    this.pulses = null;
    this.pulsePos = null;

    const byKey = new Map(this.sites.map(s => [s.key, s]));
    const accent = new THREE.Color(this.theme.accent);
    const muted = new THREE.Color(this.theme.muted);
    let onlineCount = 0;

    this.rawArcs.forEach((a, idx) => {
      const s0 = byKey.get(a.from);
      const s1 = byKey.get(a.to);
      if (!s0 || !s1 || s0.key === s1.key) return;
      if (!s0.visible || !s1.visible) return;

      const p0 = latLonToVec3(s0.lat, s0.lon, GLOBE_R * 1.005);
      const p1 = latLonToVec3(s1.lat, s1.lon, GLOBE_R * 1.005);
      const d = p0.distanceTo(p1);
      if (d < 0.01) return;

      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const lift = GLOBE_R * (1.03 + Math.min(0.42, d * 0.24));
      mid.normalize().multiplyScalar(lift);

      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
      const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(44));
      const ratio = a.total > 0 ? Math.min(1, a.online / a.total) : 0;
      const isOnline = a.online > 0;
      const mat = new THREE.LineBasicMaterial({
        color: isOnline ? accent : muted,
        transparent: true,
        opacity: isOnline ? 0.28 + ratio * 0.56 : 0.16,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      this.arcGroup.add(line);
      this.arcs.push({ curve, line, online: a.online, total: a.total, phase: (idx * 0.27) % 1 });
      if (isOnline) onlineCount++;
    });

    if (onlineCount > 0 && !this.reduced) {
      this.pulsePos = new Float32Array(onlineCount * 3);
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute("position", new THREE.BufferAttribute(this.pulsePos, 3));
      this.pulses = new THREE.Points(pGeo, this.pulseMat);
      this.arcGroup.add(this.pulses);
    }
  }

  private updateCamera() {
    const phi = (90 - this.lat) * DEG;
    const theta = (this.lon + 180) * DEG;
    this.cam.position.set(
      -this.dist * Math.sin(phi) * Math.cos(theta),
      this.dist * Math.cos(phi),
      this.dist * Math.sin(phi) * Math.sin(theta),
    );
    this.cam.lookAt(0, 0, 0);
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.width = w;
    this.height = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.dotsMat.uniforms.uDpr.value = dpr;
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.dirty = true;
  }

  private handleContextLost = () => {
    this.onLost();
  };

  private onPointerDown = (e: PointerEvent) => {
    this.idleDrift = false;
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.lastDrag = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.velLat = 0;
      this.velLon = 0;
    } else if (this.pointers.size === 2) {
      const [a, b] = Array.from(this.pointers.values());
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 2) {
      const [a, b] = Array.from(this.pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist > 4 && d > 4) {
        const factor = this.pinchDist / d;
        this.targetDist = Math.max(MIN_DIST, Math.min(MAX_DIST, this.targetDist * factor));
        this.dirty = true;
      }
      this.pinchDist = d;
      return;
    }

    if (!this.lastDrag) return;
    const now = performance.now();
    const dx = e.clientX - this.lastDrag.x;
    const dy = e.clientY - this.lastDrag.y;
    const dt = Math.max(1, now - this.lastDrag.t) / 16.67;
    const sens = 0.22 * (this.dist / DEFAULT_DIST);
    this.lon -= dx * sens;
    this.lat = Math.max(-72, Math.min(72, this.lat + dy * sens));
    this.targetLon = this.lon;
    this.targetLat = this.lat;
    this.velLon = (-dx * sens) / dt;
    this.velLat = (dy * sens) / dt;
    this.lastDrag = { x: e.clientX, y: e.clientY, t: now };
    this.dirty = true;
  };

  private onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.lastDrag = null;
      this.pinchDist = 0;
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.idleDrift = false;
    const delta = Math.sign(e.deltaY) * Math.min(180, Math.abs(e.deltaY));
    const factor = 1 + delta * 0.0014;
    this.targetDist = Math.max(MIN_DIST, Math.min(MAX_DIST, this.targetDist * factor));
    if (this.reduced) {
      this.dist = this.targetDist;
      this.updateCamera();
    }
    this.dirty = true;
  };

  private bindEvents() {
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("pointercancel", this.onPointerUp);
    el.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private renderPins() {
    const w = this.width;
    const h = this.height;
    this.tmpCamDir.copy(this.cam.position).normalize();

    type Proj = { site: GlobeSite; x: number; y: number };
    const visibleSites: Proj[] = [];
    for (const site of this.sites) {
      const world = latLonToVec3(site.lat, site.lon, GLOBE_R * 1.008);
      // Hide points on the far hemisphere
      if (world.clone().normalize().dot(this.tmpCamDir) < 0.06) continue;
      this.tmpV.copy(world).project(this.cam);
      if (this.tmpV.z > 1) continue;
      const sx = ((this.tmpV.x + 1) / 2) * w;
      const sy = ((1 - this.tmpV.y) / 2) * h;
      if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) continue;
      visibleSites.push({ site, x: sx, y: sy });
    }

    // Cluster pins closer than ~25 px
    const clusters: GlobeCluster[] = [];
    const used = new Uint8Array(visibleSites.length);
    for (let i = 0; i < visibleSites.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const group: Proj[] = [visibleSites[i]];
      for (let j = i + 1; j < visibleSites.length; j++) {
        if (used[j]) continue;
        if (Math.hypot(visibleSites[i].x - visibleSites[j].x, visibleSites[i].y - visibleSites[j].y) < CLUSTER_PX) {
          used[j] = 1;
          group.push(visibleSites[j]);
        }
      }
      const cx = group.reduce((a, p) => a + p.x, 0) / group.length;
      const cy = group.reduce((a, p) => a + p.y, 0) / group.length;
      const id = group.length === 1 ? `s:${group[0].site.key}` : `c:${group.map(p => p.site.key).sort().join(",")}`;
      clusters.push({ id, x: cx, y: cy, sites: group.map(p => p.site) });
    }

    const activeIds = new Set(clusters.map(c => c.id));
    for (const [id, el] of this.pinEls) {
      if (!activeIds.has(id)) {
        el.remove();
        this.pinEls.delete(id);
      }
    }

    for (const cl of clusters) {
      let btn = this.pinEls.get(cl.id);
      const isCluster = cl.sites.length > 1;
      const isSelected = cl.sites.some(s => s.key === this.selectedKey);
      const anyVisible = cl.sites.some(s => s.visible);
      const tone = isCluster
        ? cl.sites.some(s => s.status === "crit") ? "crit"
          : cl.sites.some(s => s.status === "warn") ? "warn"
            : anyVisible ? "ok" : "dim"
        : cl.sites[0].status;

      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.tabIndex = -1;
        this.overlay.appendChild(btn);
        this.pinEls.set(cl.id, btn);
        btn.addEventListener("click", ev => {
          ev.stopPropagation();
          this.idleDrift = false;
          if (cl.sites.length > 1) this.onPickCluster(cl.sites);
          else this.onPickSite(cl.sites[0].key);
        });
      }

      const cls = `wr-gpin ${tone}${isCluster ? " cluster" : ""}${isSelected ? " sel" : ""}`;
      if (btn.className !== cls) btn.className = cls;

      const labelSig = isCluster ? `${cl.sites.length}` : cl.sites[0].name;
      if (btn.dataset.sig !== labelSig) {
        btn.dataset.sig = labelSig;
        btn.textContent = "";
        if (isCluster) {
          const b = document.createElement("span");
          b.className = "wr-gpin-num";
          b.textContent = String(cl.sites.length);
          btn.appendChild(b);
        } else {
          const dot = document.createElement("span");
          dot.className = "wr-gpin-dot";
          const lbl = document.createElement("span");
          lbl.className = "wr-gpin-lbl";
          lbl.textContent = cl.sites[0].name;
          btn.appendChild(dot);
          btn.appendChild(lbl);
        }
      }
      btn.style.transform = `translate3d(${Math.round(cl.x)}px, ${Math.round(cl.y)}px, 0)`;
    }
  }

  private tick = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    if (!this.visible || document.hidden) {
      this.lastFrame = now;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    // Refresh sun position every 60 s
    if (now - this.lastSunUpdate > 60000) {
      this.lastSunUpdate = now;
      const sun = sunDirection(new Date());
      this.oceanMat.uniforms.uSunDir.value.copy(sun);
      this.dotsMat.uniforms.uSunDir.value.copy(sun);
      this.dirty = true;
    }

    // Gentle idle drift until first touch
    if (this.idleDrift && this.pointers.size === 0) {
      this.lon += dt * 3.2;
      this.targetLon = this.lon;
      this.dirty = true;
    }

    // Inertia when not dragging
    if (this.pointers.size === 0 && (Math.abs(this.velLon) > 0.01 || Math.abs(this.velLat) > 0.01)) {
      this.lon += this.velLon * dt * 60;
      this.lat = Math.max(-72, Math.min(72, this.lat + this.velLat * dt * 60));
      this.targetLon = this.lon;
      this.targetLat = this.lat;
      const damp = Math.pow(0.92, dt * 60);
      this.velLon *= damp;
      this.velLat *= damp;
      if (Math.abs(this.velLon) < 0.01) this.velLon = 0;
      if (Math.abs(this.velLat) < 0.01) this.velLat = 0;
      this.dirty = true;
    }

    // Smooth camera focus / zoom
    const ease = this.reduced ? 1 : 1 - Math.pow(0.0015, dt);
    if (Math.abs(this.targetLat - this.lat) > 0.02 || Math.abs(this.targetLon - this.lon) > 0.02 || Math.abs(this.targetDist - this.dist) > 0.002) {
      this.lat += (this.targetLat - this.lat) * ease;
      // Shortest longitude arc
      let dLon = this.targetLon - this.lon;
      while (dLon > 180) dLon -= 360;
      while (dLon < -180) dLon += 360;
      this.lon += dLon * ease;
      this.dist += (this.targetDist - this.dist) * ease;
      this.dirty = true;
    }

    // Animate pulses along online arcs
    if (this.pulses && this.pulsePos && !this.reduced) {
      let idx = 0;
      for (const a of this.arcs) {
        if (a.online <= 0) continue;
        const t = (now * 0.00018 + a.phase) % 1;
        a.curve.getPoint(t, this.tmpV);
        this.pulsePos[idx * 3] = this.tmpV.x;
        this.pulsePos[idx * 3 + 1] = this.tmpV.y;
        this.pulsePos[idx * 3 + 2] = this.tmpV.z;
        idx++;
      }
      (this.pulses.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      this.dirty = true;
    }

    if (!this.dirty) return;
    this.dirty = false;
    this.updateCamera();
    this.renderer.render(this.scene, this.cam);
    this.renderPins();
  };

  start() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();

    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("pointermove", this.onPointerMove);
    el.removeEventListener("pointerup", this.onPointerUp);
    el.removeEventListener("pointercancel", this.onPointerUp);
    el.removeEventListener("wheel", this.onWheel);
    el.removeEventListener("webglcontextlost", this.handleContextLost);

    this.scene.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(m => m?.dispose());
      }
    });
    this.pulseMat.map?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
    this.overlay.remove();
    this.pinEls.clear();
  }
}
