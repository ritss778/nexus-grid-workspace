// The icon menu: icon pack, product-logo style and tile colour (Appearance panel), and the per-app picker
// (Apps page → "Edit icons" → tap an app): product logo (native), any 3D icon, any line icon, or back to default.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, ICON_NAMES } from "../components/bits";
import AppIcon, { BRAND_LIST, brandFor, Glyph, hueFor, ICON3D } from "./AppIcon";
import { type IconChoice, type IconPack, type LogoMode, saveIconPrefs, setIconOverride, type TileTint, useIconPrefs } from "./iconPrefs";

const PACKS: [IconPack, string, string][] = [["line", "Line", "Thin icons on theme-tinted tiles"], ["3d", "3D", "Fluent 3D objects"], ["auto", "Auto", "Line in light themes, 3D in dark"]];
const LOGOS: [LogoMode, string][] = [["theme", "Theme colour"], ["brand", "Brand colours"], ["off", "No logos"]];
const TINTS: [TileTint, string][] = [["app", "Each app's colour"], ["accent", "Theme accent"], ["mono", "Neutral"]];
const SAMPLES: [string, string, string, string][] = [["/tickets", "Tickets", "ticket", "#ff375f"], ["/t/vault", "Vault", "lock", "#30b0c7"], ["/consoles/servers", "Servers", "server", "#5e5ce6"], ["ext:grafana", "Grafana", "chart", "#ff9f0a"], ["/calendar", "Calendar", "calendar", "#34c759"], ["/people", "People", "users", "#0a84ff"]];

/** Appearance panel section */
export function IconSettings() {
  const [p] = useIconPrefs();
  const custom = Object.keys(p.overrides).length;
  return (
    <div className="ic-settings">
      <h3>Icons &amp; logos</h3>
      <div className="ic-sample" aria-label="Preview">{SAMPLES.map(([id, l, i, h]) => <AppIcon key={id} id={id} label={l} icon={i} hue={h} size={40} title={l} />)}</div>
      <div className="ic-lbl">Icon pack</div>
      <div className="seg" style={{ marginBottom: 8 }}>{PACKS.map(([k, l, t]) => <button key={k} type="button" title={t} className={p.pack === k ? "on" : ""} onClick={() => saveIconPrefs({ pack: k })}>{l}</button>)}</div>
      <div className="ic-lbl">Product logos</div>
      <div className="seg" style={{ marginBottom: 8 }}>{LOGOS.map(([k, l]) => <button key={k} type="button" className={p.logos === k ? "on" : ""} onClick={() => saveIconPrefs({ logos: k })}>{l}</button>)}</div>
      <div className="ic-lbl">Tile colour</div>
      <div className="seg" style={{ marginBottom: 8 }}>{TINTS.map(([k, l]) => <button key={k} type="button" className={p.tint === k ? "on" : ""} onClick={() => saveIconPrefs({ tint: k })}>{l}</button>)}</div>
      <p className="faint ic-hint">Change one app's icon: <b>Apps</b> → <b>Edit icons</b> → tap the app.{custom > 0 && <> You have {custom} custom icon{custom > 1 ? "s" : ""}. <button type="button" className="linkish" onClick={() => saveIconPrefs({ overrides: {} })}>Reset all</button></>}</p>
    </div>
  );
}

type Tab = "suggested" | "logos" | "3d" | "line";

