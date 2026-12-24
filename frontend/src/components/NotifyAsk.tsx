// Asks once whether this browser may show notifications, connects it, and passes on what the worker reports (an opened call, a test).
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useChat } from "../chat/ChatStore";
import { enablePush, kiloAnnounce, pushWhy, startPush, usePushState } from "../lib/notifyDevice";
import { safeInternalPath } from "../lib/safe";
import { useApp } from "../store";
import { Icon } from "./bits";

const LATER = "ga-notify-later";

export function NotifyAsk() {
  const state = usePushState(), nav = useNavigate(), { toast } = useApp(), chat = useChat();
  const [later, setLater] = useState(() => { try { return Number(localStorage.getItem(LATER) || 0) > Date.now(); } catch { return true; } }), [busy, setBusy] = useState(false);
  useEffect(() => { void startPush(); }, []);
  const answer = chat?.answer;
  useEffect(() => {                                    // opened from a call notification: /chat?room=…&answer=…
    const go = (search: string, ask: boolean) => {
      const q = new URLSearchParams(search), room = q.get("room"), id = q.get("answer");
      if (!room || !id || !answer) return false;
      void answer(room, id, q.get("media") === "video" ? "video" : q.get("media") === "screen" ? "screen" : "voice", ask).catch(e => toast((e as Error).message));
      return true;
    };
    if (go(location.search, true)) nav(`/chat?room=${encodeURIComponent(new URLSearchParams(location.search).get("room") || "")}`, { replace: true });
    const h = (m: MessageEvent) => {
      const d = m.data || {};
      if (d.ga === "open" && typeof d.url === "string") { const to = safeInternalPath(d.url); if (to) { const [p, s = ""] = to.split("?"); nav(go(s, false) ? `${p}?room=${encodeURIComponent(new URLSearchParams(s).get("room") || "")}` : to); } }
      if (d.ga === "notify" && d.ev?.test && d.ev.kind === "call") kiloAnnounce(String(d.ev.say || ""));
    };
    navigator.serviceWorker?.addEventListener("message", h);
    return () => navigator.serviceWorker?.removeEventListener("message", h);
  }, [answer, nav, toast]);
  if (state !== "ask" || later) return null;
  const wait = () => { try { localStorage.setItem(LATER, String(Date.now() + 14 * 86400e3)); } catch { /* private mode */ } setLater(true); };
  return (
    <div className="npop-stack" role="dialog" aria-label="Turn on notifications">
      <div className="npop glass anim-pop" style={{ ["--c1" as string]: "#1f6bff", ["--c2" as string]: "#7a5cff" }}>
        <span className="npop-ic"><Icon name="bell" size={18} /></span>
        <div className="grow">
          <small>KILO</small>
          <b>Shall I tell you when somebody calls?</b>
          <p>Calls, meetings, messages and notices then reach this device, also when the dashboard is closed.</p>
          <div className="row-flex">
            <button className="btn xs primary" disabled={busy} onClick={async () => { setBusy(true); try { const s = await enablePush(); wait(); toast(s === "on" ? "Notifications are on" : s === "failed" ? pushWhy() : "Notifications are blocked in this browser's site settings"); } catch (e) { toast((e as Error).message || "Could not turn on notifications"); } finally { setBusy(false); } }}>Turn on</button>
            <button className="btn xs" onClick={wait}>Not now</button>
          </div>
        </div>
      </div>
    </div>
  );
}
