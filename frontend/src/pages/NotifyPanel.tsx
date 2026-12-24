// Notifications on this browser, the KILO-Workspace app and KILO-Shell (Phone alerts page). Backend: backend/app/notifyhub.py
import { useState } from "react";
import { api } from "../api";
import { ago, Icon } from "../components/bits";
import { Badge, Skeleton, uiConfirm } from "../components/ui";
import { speakText } from "../components/kilo/voice";
import { disablePush, enablePush, kiloAnnounce, pushWhy, SAY_KEY, saysCalls, usePushState } from "../lib/notifyDevice";
import { showDesktopNotification } from "../lib/notifyState";
import { useApp, usePoll } from "../store";

interface Device { id: number; kind: "web" | "android"; name: string; created: string; seen: string | null }
interface Settings { enabled: boolean; alerts: boolean; notices: boolean; min: string; cats: string[]; rules: string[]; quiet: { on: boolean; from: string; to: string }; crit_through: boolean }
interface View { can_alerts: boolean; settings: Settings; devices: Device[] }
const SEVS: [string, string][] = [["critical", "Critical only"], ["warning", "Critical + warnings"], ["info", "Everything"]];
const TEXT: Record<string, [string, string]> = {
  on: ["On", "ok"], off: ["Off", ""], ask: ["Not switched on", "warn"], blocked: ["Blocked in this browser", "crit"], failed: ["Only while the dashboard is open", "warn"], unsupported: ["Not possible in this browser", ""], unknown: ["Checking…", ""],
};

export function NotifyPanel() {
  const { toast } = useApp(), state = usePushState();
  const { data: d, error, refresh } = usePoll<View>("/api/notify", 60000);
  const [busy, setBusy] = useState(""), [say, setSay] = useState(saysCalls);
  const run = async (k: string, f: () => Promise<unknown>, ok?: string) => { if (busy) return; setBusy(k); try { await f(); if (ok) toast(ok); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(""); } };
  if (error && !d) return <section className="panel glass"><div className="empty err"><p>{error}</p><button className="btn sm" onClick={refresh}>Retry</button></div></section>;
  if (!d) return <Skeleton cards={1} />;
  const s = d.settings, upd = (x: Partial<Settings>) => run("save", () => api.put("/api/notify/settings", { ...s, ...x }), "Saved");
  const [label, tone] = TEXT[state];
  return (
    <div className="push-grid">
      <section className="panel glass">
        <header><h2>This device</h2><Badge tone={tone}>{label}</Badge></header>
        <p>Calls, meetings, chat messages and your notices pop up here, also when the dashboard is closed. The text is encrypted for this browser only.</p>
        {state === "failed" && <div className="push-warn"><Icon name="alert" size={15} />{pushWhy()}</div>}
        {state === "blocked" && <div className="push-warn"><Icon name="alert" size={15} />Click the lock icon next to the address, allow Notifications, then reload the page.</div>}
        <div className="row-flex" style={{ gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
          {state === "on" ? <button className="btn" disabled={!!busy} onClick={() => run("off", disablePush, "Notifications are off on this device")}>Turn off here</button>
            : !["unsupported", "unknown"].includes(state) && <button className="btn primary" disabled={!!busy} onClick={() => run("on", async () => { const r = await enablePush(); if (r !== "on") throw new Error(pushWhy() || "Notifications are blocked in this browser's site settings."); }, "Notifications are on")}><Icon name="bell" size={15} />{state === "failed" ? "Try again" : "Turn on"}</button>}
          <button className="btn" disabled={!!busy} onClick={() => run("test", () => api.post("/api/notify/test").then(() => state === "on" ? undefined : showDesktopNotification("Notifications work", "This is a test from the NEXUS-GRID dashboard.", "ga-test", "/push")), "Test sent to all your devices")}><Icon name="send" size={14} />Send a test</button>
          <button className="btn" disabled={!!busy} onClick={() => run("call", () => api.post("/api/notify/test?call=true").then(() => state === "on" ? undefined : kiloAnnounce("KILO is calling you. This is only a test.")), "KILO is calling your devices")}><Icon name="phone" size={14} />Test call</button>
        </div>
        <label className="push-sw"><input type="checkbox" checked={say} onChange={e => { setSay(e.target.checked); try { localStorage.setItem(SAY_KEY, e.target.checked ? "1" : "0"); } catch { /* private mode */ } if (e.target.checked) speakText("I will tell you who is calling."); }} /><i />KILO says out loud who is calling</label>
        <h3 style={{ marginTop: 16 }}>Your devices</h3>
        {!(d.devices || []).length ? <p className="faint">None yet. On an Android phone, sign in to the KILO-Workspace app and allow notifications. KILO-Shell on Windows needs nothing.</p>
          : <div className="rows">{(d.devices || []).map(x => <div key={x.id} className="push-row"><span><b>{x.name}</b><small>{x.kind === "web" ? "Browser" : "KILO-Workspace"} · {x.seen ? `last used ${ago(new Date(x.seen).getTime() / 1000)}` : "nothing sent yet"}</small></span>
            <button className="btn xs" disabled={!!busy} onClick={async () => { if (await uiConfirm({ title: "Remove this device?", text: `${x.name} gets no more notifications.`, danger: true, confirmLabel: "Remove" })) void run("del", () => api.del(`/api/notify/device/${x.id}`), "Removed"); }}>Remove</button></div>)}</div>}
      </section>
      <section className="panel glass">
        <header><h2>What you get</h2><small>on all your devices</small></header>
        <label className="push-sw"><input type="checkbox" checked={s.enabled} onChange={e => void upd({ enabled: e.target.checked })} /><i />Notifications on</label>
        <label className="push-sw"><input type="checkbox" checked={s.notices} onChange={e => void upd({ notices: e.target.checked })} /><i />My notices and meeting reminders</label>
        {d.can_alerts && <>
          <label className="push-sw"><input type="checkbox" checked={s.alerts} onChange={e => void upd({ alerts: e.target.checked })} /><i />System alerts from the bell</label>
          <div className={"push-sub" + (s.alerts ? "" : " off")}><small>How serious</small><div className="seg">{SEVS.map(([k, l]) => <button key={k} className={s.min === k ? "on" : ""} onClick={() => void upd({ min: k })}>{l}</button>)}</div></div>
        </>}
        <label className="push-sw"><input type="checkbox" checked={s.quiet.on} onChange={e => void upd({ quiet: { ...s.quiet, on: e.target.checked } })} /><i />Quiet hours
          <input key={`f-${s.quiet.from}`} type="time" aria-label="From" defaultValue={s.quiet.from} onBlur={e => { if (e.target.value && e.target.value !== s.quiet.from) void upd({ quiet: { ...s.quiet, from: e.target.value } }); }} /> – <input key={`t-${s.quiet.to}`} type="time" aria-label="To" defaultValue={s.quiet.to} onBlur={e => { if (e.target.value && e.target.value !== s.quiet.to) void upd({ quiet: { ...s.quiet, to: e.target.value } }); }} /></label>
        <small className="faint">Calls always ring, also in quiet hours. To silence them too, set your chat status to Do not disturb. Muted chats stay quiet.</small>
      </section>
    </div>
  );
}
