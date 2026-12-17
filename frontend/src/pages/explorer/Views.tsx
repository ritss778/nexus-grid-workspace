import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type TouchEvent,
} from "react";
import { Icon } from "../../components/bits";
import {
  ICON_META,
  TAG_COLOURS,
  archiveFileUrl,
  extOf,
  fileUrl,
  formatSize,
  formatWhen,
  isImageName,
  jget,
  join,
  kindOf,
  tagKey,
  type Entry,
  type FolderSizeInfo,
  type GroupBy,
  type Pane,
  type SortKey,
  type ViewMode,
} from "./types";

export type RenderRow =
  | { kind: "group"; id: string; label: string; count: number }
  | { kind: "item"; id: string; entry: Entry };

export function buildGroupedRows(list: Entry[], groupBy: GroupBy): RenderRow[] {
  if (groupBy === "none") {
    return list.map((entry) => ({
      kind: "item",
      id: entry.vPath ?? entry.archiveEntry ?? entry.rel ?? entry.name,
      entry,
    }));
  }

  const now = Date.now() / 1000;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todaySec = startOfToday.getTime() / 1000;
  const yesterdaySec = todaySec - 86400;
  const weekSec = todaySec - 6 * 86400;

  const bucketOf = (e: Entry): string => {
    if (groupBy === "type") {
      if (e.dir) return "Folders";
      const k = kindOf(e);
      if (k === "image") return "Images";
      if (k === "video") return "Videos";
      if (k === "audio") return "Audio";
      if (k === "pdf") return "PDF Documents";
      if (k === "archive") return "Archives";
      if (k === "text") return "Text & Code";
      return "Other Files";
    }
    if (groupBy === "date") {
      if (!e.mtime || e.mtime > now + 86400) return "Earlier";
      if (e.mtime >= todaySec) return "Today";
      if (e.mtime >= yesterdaySec) return "Yesterday";
      if (e.mtime >= weekSec) return "This week";
      return "Earlier";
    }
    // size
    if (e.dir) return "Folders";
    if (e.size === 0) return "Empty (0 B)";
    if (e.size < 100 * 1024) return "Small (< 100 KB)";
    if (e.size < 10 * 1024 * 1024) return "Medium (100 KB – 10 MB)";
    if (e.size < 1024 * 1024 * 1024) return "Large (10 MB – 1 GB)";
    return "Huge (> 1 GB)";
  };

  const orderMap: Record<GroupBy, string[]> = {
    none: [],
    type: ["Folders", "Images", "Videos", "Audio", "PDF Documents", "Text & Code", "Archives", "Other Files"],
    date: ["Today", "Yesterday", "This week", "Earlier"],
    size: ["Folders", "Empty (0 B)", "Small (< 100 KB)", "Medium (100 KB – 10 MB)", "Large (10 MB – 1 GB)", "Huge (> 1 GB)"],
  };

  const buckets = new Map<string, Entry[]>();
  for (const e of list) {
    const b = bucketOf(e);
    if (!buckets.has(b)) buckets.set(b, []);
    buckets.get(b)!.push(e);
  }

  const out: RenderRow[] = [];
  for (const label of orderMap[groupBy]) {
    const arr = buckets.get(label);
    if (!arr?.length) continue;
    out.push({ kind: "group", id: `grp:${label}`, label, count: arr.length });
    for (const entry of arr) {
      out.push({
        kind: "item",
        id: entry.vPath ?? entry.archiveEntry ?? entry.rel ?? entry.name,
        entry,
      });
    }
  }
  return out;
}

