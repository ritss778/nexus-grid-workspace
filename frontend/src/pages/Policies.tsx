// Policies — company policies and procedures; everyone confirms they have read the current version, HR sees who hasn't.
// Backend: culture.py /api/policies (publishing needs the feature "Post company announcements").
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default function Policies() {
  const { toast } = useApp();
  const [sp] = useSearchParams();
  const targetId = sp.get("p") || "";
  const openedRef = useRef("");
  const { data: d, error: err, refresh } = usePoll<Item>("/api/policies", 60000);
  const [open, setOpen] = useState<Item | null>(null), [edit, setEdit] = useState<Item | null>(null), [who, setWho] = useState<Item | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!targetId || openedRef.current === targetId || !d?.items) return;
    const found = (d.items as Item[]).find(i => String(i.id) === targetId);
    if (found) {
      openedRef.current = targetId;
      setOpen(found);
    }
  }, [targetId, d]);
  if (err && !d) return <div className="page"><PageHeader title="Policies" icon="shield" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const items = (d.items || []) as Item[], cats = [...new Set(items.map(i => i.category))];
  const ack = async (p: Item) => { if (busy) return; setBusy(true); try { await api.post(`/api/policies/${p.id}/ack`); toast("Thank you — confirmed"); setOpen(null); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const toggleActive = async (p: Item) => {
    if (busy) return;
    if (p.active && !(await uiConfirm({ title: "Retire policy", text: `Retire “${p.title}”?`, danger: true, confirmLabel: "Retire" }))) return;
    setBusy(true);
    try { await api.del(`/api/policies/${p.id}`); setOpen(null); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const pending = async (p: Item) => { try { setWho({ p, ...(await api.get<Item>(`/api/policies/${p.id}/pending`)) }); } catch (e) { toast((e as Error).message); } };
  return (
    <div className="page">
      <PageHeader title="Policies, Compliance & SOPs" sub={d.pending ? `${d.pending} waiting for you to read` : "You've read everything that applies to you."} icon="shield" color={["#64d2ff", "#5e5ce6"]}
        actions={d.poster ? <button className="btn primary" onClick={() => setEdit({ title: "", category: "General", summary: "", body: "", url: "", requires_ack: true })}><Icon name="plus" size={14} />New policy</button> : undefined} />
      {!items.length ? <section className="panel glass"><div className="faint">No policies published yet.</div></section> : cats.map(c => (
        <section key={c} className="panel glass"><header><h2>{c}</h2><small>{items.filter(i => i.category === c).length}</small></header>
          <div className="rows">{items.filter(i => i.category === c).map(p => (
            <div key={p.id} className="bk-mine" style={{ cursor: "pointer", opacity: p.active ? 1 : .5 }} onClick={() => setOpen(p)}>
              <span><b>{p.title}{!p.active && " (retired)"}</b><small>{p.summary || `Version ${p.version}`} · v{p.version}{d.poster && p.requires_ack ? ` · read by ${p.acks} of ${d.people}` : ""}</small></span>
              {p.requires_ack ? (p.acked ? <Badge tone="ok">read</Badge> : <Badge tone="warn">to read</Badge>) : <Badge>info</Badge>}</div>))}</div></section>))}
      {open && <Modal title={open.title} onClose={() => setOpen(null)} width={640} footer={<>{d.poster && <><button className="btn" onClick={() => { setEdit(open); setOpen(null); }}>Edit</button><button className="btn" onClick={() => pending(open)}>Who hasn't read it</button><button className="btn" disabled={busy} onClick={() => toggleActive(open)}>{open.active ? "Retire" : "Restore"}</button></>}<span style={{ flex: 1 }} />
        {open.requires_ack && !open.acked && open.active && <button className="btn primary" disabled={busy} onClick={() => ack(open)}>{busy ? "Confirming…" : "I have read and understood this"}</button>}{open.acked && <Badge tone="ok">You confirmed v{open.version}</Badge>}</>}>
        <div className="bk-form"><p className="faint" style={{ margin: 0 }}>{open.category} · version {open.version} · updated {new Date(open.updated).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}</p>
          {open.pdf && <p style={{ margin: "4px 0", display: "flex", gap: 8, flexWrap: "wrap" }}><Link className="btn primary" to={`/doc?policy=${open.id}`}><Icon name="file-text" size={15} />View document</Link>
            <a className="btn" href={`/api/policies/${open.id}/pdf`} target="_blank" rel="noopener"><Icon name="download" size={15} />Download PDF</a></p>}
          {open.url && safeHref(open.url) && <p style={{ margin: "4px 0" }}><a className="btn" href={safeHref(open.url)} target="_blank" rel="noopener noreferrer">Open the full document</a></p>}
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{open.body || open.summary || "See the full document."}</div></div></Modal>}
      {edit && <Editor v={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} />}
      {who && <Modal title={`Not yet read: ${who.p.title} (v${who.p.version})`} onClose={() => setWho(null)} width={540}><p className="faint">{who.count} people</p><div className="rows">{(who.people as Item[]).map(x => <div key={x.username} className="bk-mine"><span><b>{x.name}</b><small>{x.department}</small></span></div>)}</div></Modal>}
    </div>
  );
}

function Editor({ v: init, onClose, onDone }: { v: Item; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>({ ...init, new_version: false }), [busy, setBusy] = useState(false), [pdf, setPdf] = useState(""), [pdfName, setPdfName] = useState("");
  const pick = (f?: File) => { if (!f) return; if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) { toast("Choose a PDF file."); return; } if (f.size > 25 * 1024 * 1024) { toast("The PDF is larger than 25 MB."); return; }
    const r = new FileReader(); r.onload = () => { setPdf(String(r.result)); setPdfName(f.name); if (!v.title.trim()) setV(x => ({ ...x, title: f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ") })); }; r.readAsDataURL(f); };
  const go = async () => { if (busy || v.title.trim().length < 3) return; setBusy(true); try { const b = { title: v.title, category: v.category, summary: v.summary, body: v.body, url: v.url, requires_ack: v.requires_ack, new_version: v.new_version }; let id = v.id; if (id) await api.put(`/api/policies/${id}`, b); else id = (await api.post<{ id: number }>("/api/policies", b)).id; if (pdf) await api.post(`/api/policies/${id}/pdf`, { data: pdf }); toast(v.id ? "Saved" : "Published — everyone has been notified"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={v.id ? "Edit policy" : "New policy"} onClose={onClose} width={560} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-policy-form" className="btn primary" disabled={busy || v.title.trim().length < 3}>{busy ? "Saving…" : v.id ? "Save" : "Publish"}</button></>}>
      <form id="ga-policy-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Title <em aria-hidden="true">*</em></span><input autoFocus required value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
        <div className="bk-3"><label className="field"><span>Category</span><input list="ga-policy-cats" value={v.category} onChange={e => setV({ ...v, category: e.target.value })} />
          <datalist id="ga-policy-cats">{["IT Compliance", "IT SOP", "HR Policy", "Security", "General"].map(c => <option key={c} value={c} />)}</datalist></label>
          <label className="field"><span>Everyone must confirm</span><input type="checkbox" checked={v.requires_ack} onChange={e => setV({ ...v, requires_ack: e.target.checked })} /></label></div>
        <label className="field"><span>Short summary</span><input value={v.summary} onChange={e => setV({ ...v, summary: e.target.value })} /></label>
        <label className="field"><span>Text</span><textarea rows={8} value={v.body} onChange={e => setV({ ...v, body: e.target.value })} /></label>
        <label className="field"><span>PDF document {v.pdf && !pdfName ? <small className="faint">(this version has one — choose a file to replace it)</small> : ""}</span>
          <input type="file" accept="application/pdf,.pdf" onChange={e => pick(e.target.files?.[0])} />{pdfName && <small className="faint">{pdfName} — uploaded when you save</small>}</label>
        <label className="field"><span>Link to the full document (optional)</span><input value={v.url} onChange={e => setV({ ...v, url: e.target.value })} placeholder="https://…" /></label>
        {v.id && <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={v.new_version} onChange={e => setV({ ...v, new_version: e.target.checked })} />This is a new version — everyone must read it again</label>}
      </form>
    </Modal>
  );
}
