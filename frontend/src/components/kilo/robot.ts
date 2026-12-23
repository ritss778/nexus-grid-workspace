// KILO — procedural 3D robot (Three.js, no model files), built to the KILO reference sheets: chibi proportions, brushed-steel
// shell with engraved seams and brass rivets, recessed obsidian LED visor (animated canvas face with scanlines), gold ear pods
// with hydro-blue LED rings, antenna on KILO's right ear, articulated arms with 4-fingered hands, rear vents + sensor panel,
// dark repulsor dome with a layered cyan hover glow, rising particles and a soft floor shadow.
// Every motion is damped or spring-driven, so moods blend smoothly. The loop pauses when hidden; reduced motion calms it down.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type Mood = "idle" | "hover" | "attentive" | "sleepy" | "nerd" | "celebrate" | "tap" | "juggle" | "hat" | "hum" | "dance" | "dizzy" | "think" | "spin" | "peek" | "antenna" | "point";
type Face = "happy" | "joy" | "alert" | "think" | "star" | "wink" | "focus" | "sleep" | "spiral";
type Pose = { sz: number; sx: number; tw: number; ez: number; ex: number; ft: number; wx: number; curl: number; idx: number; thumb: number };
type Arm = { side: number; sh: THREE.Group; up: THREE.Group; el: THREE.Group; fo: THREE.Group; wr: THREE.Group; fingers: THREE.Group[][]; thumb: THREE.Group; p: Pose };

const FACE_OF: Record<Mood, Face> = { idle: "happy", hover: "joy", attentive: "alert", think: "think", celebrate: "star", sleepy: "sleep", nerd: "focus", tap: "happy", juggle: "joy", hat: "happy", hum: "joy", dance: "wink", dizzy: "spiral", spin: "joy", peek: "alert", antenna: "happy", point: "alert" };
const P = (o: Partial<Pose> = {}): Pose => ({ sz: 0.16, sx: 0.08, tw: 0, ez: 0.06, ex: 0.32, ft: 0, wx: 0, curl: 0.35, idx: -1, thumb: 0, ...o });
const damp = (cur: number, tgt: number, k: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-k * dt));
const W = 768, H = 432;                                      // visor canvas (16:9, matches the visor's curved aspect)

