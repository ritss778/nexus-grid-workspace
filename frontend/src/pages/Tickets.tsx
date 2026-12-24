import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, onChange, svc as svcUrl } from "../api";
import { localDateOffsetIso } from "../lib/safe";
import { ago, Icon, initials } from "../components/bits";
import { Badge, Modal, PageHeader, Safe, Skeleton, Tile } from "../components/ui";
import { TranslateButton } from "../components/Translate";
import { useApp } from "../store";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";

// Ticket system (Zammad) through the dash-tickets bridge, reached at /app/svc/tickets/api/…
const T = (p: string) => `/svc/tickets/api/${p}`;
interface Me { user: string; name: string; agent: boolean; readonly: boolean; ok: boolean; error: string; templates: Tpl[]; task_templates?: TaskTpl[]; states: string[]; priorities: string[] }
interface TaskTpl { id: string; name: string; group: string; title: string; body: string; checklist: string[]; due_days: number | null; priority: string }
interface Person { login: string; name: string; dept: string }
interface Tpl { id: string; name: string; icon: string; group: string; desc: string; route?: "person" | "optional"; to_hint?: string; fields: { id: string; label: string; type: string; required?: boolean; options?: string[]; placeholder?: string }[] }
interface Tk { id: number; number: string; title: string; state: string; priority: string; group: string; owner: string; customer: string; created: string; updated: string; articles: number; tags: string[] }
interface Msg { id: number; from: string; sender: string; internal: boolean; time: string; text: string; files: { id: number; name: string; size: number; url: string }[] }
interface Task { id: number; number: string; title: string; by_name: string; to_name: string; due: string | null; overdue: boolean; done: unknown; done_by_name?: string; mine: boolean; sent_by_me: boolean; new: boolean; note: string; checklist: { text: string; done: boolean }[]; age: number }

const STATE_TONE: Record<string, string> = { new: "info", open: "warn", "pending reminder": "", "pending close": "", closed: "ok", merged: "" };

export default function Tickets() {
  const [sp, setSp] = useSearchParams();
  const v = sp.get("v") || "tickets";
  const [me, setMe] = useState<Me | null>(null), [err, setErr] = useState("");
  const loadMe = useCallback(() => {
    setErr("");
    return api.get<Me>(T("me")).then(setMe).catch(e => setErr(e.message));
  }, []);
  useEffect(() => { void loadMe(); }, [loadMe]);
  const set = (k: string, val: string | null) => setSp(p => { val === null ? p.delete(k) : p.set(k, val); return p; });
  return (
    <div className="page">
      <PageHeader title="Tickets & tasks" sub="Ticket system — ask IT or HR for anything, and keep track of tasks" icon="ticket" color={["#64d2ff", "#5e5ce6"]}
        actions={<>
          <button className="btn sm" onClick={() => setSp({ v: "tasks", new: "task" })}><Icon name="send" size={14} />Send a task</button>
          <button className="btn sm primary" onClick={() => set("new", "ticket")}><Icon name="plus" size={14} />New ticket</button>
        </>} />
      <div className="tabs-h">
        <button className={v === "tickets" ? "on" : ""} onClick={() => setSp({ v: "tickets" })}><Icon name="ticket" size={14} /> Tickets</button>
        <button className={v === "tasks" ? "on" : ""} onClick={() => setSp({ v: "tasks" })}><Icon name="tasks" size={14} /> Tasks</button>
        <button className={v === "insights" ? "on" : ""} onClick={() => setSp({ v: "insights" })}><Icon name="activity" size={14} /> Insights</button>
      </div>
      {err && <div className="glass empty err">{err} <button type="button" className="btn sm" onClick={() => void loadMe()}>Retry</button></div>}
      {me && !me.ok && <div className="glass empty err">{me.error || "The ticket system is not reachable right now."} <button type="button" className="btn sm" onClick={() => void loadMe()}>Retry</button></div>}
      {me && v === "tickets" && <TicketBoard me={me} />}
      {me && v === "tasks" && <TaskBoard />}
      {me && v === "insights" && <Insights />}
      {!me && !err && <Skeleton cards={6} />}
      {me && sp.get("new") === "ticket" && <NewTicket me={me} onClose={() => set("new", null)} />}
      {me && sp.get("new") === "task" && <NewTask me={me} to={sp.get("to") || ""} onClose={() => { set("new", null); set("to", null); }} />}
    </div>
  );
}

