// KILO's panel: Chat (private local AI, streaming), Tasks and Tickets (the SAME backend APIs as the full pages; every change is
// announced by api.ts so both stay in sync), and Hub (achievements, badges, points, company news and events).
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, BASE, csrfToken, onChange } from "../../api";
import { useApp, usePoll } from "../../store";
import { CHIPS } from "./lines";
import type { KiloTab } from "./bus";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Msg = { role: "user" | "assistant"; content: string; nav?: { to: string; label: string }[]; fact?: Item };
const T = (p: string) => `/svc/tickets/api/${p}`;
const today = () => new Date().toISOString().slice(0, 10);

function Rich({ text }: { text: string }) {
  const clean = text.replace(/\[\[(\/[^\]\s]*)\]\]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return <>{clean.split("\n").map((ln, i) => <p key={i} className="kl-p">{ln.split(/(\*\*[^*]+\*\*)/g).map((s, j) => s.startsWith("**") && s.endsWith("**") ? <b key={j}>{s.slice(2, -2)}</b> : s)}</p>)}</>;
}

export function KiloPanel({ tab, setTab, quiet, setQuiet, onClose, onMood, pendingQ, clearQ }: {
  tab: KiloTab; setTab: (t: KiloTab) => void; quiet: boolean; setQuiet: (q: boolean) => void; onClose: () => void;
  onMood: (m: "think" | "attentive" | "dance" | "juggle" | "celebrate") => void; pendingQ: string | null; clearQ: () => void;
}) {
  return (
    <div className="kl-panel" role="dialog" aria-label="KILO assistant">
      <header className="kl-head">
        <div><b>KILO</b><small>your dashboard buddy</small></div>
        <label className="kl-quiet" title="Quiet mode pauses pop-up bubbles and idle skits"><input type="checkbox" checked={quiet} onChange={e => setQuiet(e.target.checked)} />Quiet</label>
        <button className="ib" onClick={onClose} aria-label="Close KILO">✕</button>
      </header>
      <nav className="kl-tabs" role="tablist">{([["chat", "💬 Chat"], ["tasks", "✅ Tasks"], ["tickets", "🎫 Tickets"], ["hub", "🏆 Hub"]] as [KiloTab, string][]).map(([k, l]) =>
        <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</nav>
      <div className="kl-body">
        {tab === "chat" && <Chat onMood={onMood} setTab={setTab} onClose={onClose} pendingQ={pendingQ} clearQ={clearQ} />}
        {tab === "tasks" && <Tasks onClose={onClose} />}
        {tab === "tickets" && <Tickets onClose={onClose} />}
        {tab === "hub" && <Hub onClose={onClose} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ chat
function Chat({ onMood, setTab, onClose, pendingQ, clearQ }: { onMood: (m: "think" | "attentive" | "dance" | "juggle") => void; setTab: (t: KiloTab) => void; onClose: () => void; pendingQ: string | null; clearQ: () => void }) {
  const nav = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem("kilo-chat") || "[]"); } catch { return []; } });
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [docs, setDocs] = useState(false);
  const { data: st } = usePoll<Item>("/api/knowledge/status", 600000);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { sessionStorage.setItem("kilo-chat", JSON.stringify(msgs.slice(-30))); box.current?.scrollTo({ top: 1e9, behavior: "smooth" }); }, [msgs]);

  const bored = useCallback(async () => {
    onMood(Math.random() < 0.5 ? "dance" : "juggle");
    setMsgs(m => [...m, { role: "user", content: "I'm bored! 🥱" }]);
    try { const f = await api.get<Item>("/api/kilo/fact"); setMsgs(m => [...m, { role: "assistant", content: "", fact: f }]); }
    catch (e) { setMsgs(m => [...m, { role: "assistant", content: (e as Error).message }]); }
  }, [onMood]);

  const send = useCallback(async (q: string) => {
    q = q.trim(); if (!q || busy) return;
    setText(""); setBusy(true); onMood("think");
    const history = msgs.filter(m => !m.fact).slice(-6).map(m => ({ role: m.role, content: m.content }));
    setMsgs(m => [...m, { role: "user", content: q }, { role: "assistant", content: "" }]);
    const put = (fn: (a: Msg) => Msg) => setMsgs(m => { const c = [...m]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    try {
      if (docs) {
        const r = await api.post<Item>("/api/knowledge/ask-docs", { question: q, history });
        put(a => ({ ...a, content: (r.answer || "") + ((r.sources || []).length ? "\n\nSources: " + (r.sources as Item[]).map(s => s.title).join(", ") : "") }));
      } else {
        // never spin forever: give up if no reply has started within 100 s or the whole answer takes over 3 minutes
        const ctl = new AbortController(); let started = false;
        const t1 = setTimeout(() => { if (!started) ctl.abort(); }, 100000), t2 = setTimeout(() => ctl.abort(), 180000);
        const res = await fetch(BASE + "/api/kilo/chat", { method: "POST", credentials: "same-origin", signal: ctl.signal, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() }, body: JSON.stringify({ message: q, history, route: location.pathname }) })
          .catch(e => { throw new Error((e as Error).name === "AbortError" ? "I'm thinking too slowly right now. Please try again in a minute." : (e as Error).message); });
        if (!res.ok || !res.body) { let d = res.statusText; try { d = (await res.json()).detail; } catch { /* not json */ } throw new Error(d); }
        const rd = res.body.getReader(), dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n"); buf = parts.pop() || "";
          for (const p of parts) {
            if (!p.startsWith("data: ")) continue;
            const j = JSON.parse(p.slice(6));
            if (j.t) { started = true; put(a => ({ ...a, content: a.content + j.t })); }
            if (j.done) put(a => ({ ...a, nav: j.nav || [] }));
          }
        }
        clearTimeout(t1); clearTimeout(t2);
      }
    } catch (e) { put(a => ({ ...a, content: a.content || `😵 ${(e as Error).message}` })); }
    finally { setBusy(false); onMood("attentive"); }
  }, [busy, docs, msgs, onMood]);

  useEffect(() => { if (pendingQ) { clearQ(); void send(pendingQ); } }, [pendingQ, clearQ, send]);

  const chip = (label: string, prompt: string) => {
    if (label.includes("bored")) return void bored();
    if (label.includes("achievements")) return setTab("hub");
    void send(prompt);
  };
  const go = (to: string) => { nav(to); if (window.innerWidth < 700) onClose(); };
  return <>
    <div className="kl-msgs" ref={box} aria-live="polite">
      {!msgs.length && <div className="kl-hello"><b>Hi! I'm KILO 🤖</b><p>Ask me where things are, how to do something, what's new, or how to plan your day. I only see your own work and public company news.</p></div>}
      {msgs.map((m, i) => <div key={i} className={`kl-msg ${m.role}`}>
        {m.fact ? <div><small className="kl-kind">{m.fact.kind}{m.fact.source === "offline" ? " · from my memory banks" : ""}</small><p className="kl-p">{m.fact.text}</p>
          {m.fact.answer && <details><summary>Show answer</summary><b>{m.fact.answer}</b></details>}
          <button className="btn sm" onClick={bored}>Another one! 🎲</button></div>
          : m.content ? <Rich text={m.content} /> : <span className="kl-dots" aria-label="KILO is thinking"><i /><i /><i /></span>}
        {!!m.nav?.length && <div className="kl-navs">{m.nav.map(n => <button key={n.to} className="btn sm primary" onClick={() => go(n.to)}>Take me there: {n.label} →</button>)}</div>}
      </div>)}
    </div>
    <div className="kl-chips">{CHIPS.map(([l, p]) => <button key={l} className="chip" disabled={busy} onClick={() => chip(l, p)}>{l}</button>)}</div>
    {st?.paperless && <label className="kl-docs"><input type="checkbox" checked={docs} onChange={e => setDocs(e.target.checked)} />Search company documents (Paperless)</label>}
    <form className="kl-send" onSubmit={e => { e.preventDefault(); void send(text); }}>
      <input className="input" value={text} maxLength={1000} onChange={e => setText(e.target.value)} placeholder={docs ? "Ask about company documents…" : "Ask KILO anything…"} aria-label="Message to KILO" />
      <button className="btn primary" disabled={busy || !text.trim()}>{busy ? "…" : "Send"}</button>
    </form>
    {msgs.length > 0 && <button className="kl-clear" onClick={() => setMsgs([])}>Clear chat</button>}
  </>;
}

