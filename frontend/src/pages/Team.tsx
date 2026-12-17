import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { fmt, Icon, initials } from "../components/bits";
import { Drawer, KpiStrip, PageHeader, Skeleton } from "../components/ui";
import { usePoll } from "../store";
import { attStatusTone, fmtDateShort, type AttendanceRow, type AttendanceSummary } from "./MyHr";
import "../next/requests.css";
import "../next/fleet.css";
import "../next/hr.css";

interface TeamMember {
  username: string;
  name: string;
  title?: string;
  division?: string;
  department?: string;
  today?: string;
  first_in?: string;
  next_leave?: { start: string; end: string; status: string } | null;
  line_manager?: string;
}

interface TeamCalEvent {
  username: string;
  name: string;
  start: string;
  end: string;
  kind: string;
  status: string;
}

interface TeamResp {
  members: TeamMember[];
  calendar: TeamCalEvent[];
  today: { members: number; on_leave: number; present: number; late: number; absent: number } | null;
  on_terminal?: boolean;
  scope: string;
  is_hr: boolean;
}

function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function leaveCellClass(ev: TeamCalEvent): string {
  if (ev.status === "pending") return "lv-pend";
  if (ev.kind === "sick") return "lv-sick";
  if (ev.kind === "unpaid") return "lv-unpaid";
  return "lv-ok";
}

