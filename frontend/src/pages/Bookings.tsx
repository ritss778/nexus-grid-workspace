// Room & equipment booking — meeting rooms, projector, pool car… Day timeline per room, click a free slot to book.
// Backend: extras.py /api/bookings (clash check, weekly repeat, invite colleagues → notices + phone alerts, optional approval).
import { useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { MultiPicker, type Hit } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const H0 = 7, H1 = 20;                                          // timeline 07:00–20:00
const KINDS: [string, string][] = [["room", "Meeting rooms"], ["equipment", "Equipment"], ["vehicle", "Vehicles"]];
const day0 = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function Bookings() {
  const { toast } = useApp();
  const [start] = useState(() => day0(new Date()));
  const { data: d, error: err, refresh } = usePoll<Item>(`/api/bookings?start=${iso(start)}&days=14`, 60000);
  const [day, setDay] = useState(() => day0(new Date())), [form, setForm] = useState<Item | null>(null), [res, setRes] = useState<Item | null>(null), [busyAct, setBusyAct] = useState(false);
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => { const x = new Date(start); x.setDate(x.getDate() + i); return x; }), [start]);
  if (err && !d) return <div className="page"><PageHeader title="Room booking" icon="calendar" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={4} /></div>;
  const rs = (d.resources || []) as Item[], bs = (d.bookings || []) as Item[];
  const onDay = (b: Item) => day0(new Date(b.start)).getTime() === day.getTime();
  const pct = (s: string) => { const t = new Date(s); return Math.max(0, Math.min(100, ((t.getHours() + t.getMinutes() / 60 - H0) / (H1 - H0)) * 100)); };
  const act = async (path: string, ok: string) => { if (busyAct) return; setBusyAct(true); try { await api.post(path); toast(ok); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusyAct(false); } };
  const pending = bs.filter(b => b.status === "pending");
  return (
    <div className="page bk">
      <PageHeader title="Room booking" sub="Meeting rooms, projector, pool car — see who has what, and book a free slot in two clicks." icon="calendar" color={["#ff9f0a", "#ff6ad5"]}
        actions={<>{d.can_manage && <button className="btn" onClick={() => setRes({})}><Icon name="plus" size={14} />Add room / item</button>}
          <button className="btn primary" disabled={!rs.length} onClick={() => setForm({ resource_id: rs[0]?.id, date: iso(day), from: "10:00", to: "11:00" })}><Icon name="calendar" size={14} />Book</button></>} />
      <div className="bk-days" role="tablist">{days.map(x => { const n = bs.filter(b => day0(new Date(b.start)).getTime() === x.getTime()).length; return (
        <button key={x.getTime()} role="tab" aria-selected={x.getTime() === day.getTime()} className={(x.getTime() === day.getTime() ? "on " : "") + ([5, 6].includes(x.getDay()) ? "we" : "")} onClick={() => setDay(x)}>
          <small>{x.toLocaleDateString([], { weekday: "short" })}</small><b>{x.getDate()}</b>{n ? <i>{n}</i> : null}</button>); })}</div>
      {!rs.length ? <section className="panel glass bk-empty"><Icon name="calendar" size={30} /><h2>No rooms or items yet</h2><p>{d.can_manage ? "Add your meeting rooms, projector or pool car — then everyone can book them." : "IT hasn't added any rooms yet."}</p>
        {d.can_manage && <button className="btn primary" onClick={() => setRes({})}><Icon name="plus" size={14} />Add the first room</button>}</section> :
        KINDS.map(([k, label]) => { const list = rs.filter(r => r.kind === k); if (!list.length) return null; return (
          <section key={k} className="panel glass">
            <header><h2>{label}</h2><small>{day.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })} · click a free spot to book</small></header>
            <div className="bk-scale">{Array.from({ length: H1 - H0 + 1 }, (_, i) => <span key={i} style={{ left: `${(i / (H1 - H0)) * 100}%` }}>{String(H0 + i).padStart(2, "0")}</span>)}</div>
            {list.map(r => (
              <div key={r.id} className={"bk-row" + (r.active ? "" : " off")}>
                <div className="bk-name" onClick={() => d.can_manage && setRes(r)} title={d.can_manage ? "Edit" : ""}><i style={{ background: r.color }} /><span><b>{r.name}</b><small>{[r.site, r.capacity ? `${r.capacity} people` : "", r.features].filter(Boolean).join(" · ")}</small></span></div>
                <div className="bk-track" onClick={e => { if ((e.target as HTMLElement).closest(".bk-b")) return; const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); const h = Math.floor(H0 + ((e.clientX - b.left) / b.width) * (H1 - H0));
                  setForm({ resource_id: r.id, date: iso(day), from: `${String(h).padStart(2, "0")}:00`, to: `${String(Math.min(h + 1, 23)).padStart(2, "0")}:00` }); }}>
                  {bs.filter(b => b.resource_id === r.id && onDay(b)).map(b => <div key={b.id} className={"bk-b " + b.status + (b.mine ? " mine" : "")} style={{ left: `${pct(b.start)}%`, width: `${Math.max(2, pct(b.end) - pct(b.start))}%`, ["--c" as string]: r.color }}
                    title={`${b.title} · ${b.name} · ${hm(b.start)}–${hm(b.end)}${b.status === "pending" ? " (waiting for approval)" : ""}`}><b>{b.title}</b><small>{hm(b.start)} · {b.name}</small></div>)}
                </div>
              </div>))}
          </section>); })}
      <div className="bk-two">
        <section className="panel glass"><header><h2>My bookings</h2><small>yours and ones you're invited to</small></header>
          {!(d.mine || []).length ? <div className="faint">Nothing booked.</div> : <div className="rows">{(d.mine as Item[]).map(b => { const r = rs.find(x => x.id === b.resource_id); return (
            <div key={b.id} className="bk-mine"><i style={{ background: r?.color }} /><span><b>{b.title}</b><small>{r?.name} · {new Date(b.start).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} {hm(b.start)}–{hm(b.end)}{b.mine ? "" : ` · by ${b.name}`}</small></span>
              {b.status === "pending" && <Badge tone="warn">Waiting</Badge>}{(b.mine || d.can_manage) && <button className="btn sm" onClick={async () => { if (await uiConfirm({ title: "Cancel booking", text: `Cancel “${b.title}”?`, danger: true, confirmLabel: "Cancel booking" })) act(`/api/bookings/${b.id}/cancel`, "Cancelled"); }}>Cancel</button>}</div>); })}</div>}
        </section>
        {d.can_manage && pending.length > 0 && <section className="panel glass"><header><h2>Waiting for approval</h2><small>{pending.length}</small></header>
          <div className="rows">{pending.map(b => <div key={b.id} className="bk-mine"><span><b>{b.title}</b><small>{rs.find(x => x.id === b.resource_id)?.name} · {b.name} · {new Date(b.start).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span>
            <button className="btn sm primary" onClick={() => act(`/api/bookings/${b.id}/approve`, "Approved")}>Approve</button><button className="btn sm" onClick={() => act(`/api/bookings/${b.id}/cancel`, "Declined")}>Decline</button></div>)}</div></section>}
      </div>
      {form && <BookForm f={form} rs={rs} onClose={() => setForm(null)} onDone={() => { setForm(null); refresh(); }} />}
      {res && <ResForm r={res} onClose={() => setRes(null)} onDone={() => { setRes(null); refresh(); }} />}
    </div>
  );
}

