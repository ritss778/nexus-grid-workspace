// Runbooks — short IT procedures ("what to do when…"), linkable to systems on the Infrastructure map (backend/app/runbooks.py).
// Body is a tiny Markdown subset (## headings, - and 1. lists, ``` code, **bold**, `code`) rendered as React nodes — no raw HTML.
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { usePoll } from "../store";
import "./infra.css";

type R = { id: string; title: string; body: string; tags: string[]; targets: string[]; updated: number; by: string };
type D = { runbooks: R[]; can_edit: boolean };
const inline = (t: string): ReactNode[] => t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((x, i) => x.startsWith("**") ? <b key={i}>{x.slice(2, -2)}</b> : x.startsWith("`") ? <code key={i}>{x.slice(1, -1)}</code> : <Fragment key={i}>{x}</Fragment>);
export function Md({ text }: { text: string }) {
  const out: ReactNode[] = []; const L = text.split("\n"); let i = 0, k = 0;
  while (i < L.length) {
    const l = L[i];
    if (l.startsWith("```")) { const c: string[] = []; i++; while (i < L.length && !L[i].startsWith("```")) c.push(L[i++]); i++; out.push(<pre key={k++} className="rb-code">{c.join("\n")}</pre>); }
    else if (l.startsWith("## ")) { out.push(<h3 key={k++}>{inline(l.slice(3))}</h3>); i++; }
    else if (/^\s*[-*] /.test(l)) { const c: string[] = []; while (i < L.length && /^\s*[-*] /.test(L[i])) c.push(L[i++].replace(/^\s*[-*] /, "")); out.push(<ul key={k++}>{c.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>); }
    else if (/^\d+\. /.test(l)) { const c: string[] = []; while (i < L.length && /^\d+\. /.test(L[i])) c.push(L[i++].replace(/^\d+\. /, "")); out.push(<ol key={k++}>{c.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>); }
    else if (!l.trim()) i++;
    else { const c: string[] = []; while (i < L.length && L[i].trim() && !/^(```|## |\s*[-*] |\d+\. )/.test(L[i])) c.push(L[i++]); out.push(<p key={k++}>{inline(c.join(" "))}</p>); }
  }
  return <div className="rb-md">{out}</div>;
}

export default function Runbooks() {
  const { data: d, error: pollErr, refresh } = usePoll<D>("/api/runbooks", 60000);
  const { data: inf } = usePoll<{ nodes: { id: string; label: string; kind: string }[] }>(d?.can_edit ? "/api/infra" : null, 300000);
  const [sp, setSp] = useSearchParams(); const [q, setQ] = useState(""), [edit, setEdit] = useState<Partial<R> | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const list = useMemo(() => (d?.runbooks || []).filter(r => !q || (r.title + " " + r.body + " " + r.tags.join(" ")).toLowerCase().includes(q.toLowerCase())), [d, q]);
  if (pollErr && !d) return <div className="page im"><PageHeader title="Runbooks" icon="book-open" /><div className="glass empty err"><p>{pollErr}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const cur = (d.runbooks || []).find(r => r.id === sp.get("open")) || list[0];
  const save = async () => { if (busy || (edit!.title || "").trim().length < 2) return; setBusy(true); setErr(""); const b = { title: edit!.title || "", body: edit!.body || "", tags: edit!.tags || [], targets: edit!.targets || [] };
    try { const r = edit!.id ? await api.put<R>(`/api/runbooks/${edit!.id}`, b) : await api.post<R>("/api/runbooks", b); setEdit(null); setSp({ open: r.id }); refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const del = async (r: R) => { if (busy) return; if (await uiConfirm({ title: "Delete runbook", text: `Delete “${r.title}”?`, danger: true, confirmLabel: "Delete" })) { setBusy(true); try { await api.del(`/api/runbooks/${r.id}`); setSp({}); refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } } };
  return (
    <div className="page im">
      <PageHeader title="Runbooks" sub="What to do when… short, tested procedures for IT." icon="guides" color={["#30d158", "#64d2ff"]} actions={d.can_edit ? <button className="btn primary" onClick={() => setEdit({ title: "", body: "", tags: [], targets: [] })}>New runbook</button> : undefined} />
      <div className="rb">
        <aside className="panel glass"><SearchBar value={q} onChange={setQ} placeholder="Search runbooks…" debounce={0} />
          <div className="rb-list">{list.map(r => <button key={r.id} className={cur?.id === r.id ? "on" : ""} onClick={() => { setEdit(null); setSp({ open: r.id }); }}><b>{r.title}</b><small>{r.tags.map(t => "#" + t).join(" ")}</small></button>)}{!list.length && <p className="faint">Nothing found.</p>}</div></aside>
        <section className="panel glass rb-read">
          {edit ? <div className="tb">
            <div className="tb-row"><input placeholder="Title" value={edit.title || ""} onChange={e => setEdit({ ...edit, title: e.target.value })} aria-label="Title" /></div>
            <div className="tb-row"><input placeholder="Tags, comma separated" value={(edit.tags || []).join(", ")} onChange={e => setEdit({ ...edit, tags: e.target.value.split(",").map(x => x.trim()).filter(Boolean) })} aria-label="Tags" /></div>
            <details><summary>Linked systems: {(edit.targets || []).length || "none"} — shown in that system's panel on the map</summary><div className="im-svcs" style={{ marginTop: 8 }}>{(inf?.nodes || []).filter(n => ["host", "ct", "vm", "svc", "net"].includes(n.kind)).map(n => { const on = (edit.targets || []).includes(n.id); return <button key={n.id} className={on ? "on" : ""} aria-pressed={on} onClick={() => setEdit({ ...edit, targets: on ? (edit.targets || []).filter(x => x !== n.id) : [...(edit.targets || []), n.id] })}>{on ? "✓ " : ""}{n.label}</button>; })}</div></details>
            <textarea className="rb-ta" rows={16} placeholder={"## Heading\n- step\n```\ncommand\n```"} value={edit.body || ""} onChange={e => setEdit({ ...edit, body: e.target.value })} aria-label="Body" />
            {err && <p className="tb-out bad">{err}</p>}
            <div className="tb-row"><button className="btn primary" disabled={busy || (edit.title || "").trim().length < 2} onClick={save}>{busy ? "Saving…" : "Save"}</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div></div>
            : cur ? <><header><h2>{cur.title}</h2>{d.can_edit && <span style={{ display: "flex", gap: 8 }}><button className="btn" onClick={() => setEdit(cur)}>Edit</button><button className="btn" onClick={() => del(cur)}>Delete</button></span>}</header>
              <div className="im-tags">{cur.tags.map(t => <span key={t}>#{t}</span>)}</div><Md text={cur.body} />
              <small className="faint">Updated {new Date(cur.updated * 1000).toLocaleDateString()} · {cur.by}{cur.targets.length ? " · linked on the map" : ""}</small></>
              : <p className="faint">No runbooks yet.</p>}
        </section>
      </div>
    </div>
  );
}
