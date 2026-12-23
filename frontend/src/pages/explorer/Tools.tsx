// The larger tools of the file manager: compress with options, archive passwords, comparing two folders, finding duplicates.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../components/bits";
import { ICON_META, basename, formatSize, jpost, join, kindOf, parent, type Entry } from "./types";

function Shell({ icon, title, sub, wide, onClose, themeStyle, children, foot }: {
  icon: string; title: string; sub?: string; wide?: boolean; onClose: () => void; themeStyle: CSSProperties; children: ReactNode; foot?: ReactNode;
}) {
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
  return (
    <div className="rf-scrim rf-portal top" style={themeStyle} onClick={onClose}>
      <div className={"rf-modal" + (wide ? " rf-wide" : "")} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="rf-modal-head">
          <div className="rf-modal-title">
            <Icon name={icon} size={15} />
            <b>{title}</b>
            {sub && <small className="rf-muted">{sub}</small>}
          </div>
          <button type="button" className="rf-ib" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="rf-modal-body">{children}</div>
        {foot && <footer className="rf-modal-foot">{foot}</footer>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Compress */
export function CompressModal({ place, path, names, suggested, onDone, onClose, themeStyle }: {
  place: string; path: string; names: string[]; suggested: string; onDone: (name: string) => void; onClose: () => void; themeStyle: CSSProperties;
}) {
  const [name, setName] = useState(suggested);
  const [format, setFormat] = useState("zip");
  const [level, setLevel] = useState(5);
  const [password, setPassword] = useState("");
  const [split, setSplit] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const extras = format !== "tar.gz";
  const go = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setErr("");
    try {
      const r = await jpost<{ name: string }>("/compress", {
        place, path, names, name: name.trim(), format, level, ...(extras && password ? { password } : {}), ...(extras && split ? { split } : {}),
      });
      onDone(r.name);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Shell icon="archive" title={names.length === 1 ? `Compress ${names[0]}` : `Compress ${names.length} items`} onClose={onClose} themeStyle={themeStyle}
      foot={<>
        <button type="button" className="rf-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="rf-btn primary" disabled={busy || !name.trim()} onClick={go}>{busy ? "Compressing…" : "Compress"}</button>
      </>}>
      <div className="rf-field">
        <label htmlFor="rf-cz-n">Name</label>
        <input id="rf-cz-n" className="rf-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
      </div>
      <div className="rf-field2">
        <div className="rf-field">
          <label htmlFor="rf-cz-f">Type</label>
          <select id="rf-cz-f" className="rf-input" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="zip">ZIP (opens everywhere)</option>
            <option value="7z">7z (smallest)</option>
            <option value="tar.gz">tar.gz</option>
          </select>
        </div>
        <div className="rf-field">
          <label htmlFor="rf-cz-l">Size</label>
          <select id="rf-cz-l" className="rf-input" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
            <option value={5}>Normal</option>
            <option value={1}>Fast</option>
            <option value={9}>Smallest</option>
          </select>
        </div>
      </div>
      {extras && (
        <div className="rf-field2">
          <div className="rf-field">
            <label htmlFor="rf-cz-p">Password</label>
            <input id="rf-cz-p" className="rf-input" type="password" autoComplete="new-password" placeholder="None" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="rf-field">
            <label htmlFor="rf-cz-s">Split into parts</label>
            <select id="rf-cz-s" className="rf-input" value={split} onChange={(e) => setSplit(Number(e.target.value))}>
              <option value={0}>Don't split</option>
              <option value={10}>10 MB (e-mail)</option>
              <option value={25}>25 MB</option>
              <option value={100}>100 MB</option>
              <option value={1024}>1 GB</option>
              <option value={4095}>4 GB (USB stick)</option>
            </select>
          </div>
        </div>
      )}
      {extras && password && <small className="rf-muted">Nobody can open the archive without this password, not even IT.</small>}
      {err && <div className="rf-err-line" role="alert">{err}</div>}
    </Shell>
  );
}

/* ------------------------------------------------------------------ Password of an archive */
export function ArchivePasswordModal({ place, path, wrong, onOpen, onClose, themeStyle }: {
  place: string; path: string; wrong?: boolean; onOpen: () => void; onClose: () => void; themeStyle: CSSProperties;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(wrong ? "That password is not right." : "");
  const go = async () => {
    if (busy || !password) return;
    setBusy(true);
    setErr("");
    try {
      await jpost("/archive/unlock", { place, path, password });
      onOpen();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Shell icon="lock" title="This archive has a password" onClose={onClose} themeStyle={themeStyle}
      foot={<>
        <button type="button" className="rf-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="rf-btn primary" disabled={busy || !password} onClick={go}>{busy ? "Checking…" : "Open"}</button>
      </>}>
      <div className="rf-field">
        <label htmlFor="rf-pw">Password of {basename(path)}</label>
        <input id="rf-pw" className="rf-input" type="password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
      </div>
      {err && <div className="rf-err-line" role="alert">{err}</div>}
    </Shell>
  );
}

/* ------------------------------------------------------------------ Compare two folders */
interface CmpItem { path: string; left: string; right: string; dir: boolean; size: number }
interface CmpResult { same: boolean; count: number; seen: number; items: CmpItem[] }
export interface CmpSide { place: string; path: string; label: string; writable: boolean }

const cmpText = (i: CmpItem) =>
  i.left === "only" ? "Only on the left" : i.right === "only" ? "Only on the right" : i.left === "newer" ? "Newer on the left" : i.right === "newer" ? "Newer on the right"
    : i.left === "kind" ? "A folder and a file" : i.left === "content" ? "Same size, other content" : "Another size";

export function CompareModal({ left, right, onCopied, onClose, themeStyle }: { left: CmpSide; right: CmpSide; onCopied: (text: string) => void; onClose: () => void; themeStyle: CSSProperties }) {
  const [res, setRes] = useState<CmpResult | null>(null);
  const [contents, setContents] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let alive = true;
    setRes(null);
    setErr("");
    jpost<CmpResult>("/compare", { place: left.place, left: left.path, place2: right.place, right: right.path, contents })
      .then((r) => alive && setRes(r))
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [left.place, left.path, right.place, right.path, contents, turn]);
  const only = (side: "left" | "right") => (res?.items || []).filter((i) => i[side] === "only");
  const canCopy = left.place === right.place;
  const copy = async (from: CmpSide, to: CmpSide, items: CmpItem[]) => {
    setBusy(true);
    try {
      const by = new Map<string, string[]>();
      for (const i of items) by.set(parent(i.path), [...(by.get(parent(i.path)) || []), join(from.path, i.path)]);
      for (const [dir, paths] of by) await jpost("/copy", { place: from.place, paths, to: join(to.path, dir) });
      onCopied(`${items.length} item${items.length === 1 ? "" : "s"} copied to ${to.label}`);
      setTurn((t) => t + 1);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const l = only("left"), r = only("right");
  return (
    <Shell icon="columns" title="Compare folders" sub={`${left.label}  ↔  ${right.label}`} wide onClose={onClose} themeStyle={themeStyle}
      foot={<>
        <label className="rf-check"><input type="checkbox" checked={contents} onChange={(e) => setContents(e.target.checked)} /> Read every file (slower, finds everything)</label>
        <span className="rf-spacer" />
        {canCopy && right.writable && <button type="button" className="rf-btn" disabled={busy || !l.length} onClick={() => copy(left, right, l)}>Copy {l.length} missing to the right</button>}
        {canCopy && left.writable && <button type="button" className="rf-btn" disabled={busy || !r.length} onClick={() => copy(right, left, r)}>Copy {r.length} missing to the left</button>}
      </>}>
      {err && <div className="rf-err-line" role="alert">{err}</div>}
      {!res && !err && <div className="rf-empty">Comparing…</div>}
      {res?.same && <div className="rf-empty"><Icon name="check" size={18} /> Both folders have the same content.</div>}
      {res && !res.same && (
        <>
          <div className="rf-muted rf-cmp-sum">{res.count.toLocaleString()} difference{res.count === 1 ? "" : "s"} in {res.seen.toLocaleString()} items{res.count > res.items.length ? `, the first ${res.items.length.toLocaleString()} are shown` : ""}</div>
          <div className="rf-cmp" role="list">
            {res.items.map((i) => {
              const [ic, col] = ICON_META[kindOf({ name: i.path, dir: i.dir, size: 0, mtime: 0, type: "" } as Entry)];
              return (
                <div className="rf-cmp-row" role="listitem" key={i.path}>
                  <span style={{ color: col, display: "inline-flex" }}><Icon name={ic} size={14} /></span>
                  <span className="rf-cmp-name" title={i.path}>{i.path}</span>
                  <span className={"rf-cmp-tag " + (i.left === "only" || i.right === "only" ? "one" : "diff")}>{cmpText(i)}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Shell>
  );
}

/* ------------------------------------------------------------------ Files that are there more than once */
interface DupGroup { size: number; paths: string[] }
export function DuplicatesModal({ place, path, label, writable, onDelete, onShow, onClose, themeStyle }: {
  place: string; path: string; label: string; writable: boolean; onDelete: (paths: string[]) => Promise<boolean>; onShow: (path: string) => void; onClose: () => void; themeStyle: CSSProperties;
}) {
  const [res, setRes] = useState<{ waste: number; count: number; groups: DupGroup[] } | null>(null);
  const [err, setErr] = useState("");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let alive = true;
    setRes(null);
    jpost<{ waste: number; count: number; groups: DupGroup[] }>("/duplicates", { place, path })
      .then((r) => {
        if (!alive) return;
        setRes(r);
        setOff(new Set(writable ? r.groups.flatMap((g) => g.paths.slice(1)) : []));
      })
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [place, path, writable, turn]);
  const freed = useMemo(() => (res?.groups || []).reduce((n, g) => n + g.size * g.paths.filter((p) => off.has(p)).length, 0), [res, off]);
  const flip = (g: DupGroup, p: string) => {
    const s = new Set(off);
    if (s.has(p)) s.delete(p);
    else if (g.paths.filter((x) => !s.has(x)).length <= 1) {
      setNote("One of each has to stay.");
      return;
    } else s.add(p);
    setNote("");
    setOff(s);
  };
  return (
    <Shell icon="copy" title="Files that are there more than once" sub={label} wide onClose={onClose} themeStyle={themeStyle}
      foot={res?.groups.length ? <>
        <span className="rf-muted">{note || (writable ? "Ticked files go to the recycle bin. One of each always stays." : "This folder is read-only for you.")}</span>
        <span className="rf-spacer" />
        {writable && <button type="button" className="rf-btn danger" disabled={busy || !off.size} onClick={async () => {
          setBusy(true);
          if (await onDelete([...off].map((p) => join(path, p)))) setTurn((t) => t + 1);
          setBusy(false);
        }}>Delete {off.size} and free {formatSize(freed)}</button>}
      </> : undefined}>
      {err && <div className="rf-err-line" role="alert">{err}</div>}
      {!res && !err && <div className="rf-empty">Reading the files…</div>}
      {res && !res.groups.length && <div className="rf-empty"><Icon name="check" size={18} /> No file is there twice.</div>}
      {res && res.groups.length > 0 && (
        <div className="rf-cmp">
          {res.groups.slice(0, 200).map((g) => (
            <section className="rf-dup" key={g.paths[0]}>
              <header><b>{basename(g.paths[0])}</b><small className="rf-muted">{g.paths.length} × {formatSize(g.size)}</small></header>
              {g.paths.map((p) => (
                <div className="rf-cmp-row" key={p}>
                  {writable && <input type="checkbox" aria-label={`Delete ${p}`} checked={off.has(p)} onChange={() => flip(g, p)} />}
                  <span className="rf-cmp-name" title={p}>{p}</span>
                  <button type="button" className="rf-ib sm" title="Show in its folder" aria-label={`Show ${p} in its folder`} onClick={() => onShow(join(path, p))}><Icon name="folder-open" size={13} /></button>
                </div>
              ))}
            </section>
          ))}
          {res.count > 200 && <div className="rf-muted rf-cmp-sum">The 200 largest groups of {res.count.toLocaleString()} are shown.</div>}
        </div>
      )}
    </Shell>
  );
}

export interface FileCommand { icon: string; name: string; keys?: string; run: () => void }
/** The commands that match what was typed: all of them after ">", otherwise those whose name fits. */
export function matchCommands(commands: FileCommand[], q: string): FileCommand[] {
  const words = q.replace(/^\s*>/, "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !q.trimStart().startsWith(">")) return [];
  return commands.filter((c) => words.every((w) => c.name.toLowerCase().includes(w)));
}
