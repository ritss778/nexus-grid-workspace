// Movable Home cards. The pencil puts Home into an arrange mode: every card gets a handle bar (drag it with a finger or a mouse)
// plus buttons for keyboards (arrows, full width, compact, hide). The card itself never moves in the tree while dragging — a small
// label follows the pointer and a bar shows where it will land — so no card remounts (and refetches) mid-drag.
// Layout = { top, left, right, hidden, compact }; on narrow screens the columns stack, left above right, and dragging still works.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/bits";
import type { HomeLayout } from "../types";
import {
  applyPreset,
  builtin,
  hideCard,
  moveTo,
  normalise,
  PRESETS,
  regionOf,
  sameLayout,
  showCard,
  toggleCompact,
  toggleFullWidth,
  type Col,
  type PresetDef,
  type PresetKey,
  type Region,
  type Target,
} from "./homeLayout";

export {
  applyPreset,
  builtin,
  hideCard,
  moveTo,
  normalise,
  PRESETS,
  regionOf,
  sameLayout,
  showCard,
  toggleCompact,
  toggleFullWidth,
};
export type { Col, PresetDef, PresetKey, Region, Target };
export interface Slot { id: string; label: string; col: Col; show: boolean; node: ReactNode }

function scrollParent(el: HTMLElement | null): HTMLElement | Window {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return window;
}

