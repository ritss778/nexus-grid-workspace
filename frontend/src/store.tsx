import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, setCsrf } from "./api";
import type { Me, Prefs, Theme } from "./types";

interface Ctx {
  me: Me;
  prefs: Prefs;
  theme: Theme;
  savePrefs: (p: Partial<Prefs>) => void;
  can: (area: string, need?: "read" | "modify" | "full") => boolean;
  reload: () => Promise<void>;
  toast: (msg: string, action?: { label: string; run: () => void }) => void;
}
const C = createContext<Ctx | null>(null);
export const useApp = () => useContext(C)!;
const RANK = { none: 0, read: 1, modify: 2, full: 3 };

export function AppProvider({ children }: { children: (state: "loading" | "error" | "ok", err?: string) => ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState("");
  const [prefs, setPrefs] = useState<Prefs>({});
  const [msg, setMsg] = useState(""); const [tAct, setTAct] = useState<{ label: string; run: () => void } | null>(null); const tTimer = useRef(0);
  const timer = useRef<number>();

  const reload = useCallback(async () => {
    try {
      const m = await api.get<Me>("/api/me");
      const norm: Me = {
        ...m,
        user: Object.assign({
          username: "", name: "", first_name: "", email: "", title: "", role: "", role_label: "",
          division: "", division_label: "", department: "", department_name: "", superadmin: false, manager: false,
        }, m.user || {}),
        perms: m.perms || {},
        consoles: m.consoles || {},
        cards: m.cards || {},
        layout_source: m.layout_source || {},
        layout: {
          ...(m.layout || {}),
          tabs: m.layout?.tabs || [],
          home_panels: m.layout?.home_panels || [],
        },
        prefs: m.prefs || {},
        home_layout_default: m.home_layout_default && Array.isArray(m.home_layout_default.left) && Array.isArray(m.home_layout_default.right) ? m.home_layout_default : null,
      };
      setCsrf(norm.csrf || "");
      setMe(norm);
      setPrefs(norm.prefs);
      // "Compact card spacing" follows the account to every device (the right-click toggle keeps working on top of it)
      if (typeof norm.prefs.compact === "boolean") {
        document.documentElement.classList.toggle("ga-compact", norm.prefs.compact);
        try { localStorage.setItem("ga-compact", norm.prefs.compact ? "1" : ""); } catch { /* private */ }
      }
    } catch (e) {
      setErr(String((e as Error).message));
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const savePrefs = useCallback((p: Partial<Prefs>) => {
    setPrefs(prev => {
      const next = { ...prev, ...p };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { api.put("/api/me/prefs", { data: next }).catch(() => undefined); }, 400);
      return next;
    });
  }, []);
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(tTimer.current);
  }, []);

  // department / division look first; personal choices on top unless the department locked its look
  const base = me?.layout?.theme || {};
  const theme: Theme = base.lock ? base : { ...base, ...(prefs.theme || {}) };
  // The look (iOS / Android 17, wallpaper, effects, display size) belongs to the dashboard's own modules (control centre).
  // A department / division design only adds its colours, and only when it sets them.
  const src = (me?.layout_source?.theme || {}) as Record<string, string>;
  const deptColour = !!src.accent && !String(src.accent).startsWith("default");
  useEffect(() => {
    const r = document.documentElement;
    if (deptColour && theme.accent) { r.style.setProperty("--accent", theme.accent); r.style.setProperty("--accent2", theme.accent2 || theme.accent); }
    else { r.style.removeProperty("--accent"); r.style.removeProperty("--accent2"); }
    if (base.lock && base.style) { try { const p = JSON.parse(localStorage.getItem("ga-prefs") || "{}"); const want = "a17"; if (p.theme !== want) { p.theme = want; localStorage.setItem("ga-prefs", JSON.stringify(p)); } } catch { /* private */ } }
  }, [deptColour, theme.accent, theme.accent2, base.lock, base.style]);

  const toast = useCallback((m: string, a?: { label: string; run: () => void }) => { setMsg(m); setTAct(a || null); clearTimeout(tTimer.current); tTimer.current = window.setTimeout(() => { setMsg(""); setTAct(null); }, a ? 5200 : 3200); }, []);

  if (!me) return <>{children(err ? "error" : "loading", err)}</>;
  const can = (area: string, need: "read" | "modify" | "full" = "read") => RANK[me.perms?.[area] || "none"] >= RANK[need];
  return (
    <C.Provider value={{ me, prefs, theme, savePrefs, can, reload, toast }}>
      {children("ok")}
      {msg && <div className="toast" role="status">{msg}{tAct && <button className="btn xs" style={{ marginLeft: 10 }} onClick={() => { tAct.run(); setTAct(null); }}>{tAct.label}</button>}</div>}
    </C.Provider>
  );
}

// poll an endpoint while the page is visible
export function usePoll<T>(path: string | null, every = 20000): { data: T | null; error: string; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    const run = () => {
      if (document.hidden) return;
      api.get<T>(path).then(d => { if (alive) { setData(d); setError(""); } }).catch(e => alive && setError(String(e.message)));
    };
    run();
    const t = window.setInterval(run, every);
    const vis = () => { if (!document.hidden) run(); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive = false; window.clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [path, every, n]);
  const refresh = useCallback(() => setN(x => x + 1), []);
  return { data, error, refresh };
}
