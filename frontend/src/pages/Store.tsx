// KILO Store: company apps for Android phones and Windows PCs, from NEXUS-GRID's own repository folder. Backend: appstore.py /api/store.
// On a phone the KILO-Workspace app and on a PC KILO-Shell show their own native store and install; in a browser the file can be downloaded.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { DIV } from "../core/divisions";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton } from "../components/ui";
import { SearchExpand } from "../motion";
import { useApp, usePoll } from "../store";
import "./store.css";

type App = { id: number; platform: "android" | "windows"; name: string; about: string; publisher: string; package: string; version: string; kind: string; scope: string; size: number; icon: string; updated: string; min_sdk: number;
  title?: string; file_name?: string; src?: string; args?: string; usual_args?: string; signer?: string; divisions?: string[]; hidden?: boolean; gone?: boolean; problem?: string; ready?: boolean };
type Data = { owner: boolean; folder: string; items: App[] };
const KINDS: [string, string][] = [["inno", "Inno Setup"], ["nsis", "NSIS"], ["burn", "WiX bundle"], ["installshield", "InstallShield"], ["squirrel", "Squirrel"], ["online", "Online installer (Google, Brave, Edge)"], ["portable", "A program that needs no installer"], ["other", "Not known: use my own switches"]];
const mb = (n: number) => !Number.isFinite(n) || n < 1e6 ? "under 1 MB" : `${Math.round(n / 1e6)} MB`;
const waits = (a: App) => a.platform === "windows" && a.kind === "other" && !a.args?.trim();
const HERE: App["platform"] = /Android/i.test(navigator.userAgent) ? "android" : "windows";

function Pic({ a, size = 56 }: { a: App; size?: number }) {
  return a.icon ? <img className="ks-pic" src={"/app" + a.icon} width={size} height={size} alt="" loading="lazy" /> : <i className="ks-pic ks-letter" style={{ width: size, height: size }} aria-hidden>{a.name.slice(0, 1).toUpperCase()}</i>;
}

export default function Store() {
  const [tab, setTab] = useState<"android" | "windows" | "manage">(HERE), [q, setQ] = useState(""), [open, setOpen] = useState<App | null>(null), [edit, setEdit] = useState<App | null>(null);
  const { data: d, error, refresh } = usePoll<Data>(tab === "manage" ? "/api/store?manage=true" : "/api/store", 30000);
  useEffect(() => { const prev = document.title; document.title = "KILO Store · NEXUS-GRID"; return () => { document.title = prev; }; }, []);
  const items = useMemo(() => (d?.items || []).filter(a => (tab === "manage" || a.platform === tab) && (!q || `${a.name} ${a.publisher} ${a.about}`.toLowerCase().includes(q.toLowerCase()))), [d, tab, q]);
  if (error && !d) return <div className="page"><div className="glass empty err"><p>{error}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  return (
    <div className="page ks">
      <section className="ks-hero">
        <img src="/app/icons/brand/kilo-store.webp" width={104} height={104} alt="" />
        <div><h1>KILO Store</h1><p>Our company apps for phones and PCs, checked and kept by IT.</p></div>
        <SearchExpand value={q} onChange={setQ} placeholder="Find an app…" ariaLabel="Find an app" hint="" />
      </section>
      <div className="seg" role="tablist" aria-label="Kind of device">
        {(["android", "windows"] as const).map(k => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{k === "android" ? "Android" : "Windows"}</button>)}
        {d?.owner && <button role="tab" aria-selected={tab === "manage"} className={tab === "manage" ? "on" : ""} onClick={() => setTab("manage")}>Manage</button>}
      </div>
      {!d ? <Skeleton cards={3} /> : tab === "manage" ? <Manage d={d} items={items} onEdit={setEdit} /> : <>
        <p className="faint ks-how">{tab === "android" ? "On your phone, open KILO Store in the KILO-Workspace app and press Install." : "On your PC, open KILO Store in KILO-Shell and press Install. You don't need an administrator password."}</p>
        {!items.length ? <section className="panel glass ks-none"><b>{q ? "Nothing matches." : "No apps here yet."}</b><span className="faint">{q ? "Try a shorter word." : d.owner ? "Copy an app into the repository folder; Manage shows where." : <>Need one? <Link to="/tickets">Ask IT with a ticket</Link>.</>}</span></section>
          : <div className="ks-grid">{items.map(a => (
            <button key={a.id} className="ks-card" onClick={() => setOpen(a)}><Pic a={a} /><span><b>{a.name}</b><small>{a.publisher || (a.platform === "android" ? "Android app" : "Windows app")}</small><small>{a.version} · {mb(a.size)}</small></span></button>))}</div>}
      </>}
      {open && <Modal title={open.name} onClose={() => setOpen(null)} width={480} footer={<><span style={{ flex: 1 }} /><button className="btn" onClick={() => setOpen(null)}>Close</button><a className="btn primary" href={`/app/api/store/${open.id}/file`} download><Icon name="download" size={14} />Download</a></>}>
        <div className="ks-top"><Pic a={open} size={72} /><div><b>{open.publisher || "Company app"}</b><small className="faint">Version {open.version || "not stated"} · {mb(open.size)}</small></div></div>
        {open.about && <p className="ks-about">{open.about}</p>}
        <p className="faint">{open.platform === "android" ? "Easiest in the KILO-Workspace app on your phone: it installs and updates the app for you." : "Easiest in KILO-Shell on your PC: it installs the app for you. A downloaded installer asks for an administrator."}</p>
      </Modal>}
      {edit && <Edit a={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} />}
    </div>
  );
}

