// Movable Home cards. The pencil puts Home into an arrange mode: every card gets a handle bar (drag it with a finger or a mouse)
// plus arrow buttons for keyboards. The card itself never moves in the tree while dragging — a small label follows the pointer and
// a bar shows where it will land — so no card remounts (and refetches) mid-drag. Layout = two ordered id lists; on narrow screens
// the columns stack, left above right, and dragging still works across them.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/bits";
import type { HomeLayout } from "../types";

export type Col = "left" | "right";
export interface Slot { id: string; label: string; col: Col; show: boolean; node: ReactNode }
interface Target { col: Col; before: string | null }

/** saved layout + the registry → a complete layout: unknown ids dropped, duplicates removed, new cards appended to their default column */
export function normalise(saved: HomeLayout | null | undefined, slots: Slot[]): HomeLayout {
  const known = new Set(slots.map(s => s.id)), seen = new Set<string>();
  const take = (ids: unknown) => (Array.isArray(ids) ? ids : []).filter((i): i is string => typeof i === "string" && known.has(i) && !seen.has(i) && !!seen.add(i));
  const left = take(saved?.left), right = take(saved?.right);
  // a card the saved layout doesn't know yet (newly added) goes right after its built-in neighbour, not to the bottom
  slots.forEach((s, i) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    const col = s.col === "left" ? left : right;
    const prev = slots.slice(0, i).reverse().find(x => x.col === s.col && col.includes(x.id));
    col.splice(prev ? col.indexOf(prev.id) + 1 : 0, 0, s.id);
  });
  return { left, right };
}

export function builtin(slots: Slot[]): HomeLayout {
  return { left: slots.filter(s => s.col === "left").map(s => s.id), right: slots.filter(s => s.col === "right").map(s => s.id) };
}

export const sameLayout = (a: HomeLayout, b: HomeLayout) => a.left.join() === b.left.join() && a.right.join() === b.right.join();

function moveTo(l: HomeLayout, id: string, t: Target): HomeLayout {
  const next: HomeLayout = { left: l.left.filter(x => x !== id), right: l.right.filter(x => x !== id) };
  const list = next[t.col], at = t.before ? list.indexOf(t.before) : -1;
  if (at < 0) list.push(id); else list.splice(at, 0, id);
  return next;
}

function scrollParent(el: HTMLElement | null): HTMLElement | Window {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return window;
}

