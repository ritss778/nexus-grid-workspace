// Notes & focus — private sticky notes with checklists (stored on the server, so they follow the person to every device) and a focus timer.
// Backend: notes.py /api/notes. Checklist lines are written as "[ ] task" / "[x] task"; click a box on the card to tick it.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { playSound } from "../core/sound";
import { Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { LiquidHeart, SearchExpand } from "../motion";
import { useApp, usePoll } from "../store";

interface Note { id: number; title: string; body: string; color: string; pinned: boolean; done: boolean; updated: string }
const COLORS: [string, string][] = [["", "Default"], ["red", "#ff453a"], ["orange", "#ff9f0a"], ["yellow", "#ffd60a"], ["green", "#30d158"], ["teal", "#5ef0e0"], ["blue", "#0a84ff"], ["purple", "#bf5af2"], ["pink", "#ff6a88"]];
const tint = (c: string) => COLORS.find(x => x[0] === c && c)?.[1];
const CHECK = /^\s*\[( |x|X)\]\s?(.*)$/;

export default function Notes() {
  const { toast } = useApp();
  const { data, error: err, refresh, mutate } = usePoll<{ notes: Note[] }>("/api/notes", 60000);
  const [q, setQ] = useState(""), [edit, setEdit] = useState<Partial<Note> | null>(null), [busy, setBusy] = useState(false);
  const notes = data?.notes;
  const shown = useMemo(() => (notes || []).filter(n => !q || (n.title + " " + n.body).toLowerCase().includes(q.toLowerCase())), [notes, q]);
  if (err && !notes) return <div className="page"><PageHeader title="Notes" icon="file-text" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!notes) return <div className="page"><Skeleton cards={3} /></div>;
  const save = async (n: Partial<Note>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try { const b = { title: n.title || "", body: n.body || "", color: n.color || "", pinned: !!n.pinned, done: !!n.done }; if (n.id) await api.put(`/api/notes/${n.id}`, b); else if (b.title.trim() || b.body.trim()) await api.post("/api/notes", b); refresh(); return true; }
    catch (e) { toast((e as Error).message); return false; } finally { setBusy(false); }
  };
  const optimisticUpdate = async (n: Note, patch: Partial<Note>) => {
    const prev = data;
    const merged = { ...n, ...patch };
    mutate(cur => cur ? { ...cur, notes: cur.notes.map(x => (x.id === n.id ? merged : x)) } : cur);
    try {
      await api.put(`/api/notes/${n.id}`, { title: merged.title || "", body: merged.body || "", color: merged.color || "", pinned: !!merged.pinned, done: !!merged.done });
      refresh();
    } catch (e) {
      mutate(prev);
      toast((e as Error).message || "Could not update note");
    }
  };
  const del = async (n: Note) => { if (busy) return; if (!(await uiConfirm({ title: "Delete note", text: "Delete this note?", danger: true, confirmLabel: "Delete" }))) return; setBusy(true); try { await api.del(`/api/notes/${n.id}`); toast("Note deleted"); setEdit(null); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const tick = (n: Note, line: number) => { const L = n.body.split("\n"), m = CHECK.exec(L[line]); if (!m) return; L[line] = `[${m[1] === " " ? "x" : " "}] ${m[2]}`; void optimisticUpdate(n, { body: L.join("\n") }); };
  const card = (n: Note) => (
    <article key={n.id} className="nt-card glass" style={{ ["--nt" as string]: tint(n.color) || "transparent" }} onClick={() => setEdit(n)} tabIndex={0} onKeyDown={e => { if (e.key === "Enter") setEdit(n); }}>
      <header><b>{n.title || (n.body.split("\n")[0] || "Note").slice(0, 60)}</b>
        <LiquidHeart
          variant="pin"
          size={15}
          className="ib"
          active={n.pinned}
          label={n.pinned ? "Unpin note" : "Pin note to top"}
          title={n.pinned ? "Unpin" : "Pin to the top"}
          stopPropagation
          onToggle={() => void optimisticUpdate(n, { pinned: !n.pinned })}
        /></header>
      <div className="nt-body">{n.body.split("\n").slice(0, 14).map((l, i) => { const m = CHECK.exec(l); return m
        ? <label key={i} className={"nt-chk" + (m[1] !== " " ? " on" : "")} onClick={e => e.stopPropagation()}><input type="checkbox" checked={m[1] !== " "} onChange={() => tick(n, i)} /><span>{m[2]}</span></label>
        : <p key={i}>{l || " "}</p>; })}</div>
      <footer><small>{new Date(n.updated).toLocaleDateString([], { day: "numeric", month: "short" })}</small></footer>
    </article>);
  return (
    <div className="page">
      <PageHeader title="Notes & focus" sub="Quick notes and checklists that follow you to every device — only you can see them." icon="pencil" color={["#ffd60a", "#ff9f0a"]}
        actions={<>
          <SearchExpand value={q} onChange={setQ} placeholder="Search your notes…" ariaLabel="Search notes" hint="" />
          <button className="btn primary" onClick={() => setEdit({ title: "", body: "", color: "" })}><Icon name="plus" size={14} />New note</button>
        </>} />
      <div className="nt-layout">
        <div>
          {!shown.length ? <section className="panel glass"><div className="faint">{q ? "No notes match." : "No notes yet — press New note. Tip: start a line with [ ] to make a checklist."}</div></section>
            : <>{shown.some(n => n.pinned) && <h3 className="nt-h">Pinned</h3>}<div className="nt-grid">{shown.filter(n => n.pinned).map(card)}</div>
              {shown.some(n => n.pinned) && shown.some(n => !n.pinned) && <h3 className="nt-h">Others</h3>}<div className="nt-grid">{shown.filter(n => !n.pinned).map(card)}</div></>}
        </div>
        <Focus />
      </div>
      {edit && <Editor note={edit} onClose={() => setEdit(null)} onSave={async n => { if (await save(n)) setEdit(null); }} onDelete={edit.id ? () => del(edit as Note) : undefined} />}
    </div>
  );
}

function Editor({ note, onClose, onSave, onDelete }: { note: Partial<Note>; onClose: () => void; onSave: (n: Partial<Note>) => void; onDelete?: () => void }) {
  const [n, setN] = useState(note), ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ta.current?.focus(); }, []);
  const addCheck = () => setN(s => ({ ...s, body: (s.body ? s.body.replace(/\n?$/, "\n") : "") + "[ ] " }));
  return (
    // closing keeps what was written (saves); closing a new note that is still empty just cancels — nothing to keep
    <Modal title={n.id ? "Edit note" : "New note"} onClose={() => (!n.id && !(n.title || "").trim() && !(n.body || "").trim() ? onClose() : onSave(n))} width={520}
      footer={<>{onDelete && <button className="btn" onClick={onDelete}>Delete</button>}<span style={{ flex: 1 }} /><button className="btn primary" onClick={() => onSave(n)}>Done</button></>}>
      <div className="bk-form">
        <label className="field"><span>Title</span><input value={n.title || ""} onChange={e => setN({ ...n, title: e.target.value })} placeholder="Optional" /></label>
        <label className="field"><span>Note <button type="button" className="btn sm" style={{ marginLeft: 8 }} onClick={addCheck}>+ checklist item</button></span>
          <textarea ref={ta} rows={9} value={n.body || ""} onChange={e => setN({ ...n, body: e.target.value })} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { const v = (n.body || ""), pos = e.currentTarget.selectionStart, line = v.slice(v.lastIndexOf("\n", pos - 1) + 1, pos); if (CHECK.test(line)) { e.preventDefault(); setN({ ...n, body: v.slice(0, pos) + "\n[ ] " + v.slice(pos) }); } } }} /></label>
        <div className="nt-colors" role="radiogroup" aria-label="Colour">{COLORS.map(([k, c]) => <button key={k || "d"} type="button" role="radio" aria-checked={(n.color || "") === k} aria-label={k || "default"} className={(n.color || "") === k ? "on" : ""} style={{ background: k ? c : "var(--ga-fill, #444)" }} onClick={() => setN({ ...n, color: k })} />)}</div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- focus timer (runs in the browser; survives reloads)
