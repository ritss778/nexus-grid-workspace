import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Slider } from "../motion";
import { Icon } from "./bits";
import { usePoll } from "../store";

type ViewMode = "topology" | "campus" | "layers";

interface InfraNode {
  id: string;
  label?: string;
  name?: string;
  kind?: string;
  status?: string;
  up?: boolean;
}
interface InfraSnap {
  score?: number;
  services_up?: number;
  services_total?: number;
  nodes?: InfraNode[];
}

interface CampusSite {
  id: string;
  label: string;
  role: string;
  tz: string;
  lat: number;
  lon: number;
  to: string;
  color: number;
}

const SITES: CampusSite[] = [
  { id: "hq", label: "Head office", role: "Headquarters", tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lat: 25.0, lon: 10.0, to: "/sites", color: 0x2563eb },
  { id: "cloud", label: "NEXUS-GRID Private Cloud", role: "Servers & app infrastructure", tz: "UTC", lat: 48.0, lon: 18.0, to: "/infrastructure", color: 0x6366f1 },
];

const latLonToVec3 = (lat: number, lon: number, r: number): [number, number, number] => {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return [
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta),
  ];
};

const siteTime = (tz: string) => {
  try {
    return new Date().toLocaleTimeString([], { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
};

export default function Interactive3DStudio({ staff }: { staff: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const { data } = usePoll<InfraSnap>(staff ? "/api/infra" : null, 30000);
  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem("ga-st3d-mode") as ViewMode | null;
      if (saved && (staff || saved === "campus")) return saved;
    } catch { /* private */ }
    return staff ? "topology" : "campus";
  });
  const [explode, setExplode] = useState(0);
  const [spin, setSpin] = useState(true);
  const [picked, setPicked] = useState<{ title: string; sub: string; badge: string; tone: "ok" | "warn" | "crit"; to: string } | null>(null);
  const [webglOk, setWebglOk] = useState(true);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const explodeRef = useRef(explode);
  explodeRef.current = explode;
  const spinRef = useRef(spin);
  spinRef.current = spin;
  const nodesRef = useRef<InfraNode[]>([]);
  nodesRef.current = data?.nodes || [];

  const selectMode = (m: ViewMode) => {
    setMode(m);
    setPicked(null);
    try { localStorage.setItem("ga-st3d-mode", m); } catch { /* private */ }
  };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let dead = false;
    let cleanup = () => {};

    (async () => {
      try {
        const THREE = await import("three");
        if (dead || !hostRef.current) return;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
        // touch devices (and the Android app): 1.5x is sharp enough and costs far less GPU time per frame
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches ? 1.5 : 2));
        renderer.setClearColor(0x000000, 0);
        el.innerHTML = "";
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
        camera.position.set(0, 0.5, 5.6);

        // Clean architectural studio lighting
        const amb = new THREE.AmbientLight(0xffffff, 0.85);
        scene.add(amb);
        const dir1 = new THREE.DirectionalLight(0x93c5fd, 1.35);
        dir1.position.set(4, 6, 5);
        scene.add(dir1);
        const dir2 = new THREE.DirectionalLight(0x818cf8, 0.75);
        dir2.position.set(-5, -3, -4);
        scene.add(dir2);

        const root = new THREE.Group();
        scene.add(root);

        // Architectural faceted globe
        const globeGeo = new THREE.IcosahedronGeometry(1.18, 2);
        const globeMat = new THREE.MeshStandardMaterial({
          color: 0x3b82f6,
          roughness: 0.35,
          metalness: 0.18,
          wireframe: true,
          transparent: true,
          opacity: 0.34,
        });
        const globeWire = new THREE.Mesh(globeGeo, globeMat);
        root.add(globeWire);

        const coreGeo = new THREE.SphereGeometry(0.92, 32, 32);
        const coreMat = new THREE.MeshStandardMaterial({
          color: 0x1e3a8a,
          roughness: 0.45,
          metalness: 0.25,
          transparent: true,
          opacity: 0.22,
        });
        const coreSphere = new THREE.Mesh(coreGeo, coreMat);
        root.add(coreSphere);

        // Clean latitude/orbital rings
        const ringMeshes: InstanceType<typeof THREE.LineLoop>[] = [];
        const ringCols = [0x2563eb, 0x059669, 0x6366f1];
        for (let r = 0; r < 3; r++) {
          const pts: InstanceType<typeof THREE.Vector3>[] = [];
          const rad = 1.48 + r * 0.34;
          for (let i = 0; i < 80; i++) {
            const a = (i / 80) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad));
          }
          const rg = new THREE.BufferGeometry().setFromPoints(pts);
          const rm = new THREE.LineBasicMaterial({ color: ringCols[r], transparent: true, opacity: 0.38 });
          const loop = new THREE.LineLoop(rg, rm);
          loop.rotation.x = 0.35 + r * 0.45;
          loop.rotation.z = r * 0.5;
          ringMeshes.push(loop);
          root.add(loop);
        }

        // Interactive node pool (up to 44 live nodes or 4 global office pins)
        const nodeGroup = new THREE.Group();
        root.add(nodeGroup);
        const nodeGeo = new THREE.SphereGeometry(0.082, 18, 18);
        const campusGeo = new THREE.SphereGeometry(0.11, 20, 20);
        const nodeMeshes: InstanceType<typeof THREE.Mesh>[] = [];

        const syncPalette = () => {
          const dark = document.documentElement.dataset.appearance === "dark";
          globeMat.color.setHex(dark ? 0x60a5fa : 0x2563eb);
          globeMat.opacity = dark ? 0.34 : 0.28;
          coreMat.color.setHex(dark ? 0x1d4ed8 : 0x93c5fd);
          coreMat.opacity = dark ? 0.24 : 0.16;
        };
        syncPalette();

        const syncNodes = () => {
          syncPalette();
          if (modeRef.current === "campus") {
            while (nodeMeshes.length < SITES.length) {
              const m = new THREE.Mesh(campusGeo, new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.25, metalness: 0.15 }));
              nodeMeshes.push(m);
              nodeGroup.add(m);
            }
            nodeMeshes.forEach((m, idx) => {
              if (idx >= SITES.length) {
                m.visible = false;
                return;
              }
              const s = SITES[idx];
              m.visible = true;
              m.geometry = campusGeo;
              (m.material as InstanceType<typeof THREE.MeshStandardMaterial>).color.setHex(s.color);
              const bp = latLonToVec3(s.lat, s.lon, 1.32);
              m.userData = {
                basePos: bp,
                title: s.label,
                sub: `${s.role} · Local time ${siteTime(s.tz)}`,
                badge: "Active",
                tone: "ok",
                to: s.to,
              };
            });
            return;
          }

          const list = nodesRef.current.slice(0, 44);
          while (nodeMeshes.length < list.length) {
            const m = new THREE.Mesh(nodeGeo, new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.28, metalness: 0.18 }));
            nodeMeshes.push(m);
            nodeGroup.add(m);
          }
          nodeMeshes.forEach((m, idx) => {
            if (idx >= list.length) {
              m.visible = false;
              return;
            }
            const nd = list[idx];
            m.visible = true;
            m.geometry = nodeGeo;
            const down = nd.up === false || nd.status === "down";
            const warn = nd.status === "warn" || nd.status === "degraded";
            (m.material as InstanceType<typeof THREE.MeshStandardMaterial>).color.setHex(down ? 0xdc2626 : warn ? 0xd97706 : 0x059669);

            let bp: [number, number, number];
            if (modeRef.current === "layers") {
              const layer = idx % 3;
              const angle = (idx / Math.max(1, list.length)) * Math.PI * 6;
              const rad = 1.2 + layer * 0.35;
              bp = [Math.cos(angle) * rad, (layer - 1) * 0.65, Math.sin(angle) * rad];
            } else {
              const phi = Math.acos(1 - (2 * (idx + 0.5)) / Math.max(1, list.length));
              const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
              const rad = 1.48 + (idx % 3) * 0.24;
              bp = [rad * Math.sin(phi) * Math.cos(theta), rad * Math.cos(phi), rad * Math.sin(phi) * Math.sin(theta)];
            }
            m.userData = {
              basePos: bp,
              title: nd.label || nd.name || nd.id,
              sub: `Type: ${nd.kind || "service"}`,
              badge: down ? "Down" : warn ? "Degraded" : "Healthy",
              tone: down ? "crit" : warn ? "warn" : "ok",
              to: "/infrastructure",
            };
          });
        };
        syncNodes();

        // Orbit & Raycast interactions
        let rotY = 0.5;
        let rotX = 0.24;
        let velY = 0;
        let velX = 0;
        let zoom = 5.4;
        let dragging = false;
        let lx = 0;
        let ly = 0;
        let moved = 0;
        const raycaster = new THREE.Raycaster();
        const ptr = new THREE.Vector2();

        const onDown = (e: PointerEvent) => {
          dragging = true;
          moved = 0;
          lx = e.clientX;
          ly = e.clientY;
          el.setPointerCapture?.(e.pointerId);
        };
        const onMove = (e: PointerEvent) => {
          const rect = renderer.domElement.getBoundingClientRect();
          ptr.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
          ptr.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
          if (dragging) {
            const dx = e.clientX - lx;
            const dy = e.clientY - ly;
            moved += Math.abs(dx) + Math.abs(dy);
            lx = e.clientX;
            ly = e.clientY;
            velY = dx * 0.007;
            velX = dy * 0.005;
            rotY += velY;
            rotX = Math.max(-1.1, Math.min(1.1, rotX + velX));
          }
        };
        const onUp = () => {
          if (dragging && moved < 6) {
            raycaster.setFromCamera(ptr, camera);
            const hits = raycaster.intersectObjects(nodeMeshes.filter(m => m.visible), false);
            if (hits.length) {
              const ud = hits[0].object.userData as { title: string; sub: string; badge: string; tone: "ok" | "warn" | "crit"; to: string };
              setPicked({ title: ud.title, sub: ud.sub, badge: ud.badge, tone: ud.tone, to: ud.to });
            }
          }
          dragging = false;
        };
        const onWheel = (e: WheelEvent) => {
          e.preventDefault();
          zoom = Math.max(3.2, Math.min(8.5, zoom + e.deltaY * 0.003));
        };

        el.addEventListener("pointerdown", onDown);
        el.addEventListener("pointermove", onMove);
        el.addEventListener("pointerup", onUp);
        el.addEventListener("wheel", onWheel, { passive: false });

        const resize = () => {
          if (!el) return;
          const rw = Math.max(120, el.clientWidth);
          const rh = Math.max(120, el.clientHeight);
          camera.aspect = rw / rh;
          camera.updateProjectionMatrix();
          renderer.setSize(rw, rh, false);
        };
        resize();
        const ro = new ResizeObserver(resize);
        ro.observe(el);

        let raf = 0;
        let lastSync = 0;
        let prevMode = modeRef.current;
        // render only while the 3D view is on screen: scrolling past it no longer pays for a WebGL frame each refresh
        let onScreen = true;
        const io = new IntersectionObserver(es => { onScreen = !!es[0]?.isIntersecting; }, { rootMargin: "80px" });
        io.observe(el);
        const tick = (now: number) => {
          raf = requestAnimationFrame(tick);
          if (document.hidden || !onScreen) return;
          if (now - lastSync > 1800 || prevMode !== modeRef.current) {
            lastSync = now;
            prevMode = modeRef.current;
            syncNodes();
          }

          if (!dragging) {
            if (spinRef.current) rotY += 0.0024;
            rotY += velY * 0.92;
            velY *= 0.9;
            velX *= 0.9;
          }
          root.rotation.y = rotY;
          root.rotation.x = rotX;
          camera.position.z += (zoom - camera.position.z) * 0.12;

          const ex = explodeRef.current / 100;
          globeWire.scale.setScalar(1 + ex * 0.28);
          coreSphere.scale.setScalar(1 - ex * 0.12);

          ringMeshes.forEach((rg, idx) => {
            rg.rotation.y += 0.0018 * (idx % 2 === 0 ? 1 : -1);
            rg.scale.setScalar(1 + ex * (0.18 + idx * 0.16));
            rg.position.y = ex * (idx - 1) * 0.42;
          });

          nodeMeshes.forEach(m => {
            if (!m.visible || !m.userData.basePos) return;
            const [bx, by, bz] = m.userData.basePos as [number, number, number];
            const tx = bx * (1 + ex * 0.48);
            const ty = by * (1 + ex * 0.65);
            const tz = bz * (1 + ex * 0.48);
            m.position.x += (tx - m.position.x) * 0.12;
            m.position.y += (ty - m.position.y) * 0.12;
            m.position.z += (tz - m.position.z) * 0.12;
          });

          renderer.render(scene, camera);
        };
        raf = requestAnimationFrame(tick);

        cleanup = () => {
          cancelAnimationFrame(raf);
          io.disconnect();
          ro.disconnect();
          el.removeEventListener("pointerdown", onDown);
          el.removeEventListener("pointermove", onMove);
          el.removeEventListener("pointerup", onUp);
          el.removeEventListener("wheel", onWheel);
          globeGeo.dispose();
          globeMat.dispose();
          coreGeo.dispose();
          coreMat.dispose();
          nodeGeo.dispose();
          campusGeo.dispose();
          ringMeshes.forEach(r => { r.geometry.dispose(); (r.material as InstanceType<typeof THREE.Material>).dispose(); });
          renderer.dispose();
        };
      } catch {
        if (!dead) setWebglOk(false);
      }
    })();

    return () => {
      dead = true;
      cleanup();
    };
  }, [staff]);

  return (
    <section className="st-card st-3d-card" aria-label="Interactive 3D Explorer">
      <div className="st-card-head">
        <div>
          <h3>{mode === "campus" ? "Global Offices & Plants (3D)" : "3D Estate Topology"}</h3>
          <p className="st-sub">
            {mode === "campus"
              ? "Drag to rotate · Click any site pin to inspect local time & status"
              : data?.services_up != null
                ? `${data.services_up}/${data.services_total} live endpoints · Drag, zoom or click nodes`
                : "Interactive 3D infrastructure model"}
          </p>
        </div>
        <div className="st-seg">
          {staff && (
            <>
              <button type="button" className={mode === "topology" ? "on" : ""} onClick={() => selectMode("topology")}>Globe</button>
              <button type="button" className={mode === "layers" ? "on" : ""} onClick={() => selectMode("layers")}>Layers</button>
            </>
          )}
          <button type="button" className={mode === "campus" ? "on" : ""} onClick={() => selectMode("campus")}>Offices</button>
        </div>
      </div>

      <div className="st-3d-stage">
        <div ref={hostRef} className="st-3d-canvas" title="Drag to orbit · Scroll to zoom · Click nodes" />
        {!webglOk && (
          <div className="st-3d-fallback">
            <Icon name="network" size={28} />
            <span>3D preview unavailable in this browser</span>
          </div>
        )}
        {picked && (
          <div className="st-3d-inspector">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <b>{picked.title}</b>
                <span className={`st-pill ${picked.tone}`}>{picked.badge}</span>
              </div>
              <small>{picked.sub}</small>
            </div>
            <Link to={picked.to} className="st-btn primary sm">Open</Link>
          </div>
        )}
      </div>

      <div className="st-3d-foot">
        <label className="st-3d-slider">
          <span>Explode layers</span>
          <Slider min={0} max={100} value={explode} formatValue={v => `${v}%`} onChange={e => setExplode(Number(e.target.value))} />
          <span>{explode}%</span>
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="st-btn sm" onClick={() => setSpin(s => !s)}>{spin ? "Pause spin" : "Spin"}</button>
          {staff ? (
            <Link to="/estate3d" className="st-btn primary sm"><Icon name="network" size={13} /> Full 3D</Link>
          ) : (
            <Link to="/sites" className="st-btn primary sm">View Sites</Link>
          )}
        </div>
      </div>
    </section>
  );
}
