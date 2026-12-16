import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Icon } from "../../components/bits";
import { jpost, parent, type Entry } from "./types";

interface BulkRenameModalProps {
  place: string;
  items: { entry: Entry; fullPath: string }[];
  onClose: () => void;
  onDone: (pairs: { dir: string; oldName: string; newName: string }[]) => void;
  themeStyle: CSSProperties;
}

type CaseMode = "keep" | "lower" | "upper" | "title";
type NumMode = "off" | "prefix" | "suffix";

function toTitleCase(s: string): string {
  return s.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function splitName(name: string, isDir: boolean): [string, string] {
  if (isDir) return [name, ""];
  const idx = name.lastIndexOf(".");
  if (idx <= 0) return [name, ""];
  return [name.slice(0, idx), name.slice(idx)];
}

export function BulkRenameModal({
  place,
  items,
  onClose,
  onDone,
  themeStyle,
}: BulkRenameModalProps) {
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [useRegex, setUseRegex] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [numMode, setNumMode] = useState<NumMode>("off");
  const [numStart, setNumStart] = useState(1);
  const [numStep, setNumStep] = useState(1);
  const [numPad, setNumPad] = useState(2);
  const [caseMode, setCaseMode] = useState<CaseMode>("keep");
  const [includeExt, setIncludeExt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    addEventListener("keydown", h, true);
    return () => removeEventListener("keydown", h, true);
  }, [onClose]);

  const { preview, regexErr, valid, changedCount } = useMemo(() => {
    let re: RegExp | null = null;
    let rErr = "";
    if (find) {
      if (useRegex) {
        try {
          re = new RegExp(find, ignoreCase ? "gi" : "g");
        } catch (e) {
          rErr = (e as Error).message;
        }
      } else {
        const esc = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        re = new RegExp(esc, ignoreCase ? "gi" : "g");
      }
    }

    const rows = items.map((it, idx) => {
      const [rawStem, ext] = includeExt ? [it.entry.name, ""] : splitName(it.entry.name, it.entry.dir);
      let stem = rawStem;
      if (re) {
        stem = stem.replace(re, replace);
      }
      if (caseMode === "lower") stem = stem.toLowerCase();
      else if (caseMode === "upper") stem = stem.toUpperCase();
      else if (caseMode === "title") stem = toTitleCase(stem);

      const numStr =
        numMode === "off"
          ? ""
          : String(numStart + idx * numStep).padStart(Math.max(1, Math.min(8, numPad)), "0");

      let finalStem = `${prefix}${stem}${suffix}`;
      if (numMode === "prefix") finalStem = `${numStr}${finalStem}`;
      else if (numMode === "suffix") finalStem = `${finalStem}${numStr}`;

      const nextName = `${finalStem}${ext}`;
      return {
        fullPath: it.fullPath,
        dir: parent(it.fullPath),
        oldName: it.entry.name,
        newName: nextName,
        changed: nextName !== it.entry.name,
      };
    });

    const seenByDir = new Map<string, number>();
    let ok = !rErr;
    const annotated = rows.map((r) => {
      let issue = "";
      if (!r.newName.trim()) issue = "Empty name";
      else if (r.newName.startsWith(".")) issue = "Cannot start with '.'";
      else if (r.newName.includes("/") || r.newName.includes("\\")) issue = "Invalid character";
      const key = `${r.dir}|${r.newName}`;
      seenByDir.set(key, (seenByDir.get(key) || 0) + 1);
      return { ...r, key, issue };
    });

    const finalRows = annotated.map((r) => {
      const dup = (seenByDir.get(r.key) || 0) > 1;
      const issue = r.issue || (dup ? "Duplicate name" : "");
      if (issue) ok = false;
      return { ...r, issue };
    });

    const changed = finalRows.filter((r) => r.changed).length;
    if (changed === 0) ok = false;

    return { preview: finalRows, regexErr: rErr, valid: ok, changedCount: changed };
  }, [items, find, replace, useRegex, ignoreCase, prefix, suffix, numMode, numStart, numStep, numPad, caseMode, includeExt]);

  const apply = async () => {
    const changed = preview.filter((r) => r.changed);
    if (!valid || !changed.length) return;
    setBusy(true);
    setErr("");
    try {
      await jpost("/bulkrename", {
        place,
        items: changed.map((r) => ({ path: r.fullPath, name: r.newName })),
      });
      onDone(changed.map((r) => ({ dir: r.dir, oldName: r.oldName, newName: r.newName })));
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rf-scrim rf-portal" style={themeStyle} onClick={onClose}>
      <div
        className="rf-modal lg"
        role="dialog"
        aria-modal="true"
        aria-label="Bulk rename"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rf-modal-head">
          <div className="rf-modal-title">
            <Icon name="pencil" size={15} />
            <b>Bulk rename</b>
            <span className="rf-muted">· {items.length} selected</span>
          </div>
          <button type="button" className="rf-ib" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="rf-bulk-grid">
          <div className="rf-bulk-controls">
            <div className="rf-field">
              <label>Find</label>
              <input
                className="rf-input"
                autoFocus
                placeholder={useRegex ? "Regular expression…" : "Text to find…"}
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
            </div>
            <div className="rf-field">
              <label>Replace with</label>
              <input
                className="rf-input"
                placeholder="Replacement text…"
                value={replace}
                onChange={(e) => setReplace(e.target.value)}
              />
            </div>
            <div className="rf-bulk-checks">
              <label className="rf-chk">
                <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
                Regex
              </label>
              <label className="rf-chk">
                <input type="checkbox" checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} />
                Ignore case
              </label>
              <label className="rf-chk">
                <input type="checkbox" checked={includeExt} onChange={(e) => setIncludeExt(e.target.checked)} />
                Include extension
              </label>
            </div>
            {regexErr && <div className="rf-err-line">{regexErr}</div>}

            <div className="rf-row-2">
              <div className="rf-field">
                <label>Prefix</label>
                <input className="rf-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
              </div>
              <div className="rf-field">
                <label>Suffix</label>
                <input className="rf-input" value={suffix} onChange={(e) => setSuffix(e.target.value)} />
              </div>
            </div>

            <div className="rf-field">
              <label>Case</label>
              <div className="rf-seg">
                {(
                  [
                    ["keep", "Keep"],
                    ["lower", "lower"],
                    ["upper", "UPPER"],
                    ["title", "Title Case"],
                  ] as [CaseMode, string][]
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    className={caseMode === m ? "on" : ""}
                    onClick={() => setCaseMode(m)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="rf-field">
              <label>Numbering</label>
              <div className="rf-seg">
                {(
                  [
                    ["off", "Off"],
                    ["prefix", "Before"],
                    ["suffix", "After"],
                  ] as [NumMode, string][]
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    className={numMode === m ? "on" : ""}
                    onClick={() => setNumMode(m)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {numMode !== "off" && (
              <div className="rf-row-3">
                <div className="rf-field">
                  <label>Start</label>
                  <input
                    className="rf-input"
                    type="number"
                    value={numStart}
                    onChange={(e) => setNumStart(Number(e.target.value) || 0)}
                  />
                </div>
                <div className="rf-field">
                  <label>Step</label>
                  <input
                    className="rf-input"
                    type="number"
                    value={numStep}
                    onChange={(e) => setNumStep(Number(e.target.value) || 1)}
                  />
                </div>
                <div className="rf-field">
                  <label>Padding</label>
                  <input
                    className="rf-input"
                    type="number"
                    min={1}
                    max={8}
                    value={numPad}
                    onChange={(e) => setNumPad(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="rf-bulk-preview">
            <div className="rf-bulk-prev-h">
              <span>Preview ({changedCount} changed)</span>
            </div>
            <div className="rf-bulk-table-wrap">
              <table className="rf-mini-table">
                <thead>
                  <tr>
                    <th>Original name</th>
                    <th>New name</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.map((r) => (
                    <tr key={r.fullPath} className={r.issue ? "err" : r.changed ? "chg" : ""}>
                      <td title={r.oldName}>{r.oldName}</td>
                      <td title={r.newName}>
                        {r.newName}
                        {r.issue && <span className="rf-bulk-bad"> ({r.issue})</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {err && <div className="rf-err-line" style={{ padding: "0 16px 8px" }}>{err}</div>}

        <footer className="rf-modal-foot">
          <button type="button" className="rf-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="rf-btn primary"
            disabled={!valid || busy}
            onClick={apply}
          >
            {busy ? "Renaming…" : `Rename ${changedCount} item${changedCount === 1 ? "" : "s"}`}
          </button>
        </footer>
      </div>
    </div>
  );
}
