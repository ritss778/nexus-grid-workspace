// 3D mode: an optional layer. OFF (the default) loads nothing and changes nothing. ON adds a live 3D estate behind the dashboard
// and switches the card tilt on. Stored per browser (localStorage "ga-3d"). window.GA_3D lets the classic menus show and flip it.
const KEY = "ga-3d";
const html = document.documentElement;
let on = false;
const read = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };

async function apply(v: boolean) {
  if (v) {
    const m = await import("./ambient3d");
    if (!m.startAmbient()) { on = false; try { localStorage.setItem(KEY, "0"); } catch { /* private */ } html.classList.remove("ga-3d"); dispatchEvent(new CustomEvent("ga-3d", { detail: { on: false, failed: true } })); return; }
    html.classList.add("ga-3d"); html.classList.remove("ga-notilt");          // the cards' own 3D tilt comes on with it
  } else {
    html.classList.remove("ga-3d");
    try { (await import("./ambient3d")).stopAmbient(); } catch { /* never started */ }
  }
  dispatchEvent(new CustomEvent("ga-3d", { detail: { on } }));
}
export function install3D() {
  on = read();
  const api = {
    on: () => on,
    set(v: boolean) { on = v; try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* private */ } return apply(v); },
    toggle() { return api.set(!on); },
    scene: (k?: string) => import("./ambient3d").then(m => { if (k) m.setSceneKind(k as "cortex" | "vortex" | "core"); return m.sceneKind(); }),
  };
  (window as unknown as { GA_3D: typeof api }).GA_3D = api;
  if (on) void apply(true);
}
