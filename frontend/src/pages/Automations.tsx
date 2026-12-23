// Automations — routines the dashboard runs by itself (down watch, storage guard, morning digest, domain-join reminder). Superadmins only.
// Backend: backend/app/automations.py. Every recipe only reads the estate and sends a phone push; none changes a server.
import { Icon } from "../components/bits";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";
import FlowStudio from "./flow-studio";
import "./infra.css";
import "./flow-studio.css";

type R = { id: string; name: string; icon: string; when: string; what: string; on: boolean; last?: number | null };
type D = { recipes: R[]; log: { t: number; id: string; msg: string; sent: number }[]; phones: number };
const ago = (t?: number | null) => { if (!t) return "never"; const s = Date.now() / 1000 - t; return s < 90 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
const EM: Record<string, string> = { alert: "danger", disk: "hard-drive", sun: "sun", key: "key", check: "circle-check" };


type Pur = { id: string; item: string; approver: string; amount: string; note: string; status: string; sent: number };
type Ren = { id: string; name: string; due: string; owner: string; cost: string };
type Desk = { purchases: Pur[]; renewals: Ren[]; worklog: { date: string; lines: string[]; text: string } };
const days = (d: string) => Math.round((new Date(d + "T00:00:00").getTime() - Date.now()) / 86400000);
const ST: Record<string, string> = { waiting: "Waiting", approved: "Approved", rejected: "Rejected", bought: "Bought" };

function ITDesk() {
  const { data: d, refresh } = usePoll<Desk>("/api/automations/desk", 60000);
  const [p, setP] = useState({ item: "", approver: "", amount: "" }), [r, setR] = useState({ name: "", due: "", owner: "", cost: "" }), [err, setErr] = useState(""), [copied, setCopied] = useState(false);
  const copyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  if (!d) return null;
  const go = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); refresh(); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <PageHeader title="IT desk" sub="The paperwork side of IT — requests waiting for approval, renewals coming up and today's activity. The automations above nudge you about them." icon="check" color={["#30d158", "#0a84ff"]} />
      {err && <section className="panel glass" role="alert">{err}</section>}
      <div className="au-grid">
        <section className="panel glass">
          <header><h2>Requests waiting for approval</h2><small>{(d.purchases || []).filter(x => x.status === "waiting").length} waiting</small></header>
          <div className="rows">{(d.purchases || []).map(x => <div key={x.id} className="bk-mine"><span><b>{x.item}</b><small>{[x.approver && "to " + x.approver, x.amount, ago(x.sent)].filter(Boolean).join(" · ")}</small></span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}><select value={x.status} onChange={e => go(() => api.post(`/api/automations/desk/purchase/${x.id}`, { status: e.target.value }))}>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button className="btn" aria-label={`Remove ${x.item}`} onClick={async () => { if (await uiConfirm({ title: "Remove purchase request", text: `Remove “${x.item}”?`, danger: true, confirmLabel: "Remove" })) go(() => api.del(`/api/automations/desk/purchase/${x.id}`)); }}>✕</button></span></div>)}
            {!(d.purchases || []).length && <p className="faint">Nothing yet — add a request below (printer, Wi-Fi extender, NAS, licence, vendor invoice…).</p>}</div>
          <form className="rows" onSubmit={e => { e.preventDefault(); if (!p.item.trim()) return; go(async () => { await api.post("/api/automations/desk/purchase", p); setP({ item: "", approver: "", amount: "" }); }); }} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            <input placeholder="What (e.g. Colour laser printer)" value={p.item} onChange={e => setP({ ...p, item: e.target.value })} style={{ flex: "2 1 180px" }} />
            <input placeholder="Approver (e.g. CFO)" value={p.approver} onChange={e => setP({ ...p, approver: e.target.value })} style={{ flex: "1 1 110px" }} />
            <input placeholder="Amount" value={p.amount} onChange={e => setP({ ...p, amount: e.target.value })} style={{ flex: "1 1 80px" }} /><button className="btn primary">＋ Add</button></form>
        </section>
        <section className="panel glass">
          <header><h2>Renewals &amp; licences</h2><small>{(d.renewals || []).length} tracked</small></header>
          <div className="rows">{(d.renewals || []).map(x => { const n = days(x.due); return <div key={x.id} className="bk-mine"><span><b>{x.name}</b><small>{[x.due, x.owner, x.cost].filter(Boolean).join(" · ")}</small></span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}><small style={{ color: n < 0 ? "var(--bad,#ff453a)" : n <= 14 ? "var(--warn,#ff9f0a)" : undefined }}>{n < 0 ? `overdue ${-n} d` : n === 0 ? "today" : `in ${n} d`}</small>
              <button className="btn" aria-label={`Remove ${x.name}`} onClick={async () => { if (await uiConfirm({ title: "Remove renewal", text: `Remove “${x.name}”?`, danger: true, confirmLabel: "Remove" })) go(() => api.del(`/api/automations/desk/renewal/${x.id}`)); }}>✕</button></span></div>; })}
            {!(d.renewals || []).length && <p className="faint">Add what expires: TallyPrime rental, SIM plans, domains, certificates, support contracts…</p>}</div>
          <form onSubmit={e => { e.preventDefault(); if (!r.name.trim() || !r.due) return; go(async () => { await api.post("/api/automations/desk/renewal", r); setR({ name: "", due: "", owner: "", cost: "" }); }); }} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            <input placeholder="What (e.g. TallyPrime rental)" value={r.name} onChange={e => setR({ ...r, name: e.target.value })} style={{ flex: "2 1 170px" }} />
            <input type="date" value={r.due} onChange={e => setR({ ...r, due: e.target.value })} style={{ flex: "1 1 120px" }} aria-label="Due date" />
            <input placeholder="Owner" value={r.owner} onChange={e => setR({ ...r, owner: e.target.value })} style={{ flex: "1 1 80px" }} /><button className="btn primary">＋ Add</button></form>
        </section>
        <section className="panel glass">
          <header><h2>Today's work log</h2><small>{d.worklog?.date || ""}</small><span style={{ flex: 1 }} /><button className="btn" onClick={() => { navigator.clipboard?.writeText(d.worklog?.text || "").then(() => { setCopied(true); window.clearTimeout(copyTimer.current); copyTimer.current = window.setTimeout(() => setCopied(false), 1500); }).catch(() => setErr("Copy failed")); }}>{copied ? "Copied" : "Copy"}</button></header>
          {(d.worklog?.lines || []).length ? <ul style={{ margin: 0, paddingLeft: 18 }}>{(d.worklog?.lines || []).map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="faint">Nothing recorded yet today. It fills in as you change things in the dashboard; paste it into the daily timesheet at the end of the day.</p>}
        </section>
      </div>
    </>
  );
}

