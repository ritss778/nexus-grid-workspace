import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Icon } from "../../components/bits";
import { computeSideBySideDiff, type DiffResult } from "./diff";
import {
  ICON_META,
  archiveFileUrl,
  fileUrl,
  formatSize,
  formatWhen,
  jget,
  kindOf,
  type ArchiveEntry,
  type Entry,
  type Pane,
} from "./types";

interface DirectLookProps {
  pane: Pane;
  entry: Entry | null;
  diffPair?: [Entry, Entry] | null;
  list: Entry[];
  pathOf: (e: Entry) => string;
  onClose: () => void;
  onPick: (e: Entry) => void;
  onDownload: (e: Entry) => void;
  onOpenArchive?: (e: Entry) => void;
  themeStyle: CSSProperties;
}

export function DirectLook({
  pane,
  entry,
  diffPair,
  list,
  pathOf,
  onClose,
  onPick,
  onDownload,
  onOpenArchive,
  themeStyle,
}: DirectLookProps) {
  const [txt, setTxt] = useState<string | null>(null);
  const [arch, setArch] = useState<{ entries: ArchiveEntry[]; truncated: boolean } | null>(null);
  const [archErr, setArchErr] = useState("");
  const [copied, setCopied] = useState(false);

  // Diff state
  const [diffTexts, setDiffTexts] = useState<[string, string] | null>(null);
  const [diffErr, setDiffErr] = useState("");
  const [changesOnly, setChangesOnly] = useState(false);

  const curIndex = entry
    ? list.findIndex((e) => e === entry || (e.rel ?? e.name) === (entry.rel ?? entry.name))
    : -1;

  const entryKind = entry ? kindOf(entry) : "file";
  const entryUrl = useMemo(() => {
    if (!entry) return "";
    if (pane.archive && entry.archiveEntry) {
      return archiveFileUrl(pane.archive.place, pane.archive.archivePath, entry.archiveEntry, true);
    }
    const place = entry.vPlace || pane.place;
    const path = entry.vPath ?? pathOf(entry);
    return fileUrl(place, path, true);
  }, [entry, pane.archive, pane.place, pathOf]);

  useEffect(() => {
    if (!entry || diffPair) return;
    setTxt(null);
    setArch(null);
    setArchErr("");
    setCopied(false);

    let alive = true;
    if (entryKind === "text") {
      fetch(entryUrl, { credentials: "same-origin" })
        .then((r) => {
          if (r.status === 401 && !location.pathname.startsWith("/signin")) {
            location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
            throw new Error("Not signed in");
          }
          if (!r.ok) throw new Error(r.statusText);
          return r.text();
        })
        .then((t) => {
          if (alive) setTxt(t.slice(0, 800_000));
        })
        .catch(() => {
          if (alive) setTxt("(couldn't read this file)");
        });
    } else if (entryKind === "archive" && !pane.archive) {
      const place = entry.vPlace || pane.place;
      const path = entry.vPath ?? pathOf(entry);
      jget<{ entries: ArchiveEntry[]; truncated: boolean }>(
        `/archive/list?place=${encodeURIComponent(place)}&path=${encodeURIComponent(path)}`
      )
        .then((res) => {
          if (alive) setArch(res);
        })
        .catch((err) => {
          if (alive) setArchErr((err as Error).message);
        });
    }
    return () => {
      alive = false;
    };
  }, [entry, entryKind, entryUrl, diffPair, pane.archive, pane.place, pathOf]);

  useEffect(() => {
    if (!diffPair) return;
    setDiffTexts(null);
    setDiffErr("");
    let alive = true;

    const loadOne = (e: Entry) => {
      const u =
        pane.archive && e.archiveEntry
          ? archiveFileUrl(pane.archive.place, pane.archive.archivePath, e.archiveEntry, true)
          : fileUrl(e.vPlace || pane.place, e.vPath ?? pathOf(e), true);
      return fetch(u, { credentials: "same-origin" }).then((r) => {
        if (!r.ok) throw new Error(`Failed to read ${e.name}: ${r.statusText}`);
        return r.text();
      });
    };

    Promise.all([loadOne(diffPair[0]), loadOne(diffPair[1])])
      .then(([a, b]) => {
        if (alive) setDiffTexts([a, b]);
      })
      .catch((e) => {
        if (alive) setDiffErr((e as Error).message);
      });

    return () => {
      alive = false;
    };
  }, [diffPair, pane.archive, pane.place, pathOf]);

  const diffResult: DiffResult | null = useMemo(() => {
    if (!diffTexts) return null;
    return computeSideBySideDiff(diffTexts[0], diffTexts[1]);
  }, [diffTexts]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " ") {
        if (e.key === " " && (e.target as HTMLElement)?.closest?.("video, audio, button, input")) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (diffPair) return;
      if ((e.key === "ArrowRight" || e.key === "ArrowDown") && curIndex >= 0 && curIndex < list.length - 1) {
        e.preventDefault();
        onPick(list[curIndex + 1]);
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowUp") && curIndex > 0) {
        e.preventDefault();
        onPick(list[curIndex - 1]);
      }
    };
    addEventListener("keydown", h, true);
    return () => removeEventListener("keydown", h, true);
  }, [curIndex, list, onClose, onPick, diffPair]);

  const [ic, col] = entry ? ICON_META[entryKind] : ICON_META.file;

  return (
    <div className="rf-scrim rf-portal" style={themeStyle} onClick={onClose}>
      <div
        className={"rf-directlook" + (diffPair ? " diff" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={diffPair ? "Compare files" : entry?.name || "DirectLook"}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rf-dl-head">
          <div className="rf-dl-title">
            <span className="rf-dl-badge" style={{ color: diffPair ? "var(--rf-accent)" : col }}>
              <Icon name={diffPair ? "columns" : ic} size={16} />
            </span>
            {diffPair ? (
              <div className="rf-dl-names">
                <b>
                  {diffPair[0].name} ↔ {diffPair[1].name}
                </b>
                {diffResult && (
                  <small>
                    <span className="rf-diff-stat-add">+{diffResult.stats.added}</span>{" "}
                    <span className="rf-diff-stat-del">−{diffResult.stats.removed}</span> ·{" "}
                    {diffResult.stats.unchanged} unchanged
                    {(diffResult.truncatedLeft || diffResult.truncatedRight) && " · capped at 5,000 lines"}
                  </small>
                )}
              </div>
            ) : entry ? (
              <div className="rf-dl-names">
                <b>{entry.name}</b>
                <small>
                  {entry.dir ? "Folder" : formatSize(entry.size)} · {formatWhen(entry.mtime)}
                  {curIndex >= 0 ? ` · ${curIndex + 1} of ${list.length}` : ""}
                </small>
              </div>
            ) : null}
          </div>

          <div className="rf-dl-actions">
            {diffPair && (
              <button
                type="button"
                className={"rf-btn sm" + (changesOnly ? " on" : "")}
                onClick={() => setChangesOnly((v) => !v)}
              >
                Changes only
              </button>
            )}
            {!diffPair && entryKind === "text" && txt !== null && (
              <button
                type="button"
                className="rf-btn sm"
                onClick={() => {
                  navigator.clipboard?.writeText(txt).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  });
                }}
              >
                <Icon name={copied ? "check" : "copy"} size={13} />
                {copied ? "Copied" : "Copy text"}
              </button>
            )}
            {!diffPair && entryKind === "archive" && !pane.archive && onOpenArchive && entry && (
              <button
                type="button"
                className="rf-btn sm primary"
                onClick={() => {
                  onClose();
                  onOpenArchive(entry);
                }}
              >
                <Icon name="folder-open" size={13} />
                Browse archive
              </button>
            )}
            {!diffPair && entry && (
              <>
                <button
                  type="button"
                  className="rf-ib"
                  title="Previous (← / ↑)"
                  disabled={curIndex <= 0}
                  onClick={() => curIndex > 0 && onPick(list[curIndex - 1])}
                >
                  <Icon name="arrow-left" size={15} />
                </button>
                <button
                  type="button"
                  className="rf-ib"
                  title="Next (→ / ↓)"
                  disabled={curIndex < 0 || curIndex >= list.length - 1}
                  onClick={() => curIndex >= 0 && curIndex < list.length - 1 && onPick(list[curIndex + 1])}
                >
                  <Icon name="arrow-right" size={15} />
                </button>
                {!entry.dir && (
                  <button
                    type="button"
                    className="rf-ib"
                    title="Download"
                    onClick={() => onDownload(entry)}
                  >
                    <Icon name="download" size={15} />
                  </button>
                )}
              </>
            )}
            <button type="button" className="rf-ib" title="Close (Esc / Space)" onClick={onClose}>
              <Icon name="x" size={16} />
            </button>
          </div>
        </header>

        <div className="rf-dl-body">
          {diffPair ? (
            diffErr ? (
              <div className="rf-empty err">{diffErr}</div>
            ) : !diffResult ? (
              <div className="rf-empty">Comparing files…</div>
            ) : (
              <div className="rf-diff-wrap">
                <div className="rf-diff-cols-head">
                  <div>{diffPair[0].name}</div>
                  <div>{diffPair[1].name}</div>
                </div>
                <div className="rf-diff-scroll">
                  <table className="rf-diff-table">
                    <tbody>
                      {diffResult.rows
                        .filter((r) => !changesOnly || r.kind !== "same")
                        .map((r, idx) => (
                          <tr key={idx} className={"rf-diff-row " + r.kind}>
                            <td className="rf-diff-no">{r.leftNo ?? ""}</td>
                            <td className="rf-diff-code">{r.leftText}</td>
                            <td className="rf-diff-no">{r.rightNo ?? ""}</td>
                            <td className="rf-diff-code">{r.rightText}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  {changesOnly && diffResult.rows.every((r) => r.kind === "same") && (
                    <div className="rf-empty">Files are identical (within checked lines).</div>
                  )}
                </div>
              </div>
            )
          ) : entry ? (
            entryKind === "image" ? (
              <img className="rf-dl-media" src={entryUrl} alt={entry.name} loading="lazy" decoding="async" />
            ) : entryKind === "video" ? (
              <video className="rf-dl-media" src={entryUrl} controls autoPlay />
            ) : entryKind === "audio" ? (
              <div className="rf-dl-audio">
                <span className="rf-dl-audio-ic" style={{ color: col }}>
                  <Icon name="music" size={48} />
                </span>
                <b>{entry.name}</b>
                <small>{formatSize(entry.size)}</small>
                <audio src={entryUrl} controls autoPlay />
              </div>
            ) : entryKind === "pdf" ? (
              <iframe className="rf-dl-pdf" src={entryUrl} title={entry.name} />
            ) : entryKind === "text" ? (
              <div className="rf-dl-text-wrap">
                {txt === null ? (
                  <div className="rf-empty">Loading text…</div>
                ) : (
                  <pre className="rf-dl-text">{txt || "(empty file)"}</pre>
                )}
              </div>
            ) : entryKind === "archive" && !pane.archive ? (
              <div className="rf-dl-arch">
                {archErr ? (
                  <div className="rf-empty err">{archErr}</div>
                ) : !arch ? (
                  <div className="rf-empty">Reading archive contents…</div>
                ) : (
                  <>
                    <div className="rf-dl-arch-meta">
                      <span>{arch.entries.length} entries inside archive</span>
                      {arch.truncated && <span className="rf-chip warn">Truncated listing</span>}
                    </div>
                    <div className="rf-dl-arch-list">
                      <table className="rf-mini-table">
                        <thead>
                          <tr>
                            <th>Entry</th>
                            <th>Size</th>
                            <th>Modified</th>
                          </tr>
                        </thead>
                        <tbody>
                          {arch.entries.slice(0, 500).map((ae, k) => (
                            <tr key={k}>
                              <td>
                                <Icon name={ae.dir ? "folder" : "file"} size={13} /> {ae.path}
                              </td>
                              <td>{ae.dir ? "—" : formatSize(ae.size)}</td>
                              <td>{ae.mtime ? formatWhen(ae.mtime) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="rf-dl-fallback">
                <span style={{ color: col }}>
                  <Icon name={ic} size={64} />
                </span>
                <b>{entry.name}</b>
                <p>
                  {entry.dir ? "Folder" : `${entry.type || "Binary file"} · ${formatSize(entry.size)}`}
                </p>
                {!entry.dir && (
                  <button type="button" className="rf-btn primary" onClick={() => onDownload(entry)}>
                    <Icon name="download" size={14} /> Download file
                  </button>
                )}
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
