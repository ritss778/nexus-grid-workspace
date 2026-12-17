// Keyboard: press ? for the cheat sheet; "g" then a letter jumps to a page (g h Home, g c Control Center, g a Alerts, g t Tasks, g d Documents, g i Infrastructure map, g l Logs, g u Automations, g g Guides).
// Ignored while typing in a box, and when a modifier key is held.
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../store";
import { useDialogFocus } from "./ui";
import "./ctxmenu.css";

const GO: Record<string, [string, string, boolean?]> = {
  h: ["/", "Home"], c: ["/control", "Control Center", true], a: ["/alerts", "Alerts", true], t: ["/tasks", "Tasks & boards"], d: ["/documents", "Documents (Word, Excel, PowerPoint)"], i: ["/infrastructure", "Infrastructure map", true],
  l: ["/logs", "Logs", true], u: ["/automations", "Automations & IT desk", true], g: ["/guides", "How-to guides"], k: ["/calendar", "Company calendar"], p: ["/people", "People"], s: ["/status", "Service status"],
};
const ROWS: [string, string][] = [["Ctrl + Space", "Launcher — every page, app and console"], ["Ctrl + K", "Search everything"], ["Ctrl + Shift + C", "Style, wallpaper and quick settings"], ["Right-click", "Context menu (Shift + right-click = browser menu)"],
  ["?", "This cheat sheet"], ["Esc", "Close any window or menu"], ["Shift + M", "Mute the bell"]];

export default function Shortcuts() {
  const nav = useNavigate(), { me } = useApp();
  const [open, setOpen] = useState(false);
  const pend = useRef(0);
  const dlgRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDialogFocus(dlgRef, close, open);
  const staff = !!me.user.superadmin || ["admin", "siteadmin", "viewer"].includes(me.user.role);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || (t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, select, [contenteditable], .xterm, iframe")))) return;
      if (e.key === "?") { e.preventDefault(); setOpen(v => !v); return; }
      if (e.key === "g" && !e.shiftKey) { pend.current = Date.now(); return; }
      if (pend.current && Date.now() - pend.current < 1200) {
        const g = GO[e.key.toLowerCase()]; pend.current = 0;
        if (g && (!g[2] || staff)) { e.preventDefault(); nav(g[0]); }
      }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [nav, staff]);
  if (!open) return null;
  return (
    <div className="ga-sc-bg" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={dlgRef} tabIndex={-1} className="ga-sc" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header><h2>Keyboard shortcuts</h2><button className="btn" onClick={close} aria-label="Close">✕</button></header>
        <div className="ga-sc-cols">
          <section><h3>Everywhere</h3>{ROWS.map(([k, d]) => <div key={k} className="r"><span>{d}</span><kbd>{k}</kbd></div>)}</section>
          <section><h3>Go to… <small>press g, then</small></h3>{Object.entries(GO).filter(([, v]) => !v[2] || staff).map(([k, v]) => <div key={k} className="r"><span>{v[1]}</span><kbd>g {k}</kbd></div>)}</section>
        </div>
      </div>
    </div>
  );
}
