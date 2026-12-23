// IT on-call rota (everyone sees who to call) and change requests with an undo plan and an approver (IT only). Backend: itops.py.
import { useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Drawer, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { errText, fmtDay, fmtTime, useLoad } from "./night2lib";
import "./night1.css";
import "./night2.css";

type P = { username: string; name: string; ext: string };
type Now = { week: string; primary: P | null; backup: P | null; note?: string };
type Week = { week: string; primary: P; backup: P | null; note: string };
type Rota = { this_week: string; can_edit: boolean; weeks: Week[]; it_people: { username: string; name: string }[] };
type State = "draft" | "pending" | "approved" | "rejected" | "done" | "failed" | "cancelled";
type Change = { id: number; title: string; systems: string; risk: "low" | "medium" | "high"; start: string; end: string; plan: string; rollback: string; impact: string; state: State; outcome: string; requester: string; requester_name: string; approver: string; approver_name: string };
type Changes = { items: Change[]; can_approve: boolean; me: string };

const ST: Record<State, [string, string]> = { draft: ["Draft", "wait"], pending: ["Waiting for approval", "turn"], approved: ["Approved", "done"], rejected: ["Rejected", "bad"], done: ["Done", "done"], failed: ["Failed", "bad"], cancelled: ["Cancelled", "wait"] };
const RISK: Record<string, string> = { low: "ok", medium: "warn", high: "crit" };
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addWeeks = (iso: string, n: number) => addDays(iso, 7 * n);

function Person({ p, role }: { p: P | null; role: string }) {
  if (!p) return null;
  return (
    <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
      <span className="n1-muted">{role}</span>
      <span className="big">{p.name}</span>
      {p.ext ? <a className="n2-call" href={`tel:${p.ext}`}><Icon name="phone" size={16} /> Call {p.ext}</a> : <span className="n1-muted">No desk phone listed</span>}
    </div>
  );
}

function RotaRow({ week, cur, isNow, onSaved }: { week: string; cur?: Week; isNow: boolean; onSaved: () => void }) {
  const { toast } = useApp();
  const init = { primary: cur?.primary.username || "", backup: cur?.backup?.username || "", note: cur?.note || "" };
  const [f, setF] = useState(init), [busy, setBusy] = useState(false);
  const dirty = f.primary !== init.primary || f.backup !== init.backup || f.note !== init.note;
  const save = async () => {
    setBusy(true);
    try { await api.put("/api/itops/oncall", { week, ...f }); toast(`On call for the week of ${fmtDay(week, false)} saved.`); onSaved(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const clear = async () => { try { await api.del(`/api/itops/oncall/${week}`); toast("Cleared."); onSaved(); } catch (e) { toast(errText(e)); } };
  return (
    <div className={`n2-rota-row${isNow ? " now" : ""}`}>
      <div className="wk"><b>{fmtDay(week, false)}</b><span className="n1-muted">{isNow ? "This week" : `to ${fmtDay(addDays(week, 6), false)}`}</span></div>
      <label className="field" style={{ margin: 0 }}><span>On call</span><input className="input" list="n2-it-people" value={f.primary} onChange={e => setF({ ...f, primary: e.target.value.trim() })} placeholder="username" /></label>
      <label className="field" style={{ margin: 0 }}><span>Backup</span><input className="input" list="n2-it-people" value={f.backup} onChange={e => setF({ ...f, backup: e.target.value.trim() })} placeholder="optional" /></label>
      <label className="field" style={{ margin: 0 }}><span>Note</span><input className="input" maxLength={200} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="optional" /></label>
      <span style={{ display: "flex", gap: 6 }}>
        <button type="button" className="btn sm primary" disabled={busy || !dirty || f.primary.length < 2} onClick={() => void save()}>Save</button>
        {cur && <button type="button" className="btn sm" disabled={busy} onClick={() => void clear()} aria-label={`Clear the week of ${fmtDay(week)}`}><Icon name="x" size={12} /></button>}
      </span>
    </div>
  );
}

function ChangeDrawer({ c, me, canApprove, onClose, onDone }: { c: Change; me: string; canApprove: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [outcome, setOutcome] = useState(""), [busy, setBusy] = useState(false);
  const mineOrAdmin = c.requester === me || canApprove;
  const go = async (state: State, label: string) => {
    if ((state === "rejected" || state === "cancelled" || state === "failed") && !(await uiConfirm({ title: label, text: `${label}: “${c.title}”?`, confirmLabel: label, danger: state !== "cancelled" }))) return;
    setBusy(true);
    try { await api.post(`/api/itops/changes/${c.id}/state`, { state, outcome }); toast(`${label}.`); onDone(); onClose(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const btns: [State, string, boolean][] = [
    ["approved", "Approve", canApprove && c.requester !== me && c.state === "pending"],
    ["rejected", "Reject", canApprove && c.requester !== me && c.state === "pending"],
    ["done", "Mark done", c.state === "approved" && mineOrAdmin],
    ["failed", "Mark failed", c.state === "approved" && mineOrAdmin],
    ["cancelled", "Cancel change", (c.state === "pending" || c.state === "approved") && mineOrAdmin],
  ];
  const avail = btns.filter(b => b[2]);
  return (
    <Drawer title={c.title} sub={`${fmtTime(c.start)} → ${fmtTime(c.end)}`} onClose={onClose}
      footer={avail.length ? <>{avail.map(([s, l]) => <button key={s} type="button" className={`btn${s === "approved" || s === "done" ? " primary" : ""}`} disabled={busy} onClick={() => void go(s, l)}>{l}</button>)}</> : undefined}>
      <div className="n2-stack">
        <div className="n1-chips"><span className={`n2-st ${ST[c.state][1]}`}>{ST[c.state][0]}</span><span className={`n2-score ${RISK[c.risk]}`} style={{ height: 22, fontSize: ".78rem" }}>{c.risk} risk</span></div>
        <p className="n1-muted" style={{ margin: 0 }}>Asked by {c.requester_name}{c.approver_name ? ` · ${c.state === "rejected" ? "rejected" : "approved"} by ${c.approver_name}` : ""}</p>
        {c.systems && <div className="n2-sect"><h4>Systems</h4><p className="n2-pre">{c.systems}</p></div>}
        <div className="n2-sect"><h4>Plan</h4><p className="n2-pre">{c.plan || "—"}</p></div>
        <div className="n2-sect"><h4>How to undo it</h4><p className="n2-pre">{c.rollback || "—"}</p></div>
        <div className="n2-sect"><h4>Who notices</h4><p className="n2-pre">{c.impact || "—"}</p></div>
        {c.outcome && <div className="n2-sect"><h4>Outcome</h4><p className="n2-pre">{c.outcome}</p></div>}
        {avail.length > 0 && <label className="field"><span>Note (optional)</span><textarea className="input" rows={3} maxLength={3000} value={outcome} onChange={e => setOutcome(e.target.value)} placeholder="Why approved or rejected, or what happened" /></label>}
      </div>
    </Drawer>
  );
}

type PwList = { items: { username: string; name: string; days: number; expires: string }[]; max_age_days: number | null; error: string; never_expire: number; must_change: number };

function PasswordsTab() {
  const d = useLoad<PwList>("/api/pwexpiry");
  if (!d.data) return d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={2} />;
  const x = d.data;
  return (
    <section className="panel glass n1-card">
      <div className="n1-row"><h3>Passwords expiring in the next 14 days</h3>{x.max_age_days && <span className="n1-chip">Passwords last {x.max_age_days} days</span>}</div>
      <p className="n2-note" style={{ margin: 0 }}><Icon name="info" size={13} /> People get a reminder 7, 3 and 1 days before, and on the day. {x.must_change} accounts are still waiting for their first own password; {x.never_expire} never expire.</p>
      {x.error && <p className="n1-err" style={{ margin: 0 }}>Last read from AD failed: {x.error}</p>}
      {!x.items.length ? <EmptyState icon="key" title="Nobody's password expires in the next 14 days" />
        : <ul className="n2-people">{x.items.map(i => (
            <li key={i.username}><div><span className="who"><b>{i.name}</b><span className="n1-muted">{i.username} · {fmtDay(i.expires)}</span></span>
              <span className={`n2-st ${i.days < 0 ? "bad" : i.days <= 3 ? "turn" : "wait"}`}>{i.days < 0 ? `Expired ${-i.days}d ago` : i.days === 0 ? "Today" : `${i.days} day${i.days === 1 ? "" : "s"}`}</span></div></li>))}</ul>}
    </section>
  );
}

function ChangesTab() {
  const { toast } = useApp();
  const d = useLoad<Changes>("/api/itops/changes");
  const [open, setOpen] = useState<Change | null>(null), [busy, setBusy] = useState(false);
  const [f, setF] = useState<{ title: string; systems: string; risk: string; start: string; end: string; plan: string; rollback: string; impact: string } | null>(null);
  const create = async () => {
    if (!f) return;
    setBusy(true);
    try { await api.post("/api/itops/changes", f); toast("Change request sent for approval."); setF(null); d.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  if (!d.data) return d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={2} />;
  const now = Date.now(), items = d.data.items;
  const groups: [string, Change[]][] = [
    ["Waiting for approval", items.filter(c => c.state === "pending")],
    ["Coming up", items.filter(c => c.state === "approved" && new Date(c.end).getTime() >= now)],
    ["Approved, not closed", items.filter(c => c.state === "approved" && new Date(c.end).getTime() < now)],
    ["Past", items.filter(c => !["pending", "approved"].includes(c.state)).reverse()],
  ];
  const local = (h: number) => { const t = new Date(Date.now() + h * 3600e3); t.setMinutes(0, 0, 0); return new Date(t.getTime() - t.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
  return (
    <div className="n2-stack">
      <div className="n1-row"><span className="n1-muted">Before changing a system, write what, when, how risky and how to undo it. Another administrator approves.</span>
        <button type="button" className="btn primary sm" onClick={() => setF({ title: "", systems: "", risk: "low", start: local(24), end: local(25), plan: "", rollback: "", impact: "" })}><Icon name="plus" size={14} /> New change</button></div>
      {!items.length ? <EmptyState icon="calendar" title="No changes planned" hint="Changes from the last 60 days and everything upcoming show here." />
        : groups.filter(([, xs]) => xs.length).map(([label, xs]) => (
          <section key={label} className="panel glass n1-card" style={{ padding: 6 }}>
            <div className="n2-group" style={{ padding: "6px 10px 0" }}>{label} · {xs.length}</div>
            {xs.map(c => (
              <button key={c.id} type="button" className="n2-item" onClick={() => setOpen(c)}>
                <span className="n1-row"><b>{c.title}</b><span className="n1-chips"><span className={`n2-score ${RISK[c.risk]}`} style={{ height: 22, fontSize: ".75rem" }}>{c.risk}</span><span className={`n2-st ${ST[c.state][1]}`}>{ST[c.state][0]}</span></span></span>
                <span className="n1-muted">{fmtTime(c.start)} → {fmtTime(c.end)} · {c.requester_name}{c.systems ? ` · ${c.systems}` : ""}</span>
              </button>))}
          </section>))}
      {open && <ChangeDrawer c={open} me={d.data.me} canApprove={d.data.can_approve} onClose={() => setOpen(null)} onDone={d.reload} />}
      {f && (
        <Modal title="New change request" onClose={() => setF(null)} width={640}
          footer={<><button type="button" className="btn" onClick={() => setF(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void create()} disabled={busy || f.title.trim().length < 3 || f.rollback.trim().length < 3 || !f.start || !f.end || f.end <= f.start}>{busy ? "Sending…" : "Send for approval"}</button></>}>
          <div className="n2-form">
            <label className="field"><span>What are you changing?</span><input className="input" maxLength={160} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Update the firewall to the new version" /></label>
            <div className="n2-two">
              <label className="field"><span>Systems</span><input className="input" maxLength={300} value={f.systems} onChange={e => setF({ ...f, systems: e.target.value })} placeholder="e.g. Firewall, VPN" /></label>
              <label className="field"><span>Risk</span><select className="input" value={f.risk} onChange={e => setF({ ...f, risk: e.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            </div>
            <div className="n2-two">
              <label className="field"><span>Starts</span><input className="input" type="datetime-local" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /></label>
              <label className="field"><span>Ends</span><input className="input" type="datetime-local" value={f.end} onChange={e => setF({ ...f, end: e.target.value })} /></label>
            </div>
            {f.end && f.start && f.end <= f.start && <p className="n1-err" style={{ margin: 0 }}>The end must be after the start.</p>}
            <label className="field"><span>Plan: the steps</span><textarea className="input" rows={4} maxLength={6000} value={f.plan} onChange={e => setF({ ...f, plan: e.target.value })} /></label>
            <label className="field"><span>How do we undo it if it goes wrong? (required)</span><textarea className="input" rows={3} maxLength={6000} value={f.rollback} onChange={e => setF({ ...f, rollback: e.target.value })} placeholder="e.g. Restore last night's configuration backup" /></label>
            <label className="field"><span>Who notices, and for how long?</span><textarea className="input" rows={2} maxLength={3000} value={f.impact} onChange={e => setF({ ...f, impact: e.target.value })} placeholder="e.g. Internet down for all sites for about 5 minutes" /></label>
          </div>
        </Modal>)}
    </div>
  );
}

export default function ItOps() {
  const now = useLoad<Now>("/api/itops/oncall/now");
  const rota = useLoad<Rota>("/api/itops/oncall");
  const [tab, setTab] = useState<"rota" | "changes" | "passwords">("rota");
  const isIt = rota.status === 200 && !!rota.data;
  const n = now.data;
  return (
    <div className="page">
      <PageHeader title="IT on call" sub={isIt ? "Who to call for urgent IT problems, the rota, and planned changes." : "Who to call for urgent IT problems this week."} icon="calendar" />
      <section className="panel glass n2-oncall" aria-label="On call this week">
        {!n ? (now.error ? <p className="n1-err">{now.error}</p> : <Skeleton rows={2} />)
          : !n.primary ? <EmptyState icon="calendar" title="Nobody is on the rota this week" hint="For urgent problems, raise a ticket marked urgent." />
          : <><Person p={n.primary} role={`On call this week (from ${fmtDay(n.week, false)})`} /><Person p={n.backup} role="Backup" />{n.note && <p className="n1-muted" style={{ flexBasis: "100%", margin: 0 }}>{n.note}</p>}</>}
      </section>
      {isIt && rota.data && <>
        <div className="seg n2-tabs" role="tablist" aria-label="IT" style={{ marginTop: 16 }}>
          {([["rota", "Rota"], ["changes", "Changes"], ["passwords", "Passwords"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === "rota" ? (
          <section className="panel glass n1-card">
            <div className="n2-rota">{Array.from({ length: 8 }, (_, i) => addWeeks(rota.data!.this_week, i)).map(w => (
              <RotaRow key={`${w}-${rota.data!.weeks.find(x => x.week === w)?.primary.username || ""}`} week={w} cur={rota.data!.weeks.find(x => x.week === w)} isNow={w === rota.data!.this_week} onSaved={() => { rota.reload(); now.reload(); }} />))}</div>
            <datalist id="n2-it-people">{rota.data.it_people.map(p => <option key={p.username} value={p.username}>{p.name}</option>)}</datalist>
            <p className="n2-note" style={{ margin: 0 }}><Icon name="info" size={13} /> Everyone signed in sees who is on call this week and can call their extension.</p>
          </section>
        ) : tab === "changes" ? <ChangesTab /> : <PasswordsTab />}
      </>}
    </div>
  );
}
