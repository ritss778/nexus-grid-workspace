// Bug reports (20 Dec 2026): anyone reports a bug / glitch / slowness / idea with screenshots; superadmins triage and
// hand a report to Claude ("Copy for Claude" — text with the screenshots' server paths, or just say "check bug #N").
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ago, Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";

type Bug = { id: number; username: string; display: string; kind: string; kind_label: string; title: string; body: string; page: string; status: string; note: string;
  shots: number; created_at: string; updated_at: string; env?: Record<string, string>; files?: string[]; handover?: string };
type List = { items: Bug[]; kinds: Record<string, string>; statuses: string[]; admin: boolean };
const ST_LABEL: Record<string, string> = { new: "New", seen: "Seen", working: "Working on it", fixed: "Fixed", wontfix: "Won't fix" };
const ST_TONE: Record<string, "info" | "warn" | "ok" | "crit" | undefined> = { new: "crit", seen: "info", working: "warn", fixed: "ok", wontfix: undefined };
const KIND_ICON: Record<string, string> = { bug: "alert", glitch: "eye", slow: "activity", idea: "star" };

/** Shrink an image file to JPEG ≤ 1600 px on the long side (keeps uploads small on phones). */
function shrink(file: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("That file isn't an image.")); };
    img.src = url;
  });
}

function env() {
  const h = document.documentElement;
  return { ua: navigator.userAgent, viewport: `${innerWidth}×${innerHeight} @${devicePixelRatio}x`, dpr: String(devicePixelRatio),
    theme: [h.dataset.ui, h.className.match(/st-[a-z]+/g)?.join(" ")].filter(Boolean).join(" ") || "default",
    build: (document.querySelector("script[type=module][src*='/assets/']") as HTMLScriptElement | null)?.src.split("/").pop() || "",
    lang: navigator.language, online: String(navigator.onLine) };
}

function ReportForm({ kinds, onDone, from }: { kinds: Record<string, string>; onDone: (id: number) => void; from: string }) {
  const { toast } = useApp();
  const [kind, setKind] = useState("bug"), [title, setTitle] = useState(""), [body, setBody] = useState(""), [page, setPage] = useState(from);
  const [shots, setShots] = useState<string[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const add = async (files: Blob[]) => {
    setErr("");
    try {
      const out: string[] = [];
      for (const f of files.slice(0, 4 - shots.length)) out.push(await shrink(f));
      setShots(s => [...s, ...out].slice(0, 4));
    } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files || [])].filter(x => x.type.startsWith("image/")); if (f.length) { e.preventDefault(); add(f); } };
    addEventListener("paste", paste);
    return () => removeEventListener("paste", paste);
  });   // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    if (title.trim().length < 3) { setErr("Give it a short title (what went wrong)."); return; }
    setBusy(true); setErr("");
    try {
      const r = await api.post<{ id: number }>("/api/bugs", { kind, title, body, page, env: env(), shots: shots.map((data, i) => ({ name: `shot-${i + 1}.jpg`, data })) });
      toast(`Thanks! Report #${r.id} sent.`);
      setTitle(""); setBody(""); setShots([]);
      onDone(r.id);
    } catch (e) { setErr((e as Error).message || "Couldn't send it."); }
    finally { setBusy(false); }
  };
  return (
    <section className="glass panel bug-form">
      <header><h3>Report a problem</h3><span className="faint">Bugs, glitches, slowness or ideas — screenshots help a lot.</span></header>
      <div className="seg bug-kinds">{Object.entries(kinds).map(([k, l]) => (
        <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}><Icon name={KIND_ICON[k] || "alert"} size={14} />{l}</button>))}</div>
      <label className="field"><span>Title</span><input value={title} maxLength={200} onChange={e => setTitle(e.target.value)} placeholder="e.g. AD tree shows no users on my phone" /></label>
      <label className="field"><span>What happened? <small className="faint">What you did, what you expected, what you saw</small></span>
        <textarea rows={5} value={body} maxLength={8000} onChange={e => setBody(e.target.value)} /></label>
      <label className="field"><span>Page <small className="faint">(filled in for you)</small></span><input value={page} maxLength={500} onChange={e => setPage(e.target.value)} placeholder="/consoles/ad?v=tree" /></label>
      <div className="bug-shots">
        {shots.map((s, i) => (
          <figure key={i}><img src={s} alt={`Screenshot ${i + 1}`} /><button type="button" className="ib sm" title="Remove" aria-label="Remove screenshot" onClick={() => setShots(x => x.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button></figure>))}
        {shots.length < 4 && <label className="bug-add"><Icon name="camera" size={20} /><span>Add screenshot</span><small className="faint">or paste one (Ctrl+V)</small>
          <input type="file" accept="image/*" multiple hidden onChange={e => { add([...(e.target.files || [])]); e.target.value = ""; }} /></label>}
      </div>
      {err && <p className="err">{err}</p>}
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <span className="faint" style={{ marginRight: "auto", fontSize: ".8rem" }}>Your device, screen size and app version are attached automatically.</span>
        <button type="button" className="btn primary" disabled={busy} onClick={send}><Icon name="send" size={15} />{busy ? "Sending…" : "Send report"}</button>
      </div>
    </section>
  );
}