export function ArrangeGrid({ slots, layout, editing, onChange }: { slots: Slot[]; layout: HomeLayout; editing: boolean; onChange: (l: HomeLayout) => void }) {
  const byId = new Map(slots.map(s => [s.id, s]));
  const cols: Record<Col, Slot[]> = {
    left: layout.left.map(i => byId.get(i)).filter((s): s is Slot => !!s && s.show),
    right: layout.right.map(i => byId.get(i)).filter((s): s is Slot => !!s && s.show),
  };
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const live = useRef<{ y: number; raf: number; target: Target | null }>({ y: 0, raf: 0, target: null });
  const stacked = () => { const c = gridRef.current?.querySelectorAll<HTMLElement>(".nxh-col"); return !!c && c.length === 2 && c[0].getBoundingClientRect().left === c[1].getBoundingClientRect().left; };

  // where would a card dropped at (x, y) land?
  const hit = (x: number, y: number, id: string): Target | null => {
    const colEls = Array.from(gridRef.current?.querySelectorAll<HTMLElement>(".nxh-col") || []);
    if (!colEls.length) return null;
    const dist = (r: DOMRect) => Math.hypot(x < r.left ? r.left - x : x > r.right ? x - r.right : 0, y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);
    const colEl = colEls.reduce((a, b) => (dist(b.getBoundingClientRect()) < dist(a.getBoundingClientRect()) ? b : a));
    const col = colEl.dataset.col as Col;
    const cards = Array.from(colEl.querySelectorAll<HTMLElement>(":scope > .nxa-slot")).filter(c => c.dataset.slot !== id);
    const after = cards.find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return { col, before: after?.dataset.slot || null };
  };

  // keep the page scrolling while a finger rests near the top or bottom edge
  useEffect(() => {
    if (!drag) return;
    const sp = scrollParent(gridRef.current);
    const tick = () => {
      const y = live.current.y, h = window.innerHeight, edge = 90;
      const dy = y < edge ? -Math.ceil((edge - y) / 6) : y > h - edge ? Math.ceil((y - (h - edge)) / 6) : 0;
      if (dy) sp.scrollBy(0, dy);
      live.current.raf = requestAnimationFrame(tick);
    };
    live.current.raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(live.current.raf);
  }, [drag?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    live.current.y = e.clientY;
    setDrag({ id, x: e.clientX, y: e.clientY });
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    if (!drag) return;
    live.current.y = e.clientY;
    setDrag({ ...drag, x: e.clientX, y: e.clientY });
    const t = hit(e.clientX, e.clientY, drag.id);
    live.current.target = t;
    setTarget(t);
  };
  const end = () => {
    const t = live.current.target;
    if (drag && t) onChange(moveTo(layout, drag.id, t));
    live.current.target = null;
    setDrag(null); setTarget(null);
  };

  // arrow-button moves (keyboard and screen-reader friendly); work on the full lists so hidden cards keep their places
  const step = (id: string, dir: "up" | "down" | "left" | "right") => {
    const col: Col = layout.left.includes(id) ? "left" : "right";
    const vis = cols[col].map(s => s.id), i = vis.indexOf(id);
    if (dir === "left" || dir === "right") {
      const to: Col = dir === "left" ? "left" : "right";
      if (to !== col) onChange(moveTo(layout, id, { col: to, before: cols[to][0]?.id || null }));
      return;
    }
    if (dir === "up" && i > 0) onChange(moveTo(layout, id, { col, before: vis[i - 1] }));
    else if (dir === "down" && i < vis.length - 1) onChange(moveTo(layout, id, { col, before: vis[i + 2] || null }));
    else if (dir === "up" && i === 0 && col === "right" && stacked() && cols.left.length) onChange(moveTo(layout, id, { col: "left", before: null }));
    else if (dir === "down" && i === vis.length - 1 && col === "left" && stacked()) onChange(moveTo(layout, id, { col: "right", before: cols.right[0]?.id || null }));
  };

  const bar = (col: Col, before: string | null) =>
    drag && target && target.col === col && target.before === before ? <div key={`drop-${col}-${before}`} className="nxa-drop" aria-hidden /> : null;

  const render = (col: Col) => (
    <div className="nxh-col" data-col={col}>
      {cols[col].map(s => (
        <Fragment key={s.id}>
        {bar(col, s.id)}
        <div className={`nxa-slot${editing ? " editing" : ""}${drag?.id === s.id ? " lifted" : ""}`} data-slot={s.id}>
          {editing && (
            <div className="nxa-bar">
              <button type="button" className="nxa-grip" aria-label={`Drag ${s.label}`} title="Drag to move"
                onPointerDown={e => start(e, s.id)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
                <Icon name="grip" size={16} /><span>{s.label}</span>
              </button>
              <span className="nxa-steps">
                <button type="button" aria-label={`Move ${s.label} up`} onClick={() => step(s.id, "up")}><Icon name="arrow-up" size={14} /></button>
                <button type="button" aria-label={`Move ${s.label} down`} onClick={() => step(s.id, "down")}><Icon name="arrow-down" size={14} /></button>
                <button type="button" className="nxa-side" aria-label={`Move ${s.label} to the ${col === "left" ? "right" : "left"} column`} onClick={() => step(s.id, col === "left" ? "right" : "left")}><Icon name="swap" size={14} /></button>
              </span>
            </div>
          )}
          <div className="nxa-body" {...(editing ? { inert: "true" as unknown as boolean } : {})}>{s.node}</div>
        </div>
        </Fragment>
      ))}
      {bar(col, null)}
      {editing && cols[col].length === 0 && <div className="nxa-empty">Drop cards here</div>}
    </div>
  );

  return (
    <div ref={gridRef} className={`nxh-grid${editing ? " nxa-editing" : ""}${drag ? " nxa-dragging" : ""}`}>
      {render("left")}
      {render("right")}
      {drag && createPortal(<div className="nxa-ghost" style={{ left: drag.x, top: drag.y }}><Icon name="grip" size={14} />{byId.get(drag.id)?.label}</div>, document.body)}
    </div>
  );
}
