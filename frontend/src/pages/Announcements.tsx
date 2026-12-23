// Announcements — what the company wants everyone to know. Important and urgent ones also ring the bell and the phone.
// Backend: board.py /api/announcements (posting needs the feature "Post company announcements"; posters also see read counts).
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { TranslateButton } from "../components/Translate";
import { useApp, usePoll } from "../store";
import { useViewMode, ViewModeToggle } from "../components/ViewMode";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TONE: Record<string, "info" | "warn" | "crit"> = { info: "info", important: "warn", urgent: "crit" };
const ago = (s: string) => { const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : new Date(s).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }); };

export default function Announcements() {
  const [vm, setVm] = useViewMode("news", "list");
  const { toast } = useApp();
  const { data: d, error: dErr, refresh, mutate } = usePoll<Item>("/api/announcements", 60000);
  const [form, setForm] = useState(false), [show, setShow] = useState<"all" | "unread">("all"), [busyAll, setBusyAll] = useState(false);
  if (dErr && !d) return <div className="page"><PageHeader title="Announcements" icon="bell" /><div className="glass empty err"><p>{dErr}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const items = ((d.items || []) as Item[]).filter(a => show === "all" || !a.read);
  const read = async (a: Item, silent = false) => {
    if (a.read) return;
    const prev = d;
    mutate(cur => cur ? { ...cur, unread: Math.max(0, Number(cur.unread || 0) - 1), items: (cur.items as Item[]).map(x => (x.id === a.id ? { ...x, read: true, reads: (x.reads || 0) + 1 } : x)) } : cur);
    try {
      await api.post(`/api/announcements/${a.id}/read`);
      refresh();
    } catch (e) {
      mutate(prev);
      if (!silent) toast((e as Error).message || "Could not mark as read");
    }
  };
  const del = async (a: Item) => { if (!(await uiConfirm({ title: "Remove announcement", text: `Remove “${a.title}”?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/announcements/${a.id}`); toast("Announcement removed"); refresh(); } catch (e) { toast((e as Error).message); } };
  const markAllRead = async () => {
    if (busyAll) return;
    setBusyAll(true);
    const prev = d;
    mutate(cur => cur ? { ...cur, unread: 0, items: (cur.items as Item[]).map(x => ({ ...x, read: true })) } : cur);
    try {
      await api.post("/api/announcements/read-all");
      refresh();
    } catch (e) {
      mutate(prev);
      toast((e as Error).message || "Could not mark all as read");
    } finally {
      setBusyAll(false);
    }
  };
  return (
    <div className={`page an-page vm-${vm}`}>
      <PageHeader title="Announcements" sub={d.unread ? `${d.unread} you haven't read yet` : "You're all caught up."} icon="bell" color={["#ff9f0a", "#ff453a"]}
        actions={<><ViewModeToggle mode={vm} onChange={setVm} />{d.unread > 0 && <button className="btn" disabled={busyAll} onClick={markAllRead}>Mark all read</button>}
          {d.poster && <button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />New announcement</button>}</>} />
      <div className="nt-modes" role="tablist" style={{ justifyContent: "flex-start" }}>{(["all", "unread"] as const).map(k => <button key={k} role="tab" aria-selected={show === k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>{k === "all" ? "All" : "Unread"}</button>)}</div>
      {!items.length ? <section className="panel glass"><div className="faint">{show === "unread" ? "Nothing unread." : "No announcements yet."}</div></section>
        : <div className="an-wrap">{items.map(a => (
          <section key={a.id} className={"panel glass an-card an-" + a.level + (a.read ? " an-read" : "")} onMouseEnter={() => { if (a.level === "info") void read(a, true); }}>
            <header><h2 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{a.pinned && <Icon name="pin" size={15} />}{a.title}</h2><Badge tone={TONE[a.level]}>{a.level}</Badge>{a.expired && <Badge tone="warn">expired</Badge>}</header>
            <p className="an-body">{a.body}</p>
            <TranslateButton text={`${a.title || ""}${a.body ? `\n\n${a.body}` : ""}`} />
            <footer><small>{a.by} · {ago(a.at)}{a.expires && !a.expired ? ` · until ${new Date(a.expires).toLocaleDateString([], { day: "numeric", month: "short" })}` : ""}{d.poster ? ` · read by ${a.reads} of ${d.people}` : ""}</small>
              <span className="spacer" />{!a.read && <button className="btn sm" onClick={() => read(a)}>Mark as read</button>}{d.poster && <button className="btn sm" onClick={() => del(a)}>Remove</button>}</footer>
          </section>))}</div>}
      {form && <Post onClose={() => setForm(false)} onDone={() => { setForm(false); refresh(); }} />}
    </div>
  );
}

function Post({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState({ title: "", body: "", level: "info", pinned: false, days: 14 }), [busy, setBusy] = useState(false);
  const go = async () => { if (busy || v.title.trim().length < 2) return; setBusy(true); try { await api.post("/api/announcements", v); toast(v.level === "info" ? "Posted" : "Posted — everyone has been notified"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="New announcement" onClose={onClose} width={520} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-ann-form" className="btn primary" disabled={busy || v.title.trim().length < 2}>{busy ? "Posting…" : "Post"}</button></>}>
      <form id="ga-ann-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Headline <em aria-hidden="true">*</em></span><input autoFocus required value={v.title} onChange={e => setV({ ...v, title: e.target.value })} /></label>
        <label className="field"><span>Details</span><textarea rows={6} value={v.body} onChange={e => setV({ ...v, body: e.target.value })} /></label>
        <div className="bk-3">
          <label className="field"><span>Importance</span><select value={v.level} onChange={e => setV({ ...v, level: e.target.value })}><option value="info">Info — quiet</option><option value="important">Important — notifies everyone</option><option value="urgent">Urgent — notifies everyone</option></select></label>
          <label className="field"><span>Show for (days, 0 = always)</span><input type="number" min={0} max={365} value={v.days} onChange={e => setV({ ...v, days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })} /></label>
          <label className="field"><span>Pin to the top</span><input type="checkbox" checked={v.pinned} onChange={e => setV({ ...v, pinned: e.target.checked })} /></label>
        </div>
      </form>
    </Modal>
  );
}
