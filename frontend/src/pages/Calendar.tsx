// Company calendar — public holidays per country, company events and deadlines. Anyone reads it; people who may post announcements add events.
// Backend: cal.py /api/calendar. Holidays that follow the moon (Eid…) are added by HR when they are announced.
import { useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const KIND: Record<string, [string, string]> = { holiday: ["#30d158", "Holiday"], event: ["#0a84ff", "Event"], deadline: ["#ff9f0a", "Deadline"] };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function CalendarPage() {
  const { toast } = useApp();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [site, setSite] = useState("all"), [form, setForm] = useState<Item | null>(null), [sel, setSel] = useState<string | null>(null);
  const first = new Date(month.getFullYear(), month.getMonth(), 1 - ((month.getDay() + 6) % 7)), last = new Date(first.getTime() + 41 * 864e5);
  const { data: d, error: err, refresh } = usePoll<Item>(`/api/calendar?frm=${iso(first)}&to=${iso(last)}`, 120000);
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)), [month]); // eslint-disable-line
  if (err && !d) return <div className="page"><PageHeader title="Company calendar" icon="calendar" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const items = ((d.items || []) as Item[]).filter(e => site === "all" || e.site === "All" || e.site === site);
  const sites = (d.sites || []) as string[], todayStr = d.today || iso(new Date());
  const on = (k: string) => items.filter(e => e.day <= k && e.end >= k);
  const del = async (e: Item) => { if (!(await uiConfirm({ title: "Remove event", text: `Remove “${e.title}” from the calendar?`, danger: true, confirmLabel: "Remove" }))) return; try { await api.del(`/api/calendar/${e.id}`); toast("Removed"); setSel(null); refresh(); } catch (x) { toast((x as Error).message); } };
  const shown = sel ? on(sel) : items.filter(e => e.end >= todayStr).slice(0, 12);
  return (
    <div className="page">
      <PageHeader title="Company calendar" sub="Holidays, events and deadlines for every office." icon="calendar" color={["#5ac8fa", "#0a84ff"]}
        actions={d.poster ? <button className="btn primary" onClick={() => setForm({ title: "", day: iso(new Date()), end_day: "", kind: "event", site: "All", note: "" })}><Icon name="plus" size={14} />Add</button> : undefined} />
      <div className="cl-bar">
        <button className="ib" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="arrow-left" /></button>
        <b>{month.toLocaleDateString([], { month: "long", year: "numeric" })}</b>
        <button className="ib" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="chevron" /></button>
        <button className="btn sm" onClick={() => { const n = new Date(); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); setSel(iso(n)); }}>Today</button><span style={{ flex: 1 }} />
        <select value={site} onChange={e => setSite(e.target.value)} aria-label="Office">{["all", ...sites.filter(s => s !== "All")].map(s => <option key={s} value={s}>{s === "all" ? "All offices" : s}</option>)}</select>
      </div>
      <section className="panel glass cl-grid" aria-label="Month">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(w => <div key={w} className="cl-w">{w}</div>)}
        {days.map(day => { const k = iso(day), ev = on(k); return (
          <button key={k} className={"cl-d" + (day.getMonth() !== month.getMonth() ? " out" : "") + (k === todayStr ? " today" : "") + (k === sel ? " sel" : "")} onClick={() => setSel(k === sel ? null : k)} aria-label={`${day.getDate()}, ${day.toDateString()}${ev.length ? ", " + ev.length + " event(s)" : ""}`}>
            <span>{day.getDate()}</span><div>{ev.slice(0, 3).map(e => <i key={e.id} style={{ background: KIND[e.kind]?.[0] }} title={e.title} />)}{ev.length > 3 && <small>+{ev.length - 3}</small>}</div></button>); })}
      </section>
      <section className="panel glass"><header><h2>{sel ? new Date(sel + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) : "Coming up"}</h2><small>{shown.length}</small></header>
        {!shown.length ? <div className="faint">{sel ? "Nothing on this day." : "Nothing coming up."}</div> : <div className="rows">{shown.map(e => (
          <div key={e.id} className="bk-mine"><span><b><i className="cl-dot" style={{ background: KIND[e.kind]?.[0] }} />{e.title}</b><small>{new Date(e.day + "T12:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}{e.end !== e.day ? ` → ${new Date(e.end + "T12:00").toLocaleDateString([], { day: "numeric", month: "short" })}` : ""} · {e.site}{e.note && !e.seeded ? ` · ${e.note}` : ""}</small></span>
            <Badge tone={e.kind === "holiday" ? "ok" : e.kind === "deadline" ? "warn" : "info"}>{KIND[e.kind]?.[1]}</Badge>{d.poster && <button className="btn sm" onClick={() => del(e)}>Remove</button>}</div>))}</div>}
        <p className="faint" style={{ margin: "10px 0 0", fontSize: 12 }}>Fixed-date public holidays are listed. Holidays that follow the moon (Eid and similar) are added here by HR once announced.</p></section>
      {form && <Form v={form} sites={d.sites} onClose={() => setForm(null)} onDone={() => { setForm(null); refresh(); }} />}
    </div>
  );
}

function Form({ v: init, sites, onClose, onDone }: { v: Item; sites: string[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>(init), [busy, setBusy] = useState(false);
  const go = async () => { if (busy || v.title.trim().length < 2) return; setBusy(true); try { await api.post("/api/calendar", { title: v.title, day: v.day, end_day: v.end_day || null, kind: v.kind, site: v.site, note: v.note }); toast("Added"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="Add to the calendar" onClose={onClose} width={540} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-cal-form" className="btn primary" disabled={busy || v.title.trim().length < 2}>{busy ? "Adding…" : "Add"}</button></>}>
      <form id="ga-cal-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>What <em aria-hidden="true">*</em></span><input autoFocus required value={v.title} onChange={e => setV({ ...v, title: e.target.value })} placeholder="Eid al-Fitr, audit deadline, town hall…" /></label>
        <div className="bk-3"><label className="field"><span>From</span><input type="date" value={v.day} onChange={e => setV({ ...v, day: e.target.value })} /></label><label className="field"><span>To (optional)</span><input type="date" value={v.end_day} onChange={e => setV({ ...v, end_day: e.target.value })} /></label></div>
        <div className="bk-3"><label className="field"><span>Type</span><select value={v.kind} onChange={e => setV({ ...v, kind: e.target.value })}><option value="holiday">Holiday</option><option value="event">Event</option><option value="deadline">Deadline</option></select></label>
          <label className="field"><span>Office</span><select value={v.site} onChange={e => setV({ ...v, site: e.target.value })}>{sites.map(s => <option key={s}>{s}</option>)}</select></label></div>
        <label className="field"><span>Note (optional)</span><input value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
