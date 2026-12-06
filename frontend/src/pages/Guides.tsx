// How-to guides, inside the app: categories, search, step-by-step cards. Only the guides for what this account can use.
// Content comes from the old /howto page (tools/port_guides.cjs → guides.json).
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";
import { useApp } from "../store";
import GUIDES from "../guides.json";

interface Guide { cat: string; icon: string; colors: string[]; title: string; who: string; summary: string; steps: string[]; tip: string }
// the guide texts are our own static content (bold/italic/links only); strip anything else before rendering
// Allow-list sanitizer: keeps only simple inline formatting and safe links; everything else becomes plain text.
const OK_TAGS = new Set(["B", "I", "EM", "STRONG", "CODE", "KBD", "BR", "A"]);
const clean = (h: string): string => {
  const doc = new DOMParser().parseFromString(`<body>${h}</body>`, "text/html");
  const out = document.createElement("div");
  const walk = (from: Node, to: Node) => {
    from.childNodes.forEach(n => {
      if (n.nodeType === Node.TEXT_NODE) { to.appendChild(document.createTextNode(n.textContent || "")); return; }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const el = n as Element;
      if (!OK_TAGS.has(el.tagName)) { walk(el, to); return; }          // unknown tag: keep its text only
      const c = document.createElement(el.tagName.toLowerCase());
      if (el.tagName === "A") {
        const href = (el.getAttribute("href") || "").trim();
        if (/^(https?:\/\/|\/(?!\/)|mailto:)/i.test(href)) { c.setAttribute("href", href); c.setAttribute("rel", "noopener noreferrer"); if (/^https?:/i.test(href)) c.setAttribute("target", "_blank"); }
      }
      walk(el, c); to.appendChild(c);
    });
  };
  walk(doc.body, out);
  return out.innerHTML;
};

export default function Guides() {
  const { me, can } = useApp();
  const [sp, setSp] = useSearchParams();
  const cat = sp.get("cat") || "All", q = (sp.get("q") || "").toLowerCase();
  const [open, setOpen] = useState<string | null>(sp.get("g"));
  const [done, setDone] = useState<Record<string, number[]>>(() => { try { return JSON.parse(localStorage.getItem("nexus-guides-done") || "{}"); } catch { return {}; } });
  const role = me.user.role;
  const allowed = (w: string) => w === "all" || (w === "site" && !!me.user.division) || (w === "staff" && ["admin", "siteadmin", "viewer", "it"].includes(role)) || (w === "staff" && me.user.superadmin)
    || (w === "admin" && (role === "admin" || me.user.superadmin)) || (w.startsWith("c:") && !!me.consoles[w.slice(2)]) || (w === "cctv" && can("feature:cctv")) || (w === "tm" && can("tab:taskmgr")) || (w === "perm" && (me.user.manager || can("feature:permissions")));
  const mine = useMemo(() => (GUIDES as Guide[]).filter(g => allowed(g.who)), [me]); // eslint-disable-line
  const cats = useMemo(() => { const m = new Map<string, number>(); mine.forEach(g => m.set(g.cat, (m.get(g.cat) || 0) + 1)); return [["All", mine.length] as [string, number], ...m.entries()]; }, [mine]);
  const list = mine.filter(g => (cat === "All" || g.cat === cat) && (!q || `${g.title} ${g.summary} ${g.steps.join(" ")} ${g.tip}`.toLowerCase().includes(q)));
  const set = (k: string, v: string) => setSp(p => { v ? p.set(k, v) : p.delete(k); return p; }, { replace: true });
  const tick = (title: string, i: number) => setDone(d => { const cur = new Set(d[title] || []); cur.has(i) ? cur.delete(i) : cur.add(i); const n = { ...d, [title]: [...cur] }; try { localStorage.setItem("nexus-guides-done", JSON.stringify(n)); } catch { /* private */ } return n; });
  return (
    <div className="page">
      <PageHeader title="How to" sub={`Step-by-step guides for what your account can use · ${mine.length} guides`} icon="book-open" color={["#ffe066", "#ff6ad5"]} />
      <div className="toolbar glass">
        <div className="search2" style={{ flex: "1 1 260px" }}><Icon name="search" size={15} /><input autoFocus placeholder="Search the guides — e.g. password, VPN, ERP, screenshot…" value={sp.get("q") || ""} onChange={e => set("q", e.target.value)} /></div>
      </div>
      <nav className="ctabs" aria-label="Guide categories">{cats.map(([c, n]) => <button key={c} className={c === cat ? "on" : ""} onClick={() => set("cat", c === "All" ? "" : c)}><span>{c}</span><small>{n}</small></button>)}</nav>
      {list.length === 0 ? <div className="glass empty">No guide matches. Ask IT with <b>Need help</b> (top right).</div> : (
        <div className="guides anim-stagger">
          {list.map(g => {
            const isOpen = open === g.title || list.length === 1, d = new Set(done[g.title] || []);
            return (
              <article key={g.title} className={"guide glass" + (isOpen ? " open" : "")} style={{ ["--a" as string]: g.colors[0], ["--b" as string]: g.colors[1] }}>
                <button className="guide-h" onClick={() => setOpen(isOpen ? null : g.title)} aria-expanded={isOpen}>
                  <span className="guide-ic">{g.icon}</span>
                  <span className="guide-t"><b>{g.title}</b><small>{g.summary}</small></span>
                  <span className="guide-meta">{d.size > 0 && <small>{d.size}/{g.steps.length}</small>}<Icon name="chevron-down" /></span>
                </button>
                {isOpen && <div className="guide-b">
                  <ol>{g.steps.map((s, i) => <li key={i} className={d.has(i) ? "done" : ""}><button className="guide-n" title="Mark this step done" onClick={() => tick(g.title, i)}>{d.has(i) ? "✓" : i + 1}</button><span dangerouslySetInnerHTML={{ __html: clean(s) }} /></li>)}</ol>
                  {g.tip && <div className="guide-tip"><Icon name="info" size={14} /> <span dangerouslySetInnerHTML={{ __html: clean(g.tip) }} /></div>}
                  <div className="row-flex"><span className="chip2">{g.cat}</span><span className="spacer" style={{ flex: 1 }} />
                    <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/guides?g=${encodeURIComponent(g.title)}`); }}><Icon name="share" size={14} />Copy link</button>
                    <a className="btn sm" href="/tickets?new=ticket"><Icon name="help" size={14} />Still stuck? Ask IT</a></div>
                </div>}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
