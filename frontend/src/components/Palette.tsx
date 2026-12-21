import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { openKilo } from "./kilo/bus";
import { api } from "../api";
import { buildNavigation } from "../core/navigation";
import { safeHref } from "../lib/safe";
import { useApp } from "../store";
import { Icon } from "./bits";
import { useNotices } from "../lib/notifyState";
import { useDialogFocus, useWindow } from "./ui";

interface PersonHit {
  key?: string;
  label?: string;
  sub?: string;
  username?: string;
  name?: string;
  department?: string;
  title?: string;
}

export function Palette({ onClose, initialQuery = "" }: { onClose: () => void; initialQuery?: string }) {
  const { me, can } = useApp();
  const unread = useNotices().data?.unread || 0;
  const nav = useNavigate();
  const { open } = useWindow();
  const [q, setQ] = useState(initialQuery);
  const [catFilter, setCatFilter] = useState("All");
  const [idx, setIdx] = useState(0);
  const [people, setPeople] = useState<PersonHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const palRef = useRef<HTMLDivElement>(null);

  useDialogFocus(palRef, onClose);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Optional live AD/people directory suggestions as user types >= 2 chars
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) {
      setPeople([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      api
        .get<{ items?: PersonHit[]; people?: PersonHit[] }>(`/api/directory/search?kind=user&limit=6&q=${encodeURIComponent(s)}`)
        .then(d => {
          if (alive) setPeople((d.items || d.people || []).slice(0, 6));
        })
        .catch(() => {
          if (alive) setPeople([]);
        });
    }, 160);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const { searchEntries } = useMemo(
    () => buildNavigation({ me, can, unread, hasLine: false }),
    [me, can, unread]
  );

  const combined = useMemo(() => {
    const personEntries =
      catFilter === "All"
        ? people
            .map(p => {
              const uname = p.key || p.username || "";
              if (!uname) return null;
              return {
                label: p.label || p.name || uname,
                hint: p.sub || [p.title, p.department, `@${uname}`].filter(Boolean).join(" · "),
                icon: "user",
                to: `/people/${encodeURIComponent(uname)}`,
                external: false,
                openWindow: false,
                color: undefined as [string, string] | undefined,
                cat: "People",
                kind: "Person" as const,
              };
            })
            .filter((x): x is NonNullable<typeof x> => !!x)
        : [];
    const s = q.trim().toLowerCase();
    const base = searchEntries.filter(x => {
      if (catFilter !== "All" && x.kind !== catFilter) return false;
      if (!s) return true;
      return `${x.label} ${x.hint} ${x.cat}`.toLowerCase().includes(s);
    });
    return [...personEntries, ...base].slice(0, 48);
  }, [searchEntries, people, q, catFilter]);

  useEffect(() => {
    setIdx(0);
  }, [q, catFilter]);

  const launch = (item: (typeof combined)[number]) => {
    onClose();
    if (item.openWindow) {
      open(item.to, item.label);
    } else if (item.external) {
      const u = safeHref(item.to);
      if (u) window.open(u, "_blank", "noopener,noreferrer");
    } else {
      nav(item.to);
    }
  };

  const askAssistant = () => {
    const query = q.trim();
    onClose();
    openKilo("chat", query || undefined);
  };

  return (
    <div className="scrim" onClick={onClose}>
      <div ref={palRef} tabIndex={-1} className="pal glass anim-pop" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Universal Command Palette">
        <div className="pal-i">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx(v => Math.min(Math.max(0, combined.length - 1), v + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx(v => Math.max(0, v - 1));
              } else if (e.key === "Enter" && combined[idx]) {
                e.preventDefault();
                launch(combined[idx]);
              }
            }}
            placeholder="Jump to any page, console, person, action — or ask KILO…"
          />
          {q.trim() && (
            <button type="button" className="btn xs primary" onClick={askAssistant}>
              <Icon name="sparkles" size={12} /> Ask AI
            </button>
          )}
          <kbd className="st-hide-sm" onClick={onClose} style={{ cursor: "pointer" }}>Esc</kbd>
          <button type="button" className="pal-close" onClick={onClose} aria-label="Close search" title="Close (Esc)">
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="pal-tabs">
          {(["All", "Page", "Console", "Action", "Window"] as const).map(k => (
            <button key={k} type="button" className={catFilter === k ? "on" : ""} onClick={() => setCatFilter(k)}>
              {k === "All" ? "Everything" : k + "s"}
            </button>
          ))}
        </div>

        <div className="pal-list">
          {combined.map((it, n) => (
            <button
              key={`${it.to}-${it.label}-${n}`}
              type="button"
              className={"pal-row" + (n === idx ? " on" : "")}
              onMouseEnter={() => setIdx(n)}
              onClick={() => launch(it)}
            >
              <i style={it.color ? { background: `linear-gradient(135deg,${it.color[0]},${it.color[1]})`, color: "#fff" } : undefined}>
                <Icon name={it.icon} size={16} />
              </i>
              <div>
                <b>{it.label}</b>
                <small>{it.hint}</small>
              </div>
              <span className="pal-kind">{it.kind}</span>
            </button>
          ))}
          {!combined.length && (
            <div className="faint" style={{ padding: 24, textAlign: "center" }}>
              No direct match for “{q}” — press <b>Ask AI</b> above to search knowledge &amp; guides.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Palette;
