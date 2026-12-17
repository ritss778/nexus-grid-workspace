import { useEffect, useMemo, useState, type DragEvent } from "react";
import { Icon } from "../../components/bits";
import {
  ICON_META,
  OFFICE_RE,
  TAG_COLOURS,
  archiveFileUrl,
  basename,
  fileUrl,
  formatSize,
  formatWhen,
  jget,
  kindOf,
  officeApp,
  tagKey,
  type ArchiveEntry,
  type Entry,
  type FolderSizeInfo,
  type Pane,
  type Place,
  type ShelfItem,
  type TagColour,
} from "./types";

interface PreviewPaneProps {
  pane: Pane;
  selected: Entry[];
  pathOf: (e: Entry) => string;
  placeLabel: string;
  tags: Record<string, string>;
  folderSizes: Record<string, FolderSizeInfo>;
  onMeasureFolder: (place: string, path: string) => Promise<void>;
  onSetTag: (place: string, paths: string[], colour: TagColour | null) => void;
  onOpen: (e: Entry) => void;
  onEditOffice?: (e: Entry) => void;
  onDirectLook: () => void;
  onDownload: () => void;
  onCompare: () => void;
  onClose: () => void;
}

export function PreviewPane({
  pane,
  selected,
  pathOf,
  placeLabel,
  tags,
  folderSizes,
  onMeasureFolder,
  onSetTag,
  onOpen,
  onEditOffice,
  onDirectLook,
  onDownload,
  onCompare,
  onClose,
}: PreviewPaneProps) {
  const one = selected.length === 1 ? selected[0] : null;
  const selSize = selected.reduce((a, e) => a + (e.dir ? 0 : e.size), 0);
  const canCompare = selected.length === 2 && selected.every((e) => !e.dir && kindOf(e) === "text");

  const [txt, setTxt] = useState<string | null>(null);
  const [arch, setArch] = useState<ArchiveEntry[] | null>(null);
  const [busySize, setBusySize] = useState(false);

  const itemPlace = one?.vPlace || pane.place;
  const itemPath = one ? one.vPath ?? pathOf(one) : pane.path;
  const itemKind = one ? kindOf(one) : "folder";
  const key = `${itemPlace}|${itemPath}|${one?.archiveEntry || ""}`;

  const previewUrl = useMemo(() => {
    if (!one) return "";
    if (pane.archive && one.archiveEntry) {
      return archiveFileUrl(pane.archive.place, pane.archive.archivePath, one.archiveEntry, true);
    }
    return fileUrl(itemPlace, itemPath, true);
  }, [one, pane.archive, itemPlace, itemPath]);

  useEffect(() => {
    setTxt(null);
    setArch(null);
    if (!one) return;
    let alive = true;
    if (itemKind === "text" && one.size < 300_000) {
      fetch(previewUrl, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.text() : ""))
        .then((t) => {
          if (alive) setTxt(t.slice(0, 6000));
        })
        .catch(() => undefined);
    } else if (itemKind === "archive" && !pane.archive) {
      jget<{ entries: ArchiveEntry[] }>(
        `/archive/list?place=${encodeURIComponent(itemPlace)}&path=${encodeURIComponent(itemPath)}`
      )
        .then((r) => {
          if (alive) setArch((r.entries || []).slice(0, 40));
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [key, itemKind, previewUrl, one, pane.archive, itemPlace, itemPath]);

  const du = folderSizes[tagKey(itemPlace, itemPath)] || null;
  const curTag = one && !pane.archive ? tags[tagKey(itemPlace, itemPath)] || null : null;
  const [ic, col] = ICON_META[itemKind];

  return (
    <aside className="rf-preview" aria-label="Preview pane">
      <div className="rf-side-h">
        <span>Preview</span>
        <button type="button" className="rf-ib sm" onClick={onClose} title="Close preview (Alt+P)">
          <Icon name="x" size={14} />
        </button>
      </div>

      {selected.length > 1 ? (
        <div className="rf-prev-body">
          <div className="rf-prev-stage">
            <Icon name="layers" size={44} />
          </div>
          <h3 className="rf-prev-name">{selected.length} items selected</h3>
          <p className="rf-muted" style={{ margin: 0, fontSize: 12 }}>
            {formatSize(selSize)} in selected files
          </p>
          <div className="rf-prev-acts">
            {canCompare && (
              <button type="button" className="rf-btn sm primary" onClick={onCompare}>
                <Icon name="columns" size={13} /> Compare (Space)
              </button>
            )}
            {!pane.archive && !pane.special && (
              <button type="button" className="rf-btn sm" onClick={onDownload}>
                <Icon name="download" size={13} /> Download .tar
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="rf-prev-body">
          <div className="rf-prev-stage" style={{ color: col }}>
            {one && itemKind === "image" ? (
              <img src={previewUrl} alt={one.name} loading="lazy" decoding="async" />
            ) : one && itemKind === "video" ? (
              <video src={previewUrl} controls preload="metadata" />
            ) : one && itemKind === "audio" ? (
              <audio src={previewUrl} controls preload="none" style={{ width: "92%" }} />
            ) : one && itemKind === "pdf" ? (
              <iframe src={previewUrl} title={one.name} className="rf-prev-pdf" />
            ) : one && itemKind === "text" && txt !== null ? (
              <pre>{txt || "(empty)"}</pre>
            ) : one && itemKind === "archive" && arch !== null ? (
              <div className="rf-prev-arch">
                <div className="rf-prev-arch-h">
                  <Icon name="file-archive" size={14} /> {arch.length}
                  {arch.length >= 40 ? "+" : ""} entries
                </div>
                <ul>
                  {arch.map((ae, i) => (
                    <li key={i}>
                      <Icon name={ae.dir ? "folder" : "file"} size={11} />
                      <span>{ae.path}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <Icon name={ic} size={52} />
            )}
          </div>

          <h3 className="rf-prev-name" title={one ? one.name : pane.path}>
            {one ? one.name : pane.path.split("/").pop() || placeLabel}
          </h3>

          <dl className="rf-props">
            <dt>Type</dt>
            <dd>{one ? (one.dir ? "Folder" : one.type || "File") : "Folder"}</dd>
            {one && !one.dir && (
              <>
                <dt>Size</dt>
                <dd>
                  {formatSize(one.size)}{" "}
                  <span className="rf-muted">({one.size.toLocaleString()} B)</span>
                </dd>
              </>
            )}
            {one && (
              <>
                <dt>Modified</dt>
                <dd>{formatWhen(one.mtime)}</dd>
              </>
            )}
            <dt>Location</dt>
            <dd>
              {placeLabel}
              {itemPath ? ` / ${itemPath}` : ""}
            </dd>
            {(!one || one.dir) && !pane.archive && !pane.special && (
              <>
                <dt>Contents</dt>
                <dd>
                  {du ? (
                    `${formatSize(du.bytes)} · ${du.files.toLocaleString()} files · ${du.folders.toLocaleString()} folders`
                  ) : (
                    <button
                      type="button"
                      className="rf-link"
                      disabled={busySize}
                      onClick={() => {
                        setBusySize(true);
                        onMeasureFolder(itemPlace, itemPath).finally(() => setBusySize(false));
                      }}
                    >
                      {busySize ? "Measuring…" : "Calculate size"}
                    </button>
                  )}
                </dd>
              </>
            )}
            {!one && (
              <>
                <dt>Items</dt>
                <dd>{pane.items?.length ?? "—"}</dd>
                <dt>Access</dt>
                <dd>{pane.writable ? "Read & write" : "Read only"}</dd>
              </>
            )}
          </dl>

          {one && !pane.archive && !pane.special && (
            <div className="rf-prev-tags">
              <span>Tag</span>
              <div className="rf-tag-dots">
                {TAG_COLOURS.map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    title={tc.label}
                    className={"rf-tag-pick" + (curTag === tc.id ? " on" : "")}
                    style={{ background: tc.hex }}
                    onClick={() => onSetTag(itemPlace, [itemPath], curTag === tc.id ? null : tc.id)}
                  />
                ))}
                {curTag && (
                  <button
                    type="button"
                    className="rf-tag-clear"
                    title="Clear tag"
                    onClick={() => onSetTag(itemPlace, [itemPath], null)}
                  >
                    <Icon name="x" size={11} />
                  </button>
                )}
              </div>
            </div>
          )}

          {one && (
            <div className="rf-prev-acts">
              <button type="button" className="rf-btn sm primary" onClick={() => onOpen(one)}>
                <Icon name={one.dir ? "folder-open" : "eye"} size={13} />
                {one.dir ? "Open" : OFFICE_RE.test(one.name) ? officeApp(one.name) : "Open"}
              </button>
              {!one.dir && OFFICE_RE.test(one.name) && pane.writable && onEditOffice && (
                <button type="button" className="rf-btn sm" onClick={() => onEditOffice(one)}>
                  <Icon name="pencil" size={13} /> Edit
                </button>
              )}
              <button type="button" className="rf-btn sm" onClick={onDirectLook}>
                <Icon name="maximize" size={13} /> DirectLook
              </button>
              {!one.dir && (
                <button type="button" className="rf-btn sm" onClick={onDownload}>
                  <Icon name="download" size={13} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

/* ------------------------------------------------------------------ The Shelf Drawer */
interface ShelfDrawerProps {
  items: ShelfItem[];
  places: Place[];
  curPlace: string;
  curPath: string;
  curWritable: boolean;
  onAddDrop: (place: string, paths: string[]) => void;
  onCopyHere: (place: string, paths: string[]) => void;
  onMoveHere: (place: string, paths: string[]) => void;
  onRemove: (item: ShelfItem) => void;
  onClear: () => void;
  onClose: () => void;
}

const DT = "application/x-nexus-files";

export function ShelfDrawer({
  items,
  places,
  curPlace,
  curPath,
  curWritable,
  onAddDrop,
  onCopyHere,
  onMoveHere,
  onRemove,
  onClear,
  onClose,
}: ShelfDrawerProps) {
  const [dragIn, setDragIn] = useState(false);

  const placeLabel = (k: string) => places.find((p) => p.key === k)?.label || k;

  const groups = useMemo(() => {
    const map = new Map<string, ShelfItem[]>();
    for (const it of items) {
      if (!map.has(it.place)) map.set(it.place, []);
      map.get(it.place)!.push(it);
    }
    return [...map.entries()];
  }, [items]);

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragIn(false);
    const raw = e.dataTransfer.getData(DT);
    if (!raw) return;
    try {
      const d = JSON.parse(raw) as { place: string; paths: string[] };
      if (d.place && Array.isArray(d.paths) && d.paths.length) {
        onAddDrop(d.place, d.paths);
      }
    } catch {
      /* ignore */
    }
  };

  return (
    <aside
      className={"rf-shelf" + (dragIn ? " drop" : "")}
      aria-label="The Shelf"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DT)) {
          e.preventDefault();
          setDragIn(true);
        }
      }}
      onDragLeave={(e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
          setDragIn(false);
        }
      }}
      onDrop={handleDrop}
    >
      <div className="rf-side-h">
        <span>
          <Icon name="inbox" size={13} /> Shelf ({items.length})
        </span>
        <div className="rf-row-flex">
          {items.length > 0 && (
            <button type="button" className="rf-link" onClick={onClear}>
              Clear
            </button>
          )}
          <button type="button" className="rf-ib sm" onClick={onClose} title="Close Shelf">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>

      <div className="rf-shelf-drop-hint">
        Drop items from any folder or tab here to collect them.
      </div>

      <div className="rf-shelf-list">
        {items.length === 0 ? (
          <div className="rf-empty" style={{ minHeight: 140, padding: 14 }}>
            <Icon name="inbox" size={28} />
            <small>Shelf is empty. Drag files here or right-click › Add to Shelf.</small>
          </div>
        ) : (
          groups.map(([pl, grpItems]) => {
            const samePlace = pl === curPlace;
            const paths = grpItems.map((g) => g.path);
            return (
              <div key={pl} className="rf-shelf-grp">
                <div className="rf-shelf-grp-h">
                  <b>{placeLabel(pl)}</b>
                  <small>{grpItems.length}</small>
                </div>
                <div className="rf-shelf-grp-items">
                  {grpItems.map((it) => (
                    <div key={`${it.place}|${it.path}`} className="rf-shelf-it">
                      <Icon name="file" size={13} />
                      <span title={it.path}>{basename(it.path)}</span>
                      <button
                        type="button"
                        className="rf-ib xs"
                        title="Remove from Shelf"
                        onClick={() => onRemove(it)}
                      >
                        <Icon name="x" size={11} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="rf-shelf-grp-acts">
                  {samePlace ? (
                    curWritable ? (
                      <>
                        <button
                          type="button"
                          className="rf-btn xs"
                          onClick={() => onCopyHere(pl, paths)}
                          title={`Copy into ${curPath || placeLabel(curPlace)}`}
                        >
                          <Icon name="copy" size={11} /> Copy here
                        </button>
                        <button
                          type="button"
                          className="rf-btn xs primary"
                          onClick={() => onMoveHere(pl, paths)}
                          title={`Move into ${curPath || placeLabel(curPlace)}`}
                        >
                          <Icon name="arrow-right" size={11} /> Move here
                        </button>
                      </>
                    ) : (
                      <small className="rf-muted">Current folder is read-only</small>
                    )
                  ) : (
                    <small className="rf-muted">
                      Open {placeLabel(pl)} to copy/move here
                    </small>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
