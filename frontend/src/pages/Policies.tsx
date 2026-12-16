// Policies — company policies and procedures; everyone confirms they have read the current version, HR sees who hasn't.
// Backend: culture.py /api/policies (publishing needs the feature "Post company announcements").
import { useState } from "react";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default function Policies() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/policies", 60000);
  const [open, setOpen] = useState<Item | null>(null), [edit, setEdit] = useState<Item | null>(null), [who, setWho] = useState<Item | null>(null);
  if (err && !d) return <div className="page"><PageHeader title="Policies" icon="shield" /><div className="glass empty err">{err}</div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const items = (d.items || []) as Item[], cats = [...new Set(items.map(i => i.category))];
  const ack = async (p: Item) => { try { await api.post(`/api/policies/${p.id}/ack`); toast("Thank you — confirmed"); setOpen(null); refresh(); } catch (e) { toast((e as Error).message); } };
  const pending = async (p: Item) => { try { setWho({ p, ...(await api.get<Item>(`/api/policies/${p.id}/pending`)) }); } catch (e) { toast((e as Error).message); } };
  return (
    <div className="page">
      <PageHeader title="Policies" sub={d.pending ? `${d.pending} waiting for you to read` : "You've read everything that applies to you."} icon="shield" color={["#64d2ff", "#5e5ce6"]}
        actions={d.poster ? <button className="btn primary" onClick={() => setEdit({ title: "", category: "General", summary: "", body: "", url: "", requires_ack: true })}><Icon name="plus" size={14} />New policy</button> : undefined} />
      {!items.length ? <section className="panel glass"><div className="faint">No policies published yet.</div></section> : cats.map(c => (
        <section key={c} className="panel glass"><header><h2>{c}</h2><small>{items.filter(i => i.category === c).length}</small></header>
          <div className="rows">{items.filter(i => i.category === c).map(p => (
            <div key={p.id} className="bk-mine" style={{ cursor: "pointer", opacity: p.active ? 1 : .5 }} onClick={() => setOpen(p)}>
              <span><b>{p.title}{!p.active && " (retired)"}</b><small>{p.summary || `Version ${p.version}`} · v{p.version}{d.poster && p.requires_ack ? ` · read by ${p.acks} of ${d.people}` : ""}</small></span>
              {p.requires_ack ? (p.acked ? <Badge tone="ok">read</Badge> : <Badge tone="warn">to read</Badge>) : <Badge>info</Badge>}</div>))}</div></section>))}
      {open && <Modal title={open.title} onClose={() => setOpen(null)} width={640} footer={<>{d.poster && <><button className="btn" onClick={() => { setEdit(open); setOpen(null); }}>Edit</button><button className="btn" onClick={() => pending(open)}>Who hasn't read it</button><button className="btn" onClick={async () => { try { await api.del(`/api/policies/${open.id}`); setOpen(null); refresh(); } catch (e) { toast((e as Error).message); } }}>{open.active ? "Retire" : "Restore"}</button></>}<span style={{ flex: 1 }} />
        {open.requires_ack && !open.acked && open.active && <button className="btn primary" onClick={() => ack(open)}>I have read and understood this</button>}{open.acked && <Badge tone="ok">You confirmed v{open.version}</Badge>}</>}>
        <div className="bk-form"><p className="faint" style={{ margin: 0 }}>{open.category} · version {open.version} · updated {new Date(open.updated).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}</p>
          {open.url && safeHref(open.url) && <p style={{ margin: "4px 0" }}><a className="btn" href={safeHref(open.url)} target="_blank" rel="noopener noreferrer">Open the full document</a></p>}
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{open.body || open.summary || "See the full document."}</div></div></Modal>}
      {edit && <Editor v={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} />}
      {who && <Modal title={`Not yet read: ${who.p.title} (v${who.p.version})`} onClose={() => setWho(null)} width={540}><p className="faint">{who.count} people</p><div className="rows">{(who.people as Item[]).map(x => <div key={x.username} className="bk-mine"><span><b>{x.name}</b><small>{x.department}</small></span></div>)}</div></Modal>}
    </div>
  );
}

function Editor({ v: init, onClose, onDone }: { v: Item; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>({ ...init, new_version: false }), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { const b = { title: v.title, category: v.category, summary: v.summary, body: v.body, url: v.url, requires_ack: v.requires_ack, new_version: v.new_version }; if (v.id) await api.put(`/api/policies/${v.id}`, b); else await api.post("/api/policies", b); toast(v.id ? "Saved" : "Published — everyone has been notified"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={v.id ? "Edit policy" : "New policy"} onClose={onClose} width={560} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || v.title.trim().length < 3} onClick={go}>{v.id ? "Save" : "Publish"}</button></>}>
      <div className="bk-form">
        <label className="field"><span>Title</span><input autoFocus value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
        <div className="bk-3"><label className="field"><span>Category</span><input value={v.category} onChange={e => setV({ ...v, category: e.target.value })} /></label>
          <label className="field"><span>Everyone must confirm</span><input type="checkbox" checked={v.requires_ack} onChange={e => setV({ ...v, requires_ack: e.target.checked })} /></label></div>
        <label className="field"><span>Short summary</span><input value={v.summary} onChange={e => setV({ ...v, summary: e.target.value })} /></label>
        <label className="field"><span>Text</span><textarea rows={8} value={v.body} onChange={e => setV({ ...v, body: e.target.value })} /></label>
        <label className="field"><span>Link to the full document (optional)</span><input value={v.url} onChange={e => setV({ ...v, url: e.target.value })} placeholder="https://…" /></label>
        {v.id && <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={v.new_version} onChange={e => setV({ ...v, new_version: e.target.checked })} />This is a new version — everyone must read it again</label>}
      </div>
    </Modal>
  );
}
