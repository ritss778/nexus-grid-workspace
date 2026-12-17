// Visitor log — reception checks visitors in and out and the host gets a notice; anyone can tell reception who they expect.
// Backend: extras.py /api/visitors (reception = feature "Visitor log"; everyone else sees only their own visitors).
import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { MultiPicker, type Hit } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton, Tile, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const hm = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const since = (s: string) => { const m = Math.round((Date.now() - Date.parse(s)) / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

export default function Visitors() {
  const { toast } = useApp();
  const [q, setQ] = useState("");
  const { data: d, error: dErr, refresh } = usePoll<Item>(`/api/visitors?q=${encodeURIComponent(q)}`, 30000);
  const [form, setForm] = useState<"in" | "expect" | null>(null), [busyAct, setBusyAct] = useState(false);
  if (dErr && !d) return <div className="page"><PageHeader title="Visitors" icon="users" /><div className="glass empty err"><p>{dErr}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const act = async (path: string, ok: string) => { if (busyAct) return; setBusyAct(true); try { await api.post(path); toast(ok); refresh(); } catch (e) { toast((e as Error).message); } finally { setBusyAct(false); } };
  const row = (v: Item, kind: "inside" | "expected" | "past") => (
    <div key={v.id} className="bk-mine"><span><b>{v.name}{v.company ? ` · ${v.company}` : ""}</b>
      <small>{v.host_name ? `to see ${v.host_name}` : "no host"}{v.purpose ? ` · ${v.purpose}` : ""}{v.badge ? ` · badge ${v.badge}` : ""}{kind === "inside" ? ` · in ${since(v.arrived)}` : kind === "past" ? ` · ${new Date(v.arrived).toLocaleDateString([], { day: "numeric", month: "short" })} ${hm(v.arrived)}–${v.left ? hm(v.left) : "…"}` : v.note ? ` · ${v.note}` : ""}</small></span>
      {kind === "inside" && d.reception && <button className="btn sm primary" onClick={() => act(`/api/visitors/${v.id}/out`, `${v.name} checked out`)}>Check out</button>}
      {kind === "expected" && d.reception && <button className="btn sm primary" onClick={() => act(`/api/visitors/${v.id}/arrive`, `${v.name} checked in`)}>Arrived</button>}
      {kind === "expected" && <button className="btn sm" onClick={async () => { if (await uiConfirm({ title: "Remove expected visitor", text: `Remove expected visitor ${v.name}?`, danger: true, confirmLabel: "Remove" })) act(`/api/visitors/${v.id}/cancel`, "Removed"); }}>Remove</button>}
      {kind === "past" && !v.left && <Badge tone="warn">no check-out</Badge>}</div>);
  return (
    <div className="page">
      <PageHeader title="Visitors" sub={d.reception ? "Check visitors in and out. Their host is told when they arrive." : "Your visitors, and tell reception who you expect."} icon="users" color={["#5ef0e0", "#5e5ce6"]}
        actions={<><button className="btn" onClick={() => setForm("expect")}><Icon name="plus" size={14} />I'm expecting someone</button>{d.reception && <button className="btn primary" onClick={() => setForm("in")}><Icon name="check" size={14} />Check in a visitor</button>}</>} />
      <div className="tiles"><Tile label="In the building" value={d.counts?.inside ?? 0} tone={d.counts?.inside ? "info" : undefined} /><Tile label="Visited today" value={d.counts?.today ?? 0} /><Tile label="Expected" value={(d.expected || []).length} /></div>
      <section className="panel glass"><header><h2>In the building now</h2></header>{!(d.inside || []).length ? <div className="faint">Nobody.</div> : <div className="rows">{(d.inside as Item[]).map(v => row(v, "inside"))}</div>}</section>
      {(d.expected || []).length > 0 && <section className="panel glass"><header><h2>Expected</h2></header><div className="rows">{(d.expected as Item[]).map(v => row(v, "expected"))}</div></section>}
      <section className="panel glass"><header><h2>Recent visitors</h2><small>last 14 days</small></header>
        <label className="field" style={{ maxWidth: 320 }}><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a name, company, host or badge…" /></label>
        {!(d.recent || []).length ? <div className="faint">No visitors.</div> : <div className="rows">{(d.recent as Item[]).filter(v => v.left || !(d.inside as Item[]).some(i => i.id === v.id)).slice(0, 60).map(v => row(v, "past"))}</div>}</section>
      {form && <VisitorForm mode={form} onClose={() => setForm(null)} onDone={() => { setForm(null); refresh(); }} />}
    </div>
  );
}

function VisitorForm({ mode, onClose, onDone }: { mode: "in" | "expect"; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [v, setV] = useState<Item>({ name: "", company: "", phone: "", purpose: "", badge: "", note: "", when: "" }), [host, setHost] = useState<Hit[]>([]), [busy, setBusy] = useState(false);
  const set = (k: string, x: unknown) => setV(s => ({ ...s, [k]: x }));
  const go = async () => { if (busy || !v.name.trim()) return; setBusy(true); try {
    if (mode === "in") await api.post("/api/visitors", { ...v, host: host[0]?.key || "" }); else await api.post("/api/visitors/expect", { name: v.name, company: v.company, purpose: v.purpose, when: v.when });
    toast(mode === "in" ? "Visitor checked in" : "Reception has been told"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={mode === "in" ? "Check in a visitor" : "I'm expecting someone"} onClose={onClose} width={540} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-visitor-form" className="btn primary" disabled={busy || !v.name.trim()}>{busy ? "Saving…" : mode === "in" ? "Check in" : "Tell reception"}</button></>}>
      <form id="ga-visitor-form" className="bk-form" onSubmit={e => { e.preventDefault(); void go(); }}>
        <label className="field"><span>Visitor's name <em aria-hidden="true">*</em></span><input autoFocus required value={v.name} onChange={e => set("name", e.target.value)} /></label>
        <label className="field"><span>Company</span><input value={v.company} onChange={e => set("company", e.target.value)} /></label>
        <label className="field"><span>Purpose</span><input value={v.purpose} onChange={e => set("purpose", e.target.value)} placeholder="Meeting, delivery, interview…" /></label>
        {mode === "in" ? <>
          <div className="field"><span>Visiting (they get a notice)</span><MultiPicker value={host} onChange={h => setHost(h.slice(-1))} kinds="user" placeholder="Search a colleague…" /></div>
          <div className="bk-3"><label className="field"><span>Phone</span><input type="tel" value={v.phone} onChange={e => set("phone", e.target.value)} /></label>
            <label className="field"><span>Badge no.</span><input value={v.badge} onChange={e => set("badge", e.target.value)} /></label></div>
        </> : <label className="field"><span>When (optional)</span><input value={v.when} onChange={e => set("when", e.target.value)} placeholder="Tomorrow 11:00" /></label>}
      </form>
    </Modal>
  );
}
