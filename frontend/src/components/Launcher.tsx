// Launcher — a full-screen "start menu" for the whole dashboard: every page, app and control centre as a detailed card, grouped by what people want to do,
// with search, pins, recents and live status from the Ecosystem page. Opens from the Launcher button, the sidebar's expand button or Ctrl+Space.
import { IconPicker } from "../icons/IconMenu";
import NexusMark from "../icons/NexusMark";
import AppIcon from "../icons/AppIcon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "./bits";
import "./launcher.css";

export type LApp = { id: string; title: string; url: string; cat: string; color: string; desc: string; icon: string; admin?: boolean };
export type LItem = { id?: string; sep?: string; label?: string; icon?: string; c?: string; tip?: string; n?: number | string };
export type LConsole = { key: string; title: string; sub: string; icon: string; color: string[]; group: string };
type Card = { id: string; label: string; tip: string; cat: string; svg?: string; icon?: string; c1: string; c2: string; kind: "Page" | "Window" | "Console"; up: boolean | null };
type Eco = { apps: { route: string; up: boolean | null }[] };

// the launcher's own, finer grouping (by what you want to do); anything unknown keeps the sidebar heading it already had
const CAT: Record<string, string> = {};
const put = (cat: string, ...labels: string[]) => labels.forEach(l => { CAT[l] = cat; });
put("Work & productivity", "Ticket system", "Remote desktops", "Vault", "My files", "Downloads", "Tasks & boards", "Notes & focus", "Today", "Room booking", "Leave planner", "Visitors", "PDF tools", "File converter", "Word", "Excel", "PowerPoint", "Translate", "App centre");
put("Company life", "Inbox", "Announcements", "Company calendar", "Polls", "Shout-outs", "Suggestion box", "Birthdays", "Company links");
put("People & places", "People", "Sites & plants", "Onboarding", "Leaving", "Asset confirmation", "Mobile billing", "My equipment", "My phone bill");
put("Knowledge & AI", "Ask the assistant", "How to", "Wiki", "Policies", "Help");
put("Monitoring & operations", "Service status", "Phone alerts", "Infrastructure map", "Ecosystem", "Incidents", "Reliability & backups", "Devices", "Internet speed", "Automations", "Maintenance", "Runbooks", "Estate report", "IT checklist", "Capacity planner", "Logs", "CCTV Live");
put("IT tools", "IT toolbox", "Server admin", "Single sign-on", "API gateway", "Workflows (n8n)");
put("Manage the dashboard", "Permissions", "Department designs", "People & access", "Sessions & audit");
const ORDER = ["Work & productivity", "Company life", "People & places", "Knowledge & AI", "Monitoring & operations", "IT tools"];
const CGROUP: Record<string, string> = { people: "Identity & access", devices: "Devices & endpoints", infra: "Servers & storage", network: "Network", content: "Office services" };
const norm = (id: string) => id.replace(/^ext:/, "");
const read = (k: string): string[] => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
const write = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export default function Launcher({ items, consoles, apps = [], inline = false, onGo, onClose }: { items: LItem[]; consoles: LConsole[]; apps?: LApp[]; inline?: boolean; onGo: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState(""), [cat, setCat] = useState("all"), [pins, setPins] = useState(() => read("ga-lx-pins")), [rec, setRec] = useState(() => read("ga-lx-recent")), [cur, setCur] = useState(0), [eco, setEco] = useState<Record<string, boolean | null>>({});
  const inp = useRef<HTMLInputElement>(null), grid = useRef<HTMLDivElement>(null);
  const [editIcons, setEditIcons] = useState(false), [picking, setPicking] = useState<Card | null>(null);
  useEffect(() => { if (!inline) inp.current?.focus(); api.get<Eco>("/api/ecosystem/overview").then(d => setEco(Object.fromEntries(d.apps.map(a => [norm(a.route), a.up])))).catch(() => { }); }, []);

  const cards = useMemo<Card[]>(() => {
    const out: Card[] = []; let sec = "";
    for (const x of items) {
      if (x.sep !== undefined) { sec = x.sep; continue; }
      if (!x.id || !x.label || x.id === "/" || x.id === "/control" || x.id.startsWith("cg:")) continue;
      const [c1, c2] = (x.c || "#64d2ff,#5e5ce6").split(",");
      out.push({ id: x.id, label: x.label, tip: x.tip || "", cat: CAT[x.label] || sec || "More", svg: x.icon, c1, c2: c2 || c1, kind: /^(ext:|win:)/.test(x.id) ? "Window" : "Page", up: null });
    }
    const have = new Set(out.map(c => norm(c.id)));
    const WCAT: Record<string, string> = { Office: "Work & productivity", Monitoring: "Monitoring & operations", Automation: "IT tools" };
    for (const a of apps) { if (have.has(a.url) || have.has(a.url.replace(/\/$/, ""))) continue; const [c1, c2] = a.color.split(","); out.push({ id: "ext:" + a.url, label: a.title, tip: a.desc, cat: WCAT[a.cat] || "Web apps · " + a.cat, icon: a.icon, c1, c2: c2 || c1, kind: "Window", up: null }); }
    for (const c of consoles) out.push({ id: "/consoles/" + c.key, label: c.title, tip: c.sub, cat: "Control centres · " + (CGROUP[c.group] || "Other"), icon: c.icon, c1: c.color[0], c2: c.color[1] || c.color[0], kind: "Console", up: null });
    return out.map(c => ({ ...c, up: eco[norm(c.id)] ?? null }));
  }, [items, consoles, apps, eco]);

  const cats = useMemo(() => { const m = new Map<string, number>(); cards.forEach(c => m.set(c.cat, (m.get(c.cat) || 0) + 1)); const k = [...m.keys()].sort((a, b) => { const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b); return (ia < 0 ? 50 : ia) - (ib < 0 ? 50 : ib) || a.localeCompare(b); }); return k.map(x => [x, m.get(x)!] as [string, number]); }, [cards]);
  const byId = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards]);
  const ql = q.trim().toLowerCase();
  const match = (c: Card) => !ql || ql.split(/\s+/).every(t => (c.label + " " + c.tip + " " + c.cat + " " + c.kind).toLowerCase().includes(t));
  const sections: [string, Card[]][] = useMemo(() => {
    if (ql) return [["Results", cards.filter(match)]];
    if (cat === "pins") return [["Pinned", pins.map(i => byId.get(i)).filter(Boolean) as Card[]]];
    if (cat === "recent") return [["Recently opened", rec.map(i => byId.get(i)).filter(Boolean) as Card[]]];
    if (cat !== "all") return [[cat, cards.filter(c => c.cat === cat)]];
    const s: [string, Card[]][] = [];
    const p = pins.map(i => byId.get(i)).filter(Boolean) as Card[], r = rec.filter(i => !pins.includes(i)).slice(0, 6).map(i => byId.get(i)).filter(Boolean) as Card[];
    if (p.length) s.push(["Pinned", p]); if (r.length) s.push(["Recently opened", r]);
    cats.forEach(([k]) => s.push([k, cards.filter(c => c.cat === k)]));
    return s;
  }, [ql, cat, cards, pins, rec, cats, byId]);                  // eslint-disable-line react-hooks/exhaustive-deps
  const flat = sections.flatMap(([, l]) => l);
  useEffect(() => setCur(0), [q, cat]);

  const open = useCallback((c: Card) => {
    setRec(prev => {
      const r = [c.id, ...prev.filter(x => x !== c.id)].slice(0, 12);
      write("ga-lx-recent", r);
      return r;
    });
    onGo(c.id);
    onClose();
  }, [onGo, onClose]);
  const pin = useCallback((c: Card) => {
    setPins(prev => {
      const p = prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id];
      write("ga-lx-pins", p);
      return p;
    });
  }, []);
  useEffect(() => {
    if (inline) return;
    const h = (e: KeyboardEvent) => {
      if (picking) return;                       // the icon picker has the keyboard
      if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else onClose(); return; }
      const inSearch = document.activeElement === inp.current && !!q;
      const cols = Math.max(1, Math.floor((grid.current?.clientWidth || 800) / 270));
      const mv = (d: number) => { e.preventDefault(); setCur(i => Math.min(Math.max(i + d, 0), Math.max(flat.length - 1, 0))); };
      if (e.key === "ArrowRight" && !inSearch) mv(1);
      else if (e.key === "ArrowLeft" && !inSearch) mv(-1);
      else if (e.key === "ArrowDown") mv(cols);
      else if (e.key === "ArrowUp") mv(-cols);
      else if (e.key === "Enter" && flat[cur]) { e.preventDefault(); if (editIcons) setPicking(flat[cur]); else open(flat[cur]); }
      else if (e.key.toLowerCase() === "p" && e.altKey && flat[cur]) { e.preventDefault(); pin(flat[cur]); }
    };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [inline, q, flat, cur, onClose, open, pin, picking, editIcons]);
  useEffect(() => { grid.current?.querySelector(".lx-card.cur")?.scrollIntoView({ block: "nearest" }); }, [cur]);

  let n = -1;
  const card = (c: Card) => { n++; const i = n; return (
    <button key={c.id} className={`lx-card ${i === cur ? "cur" : ""}`} style={{ ["--c1" as string]: c.c1, ["--c2" as string]: c.c2 }} onClick={() => editIcons ? setPicking(c) : open(c)} onMouseMove={() => i !== cur && setCur(i)}>
      <AppIcon className="lx-ic" id={c.id} label={c.label} icon={c.svg || c.icon || "grid"} hue={c.c1} size={54} />
      <span className="lx-txt"><b>{c.label}{c.up !== null && <em className={`lx-dot ${c.up ? "up" : "down"}`} title={c.up ? "Running" : "Not answering"} />}</b><small>{c.tip || c.cat}</small></span>
      <span className="lx-meta"><u>{c.kind}</u><span role="button" tabIndex={0} className={`lx-pin ${pins.includes(c.id) ? "on" : ""}`} title={pins.includes(c.id) ? "Unpin" : "Pin to the top"} onClick={e => { e.stopPropagation(); pin(c); }} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pin(c); } }}><Icon name="star" size={13} /></span></span>
    </button>); };

  return (
    <div className={`lx ${inline ? "inline" : ""} ${editIcons ? "ic-edit" : ""}`} role={inline ? undefined : "dialog"} aria-modal={inline ? undefined : true} aria-label="Launcher">
      {!inline && <div className="lx-back" onClick={onClose} />}
      <div className="lx-panel">
        <header className="lx-top">
          <div className="lx-brand"><NexusMark size={34} /><b>{inline ? "Apps" : "Launcher"}</b></div>
          <button type="button" className={`btn sm lx-editic ${editIcons ? "primary" : ""}`} aria-pressed={editIcons} onClick={() => setEditIcons(v => !v)} title="Choose the icon for any app"><Icon name={editIcons ? "check" : "pencil"} size={14} />{editIcons ? "Done" : "Edit icons"}</button>
          <label className="lx-search"><Icon name="search" size={18} /><input ref={inp} value={q} onChange={e => setQ(e.target.value)} placeholder="Search every app, page and control centre…" aria-label="Search the launcher" /></label>
          {!inline && <button className="lx-x" onClick={onClose} aria-label="Close the launcher"><Icon name="x" size={18} /></button>}
        </header>
        <div className="lx-body">
          <nav className="lx-rail" aria-label="Categories">
            {([["all", "Everything", cards.length], ["pins", "Pinned", pins.filter(i => byId.has(i)).length], ["recent", "Recent", rec.filter(i => byId.has(i)).length]] as [string, string, number][]).map(([k, l, c]) => <button key={k} className={cat === k && !ql ? "on" : ""} onClick={() => { setQ(""); setCat(k); }}>{l}<small>{c}</small></button>)}
            <h3>Categories</h3>
            {cats.map(([k, c]) => <button key={k} className={cat === k && !ql ? "on" : ""} onClick={() => { setQ(""); setCat(k); }}>{k.replace("Control centres · ", "")}<small>{c}</small></button>)}
          </nav>
          <main className="lx-main" ref={grid}>
            {sections.map(([title, list]) => list.length > 0 && <section key={title}><h2>{title}<small>{list.length}</small></h2><div className="lx-grid">{list.map(card)}</div></section>)}
            {!flat.length && <p className="lx-empty">Nothing matches. Try another word — or press Esc.</p>}
          </main>
        </div>
        {!inline && <footer className="lx-foot"><span>↑ ↓ ← → move</span><span>Enter open</span><span>Alt+P pin</span><span>Esc close</span></footer>}
      </div>
      {picking && <IconPicker id={picking.id} label={picking.label} icon={picking.svg || picking.icon || "grid"} hue={picking.c1} onClose={() => setPicking(null)} />}
    </div>
  );
}
