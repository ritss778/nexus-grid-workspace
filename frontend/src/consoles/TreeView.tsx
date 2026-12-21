// Active Directory as an interactive OU Tree: hierarchy on the left with breadcrumb & ancestry expansion, objects on the right.
// 20 Dec 2026: drag & drop (users, groups, computers, OUs -> any OU), multi-select (Ctrl/Shift-click), own right-click menu
// (marked data-native-menu so the dashboard's global menu stays out), "Move to…" picker for phones (long-press = right-click).
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton, uiConfirm, uiPrompt } from "../components/ui";
import { useApp } from "../store";
import type { Item } from "./types";
const PasswordReset = lazy(() => import("./ADTools").then(m => ({ default: m.PasswordReset })));
type MI = { label?: string; icon?: string; run?: () => void; danger?: boolean; off?: boolean; sep?: boolean };
const DT = "application/x-nexus-ad";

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
  const [ln, setLn] = useState(0);
  const { toast } = useApp();
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string>("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MI[] } | null>(null);
  const [over, setOver] = useState("");
  const [dragging, setDragging] = useState(false);
  const [moveDlg, setMoveDlg] = useState<string[] | null>(null);
  const [pw, setPw] = useState<Item | null>(null);
  const hoverT = useRef<number>(0);

  useEffect(() => {
    let alive = true;
    setErr("");
    call<{ root: string; domain: string; nodes: Node[] }>("GET", "tree")
      .then(t => {
        if (!alive) return;
        setTree(t);
        setSel(cur => (cur && (cur.toLowerCase() === t.root.toLowerCase() || t.nodes.some(x => x.dn.toLowerCase() === cur.toLowerCase())) ? cur : t.root));
        setOpen(prev => (prev.size ? prev : new Set([t.root])));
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
  }, [sel, call, ln]);
  useEffect(() => { setPick(new Set()); }, [sel]);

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

  const shown = (items || []).filter(it => !q || JSON.stringify(it).toLowerCase().includes(q.toLowerCase()));
  const nameOf = (dn: string) => (dn.match(/^[A-Za-z]+=((?:\\.|[^,])*)/)?.[1] || dn).replace(/\\(.)/g, "$1");
  const parentOf = (dn: string) => dn.replace(/^(?:\\.|[^,])*,/, "");
  const refresh = (treeToo = true) => { if (treeToo) setN(x => x + 1); setLn(x => x + 1); };
  const fail = (e: unknown) => toast((e as Error)?.message || "That didn't work.");
  const isOuKind = (k?: string) => k === "ou" || k === "container";
  const asItem = (nd: Node): Item => ({ dn: nd.dn, kind: "ou", name: nd.name, description: nd.description } as Item);

  const doMove = async (dns: string[], target: string) => {
    dns = dns.filter(d => d.toLowerCase() !== target.toLowerCase() && parentOf(d).toLowerCase() !== target.toLowerCase());
    if (dns.some(d => target.toLowerCase().endsWith("," + d.toLowerCase()))) { toast("A folder can't go inside itself."); return; }
    if (!dns.length) { toast("Already in that folder."); return; }
    const what = dns.length === 1 ? `"${nameOf(dns[0])}"` : `${dns.length} items`;
    if (!(await uiConfirm({ title: "Move in Active Directory", text: `Move ${what} to "${nameOf(target)}"? Group policies of the new folder will apply.`, confirmLabel: "Move" }))) return;
    try {
      const r = await call<{ dns: string[]; message?: string }>("POST", "move", { dns, target } as unknown as Item);
      toast(r.message || `Moved ${what} to ${nameOf(target)}.`);
      setPick(new Set());
      const movedOu = dns.some(d => /^OU=/i.test(d));
      if (movedOu && dns.some(d => sel.toLowerCase().endsWith(d.toLowerCase()))) setSel(target);
      refresh(true);
    } catch (e) { fail(e); }
  };
  const doRename = async (it: Item) => {
    const old = String(it.name || nameOf(it.dn));
    const nn = await uiPrompt({ title: "Rename", label: `New name for "${old}"`, defaultValue: old, confirmLabel: "Rename" });
    if (!nn || nn.trim() === old) return;
    const route = it.kind === "group" ? "group/update" : isOuKind(it.kind) ? "ou/update" : "user/update";
    try {
      const r = await call<{ dn: string }>("POST", route, { dn: it.dn, rename: nn.trim() } as unknown as Item);
      toast(`Renamed to ${nn.trim()}.`);
      if (isOuKind(it.kind) && sel.toLowerCase().endsWith(it.dn.toLowerCase())) setSel(sel.slice(0, sel.length - it.dn.length) + r.dn);
      refresh(isOuKind(it.kind));
    } catch (e) { fail(e); }
  };
  const doNewOu = async (parent: string) => {
    const nm = await uiPrompt({ title: "New OU", label: `Inside "${parent === tree?.root ? tree?.domain : nameOf(parent)}"`, placeholder: "Folder name", confirmLabel: "Create" });
    if (!nm?.trim()) return;
    try { const r = await call<{ dn: string }>("POST", "ou/create", { parent, name: nm.trim() } as unknown as Item); toast(`Created ${nm.trim()}.`); setOpen(o => new Set([...o, parent])); refresh(true); setSel(r.dn); }
    catch (e) { fail(e); }
  };
  const doEnable = async (it: Item, en: boolean) => {
    if (!en && !(await uiConfirm({ title: "Disable account", text: `Disable ${it.display || it.name}? They can't sign in until enabled again.`, danger: true, confirmLabel: "Disable" }))) return;
    try { await call("POST", "user/enable", { dn: it.dn, enabled: en } as unknown as Item); toast(`${it.display || it.name} ${en ? "enabled" : "disabled"}.`); refresh(false); } catch (e) { fail(e); }
  };
  const doUnlock = async (it: Item) => { try { await call("POST", "user/unlock", { dn: it.dn } as unknown as Item); toast(`${it.display || it.name} unlocked.`); refresh(false); } catch (e) { fail(e); } };
  const doDelete = async (it: Item) => {
    const nm = nameOf(it.dn);
    const typed = await uiPrompt({ title: `Delete ${it.kind}`, label: `This can't be undone here. Type "${nm}" to confirm.`, placeholder: nm, confirmLabel: "Delete" });
    if (typed == null) return;
    try { await call("POST", "delete", { dn: it.dn, confirm: typed } as unknown as Item); toast(`Deleted ${nm}.`); if (sel.toLowerCase().endsWith(it.dn.toLowerCase())) setSel(parentOf(it.dn)); refresh(isOuKind(it.kind)); } catch (e) { fail(e); }
  };
  const copy = (t: string, what: string) => { navigator.clipboard?.writeText(t).then(() => toast(`${what} copied.`), () => toast("Couldn't copy.")); };

  const itemMenu = (it: Item): MI[] => {
    const many = pick.size > 1 && pick.has(it.dn) ? [...pick] : null;
    if (many) return [
      { label: `Move ${many.length} items to…`, icon: "folder", run: () => setMoveDlg(many) },
      { label: "Clear selection", icon: "x", run: () => setPick(new Set()) }];
    const ou = isOuKind(it.kind), root = it.dn === tree?.root;
    const m: MI[] = [];
    if (ou) m.push({ label: "Open", icon: "folder", run: () => selectDn(it.dn) }, { label: "New OU inside…", icon: "plus", run: () => doNewOu(it.dn) });
    else m.push({ label: "Open details", icon: "external", run: () => onOpen(it) });
    if (it.kind === "user") {
      m.push({ sep: true }, { label: "Reset password…", icon: "key", run: () => setPw(it) });
      if (it.locked) m.push({ label: "Unlock", icon: "unlock", run: () => doUnlock(it) });
      m.push(it.disabled ? { label: "Enable account", icon: "check", run: () => doEnable(it, true) } : { label: "Disable account", icon: "lock", run: () => doEnable(it, false) });
    }
    if (!root) {
      m.push({ sep: true });
      if (it.kind !== "computer" && it.kind !== "contact") m.push({ label: "Rename…", icon: "pencil", run: () => doRename(it) });
      m.push({ label: "Move to…", icon: "folder", run: () => setMoveDlg([it.dn]) });
    }
    m.push({ sep: true });
    if (it.sam) m.push({ label: "Copy username", icon: "copy", run: () => copy(String(it.sam), "Username") });
    m.push({ label: "Copy path (DN)", icon: "copy", run: () => copy(it.dn, "Path") });
    if (ou) m.push({ label: "Expand all below", icon: "chevron-down", run: () => setOpen(o => new Set([...o, it.dn, ...(tree?.nodes || []).filter(x => x.dn.toLowerCase().endsWith("," + it.dn.toLowerCase())).map(x => x.dn)])) });
    if (!root && it.kind !== "container") m.push({ sep: true }, { label: "Delete…", icon: "trash", danger: true, run: () => doDelete(it) });
    return m;
  };
  const openMenu = (e: React.MouseEvent, items: MI[]) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, items }); };
  const areaMenu = (e: React.MouseEvent) => openMenu(e, [
    { label: "New OU here…", icon: "plus", run: () => doNewOu(sel) },
    { label: "Refresh", icon: "refresh", run: () => refresh(true) },
    { sep: true },
    { label: "Select all", icon: "check", off: !shown.length, run: () => setPick(new Set(shown.map(x => x.dn))) },
    { label: pick.size ? `Move ${pick.size} selected to…` : "Move selected to…", icon: "folder", off: !pick.size, run: () => setMoveDlg([...pick]) },
    { sep: true },
    { label: "Expand all folders", icon: "chevron-down", run: () => tree && setOpen(new Set([tree.root, ...tree.nodes.map(x => x.dn)])) },
    { label: "Collapse folders", icon: "arrow-up", run: () => tree && setOpen(new Set([tree.root])) }]);

  // ---- drag & drop
  const dragStart = (e: React.DragEvent, dn: string) => {
    const dns = pick.has(dn) ? [...pick] : [dn];
    e.dataTransfer.setData(DT, JSON.stringify(dns)); e.dataTransfer.setData("text/plain", dns.map(nameOf).join(", "));
    e.dataTransfer.effectAllowed = "move"; setDragging(true);
  };
  const dragEnd = () => { setDragging(false); setOver(""); window.clearTimeout(hoverT.current); };
  const dropProps = (dn: string, expandable = false) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DT)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      if (over !== dn) { setOver(dn); window.clearTimeout(hoverT.current); if (expandable) hoverT.current = window.setTimeout(() => setOpen(o => new Set([...o, dn])), 700); }
    },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as globalThis.Node)) { setOver(o => (o === dn ? "" : o)); window.clearTimeout(hoverT.current); } },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); e.stopPropagation(); const raw = e.dataTransfer.getData(DT); dragEnd();
      try { const dns = JSON.parse(raw) as string[]; if (Array.isArray(dns) && dns.length) doMove(dns, dn); } catch { /* not ours */ }
    },
  });
  const cardClick = (e: React.MouseEvent, it: Item) => {
    if (e.ctrlKey || e.metaKey) { setPick(p => { const x = new Set(p); x.has(it.dn) ? x.delete(it.dn) : x.add(it.dn); return x; }); setAnchor(it.dn); return; }
    if (e.shiftKey && anchor) {
      const a = shown.findIndex(x => x.dn === anchor), b = shown.findIndex(x => x.dn === it.dn);
      if (a >= 0 && b >= 0) { setPick(new Set(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map(x => x.dn))); return; }
    }
    if (pick.size) { setPick(new Set()); }
    if (isOuKind(it.kind)) selectDn(it.dn); else onOpen(it);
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
            className={"tnode" + (sel === n.dn ? " on" : "") + (over === n.dn ? " drop" : "")}
            style={{ paddingLeft: 8 + depth * 14 }}
            draggable
            onDragStart={e => dragStart(e, n.dn)} onDragEnd={dragEnd}
            {...dropProps(n.dn, childCount > 0)}
            onContextMenu={e => openMenu(e, itemMenu(asItem(n)))}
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
    <div className={"treewrap" + (dragging ? " dragging" : "")} data-native-menu onContextMenu={areaMenu}>
      <aside className="tree glass">
        <div className="tree-tools">
          <small className="faint" style={{ fontWeight: 700 }}>{tree.nodes.length} folders</small>
          <div className="row-flex" style={{ gap: 4 }}>
            <button type="button" className="btn xs" onClick={expandAll} title="Expand all OUs">Expand</button>
            <button type="button" className="btn xs" onClick={collapseAll} title="Collapse OUs">Collapse</button>
          </div>
        </div>
        <button type="button" className={"tnode root" + (sel === tree.root ? " on" : "") + (over === tree.root ? " drop" : "")} onClick={() => selectDn(tree.root)}
          {...dropProps(tree.root)} onContextMenu={e => openMenu(e, [{ label: "New OU here…", icon: "plus", run: () => doNewOu(tree.root) }, { label: "Refresh", icon: "refresh", run: () => refresh(true) }, { label: "Copy path (DN)", icon: "copy", run: () => copy(tree.root, "Path") }])}>
          <Icon name="network" size={14} />
          <span className="tname">{tree.domain}</span>
        </button>
        {branch(tree.root, 1)}
      </aside>

      <section className="treelist">
        <div className="toolbar glass" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="tree-crumbs">
            {parentDn && (
              <button type="button" onClick={() => selectDn(parentDn)} title="Go up one folder (drop here to move up)" className={over === "up:" + parentDn ? "drop" : ""}
                onDragOver={e => { if (e.dataTransfer.types.includes(DT)) { e.preventDefault(); setOver("up:" + parentDn); } }} onDrop={dropProps(parentDn).onDrop}>
                <Icon name="arrow-left" size={13} /> Up
              </button>
            )}
            {crumbs.map((c, idx) => (
              <button
                key={c.dn}
                type="button"
                className={(idx === crumbs.length - 1 ? "cur" : "") + (over === c.dn ? " drop" : "")}
                {...dropProps(c.dn)}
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
          {pick.size > 0 && <span className="dtree-selbar">
            <b>{pick.size} selected</b>
            <button type="button" className="btn xs primary" onClick={() => setMoveDlg([...pick])}><Icon name="folder" size={13} />Move to…</button>
            <button type="button" className="btn xs" onClick={() => setPick(new Set())}>Clear</button>
          </span>}
        </div>

        {!items ? (
          <Skeleton cards={6} />
        ) : shown.length === 0 ? (
          <div className="glass empty">This folder has no matching objects.</div>
        ) : (
          <div className="cards dtree-cards">
            {shown.map(it => (
              <article
                key={it.dn}
                className={"card xcard dtree-card" + (pick.has(it.dn) ? " picked" : "") + (over === it.dn ? " drop" : "")}
                draggable
                onDragStart={e => dragStart(e, it.dn)} onDragEnd={dragEnd}
                {...(isOuKind(it.kind) ? dropProps(it.dn) : {})}
                onContextMenu={e => openMenu(e, itemMenu(it))}
                onClick={e => cardClick(e, it)}
              >
                <div className="row">
                  <span className="mdi" onClick={e => { e.stopPropagation(); setPick(p => { const x = new Set(p); x.has(it.dn) ? x.delete(it.dn) : x.add(it.dn); return x; }); setAnchor(it.dn); }} title="Select">{pick.has(it.dn) ? <Icon name="check" size={20} /> : <Icon name={KIND_ICON[it.kind] || "folder"} size={20} />}</span>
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
      <p className="faint dtree-hint">Tip: drag people, groups, computers or folders onto a folder to move them. Right-click (long-press on a phone) for more. Ctrl/Shift-click or tap the icon to select several.</p>
      {menu && createPortal(<AdMenu {...menu} onClose={() => setMenu(null)} />, document.body)}
      {moveDlg && tree && <MovePicker tree={tree} kids={kids} dns={moveDlg} start={sel} nameOf={nameOf} onClose={() => setMoveDlg(null)} onPick={t => { const d = moveDlg; setMoveDlg(null); doMove(d, t); }} />}
      {pw && <Suspense fallback={null}><PasswordReset call={call as never} user={pw} onClose={() => setPw(null)} onDone={() => refresh(false)} /></Suspense>}
    </div>
  );
}

function AdMenu({ x, y, items, onClose }: { x: number; y: number; items: MI[]; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [hi, setHi] = useState(-1);
  useLayoutEffect(() => {
    const r = el.current!.getBoundingClientRect();
    setPos({ x: x + r.width > innerWidth - 6 ? Math.max(6, x - r.width) : x, y: y + r.height > innerHeight - 6 ? Math.max(6, innerHeight - r.height - 6) : y });
  }, [x, y]);
  useEffect(() => {
    const live = items.map((it, i) => (it.sep || it.off ? -1 : i)).filter(i => i >= 0);
    const down = (e: Event) => { if (!el.current?.contains(e.target as globalThis.Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const p = live.indexOf(hi); setHi(live[(p + (e.key === "ArrowDown" ? 1 : -1) + live.length) % live.length]); }
      else if (e.key === "Enter" && hi >= 0) { e.preventDefault(); onClose(); items[hi].run?.(); }
    };
    const shut = () => onClose();
    document.addEventListener("mousedown", down, true); document.addEventListener("touchstart", down, true); document.addEventListener("keydown", key, true);
    addEventListener("resize", shut); addEventListener("scroll", shut, true); addEventListener("blur", shut);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("touchstart", down, true); document.removeEventListener("keydown", key, true); removeEventListener("resize", shut); removeEventListener("scroll", shut, true); removeEventListener("blur", shut); };
  }, [items, hi, onClose]);
  return (
    <div ref={el} className="ga-ctx dtree-ctx" role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) => it.sep ? <hr key={i} /> : (
        <div key={i} role="menuitem" aria-disabled={it.off} className={`ci${it.off ? " off" : ""}${it.danger ? " bad" : ""}${hi === i ? " on" : ""}`}
          onMouseEnter={() => setHi(i)} onClick={() => { if (it.off) return; onClose(); it.run?.(); }}>
          <span className="ic">{it.icon && <Icon name={it.icon} size={15} />}</span><span className="tx">{it.label}</span>
        </div>))}
    </div>
  );
}

function MovePicker({ tree, kids, dns, start, nameOf, onClose, onPick }: { tree: { root: string; domain: string; nodes: Node[] }; kids: Record<string, Node[]>; dns: string[]; start: string; nameOf: (dn: string) => string; onClose: () => void; onPick: (dn: string) => void }) {
  const [q, setQ] = useState("");
  const [t, setT] = useState(start);
  const bad = (dn: string) => dns.some(d => dn.toLowerCase() === d.toLowerCase() || dn.toLowerCase().endsWith("," + d.toLowerCase()));
  const rows: { dn: string; name: string; depth: number }[] = [];
  const walk = (dn: string, depth: number) => { for (const k of kids[dn.toLowerCase()] || []) { if (!bad(k.dn)) { rows.push({ dn: k.dn, name: k.name, depth }); walk(k.dn, depth + 1); } } };
  walk(tree.root, 1);
  const ql = q.trim().toLowerCase();
  const list = [{ dn: tree.root, name: tree.domain, depth: 0 }, ...rows].filter(r => !ql || r.name.toLowerCase().includes(ql) || r.dn.toLowerCase().includes(ql));
  return (
    <Modal title={`Move ${dns.length === 1 ? `"${nameOf(dns[0])}"` : `${dns.length} items`} to…`} onClose={onClose} width={480}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!t} onClick={() => onPick(t)}>Move here</button></>}>
      <div className="search2" style={{ marginBottom: 8 }}><Icon name="search" size={14} /><input autoFocus placeholder="Find a folder…" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="dtree-pick">{list.map(r => (
        <button key={r.dn} type="button" className={"tnode" + (t === r.dn ? " on" : "")} style={{ paddingLeft: 8 + (ql ? 0 : r.depth * 14) }} onClick={() => setT(r.dn)} onDoubleClick={() => onPick(r.dn)} title={r.dn}>
          <Icon name={r.depth ? "folder" : "network"} size={14} /><span className="tname">{r.name}</span>
          {ql && <small className="faint" style={{ marginLeft: "auto", fontSize: 11 }}>{r.dn.split(",").slice(1, 3).map(x => x.replace(/^\w+=/, "")).join(" › ")}</small>}
        </button>))}</div>
    </Modal>
  );
}