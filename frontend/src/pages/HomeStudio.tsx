import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ago, Icon } from "../components/bits";
import { getVisibleAlerts } from "../components/Notifications";
import { useApp, usePoll } from "../store";

type Alert = { key: string; sev: string; title: string; cat: string; since: string | number; link?: string };
// The Home panels (cards) used by the dashboard's Home (next/HomeNext.tsx). The Studio Home that first held them was retired on 30 Nov 2026.
export type Alerts = { items: Alert[]; counts: { critical?: number; warning?: number; info?: number } };
export type Estate = {
  score: number;
  parts: { label: string; pct: number }[];
  services_up?: number;
  services_total?: number;
  targets_down?: number;
  backup_age_h?: number;
  critical?: number;
  warnings?: number;
};
export type Today = {
  name: string;
  date: string;
  greeting?: string;
  notices: number;
  announcements: { id: number; title: string; level: string }[];
  announcements_unread: number;
  bookings: { id: number; title: string; start: string; end: string }[];
  leave: { id: number; kind: string; start: string; end: string; status: string }[];
  team_out: { name: string; until: string }[];
  visitors: { name: string; company: string; state: string }[];
  birthdays: { name: string; first: string; wished: boolean; username: string }[];
  coming_up?: { title?: string; date?: string; kind?: string }[];
  polls_open: number;
  kudos_month?: number;
  notes: number;
};
type Task = { id: number; title: string; done?: unknown; overdue?: boolean; by_name?: string; due?: string };
type NoteRow = { id: number; title: string; body: string; pinned: boolean; updated: string };

