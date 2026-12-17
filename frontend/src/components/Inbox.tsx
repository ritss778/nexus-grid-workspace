// Personal notices ("For you"): the Inbox page.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useNotices, type Notice } from "../lib/notifyState";
import { safeInternalPath } from "../lib/safe";
import { useApp } from "../store";
import { ago, EmptyState, Icon } from "./bits";
import { PageHeader, Skeleton } from "./ui";

export { NoticePopups } from "./NoticePopups";
export { useNotices, type Notice };

const KIND: Record<string, [string, string, string]> = {
  bill: ["sim", "#1797c8,#b45ae8", "Phone bill"], assets: ["clipboard-check", "#22a86a,#1797c8", "Equipment"],
  review: ["badge", "#ff9f0a,#ff6a3d", "To review"], info: ["bell", "#64d2ff,#5e5ce6", "Notice"],
  birthday: ["cake", "#ff6ad5,#ffd60a", "Birthday"], "birthday-me": ["cake", "#ffd60a,#ff6ad5", "Happy birthday!"], "birthday-wish": ["cake", "#ff6ad5,#bf5af2", "Birthday wish"],
};

export default function InboxPage() {
  const { data, error, refresh, mutate } = useNotices();
  const { toast } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState("all");
  const [busy, setBusy] = useState(false);
  const items = (data?.items || []).filter(n => f === "all" || (f === "unread" ? !n.read : n.kind === f));
  const open = (n: Notice) => {
    if (!n.read) {
      const prev = data;
      mutate(cur => cur ? { ...cur, unread: Math.max(0, cur.unread - 1), items: cur.items.map(x => (x.id === n.id ? { ...x, read: true } : x)) } : cur);
      api.post("/api/notices/read", { ids: [n.id] }).then(refresh).catch((e: Error) => {
        mutate(prev);
        toast(e.message || "Could not mark as read");
      });
    }
    if (n.link) nav(safeInternalPath(n.link));
  };
  const markAllRead = async () => {
    if (busy) return;
    setBusy(true);
    const prev = data;
    mutate(cur => cur ? { ...cur, unread: 0, items: cur.items.map(x => ({ ...x, read: true })) } : cur);
    try { await api.post("/api/notices/read", {}); await refresh(); toast("All marked read"); }
    catch (e) { mutate(prev); toast((e as Error).message || "Could not mark all as read"); }
    finally { setBusy(false); }
  };
  return (
    <div className="page">
      <PageHeader title="Inbox" sub="Your phone bills, equipment forms and things waiting for you" icon="inbox" color={["#64d2ff", "#5e5ce6"]}
        actions={data && data.unread > 0 && <button className="btn" disabled={busy} onClick={markAllRead}><Icon name="check" size={14} />{busy ? "Saving…" : "Mark all read"}</button>} />
      <div className="seg" style={{ marginBottom: 10 }}>{[["all", "All"], ["unread", `Unread${data?.unread ? ` ${data.unread}` : ""}`], ["bill", "Bills"], ["assets", "Equipment"], ["review", "To review"]].map(([k, l]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{l}</button>)}</div>
      {error && !data ? <div className="glass empty err"><p>{error}</p><button className="btn" onClick={() => refresh()}>Retry</button></div> : !data ? <Skeleton rows={6} /> : items.length === 0 ? <div className="glass"><EmptyState icon="inbox" title={f === "unread" ? "Nothing unread" : "Your inbox is clear"} hint="Bills, equipment forms, and personal notices will show up here." /></div> : (
        <div className="inbox anim-stagger">
          {items.map(n => { const k = KIND[n.kind] || KIND.info; return (
            <button key={n.id} className={"inbox-row glass" + (n.read ? " read" : "")} onClick={() => open(n)} style={{ ["--c1" as string]: k[1].split(",")[0], ["--c2" as string]: k[1].split(",")[1] }}>
              <span className="npop-ic"><Icon name={k[0]} size={18} /></span>
              <span className="grow"><b>{n.title}</b>{n.body && <small>{n.body}</small>}</span>
              <small className="faint nowrap">{ago(new Date(n.at).getTime() / 1000)}</small>
              {!n.read && <i className="unread-dot" aria-label="unread" />}
            </button>); })}
        </div>
      )}
    </div>
  );
}