export default function Team() {
  const [scope, setScope] = useState<"auto" | "reports" | "all">("auto");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<TeamMember | null>(null);
  const [drawerRows, setDrawerRows] = useState<AttendanceRow[]>([]);
  const [drawerSum, setDrawerSum] = useState<AttendanceSummary | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerErr, setDrawerErr] = useState("");

  const [drawerNonce, setDrawerNonce] = useState(0);

  const { data, error, refresh } = usePoll<TeamResp>(`/api/hr/team?scope=${scope}`, 60000);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    const now = new Date();
    const d30 = new Date(now);
    d30.setDate(d30.getDate() - 30);
    setDrawerLoading(true);
    setDrawerErr("");
    api
      .get<{ rows?: AttendanceRow[]; summary?: AttendanceSummary }>(
        `/api/hr/attendance?from=${encodeURIComponent(isoLocal(d30))}&to=${encodeURIComponent(isoLocal(now))}&user=${encodeURIComponent(selected.username)}`,
      )
      .then(res => {
        if (!alive) return;
        const sorted = [...(Array.isArray(res?.rows) ? res.rows : [])].sort((a, b) =>
          (b.date || "").localeCompare(a.date || ""),
        );
        setDrawerRows(sorted);
        setDrawerSum(res?.summary || null);
      })
      .catch(e => {
        if (!alive) return;
        setDrawerRows([]);
        setDrawerSum(null);
        setDrawerErr((e as Error).message || "Could not load attendance.");
      })
      .finally(() => {
        if (alive) setDrawerLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selected, drawerNonce]);

  const members = useMemo(() => data?.members || [], [data?.members]);
  const calendar = useMemo(() => data?.calendar || [], [data?.calendar]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return members;
    return members.filter(m =>
      `${m.name} ${m.username} ${m.title || ""} ${m.division || ""} ${m.department || ""} ${m.today || ""}`
        .toLowerCase()
        .includes(s),
    );
  }, [members, q]);

  const days = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: 45 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return {
        date: d,
        iso: isoLocal(d),
        dayNum: d.getDate(),
        monthShort: d.getDate() === 1 || i === 0 ? d.toLocaleDateString([], { month: "short" }) : "",
        wk: d.toLocaleDateString([], { weekday: "narrow" }),
        weekend: d.getDay() === 0 || d.getDay() === 6,
        isToday: i === 0,
      };
    });
  }, []);

  const holidaySet = useMemo(() => {
    const set = new Set<string>();
    for (const ev of calendar) {
      if (ev.kind === "holiday") set.add(ev.start);
    }
    return set;
  }, [calendar]);

  const eventsByUser = useMemo(() => {
    const map = new Map<string, TeamCalEvent[]>();
    for (const ev of calendar) {
      if (!ev.username || ev.kind === "holiday") continue;
      const list = map.get(ev.username) || [];
      list.push(ev);
      map.set(ev.username, list);
    }
    return map;
  }, [calendar]);

  if (error && !data) {
    return (
      <div className="page hr-page">
        <PageHeader title="My team" icon="users" />
        <div className="glass empty err">{error} <button type="button" className="btn sm" onClick={() => refresh()}>Retry</button></div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page hr-page">
        <Skeleton cards={4} />
      </div>
    );
  }

  const counts = data.today;
  const activeScope = scope === "auto" ? (data.is_hr ? "all" : "reports") : scope;

  return (
    <div className="page hr-page">
      <PageHeader
        title="My team"
        sub="Today's attendance, leave schedule and upcoming birthdays."
        icon="users"
        actions={
          <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
            {data.is_hr && (
              <div className="fl-chips" role="group" aria-label="Team scope">
                <button
                  type="button"
                  className={`wf-chip${activeScope === "reports" ? " on" : ""}`}
                  onClick={() => setScope("reports")}
                >
                  Direct reports
                </button>
                <button
                  type="button"
                  className={`wf-chip${activeScope === "all" ? " on" : ""}`}
                  onClick={() => setScope("all")}
                >
                  All in scope
                </button>
              </div>
            )}
            <Link to="/my-hr" className="btn sm">
              <Icon name="user" size={14} />
              <span>My HR</span>
            </Link>
          </div>
        }
      />

      {/* KPI Chips */}
      <KpiStrip
        items={[
          { label: "Members", value: counts?.members ?? members.length },
          { label: "Present", value: counts?.present ?? 0, tone: "ok" },
          { label: "Late", value: counts?.late ?? 0, tone: "warn" },
          { label: "Absent", value: counts?.absent ?? 0, tone: "crit" },
          { label: "On leave", value: counts?.on_leave ?? 0 },
        ]}
      />

      {members.length === 0 ? (
        <div className="glass empty">
          No team members found under your management scope.
        </div>
      ) : (
        <>
          {/* Team Members */}
          <section className="panel glass">
            <header style={{ flexWrap: "wrap", gap: 10 }}>
              <div>
                <h2>Team members</h2>
                <small>
                  {filtered.length} of {members.length} · click a person for 30-day attendance
                </small>
              </div>
              <label className="wf-search" style={{ maxWidth: 280 }}>
                <Icon name="search" size={15} />
                <input
                  value={q}
                  onChange={e => setQ(e.target.value)}
                  placeholder="Filter by name, title, dept…"
                  aria-label="Filter team members"
                />
                {q && (
                  <button type="button" className="ib sm" aria-label="Clear search" onClick={() => setQ("")}>
                    <Icon name="x" size={13} />
                  </button>
                )}
              </label>
            </header>

            {filtered.length === 0 ? (
              <div className="faint">No members match “{q}”.</div>
            ) : (
              <div className="fl-table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Title</th>
                      <th>Today</th>
                      <th>First in</th>
                      <th>Next leave</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(m => {
                      const tone = attStatusTone(m.today);
                      const dept = [m.department, m.division].filter(Boolean).join(" · ");
                      return (
                        <tr
                          key={m.username}
                          className="fl-clickable"
                          onClick={() => setSelected(m)}
                        >
                          <td>
                            <div className="row-flex" style={{ gap: 9 }}>
                              <span className="wf-person-av">{initials(m.name || m.username)}</span>
                              <div>
                                <div style={{ fontWeight: 650 }}>{m.name || m.username}</div>
                                {dept && <small className="faint">{dept}</small>}
                              </div>
                            </div>
                          </td>
                          <td>{m.title || "—"}</td>
                          <td>
                            {m.today ? (
                              <span className={`hr-pill ${tone}`}>{m.today}</span>
                            ) : (
                              <span className="faint">—</span>
                            )}
                          </td>
                          <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{m.first_in || "—"}</td>
                          <td>
                            {m.next_leave ? (
                              <span className={`hr-pill ${m.next_leave.status === "approved" ? "ok" : "warn"}`}>
                                {m.next_leave.start === m.next_leave.end
                                  ? fmtDateShort(m.next_leave.start)
                                  : `${fmtDateShort(m.next_leave.start)} – ${fmtDateShort(m.next_leave.end)}`}
                                {m.next_leave.status === "pending" ? " (pending)" : ""}
                              </span>
                            ) : (
                              <span className="faint">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 45-Day Team Calendar */}
          <section className="panel glass">
            <header>
              <div>
                <h2>45-day team calendar</h2>
                <small>Approved &amp; pending leave, birthdays and public holidays</small>
              </div>
            </header>
            <div className="hr-cal-wrap">
              <table className="hr-cal">
                <thead>
                  <tr>
                    <th className="hr-cal-name">Person</th>
                    {days.map(d => {
                      const isHol = holidaySet.has(d.iso);
                      return (
                        <th
                          key={d.iso}
                          title={isHol ? `${d.iso} · Public holiday` : d.iso}
                          className={[
                            d.weekend ? "wknd" : "",
                            isHol ? "hol" : "",
                            d.isToday ? "today" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          {d.monthShort && <div style={{ fontSize: 9, textTransform: "uppercase" }}>{d.monthShort}</div>}
                          <div>{d.dayNum}</div>
                          <div style={{ fontSize: 9.5, opacity: 0.7 }}>{d.wk}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(m => {
                    const userEvs = eventsByUser.get(m.username) || [];
                    return (
                      <tr key={m.username}>
                        <td className="hr-cal-name">
                          <button type="button" onClick={() => setSelected(m)} title={m.name}>
                            {m.name || m.username}
                          </button>
                        </td>
                        {days.map(d => {
                          const isHol = holidaySet.has(d.iso);
                          const bday = userEvs.find(e => e.kind === "birthday" && e.start === d.iso);
                          const lv = userEvs.find(
                            e => e.kind !== "birthday" && d.iso >= e.start && d.iso <= e.end,
                          );
                          const tipParts = [d.iso];
                          if (isHol) tipParts.push("Public holiday");
                          if (lv) tipParts.push(`${lv.kind} leave (${lv.status}): ${lv.start} – ${lv.end}`);
                          if (bday) tipParts.push("Birthday");
                          return (
                            <td
                              key={d.iso}
                              title={tipParts.join(" · ")}
                              className={[d.weekend ? "wknd" : "", isHol ? "hol" : ""].filter(Boolean).join(" ")}
                            >
                              <div className={`hr-cal-cell ${lv ? leaveCellClass(lv) : ""}`}>
                                {bday ? <Icon name="cake" size={13} /> : null}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="hr-cal-legend">
              <span>
                <i className="hr-cal-swatch" style={{ background: "color-mix(in srgb, var(--st-ok) 32%, var(--st-card))" }} />
                Approved leave
              </span>
              <span>
                <i className="hr-cal-swatch" style={{ background: "color-mix(in srgb, var(--st-warn) 34%, var(--st-card))" }} />
                Sick leave
              </span>
              <span>
                <i
                  className="hr-cal-swatch"
                  style={{
                    background: "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--st-warn) 24%, var(--st-card)), color-mix(in srgb, var(--st-warn) 24%, var(--st-card)) 3px, transparent 3px, transparent 6px)",
                  }}
                />
                Pending leave
              </span>
              <span>
                <i className="hr-cal-swatch" style={{ background: "color-mix(in srgb, var(--st-accent) 14%, var(--st-card))" }} />
                Public holiday
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Icon name="cake" size={13} /> Birthday</span>
            </div>
          </section>
        </>
      )}

      {/* Member 30-day Attendance Drawer */}
      {selected && (
        <Drawer
          title={selected.name || selected.username}
          sub={[selected.title, selected.department, selected.division].filter(Boolean).join(" · ") || selected.username}
          onClose={() => setSelected(null)}
          wide
          footer={
            <div className="row-flex" style={{ justifyContent: "space-between", width: "100%" }}>
              <Link to={`/people/${encodeURIComponent(selected.username)}`} className="btn sm">
                <Icon name="user" size={14} />
                <span>Open directory profile</span>
              </Link>
              <button type="button" className="btn sm primary" onClick={() => setSelected(null)}>
                Done
              </button>
            </div>
          }
        >
          <div style={{ display: "grid", gap: 14 }}>
            <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
              {selected.today && (
                <span className={`hr-pill ${attStatusTone(selected.today)}`}>Today: {selected.today}</span>
              )}
              {selected.first_in && (
                <span className="hr-stat-chip">First in today <b>{selected.first_in}</b></span>
              )}
            </div>

            <h3 style={{ margin: 0, fontSize: 14 }}>Last 30 days attendance</h3>

            {drawerSum && (
              <div className="hr-att-strip">
                <span className="hr-stat-chip ok">Present <b>{drawerSum.present ?? 0}</b></span>
                <span className="hr-stat-chip warn">Late <b>{drawerSum.late ?? 0}</b></span>
                <span className="hr-stat-chip crit">Absent <b>{drawerSum.absent ?? 0}</b></span>
                <span className="hr-stat-chip">Hours <b>{fmt(drawerSum.hours, 1)}</b></span>
              </div>
            )}

            {drawerLoading ? (
              <Skeleton rows={6} />
            ) : drawerErr ? (
              <div className="empty err">{drawerErr} <button type="button" className="btn sm" onClick={() => setDrawerNonce(n => n + 1)}>Retry</button></div>
            ) : drawerRows.length === 0 ? (
              <div className="faint">No attendance terminal records in the last 30 days.</div>
            ) : (
              <div className="fl-table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>First in</th>
                      <th>Last out</th>
                      <th>Hours</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drawerRows.map(r => (
                      <tr key={r.date}>
                        <td>{fmtDateShort(r.date)}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{r.first || "—"}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{r.last || r.last_out || "—"}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>
                          {r.hours != null ? `${fmt(r.hours, 1)} h` : "—"}
                        </td>
                        <td>
                          <span className={`hr-pill ${attStatusTone(r.status)}`}>{r.status || "—"}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Drawer>
      )}
    </div>
  );
}
