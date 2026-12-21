// Rewards — spend points on small rewards; management approves. Points never affect pay.
// Backend: grow.py /api/rewards, /api/rewards/{id}/redeem, /api/redemptions/{id}, /api/points/award.
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { MultiPicker, type Hit } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { celebrate, CelebrateHost } from "../components/Celebrate";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ST: Record<string, string> = { pending: "warn", approved: "info", delivered: "ok", rejected: "crit" };

export default function Rewards() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/rewards", 60000);
  const [edit, setEdit] = useState<Item | null>(null), [award, setAward] = useState(false), [who, setWho] = useState<Hit[]>([]), [aw, setAw] = useState({ points: 25, reason: "" });
  if (err && !d) return <div className="page"><PageHeader title="Rewards" icon="coins" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const redeem = async (r: Item) => { if (!(await uiConfirm({ title: r.title, text: `Use ${r.cost} points for this? Management will confirm it.`, confirmLabel: "Use points" }))) return;
    try { await api.post(`/api/rewards/${r.id}/redeem`, {}); celebrate(); toast("Request sent 🎁"); refresh(); } catch (e) { toast((e as Error).message); } };
  const decide = async (x: Item, status: string) => { const note = await uiPrompt({ title: `${status === "rejected" ? "Decline" : status === "approved" ? "Approve" : "Mark delivered"}: ${x.title} for ${x.name}`, label: "Note to the employee (optional)" });
    if (note === null) return; try { await api.post(`/api/redemptions/${x.id}`, { status, note }); refresh(); } catch (e) { toast((e as Error).message); } };
  const save = async () => { if (!edit) return; try { await api.post(`/api/rewards?rid=${edit.id || 0}`, edit); toast("Saved"); setEdit(null); refresh(); } catch (e) { toast((e as Error).message); } };
  const give = async () => { if (!who.length || aw.reason.trim().length < 3) return; try { await api.post("/api/points/award", { to: who[0].key, ...aw }); toast("Points awarded ⭐"); setAward(false); setWho([]); setAw({ points: 25, reason: "" }); } catch (e) { toast((e as Error).message); } };
  const items = (d.items || []) as Item[], mine = (d.mine || []) as Item[], queue = (d.queue || []) as Item[];
  return (
    <div className="page">
      <CelebrateHost />
      <PageHeader title="Rewards" sub={`You have ${d.points} points. Small thank-yous for real contributions.`} icon="coins" color={["#ffd60a", "#30d158"]}
        actions={d.manager ? <><button className="btn" onClick={() => setAward(true)}><Icon name="star" size={14} />Award points</button><button className="btn primary" onClick={() => setEdit({ id: 0, title: "", text: "", icon: "🎁", cost: 100, stock: -1, active: true })}><Icon name="plus" size={14} />New reward</button></> : undefined} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))", gap: 12 }}>
        {items.map(r => <section key={r.id} className="panel glass" style={{ margin: 0, opacity: r.active ? 1 : .6 }}>
          <div style={{ fontSize: 34 }} aria-hidden>{r.icon}</div><h2 style={{ margin: "4px 0", fontSize: 16 }}>{r.title}</h2>{!r.active && <Badge>draft — not visible to staff</Badge>}
          <p className="faint" style={{ margin: "4px 0 10px", fontSize: 13 }}>{r.text}</p>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><Badge tone="info">{r.cost} pts</Badge>{r.stock >= 0 && <small className="faint">{r.stock} left</small>}<span style={{ flex: 1 }} />
            {d.manager && <button className="btn sm" onClick={() => setEdit({ ...r })}>Edit</button>}
            {r.active && <button className="btn sm primary" disabled={d.points < r.cost || r.stock === 0} onClick={() => redeem(r)}>{d.points < r.cost ? `${r.cost - d.points} to go` : "Get it"}</button>}</div></section>)}
        {!items.length && <section className="panel glass"><div className="faint">No rewards yet — management is setting them up.</div></section>}
      </div>
      {d.manager && <section className="panel glass"><header><h2>Requests to handle</h2>{queue.length > 0 && <Badge tone="warn">{queue.length}</Badge>}</header><div className="rows">
        {queue.map(x => <div key={x.id} className="bk-mine"><span><b>{x.name}: {x.title}</b><small>{x.cost} pts · {new Date(x.at).toLocaleDateString()}</small></span><Badge tone={ST[x.status]}>{x.status}</Badge>
          {x.status === "pending" && <button className="btn sm primary" onClick={() => decide(x, "approved")}>Approve</button>}<button className="btn sm" onClick={() => decide(x, "delivered")}>Delivered</button><button className="btn sm" onClick={() => decide(x, "rejected")}>Decline</button></div>)}
        {!queue.length && <div className="faint">Nothing waiting.</div>}</div></section>}
      <section className="panel glass"><header><h2>My requests</h2></header><div className="rows">
        {mine.map(x => <div key={x.id} className="bk-mine"><span><b>{x.title}</b><small>{x.cost} pts · {new Date(x.at).toLocaleDateString()}{x.note ? ` · ${x.note}` : ""}</small></span><Badge tone={ST[x.status]}>{x.status}</Badge></div>)}
        {!mine.length && <div className="faint">You haven't used any points yet.</div>}</div></section>
      {edit && <Modal title={edit.id ? "Edit reward" : "New reward"} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" disabled={(edit.title || "").trim().length < 3} onClick={save}>Save</button></>}>
        <div style={{ display: "flex", gap: 8 }}><label className="field" style={{ width: 80 }}><span>Icon</span><input className="input" maxLength={8} value={edit.icon} onChange={e => setEdit({ ...edit, icon: e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}><span>Title</span><input className="input" maxLength={120} value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} /></label></div>
        <label className="field"><span>Description</span><textarea rows={2} maxLength={500} value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} /></label>
        <div style={{ display: "flex", gap: 8 }}><label className="field" style={{ flex: 1 }}><span>Cost (points)</span><input className="input" type="number" min={1} value={edit.cost} onChange={e => setEdit({ ...edit, cost: +e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}><span>Stock (-1 = unlimited)</span><input className="input" type="number" min={-1} value={edit.stock} onChange={e => setEdit({ ...edit, stock: +e.target.value })} /></label></div>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} />Visible to staff</label>
      </Modal>}
      {award && <Modal title="Award points" onClose={() => setAward(false)} footer={<><button className="btn" onClick={() => setAward(false)}>Cancel</button><button className="btn primary" disabled={!who.length || aw.reason.trim().length < 3} onClick={give}>Award</button></>}>
        <div className="field"><span>Who?</span><MultiPicker value={who} onChange={h => setWho(h.slice(-1))} kinds="user" placeholder="Search a colleague…" /></div>
        <label className="field"><span>Points (1–500)</span><input className="input" type="number" min={1} max={500} value={aw.points} onChange={e => setAw({ ...aw, points: +e.target.value })} /></label>
        <label className="field"><span>Why?</span><input className="input" maxLength={200} value={aw.reason} onChange={e => setAw({ ...aw, reason: e.target.value })} placeholder="e.g. Handled the audit visit brilliantly" /></label>
      </Modal>}
    </div>
  );
}
