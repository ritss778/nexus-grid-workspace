import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CODE_LABEL, fmtTimeIso, performPunch } from "../lib/attendanceUtils";
import { localDateIso } from "../lib/safe";
import { useApp, usePoll } from "../store";
import { Icon } from "./bits";
import { Card } from "./HomeCards";
import "../next/requests.css";
import "../next/hr.css";
import "../next/attendance.css";
import "../next/fleet.css";
import "../next/stores.css";

// ------------------------------------------------------------------ Requests Home Card
const COMMON_WORKFLOWS: { key: string; label: string; icon: string }[] = [
  { key: "cash_advance", label: "Cash advance", icon: "coins" },
  { key: "expense_claim", label: "Expense claim", icon: "receipt" },
  { key: "vehicle_trip", label: "Vehicle trip", icon: "car" },
  { key: "hr_letter", label: "HR letter", icon: "file-text" },
];

export function WfHomeCard() {
  const { data: counts } = usePoll<{ todo: number; mine_open: number }>("/api/wf/counts", 60000);
  const todo = counts?.todo ?? 0;
  const mineOpen = counts?.mine_open ?? 0;

  return (
    <Card title="Requests & approvals" icon="clipboard-check" to="/requests" action="Open">
      <div className="wf-home-stats">
        <Link to="/requests?box=todo" className={`wf-home-stat${todo > 0 ? " hot" : ""}`}>
          <b>{todo}</b>
          <span>waiting for you</span>
        </Link>
        <Link to="/requests?box=mine" className="wf-home-stat">
          <b>{mineOpen}</b>
          <span>of yours open</span>
        </Link>
      </div>
      <div className="wf-home-quick">
        {COMMON_WORKFLOWS.map(w => (
          <Link key={w.key} to={`/requests?new=${w.key}`} className="wf-home-qbtn">
            <Icon name={w.icon} size={15} />
            <span>{w.label}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ My HR Home Card
function fmtMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" });
}

interface HrMeHome {
  leave?: { left?: number };
  attendance?: { on_terminal?: boolean; days?: { date: string; first?: string; status?: string }[] };
  payslips?: { id: number; month: string; kind: string; name: string; viewed: boolean }[];
  is_hr?: boolean;
  has_team?: boolean;
}

export function MyHrHomeCard() {
  const { data } = usePoll<HrMeHome>("/api/hr/me", 120000);
  const today = localDateIso();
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
        <a href={`/app/api/hr/payslips/${unviewedSlip.id}/file`} target="_blank" rel="noopener noreferrer" className="hr-home-slip">
          <span style={{ minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 13 }}>{unviewedSlip.kind} · {fmtMonth(unviewedSlip.month)}</b>
            <small className="faint">{unviewedSlip.name || "Ready to view"}</small>
          </span>
          <span className="hr-pill new">new</span>
        </a>
      )}

      <div className="hr-home-links">
        <Link to="/my-hr" className="wf-home-qbtn"><Icon name="user" size={14} /><span>My HR</span></Link>
        <Link to="/leave" className="wf-home-qbtn"><Icon name="calendar" size={14} /><span>Request leave</span></Link>
        {data?.has_team && <Link to="/team" className="wf-home-qbtn"><Icon name="users" size={14} /><span>My team</span></Link>}
        {data?.is_hr && <Link to="/hr" className="wf-home-qbtn"><Icon name="badge" size={14} /><span>HR desk</span></Link>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Attendance Home Card
interface AttMeHome {
  today?: { record?: { code: string; status?: string; first?: string; last?: string; hours?: number } | null; checked_in?: boolean; last_punch?: { at: string; kind: string } | null };
  summary?: { rate?: number | null };
  hours?: { start: string; end: string };
}

export function AttendanceHomeCard() {
  const { toast } = useApp();
  const { data, refresh } = usePoll<AttMeHome>("/api/att/me", 60000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const checkedIn = Boolean(data?.today?.checked_in);
  const tod = data?.today?.record;
  const rate = data?.summary?.rate;

  const onPunch = async () => {
    if (busy || !data) return;
    setBusy(true);
    setErr("");
    const kind = checkedIn ? "out" : "in";
    try {
      await performPunch(kind);
      toast(kind === "in" ? "Checked in" : "Checked out");
      refresh();
    } catch (e) {
      const msg = (e as Error).message || "Could not record check-in.";
      setErr(msg);
      toast(msg);
    } finally {
      setBusy(false);
    }
  };

  const todaySummary = tod ? tod.status || CODE_LABEL[tod.code] || "Recorded" : checkedIn ? "Checked in" : "Not checked in";

  return (
    <Card title="Attendance" icon="clock" to="/attendance" action="Open">
      <div className="att-home-grid">
        <Link to="/attendance" className="att-home-stat">
          <b>{tod?.first || (checkedIn ? fmtTimeIso(data?.today?.last_punch?.at) : "—")}</b>
          <span>{todaySummary}{tod?.last ? ` · out ${tod.last}` : ""}</span>
        </Link>
        <Link to="/attendance" className="att-home-stat">
          <b>{rate != null ? `${rate}%` : "—"}</b>
          <span>This month&apos;s rate</span>
        </Link>
      </div>
      {err && <div className="att-err-box" style={{ marginBottom: 8, fontSize: 12 }}>{err}</div>}
      <div className="att-home-foot">
        <span className="faint" style={{ fontSize: 12 }}>
          {tod?.hours ? `${tod.hours} h today` : data?.hours ? `${data.hours.start}–${data.hours.end}` : "Today"}
        </span>
        <button type="button" className={`att-home-btn ${checkedIn ? "out" : "in"}`} disabled={busy || !data} onClick={onPunch}>
          <Icon name="clock" size={14} />
          <span>{busy ? "Sending…" : checkedIn ? "Check out" : "Check in"}</span>
        </button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Fleet Home Card
interface FleetHomeResp {
  admin?: boolean;
  is_driver?: boolean;
  my_trips?: { id: number; status: string; start_at?: string; origin?: string; destination?: string; purpose?: string; vehicle?: string; pax: number }[];
  unassigned?: number;
  by_status?: { off_road?: number };
  expiring?: { what: string; days: number | null; km_left?: number | null }[];
}

const FLEET_STATUS: Record<string, string> = { scheduled: "Scheduled", started: "In progress", done: "Done", cancelled: "Cancelled" };
function fmtFleetDt(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function fleetExpiryTone(days: number | null): "" | "warn" | "crit" {
  if (days === null) return "";
  if (days <= 7) return "crit";
  if (days <= 30) return "warn";
  return "";
}

export function MyTripsHomeCard() {
  const { data } = usePoll<FleetHomeResp>("/api/fleet/overview", 120000);
  if (!data) return null;

  if (!data.admin) {
    const trips = Array.isArray(data.my_trips) ? data.my_trips : [];
    if (!data.is_driver || trips.length === 0) return null;
    const nextTrip = trips.find(t => t.status === "started") || trips[0];
    if (!nextTrip) return null;
    const isStarted = nextTrip.status === "started";
    const route = [nextTrip.origin, nextTrip.destination].filter(Boolean).join(" → ") || nextTrip.purpose || "Assigned trip";

    return (
      <Card title="My trips" icon="car" to="/fleet" action={trips.length > 1 ? `All ${trips.length}` : "Open"}>
        <div className="fl-home-trip">
          <div className="fl-trip-top">
            <span className="fl-trip-time">{fmtFleetDt(nextTrip.start_at)}</span>
            <span className={`fl-pill ${nextTrip.status}`}>{FLEET_STATUS[nextTrip.status] || nextTrip.status}</span>
          </div>
          <b style={{ fontSize: 14.5 }}>{route}</b>
          <div className="faint" style={{ fontSize: 12.5 }}>
            {nextTrip.vehicle || "Vehicle to be assigned"}{nextTrip.pax > 0 ? ` · ${nextTrip.pax} pax` : ""}
          </div>
          <Link to="/fleet" className={`btn fl-btn-md ${isStarted ? "danger" : "primary"}`} style={{ marginTop: 4 }}>
            <Icon name={isStarted ? "square" : "play"} size={15} />
            <span>{isStarted ? "End trip" : "Start trip"}</span>
          </Link>
        </div>
      </Card>
    );
  }

  const unassigned = data.unassigned ?? 0;
  const offRoad = data.by_status?.off_road ?? 0;
  const urgent = Array.isArray(data.expiring) && data.expiring.length > 0 ? data.expiring[0] : null;
  const urgentTone = urgent ? (urgent.days !== null ? fleetExpiryTone(urgent.days) : "warn") : "";

  return (
    <Card title="My trips" icon="car" to="/fleet" action="Transport desk">
      <div className="fl-home-stats">
        <Link to="/fleet" className={`fl-home-stat${unassigned > 0 ? " warn" : ""}`}>
          <b>{unassigned}</b>
          <span>unassigned {unassigned === 1 ? "trip" : "trips"}</span>
        </Link>
        <Link to="/fleet" className={`fl-home-stat${offRoad > 0 ? " crit" : ""}`}>
          <b>{offRoad}</b>
          <span>off-road {offRoad === 1 ? "vehicle" : "vehicles"}</span>
        </Link>
      </div>
      {urgent ? (
        <Link to="/fleet" className={`fl-exp-row ${urgentTone}`} style={{ marginTop: 8, textDecoration: "none", color: "inherit" }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{urgent.what}</span>
          <span className={`fl-pill ${urgentTone || "warn"}`}>
            {urgent.days !== null ? (urgent.days < 0 ? `${Math.abs(urgent.days)}d overdue` : urgent.days === 0 ? "Today" : `${urgent.days}d left`) : `${urgent.km_left ?? 0} km`}
          </span>
        </Link>
      ) : (
        <div className="faint" style={{ fontSize: 12.5, marginTop: 8 }}>No documents expiring in the next 30 days.</div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Stores Home Card
export function StoresHomeCard() {
  const { data: meta } = usePoll<{ keeper?: boolean; admin?: boolean }>("/api/stock/meta", 120000);
  const canUse = Boolean(meta && (meta.keeper || meta.admin));
  const { data: ov } = usePoll<{ low?: number; critical_low?: number }>(canUse ? "/api/stock/overview" : null, 120000);

  if (!canUse || !ov) return null;
  const low = ov.low ?? 0;
  const crit = ov.critical_low ?? 0;

  return (
    <Card title="Stores & inventory" icon="package" to="/stores" action="Open">
      <div className="st-home-stats">
        <Link to="/stores?tab=reorder" className={`st-home-stat${low > 0 ? " warn" : ""}`}><b>{low}</b><span>low stock</span></Link>
        <Link to="/stores?tab=reorder" className={`st-home-stat${crit > 0 ? " crit" : ""}`}><b>{crit}</b><span>critical low</span></Link>
      </div>
      <div className="st-home-acts">
        {meta?.keeper && <Link to="/stores?tab=move" className="btn sm primary"><Icon name="swap" size={14} /><span>Move stock</span></Link>}
        {meta?.keeper && <Link to="/stores?tab=reorder" className="btn sm"><Icon name="shopping-cart" size={14} /><span>Reorder</span></Link>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Expiry Home Card
interface ExpiryHomeItem { id: number; kind: string; title: string; owner_name: string; team: string; days_left: number; state: string }
interface ExpiryHomeResp { items: ExpiryHomeItem[]; manager: boolean }
const TEN_MINUTES_MS = 10 * 60 * 1000;
function fmtDaysLeft(days: number): string {
  if (days < 0) { const abs = Math.abs(days); return `expired ${abs} day${abs === 1 ? "" : "s"} ago`; }
  return `${days} day${days === 1 ? "" : "s"} left`;
}

export function ExpiryHomeCard() {
  const { data: mine } = usePoll<ExpiryHomeResp>("/api/expiry/items?scope=mine&within=60", TEN_MINUTES_MS);
  const { data: allDue } = usePoll<ExpiryHomeResp>(mine?.manager ? "/api/expiry/items?scope=all&within=30" : null, TEN_MINUTES_MS);

  const urgent = useMemo(() => {
    const map = new Map<number, ExpiryHomeItem>();
    for (const it of mine?.items || []) map.set(it.id, it);
    if (mine?.manager) for (const it of allDue?.items || []) map.set(it.id, it);
    return Array.from(map.values()).sort((a, b) => a.days_left - b.days_left);
  }, [mine, allDue]);

  if (urgent.length === 0) return null;
  return (
    <Card title="Expiring documents" icon="calendar-clock" to="/expiry" action={urgent.length > 3 ? `All ${urgent.length}` : "Open"}>
      <div className="exp-home-list">
        {urgent.slice(0, 3).map(item => (
          <Link key={item.id} to="/expiry" className={`exp-home-item ${item.state}`}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13.5, fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title || item.kind}</div>
              <div className="faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.kind}{item.owner_name ? ` · ${item.owner_name}` : ""}{item.team ? ` · ${item.team}` : ""}
              </div>
            </div>
            <span className={`exp-pill ${item.state}`}>{fmtDaysLeft(item.days_left)}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}
