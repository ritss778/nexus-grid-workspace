// Pure Home layout logic: normalisation, presets, and immutable moves across top / left / right / hidden / compact.
import type { HomeLayout } from "../types";

export type Col = "left" | "right";
export type Region = "top" | "left" | "right";
export type PresetKey = "standard" | "my-day" | "manager" | "operations";
export interface SlotLike { id: string; col: Col }
export interface Target { col: Region; before: string | null }

export interface PresetDef {
  key: PresetKey;
  label: string;
  staffOnly?: boolean;
  top?: string[];
  left?: string[];
  right?: string[];
}

export const PRESETS: PresetDef[] = [
  { key: "standard", label: "Standard" },
  {
    key: "my-day",
    label: "My day",
    top: [],
    left: ["your-day", "my-tasks", "wf", "trips"],
    right: ["attendance", "my-hr", "focus-notes", "quick-links"],
  },
  {
    key: "manager",
    label: "Manager",
    top: ["wf"],
    left: ["your-day", "requests", "my-tasks"],
    right: ["expiry", "pulse", "my-hr", "quick-links"],
  },
  {
    key: "operations",
    label: "Operations",
    staffOnly: true,
    top: ["alerts"],
    left: ["desk", "requests", "my-tasks"],
    right: ["consoles", "stores", "expiry", "quick-links"],
  },
];

function uniqStrings(ids: unknown, known: Set<string>, seen: Set<string>): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id === "string" && known.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** saved layout + the registry → a complete layout:
 *  - unknown ids dropped
 *  - no id in two regions
 *  - an id in hidden is not in any region
 *  - a newly added card (unknown to the saved layout) still appears after its built-in neighbour
 *  - old saved layouts without top/hidden/compact keep working exactly as before */
export function normalise(saved: HomeLayout | null | undefined, slots: SlotLike[]): HomeLayout {
  const known = new Set(slots.map(s => s.id));
  const hiddenSeen = new Set<string>();
  const hidden = uniqStrings(saved?.hidden, known, hiddenSeen);

  // Anything in hidden must not appear in any region.
  const seen = new Set<string>(hidden);
  const top = uniqStrings(saved?.top, known, seen);
  const left = uniqStrings(saved?.left, known, seen);
  const right = uniqStrings(saved?.right, known, seen);

  // A card the saved layout doesn't know yet (newly added) goes right after its built-in neighbour, not to the bottom.
  slots.forEach((s, i) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    const col = s.col === "left" ? left : right;
    const prev = slots.slice(0, i).reverse().find(x => x.col === s.col && col.includes(x.id));
    col.splice(prev ? col.indexOf(prev.id) + 1 : 0, 0, s.id);
  });

  const compactSeen = new Set<string>();
  const compact = uniqStrings(saved?.compact, known, compactSeen);

  return { top, left, right, hidden, compact };
}

export function builtin(slots: SlotLike[]): HomeLayout {
  return {
    top: [],
    left: slots.filter(s => s.col === "left").map(s => s.id),
    right: slots.filter(s => s.col === "right").map(s => s.id),
    hidden: [],
    compact: [],
  };
}

const sameList = (a?: string[], b?: string[]) => (a || []).join() === (b || []).join();
const sameSet = (a?: string[], b?: string[]) => [...(a || [])].sort().join() === [...(b || [])].sort().join();

export function sameLayout(a: HomeLayout, b: HomeLayout): boolean {
  return (
    sameList(a.top, b.top) &&
    sameList(a.left, b.left) &&
    sameList(a.right, b.right) &&
    sameSet(a.hidden, b.hidden) &&
    sameSet(a.compact, b.compact)
  );
}

export function regionOf(l: HomeLayout, id: string): Region | null {
  if ((l.top || []).includes(id)) return "top";
  if (l.left.includes(id)) return "left";
  if (l.right.includes(id)) return "right";
  return null;
}

/** Moves id into target region before target.before (or end if null). Keeps hidden and compact intact. */
export function moveTo(l: HomeLayout, id: string, t: Target): HomeLayout {
  const next: HomeLayout = {
    top: (l.top || []).filter(x => x !== id),
    left: l.left.filter(x => x !== id),
    right: l.right.filter(x => x !== id),
    hidden: [...(l.hidden || [])],
    compact: [...(l.compact || [])],
  };
  const list = next[t.col] || (next[t.col] = []);
  const at = t.before ? list.indexOf(t.before) : -1;
  if (at < 0) list.push(id);
  else list.splice(at, 0, id);
  return next;
}

/** Moves a card to full width (top) or back to its built-in column. */
export function toggleFullWidth(l: HomeLayout, id: string, builtinCol: Col): HomeLayout {
  if ((l.top || []).includes(id)) {
    return moveTo(l, id, { col: builtinCol, before: l[builtinCol][0] || null });
  }
  return moveTo(l, id, { col: "top", before: null });
}

/** Removes a card from all regions and adds it to hidden. */
export function hideCard(l: HomeLayout, id: string): HomeLayout {
  const hidden = l.hidden || [];
  return {
    top: (l.top || []).filter(x => x !== id),
    left: l.left.filter(x => x !== id),
    right: l.right.filter(x => x !== id),
    hidden: hidden.includes(id) ? [...hidden] : [...hidden, id],
    compact: [...(l.compact || [])],
  };
}

/** Restores a hidden card to the end of its built-in column. */
export function showCard(l: HomeLayout, id: string, builtinCol: Col): HomeLayout {
  const next: HomeLayout = {
    top: [...(l.top || [])],
    left: [...l.left],
    right: [...l.right],
    hidden: (l.hidden || []).filter(x => x !== id),
    compact: [...(l.compact || [])],
  };
  if (regionOf(next, id) === null) {
    next[builtinCol].push(id);
  }
  return next;
}

/** Toggles whether a card is shown at a compact fixed height with its own scroll area. */
export function toggleCompact(l: HomeLayout, id: string): HomeLayout {
  const cur = l.compact || [];
  const compact = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
  return {
    top: [...(l.top || [])],
    left: [...l.left],
    right: [...l.right],
    hidden: [...(l.hidden || [])],
    compact,
  };
}

/** Builds a draft layout from a preset. Any slot not named by the preset goes to hidden so nothing is silently lost. */
export function applyPreset(key: PresetKey, slots: SlotLike[]): HomeLayout {
  if (key === "standard") return builtin(slots);
  const def = PRESETS.find(p => p.key === key);
  if (!def) return builtin(slots);
  const known = new Set(slots.map(s => s.id));
  const seen = new Set<string>();
  const top = uniqStrings(def.top, known, seen);
  const left = uniqStrings(def.left, known, seen);
  const right = uniqStrings(def.right, known, seen);
  const hidden = slots.map(s => s.id).filter(id => !seen.has(id));
  return { top, left, right, hidden, compact: [] };
}
