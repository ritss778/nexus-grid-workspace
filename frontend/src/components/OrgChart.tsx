// Reporting lines (who reports to whom). The line manager comes from the HR record first, then the AD "manager" attribute
// (backend people.py _org). Two views, like Microsoft Teams' organisation tab:
//  - ReportingLine: a person's managers above them, the person, and their direct reports below (profile page)
//  - OrgChart: the same focus view for anyone in the company, plus a full expandable tree (Directory → Org chart)
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Avatar } from "./Avatar";
import { Icon } from "./bits";
import { SearchBar } from "./ViewMode";

export type OrgCard = { username: string; name: string; title?: string; department?: string; photo?: string | null; count?: number; manager?: string | null };

function Card({ n, size = 40, here, onPick, count }: { n: OrgCard; size?: number; here?: boolean; onPick?: (u: string) => void; count?: number }) {
  const body = (
    <>
      <Avatar name={n.name} username={n.username} photo={n.photo} size={size} round />
      <span className="org-t"><b>{n.name}</b><small>{n.title || n.department || n.username}</small></span>
      {count ? <em className="org-n" title={`${count} direct report${count === 1 ? "" : "s"}`}><Icon name="users" size={12} />{count}</em> : null}
    </>
  );
  const cls = "org-card" + (here ? " here" : "");
  return onPick
    ? <button type="button" className={cls} onClick={() => onPick(n.username)} aria-current={here || undefined}>{body}</button>
    : <Link className={cls} to={`/people/${n.username}`} aria-current={here || undefined}>{body}</Link>;
}

/** Managers above, the person, direct reports below. With onPick the cards refocus the view instead of opening profiles. */
export function ReportingLine({ person, chain, reports, onPick }: { person: OrgCard; chain: OrgCard[]; reports: OrgCard[]; onPick?: (u: string) => void }) {
  const up = [...chain].reverse();
  return (
    <div className="org-line">
      {up.length > 0 && <div className="org-up">{up.map(m => <div key={m.username} className="org-step"><Card n={m} size={34} onPick={onPick} /></div>)}</div>}
      {!up.length && <p className="faint org-none">No line manager recorded.</p>}
      <div className="org-step org-me"><Card n={person} size={52} here onPick={onPick} count={reports.length} /></div>
      {reports.length > 0 ? (
        <div className="org-down">
          <small className="org-lbl">{reports.length} direct report{reports.length === 1 ? "" : "s"}</small>
          <div className="org-grid">{reports.map(r => <Card key={r.username} n={r} size={36} onPick={onPick} count={r.count} />)}</div>
        </div>
      ) : <p className="faint org-none">No direct reports.</p>}
    </div>
  );
}