export interface PaneViewProps {
  paneIndex: number;
  pane: Pane;
  list: Entry[];
  view: ViewMode;
  groupBy: GroupBy;
  sort: [SortKey, boolean];
  onSort: (k: SortKey) => void;
  tags: Record<string, string>;
  folderSizes: Record<string, FolderSizeInfo>;
  clip: { op: "cut" | "copy"; place: string; paths: string[] } | null;
  dropOn: string;
  pathOf: (e: Entry) => string;
  itemKey: (e: Entry) => string;
  onClickItem: (e: Entry, ev: MouseEvent) => void;
  onOpenItem: (e: Entry) => void;
  onContextItem: (e: Entry | null, ev: MouseEvent | { clientX: number; clientY: number; preventDefault: () => void }) => void;
  onDragStartItem: (e: Entry, ev: DragEvent) => void;
  onDragOverKey: (key: string) => (ev: DragEvent) => void;
  onDropTarget: (target: string | null, ev: DragEvent) => void;
  touchProps: (e: Entry | null) => {
    onTouchStart: (ev: TouchEvent) => void;
    onTouchEnd: () => void;
    onTouchMove: () => void;
  };
  onGoFolder: (place: string, path: string) => void;
  onSelectByKey: (key: string) => void;
  onClearSel: () => void;
  placesMap: Map<string, string>;
}

const tagHex = (c?: string) => TAG_COLOURS.find((t) => t.id === c)?.hex;

export function PaneContentView(props: PaneViewProps) {
  const { view } = props;
  if (view === "details") return <DetailsVirtualView {...props} />;
  if (view === "grid") return <GridVirtualView {...props} />;
  if (view === "list") return <CompactVirtualView {...props} />;
  if (view === "columns") return <MillerColumnsView {...props} />;
  return <PhotosJustifiedView {...props} />;
}

/* ------------------------------------------------------------------ 1. Details View (Virtual List) */
const DETAIL_ROW_H = 34;
const GROUP_ROW_H = 28;