export function ArrangeGrid({ slots, layout, editing, onChange }: { slots: Slot[]; layout: HomeLayout; editing: boolean; onChange: (l: HomeLayout) => void }) {
  const byId = new Map(slots.map(s => [s.id, s]));
  const regions: Record<Region, Slot[]> = {
    top: (layout.top || []).map(i => byId.get(i)).filter((s): s is Slot => !!s && s.show),
    left: layout.left.map(i => byId.get(i)).filter((s): s is Slot => !!s && s.show),
    right: layout.right.map(i => byId.get(i)).filter((s): s is Slot => !!s && s.show),
  };
  const compactSet = new Set(layout.compact || []);
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const live = useRef<{ y: number; raf: number; target: Target | null }>({ y: 0, raf: 0, target: null });
  const stacked = () => {
    const c = gridRef.current?.querySelectorAll<HTMLElement>(".nxh-cols > .nxh-col");
    return !!c && c.length === 2 && c[0].getBoundingClientRect().left === c[1].getBoundingClientRect().left;
  };

  // where would a card dropped at (x, y) land?
  const hit = (x: number, y: number, id: string): Target | null => {
    const colEls = Array.from(gridRef.current?.querySelectorAll<HTMLElement>("[data-col]") || []);
    if (!colEls.length) return null;
    const dist = (r: DOMRect) => Math.hypot(x < r.left ? r.left - x : x > r.right ? x - r.right : 0, y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);
    const colEl = colEls.reduce((a, b) => (dist(b.getBoundingClientRect()) < dist(a.getBoundingClientRect()) ? b : a));
    const col = colEl.dataset.col as Region;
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
  const cancel = () => {
    live.current.target = null;
    setDrag(null); setTarget(null);
  };
  useEffect(() => {
    if (!editing) {
      live.current.target = null;
      setDrag(null); setTarget(null);
    }
  }, [editing]);

  // arrow-button moves (keyboard and screen-reader friendly); work across all three regions and keep hidden/compact
  const step = (id: string, dir: "up" | "down" | "left" | "right") => {
    const reg: Region = regionOf(layout, id) || "left";
    const vis = regions[reg].map(s => s.id), i = vis.indexOf(id);
    if (dir === "left" || dir === "right") {
      const to: Col = dir === "left" ? "left" : "right";
      if (to !== reg) onChange(moveTo(layout, id, { col: to, before: regions[to][0]?.id || null }));
      return;
    }
    if (dir === "up") {
      if (i > 0) {
        onChange(moveTo(layout, id, { col: reg, before: vis[i - 1] }));
      } else if (reg === "right" && stacked() && regions.left.length) {
        onChange(moveTo(layout, id, { col: "left", before: null }));
      } else if (reg !== "top" && (editing || regions.top.length)) {
        onChange(moveTo(layout, id, { col: "top", before: null }));
      }
      return;
    }
    if (dir === "down") {
      if (i < vis.length - 1) {
        onChange(moveTo(layout, id, { col: reg, before: vis[i + 2] || null }));
      } else if (reg === "top") {
        onChange(moveTo(layout, id, { col: "left", before: regions.left[0]?.id || null }));
      } else if (reg === "left" && stacked()) {
        onChange(moveTo(layout, id, { col: "right", before: regions.right[0]?.id || null }));
      }
    }
  };

  const bar = (col: Region, before: string | null) =>
    drag && target && target.col === col && target.before === before ? <div key={`drop-${col}-${before}`} className="nxa-drop" aria-hidden /> : null;

  const renderSlot = (s: Slot, reg: Region) => {
    const isTop = reg === "top";
    const isCompact = compactSet.has(s.id);
    const swapDir: Col = reg === "left" ? "right" : "left";
    return (
      <Fragment key={s.id}>
        {bar(reg, s.id)}
        <div className={`nxa-slot${editing ? " editing" : ""}${isCompact ? " compact" : ""}${drag?.id === s.id ? " lifted" : ""}`} data-slot={s.id}>
          {editing && (
            <div className="nxa-bar">
              <button
                type="button"
                className="nxa-grip"
                aria-label={`Drag ${s.label}`}
                title="Drag to move"
                onPointerDown={e => start(e, s.id)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={cancel}
              >
                <Icon name="grip" size={16} /><span>{s.label}</span>
              </button>
              <span className="nxa-steps">
                <button
                  type="button"
                  aria-label={`Move ${s.label} up`}
                  title="Move up"
                  onClick={() => step(s.id, "up")}
                >
                  <Icon name="arrow-up" size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${s.label} down`}
                  title="Move down"
                  onClick={() => step(s.id, "down")}
                >
                  <Icon name="arrow-down" size={14} />
                </button>
                <button
                  type="button"
                  className="nxa-side"
                  aria-label={`Move ${s.label} to the ${swapDir} column`}
                  title={`Move to ${swapDir} column`}
                  onClick={() => step(s.id, swapDir)}
                >
                  <Icon name="swap" size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Full width: ${s.label}`}
                  aria-pressed={isTop}
                  className={isTop ? "on" : ""}
                  title={isTop ? "Back to column" : "Full width"}
                  onClick={() => onChange(toggleFullWidth(layout, s.id, s.col))}
                >
                  <Icon name={isTop ? "minimize" : "maximize"} size={14} />
                  <span className="nxa-lbl">Full width</span>
                </button>
                <button
                  type="button"
                  aria-label={`Compact: ${s.label}`}
                  aria-pressed={isCompact}
                  className={isCompact ? "on" : ""}
                  title={isCompact ? "Normal height" : "Compact height"}
                  onClick={() => onChange(toggleCompact(layout, s.id))}
                >
                  <Icon name="list" size={14} />
                  <span className="nxa-lbl">Compact</span>
                </button>
                <button
                  type="button"
                  aria-label={`Hide ${s.label}`}
                  title="Hide card"
                  onClick={() => onChange(hideCard(layout, s.id))}
                >
                  <Icon name="x" size={14} />
                  <span className="nxa-lbl">Hide</span>
                </button>
              </span>
            </div>
          )}
          <div
            className={`nxa-body${isCompact ? " nxa-compact" : ""}`}
            {...(editing ? { inert: "true" as unknown as boolean } : {})}
          >
            {isCompact ? (
              <div className="nxa-compact-scroll" tabIndex={editing ? -1 : 0} aria-label={`${s.label} scrollable content`}>
                {s.node}
              </div>
            ) : s.node}
          </div>
        </div>
      </Fragment>
    );
  };

  const renderCol = (col: Col) => (
    <div className="nxh-col" data-col={col}>
      {regions[col].map(s => renderSlot(s, col))}
      {bar(col, null)}
      {editing && regions[col].length === 0 && <div className="nxa-empty">Drop cards here</div>}
    </div>
  );

  const showTop = editing || regions.top.length > 0;

  return (
    <div ref={gridRef} className={`nxh-grid${editing ? " nxa-editing" : ""}${drag ? " nxa-dragging" : ""}`}>
      {showTop && (
        <div className="nxh-top" data-col="top">
          {regions.top.map(s => renderSlot(s, "top"))}
          {bar("top", null)}
          {editing && regions.top.length === 0 && <div className="nxa-empty">Drop here for full width</div>}
        </div>
      )}
      <div className="nxh-cols">
        {renderCol("left")}
        {renderCol("right")}
      </div>
      {drag && createPortal(<div className="nxa-ghost" style={{ left: drag.x, top: drag.y }}><Icon name="grip" size={14} />{byId.get(drag.id)?.label}</div>, document.body)}
    </div>
  );
}