function TicketBoard({ me }: { me: Me }) {
  const [vm, setVm] = useViewMode("tickets", "list");
  const [sp, setSp] = useSearchParams();
  const [scope, setScope] = useState(me.agent ? "open" : "mine");
  const [q, setQ] = useState("");
  const [list, setList] = useState<Tk[] | null>(null);
  const [err, setErr] = useState("");
  const [state, setState] = useState("active");
  const sel = Number(sp.get("t") || 0);
  const reqRef = useRef(0);
  const load = useCallback(() => {
    const rid = ++reqRef.current;
    setErr("");
    return api.get<{ tickets: Tk[] }>(T(`list?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ""}`))
      .then(d => { if (rid === reqRef.current) { setList(d.tickets || []); setErr(""); } })
      .catch(e => { if (rid === reqRef.current) { setErr((e as Error).message || "Could not load tickets."); setList([]); } });
  }, [scope, q]);
  useEffect(() => { setList(null); const t = setTimeout(load, q ? 300 : 0); return () => { reqRef.current++; clearTimeout(t); }; }, [load, q]);
  useEffect(() => onChange(["tickets"], () => { void load(); }), [load]);
  const shown = (list || []).filter(t => state === "all" || (state === "active" ? !["closed", "merged", "removed"].includes(t.state) : t.state === "closed"));
  return (
    <div className={`tk-layout${vm === "cards" && !sel ? " tk-cards" : ""}`}>
      <section className="glass tk-list">
        <div className="toolbar flat">
          <SearchBar value={q} onChange={setQ} placeholder="Search tickets…" debounce={0} className="grow" />
          <ViewModeToggle mode={vm} onChange={setVm} />
        </div>
        <div className="row-flex" style={{ padding: "0 12px 8px" }}>
          {me.agent && <div className="seg">{[["mine", "Mine"], ["open", "Open"], ["unassigned", "Unassigned"], ["all", "All"]].map(([k, l]) => <button key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>)}</div>}
          <div className="seg">{[["active", "Active"], ["closed", "Closed"], ["all", "All"]].map(([k, l]) => <button key={k} className={state === k ? "on" : ""} onClick={() => setState(k)}>{l}</button>)}</div>
        </div>
        <div className="tk-items">
          {!list ? <div style={{ padding: 12 }}><Skeleton rows={8} /></div>
            : err ? <div className="empty err"><p>{err}</p><button type="button" className="btn sm" onClick={load}><Icon name="refresh" size={14} />Retry</button></div>
            : shown.length === 0 ? <div className="empty">No tickets here.</div> : shown.map(t => (
            <button key={t.id} className={"tk-item" + (t.id === sel ? " on" : "")} onClick={() => setSp(p => { p.set("t", String(t.id)); return p; })}>
              <div className="row-flex" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}><b>{t.title}</b><Badge tone={STATE_TONE[t.state]}>{t.state}</Badge></div>
              <small>#{t.number} · {t.customer || ""}{t.owner ? ` → ${t.owner}` : ""} · {ago(new Date(t.updated).getTime() / 1000)}</small>
              <div className="chips sm">{t.group && <Badge>{t.group}</Badge>}{t.priority && !t.priority.startsWith("2") && <Badge tone="warn">{t.priority}</Badge>}{t.tags.slice(0, 3).map(x => <Badge key={x}>{x}</Badge>)}</div>
            </button>
          ))}
        </div>
      </section>
      <section className="glass tk-view">
        {sel ? <Thread key={sel} id={sel} me={me} onChanged={load} onClose={() => setSp(p => { p.delete("t"); return p; })} /> : <div className="empty" style={{ margin: "auto" }}><Icon name="message" size={34} /><p>Pick a ticket to read the conversation, or start a new one.</p></div>}
      </section>
    </div>
  );
}