function Manage({ d, items, onEdit }: { d: Data; items: App[]; onEdit: (a: App) => void }) {
  const { toast } = useApp();
  const state = (a: App) => a.problem ? <Badge tone="crit">Problem</Badge> : a.gone ? <Badge>Withdrawn</Badge> : waits(a) ? <Badge tone="warn">Needs a setting</Badge> : a.hidden ? <Badge>Hidden</Badge> : <Badge tone="ok">Offered</Badge>;
  return <>
    <section className="panel glass"><header><h2>Add an app</h2></header>
      <p>Copy the .apk, .msi or .exe file into the repository folder. It appears here about a minute later. A higher version replaces the older one, and taking the file out withdraws the app.</p>
      <div className="ks-folder"><code>{d.folder}</code><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(d.folder).then(() => toast("Copied"), () => toast("Copy failed")); }}><Icon name="copy" size={13} />Copy</button><Link className="btn sm primary" to="/explorer?place=store"><Icon name="folder" size={13} />Open the folder</Link></div>
    </section>
    <section className="panel glass"><header><h2>Apps</h2><small>{items.length}</small></header>
      {!items.length && <div className="faint">Nothing in the folder yet.</div>}
      <div className="ks-rows">{items.map(a => (
        <button key={a.id} className="ks-row" onClick={() => onEdit(a)}><Pic a={a} size={40} /><span><b>{a.name}</b><small>{a.problem || (waits(a) ? "KILO doesn't know this installer. Open it and choose how it installs." : `${a.platform === "android" ? "Android" : "Windows"} · ${a.version} · ${a.src}`)}</small></span>{state(a)}</button>))}</div>
    </section>
  </>;
}

function Edit({ a, onClose, onDone }: { a: App; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState({ title: a.title || "", about: a.about || "", kind: a.kind, scope: a.scope, args: a.args || "", divisions: a.divisions || [], hidden: !!a.hidden }), [busy, setBusy] = useState(false);
  const save = async () => { if (busy) return; setBusy(true); try { await api.put(`/api/store/${a.id}`, v); toast("Saved"); onDone(); } catch (e) { toast((e as Error).message); setBusy(false); } };
  const win = a.platform === "windows", fixed = a.kind === "msi";
  return (
    <Modal title={a.name} onClose={onClose} width={560} footer={<><span style={{ flex: 1 }} /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="ks-form" disabled={busy}>Save</button></>}>
      <form id="ks-form" className="bk-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <p className="faint">{a.src} · {a.version || "no version"}{a.signer && win ? ` · signed by ${a.signer}` : win && !fixed ? " · not signed" : ""}</p>
        {a.problem && <p className="ks-problem">{a.problem}</p>}
        <label className="field"><span>Name in the store</span><input value={v.title} onChange={e => setV({ ...v, title: e.target.value })} placeholder={a.file_name} maxLength={120} /></label>
        <label className="field"><span>What it is for (KILO uses this too)</span><textarea rows={3} value={v.about} onChange={e => setV({ ...v, about: e.target.value })} maxLength={2000} /></label>
        {win && <>
          {!fixed && <label className="field"><span>How it installs</span><select value={v.kind} onChange={e => setV({ ...v, kind: e.target.value })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          <label className="field"><span>Silent switches</span><input value={v.args} onChange={e => setV({ ...v, args: e.target.value })} placeholder={v.kind === a.kind && a.usual_args ? a.usual_args : v.kind === "other" ? "for example /S" : "the usual ones"} maxLength={300} /></label>
          <label className="field"><span>Installs for</span><select value={v.scope} onChange={e => setV({ ...v, scope: e.target.value })}><option value="pc">Everyone on the PC</option><option value="user">The person who installs it</option></select></label>
        </>}
        <fieldset className="ks-divs"><legend>Who sees it</legend>
          <label><input type="checkbox" checked={!v.divisions.length} onChange={() => setV({ ...v, divisions: [] })} />Everyone</label>
          {Object.entries(DIV).map(([k, l]) => <label key={l}><input type="checkbox" checked={v.divisions.includes(k)} onChange={e => setV({ ...v, divisions: e.target.checked ? [...v.divisions, k] : v.divisions.filter(x => x !== k) })} />{l}</label>)}</fieldset>
        <label className="ks-check"><input type="checkbox" checked={v.hidden} onChange={e => setV({ ...v, hidden: e.target.checked })} />Hide it from the store for now</label>
      </form>
    </Modal>
  );
}