function cnv(w: number, h: number) { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")!] as const; }
function rr(x: CanvasRenderingContext2D, X: number, Y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2); x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath();
}
/** fine horizontal brushing: many faint streaks */
function grain(x: CanvasRenderingContext2D, w: number, h: number, n: number, amp: number) {
  for (let i = 0; i < n; i++) { x.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${Math.random() * amp})` : `rgba(0,0,0,${Math.random() * amp})`; x.fillRect(Math.random() * w, Math.random() * h, 30 + Math.random() * w * 0.35, 1 + (Math.random() < 0.15 ? 1 : 0)); }
}

export class KiloRobot {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private root = new THREE.Group(); private body = new THREE.Group(); private head = new THREE.Group();
  private antenna = new THREE.Group(); private antennaTip!: THREE.Mesh; private halo!: THREE.Sprite;
  private arms: Arm[] = [];
  private hat = new THREE.Group(); private tablet = new THREE.Group(); private tabMats: THREE.MeshBasicMaterial[] = []; private tabTex: THREE.Texture[] = [];
  private cubes: THREE.Mesh[] = []; private fx = new THREE.Group();
  private glowMats: THREE.ShaderMaterial[] = []; private thrustDisc!: THREE.MeshStandardMaterial; private shadow!: THREE.Mesh; private floorGlow!: THREE.Mesh;
  private parts!: THREE.Points; private partLife: number[] = [];
  private bounce!: THREE.PointLight;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private face: HTMLCanvasElement; private fc: CanvasRenderingContext2D; private faceTex: THREE.CanvasTexture;
  private canvasTextures: THREE.CanvasTexture[] = [];
  private disposables: { dispose(): void }[] = [];
  private raf = 0; private last = 0; private t = 0; private running = false; private wantRunning = false; private contextLost = false;
  private mood: Mood = "idle"; private moodT = 0;
  private pointer = new THREE.Vector2(0, 0); private eye = new THREE.Vector2(0, 0);
  private blink = 0; private nextBlink = 2; private faceKey = ""; private faceCur: Face = "happy"; private facePrev: Face = "happy"; private faceMix = 1;
  private s = { y: 0, lean: 0, yaw: 0, pitch: 0, roll: 0, spin: 0, scale: 1, hat: 0, tablet: 0, bank: 0 };
  private spring = { sq: 0, sqV: 0, ant: 0, antV: 0, antX: 0, antXV: 0, vy: 0, py: 0, pyaw: 0 };
  private sprites: { m: THREE.Sprite; v: THREE.Vector3; life: number; max: number }[] = [];
  private spriteTex: Record<string, THREE.Texture> = {};
  readonly reduced: boolean;

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.stopLoop();
  };
  private onContextRestored = () => {
    this.contextLost = false;
    this.buildEnv();
    for (const tex of this.canvasTextures) tex.needsUpdate = true;
    this.faceKey = "";
    this.drawFace(0, 0);
    if (this.wantRunning && !document.hidden) this.startLoop();
    else this.renderer.render(this.scene, this.camera);
  };

  constructor(canvas: HTMLCanvasElement, opts: { reduced: boolean }) {
    this.canvas = canvas;
    this.reduced = opts.reduced;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power", premultipliedAlpha: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.setClearColor(0x000000, 0);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.18;
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60); this.camera.position.set(0, 0.86, 8.45); this.camera.lookAt(0, 0.68, 0);

    canvas.addEventListener("webglcontextlost", this.onContextLost, false);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored, false);

    // studio lighting: RoomEnvironment reflections + balanced 3-point lighting (key, fill, rim) + cyan bounce under thruster
    this.buildEnv();
    const key = new THREE.DirectionalLight(0xfffaf0, 2.0); key.position.set(3.2, 4.5, 5.2); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdbeafe, 1.15); fill.position.set(-3.8, 1.5, 4.0); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0x9be2ff, 2.2); rim.position.set(-3.5, 2.8, -3.5); this.scene.add(rim);
    const rim2 = new THREE.DirectionalLight(0xffe8c8, 0.75); rim2.position.set(3.2, 1.2, -3.0); this.scene.add(rim2);
    this.scene.add(new THREE.HemisphereLight(0xf0f6ff, 0x3a4b63, 0.65));
    this.bounce = new THREE.PointLight(0x48d8ff, 2.4, 3.6, 2); this.bounce.position.set(0, -1.05, 0.35); this.root.add(this.bounce);

    // ---------- materials
    const steelOf = (tex: { map: THREE.Texture; bump: THREE.Texture; rough: THREE.Texture }) => this.mat(new THREE.MeshPhysicalMaterial({
      color: 0xffffff, map: tex.map, bumpMap: tex.bump, bumpScale: 0.75, roughnessMap: tex.rough, roughness: 0.52, metalness: 0.72, clearcoat: 0.42, clearcoatRoughness: 0.22 }));
    const steel = steelOf(this.steelTex(512, 256, () => undefined));
    const gold = this.mat(new THREE.MeshPhysicalMaterial({ color: 0xddb962, metalness: 0.82, roughness: 0.24, clearcoat: 0.5, clearcoatRoughness: 0.2 }));
    const gun = this.mat(new THREE.MeshStandardMaterial({ color: 0x38414e, metalness: 0.52, roughness: 0.42 }));
    const led = this.mat(new THREE.MeshStandardMaterial({ color: 0x67e8f9, emissive: 0x38bdf8, emissiveIntensity: 2.6, roughness: 0.28 }));

    // ---------- torso: smooth egg (lathe, front at u = 0.5) with engraved seams painted into its maps
    const prof = new THREE.SplineCurve([[0.44, -0.56], [0.5, -0.5], [0.575, -0.38], [0.612, -0.22], [0.625, -0.05], [0.613, 0.12], [0.58, 0.28], [0.51, 0.42], [0.4, 0.52], [0.24, 0.585], [0.001, 0.6]].map(([a, b]) => new THREE.Vector2(a, b))).getPoints(56);
    const rAt = (y: number) => { for (let i = 1; i < prof.length; i++) if (prof[i].y >= y) { const a = prof[i - 1], b = prof[i], k = (y - a.y) / (b.y - a.y || 1); return a.x + (b.x - a.x) * k; } return 0; };
    const vAt = (y: number) => { for (let i = 1; i < prof.length; i++) if (prof[i].y >= y) { const a = prof[i - 1], b = prof[i]; return (i - 1 + (y - a.y) / (b.y - a.y || 1)) / (prof.length - 1); } return 1; };
    const TW = 1024, TH = 512, ty = (y: number) => (1 - vAt(y)) * TH, tu = (ang: number) => (0.5 + ang / (Math.PI * 2)) * TW;   // ang 0 = front
    const torsoTex = this.steelTex(TW, TH, (x, kind) => {
      const ink = kind === "bump" ? "#000" : "rgba(40,46,56,.75)"; x.strokeStyle = ink; x.fillStyle = ink; x.lineWidth = kind === "bump" ? 4 : 2.5; x.lineJoin = "round";
      // belly shield plate under the badge
      const top = ty(0.02), mid = ty(-0.2), bot = ty(-0.4), a1 = 0.5, a2 = 0.33;
      x.beginPath(); x.moveTo(tu(-a1), top); x.lineTo(tu(a1), top); x.lineTo(tu(a1), mid); x.lineTo(tu(a2), bot); x.lineTo(tu(-a2), bot); x.lineTo(tu(-a1), mid); x.closePath(); x.stroke();
      for (const yy of [-0.47, 0.44]) { x.beginPath(); x.moveTo(0, ty(yy)); x.lineTo(TW, ty(yy)); x.stroke(); }
      // back: centre seam, lower-back panel and two vent grilles (back is at u = 0 / 1)
      for (const X0 of [0, TW]) {
        x.beginPath(); x.moveTo(X0, ty(0.44)); x.lineTo(X0, ty(-0.47)); x.stroke();
        x.beginPath(); x.moveTo(X0 - 150, ty(-0.12)); x.lineTo(X0 + 150, ty(-0.12)); x.stroke();
        if (kind !== "rough") {
          x.fillStyle = kind === "bump" ? "#000" : "#1b2029";
          for (let i = 0; i < 9; i++) { rr(x, X0 - 44 + i * 10, ty(0.38), 5.5, 22, 2.5); x.fill(); }
          for (let i = 0; i < 5; i++) { rr(x, X0 - 36, ty(-0.24) + i * 9, 72, 4.5, 2); x.fill(); }
        }
      }
    });
    const torso = new THREE.Mesh(this.geo(new THREE.LatheGeometry(prof, 72, Math.PI)), steelOf(torsoTex)); this.body.add(torso);
    const onBody = (ang: number, y: number, out = 0) => { const rad = rAt(y) + out; return new THREE.Vector3(Math.sin(ang) * rad, y, Math.cos(ang) * rad); };
    const rivetGeo = this.geo(new THREE.SphereGeometry(0.019, 12, 8));
    for (const [a, y] of [[-0.44, -0.02], [0.44, -0.02], [-0.44, -0.18], [0.44, -0.18], [-0.27, -0.36], [0.27, -0.36]]) { const m = new THREE.Mesh(rivetGeo, gold); m.position.copy(onBody(a, y, 0.004)); this.body.add(m); }
    // chest nameplate: chamfered, curved gold plate + engraved "KILO" + two side rivets
    const plate = this.badgePlate(0.52, 0.2, 0.62); const plateM = new THREE.Mesh(plate, gold);
    const labelGeo = this.geo(this.bent(new THREE.PlaneGeometry(0.46, 0.156, 24, 1), 0.62));
    const label = new THREE.Mesh(labelGeo, this.mat(new THREE.MeshStandardMaterial({ map: this.badgeTex(), metalness: 0.75, roughness: 0.32, transparent: true })));
    const badge = new THREE.Group(); badge.add(plateM, label); label.position.z = 0.028;
    for (const sx of [-1, 1]) { const rv = new THREE.Mesh(rivetGeo, gold); rv.scale.setScalar(0.8); rv.position.set(sx * 0.235, 0, 0.024 - 0.235 * 0.235 / 1.24); badge.add(rv); }
    badge.position.copy(onBody(0, 0.22, 0.0)); badge.rotation.x = -0.16; this.body.add(badge);
    // back sensor "backpack" panel (glowing)
    const sens = new THREE.Group();
    const sFrame = new THREE.Mesh(this.geo(this.bent(new THREE.PlaneGeometry(0.24, 0.12, 16, 1), 0.6)), gun);
    const sGlow = new THREE.Mesh(this.geo(this.bent(new THREE.PlaneGeometry(0.19, 0.075, 16, 1), 0.6)), led); sGlow.position.z = 0.006;
    sens.add(sFrame, sGlow); sens.position.copy(onBody(Math.PI, 0.1, 0.006)); sens.rotation.y = Math.PI; this.body.add(sens);
    // waist rim + dark magnetic repulsor dome + recessed glowing emitter
    const rim3 = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.455, 0.028, 12, 64)), steel); rim3.rotation.x = Math.PI / 2; rim3.position.y = -0.555; this.body.add(rim3);
    const domeP = [[0.445, -0.54], [0.45, -0.6], [0.425, -0.68], [0.36, -0.76], [0.26, -0.81], [0.2, -0.822], [0.19, -0.79], [0.001, -0.79]].map(([a, b]) => new THREE.Vector2(a, b)).reverse();
    this.body.add(new THREE.Mesh(this.geo(new THREE.LatheGeometry(domeP, 64)), this.mat(new THREE.MeshPhysicalMaterial({ color: 0x3c4654, metalness: 0.65, roughness: 0.34, clearcoat: 0.65, clearcoatRoughness: 0.28 }))));
    this.thrustDisc = this.mat(new THREE.MeshStandardMaterial({ color: 0x9ef4ff, emissive: 0x38bdf8, emissiveIntensity: 3.2 }));
    const disc = new THREE.Mesh(this.geo(new THREE.CircleGeometry(0.19, 40)), this.thrustDisc); disc.rotation.x = Math.PI / 2; disc.position.y = -0.795; this.body.add(disc);
    const ring = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.2, 0.016, 10, 48)), led); ring.rotation.x = Math.PI / 2; ring.position.y = -0.815; this.body.add(ring);
    this.hoverGlow();

    // ---------- neck + head
    const neck = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.2, 0.24, 0.2, 32)), gun); neck.position.y = 0.62; this.body.add(neck);
    const collar = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.235, 0.03, 10, 48)), steel); collar.rotation.x = Math.PI / 2; collar.position.y = 0.6; this.body.add(collar);
    const HS = new THREE.Vector3(1.12, 0.96, 1.0);   // big round helmet head (~55% of total height)
    const HU = 1024, HV = 512, hx = (u: number) => u * HU, hy = (v: number) => v * HV;   // sphere UVs: u .25 = front, .75 = back; v 0 = top
    const headTex = this.steelTex(HU, HV, (x, kind) => {
      const ink = kind === "bump" ? "#000" : "rgba(40,46,56,.7)"; x.strokeStyle = ink; x.lineWidth = kind === "bump" ? 4 : 2.5;
      const line = (u1: number, v1: number, u2: number, v2: number) => { x.beginPath(); x.moveTo(hx(u1), hy(v1)); x.lineTo(hx(u2), hy(v2)); x.stroke(); };
      line(0.19, 0.03, 0.19, 0.3); line(0.31, 0.03, 0.31, 0.3);                    // two crown seams down to the visor brow
      line(0.69, 0.03, 0.69, 0.56); line(0.81, 0.03, 0.81, 0.56); line(0.6, 0.56, 0.9, 0.56);   // rear panel
      line(0.5, 0.15, 0.5, 0.85); line(0.0, 0.15, 0.0, 0.85); line(1, 0.15, 1, 0.85);   // side seams behind the ears
      if (kind !== "rough") { x.fillStyle = kind === "bump" ? "#000" : "#1b2029"; for (let i = 0; i < 4; i++) { rr(x, hx(0.725), hy(0.64) + i * 10, hx(0.05), 5, 2.5); x.fill(); } }
    });
    const headM = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.8, 72, 48)), steelOf(headTex)); headM.scale.copy(HS); this.head.add(headM);
    const onHead = (phi: number, th: number, out = 1.005) => new THREE.Vector3(-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th)).multiplyScalar(0.8 * out).multiply(HS);
    for (const d of [-0.2, -0.075, 0.075, 0.2]) { const m = new THREE.Mesh(rivetGeo, gold); m.position.copy(onHead(Math.PI / 2 + d * Math.PI, 0.235 * Math.PI)); this.head.add(m); }
    // visor: metal bezel + recessed glossy obsidian screen; the face is an emissive canvas so it glows crisply
    const bezel = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.803, 64, 32, Math.PI * 0.145, Math.PI * 0.71, Math.PI * 0.265, Math.PI * 0.39)),
      this.mat(new THREE.MeshPhysicalMaterial({ color: 0xeef2f7, metalness: 0.8, roughness: 0.2, clearcoat: 0.85, alphaMap: this.roundMask(256, 160, 56, 5), transparent: true })));
    bezel.scale.copy(HS); bezel.renderOrder = 1; this.head.add(bezel);
    [this.face, this.fc] = cnv(W, H); this.faceTex = new THREE.CanvasTexture(this.face); this.faceTex.colorSpace = THREE.SRGBColorSpace; this.faceTex.anisotropy = 8; this.canvasTextures.push(this.faceTex); this.disposables.push(this.faceTex);
    const screen = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.809, 72, 36, Math.PI * 0.17, Math.PI * 0.66, Math.PI * 0.29, Math.PI * 0.34)),
      this.mat(new THREE.MeshPhysicalMaterial({ color: 0x06101c, metalness: 0.12, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0xffffff, emissiveMap: this.faceTex, emissiveIntensity: 1.4, alphaMap: this.roundMask(W, H, 118, 4), transparent: true })));
    screen.scale.copy(HS); screen.renderOrder = 2; this.head.add(screen);
    // ear pods: gunmetal socket, brushed-gold rim, glowing LED ring, steel cap
    for (const sx of [-1, 1]) {
      const pod = new THREE.Group(); pod.position.set(sx * 0.87, -0.02, -0.02); pod.rotation.y = sx * Math.PI / 2;
      const sock = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.205, 0.225, 0.12, 40)), gun); sock.rotation.x = Math.PI / 2; pod.add(sock);
      const rimG = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.21, 0.06, 18, 56)), gold); rimG.scale.z = 0.86; rimG.position.z = 0.05; pod.add(rimG);
      const ledR = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.132, 0.023, 12, 48)), led); ledR.position.z = 0.086; pod.add(ledR);
      const cap = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.118, 32, 16)), steel); cap.scale.z = 0.38; cap.position.z = 0.08; pod.add(cap);
      this.head.add(pod);
    }
    // antenna on KILO's right ear pod (viewer's left), with spring-damped wobble
    this.antenna.position.set(-0.92, 0.2, -0.02); this.antenna.rotation.z = 0.16;
    const base = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.04, 0.05, 0.07, 16)), gun); this.antenna.add(base);
    const rod = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.014, 0.02, 0.66, 10)), steel); rod.position.y = 0.36; this.antenna.add(rod);
    this.antennaTip = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.064, 20, 14)), led); this.antennaTip.position.y = 0.72; this.antenna.add(this.antennaTip);
    this.halo = new THREE.Sprite(this.mat(new THREE.SpriteMaterial({ map: this.radial("rgba(120,230,255,1)", "rgba(56,189,248,0)"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 })));
    this.halo.scale.setScalar(0.36); this.halo.position.y = 0.72; this.antenna.add(this.halo);
    this.head.add(this.antenna);
    this.head.position.y = 1.28; this.body.add(this.head);

    // ---------- arms (shoulder → upper → elbow → forearm → wrist → 4-fingered hand)
    for (const side of [-1, 1]) this.arms.push(this.buildArm(side, steel, gun));

    // ---------- props: hard hat (G logo), holo tablet (chart / checklist), juggling cubes
    const hatMat = this.mat(new THREE.MeshPhysicalMaterial({ color: 0xf5c021, metalness: 0.05, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 }));
    const dome = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.8, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2)), hatMat); dome.scale.set(1.04, 0.7, 0.98); this.hat.add(dome);
    const ridge = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.56, 0.05, 10, 40, Math.PI)), hatMat); ridge.rotation.y = Math.PI / 2; ridge.scale.set(1, 1, 1); this.hat.add(ridge);
    const brim = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.96, 0.98, 0.04, 48)), hatMat); brim.scale.set(1.04, 1, 1.1); brim.position.set(0, 0.0, 0.06); this.hat.add(brim);
    const gT = this.textTex("G", 128, 128, "#9a7408", "900 96px system-ui, sans-serif");
    const logo = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(0.22, 0.22)), this.mat(new THREE.MeshStandardMaterial({ map: gT, transparent: true, roughness: 0.4 })));
    logo.position.set(0, 0.36, 0.67); logo.rotation.x = -0.62; this.hat.add(logo);
    this.hat.position.set(0, 0.34, 0); this.head.add(this.hat);
    this.tabTex = [this.holoTex("chart"), this.holoTex("list")];
    const tm = this.mat(new THREE.MeshBasicMaterial({ map: this.tabTex[0], transparent: true, opacity: 0.92, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })); this.tabMats.push(tm);
    this.tablet.add(new THREE.Mesh(this.geo(new THREE.PlaneGeometry(0.66, 0.46)), tm)); this.tablet.position.set(0.58, 0.12, 0.72); this.tablet.rotation.set(-0.15, -0.45, 0.05); this.body.add(this.tablet);
    for (const c of [0x67e8f9, 0xf5c021, 0xff6a88]) { const m = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.15, 0.15, 0.15)), this.mat(new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.1, roughness: 0.3 }))); m.visible = false; this.fx.add(m); this.cubes.push(m); }
    this.body.add(this.fx);

    this.root.add(this.body); this.scene.add(this.root);
    for (const k of ["zzz", "star", "check", "coin", "note", "trophy", "spark", "heart"]) this.spriteTex[k] = this.emojiTexture(k);
    this.drawFace(0, 0); this.frame(0.016);
  }

  // ------------------------------------------------------------------ builders
  private buildEnv() {
    if (this.envRT) { try { this.envRT.dispose(); } catch { /* context may be lost */ } this.envRT = null; }
    if (this.pmrem) { try { this.pmrem.dispose(); } catch { /* context may be lost */ } this.pmrem = null; }
    const pm = new THREE.PMREMGenerator(this.renderer);
    pm.compileEquirectangularShader?.();
    const room = new RoomEnvironment();
    const rt = pm.fromScene(room, 0.035);
    this.pmrem = pm;
    this.envRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 1.15;
    (room as unknown as { dispose?: () => void }).dispose?.();
  }
  private mat<T extends THREE.Material>(m: T): T { this.disposables.push(m); return m; }
  private geo<T extends THREE.BufferGeometry>(g: T): T { this.disposables.push(g); return g; }
  private ctex(c: HTMLCanvasElement, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; this.canvasTextures.push(t); this.disposables.push(t); return t; }

  /** brushed stainless maps (albedo, bump, roughness) with optional engraved details painted per map */
  private steelTex(w: number, h: number, paint: (x: CanvasRenderingContext2D, kind: "map" | "bump" | "rough") => void) {
    const [gc, gx] = cnv(w, h); gx.fillStyle = "#808080"; gx.fillRect(0, 0, w, h); grain(gx, w, h, Math.round(w * h / 90), 0.16);
    const make = (kind: "map" | "bump" | "rough") => {
      const [c, x] = cnv(w, h);
      x.fillStyle = kind === "map" ? "#e2e7ee" : kind === "bump" ? "#808080" : "#8c8c8c"; x.fillRect(0, 0, w, h);
      x.globalAlpha = kind === "map" ? 0.2 : kind === "bump" ? 0.5 : 0.45; x.globalCompositeOperation = kind === "map" ? "overlay" : "source-over"; x.drawImage(gc, 0, 0);
      x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
      if (kind === "map") { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(255,255,255,.08)"); g.addColorStop(1, "rgba(0,0,0,.05)"); x.fillStyle = g; x.fillRect(0, 0, w, h); }
      paint(x, kind);
      const t = this.ctex(c, kind === "map"); t.wrapS = THREE.RepeatWrapping; return t;
    };
    return { map: make("map"), bump: make("bump"), rough: make("rough") };
  }
  private roundMask(w: number, h: number, r: number, pad: number) { const [c, x] = cnv(w, h); x.fillStyle = "#000"; x.fillRect(0, 0, w, h); x.fillStyle = "#fff"; rr(x, pad, pad, w - pad * 2, h - pad * 2, r); x.fill(); return this.ctex(c, false); }
  private radial(a: string, b: string) { const [c, x] = cnv(128, 128); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return this.ctex(c); }
  private textTex(text: string, w: number, h: number, fg: string, font: string) { const [c, x] = cnv(w, h); x.fillStyle = fg; x.font = font; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, w / 2, h / 2 + h * 0.04); return this.ctex(c); }
  /** bend a flat geometry around a vertical cylinder of radius R (for parts that sit on the curved torso) */
  private bent<T extends THREE.BufferGeometry>(g: T, R: number): T { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) - x * x / (2 * R)); } g.computeVertexNormals(); return g; }
  private badgePlate(w: number, h: number, R: number) {
    const s = new THREE.Shape(), c = 0.03, x0 = -w / 2, y0 = -h / 2;   // chamfered corners
    s.moveTo(x0 + c, y0); s.lineTo(-x0 - c, y0); s.lineTo(-x0, y0 + c); s.lineTo(-x0, -y0 - c); s.lineTo(-x0 - c, -y0); s.lineTo(x0 + c, -y0); s.lineTo(x0, -y0 - c); s.lineTo(x0, y0 + c); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 3, curveSegments: 4 });
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) - x * x / (2 * R)); } g.computeVertexNormals();
    return this.geo(g);
  }
  private badgeTex() {
    const [c, x] = cnv(640, 204);
    const g = x.createLinearGradient(0, 0, 0, 204); g.addColorStop(0, "#f1d48a"); g.addColorStop(0.5, "#d4af5a"); g.addColorStop(1, "#b28a3a");
    x.fillStyle = g; rr(x, 6, 6, 628, 192, 26); x.fill(); grain(x, 640, 204, 900, 0.12);
    x.strokeStyle = "rgba(90,62,10,.55)"; x.lineWidth = 5; rr(x, 16, 16, 608, 172, 20); x.stroke();
    x.font = "900 150px 'Segoe UI', system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.letterSpacing = "6px";
    x.fillStyle = "rgba(255,240,200,.7)"; x.fillText("KILO", 322, 109);      // engraved highlight
    x.fillStyle = "#262b34"; x.fillText("KILO", 320, 106);
    return this.ctex(c);
  }
  private holoTex(kind: "chart" | "list") {
    const [c, x] = cnv(512, 356);
    x.strokeStyle = "#7fe3ff"; x.lineWidth = 6; rr(x, 6, 6, 500, 344, 30); x.stroke(); x.fillStyle = "rgba(90,215,255,.16)"; x.fill();
    x.fillStyle = "rgba(127,227,255,.5)"; x.fillRect(30, 30, 160, 10); x.fillRect(400, 28, 70, 14);
    if (kind === "chart") {
      [60, 100, 80, 150, 200].forEach((h, i) => { x.fillStyle = i === 4 ? "#f5c021" : "#7fe3ff"; x.fillRect(60 + i * 84, 310 - h, 50, h); });
      x.strokeStyle = "#b8ffb0"; x.lineWidth = 8; x.beginPath(); x.moveTo(60, 250); x.lineTo(180, 200); x.lineTo(280, 215); x.lineTo(450, 90); x.stroke();
    } else for (let i = 0; i < 4; i++) {
      const y = 80 + i * 66; x.strokeStyle = "#7fe3ff"; x.lineWidth = 6; rr(x, 40, y, 44, 44, 8); x.stroke();
      if (i < 2) { x.strokeStyle = "#b8ffb0"; x.lineWidth = 8; x.beginPath(); x.moveTo(48, y + 22); x.lineTo(60, y + 34); x.lineTo(80, y + 8); x.stroke(); }
      x.fillStyle = "rgba(127,227,255,.75)"; x.fillRect(110, y + 16, 320 - i * 40, 12);
    }
    return this.ctex(c);
  }
  private emojiTexture(k: string) {
    const glyph: Record<string, string> = { star: "⭐", check: "✅", coin: "🪙", note: "🎵", trophy: "🏆", spark: "✨", heart: "💙" };
    const [c, x] = cnv(128, 128); x.textAlign = "center"; x.textBaseline = "middle";
    if (k === "zzz") { x.font = "900 96px system-ui"; x.fillStyle = "#6ea8ff"; x.strokeStyle = "#1e3a8a"; x.lineWidth = 7; x.strokeText("Z", 64, 68); x.fillText("Z", 64, 68); }
    else { x.font = "92px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'"; x.fillText(glyph[k], 64, 70); }
    return this.ctex(c);
  }

  /** layered hover glow: two additive gradient cones, rising particles, floor glow and a soft elliptical shadow */
  private hoverGlow() {
    const vs = `varying vec2 vUv; varying float vF; void main(){ vUv = uv; vec3 n = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vF = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`;
    const fs = `uniform vec3 uC; uniform float uI; varying vec2 vUv; varying float vF; void main(){ float a = pow(vUv.y, 2.2) * pow(vF, 1.6) * uI; gl_FragColor = vec4(uC, a); }`;
    for (const [rt, rb, h, col, inten] of [[0.2, 0.5, 0.75, 0x38bdf8, 0.55], [0.13, 0.26, 0.5, 0x9ef4ff, 0.8]] as const) {
      const m = this.mat(new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: { uC: { value: new THREE.Color(col) }, uI: { value: inten } }, transparent: true, depthWrite: false, blending: col === 0x38bdf8 ? THREE.NormalBlending : THREE.AdditiveBlending, side: THREE.DoubleSide }));
      const cone = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(rt, rb, h, 40, 1, true)), m); cone.position.y = -0.81 - h / 2; this.body.add(cone); this.glowMats.push(m);
    }
    const N = 26, pos = new Float32Array(N * 3), col = new Float32Array(N * 3); this.partLife = Array.from({ length: N }, () => Math.random());
    const g = this.geo(new THREE.BufferGeometry()); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.parts = new THREE.Points(g, this.mat(new THREE.PointsMaterial({ size: 0.05, map: this.radial("rgba(255,255,255,1)", "rgba(255,255,255,0)"), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    this.body.add(this.parts);
    this.shadow = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(1.6, 1.6)), this.mat(new THREE.MeshBasicMaterial({ map: this.radial("rgba(30,58,90,.42)", "rgba(30,58,90,0)"), transparent: true, depthWrite: false })));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = -1.62; this.shadow.scale.set(1, 0.55, 1); this.scene.add(this.shadow);
    this.floorGlow = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(1.1, 1.1)), this.mat(new THREE.MeshBasicMaterial({ map: this.radial("rgba(80,210,255,.9)", "rgba(56,189,248,0)"), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    this.floorGlow.rotation.x = -Math.PI / 2; this.floorGlow.position.y = -1.61; this.floorGlow.scale.set(1, 0.5, 1); this.scene.add(this.floorGlow);
  }

  private buildArm(side: number, steel: THREE.Material, gun: THREE.Material): Arm {
    const lathe = (pts: [number, number][]) => this.geo(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 28));
    const sh = new THREE.Group(); sh.position.set(side * 0.6, 0.3, 0); this.body.add(sh);
    sh.add(new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.125, 24, 16)), gun));
    const up = new THREE.Group(); sh.add(up);
    up.add(new THREE.Mesh(lathe([[0.001, -0.33], [0.07, -0.325], [0.093, -0.3], [0.098, -0.18], [0.108, -0.08], [0.095, -0.05], [0.001, -0.045]]), steel));
    const el = new THREE.Group(); el.position.y = -0.35; up.add(el);
    el.add(new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.082, 20, 14)), gun));
    const fo = new THREE.Group(); el.add(fo);
    fo.add(new THREE.Mesh(lathe([[0.001, -0.3], [0.098, -0.295], [0.12, -0.27], [0.112, -0.15], [0.09, -0.06], [0.075, -0.04], [0.001, -0.038]]), steel));
    const cuff = new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.098, 0.02, 8, 28)), gun); cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.3; fo.add(cuff);
    const wr = new THREE.Group(); wr.position.y = -0.33; fo.add(wr);
    wr.add(new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.05, 16, 12)), gun));
    const palm = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.1, 24, 16)), steel); palm.scale.set(0.62, 0.85, 1.0); palm.position.y = -0.085; wr.add(palm);
    const segGeo = this.geo(new THREE.CapsuleGeometry(0.021, 0.04, 4, 10)), segGeo2 = this.geo(new THREE.CapsuleGeometry(0.019, 0.03, 4, 10)), knuckle = this.geo(new THREE.SphereGeometry(0.022, 12, 8));
    const fingers: THREE.Group[][] = [];
    for (const z of [0.052, 0.0, -0.052]) {           // index (front, next to the thumb), middle, ring
      const f1 = new THREE.Group(); f1.position.set(0, -0.155, z); wr.add(f1);
      f1.add(new THREE.Mesh(knuckle, gun)); const a = new THREE.Mesh(segGeo, steel); a.position.y = -0.04; f1.add(a);
      const f2 = new THREE.Group(); f2.position.y = -0.075; f1.add(f2);
      f2.add(new THREE.Mesh(knuckle, gun)); const b = new THREE.Mesh(segGeo2, steel); b.position.y = -0.032; f2.add(b);
      fingers.push([f1, f2]);
    }
    const thumb = new THREE.Group(); thumb.position.set(0, -0.06, 0.075); wr.add(thumb);
    thumb.add(new THREE.Mesh(knuckle, gun)); const tb = new THREE.Mesh(segGeo, steel); tb.position.y = -0.042; thumb.add(tb);
    return { side, sh, up, el, fo, wr, fingers, thumb, p: P() };
  }

  // ------------------------------------------------------------------ face
  private feat(k: Face, a: number, bl: number) {
    const x = this.fc; if (a <= 0.01) return;
    x.save(); x.globalAlpha = a; x.translate(Math.round(this.eye.x), Math.round(this.eye.y)); x.lineCap = "round"; x.lineJoin = "round";
    const L = W * 0.3, R = W * 0.7, ey = H * 0.4, my = H * 0.74, open = 1 - 0.9 * bl;
    const glow = (path: () => void, w: number, fill = false) => {
      x.shadowColor = "#38bdf8"; x.shadowBlur = 40; x.strokeStyle = x.fillStyle = "#38d6f8"; x.lineWidth = w; path(); fill ? x.fill() : x.stroke();
      x.shadowBlur = 0; x.strokeStyle = x.fillStyle = "#c4fbff"; x.lineWidth = w * 0.5; path(); if (fill) { x.globalAlpha = a * 0.55; x.fill(); x.globalAlpha = a; } else x.stroke();
    };
    const arcEye = (ex: number, r: number) => glow(() => { x.beginPath(); x.ellipse(ex, ey + r * 0.45, r, r * 0.95 * open + 2, 0, Math.PI * 1.1, Math.PI * 1.9); }, 34);
    const oval = (ex: number, h = 150, w = 96) => glow(() => { const hh = Math.max(12, h * open); rr(x, ex - w / 2, ey - hh / 2, w, hh, w / 2); }, 0, true);
    const star = (ex: number) => glow(() => { x.beginPath(); for (let i = 0; i < 4; i++) { const t0 = -Math.PI / 2 + i * Math.PI / 2, t1 = t0 + Math.PI / 2; if (!i) x.moveTo(ex + Math.cos(t0) * 72, ey + Math.sin(t0) * 72); x.quadraticCurveTo(ex + Math.cos(t0 + Math.PI / 4) * 12, ey + Math.sin(t0 + Math.PI / 4) * 12, ex + Math.cos(t1) * 72, ey + Math.sin(t1) * 72); } x.closePath(); }, 0, true);
    const smile = (w: number, h: number) => glow(() => { x.beginPath(); x.ellipse(W / 2, my - h * 0.75, w, h, 0, Math.PI * 0.2, Math.PI * 0.8); }, 20);
    const grin = (w: number) => glow(() => { x.beginPath(); x.moveTo(W / 2 - w, my - 26); x.quadraticCurveTo(W / 2, my - 34, W / 2 + w, my - 26); x.quadraticCurveTo(W / 2 + w * 0.9, my + w * 0.85, W / 2, my + w * 0.8); x.quadraticCurveTo(W / 2 - w * 0.9, my + w * 0.85, W / 2 - w, my - 26); x.closePath(); }, 0, true);
    switch (k) {
      case "happy": arcEye(L, 70); arcEye(R, 70); smile(64, 42); break;
      case "joy": arcEye(L, 76); arcEye(R, 76); grin(58); break;
      case "alert": oval(L); oval(R); grin(44); break;
      case "star": star(L); star(R); grin(56); break;
      case "wink": glow(() => { x.beginPath(); x.moveTo(L - 46, ey - 26); x.lineTo(L + 30, ey + 4); x.lineTo(L - 46, ey + 30); }, 26); oval(R); grin(48); break;
      case "sleep": for (const ex of [L, R]) glow(() => { x.beginPath(); x.ellipse(ex, ey - 4, 52, 34, 0, Math.PI * 0.14, Math.PI * 0.86); }, 22); smile(30, 20); break;
      case "focus":
        for (const ex of [L, R]) { glow(() => { rr(x, ex - 48, ey - 13 * open, 96, Math.max(8, 26 * open), 13); }, 0, true); glow(() => { x.beginPath(); x.moveTo(ex - 52, ey - 50 + (ex < W / 2 ? -8 : 8)); x.lineTo(ex + 52, ey - 50 + (ex < W / 2 ? 8 : -8)); }, 12); }
        glow(() => { x.beginPath(); x.moveTo(W / 2 - 34, my); x.quadraticCurveTo(W / 2, my - 8, W / 2 + 34, my + 2); }, 16);
        // holographic glasses overlay
        x.shadowColor = "#67e8f9"; x.shadowBlur = 18; x.strokeStyle = "rgba(165,243,252,.95)"; x.fillStyle = "rgba(103,232,249,.13)"; x.lineWidth = 10;
        for (const ex of [L, R]) { rr(x, ex - 92, ey - 66, 184, 120, 26); x.fill(); x.stroke(); }
        x.beginPath(); x.moveTo(L + 92, ey - 22); x.quadraticCurveTo(W / 2, ey - 44, R - 92, ey - 22); x.stroke(); x.shadowBlur = 0; break;
      case "think": {
        for (let i = 0; i < 8; i++) { const ang = i / 8 * Math.PI * 2 - Math.PI / 2, lit = ((i - this.t * 10) % 8 + 8) % 8 / 8; x.globalAlpha = a * (0.2 + 0.8 * lit); glow(() => { x.beginPath(); x.arc(L + Math.cos(ang) * 42, ey + Math.sin(ang) * 42, 11, 0, Math.PI * 2); }, 0, true); }
        x.globalAlpha = a; oval(R, 92, 70); glow(() => { x.beginPath(); x.moveTo(R - 44, ey - 74); x.quadraticCurveTo(R, ey - 90, R + 44, ey - 70); }, 12);
        glow(() => { x.beginPath(); x.moveTo(W / 2 - 30, my - 4); x.quadraticCurveTo(W / 2, my + 6, W / 2 + 34, my - 14); }, 16); break;
      }
      case "spiral":
        for (const ex of [L, R]) glow(() => { x.beginPath(); for (let q = 0; q < 14; q += 0.2) { const rad = 3 + q * 3.6, aa = q + this.t * 7; x.lineTo(ex + Math.cos(aa) * rad, ey + Math.sin(aa) * rad); } }, 12);
        glow(() => { x.beginPath(); x.moveTo(W / 2 - 50, my); x.quadraticCurveTo(W / 2 - 25, my - 18, W / 2, my); x.quadraticCurveTo(W / 2 + 25, my + 18, W / 2 + 50, my); }, 14); break;
    }
    x.restore();
  }

  private drawFace(bl: number, dt: number) {
    if (this.faceMix < 1) this.faceMix = Math.min(1, this.faceMix + dt / 0.18);
    const anim = this.faceCur === "think" || this.faceCur === "spiral" || this.facePrev === "think" ? Math.floor(this.t * 20) : 0;
    const key = `${this.facePrev}|${this.faceCur}|${this.faceMix.toFixed(2)}|${bl.toFixed(2)}|${Math.round(this.eye.x)}|${Math.round(this.eye.y)}|${anim}`;
    if (key === this.faceKey) return; this.faceKey = key;
    const x = this.fc; x.globalAlpha = 1; x.fillStyle = "#030a14"; x.fillRect(0, 0, W, H);
    const g = x.createRadialGradient(W / 2, H * 0.45, 20, W / 2, H * 0.45, W * 0.65); g.addColorStop(0, "rgba(56,189,248,.2)"); g.addColorStop(0.55, "rgba(18,72,120,.08)"); g.addColorStop(1, "rgba(3,10,20,0)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
    this.feat(this.facePrev, 1 - this.faceMix, bl); this.feat(this.faceCur, this.faceMix, bl);
    x.globalAlpha = 1; x.fillStyle = "rgba(0,0,0,.16)"; for (let y = 0; y < H; y += 4) x.fillRect(0, y, W, 1);   // subtle LED scanlines
    this.faceTex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ public API
  /** Emit a floating sprite (Zzz, stars, coins…) from the robot. */
  puff(kind: string, n = 1) {
    for (let i = 0; i < n; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.spriteTex[kind], transparent: true, depthWrite: false }));
      const z = kind === "zzz"; m.scale.setScalar(z ? 0.36 : 0.4);
      m.position.set((Math.random() - 0.5) * 0.7 + (z ? 0.7 : 0), 2.1 + Math.random() * 0.2, 0.4);
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.6 + (z ? 0.3 : 0), 0.6 + Math.random() * 0.5, 0);
      this.root.add(m); this.sprites.push({ m, v, life: 0, max: z ? 2.4 : 1.8 });
    }
  }
  setPointer(nx: number, ny: number) { this.pointer.set(Math.max(-1.5, Math.min(1.5, nx)), Math.max(-1.5, Math.min(1.5, ny))); }
  /** click: a quick squash-and-stretch */
  poke() { this.spring.sqV += this.reduced ? 1.5 : 5; }
  setMood(m: Mood) {
    if (this.reduced && ["dance", "juggle", "tap", "hum", "spin"].includes(m)) m = "hover";
    if (m === this.mood) return;
    this.mood = m; this.moodT = 0;
    if (m === "celebrate") { this.puff(["trophy", "check", "coin"][Math.floor(Math.random() * 3)]); this.puff("star", 3); }
  }
  get current() { return this.mood; }
  resize(w: number, h: number) { if (!w || !h) return; this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  private startLoop() { if (this.running || this.contextLost) return; this.running = true; this.last = performance.now(); const loop = (now: number) => { if (!this.running || this.contextLost) return; this.raf = requestAnimationFrame(loop); this.frame(Math.max(0, Math.min(0.05, (now - this.last) / 1000))); this.last = now; }; this.raf = requestAnimationFrame(loop); }
  private stopLoop() { this.running = false; cancelAnimationFrame(this.raf); }
  start() { this.wantRunning = true; this.startLoop(); }
  stop() { this.wantRunning = false; this.stopLoop(); }

  // ------------------------------------------------------------------ animation
  private pose(a: Arm, tg: Pose, dt: number) {
    const p = a.p, k = 11, sd = a.side;
    (Object.keys(tg) as (keyof Pose)[]).forEach(key => { p[key] = damp(p[key], tg[key], k, dt); });
    a.sh.rotation.set(-p.sx, 0, sd * p.sz); a.up.rotation.y = sd * p.tw;
    a.el.rotation.set(-p.ex, 0, sd * p.ez); a.fo.rotation.y = sd * p.ft * Math.PI / 2; a.wr.rotation.set(p.wx, 0, 0);
    a.fingers.forEach(([f1, f2], i) => { const c = i === 0 && tg.idx >= 0 ? p.idx : p.curl; f1.rotation.z = -sd * c * 1.35; f2.rotation.z = -sd * c * 1.5; });
    a.thumb.rotation.set(-0.35 - p.thumb * 1.25, 0, -sd * p.curl * 0.5 * (1 - p.thumb));
  }

  private frame(dt: number) {
    if (this.contextLost) return;
    this.t += dt; this.moodT += dt;
    const m = this.mood, s = this.s, t = this.t, mt = this.moodT, R = this.reduced ? 0.25 : 1;
    this.nextBlink -= dt; if (this.nextBlink <= 0) { this.blink = 1; this.nextBlink = 2.4 + Math.random() * 3.6; }
    this.blink = Math.max(0, this.blink - dt * 7); const bl = this.blink > 0.5 ? (1 - this.blink) * 2 : this.blink * 2;

    // organic multi-frequency hover + per-mood targets (KILO's right arm = arms[0], on the viewer's left)
    let y = (Math.sin(t * 1.6) * 0.045 + Math.sin(t * 0.67 + 1) * 0.025) * R, lean = 0, roll = Math.sin(t * 0.9) * 0.025 * R;
    let yaw = -0.2 + this.pointer.x * 0.42, pitch = this.pointer.y * 0.22, scale = 1, spin = 0;
    let L = P(), Rt = P(); this.tabMats[0].map = this.tabTex[0];
    switch (m) {
      case "hover": y += 0.12; roll += 0.13; scale = 1.03; L = P({ sz: 1.15, ez: 1.7, ft: 1, curl: 0.05, wx: Math.sin(t * 9) * 0.45 * R }); break;
      case "attentive": y += 0.08; scale = 1.02; pitch -= 0.04; L = P({ sz: 0.55, sx: 0.35, ex: 0.9, ft: 0.8, curl: 0.12 }); Rt = { ...L }; break;
      case "think": y += 0.05; yaw = 0.05; pitch = -0.16; roll = 0.08; Rt = P({ sz: 0.3, sx: 1.0, tw: -0.55, ex: 2.15, curl: 0.55, idx: 0.1 }); break;
      case "sleepy": y = -0.14 + Math.sin(t * 0.9) * 0.035; pitch = 0.26 + Math.sin(t * 0.9) * 0.06; roll = 0.1; yaw = -0.1;
        L = P({ sz: 0.02, sx: 0.5, tw: -1.05, ex: 1.8, curl: 0.5 }); Rt = { ...L };
        if (Math.floor(mt / 1.1) !== Math.floor((mt - dt) / 1.1)) this.puff("zzz"); break;
      case "nerd": yaw = 0.2; pitch = 0.14; Rt = P({ sz: 0.25, sx: 0.85, tw: -0.3, ex: 0.85, curl: 0.6 }); L = P({ sz: 0.2, sx: 0.4, ex: 0.7 }); break;
      case "tap": { this.tabMats[0].map = this.tabTex[1]; const tap = Math.max(0, Math.sin(mt * 9)); yaw = 0.15; pitch = 0.1;
        Rt = P({ sz: 0.25, sx: 0.85, tw: -0.3, ex: 0.85, curl: 0.6 }); L = P({ sz: 0.15, sx: 0.95 + tap * 0.15, tw: -0.9, ex: 1.0, curl: 1, idx: 0, thumb: 0 }); break; }
      case "celebrate": { const j = Math.max(0, Math.sin(mt * 7)); y += j * 0.42 * R; spin = this.reduced ? 0 : Math.min(1, mt / 1.1) * Math.PI * 2; scale = 1.05;
        if (mt < 1.3) { L = P({ sz: 2.55, ez: 0.25, curl: 1, thumb: 0.2 }); Rt = { ...L }; } else { L = P({ sz: 0.4, sx: 0.65, ex: 1.35, curl: 1, thumb: 1 }); Rt = { ...L }; }
        if (Math.floor(mt / 0.35) !== Math.floor((mt - dt) / 0.35) && mt < 2.2) this.puff(Math.random() < 0.5 ? "star" : "spark"); break; }
      case "juggle": pitch = -0.25; L = P({ sx: 0.6, ex: 1.2 + Math.sin(t * 8) * 0.4, ft: 1, curl: 0.2 }); Rt = P({ sx: 0.6, ex: 1.2 + Math.sin(t * 8 + Math.PI) * 0.4, ft: 1, curl: 0.2 });
        this.cubes.forEach((c, i) => { c.visible = true; const a = t * 4 + (i * Math.PI * 2) / 3; c.position.set(Math.cos(a) * 0.55, 2.25 + Math.abs(Math.sin(a)) * 0.55, 0.5); c.rotation.set(t * 3 + i, t * 2, 0); }); break;
      case "hat": roll = Math.sin(t * 3) * 0.07; L = P({ sz: 0.4, sx: 0.65, ex: 1.35, curl: 1, thumb: 1 }); break;
      case "hum": roll = Math.sin(t * 3) * 0.14 * R; yaw = -0.2 + Math.sin(t * 1.5) * 0.3; if (Math.floor(mt / 0.8) !== Math.floor((mt - dt) / 0.8)) this.puff("note"); break;
      case "dance": y += Math.abs(Math.sin(t * 6)) * 0.16 * R; roll = Math.sin(t * 6) * 0.2 * R + 0.1; lean = Math.sin(t * 3) * 0.08;
        L = P({ sz: 0.9 + Math.sin(t * 6) * 0.5, ez: 0.9, ft: 1, curl: 0.05 }); Rt = P({ sz: 0.9 - Math.sin(t * 6) * 0.5, ez: 0.9, ft: 1, curl: 0.05 });
        if (Math.floor(mt / 0.7) !== Math.floor((mt - dt) / 0.7)) this.puff("note"); break;
      case "dizzy": roll = Math.sin(t * 9) * 0.26 * R; yaw = Math.cos(t * 7) * 0.3 * R; y -= 0.05; L = P({ sz: 0.7, ez: 0.4 }); Rt = { ...L }; break;
      case "spin": spin = Math.min(1, mt / 1.6) * Math.PI * 2; y += Math.sin(Math.min(1, mt / 1.6) * Math.PI) * 0.2; L = P({ sz: 0.8 }); Rt = { ...L }; break;
      case "peek": { const side = Math.sin(mt * 1.4) > 0 ? 1 : -1; lean = 0; roll = side * 0.28; yaw = side * 0.55; break; }
      case "antenna": L = P({ sz: 2.45, ez: 0.75, ft: 1, curl: 0.6, idx: 0.3, wx: Math.sin(t * 7) * 0.2 }); pitch = -0.08; roll = 0.12;
        if (Math.floor(mt / 0.5) !== Math.floor((mt - dt) / 0.5)) this.spring.antV += 3; break;
      case "point": yaw = -0.5; L = P({ sz: 1.45, ez: 0.15, curl: 1, idx: 0, thumb: 0.2, ft: 0.2 }); break;
    }
    if (m !== "juggle") this.cubes.forEach(c => { c.visible = false; });

    // smoothing
    const k = this.reduced ? 5 : 8;
    s.y = damp(s.y, y, k, dt); s.lean = damp(s.lean, lean, k, dt); s.yaw = damp(s.yaw, yaw, 5, dt); s.pitch = damp(s.pitch, pitch, 6, dt); s.roll = damp(s.roll, roll, 6, dt);
    s.scale = damp(s.scale, scale, 8, dt); s.spin = spin ? spin : damp(s.spin % (Math.PI * 2), 0, 6, dt);
    // banking: lean into sideways motion of the yaw
    const yawVel = dt ? (s.yaw - this.spring.pyaw) / dt : 0; this.spring.pyaw = s.yaw; s.bank = damp(s.bank, Math.max(-0.25, Math.min(0.25, -yawVel * 0.12)), 6, dt);
    // springs: squash & stretch, antenna wobble driven by vertical acceleration and turning
    const sp = this.spring, vy = dt ? (s.y - sp.py) / dt : 0, ay = dt ? (vy - sp.vy) / dt : 0; sp.py = s.y; sp.vy = vy;
    sp.sqV += (-170 * sp.sq - 9 * sp.sqV) * dt; sp.sq += sp.sqV * dt;
    sp.antV += (-80 * sp.ant - 4 * sp.antV - ay * 0.06 * R - yawVel * 0.8 * R) * dt; sp.ant = Math.max(-0.5, Math.min(0.5, sp.ant + sp.antV * dt));
    sp.antXV += (-80 * sp.antX - 4 * sp.antXV + ay * 0.04 * R) * dt; sp.antX = Math.max(-0.4, Math.min(0.4, sp.antX + sp.antXV * dt));

    const sq = Math.max(-0.25, Math.min(0.25, sp.sq));
    this.root.position.y = s.y; this.root.scale.set(s.scale * (1 + sq * 0.5), s.scale * (1 - sq), s.scale * (1 + sq * 0.5));
    this.body.rotation.set(s.lean * 0.6, s.spin + s.yaw * 0.4, s.roll * 0.45 + s.bank);
    this.head.rotation.set(s.pitch, s.yaw * 0.6, s.roll * 0.6);
    this.antenna.rotation.set(sp.antX, 0, 0.16 + sp.ant);
    this.pose(this.arms[0], L, dt); this.pose(this.arms[1], Rt, dt);

    // glow, particles, shadow
    const lift = Math.max(0, s.y), pulse = 0.85 + Math.sin(t * 2.4) * 0.12;
    this.glowMats[0].uniforms.uI.value = 0.55 * pulse; this.glowMats[1].uniforms.uI.value = 0.8 * pulse;
    this.thrustDisc.emissiveIntensity = 2.8 + Math.sin(t * 3) * 0.5; this.bounce.intensity = 2 + Math.sin(t * 2.4) * 0.4;
    (this.halo.material as THREE.SpriteMaterial).opacity = 0.55 + Math.sin(t * 4) * 0.2;
    const sh = 1 - lift * 0.45; this.shadow.scale.set(sh, 0.55 * sh, 1); (this.shadow.material as THREE.MeshBasicMaterial).opacity = 1 - lift * 0.8;
    this.floorGlow.scale.set(sh, 0.5 * sh, 1); (this.floorGlow.material as THREE.MeshBasicMaterial).opacity = (0.55 - lift * 0.5) * pulse;
    const pos = this.parts.geometry.attributes.position as THREE.BufferAttribute, col = this.parts.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < this.partLife.length; i++) {
      let l = this.partLife[i] + dt * (0.35 + (i % 5) * 0.06) * (this.reduced ? 0.4 : 1); if (l > 1) l -= 1; this.partLife[i] = l;
      const ang = i * 2.39996, rad = 0.08 + (1 - l) * 0.22 + (i % 3) * 0.04;
      pos.setXYZ(i, Math.cos(ang + t * 0.3) * rad, -1.5 + l * 0.66, Math.sin(ang + t * 0.3) * rad);
      const f = Math.sin(l * Math.PI) * 0.9; col.setXYZ(i, 0.45 * f, 0.85 * f, f);
    }
    pos.needsUpdate = true; col.needsUpdate = true;

    // props
    s.hat = damp(s.hat, m === "hat" ? 1 : 0, 8, dt); s.tablet = damp(s.tablet, m === "nerd" || m === "tap" ? 1 : 0, 7, dt);
    this.hat.visible = s.hat > 0.02; this.hat.position.y = 0.34 + (1 - s.hat) * 0.9; this.hat.scale.setScalar(Math.max(0.01, s.hat));
    this.tablet.visible = s.tablet > 0.02; this.tablet.scale.setScalar(Math.max(0.01, s.tablet)); this.tablet.position.y = 0.12 + Math.sin(t * 2) * 0.03;

    // face: eyes drift toward the cursor, cross-fade between expressions
    const f = FACE_OF[m]; if (f !== this.faceCur) { this.facePrev = this.faceCur; this.faceCur = f; this.faceMix = 0; }
    this.eye.set(damp(this.eye.x, f === "sleep" ? 0 : this.pointer.x * 30, 8, dt), damp(this.eye.y, f === "sleep" ? 0 : this.pointer.y * 18, 8, dt));
    this.drawFace(["happy", "joy", "alert", "focus", "think", "wink"].includes(f) ? bl : 0, dt);

    for (let i = this.sprites.length - 1; i >= 0; i--) {
      const q = this.sprites[i]; q.life += dt; q.m.position.addScaledVector(q.v, dt); q.m.material.opacity = Math.max(0, 1 - q.life / q.max);
      if (q.life >= q.max) { this.root.remove(q.m); q.m.material.dispose(); this.sprites.splice(i, 1); }
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.stop();
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost, false);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored, false);
    for (const q of this.sprites) { this.root.remove(q.m); q.m.material.dispose(); }
    this.sprites = [];
    this.scene.environment = null;
    if (this.envRT) { try { this.envRT.dispose(); } catch { /* already gone */ } this.envRT = null; }
    if (this.pmrem) { try { this.pmrem.dispose(); } catch { /* already gone */ } this.pmrem = null; }
    for (const d of this.disposables) { try { d.dispose(); } catch { /* already gone */ } }
    this.canvasTextures = [];
    this.renderer.dispose();
  }
}
