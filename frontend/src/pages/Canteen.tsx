// Canteen: today's menu per site; staff say they'll eat, the kitchen sees how many. Backend: canteen.py.
import { useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./night1.css";

type Meal = { meal: "breakfast" | "lunch" | "dinner"; items: string; serving: string; eating: boolean; count: number; names?: string[] };
type Board = { site: { key: string; name: string }; sites: { key: string; name: string }[]; day: string; meals: Meal[]; kitchen: boolean };
const LABEL = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };
const ls = { get: (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private */ } } };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function Canteen() {
  const { toast } = useApp();
  const [site, setSite] = useState(ls.get("canteen-site")), [tomorrow, setTomorrow] = useState(false);
  const day = tomorrow ? iso(new Date(Date.now() + 864e5)) : "";
  const { data, error, refresh } = usePoll<Board>(`/api/canteen?site=${encodeURIComponent(site)}${day ? `&day=${day}` : ""}`, 60000);
  const [edit, setEdit] = useState<Meal | null>(null), [items, setItems] = useState(""), [serving, setServing] = useState(""), [busy, setBusy] = useState(false), [open, setOpen] = useState<string>("");

  const toggle = async (m: Meal) => {
    if (!data) return;
    try { await api.post("/api/canteen/rsvp", { site: data.site.key, day: data.day, meal: m.meal, eating: !m.eating }); refresh(); }
    catch (e) { toast((e as Error).message); }
  };
  const save = async () => {
    if (!data || !edit) return;
    setBusy(true);
    try { await api.put("/api/canteen/menu", { site: data.site.key, day: data.day, meal: edit.meal, items, serving }); toast("Menu saved."); setEdit(null); refresh(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  if (error && !data) return <div className="page"><PageHeader title="Canteen" icon="utensils" /><p className="n1-err">{error} <button type="button" className="btn sm" onClick={refresh}>Try again</button></p></div>;
  if (!data) return <div className="page"><PageHeader title="Canteen" icon="utensils" /><Skeleton cards={3} /></div>;
  return (
    <div className="page">
      <PageHeader title="Canteen" sub="Today's menu. Tell the kitchen you'll eat so they cook enough." icon="utensils" />
      <div className="n1-bar">
        <select className="input n1-select" value={data.site.key} onChange={e => { setSite(e.target.value); ls.set("canteen-site", e.target.value); }} aria-label="Site">
          {data.sites.map(s => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
        <div className="seg" role="group" aria-label="Day">
          <button type="button" className={!tomorrow ? "on" : ""} aria-pressed={!tomorrow} onClick={() => setTomorrow(false)}>Today</button>
          <button type="button" className={tomorrow ? "on" : ""} aria-pressed={tomorrow} onClick={() => setTomorrow(true)}>Tomorrow</button>
        </div>
        <span className="n1-muted">{new Date(data.day + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span>
      </div>
      <div className="n1-grid">
        {data.meals.map(m => {
          const lines = m.items.split("\n").map(s => s.trim()).filter(Boolean);
          return (
            <section key={m.meal} className="panel glass n1-card">
              <div className="n1-row"><h3>{LABEL[m.meal]}</h3>{m.serving && <span className="n1-chip"><Icon name="clock" size={12} />{m.serving}</span>}</div>
              {lines.length ? <ul className="n1-list">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="n1-muted">Menu not posted yet.</p>}
              <p className="n1-muted" style={{ margin: 0 }}>{m.count} eating</p>
              <button type="button" className={`btn n1-eat${m.eating ? " on" : ""}`} aria-pressed={m.eating} onClick={() => void toggle(m)}>
                {m.eating ? "I'm eating ✓" : "I'll eat"}
              </button>
              {data.kitchen && <>
                <button type="button" className="btn sm" onClick={() => { setEdit(m); setItems(m.items); setServing(m.serving); }}><Icon name="pencil" size={13} /> Edit menu</button>
                {m.names && <details open={open === m.meal} onToggle={e => setOpen((e.target as HTMLDetailsElement).open ? m.meal : "")}>
                  <summary>Who's eating ({m.names.length})</summary>
                  {m.names.length ? <ul className="n1-list">{m.names.map(n => <li key={n}>{n}</li>)}</ul> : <p className="n1-muted">Nobody yet.</p>}
                </details>}
              </>}
            </section>);
        })}
      </div>
      {!data.meals.some(m => m.items) && !data.kitchen && <EmptyState icon="utensils" title="No menu posted yet" hint="The kitchen posts it here. You can still say you'll eat." />}
      {edit && (
        <Modal title={`${LABEL[edit.meal]} menu`} onClose={() => setEdit(null)}
          footer={<><button type="button" className="btn" onClick={() => setEdit(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
          <label className="field"><span>Dishes, one per line</span><textarea className="input" rows={6} maxLength={1500} value={items} onChange={e => setItems(e.target.value)} placeholder={"Rice\nChicken curry\nSalad"} /></label>
          <label className="field"><span>Serving time</span><input className="input" maxLength={40} value={serving} onChange={e => setServing(e.target.value)} placeholder="12:30-14:00" /></label>
        </Modal>
      )}
    </div>
  );
}
