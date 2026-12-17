import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const KIND_ICON: Record<string, string> = { asset: "laptop", license: "key", accessory: "package", consumable: "layers" };

export function itemIcon(it: Item) {
  if (it.kind && it.kind !== "asset") return KIND_ICON[it.kind] || "box";
  const c = `${it.category || ""} ${it.name || ""} ${it.model || ""}`.toLowerCase();
  const m: [RegExp, string][] = [
    [/monitor|display|screen/, "monitor"],
    [/laptop|notebook|vivobook|thinkpad|macbook|elitebook/, "laptop"],
    [/server|nas/, "server"],
    [/desktop|pc\b|workstation|tower/, "monitor"],
    [/printer|label/, "printer"],
    [/phone|mobile|iphone|galaxy/, "smartphone"],
    [/tablet|ipad|tab\b/, "smartphone"],
    [/router|switch|access point|firewall|network/, "router"],
    [/usb|flash|drive|disk|ssd|storage/, "hard-drive"],
    [/keyboard|mouse/, "sliders"],
    [/headset|camera|webcam/, "camera"],
    [/ups|power|battery/, "zap"],
    [/licen[cs]e|software/, "key"],
  ];
  return (m.find(([r]) => r.test(c)) || [null, "box"])[1];
}

export function AssetSuggestInput({
  value,
  placeholder,
  disabled,
  noSuggest,
  onChange,
  onPick,
}: {
  value: string;
  placeholder: string;
  disabled?: boolean;
  noSuggest?: boolean;
  onChange: (v: string) => void;
  onPick: (a: Item) => void;
}) {
  const [hits, setHits] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number }>({ left: 0, top: 0, width: 320, maxH: 260 });
  const ref = useRef<HTMLDivElement>(null);
  const updatePos = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const goUp = below < 180 && above > below;
    const maxH = Math.max(140, Math.min(280, goUp ? above : below));
    const left = Math.min(r.left, Math.max(8, innerWidth - Math.max(r.width, 320) - 8));
    const width = Math.max(r.width, 320);
    setPos(goUp ? { left, bottom: innerHeight - r.top + 4, width, maxH } : { left, top: r.bottom + 4, width, maxH });
  }, []);
  const blurTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);
  useEffect(() => {
    if (!open) return;
    updatePos();
    addEventListener("resize", updatePos);
    addEventListener("scroll", updatePos, true);
    return () => {
      removeEventListener("resize", updatePos);
      removeEventListener("scroll", updatePos, true);
    };
  }, [open, updatePos]);
  useEffect(() => {
    if (disabled || !open || noSuggest) { setHits([]); return; }
    const q = value.trim();
    if (q.length < 3) { setHits([]); return; }
    let alive = true;
    const id = window.setTimeout(() => {
      api.get<{ assets: Item[] }>(`/api/my-assets/suggest?q=${encodeURIComponent(q)}`)
        .then(d => { if (alive) { setHits(d.assets || []); updatePos(); } })
        .catch(() => { if (alive) setHits([]); });
    }, 200);
    return () => { alive = false; window.clearTimeout(id); };
  }, [value, open, disabled, noSuggest, updatePos]);
  return (
    <div className="ac" ref={ref}>
      <input
        className="input"
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onFocus={() => { window.clearTimeout(blurTimer.current); setOpen(true); updatePos(); }}
        onBlur={() => { blurTimer.current = window.setTimeout(() => setOpen(false), 160); }}
        onKeyDown={e => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}
        onChange={e => { onChange(e.target.value); setOpen(true); updatePos(); }}
      />
      {open && hits.length > 0 && createPortal(
        <div className="ac-list glass portal" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }} onMouseDown={e => e.preventDefault()}>
          {hits.map(a => (
            <button key={a.id} type="button" onMouseDown={() => { onPick(a); setOpen(false); }}>
              <span>
                <b>{a.tag ? `${a.tag} · ` : ""}{a.name || a.model || "Asset"}</b>
                <small className="faint"> {[a.model, a.serial && `S/N ${a.serial}`, a.category, a.assigned && `assigned: ${a.assigned}`].filter(Boolean).join(" · ")}</small>
              </span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
