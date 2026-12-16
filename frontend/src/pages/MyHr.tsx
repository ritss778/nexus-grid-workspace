import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { fmt, Icon, initials } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import { StatusPill } from "../components/WfForm";
import "../next/requests.css";
import "../next/fleet.css";
import "../next/hr.css";
import { Card } from "./HomeStudio";
import { useApp, usePoll } from "../store";

export interface HrProfile {
  username: string;
  name: string;
  first_name?: string;
  email?: string;
  title?: string;
  division?: string;
  department?: string;
  ou?: string;
  line_manager?: string;
  line_manager_name?: string;
  manager_source?: string;
  emp_no?: string;
  join_date?: string | null;
  years?: number | null;
  site?: string;
  nationality?: string;
  ad_mobile?: string;
  phone?: string;
  personal_email?: string;
  emergency_name?: string;
  emergency_phone?: string;
  emergency_relation?: string;
  address?: string;
  blood_group?: string;
  bank_name?: string;
  iban?: string;
}

export interface AttendanceSummary {
  present: number;
  late: number;
  absent: number;
  left_early: number;
  hours: number;
  late_min: number;
}

export interface AttendanceRow {
  date: string;
  ad_user?: string;
  name?: string;
  first?: string;
  last?: string;
  last_out?: string;
  hours?: number | null;
  late_min?: number | null;
  status?: string;
}

export interface PayslipItem {
  id: number;
  month: string;
  kind: string;
  name: string;
  at: string;
  viewed: boolean;
}

export interface HrDocItem {
  id: number;
  kind: string;
  title: string;
  expires: string;
  days_left: number;
}

export interface HrLetterItem {
  id: number;
  ref: string;
  title: string;
  status: string;
}

export interface HrLeaveInfo {
  entitled: number;
  used: number;
  pending: number;
  left: number;
  by_kind?: Record<string, number>;
  upcoming?: { start: string; end: string; days: number; kind: string; status: string }[];
}

export interface HrMeResp {
  profile: HrProfile;
  leave: HrLeaveInfo;
  attendance: {
    available: boolean;
    on_terminal: boolean;
    month: string;
    summary: AttendanceSummary;
    days: AttendanceRow[];
    hours?: { start?: string; end?: string; grace_min?: number };
  };
  holidays: string[];
  payslips: PayslipItem[];
  documents: HrDocItem[];
  letters: HrLetterItem[];
  open_requests: number;
  is_hr: boolean;
  has_team: boolean;
}

type TabKey = "attendance" | "payslips" | "leave" | "details" | "docs" | "holidays";
const VALID_TABS = new Set<string>(["attendance", "payslips", "leave", "details", "docs", "holidays"]);
const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const LEAVE_LABELS: Record<string, string> = {
  annual: "Annual leave",
  sick: "Sick leave",
  unpaid: "Unpaid leave",
  other: "Other",
};

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function attStatusTone(status?: string): "ok" | "warn" | "crit" | "info" | "" {
  const s = (status || "").toLowerCase();
  if (!s) return "";
  if (s.startsWith("absent")) return "crit";
  if (s.startsWith("late") || s.includes("left early")) return "warn";
  if (s.startsWith("on leave")) return "info";
  if (s.startsWith("present")) return "ok";
  return "";
}

export function fmtDateShort(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

function fmtMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" });
}

function docTone(daysLeft: number): "expired" | "due" | "soon" | "ok" {
  if (daysLeft < 0) return "expired";
  if (daysLeft <= 30) return "due";
  if (daysLeft <= 60) return "soon";
  return "ok";
}

function docLabel(daysLeft: number): string {
  if (daysLeft < 0) {
    const abs = Math.abs(daysLeft);
    return `Expired ${abs} day${abs === 1 ? "" : "s"} ago`;
  }
  if (daysLeft === 0) return "Expires today";
  return `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`;
}

