// Birthdays: today's birthdays (with a wish button), this month's calendar, what's coming up, your own birthday settings,
// and (for HR / IT) adding anyone's. Colleagues see day and month only; the age only if the person chooses to show it.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ago, Icon } from "../components/bits";
import { PersonPicker } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { Avatar } from "../components/Avatar";
import { PersonLink } from "../components/PersonLink";

interface P { username: string; name: string; first: string; title: string; department: string; month: number; day: number; age: number | null; today: boolean; in_days: number; wished: boolean; photo?: string | null }
interface D { people: P[]; today: string; can_edit_all: boolean; me: { set: boolean; month: number | null; day: number | null; year: number | null; show_age: boolean; hidden: boolean } }
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const IDEAS = ["Happy birthday! 🎉 Have a wonderful day.", "Many happy returns of the day! 🎂", "Wishing you a fantastic year ahead! 🥳", "Happy birthday — enjoy your special day! 🎈"];

export default function Birthdays() {
  const { me, toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState<D | null>(null), [err, setErr] = useState("");
  const [month, setMonth] = useState(new Date().getMonth());
  const [wishTo, setWishTo] = useState<P | null>(null), [mine, setMine] = useState(false), [edit, setEdit] = useState(false);
  const [wishes, setWishes] = useState<{ from: string; username: string; message: string; at: string }[] | null>(null);
  const load = () => { setErr(""); api.get<D>("/api/birthdays").then(setD).catch(e => setErr((e as Error).message)); };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!d) return; const w = sp.get("wish"); if (w) { const p = (d.people || []).find(x => x.username === w && x.today); if (p && !p.wished) setWishTo(p); setSp(x => { x.delete("wish"); return x; }, { replace: true }); } }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const meToday = (d?.people || []).find(p => p.username === me.user.username && p.today);
  useEffect(() => { if (meToday || sp.get("mine")) api.get<{ wishes: typeof wishes }>(`/api/birthdays/${me.user.username}/wishes`).then(x => setWishes(x.wishes)).catch(() => undefined); }, [meToday?.username]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = (d?.people || []).filter(p => p.today);
  const soon = (d?.people || []).filter(p => !p.today && p.in_days <= 45);
  const inMonth = useMemo(() => (d?.people || []).filter(p => p.month === month + 1).sort((a, b) => a.day - b.day), [d, month]);
  if (err) return <div className="page"><PageHeader title="Birthdays" icon="cake" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div></div>;
  if (!d) return <div className="page"><PageHeader title="Birthdays" icon="cake" /><Skeleton cards={6} /></div>;
  const y = new Date().getFullYear(), first = (new Date(y, month, 1).getDay() + 6) % 7, days = new Date(y, month + 1, 0).getDate();
  const byDay: Record<number, P[]> = {}; for (const p of inMonth) (byDay[p.day] ||= []).push(p);
  return (
    <div className="page bday">
      <PageHeader title="Birthdays" sub="Celebrate your colleagues — today's birthdays, this month and what's coming up" icon="cake" color={["#ff6ad5", "#ffd60a"]}
        actions={<><button className="btn" onClick={() => setMine(true)}><Icon name="cake" size={15} />{d.me?.set ? "My birthday" : "Add my birthday"}</button>{d.can_edit_all && <button className="btn" onClick={() => setEdit(true)}><Icon name="plus" size={15} />Add someone's</button>}</>} />

      {meToday && (
        <section className="bday-me glass">
          <Confetti />
          <div className="bday-me-b"><span className="bday-cake">🎂</span><div><h2>Happy birthday, {meToday.first}!</h2><p>Everyone at NEXUS-GRID wishes you a wonderful day and a great year ahead.</p></div></div>
          {wishes && wishes.length > 0 && <div className="bday-wishes">{wishes.map((w, i) => <div key={i} className="bday-wish anim-in" style={{ animationDelay: `${i * 60}ms` }}><b>{w.from}</b><p>{w.message}</p><small>{ago(new Date(w.at).getTime() / 1000)}</small></div>)}</div>}
          {wishes && wishes.length === 0 && <p className="faint">Wishes from colleagues will appear here.</p>}
        </section>
      )}

      {today.filter(p => p.username !== me.user.username).length > 0 && (
        <section className="bday-today glass">
          <Confetti small />
          <h3>🎉 Today</h3>
          <div className="bday-row">{today.filter(p => p.username !== me.user.username).map(p => (
            <div key={p.username} className="bday-card">
              <Avatar name={p.name} username={p.username} photo={p.photo} size={72} /><span className="bday-hat">🥳</span>
              <PersonLink username={p.username} name={p.name} sub={[p.title, p.department].filter(Boolean).join(" · ")} />
              {p.age && <Badge tone="info">{p.age} today</Badge>}
              {p.wished ? <Badge tone="ok">✓ You wished {p.first}</Badge> : <button className="btn primary sm" onClick={() => setWishTo(p)}><Icon name="send" size={14} />Wish {p.first}</button>}
            </div>))}</div>
        </section>
      )}

      <div className="bday-grid">
        <section className="glass bday-cal">
          <div className="bday-cal-h"><button className="ib" onClick={() => setMonth(m => (m + 11) % 12)} aria-label="Previous month"><Icon name="chevron-left" /></button><b>{MON[month]}</b><button className="ib" onClick={() => setMonth(m => (m + 1) % 12)} aria-label="Next month"><Icon name="chevron" /></button></div>
          <div className="bday-g">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(x => <i key={x}>{x}</i>)}
            {Array.from({ length: first }, (_, i) => <span key={"e" + i} className="e" />)}
            {Array.from({ length: days }, (_, i) => { const dd = i + 1, ps = byDay[dd] || []; const isToday = month === new Date().getMonth() && dd === new Date().getDate(); return (
              <span key={dd} className={(ps.length ? "has " : "") + (isToday ? "today" : "")}><em>{dd}</em>{ps.slice(0, 3).map(p => <small key={p.username} title={p.name}>🎂 {p.first}</small>)}{ps.length > 3 && <small>+{ps.length - 3}</small>}</span>); })}
          </div>
        </section>
        <section className="glass bday-soon">
          <h3>Coming up</h3>
          {soon.length === 0 ? <p className="faint">No birthdays in the next 45 days.</p> : soon.map(p => (
            <div key={p.username} className="bday-li"><Avatar name={p.name} username={p.username} photo={p.photo} size={36} /><span className="grow"><PersonLink username={p.username} name={p.name} sub={`${p.day} ${MON[p.month - 1]}${p.age ? ` · turns ${p.age}` : ""}`} /></span><Badge tone={p.in_days <= 7 ? "warn" : ""}>{p.in_days === 1 ? "tomorrow" : `in ${p.in_days} days`}</Badge></div>))}
          <p className="faint small" style={{ marginTop: 10 }}>{(d.people || []).length} birthday(s) on the calendar · only day and month are shown, the age only if the person allows it.</p>
        </section>
      </div>

      {wishTo && <WishDlg p={wishTo} onClose={() => setWishTo(null)} onDone={() => { setWishTo(null); toast(`Wishes sent to ${wishTo.first} 🎉`); load(); }} />}
      {mine && <MyBirthday d={d} onClose={() => setMine(false)} onDone={() => { setMine(false); load(); }} />}
      {edit && <EditOther onClose={() => setEdit(false)} onDone={() => { setEdit(false); load(); }} />}
    </div>
  );
}

function WishDlg({ p, onClose, onDone }: { p: P; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [msg, setMsg] = useState(IDEAS[0]), [busy, setBusy] = useState(false);
  const send = async () => { if (busy || !msg.trim()) return; setBusy(true); try { await api.post(`/api/birthdays/${encodeURIComponent(p.username)}/wish`, { message: msg }); onDone(); } catch (e) { toast((e as Error).message); setBusy(false); } };
  return (
    <Modal title={`Wish ${p.first} a happy birthday 🎂`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !msg.trim()} onClick={send}><Icon name="send" size={14} />Send</button></>}>
      <div className="chips" style={{ marginBottom: 8 }}>{IDEAS.map(x => <button key={x} className={"chip" + (msg === x ? " on" : "")} onClick={() => setMsg(x)}>{x}</button>)}</div>
      <textarea className="input" rows={3} maxLength={400} value={msg} onChange={e => setMsg(e.target.value)} />
      <p className="faint small">{p.first} gets it as a notification and sees it on their birthday card.</p>
    </Modal>
  );
}

function MyBirthday({ d, onClose, onDone }: { d: D; onClose: () => void; onDone: () => void }) {
  const { me, toast } = useApp();
  const pad = (n: number | null) => String(n ?? "").padStart(2, "0");
  const [dt, setDt] = useState(d.me.set ? (d.me.year ? `${d.me.year}-${pad(d.me.month)}-${pad(d.me.day)}` : `2000-${pad(d.me.month)}-${pad(d.me.day)}`) : "");
  const [year, setYear] = useState(!!d.me.year), [age, setAge] = useState(d.me.show_age), [hidden, setHidden] = useState(d.me.hidden), [busy, setBusy] = useState(false);
  const save = async () => { if (busy || !dt) return; setBusy(true); try { await api.put(`/api/birthdays/${encodeURIComponent(me.user.username)}`, { date: year ? dt : dt.slice(5), show_age: year && age, hidden }); toast("Saved"); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  const remove = async () => { if (busy) return; if (!(await uiConfirm({ title: "Remove birthday", text: "Remove your birthday from the company calendar?", danger: true, confirmLabel: "Remove" }))) return; setBusy(true); try { await api.del(`/api/birthdays/${encodeURIComponent(me.user.username)}`); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="My birthday" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button>{d.me.set && <button type="button" className="btn danger" disabled={busy} onClick={remove}>Remove</button>}<button type="submit" form="ga-my-bday" className="btn primary" disabled={busy || !dt}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="ga-my-bday" onSubmit={e => { e.preventDefault(); void save(); }} style={{ display: "grid", gap: 10 }}>
        <div className="field"><label>Date</label><input className="input" type="date" value={dt} onChange={e => setDt(e.target.value)} /></div>
        <label className="chk"><input type="checkbox" checked={year} onChange={e => setYear(e.target.checked)} />Keep the year too</label>
        {year && <label className="chk"><input type="checkbox" checked={age} onChange={e => setAge(e.target.checked)} />Show my age to colleagues</label>}
        <label className="chk"><input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} />Don't celebrate me (keep it private)</label>
        <p className="faint small">On your birthday everyone gets a notice to wish you, and you get a greeting from the team.</p>
      </form>
    </Modal>
  );
}

function EditOther({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [u, setU] = useState(""), [n, setN] = useState(""), [dt, setDt] = useState(""), [busy, setBusy] = useState(false);
  const save = async () => { if (busy || !u || !dt) return; setBusy(true); try { await api.put(`/api/birthdays/${encodeURIComponent(u)}`, { date: dt }); toast(`Saved ${n}'s birthday`); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title="Add a colleague's birthday" onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-other-bday" className="btn primary" disabled={busy || !u || !dt}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="ga-other-bday" onSubmit={e => { e.preventDefault(); void save(); }} style={{ display: "grid", gap: 10 }}>
        <div className="field"><label>Person</label><PersonPicker value={u} label={n} onChange={(a, b) => { setU(a); setN(b); }} /></div>
        <div className="field"><label>Date of birth</label><input className="input" type="date" value={dt} onChange={e => setDt(e.target.value)} /></div>
        <p className="faint small">Colleagues see the day and month only. New joiners are added automatically from the onboarding form.</p>
      </form>
    </Modal>
  );
}

export function Confetti({ small = false }: { small?: boolean }) {
  const bits = useMemo(() => Array.from({ length: small ? 24 : 46 }, (_, i) => ({ l: Math.random() * 100, d: Math.random() * 4, t: 3 + Math.random() * 4, c: ["#ff6ad5", "#ffd60a", "#64d2ff", "#30d158", "#bf5af2", "#ff9f0a"][i % 6], r: Math.random() * 360, w: 6 + Math.random() * 6 })), [small]);
  return <div className="confetti" aria-hidden>{bits.map((b, i) => <i key={i} style={{ left: `${b.l}%`, animationDelay: `${b.d}s`, animationDuration: `${b.t}s`, background: b.c, transform: `rotate(${b.r}deg)`, width: b.w, height: b.w * 0.45 }} />)}</div>;
}
