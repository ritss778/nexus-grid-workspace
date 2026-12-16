// Wiki — browse, search and read the company wiki (BookStack, container 131) inside the dashboard (backend/app/wiki.py).
// Shows only pages everyone may read. Writing and editing happen in the wiki itself ("Edit in the wiki").
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { safeUrl, sanitizeRichHtml } from "../core/sanitize";
import { PageHeader, Skeleton } from "../components/ui";
import "./infra.css";

type Home = { shelves: { id: number; name: string; description: string }[]; books: { id: number; name: string; slug: string; description: string; updated: string }[]; recent: { id: number; name: string; book: string; updated: string }[] };
type Node = { type: "chapter" | "page"; id: number; name: string; pages?: Node[] };
type Book = { id: number; name: string; description: string; contents: Node[] };
type Pg = { id: number; name: string; html: string; book: { id: number; name: string }; updated: string; updated_by: string; tags: { name: string; value: string }[]; url: string };
type Hit = { type: string; id: number; name: string; book: string; preview: string };
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

function usePull<T>(path: string | null) {
  const [d, setD] = useState<T | null>(null), [err, setErr] = useState("");
  useEffect(() => { setD(null); setErr(""); if (!path) return; let ok = true; api.get<T>(path).then(x => ok && setD(x)).catch(e => ok && setErr((e as Error).message)); return () => { ok = false; }; }, [path]);
  return { d, err };
}
const Tree = ({ nodes, cur, go }: { nodes: Node[]; cur: number; go: (id: number) => void }) => <ul className="wk-tree">{nodes.map(n => n.type === "chapter"
  ? <li key={"c" + n.id}><b>{n.name}</b><Tree nodes={n.pages || []} cur={cur} go={go} /></li>
  : <li key={n.id}><button className={n.id === cur ? "on" : ""} onClick={() => go(n.id)}>{n.name}</button></li>)}</ul>;

export default function Wiki() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get("q") || "", pid = +(sp.get("p") || 0), bid = +(sp.get("b") || 0);
  const [box, setBox] = useState(q);
  useEffect(() => setBox(q), [q]);
  const home = usePull<Home>(!pid && !bid && !q ? "/api/wiki/home" : null);
  const hits = usePull<{ results: Hit[]; total: number }>(q.length > 1 ? "/api/wiki/search?q=" + encodeURIComponent(q) : null);
  const page = usePull<Pg>(pid ? "/api/wiki/page/" + pid : null);
  const bookId = bid || page.d?.book.id || 0;
  const book = usePull<Book>(bookId ? "/api/wiki/book/" + bookId : null);
  const open = (id: number) => setSp({ p: String(id) });
  const openBook = (id: number) => setSp({ b: String(id) });
  const view = pid ? "page" : bid ? "book" : q ? "search" : "home";
  const err = home.err || hits.err || page.err || book.err;
  return (
    <div className="page im wk">
      <PageHeader title="Wiki" sub="Company and IT knowledge — read it here, edit it in the wiki." icon="guides" color={["#30d158", "#1797c8"]}
        actions={<button className="btn" onClick={() => window.open("/wiki/", "_blank", "noopener,noreferrer")}>Open the full wiki</button>} />
      <form className="wk-search" onSubmit={e => { e.preventDefault(); setSp(box.trim().length > 1 ? { q: box.trim() } : {}); }}>
        <input type="search" value={box} onChange={e => setBox(e.target.value)} placeholder="Search the wiki…" aria-label="Search the wiki" maxLength={120} />
        <button className="btn primary">Search</button>{view !== "home" && <button type="button" className="btn" onClick={() => setSp({})}>All books</button>}
      </form>
      {err && <section className="panel glass"><p className="bad">{err}</p></section>}
      {view === "home" && (!home.d ? !err && <Skeleton cards={3} /> : <>
        {(home.d.books || []).length === 0 && <section className="panel glass"><p className="faint">The wiki has no pages yet. Add the first one with “Open the full wiki”.</p></section>}
        {(home.d.shelves || []).length > 0 && <div className="im-svcs">{(home.d.shelves || []).map(s => <button key={s.id} title={s.description}>{s.name}</button>)}</div>}
        {(home.d.books || []).length > 0 && <section className="panel glass"><header><h2>Books</h2><small>{(home.d.books || []).length}</small></header>
          <div className="wk-books">{(home.d.books || []).map(b => <button key={b.id} className="wk-book" onClick={() => openBook(b.id)}><b>{b.name}</b><small>{b.description || "—"}</small><em>updated {day(b.updated)}</em></button>)}</div></section>}
        {(home.d.recent || []).length > 0 && <section className="panel glass"><header><h2>Recently updated</h2></header>
          <div className="rows">{(home.d.recent || []).map(r => <div key={r.id} className="bk-mine wk-hit" onClick={() => open(r.id)}><span><b>{r.name}</b><small>{r.book}</small></span><small>{day(r.updated)}</small></div>)}</div></section>}
      </>)}
      {view === "search" && <section className="panel glass"><header><h2>Results for “{q}”</h2><small>{hits.d ? hits.d.total : ""}</small></header>
        {!hits.d ? !err && <Skeleton cards={1} /> : (hits.d.results || []).length ? <div className="rows">{(hits.d.results || []).map(h => (
          <div key={h.type + h.id} className="bk-mine wk-hit" onClick={() => h.type === "page" ? open(h.id) : h.type === "book" ? openBook(h.id) : window.open("/wiki/search?term=" + encodeURIComponent(q), "_blank", "noopener,noreferrer")}>
            <span><b>{h.name}</b><small>{h.type}{h.book ? " · " + h.book : ""}</small>{h.preview && <small className="wk-prev">{h.preview}</small>}</span></div>))}</div> : <p className="faint">Nothing found. Try other words.</p>}</section>}
      {(view === "book" || view === "page") && <div className="wk-grid">
        <aside className="panel glass wk-side"><header><h2>{book.d?.name || "…"}</h2></header>{book.d && <Tree nodes={book.d.contents || []} cur={pid} go={open} />}{book.d && !(book.d.contents || []).length && <p className="faint">This book is empty.</p>}</aside>
        <article className="panel glass wk-art">
          {view === "book" && book.d && <><h2>{book.d.name}</h2><p>{book.d.description || "Pick a page on the left."}</p></>}
          {view === "page" && (!page.d ? !err && <Skeleton cards={1} /> : <>
            <header className="wk-head"><div><h1>{page.d.name}</h1><small className="faint">{page.d.book?.name || ""} · updated {day(page.d.updated)}{page.d.updated_by ? " by " + page.d.updated_by : ""}</small></div>
              <button className="btn" onClick={() => { const u = safeUrl(page.d!.url); if (u) window.open(u, "_blank", "noopener,noreferrer"); }}>Edit in the wiki</button></header>
            {(page.d.tags || []).length > 0 && <div className="im-svcs">{(page.d.tags || []).map((t, i) => <button key={i} disabled>{t.name}{t.value ? ": " + t.value : ""}</button>)}</div>}
            <div className="wk-body" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(page.d.html || "") }} /></>)}
        </article></div>}
    </div>
  );
}
