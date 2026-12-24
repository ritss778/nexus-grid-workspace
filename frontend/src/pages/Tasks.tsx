// Tasks & boards — your projects and tasks (Vikunja, container 144) inside the dashboard (backend/app/tasks.py).
// The dashboard signs you in there as yourself, so you only see your own tasks and projects shared with you.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, onChange } from "../api";
import { localDateIso } from "../lib/safe";
import { Drawer as UiDrawer, PageHeader, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { useApp } from "../store";
import "./infra.css";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";

type Task = { id: number; title: string; done: boolean; due: string | null; priority: number; project_id: number; project: string; bucket_id: number; ref: string; desc: string; labels: { title: string; color: string }[]; people: { username: string; name: string }[]; comments: number };
type Proj = { id: number; title: string; parent: number; color: string; mine: boolean; owner: string; favorite: boolean };
type Over = { projects: Proj[]; tasks: Task[]; counts: { open: number; late: number; today: number; projects: number } };
type Bucket = { id: number; title: string; tasks: Task[] };
type PD = { id: number; title: string; description: string; view: number; tasks: Task[]; buckets: Bucket[]; shared: { username: string; name: string; right: number }[] };
type Person = { username: string; name: string; title: string };

const PRI = ["", "Low", "Medium", "High", "Urgent", "Critical"];
const isLate = (t: Task) => !t.done && !!t.due && new Date(t.due).getTime() < Date.now();
const dueTxt = (iso: string) => { const d = new Date(iso), n = new Date(), days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 864e5);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : d.toLocaleDateString([], { day: "numeric", month: "short" }); };
const toLocalInput = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso), p = (x: number) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const fromLocalInput = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };

function Row({ t, open, toggle, show }: { t: Task; open: (t: Task) => void; toggle: (t: Task) => void; show?: boolean }) {
  return <div className={`tk-row ${t.done ? "done" : ""}`} onClick={() => open(t)}>
    <button className="tk-check" aria-label={t.done ? "Mark not done" : "Mark done"} onClick={e => { e.stopPropagation(); toggle(t); }}>{t.done ? "✓" : ""}</button>
    <span className="tk-title">{t.title}{t.desc && <small>{t.desc.split("\n")[0].slice(0, 90)}</small>}</span>
    {t.priority >= 3 && <em className={`tk-pri p${t.priority}`}>{PRI[t.priority]}</em>}
    {t.labels.map(l => <em key={l.title} className="tk-lab" style={l.color ? { background: "#" + l.color.replace("#", "") + "33" } : undefined}>{l.title}</em>)}
    {show && t.project && <em className="tk-proj">{t.project}</em>}
    {t.due && <em className={`tk-due ${isLate(t) ? "late" : ""}`}>{dueTxt(t.due)}</em>}</div>;
}

