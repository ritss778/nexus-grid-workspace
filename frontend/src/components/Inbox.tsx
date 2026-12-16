// Personal notices ("For you"): a pop-up stack for new ones (bills, equipment forms, answers to review), and the Inbox page.
// An answered asset form opens the review pop-up straight away for IT, so the inventory can be updated there and then.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { safeInternalPath } from "../lib/safe";
import { Review } from "../pages/AssetConfirm";
import { useApp, usePoll } from "../store";
import { ago, Icon } from "./bits";
import { PageHeader, Skeleton } from "./ui";

export interface Notice { id: number; at: string; kind: string; title: string; body: string; link: string; read: boolean; data: Record<string, unknown> }
const KIND: Record<string, [string, string, string]> = {
  bill: ["sim", "#1797c8,#b45ae8", "Phone bill"], assets: ["clipboard-check", "#22a86a,#1797c8", "Equipment"],
  review: ["badge", "#ff9f0a,#ff6a3d", "To review"], info: ["bell", "#64d2ff,#5e5ce6", "Notice"],
  birthday: ["cake", "#ff6ad5,#ffd60a", "Birthday"], "birthday-me": ["cake", "#ffd60a,#ff6ad5", "Happy birthday!"], "birthday-wish": ["cake", "#ff6ad5,#bf5af2", "Birthday wish"],
};
const SEEN = "nexus-notice-popped";

export function useNotices() {
  return usePoll<{ unread: number; items: Notice[] }>("/api/notices", 60000);
}

export function NoticePopups() {
  const { data, refresh } = useNotices();
  const { can } = useApp();
  const nav = useNavigate();
  const [stack, setStack] = useState<Notice[]>([]), [review, setReview] = useState<number | null>(null);
  const popped = useRef<Set<number>>(new Set((() => { try { return JSON.parse(sessionStorage.getItem(SEEN) || "[]"); } catch { return []; } })()));
  useEffect(() => {
    const fresh = (data?.items || []).filter(n => !n.read && !popped.current.has(n.id));
    if (!fresh.length) return;
    fresh.forEach(n => popped.current.add(n.id));
    try { sessionStorage.setItem(SEEN, JSON.stringify([...popped.current].slice(-200))); } catch { /* private */ }
    const rv = fresh.find(n => n.kind === "review" && n.data?.popup && can("feature:asset_confirm", "full"));
    if (rv && review == null) setReview(Number(rv.data.request));
    setStack(s => [...fresh.filter(n => n !== rv).slice(0, 3), ...s].slice(0, 4));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = (ids: number[]) => api.post("/api/notices/read", { ids }).then(refresh).catch(() => undefined);
  const close = (n: Notice) => setStack(s => s.filter(x => x.id !== n.id));
  return (
    <>
      {stack.length > 0 && (
        <div className="npop-stack" role="status" aria-live="polite">
          {stack.map(n => { const k = KIND[n.kind] || KIND.info; return (
            <div key={n.id} className={"npop glass anim-pop" + (n.kind.startsWith("birthday") ? " bday-pop" : "")} style={{ ["--c1" as string]: k[1].split(",")[0], ["--c2" as string]: k[1].split(",")[1] }}>
              <span className="npop-ic"><Icon name={k[0]} size={18} /></span>
              <div className="grow"><small>{k[2]} · {ago(new Date(n.at).getTime() / 1000)}</small><b>{n.title}</b>{n.body && <p>{n.body}</p>}
                <div className="row-flex">{n.link && <button className="btn xs primary" onClick={() => { read([n.id]); close(n); if (n.kind === "review" && n.data?.request && can("feature:asset_confirm", "full")) setReview(Number(n.data.request)); else nav(safeInternalPath(n.link)); }}>{n.kind === "birthday" ? "🎉 Wish them" : n.kind === "birthday-me" ? "See your wishes" : "Open"}</button>}
                  <button className="btn xs" onClick={() => { read([n.id]); close(n); }}>Dismiss</button></div></div>
              <button className="ib sm" aria-label="Close" onClick={() => close(n)}><Icon name="x" size={13} /></button>
            </div>); })}
        </div>
      )}
      {review != null && <Review id={review} canEdit onClose={() => setReview(null)} onDone={() => { setReview(null); refresh(); }} />}
    </>
  );
}

export default function InboxPage() {
  const { data, error, refresh } = useNotices();
  const nav = useNavigate();
  const [f, setF] = useState("all");
  const items = (data?.items || []).filter(n => f === "all" || (f === "unread" ? !n.read : n.kind === f));
  const open = (n: Notice) => { if (!n.read) api.post("/api/notices/read", { ids: [n.id] }).then(refresh).catch(() => undefined); if (n.link) nav(safeInternalPath(n.link)); };
  return (
    <div className="page">
      <PageHeader title="Inbox" sub="Your phone bills, equipment forms and things waiting for you" icon="inbox" color={["#64d2ff", "#5e5ce6"]}
        actions={data && data.unread > 0 && <button className="btn" onClick={() => api.post("/api/notices/read", {}).then(refresh).catch(() => undefined)}><Icon name="check" size={14} />Mark all read</button>} />
      <div className="seg" style={{ marginBottom: 10 }}>{[["all", "All"], ["unread", `Unread${data?.unread ? ` ${data.unread}` : ""}`], ["bill", "Bills"], ["assets", "Equipment"], ["review", "To review"]].map(([k, l]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{l}</button>)}</div>
      {error && !data ? <div className="glass empty err">{error}</div> : !data ? <Skeleton rows={6} /> : items.length === 0 ? <div className="glass empty"><Icon name="inbox" size={30} /><p>Nothing here.</p></div> : (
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
