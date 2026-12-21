// Today — one page for "what do I need to know / do today": unread news, meetings, leave, who is out, visitors, birthdays, quick actions.
// Backend: engage.py /api/today (everything is read from the dashboard's own data).
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { useApp, usePoll } from "../store";
import { PulseAsk } from "./Pulse";
import { GoalBar } from "./Progress";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const hm = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dm = (s: string) => new Date(s + (s.length === 10 ? "T12:00" : "")).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
const TONE: Record<string, "info" | "warn" | "crit"> = { info: "info", important: "warn", urgent: "crit" };
const ACTIONS: [string, string, string, string][] = [["/notes", "pencil", "New note", "#ffd60a"], ["/bookings", "calendar", "Book a room", "#5ac8fa"], ["/leave", "clock", "Request leave", "#30d158"], ["/kudos", "heart", "Give a shout-out", "#ff6a88"],
  ["/ideas", "rocket", "Share an idea", "#ff9f0a"], ["/tickets", "ticket", "New ticket", "#ff9f0a"]];

export default function Today() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [wishBusy, setWishBusy] = useState<string | null>(null);
  const { data: d, error: err, refresh } = usePoll<Item>("/api/today", 60000);
  if (err && !d) return <div className="page"><PageHeader title="Today" icon="calendar" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={refresh}>Retry</button></div></div>;
  if (!d) return <div className="page"><Skeleton cards={3} /></div>;
  const wish = async (u: string) => { if (wishBusy === u) return; setWishBusy(u); try { await api.post(`/api/birthdays/${encodeURIComponent(u)}/wish`, { message: "Happy birthday! 🎉" }); toast("Wish sent"); refresh(); } catch (e) { toast((e as Error).message); } finally { setWishBusy(null); } };
  const card = (title: React.ReactNode, link: string | null, body: React.ReactNode, count?: number) => (
    <section className="panel glass td-card"><header><h2>{title}</h2>{count != null && count > 0 && <Badge tone="info">{count}</Badge>}{link && <button className="btn sm" onClick={() => nav(link)}>Open</button>}</header>{body}</section>);
  return (
    <div className="page">
      <PageHeader title={`${d.greeting || "Hello"}, ${d.name || ""}`} sub={d.date ? new Date(d.date + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : ""} icon="calendar" color={["#ffd60a", "#ff9f0a"]} />
      <div className="td-actions">{ACTIONS.map(([to, ic, label, c]) => <button key={to} className="td-act" style={{ ["--c" as string]: c }} onClick={() => nav(to)}><i><Icon name={ic} size={20} /></i><span>{label}</span></button>)}</div>
      {d.pulse_due && <section className="panel glass td-card"><header><h2>💬 How was your week?</h2><small>anonymous · 1 tap</small></header><PulseAsk compact onDone={refresh} /></section>}
      <div className="td-grid">
        {((d.approvals || 0) + (d.training_due || 0)) > 0 && card("Waiting for you", null, <div className="rows">
          {(d.approvals || 0) > 0 && <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/requests?box=todo")}><span><b>Approvals</b><small>requests waiting for your decision</small></span><Badge tone="warn">{d.approvals}</Badge></div>}
          {(d.training_due || 0) > 0 && <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/training")}><span><b>Training</b><small>courses to complete</small></span><Badge tone="info">{d.training_due}</Badge></div>}</div>)}
        {d.featured && card("🌟 Shout-out of the week", "/kudos", <div><p style={{ margin: "2px 0" }}><b>{d.featured.from}</b> → <b>{d.featured.to}</b></p><p className="an-body" style={{ margin: 0 }}>{d.featured.message}</p></div>)}
        {((d.anniversaries || []) as Item[]).length > 0 && card("🎉 Work anniversaries today", null, <div className="rows">{((d.anniversaries || []) as Item[]).map((a, i) => <div key={i} className="bk-mine"><span><b>{a.name}</b><small>{a.years} year{a.years === 1 ? "" : "s"} with us</small></span></div>)}</div>)}
        {d.points != null && card("My progress", "/progress", <div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}><b style={{ fontSize: 26 }}>{d.points}</b><small className="faint">points</small><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => nav("/rewards")}>Rewards</button></div>
          {((d.goals || []) as Item[]).map(g => <div key={g.id} style={{ marginTop: 8 }}><b style={{ fontSize: 13 }}>{g.title}</b><GoalBar g={g} /></div>)}
          {!((d.goals || []) as Item[]).length && <small className="faint">No open goals — set one on your progress page.</small>}</div>)}
        {card("News for you", "/announcements", ((d.announcements || []) as Item[]).length ? <div className="rows">{((d.announcements || []) as Item[]).map(a => <div key={a.id} className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/announcements")}><span><b>{a.title}</b></span><Badge tone={TONE[a.level]}>{a.level}</Badge></div>)}</div> : <div className="faint">You're all caught up.</div>, d.announcements_unread || 0)}
        {card("Inbox", "/inbox", <div className="faint">{d.notices ? `${d.notices} unread notification${d.notices === 1 ? "" : "s"}` : "No unread notifications."}</div>, d.notices || 0)}
        {card("Meetings & bookings", "/bookings", ((d.bookings || []) as Item[]).length ? <div className="rows">{((d.bookings || []) as Item[]).map(b => <div key={b.id} className="bk-mine"><span><b>{b.title}</b><small>{dm(b.start)} · {hm(b.start)}–{hm(b.end)}</small></span></div>)}</div> : <div className="faint">Nothing booked today or tomorrow.</div>)}
        {card("My leave", "/leave", ((d.leave || []) as Item[]).length ? <div className="rows">{((d.leave || []) as Item[]).map(l => <div key={l.id} className="bk-mine"><span><b>{dm(l.start)} → {dm(l.end)}</b><small>{l.kind}</small></span><Badge tone={l.status === "approved" ? "ok" : "warn"}>{l.status}</Badge></div>)}</div> : <div className="faint">No upcoming leave.</div>)}
        {((d.team_out || []) as Item[]).length > 0 && card("Out today in your team", null, <div className="rows">{((d.team_out || []) as Item[]).map((t, i) => <div key={i} className="bk-mine"><span><b>{t.name}</b><small>back after {dm(t.until)}</small></span></div>)}</div>)}
        {((d.visitors || []) as Item[]).length > 0 && card("Your visitors", "/visitors", <div className="rows">{((d.visitors || []) as Item[]).map((v, i) => <div key={i} className="bk-mine"><span><b>{v.name}{v.company ? ` · ${v.company}` : ""}</b></span><Badge tone={v.state === "here" ? "ok" : "info"}>{v.state === "here" ? "in the building" : "expected"}</Badge></div>)}</div>)}
        {((d.birthdays || []) as Item[]).length > 0 && card(<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="cake" size={16} />Birthdays today</span>, "/birthdays", <div className="rows">{((d.birthdays || []) as Item[]).map(b => <div key={b.username} className="bk-mine"><span><b>{b.name}</b></span>{b.wished ? <Badge tone="ok">wished</Badge> : <button className="btn sm primary" disabled={wishBusy === b.username} onClick={() => wish(b.username)}>{wishBusy === b.username ? "Sending…" : "Wish them"}</button>}</div>)}</div>)}
        {((d.coming_up || []) as Item[]).length > 0 && card("Coming up", "/calendar", <div className="rows">{((d.coming_up || []) as Item[]).map(e => <div key={e.id} className="bk-mine"><span><b>{e.title}</b><small>{e.in_days === 0 ? "today" : e.in_days === 1 ? "tomorrow" : `in ${e.in_days} days`} · {e.site}</small></span></div>)}</div>)}
        {card("Community", null, <div className="rows">
          <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/polls")}><span><b>Polls</b><small>{d.polls_open ? `${d.polls_open} waiting for your vote` : "nothing waiting"}</small></span>{(d.polls_open || 0) > 0 && <Badge tone="warn">{d.polls_open}</Badge>}</div>
          <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/kudos")}><span><b>Shout-outs</b><small>{d.kudos_month ? `${d.kudos_month} thank-you${d.kudos_month === 1 ? "" : "s"} for you this month` : "say thanks to a colleague"}</small></span></div>
          <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/ideas")}><span><b>Ideas</b><small>share and vote on ideas</small></span></div>
          <div className="bk-mine" style={{ cursor: "pointer" }} onClick={() => nav("/notes")}><span><b>Notes</b><small>{d.notes || 0} saved</small></span></div></div>)}
      </div>
    </div>
  );
}