const hm = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const greet = () => {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export function Card({
  title,
  icon,
  to,
  action,
  extra,
  children,
  cls = "",
}: {
  title: string;
  icon: string;
  to?: string;
  action?: string;
  extra?: ReactNode;
  children: ReactNode;
  cls?: string;
}) {
  return (
    <section className={`st-card ${cls}`} data-tour={`card:${title}`}>
      <header className="st-card-head">
        <div className="st-card-title">
          <span className="st-card-ic"><Icon name={icon} size={15} /></span>
          <h3>{title}</h3>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {extra}
          {to && (
            <Link to={to} className="st-card-link">
              {action || "Open"} <Icon name="chevron" size={12} />
            </Link>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ Interactive Focus Timer & Quick Scratchpad
export function FocusAndNotesCard() {
  const { toast } = useApp();
  const [preset, setPreset] = useState<25 | 15 | 5>(25);
  const [sec, setSec] = useState(25 * 60);
  const [running, setRunning] = useState(false);

  const [noteBody, setNoteBody] = useState("");
  const [saving, setSaving] = useState(false);
  const { data: notesData, refresh } = usePoll<{ notes: NoteRow[] }>("/api/notes", 90000);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      setSec(s => {
        if (s <= 1) {
          setRunning(false);
          toast("Focus session complete!");
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [running, toast]);

  const pickPreset = (m: 25 | 15 | 5) => {
    setRunning(false);
    setPreset(m);
    setSec(m * 60);
  };

  const saveQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const txt = noteBody.trim();
    if (!txt || saving) return;
    setSaving(true);
    try {
      await api.post("/api/notes", {
        title: txt.split("\n")[0].slice(0, 60),
        body: txt,
        color: "",
        pinned: false,
        done: false,
      });
      setNoteBody("");
      toast("Note saved to Notes & Focus");
      refresh();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  const recentNotes = (notesData?.notes || []).slice(0, 3);

  return (
    <Card title="Focus & Quick Notes" icon="pencil" to="/notes" action="All notes">
      <div className="st-focus-box">
        <div className="st-focus-top">
          <div className="st-focus-clock">{mm}:{ss}</div>
          <div className="st-seg">
            {([25, 15, 5] as const).map(m => (
              <button key={m} type="button" className={preset === m ? "on" : ""} onClick={() => pickPreset(m)}>
                {m}m
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="st-btn primary sm" onClick={() => setRunning(r => !r)}>
            {running ? "Pause" : sec === 0 ? "Restart" : "Start Focus"}
          </button>
          <button type="button" className="st-btn sm" onClick={() => pickPreset(preset)}>Reset</button>
        </div>
      </div>

      <form onSubmit={saveQuickNote} className="st-quicknote">
        <textarea
          rows={2}
          className="st-input"
          placeholder="Jot down a quick note or reminder…"
          value={noteBody}
          onChange={e => setNoteBody(e.target.value)}
        />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <small className="muted">{recentNotes.length ? `${notesData?.notes?.length || 0} saved notes` : "Syncs across devices"}</small>
          <button type="submit" className="st-btn sm" disabled={saving || !noteBody.trim()}>
            {saving ? "Saving…" : "Save note"}
          </button>
        </div>
      </form>

      {recentNotes.length > 0 && (
        <div className="st-list" style={{ marginTop: 4 }}>
          {recentNotes.map(n => (
            <Link key={n.id} to="/notes" className="st-row info">
              <i />
              <div>
                <b>{n.title || "Untitled note"}</b>
                <small>{n.body.slice(0, 72)}</small>
              </div>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Interactive Alert Triage (Staff)
export function AlertTriageCard({ alerts }: { alerts: Alerts | null }) {
  const [filter, setFilter] = useState<"all" | "critical" | "warning" | "info">("all");
  const [nSync, setNSync] = useState(0);
  useEffect(() => {
    const fn = () => setNSync(v => v + 1);
    window.addEventListener("ga-notify-sync", fn);
    return () => window.removeEventListener("ga-notify-sync", fn);
  }, []);
  const vis = useMemo(() => {
    void nSync;
    return getVisibleAlerts(alerts as never);
  }, [alerts, nSync]);

  const items = useMemo(() => {
    const rank: Record<string, number> = { critical: 0, warning: 1, info: 2 };
    const all = [...vis.items].sort(
      (a, b) => (rank[a.sev] ?? 3) - (rank[b.sev] ?? 3) || Number(b.since) - Number(a.since),
    );
    return (filter === "all" ? all : all.filter(x => x.sev === filter)).slice(0, 6);
  }, [vis, filter]);

  return (
    <Card
      title="Priority Alerts"
      icon="bell"
      to="/alerts"
      action={`All ${vis.items.length}`}
      extra={
        <div className="st-seg">
          {(["all", "critical", "warning"] as const).map(f => (
            <button key={f} type="button" className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "critical" ? `Crit (${vis.critical})` : `Warn (${vis.warning})`}
            </button>
          ))}
        </div>
      }
    >
      {!alerts ? (
        <div className="skel" style={{ height: 110 }} />
      ) : items.length === 0 ? (
        <div className="st-ok-box">✓ No matching alerts right now.</div>
      ) : (
        <div className="st-list">
          {items.map(a => (
            <Link key={a.key} to="/alerts" className={`st-row ${a.sev}`}>
              <i />
              <div>
                <b>{a.title}</b>
                <small>{a.cat} · {ago(Number(a.since))}</small>
              </div>
              <span className={`st-pill ${a.sev === "critical" ? "crit" : a.sev === "warning" ? "warn" : "info"}`}>
                {a.sev === "critical" ? "CRIT" : a.sev === "warning" ? "WARN" : "INFO"}
              </span>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Requests (Onboarding / Leaving)
export function RequestsCard() {
  const { me, can } = useApp();
  const canOnboard = !!me.user.hr || Object.keys(me.consoles).length > 0;
  const canOffboard = !!me.user.hr || can("feature:offboard");
  const { data } = usePoll<{ items: { id: string; status: string; invite?: { name?: string; company?: string }; joiner?: Record<string, string>; submitted?: number }[] }>(canOnboard ? "/portal/onboard/api/list" : null, 60000);
  const { data: lv } = usePoll<{ requests: { id: string; status: string; person: string; last_day: string; by_name: string; created: number }[] }>(canOffboard ? "/api/offboarding/requests" : null, 60000);
  const joiners = (data?.items || []).filter(i => i.status === "submitted");
  const leaving = (lv?.requests || []).filter(r => r.status === "new" || r.status === "requested");
  if (!joiners.length && !leaving.length) return null;

  return (
    <Card title="Pending HR & IT Approvals" icon="user-plus" to={joiners.length ? "/onboarding" : "/offboarding"} action="Review">
      <div className="st-list">
        {joiners.slice(0, 3).map(i => (
          <Link key={i.id} to="/onboarding" className="st-row warn">
            <i />
            <div>
              <b>New joiner: {i.joiner?.name || i.invite?.name || i.id}</b>
              <small>{i.joiner?.company || i.invite?.company || ""} · {ago(i.submitted || 0)}</small>
            </div>
            <span className="st-pill warn">REVIEW</span>
          </Link>
        ))}
        {leaving.slice(0, 3).map(r => (
          <Link key={r.id} to="/offboarding" className="st-row critical">
            <i />
            <div>
              <b>Leaving: {r.person}</b>
              <small>last day {r.last_day} · by {r.by_name}</small>
            </div>
            <span className="st-pill crit">REVIEW</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Your Day
export function YourDayCard({ d }: { d: Today | null }) {
  const { toast } = useApp();
  const [wished, setWished] = useState<string[]>([]);
  if (!d) return <Card title="Your Day" icon="calendar"><div className="skel" style={{ height: 110 }} /></Card>;

  const wish = async (u: string) => {
    try {
      await api.post(`/api/birthdays/${u}/wish`, { message: "Happy birthday! 🎉" });
      setWished(w => [...w, u]);
      toast("Birthday wish sent!");
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const rows: ReactNode[] = [];
  (d.bookings || []).slice(0, 3).forEach(b =>
    rows.push(
      <Link key={"b" + b.id} to="/bookings" className="st-row info">
        <i />
        <div><b>{b.title}</b><small>Meeting · {hm(b.start)}–{hm(b.end)}</small></div>
      </Link>,
    ),
  );
  (d.visitors || []).forEach((v, i) =>
    rows.push(
      <Link key={"v" + i} to="/visitors" className="st-row info">
        <i />
        <div><b>{v.name}{v.company ? ` · ${v.company}` : ""}</b><small>Visitor {v.state === "here" ? "checked in" : "expected"}</small></div>
      </Link>,
    ),
  );
  (d.birthdays || []).forEach(b =>
    rows.push(
      <div key={"bd" + b.username} className="st-row ok">
        <i />
        <div><b>🎂 {b.first || b.name}'s birthday</b><small>Today</small></div>
        {!b.wished && !wished.includes(b.username) && (
          <button type="button" className="st-btn sm" onClick={() => wish(b.username)}>Wish</button>
        )}
      </div>,
    ),
  );
  if ((d.team_out || []).length) {
    rows.push(
      <Link key="out" to="/leave" className="st-row info">
        <i />
        <div><b>{(d.team_out || []).length} colleague(s) away today</b><small>{(d.team_out || []).map(t => t.name.split(" ")[0]).join(", ")}</small></div>
      </Link>,
    );
  }

  return (
    <Card title="Your Day & Schedule" icon="calendar" to="/today" action="Full schedule">
      {rows.length ? <div className="st-list">{rows.slice(0, 6)}</div> : <div className="st-ok-box">✓ Clear schedule — no meetings or visitors today.</div>}
    </Card>
  );
}

// ------------------------------------------------------------------ Company Pulse
export function CompanyPulseCard({ d }: { d: Today | null }) {
  return (
    <Card title="Company Pulse" icon="bell" to="/announcements" action="Announcements">
      {!d ? (
        <div className="skel" style={{ height: 90 }} />
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="st-pulse-stats">
            <Link to="/announcements" className="st-mini-stat"><b>{d.announcements_unread ?? 0}</b><span>Unread news</span></Link>
            <Link to="/polls" className="st-mini-stat"><b>{d.polls_open ?? 0}</b><span>Open polls</span></Link>
            <Link to="/kudos" className="st-mini-stat"><b>{d.kudos_month ?? 0}</b><span>Shout-outs</span></Link>
          </div>
          {(d.announcements || []).length > 0 ? (
            <div className="st-list">
              {(d.announcements || []).slice(0, 3).map(a => (
                <Link key={a.id} to="/announcements" className={`st-row ${a.level === "urgent" ? "critical" : "warn"}`}>
                  <i />
                  <div><b>{a.title}</b><small>Company announcement</small></div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 12.5 }}>You're caught up on all announcements.</div>
          )}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ My Tasks
export function MyTasksCard() {
  const { can } = useApp();
  const allowed = can("tab:tickets");
  const { data, error } = usePoll<{ mine?: Task[] }>(allowed ? "/svc/tickets/api/tasks" : null, 90000);
  const list = (data?.mine || []).filter(t => !t.done).sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue));

  return (
    <Card title="My Tasks" icon="tasks" to="/tickets?v=tasks" action={list.length > 5 ? `All ${list.length}` : "Open"}>
      {!allowed ? (
        <div className="muted" style={{ fontSize: 12.5 }}>Tasks are not part of your access.</div>
      ) : !data ? (
        error ? <div className="muted" style={{ fontSize: 12.5 }}>Tasks service unavailable right now.</div> : <div className="skel" style={{ height: 70 }} />
      ) : list.length === 0 ? (
        <div className="st-ok-box">✓ No pending tasks assigned to you.</div>
      ) : (
        <div className="st-list">
          {list.slice(0, 5).map(t => (
            <Link key={t.id} to="/tickets?v=tasks" className={`st-row ${t.overdue ? "critical" : "info"}`}>
              <i />
              <div>
                <b>{t.title}</b>
                <small>{t.by_name ? `from ${t.by_name}` : ""}{t.due ? ` · due ${t.due}` : ""}</small>
              </div>
              {t.overdue && <span className="st-pill crit">LATE</span>}
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