const MODES: Record<string, number> = { Focus: 25, "Short break": 5, "Long break": 15 };
function Focus() {
  const [mode, setMode] = useState<string>(() => { try { return localStorage.getItem("ga-focus-mode") || "Focus"; } catch { return "Focus"; } });
  const [end, setEnd] = useState<number>(() => { try { return +(localStorage.getItem("ga-focus-end") || 0); } catch { return 0; } });
  const [left0, setLeft0] = useState(MODES[mode] * 60), [, force] = useState(0), [done, setDone] = useState(() => { try { return +(localStorage.getItem("ga-focus-done") || 0); } catch { return 0; } });
  const total = MODES[mode] * 60, left = end ? Math.max(0, Math.round((end - Date.now()) / 1000)) : left0;
  useEffect(() => {
    if (!end) return;
    const tick = () => { if (!document.hidden) force(x => x + 1); };
    const t = setInterval(tick, 1000);
    const vis = () => { if (!document.hidden) force(x => x + 1); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [end]);
  useEffect(() => {
    if (end && left <= 0) {
      setEnd(0); setLeft0(total); try { localStorage.removeItem("ga-focus-end"); } catch { /* private */ }
      if (mode === "Focus") { setDone(d => { try { localStorage.setItem("ga-focus-done", String(d + 1)); } catch { /* private */ } return d + 1; }); }
      playSound("success");
      try { navigator.vibrate?.([120, 80, 120]); if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(mode === "Focus" ? "Focus session finished — take a break" : "Break is over"); } catch { /* not allowed */ }
    }
  }, [left, end, mode, total]);
  const start = () => { const e = Date.now() + left * 1000; setEnd(e); try { localStorage.setItem("ga-focus-end", String(e)); localStorage.setItem("ga-focus-mode", mode); if (typeof Notification !== "undefined") Notification.requestPermission?.(); } catch { /* private */ } };
  const pause = () => { setLeft0(left); setEnd(0); try { localStorage.removeItem("ga-focus-end"); } catch { /* private */ } };
  const pick = (m: string) => { setMode(m); setEnd(0); setLeft0(MODES[m] * 60); try { localStorage.setItem("ga-focus-mode", m); localStorage.removeItem("ga-focus-end"); } catch { /* private */ } };
  const pct = total ? 1 - left / total : 0, R = 70, C = 2 * Math.PI * R;
  return (
    <aside className="panel glass nt-focus" aria-label="Focus timer">
      <header><h2>Focus timer</h2><small>{done} session{done === 1 ? "" : "s"} done</small></header>
      <div className="nt-modes" role="tablist">{Object.keys(MODES).map(m => <button key={m} role="tab" aria-selected={m === mode} className={m === mode ? "on" : ""} onClick={() => pick(m)}>{m}</button>)}</div>
      <div className="nt-ring"><svg viewBox="0 0 160 160" aria-hidden><circle cx="80" cy="80" r={R} className="bg" /><circle cx="80" cy="80" r={R} className="fg" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 80 80)" /></svg>
        <div role="timer" aria-live="off"><b>{String(Math.floor(left / 60)).padStart(2, "0")}:{String(left % 60).padStart(2, "0")}</b><small>{mode}</small></div></div>
      <div className="nt-actions">{end ? <button className="btn primary" onClick={pause}>Pause</button> : <button className="btn primary" onClick={start}>{left < total ? "Resume" : "Start"}</button>}
        <button className="btn" onClick={() => pick(mode)}>Reset</button></div>
    </aside>
  );
}
