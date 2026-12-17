// Leave planner — ask for leave, see your balance for the year, approvers decide (HR, the department's managers, IT) and see who is away.
// Backend: extras.py /api/leave (working days Mon–Fri, clash check, notices to approvers and back to the requester).
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, Tile, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dshort = (s: string) => new Date(s + "T00:00").toLocaleDateString([], { day: "numeric", month: "short" });
const range = (r: Item) => r.start === r.end ? dshort(r.start) + (r.half ? " (half day)" : "") : `${dshort(r.start)} – ${dshort(r.end)}`;
const TONE: Record<string, string> = { pending: "warn", approved: "ok", rejected: "crit" };

export default function Leave() {
  const { toast } = useApp();
  const { data: d, error: err, refresh } = usePoll<Item>("/api/leave", 60000);
  const [form, setForm] = useState(false), [decide, setDecide] = useState<Item | null>(null), [busy, setBusy] = useState(false);
  if (err && !d) return <div className="page"><PageHeader title="Leave planner" icon="calendar" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const act = async (path: string, ok: string, body?: unknown) => { if (busy) return; setBusy(true); try { await api.post(path, body); toast(ok); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const mine = (d.mine || []) as Item[], kinds = (d.kinds || {}) as Record<string, string>;
  const away = (d.calendar || []) as Item[];
  const days: Date[] = Array.from({ length: 21 }, (_, i) => { const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + i); return x; });
  const names = [...new Set(away.map(a => a.name))];
  return (
    <div className="page">
      <PageHeader title="Leave planner" sub="Ask for leave, see what you have taken this year, and who is away." icon="calendar" color={["#30d158", "#00a86b"]}
        actions={<button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />Ask for leave</button>} />
      <div className="tiles">
        {Object.entries(kinds).map(([k, l]) => <Tile key={k} label={l} value={`${d.year_days?.[k] || 0} d`} hint={`taken in ${new Date().getFullYear()}`} tone={k === "annual" ? "info" : undefined} />)}
      </div>
      {d.approver && (d.pending || []).length > 0 && <section className="panel glass"><header><h2>Waiting for your decision</h2><small>{(d.pending || []).length}</small></header>
        <div className="rows">{((d.pending || []) as Item[]).map(r => (
          <div key={r.id} className="bk-mine"><span><b>{r.name}</b><small>{r.kind_label} · {range(r)} · {r.days} day(s){r.note ? ` · “${r.note}”` : ""}</small></span>
            <button className="btn sm primary" onClick={() => setDecide({ ...r, approve: true })}>Approve</button><button className="btn sm" onClick={() => setDecide({ ...r, approve: false })}>Decline</button></div>))}</div></section>}
      <section className="panel glass"><header><h2>My requests</h2><small>{mine.length}</small></header>
        {!mine.length ? <div className="faint">No leave requested yet.</div> : <div className="rows">{mine.map(r => (
          <div key={r.id} className="bk-mine"><span><b>{r.kind_label} · {range(r)}</b><small>{r.days} working day(s){r.note ? ` · ${r.note}` : ""}{r.decided_by ? ` · ${r.status} by ${r.decided_by}` : ""}{r.decided_note ? ` — ${r.decided_note}` : ""}</small></span>
            <Badge tone={TONE[r.status]}>{r.status}</Badge>
            {(r.status === "pending" || (r.status === "approved" && new Date(r.end + "T23:59") >= new Date())) && <button className="btn sm" onClick={async () => { if (await uiConfirm({ title: "Cancel request", text: "Cancel this leave request?", danger: true, confirmLabel: "Cancel request" })) act(`/api/leave/${r.id}/cancel`, "Cancelled"); }}>Cancel</button>}</div>))}</div>}
      </section>
      {d.approver && <section className="panel glass"><header><h2>Who is away</h2><small>next 3 weeks · approved leave of the people you manage</small></header>
        {!away.length ? <div className="faint">Nobody is away.</div> : <div className="lv-cal" style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: ".76rem" }}><thead><tr><th style={{ textAlign: "left", padding: "4px 8px" }}>Person</th>{days.map(x => <th key={x.getTime()} style={{ padding: "2px 3px", fontWeight: 600, opacity: [0, 6].includes(x.getDay()) ? .45 : 1 }}>{x.getDate()}<br /><small>{x.toLocaleDateString([], { weekday: "narrow" })}</small></th>)}</tr></thead>
            <tbody>{names.map(n => <tr key={n}><td style={{ padding: "4px 8px", whiteSpace: "nowrap" }}>{n}</td>{days.map(x => { const hit = away.find(a => a.name === n && iso(x) >= a.start && iso(x) <= a.end);
              return <td key={x.getTime()} title={hit ? `${hit.kind_label} · ${range(hit)}` : ""} style={{ padding: 0 }}><div style={{ height: 18, margin: "1px 1px", borderRadius: 4, background: hit ? (hit.kind === "sick" ? "#ff9f0a" : "#30d158") : "var(--st-card-soft, rgba(255,255,255,.05))" }} /></td>; })}</tr>)}</tbody></table></div>}
      </section>}
      {form && <AskForm kinds={kinds} onClose={() => setForm(false)} onDone={() => { setForm(false); refresh(); }} />}
      {decide && <Modal title={`${decide.approve ? "Approve" : "Decline"} · ${decide.name}`} onClose={() => setDecide(null)}
        footer={<><button className="btn" onClick={() => setDecide(null)}>Cancel</button><button className={"btn " + (decide.approve ? "primary" : "")} disabled={busy} onClick={async () => { await act(`/api/leave/${decide.id}/decide`, decide.approve ? "Approved" : "Declined", { approve: decide.approve, note: decide.note || "" }); setDecide(null); }}>{decide.approve ? "Approve" : "Decline"}</button></>}>
        <p>{decide.kind_label} · {range(decide)} · {decide.days} working day(s)</p>
        <label className="field"><span>Note to {decide.name} (optional)</span><input value={decide.note || ""} onChange={e => setDecide({ ...decide, note: e.target.value })} /></label></Modal>}
    </div>
  );
}

function AskForm({ kinds, onClose, onDone }: { kinds: Record<string, string>; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const t = iso(new Date());
  const [v, setV] = useState<Item>({ kind: "annual", start: t, end: t, half: false, note: "" }), [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV(s => ({ ...s, [k]: x, ...(k === "start" && s.end < (x as string) ? { end: x } : {}) }));
  const go = async () => { if (busy) return; setBusy(true); try { const r = await api.post<Item>("/api/leave", v); toast(r.message); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="Ask for leave" onClose={onClose} width={460} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-leave-form" className="btn primary" disabled={busy}><Icon name="check" size={14} />{busy ? "Sending…" : "Send request"}</button></>}>
      <form id="ga-leave-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Type</span><select value={v.kind} onChange={e => set("kind", e.target.value)}>{Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <div className="bk-3"><label className="field"><span>First day</span><input type="date" value={v.start} onChange={e => set("start", e.target.value)} /></label>
          <label className="field"><span>Last day</span><input type="date" min={v.start} value={v.end} onChange={e => set("end", e.target.value)} /></label></div>
        <label className="push-sw"><input type="checkbox" checked={v.half} disabled={v.start !== v.end} onChange={e => set("half", e.target.checked)} /><i />Half day (single day only)</label>
        <label className="field"><span>Note (optional)</span><input value={v.note} onChange={e => set("note", e.target.value)} placeholder="Family event, travel…" /></label>
        <p className="faint">Weekends are not counted. Your approvers get a notice and you get the answer in your notices.</p>
      </form>
    </Modal>
  );
}