/** Per-app picker (modal) */
export function IconPicker({ id, label, icon, hue, onClose }: { id: string; label: string; icon: string; hue?: string; onClose: () => void }) {
  const [p] = useIconPrefs();
  const [tab, setTab] = useState<Tab>("suggested"), [q, setQ] = useState("");
  const cur = p.overrides[id];
  const native = brandFor(label, id);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const pick = (c: IconChoice | null) => { setIconOverride(id, c); onClose(); };
  const same = (c: IconChoice) => JSON.stringify(c) === JSON.stringify(cur);
  const f = q.trim().toLowerCase();
  const list = useMemo(() => {
    if (tab === "logos") return Object.entries(BRAND_LIST).filter(([k, b]) => !f || k.includes(f) || b.title.toLowerCase().includes(f)).map(([k, b]) => ({ c: { kind: "brand", key: k } as IconChoice, t: b.title }));
    if (tab === "3d") return Object.keys(ICON3D).filter(k => !f || k.includes(f) || ICON3D[k].includes(f)).map(k => ({ c: { kind: "3d", name: k } as IconChoice, t: ICON3D[k].replace(/-/g, " ") }));
    if (tab === "line") return ICON_NAMES.filter(k => !f || k.includes(f)).map(k => ({ c: { kind: "line", name: k } as IconChoice, t: k.replace(/-/g, " ") }));
    const s: { c: IconChoice; t: string }[] = [];
    if (native) { s.push({ c: { kind: "brand", key: native }, t: `${BRAND_LIST[native].title} logo` }); if (BRAND_LIST[native].color) s.push({ c: { kind: "brand", key: native, colour: true }, t: `${BRAND_LIST[native].title} logo, brand colours` }); }
    if (ICON3D[icon]) s.push({ c: { kind: "3d", name: icon }, t: "3D" });
    s.push({ c: { kind: "line", name: icon }, t: "Line" });
    return s;
  }, [tab, f, native, icon]);
  const preview = (c: IconChoice) => c.kind === "brand" ? { kind: "logo" as const, key: c.key, colour: !!c.colour } : c.kind === "3d" ? { kind: "3d" as const, slug: ICON3D[c.name] } : { kind: "line" as const, name: c.name };
  return createPortal(
    <div className="ic-pick-back" onClick={onClose}>
      <div className="ic-pick" role="dialog" aria-modal="true" aria-label={`Icon for ${label}`} onClick={e => e.stopPropagation()}>
        <header><AppIcon id={id} label={label} icon={icon} hue={hue} size={44} /><div><b>{label}</b><small>{cur ? "Custom icon" : native ? `Default: ${BRAND_LIST[native].title} logo` : "Default: icon pack"}</small></div>
          <button type="button" className="ib sm" onClick={onClose} aria-label="Close"><Icon name="x" /></button></header>
        <div className="seg ic-tabs">{(["suggested", "logos", "3d", "line"] as Tab[]).map(t => <button key={t} type="button" className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{{ suggested: "Suggested", logos: "Logos", "3d": "3D", line: "Line" }[t]}</button>)}</div>
        {tab !== "suggested" && <div className="search2 ic-q"><Icon name="search" size={14} /><input autoFocus placeholder="Search icons…" value={q} onChange={e => setQ(e.target.value)} /></div>}
        <div className={`ic-grid ${tab === "suggested" ? "big" : ""}`}>
          {list.map(({ c, t }) => (
            <button key={JSON.stringify(c)} type="button" className={`ic-opt ${same(c) ? "on" : ""}`} title={t} onClick={() => pick(c)}>
              <i className="ga-ic" data-k={c.kind === "brand" ? (c.colour ? "logo-c" : "logo") : c.kind} data-tint={p.tint} style={{ ["--ic-hue" as string]: p.tint === "accent" ? "var(--st-accent)" : p.tint === "mono" ? "var(--st-muted)" : hue || hueFor(id), ["--ic-s" as string]: tab === "suggested" ? "52px" : "40px" }}>
                <Glyph r={preview(c)} size={tab === "suggested" ? 52 : 40} />
              </i>
              {tab === "suggested" && <span>{t}</span>}
            </button>))}
          {!list.length && <p className="faint">Nothing matches “{q}”.</p>}
        </div>
        <footer><button type="button" className="btn" onClick={() => pick(null)} disabled={!cur}>Back to default</button><button type="button" className="btn primary" onClick={onClose}>Done</button></footer>
      </div>
    </div>, document.body);
}
