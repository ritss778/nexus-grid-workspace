// Documents — start a new Word, Excel or PowerPoint file, or pick up where you left off. Files live in your folders on the NAS ("My files"); the editors run on the company's own document server.
import { useEffect, useState } from "react";
import { warmOffice } from "../lib/officeWarm";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";
import "./office.css";

type Place = { key: string; label: string; writable: boolean };
type Rec = { place: string; path: string; name: string; t: number };
const APPS: { id: "word" | "excel" | "powerpoint"; name: string; sub: string; c: string; icon: string; ext: string }[] = [
  { id: "word", name: "Word", sub: "Letters, reports and forms", c: "#2b7cd3", icon: "file-text", ext: "docx" },
  { id: "excel", name: "Excel", sub: "Spreadsheets, budgets and lists", c: "#21a366", icon: "layout-grid", ext: "xlsx" },
  { id: "powerpoint", name: "PowerPoint", sub: "Presentations and slides", c: "#d35230", icon: "layers", ext: "pptx" },
];
const extOf = (n: string) => (n.split(".").pop() || "").toLowerCase();
const appOf = (n: string) => ["xls", "xlsx", "xlsm", "ods", "csv"].includes(extOf(n)) ? APPS[1] : ["ppt", "pptx", "ppsx", "pptm", "odp"].includes(extOf(n)) ? APPS[2] : APPS[0];

export default function Documents() {
  const nav = useNavigate(), [sp, setSp] = useSearchParams();
  const [places, setPlaces] = useState<Place[]>([]), [recent, setRecent] = useState<Rec[]>([]), [dlg, setDlg] = useState<(typeof APPS)[number] | null>(null);
  const [name, setName] = useState(""), [place, setPlace] = useState(""), [folder, setFolder] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/files/api/places", { credentials: "same-origin" })
      .then(r => {
        if (r.status === 401 && !location.pathname.startsWith("/signin")) {
          location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
          throw new Error("Not signed in");
        }
        if (!r.ok) throw new Error(r.statusText);
        return r.json();
      })
      .then(d => { if (!alive) return; const w = (d.places || []).filter((p: Place) => p.writable); setPlaces(w); setPlace(w[0]?.key || ""); })
      .catch(e => { if (alive) setErr((e as Error).message); });
    try { setRecent(JSON.parse(localStorage.getItem("ga-office-recent") || "[]")); } catch { /* none */ }
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!dlg) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [dlg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => { warmOffice(); }, 1200); return () => clearTimeout(t); }, []);
  useEffect(() => { const n = sp.get("new"); const a = APPS.find(x => x.id === n); if (a) { setDlg(a); setName(""); setErr(""); } }, [sp]);
  const close = () => { setDlg(null); if (sp.get("new")) setSp({}); };
  const create = async () => {
    if (!dlg) return; setBusy(true); setErr("");
    try { const r = await api.post<{ place: string; path: string }>("/api/office/new", { place, path: folder, name: name.trim() || "Untitled", kind: dlg.id }); nav(`/doc?place=${encodeURIComponent(r.place)}&path=${encodeURIComponent(r.path)}&mode=edit`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="page od">
      <PageHeader title="Documents" sub="Word, Excel and PowerPoint files — made and opened right here, saved in your folders." icon="file-text" color={["#2b7cd3", "#21a366"]} actions={<button className="btn" onClick={() => nav("/explorer")}>Open My files</button>} />
      <div className="od-tiles">{APPS.map(a => <button key={a.id} className="od-tile" style={{ ["--c" as string]: a.c }} onClick={() => { setDlg(a); setName(""); setErr(""); }}><i><Icon name={a.icon} size={34} /></i><b>New {a.name} file</b><small>{a.sub}</small></button>)}</div>
      <section className="panel glass"><header><h2>Recent</h2><small>opened on this device</small></header>
        {recent.length ? <div className="od-list">{recent.map(r => { const a = appOf(r.name); return <button key={r.place + r.path} className="od-row" style={{ ["--c" as string]: a.c }} onClick={() => nav(`/doc?place=${encodeURIComponent(r.place)}&path=${encodeURIComponent(r.path)}&mode=view`)}>
          <i><Icon name={a.icon} size={18} /></i><span><b>{r.name}</b><small>{r.path.includes("/") ? r.path.slice(0, r.path.lastIndexOf("/")) : "top folder"}</small></span><em>{a.name}</em></button>; })}</div>
          : <p className="faint">Nothing yet. Open a Word, Excel or PowerPoint file from My files — or start a new one above.</p>}</section>
      {dlg && <div className="ql-bg" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}><div className="ql-dlg" role="dialog" aria-modal="true" aria-label={`New ${dlg.name} file`}>
        <h3>New {dlg.name} file</h3>
        <label>Name<input autoFocus value={name} maxLength={100} placeholder={`e.g. Monthly report.${dlg.ext}`} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") create(); }} /></label>
        <label>Where<select value={place} onChange={e => setPlace(e.target.value)}>{places.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
        <label>Folder <small>(optional, e.g. Reports/2026)</small><input value={folder} maxLength={200} onChange={e => setFolder(e.target.value)} /></label>
        {!places.length && <p className="bad">You have no folder you can save to.</p>}{err && <p className="bad">{err}</p>}
        <div className="ql-row"><span style={{ flex: 1 }} /><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={busy || !place} onClick={create}>{busy ? "Creating…" : "Create and open"}</button></div></div></div>}
    </div>
  );
}