function Thread({ id, me, onChanged, onClose }: { id: number; me: Me; onChanged: () => void; onClose: () => void }) {
  const [d, setD] = useState<{ ticket: Tk; messages: Msg[] } | null>(null), [err, setErr] = useState("");
  const [text, setText] = useState(""), [internal, setInternal] = useState(false), [busy, setBusy] = useState(false);
  const { toast } = useApp();
  const load = useCallback(() => api.get<{ ticket: Tk; messages: Msg[] }>(T(`t/${id}`)).then(setD).catch(e => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try { await api.post(T(`t/${id}/reply`), { body: text, internal }); setText(""); await load(); onChanged(); toast("Reply sent"); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const act = async (a: string, body: object = {}) => { try { await api.post(T(`t/${id}/${a}`), body); await load(); onChanged(); toast("Done"); } catch (e) { toast((e as Error).message); } };
  if (err) return <div className="empty err">{err} <button type="button" className="btn sm" onClick={() => { setErr(""); void load(); }}>Retry</button></div>;
  if (!d) return <div style={{ padding: 16 }}><Skeleton rows={10} /></div>;
  const t = d.ticket;
  const closed = ["closed", "merged"].includes(t.state);
  return (
    <>
      <header className="tk-head">
        <button type="button" className="ib" onClick={onClose} title="Back to the list" aria-label="Back to the ticket list"><Icon name="arrow-left" /></button>
        <div style={{ minWidth: 0, flex: 1 }}><h2>{t.title}</h2><small className="muted">#{t.number} · {t.group} · opened {ago(new Date(t.created).getTime() / 1000)} by {t.customer}{t.owner ? ` · with ${t.owner}` : ""}</small></div>
        <Badge tone={STATE_TONE[t.state]}>{t.state}</Badge>
        {me.agent && !closed && (
          <select className="input" style={{ height: 30, width: 140 }} value={t.state} onChange={e => api.post(T(`t/${id}/update`), { state: e.target.value }).then(() => { load(); onChanged(); toast(`Status: ${e.target.value}`); }).catch(x => toast(x.message))}>
            {me.states.filter(s => !["merged", "removed"].includes(s) && (s !== "new" || t.state === "new")).map(s => <option key={s}>{s}</option>)}
          </select>
        )}
        {!closed ? <button className="btn sm" onClick={() => act("done")}><Icon name="check" size={14} />Mark solved</button> : <button className="btn sm" onClick={() => act("reopen")}>Reopen</button>}
      </header>
      <div className="tk-msgs">
        {d.messages.map(m => {
          const mine = m.from.toLowerCase().includes(me.name.toLowerCase()) || m.sender === "Customer" && !me.agent;
          return (
            <div key={m.id} className={"bubble anim-in" + (mine ? " me" : "") + (m.internal ? " internal" : "")}>
              <div className="bubble-h"><span className="avatar sm">{initials(m.from.replace(/<.*>/, ""))}</span><b>{m.from.replace(/<.*>/, "").trim()}</b>{m.internal && <Badge tone="warn">internal note</Badge>}<small className="faint">{new Date(m.time).toLocaleString()}</small></div>
              <div className="bubble-b">{m.text}</div>
              {m.text && <TranslateButton text={m.text} compact />}
              {m.files.length > 0 && <div className="chips sm">{m.files.map(f => <a key={f.id} className="chip" href={svcUrl("tickets", f.url.replace(/^\/tickets\//, ""))} target="_blank" rel="noopener noreferrer"><Icon name="clip" size={12} /> {f.name}</a>)}</div>}
            </div>
          );
        })}
      </div>
      {!me.readonly && (
        <footer className="tk-reply">
          <textarea className="input" rows={3} placeholder={closed ? "Write to reopen this ticket…" : "Write a reply…"} value={text} onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) send(); }} />
          <div className="row-flex" style={{ justifyContent: "space-between" }}>
            {me.agent ? <label className="chk"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} />Internal note (only IT sees it)</label> : <span className="faint">Ctrl + Enter to send</span>}
            <button className="btn primary" disabled={!text.trim() || busy} onClick={send}><Icon name="send" size={14} />{busy ? "Sending…" : "Send"}</button>
          </div>
        </footer>
      )}
    </>
  );
}

function NewTicket({ me, onClose }: { me: Me; onClose: () => void }) {
  const [tpl, setTpl] = useState<Tpl | null>(() => (me.templates || []).find(t => t.id === new URLSearchParams(location.search).get("tpl")) || null);
  const [tq, setTq] = useState("");
  const [f, setF] = useState<Record<string, string>>({});
  const [title, setTitle] = useState(""), [body, setBody] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [to, setTo] = useState(""), [mf, setMf] = useState<Record<string, string[]>>({});
  const [, setSp] = useSearchParams();
  const groups = useMemo(() => { const g: Record<string, Tpl[]> = {}; for (const t of me.templates) (g[t.group] ||= []).push(t); return g; }, [me]);
  const ok = tpl && tpl.fields.every(x => !x.required || (x.type === "multi" ? (mf[x.id] || []).length : f[x.id])) && (tpl.fields.length || body.trim()) && (tpl.route !== "person" || to);
  const create = async () => {
    setBusy(true); setErr("");
    try { const r = await api.post<{ id: number }>(T("new"), { template: tpl!.id, fields: { ...f, ...mf }, title, body, to: to || undefined }); setSp({ v: "tickets", t: String(r.id) }); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title={tpl ? <><button type="button" className="ib" onClick={() => { setTpl(null); setF({}); setMf({}); setTo(""); setTitle(""); setErr(""); }} aria-label="Choose a different request type" style={{ verticalAlign: "middle" }}><Icon name="arrow-left" /></button> {tpl.name}</> : "What do you need?"} onClose={onClose} width={640}
      footer={tpl ? <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok || busy} onClick={create}>{busy ? "Sending…" : to ? "Send" : "Create ticket"}</button></> : undefined}>
      {!tpl ? (
        <div style={{ display: "grid", gap: 14 }}>
          <SearchBar value={tq} onChange={setTq} placeholder="Search forms — e.g. password, printer, leave, visa…" autoFocus hint="" debounce={0} />
          {Object.entries(groups).map(([g, all]) => { const list = all.filter(t => !tq || `${t.name} ${t.desc} ${t.group}`.toLowerCase().includes(tq.toLowerCase())); return list.length === 0 ? null : (
            <div key={g}><div className="sec" style={{ margin: "0 0 6px" }}>{g}</div>
              <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(240px,1fr))" }}>
                {list.map(t => <button key={t.id} className="card" style={{ textAlign: "left" }} onClick={() => setTpl(t)}><div className="row"><span className="mdi"><Icon name={({ bug: "wrench", chat: "message" } as Record<string, string>)[t.icon] || t.icon || "help"} size={20} /></span><div><b>{t.name}</b><small>{t.desc}</small></div></div></button>)}
              </div></div>
          ); })}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <p className="muted" style={{ margin: 0 }}>{tpl.desc}</p>
          {tpl.route === "person" || tpl.route === "optional" ? <PersonPick label={tpl.route === "person" ? `Send to * — ${tpl.to_hint || "pick a person"}` : "Also send to a person (optional)"} value={to} onChange={setTo} /> : null}
          {tpl.fields.length === 0 && <div className="field"><label>Subject</label><input className="input" value={title} onChange={e => setTitle(e.target.value)} placeholder="In a few words" /></div>}
          {tpl.fields.map(x => (
            <div className="field" key={x.id}><label>{x.label}{x.required && " *"}</label>
              {x.type === "select" ? <select className="input" value={f[x.id] || ""} onChange={e => setF({ ...f, [x.id]: e.target.value })}><option value="">— pick —</option>{x.options?.map(o => <option key={o}>{o}</option>)}</select>
                : x.type === "multi" ? <div className="chips">{x.options?.map(o => { const on = (mf[x.id] || []).includes(o); return <button type="button" key={o} className={"chip" + (on ? " on" : "")} aria-pressed={on} onClick={() => setMf({ ...mf, [x.id]: on ? (mf[x.id] || []).filter(y => y !== o) : [...(mf[x.id] || []), o] })}>{on && <Icon name="check" size={12} />}{o}</button>; })}</div>
                : x.type === "textarea" ? <textarea className="input" rows={4} value={f[x.id] || ""} placeholder={x.placeholder} onChange={e => setF({ ...f, [x.id]: e.target.value })} />
                  : <input className="input" type={x.type === "date" ? "date" : "text"} value={f[x.id] || ""} placeholder={x.placeholder} onChange={e => setF({ ...f, [x.id]: e.target.value })} />}
            </div>
          ))}
          <div className="field"><label>{tpl.fields.length ? "Anything else" : "Describe it"}</label><textarea className="input" rows={tpl.fields.length ? 3 : 6} value={body} onChange={e => setBody(e.target.value)} /></div>
          {err && <div className="err">{err}</div>}
        </div>
      )}
    </Modal>
  );
}

function TaskBoard() {
  const [d, setD] = useState<{ mine: Task[]; sent: Task[] } | null>(null);
  const [err, setErr] = useState("");
  const [show, setShow] = useState("open");
  const { toast } = useApp();
  const load = () => api.get<{ mine: Task[]; sent: Task[] }>(T("tasks")).then(x => { setD(x); setErr(""); }).catch(e => setErr((e as Error).message));
  useEffect(() => { load(); }, []);
  useEffect(() => onChange(["tickets"], () => { void load(); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const done = async (t: Task) => {
    const prev = d;
    setD(cur => cur ? { mine: cur.mine.map(x => (x.id === t.id ? { ...x, done: true } : x)), sent: cur.sent.map(x => (x.id === t.id ? { ...x, done: true } : x)) } : cur);
    try { await api.post(T(`t/${t.id}/done`), { close: true }); toast("Marked done"); load(); }
    catch (e) { setD(prev); toast((e as Error).message || "Could not mark task done"); }
  };
  const reopen = async (t: Task) => {
    const prev = d;
    setD(cur => cur ? { mine: cur.mine.map(x => (x.id === t.id ? { ...x, done: null } : x)), sent: cur.sent.map(x => (x.id === t.id ? { ...x, done: null } : x)) } : cur);
    try { await api.post(T(`t/${t.id}/reopen`), {}); load(); }
    catch (e) { setD(prev); toast((e as Error).message || "Could not reopen task"); }
  };
  if (err && !d) return <div className="glass empty err">{err} <button className="btn sm" style={{ marginLeft: 10 }} onClick={load}>Retry</button></div>;
  if (!d) return <Skeleton cards={6} />;
  const f = (l: Task[]) => l.filter(t => show === "all" || (show === "open" ? !t.done : !!t.done));
  const Col = ({ title, list, mine }: { title: string; list: Task[]; mine: boolean }) => (
    <section className="panel glass">
      <header><h2>{title}</h2><small>{list.length}</small></header>
      {list.length === 0 ? <div className="ok-strip">✓ Nothing here.</div> : (
        <div style={{ display: "grid", gap: 8 }}>{list.map(t => (
          <div key={t.id} className={"task anim-in" + (t.done ? " done" : "") + (t.overdue ? " late" : "")}>
            <button className="tick" title={t.done ? "Reopen" : "Mark done"} onClick={() => (t.done ? reopen(t) : done(t))}>{t.done ? <Icon name="check" size={14} /> : null}</button>
            <div style={{ minWidth: 0, flex: 1 }}>
              <b>{t.title}</b>{t.new && <Badge tone="info">new</Badge>}
              <small className="muted">{mine ? `from ${t.by_name}` : `to ${t.to_name}`}{t.due ? ` · due ${t.due}` : ""}{t.done && t.done_by_name ? ` · done by ${t.done_by_name}` : ""}</small>
              {t.checklist.length > 0 && <div className="faint" style={{ fontSize: 12 }}>{t.checklist.filter(c => c.done).length}/{t.checklist.length} steps</div>}
            </div>
            {t.overdue && <Badge tone="crit">late</Badge>}
          </div>))}</div>
      )}
    </section>
  );
  return (
    <>
      <div className="seg" style={{ width: "max-content" }}>{[["open", "To do"], ["done", "Done"], ["all", "All"]].map(([k, l]) => <button key={k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>{l}</button>)}</div>
      <div className="grid2" style={{ alignItems: "start" }}><Col title="For me" list={f(d.mine)} mine /><Col title="I sent" list={f(d.sent)} mine={false} /></div>
    </>
  );
}

let _people: Promise<Person[]> | null = null;
const loadPeople = () => (_people ||= api.get<{ people: Person[] }>(T("people")).then(d => d.people).catch(() => { _people = null; return []; }));

/** Pick anyone in the company (type a name, department or login). */
function PersonPick({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [people, setPeople] = useState<Person[]>([]), [q, setQ] = useState("");
  useEffect(() => { loadPeople().then(setPeople); }, []);
  const match = people.filter(p => !q || `${p.name} ${p.login} ${p.dept}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  const who = people.find(p => p.login === value);
  return (
    <div className="field"><label>{label}</label>
      {who ? <div className="row-flex"><span className="avatar sm">{initials(who.name)}</span><b>{who.name}</b><span className="faint">{who.dept}</span><button type="button" className="btn sm" onClick={() => onChange("")}>Change</button></div> : <>
        <input className="input" autoFocus={autoFocus} placeholder="Type a name or department…" value={q} onChange={e => setQ(e.target.value)} />
        {q && <div className="pick-list">{match.length ? match.map(p => <button type="button" key={p.login} onClick={() => { onChange(p.login); setQ(""); }}><span className="avatar sm">{initials(p.name)}</span>{p.name}<small className="faint">{p.dept}</small></button>) : <div className="faint" style={{ padding: 8 }}>Nobody matches.</div>}</div>}
      </>}
    </div>
  );
}

function NewTask({ me, to = "", onClose }: { me: Me; to?: string; onClose: () => void }) {
  const [f, setF] = useState({ to, title: "", body: "", due: "", priority: "" }), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [cl, setCl] = useState<string[]>([]), [step, setStep] = useState(""), [tq, setTq] = useState(""), [pick, setPick] = useState(true);
  const [, setSp] = useSearchParams();
  const { toast } = useApp();
  const tts = me.task_templates || [];
  const groups = useMemo(() => { const g: Record<string, TaskTpl[]> = {}; for (const t of tts) if (!tq || `${t.name} ${t.group}`.toLowerCase().includes(tq.toLowerCase())) (g[t.group] ||= []).push(t); return g; }, [tts, tq]);
  const use = (t: TaskTpl | null) => {
    if (t) { const d = t.due_days == null ? "" : localDateOffsetIso(t.due_days); setF({ ...f, title: t.title, body: t.body, due: d, priority: t.priority }); setCl(t.checklist); }
    setPick(false);
  };
  const send = async () => { setBusy(true); setErr(""); try { await api.post(T("task"), { ...f, checklist: cl }); toast("Task sent"); setSp({ v: "tasks" }); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  if (pick && tts.length) return (
    <Modal title="Send a task" onClose={onClose} width={680}>
      <div style={{ display: "grid", gap: 14 }}>
        <div className="row-flex" style={{ gap: 8 }}><SearchBar className="grow" value={tq} onChange={setTq} placeholder="Search task templates — e.g. review, month-end, safety…" autoFocus hint="" debounce={0} />
          <button className="btn primary" onClick={() => use(null)}><Icon name="plus" size={14} />Blank task</button></div>
        {Object.entries(groups).map(([g, list]) => (
          <div key={g}><div className="sec" style={{ margin: "0 0 6px" }}>{g}</div>
            <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px,1fr))" }}>
              {list.map(t => <button key={t.id} className="card" style={{ textAlign: "left" }} onClick={() => use(t)}><div className="row"><span className="mdi"><Icon name="tasks" size={18} /></span><div><b>{t.name}</b><small>{t.checklist.length ? `${t.checklist.length} steps` : "free text"}{t.due_days != null ? ` · due in ${t.due_days || "0"} d` : ""}</small></div></div></button>)}
            </div></div>))}
      </div>
    </Modal>
  );
  return (
    <Modal title={<>{tts.length > 0 && <button type="button" className="ib" onClick={() => setPick(true)} aria-label="Choose a task template" style={{ verticalAlign: "middle" }}><Icon name="arrow-left" /></button>} Send a task</>} onClose={onClose} width={560}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.to || !f.title.trim() || busy} onClick={send}><Icon name="send" size={14} />{busy ? "Sending…" : "Send task"}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <PersonPick label="For * — anyone in the company" value={f.to} onChange={v => setF({ ...f, to: v })} autoFocus={!f.to} />
        <div className="field"><label>Task *</label><input className="input" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="What needs doing" /></div>
        <div className="field"><label>Details</label><textarea className="input" rows={3} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></div>
        <div className="field"><label>Steps</label>
          {cl.map((c, i) => <div key={i} className="row-flex"><Icon name="check-square" size={14} /><span style={{ flex: 1 }}>{c}</span><button type="button" className="ib" aria-label="Remove step" onClick={() => setCl(cl.filter((_, j) => j !== i))}><Icon name="x" size={13} /></button></div>)}
          <div className="row-flex"><input className="input" placeholder="Add a step and press Enter" value={step} onChange={e => setStep(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && step.trim()) { e.preventDefault(); setCl([...cl, step.trim()]); setStep(""); } }} /></div>
        </div>
        <div className="grid2"><div className="field"><label>Due</label><input className="input" type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /></div>
          <div className="field"><label>Priority</label><select className="input" value={f.priority} onChange={e => setF({ ...f, priority: e.target.value })}><option value="">Normal</option>{me.priorities.map(p => <option key={p} value={p}>{p.replace(/^\d /, "")}</option>)}</select></div></div>
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}


// ---------------------------------------------------------------- Insights: what the ticket system did over a period
interface Charts { days: number; span: string[]; created: number[]; closed: number[]; backlog: number[]; by_state: [string, number][]; by_priority: [string, number][];
  by_group: [string, number][]; by_owner: [string, number][]; by_customer: [string, number][]; tasks_done: [string, number][]; tasks_open: [string, number][];
  kpi: { open: number; created: number; closed: number; median_resolution_h: number | null; median_first_response_h: number | null; unassigned: number; tasks_open: number; tasks_overdue: number; tasks_done: number } }
function Trend({ c }: { c: Charts }) {
  const W = 600, H = 180, n = c.span.length, max = Math.max(1, ...c.created, ...c.closed, ...c.backlog);
  const x = (i: number) => (i / Math.max(1, n - 1)) * (W - 40) + 30, y = (v: number) => H - 24 - (v / max) * (H - 40);
  const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const bw = Math.max(2, (W - 40) / n / 3);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 220 }}>
      {[0, .5, 1].map(f => <g key={f}><line x1={30} x2={W - 10} y1={y(max * f)} y2={y(max * f)} stroke="var(--st-line, rgba(255,255,255,.08))" /><text x={24} y={y(max * f) + 3} fontSize="9" fill="var(--st-muted, #9fb0cf)" textAnchor="end">{Math.round(max * f)}</text></g>)}
      {c.created.map((v, i) => <rect key={"c" + i} x={x(i) - bw} y={y(v)} width={bw} height={H - 24 - y(v)} rx="1.5" fill="#64d2ff" opacity=".75"><title>{c.span[i]}: {v} created</title></rect>)}
      {c.closed.map((v, i) => <rect key={"d" + i} x={x(i)} y={y(v)} width={bw} height={H - 24 - y(v)} rx="1.5" fill="#30d158" opacity=".75"><title>{c.span[i]}: {v} closed</title></rect>)}
      <path d={line(c.backlog)} fill="none" stroke="#ff9f0a" strokeWidth="2.2" />
      {c.span.map((d, i) => (i % Math.ceil(n / 8) === 0 ? <text key={d} x={x(i)} y={H - 6} fontSize="9" fill="var(--st-muted, #9fb0cf)" textAnchor="middle">{d.slice(5)}</text> : null))}
    </svg>
  );
}
function Bars({ title, rows }: { title: string; rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return (
    <section className="panel glass">
      <header><h2>{title}</h2><small>{rows.length}</small></header>
      {rows.length === 0 ? <div className="faint">Nothing in this period.</div> : rows.slice(0, 10).map(([l, v]) => (
        <div key={l} className="hbar"><span>{l || "—"}</span><i style={{ width: `${(100 * v) / max}%` }} /><b>{v}</b></div>
      ))}
    </section>
  );
}
function Insights() {
  const [days, setDays] = useState(30), [c, setC] = useState<Charts | null>(null), [err, setErr] = useState(""), [retryN, setRetryN] = useState(0);
  useEffect(() => {
    let alive = true;
    setC(null); setErr("");
    api.get<Charts>(T(`charts?days=${days}`)).then(d => { if (alive) setC(d); }).catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [days, retryN]);
  if (err) return <div className="glass empty err">{err} <button type="button" className="btn sm" onClick={() => setRetryN(n => n + 1)}>Retry</button></div>;
  const h = (v: number | null) => (v == null ? "—" : v < 1 ? `${Math.round(v * 60)} min` : v < 48 ? `${v.toFixed(1)} h` : `${Math.round(v / 24)} d`);
  return (
    <>
      <div className="seg" style={{ width: "max-content" }}>{[7, 30, 90, 180].map(d => <button key={d} className={days === d ? "on" : ""} onClick={() => setDays(d)}>{d} days</button>)}</div>
      {!c ? <Skeleton cards={6} /> : (
        <>
          <section className="tiles anim-stagger">
            <Tile label="Open now" value={c.kpi.open} tone={c.kpi.open ? "warn" : "ok"} /><Tile label={`Created · ${days} d`} value={c.kpi.created} tone="info" />
            <Tile label={`Closed · ${days} d`} value={c.kpi.closed} tone="ok" /><Tile label="Unassigned" value={c.kpi.unassigned} tone={c.kpi.unassigned ? "warn" : undefined} />
            <Tile label="Median first reply" value={h(c.kpi.median_first_response_h)} /><Tile label="Median time to solve" value={h(c.kpi.median_resolution_h)} />
            <Tile label="Tasks open" value={c.kpi.tasks_open} /><Tile label="Tasks overdue" value={c.kpi.tasks_overdue} tone={c.kpi.tasks_overdue ? "crit" : undefined} /><Tile label="Tasks done" value={c.kpi.tasks_done} tone="ok" />
          </section>
          <Safe label="Trend"><section className="panel glass"><header><h2>Created, closed and backlog</h2><small><span style={{ color: "#64d2ff" }}>■ created</span> · <span style={{ color: "#30d158" }}>■ closed</span> · <span style={{ color: "#ff9f0a" }}>— still open</span></small></header><Trend c={c} /></section></Safe>
          <div className="cols anim-stagger">
            <Safe label="By group"><Bars title="By team" rows={c.by_group} /></Safe>
            <Safe label="By owner"><Bars title="Handled by" rows={c.by_owner} /></Safe>
            <Safe label="By requester"><Bars title="Asked by" rows={c.by_customer} /></Safe>
            <Safe label="By state"><Bars title="By state" rows={c.by_state} /></Safe>
            <Safe label="By priority"><Bars title="By priority" rows={c.by_priority} /></Safe>
            <Safe label="Tasks done"><Bars title="Tasks done by" rows={c.tasks_done} /></Safe>
          </div>
        </>
      )}
    </>
  );
}
