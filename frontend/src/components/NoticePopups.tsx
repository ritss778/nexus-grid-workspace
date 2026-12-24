import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { kiloAnnounce, pushOn } from "../lib/notifyDevice";
import { showDesktopNotification, useNotices, type Notice } from "../lib/notifyState";
import { safeInternalPath } from "../lib/safe";
import { useApp } from "../store";
import { ago, Icon } from "./bits";

const ReviewLazy = lazy(() => import("../pages/AssetConfirm").then(m => ({ default: m.Review })));

const KIND: Record<string, [string, string, string]> = {
  bill: ["sim", "#1797c8,#b45ae8", "Phone bill"],
  assets: ["clipboard-check", "#22a86a,#1797c8", "Equipment"],
  review: ["badge", "#ff9f0a,#ff6a3d", "To review"],
  "meeting.soon": ["calendar", "#1f6bff,#7a5cff", "Meeting"],
  info: ["bell", "#64d2ff,#5e5ce6", "Notice"],
  birthday: ["cake", "#ff6ad5,#ffd60a", "Birthday"],
  "birthday-me": ["cake", "#ffd60a,#ff6ad5", "Happy birthday!"],
  "birthday-wish": ["cake", "#ff6ad5,#bf5af2", "Birthday wish"],
};
const SEEN = "nexus-notice-popped";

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
    const soon = fresh.find(n => n.kind === "meeting.soon");
    if (soon) kiloAnnounce(`Your meeting: ${soon.title}`);
    if (document.hidden && !pushOn()) fresh.slice(0, 3).forEach(n => void showDesktopNotification(n.title, n.body || "", `notice-${n.id}`, n.link || "/inbox"));
    const rv = fresh.find(n => n.kind === "review" && n.data?.popup && Number(n.data?.request) > 0 && can("feature:asset_confirm", "full"));   // only request approvals have a request id (employee-data notices go to their page)
    if (rv) setReview(prev => prev ?? Number(rv.data.request));
    setStack(s => [...fresh.filter(n => n !== rv).slice(0, 3), ...s].slice(0, 4));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = (ids: number[]) => api.post("/api/notices/read", { ids }).then(refresh).catch(() => undefined);
  const close = (n: Notice) => setStack(s => s.filter(x => x.id !== n.id));
  return (
    <>
      {stack.length > 0 && (
        <div className="npop-stack" role="status" aria-live="polite">
          {stack.map(n => {
            const k = KIND[n.kind] || KIND.info;
            return (
              <div key={n.id} className={"npop glass anim-pop" + ((n.kind || "").startsWith("birthday") ? " bday-pop" : "")} style={{ ["--c1" as string]: k[1].split(",")[0], ["--c2" as string]: k[1].split(",")[1] }}>
                <span className="npop-ic"><Icon name={k[0]} size={18} /></span>
                <div className="grow">
                  <small>{k[2]} · {ago(new Date(n.at).getTime() / 1000)}</small>
                  <b>{n.title}</b>
                  {n.body && <p>{n.body}</p>}
                  <div className="row-flex">
                    {n.link && <button className="btn xs primary" onClick={() => { read([n.id]); close(n); if (n.kind === "review" && Number(n.data?.request) > 0 && can("feature:asset_confirm", "full")) setReview(Number(n.data.request)); else nav(safeInternalPath(n.link)); }}>{n.kind === "birthday" ? "🎉 Wish them" : n.kind === "birthday-me" ? "See your wishes" : "Open"}</button>}
                    <button className="btn xs" onClick={() => { read([n.id]); close(n); }}>Dismiss</button>
                  </div>
                </div>
                <button className="ib sm" aria-label="Close" onClick={() => close(n)}><Icon name="x" size={13} /></button>
              </div>
            );
          })}
        </div>
      )}
      {review != null && (
        <Suspense fallback={null}>
          <ReviewLazy id={review} canEdit onClose={() => setReview(null)} onDone={() => { setReview(null); refresh(); }} />
        </Suspense>
      )}
    </>
  );
}
