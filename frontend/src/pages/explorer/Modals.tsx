import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../components/bits";
import {
  ICON_META,
  THEMES,
  formatSize,
  jget,
  join,
  kindOf,
  type Entry,
  type Fav,
  type NetLoc,
  type Place,
} from "./types";

/* ------------------------------------------------------------------ Settings Popover */
export function SettingsPopover({
  themeId,
  onTheme,
  showHiddenInfo,
  onTogglePreview,
  onOpenShortcuts,
  onClose,
}: {
  themeId: string;
  onTheme: (id: string) => void;
  showHiddenInfo: boolean;
  onTogglePreview: () => void;
  onOpenShortcuts: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    addEventListener("mousedown", h);
    addEventListener("keydown", k);
    return () => {
      removeEventListener("mousedown", h);
      removeEventListener("keydown", k);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="rf-popover gm-origin-menu" role="dialog" aria-label="Explorer settings">
      <div className="rf-pop-h">
        <b>Theme</b>
        <span className="rf-muted">Saved in browser</span>
      </div>
      <div className="rf-theme-grid">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            className={"rf-theme-swatch" + (themeId === t.id ? " on" : "")}
            onClick={() => onTheme(t.id)}
            title={t.name}
          >
            <span className="rf-swatch-box" style={{ background: t.bg, borderColor: t.surface }}>
              <i style={{ background: t.surface }} />
              <em style={{ background: t.accent }} />
            </span>
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      <hr className="rf-hr" />
      <button type="button" className="rf-pop-item" onClick={onTogglePreview}>
        <Icon name="panel-right" size={14} />
        <span>Preview pane</span>
        <small>{showHiddenInfo ? "On" : "Off"} · Alt+P</small>
      </button>
      <button
        type="button"
        className="rf-pop-item"
        onClick={() => {
          onClose();
          onOpenShortcuts();
        }}
      >
        <Icon name="help" size={14} />
        <span>Keyboard shortcuts</span>
        <small>?</small>
      </button>
      <div className="rf-pop-credit">Inspired by rustyfiles (MIT)</div>
    </div>
  );
}

/* ------------------------------------------------------------------ Quick Search (Ctrl+K / Alt+Space) */
interface QuickHit {
  id: string;
  label: string;
  sub: string;
  kind: "place" | "fav" | "recent" | "item";
  icon: string;
  color?: string;
  place: string;
  path: string;
  entry?: Entry;
}

export function QuickSearchPalette({
  curPlace,
  curPath,
  places,
  favs,
  recent,
  curItems,
  onPickFolder,
  onPickEntry,
  onClose,
  themeStyle,
}: {
  curPlace: string;
  curPath: string;
  places: Place[];
  favs: Fav[];
  recent: Fav[];
  curItems: Entry[];
  onPickFolder: (place: string, path: string) => void;
  onPickEntry: (place: string, path: string, entry: Entry) => void;
  onClose: () => void;
  themeStyle: CSSProperties;
}) {
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2 || !curPlace) {
      setRemote(null);
      setBusy(false);
      return;
    }
    let alive = true;
    setBusy(true);
    const timer = window.setTimeout(() => {
      jget<{ items: Entry[] }>(
        `/search?place=${encodeURIComponent(curPlace)}&path=${encodeURIComponent(curPath)}&q=${encodeURIComponent(s)}`
      )
        .then((res) => {
          if (alive) setRemote(res.items || []);
        })
        .catch(() => {
          if (alive) setRemote([]);
        })
        .finally(() => {
          if (alive) setBusy(false);
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, curPlace, curPath]);

  const placeLabel = (k: string) => places.find((x) => x.key === k)?.label || k;

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out: QuickHit[] = [];
    const seen = new Set<string>();

    const push = (h: QuickHit) => {
      if (seen.has(h.id)) return;
      seen.add(h.id);
      out.push(h);
    };

    for (const f of favs) {
      if (!s || f.label.toLowerCase().includes(s) || f.path.toLowerCase().includes(s)) {
        push({
          id: `fav:${f.place}|${f.path}`,
          label: f.label,
          sub: `Favourite · ${placeLabel(f.place)}${f.path ? ` / ${f.path}` : ""}`,
          kind: "fav",
          icon: "star",
          color: "#F0B44A",
          place: f.place,
          path: f.path,
        });
      }
    }

    for (const r of recent) {
      if (!s || r.label.toLowerCase().includes(s) || r.path.toLowerCase().includes(s)) {
        push({
          id: `rec:${r.place}|${r.path}`,
          label: r.label,
          sub: `Recent · ${placeLabel(r.place)}${r.path ? ` / ${r.path}` : ""}`,
          kind: "recent",
          icon: "history",
          place: r.place,
          path: r.path,
        });
      }
    }

    for (const pl of places) {
      if (!s || pl.label.toLowerCase().includes(s) || pl.key.toLowerCase().includes(s)) {
        push({
          id: `pl:${pl.key}`,
          label: pl.label,
          sub: "Place",
          kind: "place",
          icon: pl.key === "me" ? "home" : "hard-drive",
          place: pl.key,
          path: "",
        });
      }
    }

    if (s) {
      for (const e of curItems) {
        if (e.name.startsWith(".")) continue;
        if (e.name.toLowerCase().includes(s)) {
          const [ic, col] = ICON_META[kindOf(e)];
          const full = join(curPath, e.rel ?? e.name);
          push({
            id: `cur:${curPlace}|${full}`,
            label: e.name,
            sub: `${e.dir ? "Folder" : formatSize(e.size)} · Current folder`,
            kind: "item",
            icon: ic,
            color: col,
            place: curPlace,
            path: full,
            entry: e,
          });
        }
      }
    }

    if (remote) {
      for (const e of remote.slice(0, 60)) {
        if (e.name.startsWith(".")) continue;
        const [ic, col] = ICON_META[kindOf(e)];
        const full = join(curPath, e.rel ?? e.name);
        push({
          id: `rem:${curPlace}|${full}`,
          label: e.name,
          sub: `${e.dir ? "Folder" : formatSize(e.size)} · ${full}`,
          kind: "item",
          icon: ic,
          color: col,
          place: curPlace,
          path: full,
          entry: e,
        });
      }
    }

    return out.slice(0, 80);
  }, [q, favs, recent, places, curItems, remote, curPlace, curPath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setHi(0);
  }, [q, hits.length]);

  const choose = (h: QuickHit) => {
    onClose();
    if (h.entry && !h.entry.dir) {
      onPickEntry(h.place, h.path, h.entry);
    } else {
      onPickFolder(h.place, h.path);
    }
  };

  return (
    <div className="rf-scrim rf-portal top" style={themeStyle} onClick={onClose}>
      <div
        className="rf-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rf-pal-input">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            placeholder={`Jump to favourite, recent folder, or search in ${curPath || placeLabel(curPlace)}…`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setHi((v) => Math.min(v + 1, Math.max(0, hits.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((v) => Math.max(0, v - 1));
              } else if (e.key === "Enter" && hits[hi]) {
                e.preventDefault();
                choose(hits[hi]);
              }
            }}
          />
          {busy && <span className="rf-muted" style={{ fontSize: 11 }}>Searching…</span>}
          <kbd>Esc</kbd>
        </div>

        <div className="rf-pal-list">
          {hits.length === 0 ? (
            <div className="rf-empty" style={{ minHeight: 110 }}>
              {busy ? "Searching…" : "No matching folders or files."}
            </div>
          ) : (
            hits.map((h, i) => (
              <button
                key={h.id}
                type="button"
                className={"rf-pal-row" + (i === hi ? " on" : "")}
                onMouseEnter={() => setHi(i)}
                onClick={() => choose(h)}
              >
                <span className="rf-pal-ic" style={{ color: h.color }}>
                  <Icon name={h.icon} size={15} />
                </span>
                <span className="rf-pal-text">
                  <b>{h.label}</b>
                  <small>{h.sub}</small>
                </span>
                <span className="rf-pal-tag">{h.kind}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Keyboard Shortcuts Sheet */
export function ShortcutsModal({
  onClose,
  themeStyle,
}: {
  onClose: () => void;
  themeStyle: CSSProperties;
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

  const groups: { title: string; items: [string, string][] }[] = [
    {
      title: "Navigation & Tabs",
      items: [
        ["Ctrl+T / Ctrl+W", "New tab / Close tab"],
        ["Ctrl+Tab", "Next tab"],
        ["Middle-click tab", "Close tab"],
        ["Alt+← / Alt+→", "Back / Forward"],
        ["Backspace / Alt+↑", "Parent folder"],
        ["Enter", "Open folder, archive, or file"],
        ["Ctrl+K / Alt+Space", "Quick search palette"],
      ],
    },
    {
      title: "Views & Panels",
      items: [
        ["Ctrl+1 .. Ctrl+5", "Details / Grid / List / Columns / Photos"],
        ["F3", "Toggle Dual Pane"],
        ["Alt+P", "Toggle Preview pane"],
        ["Ctrl+F", "Focus filter box"],
        ["Type letters", "Jump to matching item"],
      ],
    },
    {
      title: "File Operations",
      items: [
        ["Space", "DirectLook (or Compare 2 text files)"],
        ["Ctrl+C / Ctrl+X / Ctrl+V", "Copy / Cut / Paste"],
        ["F5 / F6", "Copy / Move to other pane (Dual Pane)"],
        ["Ctrl+Shift+N", "New folder"],
        ["F2", "Rename (or Bulk Rename if multi-selected)"],
        ["Del / Shift+Del", "Move to Recycle bin / Delete permanently"],
        ["Ctrl+Z / Ctrl+Y", "Undo / Redo"],
        ["Ctrl+A", "Select all"],
      ],
    },
  ];

  return (
    <div className="rf-scrim rf-portal" style={themeStyle} onClick={onClose}>
      <div
        className="rf-modal lg"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rf-modal-head">
          <div className="rf-modal-title">
            <Icon name="help" size={16} />
            <b>Keyboard shortcuts</b>
          </div>
          <button type="button" className="rf-ib" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="rf-kbd-grid">
          {groups.map((g) => (
            <section key={g.title} className="rf-kbd-sec">
              <h4>{g.title}</h4>
              {g.items.map(([k, desc]) => (
                <div key={k} className="rf-kbd-row">
                  <kbd>{k}</kbd>
                  <span>{desc}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Extract To Modal */
export function ExtractToModal({
  archiveName,
  defaultDir,
  selectedCount,
  onConfirm,
  onClose,
  themeStyle,
}: {
  archiveName: string;
  defaultDir: string;
  selectedCount: number;
  onConfirm: (toDir: string) => void;
  onClose: () => void;
  themeStyle: CSSProperties;
}) {
  const [to, setTo] = useState(defaultDir);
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
    <div className="rf-scrim rf-portal" style={themeStyle} onClick={onClose}>
      <div
        className="rf-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Extract archive"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rf-modal-head">
          <div className="rf-modal-title">
            <Icon name="archive" size={15} />
            <b>Extract {selectedCount > 0 ? `${selectedCount} selected` : archiveName}</b>
          </div>
          <button type="button" className="rf-ib" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="rf-modal-body">
          <div className="rf-field">
            <label>Destination folder path (relative to current place, blank = root)</label>
            <input
              className="rf-input"
              autoFocus
              value={to}
              placeholder="e.g. Projects/Unpacked"
              onChange={(e) => setTo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onConfirm(to.trim().replace(/^\/+|\/+$/g, ""));
              }}
            />
          </div>
        </div>
        <footer className="rf-modal-foot">
          <button type="button" className="rf-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="rf-btn primary"
            onClick={() => onConfirm(to.trim().replace(/^\/+|\/+$/g, ""))}
          >
            Extract
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Network Help */
export function NetHelp({
  addr,
  smb,
  onCopy,
}: {
  addr: string;
  smb?: string;
  onCopy: (t: string) => void;
}) {
  const web = /^https?:/i.test(addr);
  const unc = web ? "" : addr.startsWith("smb://") ? "\\\\" + addr.slice(6).replace(/\//g, "\\") : addr;
  const smbUrl = web
    ? ""
    : smb || (addr.startsWith("smb://") ? addr : "smb://" + addr.replace(/^\\\\/, "").replace(/\\/g, "/"));
  const [os, setOs] = useState(() =>
    /Mac/.test(navigator.platform)
      ? "mac"
      : /Android/.test(navigator.userAgent)
      ? "android"
      : /Linux/.test(navigator.platform)
      ? "linux"
      : "windows"
  );
  if (web)
    return (
      <div style={{ display: "grid", gap: 10 }}>
        <pre className="code">{addr}</pre>
        <div className="row-flex">
          <a className="btn sm primary" href={addr} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={14} />
            Open
          </a>
          <button className="btn sm" onClick={() => onCopy(addr)}>
            <Icon name="copy" size={14} />
            Copy
          </button>
        </div>
      </div>
    );
  const steps: Record<string, [string, string[]]> = {
    windows: [
      unc,
      [
        "Press Win+E (File Explorer).",
        "Paste the address into the address bar and press Enter — or right-click This PC → Map network drive… and paste it as the folder.",
        "Sign in with your company user name and password if asked (CORP\\username).",
      ],
    ],
    mac: [
      smbUrl,
      [
        "In Finder press Cmd+K (Go → Connect to Server).",
        "Paste the address and press Connect.",
        "Choose Registered User and sign in with your company user name and password.",
      ],
    ],
    linux: [
      smbUrl,
      [
        "In Files (Nautilus/Dolphin) open Other Locations / Network.",
        "Paste the address into Connect to Server.",
        "Sign in with your company account (domain CORP).",
      ],
    ],
    android: [
      smbUrl,
      [
        "Install a file app with SMB support (e.g. CX File Explorer or Solid Explorer).",
        "Add a network location (SMB) with server 192.168.1.10 and your company account.",
        "Works on the office Wi-Fi or with the VPN on.",
      ],
    ],
  };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="seg">
        {[
          ["windows", "Windows"],
          ["mac", "macOS"],
          ["linux", "Linux"],
          ["android", "Android"],
        ].map(([k, l]) => (
          <button key={k} className={os === k ? "on" : ""} onClick={() => setOs(k)}>
            {l}
          </button>
        ))}
      </div>
      <pre className="code">{steps[os][0]}</pre>
      <div className="row-flex">
        <button className="btn sm primary" onClick={() => onCopy(steps[os][0])}>
          <Icon name="copy" size={14} />
          Copy address
        </button>
      </div>
      <ol className="en-steps">
        {steps[os][1].map((t, i) => (
          <li key={i}>
            <span>{i + 1}</span>
            <div>{t}</div>
          </li>
        ))}
      </ol>
      <small className="faint">
        Network folders open only in the office or with the VPN connected. Here in the browser the same folders work
        from anywhere.
      </small>
    </div>
  );
}

export function netLocationInit(): NetLoc {
  return { label: "", addr: "" };
}
