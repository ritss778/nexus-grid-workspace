// Leaving & people lifecycle — the mirror of Onboarding. HR opens a leaving process (last day, hand-over, checklist); on that day, or at once,
// the account is switched off everywhere (AD, single sign-on, equipment, tickets, vault, phone alerts, bookings…). Nothing is deleted.
// The same page shows people the system noticed joining or moving (set up automatically) and an access map ("where does this person exist?").
// Backend: lifecycle.py /api/offboarding, /api/lifecycle/*; the work in other systems is done by ga-lifecycle-runner.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { localDateOffsetIso } from "../lib/safe";
import { Icon } from "../components/bits";
import { MultiPicker, type Hit } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton, Tile, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TONE: Record<string, "ok" | "warn" | "crit" | "info" | "muted"> = { draft: "muted", scheduled: "info", running: "warn", done: "ok", issues: "warn", failed: "crit", cancelled: "muted", queued: "info" };
const LABEL: Record<string, string> = { draft: "Draft", scheduled: "Scheduled", running: "In progress", done: "Done", issues: "Needs attention", failed: "Failed", cancelled: "Cancelled", queued: "Waiting" };
const when = (c: Item) => { if (!c.last_day) return "no date"; const d = new Date(c.last_day + "T12:00"), n = c.days_left; return `${d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}${c.status === "scheduled" || c.status === "draft" ? (n === 0 ? " · today" : n > 0 ? ` · in ${n} day${n === 1 ? "" : "s"}` : ` · ${-n} day(s) ago`) : ""}`; };

function Steps({ steps }: { steps: Item[] }) {
  return <div className="rows">{steps.map((s, i) => <div key={i} className="bk-mine"><span><b>{s.ok ? "✓" : "✗"} {s.name}</b><small>{s.detail}</small></span></div>)}</div>;
}

