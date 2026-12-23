// Emergency info per site: call buttons, muster point, hospital, first-aiders, wardens. Readable at a glance. Backend: emergency.py.
import { useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./night1.css";

type Num = { label: string; number: string };
type Site = { key: string; name: string; country: string; numbers: Num[]; security: string; muster: string; hospital: string; first_aiders: string; wardens: string; notes: string; updated_by: string; lat?: number; lon?: number };
type Form = Omit<Site, "name" | "country" | "updated_by" | "lat" | "lon">;
const ls = { get: (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private */ } } };
const FIELDS: [keyof Form, string][] = [["muster", "Muster point"], ["hospital", "Nearest hospital"], ["security", "Site security"], ["first_aiders", "First-aiders"], ["wardens", "Fire wardens"], ["notes", "Notes"]];

export default function Emergency() {
  const { toast } = useApp();
  const { data, error, refresh } = usePoll<{ sites: Site[]; can_edit: boolean }>("/api/emergency", 300000);
  const [key, setKey] = useState(ls.get("emergency-site"));
  const [edit, setEdit] = useState<Form | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { if (data && !data.sites.some(s => s.key === key)) setKey(data.sites[0]?.key || ""); }, [data, key]);

  if (error && !data) return <div className="page"><PageHeader title="Emergency info" icon="alert" /><p className="n1-err">{error} <button type="button" className="btn sm" onClick={refresh}>Try again</button></p></div>;
  if (!data) return <div className="page"><PageHeader title="Emergency info" icon="alert" /><Skeleton rows={4} /></div>;
  const s = data.sites.find(x => x.key === key) || data.sites[0];
  if (!s) return <div className="page"><PageHeader title="Emergency info" icon="alert" /><p className="n1-muted">No sites set up.</p></div>;

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try { await api.put("/api/emergency", { ...edit, numbers: edit.numbers.filter(n => n.label.trim() && n.number.trim()) }); toast("Saved."); setEdit(null); refresh(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="page">
      <PageHeader title="Emergency info" sub="Who to call and where to go." icon="alert"
        actions={data.can_edit ? <button type="button" className="btn sm" onClick={() => setEdit({ key: s.key, numbers: s.numbers.map(n => ({ ...n })), security: s.security, muster: s.muster, hospital: s.hospital, first_aiders: s.first_aiders, wardens: s.wardens, notes: s.notes })}><Icon name="pencil" size={13} /> Edit</button> : undefined} />
      <div className="n1-bar">
        <select className="input n1-select" value={s.key} onChange={e => { setKey(e.target.value); ls.set("emergency-site", e.target.value); }} aria-label="Site">
          {data.sites.map(x => <option key={x.key} value={x.key}>{x.name}</option>)}
        </select>
        {s.lat != null && s.lon != null && <a className="btn sm" href={`https://www.google.com/maps?q=${s.lat},${s.lon}`} target="_blank" rel="noopener noreferrer"><Icon name="globe" size={13} /> Open in maps</a>}
      </div>
      <section className="panel glass n1-card">
        <h3>Call</h3>
        <div className="n1-sos">{s.numbers.map((n, i) => (
          <a key={i} href={`tel:${n.number.replace(/[\s()-]/g, "")}`} aria-label={`Call ${n.label}, ${n.number}`}><span>{n.label}</span><b>{n.number}</b></a>))}
        </div>
        {!s.numbers.length && <p className="n1-muted">No numbers set for this site.</p>}
      </section>
      <div className="n1-grid" style={{ marginTop: 14 }}>
        {FIELDS.filter(([k]) => (s[k] as string)?.trim()).map(([k, label]) => (
          <section key={k} className="panel glass n1-card"><h3>{label}</h3><p className="n1-body">{s[k] as string}</p></section>))}
      </div>
      {s.updated_by && <p className="n1-muted" style={{ marginTop: 10 }}>Last updated by {s.updated_by}.</p>}
      {edit && (
        <Modal title={`Edit · ${s.name}`} onClose={() => setEdit(null)} width={620}
          footer={<><button type="button" className="btn" onClick={() => setEdit(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
          <div className="field"><span>Phone numbers</span>
            {edit.numbers.map((n, i) => (
              <div key={i} className="n1-row" style={{ gap: 6 }}>
                <input className="input" style={{ flex: "1 1 140px" }} placeholder="Label" aria-label="Label" maxLength={60} value={n.label} onChange={e => setEdit({ ...edit, numbers: edit.numbers.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} />
                <input className="input" style={{ flex: "1 1 120px" }} placeholder="Number" aria-label="Number" inputMode="tel" maxLength={30} value={n.number} onChange={e => setEdit({ ...edit, numbers: edit.numbers.map((x, j) => j === i ? { ...x, number: e.target.value } : x) })} />
                <button type="button" className="btn sm" aria-label="Remove number" onClick={() => setEdit({ ...edit, numbers: edit.numbers.filter((_, j) => j !== i) })}>✕</button>
              </div>))}
            <div><button type="button" className="btn sm" onClick={() => setEdit({ ...edit, numbers: [...edit.numbers, { label: "", number: "" }] })}>+ Add number</button></div>
          </div>
          {FIELDS.map(([k, label]) => (
            <label key={k} className="field"><span>{label}</span><textarea className="input" rows={2} maxLength={k === "notes" ? 1200 : 600} value={edit[k] as string} onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></label>))}
        </Modal>
      )}
    </div>
  );
}