// ------------------------------------------------------------------ tasks (same API as the Boards page)
function Tasks({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [err, setErr] = useState("");
  const [filter, setFilter] = useState("all"), [q, setQ] = useState(""), [edit, setEdit] = useState<Item | null>(null);
  const [nt, setNt] = useState({ title: "", due: "", priority: 0, project_id: 0 });
  const load = useCallback(() => api.get<Item>("/api/tasks/overview").then(x => { setD(x); setErr(""); }).catch(e => setErr((e as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onChange(["tasks"], () => { void load(); }), [load]);
  if (err) return <div className="kl-empty">{err} <button className="btn sm" onClick={load}>Retry</button></div>;
  if (!d) return <div className="kl-empty">Loading your tasks…</div>;
  const projects = (d.projects || []) as Item[];
  const rows = ((d.tasks || []) as Item[]).filter(t => (filter === "all" || (filter === "today" && t.due?.slice(0, 10) === today()) || (filter === "late" && t.due && t.due.slice(0, 10) < today()) || (filter === "high" && t.priority >= 3))
    && (!q || t.title.toLowerCase().includes(q.toLowerCase())));
  const add = async () => { if (!nt.title.trim()) return; try { await api.post("/api/tasks/task", { ...nt, project_id: nt.project_id || projects[0]?.id, due: nt.due ? nt.due + "T17:00:00Z" : null }); setNt({ ...nt, title: "", due: "" }); toast("Task added"); } catch (e) { toast((e as Error).message); } };
  const done = async (t: Item) => { try { await api.post(`/api/tasks/task/${t.id}`, { done: true }); toast("Done! 🎉"); } catch (e) { toast((e as Error).message); } };
  const save = async () => { if (!edit) return; try {
    await api.post(`/api/tasks/task/${edit.id}`, { title: edit.title, priority: +edit.priority, ...(edit.dueEdit ? { due: edit.dueEdit + "T17:00:00Z" } : edit.clear ? { clear_due: true } : {}) });
    if (edit.assign?.trim()) await api.post(`/api/tasks/task/${edit.id}/assign`, { username: edit.assign.trim() });
    setEdit(null); toast("Saved"); } catch (e) { toast((e as Error).message); } };
  return <div className="kl-list">
    <div className="kl-row"><input className="input" placeholder="Search tasks…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="seg">{[["all", "All"], ["today", "Today"], ["late", "Late"], ["high", "High"]].map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>)}</div></div>
    <form className="kl-row" onSubmit={e => { e.preventDefault(); void add(); }}>
      <input className="input" placeholder="New task…" maxLength={250} value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} />
      <input className="input" type="date" style={{ maxWidth: 140 }} value={nt.due} onChange={e => setNt({ ...nt, due: e.target.value })} aria-label="Due date" />
      {projects.length > 1 && <select className="input" style={{ maxWidth: 120 }} value={nt.project_id} onChange={e => setNt({ ...nt, project_id: +e.target.value })} aria-label="Project">{projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select>}
      <button className="btn primary" disabled={!nt.title.trim()}>Add</button></form>
    {!rows.length && <div className="kl-empty">{filter === "all" && !q ? "No open tasks. Enjoy the calm! 🌴" : "Nothing matches."}</div>}
    {rows.map(t => <div key={t.id} className="kl-item">
      <button className="kl-check" onClick={() => done(t)} aria-label={`Mark "${t.title}" done`}>✓</button>
      <div className="kl-main" onClick={() => setEdit({ ...t, dueEdit: t.due?.slice(0, 10) || "", assign: "" })} role="button" tabIndex={0}>
        <b>{t.title}</b><small>{t.project}{t.due ? ` · due ${t.due.slice(0, 10)}` : ""}{t.priority >= 3 ? " · ⚡ high" : ""}{t.people?.length ? ` · ${(t.people as Item[]).map(x => x.name).join(", ")}` : ""}</small></div>
      {t.due && t.due.slice(0, 10) < today() && <span className="badge2 crit">late</span>}
    </div>)}
    {edit && <div className="kl-edit">
      <input className="input" value={edit.title} maxLength={250} onChange={e => setEdit({ ...edit, title: e.target.value })} aria-label="Title" />
      <div className="kl-row"><input className="input" type="date" value={edit.dueEdit} onChange={e => setEdit({ ...edit, dueEdit: e.target.value, clear: !e.target.value })} aria-label="Due date" />
        <select className="input" value={edit.priority} onChange={e => setEdit({ ...edit, priority: +e.target.value })} aria-label="Priority">{["None", "Low", "Medium", "High", "Urgent", "DO NOW"].map((l, i) => <option key={i} value={i}>{l}</option>)}</select></div>
      <input className="input" placeholder="Assign to (username)…" value={edit.assign} onChange={e => setEdit({ ...edit, assign: e.target.value })} />
      <div className="kl-row"><button className="btn primary" onClick={save}>Save</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div></div>}
    <button className="btn sm kl-full" onClick={() => { nav("/tasks"); onClose(); }}>Open the full Boards page →</button>
  </div>;
}

// ------------------------------------------------------------------ tickets (same API as the Tickets page)
function Tickets({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const { toast } = useApp();
  const [me, setMe] = useState<Item | null>(null), [list, setList] = useState<Item[] | null>(null), [err, setErr] = useState("");
  const [scope, setScope] = useState("mine"), [state, setState] = useState("active"), [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null), [nt, setNt] = useState<{ title: string; body: string } | null>(null);
  useEffect(() => { api.get<Item>(T("me")).then(setMe).catch(e => setErr((e as Error).message)); }, []);
  const load = useCallback(() => api.get<Item>(T(`list?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ""}`)).then(x => { setList(x.tickets || []); setErr(""); }).catch(e => setErr((e as Error).message)), [scope, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => onChange(["tickets"], () => { void load(); }), [load]);
  if (err) return <div className="kl-empty">{err}</div>;
  if (!me || !list) return <div className="kl-empty">Loading tickets…</div>;
  if (open) return <TicketView id={open} me={me} back={() => setOpen(null)} />;
  const create = async () => { if (!nt || nt.title.trim().length < 3) return; try { const r = await api.post<Item>(T("new"), { template: "chat", fields: {}, title: nt.title, body: nt.body || nt.title }); setNt(null); toast("Ticket created 🎫"); setOpen(r.id); } catch (e) { toast((e as Error).message); } };
  const shown = list.filter(t => state === "all" || (state === "active" ? !["closed", "merged", "removed"].includes(t.state) : t.state === "closed"));
  return <div className="kl-list">
    <div className="kl-row"><input className="input" placeholder="Search tickets…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="seg">{[["active", "Active"], ["closed", "Closed"], ["all", "All"]].map(([k, l]) => <button key={k} className={state === k ? "on" : ""} onClick={() => setState(k)}>{l}</button>)}</div></div>
    {me.agent && <div className="seg">{[["mine", "Mine"], ["open", "Open"], ["unassigned", "Unassigned"], ["all", "All"]].map(([k, l]) => <button key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>)}</div>}
    {!me.readonly && (nt ? <div className="kl-edit">
      <input className="input" placeholder="What's the problem? (one line)" maxLength={200} value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} />
      <textarea className="input" rows={3} placeholder="Details (optional)" value={nt.body} onChange={e => setNt({ ...nt, body: e.target.value })} />
      <div className="kl-row"><button className="btn primary" disabled={nt.title.trim().length < 3} onClick={create}>Create ticket</button><button className="btn" onClick={() => setNt(null)}>Cancel</button></div></div>
      : <button className="btn sm" onClick={() => setNt({ title: "", body: "" })}>＋ New ticket</button>)}
    {!shown.length && <div className="kl-empty">No tickets here. 🎉</div>}
    {shown.map(t => <div key={t.id} className="kl-item" onClick={() => setOpen(t.id)} role="button" tabIndex={0}>
      <div className="kl-main"><b>{t.title}</b><small>#{t.number} · {t.group}{t.owner ? ` · ${t.owner}` : ""}</small></div><span className="badge2">{t.state}</span></div>)}
    <button className="btn sm kl-full" onClick={() => { nav("/tickets"); onClose(); }}>Open the full Tickets page →</button>
  </div>;
}

function TicketView({ id, me, back }: { id: number; me: Item; back: () => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<Item>(T(`t/${id}`)).then(setD).catch(e => toast((e as Error).message)), [id, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onChange(["tickets"], () => { void load(); }), [load]);
  if (!d) return <div className="kl-empty">Loading…</div>;
  const t = d.ticket, closed = ["closed", "merged"].includes(t.state);
  const act = async (a: string, body: object = {}) => { try { await api.post(T(`t/${id}/${a}`), body); toast("Done"); } catch (e) { toast((e as Error).message); } };
  const reply = async () => { if (!text.trim()) return; setBusy(true); try { await api.post(T(`t/${id}/reply`), { body: text, internal: false }); setText(""); toast("Reply sent"); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return <div className="kl-list">
    <div className="kl-row"><button className="btn sm" onClick={back}>← Back</button><span className="badge2">{t.state}</span></div>
    <b>{t.title}</b><small className="faint">#{t.number} · {t.group}{t.owner ? ` · with ${t.owner}` : ""}</small>
    <div className="kl-row">
      {me.agent && !closed && <select className="input" value={t.state} onChange={e => api.post(T(`t/${id}/update`), { state: e.target.value }).then(() => toast(`Status: ${e.target.value}`)).catch(x => toast(x.message))} aria-label="Status">
        {(me.states as string[]).filter(s => !["merged", "removed"].includes(s) && (s !== "new" || t.state === "new")).map(s => <option key={s}>{s}</option>)}</select>}
      {!closed ? <button className="btn sm" onClick={() => act("done")}>✓ Mark solved</button> : <button className="btn sm" onClick={() => act("reopen")}>Reopen</button>}
    </div>
    <div className="kl-thread">{(d.messages as Item[]).filter(m => !m.internal || me.agent).map(m => <div key={m.id} className="kl-msg assistant"><small className="kl-kind">{m.from}</small><p className="kl-p">{m.text}</p></div>)}</div>
    {!closed && !me.readonly && <form className="kl-send" onSubmit={e => { e.preventDefault(); void reply(); }}><input className="input" placeholder="Write a reply…" value={text} onChange={e => setText(e.target.value)} /><button className="btn primary" disabled={busy || !text.trim()}>Send</button></form>}
  </div>;
}

// ------------------------------------------------------------------ hub
function Hub({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const { data: d, refresh } = usePoll<Item>("/api/kilo/hub", 120000);
  useEffect(() => onChange(["tasks", "tickets", "grow"], refresh), [refresh]);
  useEffect(() => { if (d) localStorage.setItem("kilo-seen-ach", JSON.stringify([...(d.achievements || []), ...(d.badges || [])].filter((a: Item) => a.earned).map((a: Item) => a.key))); window.dispatchEvent(new Event("kilo-ach-seen")); }, [d]);
  if (!d) return <div className="kl-empty">Loading…</div>;
  const go = (to: string) => { nav(to); onClose(); };
  const all = [...(d.achievements || []), ...(d.badges || [])] as Item[];
  return <div className="kl-list">
    <div className="kl-points"><b>{d.points}</b> points <button className="btn sm" onClick={() => go("/rewards")}>Rewards</button><button className="btn sm" onClick={() => go("/progress")}>My progress</button></div>
    <h4>Achievements</h4>
    <div className="kl-ach">{all.map(a => <div key={a.key} className={a.earned ? "on" : ""} title={a.desc}><span aria-hidden>{a.icon}</span><b>{a.title}</b>
      {!a.earned && <i style={{ ["--p" as string]: `${Math.round(100 * a.have / a.need)}%` }} />}<small>{a.earned ? "earned" : `${a.have}/${a.need}`}</small></div>)}</div>
    {d.featured && <><h4>🌟 Shout-out of the week</h4><div className="kl-item"><div className="kl-main"><b>{d.featured.from} → {d.featured.to}</b><small>{d.featured.message}</small></div></div></>}
    <h4>What's going on</h4>
    {!(d.news || []).length && <div className="kl-empty">No company news right now.</div>}
    {(d.news as Item[] || []).map(n => <div key={n.id} className="kl-item" role="button" tabIndex={0} onClick={() => go("/announcements")}><div className="kl-main"><b>{n.title}</b><small>{new Date(n.at).toLocaleDateString()}</small></div>{n.level !== "info" && <span className="badge2 warn">{n.level}</span>}</div>)}
    {!!(d.events || []).length && <><h4>Coming up</h4>{(d.events as Item[]).map(e => <div key={e.id} className="kl-item"><div className="kl-main"><b>{e.title}</b><small>{e.in_days === 0 ? "today" : e.in_days === 1 ? "tomorrow" : `in ${e.in_days} days`}{e.site ? ` · ${e.site}` : ""}</small></div></div>)}</>}
  </div>;
}