function TaskDrawer({ t, close, save, del }: { t: Task; close: () => void; save: (id: number, b: Record<string, unknown>) => Promise<boolean>; del: (t: Task) => void }) {
  const { toast } = useApp();
  const [title, setTitle] = useState(t.title), [desc, setDesc] = useState(t.desc), [due, setDue] = useState(toLocalInput(t.due)), [pri, setPri] = useState(t.priority), [busy, setBusy] = useState(false), [ai, setAi] = useState(false);
  const go = async () => { if (busy || !title.trim()) return; setBusy(true); const parsedDue = due ? fromLocalInput(due) : undefined; const ok = await save(t.id, { title, desc, priority: pri, ...(parsedDue ? { due: parsedDue } : !due && t.due ? { clear_due: true } : {}) }); setBusy(false); if (ok) close(); };
  return (
    <UiDrawer
      title={`Task ${t.ref}`}
      onClose={close}
      footer={
        <>
          <button className="btn primary" disabled={busy || !title.trim()} onClick={go}>Save</button>
          <button className="btn" onClick={async () => { if (await save(t.id, { done: !t.done })) close(); }}>{t.done ? "Reopen" : "Mark done"}</button>
          <button className="btn danger" onClick={async () => { if (await uiConfirm({ title: "Delete task", text: "Delete this task?", danger: true, confirmLabel: "Delete" })) del(t); }}>Delete</button>
        </>
      }
    >
      <div className="tk-drawer-body" style={{ display: "grid", alignContent: "start", gap: 10 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Title<input className="input" value={title} onChange={e => setTitle(e.target.value)} maxLength={250} /></label>
        <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Notes<textarea className="input" rows={6} value={desc} onChange={e => setDesc(e.target.value)} maxLength={8000} /></label>
        <div className="tk-ai"><small>Tidy with AI:</small>{([["clear", "Make clearer"], ["steps", "Steps"], ["short", "Shorter"]] as const).map(([m, l]) => <button key={m} type="button" className="btn" disabled={ai || desc.trim().length < 3} onClick={async () => { setAi(true); try { const r = await api.post<{ text: string }>("/api/tasks/assist", { text: desc, mode: m }); if (r.text) setDesc(r.text); } catch (e) { toast((e as Error).message || "AI assistant is busy right now"); } finally { setAi(false); } }}>{ai ? "…" : l}</button>)}</div>
        <div className="tk-two"><label style={{ display: "grid", gap: 4, fontSize: 13 }}>Due<input className="input" type="datetime-local" value={due} onChange={e => setDue(e.target.value)} /></label>
          <label style={{ display: "grid", gap: 4, fontSize: 13 }}>Priority<select className="input" value={pri} onChange={e => setPri(+e.target.value)}>{PRI.map((p, i) => <option key={i} value={i}>{p || "None"}</option>)}</select></label></div>
        {t.people.length > 0 && <p className="faint">Assigned: {t.people.map(x => x.name).join(", ")}</p>}
      </div>
    </UiDrawer>
  );
}

function Share({ pid, shared, reload }: { pid: number; shared: PD["shared"]; reload: () => void }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<Person[]>([]), [msg, setMsg] = useState("");
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let alive = true;
    const h = setTimeout(() => api.get<Person[]>("/api/tasks/people?q=" + encodeURIComponent(q)).then(d => alive && setHits(d)).catch(() => alive && setHits([])), 250);
    return () => { alive = false; clearTimeout(h); };
  }, [q]);
  const add = async (u: Person, right: number) => { try { await api.post(`/api/tasks/project/${pid}/share`, { username: u.username, right }); setQ(""); setMsg(`Shared with ${u.name}.`); reload(); } catch (e) { setMsg((e as Error).message); } };
  return <section className="panel glass"><header><h2>Shared with</h2><small>{shared.length || "only you"}</small></header>
    <div className="im-svcs">{shared.map(u => <button key={u.username} title={u.right === 0 ? "can view" : u.right === 1 ? "can edit" : "admin"}>{u.name}</button>)}</div>
    <SearchBar value={q} onChange={setQ} placeholder="Add a person…" hint="" debounce={0} />
    {hits.map(u => <div key={u.username} className="bk-mine"><span><b>{u.name}</b><small>{u.title || u.username}</small></span><span className="tk-share"><button className="btn" onClick={() => add(u, 0)}>View</button><button className="btn primary" onClick={() => add(u, 1)}>Edit</button></span></div>)}
    {msg && <small className="faint">{msg}</small>}</section>;
}

