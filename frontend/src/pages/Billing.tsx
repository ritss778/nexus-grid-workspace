// Mobile & data billing: every company SIM (e& and du), the monthly bill per line, PDF bills, charts, and "publish" which
// sends each person their own bill. Superadmins edit; owners read; everyone sees their own lines under "My bills".
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, BASE } from "../api";
import { downloadCsv, readFileUpload } from "../lib/safe";
import { Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { HBars, SERIES, StackedColumns, Trend } from "../components/charts";
import { PersonPicker } from "../components/pickers";
import { Badge, Confirm, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { PersonLink } from "../components/PersonLink";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Line { id: number; number: string; operator: string; label: string; username: string; person: string; plan: string; price: number; price_vat: number; data_pack: string; local_mins: string; intl_mins: string; active: boolean; notes: string }
interface Entry { amount: number | null; usage: string; remark: string }
interface Month { month: string; status: string; published_at: string | null; published_by: string; notes: string; files: Item; entries: Record<string, Entry> }
interface Summary { lines: Line[]; months: Month[]; can_edit: boolean; whole_bill?: boolean; vat: number }

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mlabel = (m: string, long = false) => { const [y, mm] = m.split("-"); const n = MON[+mm - 1]; return long ? `${new Date(+y, +mm - 1).toLocaleString(undefined, { month: "long" })} ${y}` : `${n} ${y.slice(2)}`; };
const money = (v: number | null | undefined, d = 2) => v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtNum = (n: string) => n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : n;
const OPS = ["e&", "du"];
const opColor = (op: string) => SERIES[Math.max(0, OPS.indexOf(op))];
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const addMonth = (m: string, k: number) => { const [y, mm] = m.split("-").map(Number); const d = new Date(y, mm - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export default function Billing() {
  const [d, setD] = useState<Summary | null>(null), [err, setErr] = useState(""), [denied, setDenied] = useState(false);
  const load = useCallback(() => api.get<Summary>("/api/billing/summary").then(x => { setD(x); setErr(""); }).catch(e => { if ((e as { status?: number }).status === 403) setDenied(true); else setErr((e as Error).message); }), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="page billing">
      <PageHeader title="Mobile & data billing" sub={denied ? "Your company SIM and its monthly bills" : "Every company SIM · monthly bills from e& and du · each person gets their own bill"} icon="sim" color={["#1797c8", "#b45ae8"]} />
      {denied ? <MyBills /> : err ? <div className="glass empty err">{err}<div style={{ marginTop: 10 }}><button className="btn sm" onClick={load}><Icon name="refresh" size={14} />Try again</button></div></div> : !d ? <Skeleton rows={6} cards={4} /> : <Admin d={d} reload={load} />}
    </div>
  );
}

function Admin({ d, reload }: { d: Summary; reload: () => void }) {
  const { toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const monthsList = d.months || [], linesList = d.lines || [];
  const months = monthsList.map(m => m.month);
  const latest = [...monthsList].reverse().find(m => Object.values(m.entries || {}).some(e => e.amount != null))?.month || months[months.length - 1] || thisMonth();
  const month = sp.get("m") || latest;
  const setMonth = (m: string) => setSp(p => { p.set("m", m); return p; }, { replace: true });
  const cur = monthsList.find(m => m.month === month) || { month, status: "draft", published_at: null, published_by: "", notes: "", files: {}, entries: {} };
  const prev = monthsList.find(m => m.month === addMonth(month, -1));
  const [edit, setEdit] = useState(sp.get("edit") === "1" && d.can_edit);
  const [draft, setDraft] = useState<Record<string, Entry>>({});
  const [q, setQ] = useState(""), [op, setOp] = useState("all"), [only, setOnly] = useState("all");
  const [lineEd, setLineEd] = useState<Line | "new" | null>(null), [upload, setUpload] = useState(false), [pub, setPub] = useState(false), [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<Line | null>(null);
  useEffect(() => { setDraft(JSON.parse(JSON.stringify(cur.entries || {}))); }, [month, d]); // eslint-disable-line react-hooks/exhaustive-deps

  const amt = (m: Month | undefined, l: Line) => m?.entries?.[String(l.id)]?.amount ?? null;
  const tot = (m: Month | undefined, o?: string) => linesList.filter(l => !o || l.operator === o).reduce((s, l) => s + (amt(m, l) || 0), 0);
  const curTot = tot(cur), prevTot = tot(prev);
  const extras = linesList.map(l => ({ l, x: (amt(cur, l) ?? 0) - (amt(cur, l) != null ? l.price_vat : 0) })).filter(r => r.x > 0.009).sort((a, b) => b.x - a.x);
  const filled = months.filter(m => Object.values(monthsList.find(x => x.month === m)?.entries || {}).some(e => e.amount != null));
  const chartMonths = filled.slice(-12);
  const shown = linesList.filter(l => (op === "all" || l.operator === op) && (only === "all" || (only === "unassigned" ? !l.username : only === "extra" ? (amt(cur, l) ?? 0) - l.price_vat > 0.009 : only === "missing" ? l.active && amt(cur, l) == null : !l.active))
    && (!q || `${l.number} ${l.label} ${l.person} ${l.username} ${l.plan}`.toLowerCase().includes(q.toLowerCase())));
  const byPlan = Object.entries(linesList.reduce((a: Record<string, number>, l) => { const v = amt(cur, l); if (v) a[l.plan || "Other"] = (a[l.plan || "Other"] || 0) + v; return a; }, {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try { const r = await api.put<{ entries: number }>(`/api/billing/month/${month}`, { entries: draft }); toast(`Saved ${r.entries} line(s) for ${mlabel(month, true)}`); setEdit(false); reload(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const setE = (id: number, k: keyof Entry, v: string) => setDraft(x => {
    let val: string | number | null = v;
    if (k === "amount") {
      if (v === "") val = null;
      else {
        const n = Number(v);
        val = Number.isFinite(n) && n >= 0 ? n : null;
      }
    }
    return { ...x, [id]: { ...(x[id] || { amount: null, usage: "", remark: "" }), [k]: val } };
  });
  const fillPlans = () => setDraft(x => { const n = { ...x }; for (const l of d.lines) if (l.active && n[l.id]?.amount == null) n[l.id] = { ...(n[l.id] || { usage: "", remark: "" }), amount: l.price_vat }; return n; });
  const copyPrev = () => prev && setDraft(x => { const n = { ...x }; const pe = prev.entries || {}; for (const l of d.lines) if (n[l.id]?.amount == null && pe[l.id]?.amount != null) n[l.id] = { amount: pe[l.id].amount, usage: "", remark: "" }; return n; });
  const csv = () => {
    const rows = [["Number", "Operator", "Name", "Person", "Plan", "Plan incl VAT", ...chartMonths.map(m => mlabel(m))]];
    for (const l of d.lines) rows.push([l.number, l.operator, l.label, l.username, l.plan, l.price_vat.toFixed(2), ...chartMonths.map(m => String(amt(d.months.find(x => x.month === m), l) ?? ""))]);
    downloadCsv(`mobile-bills-${month}.csv`, rows);
  };

  return (
    <>
      <section className="bill-bar glass">
        <div className="mstep">
          <button className="ib" onClick={() => setMonth(addMonth(month, -1))} aria-label="Previous month"><Icon name="chevron-left" /></button>
          <div className="mname"><b>{mlabel(month, true)}</b><small>{cur.status === "published" ? <><Badge tone="ok">sent to everyone</Badge> {cur.published_at ? new Date(cur.published_at).toLocaleDateString() : ""}</> : Object.keys(cur.entries).length ? <Badge tone="warn">draft — not sent yet</Badge> : <Badge>no bill entered</Badge>}</small></div>
          <button className="ib" onClick={() => setMonth(addMonth(month, 1))} aria-label="Next month"><Icon name="chevron" /></button>
        </div>
        <div className="chips">{filled.slice(-6).map(m => <button key={m} className={"chip" + (m === month ? " on" : "")} onClick={() => setMonth(m)}>{mlabel(m)}</button>)}</div>
        <div className="bill-acts">
          <button className="btn sm" onClick={csv}><Icon name="download" size={14} />CSV</button>
          {d.can_edit && <>
            {d.whole_bill !== false && <button className="btn sm" onClick={() => setUpload(true)}><Icon name="file-up" size={14} />Upload bill</button>}
            {!edit ? <button className="btn sm" onClick={() => setEdit(true)}><Icon name="pencil" size={14} />Enter amounts</button>
              : <><button className="btn sm" onClick={() => { setEdit(false); setDraft(JSON.parse(JSON.stringify(cur.entries || {}))); }}>Cancel</button><button className="btn sm primary" disabled={busy} onClick={save}><Icon name="check" size={14} />Save</button></>}
            {d.whole_bill !== false && <button className="btn sm primary" disabled={edit || !Object.values(cur.entries).some(e => e.amount != null)} onClick={() => setPub(true)}><Icon name="send" size={14} />{cur.status === "published" ? "Send again" : "Publish & notify"}</button>}
          </>}
          {!d.can_edit && <Badge>read-only</Badge>}
        </div>
      </section>

      <section className="tiles bill-tiles anim-stagger">
        <div className="kpi-tile glass"><small>Total this month</small><b>AED {money(curTot)}</b><em className={curTot > prevTot && prevTot ? "up" : "down"}>{prevTot ? `${curTot >= prevTot ? "▲" : "▼"} ${money(Math.abs(curTot - prevTot))} vs ${mlabel(addMonth(month, -1))}` : "—"}</em></div>
        {OPS.map(o => <div key={o} className="kpi-tile glass"><small><i className="dot" style={{ background: opColor(o) }} />{o === "e&" ? "e& (Etisalat)" : "du"}</small>{linesList.some(l => l.operator === o && amt(cur, l) != null) ? <b>AED {money(tot(cur, o))}</b> : <b className="faint">not entered</b>}<em>{linesList.filter(l => l.operator === o && l.active).length} lines</em></div>)}
        <div className="kpi-tile glass"><small>Over the plan</small><b>AED {money(extras.reduce((s, r) => s + r.x, 0))}</b><em>{extras.length} line(s) with extra charges</em></div>
        <div className="kpi-tile glass"><small>Lines</small><b>{linesList.filter(l => l.active).length}</b><em>{linesList.filter(l => !l.username && l.active).length} not assigned to anyone</em></div>
      </section>

      <section className="viz-grid2">
        <StackedColumns title="Monthly spend" sub="e& and du, including 5% VAT · click a month to open it" cats={chartMonths.map(m => mlabel(m))}
          series={OPS.map(o => ({ name: o, values: chartMonths.map(m => { const v = tot(monthsList.find(x => x.month === m), o); return v || null; }) }))}
          picked={chartMonths.indexOf(month)} onPick={i => setMonth(chartMonths[i])} />
        <HBars title={`Extra charges · ${mlabel(month, true)}`} sub="billed above the plan price (incl. VAT)" color={SERIES[1]} empty="No extra charges this month."
          rows={extras.slice(0, 8).map(r => ({ label: r.l.person || r.l.label, value: r.x, note: monthsList.find(m => m.month === month)?.entries?.[r.l.id]?.usage || "" }))} fmt={v => "AED " + money(v)} />
        <HBars title={`By plan · ${mlabel(month, true)}`} sub="where the money goes" rows={byPlan} color={SERIES[2]} fmt={v => "AED " + money(v, 0)} />
        <Trend title="Average bill per line" sub="total ÷ lines billed" cats={chartMonths.map(m => mlabel(m))} color={SERIES[3]} fmt={v => "AED " + money(v)}
          values={chartMonths.map(m => { const mm = monthsList.find(x => x.month === m); const n = linesList.filter(l => amt(mm, l) != null).length; return n ? tot(mm) / n : null; })} />
      </section>

      <section className="glass bill-table">
        <div className="toolbar flat">
          <SearchBar className="grow" value={q} onChange={setQ} placeholder="Search number, person, plan…" debounce={0} />
          <div className="seg">{[["all", "All"], ...OPS.map(o => [o, o])].map(([k, l]) => <button key={k} className={op === k ? "on" : ""} onClick={() => setOp(k)}>{l}</button>)}</div>
          <div className="seg">{[["all", "Every line"], ["extra", "Over plan"], ["missing", "No amount"], ["unassigned", "Unassigned"], ["off", "Inactive"]].map(([k, l]) => <button key={k} className={only === k ? "on" : ""} onClick={() => setOnly(k)}>{l}</button>)}</div>
          {d.can_edit && edit && <><button className="btn sm" onClick={fillPlans} title="Fill empty lines with the plan price">Fill plan prices</button>{prev && <button className="btn sm" onClick={copyPrev}>Copy {mlabel(prev.month)}</button>}</>}
          {d.can_edit && <button className="btn sm" onClick={() => setLineEd("new")}><Icon name="plus" size={14} />Add line</button>}
        </div>
        <div className="tbl-wrap">
          <table className="tbl bill">
            <thead><tr><th>Line</th><th>Person</th><th>Plan</th><th className="r">Plan + VAT</th><th className="r">{mlabel(month)}</th><th className="r">Extra</th><th>Usage / remark</th><th className="r">Trend</th><th></th></tr></thead>
            <tbody>
              {shown.map(l => {
                const e = (edit ? draft : cur.entries)[l.id];
                const a = e?.amount ?? null, x = a != null ? a - l.price_vat : null;
                const spark = chartMonths.map(m => amt(monthsList.find(z => z.month === m), l));
                return (
                  <tr key={l.id} className={l.active ? "" : "off"}>
                    <td data-l="Line"><span className="opdot" style={{ background: opColor(l.operator) }} title={l.operator} /><b className="mono">{fmtNum(l.number)}</b><small>{l.operator} · {l.label}</small></td>
                    <td data-l="Person">{l.username ? <PersonLink username={l.username} name={l.person || l.username} sub={l.username} /> : <Badge tone="warn">not assigned</Badge>}</td>
                    <td data-l="Plan"><b>{l.plan || "—"}</b><small>{[l.data_pack, l.local_mins && `${l.local_mins} local min`, l.intl_mins && `${l.intl_mins} intl min`].filter(Boolean).join(" · ")}</small></td>
                    <td data-l="Plan + VAT" className="r mono">{money(l.price_vat)}</td>
                    <td data-l={mlabel(month)} className="r">{edit ? <input className="input num" type="number" step="0.01" inputMode="decimal" value={a ?? ""} onChange={ev => setE(l.id, "amount", ev.target.value)} placeholder={money(l.price_vat)} /> : <b className="mono">{money(a)}</b>}</td>
                    <td data-l="Extra" className={"r mono " + (x != null && x > 0.009 ? "over" : x != null && x < -0.009 ? "under" : "faint")}>{x == null ? "—" : (x > 0 ? "+" : "") + money(x)}</td>
                    <td data-l="Usage">{edit ? <div className="row-flex" style={{ gap: 4, flexWrap: "nowrap" }}><input className="input" value={e?.usage || ""} placeholder="e.g. International call" onChange={ev => setE(l.id, "usage", ev.target.value)} /><input className="input" value={e?.remark || ""} placeholder="Remark" onChange={ev => setE(l.id, "remark", ev.target.value)} /></div>
                      : <span className="small">{[e?.usage, e?.remark].filter(Boolean).join(" · ") || <span className="faint">—</span>}</span>}</td>
                    <td data-l="Trend" className="r"><MiniBars values={spark} hi={chartMonths.indexOf(month)} color={opColor(l.operator)} /></td>
                    <td className="acts"><button type="button" className="ib sm" title="History" aria-label={`View history for ${l.number}`} onClick={() => setHist(l)}><Icon name="chart" size={14} /></button>{d.can_edit && <button type="button" className="ib sm" title="Edit line" aria-label={`Edit line ${l.number}`} onClick={() => setLineEd(l)}><Icon name="pencil" size={14} /></button>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td colSpan={3}><b>{shown.length} line(s)</b></td><td className="r mono">{money(shown.reduce((s, l) => s + l.price_vat, 0))}</td><td className="r mono"><b>{money(shown.reduce((s, l) => s + ((edit ? draft : cur.entries)[l.id]?.amount || 0), 0))}</b></td><td colSpan={4}></td></tr></tfoot>
          </table>
        </div>
      </section>
      {d.whole_bill === false ? <p className="faint">You see the lines of your own division. The complete bill is with the administrators.</p> : <Files month={month} canEdit={d.can_edit} />}

      {lineEd && <LineEditor line={lineEd === "new" ? null : lineEd} onClose={() => setLineEd(null)} onDone={() => { setLineEd(null); reload(); }} />}
      {upload && <Upload month={month} lines={linesList} onClose={() => setUpload(false)} onApply={(found) => { setUpload(false); setEdit(true); setDraft(x => { const n = { ...x }; for (const [id, v] of Object.entries(found)) n[id] = { ...(n[id] || { usage: "", remark: "" }), amount: v }; return n; }); toast("Amounts from the PDF are filled in — check them and press Save"); }} onImported={() => { setUpload(false); reload(); }} />}
      {hist && <History line={hist} d={d} onClose={() => setHist(null)} />}
      {pub && <Confirm title={`Send the ${mlabel(month, true)} bills?`} text={<>Everyone with an assigned line gets a notification with their own amount, plan and any extra charges ({linesList.filter(l => l.username && cur.entries?.[l.id]?.amount != null).length} people).{cur.status === "published" ? " They were sent before — people get an “Updated” notice." : ""}</>}
        onYes={async () => { const r = await api.post<{ notified: number }>(`/api/billing/month/${month}/publish`); toast(`Sent to ${r.notified} people`); reload(); }} onClose={() => setPub(false)} />}
    </>
  );
}

function MiniBars({ values, hi, color }: { values: (number | null)[]; hi: number; color: string }) {
  const max = Math.max(1, ...values.map(v => v || 0));
  return <span className="minibars" aria-hidden>{values.map((v, i) => <i key={i} style={{ height: `${v ? Math.max(8, (v / max) * 100) : 4}%`, background: v ? color : "var(--line)", opacity: i === hi ? 1 : 0.55 }} />)}</span>;
}

function History({ line, d, onClose }: { line: Line; d: Summary; onClose: () => void }) {
  const ms = d.months.filter(m => m.entries[line.id]?.amount != null);
  return (
    <Modal title={`${line.person || line.label} · ${fmtNum(line.number)}`} onClose={onClose} width={620}>
      <Trend title="Monthly bill" sub={`${line.operator} · ${line.plan} · plan AED ${money(line.price_vat)} incl. VAT`} cats={ms.map(m => mlabel(m.month))} values={ms.map(m => m.entries[line.id].amount)} color={opColor(line.operator)} fmt={v => "AED " + money(v)} />
      <div className="fl-table-wrap" style={{ marginTop: 10 }}><table className="tbl"><thead><tr><th>Month</th><th className="r">Amount</th><th className="r">Extra</th><th>Usage</th></tr></thead>
        <tbody>{[...ms].reverse().map(m => { const e = m.entries[line.id]; const x = (e.amount || 0) - line.price_vat; return <tr key={m.month}><td>{mlabel(m.month, true)}</td><td className="r mono">{money(e.amount)}</td><td className={"r mono " + (x > 0.009 ? "over" : "faint")}>{x > 0.009 ? "+" + money(x) : "—"}</td><td>{[e.usage, e.remark].filter(Boolean).join(" · ")}</td></tr>; })}</tbody></table></div>
    </Modal>
  );
}

function LineEditor({ line, onClose, onDone }: { line: Line | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState<Item>(line ? { ...line } : { operator: "e&", active: true, price: 0 });
  const [del, setDel] = useState(false), [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }));
  const save = async () => { if (busy) return; const p = Number(f.price); setBusy(true); try { await api.post("/api/billing/line", { ...f, price: Number.isFinite(p) && p >= 0 ? p : 0, id: line?.id }); toast("Line saved"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={line ? `Line ${fmtNum(line.number)}` : "Add a line"} onClose={onClose} width={560}
      footer={<>{line && <button className="btn danger" disabled={busy} onClick={() => setDel(true)}><Icon name="trash" size={14} />Remove</button>}<span style={{ flex: 1 }} /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="form-grid">
        <div className="field"><label>Phone number</label><input className="input" value={f.number || ""} disabled={!!line} onChange={e => set("number", e.target.value)} placeholder="05x xxx xxxx" /></div>
        <div className="field"><label>Operator</label><div className="seg">{OPS.map(o => <button key={o} type="button" className={f.operator === o ? "on" : ""} onClick={() => set("operator", o)}>{o}</button>)}</div></div>
        <div className="field span2"><label>Assigned to (gets the monthly bill)</label><PersonPicker value={f.username || ""} label={f.person} onChange={(u, n) => setF(x => ({ ...x, username: u, person: n }))} /></div>
        <div className="field"><label>Name on the bill sheet</label><input className="input" value={f.label || ""} onChange={e => set("label", e.target.value)} /></div>
        <div className="field"><label>Plan</label><input className="input" value={f.plan || ""} onChange={e => set("plan", e.target.value)} /></div>
        <div className="field"><label>Plan price (AED, excl. 5% VAT)</label><input className="input" type="number" step="0.01" value={f.price ?? ""} onChange={e => set("price", e.target.value)} /></div>
        <div className="field"><label>Data</label><input className="input" value={f.data_pack || ""} onChange={e => set("data_pack", e.target.value)} placeholder="7.5GB / Unlimited" /></div>
        <div className="field"><label>Local minutes</label><input className="input" value={f.local_mins || ""} onChange={e => set("local_mins", e.target.value)} /></div>
        <div className="field"><label>International minutes</label><input className="input" value={f.intl_mins || ""} onChange={e => set("intl_mins", e.target.value)} /></div>
        <div className="field span2"><label>Notes</label><textarea className="input" rows={2} value={f.notes || ""} onChange={e => set("notes", e.target.value)} /></div>
        <label className="chk span2"><input type="checkbox" checked={!!f.active} onChange={e => set("active", e.target.checked)} />Active line (billed every month)</label>
      </div>
      {del && line && <Confirm danger title="Remove this line?" text={<>Line {fmtNum(line.number)} and all its monthly amounts are deleted. Use “Active” instead to keep the history.</>}
        onYes={async () => { await api.del(`/api/billing/line/${line.id}`); toast("Line removed"); onDone(); }} onClose={() => setDel(false)} />}
    </Modal>
  );
}

function Upload({ month, lines, onClose, onApply, onImported }: { month: string; lines: Line[]; onClose: () => void; onApply: (f: Record<string, number>) => void; onImported: () => void }) {
  const { toast } = useApp();
  const [op, setOp] = useState("e&"), [busy, setBusy] = useState(false), [res, setRes] = useState<Item | null>(null), [drag, setDrag] = useState(false);
  const send = async (file: File) => {
    if (busy) return;
    setBusy(true);
    try {
      const up = await readFileUpload(file, { maxBytes: 25 * 1024 * 1024, label: "File" });
      const r = await api.post<Item>(`/api/billing/month/${month}/file`, { name: up.name, operator: op, data: up.data });
      if (r.workbook) { toast(`Workbook imported: ${r.workbook.months.length} month(s), ${r.workbook.entries} amounts`); onImported(); return; }
      setRes(r);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const byId = useMemo(() => Object.fromEntries(lines.map(l => [String(l.id), l])), [lines]);
  return (
    <Modal title={`Upload a bill · ${mlabel(month, true)}`} onClose={onClose} width={560}
      footer={res ? <><button className="btn" onClick={onClose}>Done</button>{Object.keys(res.found || {}).length > 0 && <button className="btn primary" onClick={() => onApply(res.found)}>Use these amounts</button>}</> : undefined}>
      {!res ? <>
        <p className="faint">Upload the operator's PDF bill — it is kept with the month, and the amount for each number is read from it where possible. You can also upload the billing workbook (.xlsx) to import whole months.</p>
        <div className="field"><label>Operator</label><div className="seg">{OPS.map(o => <button key={o} className={op === o ? "on" : ""} onClick={() => setOp(o)}>{o}</button>)}</div></div>
        <label className={"dropzone" + (drag ? " on" : "")} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) send(f); }}>
          <Icon name="file-up" size={28} /><b>{busy ? "Reading…" : "Drop the PDF or workbook here"}</b><small>or tap to choose · PDF up to 25 MB</small>
          <input type="file" accept="application/pdf,.pdf,.xlsx" hidden disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) send(f); }} />
        </label>
      </> : <>
        <p><Badge tone="ok">Saved</Badge> The PDF is kept with {mlabel(month, true)}.{res.total ? <> The bill total reads <b>AED {money(res.total)}</b>.</> : null}</p>
        {!res.readable ? <p className="faint">The PDF has no readable text (probably a scan) — enter the amounts by hand.</p>
          : Object.keys(res.found || {}).length === 0 ? <p className="faint">No line numbers were recognised in it — enter the amounts by hand.</p>
          : <><p>Found amounts for <b>{Object.keys(res.found).length}</b> line(s). Check them before saving:</p>
            <div className="fl-table-wrap"><table className="tbl"><tbody>{Object.entries(res.found as Record<string, number>).map(([id, v]) => <tr key={id}><td className="mono">{fmtNum(byId[id]?.number || id)}</td><td>{byId[id]?.person || byId[id]?.label}</td><td className="r mono">{money(v)}</td></tr>)}</tbody></table></div></>}
      </>}
    </Modal>
  );
}

function Files({ month }: { month: string; canEdit?: boolean }) {
  const [f, setF] = useState<Item[] | null>(null);
  useEffect(() => {
    let alive = true;
    setF(null);
    api.get<{ files: Item[] }>(`/api/billing/month/${month}/files`)
      .then(x => { if (alive) setF(x.files || []); })
      .catch(() => { if (alive) setF([]); });
    return () => { alive = false; };
  }, [month]);
  if (!f || !f.length) return null;
  return (
    <section className="glass bill-files"><h3><Icon name="receipt" size={15} /> Bills on file · {mlabel(month, true)}</h3>
      <div className="chips">{f.map(x => <a key={x.id} className="chip" href={`${BASE}/api/billing/file/${x.id}`} target="_blank" rel="noopener noreferrer"><Icon name="file-text" size={13} />{x.operator && <b>{x.operator}</b>}{x.name}<small>{Math.round(x.size / 1024)} KB</small></a>)}</div>
    </section>
  );
}

/** What everyone sees: their own lines and published bills. */
export function MyBills({ compact = false }: { compact?: boolean }) {
  const [d, setD] = useState<{ lines: Line[]; bills: { month: string; line_id: number; amount: number | null; usage: string; remark: string }[] } | null>(null);
  const [err, setErr] = useState("");
  const load = () => {
    setErr("");
    api.get<typeof d>("/api/billing/mine").then(setD).catch(e => { setErr((e as Error).message || "Could not load your bills"); });
  };
  useEffect(() => { load(); }, []);
  if (err && !d) return compact ? null : <div className="empty err">{err} <button type="button" className="btn sm" onClick={load}>Retry</button></div>;
  if (!d) return <Skeleton rows={4} />;
  if (!d.lines.length) return compact ? null : <div className="empty"><Icon name="sim" size={30} /><p>No company SIM is assigned to you.</p></div>;
  return (
    <div className="mybills">
      {d.lines.map(l => {
        const bs = d.bills.filter(b => b.line_id === l.id);
        const last = bs[bs.length - 1];
        return (
          <section key={l.id} className="glass mybill">
            <header><span className="opdot lg" style={{ background: opColor(l.operator) }} /><div><b className="mono">{fmtNum(l.number)}</b><small>{l.operator} · {l.plan} · {[l.data_pack, l.local_mins && `${l.local_mins} local min`].filter(Boolean).join(" · ")}</small></div>
              <div className="r"><small>{last ? mlabel(last.month, true) : "No bills yet"}</small><b>{last ? `AED ${money(last.amount)}` : "—"}</b></div></header>
            {bs.length > 1 && !compact && <Trend title="Your monthly bill" sub={`plan AED ${money(l.price_vat)} incl. VAT`} cats={bs.map(b => mlabel(b.month))} values={bs.map(b => b.amount)} color={opColor(l.operator)} fmt={v => "AED " + money(v)} />}
            {!compact && <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Month</th><th className="r">Amount</th><th className="r">Extra</th><th>What for</th></tr></thead>
              <tbody>{[...bs].reverse().map(b => { const x = (b.amount || 0) - l.price_vat; return <tr key={b.month}><td>{mlabel(b.month, true)}</td><td className="r mono">{money(b.amount)}</td><td className={"r mono " + (x > 0.009 ? "over" : "faint")}>{x > 0.009 ? "+" + money(x) : "—"}</td><td>{[b.usage, b.remark].filter(Boolean).join(" · ")}</td></tr>; })}</tbody></table></div>}
          </section>
        );
      })}
    </div>
  );
}