function BookForm({ f, rs, onClose, onDone }: { f: Item; rs: Item[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>({ title: "", repeat: 0, note: "", ...f }), [who, setWho] = useState<Hit[]>([]), [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV(s => ({ ...s, [k]: x }));
  const go = async () => {
    if (busy || !v.title.trim()) return;
    const startDt = new Date(`${v.date}T${v.from}`);
    const endDt = new Date(`${v.date}T${v.to}`);
    if (!(endDt.getTime() > startDt.getTime())) { toast("End time must be after start time"); return; }
    setBusy(true);
    try {
      const r = await api.post<Item>("/api/bookings", { resource_id: +v.resource_id, title: v.title, start: startDt.toISOString(), end: endDt.toISOString(),
        attendees: who.filter(h => h.kind === "user").map(h => h.key), note: v.note, repeat_weeks: +v.repeat });
      toast(r.message); onDone();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Book" onClose={onClose} width={480} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-book-form" className="btn primary" disabled={busy || !v.title.trim()}><Icon name="check" size={14} />{busy ? "Booking…" : "Book it"}</button></>}>
      <form id="ga-book-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>What for? <em aria-hidden="true">*</em></span><input autoFocus required value={v.title} onChange={e => set("title", e.target.value)} placeholder="Weekly finance meeting" /></label>
        <label className="field"><span>Room / item</span><select value={v.resource_id} onChange={e => set("resource_id", e.target.value)}>{rs.filter(r => r.active).map(r => <option key={r.id} value={r.id}>{r.name}{r.needs_approval ? " (needs approval)" : ""}</option>)}</select></label>
        <div className="bk-3"><label className="field"><span>Day</span><input type="date" value={v.date} onChange={e => set("date", e.target.value)} /></label>
          <label className="field"><span>From</span><input type="time" step={900} value={v.from} onChange={e => set("from", e.target.value)} /></label>
          <label className="field"><span>To</span><input type="time" step={900} value={v.to} onChange={e => set("to", e.target.value)} /></label></div>
        <label className="field"><span>Repeat</span><select value={v.repeat} onChange={e => set("repeat", e.target.value)}><option value={0}>Just once</option>{[1, 3, 7, 11].map(n => <option key={n} value={n}>Every week, {n + 1} weeks</option>)}</select></label>
        <div className="field"><span>Invite colleagues (they get a notice)</span><MultiPicker value={who} onChange={setWho} kinds="user" placeholder="Add people…" /></div>
        <label className="field"><span>Note</span><input value={v.note} onChange={e => set("note", e.target.value)} placeholder="Projector needed, guests from…" /></label>
      </form>
    </Modal>
  );
}

function ResForm({ r, onClose, onDone }: { r: Item; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>({ name: "", kind: "room", site: "Main office", capacity: 0, features: "", color: "#0a84ff", needs_approval: false, active: true, ...r });
  const [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV(s => ({ ...s, [k]: x }));
  const go = async () => { if (busy || !v.name.trim()) return; const cap = Number(v.capacity); setBusy(true); try { await api.post(`/api/bookings/resources?id=${r.id || 0}`, { ...v, capacity: Number.isFinite(cap) && cap >= 0 ? Math.round(cap) : 0 }); toast("Saved"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={r.id ? `Edit ${r.name}` : "Add a room or item"} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-res-form" className="btn primary" disabled={busy || !v.name.trim()}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="ga-res-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Name <em aria-hidden="true">*</em></span><input autoFocus required value={v.name} onChange={e => set("name", e.target.value)} placeholder="Board room" /></label>
        <div className="bk-3"><label className="field"><span>Type</span><select value={v.kind} onChange={e => set("kind", e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>Seats</span><input type="number" min={0} value={v.capacity} onChange={e => set("capacity", e.target.value)} /></label>
          <label className="field"><span>Colour</span><input type="color" value={v.color} onChange={e => set("color", e.target.value)} /></label></div>
        <label className="field"><span>Site</span><input value={v.site} onChange={e => set("site", e.target.value)} /></label>
        <label className="field"><span>Has</span><input value={v.features} onChange={e => set("features", e.target.value)} placeholder="TV, whiteboard, video call" /></label>
        <label className="push-sw"><input type="checkbox" checked={v.needs_approval} onChange={e => set("needs_approval", e.target.checked)} /><i />Bookings need IT approval</label>
        <label className="push-sw"><input type="checkbox" checked={v.active} onChange={e => set("active", e.target.checked)} /><i />Bookable</label>
      </form>
    </Modal>
  );
}