function DetailsVirtualView(p: PaneViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(520);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h) setViewH(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo(() => buildGroupedRows(p.list, p.groupBy), [p.list, p.groupBy]);

  const { offsets, totalH } = useMemo(() => {
    const offs = new Int32Array(rows.length + 1);
    let y = 0;
    for (let i = 0; i < rows.length; i++) {
      offs[i] = y;
      y += rows[i].kind === "group" ? GROUP_ROW_H : DETAIL_ROW_H;
    }
    offs[rows.length] = y;
    return { offsets: offs, totalH: y };
  }, [rows]);

  const { start, end } = useMemo(() => {
    if (!rows.length) return { start: 0, end: 0 };
    const top = Math.max(0, scrollTop - 340);
    const bot = scrollTop + viewH + 340;
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= top) lo = mid + 1;
      else hi = mid;
    }
    const s = lo;
    let e = s;
    while (e < rows.length && offsets[e] < bot) e++;
    return { start: s, end: e };
  }, [rows.length, offsets, scrollTop, viewH]);

  const cols: [SortKey, string][] = [
    ["name", "Name"],
    ["size", "Size"],
    ["type", "Type"],
    ["mtime", "Modified"],
    ["tag", "Tag"],
  ];

  const isTagsView = p.pane.special?.kind === "tags";

  return (
    <div
      ref={scrollRef}
      className="rf-det-wrap"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onClick={(e) => {
        if (e.target === e.currentTarget) p.onClearSel();
      }}
    >
      <div className="rf-det-head">
        {cols.map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            className={"rf-det-th " + k + (p.sort[0] === k ? " on" : "")}
            onClick={() => p.onSort(k)}
          >
            <span>{lbl}</span>
            {p.sort[0] === k && <em>{p.sort[1] ? "▲" : "▼"}</em>}
          </button>
        ))}
        <span className="rf-det-th act" />
      </div>

      <div
        className="rf-det-canvas"
        style={{ height: totalH }}
        onClick={(e) => {
          if (e.target === e.currentTarget) p.onClearSel();
        }}
      >
        {rows.slice(start, end).map((row, idx) => {
          const absIdx = start + idx;
          const top = offsets[absIdx];
          if (row.kind === "group") {
            return (
              <div key={row.id} className="rf-grp-hdr" style={{ top, height: GROUP_ROW_H }}>
                <span>{row.label}</span>
                <small>{row.count}</small>
              </div>
            );
          }

          const e = row.entry;
          const k = p.itemKey(e);
          const full = p.pathOf(e);
          const itemPlace = e.vPlace || p.pane.place;
          const itemPath = e.vPath ?? full;
          const tCol = !p.pane.archive ? p.tags[tagKey(itemPlace, itemPath)] : undefined;
          const tHex = tagHex(tCol);
          const du = e.dir && !p.pane.archive ? p.folderSizes[tagKey(itemPlace, itemPath)] : undefined;
          const [ic, col] = ICON_META[kindOf(e)];
          const isCut =
            p.clip?.op === "cut" && p.clip.place === itemPlace && p.clip.paths.includes(itemPath);
          const isDrop = p.dropOn === `i${p.paneIndex}:${k}`;

          return (
            <div
              key={row.id}
              data-rf-key={k}
              style={{ top, height: DETAIL_ROW_H }}
              className={
                "rf-det-row rf-it" +
                (p.pane.sel.has(k) ? " sel" : "") +
                (isCut ? " cut" : "") +
                (isDrop ? " drop" : "")
              }
              draggable={!p.pane.archive && !p.pane.special}
              onDragStart={(ev) => p.onDragStartItem(e, ev)}
              onClick={(ev) => p.onClickItem(e, ev)}
              onDoubleClick={() => p.onOpenItem(e)}
              onContextMenu={(ev) => p.onContextItem(e, ev)}
              {...(e.dir && !p.pane.archive && !p.pane.special
                ? {
                    onDragOver: p.onDragOverKey(`i${p.paneIndex}:${k}`),
                    onDrop: (ev: DragEvent) => p.onDropTarget(full, ev),
                  }
                : {})}
              {...p.touchProps(e)}
            >
              <div className="rf-det-cell name">
                <span className="rf-ic" style={{ color: col }}>
                  <Icon name={ic} size={16} />
                </span>
                {tHex && <i className="rf-tag-dot" style={{ background: tHex }} title={tCol} />}
                <span className="rf-name-txt" title={e.vPath ? `${p.placesMap.get(itemPlace) || itemPlace} / ${e.vPath}` : e.rel ?? e.name}>
                  {e.rel ?? e.name}
                </span>
                {isTagsView && e.vPlace && (
                  <small className="rf-place-pill">
                    {p.placesMap.get(e.vPlace) || e.vPlace}
                  </small>
                )}
              </div>
              <div className="rf-det-cell size">
                {e.dir ? (du ? formatSize(du.bytes) : "—") : formatSize(e.size)}
              </div>
              <div className="rf-det-cell type">
                {e.dir ? "Folder" : extOf(e.name) || "File"}
              </div>
              <div className="rf-det-cell mtime">{formatWhen(e.mtime)}</div>
              <div className="rf-det-cell tag">
                {tHex ? (
                  <span className="rf-tag-badge">
                    <i style={{ background: tHex }} />
                    {tCol}
                  </span>
                ) : (
                  ""
                )}
              </div>
              <div className="rf-det-cell act">
                <button
                  type="button"
                  className="rf-ib xs rf-more"
                  aria-label={`Actions for ${e.name}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    const r = ev.currentTarget.getBoundingClientRect();
                    p.onContextItem(e, {
                      clientX: r.left,
                      clientY: r.bottom,
                      preventDefault: () => undefined,
                    });
                  }}
                >
                  <Icon name="more" size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 2. Grid View (Windowed by Row) */
function GridVirtualView(p: PaneViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 720, h: 500 });
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0) setDims({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo(() => buildGroupedRows(p.list, p.groupBy), [p.list, p.groupBy]);
  const cols = Math.max(2, Math.floor((dims.w - 16) / 130));
  const cardH = 128;

  const chunks = useMemo(() => {
    const out: ({ kind: "group"; id: string; label: string; count: number; h: number } | { kind: "cards"; id: string; items: Entry[]; h: number })[] = [];
    let buf: Entry[] = [];
    const flush = (idx: number) => {
      if (!buf.length) return;
      out.push({ kind: "cards", id: `r:${idx}:${buf[0].name}`, items: buf, h: cardH });
      buf = [];
    };
    rows.forEach((r, idx) => {
      if (r.kind === "group") {
        flush(idx);
        out.push({ kind: "group", id: r.id, label: r.label, count: r.count, h: 30 });
      } else {
        buf.push(r.entry);
        if (buf.length >= cols) flush(idx);
      }
    });
    flush(rows.length);
    return out;
  }, [rows, cols]);

  const { offsets, totalH } = useMemo(() => {
    const offs = new Int32Array(chunks.length + 1);
    let y = 0;
    for (let i = 0; i < chunks.length; i++) {
      offs[i] = y;
      y += chunks[i].h;
    }
    offs[chunks.length] = y;
    return { offsets: offs, totalH: y };
  }, [chunks]);

  const { start, end } = useMemo(() => {
    const top = Math.max(0, scrollTop - 360);
    const bot = scrollTop + dims.h + 360;
    let s = 0;
    while (s < chunks.length && offsets[s + 1] <= top) s++;
    let e = s;
    while (e < chunks.length && offsets[e] < bot) e++;
    return { start: s, end: e };
  }, [chunks.length, offsets, scrollTop, dims.h]);

  return (
    <div
      ref={wrapRef}
      className="rf-grid-scroll"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onClick={(e) => {
        if (e.target === e.currentTarget) p.onClearSel();
      }}
    >
      <div className="rf-grid-canvas" style={{ height: totalH }}>
        {chunks.slice(start, end).map((chunk, idx) => {
          const top = offsets[start + idx];
          if (chunk.kind === "group") {
            return (
              <div key={chunk.id} className="rf-grp-hdr" style={{ top, height: chunk.h }}>
                <span>{chunk.label}</span>
                <small>{chunk.count}</small>
              </div>
            );
          }
          return (
            <div
              key={chunk.id}
              className="rf-grid-row"
              style={{ top, height: chunk.h, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {chunk.items.map((e) => {
                const k = p.itemKey(e);
                const full = p.pathOf(e);
                const itemPlace = e.vPlace || p.pane.place;
                const itemPath = e.vPath ?? full;
                const kd = kindOf(e);
                const [ic, col] = ICON_META[kd];
                const tCol = !p.pane.archive ? p.tags[tagKey(itemPlace, itemPath)] : undefined;
                const tHex = tagHex(tCol);
                const isCut = p.clip?.op === "cut" && p.clip.place === itemPlace && p.clip.paths.includes(itemPath);
                const isDrop = p.dropOn === `i${p.paneIndex}:${k}`;
                const thumbUrl =
                  kd === "image" && e.size < 18e6
                    ? p.pane.archive && e.archiveEntry
                      ? archiveFileUrl(p.pane.archive.place, p.pane.archive.archivePath, e.archiveEntry, true)
                      : fileUrl(itemPlace, itemPath, true)
                    : "";

                return (
                  <div
                    key={k}
                    data-rf-key={k}
                    className={
                      "rf-card rf-it" +
                      (p.pane.sel.has(k) ? " sel" : "") +
                      (isCut ? " cut" : "") +
                      (isDrop ? " drop" : "")
                    }
                    draggable={!p.pane.archive && !p.pane.special}
                    onDragStart={(ev) => p.onDragStartItem(e, ev)}
                    onClick={(ev) => p.onClickItem(e, ev)}
                    onDoubleClick={() => p.onOpenItem(e)}
                    onContextMenu={(ev) => p.onContextItem(e, ev)}
                    title={`${e.rel ?? e.name}\n${e.dir ? "Folder" : formatSize(e.size)} · ${formatWhen(e.mtime)}`}
                    {...(e.dir && !p.pane.archive && !p.pane.special
                      ? {
                          onDragOver: p.onDragOverKey(`i${p.paneIndex}:${k}`),
                          onDrop: (ev: DragEvent) => p.onDropTarget(full, ev),
                        }
                      : {})}
                    {...p.touchProps(e)}
                  >
                    <div className="rf-card-thumb" style={{ color: col }}>
                      {thumbUrl ? (
                        <img loading="lazy" decoding="async" src={thumbUrl} alt="" draggable={false} />
                      ) : (
                        <Icon name={ic} size={40} />
                      )}
                      {!e.dir && extOf(e.name) && kd !== "image" && (
                        <em className="rf-ext-badge">{extOf(e.name).slice(0, 4)}</em>
                      )}
                    </div>
                    <div className="rf-card-label">
                      {tHex && <i className="rf-tag-dot" style={{ background: tHex }} />}
                      <span>{e.rel ?? e.name}</span>
                    </div>
                    <button
                      type="button"
                      className="rf-ib xs rf-more rf-card-more"
                      aria-label={`Actions for ${e.name}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        const r = ev.currentTarget.getBoundingClientRect();
                        p.onContextItem(e, {
                          clientX: r.left,
                          clientY: r.bottom,
                          preventDefault: () => undefined,
                        });
                      }}
                    >
                      <Icon name="more" size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 3. Compact List View (Windowed) */
function CompactVirtualView(p: PaneViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 720, h: 500 });
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0) setDims({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo(() => buildGroupedRows(p.list, p.groupBy), [p.list, p.groupBy]);
  const cols = Math.max(1, Math.floor((dims.w - 16) / 260));
  const rowH = 30;

  const chunks = useMemo(() => {
    const out: ({ kind: "group"; id: string; label: string; count: number; h: number } | { kind: "row"; id: string; items: Entry[]; h: number })[] = [];
    let buf: Entry[] = [];
    const flush = (idx: number) => {
      if (!buf.length) return;
      out.push({ kind: "row", id: `lr:${idx}:${buf[0].name}`, items: buf, h: rowH });
      buf = [];
    };
    rows.forEach((r, idx) => {
      if (r.kind === "group") {
        flush(idx);
        out.push({ kind: "group", id: r.id, label: r.label, count: r.count, h: 28 });
      } else {
        buf.push(r.entry);
        if (buf.length >= cols) flush(idx);
      }
    });
    flush(rows.length);
    return out;
  }, [rows, cols]);

  const { offsets, totalH } = useMemo(() => {
    const offs = new Int32Array(chunks.length + 1);
    let y = 0;
    for (let i = 0; i < chunks.length; i++) {
      offs[i] = y;
      y += chunks[i].h;
    }
    offs[chunks.length] = y;
    return { offsets: offs, totalH: y };
  }, [chunks]);

  const { start, end } = useMemo(() => {
    const top = Math.max(0, scrollTop - 300);
    const bot = scrollTop + dims.h + 300;
    let s = 0;
    while (s < chunks.length && offsets[s + 1] <= top) s++;
    let e = s;
    while (e < chunks.length && offsets[e] < bot) e++;
    return { start: s, end: e };
  }, [chunks.length, offsets, scrollTop, dims.h]);

  return (
    <div
      ref={wrapRef}
      className="rf-grid-scroll"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onClick={(e) => {
        if (e.target === e.currentTarget) p.onClearSel();
      }}
    >
      <div className="rf-grid-canvas" style={{ height: totalH }}>
        {chunks.slice(start, end).map((chunk, idx) => {
          const top = offsets[start + idx];
          if (chunk.kind === "group") {
            return (
              <div key={chunk.id} className="rf-grp-hdr" style={{ top, height: chunk.h }}>
                <span>{chunk.label}</span>
                <small>{chunk.count}</small>
              </div>
            );
          }
          return (
            <div
              key={chunk.id}
              className="rf-list-row"
              style={{ top, height: chunk.h, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {chunk.items.map((e) => {
                const k = p.itemKey(e);
                const full = p.pathOf(e);
                const itemPlace = e.vPlace || p.pane.place;
                const itemPath = e.vPath ?? full;
                const [ic, col] = ICON_META[kindOf(e)];
                const tCol = !p.pane.archive ? p.tags[tagKey(itemPlace, itemPath)] : undefined;
                const tHex = tagHex(tCol);
                const isCut = p.clip?.op === "cut" && p.clip.place === itemPlace && p.clip.paths.includes(itemPath);
                const isDrop = p.dropOn === `i${p.paneIndex}:${k}`;

                return (
                  <div
                    key={k}
                    data-rf-key={k}
                    className={
                      "rf-compact-it rf-it" +
                      (p.pane.sel.has(k) ? " sel" : "") +
                      (isCut ? " cut" : "") +
                      (isDrop ? " drop" : "")
                    }
                    draggable={!p.pane.archive && !p.pane.special}
                    onDragStart={(ev) => p.onDragStartItem(e, ev)}
                    onClick={(ev) => p.onClickItem(e, ev)}
                    onDoubleClick={() => p.onOpenItem(e)}
                    onContextMenu={(ev) => p.onContextItem(e, ev)}
                    {...(e.dir && !p.pane.archive && !p.pane.special
                      ? {
                          onDragOver: p.onDragOverKey(`i${p.paneIndex}:${k}`),
                          onDrop: (ev: DragEvent) => p.onDropTarget(full, ev),
                        }
                      : {})}
                    {...p.touchProps(e)}
                  >
                    <span className="rf-ic" style={{ color: col }}>
                      <Icon name={ic} size={15} />
                    </span>
                    {tHex && <i className="rf-tag-dot" style={{ background: tHex }} />}
                    <span className="rf-name-txt">{e.rel ?? e.name}</span>
                    <small className="rf-compact-sz">{e.dir ? "" : formatSize(e.size)}</small>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 4. Miller Columns View */
function MillerColumnsView(p: PaneViewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [colCache, setColCache] = useState<Record<string, Entry[]>>({});

  // Build ancestor path list from root "" down to p.pane.path
  const colPaths = useMemo(() => {
    if (p.pane.archive || p.pane.special) {
      return [p.pane.path];
    }
    const parts = p.pane.path ? p.pane.path.split("/").filter(Boolean) : [];
    const out = [""];
    for (let i = 0; i < parts.length; i++) {
      out.push(parts.slice(0, i + 1).join("/"));
    }
    return out;
  }, [p.pane.path, p.pane.archive, p.pane.special]);

  // Seed active column with p.list and fetch any uncached parent columns
  useEffect(() => {
    if (p.pane.archive || p.pane.special) return;
    let alive = true;
    const missing = colPaths.slice(0, -1).filter((cp) => !colCache[tagKey(p.pane.place, cp)]);
    if (!missing.length) return;

    Promise.all(
      missing.map((cp) =>
        jget<{ items: Entry[] }>(
          `/list?place=${encodeURIComponent(p.pane.place)}&path=${encodeURIComponent(cp)}`
        )
          .then((r) => [cp, r.items.filter((e) => !e.name.startsWith("."))] as const)
          .catch(() => [cp, [] as Entry[]] as const)
      )
    ).then((pairs) => {
      if (!alive) return;
      setColCache((prev) => {
        const next = { ...prev };
        for (const [cp, items] of pairs) next[tagKey(p.pane.place, cp)] = items;
        return next;
      });
    });
    return () => {
      alive = false;
    };
  }, [p.pane.place, colPaths, p.pane.archive, p.pane.special]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-scroll right when path deepens
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [colPaths.length]);

  const selectedList = p.list.filter((e) => p.pane.sel.has(p.itemKey(e)));
  const singleFile = selectedList.length === 1 && !selectedList[0].dir ? selectedList[0] : null;

  return (
    <div ref={scrollerRef} className="rf-miller">
      {colPaths.map((cp, colIdx) => {
        const isCurrent = colIdx === colPaths.length - 1;
        const rawItems = isCurrent
          ? p.list
          : (colCache[tagKey(p.pane.place, cp)] || []).slice().sort((a, b) =>
              a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })
            );
        const nextSeg = !isCurrent ? colPaths[colIdx + 1].split("/").pop() : undefined;

        return (
          <div key={`${p.pane.place}:${cp}`} className="rf-miller-col">
            <div className="rf-miller-col-h">
              <span>{cp ? cp.split("/").pop() : p.placesMap.get(p.pane.place) || p.pane.place}</span>
              <small>{rawItems.length}</small>
            </div>
            <div className="rf-miller-list">
              {rawItems.map((e) => {
                const k = p.itemKey(e);
                const full = isCurrent ? p.pathOf(e) : join(cp, e.name);
                const [ic, col] = ICON_META[kindOf(e)];
                const isBranch = !isCurrent && e.dir && e.name === nextSeg;
                const isSel = isCurrent ? p.pane.sel.has(k) : isBranch;
                const tCol = !p.pane.archive ? p.tags[tagKey(e.vPlace || p.pane.place, e.vPath ?? full)] : undefined;
                const tHex = tagHex(tCol);

                return (
                  <div
                    key={k}
                    className={"rf-miller-it rf-it" + (isSel ? " sel" : "")}
                    draggable={!p.pane.archive && !p.pane.special}
                    onDragStart={(ev) => p.onDragStartItem(e, ev)}
                    onClick={(ev) => {
                      if (isCurrent) {
                        p.onClickItem(e, ev);
                        if (e.dir && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
                          p.onOpenItem(e);
                        }
                      } else if (e.dir) {
                        p.onGoFolder(p.pane.place, full);
                      } else {
                        p.onGoFolder(p.pane.place, cp);
                      }
                    }}
                    onDoubleClick={() => {
                      if (isCurrent) p.onOpenItem(e);
                      else p.onGoFolder(p.pane.place, e.dir ? full : cp);
                    }}
                    onContextMenu={(ev) => {
                      if (isCurrent) p.onContextItem(e, ev);
                    }}
                  >
                    <span className="rf-ic" style={{ color: col }}>
                      <Icon name={ic} size={15} />
                    </span>
                    {tHex && <i className="rf-tag-dot" style={{ background: tHex }} />}
                    <span className="rf-name-txt">{e.rel ?? e.name}</span>
                    {e.dir ? (
                      <Icon name="chevron" size={12} />
                    ) : (
                      <small className="rf-compact-sz">{formatSize(e.size)}</small>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {singleFile && (
        <div className="rf-miller-info">
          <div className="rf-miller-thumb">
            {isImageName(singleFile) ? (
              <img
                loading="lazy"
                decoding="async"
                src={
                  p.pane.archive && singleFile.archiveEntry
                    ? archiveFileUrl(p.pane.archive.place, p.pane.archive.archivePath, singleFile.archiveEntry, true)
                    : fileUrl(singleFile.vPlace || p.pane.place, singleFile.vPath ?? p.pathOf(singleFile), true)
                }
                alt={singleFile.name}
              />
            ) : (
              <Icon name={ICON_META[kindOf(singleFile)][0]} size={48} />
            )}
          </div>
          <b>{singleFile.name}</b>
          <small>{formatSize(singleFile.size)}</small>
          <small>{formatWhen(singleFile.mtime)}</small>
          <button type="button" className="rf-btn sm primary" onClick={() => p.onOpenItem(singleFile)}>
            Open
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 5. Photos View (Justified Thumbnail Grid by Month) */
function PhotosJustifiedView(p: PaneViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [ratios, setRatios] = useState<Record<string, number>>({});

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 80) setWidth(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const photos = useMemo(() => {
    return p.list.filter(isImageName).sort((a, b) => b.mtime - a.mtime);
  }, [p.list]);

  const monthGroups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const img of photos) {
      const lbl = img.mtime
        ? new Date(img.mtime * 1000).toLocaleDateString([], { month: "long", year: "numeric" })
        : "Unknown date";
      if (!map.has(lbl)) map.set(lbl, []);
      map.get(lbl)!.push(img);
    }
    return [...map.entries()];
  }, [photos]);

  const buildRows = (items: Entry[]) => {
    const targetH = 168;
    const gap = 6;
    const avail = Math.max(240, width - 24);
    const out: { items: { entry: Entry; w: number; h: number }[] }[] = [];
    let row: { entry: Entry; ar: number }[] = [];
    let arSum = 0;

    for (const entry of items) {
      const k = p.itemKey(entry);
      const ar = ratios[k] || 1.33;
      row.push({ entry, ar });
      arSum += ar;
      const needed = arSum * targetH + Math.max(0, row.length - 1) * gap;
      if (needed >= avail) {
        const h = Math.max(110, Math.min(230, (avail - Math.max(0, row.length - 1) * gap) / arSum));
        out.push({
          items: row.map((r) => ({ entry: r.entry, w: Math.floor(r.ar * h), h: Math.floor(h) })),
        });
        row = [];
        arSum = 0;
      }
    }
    if (row.length) {
      out.push({
        items: row.map((r) => ({ entry: r.entry, w: Math.floor(r.ar * targetH), h: targetH })),
      });
    }
    return out;
  };

  if (photos.length === 0) {
    return (
      <div className="rf-empty">
        <Icon name="file-image" size={38} />
        <p>No photos in this folder.</p>
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className="rf-photos-scroll"
      onClick={(e) => {
        if (e.target === e.currentTarget) p.onClearSel();
      }}
    >
      {monthGroups.map(([month, items]) => {
        const jRows = buildRows(items);
        return (
          <section key={month} className="rf-photo-month">
            <header className="rf-photo-month-h">
              <b>{month}</b>
              <small>{items.length} photos</small>
            </header>
            <div className="rf-photo-rows">
              {jRows.map((jr, rIdx) => (
                <div key={rIdx} className="rf-photo-row">
                  {jr.items.map(({ entry: e, w, h }) => {
                    const k = p.itemKey(e);
                    const full = p.pathOf(e);
                    const itemPlace = e.vPlace || p.pane.place;
                    const itemPath = e.vPath ?? full;
                    const url =
                      p.pane.archive && e.archiveEntry
                        ? archiveFileUrl(p.pane.archive.place, p.pane.archive.archivePath, e.archiveEntry, true)
                        : fileUrl(itemPlace, itemPath, true);
                    const tCol = !p.pane.archive ? p.tags[tagKey(itemPlace, itemPath)] : undefined;
                    const tHex = tagHex(tCol);
                    return (
                      <div
                        key={k}
                        style={{ width: w, height: h }}
                        className={"rf-photo-tile rf-it" + (p.pane.sel.has(k) ? " sel" : "")}
                        onClick={(ev) => p.onClickItem(e, ev)}
                        onDoubleClick={() => p.onOpenItem(e)}
                        onContextMenu={(ev) => p.onContextItem(e, ev)}
                        {...p.touchProps(e)}
                      >
                        <img
                          loading="lazy"
                          decoding="async"
                          width={Math.round(w)}
                          height={Math.round(h)}
                          src={url}
                          alt={e.name}
                          draggable={false}
                          onLoad={(ev) => {
                            const img = ev.currentTarget;
                            if (img.naturalWidth && img.naturalHeight) {
                              const ar = Math.max(0.45, Math.min(2.6, img.naturalWidth / img.naturalHeight));
                              setRatios((prev) =>
                                prev[k] && Math.abs(prev[k] - ar) < 0.02 ? prev : { ...prev, [k]: ar }
                              );
                            }
                          }}
                        />
                        <div className="rf-photo-cap">
                          {tHex && <i className="rf-tag-dot" style={{ background: tHex }} />}
                          <span>{e.name}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