// polls a job until the runner has finished it (it checks for work every minute)
function useJob(id: number | null) {
  const [job, setJob] = useState<Item | null>(null);
  useEffect(() => {
    if (!id) { setJob(null); return; }
    let stop = false, n = 0, timer = 0;
    const go = async () => { try { const j = await api.get<Item>(`/api/lifecycle/jobs/${id}`); if (stop) return; setJob(j); if (["queued", "running"].includes(j.status) && n++ < 60) timer = window.setTimeout(go, 3000); } catch { /* try next time */ } };
    go();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [id]);
  return job;
}

export default function Offboarding() {
  const { me, can, toast } = useApp();
  const allowed = me.user.hr || can("feature:offboard") || can("feature:estate");
  const [tab, setTab] = useState<"leaving" | "people" | "map">(() => new URLSearchParams(location.search).get("tab") === "people" ? "people" : "leaving");
  const { data: d, error: dErr, refresh } = usePoll<Item>(allowed ? "/api/offboarding" : null, 30000);
  const [form, setForm] = useState<Item | boolean>(false), [open, setOpen] = useState<number | null>(null), [linksOpen, setLinksOpen] = useState(false), [directOpen, setDirectOpen] = useState(false);
  const { data: rq, refresh: refreshRq } = usePoll<Item>(allowed ? "/api/offboarding/requests" : null, 30000);
  const newReq = ((rq?.requests || []) as Item[]).filter(r => r.status === "new");
  if (!allowed) return <div className="page"><PageHeader title="Leaving & lifecycle" icon="users" color={["#ff9f0a", "#ff453a"]} /><div className="glass empty">Leaving & lifecycle is not part of your access.</div></div>;
  if (dErr && !d) return <div className="page"><PageHeader title="Leaving & lifecycle" icon="users" color={["#ff9f0a", "#ff453a"]} /><div className="glass empty err">{dErr} <button type="button" className="btn sm" onClick={() => refresh()}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const cases = (d.cases || []) as Item[], by = (f: (c: Item) => boolean) => cases.filter(f);
  const groups: [string, Item[]][] = [["Needs attention", by(c => ["issues", "failed"].includes(c.status))], ["In progress", by(c => c.status === "running")], ["Upcoming", by(c => c.status === "scheduled")],
    ["Drafts", by(c => c.status === "draft")], ["Finished", by(c => ["done", "cancelled"].includes(c.status))]];
  return (
    <div className="page">
      <PageHeader title="Leaving & lifecycle" sub="When someone leaves, their access is switched off everywhere on their last day — and new people are set up automatically." icon="users" color={["#ff9f0a", "#ff453a"]}
        actions={<>{rq?.admin && <button className="btn" title="For when a senior person asks for someone to be removed — no review, switched off at once" onClick={() => setDirectOpen(true)}><Icon name="power" size={14} />Switch off now</button>}<button className="btn" title="One link you can send to anyone who needs to report a leaver" onClick={() => setLinksOpen(true)}><Icon name="link" size={14} />Sharable link{(rq?.links || []).filter((l: Item) => l.active).length ? ` · ${(rq?.links || []).filter((l: Item) => l.active).length}` : ""}</button><button className="btn primary" onClick={() => setForm(true)}><Icon name="plus" size={14} />Start a leaving process</button></>} />
      <div className="tiles"><Tile label="Upcoming" value={d.counts?.upcoming ?? 0} tone={d.counts?.upcoming ? "info" : undefined} /><Tile label="In progress" value={d.counts?.running ?? 0} tone={d.counts?.running ? "warn" : undefined} />
        <Tile label="Left in 30 days" value={d.counts?.done30 ?? 0} /><Tile label="Need attention" value={d.counts?.attention ?? 0} tone={d.counts?.attention ? "crit" : undefined} /></div>
      <div className="nt-modes" role="tablist" style={{ justifyContent: "flex-start" }}>{([["leaving", "Leaving"], ["people", "New & moved people"], ["map", "Access map"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "leaving" && newReq.length > 0 && <section className="panel glass"><header><h2>Requests from the shared link</h2><small>{newReq.length} waiting for you</small></header>
        <div className="rows">{newReq.map(r => (
          <div key={r.id} className="bk-mine" style={{ display: "block" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
              <span style={{ flex: 1, minWidth: 220 }}><b>{r.person}</b><small>last day {new Date(r.last_day + "T12:00").toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })} · {(d.reasons as Record<string, string>)[r.reason] || r.reason} · asked by {r.by_name} ({r.by_contact})</small>
                {(r.takeover || r.equipment || r.notes) && <small style={{ whiteSpace: "pre-wrap" }}>{[r.takeover && `Takes over: ${r.takeover}`, r.equipment && `Equipment: ${r.equipment}`, r.notes].filter(Boolean).join("\n")}</small>}</span>
              <span className="row-flex" style={{ gap: 6, flexWrap: "wrap" }}>
                {(r.match as Item[]).map(m => <button key={m.username} className="btn sm primary" title={m.department} onClick={() => setForm({ req: r, who: [{ kind: "user", key: m.username, label: m.name, sub: m.department }] })}>Open for {m.name}</button>)}
                {!(r.match as Item[]).length && <button className="btn sm primary" onClick={() => setForm({ req: r, who: [] })}>Find the person…</button>}
                <button className="btn sm" onClick={async () => { try { await api.post(`/api/offboarding/requests/${r.id}/status`, { status: "dismissed" }); refreshRq(); toast("Request dismissed"); } catch (e) { toast((e as Error).message); } }}>Dismiss</button></span></div></div>))}</div></section>}
      {tab === "leaving" && (!cases.length ? <section className="panel glass"><div className="faint">Nobody is leaving. Press <b>Start a leaving process</b> when someone hands in their notice.</div></section>
        : groups.filter(([, l]) => l.length).map(([title, list]) => (
          <section key={title} className="panel glass"><header><h2>{title}</h2><small>{list.length}</small></header>
            <div className="rows">{list.map(c => (
              <div key={c.id} className="bk-mine" style={{ cursor: "pointer" }} onClick={() => setOpen(c.id)}>
                <span><b>{c.name}</b><small>{[c.title, c.department, c.division].filter(Boolean).join(" · ") || c.username} · last day {when(c)} · {c.reason_label}</small></span>
                <Badge tone={TONE[c.status]}>{LABEL[c.status]}</Badge></div>))}</div></section>)))}
      {tab === "people" && <section className="panel glass"><header><h2>Set up automatically</h2><small>when an account appears in AD or changes department</small></header>
        {!(d.people as Item[]).length ? <div className="faint">Nothing yet. Create a user in Active Directory and it shows up here with what was set up for them.</div>
          : <div className="rows">{(d.people as Item[]).map(j => <details key={j.id} className="bk-mine" style={{ display: "block" }}><summary style={{ cursor: "pointer", display: "flex", gap: 10, alignItems: "center" }}><b style={{ flex: 1 }}>{j.kind === "joiner" ? "New: " : "Moved: "}{j.name || j.user}</b><small>{new Date(j.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small><Badge tone={TONE[j.status]}>{LABEL[j.status] || j.status}</Badge></summary>
            {j.steps?.length ? <Steps steps={j.steps} /> : <div className="faint">Waiting for the next check (every minute).</div>}</details>)}</div>}</section>}
      {tab === "map" && <AccessMap />}
      {form && <NewCase d={d} preset={typeof form === "object" ? form : undefined} onClose={() => setForm(false)} onDone={async id => { const rr = typeof form === "object" ? form.req : null; setForm(false); if (rr) { try { await api.post(`/api/offboarding/requests/${rr.id}/status`, { status: "converted", case_id: id }); } catch { /* the case is saved anyway */ } refreshRq(); } refresh(); setOpen(id); }} />}
      {linksOpen && <LeaveLinks links={(rq?.links || []) as Item[]} reload={refreshRq} onClose={() => setLinksOpen(false)} />}
      {directOpen && <SwitchOffNow d={d} onClose={() => setDirectOpen(false)} onDone={id => { setDirectOpen(false); refresh(); setOpen(id); }} />}
      {open != null && <CaseView id={open} d={d} onClose={() => { setOpen(null); refresh(); }} toast={toast} />}
    </div>
  );
}

function NewCase({ d, preset, onClose, onDone }: { d: Item; preset?: Item; onClose: () => void; onDone: (id: number) => void }) {
  const { toast } = useApp();
  const [who, setWho] = useState<Hit[]>(preset?.who || []), [mgr, setMgr] = useState<Hit[]>([]), [busy, setBusy] = useState(false);
  const rq = preset?.req as Item | undefined;
  const [v, setV] = useState({ last_day: rq?.last_day || localDateOffsetIso(14), reason: rq?.reason || "resignation", disable_now: false,
    notes: rq ? [`Requested via the shared link by ${rq.by_name} (${rq.by_contact}).`, rq.takeover && `Takes over: ${rq.takeover}`, rq.equipment && `Equipment: ${rq.equipment}`, rq.notes].filter(Boolean).join("\n") : "" });
  const go = async () => { setBusy(true); try { const r = await api.post<Item>("/api/offboarding", { username: who[0].key, manager: mgr[0]?.key || "", ...v }); toast("Saved as a draft — review it, then schedule it"); onDone(r.id); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={rq ? `Leaving request: ${rq.person}` : "Start a leaving process"} onClose={onClose} width={520} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !who.length} onClick={go}>Create draft</button></>}>
      <div className="bk-form">
        <div className="field"><span>Who is leaving?</span><MultiPicker value={who} onChange={h => setWho(h.slice(-1))} kinds="user" placeholder="Search a colleague…" /></div>
        <div className="bk-3"><label className="field"><span>Last working day</span><input type="date" value={v.last_day} onChange={e => setV({ ...v, last_day: e.target.value })} /></label>
          <label className="field"><span>Reason</span><select value={v.reason} onChange={e => setV({ ...v, reason: e.target.value })}>{Object.entries(d.reasons as Record<string, string>).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label></div>
        <div className="field"><span>Hand-over to (gets a task)</span><MultiPicker value={mgr} onChange={h => setMgr(h.slice(-1))} kinds="user" placeholder="Their manager or successor…" /></div>
        <label className="field"><span>Notes for HR and IT</span><textarea rows={3} value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} /></label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={v.disable_now} onChange={e => setV({ ...v, disable_now: e.target.checked })} />Switch access off immediately when I schedule it (for terminations)</label>
      </div>
    </Modal>
  );
}

function CaseView({ id, d, onClose, toast }: { id: number; d: Item; onClose: () => void; toast: (m: string) => void }) {
  const [c, setC] = useState<Item | null>(null), [pv, setPv] = useState<number | null>(null), [conf, setConf] = useState(""), [run, setRun] = useState(false), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setC((await api.get<Item>("/api/offboarding")).cases.find((x: Item) => x.id === id) || null); } catch { /* next */ } }, [id]);
  useEffect(() => { void load(); }, [load]);
  const poll = useRef<number>(0);
  useEffect(() => { if (c?.status === "running") { poll.current = window.setInterval(load, 4000); return () => clearInterval(poll.current); } }, [c?.status, load]);
  const prev = useJob(pv);
  if (!c) return <Modal title="Leaving process" onClose={onClose} width={640}><Skeleton rows={4} /></Modal>;
  const editable = ["draft", "scheduled"].includes(c.status);
  const act = async (path: string, body?: unknown, ok = "Done") => { setBusy(true); try { await api.post(`/api/offboarding/${id}/${path}`, body); toast(ok); await load(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const save = async (patch: Item) => { try { await api.put(`/api/offboarding/${id}`, { username: c.username, last_day: c.last_day, reason: c.reason, manager: c.manager, disable_now: c.disable_now, notes: c.notes, ...patch }); await load(); } catch (e) { toast((e as Error).message); } };
  return (
    <Modal title={`${c.name} — leaving`} onClose={onClose} width={680}>
      <div className="bk-form">
        <p style={{ margin: 0 }}><Badge tone={TONE[c.status]}>{LABEL[c.status]}</Badge> {[c.title, c.department, c.division].filter(Boolean).join(" · ")} · {c.username}</p>
        <div className="bk-3">
          <label className="field"><span>Last working day</span><input type="date" disabled={!editable} value={c.last_day || ""} onChange={e => save({ last_day: e.target.value })} /></label>
          <label className="field"><span>Reason</span><select disabled={!editable} value={c.reason} onChange={e => save({ reason: e.target.value })}>{Object.entries(d.reasons as Record<string, string>).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>Hand-over to</span><input disabled={!editable} defaultValue={c.manager} onBlur={e => { if (e.target.value !== c.manager) void save({ manager: e.target.value }); }} placeholder="username" /></label>
        </div>
        {c.notes && <p className="faint" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{c.notes}</p>}
        <h3 style={{ margin: "6px 0 2px" }}>Checklist</h3>
        <div>{(c.checklist as Item[]).map((x, i) => <label key={i} className={"nt-chk" + (x.done ? " on" : "")}><input type="checkbox" checked={!!x.done} onChange={async e => { try { await api.post(`/api/offboarding/${id}/check`, { i, done: e.target.checked }); await load(); } catch (err) { toast((err as Error).message); } }} /><span>{x.t}</span></label>)}</div>
        {c.job && <><h3 style={{ margin: "8px 0 2px" }}>{c.job.dry_run ? "Preview" : "What was done"}</h3>{c.job.steps?.length ? <Steps steps={c.job.steps} /> : <div className="faint">Waiting for the runner (it checks every minute)…</div>}
          {c.job.assets?.length > 0 && <p><b>Equipment to collect:</b> {c.job.assets.join(", ")}</p>}</>}
        {pv != null && <><h3 style={{ margin: "8px 0 2px" }}>Preview — nothing is changed</h3>{prev?.steps?.length ? <Steps steps={prev.steps} /> : <div className="faint">Checking the systems (up to a minute)…</div>}</>}
        {run && <div className="panel glass" style={{ padding: 12 }}><p style={{ margin: "0 0 8px" }}>This switches off <b>{c.name}</b>'s account and access <b>now</b>: AD, sign-in, tickets, vault, phone alerts. Nothing is deleted. Type <b>{c.username}</b> to confirm.</p>
          <input value={conf} onChange={e => setConf(e.target.value)} placeholder={c.username} /> <button className="btn primary" disabled={busy || conf.trim().toLowerCase() !== String(c.username || "").toLowerCase()} onClick={() => act("run", { confirm: conf }, "Started — it takes a minute or two")}>Switch off now</button></div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          {c.status === "draft" && <button className="btn primary" disabled={busy} onClick={() => act("schedule", undefined, "Scheduled")}>Schedule</button>}
          {editable && <button className="btn" disabled={busy} onClick={async () => { try { const r = await api.post<Item>(`/api/offboarding/${id}/preview`); setPv(r.job); } catch (e) { toast((e as Error).message); } }}>Preview what will happen</button>}
          {editable && <button className="btn" disabled={busy} onClick={() => setRun(true)}>Switch off now…</button>}
          {["issues", "failed"].includes(c.status) && <button className="btn" disabled={busy} onClick={() => setRun(true)}>Run again…</button>}
          {editable && <button className="btn" disabled={busy} onClick={() => act("cancel", undefined, "Cancelled")}>Cancel the process</button>}
          <span style={{ flex: 1 }} /><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}

function AccessMap() {
  const { toast } = useApp();
  const [who, setWho] = useState<Hit[]>([]), [res, setRes] = useState<Item | null>(null), [jid, setJid] = useState<number | null>(null);
  const job = useJob(jid);
  const go = async (h: Hit[]) => { setWho(h.slice(-1)); setRes(null); setJid(null); if (!h.length) return; try { const r = await api.post<Item>("/api/lifecycle/audit", { username: h[h.length - 1].key }); setRes(r.dashboard); setJid(r.job); } catch (e) { toast((e as Error).message); } };
  return (
    <section className="panel glass"><header><h2>Where does this person exist?</h2><small>read-only check of every connected system</small></header>
      <div className="field" style={{ maxWidth: 420 }}><MultiPicker value={who} onChange={go} kinds="user" placeholder="Search a colleague…" /></div>
      {res && <div className="rows"><div className="bk-mine"><span><b>{res.enabled ? "✓" : "✗"} NEXUS-GRID dashboard & Active Directory</b><small>{res.in_ad ? (res.enabled ? "enabled" : "DISABLED") : "not in AD"} · {res.ou || "-"} · {res.groups} groups · {res.department || "no department"} {res.division ? `· ${res.division}` : ""}</small></span></div></div>}
      {jid != null && (job?.steps?.length ? <Steps steps={job.steps} /> : <div className="faint">Checking the other systems (up to a minute)…</div>)}
    </section>
  );
}

function LeaveLinks({ links, reload, onClose }: { links: Item[]; reload: () => void; onClose: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState({ label: "", days: 30, max: 50 }), [busy, setBusy] = useState("");
  const day = (t: number) => new Date(t * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  const copy = (u: string) => navigator.clipboard?.writeText(u).then(() => toast("Link copied — send it to anyone"), () => toast("Select the link and copy it"));
  const run = async (what: string, fn: () => Promise<unknown>, msg?: string) => { setBusy(what); try { const r = await fn(); await reload(); if (msg) toast(msg); return r; } catch (e) { toast((e as Error).message); return null; } finally { setBusy(""); } };
  return (
    <Modal title="Sharable link — report a leaver" onClose={onClose} width={720} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <p className="faint" style={{ marginTop: 0 }}>One link for any manager or director. They say who is leaving, the last day, who takes over and what equipment they hold. <b>Nothing is switched off by the form</b> — each answer appears on the Leaving page as a request for you to review.</p>
      <div className="bk-3">
        <label className="field"><span>Name for this link</span><input placeholder="e.g. Managers — November" maxLength={80} value={f.label} onChange={e => setF({ ...f, label: e.target.value })} /></label>
        <label className="field"><span>Valid for (days)</span><input type="number" min={1} max={180} value={f.days} onChange={e => setF({ ...f, days: +e.target.value })} /></label>
        <label className="field"><span>Most people</span><input type="number" min={1} max={500} value={f.max} onChange={e => setF({ ...f, max: +e.target.value })} /></label></div>
      <div style={{ display: "flex", justifyContent: "flex-end", margin: "10px 0" }}><button className="btn primary" disabled={!!busy} onClick={async () => { const r = await run("mk", () => api.post<Item>("/api/offboarding/links", f)) as Item | null; if (r?.link) copy(r.link as string); }}><Icon name="link" size={14} />{busy === "mk" ? "Creating…" : "Create a link and copy it"}</button></div>
      <div className="rows">{links.length === 0 && <div className="faint">No links yet.</div>}
        {links.map(l => <div key={l.id} className="bk-mine" style={{ display: "block" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
            <span style={{ flex: 1, minWidth: 240 }}><b>{l.label}</b> <Badge tone={l.active ? "ok" : "warn"}>{l.active ? "On" : l.disabled ? "Switched off" : "Expired or full"}</Badge>
              <small>{l.uses} of {l.max} used · until {day(l.expires)}</small><code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere", fontSize: 12 }}>{l.link}</code></span>
            <span className="row-flex" style={{ gap: 6 }}><button className="btn sm primary" onClick={() => copy(l.link)}><Icon name="copy" size={14} />Copy</button>
              <button className="btn sm" disabled={!!busy} onClick={() => run("t" + l.id, () => api.post(`/api/offboarding/links/${l.id}/toggle`, { on: l.disabled }))}>{l.disabled ? "Switch on" : "Switch off"}</button>
              <button className="btn sm danger" disabled={!!busy} onClick={async () => { if (await uiConfirm({ title: "Delete link", text: "Delete this link? It stops working at once. Requests already received stay.", danger: true, confirmLabel: "Delete" })) run("d" + l.id, () => api.del(`/api/offboarding/links/${l.id}`), "Link deleted"); }}><Icon name="trash" size={14} /></button></span></div></div>)}</div>
    </Modal>
  );
}

function SwitchOffNow({ d, onClose, onDone }: { d: Item; onClose: () => void; onDone: (id: number) => void }) {
  const { toast } = useApp();
  const [who, setWho] = useState<Hit[]>([]), [mgr, setMgr] = useState<Hit[]>([]), [busy, setBusy] = useState(false), [ok, setOk] = useState(false);
  const [v, setV] = useState({ requested_by: "", reason: "termination", reason_text: "", confirm: "" });
  const u = who[0]?.key || "";
  const go = async () => { setBusy(true); try { const r = await api.post<Item>("/api/offboarding/direct", { username: u, manager: mgr[0]?.key || "", ...v }); toast("Started — the account is being switched off everywhere"); onDone(r.id); } catch (e) { toast((e as Error).message); setBusy(false); } };
  return (
    <Modal title="Switch someone off now" onClose={onClose} width={560} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn danger" disabled={busy || !u || v.requested_by.trim().length < 2 || v.confirm.trim().toLowerCase() !== u.toLowerCase() || !ok} onClick={go}><Icon name="power" size={14} />{busy ? "Starting…" : "Switch off now"}</button></>}>
      <div className="panel glass" style={{ marginBottom: 12, borderLeft: "4px solid #ff453a" }}><b>No review, no schedule.</b><p className="faint" style={{ margin: "4px 0 0" }}>Use this when a senior person asks you to remove someone. Their AD account, sign-in, tickets, vault, equipment record and VPN devices are switched off straight away. Nothing is deleted. Who asked and why is saved in the record and the audit log.</p></div>
      <div className="bk-form">
        <div className="field"><span>Who?</span><MultiPicker value={who} onChange={h => setWho(h.slice(-1))} kinds="user" placeholder="Search a colleague…" /></div>
        <label className="field"><span>Who asked for this? *</span><input placeholder="e.g. Mr Roy (CEO)" value={v.requested_by} onChange={e => setV({ ...v, requested_by: e.target.value })} /></label>
        <div className="bk-3"><label className="field"><span>Reason</span><select value={v.reason} onChange={e => setV({ ...v, reason: e.target.value })}>{Object.entries(d.reasons as Record<string, string>).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field" style={{ gridColumn: "span 2" }}><span>Note (optional)</span><input value={v.reason_text} onChange={e => setV({ ...v, reason_text: e.target.value })} /></label></div>
        <div className="field"><span>Hand-over to (gets a task)</span><MultiPicker value={mgr} onChange={h => setMgr(h.slice(-1))} kinds="user" placeholder="Their manager or successor…" /></div>
        <label className="field"><span>Type the username <b>{u || "…"}</b> to confirm</span><input value={v.confirm} onChange={e => setV({ ...v, confirm: e.target.value })} placeholder={u} /></label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />I confirm {v.requested_by.trim() || "the person named above"} asked for this.</label>
      </div>
    </Modal>
  );
}
