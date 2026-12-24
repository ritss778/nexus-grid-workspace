// Knowledge hub — Policies, guides, documents, wiki and runbooks in one search.
// Existing wiki views for ?p=<id> (page) and ?b=<id> (book) stay unchanged.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { safeUrl, sanitizeRichHtml } from "../core/sanitize";
import { EmptyState, Icon } from "../components/bits";
import { openKilo } from "../components/kilo/bus";
import { PageHeader, Skeleton } from "../components/ui";
import { TranslateButton } from "../components/Translate";
import "./infra.css";
import "./knowledge.css";

type HubToRead = { id: number | string; title: string; to: string };
type HubDocItem = { id: number | string; title: string; to: string; added?: string };
type HubWikiItem = { id: number | string; title: string; to: string; tag?: string };
type HubData = {
  to_read: HubToRead[];
  policies: { total: number; categories: string[] };
  guides: { total: number; categories: { name: string; count: number }[] };
  documents: { total: number | null; items: HubDocItem[] };
  wiki: { total: number | null; items: HubWikiItem[] };
  runbooks: boolean;
};

type SearchKey = "policy" | "guide" | "document" | "wiki" | "runbook";
type SearchItem = { id: number | string; title: string; text?: string; to: string; tag?: string };
type SearchGroup = { key: SearchKey; name: string; total: number; items: SearchItem[] };
type SearchRes = { groups: SearchGroup[]; missing: string[] };

type Home = {
  shelves: { id: number; name: string; description: string }[];
  books: { id: number; name: string; slug: string; description: string; updated: string }[];
  recent: { id: number; name: string; book: string; updated: string }[];
};
type Node = { type: "chapter" | "page"; id: number; name: string; pages?: Node[] };
type Book = { id: number; name: string; description: string; contents: Node[] };
type Pg = {
  id: number;
  name: string;
  html: string;
  book: { id: number; name: string };
  updated: string;
  updated_by: string;
  tags: { name: string; value: string }[];
  url: string;
};

const day = (iso?: string) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
};

const GROUP_ICON: Record<SearchKey, string> = {
  policy: "shield",
  guide: "book-open",
  document: "file-text",
  wiki: "layers",
  runbook: "clipboard-list",
};

function highlightText(text: string, query: string): ReactNode {
  if (!text) return null;
  const words = query
    .trim()
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length > 0);
  if (!words.length) return text;
  const escaped = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(re);
  const lowerWords = new Set(words.map(w => w.toLowerCase()));
  return parts.map((part, i) =>
    lowerWords.has(part.toLowerCase()) ? <mark key={i} className="kn-mark">{part}</mark> : part
  );
}

function usePull<T>(path: string | null) {
  const [d, setD] = useState<T | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setD(null);
    setErr("");
    if (!path) return;
    let ok = true;
    api.get<T>(path).then(x => ok && setD(x)).catch(e => ok && setErr((e as Error).message));
    return () => { ok = false; };
  }, [path]);
  return { d, err };
}

const Tree = ({ nodes, cur, go }: { nodes: Node[]; cur: number; go: (id: number) => void }) => (
  <ul className="wk-tree">
    {nodes.map(n =>
      n.type === "chapter" ? (
        <li key={"c" + n.id}>
          <b>{n.name}</b>
          <Tree nodes={n.pages || []} cur={cur} go={go} />
        </li>
      ) : (
        <li key={n.id}>
          <button className={n.id === cur ? "on" : ""} onClick={() => go(n.id)}>{n.name}</button>
        </li>
      )
    )}
  </ul>
);

function SmartLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  if (/^https?:\/\//i.test(to)) {
    return (
      <a href={safeUrl(to) || undefined} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return <Link to={to} className={className}>{children}</Link>;
}

export default function Wiki() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get("q") || "";
  const pid = +(sp.get("p") || 0);
  const bid = +(sp.get("b") || 0);
  const [box, setBox] = useState(q);
  const [activeGroup, setActiveGroup] = useState<string>("all");
  const [searchData, setSearchData] = useState<SearchRes | null>(null);
  const [searchErr, setSearchErr] = useState("");
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeq = useRef(0);

  const view = pid ? "page" : bid ? "book" : q.trim() ? "search" : "home";

  // Keep input synced with URL ?q=
  useEffect(() => { setBox(q); }, [q]);

  // Autofocus on desktop only
  useEffect(() => {
    if (view === "page" || view === "book") return;
    if (typeof window !== "undefined" && window.matchMedia?.("(min-width: 900px) and (pointer: fine)").matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [view]);

  // Debounce typing -> URL ?q= (300 ms)
  useEffect(() => {
    if (pid || bid) return;
    if (box === q) return;
    const t = window.setTimeout(() => {
      const next = box.trim();
      setSp(next ? { q: next } : {}, { replace: true });
    }, 300);
    return () => window.clearTimeout(t);
  }, [box, q, pid, bid, setSp]);

  // Reset source filter when query changes
  useEffect(() => { setActiveGroup("all"); }, [q]);

  // Start view data
  const hub = usePull<HubData>(view === "home" ? "/api/hub" : null);
  const home = usePull<Home>(view === "home" ? "/api/wiki/home" : null);

  // Wiki page/book views
  const page = usePull<Pg>(pid ? "/api/wiki/page/" + pid : null);
  const bookId = bid || page.d?.book?.id || 0;
  const book = usePull<Book>(bookId ? "/api/wiki/book/" + bookId : null);

  // Hub search with late-answer protection
  useEffect(() => {
    const trimmed = q.trim();
    if (view !== "search" || !trimmed) {
      setSearchData(null);
      setSearchErr("");
      setSearching(false);
      return;
    }
    const seq = ++reqSeq.current;
    setSearching(true);
    setSearchErr("");
    setSearchData(null);
    api.get<SearchRes>("/api/hub/search?q=" + encodeURIComponent(trimmed))
      .then(res => {
        if (seq !== reqSeq.current) return;
        setSearchData(res);
        setSearching(false);
      })
      .catch(e => {
        if (seq !== reqSeq.current) return;
        setSearchData(null);
        setSearchErr((e as Error).message);
        setSearching(false);
      });
    return () => { reqSeq.current += 1; };
  }, [view, q]);

  const open = (id: number) => setSp({ p: String(id) });
  const openBook = (id: number) => setSp({ b: String(id) });

  const groups = useMemo(() => searchData?.groups || [], [searchData]);
  const visibleGroups = useMemo(() => {
    if (activeGroup === "all") return groups.filter(g => g.items.length > 0 || g.total > 0);
    return groups.filter(g => g.key === activeGroup);
  }, [groups, activeGroup]);
  const totalHits = useMemo(() => groups.reduce((s, g) => s + (g.total ?? g.items.length), 0), [groups]);

  const err = view === "home" ? hub.err : view === "search" ? searchErr : page.err || book.err;
  const openFullWiki = () => window.open("/wiki/", "_blank", "noopener,noreferrer");

  return (
    <div className="page im wk kn-page">
      <PageHeader
        title="Knowledge"
        sub="Policies, guides, documents and the wiki in one search"
        icon="book-open"
        color={["#30d158", "#1797c8"]}
        actions={
          <button type="button" className="btn" onClick={openFullWiki}>
            Open the full wiki
          </button>
        }
      />

      {(view === "book" || view === "page") && (
        <div className="kn-back-row">
          <button type="button" className="btn" onClick={() => setSp({})}>
            <Icon name="arrow-left" size={14} /> Back to Knowledge
          </button>
        </div>
      )}

      {(view === "home" || view === "search") && (
        <div className="kn-search-wrap">
          <form
            className="kn-search"
            role="search"
            onSubmit={e => {
              e.preventDefault();
              const next = box.trim();
              setSp(next ? { q: next } : {});
            }}
          >
            <Icon name="search" size={18} />
            <input
              ref={inputRef}
              type="search"
              value={box}
              onChange={e => setBox(e.target.value)}
              placeholder="Search policies, guides, documents, wiki…"
              aria-label="Search knowledge"
              maxLength={120}
            />
            {box && (
              <button
                type="button"
                className="kn-clear"
                aria-label="Clear search"
                onClick={() => {
                  setBox("");
                  setSp({});
                  inputRef.current?.focus();
                }}
              >
                <Icon name="x" size={16} />
              </button>
            )}
          </form>
        </div>
      )}

      {err && (
        <section className="panel glass" role="alert">
          <p className="kn-err">{err}</p>
        </section>
      )}

      {view === "home" && (!hub.d ? !err && <Skeleton cards={4} /> : (
        <>
          {(hub.d.to_read || []).length > 0 && (
            <section className="kn-read-card" aria-label="Please read">
              <div className="kn-read-head">
                <Icon name="alert" size={18} />
                <h2>Please read</h2>
                <span className="kn-count">{hub.d.to_read.length}</span>
              </div>
              <ul className="kn-read-list">
                {hub.d.to_read.map(item => (
                  <li key={item.id}>
                    <SmartLink to={item.to} className="kn-read-item">
                      <span>{item.title}</span>
                      <Icon name="chevron" size={16} />
                    </SmartLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="kn-grid">
            <section className="kn-card">
              <div className="kn-card-head">
                <div className="kn-card-title">
                  <span className="kn-card-ic"><Icon name="shield" size={18} /></span>
                  <h2>Policies &amp; SOPs</h2>
                </div>
                <span className="kn-count">{hub.d.policies?.total ?? "—"}</span>
              </div>
              {(hub.d.policies?.categories || []).length > 0 ? (
                <div className="kn-cats">
                  {hub.d.policies.categories.map(cat => (
                    <Link key={cat} to="/policies" className="kn-cat-chip">{cat}</Link>
                  ))}
                </div>
              ) : (
                <p className="kn-muted">No policy categories yet.</p>
              )}
              <div className="kn-card-foot">
                <Link to="/policies" className="kn-card-link">Open policies <Icon name="arrow-right" size={14} /></Link>
              </div>
            </section>

            <section className="kn-card">
              <div className="kn-card-head">
                <div className="kn-card-title">
                  <span className="kn-card-ic"><Icon name="book-open" size={18} /></span>
                  <h2>How-to guides</h2>
                </div>
                <span className="kn-count">{hub.d.guides?.total ?? "—"}</span>
              </div>
              {(hub.d.guides?.categories || []).length > 0 ? (
                <div className="kn-cats">
                  {hub.d.guides.categories.map(cat => (
                    <Link key={cat.name} to={`/guides?cat=${encodeURIComponent(cat.name)}`} className="kn-cat-chip">
                      <span>{cat.name}</span>
                      <small>{cat.count}</small>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="kn-muted">No guide categories yet.</p>
              )}
              <div className="kn-card-foot">
                <Link to="/guides" className="kn-card-link">Open guides <Icon name="arrow-right" size={14} /></Link>
              </div>
            </section>

            <section className="kn-card">
              <div className="kn-card-head">
                <div className="kn-card-title">
                  <span className="kn-card-ic"><Icon name="file-text" size={18} /></span>
                  <h2>Documents</h2>
                </div>
                <span className="kn-count">{hub.d.documents?.total == null ? "—" : hub.d.documents.total}</span>
              </div>
              {hub.d.documents?.total == null ? (
                <p className="kn-muted">Documents is not answering right now.</p>
              ) : (hub.d.documents.items || []).length > 0 ? (
                <ul className="kn-list">
                  {hub.d.documents.items.map(doc => (
                    <li key={doc.id}>
                      <SmartLink to={doc.to} className="kn-item-link">
                        <span className="kn-item-main"><b>{doc.title}</b></span>
                        <span className="kn-item-meta">{doc.added ? day(doc.added) : "—"}</span>
                      </SmartLink>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="kn-muted">No recent documents.</p>
              )}
              <div className="kn-card-foot">
                <Link to="/documents" className="kn-card-link">Open documents <Icon name="arrow-right" size={14} /></Link>
              </div>
            </section>

            <section className="kn-card">
              <div className="kn-card-head">
                <div className="kn-card-title">
                  <span className="kn-card-ic"><Icon name="layers" size={18} /></span>
                  <h2>Wiki</h2>
                </div>
                <span className="kn-count">{hub.d.wiki?.total == null ? "—" : hub.d.wiki.total}</span>
              </div>
              {hub.d.wiki?.total === 0 ? (
                <p className="kn-muted">The wiki has no pages yet.</p>
              ) : hub.d.wiki?.total == null ? (
                <p className="kn-muted">Wiki is not answering right now.</p>
              ) : (
                <>
                  {(home.d?.books || []).length > 0 && (
                    <div className="kn-cats">
                      {home.d!.books.slice(0, 6).map(b => (
                        <button key={b.id} type="button" className="kn-cat-chip" onClick={() => openBook(b.id)}>
                          {b.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {(home.d?.recent || []).length > 0 ? (
                    <ul className="kn-list">
                      {home.d!.recent.slice(0, 5).map(r => (
                        <li key={r.id}>
                          <button type="button" className="kn-item-link" style={{ width: "100%", background: "transparent", cursor: "pointer", textAlign: "left" }} onClick={() => open(r.id)}>
                            <span className="kn-item-main">
                              <b>{r.name}</b>
                              {r.book && <small>{r.book}</small>}
                            </span>
                            <span className="kn-item-meta">{day(r.updated)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (hub.d.wiki.items || []).length > 0 ? (
                    <ul className="kn-list">
                      {hub.d.wiki.items.map(w => (
                        <li key={w.id}>
                          <SmartLink to={w.to} className="kn-item-link">
                            <span className="kn-item-main"><b>{w.title}</b></span>
                            {w.tag && <span className="kn-tag">{w.tag}</span>}
                          </SmartLink>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
              <div className="kn-card-foot">
                <a href="/wiki/" target="_blank" rel="noopener noreferrer" className="kn-card-link">
                  Open the full wiki <Icon name="external" size={14} />
                </a>
              </div>
            </section>

            {hub.d.runbooks && (
              <section className="kn-card">
                <div className="kn-card-head">
                  <div className="kn-card-title">
                    <span className="kn-card-ic"><Icon name="clipboard-list" size={18} /></span>
                    <h2>Runbooks</h2>
                  </div>
                </div>
                <p className="kn-muted">Step-by-step IT procedures and checklists.</p>
                <div className="kn-card-foot">
                  <Link to="/runbooks" className="kn-card-link">Open runbooks <Icon name="arrow-right" size={14} /></Link>
                </div>
              </section>
            )}
          </div>
        </>
      ))}

      {view === "search" && (
        <div className="kn-search-wrap">
          {searching && !searchData ? (
            <Skeleton cards={2} />
          ) : (
            <>
              {(searchData?.missing || []).length > 0 && (
                <p className="kn-missing" role="status">
                  Not searched: {searchData!.missing.join(", ")}. Try again in a minute.
                </p>
              )}

              {groups.length > 0 && totalHits > 0 && (
                <div className="kn-chips" role="tablist" aria-label="Filter by source">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeGroup === "all"}
                    className={`kn-chip ${activeGroup === "all" ? "on" : ""}`}
                    onClick={() => setActiveGroup("all")}
                  >
                    <span>All</span>
                    <span className="kn-chip-count">{totalHits}</span>
                  </button>
                  {groups.map(g => (
                    <button
                      key={g.key}
                      type="button"
                      role="tab"
                      aria-selected={activeGroup === g.key}
                      className={`kn-chip ${activeGroup === g.key ? "on" : ""}`}
                      onClick={() => setActiveGroup(g.key)}
                    >
                      <Icon name={GROUP_ICON[g.key] || "file"} size={14} />
                      <span>{g.name}</span>
                      <span className="kn-chip-count">{g.total}</span>
                    </button>
                  ))}
                </div>
              )}

              {!searching && searchData && visibleGroups.length === 0 && (
                <section className="panel glass">
                  <EmptyState
                    icon="search"
                    title={`Nothing found for “${q}”`}
                    hint="Try shorter words or ask KILO to search with you."
                    action={
                      <button type="button" className="btn primary" onClick={() => openKilo("chat", q)}>
                        <Icon name="sparkles" size={14} /> Ask KILO
                      </button>
                    }
                  />
                </section>
              )}

              {visibleGroups.length > 0 && (
                <div className="kn-groups">
                  {visibleGroups.map(g => (
                    <section key={g.key} className="kn-group" aria-label={g.name}>
                      <div className="kn-group-head">
                        <Icon name={GROUP_ICON[g.key] || "file"} size={16} />
                        <h2>{g.name}</h2>
                        <small>{g.total}</small>
                      </div>
                      {g.items.map(item => (
                        <SmartLink key={`${g.key}-${item.id}`} to={item.to} className="kn-hit">
                          <div className="kn-hit-top">
                            <b>{highlightText(item.title, q)}</b>
                            {item.tag && <span className="kn-tag">{item.tag}</span>}
                          </div>
                          {item.text && <p className="kn-hit-text">{highlightText(item.text, q)}</p>}
                        </SmartLink>
                      ))}
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {(view === "book" || view === "page") && (
        <div className="wk-grid">
          <aside className="panel glass wk-side">
            <header><h2>{book.d?.name || "…"}</h2></header>
            {book.d && <Tree nodes={book.d.contents || []} cur={pid} go={open} />}
            {book.d && !(book.d.contents || []).length && <p className="faint">This book is empty.</p>}
          </aside>
          <article className="panel glass wk-art">
            {view === "book" && book.d && (
              <>
                <h2>{book.d.name}</h2>
                <p>{book.d.description || "Pick a page on the left."}</p>
              </>
            )}
            {view === "page" && (!page.d ? !err && <Skeleton cards={1} /> : (
              <>
                <header className="wk-head">
                  <div>
                    <h1>{page.d.name}</h1>
                    <small className="faint">
                      {page.d.book?.name || ""} · updated {day(page.d.updated)}
                      {page.d.updated_by ? " by " + page.d.updated_by : ""}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const u = safeUrl(page.d!.url);
                      if (u) window.open(u, "_blank", "noopener,noreferrer");
                    }}
                  >
                    Edit in the wiki
                  </button>
                </header>
                {(page.d.tags || []).length > 0 && (
                  <div className="im-svcs">
                    {(page.d.tags || []).map((t, i) => (
                      <button key={i} type="button" disabled>{t.name}{t.value ? ": " + t.value : ""}</button>
                    ))}
                  </div>
                )}
                <div className="wk-body" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(page.d.html || "") }} />
                {page.d.html && <TranslateButton text={page.d.html} html />}
              </>
            ))}
          </article>
        </div>
      )}
    </div>
  );
}
