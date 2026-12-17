// Type-ahead pickers for people and groups (AD directory), used by billing, asset confirmation and other forms.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { readFileUpload } from "../lib/safe";
import { Icon } from "./bits";

export interface Hit { kind: string; key: string; label: string; sub: string }

function useSearch(q: string, kind: string) {
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (!q.trim()) { setHits([]); return; }
    let alive = true;
    const t = setTimeout(() => api.get<{ items: Hit[] }>(`/api/directory/search?kind=${kind}&limit=10&q=${encodeURIComponent(q)}`).then(d => { if (alive) setHits(d.items || []); }).catch(() => { if (alive) setHits([]); }), 180);
    return () => { alive = false; clearTimeout(t); };
  }, [q, kind]);
  return hits;
}

/** One person: shows their name, stores the login. */
export function PersonPicker({ value, label, onChange, placeholder = "Type a name…" }: { value: string; label?: string; onChange: (username: string, name: string) => void; placeholder?: string }) {
  const [q, setQ] = useState(""), [open, setOpen] = useState(false), [focused, setFocused] = useState(false), [i, setI] = useState(0);
  const blurTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);
  const hits = useSearch(q, "user");
  const pick = (h: Hit) => { onChange(h.key, h.label); setQ(""); setOpen(false); setFocused(false); };
  if (value && !open) return (
    <div className="pick-val"><span className="avatar sm">{(label || value).slice(0, 2).toUpperCase()}</span><span><b>{label || value}</b><small>{value}</small></span>
      <button type="button" className="ib sm" title="Change" aria-label="Change person" onClick={() => { setOpen(true); setFocused(true); }}><Icon name="pencil" size={13} /></button>
      <button type="button" className="ib sm" title="Clear" aria-label="Clear person" onClick={() => onChange("", "")}><Icon name="x" size={13} /></button></div>
  );
  return (
    <div className="pick">
      <input className="input" autoFocus={open} placeholder={placeholder} value={q}
        onFocus={() => { window.clearTimeout(blurTimer.current); setFocused(true); }}
        onChange={e => { setQ(e.target.value); setFocused(true); setI(0); }}
        onBlur={() => { blurTimer.current = window.setTimeout(() => { setFocused(false); setOpen(false); }, 150); }}
        onKeyDown={e => { if (e.key === "ArrowDown" && hits.length) { setI(x => Math.min(x + 1, hits.length - 1)); e.preventDefault(); } else if (e.key === "ArrowUp" && hits.length) { setI(x => Math.max(0, x - 1)); e.preventDefault(); } else if (e.key === "Enter" && hits[i]) { pick(hits[i]); e.preventDefault(); } else if (e.key === "Escape") { setFocused(false); setOpen(false); } }} />
      {focused && hits.length > 0 && <ul className="pick-list">{hits.map((h, n) => <li key={h.key}><button type="button" className={n === i ? "on" : ""} onMouseDown={e => { e.preventDefault(); pick(h); }}><Icon name="user" size={14} /><span><b>{h.label}</b><small>{h.sub}</small></span></button></li>)}</ul>}
    </div>
  );
}

/** Several people and/or groups as chips. */
export function MultiPicker({ value, onChange, kinds = "all", placeholder = "Add people or groups…" }: { value: Hit[]; onChange: (v: Hit[]) => void; kinds?: string; placeholder?: string }) {
  const [q, setQ] = useState(""), [focused, setFocused] = useState(false), [i, setI] = useState(0);
  const blurTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);
  const hits = useSearch(q, kinds).filter(h => (h.kind === "user" || h.kind === "group") && !value.some(v => v.kind === h.kind && v.key === h.key));
  const inp = useRef<HTMLInputElement>(null);
  const add = (h: Hit) => { onChange([...value, h]); setQ(""); inp.current?.focus(); };
  return (
    <div className="pick multi" onClick={() => inp.current?.focus()}>
      <div className="pick-chips">
        {value.map(v => <span key={v.kind + v.key} className={"chip " + v.kind}><Icon name={v.kind === "group" ? "users" : "user"} size={12} />{v.label}<button type="button" aria-label={`Remove ${v.label}`} onClick={() => onChange(value.filter(x => x !== v))}><Icon name="x" size={11} /></button></span>)}
        <input ref={inp} className="pick-in" placeholder={value.length ? "" : placeholder} value={q}
          onFocus={() => { window.clearTimeout(blurTimer.current); setFocused(true); }}
          onBlur={() => { blurTimer.current = window.setTimeout(() => setFocused(false), 150); }}
          onChange={e => { setQ(e.target.value); setFocused(true); setI(0); }}
          onKeyDown={e => { if (e.key === "ArrowDown" && hits.length) { setI(x => Math.min(x + 1, hits.length - 1)); e.preventDefault(); } else if (e.key === "ArrowUp" && hits.length) { setI(x => Math.max(0, x - 1)); e.preventDefault(); } else if (e.key === "Enter" && hits[i]) { add(hits[i]); e.preventDefault(); } else if (e.key === "Escape") setFocused(false); else if (e.key === "Backspace" && !q && value.length) onChange(value.slice(0, -1)); }} />
      </div>
      {focused && hits.length > 0 && <ul className="pick-list">{hits.map((h, n) => <li key={h.kind + h.key}><button type="button" className={n === i ? "on" : ""} onMouseDown={e => { e.preventDefault(); add(h); }}><Icon name={h.kind === "group" ? "users" : "user"} size={14} /><span><b>{h.label}</b><small>{h.kind === "group" ? "Group · " : ""}{h.sub}</small></span></button></li>)}</ul>}
    </div>
  );
}

export const fileToB64 = async (f: File) => (await readFileUpload(f, { maxBytes: 128 * 1024 * 1024 })).data;