function monthBounds(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

export function MyHrHomeCard() {
  const { data } = usePoll<HrMeResp>("/api/hr/me", 120000);
  const today = todayIso();
  const days = data?.attendance?.days || [];
  const todayPunch = days[0]?.date === today ? days[0] : null;
  const unviewedSlip = (data?.payslips || []).find(s => !s.viewed) || null;
  const leaveLeft = data?.leave?.left;

  return (
    <Card title="My HR" icon="user" to="/my-hr" action="Open">
      <div className="hr-home-grid">
        <Link to="/leave" className="hr-home-stat">
          <b>{leaveLeft != null ? `${leaveLeft} d` : "—"}</b>
          <span>Annual leave left</span>
        </Link>
        <Link to="/my-hr" className="hr-home-stat">
          <b>
            {todayPunch
              ? todayPunch.first || todayPunch.status || "Punched"
              : data?.attendance?.on_terminal
                ? "No punch"
                : "No terminal"}
          </b>
          <span>
            {todayPunch
              ? todayPunch.status || "Today's first punch"
              : data?.attendance?.on_terminal
                ? "Today's attendance"
                : "Attendance"}
          </span>
        </Link>
      </div>

      {unviewedSlip && (
        <a
          href={`/app/api/hr/payslips/${unviewedSlip.id}/file`}
          target="_blank"
          rel="noopener noreferrer"
          className="hr-home-slip"
        >
          <span style={{ minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 13 }}>
              {unviewedSlip.kind} · {fmtMonth(unviewedSlip.month)}
            </b>
            <small className="faint">{unviewedSlip.name || "Ready to view"}</small>
          </span>
          <span className="hr-pill new">new</span>
        </a>
      )}

      <div className="hr-home-links">
        <Link to="/my-hr" className="wf-home-qbtn">
          <Icon name="user" size={14} />
          <span>My HR</span>
        </Link>
        <Link to="/leave" className="wf-home-qbtn">
          <Icon name="calendar" size={14} />
          <span>Request leave</span>
        </Link>
        {data?.has_team && (
          <Link to="/team" className="wf-home-qbtn">
            <Icon name="users" size={14} />
            <span>My team</span>
          </Link>
        )}
        {data?.is_hr && (
          <Link to="/hr" className="wf-home-qbtn">
            <Icon name="badge" size={14} />
            <span>HR desk</span>
          </Link>
        )}
      </div>
    </Card>
  );
}

export default function MyHr() {
  const { toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const rawTab = sp.get("tab") || "";
  const tab: TabKey = VALID_TABS.has(rawTab) ? (rawTab as TabKey) : "attendance";

  const { data, error, refresh } = usePoll<HrMeResp>("/api/hr/me", 120000);

  // Attendance month picker
  const [attMonth, setAttMonth] = useState("");
  const [attRows, setAttRows] = useState<AttendanceRow[] | null>(null);
  const [attSum, setAttSum] = useState<AttendanceSummary | null>(null);
  const [attLoading, setAttLoading] = useState(false);
  const [attErr, setAttErr] = useState("");

  // Local optimistic viewed set for payslips
  const [viewedIds, setViewedIds] = useState<Set<number>>(() => new Set());

  // Editable personal details
  const [form, setForm] = useState({
    phone: "",
    personal_email: "",
    emergency_name: "",
    emergency_phone: "",
    emergency_relation: "",
    address: "",
    blood_group: "",
  });
  const [saving, setSaving] = useState(false);

  const profile = data?.profile;
  const currentMonth = data?.attendance?.month || todayIso().slice(0, 7);

  useEffect(() => {
    if (!profile) return;
    setForm({
      phone: profile.phone || "",
      personal_email: profile.personal_email || "",
      emergency_name: profile.emergency_name || "",
      emergency_phone: profile.emergency_phone || "",
      emergency_relation: profile.emergency_relation || "",
      address: profile.address || "",
      blood_group: profile.blood_group || "",
    });
  }, [profile]);

  useEffect(() => {
    if (data?.attendance?.month && !attMonth) {
      setAttMonth(data.attendance.month);
    }
  }, [data?.attendance?.month, attMonth]);

  useEffect(() => {
    if (!profile?.username || !attMonth || attMonth === data?.attendance?.month) {
      setAttRows(null);
      setAttSum(null);
      setAttErr("");
      return;
    }
    let alive = true;
    setAttLoading(true);
    setAttErr("");
    const { from, to } = monthBounds(attMonth);
    api
      .get<{ rows?: AttendanceRow[]; summary?: AttendanceSummary }>(
        `/api/hr/attendance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&user=${encodeURIComponent(profile.username)}`,
      )
      .then(res => {
        if (!alive) return;
        const sorted = [...(Array.isArray(res?.rows) ? res.rows : [])].sort((a, b) =>
          (b.date || "").localeCompare(a.date || ""),
        );
        setAttRows(sorted);
        setAttSum(res?.summary || null);
      })
      .catch(e => {
        if (!alive) return;
        setAttRows([]);
        setAttSum(null);
        setAttErr((e as Error).message || "Could not load attendance.");
      })
      .finally(() => {
        if (alive) setAttLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attMonth, data?.attendance?.month, profile?.username]);

  const setTab = (next: TabKey) => {
    setSp(next === "attendance" ? {} : { tab: next });
  };

  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.put("/api/hr/me", form);
      toast("Personal details updated");
      refresh();
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const payslips = data?.payslips || [];
  const payslipsByMonth = useMemo(() => {
    const map = new Map<string, PayslipItem[]>();
    for (const s of payslips) {
      const list = map.get(s.month) || [];
      list.push(s);
      map.set(s.month, list);
    }
    return Array.from(map.entries());
  }, [payslips]);

  if (error && !data) {
    return (
      <div className="page hr-page">
        <PageHeader title="My HR" icon="user" />
        <div className="glass empty err">{error}</div>
      </div>
    );
  }
  if (!data || !profile) {
    return (
      <div className="page hr-page">
        <Skeleton cards={4} />
      </div>
    );
  }

  const leave = data.leave || { entitled: 30, used: 0, pending: 0, left: 30, by_kind: {}, upcoming: [] };
  const att = data.attendance || { available: false, on_terminal: false, month: currentMonth, summary: { present: 0, late: 0, absent: 0, left_early: 0, hours: 0, late_min: 0 }, days: [] };
  const docs = data.documents || [];
  const letters = data.letters || [];
  const holidays = data.holidays || [];
  const unviewedCount = payslips.filter(s => !s.viewed && !viewedIds.has(s.id)).length;
  const expiringSoon = docs.filter(d => d.days_left <= 60).length;

  const shownDays = attMonth && attMonth !== att.month ? (attRows || []) : (att.days || []);
  const shownSummary = attMonth && attMonth !== att.month ? attSum : att.summary;
  const deptDiv = [profile.department, profile.division].filter(Boolean).join(" · ");

  return (
    <div className="page hr-page">
      <PageHeader
        title="My HR"
        sub="Your profile, attendance, leave, payslips and HR documents."
        icon="user"
        actions={
          <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
            {data.has_team && (
              <Link to="/team" className="btn sm">
                <Icon name="users" size={14} />
                <span>My team</span>
              </Link>
            )}
            {data.is_hr && (
              <Link to="/hr" className="btn sm">
                <Icon name="badge" size={14} />
                <span>HR desk</span>
              </Link>
            )}
          </div>
        }
      />

      {/* Profile Header Card */}
      <section className="hr-hero">
        <div className="hr-avatar" aria-hidden="true">
          {initials(profile.name || profile.username)}
        </div>
        <div className="hr-hero-main">
          <div className="hr-hero-name">
            <h2>{profile.name || profile.username}</h2>
            {profile.emp_no && <span className="hr-pill">#{profile.emp_no}</span>}
          </div>
          <div className="hr-hero-sub">
            {[profile.title, deptDiv].filter(Boolean).join(" · ") || profile.username}
          </div>
          <div className="hr-hero-meta">
            <span>
              <Icon name="users" size={13} />
              Line manager:{" "}
              {profile.line_manager ? (
                <Link to={`/people/${encodeURIComponent(profile.line_manager)}`}>
                  {profile.line_manager_name || profile.line_manager}
                </Link>
              ) : (
                <span className="faint">Not set</span>
              )}
            </span>
            {profile.site && (
              <span>
                <Icon name="pin" size={13} />
                {profile.site}
              </span>
            )}
            {profile.email && (
              <span>
                <Icon name="mail" size={13} />
                {profile.email}
              </span>
            )}
          </div>
        </div>
        <div className="hr-hero-facts">
          <div className="hr-fact">
            <small>Employee no</small>
            <b>{profile.emp_no || "—"}</b>
          </div>
          <div className="hr-fact">
            <small>Service</small>
            <b>{profile.years != null ? `${profile.years} yr${profile.years === 1 ? "" : "s"}` : "—"}</b>
          </div>
        </div>
      </section>

      {/* Top KPI Tiles */}
      <div className="hr-tiles">
        <div className="hr-tile">
          <div className="hr-tile-top">
            <span className="hr-tile-lbl">Annual leave left</span>
            <Icon name="calendar" size={16} />
          </div>
          <div className="hr-tile-val ok">{leave.left ?? 0} d</div>
          <div className="hr-tile-foot">
            <span className="hr-tile-sub">
              {leave.entitled ?? 0} entitled · {leave.used ?? 0} used · {leave.pending ?? 0} pending
            </span>
            <Link to="/leave" className="btn sm primary">
              Request leave
            </Link>
          </div>
        </div>

        <div className="hr-tile">
          <div className="hr-tile-top">
            <span className="hr-tile-lbl">This month&apos;s attendance</span>
            <Icon name="clock" size={16} />
          </div>
          {att.on_terminal ? (
            <>
              <div className="hr-tile-val">{att.summary?.present ?? 0} present</div>
              <div className="hr-tile-sub">
                {att.summary?.late ?? 0} late · {att.summary?.absent ?? 0} absent · {att.summary?.hours ?? 0} h
              </div>
            </>
          ) : (
            <>
              <div className="hr-tile-val" style={{ fontSize: "1.1rem", color: "var(--st-muted)" }}>—</div>
              <div className="hr-tile-sub">Your site has no attendance terminal yet</div>
            </>
          )}
        </div>

        <Link to="/requests?box=mine" className="hr-tile">
          <div className="hr-tile-top">
            <span className="hr-tile-lbl">Open requests</span>
            <Icon name="clipboard-check" size={16} />
          </div>
          <div className={`hr-tile-val${(data.open_requests ?? 0) > 0 ? " warn" : ""}`}>
            {data.open_requests ?? 0}
          </div>
          <div className="hr-tile-sub">View your submitted requests →</div>
        </Link>

        <Link to="/expiry" className="hr-tile">
          <div className="hr-tile-top">
            <span className="hr-tile-lbl">Documents expiring</span>
            <Icon name="calendar-clock" size={16} />
          </div>
          <div className={`hr-tile-val${expiringSoon > 0 ? " warn" : ""}`}>{expiringSoon}</div>
          <div className="hr-tile-sub">
            {docs.length} tracked document{docs.length === 1 ? "" : "s"} · open register →
          </div>
        </Link>
      </div>

      {/* Tabs */}
      <div className="wf-tabs" role="tablist" aria-label="My HR sections">
        <button type="button" role="tab" aria-selected={tab === "attendance"} className={`wf-tab${tab === "attendance" ? " on" : ""}`} onClick={() => setTab("attendance")}>
          <Icon name="clock" size={15} />
          <span>Attendance</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "payslips"} className={`wf-tab${tab === "payslips" ? " on" : ""}`} onClick={() => setTab("payslips")}>
          <Icon name="receipt" size={15} />
          <span>Payslips</span>
          {unviewedCount > 0 && <span className="wf-tab-badge">{unviewedCount}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === "leave"} className={`wf-tab${tab === "leave" ? " on" : ""}`} onClick={() => setTab("leave")}>
          <Icon name="calendar" size={15} />
          <span>Leave</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "details"} className={`wf-tab${tab === "details" ? " on" : ""}`} onClick={() => setTab("details")}>
          <Icon name="user" size={15} />
          <span>My details</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "docs"} className={`wf-tab${tab === "docs" ? " on" : ""}`} onClick={() => setTab("docs")}>
          <Icon name="file-text" size={15} />
          <span>Documents &amp; letters</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "holidays"} className={`wf-tab${tab === "holidays" ? " on" : ""}`} onClick={() => setTab("holidays")}>
          <Icon name="sun" size={15} />
          <span>Holidays</span>
        </button>
      </div>

      {/* Tab: Attendance */}
      {tab === "attendance" && (
        <section className="panel glass">
          <header style={{ flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2>Attendance</h2>
              <small>
                {att.hours?.start && att.hours?.end
                  ? `Shift ${att.hours.start} – ${att.hours.end}${att.hours.grace_min != null ? ` (${att.hours.grace_min} min grace)` : ""}`
                  : "Daily clock-in and clock-out times"}
              </small>
            </div>
            <label className="row-flex" style={{ gap: 8 }}>
              <span className="faint" style={{ fontSize: 12.5 }}>Month</span>
              <input
                type="month"
                className="input"
                value={attMonth || currentMonth}
                max={todayIso().slice(0, 7)}
                onChange={e => e.target.value && setAttMonth(e.target.value)}
                aria-label="Attendance month"
              />
            </label>
          </header>

          {shownSummary && (
            <div className="hr-att-strip" style={{ marginBottom: 14 }}>
              <span className="hr-stat-chip ok">Present <b>{shownSummary.present ?? 0}</b></span>
              <span className="hr-stat-chip warn">Late <b>{shownSummary.late ?? 0}</b></span>
              <span className="hr-stat-chip crit">Absent <b>{shownSummary.absent ?? 0}</b></span>
              <span className="hr-stat-chip">Hours <b>{fmt(shownSummary.hours, 1)}</b></span>
              {(shownSummary.late_min ?? 0) > 0 && (
                <span className="hr-stat-chip warn">Late total <b>{shownSummary.late_min} min</b></span>
              )}
            </div>
          )}

          {attLoading ? (
            <Skeleton rows={5} />
          ) : attErr ? (
            <div className="empty err">{attErr}</div>
          ) : shownDays.length === 0 ? (
            <div className="faint">
              {att.on_terminal || attMonth !== att.month
                ? "No attendance records for this month."
                : "Your site has no attendance terminal yet."}
            </div>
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
                  {shownDays.map(d => {
                    const tone = attStatusTone(d.status);
                    return (
                      <tr key={d.date}>
                        <td>{fmtDateShort(d.date)}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{d.first || "—"}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{d.last || d.last_out || "—"}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>
                          {d.hours != null ? `${fmt(d.hours, 1)} h` : "—"}
                        </td>
                        <td>
                          <span className={`hr-pill ${tone}`}>{d.status || "—"}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab: Payslips */}
      {tab === "payslips" && (
        <section className="panel glass">
          <header>
            <div>
              <h2>Payslips</h2>
              <small>{payslips.length} document{payslips.length === 1 ? "" : "s"}</small>
            </div>
          </header>
          {payslipsByMonth.length === 0 ? (
            <div className="faint">No payslips uploaded yet.</div>
          ) : (
            <div style={{ display: "grid", gap: 16 }}>
              {payslipsByMonth.map(([month, items]) => (
                <div key={month} style={{ display: "grid", gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 13, color: "var(--st-muted)", textTransform: "uppercase", letterSpacing: ".04em" }}>
                    {fmtMonth(month)}
                  </h3>
                  <div className="hr-list">
                    {items.map(s => {
                      const isNew = !s.viewed && !viewedIds.has(s.id);
                      return (
                        <div key={s.id} className="hr-row">
                          <div className="hr-row-main">
                            <div className="row-flex" style={{ gap: 8 }}>
                              <b>{s.kind || "Payslip"}</b>
                              {isNew && <span className="hr-pill new">new</span>}
                            </div>
                            <small>
                              {s.name || `${s.kind}_${s.month}.pdf`} · Uploaded {fmtDateShort(s.at)}
                            </small>
                          </div>
                          <div className="hr-row-acts">
                            <a
                              href={`/app/api/hr/payslips/${s.id}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn sm primary"
                              onClick={() => setViewedIds(prev => new Set(prev).add(s.id))}
                            >
                              <Icon name="external" size={14} />
                              <span>Open</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab: Leave */}
      {tab === "leave" && (
        <div className="hr-grid-2">
          <section className="panel glass">
            <header>
              <div>
                <h2>Leave balance ({new Date().getFullYear()})</h2>
                <small>Entitlement and days taken this year</small>
              </div>
              <Link to="/leave" className="btn sm primary">
                <Icon name="plus" size={14} />
                <span>Request leave</span>
              </Link>
            </header>
            <div className="hr-att-strip" style={{ marginBottom: 14 }}>
              <span className="hr-stat-chip">Entitled <b>{leave.entitled ?? 0} d</b></span>
              <span className="hr-stat-chip">Used <b>{leave.used ?? 0} d</b></span>
              <span className="hr-stat-chip warn">Pending <b>{leave.pending ?? 0} d</b></span>
              <span className="hr-stat-chip ok">Left <b>{leave.left ?? 0} d</b></span>
            </div>
            <h3 style={{ margin: "0 0 8px", fontSize: 13, color: "var(--st-muted)" }}>Approved days by kind</h3>
            {Object.keys(leave.by_kind || {}).length === 0 ? (
              <div className="faint">No approved leave taken this year.</div>
            ) : (
              <div className="hr-list">
                {Object.entries(leave.by_kind || {}).map(([k, daysVal]) => (
                  <div key={k} className="hr-row">
                    <div className="hr-row-main">
                      <b>{LEAVE_LABELS[k] || k}</b>
                    </div>
                    <span className="hr-pill info">{daysVal} d</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="panel glass">
            <header>
              <div>
                <h2>Upcoming leave</h2>
                <small>Approved and pending</small>
              </div>
            </header>
            {(leave.upcoming || []).length === 0 ? (
              <div className="faint">No upcoming leave scheduled.</div>
            ) : (
              <div className="hr-list">
                {(leave.upcoming || []).map((u, i) => (
                  <div key={`${u.start}-${i}`} className="hr-row">
                    <div className="hr-row-main">
                      <b>{LEAVE_LABELS[u.kind] || u.kind}</b>
                      <small>
                        {u.start === u.end ? fmtDateShort(u.start) : `${fmtDateShort(u.start)} – ${fmtDateShort(u.end)}`} · {u.days} day{u.days === 1 ? "" : "s"}
                      </small>
                    </div>
                    <span className={`hr-pill ${u.status === "approved" ? "ok" : "warn"}`}>{u.status}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab: My details */}
      {tab === "details" && (
        <div className="hr-grid-2">
          <section className="panel glass">
            <header>
              <div>
                <h2>Contact &amp; emergency details</h2>
                <small>Keep your personal phone and emergency contact up to date</small>
              </div>
            </header>
            <form onSubmit={saveDetails} className="wf-form">
              <div className="wf-form-2">
                <label className="wf-field">
                  <span className="wf-field-lbl">Mobile / phone</span>
                  <input
                    className="input"
                    maxLength={40}
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    placeholder={profile.ad_mobile || "+971 50 …"}
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">Personal email</span>
                  <input
                    type="email"
                    className="input"
                    maxLength={200}
                    value={form.personal_email}
                    onChange={e => setForm(f => ({ ...f, personal_email: e.target.value }))}
                    placeholder="name@example.com"
                  />
                </label>
              </div>

              <div className="wf-form-2">
                <label className="wf-field">
                  <span className="wf-field-lbl">Emergency contact name</span>
                  <input
                    className="input"
                    maxLength={200}
                    value={form.emergency_name}
                    onChange={e => setForm(f => ({ ...f, emergency_name: e.target.value }))}
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">Emergency contact phone</span>
                  <input
                    className="input"
                    maxLength={40}
                    value={form.emergency_phone}
                    onChange={e => setForm(f => ({ ...f, emergency_phone: e.target.value }))}
                  />
                </label>
              </div>

              <div className="wf-form-2">
                <label className="wf-field">
                  <span className="wf-field-lbl">Emergency relation</span>
                  <input
                    className="input"
                    maxLength={64}
                    value={form.emergency_relation}
                    onChange={e => setForm(f => ({ ...f, emergency_relation: e.target.value }))}
                    placeholder="Spouse, Parent, Sibling…"
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">Blood group</span>
                  <select
                    className="input"
                    value={form.blood_group}
                    onChange={e => setForm(f => ({ ...f, blood_group: e.target.value }))}
                  >
                    {BLOOD_GROUPS.map(bg => (
                      <option key={bg || "none"} value={bg}>
                        {bg || "Not specified"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="wf-field">
                <span className="wf-field-lbl">Address</span>
                <textarea
                  className="input"
                  rows={3}
                  maxLength={2000}
                  value={form.address}
                  onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                />
              </label>

              <div>
                <button type="submit" className="btn primary" disabled={saving}>
                  <Icon name="check" size={14} />
                  <span>{saving ? "Saving…" : "Save details"}</span>
                </button>
              </div>
            </form>
          </section>

          <section className="panel glass">
            <header>
              <div>
                <h2>Bank details</h2>
                <small>Salary bank account on file</small>
              </div>
            </header>
            <div className="hr-bank-box">
              <div className="hr-kv">
                <div className="hr-kv-item">
                  <small>Bank</small>
                  <b>{profile.bank_name || "Not set"}</b>
                </div>
                <div className="hr-kv-item">
                  <small>IBAN / Account</small>
                  <b>{profile.iban || "Not set"}</b>
                </div>
              </div>
              <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
                For security, bank details are updated only through an approved request checked by HR and Accounts.
              </p>
              <div>
                <Link to="/requests?new=bank_change" className="btn">
                  <Icon name="landmark" size={14} />
                  <span>Change bank details</span>
                </Link>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Tab: Documents & letters */}
      {tab === "docs" && (
        <div className="hr-grid-2">
          <section className="panel glass">
            <header>
              <div>
                <h2>Documents</h2>
                <small>From the expiry register</small>
              </div>
              <Link to="/expiry" className="btn sm">
                <span>Open register</span>
              </Link>
            </header>
            {docs.length === 0 ? (
              <div className="faint">No documents tracked under your name.</div>
            ) : (
              <div className="hr-list">
                {docs.map(d => {
                  const st = docTone(d.days_left);
                  return (
                    <Link key={d.id} to="/expiry" className="hr-row">
                      <div className="hr-row-main">
                        <b>{d.title || d.kind}</b>
                        <small>{d.kind} · Expires {fmtDateShort(d.expires)}</small>
                      </div>
                      <span className={`exp-pill ${st}`}>{docLabel(d.days_left)}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel glass">
            <header>
              <div>
                <h2>HR letters</h2>
                <small>Salary certificates, NOCs and employment letters</small>
              </div>
              <Link to="/requests?new=hr_letter" className="btn sm primary">
                <Icon name="plus" size={14} />
                <span>Request a letter</span>
              </Link>
            </header>
            {letters.length === 0 ? (
              <div className="faint">No HR letters requested yet.</div>
            ) : (
              <div className="hr-list">
                {letters.map(l => (
                  <Link key={l.id} to={`/requests/${l.id}`} className="hr-row">
                    <div className="hr-row-main">
                      <b>{l.title || l.ref}</b>
                      <small>{l.ref}</small>
                    </div>
                    <StatusPill status={l.status} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab: Holidays */}
      {tab === "holidays" && (
        <section className="panel glass">
          <header>
            <div>
              <h2>Upcoming public holidays</h2>
              <small>{holidays.length} upcoming</small>
            </div>
          </header>
          {holidays.length === 0 ? (
            <div className="faint">No upcoming public holidays configured.</div>
          ) : (
            <div className="hr-list">
              {holidays.map(h => {
                const diff = Math.round(
                  (new Date(`${h}T00:00:00`).getTime() - new Date(`${todayIso()}T00:00:00`).getTime()) / 86400000,
                );
                const full = new Date(`${h}T00:00:00`).toLocaleDateString([], {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                });
                return (
                  <div key={h} className="hr-row">
                    <div className="hr-row-main">
                      <b>{full}</b>
                      <small>{h}</small>
                    </div>
                    <span className={`hr-pill ${diff === 0 ? "ok" : "info"}`}>
                      {diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : `In ${diff} days`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