function BuiltinAutomations() {
  const { me } = useApp();
  const isSuper = !!me.user.superadmin;
  const { data: d, error: err, refresh } = usePoll<D>(isSuper ? "/api/automations" : null, 20000);
  const [busy, setBusy] = useState(""), [note, setNote] = useState("");
  if (err && !d) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div>;
  if (!d) return <Skeleton cards={4} />;
  const recipes = d.recipes || [], log = d.log || [];
  const name = (id: string) => recipes.find(r => r.id === id)?.name || id;
  const toggle = async (r: R) => { setBusy(r.id); setNote(""); try { await api.post(`/api/automations/${r.id}`, { on: !r.on }); refresh(); } catch (e) { setNote(String((e as Error).message)); } finally { setBusy(""); } };
  const run = async (r: R) => { setBusy(r.id); setNote(""); try { const x = await api.post<{ msg: string; sent: number }>(`/api/automations/${r.id}/run`); setNote(`${r.name}: ${x.msg}${x.sent ? ` — sent to ${x.sent} phone(s)` : ""}`); refresh(); } catch (e) { setNote(String((e as Error).message)); } finally { setBusy(""); } };
  return (
    <>
      {d.phones === 0 && <section className="panel glass"><b>No phone connected yet.</b><p className="faint" style={{ margin: "4px 0 0" }}>Turn on <Link to="/push">Phone alerts</Link> first — automations send their messages there. Until then they still run and fill the log below.</p></section>}
      {note && <section className="panel glass" role="status">{note}</section>}
      <div className="au-grid">{recipes.map(r => (
        <section key={r.id} className={`panel glass au-card ${r.on ? "on" : ""}`}>
          <header><span className="au-ic"><Icon name={EM[r.icon] || "settings"} size={20} /></span><div><h2>{r.name}</h2><small>{r.when}</small></div>
            <label className="au-sw"><input type="checkbox" checked={r.on} disabled={busy === r.id} onChange={() => toggle(r)} aria-label={`${r.name} on or off`} /><i /></label></header>
          <p>{r.what}</p>
          <footer><small>Last run: {ago(r.last)}</small><button className="btn" disabled={busy === r.id} onClick={() => run(r)}>{busy === r.id ? "Running…" : "Run now"}</button></footer>
        </section>))}</div>
      <section className="panel glass"><header><h2>What happened</h2><small>last {log.length}</small></header>
        {log.length ? <div className="rows">{log.map((l, i) => <div key={i} className="bk-mine"><span><b>{name(l.id)}</b><small>{l.msg}</small></span><small>{l.sent ? <><Icon name="smartphone" size={12} /> {l.sent} · </> : ""}{ago(l.t)}</small></div>)}</div> : <p className="faint">Nothing yet — the first runs happen within a minute of switching them on.</p>}</section>
      <ITDesk />
    </>
  );
}

