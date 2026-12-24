// Onboarding for HR and IT, inside the app: invite a joiner (they fill in a public form), review what they sent, add the
// job details, and let the runner create the AD account, mailbox and access. Backed by the original onboard.py (via /portal/onboard/api).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { Badge, Drawer, Modal, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { ProgressButton } from "../motion";
import { useApp } from "../store";
import { csvCell } from "../lib/safe";
import { NewJoiners } from "./joiners";
import "./joiners.css";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const BASE = "/portal/onboard/api";
const STAGES: [string, string, string][] = [["invited", "Invited", "send"], ["submitted", "Form received", "file-text"], ["final", "Approved", "check"], ["running", "Setting up", "zap"], ["done", "Ready", "circle-check"]];
const TONE: Record<string, string> = { invited: "info", submitted: "warn", final: "info", running: "info", done: "ok", failed: "crit", cancelled: "" };
const LABEL: Record<string, string> = { invited: "Waiting for the joiner", submitted: "Needs HR review", final: "Queued", running: "Setting up", done: "Ready", failed: "Failed", cancelled: "Cancelled", ready: "Ready to approve" };
const FIELD_LABEL: Record<string, string> = { first_name: "First name", last_name: "Last name", preferred_name: "Preferred name", personal_email: "Personal e-mail", mobile: "Mobile", date_of_birth: "Date of birth", nationality: "Nationality", address: "Address", emergency_name: "Emergency contact", emergency_phone: "Emergency phone", start_date: "Start date", notes: "Notes", emergency_relation: "Emergency relationship", blood_group: "Blood group", education: "Qualification", previous_employer: "Previous employer", languages: "Languages", shirt_size: "Shirt size", shoe_size: "Safety shoe size", dietary: "Dietary needs", request_company: "Asked for: company / site", request_department: "Asked for: department", request_title: "Job title (their words)", request_manager: "Their manager (their words)", request_access: "Needs access to" };
const PRESET_KEYS = ["dept", "title", "dash", "groups", "access", "devices", "software", "extras", "email", "ou"] as const;
const applyPreset = (hr: Item, p: Item): Item => { const n: Item = { ...hr }; for (const k of PRESET_KEYS) { if (p[k] === undefined || p[k] === "" || (Array.isArray(p[k]) && !p[k].length)) continue; if (k === "title" && hr.title) continue; n[k] = Array.isArray(p[k]) ? [...p[k]] : p[k]; } return n; };
function printWelcome(w: Item) {
  const win = window.open("", "_blank", "width=820,height=900"); if (!win) return;
  win.opener = null;          // the sheet cannot reach back into the dashboard
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
  win.document.write(`<!doctype html><title>Welcome ${esc(w.name)}</title><style>body{font:16px/1.5 system-ui,Segoe UI,sans-serif;margin:40px;color:#111}h1{margin:0 0 4px}small{color:#666}.box{border:2px solid #111;border-radius:14px;padding:16px 20px;margin:18px 0}code{font:700 20px ui-monospace,Consolas,monospace;letter-spacing:.04em}li{margin:6px 0}.r{display:grid;grid-template-columns:170px 1fr;gap:6px 14px;margin:6px 0}@media print{button{display:none}}</style>
  <h1>Welcome${w.name ? ", " + esc(String(w.name).split(" ")[0]) : ""}!</h1><small>${esc(w.company || "your organisation")} · your sign-in details</small>
  <div class="box"><div class="r"><b>Username</b><code>${esc(w.username)}</code></div><div class="r"><b>First password</b><code>${esc(w.password)}</code></div>${w.vpn_key ? `<div class="r"><b>VPN setup key</b><code style="font-size:15px">${esc(w.vpn_key)}</code></div>` : ""}</div>
  <p><b>Keep this paper private</b> and shred it after your first sign-in. You will be asked to choose your own password straight away.</p>
  <h3>Your first sign-in</h3><ol><li>Switch on your PC and sign in with <b>${esc(w.username)}</b> and the first password.</li><li>Choose a new password (at least 12 characters).</li><li>Open <b>https://home.example.com</b> and press <b>Sign in</b> — you are signed in automatically.</li>${w.vpn_key ? "<li>To work from home, install Tailscale on your laptop and use the VPN setup key above (valid for 7 days, works once).</li>" : ""}<li>Need help? Open <b>Ask IT for help</b> on the dashboard Home page.</li></ol>
  <button id="pr">Print</button>`);
  win.document.getElementById("pr")?.addEventListener("click", () => win.print());
  win.document.close(); setTimeout(() => win.print(), 300);
}
const day = (t?: number) => (t ? new Date(t * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—");

export default function Onboarding() {
  const [params, setParams] = useSearchParams();
  const [denied, setDenied] = useState(false);
  const { me } = useApp();
  const accounts = Boolean(me.user.hr) || me.user.superadmin || me.user.role === "admin";      // IT site admins only hand things over

  const tabParam = params.get("tab");
  const hasOtherParams = useMemo(() => {
    for (const k of params.keys()) {
      if (k !== "tab" && k !== "joiner") return true;
    }
    return false;
  }, [params]);

  const activeTab: "joiners" | "accounts" = denied
    ? "accounts"
    : accounts && (tabParam === "accounts" || (!tabParam && hasOtherParams))
      ? "accounts"
      : "joiners";

  const setTab = useCallback(
    (next: "joiners" | "accounts") => {
      const p = new URLSearchParams(params);
      p.set("tab", next);
      if (next !== "joiners") p.delete("joiner");
      setParams(p);
    },
    [params, setParams],
  );

  const openAccounts = useCallback(() => setTab("accounts"), [setTab]);
  const handleDenied = useCallback(() => setDenied(true), []);

  if (denied) {
    return <AccountsAndForms />;
  }

  return (
    <div className="page">
      <PageHeader title="Onboarding" sub="New joiners — invite, review, approve; the account, mailbox and access are set up automatically" icon="user-plus" color={["#30d158", "#00a86b"]} />
      <div className="nj-tabs nj-no-print" role="tablist" aria-label="Onboarding sections">
        <button
          type="button"
          role="tab"
          id="nj-tab-joiners"
          aria-selected={activeTab === "joiners"}
          aria-controls="nj-panel-joiners"
          className="nj-tab"
          onClick={() => setTab("joiners")}
        >
          <Icon name="users" size={14} />
          New joiners
        </button>
        {accounts && <button
          type="button"
          role="tab"
          id="nj-tab-accounts"
          aria-selected={activeTab === "accounts"}
          aria-controls="nj-panel-accounts"
          className="nj-tab"
          onClick={() => setTab("accounts")}
        >
          <Icon name="file-text" size={14} />
          Accounts and forms
        </button>}
      </div>

      {activeTab === "joiners" ? (
        <div role="tabpanel" id="nj-panel-joiners" aria-labelledby="nj-tab-joiners">
          <NewJoiners onOpenAccounts={openAccounts} onDenied={handleDenied} />
        </div>
      ) : (
        <div role="tabpanel" id="nj-panel-accounts" aria-labelledby="nj-tab-accounts">
          <AccountsAndForms embedded />
        </div>
      )}
    </div>
  );
}

function AccountsAndForms({ embedded = false }: { embedded?: boolean }) {
  const { me, can, toast } = useApp();
  const allowed = me.user.hr || can("feature:estate") || Object.keys(me.consoles).length > 0;
  const [d, setD] = useState<{ items: Item[]; lookups: Item; csrf: string; links?: Item[] } | null>(null), [err, setErr] = useState("");
  const [flt, setFlt] = useState("open"), [q, setQ] = useState("");
  const [sel, setSel] = useState<Item | null>(null), [newOpen, setNewOpen] = useState(false), [linksOpen, setLinksOpen] = useState(false), [directOpen, setDirectOpen] = useState(false), [importOpen, setImportOpen] = useState(false);
  const loadSeqRef = useRef(0);
  const load = useCallback(() => {
    if (!allowed) return Promise.resolve();
    const seq = ++loadSeqRef.current;
    return fetch(`${BASE}/list`, { credentials: "same-origin" }).then(async r => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      if (seq !== loadSeqRef.current) return;
      setD(j); setErr("");
      setSel(s => (s ? (j.items || []).find((x: Item) => x.id === s.id) || null : s));
    }).catch(e => {
      if (seq !== loadSeqRef.current) return;
      setErr((e as Error).message);
    });
  }, [allowed]);
  useEffect(() => {
    if (!allowed) return;
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 20000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [load, allowed]);
  const items = useMemo(() => (d?.items || []).filter(r => (flt === "all" || (flt === "open" ? !["done", "cancelled"].includes(r.status) : flt === r.status)) && (!q || JSON.stringify([r.invite, r.joiner, r.hr]).toLowerCase().includes(q.toLowerCase()))), [d, flt, q]);
  if (!allowed) return embedded ? <div className="glass empty">Onboarding is not part of your access.</div> : <div className="page"><PageHeader title="Onboarding" icon="user-plus" color={["#30d158", "#00a86b"]} /><div className="glass empty">Onboarding is not part of your access.</div></div>;
  const post = async (act: string, body: Item) => {
    const r = await fetch(`${BASE}/${act}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": d?.csrf || me.csrf }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j as Item;
  };
  const count = (s: string) => (d?.items || []).filter(r => (s === "open" ? !["done", "cancelled"].includes(r.status) : r.status === s)).length;
  if (err && !d) return embedded ? <div className="glass empty err">{err} <button type="button" className="btn sm" onClick={() => void load()}>Retry</button></div> : <div className="page"><PageHeader title="Onboarding" icon="user-plus" color={["#30d158", "#00a86b"]} /><div className="glass empty err">{err} <button type="button" className="btn sm" onClick={() => void load()}>Retry</button></div></div>;
  if (!d) return embedded ? <Skeleton cards={6} /> : <div className="page"><PageHeader title="Onboarding" icon="user-plus" color={["#30d158", "#00a86b"]} /><Skeleton cards={6} /></div>;
  return (
    <div className={embedded ? undefined : "page"}>
      {!embedded && <PageHeader title="Onboarding" sub="New joiners — invite, review, approve; the account, mailbox and access are set up automatically" icon="user-plus" color={["#30d158", "#00a86b"]}
        actions={<><ProgressButton className="btn sm" title="Download every onboarding record as a spreadsheet" onAction={async () => { const rows = [["Name", "Company", "Department", "Job title", "Username", "Status", "Requested", "Start date", "Asked by", "Created by"], ...(d.items || []).map(r => [r.invite?.name, d.lookups.companies?.[r.hr?.company || r.invite?.company] || "", r.hr?.dept || "", r.hr?.title || "", r.hr?.username || "", r.status, day(r.created), r.hr?.start_date || r.joiner?.start_date || "", r.bypass?.requested_by || "", r.by_name])]; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(x => x.map(csvCell).join(",")).join("\n")], { type: "text/csv" })); a.download = "onboarding.csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return true; }} doneLabel="Exported"><Icon name="download" size={14} />Export</ProgressButton>{me.user.superadmin && <button className="btn sm" title="Paste a list of people — each becomes a request to review" onClick={() => setImportOpen(true)}><Icon name="upload" size={14} />Import list</button>}{me.user.superadmin && <button className="btn sm" title="For when a senior person asks for an account — no form, no second review" onClick={() => setDirectOpen(true)}><Icon name="zap" size={14} />Create account now</button>}<button className="btn sm" onClick={() => setLinksOpen(true)}><Icon name="link" size={14} />Sharable link{(d.links || []).filter(l => l.active).length ? ` · ${(d.links || []).filter(l => l.active).length}` : ""}</button><button className="btn sm primary" onClick={() => setNewOpen(true)}><Icon name="user-plus" size={14} />Invite a joiner</button></>} />}
      {embedded && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginBottom: 12 }}><ProgressButton className="btn sm" title="Download every onboarding record as a spreadsheet" onAction={async () => { const rows = [["Name", "Company", "Department", "Job title", "Username", "Status", "Requested", "Start date", "Asked by", "Created by"], ...(d.items || []).map(r => [r.invite?.name, d.lookups.companies?.[r.hr?.company || r.invite?.company] || "", r.hr?.dept || "", r.hr?.title || "", r.hr?.username || "", r.status, day(r.created), r.hr?.start_date || r.joiner?.start_date || "", r.bypass?.requested_by || "", r.by_name])]; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(x => x.map(csvCell).join(",")).join("\n")], { type: "text/csv" })); a.download = "onboarding.csv"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return true; }} doneLabel="Exported"><Icon name="download" size={14} />Export</ProgressButton>{me.user.superadmin && <button className="btn sm" title="Paste a list of people — each becomes a request to review" onClick={() => setImportOpen(true)}><Icon name="upload" size={14} />Import list</button>}{me.user.superadmin && <button className="btn sm" title="For when a senior person asks for an account — no form, no second review" onClick={() => setDirectOpen(true)}><Icon name="zap" size={14} />Create account now</button>}<button className="btn sm" onClick={() => setLinksOpen(true)}><Icon name="link" size={14} />Sharable link{(d.links || []).filter(l => l.active).length ? ` · ${(d.links || []).filter(l => l.active).length}` : ""}</button><button className="btn sm primary" onClick={() => setNewOpen(true)}><Icon name="user-plus" size={14} />Invite a joiner</button></div>}
      {err && <div className="glass empty err" style={{ marginBottom: 12 }}>{err} <button type="button" className="btn sm" onClick={() => void load()}>Retry</button></div>}
      <section className="tiles anim-stagger">
        {[["Open", count("open"), "", "open"], ["Waiting for joiner", count("invited"), "info", "invited"], ["Needs review", count("submitted"), count("submitted") ? "warn" : "", "submitted"], ["Setting up", count("running") + count("final"), "info", "running"], ["Ready", count("done"), "ok", "done"], ["Failed", count("failed"), count("failed") ? "crit" : "", "failed"], ["Avg. to ready", (() => { const t = (d.items || []).filter(r => r.status === "done" && r.job?.finished && r.created).map(r => (r.job.finished - r.created) / 3600); return t.length ? (t.reduce((a, b) => a + b, 0) / t.length < 48 ? Math.round(t.reduce((a, b) => a + b, 0) / t.length) + " h" : Math.round(t.reduce((a, b) => a + b, 0) / t.length / 24) + " d") : "—"; })(), "", "done"], ["Added this month", (d.items || []).filter(r => new Date(r.created * 1000).getMonth() === new Date().getMonth() && new Date(r.created * 1000).getFullYear() === new Date().getFullYear()).length, "", "all"]].map(([l, v, t, f]) => (
          <button key={String(l)} className={`tile2 ${t || ""}` + (flt === f ? " on" : "")} onClick={() => setFlt(String(f))}><b>{v}</b><span>{l}</span></button>))}
      </section>
      <div className="toolbar glass">
        <SearchBar className="grow" value={q} onChange={setQ} placeholder="Search joiners…" debounce={0} />
        <div className="seg">{[["open", "Open"], ["all", "All"], ["cancelled", "Cancelled"]].map(([v, l]) => <button key={v} className={flt === v ? "on" : ""} onClick={() => setFlt(v)}>{l}</button>)}</div>
        <span className="spacer" style={{ flex: 1 }} /><button type="button" className="ib" title="Refresh" aria-label="Refresh onboarding list" onClick={() => void load()}><Icon name="refresh" /></button>
      </div>
      {items.length === 0 ? <div className="glass empty">Nobody here. Press <b>Sharable link</b> to get one link you can send to anyone, or <b>Invite a joiner</b> for one person.</div> : (
        <div className="cards anim-stagger">
          {items.map(r => {
            const name = r.joiner?.first_name ? `${r.joiner.preferred_name || r.joiner.first_name} ${r.joiner.last_name || ""}` : r.invite?.name || "New joiner";
            const st = r.status, idx = STAGES.findIndex(s => s[0] === (st === "ready" ? "submitted" : st));
            return (
              <article key={r.id} className="card xcard ob-card" onClick={() => setSel(r)} tabIndex={0} onKeyDown={e => e.key === "Enter" && setSel(r)}>
                <div className="row"><span className="mdi" style={{ background: "linear-gradient(135deg,#30d158,#00a86b)" }}><Icon name="user-plus" size={20} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><b>{name}</b><small>{[d.lookups.companies?.[r.hr?.company || r.invite?.company], r.hr?.title, r.hr?.username && `${r.hr.username}`].filter(Boolean).join(" · ") || `Invited by ${r.by_name}`}</small></div>
                  <Badge tone={TONE[st]}>{LABEL[st] || st}</Badge></div>
                <div className="ob-steps">{STAGES.map(([k, l, ic], i) => <span key={k} className={i < idx || st === "done" ? "done" : i === idx ? "now" : ""} title={l}><Icon name={ic} size={13} /></span>)}</div>
                <div className="kvs"><div><span>Start date</span><b>{r.hr?.start_date || r.joiner?.start_date || r.invite?.start_date || "—"}</b></div><div><span>Invited</span><b>{day(r.created)}</b></div>
                  <div><span>Department</span><b>{(d.lookups.depts || []).find((x: string[]) => x[0] === r.hr?.dept)?.[1] || "—"}</b></div><div><span>Link expires</span><b>{st === "invited" ? day(r.expires) : "—"}</b></div></div>
                {st === "invited" && r.link && <div className="cfoot" onClick={e => e.stopPropagation()}><button type="button" className="btn sm" onClick={() => navigator.clipboard ? navigator.clipboard.writeText(r.link).then(() => toast("Link copied — send it to the joiner")).catch(() => toast("Could not copy link")) : toast("Copy not supported in this browser")}><Icon name="copy" size={14} />Copy form link</button></div>}
              </article>
            );
          })}
        </div>
      )}
      {importOpen && <ImportList lookups={d.lookups} onClose={() => setImportOpen(false)} onDone={async rows => { const r = await post("import", { rows }); setImportOpen(false); load(); toast(`${r.created} request${r.created === 1 ? "" : "s"} added — open each one to choose groups and approve`); }} />}
      {directOpen && <DirectCreate lookups={d.lookups} onClose={() => setDirectOpen(false)} onDone={async b => { const r = await post("direct", b); setDirectOpen(false); load(); setSel(r); toast("Approved — the account is being set up"); }} />}
      {linksOpen && <ShareLinks links={d.links || []} lookups={d.lookups} post={post} reload={load} onClose={() => setLinksOpen(false)} />}
      {newOpen && <NewInvite lookups={d.lookups} onClose={() => setNewOpen(false)} onDone={async b => { const r = await post("new", b); setNewOpen(false); load(); setSel(r); toast("Invitation created — copy the link and send it"); }} />}
      {sel && <Review key={sel.id} r={sel} lookups={d.lookups} post={post} onClose={() => setSel(null)} onChanged={load} />}
    </div>
  );
}

function NewInvite({ lookups, onClose, onDone }: { lookups: Item; onClose: () => void; onDone: (b: Item) => Promise<void> }) {
  const [f, setF] = useState<Item>({ name: "", company: "", start_date: "", personal_email: "" }), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return (
    <Modal title="Invite a joiner" onClose={onClose} width={520} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); setErr(""); try { await onDone(f); } catch (e) { setErr((e as Error).message); setBusy(false); } }}><Icon name="send" size={14} />{busy ? "Creating…" : "Create invitation"}</button></>}>
      <p className="faint" style={{ marginTop: 0 }}>You get a private link to send them. They fill in their own details (name, contact, emergency contact); you then add the job details and approve.</p>
      <div className="form2">
        <div className="field"><label>Name (as you know it)</label><input className="input" autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label>Company</label><select className="input" value={f.company} onChange={e => setF({ ...f, company: e.target.value })}><option value="">— pick —</option>{Object.entries(lookups.companies || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
        <div className="field"><label>Start date</label><input className="input" type="date" value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} /></div>
        <div className="field"><label>Personal e-mail (optional)</label><input className="input" type="email" value={f.personal_email} onChange={e => setF({ ...f, personal_email: e.target.value })} /></div>
      </div>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

/** A start date that's probably a typo: over a month in the past or over a year ahead (a warning only). */
function DateWarn({ d }: { d?: string }) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const days = Math.round((new Date(d + "T00:00:00").getTime() - Date.now()) / 86400000);
  if (days >= -30 && days <= 365) return null;
  return <div className="ob-warn"><Icon name="alert" size={14} />{days < 0 ? `This start date is ${-days} days in the past — check it's right.` : "This start date is more than a year away — check it's right."}</div>;
}
/** The approval found people in AD who look like this joiner: show them and let the reviewer confirm it's someone else. */
function DupBox({ msg, on, set }: { msg: string; on: boolean; set: (v: boolean) => void }) {
  return <div className="ob-dup"><b><Icon name="users" size={15} />This person may already have an account</b><p>{msg.replace(/^POSSIBLE_DUPLICATE:\s*/, "")}</p>
    <label className="ob-dup-ok"><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} />This is a different person — create a new account anyway</label></div>;
}

function Review({ r, lookups, post, onClose, onChanged }: { r: Item; lookups: Item; post: (a: string, b: Item) => Promise<Item>; onClose: () => void; onChanged: () => void }) {
  const { toast, me } = useApp();
  const [hr, setHr] = useState<Item>(() => ({ company: r.invite?.company || "", dept: "", title: r.joiner?.request_title || "", manager: "", employment: "Full time", start_date: r.joiner?.start_date || r.invite?.start_date || "", email: "corp", username: "", devices: [], access: [], software: [], extras: [], employee_id: "", location: "", shift: "", probation_end: "", cost_center: "", buddy: "", first_day_time: "09:00", notes: "", ou: "", dash: "general", groups: [], ...(r.hr || {}) }));
  const [names, setNames] = useState<string[]>([]), [mgr, setMgr] = useState<Item[]>([]), [mq, setMq] = useState(""), [busy, setBusy] = useState(""), [pw, setPw] = useState<Item | null>(null), [cancel, setCancel] = useState(false);
  const editable = ["submitted", "ready", "failed"].includes(r.status);
  const mgrTimer = useRef(0), budTimer = useRef(0);
  useEffect(() => () => { clearTimeout(mgrTimer.current); clearTimeout(budTimer.current); }, []);
  useEffect(() => {
    if (!r.joiner?.first_name) return;
    let alive = true;
    fetch(`${BASE}/suggest?first=${encodeURIComponent(r.joiner.first_name)}&last=${encodeURIComponent(r.joiner.last_name || "")}`, { credentials: "same-origin" })
      .then(x => x.json())
      .then(j => { if (!alive) return; setNames(j.names || []); setHr(h => ({ ...h, username: h.username || (j.names || [])[0] || "" })); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [r.id, r.joiner?.first_name, r.joiner?.last_name]);
  useEffect(() => {
    if (!mq) { setMgr([]); return; }
    let alive = true;
    const t = setTimeout(() => fetch(`/app/api/directory/search?kind=user&q=${encodeURIComponent(mq)}`, { credentials: "same-origin" }).then(x => x.json()).then(j => { if (alive) setMgr(j.items || []); }).catch(() => undefined), 220);
    return () => { alive = false; clearTimeout(t); };
  }, [mq]);
  const [dup, setDup] = useState("");
  const act = async (a: string, body: Item, msg: string) => { if (busy) return null; setBusy(a); try { const x = await post(a, body); toast(msg); onChanged(); return x; } catch (e) { const m = (e as Error).message; if (m.startsWith("POSSIBLE_DUPLICATE")) setDup(m); else toast(m); return null; } finally { setBusy(""); } };
  const tog = (k: "devices" | "access" | "software" | "extras" | "groups", v: string) => setHr(h => ({ ...h, [k]: (h[k] || []).includes(v) ? h[k].filter((x: string) => x !== v) : [...(h[k] || []), v] }));
  const [bq, setBq] = useState(""), [bud, setBud] = useState<Item[]>([]);
  useEffect(() => {
    if (!bq) { setBud([]); return; }
    let alive = true;
    const t = setTimeout(() => fetch(`/app/api/directory/search?kind=user&q=${encodeURIComponent(bq)}`, { credentials: "same-origin" }).then(x => x.json()).then(j => { if (alive) setBud(j.items || []); }).catch(() => undefined), 220);
    return () => { alive = false; clearTimeout(t); };
  }, [bq]);
  const name = r.joiner?.first_name ? `${r.joiner.first_name} ${r.joiner.last_name || ""}` : r.invite?.name || "New joiner";
  return (
    <Drawer title={name} sub={`${LABEL[r.status] || r.status} · invited by ${r.by_name} on ${day(r.created)}`} onClose={onClose} wide
      footer={<div className="row-flex">
        {editable && <><button className="btn sm" disabled={!!busy} onClick={() => act("save", { id: r.id, hr }, "Saved")}><Icon name="check" size={14} />Save</button>
          <button className="btn sm primary" disabled={!!busy || !hr.company || !hr.dept} onClick={() => act("final", { id: r.id, hr }, "Approved — the account is being set up")}><Icon name="zap" size={14} />{busy === "final" ? "Approving…" : "Approve & set up"}</button></>}
        {r.status === "done" && r.has_secret && <button className="btn sm primary" disabled={!!busy} onClick={async () => { const x = await act("reveal", { id: r.id }, "Shown once — give it to the joiner"); if (x) setPw(x); }}><Icon name="key" size={14} />Show first password (once)</button>}
        {r.status === "invited" && r.link && <button className="btn sm" onClick={() => navigator.clipboard?.writeText(r.link).then(() => toast("Link copied")).catch(() => toast("Could not copy link"))}><Icon name="copy" size={14} />Copy form link</button>}
        {r.status === "invited" && <button className="btn sm" disabled={!!busy} onClick={() => act("extend", { id: r.id }, "Link extended by 7 days")}><Icon name="clock" size={14} />Extend 7 days</button>}
        {!["done", "cancelled", "running"].includes(r.status) && <button className="btn sm danger" onClick={() => setCancel(true)}><Icon name="x" size={14} />Cancel</button>}
      </div>}>
      {r.bypass && <div className="panel glass" style={{ marginBottom: 12, borderLeft: "4px solid #ffb340" }}><b>Created directly — no joiner form</b><p className="faint" style={{ margin: "4px 0 0" }}>Asked for by <b>{r.bypass.requested_by}</b>{r.bypass.reason ? ` — ${r.bypass.reason}` : ""} · created by {r.by_name} on {day(r.bypass.at)}</p></div>}
      <div className="ob-steps big">{STAGES.map(([k, l, ic], i) => { const idx = STAGES.findIndex(s => s[0] === (r.status === "ready" ? "submitted" : r.status)); return <span key={k} className={i < idx || r.status === "done" ? "done" : i === idx ? "now" : ""}><Icon name={ic} size={14} />{l}</span>; })}</div>
      {r.status === "invited" && <div className="panel glass" style={{ marginBottom: 12 }}><b>Waiting for {r.invite?.name || "the joiner"}</b><p className="faint">Send them this private link (valid until {day(r.expires)}). It asks only for their own details.</p><pre className="code">{r.link}</pre></div>}
      {r.joiner && Object.keys(r.joiner).length > 0 && <><h3 className="dh">What they sent</h3><div className="kvs big">{Object.entries(r.joiner).filter(([, v]) => v).map(([k, v]) => <div key={k}><span>{FIELD_LABEL[k] || k}</span><b>{String(v)}</b></div>)}</div></>}
      {(editable || r.hr?.company) && <>
        <h3 className="dh">Job details {editable ? "(HR)" : ""}</h3>
        <fieldset disabled={!editable} className="ob-form form2">
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Start from a role preset <span className="faint">— fills the department, groups, access, devices and software in one go</span></label>
            <div className="row-flex"><select className="input" style={{ flex: 1 }} value="" onChange={e => { const p = (lookups.presets || []).find((x: Item) => x.id === e.target.value); if (p) { setHr(h => applyPreset(h, p)); toast(`Preset “${p.name}” applied — check it and adjust`); } }}><option value="">Choose a preset…</option>{(lookups.presets || []).map((p: Item) => <option key={p.id} value={p.id}>{p.name}{p.builtin ? "" : " (yours)"}</option>)}</select>
              {me.user.superadmin && <button type="button" className="btn sm" disabled={!!busy} onClick={async () => { const n = await uiPrompt({ title: "Save preset", label: "Name for this preset (for example “Warehouse store clerk”)", placeholder: "Preset name…" }); if (n) await act("preset_save", { name: n, preset: hr }, "Preset saved"); }}>Save these as a preset</button>}</div></div>
          <div className="field"><label>Company *</label><select className="input" value={hr.company} onChange={e => setHr({ ...hr, company: e.target.value })}><option value="">— pick —</option>{Object.entries(lookups.companies || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
          <div className="field"><label>Department *</label><select className="input" value={hr.dept} onChange={e => setHr({ ...hr, dept: e.target.value })}><option value="">— pick —</option>{(lookups.depts || []).map(([k, v]: string[]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label>Job title</label><input className="input" value={hr.title} onChange={e => setHr({ ...hr, title: e.target.value })} /></div>
          <div className="field ac"><label>Manager</label><input className="input" placeholder="Type a name — suggestions appear" value={mq || hr.manager} onChange={e => { setMq(e.target.value); setHr({ ...hr, manager: "" }); }} onBlur={() => { clearTimeout(mgrTimer.current); mgrTimer.current = window.setTimeout(() => setMgr([]), 160); }} />
            {mgr.length > 0 && <div className="ac-list glass">{mgr.map(u => <button key={u.key} type="button" onMouseDown={() => { setHr({ ...hr, manager: u.key }); setMq(""); setMgr([]); }}><span><b>{u.label}</b> <small className="faint">{u.sub}</small></span></button>)}</div>}</div>
          <div className="field"><label>Employment</label><select className="input" value={hr.employment} onChange={e => setHr({ ...hr, employment: e.target.value })}>{["Full time", "Part time", "Contract", "Intern", "Consultant"].map(x => <option key={x}>{x}</option>)}</select></div>
          <div className="field"><label>Start date</label><input className="input" type="date" value={hr.start_date} onChange={e => setHr({ ...hr, start_date: e.target.value })} /></div>
          <DateWarn d={hr.start_date} />
          {dup && <DupBox msg={dup} on={!!hr.not_duplicate} set={v => setHr({ ...hr, not_duplicate: v })} />}
          <div className="field"><label>Account & mailbox</label><select className="input" value={hr.email} onChange={e => setHr({ ...hr, email: e.target.value })}>{Object.entries(lookups.email || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
          <div className="field"><label>Username</label><input className="input" value={hr.username} onChange={e => setHr({ ...hr, username: e.target.value.toLowerCase() })} />
            {names.length > 0 && <div className="chips sm" style={{ marginTop: 4 }}>{names.map(n => <button key={n} type="button" className={"chip2" + (hr.username === n ? " on" : "")} onClick={() => setHr({ ...hr, username: n })}>{n}</button>)}</div>}</div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Devices to prepare</label><div className="row-flex">{(lookups.devices || []).map((x: string) => <label key={x} className="sw sm"><input type="checkbox" checked={hr.devices.includes(x)} onChange={() => tog("devices", x)} /><i />{x}</label>)}</div></div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Access to give</label><div className="row-flex">{(lookups.access || []).map((x: string) => <label key={x} className="sw sm"><input type="checkbox" checked={hr.access.includes(x)} onChange={() => tog("access", x)} /><i />{x}</label>)}</div></div>
          <div className="field"><label>Employee ID</label><input className="input" value={hr.employee_id || ""} onChange={e => setHr({ ...hr, employee_id: e.target.value })} placeholder="e.g. GA-0231" /></div>
          <div className="field"><label>Work location</label><select className="input" value={hr.location || ""} onChange={e => setHr({ ...hr, location: e.target.value })}><option value="">— pick —</option>{(lookups.locations || []).map((x: string) => <option key={x}>{x}</option>)}</select></div>
          <div className="field"><label>Shift / working hours</label><input className="input" value={hr.shift || ""} onChange={e => setHr({ ...hr, shift: e.target.value })} placeholder="e.g. Mon–Fri 9:00–18:00" /></div>
          <div className="field"><label>First-day arrival time</label><input className="input" type="time" value={hr.first_day_time || ""} onChange={e => setHr({ ...hr, first_day_time: e.target.value })} /></div>
          <div className="field"><label>Probation ends</label><input className="input" type="date" value={hr.probation_end || ""} onChange={e => setHr({ ...hr, probation_end: e.target.value })} /></div>
          <div className="field"><label>Cost centre</label><input className="input" value={hr.cost_center || ""} onChange={e => setHr({ ...hr, cost_center: e.target.value })} /></div>
          <div className="field ac"><label>Buddy (helps them settle in — gets a task)</label><input className="input" placeholder="Type a name — suggestions appear" value={bq || hr.buddy || ""} onChange={e => { setBq(e.target.value); setHr({ ...hr, buddy: "" }); }} onBlur={() => { clearTimeout(budTimer.current); budTimer.current = window.setTimeout(() => setBud([]), 200); }} />
            {bud.length > 0 && <div className="ac-list glass">{bud.map(u => <button key={u.key} type="button" onMouseDown={() => { setHr({ ...hr, buddy: u.key }); setBq(""); setBud([]); }}><span><b>{u.label}</b> <small className="faint">{u.sub}</small></span></button>)}</div>}</div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Software to install (an IT ticket is filed)</label><div className="row-flex">{(lookups.software || []).map((x: string) => <label key={x} className="sw sm"><input type="checkbox" checked={(hr.software || []).includes(x)} onChange={() => tog("software", x)} /><i />{x}</label>)}</div></div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Also arrange (SIM and desk phone become IT tickets)</label><div className="row-flex">{(lookups.extras || []).map((x: string) => <label key={x} className="sw sm"><input type="checkbox" checked={(hr.extras || []).includes(x)} onChange={() => tog("extras", x)} /><i />{x}</label>)}</div></div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Organisational unit (OU) in Active Directory</label><select className="input" value={hr.ou || ""} onChange={e => setHr({ ...hr, ou: e.target.value })}><option value="">Automatic — from company + department</option>{(lookups.ous || []).map(([l, dn]: string[]) => <option key={dn} value={dn}>{l}</option>)}</select></div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Dashboard permission</label><div className="row-flex">{Object.entries(lookups.dash || {}).map(([k, l]) => <button key={k} type="button" className={"chip2" + ((hr.dash || "") === k ? " on" : "")} onClick={() => setHr({ ...hr, dash: k })}>{String(l)}</button>)}</div>
            <small className="faint">Administrator access is never set here — use AD Manager if it is really needed.</small></div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Groups — what they can open</label>{[...new Set((lookups.groups || []).map((g: string[]) => g[2]))].map(cat => <div key={String(cat)} style={{ marginTop: 6 }}><small className="faint"><b>{String(cat)}</b></small><div className="row-flex">{(lookups.groups || []).filter((g: string[]) => g[2] === cat).map(([g, l]: string[]) => <label key={g} className="sw sm" title={g}><input type="checkbox" checked={(hr.groups || []).includes(g)} onChange={() => tog("groups", g)} /><i /><span>{l}</span></label>)}</div></div>)}</div>
          <div className="field" style={{ gridColumn: "1/-1" }}><label>Notes for IT</label><textarea className="input" rows={3} value={hr.notes} onChange={e => setHr({ ...hr, notes: e.target.value })} /></div>
        </fieldset>
      </>}
      {r.job && <><h3 className="dh">Setup progress</h3><div className="rows">{(r.job.steps || []).map((s: Item, i: number) => <div key={i} className="row2"><span>{s.name || s.step || s.title}</span><Badge tone={s.ok === false || s.status === "failed" ? "crit" : s.ok || s.status === "done" ? "ok" : "info"}>{s.status || (s.ok ? "Done" : s.ok === false ? "Failed" : "…")}</Badge></div>)}
        {!(r.job.steps || []).length && <div className="faint">{r.job.status === "queued" ? "Queued — the runner picks it up within a minute." : r.job.status}</div>}{r.job.error && <div className="err">{r.job.error}</div>}</div></>}
      {pw && <Modal title="First password" onClose={() => setPw(null)} width={420} footer={<button className="btn primary" onClick={() => setPw(null)}>Done</button>}>
        <p>Give these to the joiner privately. The password is shown only this once; they must change it at first sign-in.</p>
        <div className="kvs big"><div><span>Username</span><b className="mono">{pw.username}</b></div>{pw.password && <div><span>Password</span><b className="mono">{pw.password}</b></div>}{pw.vpn_key && <div style={{ gridColumn: "1/-1" }}><span>VPN setup key (one use, 7 days)</span><b className="mono" style={{ overflowWrap: "anywhere" }}>{pw.vpn_key}</b></div>}</div>
        <div className="row-flex" style={{ marginTop: 10 }}>{pw.password && <button className="btn sm" onClick={() => navigator.clipboard?.writeText(pw.password).then(() => toast("Password copied")).catch(() => toast("Copy failed"))}><Icon name="copy" size={14} />Copy password</button>}<button className="btn sm primary" onClick={() => printWelcome(pw)}><Icon name="printer" size={14} />Print welcome sheet</button></div>
      </Modal>}
      {cancel && <Modal title="Cancel onboarding" onClose={() => { if (!busy) setCancel(false); }} width={420} footer={<><button className="btn" disabled={!!busy} onClick={() => setCancel(false)}>Keep</button><button className="btn danger" disabled={!!busy} onClick={async () => { const ok = await act("cancel", { id: r.id }, "Cancelled"); if (ok) setCancel(false); }}>Cancel it</button></>}>
        <p>Cancel {name}? The form link stops working. Nothing is created in AD.</p></Modal>}
    </Drawer>
  );
}

function ShareLinks({ links, lookups, post, reload, onClose }: { links: Item[]; lookups: Item; post: (a: string, b: Item) => Promise<Item>; reload: () => void; onClose: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState<Item>({ label: "", company: "", days: 30, max: 50 }), [busy, setBusy] = useState("");
  const copy = (u: string) => navigator.clipboard?.writeText(u).then(() => toast("Link copied — send it to anyone"), () => toast("Select the link and copy it"));
  const run = async (what: string, act: string, body: Item, msg?: string) => { setBusy(what); try { const r = await post(act, body); await reload(); if (msg) toast(msg); return r; } catch (e) { toast((e as Error).message); return null; } finally { setBusy(""); } };
  return (
    <Modal title="Sharable link" onClose={onClose} width={720} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <p className="faint" style={{ marginTop: 0 }}>One link for anyone — e-mail it or send it on WhatsApp. Every person who fills the form in shows up here as a request. <b>Nothing is created until you review it</b>, choose the OU, groups and dashboard permission, and press Approve.</p>
      <div className="form2">
        <div className="field"><label>Name for this link</label><input className="input" placeholder="e.g. Plant 1 office — November" maxLength={80} value={f.label} onChange={e => setF({ ...f, label: e.target.value })} /></div>
        <div className="field"><label>Company (optional)</label><select className="input" value={f.company} onChange={e => setF({ ...f, company: e.target.value })}><option value="">Anyone</option>{Object.entries(lookups.companies || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
        <div className="field"><label>Valid for (days)</label><input className="input" type="number" min={1} max={180} value={f.days} onChange={e => setF({ ...f, days: +e.target.value })} /></div>
        <div className="field"><label>Most people</label><input className="input" type="number" min={1} max={500} value={f.max} onChange={e => setF({ ...f, max: +e.target.value })} /></div>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", margin: "10px 0" }}><button className="btn primary" disabled={!!busy} onClick={async () => { const r = await run("mk", "link_new", f); if (r?.link) { copy(r.link as string); } }}><Icon name="link" size={14} />{busy === "mk" ? "Creating…" : "Create a link and copy it"}</button></div>
      <div className="rows">{links.length === 0 && <div className="faint">No links yet.</div>}
        {links.map(l => <div key={l.id} className="row2" style={{ alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}><b>{l.label}</b> <Badge tone={l.active ? "ok" : "warn"}>{l.active ? "On" : l.disabled ? "Switched off" : "Expired or full"}</Badge>
            <div className="faint" style={{ fontSize: 12 }}>{l.uses} of {l.max} used · until {day(l.expires)}{l.company ? ` · ${lookups.companies?.[l.company] || ""}` : ""}</div>
            <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere", fontSize: 12 }}>{l.link}</code></div>
          <div className="row-flex"><button className="btn sm primary" onClick={() => copy(l.link)}><Icon name="copy" size={14} />Copy</button>
            <button className="btn sm" disabled={!!busy} onClick={() => run("t" + l.id, l.disabled ? "link_on" : "link_off", { link_id: l.id })}>{l.disabled ? "Switch on" : "Switch off"}</button>
            <button className="btn sm danger" aria-label={`Delete link ${l.label}`} title="Delete link" disabled={!!busy} onClick={async () => { if (await uiConfirm({ title: "Delete link", text: "Delete this link? It stops working at once. Requests already received stay.", danger: true, confirmLabel: "Delete" })) run("d" + l.id, "link_delete", { link_id: l.id }, "Link deleted"); }}><Icon name="trash" size={14} /></button></div></div>)}</div>
    </Modal>
  );
}

function DirectCreate({ lookups, onClose, onDone }: { lookups: Item; onClose: () => void; onDone: (b: Item) => Promise<void> }) {
  const [p, setP] = useState<Item>({ first_name: "", last_name: "", personal_email: "", requested_by: "", reason: "" });
  const [hr, setHr] = useState<Item>({ company: "", dept: "", title: "", employment: "Full time", start_date: "", email: "corp", username: "", devices: [], access: ["Vault"], ou: "", dash: "general", groups: [], notes: "" });
  const [names, setNames] = useState<string[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [ok, setOk] = useState(false);
  const suggestSeq = useRef(0);
  const suggest = () => {
    if (!p.first_name.trim()) return;
    const seq = ++suggestSeq.current;
    fetch(`${BASE}/suggest?first=${encodeURIComponent(p.first_name)}&last=${encodeURIComponent(p.last_name)}`, { credentials: "same-origin" })
      .then(x => x.json())
      .then(j => { if (seq !== suggestSeq.current) return; setNames(j.names || []); setHr(h => ({ ...h, username: h.username || (j.names || [])[0] || "" })); })
      .catch(() => undefined);
  };
  const tog = (k: "groups" | "access" | "devices", v: string) => setHr(h => ({ ...h, [k]: (h[k] || []).includes(v) ? h[k].filter((x: string) => x !== v) : [...(h[k] || []), v] }));
  const ready = p.first_name.trim() && p.last_name.trim() && p.requested_by.trim().length > 1 && hr.company && hr.dept && (hr.email === "none" || hr.username) && ok;
  return (
    <Modal title="Create an account now" onClose={onClose} width={760} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !ready} onClick={async () => { setBusy(true); setErr(""); try { await onDone({ ...p, hr }); } catch (e) { setErr((e as Error).message); setBusy(false); } }}><Icon name="zap" size={14} />{busy ? "Creating…" : "Create now"}</button></>}>
      <div className="panel glass" style={{ marginBottom: 12, borderLeft: "4px solid #ffb340" }}><b>No joiner form, no second review.</b><p className="faint" style={{ margin: "4px 0 0" }}>Use this when a senior person asks you for an account. It is created straight away. Who asked and why is saved in the record, the ticket and the audit log.</p></div>
      <div className="form2">
        <div className="field" style={{ gridColumn: "1/-1" }}><label>Role preset (optional)</label><select className="input" value="" onChange={e => { const x = (lookups.presets || []).find((q: Item) => q.id === e.target.value); if (x) setHr(h => applyPreset(h, x)); }}><option value="">Choose a preset…</option>{(lookups.presets || []).map((q: Item) => <option key={q.id} value={q.id}>{q.name}{q.builtin ? "" : " (yours)"}</option>)}</select></div>
        <div className="field"><label>First name *</label><input className="input" autoFocus value={p.first_name} onChange={e => setP({ ...p, first_name: e.target.value })} onBlur={suggest} /></div>
        <div className="field"><label>Last name *</label><input className="input" value={p.last_name} onChange={e => setP({ ...p, last_name: e.target.value })} onBlur={suggest} /></div>
        <div className="field"><label>Who asked for this account? *</label><input className="input" placeholder="e.g. Alex Smith (Manager)" value={p.requested_by} onChange={e => setP({ ...p, requested_by: e.target.value })} /></div>
        <div className="field"><label>Reason / note (optional)</label><input className="input" value={p.reason} onChange={e => setP({ ...p, reason: e.target.value })} /></div>
        <div className="field"><label>Company *</label><select className="input" value={hr.company} onChange={e => setHr({ ...hr, company: e.target.value })}><option value="">— pick —</option>{Object.entries(lookups.companies || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
        <div className="field"><label>Department *</label><select className="input" value={hr.dept} onChange={e => setHr({ ...hr, dept: e.target.value })}><option value="">— pick —</option>{(lookups.depts || []).map(([k, v]: string[]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>Job title</label><input className="input" value={hr.title} onChange={e => setHr({ ...hr, title: e.target.value })} /></div>
        <div className="field"><label>Start date</label><input className="input" type="date" value={hr.start_date} onChange={e => setHr({ ...hr, start_date: e.target.value })} /></div>
        <DateWarn d={hr.start_date} />
        <div className="field"><label>Account & mailbox</label><select className="input" value={hr.email} onChange={e => setHr({ ...hr, email: e.target.value })}>{Object.entries(lookups.email || {}).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}</select></div>
        <div className="field"><label>Username</label><input className="input" value={hr.username} onChange={e => setHr({ ...hr, username: e.target.value.toLowerCase() })} />
          {names.length > 0 && <div className="chips sm" style={{ marginTop: 4 }}>{names.map(n => <button key={n} type="button" className={"chip2" + (hr.username === n ? " on" : "")} onClick={() => setHr({ ...hr, username: n })}>{n}</button>)}</div>}</div>
        <div className="field" style={{ gridColumn: "1/-1" }}><label>Organisational unit (OU)</label><select className="input" value={hr.ou} onChange={e => setHr({ ...hr, ou: e.target.value })}><option value="">Automatic — from company + department</option>{(lookups.ous || []).map(([l, dn]: string[]) => <option key={dn} value={dn}>{l}</option>)}</select></div>
        <div className="field" style={{ gridColumn: "1/-1" }}><label>Dashboard permission</label><div className="row-flex">{Object.entries(lookups.dash || {}).map(([k, l]) => <button key={k} type="button" className={"chip2" + (hr.dash === k ? " on" : "")} onClick={() => setHr({ ...hr, dash: k })}>{String(l)}</button>)}</div></div>
        <div className="field" style={{ gridColumn: "1/-1" }}><label>Access to give</label><div className="row-flex">{(lookups.access || []).map((x: string) => <label key={x} className="sw sm"><input type="checkbox" checked={hr.access.includes(x)} onChange={() => tog("access", x)} /><i /><span>{x}</span></label>)}</div></div>
        <div className="field" style={{ gridColumn: "1/-1" }}><label>Groups — what they can open</label>{[...new Set((lookups.groups || []).map((g: string[]) => g[2]))].map(cat => <div key={String(cat)} style={{ marginTop: 6 }}><small className="faint"><b>{String(cat)}</b></small><div className="row-flex">{(lookups.groups || []).filter((g: string[]) => g[2] === cat).map(([g, l]: string[]) => <label key={g} className="sw sm" title={g}><input type="checkbox" checked={hr.groups.includes(g)} onChange={() => tog("groups", g)} /><i /><span>{l}</span></label>)}</div></div>)}</div>
        <div className="field" style={{ gridColumn: "1/-1" }}><label className="sw"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /><i /><span>I confirm this account was requested by {p.requested_by || "the person named above"}.</span></label></div>
      </div>
      {err && (err.startsWith("POSSIBLE_DUPLICATE") ? <DupBox msg={err} on={!!hr.not_duplicate} set={v => setHr({ ...hr, not_duplicate: v })} /> : <div className="err" style={{ marginTop: 10 }}>{err}</div>)}
    </Modal>
  );
}

function ImportList({ lookups, onClose, onDone }: { lookups: Item; onClose: () => void; onDone: (rows: Item[]) => Promise<void> }) {
  const [txt, setTxt] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const rows = txt.split("\n").map(l => l.split(/\t|,|;/).map(x => x.trim())).filter(c => c[0] && c[1]).map(c => ({ first_name: c[0], last_name: c[1], personal_email: c[2] || "", company: c[3] || "", dept: c[4] || "", title: c[5] || "", start_date: c[6] || "" }));
  return (
    <Modal title="Import a list of people" onClose={onClose} width={720} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !rows.length} onClick={async () => { setBusy(true); setErr(""); try { await onDone(rows); } catch (e) { setErr((e as Error).message); setBusy(false); } }}><Icon name="upload" size={14} />{busy ? "Adding…" : `Add ${rows.length} request${rows.length === 1 ? "" : "s"}`}</button></>}>
      <p className="faint" style={{ marginTop: 0 }}>Paste one person per line (from Excel works): <b>first name, last name, personal e-mail, company, department, job title, start date (YYYY-MM-DD)</b>. Only the first two are needed. Each person becomes a request to review — nothing is created in AD until you approve it.</p>
      <textarea className="input" rows={9} placeholder={"Aisha\tKhan\taisha@example.com\tOperations\tAccounts\tAccountant\t2026-12-01"} value={txt} onChange={e => setTxt(e.target.value)} style={{ width: "100%", fontFamily: "ui-monospace, monospace" }} />
      <div className="faint" style={{ marginTop: 6 }}>{rows.length} valid line{rows.length === 1 ? "" : "s"} · companies: {Object.values(lookups.companies || {}).join(", ")}</div>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}
