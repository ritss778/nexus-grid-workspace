// Company links — the websites everyone needs, grouped. Anyone can use them; people with "Edit the company links board" manage them.
// Backend: board.py /api/links.
import { useMemo, useState } from "react";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { SearchExpand } from "../motion";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

export default function Links() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/links", 120000);
  const [q, setQ] = useState(""), [edit, setEdit] = useState<Item | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const l of (d?.items || []) as Item[]) { if (q && !(l.title + " " + l.note + " " + l.category + " " + l.url).toLowerCase().includes(q.toLowerCase())) continue; (m.get(l.category) || m.set(l.category, []).get(l.category)!).push(l); }
    return [...m.entries()];
  }, [d, q]);
  if (err && !d) return <div className="page"><PageHeader title="Company links" icon="link" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const del = async (l: Item) => { if (!(await uiConfirm({ title: "Remove link", text: `Remove “${l.title}” from Company links?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/links/${l.id}`); toast("Link removed"); setEdit(null); refresh(); } catch (e) { toast((e as Error).message); } };
  return (
    <div className="page">
      <PageHeader title="Company links" sub="The websites and tools everyone needs, in one place." icon="link" color={["#64d2ff", "#0a84ff"]}
        actions={<>
          <SearchExpand value={q} onChange={setQ} placeholder="Find a link…" ariaLabel="Find a link" hint="" />
          {d.editor && <button className="btn primary" onClick={() => setEdit({ title: "", url: "", category: "General", note: "", emoji: "", sort: 100 })}><Icon name="plus" size={14} />Add a link</button>}
        </>} />
      {!groups.length ? <section className="panel glass"><div className="faint">{q ? "Nothing matches." : d.editor ? "No links yet — press Add a link." : "Nothing here yet."}</div></section>
        : groups.map(([cat, list]) => (
          <section key={cat} className="panel glass"><header><h2>{cat}</h2><small>{list.length}</small></header>
            <div className="lk-grid">{list.map(l => (
              <a key={l.id} className="lk-card" href={safeHref(l.url) || undefined} target="_blank" rel="noopener noreferrer">
                <i aria-hidden>{l.emoji || l.title.slice(0, 1).toUpperCase()}</i><span><b>{l.title}</b><small>{l.note || host(l.url)}</small></span>
                {d.editor && <button className="ib" title="Edit" aria-label={"Edit " + l.title} onClick={e => { e.preventDefault(); setEdit(l); }}><Icon name="pencil" size={13} /></button>}
              </a>))}</div></section>))}
      {edit && <Form link={edit} cats={[...new Set(((d.items || []) as Item[]).map(x => x.category))]} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} onDelete={edit.id ? () => del(edit) : undefined} />}
    </div>
  );
}

function Form({ link, cats, onClose, onDone, onDelete }: { link: Item; cats: string[]; onClose: () => void; onDone: () => void; onDelete?: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>(link), [busy, setBusy] = useState(false);
  const go = async () => { if (busy || !v.title || !v.url) return; setBusy(true); try { const b = { title: v.title, url: v.url, category: v.category, note: v.note, emoji: v.emoji, sort: +v.sort || 100 }; if (v.id) await api.put(`/api/links/${v.id}`, b); else await api.post("/api/links", b); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={v.id ? "Edit link" : "Add a link"} onClose={onClose} width={480} footer={<>{onDelete && <button type="button" className="btn" onClick={onDelete}>Remove</button>}<span style={{ flex: 1 }} /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-link-form" className="btn primary" disabled={busy || !v.title || !v.url}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="ga-link-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Name <em aria-hidden="true">*</em></span><input autoFocus required value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
        <label className="field"><span>Address <em aria-hidden="true">*</em></span><input required value={v.url} onChange={e => setV({ ...v, url: e.target.value })} placeholder="https://…" /></label>
        <div className="bk-3"><label className="field"><span>Group</span><input list="lk-cats" value={v.category} onChange={e => setV({ ...v, category: e.target.value })} /><datalist id="lk-cats">{cats.map(c => <option key={c} value={c} />)}</datalist></label>
          <label className="field"><span>Emoji (optional)</span><input maxLength={4} value={v.emoji} onChange={e => setV({ ...v, emoji: e.target.value })} /></label>
          <label className="field"><span>Order</span><input type="number" value={v.sort} onChange={e => setV({ ...v, sort: e.target.value })} /></label></div>
        <label className="field"><span>Short note (optional)</span><input value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
