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
  const act = async (path: string, ok: string, body?: unknown): Promise<boolean> => { if (busy) return false; setBusy(true); try { await api.post(path, body); toast(ok); refresh(); return true; } catch (e) { toast((e as Error).message); return false; } finally { setBusy(false); } };
  const mine = (d.mine || []) as Item[], kinds = (d.kinds || {}) as Record<string, string>;
  const away = (d.calendar || []) as Item[];
  const days: Date[] = Array.from({ length: 21 }, (_, i) => { const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + i); return x; });
  const names = [...new Set(away.map(a => a.name))];
  return (
    <div className="page">
      <PageHeader title="Leave planner" sub="Ask for leave, see what you have taken this year, and who is away." icon="calendar" color={["#30d158", "#00a86b"]}
        actions={<button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />Ask for leave</button>} />
      <div className="tiles">
        {([["annual", d.balance], ["sick", d.balance?.sick]] as [string, Item | undefined][]).filter(x => x[1]).map(([k, b]) => <Tile key={k} label={`${kinds[k]} left`} value={`${b!.left} d`}
          hint={`${b!.entitled} a year · ${b!.used} taken${b!.pending ? ` · ${b!.pending} waiting` : ""}`} tone={b!.left <= 0 ? "warn" : k === "annual" ? "info" : undefined} />)}
        {Object.entries(kinds).filter(([k]) => !d.balance || !["annual", "sick"].includes(k)).map(([k, l]) => <Tile key={k} label={l} value={`${d.year_days?.[k] || 0} d`} hint={`taken in ${new Date().getFullYear()}`} />)}
      </div>
      {d.approver && (d.pending || []).length > 0 && <section className="panel glass"><header><h2>Waiting for your decision</h2><small>{(d.pending || []).length}</small></header>
        <div className="rows">{((d.pending || []) as Item[]).map(r => (
          <div key={r.id} className="bk-mine"><span><b>{r.name}</b><small>{r.kind_label} · {range(r)} · {r.days} day(s){r.left != null ? ` · ${r.left} left after this` : ""}{r.note ? ` · “${r.note}”` : ""}</small></span>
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
      {d.hr && <LeaveDays />}
      {form && <AskForm kinds={kinds} bal={d.balance} onClose={() => setForm(false)} onDone={() => { setForm(false); refresh(); }} />}
      {decide && <Modal title={`${decide.approve ? "Approve" : "Decline"} · ${decide.name}`} onClose={() => setDecide(null)}
        footer={<><button className="btn" onClick={() => setDecide(null)}>Cancel</button><button className={"btn " + (decide.approve ? "primary" : "")} disabled={busy} onClick={async () => { if (await act(`/api/leave/${decide.id}/decide`, decide.approve ? "Approved" : "Declined", { approve: decide.approve, note: decide.note || "" })) setDecide(null); }}>{decide.approve ? "Approve" : "Decline"}</button></>}>
        <p>{decide.kind_label} · {range(decide)} · {decide.days} working day(s)</p>
        <label className="field"><span>Note to {decide.name} (optional)</span><input value={decide.note || ""} onChange={e => setDecide({ ...decide, note: e.target.value })} /></label></Modal>}
    </div>
  );
}

function AskForm({ kinds, bal, onClose, onDone }: { kinds: Record<string, string>; bal?: Item; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const t = iso(new Date());
  const [v, setV] = useState<Item>({ kind: "annual", start: t, end: t, half: false, note: "" }), [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV(s => ({ ...s, [k]: x, ...(k === "start" && s.end < (x as string) ? { end: x } : {}) }));
  const left = v.kind === "annual" ? bal : v.kind === "sick" ? bal?.sick : undefined;
  const go = async () => { if (busy) return; setBusy(true); try { const r = await api.post<Item>("/api/leave", v); toast(r.message); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="Ask for leave" onClose={onClose} width={460} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-leave-form" className="btn primary" disabled={busy}><Icon name="check" size={14} />{busy ? "Sending…" : "Send request"}</button></>}>
      <form id="ga-leave-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Type</span><select value={v.kind} onChange={e => set("kind", e.target.value)}>{Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {left && <p className={left.left <= 0 ? "field-err" : "faint"}>{left.left} of {left.entitled} days left this year.{left.left <= 0 ? " Use unpaid leave, or ask HR to change your days." : ""}</p>}
        <div className="bk-3"><label className="field"><span>First day</span><input type="date" value={v.start} onChange={e => set("start", e.target.value)} /></label>
          <label className="field"><span>Last day</span><input type="date" min={v.start} value={v.end} onChange={e => set("end", e.target.value)} /></label></div>
        <label className="push-sw"><input type="checkbox" checked={v.half} disabled={v.start !== v.end} onChange={e => set("half", e.target.checked)} /><i />Half day (single day only)</label>
        <label className="field"><span>Note (optional)</span><input value={v.note} onChange={e => set("note", e.target.value)} placeholder="Family event, travel…" /></label>
        <p className="faint">Weekends are not counted. Your approvers get a notice and you get the answer in your notices.</p>
      </form>
    </Modal>
  );
}

// HR: how many paid and sick days everybody gets a year. Taken and left are worked out by the server from the approved requests.
function LeaveDays() {
  const { toast } = useApp();
  const { data, error, refresh } = usePoll<Item>("/api/leave/balances", 120000);
  const [q, setQ] = useState(""), [picked, setPicked] = useState<string[]>([]), [edit, setEdit] = useState<Item | null>(null), [busy, setBusy] = useState(false), [all, setAll] = useState(false);
  const items = (data?.items || []) as Item[], needle = q.trim().toLowerCase();
  const rows = items.filter(x => !needle || `${x.name} ${x.username} ${x.department} ${x.division} ${x.title}`.toLowerCase().includes(needle));
  const shown = all ? rows : rows.slice(0, 40), can = rows.filter(x => !x.own).map(x => x.username as string);
  const open = (us: string[]) => { const one = us.length === 1 ? items.find(x => x.username === us[0]) : null; setEdit({ us, title: one ? one.name : `${us.length} people`, annual_days: one ? one.annual_days : "", sick_days: one ? one.sick_days : "", carry_over: one ? one.carry_over : "" }); };
  const save = async () => {
    if (!edit || busy) return;
    const n = (k: string) => (edit[k] === "" || edit[k] == null ? null : Number(edit[k]));
    setBusy(true);
    try { const r = await api.put<Item>("/api/leave/balances", { usernames: edit.us, annual_days: n("annual_days"), sick_days: n("sick_days"), carry_over: n("carry_over") }); toast(`Leave days saved for ${r.changed} person(s)`); setEdit(null); setPicked([]); refresh(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="panel glass"><header><h2>Leave days of staff</h2><small>{data ? `${items.length} people · ${data.year}` : ""}</small></header>
      <div className="row-flex" style={{ marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 280 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, department…" aria-label="Search people" />
        <button className="btn sm" onClick={() => setPicked(p => (p.length ? [] : can))}>{picked.length ? "Clear selection" : `Select ${needle ? "found" : "all"}`}</button>
        {picked.length > 0 && <button className="btn sm primary" onClick={() => open(picked)}><Icon name="pencil" size={13} />Set days for {picked.length}</button>}
      </div>
      {error && !data ? <div className="empty err"><p>{error}</p></div> : !data ? <Skeleton rows={4} /> : <div style={{ overflowX: "auto" }}><table className="t"><thead><tr><th aria-label="Select" /><th>Person</th><th>Paid leave left</th><th>Sick leave left</th><th>Unpaid taken</th><th /></tr></thead>
        <tbody>{shown.map(x => <tr key={x.username}>
          <td><input type="checkbox" disabled={x.own} checked={picked.includes(x.username)} aria-label={`Select ${x.name}`} onChange={e => setPicked(p => e.target.checked ? [...p, x.username] : p.filter(u => u !== x.username))} /></td>
          <td><b>{x.name}</b><div className="faint" style={{ fontSize: 12 }}>{[x.title, x.department, x.division].filter(Boolean).join(" · ")}</div></td>
          <td><b>{x.annual.left}</b> <span className="faint">of {x.annual.entitled} · {x.annual.used} taken{x.annual.pending ? ` · ${x.annual.pending} waiting` : ""}</span></td>
          <td><b>{x.sick.left}</b> <span className="faint">of {x.sick.entitled} · {x.sick.used} taken{x.sick.pending ? ` · ${x.sick.pending} waiting` : ""}</span></td>
          <td>{x.unpaid || 0}</td>
          <td>{x.own ? <small className="faint">set by another HR person</small> : <button className="btn sm" onClick={() => open([x.username])}><Icon name="pencil" size={13} />Edit</button>}</td></tr>)}</tbody></table>
        {rows.length > shown.length && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setAll(true)}>Show all {rows.length}</button>}
        {!rows.length && <div className="faint">Nobody found.</div>}</div>}
      {edit && <Modal title={`Leave days · ${edit.title}`} width={440} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => void save()}>Save</button></>}>
        {([["annual_days", "Paid leave days a year", 0, 60], ["sick_days", "Sick leave days a year", 0, 365], ["carry_over", "Extra paid days this year (carried over)", -30, 60]] as [string, string, number, number][]).map(([k, l, a, b]) =>
          <label key={k} className="field"><span>{l}</span><input type="number" step={0.5} min={a} max={b} value={edit[k]} placeholder={edit.us.length > 1 ? "No change" : ""} onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></label>)}
        <p className="faint">What is left follows by itself. Weekends are not counted.</p></Modal>}
    </section>
  );
}