function Detail({ id, admin, statuses, onClose, onChange }: { id: number; admin: boolean; statuses: string[]; onClose: () => void; onChange: () => void }) {
  const { toast } = useApp();
  const [b, setB] = useState<Bug | null>(null), [note, setNote] = useState(""), [big, setBig] = useState<string | null>(null);
  useEffect(() => { api.get<Bug>(`/api/bugs/${id}`).then(x => { setB(x); setNote(x.note || ""); }).catch(e => { toast(e.message); onClose(); }); }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (patch: { status?: string; note?: string }) => {
    try { const x = await api.post<Bug>(`/api/bugs/${id}`, patch); setB(o => ({ ...o!, ...x })); onChange(); toast("Saved."); } catch (e) { toast((e as Error).message); }
  };
  const copy = () => { if (b?.handover) navigator.clipboard?.writeText(b.handover).then(() => toast("Copied — paste it to Claude."), () => toast("Couldn't copy.")); };
  return (
    <Modal title={b ? `#${b.id} · ${b.title}` : "Loading…"} onClose={onClose} width={720}
      footer={admin && b ? <><button className="btn" onClick={copy}><Icon name="copy" size={15} />Copy for Claude</button><button className="btn" onClick={onClose}>Close</button></> : <button className="btn" onClick={onClose}>Close</button>}>
      {!b ? <Skeleton rows={6} /> : <div className="bug-detail">
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Badge tone={ST_TONE[b.status]}>{ST_LABEL[b.status] || b.status}</Badge><Badge>{b.kind_label}</Badge>
          <span className="faint">{b.display || b.username} · {ago(+new Date(b.created_at) / 1000)}</span>
          {b.page && <a className="faint" href={b.page} style={{ marginLeft: "auto" }}>{b.page}</a>}
        </div>
        <p className="bug-body">{b.body || <span className="faint">No description.</span>}</p>
        {!!b.files?.length && <div className="bug-shots">{b.files.map((f, i) => (
          <figure key={f}><img src={f} alt={`Screenshot ${i + 1}`} onClick={() => setBig(f)} /></figure>))}</div>}
        {b.env && <details className="faint"><summary>Device details</summary><pre style={{ whiteSpace: "pre-wrap", fontSize: ".78rem" }}>{Object.entries(b.env).map(([k, v]) => `${k}: ${v}`).join("\n")}</pre></details>}
        {admin && <div className="bug-admin">
          <div className="seg">{statuses.map(s => <button key={s} type="button" className={b.status === s ? "on" : ""} onClick={() => save({ status: s })}>{ST_LABEL[s] || s}</button>)}</div>
          <label className="field"><span>Note (shown to the reporter)</span><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} onBlur={() => note !== (b.note || "") && save({ note })} /></label>
          <p className="faint" style={{ fontSize: ".8rem" }}>Hand-over: press <b>Copy for Claude</b> and paste it, or just tell Claude “check bug #{b.id}”.</p>
        </div>}
        {!admin && b.note && <p className="bug-note"><b>Reply:</b> {b.note}</p>}
      </div>}
      {big && (
        <Modal title="Screenshot" onClose={() => setBig(null)} width={960}>
          <img src={big} alt="Screenshot" style={{ display: "block", maxWidth: "100%", maxHeight: "76vh", margin: "0 auto", borderRadius: 12 }} />
        </Modal>
      )}
    </Modal>
  );
}

export default function Bugs() {
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState<List | null>(null), [n, setN] = useState(0), [flt, setFlt] = useState("open"), [mine, setMine] = useState(false);
  const open = sp.get("id") ? Number(sp.get("id")) : null;
  const from = sp.get("from") || "";
  useEffect(() => { api.get<List>(`/api/bugs${mine ? "?mine=1" : ""}`).then(setD).catch(() => setD({ items: [], kinds: {}, statuses: [], admin: false })); }, [n, mine]);
  const rows = useMemo(() => (d?.items || []).filter(b => flt === "all" || (flt === "open" ? !["fixed", "wontfix"].includes(b.status) : b.status === flt)), [d, flt]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const b of d?.items || []) c[b.status] = (c[b.status] || 0) + 1; return c; }, [d]);
  return (
    <div className="page bugs-page">
      <PageHeader title="Bug reports" sub="Tell IT what's broken, glitchy, slow or could be better" icon="alert" />
      {d && <ReportForm kinds={d.kinds} from={from} onDone={id => { setN(x => x + 1); if (d.admin) setSp({ id: String(id) }); }} />}
      <section className="glass panel">
        <header className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ marginRight: "auto" }}>{d?.admin && !mine ? "All reports" : "My reports"}</h3>
          {d?.admin && <label className="sw sm"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} /><i />Only mine</label>}
          <div className="seg">{[["open", "Open"], ["new", "New"], ["working", "Working"], ["fixed", "Fixed"], ["all", "All"]].map(([k, l]) => (
            <button key={k} type="button" className={flt === k ? "on" : ""} onClick={() => setFlt(k)}>{l}{k !== "open" && k !== "all" && counts[k] ? ` ${counts[k]}` : ""}</button>))}</div>
        </header>
        {!d ? <Skeleton rows={5} /> : rows.length === 0 ? <p className="faint" style={{ padding: 12 }}>Nothing here.</p> : (
          <ul className="bug-list">{rows.map(b => (
            <li key={b.id}><button type="button" onClick={() => setSp({ id: String(b.id) })}>
              <span className="bug-ic"><Icon name={KIND_ICON[b.kind] || "alert"} size={16} /></span>
              <span className="bug-t"><b>#{b.id} {b.title}</b><small className="faint">{b.kind_label} · {b.display || b.username} · {ago(+new Date(b.created_at) / 1000)}{b.shots ? ` · ${b.shots} screenshot${b.shots > 1 ? "s" : ""}` : ""}</small></span>
              <Badge tone={ST_TONE[b.status]}>{ST_LABEL[b.status] || b.status}</Badge>
            </button></li>))}</ul>)}
      </section>
      {open && d && <Detail id={open} admin={d.admin} statuses={d.statuses} onClose={() => setSp({})} onChange={() => setN(x => x + 1)} />}
    </div>
  );
}
