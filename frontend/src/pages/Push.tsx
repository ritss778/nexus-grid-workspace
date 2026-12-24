// Phone alerts — push notifications to the ntfy app (our own server, push.example.com). Backend: backend/app/push.py.
// Everyone can turn it on for their personal notices; people who see the bell also get estate alerts, filtered their way.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";
import { AlertRecipients } from "./alert-recipients";
import { NotifyPanel } from "./NotifyPanel";
import "./alert-recipients.css";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SEVS: [string, string][] = [["critical", "Critical only"], ["warning", "Critical + warnings"], ["info", "Everything"]];
const ago = (t?: number) => (!t ? "never" : (() => { const s = Date.now() / 1000 - t; return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; })());

export default function Push() {
  const { me, toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const isAdmin = !!(me.user.superadmin || me.user.role === "admin");
  const tab = isAdmin && sp.get("tab") === "recipients" ? "recipients" : "mine";
  const { data: d, error: err, refresh } = usePoll<Item>(tab === "mine" ? "/api/push" : null, 60000);
  const { data: al } = usePoll<Item>(tab === "mine" && d?.can_alerts ? "/api/live/alerts" : null, 300000);
  const [pw, setPw] = useState(""), [busy, setBusy] = useState(""), [st, setSt] = useState<Item | null>(null), [dirty, setDirty] = useState(false);
  useEffect(() => { if (d?.settings && !dirty) setSt(d.settings); }, [d, dirty]);
  const tabsBar = isAdmin ? (
    <div className="ar-tabs" role="tablist" aria-label="Phone alerts sections">
      <button type="button" role="tab" aria-selected={tab === "mine"} className={`ar-tab${tab === "mine" ? " on" : ""}`} onClick={() => setSp({})}>My phone</button>
      <button type="button" role="tab" aria-selected={tab === "recipients"} className={`ar-tab${tab === "recipients" ? " on" : ""}`} onClick={() => setSp({ tab: "recipients" })}>Who gets alerts</button>
    </div>
  ) : null;
  if (tab === "recipients") {
    return (
      <div className="page push">
        <PageHeader title="Notifications" sub="Who hears about it when a system has a problem." icon="smartphone" color={["#ff9f0a", "#ff453a"]} />
        {tabsBar}
        <AlertRecipients />
      </div>
    );
  }
  if (err && !d) return <div className="page push"><PageHeader title="Notifications" icon="smartphone" />{tabsBar}<div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page">{tabsBar}<Skeleton cards={3} /></div>;
  const run = async (k: string, f: () => Promise<unknown>, ok?: string) => { if (busy) return; setBusy(k); try { await f(); if (ok) toast(ok); } catch (e) { toast((e as Error).message); } finally { setBusy(""); } };
  const setup = () => run("setup", async () => { const r = await api.post<Item>("/api/push/setup"); setPw(r.password); refresh(); });
  const save = () => run("save", async () => { await api.put("/api/push/settings", st); setDirty(false); refresh(); }, "Saved");
  const upd = (k: string, v: unknown) => { setSt(s => ({ ...(s || {}), [k]: v })); setDirty(true); };
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copied")).catch(() => toast("Copy failed"));
  const cats: [string, string][] = Object.entries((al?.cats || {}) as Record<string, string>);
  const mobile = /android|iphone|ipad/i.test(navigator.userAgent);

  return (
    <div className="page push">
      <PageHeader title="Notifications" sub="Who is calling, new messages, meetings and alerts, on this device and your phone." icon="smartphone" color={["#ff9f0a", "#ff453a"]} />
      {tabsBar}
      <NotifyPanel />
      <h2 style={{ margin: "22px 0 10px" }}>iPhone, or without the KILO-Workspace app: the ntfy app</h2>
      {!d.on ? (
        <section className="panel glass push-hero">
          <div className="push-art"><Icon name="smartphone" size={46} /><span className="b1" /><span className="b2" /></div>
          <div>
            <h2>Alerts in your pocket</h2>
            <p>{d.can_alerts ? "Critical problems (a server down, a backup that failed, an attack) reach your phone within a minute — with quiet hours and the categories you choose." : "Your bills, forms to fill in and things waiting for you reach your phone the moment they arrive."}</p>
            <ul className="push-pts"><li><Icon name="check" size={14} />Your own private channel — only you can read it</li><li><Icon name="check" size={14} />Free ntfy app for Android and iPhone</li><li><Icon name="check" size={14} />Turn it off any time</li></ul>
            <button className="btn primary" disabled={!!busy} onClick={setup}><Icon name="bell" size={15} />{busy ? "Setting up…" : "Turn on phone alerts"}</button>
          </div>
        </section>
      ) : (
        <div className="push-grid">
          <section className="panel glass">
            <header><h2>Connect your phone</h2><small>three steps, once</small></header>
            <ol className="push-steps">
              <li><b>Install ntfy</b><span><a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noopener noreferrer">Android (Google Play)</a> · <a href="https://apps.apple.com/app/ntfy/id1625396347" target="_blank" rel="noopener noreferrer">iPhone (App Store)</a></span></li>
              <li><b>Add the subscription</b>{mobile ? <span>{/^ntfy:\/\/|^https?:\/\//i.test(String(d.deep_link || "")) ? <a className="btn primary sm" href={String(d.deep_link)}>Open in the ntfy app</a> : null}</span> : <span>Scan this with your phone's camera, or in ntfy tap <b>+</b>, choose <i>Use another server</i>: <code>{d.server}</code>, topic <code className="copy" onClick={() => copy(d.topic)}>{d.topic}</code></span>}
                {!mobile && <div className="push-qr" dangerouslySetInnerHTML={{ __html: d.qr }} />}</li>
              <li><b>Sign in when ntfy asks</b><span>Username <code className="copy" onClick={() => copy(d.user)}>{d.user}</code>
                {pw ? <> · password <code className="copy pw" onClick={() => copy(pw)}>{pw}</code><small className="warn-t">Shown only now — copy it into the app.</small></> : <> · <button className="btn sm" disabled={!!busy} onClick={() => run("setup", async () => { const r = await api.post<Item>("/api/push/setup"); setPw(r.password); }, "New password made")}>Show a new password</button></>}</span></li>
            </ol>
            <div className="row-flex" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn" disabled={!!busy} onClick={() => run("test", () => api.post("/api/push/test"), "Test sent — check your phone")}><Icon name="send" size={14} />Send a test</button>
              <button className="btn danger" disabled={!!busy} onClick={async () => { if (await uiConfirm({ title: "Turn off phone alerts", text: "Turn phone alerts off and remove your ntfy login?", danger: true, confirmLabel: "Turn off" })) run("off", async () => { await api.del("/api/push"); setPw(""); refresh(); }, "Phone alerts are off"); }}><Icon name="trash" size={14} />Turn off</button>
              <small className="faint" style={{ alignSelf: "center" }}>{d.sent || 0} sent · last {ago(d.last)}</small>
            </div>
            {d.reachable === false && <div className="push-warn"><Icon name="alert" size={15} />Phones can't reach <b>{d.server}</b> from the internet yet — it needs a Cloudflare Tunnel hostname (IT).</div>}
          </section>
          {st && <section className="panel glass">
            <header><h2>What reaches your phone</h2>{dirty && <button className="btn primary sm" style={{ marginLeft: "auto" }} disabled={!!busy} onClick={save}>Save</button>}</header>
            <label className="push-sw"><input type="checkbox" checked={!!st.enabled} onChange={e => upd("enabled", e.target.checked)} /><i />Phone alerts on</label>
            <label className="push-sw"><input type="checkbox" checked={!!st.notices} onChange={e => upd("notices", e.target.checked)} /><i />My notices (bills, forms, reviews, birthdays)</label>
            {d.can_alerts && <>
              <label className="push-sw"><input type="checkbox" checked={!!st.alerts} onChange={e => upd("alerts", e.target.checked)} /><i />Estate alerts from the bell</label>
              <div className={"push-sub" + (st.alerts ? "" : " off")}>
                <small>How serious</small>
                <div className="seg">{SEVS.map(([k, l]) => <button key={k} className={st.min === k ? "on" : ""} onClick={() => upd("min", k)}>{l}</button>)}</div>
                {cats.length > 0 && <><small>Categories (tap to leave out)</small>
                  <div className="push-chips">{cats.map(([k, l]) => { const off = (st.cats || []).includes(k); return <button key={k} className={off ? "off" : "on"} onClick={() => upd("cats", off ? st.cats.filter((c: string) => c !== k) : [...(st.cats || []), k])}>{off ? "✕ " : "✓ "}{l}</button>; })}</div></>}
              </div>
            </>}
            <label className="push-sw"><input type="checkbox" checked={!!st.quiet?.on} onChange={e => upd("quiet", { ...st.quiet, on: e.target.checked })} /><i />Quiet hours
              <input type="time" value={st.quiet?.from || "22:00"} onChange={e => upd("quiet", { ...st.quiet, from: e.target.value })} /> – <input type="time" value={st.quiet?.to || "07:00"} onChange={e => upd("quiet", { ...st.quiet, to: e.target.value })} /></label>
            {d.can_alerts && <label className="push-sw"><input type="checkbox" checked={!!st.crit_through} onChange={e => upd("crit_through", e.target.checked)} /><i />Critical alerts still come through in quiet hours</label>}
            <small className="faint">The bell's own mute (on this browser) doesn't change your phone — these settings do.</small>
          </section>}
        </div>
      )}
      {d.people && <section className="panel glass">
        <header><h2>Who has phone alerts</h2><small>{d.people.length} people · superadmins only</small></header>
        {!d.people.length ? <div className="faint">Nobody yet.</div> : <div className="rows">{d.people.map((x: Item) => <div key={x.username} className="push-row"><span><b>{x.name || x.username}</b><small>{x.username}</small></span>
          <Badge tone={x.alerts ? "info" : ""}>{x.alerts ? "alerts + notices" : "notices"}</Badge><small className="faint">{x.sent || 0} sent · {ago(x.last)}</small></div>)}</div>}
      </section>}
    </div>
  );
}