type AutoTab = "workflows" | "builtin";

export default function Automations() {
  const { me } = useApp();
  const isSuper = !!me.user.superadmin;
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: AutoTab = rawTab === "builtin" ? "builtin" : "workflows";
  const tabRefs = useRef<Record<AutoTab, HTMLButtonElement | null>>({ workflows: null, builtin: null });

  const selectTab = useCallback((next: AutoTab) => {
    setParams(prev => {
      const p = new URLSearchParams(prev);
      p.set("tab", next);
      return p;
    }, { replace: true });
  }, [setParams]);

  const onTabKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next: AutoTab = e.key === "Home" ? "workflows" : e.key === "End" ? "builtin" : tab === "workflows" ? "builtin" : "workflows";
      selectTab(next);
      tabRefs.current[next]?.focus();
    }
  }, [selectTab, tab]);

  if (!isSuper) return <div className="page am"><PageHeader title="Automations" icon="speed" /><div className="glass empty">Automations are not part of your access.</div></div>;

  return (
    <div className="page am">
      <PageHeader
        title="Automations"
        sub={tab === "workflows" ? "Build simple reminders, alert rules, reports, and follow-ups in plain sentences." : "Routines that watch the estate for you and tell your phone. They only read — nothing here changes a server."}
        icon="speed"
        color={["#ff9f0a", "#ff453a"]}
        actions={tab === "builtin" ? <a className="btn" href="/n8n/">Open n8n workflows</a> : undefined}
      />
      <div className="fs-tabs" role="tablist" aria-label="Automations sections">
        <button
          id="tab-workflows"
          ref={el => { tabRefs.current.workflows = el; }}
          type="button"
          role="tab"
          aria-selected={tab === "workflows"}
          aria-controls="panel-workflows"
          tabIndex={tab === "workflows" ? 0 : -1}
          className={`fs-tab${tab === "workflows" ? " on" : ""}`}
          onClick={() => selectTab("workflows")}
          onKeyDown={onTabKeyDown}
        >
          Workflows
        </button>
        <button
          id="tab-builtin"
          ref={el => { tabRefs.current.builtin = el; }}
          type="button"
          role="tab"
          aria-selected={tab === "builtin"}
          aria-controls="panel-builtin"
          tabIndex={tab === "builtin" ? 0 : -1}
          className={`fs-tab${tab === "builtin" ? " on" : ""}`}
          onClick={() => selectTab("builtin")}
          onKeyDown={onTabKeyDown}
        >
          Built-in automations
        </button>
      </div>
      {tab === "workflows" ? (
        <div id="panel-workflows" role="tabpanel" aria-labelledby="tab-workflows">
          <FlowStudio />
        </div>
      ) : (
        <div id="panel-builtin" role="tabpanel" aria-labelledby="tab-builtin">
          <BuiltinAutomations />
        </div>
      )}
    </div>
  );
}