/** Directory → Org chart: Teams-style focus view and an expandable tree of the whole company. */
export function OrgChart({ start }: { start?: string }) {
  const [d, setD] = useState<{ people: OrgCard[]; me: string } | null>(null), [err, setErr] = useState("");
  const [focus, setFocus] = useState(start || ""), [mode, setMode] = useState<"focus" | "tree">("focus"), [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => { api.get<{ people: OrgCard[]; me: string }>("/api/org-chart").then(setD).catch(e => setErr((e as Error).message)); }, []);
  const { by, kids, roots } = useMemo(() => {
    const by = new Map<string, OrgCard>(), kids = new Map<string, OrgCard[]>();
    for (const p of d?.people || []) by.set(p.username, p);
    for (const p of d?.people || []) if (p.manager && by.has(p.manager)) kids.set(p.manager, [...(kids.get(p.manager) || []), p]);
    for (const l of kids.values()) l.sort((a, b) => a.name.localeCompare(b.name));
    const roots = (d?.people || []).filter(p => !(p.manager && by.has(p.manager)) && kids.has(p.username)).sort((a, b) => (kids.get(b.username)!.length - kids.get(a.username)!.length) || a.name.localeCompare(b.name));
    return { by, kids, roots };
  }, [d]);
  const chainOf = (u: string) => { const out: OrgCard[] = [], seen = new Set([u]); let m = by.get(u)?.manager; while (m && by.has(m) && !seen.has(m)) { out.push(by.get(m)!); seen.add(m); m = by.get(m)!.manager; } return out; };
  useEffect(() => {
    if (!d) return;
    const f = focus && by.has(focus) ? focus : by.has(d.me) && (by.get(d.me)!.manager || kids.has(d.me)) ? d.me : roots[0]?.username || d.me;
    if (f !== focus) setFocus(f);
    setOpen(new Set([...roots.map(r => r.username), ...chainOf(f).map(c => c.username)]));
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="glass empty err"><p>{err}</p></div>;
  if (!d) return <div className="glass empty">Loading the organisation…</div>;
  const linked = d.people.filter(p => p.manager || kids.has(p.username)).length;
  const hits = q.trim() ? d.people.filter(p => (p.name + " " + (p.title || "") + " " + p.username).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  const pick = (u: string) => { setFocus(u); setQ(""); setMode("focus"); };
  const f = by.get(focus);
  const withCount = (l: OrgCard[]) => l.map(x => ({ ...x, count: kids.get(x.username)?.length || 0 }));
  const toggle = (u: string) => setOpen(s => { const n = new Set(s); if (n.has(u)) n.delete(u); else n.add(u); return n; });
  const Node = ({ n, depth }: { n: OrgCard; depth: number }) => {
    const ch = kids.get(n.username) || [], isOpen = open.has(n.username);
    return (
      <li>
        <div className={"org-row" + (n.username === d.me ? " me" : "")} style={{ ["--d" as string]: depth }}>
          {ch.length ? <button type="button" className="ib org-tg" aria-expanded={isOpen} aria-label={isOpen ? "Collapse" : "Expand"} onClick={() => toggle(n.username)}><Icon name={isOpen ? "chevron-down" : "chevron"} size={14} /></button> : <span className="org-tg" />}
          <Card n={n} size={30} onPick={pick} count={ch.length} />
          <Link className="ib" to={`/people/${n.username}`} title="Open profile" aria-label={`Open ${n.name}'s profile`}><Icon name="arrow-right" size={14} /></Link>
        </div>
        {ch.length > 0 && isOpen && <ul>{ch.map(c => <Node key={c.username} n={c} depth={depth + 1} />)}</ul>}
      </li>
    );
  };
  return (
    <section className="panel glass org-wrap">
      <div className="org-bar">
        <div className="org-find">
          <SearchBar value={q} onChange={setQ} placeholder="Find a person in the chart…" debounce={0} className="grow" />
          {hits.length > 0 && <div className="org-hits" role="listbox">{hits.map(h => <button key={h.username} type="button" role="option" aria-selected={false} onClick={() => pick(h.username)}><Avatar name={h.name} username={h.username} photo={h.photo} size={26} round /><span><b>{h.name}</b><small>{h.title || h.username}</small></span></button>)}</div>}
        </div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={mode === "focus"} className={mode === "focus" ? "on" : ""} onClick={() => setMode("focus")}><Icon name="user" size={14} />Reporting line</button>
          <button role="tab" aria-selected={mode === "tree"} className={mode === "tree" ? "on" : ""} onClick={() => setMode("tree")}><Icon name="list" size={14} />Whole tree</button>
        </div>
        {f && f.username !== d.me && by.has(d.me) && <button className="btn sm" onClick={() => pick(d.me)}>Show me</button>}
      </div>
      {mode === "focus" && f && <ReportingLine person={f} chain={chainOf(f.username)} reports={withCount(kids.get(f.username) || [])} onPick={pick} />}
      {mode === "focus" && f && <p className="org-foot"><Link to={`/people/${f.username}`}>Open {f.name.split(" ")[0]}'s profile <Icon name="arrow-right" size={13} /></Link></p>}
      {mode === "tree" && (roots.length ? <ul className="org-tree">{roots.map(r => <Node key={r.username} n={r} depth={0} />)}</ul> : <p className="faint">No reporting lines recorded yet.</p>)}
      <p className="faint org-src">{linked} of {d.people.length} people have a reporting line. Line managers come from the HR record, otherwise from the <b>Manager</b> field in Active Directory.</p>
    </section>
  );
}
