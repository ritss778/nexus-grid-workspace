// Shout-outs — thank a colleague in public. They get a notice; the board shows the latest and this month's most-thanked people.
// Backend: engage.py /api/kudos.
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { MultiPicker, type Hit } from "../components/pickers";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ago = (s: string) => { const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : new Date(s).toLocaleDateString([], { day: "numeric", month: "short" }); };

export default function Kudos() {
  const { toast, me } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/kudos", 60000);
  const [who, setWho] = useState<Hit[]>([]), [badge, setBadge] = useState("thanks"), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  if (err && !d) return <div className="page"><PageHeader title="Shout-outs" icon="heart" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const send = async () => { if (busy || !who.length || msg.trim().length < 3) return; setBusy(true); try { await api.post("/api/kudos", { to: who[0].key, message: msg, badge }); toast("Shout-out sent"); setMsg(""); setWho([]); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const del = async (k: Item) => { if (!(await uiConfirm({ title: "Remove shout-out", text: `Remove this shout-out for ${k.to}?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/kudos/${k.id}`); refresh(); } catch (e) { toast((e as Error).message); } };
  const feature = async (k: Item) => { try { await api.post(`/api/kudos/${k.id}/feature`, {}); refresh(); } catch (e) { toast((e as Error).message); } };
  const mine = me.user.username;
  const badges = (d.badges || {}) as Record<string, string>, items = (d.items || []) as Item[], top = (d.top || []) as Item[];
  return (
    <div className="page">
      <PageHeader title="Shout-outs" sub={d.mine ? `${d.mine} thank-you${d.mine === 1 ? "" : "s"} for you this month` : "Say thanks to a colleague — it makes their day."} icon="heart" color={["#ff6a88", "#ff453a"]} />
      <div className="nt-layout">
        <div>
          <section className="panel glass"><header><h2>Thank someone</h2></header>
            <form className="bk-form" onSubmit={e => { e.preventDefault(); void send(); }}>
              <div className="field"><span>Who? <em aria-hidden="true">*</em></span><MultiPicker value={who} onChange={h => setWho(h.slice(-1))} kinds="user" placeholder="Search a colleague…" /></div>
              <div className="kd-badges" role="radiogroup" aria-label="Badge">{Object.entries(badges).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={badge === k} className={badge === k ? "on" : ""} onClick={() => setBadge(k)}>{l}</button>)}</div>
              <label className="field"><span>What did they do? <em aria-hidden="true">*</em></span><textarea rows={3} maxLength={500} value={msg} onChange={e => setMsg(e.target.value)} placeholder="Thanks for staying late to fix the invoice run…" /></label>
              <div><button type="submit" className="btn primary" disabled={busy || !who.length || msg.trim().length < 3}>{busy ? "Sending…" : "Send shout-out"}</button></div>
            </form></section>
          {items.map(k => (
            <section key={k.id} className="panel glass kd-card"><header><h2>{k.featured ? "🌟 " : ""}{k.badge_label}</h2><small>{ago(k.at)}</small></header>
              <p style={{ margin: "4px 0" }}><b>{k.from}</b> → <b>{k.to}</b></p><p className="an-body" style={{ margin: 0 }}>{k.message}</p>
              {(k.from_user === mine || d.manager) && <footer style={{ display: "flex", gap: 6 }}>{d.manager && <button className="btn sm" onClick={() => feature(k)}>{k.featured ? "★ Unfeature" : "☆ Shout-out of the week"}</button>}{k.from_user === mine && <button className="btn sm" onClick={() => del(k)}>Remove</button>}</footer>}</section>))}
          {!items.length && <section className="panel glass"><div className="faint">No shout-outs yet — be the first.</div></section>}
        </div>
        <aside className="panel glass nt-focus"><header><h2>Most thanked</h2><small>last 30 days</small></header>
          {top.length ? <div className="rows">{top.map((t, i) => <div key={t.user} className="bk-mine"><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><b>{i < 3 ? ["🥇", "🥈", "🥉"][i] : <Icon name="star" size={14} />} {t.name}</b></span><small>{t.count}</small></div>)}</div> : <div className="faint">Nobody yet.</div>}</aside>
      </div>
    </div>
  );
}
