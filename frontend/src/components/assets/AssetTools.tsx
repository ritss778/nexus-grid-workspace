// Assets console tools: export menu, bulk import with dry run, QR box, scanner and label printing.
// The server (backend/app/assets_io.py) enforces company scope on every call; these only present and submit.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, BASE } from "../../api";
import { Icon } from "../bits";
import { Modal } from "../ui";

export type IoKind = "hardware" | "accessories" | "consumables" | "components" | "licenses" | "sims";
const FMTS: [string, string][] = [["xlsx", "Excel (.xlsx)"], ["csv", "CSV (.csv)"], ["xml", "XML (.xml)"]];

const download = (href: string) => { const a = document.createElement("a"); a.href = href; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); };
const saveBlob = (name: string, text: string, type = "text/csv;charset=utf-8") => { const u = URL.createObjectURL(new Blob(["\ufeff" + text], { type })); const a = document.createElement("a"); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); };
const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ------------------------------------------------------------------ export menu
export function ExportMenu({ kind, selected, canImport, onImport }: { kind: IoKind; selected?: number[]; canImport?: boolean; onImport?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const url = (fmt: string, extra = "") => `${BASE}/api/assets/export/${kind}?fmt=${fmt}${extra}`;
  const go = (href: string) => { download(href); setOpen(false); };
  return (
    <div className="ia-menu" ref={ref}>
      <button className="btn sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}><Icon name="download" size={14} /> Export</button>
      {open && (
        <div className="ia-menu-pop" role="menu">
          <p className="ia-menu-h">{selected?.length ? `Selected (${selected.length})` : "Everything you can see"}</p>
          {FMTS.map(([f, l]) => <button key={f} role="menuitem" onClick={() => go(url(f, selected?.length ? `&ids=${selected.join(",")}` : ""))}>{l}</button>)}
          {!!selected?.length && <><p className="ia-menu-h">All of it</p>{FMTS.map(([f, l]) => <button key={"a" + f} role="menuitem" onClick={() => go(url(f))}>{l}</button>)}</>}
          <p className="ia-menu-h">Import template</p>
          {FMTS.map(([f, l]) => <button key={"t" + f} role="menuitem" onClick={() => go(url(f, "&template=1"))}>{l}</button>)}
          {canImport && onImport && <><hr /><button role="menuitem" onClick={() => { setOpen(false); onImport(); }}><Icon name="upload" size={14} /> Import / bulk update…</button></>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ import with dry run
type PlanRow = { row: number; key: string; action: "create" | "update" | "skip" | "error"; changes: Record<string, [string, string]>; error: string };
type Result = { row: number; key: string; action: string; ok: boolean; error: string };

export function ImportModal({ kind, label, onClose, onDone }: { kind: IoKind; label: string; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [plan, setPlan] = useState<{ rows: number; summary: Record<string, number>; plan: PlanRow[] } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const [show, setShow] = useState<"all" | "create" | "update" | "error">("all");

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return setErr("The file is larger than 5 MB.");
    setErr(""); setPlan(null); setResults(null);
    const rd = new FileReader();
    rd.onload = () => { const s = String(rd.result || ""); setFile({ name: f.name, data: s.slice(s.indexOf(",") + 1) }); };
    rd.readAsDataURL(f);
  };
  useEffect(() => {
    if (!file) return;
    setBusy(true);
    api.post<typeof plan>(`/api/assets/import/${kind}?commit=0`, file).then(p => setPlan(p)).catch(e => setErr((e as Error).message)).finally(() => setBusy(false));
  }, [file, kind]);

  const commit = async () => {
    if (!file || !plan) return;
    setBusy(true); setErr("");
    const all: Result[] = [];
    let start: number | null = 0;
    setProg({ done: 0, total: plan.plan.length });
    try {
      while (start != null) {
        const r: { results: Result[]; next: number | null; total: number } = await api.post(`/api/assets/import/${kind}?commit=1&start=${start}&count=20`, file);
        all.push(...r.results); setProg({ done: all.length, total: r.total }); start = r.next;
      }
      setResults(all); onDone();
    } catch (e) { setErr((e as Error).message); setResults(all); } finally { setBusy(false); }
  };
  const report = () => {
    const rows = (results || []).map(r => [r.row, r.key, r.action, r.ok ? "ok" : "failed", r.error].map(csvCell).join(","));
    saveBlob(`import-${kind}-result.csv`, ["row,key,action,result,error", ...rows].join("\n"));
  };
  const visible = useMemo(() => (plan?.plan || []).filter(x => x.action !== "skip" && (show === "all" || x.action === show)), [plan, show]);
  const todo = plan ? (plan.summary.create || 0) + (plan.summary.update || 0) : 0;
  const failed = results?.filter(r => !r.ok).length || 0;

  return (
    <Modal title={`Import ${label}`} onClose={busy ? () => undefined : onClose} width={860}
      footer={results ? <>{failed > 0 && <button className="btn" onClick={report}><Icon name="download" size={14} /> Result report</button>}<button className="btn primary" onClick={onClose}>Close</button></>
        : <><button className="btn" disabled={busy} onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !todo} onClick={commit}>{busy && prog ? `Saving ${prog.done}/${prog.total}…` : todo ? `Apply ${todo} change${todo === 1 ? "" : "s"}` : "Nothing to apply"}</button></>}>
      {!results && (
        <label className="ia-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          <input type="file" accept=".xlsx,.csv,.xml,text/csv,application/xml" onChange={e => pick(e.target.files?.[0])} />
          <Icon name="upload" size={22} />
          <b>{file ? file.name : "Choose or drop an .xlsx, .csv or .xml file"}</b>
          <small>Rows are matched by id, asset tag or serial. Nothing is saved until you press Apply. Use Export → Import template for the columns.</small>
        </label>
      )}
      {busy && !plan && <p className="faint">Checking the file…</p>}
      {err && <p className="ia-err" role="alert">{err}</p>}
      {prog && busy && <div className="ia-prog" role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done}><i style={{ width: `${(prog.done / Math.max(1, prog.total)) * 100}%` }} /></div>}
      {plan && !results && (
        <>
          <div className="ia-chips ia-sum">
            {(["all", "create", "update", "error"] as const).map(k => (
              <button key={k} className={`ia-chip${show === k ? " on" : ""}${k === "error" && plan.summary.error ? " bad" : ""}`} onClick={() => setShow(k)}>
                {{ all: `All ${plan.rows}`, create: `New ${plan.summary.create || 0}`, update: `Update ${plan.summary.update || 0}`, error: `Errors ${plan.summary.error || 0}` }[k]}
              </button>
            ))}
            <span className="faint">{plan.summary.skip || 0} unchanged</span>
          </div>
          <div className="ia-table-wrap"><table className="ia-table">
            <thead><tr><th>Row</th><th>Item</th><th>Action</th><th>What changes</th></tr></thead>
            <tbody>{visible.slice(0, 400).map(x => (
              <tr key={x.row} className={x.action}>
                <td>{x.row}</td><td className="mono">{x.key || "—"}</td>
                <td><span className={`ia-badge ${x.action === "error" ? "crit" : x.action === "create" ? "ok" : "info"}`}>{x.action === "create" ? "New" : x.action === "update" ? "Update" : "Error"}</span></td>
                <td>{x.error ? <span className="ia-err-t">{x.error}</span> : Object.entries(x.changes).map(([k, [a, b]]) => <div key={k} className="ia-chg"><b>{k.replace(/^_snipeit_|_\d+$/g, "").replace(/_id$/, "")}</b> {a ? <><s>{a}</s> → </> : null}{String(b)}</div>)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {!visible.length && <p className="faint">Nothing in this group.</p>}
        </>
      )}
      {results && (
        <div className="ia-done">
          <Icon name={failed ? "danger" : "check"} size={22} />
          <p><b>{results.filter(r => r.ok && r.action !== "skip").length}</b> saved{failed ? <>, <b>{failed}</b> failed — download the result report</> : ""}.</p>
          {failed > 0 && <ul>{results.filter(r => !r.ok).slice(0, 20).map(r => <li key={r.row}>Row {r.row} {r.key}: {r.error}</li>)}</ul>}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ QR
export function QrBox({ id, tag, onPrint }: { id: number; tag: string; onPrint?: () => void }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let cancelled = false;
    api.get<{ items: LabelItem[] }>(`/api/assets/labels?ids=${id}&style=brand`)
      .then(r => { if (!cancelled) setSvg(r.items[0]?.qr || ""); })
      .catch(() => { if (!cancelled) setSvg(""); });
    return () => { cancelled = true; };
  }, [id]);
  if (!svg) return null;
  return (
    <div className="ia-qr">
      <span className="ia-qr-img" aria-label={`QR code for ${tag}`} role="img" dangerouslySetInnerHTML={{ __html: svg }} />
      <div><b>{tag}</b><small>Scan to open this asset in the dashboard</small>{onPrint && <button className="btn sm" onClick={onPrint}><Icon name="printer" size={14} /> Print label</button>}</div>
    </div>
  );
}

// ------------------------------------------------------------------ scanner
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
const getDetector = (): Detector | null => {
  const BD = (window as unknown as { BarcodeDetector?: new (o?: { formats: string[] }) => Detector }).BarcodeDetector;
  try { return BD ? new BD({ formats: ["qr_code", "code_128", "code_39", "data_matrix", "ean_13"] }) : null; } catch { return null; }
};

export function ScanModal({ onClose, onFound }: { onClose: () => void; onFound: (id: number) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [msg, setMsg] = useState("Point the camera at the asset's QR code or barcode.");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const det = useMemo(getDetector, []);
  const look = async (code: string) => {
    if (!code.trim() || busy) return;
    setBusy(true);
    try { const r = await api.get<{ id: number }>(`/api/assets/find?q=${encodeURIComponent(code.trim())}`); onFound(r.id); }
    catch (e) { setMsg((e as Error).message); setBusy(false); }
  };
  useEffect(() => {
    if (!det || !navigator.mediaDevices?.getUserMedia) { setMsg("This browser can't read codes with the camera. Type the asset tag or serial instead."); return; }
    let stream: MediaStream | null = null, raf = 0, stop = false, last = 0;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then(s => {
      stream = s;
      if (!video.current || stop) return;
      video.current.srcObject = s; void video.current.play();
      const tick = async (t: number) => {
        if (stop) return;
        if (t - last > 250 && video.current && video.current.readyState >= 2) {
          last = t;
          try { const hit = (await det.detect(video.current))[0]; if (hit?.rawValue) { stop = true; void look(hit.rawValue); return; } } catch { /* keep trying */ }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }).catch(() => setMsg("No camera access. Allow the camera, or type the asset tag or serial."));
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); };
  }, [det]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title="Scan an asset" onClose={onClose} width={460}>
      {det && <div className="ia-scan"><video ref={video} playsInline muted /><i aria-hidden /></div>}
      <p className="faint" role="status">{msg}</p>
      <form className="ia-scan-f" onSubmit={e => { e.preventDefault(); void look(typed); }}>
        <input className="input" autoFocus={!det} placeholder="Asset tag, serial or link" value={typed} onChange={e => setTyped(e.target.value)} />
        <button className="btn primary" disabled={busy || !typed.trim()}>Open</button>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ labels
type Size = { key: string; label: string; w: number; h: number; sheet?: { page: [number, number]; cols: number; rows: number; mx: number; my: number; gx: number; gy: number } };
type QrStyle = "classic" | "dots" | "rounded" | "brand";
type LabelItem = {
  id: number;
  tag?: string;
  serial?: string;
  name?: string;
  model?: string;
  company?: string;
  company_short?: string;
  category?: string;
  location?: string;
  url?: string;
  qr: string;
};
type LabelLayout = "row" | "col" | "strip";

const SIZES: Size[] = [
  { key: "24", label: "Tape 24 mm", w: 64, h: 24 },
  { key: "36", label: "Tape 36 mm", w: 80, h: 36 },
  { key: "50x25", label: "50 × 25 mm", w: 50, h: 25 },
  { key: "62x29", label: "62 × 29 mm (Brother DK)", w: 62, h: 29 },
  { key: "a4", label: "A4 sheet · 3 × 8 (70 × 37 mm)", w: 70, h: 37, sheet: { page: [210, 297], cols: 3, rows: 8, mx: 0, my: 0.5, gx: 0, gy: 0 } },
  { key: "letter", label: "Letter sheet · 3 × 10 (Avery 5160)", w: 66.7, h: 25.4, sheet: { page: [215.9, 279.4], cols: 3, rows: 10, mx: 4.8, my: 12.7, gx: 3.2, gy: 0 } },
];
const FIELDS: [string, string][] = [["tag", "Asset tag"], ["serial", "Serial"], ["name", "Model / name"], ["company", "Company / site"]];
const QR_STYLES: [QrStyle, string][] = [["classic", "Classic"], ["dots", "Dots"], ["rounded", "Rounded"], ["brand", "Brand colour"]];

function readQrStyle(): QrStyle {
  const saved = localStorage.getItem("ia.label.qr");
  return saved === "classic" || saved === "dots" || saved === "rounded" || saved === "brand" ? saved : "classic";
}

function readShortCo(): boolean {
  const saved = localStorage.getItem("ia.label.shortCo");
  return saved === null ? true : saved === "1";
}

function labelCompany(a: LabelItem, shortCo: boolean): string {
  return (shortCo && a.company_short) ? a.company_short : (a.company || "");
}

function hasLabelText(a: LabelItem, f: Record<string, boolean>, shortCo: boolean): boolean {
  return Boolean(
    (f.tag && a.tag) ||
    (f.serial && a.serial) ||
    (f.name && (a.name || a.model)) ||
    (f.company && labelCompany(a, shortCo))
  );
}

function labelGeom(s: Size, hasText: boolean): { layout: LabelLayout; qr: number; padV: number; padH: number; gap: number } {
  if (s.h < 20) {
    const padV = 0.8;
    const padH = 1.2;
    const gap = hasText ? 1.2 : 0;
    const availH = Math.max(0, s.h - padV * 2);
    const maxQrW = hasText ? Math.max(Math.min(12, s.w - padH * 2), s.w - padH * 2 - gap - 8) : s.w - padH * 2;
    return { layout: "strip", qr: Math.max(0, Math.min(availH, maxQrW)), padV, padH, gap };
  }
  if (s.w / s.h >= 1.6) {
    const padV = 1.2;
    const padH = 1.4;
    const gap = hasText ? 1.5 : 0;
    const availH = Math.max(0, s.h - padV * 2);
    const maxQr = Math.max(0, s.w - padH * 2 - (hasText ? gap + 8 : 0));
    const ideal = hasText ? Math.min(availH, Math.max(12, s.w * 0.38)) : Math.min(availH, maxQr);
    return { layout: "row", qr: Math.max(0, Math.min(availH, maxQr, ideal)), padV, padH, gap };
  }
  const padV = 1.2;
  const padH = 1.4;
  const gap = hasText ? 1.2 : 0;
  const availW = Math.max(0, s.w - padH * 2);
  const availH = Math.max(0, s.h - padV * 2);
  const maxQrH = hasText ? Math.max(Math.min(12, availH - gap), availH - gap - 6) : availH;
  const ideal = hasText ? Math.max(12, Math.min(availW, (availH - gap) * 0.56)) : Math.min(availW, availH);
  return { layout: "col", qr: Math.max(0, Math.min(availW, maxQrH, ideal)), padV, padH, gap };
}

/** Auto-fit label text (4.5pt–14pt) to its container without overflow. */
export function fitLabel(el: HTMLElement) {
  const box = el.querySelector<HTMLElement>(".ia-label-t");
  if (!box || !box.childElementCount) return;

  const maxW = box.clientWidth;
  const maxH = box.clientHeight;
  if (maxW <= 0 || maxH <= 0) return;

  const fits = (pt: number) => {
    box.style.fontSize = `${pt}pt`;
    return box.scrollHeight <= maxH + 1 && box.scrollWidth <= maxW + 1;
  };

  const minPt = 4.5;
  const maxPt = 14;
  if (fits(maxPt)) return;
  if (!fits(minPt)) {
    box.style.fontSize = `${minPt}pt`;
    return;
  }

  let lo = minPt;
  let hi = maxPt;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  box.style.fontSize = `${Math.floor(lo * 10) / 10}pt`;
}

function LabelFace({ a, f, s, shortCo, qrStyle }: { a: LabelItem; f: Record<string, boolean>; s: Size; shortCo: boolean; qrStyle: QrStyle }) {
  const ref = useRef<HTMLDivElement>(null);
  const co = labelCompany(a, shortCo);
  const hasText = hasLabelText(a, f, shortCo);
  const g = labelGeom(s, hasText);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fitLabel(el);
    let alive = true;
    document.fonts?.ready.then(() => { if (alive && ref.current) fitLabel(ref.current); }).catch(() => undefined);
    return () => { alive = false; };
  }, [a, f, s, shortCo, qrStyle]);

  return (
    <div
      ref={ref}
      className={`ia-label ia-lbl-${g.layout}`}
      style={{ width: `${s.w}mm`, height: `${s.h}mm`, padding: `${g.padV}mm ${g.padH}mm`, gap: `${g.gap}mm` }}
    >
      <span className="ia-label-qr" style={{ width: `${g.qr}mm`, height: `${g.qr}mm` }} dangerouslySetInnerHTML={{ __html: a.qr }} />
      {hasText && (
        <div className="ia-label-t">
          {f.tag && a.tag && <b>{a.tag}</b>}
          {f.serial && a.serial && <span className="ia-label-sn">S/N {a.serial}</span>}
          {f.name && (a.name || a.model) && <span>{nbh(a.name || a.model)}</span>}
          {f.company && co && <em>{co}</em>}
        </div>
      )}
    </div>
  );
}

export function LabelModal({ ids, onClose }: { ids: number[]; onClose: () => void }) {
  const [items, setItems] = useState<LabelItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [size, setSize] = useState(() => localStorage.getItem("ia.label.size") || "62x29");
  const [qrStyle, setQrStyle] = useState<QrStyle>(readQrStyle);
  const [shortCo, setShortCo] = useState<boolean>(readShortCo);
  const [f, setF] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("ia.label.fields") || "") as Record<string, boolean>; } catch { return { tag: true, serial: true, name: true, company: true }; } });
  const idsKey = ids.join(",");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr("");
    api.get<{ items: LabelItem[] }>(`/api/assets/labels?ids=${idsKey}&style=${qrStyle}`)
      .then(r => { if (!cancelled) setItems(r.items); })
      .catch(e => { if (!cancelled) setErr((e as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [idsKey, qrStyle]);

  useEffect(() => { localStorage.setItem("ia.label.size", size); }, [size]);
  useEffect(() => { localStorage.setItem("ia.label.fields", JSON.stringify(f)); }, [f]);
  useEffect(() => { localStorage.setItem("ia.label.qr", qrStyle); }, [qrStyle]);
  useEffect(() => { localStorage.setItem("ia.label.shortCo", shortCo ? "1" : "0"); }, [shortCo]);

  const s = SIZES.find(x => x.key === size) || SIZES[3];
  const isThermal = !s.sheet;

  const print = () => {
    if (!items?.length) return;
    const host = document.createElement("div");
    host.id = "ia-print";
    const style = document.createElement("style");
    style.textContent = s.sheet
      ? `@page { size: ${s.sheet.page[0]}mm ${s.sheet.page[1]}mm; margin: 0 } #ia-print .ia-sheet { padding: ${s.sheet.my}mm ${s.sheet.mx}mm; grid-template-columns: repeat(${s.sheet.cols}, ${s.w}mm); column-gap: ${s.sheet.gx}mm; row-gap: ${s.sheet.gy}mm; }`
      : `@page { size: ${s.w}mm ${s.h}mm; margin: 0 }`;
    host.appendChild(style);
    const per = s.sheet ? s.sheet.cols * s.sheet.rows : 1;
    const html: string[] = [];
    for (let i = 0; i < items.length; i += per) {
      const chunk = items.slice(i, i + per).map(a => labelHtml(a, f, s, shortCo)).join("");
      html.push(`<div class="${s.sheet ? "ia-sheet" : "ia-roll"}">${chunk}</div>`);
    }
    const body = document.createElement("div");
    body.innerHTML = html.join("");
    host.appendChild(body);
    // Render off-screen visible so fitLabel can measure each label before printing
    host.style.cssText = "position:fixed;left:-10000px;top:0;visibility:visible;display:block;pointer-events:none;z-index:-1;";
    document.body.appendChild(host);
    host.querySelectorAll<HTMLElement>(".ia-label").forEach(fitLabel);
    // Hand visibility control back to @media print
    host.style.cssText = "";
    document.body.classList.add("ia-printing");
    const done = () => { document.body.classList.remove("ia-printing"); host.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    setTimeout(() => { window.print(); setTimeout(done, 1500); }, 60);
  };

  return (
    <Modal title={`Print ${ids.length} label${ids.length === 1 ? "" : "s"}`} onClose={onClose} width={720}
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!items?.length} onClick={print}><Icon name="printer" size={14} /> Print</button></>}>
      <div className="ia-lbl-opts">
        <label className="ia-field"><span>Label size</span>
          <select className="input" value={size} onChange={e => setSize(e.target.value)}>{SIZES.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
        </label>
        <div className="ia-field"><span>Show</span><div className="ia-chips">{FIELDS.map(([k, l]) => <button key={k} className={`ia-chip${f[k] ? " on" : ""}`} aria-pressed={!!f[k]} onClick={() => setF(x => ({ ...x, [k]: !x[k] }))}>{l}</button>)}</div></div>
        <div className="ia-field">
          <span>QR style</span>
          <div className="ia-chips">{QR_STYLES.map(([k, l]) => <button key={k} className={`ia-chip${qrStyle === k ? " on" : ""}`} aria-pressed={qrStyle === k} onClick={() => setQrStyle(k)}>{l}</button>)}</div>
          {isThermal && qrStyle === "brand" && <small className="ia-lbl-hint">Thermal printers print colour as grey - Dots or Classic scan best</small>}
        </div>
        <label className="ia-field check ia-lbl-short">
          <input type="checkbox" checked={shortCo} onChange={e => setShortCo(e.target.checked)} />
          <span>Short company names</span>
        </label>
      </div>
      {err && <p className="ia-err">{err}</p>}
      {!items && !err && <p className="faint">Making QR codes…</p>}
      {items && <>
        <p className="faint">Preview at real size{items.length > 6 ? ` (first 6 of ${items.length})` : ""}{loading ? " · Updating QR…" : ""}. In the print dialog pick the label printer, scale 100 %, no margins.</p>
        <div className="ia-lbl-prev" aria-busy={loading}>{items.slice(0, 6).map(a => <LabelFace key={a.id} a={a} f={f} s={s} shortCo={shortCo} qrStyle={qrStyle} />)}</div>
        {ids.length > items.length && <p className="ia-err">{ids.length - items.length} item(s) skipped — not yours or not found.</p>}
      </>}
    </Modal>
  );
}

/** non-breaking hyphens, so "2-in-1" or "GL-240" never split across lines on a label */
const nbh = (v: unknown) => String(v ?? "").replace(/-/g, "\u2011");
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
function labelHtml(a: LabelItem, f: Record<string, boolean>, s: Size, shortCo = true) {
  const co = labelCompany(a, shortCo);
  const hasText = hasLabelText(a, f, shortCo);
  const g = labelGeom(s, hasText);
  const t = [
    f.tag && a.tag ? `<b>${esc(a.tag)}</b>` : "",
    f.serial && a.serial ? `<span class="ia-label-sn">S/N ${esc(a.serial)}</span>` : "",
    f.name && (a.name || a.model) ? `<span>${esc(nbh(a.name || a.model))}</span>` : "",
    f.company && co ? `<em>${esc(co)}</em>` : "",
  ].join("");
  const textHtml = hasText ? `<div class="ia-label-t">${t}</div>` : "";
  // a.qr is an SVG made by our own server (segno) from the asset link — not user text
  return `<div class="ia-label ia-lbl-${g.layout}" style="width:${s.w}mm;height:${s.h}mm;padding:${g.padV}mm ${g.padH}mm;gap:${g.gap}mm"><span class="ia-label-qr" style="width:${g.qr}mm;height:${g.qr}mm">${a.qr}</span>${textHtml}</div>`;
}
