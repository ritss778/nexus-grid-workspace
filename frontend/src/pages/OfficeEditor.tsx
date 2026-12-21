// Office editor — opens a Word, Excel or PowerPoint file from My files inside the dashboard (back end: backend/app/office.py, editors: the company's own document server at /office/).
// View-first: files open read-only; "Edit" re-opens the same file for editing where you are allowed to write. Saves go straight back to the file.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Skeleton } from "../components/ui";
import "./office.css";

declare global { interface Window { DocsAPI?: { DocEditor: new (id: string, cfg: unknown) => { destroyEditor?: () => void } } } }
type Opened = { config: Record<string, unknown>; name: string; ext: string; kind: string; can_edit: boolean; mode: "view" | "edit"; server: string };
const APP: Record<string, [string, string]> = { word: ["Word", "#2b7cd3"], cell: ["Excel", "#21a366"], slide: ["PowerPoint", "#d35230"], pdf: ["PDF", "#e5484d"] };
const ICON: Record<string, string> = { word: "file-text", cell: "layout-grid", slide: "layers", pdf: "file" };
export const rememberDoc = (d: { place: string; path: string; name: string }) => { try { const l = JSON.parse(localStorage.getItem("ga-office-recent") || "[]").filter((x: { place: string; path: string }) => !(x.place === d.place && x.path === d.path)); localStorage.setItem("ga-office-recent", JSON.stringify([{ ...d, t: Date.now() }, ...l].slice(0, 12))); } catch { /* private mode */ } };

function load(src: string) { return new Promise<void>((ok, bad) => { if (window.DocsAPI) return ok(); const s = document.createElement("script"); s.src = src; s.onload = () => ok(); s.onerror = () => bad(new Error("The editors could not be loaded.")); document.head.appendChild(s); }); }

export default function OfficeEditor() {
  const [sp] = useSearchParams(), nav = useNavigate();
  const policy = Number(sp.get("policy")) || 0;
  const place = sp.get("place") || "", path = sp.get("path") || "", mode = sp.get("mode") === "edit" ? "edit" : "view";
  const [info, setInfo] = useState<Opened | null>(null), [err, setErr] = useState(""), [ready, setReady] = useState(false);
  const ed = useRef<{ destroyEditor?: () => void } | null>(null);
  useEffect(() => {
    let dead = false; setInfo(null); setErr(""); setReady(false);
    (async () => {
      try {
        const o = policy ? await api.post<Opened>("/api/office/open-policy", { id: policy }) : await api.post<Opened>("/api/office/open", { place, path, mode });
        if (dead) return;
        if (!o || !o.server) throw new Error("Opening Word, Excel and PowerPoint files here needs a document server (ONLYOFFICE). Connect it in nexus-setup → Office documents in the browser.");
        setInfo(o); if (!policy) rememberDoc({ place, path, name: o.name });
        await load(o.server + "/web-apps/apps/api/documents/api.js");
        if (dead || !window.DocsAPI) return;
        ed.current = new window.DocsAPI.DocEditor("oo-editor", { ...o.config, events: { onAppReady: () => { if (!dead) setReady(true); }, onError: (e: { data?: { errorDescription?: string } }) => { if (!dead) setErr(e?.data?.errorDescription || "The editor reported a problem."); } } });
      } catch (e) { if (!dead) setErr((e as Error).message); }
    })();
    return () => { dead = true; try { ed.current?.destroyEditor?.(); } catch { /* already gone */ } ed.current = null; };
  }, [place, path, mode, policy]);
  const app = info ? APP[info.kind] || ["Document", "#8e8e93"] : ["Document", "#8e8e93"];
  const back = () => { if (history.length > 1) nav(-1); else nav(policy ? "/policies" : "/explorer"); };
  return (
    <div className="page oe">
      <header className="oe-bar" style={{ ["--c" as string]: app[1] }}>
        <button className="btn" onClick={back} aria-label="Back"><Icon name="arrow-left" size={16} /></button>
        <i className="oe-ic"><Icon name={ICON[info?.kind || "word"]} size={20} /></i>
        <span className="oe-t"><b>{info?.name || "Opening…"}</b><small>{app[0]} · {mode === "edit" ? "editing — changes are saved to the file" : "view only"}</small></span>
        <span style={{ flex: 1 }} />
        {info && mode === "view" && info.can_edit && <button className="btn primary" onClick={() => nav(`/doc?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}&mode=edit`, { replace: true })}><Icon name="pencil" size={15} /> Edit</button>}
        {info && mode === "edit" && <button className="btn" onClick={() => nav(`/doc?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}&mode=view`, { replace: true })}>Done editing</button>}
        {info && policy > 0 && <a className="btn" href={`/api/policies/${policy}/pdf`} target="_blank" rel="noopener"><Icon name="download" size={15} /> PDF</a>}
        {info && mode === "view" && !info.can_edit && !policy && <small className="faint">read-only for you</small>}
      </header>
      {err && <section className="panel glass"><p className="bad">{err}</p><button className="btn" onClick={() => location.reload()}>Try again</button></section>}
      <div className={`oe-host ${ready ? "ready" : ""}`}><div id="oo-editor" />{!ready && !err && <div className="oe-wait" style={{ width: "min(680px, 90%)", padding: 24, display: "grid", gap: 12 }}><Skeleton rows={6} /><span className="faint" style={{ fontSize: 13 }}>Opening {info?.name || "the document"}…</span></div>}</div>
    </div>
  );
}
