// People → Data updates (superadmin): make a time-limited link for HR to fill in every employee's details, then approve
// what comes back one by one, per person or all at once. Approved values go to AD (needs the AD console unlocked), the HR
// record, the Expiry register and the profile photo. Backend: app/empdata.py.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, BASE } from "../api";
import { Icon } from "./bits";
import { Badge, Modal, UnlockPrompt, uiConfirm } from "./ui";
import { useApp } from "../store";

type Link = { id: number; hint: string; note: string; assignees: string[]; created_at: string; expires_at: string; expired: boolean; status: string; submitted_by: string; submitted_at: string | null; drafted: number; changes: Record<string, number> ; self?: boolean };
type Change = { id: number; username: string; name: string; field: string; label: string; old: string; new: string; status: string; error: string; details?: { label: string; value: string }[] };

export function EmpUpdates({ openLink }: { openLink?: number }) {
  const { toast } = useApp();
  const [links, setLinks] = useState<Link[] | null>(null), [mk, setMk] = useState(false), [made, setMade] = useState("");
  const [days, setDays] = useState(7), [who, setWho] = useState(""), [note, setNote] = useState("");
  const [rev, setRev] = useState<number | null>(openLink || null);
  const load = useCallback(() => { api.get<{ links: Link[] }>("/api/emp-update/links").then(r => setLinks(r.links)).catch(e => toast((e as Error).message)); }, [toast]);
  useEffect(load, [load]);
  const create = async () => {
    try {
      const r = await api.post<{ url: string }>("/api/emp-update/links", { days, note, assignees: who.split(/[,\s]+/).filter(Boolean) });
      setMade(location.origin + r.url); setMk(false); load();
    } catch (e) { toast((e as Error).message); }
  };
  const [bulk, setBulk] = useState<{ ids: number[]; people: number; ad: number } | null>(null), [bBusy, setBBusy] = useState(false), [bUnlock, setBUnlock] = useState(false), [bProg, setBProg] = useState("");
  const loadBulk = useCallback(() => { api.get<{ ids: number[]; people: number; ad: number }>("/api/emp-update/pending").then(setBulk).catch(() => setBulk(null)); }, []);
  useEffect(loadBulk, [loadBulk, links]);
  const approveAll = async (ask = true) => {
    if (!bulk?.ids.length) return;
    if (ask && !(await uiConfirm(`Approve all ${bulk.ids.length} waiting change(s) for ${bulk.people} people? AD fields are written to Active Directory.`))) return;
    setBBusy(true); let ok = 0, bad = 0;
    try {
      for (let i = 0; i < bulk.ids.length; i += 150) {
        setBProg(`${Math.min(i + 150, bulk.ids.length)} / ${bulk.ids.length}`);
        const r = await api.post<{ approved: number; failed: number }>("/api/emp-update/decide", { ids: bulk.ids.slice(i, i + 150), approve: true });
        ok += r.approved; bad += r.failed;
      }
      toast(`Approved ${ok}${bad ? ` · ${bad} failed — open those requests to see why` : ""}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) setBUnlock(true); else toast((e as Error).message);
    } finally { setBBusy(false); setBProg(""); load(); }
  };
  const act = async (id: number, a: string) => { try { await api.post(`/api/emp-update/links/${id}/${a}`, {}); load(); } catch (e) { toast((e as Error).message); } };
  return (
    <section className="panel glass">
      <header className="row-flex" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>Employee data updates</h2>
        <button className="btn primary sm" onClick={() => setMk(true)}><Icon name="plus" size={14} />New link for HR</button>
      </header>
      {!!bulk?.ids.length && <div className="eu-bulk glass"><span className="grow"><b>{bulk.ids.length} change(s) waiting</b> from {bulk.people} people{bulk.ad ? ` · ${bulk.ad} go to AD` : ""}</span>
        <button className="btn primary" disabled={bBusy} onClick={() => approveAll()}><Icon name="check" size={14} />{bBusy ? `Approving ${bProg}…` : "Approve all"}</button></div>}
      {bUnlock && <UnlockPrompt label="AD console (approved details are written to Active Directory as you)" onCancel={() => setBUnlock(false)} onDone={() => { setBUnlock(false); approveAll(false); }} />}
      <p className="faint">People can also update their own details on their profile — those requests show here too. HR opens the link (signed in), fills in and corrects every employee's details, and sends them to you. Nothing changes in AD or the directory until you approve.</p>
      {made && <div className="eu-made glass"><b>Link ready</b><code>{made}</code><div className="row-flex" style={{ gap: 8 }}><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(made); toast("Link copied"); }}><Icon name="copy" size={14} />Copy</button><button className="btn sm" onClick={() => setMade("")}>Done</button></div><small className="faint">The link is shown only now. HR people you named were also notified with it.</small></div>}
      {!links ? <p className="faint">Loading…</p> : !links.length ? <p className="faint">No links yet.</p> : (
        <div className="eu-links">{links.map(l => {
          const pending = l.changes.pending || 0, st = l.status === "open" && l.expired ? "expired" : l.status;
          return (
            <div key={l.id} className="eu-link">
              <span className="grow"><b>{l.self ? l.note : `Link …${l.hint}`}</b> <Badge tone={st === "submitted" ? (pending ? "warn" : "ok") : st === "open" ? "info" : undefined}>{st === "submitted" ? (pending ? `${pending} to approve` : "reviewed") : st}</Badge>
                <small>{l.self ? "their own request" : l.assignees.length ? `for ${l.assignees.join(", ")}` : "any HR person"} · made {new Date(l.created_at).toLocaleDateString()} · {st === "open" ? `open until ${new Date(l.expires_at).toLocaleDateString()} · ${l.drafted} people drafted` : l.submitted_by ? `sent by ${l.submitted_by}` : ""}
                  {Object.entries(l.changes).filter(([k]) => k !== "pending").map(([k, n]) => ` · ${n} ${k}`).join("")}</small></span>
              {(l.changes.pending || l.changes.failed || l.status === "submitted") && <button className="btn sm primary" onClick={() => setRev(l.id)}>Review</button>}
              {!l.self && l.status !== "open" && l.status !== "revoked" && <button className="btn sm" onClick={() => act(l.id, "reopen")}>Reopen</button>}
              {l.status === "open" && <button className="btn sm" onClick={async () => { if (await uiConfirm("Switch this link off? HR can't use it any more.")) act(l.id, "revoke"); }}>Revoke</button>}
            </div>);
        })}</div>
      )}
      {mk && (
        <Modal title="New link for HR" onClose={() => setMk(false)} footer={<><button className="btn" onClick={() => setMk(false)}>Cancel</button><button className="btn primary" onClick={create}>Create link</button></>}>
          <div className="eu-form">
            <label>Who may fill it in (sign-in names, comma separated · empty = any HR person)<input value={who} onChange={e => setWho(e.target.value)} placeholder="e.g. hr.sales, hr.plant" /></label>
            <label>Open for (days)<input type="number" min={1} max={60} value={days} onChange={e => setDays(Number(e.target.value) || 7)} /></label>
            <label>Message to HR (optional)<textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Please complete every employee's details by Friday." /></label>
          </div>
        </Modal>
      )}
      {rev && <Review id={rev} onClose={() => { setRev(null); load(); }} />}
    </section>
  );
}

function Review({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useApp();
  const [rows, setRows] = useState<Change[] | null>(null), [pick, setPick] = useState<Set<number>>(new Set()), [busy, setBusy] = useState(false);
  const [unlock, setUnlock] = useState<number[] | null>(null), [show, setShow] = useState<"pending" | "all">("pending");
  const load = useCallback(() => { api.get<{ changes: Change[] }>(`/api/emp-update/links/${id}/changes`).then(r => setRows(r.changes)).catch(e => toast((e as Error).message)); }, [id, toast]);
  useEffect(load, [load]);
  const open = (rows || []).filter(c => c.status === "pending" || c.status === "failed");
  const shown = show === "pending" ? open : rows || [];
  const byPerson = useMemo(() => { const m = new Map<string, Change[]>(); for (const c of shown) m.set(c.username, [...(m.get(c.username) || []), c]); return [...m.entries()]; }, [shown]);
  const decide = async (ids: number[], approve: boolean) => {
    if (!ids.length) return;
    setBusy(true);
    try {
      const r = await api.post<{ approved: number; rejected: number; failed: number }>("/api/emp-update/decide", { ids, approve });
      toast(approve ? `Approved ${r.approved}${r.failed ? ` · ${r.failed} failed (see the red notes)` : ""}` : `Rejected ${r.rejected}`);
      setPick(new Set()); load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) setUnlock(ids); else toast((e as Error).message);
    } finally { setBusy(false); }
  };
  const tog = (ids: number[], on: boolean) => setPick(s => { const n = new Set(s); for (const i of ids) if (on) n.add(i); else n.delete(i); return n; });
  return (
    <Modal title="Review employee details" onClose={onClose} width={900}
      footer={<div className="row-flex" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-end", width: "100%" }}>
        <span className="faint grow">{pick.size} selected · {open.length} waiting</span>
        <button className="btn" disabled={busy || !pick.size} onClick={() => decide([...pick], false)}>Reject selected</button>
        <button className="btn" disabled={busy || !pick.size} onClick={() => decide([...pick], true)}>Approve selected</button>
        <button className="btn primary" disabled={busy || !open.length} onClick={async () => { if (await uiConfirm(`Approve all ${open.length} changes? AD fields are written to Active Directory.`)) decide(open.map(c => c.id), true); }}>{busy ? "Working…" : `Approve all ${open.length}`}</button>
      </div>}>
      <div className="seg" style={{ marginBottom: 10 }}><button className={show === "pending" ? "on" : ""} onClick={() => setShow("pending")}>Waiting</button><button className={show === "all" ? "on" : ""} onClick={() => setShow("all")}>Everything</button></div>
      {!rows ? <p className="faint">Loading…</p> : !byPerson.length ? <p className="faint">Nothing waiting — all reviewed.</p> : byPerson.map(([u, cs]) => {
        const ids = cs.filter(c => c.status === "pending" || c.status === "failed").map(c => c.id), all = ids.length > 0 && ids.every(i => pick.has(i));
        return (
          <div key={u} className="eu-person">
            <div className="eu-ph">
              <label className="row-flex" style={{ gap: 8 }}><input type="checkbox" checked={all} disabled={!ids.length} onChange={e => tog(ids, e.target.checked)} /><b>{cs[0].name}</b><small className="faint">{u}</small></label>
              {ids.length > 0 && <span className="row-flex" style={{ gap: 6 }}><button className="btn sm" disabled={busy} onClick={() => decide(ids, false)}>Reject</button><button className="btn sm primary" disabled={busy} onClick={() => decide(ids, true)}>Approve {ids.length}</button></span>}
            </div>
            {cs.map(c => {
              const can = c.status === "pending" || c.status === "failed";
              return (
                <div key={c.id} className={"eu-ch st-" + c.status}>
                  <input type="checkbox" aria-label={`Select ${c.label}`} disabled={!can} checked={pick.has(c.id)} onChange={e => tog([c.id], e.target.checked)} />
                  <span className="eu-l">{c.label}{c.field.startsWith("ad:") && <Badge tone="info">AD</Badge>}</span>
                  {c.field === "photo" ? <img src={`${BASE}/api/emp-update/changes/${c.id}/photo`} alt="New photo" width={48} height={48} className="eu-img" />
                    : c.field === "new_user" ? <span className="eu-v eu-new"><b>{c.new}</b><details><summary>All details ({c.details?.length || 0})</summary><dl>{(c.details || []).map(x => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}</dl></details></span>
                    : <span className="eu-v"><s>{c.old || "empty"}</s><Icon name="arrow-right" size={12} /><b>{c.new || "cleared"}</b></span>}
                  {can ? <span className="row-flex eu-acts"><button className="ib" title="Reject" aria-label="Reject" disabled={busy} onClick={() => decide([c.id], false)}><Icon name="x" size={14} /></button><button className="ib" title="Approve" aria-label="Approve" disabled={busy} onClick={() => decide([c.id], true)}><Icon name="check" size={14} /></button></span>
                    : <Badge tone={c.status === "approved" ? "ok" : undefined}>{c.status}</Badge>}
                  {c.error && <small className="eu-err">{c.error}</small>}
                </div>);
            })}
          </div>);
      })}
      {unlock && <UnlockPrompt label="AD console (approved details are written to Active Directory as you)" onCancel={() => setUnlock(null)} onDone={() => { const ids = unlock; setUnlock(null); decide(ids, true); }} />}
    </Modal>
  );
}

/** Profile → Employee details (the person, HR and the superadmin). Hidden for everyone else. */
type MeForm = { fields: { key: string; label: string; group: string; kind: string; required: boolean }[]; values: Record<string, string>; pending: Record<string, string>; people: { username: string; name: string }[] };
function MyDetails({ onClose }: { onClose: (sent: boolean) => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<MeForm | null>(null), [v, setV] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  useEffect(() => { api.get<MeForm>("/api/emp-update/me").then(r => { setD(r); setV({ ...r.values, ...r.pending }); }).catch(e => { toast((e as Error).message); onClose(false); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    if (!d) return;
    const out: Record<string, string> = {};
    for (const f of d.fields) if ((v[f.key] || "") !== (d.pending[f.key] ?? d.values[f.key] ?? "")) out[f.key] = v[f.key] || "";
    if (!Object.keys(out).length) { toast("Nothing changed."); return; }
    setBusy(true);
    try { const r = await api.post<{ changes: number }>("/api/emp-update/me", { values: out }); toast(r.changes ? `Sent ${r.changes} change(s) for approval.` : "Saved."); onClose(true); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const groups = d ? [...new Set(d.fields.map(f => f.group))] : [];
  return (
    <Modal title="Update my details" onClose={() => onClose(false)} width={820}
      footer={<><button className="btn" onClick={() => onClose(false)}>Cancel</button><button className="btn primary" disabled={busy || !d} onClick={send}><Icon name="send" size={14} />{busy ? "Sending…" : "Send for approval"}</button></>}>
      {!d ? <p className="faint">Loading…</p> : <>
        <p className="faint" style={{ marginTop: 0 }}>Changes go to the administrator for approval before they show on the dashboard.</p>
        {groups.map(g => <fieldset key={g} className="hru-set"><legend>{g}</legend>{d.fields.filter(f => f.group === g).map(f => {
          const val = v[f.key] || "", pend = f.key in d.pending, set = (x: string) => setV(o => ({ ...o, [f.key]: x }));
          return <label key={f.key} className={"hru-f" + (f.required && !val.trim() ? " miss" : "") + (pend ? " chg" : "")}>
            <span className="hru-lbl">{f.label}{f.required && <em>*</em>}</span>
            {f.kind.startsWith("select:") ? <select className="input" value={val} onChange={e => set(e.target.value)}><option value="">—</option>{f.kind.slice(7).split("|").map(o => <option key={o}>{o}</option>)}</select>
              : f.kind === "person" ? <select className="input" value={val} onChange={e => set(e.target.value)}><option value="">— nobody —</option>{d.people.map(p => <option key={p.username} value={p.username}>{p.name}</option>)}</select>
              : <input className="input" type={f.kind === "date" ? "date" : f.kind === "email" ? "email" : f.kind === "phone" ? "tel" : "text"} value={val} onChange={e => set(e.target.value)} />}
            {pend && <small className="hru-was">waiting for approval</small>}
          </label>;
        })}</fieldset>)}
      </>}
    </Modal>
  );
}

export function EmployeeDetails({ username }: { username: string }) {
  const { me } = useApp();
  const mine = me.user.username.toLowerCase() === username.toLowerCase();
  const [edit, setEdit] = useState(false), [ver, setVer] = useState(0);
  const [d, setD] = useState<{ groups: { name: string; fields: { key: string; label: string; value: string; required: boolean }[] }[]; missing: number } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { setD(null); api.get<typeof d>(`/api/emp-update/person/${encodeURIComponent(username)}`).then(setD).catch(() => setD(null)); }, [username, ver]);
  if (!d || !d.groups.length) return null;
  return (
    <section className="panel glass">
      <header className="row-flex" style={{ justifyContent: "space-between", gap: 8 }}><h2 style={{ margin: 0 }}><Icon name="user" size={16} /> Employee details</h2>
        <span className="row-flex" style={{ gap: 8 }}>{d.missing > 0 && <Badge tone="warn">{d.missing} required missing</Badge>}<button className="btn sm" onClick={() => setAll(!all)}>{all ? "Only filled in" : "Show empty too"}</button>{mine && <button className="btn sm primary" onClick={() => setEdit(true)}><Icon name="pencil" size={14} />Update my details</button>}</span></header>
      {edit && <MyDetails onClose={sent => { setEdit(false); if (sent) setVer(x => x + 1); }} />}
      <div className="ed-grid">{d.groups.map(g => {
        const fs = g.fields.filter(f => all || f.value);
        return fs.length ? <dl key={g.name} className="ed-g"><dt className="ed-h">{g.name}</dt>{fs.map(f => <div key={f.key}><dt>{f.label}</dt><dd className={f.value ? "" : "faint"}>{f.value || (f.required ? "missing" : "—")}</dd></div>)}</dl> : null;
      })}</div>
    </section>
  );
}
