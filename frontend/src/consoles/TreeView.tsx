// Active Directory as an interactive OU Tree: hierarchy on the left with breadcrumb & ancestry expansion, objects on the right.
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/bits";
import { Badge, Skeleton } from "../components/ui";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
interface Node { dn: string; name: string; kind: string; parent: string; description?: string }
const KIND_ICON: Record<string, string> = { user: "users", group: "users", computer: "laptop", ou: "folder", container: "folder", contact: "message" };

export default function TreeView({ call, onOpen }: { call: Call; onOpen: (it: Item) => void }) {
  const [tree, setTree] = useState<{ root: string; domain: string; nodes: Node[] } | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<string>("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [items, setItems] = useState<Item[] | null>(null);
  const [q, setQ] = useState("");
  const [n, setN] = useState(0);

  useEffect(() => {
    let alive = true;
    setErr("");
    call<{ root: string; domain: string; nodes: Node[] }>("GET", "tree")
      .then(t => {
        if (!alive) return;
        setTree(t);
        setSel(t.root);
        setOpen(new Set([t.root]));
      })
      .catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [call, n]);

  useEffect(() => {
    if (!sel) return;
    let alive = true;
    setItems(null);
    call<{ items: Item[] }>("GET", `list?base=${encodeURIComponent(sel)}`)
      .then(r => { if (alive) setItems(r.items); })
      .catch(e => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [sel, call]);

  const { kids, byDn } = useMemo(() => {
    const m: Record<string, Node[]> = {};
    const map = new Map<string, Node>();
    for (const n of tree?.nodes || []) {
      map.set(n.dn.toLowerCase(), n);
      (m[n.parent.toLowerCase()] ||= []).push(n);
    }
    for (const k of Object.keys(m)) {
      m[k].sort((a, b) => a.name.localeCompare(b.name));
    }
    return { kids: m, byDn: map };
  }, [tree]);

  const selectDn = (dn: string, toggleKids = false) => {
    setSel(dn);
    setQ("");
    setOpen(prev => {
      const next = new Set(prev);
      if (toggleKids && next.has(dn)) next.delete(dn);
      else next.add(dn);
      // Ensure every ancestor node stays expanded so the active node stays visible
      let cur = byDn.get(dn.toLowerCase());
      let guard = 0;
      while (cur && cur.parent && guard++ < 20) {
        const parentNode = byDn.get(cur.parent.toLowerCase());
        if (parentNode) next.add(parentNode.dn);
        cur = parentNode;
      }
      return next;
    });
  };

  if (err) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setN(x => x + 1)}>Retry</button></div>;
  if (!tree) return <Skeleton rows={10} />;

  const expandAll = () => setOpen(new Set([tree.root, ...tree.nodes.map(n => n.dn)]));
  const collapseAll = () => setOpen(new Set([tree.root]));

  const branch = (dn: string, depth: number): JSX.Element[] =>
    (kids[dn.toLowerCase()] || []).map(n => {
      const childCount = kids[n.dn.toLowerCase()]?.length || 0;
      const isOpen = open.has(n.dn);
      return (
        <div key={n.dn}>
          <button
            type="button"
            className={"tnode" + (sel === n.dn ? " on" : "")}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => selectDn(n.dn, childCount > 0 && sel === n.dn)}
            title={n.description || n.dn}
          >
            <span className={"tcaret" + (isOpen ? " open" : "")}>{childCount > 0 ? "▸" : ""}</span>
            <Icon name="folder" size={14} />
            <span className="tname">{n.name}</span>
            {childCount > 0 && <small className="faint" style={{ marginLeft: "auto", fontSize: 11 }}>{childCount}</small>}
          </button>
          {childCount > 0 && isOpen && branch(n.dn, depth + 1)}
        </div>
      );
    });

  const shown = (items || []).filter(it => !q || JSON.stringify(it).toLowerCase().includes(q.toLowerCase()));

  // Build clickable ancestry breadcrumbs from root -> selected DN
  const crumbs: { label: string; dn: string }[] = [{ label: tree.domain, dn: tree.root }];
  if (sel.toLowerCase() !== tree.root.toLowerCase()) {
    const chain: Node[] = [];
    let cur = byDn.get(sel.toLowerCase());
    let guard = 0;
    while (cur && guard++ < 20) {
      chain.unshift(cur);
      cur = byDn.get(cur.parent.toLowerCase());
    }
    for (const c of chain) crumbs.push({ label: c.name, dn: c.dn });
  }
  const parentDn = crumbs.length > 1 ? crumbs[crumbs.length - 2].dn : null;

  return (
    <div className="treewrap">
      <aside className="tree glass">
        <div className="tree-tools">
          <small className="faint" style={{ fontWeight: 700 }}>{tree.nodes.length} folders</small>
          <div className="row-flex" style={{ gap: 4 }}>
            <button type="button" className="btn xs" onClick={expandAll} title="Expand all OUs">Expand</button>
            <button type="button" className="btn xs" onClick={collapseAll} title="Collapse OUs">Collapse</button>
          </div>
        </div>
        <button type="button" className={"tnode root" + (sel === tree.root ? " on" : "")} onClick={() => selectDn(tree.root)}>
          <Icon name="network" size={14} />
          <span className="tname">{tree.domain}</span>
        </button>
        {branch(tree.root, 1)}
      </aside>

      <section className="treelist">
        <div className="toolbar glass" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="tree-crumbs">
            {parentDn && (
              <button type="button" onClick={() => selectDn(parentDn)} title="Go up one folder">
                <Icon name="arrow-left" size={13} /> Up
              </button>
            )}
            {crumbs.map((c, idx) => (
              <button
                key={c.dn}
                type="button"
                className={idx === crumbs.length - 1 ? "cur" : ""}
                onClick={() => selectDn(c.dn)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <span style={{ flex: 1 }} />
          <div className="search2">
            <Icon name="search" size={15} />
            <input placeholder="Filter this OU…" value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <span className="faint">{items ? `${shown.length} objects` : ""}</span>
        </div>

        {!items ? (
          <Skeleton cards={6} />
        ) : shown.length === 0 ? (
          <div className="glass empty">This folder has no matching objects.</div>
        ) : (
          <div className="cards anim-stagger">
            {shown.map(it => (
              <article
                key={it.dn}
                className="card xcard"
                onClick={() => (it.kind === "ou" || it.kind === "container" ? selectDn(it.dn) : onOpen(it))}
              >
                <div className="row">
                  <span className="mdi"><Icon name={KIND_ICON[it.kind] || "folder"} size={20} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <b>{it.display || it.name}</b>
                    <small>{[it.kind, it.sam, it.title, it.description].filter(Boolean).join(" · ")}</small>
                  </div>
                  {it.kind === "user" && (
                    <Badge tone={it.locked ? "crit" : it.disabled ? "warn" : "ok"}>
                      {it.locked ? "Locked" : it.disabled ? "Disabled" : "Active"}
                    </Badge>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