export default function Tasks() {
  const [vm, setVm] = useViewMode("tasks", "list");
  const [sp, setSp] = useSearchParams();
  const pid = +(sp.get("p") || 0), mode = sp.get("v") === "board" ? "board" : "list", smart = sp.get("l") || "all";
  const [ov, setOv] = useState<Over | null>(null), [pd, setPd] = useState<PD | null>(null), [err, setErr] = useState(""), [sel, setSel] = useState<Task | null>(null), [title, setTitle] = useState(""), [showDone, setShowDone] = useState(false);
  const drag = useRef<Task | null>(null);
  const loadOv = useCallback(() => api.get<Over>("/api/tasks/overview").then(d => { setOv(d); setErr(""); }).catch(e => setErr((e as Error).message)), []);
  const loadP = useCallback(() => pid ? api.get<PD>("/api/tasks/project/" + pid).then(setPd).catch(e => setErr((e as Error).message)) : (setPd(null), Promise.resolve()), [pid]);
  useEffect(() => { loadOv(); }, [loadOv]);
  useEffect(() => onChange(["tasks"], () => { void loadOv(); }), [loadOv]);
  useEffect(() => {
    let alive = true;
    if (!pid) { setPd(null); return; }
    api.get<PD>("/api/tasks/project/" + pid).then(d => { if (alive) setPd(d); }).catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [pid]);
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const refresh = () => { loadOv(); loadP(); };
  const save = async (id: number, b: Record<string, unknown>): Promise<boolean> => { if (busy) return false; setBusy(true); try { await api.post("/api/tasks/task/" + id, b); refresh(); return true; } catch (e) { const msg = (e as Error).message || "Could not save task"; setErr(msg); toast(msg); return false; } finally { setBusy(false); } };
  const del = async (t: Task) => { if (busy) return; setBusy(true); try { await api.del("/api/tasks/task/" + t.id); setSel(null); refresh(); } catch (e) { const msg = (e as Error).message || "Could not delete task"; setErr(msg); toast(msg); } finally { setBusy(false); } };
  const toggle = async (t: Task) => {
    const nextDone = !t.done;
    const prevOv = ov;
    const prevPd = pd;
    setOv(cur => cur ? {
      ...cur,
      tasks: cur.tasks.map(x => (x.id === t.id ? { ...x, done: nextDone } : x)),
      counts: { ...cur.counts, open: Math.max(0, cur.counts.open + (nextDone ? -1 : 1)) },
    } : cur);
    setPd(cur => cur ? {
      ...cur,
      tasks: cur.tasks.map(x => (x.id === t.id ? { ...x, done: nextDone } : x)),
      buckets: cur.buckets.map(b => ({ ...b, tasks: b.tasks.map(x => (x.id === t.id ? { ...x, done: nextDone } : x)) })),
    } : cur);
    try {
      await api.post("/api/tasks/task/" + t.id, { done: nextDone });
      refresh();
    } catch (e) {
      setOv(prevOv);
      setPd(prevPd);
      toast((e as Error).message || "Could not update task");
    }
  };
  const add = async (e: React.FormEvent) => { e.preventDefault(); const pr = pid || ov?.projects[0]?.id; if (busy || !title.trim() || !pr) return; setBusy(true); try { await api.post("/api/tasks/task", { project_id: pr, title }); setTitle(""); refresh(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  const newProject = async () => { if (busy) return; const n = await uiPrompt({ title: "New project", label: "Name of the new project", placeholder: "Project name…", confirmLabel: "Create" }); if (!n?.trim()) return; setBusy(true); try { const r = await api.post<{ id: number }>("/api/tasks/project", { title: n.trim() }); await loadOv(); setSp({ p: String(r.id) }); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  if (!ov) return <div className="page">{err ? <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={loadOv}>Retry</button></div> : <Skeleton cards={3} />}</div>;
  const today = localDateIso();
  const ovTasks = ov.tasks || [], ovProjects = ov.projects || [], counts = ov.counts || { open: 0, late: 0, today: 0, projects: 0 };
  const smartList = ovTasks.filter(t => smart === "late" ? isLate(t) : smart === "today" ? t.due?.slice(0, 10) === today : true);
  const groups: [string, Task[]][] = smart === "all" ? [["Overdue", smartList.filter(isLate)], ["Today", smartList.filter(t => !isLate(t) && t.due?.slice(0, 10) === today)], ["Upcoming", smartList.filter(t => !isLate(t) && t.due && t.due.slice(0, 10) > today)], ["No date", smartList.filter(t => !t.due)]] : [["", smartList]];
  const roots = ovProjects.filter(p => !p.parent || !ovProjects.some(x => x.id === p.parent));
  const kids = (id: number) => ovProjects.filter(p => p.parent === id);
  const Pn = ({ p, depth }: { p: Proj; depth: number }) => <><button className={pid === p.id ? "on" : ""} style={{ paddingLeft: 12 + depth * 14 }} onClick={() => setSp({ p: String(p.id), v: mode })}>{p.title}{!p.mine && <small> · {p.owner}</small>}</button>{kids(p.id).map(k => <Pn key={k.id} p={k} depth={depth + 1} />)}</>;
  const openTasks = pd ? (pd.tasks || []).filter(t => !t.done) : [], doneTasks = pd ? (pd.tasks || []).filter(t => t.done) : [];
  return (
    <div className={`page im tk vm-${vm}`}>
      <PageHeader title="Tasks & boards" sub={pd ? pd.title : `${counts.open} open · ${counts.late} overdue · ${counts.today} due today`} icon="layout-grid" color={["#5ac8fa", "#007aff"]}
        actions={<><ViewModeToggle mode={vm} onChange={setVm} /><button className="btn" onClick={() => window.open("https://tasks.example.com/", "_blank", "noopener,noreferrer")}>Open in Vikunja</button></>} />
      {err && <section className="panel glass"><p className="bad">{err}</p></section>}
      <div className="tk-grid">
        <nav className="panel glass tk-side" aria-label="Lists and projects">
          <button className={!pid && smart === "all" ? "on" : ""} onClick={() => setSp({})}>My tasks <small>{counts.open}</small></button>
          <button className={!pid && smart === "today" ? "on" : ""} onClick={() => setSp({ l: "today" })}>Due today <small>{counts.today}</small></button>
          <button className={!pid && smart === "late" ? "on" : ""} onClick={() => setSp({ l: "late" })}>Overdue <small className={counts.late ? "bad" : ""}>{counts.late}</small></button>
          <h3>Projects</h3>{roots.map(p => <Pn key={p.id} p={p} depth={0} />)}
          <button className="tk-new" onClick={newProject}>＋ New project</button>
        </nav>
        <div className="tk-main">
          <form className="tk-add panel glass" onSubmit={add}><input value={title} onChange={e => setTitle(e.target.value)} placeholder={pid ? `Add a task to ${pd?.title || "this project"}…` : "Add a task to your Inbox…"} aria-label="New task" maxLength={250} /><button className="btn primary" disabled={busy || !title.trim()}>{busy ? "Adding…" : "Add"}</button></form>
          {!pid && groups.map(([g, ts]) => ts.length > 0 ? <section key={g || "x"} className="panel glass"><header><h2>{g || (smart === "late" ? "Overdue" : "Due today")}</h2><small>{ts.length}</small></header>
            <div className="tk-list">{ts.map(t => <Row key={t.id} t={t} open={setSel} toggle={toggle} show />)}</div></section> : null)}
          {!pid && !smartList.length && <section className="panel glass"><p className="faint">Nothing here. Add a task above — or enjoy the quiet.</p></section>}
          {!!pid && pd && <>
            <div className="tk-bar"><div className="seg"><button className={mode === "list" ? "on" : ""} onClick={() => setSp({ p: String(pid), v: "list" })}>List</button><button className={mode === "board" ? "on" : ""} onClick={() => setSp({ p: String(pid), v: "board" })}>Board</button></div>
              <label className="tk-live"><input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> Show completed</label></div>
            {mode === "list" ? <section className="panel glass"><div className="tk-list">{openTasks.map(t => <Row key={t.id} t={t} open={setSel} toggle={toggle} />)}{showDone && doneTasks.map(t => <Row key={t.id} t={t} open={setSel} toggle={toggle} />)}
              {!openTasks.length && <p className="faint">No open tasks in this project.</p>}</div></section>
              : <div className="tk-board">{pd.buckets.map(b => <div key={b.id} className="tk-col panel glass" onDragOver={e => e.preventDefault()} onDrop={() => { const t = drag.current; drag.current = null; if (t && t.bucket_id !== b.id) save(t.id, { bucket_id: b.id, view: pd.view }); }}>
                <header><h2>{b.title}</h2><small>{b.tasks.length}</small></header>
                {b.tasks.filter(t => showDone || !t.done).map(t => <div key={t.id} draggable onDragStart={() => { drag.current = t; }} className={`tk-card ${t.done ? "done" : ""}`} onClick={() => setSel(t)}>
                  <b>{t.title}</b><span>{t.priority >= 3 && <em className={`tk-pri p${t.priority}`}>{PRI[t.priority]}</em>}{t.due && <em className={`tk-due ${isLate(t) ? "late" : ""}`}>{dueTxt(t.due)}</em>}</span></div>)}</div>)}</div>}
            <Share pid={pid} shared={pd.shared} reload={loadP} /></>}
        </div>
      </div>
      {sel && <TaskDrawer key={sel.id} t={sel} close={() => setSel(null)} save={save} del={del} />}
    </div>
  );
}
