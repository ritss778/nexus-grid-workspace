// My files with tabs: each tab is a full file manager (NAS) or "This device" (the computer you're using). Tabs keep their
// place while you switch, can be reordered by dragging, closed with × / middle-click / Alt+W, opened with + / Alt+T,
// and are remembered on this device.
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";
import Explorer from "./Explorer";
import LocalFiles from "./LocalFiles";

interface Tab { id: string; kind: "nas" | "device"; place?: string; path?: string; label: string }
const KEY = "nexus-files-tabs";
const newId = () => Math.random().toString(36).slice(2, 9);
const first = (): Tab[] => { const u = new URLSearchParams(location.search); return [{ id: newId(), kind: "nas", place: u.get("place") || undefined, path: u.get("path") || undefined, label: "My files" }]; };

export default function Files() {
  const [tabs, setTabs] = useState<Tab[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (Array.isArray(raw) && !new URLSearchParams(location.search).get("place")) {
        const clean = raw.filter((x): x is Tab => !!x && typeof x.id === "string" && (x.kind === "nas" || x.kind === "device") && typeof x.label === "string");
        if (clean.length) return clean;
      }
    } catch { /* ignore */ }
    return first();
  });
  const [act, setAct] = useState(() => tabs[0].id), [menu, setMenu] = useState(false);
  const drag = useRef<string | null>(null);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(tabs)); } catch { /* private */ } }, [tabs]);
  useEffect(() => { if (!tabs.some(t => t.id === act)) setAct(tabs[0]?.id); }, [tabs, act]);
  const add = useCallback((kind: Tab["kind"]) => {
    const t: Tab = { id: newId(), kind, label: kind === "device" ? "This device" : "My files" };
    setTabs(x => [...x, t]);
    setAct(t.id);
    setMenu(false);
  }, []);
  const close = useCallback((id: string) => {
    setTabs(x => {
      if (x.length <= 1) {
        const next: Tab = { id: newId(), kind: "nas", label: "My files" };
        setAct(next.id);
        return [next];
      }
      const i = x.findIndex(t => t.id === id);
      const n = x.filter(t => t.id !== id);
      if (id === act) setAct(n[Math.max(0, i - 1)].id);
      return n;
    });
  }, [act]);
  const upd = useCallback((id: string, w: Partial<Tab>) => setTabs(x => x.map(t => (t.id === id && (t.label !== w.label || t.place !== w.place || t.path !== w.path) ? { ...t, ...w } : t))), []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key.toLowerCase() === "t") { e.preventDefault(); add("nas"); }
      else if (e.key.toLowerCase() === "w") { e.preventDefault(); close(act); }
      else if (/^[1-9]$/.test(e.key)) { const t = tabs[+e.key - 1]; if (t) { e.preventDefault(); setAct(t.id); } }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [act, tabs, add, close]);
  useEffect(() => { if (!menu) return; const h = (e: MouseEvent) => { if (!(e.target as Element).closest?.(".ftab-add-w")) setMenu(false); }; addEventListener("mousedown", h); return () => removeEventListener("mousedown", h); }, [menu]);
  const strip = (
    <div className="ftabs-row">
    <div className="ftabs" role="tablist" aria-label="File tabs">
      {tabs.map((t, i) => (
        <div key={t.id} role="tab" aria-selected={t.id === act} tabIndex={0} draggable title={`${t.label}${i < 9 ? ` · Alt+${i + 1}` : ""}`}
          className={"ftab" + (t.id === act ? " on" : "") + (t.kind === "device" ? " dev" : "")}
          onClick={() => setAct(t.id)} onAuxClick={e => { if (e.button === 1) { e.preventDefault(); close(t.id); } }} onKeyDown={e => e.key === "Enter" && setAct(t.id)}
          onDragStart={() => (drag.current = t.id)} onDragOver={e => e.preventDefault()}
          onDrop={() => { const from = drag.current; drag.current = null; if (!from || from === t.id) return; setTabs(x => { const a = [...x], fi = a.findIndex(y => y.id === from), ti = a.findIndex(y => y.id === t.id); const [m] = a.splice(fi, 1); a.splice(ti, 0, m); return a; }); }}>
          <Icon name={t.kind === "device" ? "laptop" : "folder"} size={14} /><span>{t.label}</span>
          <button className="ftab-x" aria-label={`Close ${t.label}`} onClick={e => { e.stopPropagation(); close(t.id); }}><Icon name="x" size={11} /></button>
        </div>))}
    </div>
      <div className="ftab-add-w">
        <button className="ftab-add" onClick={() => setMenu(m => !m)} aria-label="New tab (Alt+T)" title="New tab (Alt+T)"><Icon name="plus" size={15} /></button>
        {menu && <div className="ftab-menu glass anim-pop" role="menu">
          <button onClick={() => add("nas")}><Icon name="hard-drive" size={15} /><span><b>Company files (NAS)</b><small>your folders on the office NAS</small></span></button>
          <button onClick={() => add("device")}><Icon name="laptop" size={15} /><span><b>This device</b><small>drives and folders on the computer you're using</small></span></button>
        </div>}
      </div>
    </div>
  );
  return (
    <div className="ftabs-page">
      {strip}
      {tabs.map(t => (
        <div key={t.id} className="ftab-body" hidden={t.id !== act}>
          {t.kind === "nas"
            ? <Explorer onDevice={() => add("device")} active={t.id === act} initPlace={t.place} initPath={t.path} onWhere={w => upd(t.id, { place: w.place, path: w.path, label: w.label })} />
            : <div className="page fx"><PageHeader title="This device" sub="The files on the computer you're using — next to your NAS folders. Pick a drive or folder; send files to the NAS when you need them there." icon="laptop" color={["#64d2ff", "#5e5ce6"]} />
                <LocalFiles onWhere={w => upd(t.id, { label: w.label })} /></div>}
        </div>))}
    </div>
  );
}
