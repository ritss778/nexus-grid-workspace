// Staff noticeboard: buy, sell, give away, lost & found, carpools. Seen by your division and head office. Backend: market.py.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./night1.css";

type Post = { id: number; kind: string; kind_label: string; title: string; body: string; price: string; site: string; name: string; username: string; mine: boolean; closed: boolean; at: string; expires: string; reports?: number };
type Data = { items: Post[]; kinds: Record<string, string>; moderator: boolean };
type Form = { id?: number; kind: string; title: string; body: string; price: string; site: string };
const ago = (s: string) => { const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : m < 2880 ? "yesterday" : `${Math.floor(m / 1440)} days ago`; };
const NO_PRICE = new Set(["lost", "found", "carpool"]);

export default function Market() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [kind, setKind] = useState(""), [q, setQ] = useState(""), [mine, setMine] = useState(false);
  const { data, error, refresh } = usePoll<Data>(`/api/market?kind=${kind}&q=${encodeURIComponent(q)}&mine=${mine}`, 60000);
  const [form, setForm] = useState<Form | null>(null), [busy, setBusy] = useState(false), [more, setMore] = useState<number | null>(null);

  const save = async () => {
    if (!form) return;
    setBusy(true);
    const body = { kind: form.kind, title: form.title, body: form.body, price: NO_PRICE.has(form.kind) ? "" : form.price, site: form.site };
    try { if (form.id) await api.put(`/api/market/${form.id}`, body); else await api.post("/api/market", body); toast(form.id ? "Saved." : "Posted."); setForm(null); refresh(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const act = async (p: Post, what: "close" | "delete" | "report") => {
    if (what === "delete" && !(await uiConfirm({ title: "Delete post", text: `Delete “${p.title}”?`, danger: true, confirmLabel: "Delete" }))) return;
    if (what === "report" && !(await uiConfirm({ title: "Report post", text: "Report this post to an administrator?", confirmLabel: "Report" }))) return;
    try {
      if (what === "delete") await api.del(`/api/market/${p.id}`); else await api.post(`/api/market/${p.id}/${what}`, {});
      toast(what === "report" ? "Thanks, an administrator will look at it." : what === "close" ? "Marked as done." : "Deleted."); refresh();
    } catch (e) { toast((e as Error).message); }
  };

  const kinds = data?.kinds || {};
  return (
    <div className="page">
      <PageHeader title="Noticeboard" sub="Buy, sell, give away, lost and found, carpools. Colleagues of your division see your posts." icon="tag"
        actions={<button type="button" className="btn primary sm" onClick={() => setForm({ kind: "sell", title: "", body: "", price: "", site: "" })}><Icon name="plus" size={14} /> New post</button>} />
      <div className="n1-bar">
        <div className="n1-chips" role="group" aria-label="Filter">
          <button type="button" className={`n1-chip${!kind && !mine ? " on" : ""}`} aria-pressed={!kind && !mine} onClick={() => { setKind(""); setMine(false); }}>All</button>
          {Object.entries(kinds).map(([k, l]) => <button key={k} type="button" className={`n1-chip${kind === k && !mine ? " on" : ""}`} aria-pressed={kind === k && !mine} onClick={() => { setKind(k); setMine(false); }}>{l}</button>)}
          <button type="button" className={`n1-chip${mine ? " on" : ""}`} aria-pressed={mine} onClick={() => { setMine(true); setKind(""); }}>My posts</button>
        </div>
        <input className="input grow" type="search" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search posts" />
      </div>
      <p className="n1-muted">Posts disappear after 30 days. Don't share passwords or bank details here.</p>
      {error && !data ? <p className="n1-err">{error} <button type="button" className="btn sm" onClick={refresh}>Try again</button></p>
        : !data ? <Skeleton cards={3} />
        : !data.items.length ? <EmptyState icon="tag" title={mine ? "You haven't posted anything" : "Nothing here yet"} hint="Be the first to post." />
        : <div className="n1-grid">{data.items.map(p => (
            <section key={p.id} className="panel glass n1-card">
              <div className="n1-row"><span className="n1-chip">{p.kind_label}</span>{p.price && <b>{p.price}</b>}</div>
              <h3>{p.title}{p.closed && <span className="n1-muted"> · done</span>}</h3>
              {p.body && <><p className={`n1-body${more === p.id ? "" : " n1-clamp"}`}>{p.body}</p>{p.body.length > 220 && <button type="button" className="btn xs" onClick={() => setMore(more === p.id ? null : p.id)}>{more === p.id ? "Less" : "More"}</button>}</>}
              <p className="n1-muted" style={{ margin: 0 }}>{p.mine ? "You" : p.name} · {ago(p.at)}{p.site ? ` · ${p.site}` : ""}{data.moderator && p.reports ? ` · ${p.reports} report${p.reports > 1 ? "s" : ""}` : ""}</p>
              <div className="n1-row" style={{ justifyContent: "flex-start", gap: 6 }}>
                {!p.mine && <button type="button" className="btn sm" onClick={() => nav(`/chat?with=${encodeURIComponent(p.username)}`)}><Icon name="message" size={13} /> Message</button>}
                {p.mine && <><button type="button" className="btn sm" onClick={() => setForm({ id: p.id, kind: p.kind, title: p.title, body: p.body, price: p.price, site: p.site })}>Edit</button>
                  {!p.closed && <button type="button" className="btn sm" onClick={() => void act(p, "close")}>Mark as done</button>}</>}
                {(p.mine || data.moderator) && <button type="button" className="btn sm" onClick={() => void act(p, "delete")}>Delete</button>}
                {!p.mine && <button type="button" className="btn xs" onClick={() => void act(p, "report")}>Report</button>}
              </div>
            </section>))}</div>}
      {form && (
        <Modal title={form.id ? "Edit post" : "New post"} onClose={() => setForm(null)}
          footer={<><button type="button" className="btn" onClick={() => setForm(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void save()} disabled={busy || form.title.trim().length < 3}>{busy ? "Saving…" : form.id ? "Save" : "Post"}</button></>}>
          <label className="field"><span>Type</span><select className="input" value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>{Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>Title</span><input className="input" maxLength={140} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Short and clear" /></label>
          <label className="field"><span>Details</span><textarea className="input" rows={4} maxLength={2000} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} /></label>
          {!NO_PRICE.has(form.kind) && <label className="field"><span>Price (optional)</span><input className="input" maxLength={40} value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} placeholder="e.g. 150 AED" /></label>}
          <label className="field"><span>Site (optional)</span><input className="input" maxLength={40} value={form.site} onChange={e => setForm({ ...form, site: e.target.value })} placeholder="e.g. London office" /></label>
        </Modal>
      )}
    </div>
  );
}
