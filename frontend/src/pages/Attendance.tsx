import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { Icon } from "../components/bits";
import { Confirm, PageHeader, Skeleton, useEsc } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import { localDateIso, safeHref } from "../lib/safe";
import { useApp, usePoll } from "../store";
import { Card } from "./HomeStudio";
import "../next/requests.css";
import "../next/attendance.css";

// ------------------------------------------------------------------ Types
export interface AppPunch {
  at: string;
  kind: string;
  lat: number | null;
  lon: number | null;
  acc: number | null;
}

export interface CorrectionInfo {
  by: string;
  at: string | null;
  reason: string;
  ref: string;
  was?: {
    code?: string;
    first?: string;
    last?: string;
    hours?: number;
  };
}

export interface DayRecord {
  username: string;
  ad_user?: string;
  name?: string;
  division?: string;
  date: string;
  weekday?: string;
  emp?: string;
  code: string;
  status?: string;
  first?: string;
  last?: string;
  hours?: number;
  punches?: number;
  late_min?: number;
  early?: boolean;
  source?: string;
  corrected?: boolean;
  leave_kind?: string;
  work_day?: boolean;
  app?: AppPunch[];
  correction?: CorrectionInfo;
}

export interface AttSummary {
  worked: number;
  present: number;
  late: number;
  absent: number;
  leave: number;
  remote: number;
  trip: number;
  half_day: number;
  off: number;
  hours: number;
  late_min: number;
  corrected: number;
  expected: number;
  rate: number | null;
}

export interface AttMeResp {
  month: string;
  days: DayRecord[];
  summary: AttSummary;
  today: {
    record: DayRecord | null;
    checked_in: boolean;
    last_punch: { at: string; kind: string } | null;
  };
  hours: {
    start: string;
    end: string;
    grace_min: number;
    workdays: number[];
  };
  holidays: string[];
  is_editor: boolean;
  can_team: boolean;
  reasons?: string[];
}

interface SheetDay {
  date: string;
  dow: string;
  day: number;
}

interface SheetCell {
  code: string;
  first?: string;
  last?: string;
  hours?: number;
  corrected?: boolean;
  late_min?: number;
}

interface SheetPerson {
  username: string;
  name: string;
  division?: string;
  title?: string;
  cells: Record<string, SheetCell>;
  summary: AttSummary;
}

interface AttSheetResp {
  month: string;
  days: SheetDay[];
  workdays: number[];
  holidays: string[];
  people: SheetPerson[];
  divisions: string[];
  is_editor: boolean;
  codes: Record<string, string>;
}

interface CorrectionHistoryItem {
  code: string;
  first_in?: string;
  last_out?: string;
  reason?: string;
  by?: string;
  at?: string;
  ref?: string;
  current?: boolean;
}

interface AttDayResp {
  record: DayRecord | null;
  correction_history: CorrectionHistoryItem[];
  is_editor: boolean;
}

interface RecentCorrectionItem {
  username: string;
  name: string;
  date: string;
  code: string;
  label?: string;
  first_in?: string;
  last_out?: string;
  reason: string;
  by: string;
  at: string;
  ref?: string;
  was?: string;
}

interface EditorUser {
  username: string;
  name: string;
}

type TabKey = "me" | "sheet" | "corrections";

// ------------------------------------------------------------------ Constants & Helpers
const KNOWN_CODES = new Set([
  "present",
  "late",
  "remote",
  "trip",
  "half_day",
  "absent",
  "leave",
  "off",
  "none",
]);

const CODE_SHORT: Record<string, string> = {
  present: "P",
  late: "L",
  remote: "R",
  trip: "T",
  half_day: "½",
  absent: "A",
  leave: "Lv",
  off: "–",
  none: "",
};

const CODE_LABEL: Record<string, string> = {
  present: "Present",
  late: "Late",
  remote: "Worked remotely",
  trip: "Business trip",
  half_day: "Half day",
  absent: "Absent",
  leave: "On leave",
  off: "Day off",
  none: "No record",
};

const CORR_OPTIONS: { value: string; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "remote", label: "Worked remotely" },
  { value: "trip", label: "Business trip" },
  { value: "half_day", label: "Half day" },
  { value: "absent", label: "Absent" },
  { value: "leave", label: "On leave" },
  { value: "off", label: "Day off" },
];

const WEEKDAYS_MON = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function codeClass(code?: string | null): string {
  const c = code || "none";
  return `att-c-${KNOWN_CODES.has(c) ? c : "none"}`;
}

function currentYm(): string {
  return localDateIso().slice(0, 7);
}

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return currentYm();
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function fmtMonthTitle(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" });
}

function fmtDateLong(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function fmtDateShort(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

function fmtTimeIso(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function pyWeekdayOf(iso: string): number {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 0;
  return (d.getDay() + 6) % 7;
}

function formatWorkdays(workdays?: number[]): string {
  const list = Array.isArray(workdays) && workdays.length ? [...new Set(workdays)].sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5];
  const contiguous = list.every((v, i) => i === 0 || v === list[i - 1] + 1);
  if (contiguous && list.length >= 2) {
    return `${WEEKDAYS_MON[list[0]] || ""}–${WEEKDAYS_MON[list[list.length - 1]] || ""}`;
  }
  return list.map(i => WEEKDAYS_MON[i] || "").filter(Boolean).join(", ");
}

function monthCalendarDays(ym: string): { leading: number; days: { date: string; day: number }[] } {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return { leading: 0, days: [] };
  const first = new Date(y, m - 1, 1);
  const leading = (first.getDay() + 6) % 7;
  const count = new Date(y, m, 0).getDate();
  const days: { date: string; day: number }[] = [];
  for (let d = 1; d <= count; d++) {
    days.push({
      date: `${ym}-${String(d).padStart(2, "0")}`,
      day: d,
    });
  }
  return { leading, days };
}

function getLocation(): Promise<{ lat: number | null; lon: number | null; acc: number | null }> {
  return new Promise(resolve => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ lat: null, lon: null, acc: null });
      return;
    }
    let settled = false;
    const done = (coords: { lat: number | null; lon: number | null; acc: number | null }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      resolve(coords);
    };
    const guard = window.setTimeout(() => done({ lat: null, lon: null, acc: null }), 8500);
    try {
      navigator.geolocation.getCurrentPosition(
        pos => {
          const lat = Number.isFinite(pos.coords?.latitude) ? pos.coords.latitude : null;
          const lon = Number.isFinite(pos.coords?.longitude) ? pos.coords.longitude : null;
          const acc = Number.isFinite(pos.coords?.accuracy) ? pos.coords.accuracy : null;
          done({ lat, lon, acc });
        },
        () => done({ lat: null, lon: null, acc: null }),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    } catch {
      done({ lat: null, lon: null, acc: null });
    }
  });
}

async function performPunch(kind: "in" | "out"): Promise<{ ok: boolean; at?: string }> {
  const loc = await getLocation();
  return api.post<{ ok: boolean; at?: string }>("/api/att/punch", {
    kind,
    lat: loc.lat,
    lon: loc.lon,
    acc: loc.acc,
  });
}

// ------------------------------------------------------------------ Day Bottom Sheet
function DayBottomSheet({
  user,
  personName,
  date,
  initialRecord,
  isEditor,
  onClose,
  onChanged,
}: {
  user: string;
  personName?: string;
  date: string;
  initialRecord?: DayRecord | null;
  isEditor: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { toast } = useApp();
  useEsc(onClose);

  const [detail, setDetail] = useState<AttDayResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Editor form state
  const [code, setCode] = useState("present");
  const [firstIn, setFirstIn] = useState("");
  const [lastOut, setLastOut] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");

  // Remove correction state
  const [removingOpen, setRemovingOpen] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  const [removing, setRemoving] = useState(false);

  const loadDay = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.get<AttDayResp>(
        `/api/att/day?user=${encodeURIComponent(user)}&date=${encodeURIComponent(date)}`,
      );
      setDetail(res);
    } catch (e) {
      setErr((e as Error).message || "Could not load day details.");
    } finally {
      setLoading(false);
    }
  }, [user, date]);

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  const record = detail?.record ?? initialRecord ?? null;
  const history = Array.isArray(detail?.correction_history) ? detail.correction_history : [];
  const editorAllowed = isEditor;

  // Seed editor inputs when record arrives
  useEffect(() => {
    if (!record) return;
    if (record.code && record.code !== "none") {
      setCode(record.code);
    }
    setFirstIn(record.first ? record.first.slice(0, 5) : "");
    setLastOut(record.last ? record.last.slice(0, 5) : "");
  }, [record?.code, record?.first, record?.last]);

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormErr("");
    const r = reason.trim();
    if (r.length < 3) {
      setFormErr("Please enter a reason (at least 3 characters).");
      return;
    }
    const fi = firstIn ? firstIn.slice(0, 5) : "";
    const lo = lastOut ? lastOut.slice(0, 5) : "";
    if (fi && lo && lo <= fi) {
      setFormErr("Last out must be after first in.");
      return;
    }
    setSaving(true);
    try {
      await api.put("/api/att/corrections", {
        username: user,
        date_from: date,
        code,
        first_in: fi,
        last_out: lo,
        reason: r,
      });
      toast("Attendance corrected");
      setReason("");
      await loadDay();
      onChanged();
    } catch (ex) {
      setFormErr((ex as Error).message || "Could not save correction.");
    } finally {
      setSaving(false);
    }
  };

  const confirmRemove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (removing) return;
    setFormErr("");
    const r = removeReason.trim();
    if (r.length < 3) {
      setFormErr("Please enter a reason to remove the correction (at least 3 characters).");
      return;
    }
    setRemoving(true);
    try {
      await api.del(
        `/api/att/corrections?user=${encodeURIComponent(user)}&date=${encodeURIComponent(date)}&reason=${encodeURIComponent(r)}`,
      );
      toast("Correction removed");
      setRemovingOpen(false);
      setRemoveReason("");
      await loadDay();
      onChanged();
    } catch (ex) {
      setFormErr((ex as Error).message || "Could not remove correction.");
    } finally {
      setRemoving(false);
    }
  };

  const appPunches = Array.isArray(record?.app) ? record.app : [];
  const corr = record?.correction;
  const was = corr?.was;
  const hasCorrection = Boolean(record?.corrected || history.length > 0);

  return (
    <div className="att-bs-scrim" onClick={onClose}>
      <div
        className="att-bs"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Attendance for ${fmtDateLong(date)}`}
      >
        <header className="att-bs-head">
          <div style={{ minWidth: 0 }}>
            <h2>{fmtDateLong(date)}</h2>
            <small>{personName ? `${personName} (${user})` : user}</small>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {record && (
              <span className={`att-pill ${codeClass(record.code)}`}>
                {record.status || CODE_LABEL[record.code] || record.code}
              </span>
            )}
            <button type="button" className="ib" onClick={onClose} title="Close (Esc)" aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
        </header>

        <div className="att-bs-body">
          {loading && !record ? (
            <Skeleton rows={4} />
          ) : err && !record ? (
            <div className="att-err-box">{err}</div>
          ) : record ? (
            <>
              <div className="att-kv-grid">
                <div className="att-kv">
                  <small>First in</small>
                  <b>{record.first || "—"}</b>
                </div>
                <div className="att-kv">
                  <small>Last out</small>
                  <b>{record.last || "—"}</b>
                </div>
                <div className="att-kv">
                  <small>Hours</small>
                  <b>{record.hours ? `${record.hours} h` : "—"}</b>
                </div>
                <div className="att-kv">
                  <small>Source</small>
                  <b>{record.source || "—"}</b>
                </div>
              </div>

              <div className="att-kv">
                <small>Status</small>
                <b style={{ fontFamily: "inherit", fontSize: 14 }}>
                  {record.status || CODE_LABEL[record.code] || "—"}
                  {record.late_min ? ` (${record.late_min} min late)` : ""}
                </b>
              </div>

              {appPunches.length > 0 && (
                <div className="att-subsec">
                  <h3>App check-ins ({appPunches.length})</h3>
                  {appPunches.map((p, idx) => {
                    const hasLoc =
                      typeof p.lat === "number" &&
                      typeof p.lon === "number" &&
                      Number.isFinite(p.lat) &&
                      Number.isFinite(p.lon);
                    const mapUrl = hasLoc
                      ? safeHref(`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}`)
                      : "";
                    return (
                      <div key={`${p.at}-${idx}`} className="att-punch-item">
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span className={`att-pill ${p.kind === "out" ? "att-c-late" : "att-c-present"}`}>
                            {p.kind === "out" ? "Check out" : "Check in"}
                          </span>
                          <b className="mono">{fmtTimeIso(p.at)}</b>
                          {p.acc != null && Number.isFinite(p.acc) && (
                            <small className="faint">±{Math.round(p.acc)} m</small>
                          )}
                        </div>
                        {mapUrl && (
                          <a
                            href={mapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn xs"
                          >
                            <Icon name="pin" size={13} />
                            <span>map</span>
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {record.corrected && corr && (
                <div className="att-subsec">
                  <h3>Correction</h3>
                  <div className="att-corr-box">
                    <div>
                      <b>By:</b> {corr.by || "—"}
                      {corr.at ? ` · ${fmtTimeIso(corr.at)} (${fmtDateShort(corr.at)})` : ""}
                    </div>
                    <div>
                      <b>Reason:</b> {corr.reason || "—"}
                    </div>
                    {corr.ref && (
                      <div>
                        <b>Request ref:</b> <span className="mono">{corr.ref}</span>
                      </div>
                    )}
                    {was && (
                      <div className="faint">
                        <b>Before:</b> {CODE_LABEL[was.code || ""] || was.code || "—"}
                        {was.first || was.last
                          ? ` (${was.first || "—"} – ${was.last || "—"})`
                          : ""}
                        {was.hours ? ` · ${was.hours} h` : ""}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {history.length > 1 && (
                <div className="att-subsec">
                  <h3>Correction history ({history.length})</h3>
                  {history.map((h, i) => (
                    <div key={i} className="att-punch-item" style={{ alignItems: "flex-start" }}>
                      <div style={{ display: "grid", gap: 2 }}>
                        <div>
                          <b>{CODE_LABEL[h.code] || h.code}</b>
                          {(h.first_in || h.last_out) && ` (${h.first_in || "—"} – ${h.last_out || "—"})`}
                          {h.current && <span className="att-pill att-c-remote" style={{ marginLeft: 6 }}>Current</span>}
                        </div>
                        <small className="faint">
                          {h.by || "—"} · {h.reason || "—"}
                          {h.ref ? ` · ${h.ref}` : ""}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="faint">No attendance record for this day.</div>
          )}

          {editorAllowed && (
            <div className="att-subsec">
              <h3>Correct this day</h3>
              <form onSubmit={submitCorrection} style={{ display: "grid", gap: 10 }}>
                <div className="att-form-grid">
                  <label className="wf-field">
                    <span className="wf-field-lbl">Status</span>
                    <select className="input" value={code} onChange={e => setCode(e.target.value)}>
                      {CORR_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="wf-field">
                    <span className="wf-field-lbl">First in</span>
                    <input
                      type="time"
                      className="input"
                      value={firstIn}
                      onChange={e => setFirstIn(e.target.value)}
                    />
                  </label>
                  <label className="wf-field">
                    <span className="wf-field-lbl">Last out</span>
                    <input
                      type="time"
                      className="input"
                      value={lastOut}
                      onChange={e => setLastOut(e.target.value)}
                    />
                  </label>
                </div>
                <label className="wf-field">
                  <span className="wf-field-lbl">
                    Reason <span className="wf-req">*</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    required
                    minLength={3}
                    placeholder="Why is this day being corrected?"
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                  />
                </label>
                {formErr && <div className="att-err-box">{formErr}</div>}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between" }}>
                  <button type="submit" className="btn primary" disabled={saving}>
                    <Icon name="check" size={14} />
                    <span>{saving ? "Saving…" : "Save correction"}</span>
                  </button>
                  {hasCorrection && !removingOpen && (
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => {
                        setFormErr("");
                        setRemovingOpen(true);
                      }}
                    >
                      <Icon name="trash" size={14} />
                      <span>Remove correction</span>
                    </button>
                  )}
                </div>
              </form>

              {hasCorrection && removingOpen && (
                <form
                  onSubmit={confirmRemove}
                  style={{
                    display: "grid",
                    gap: 8,
                    marginTop: 6,
                    padding: 12,
                    borderRadius: 10,
                    border: "1px solid color-mix(in srgb, var(--st-crit) 45%, var(--st-line))",
                    background: "color-mix(in srgb, var(--st-crit) 6%, var(--st-card))",
                  }}
                >
                  <label className="wf-field">
                    <span className="wf-field-lbl">
                      Reason for removing correction <span className="wf-req">*</span>
                    </span>
                    <input
                      type="text"
                      className="input"
                      required
                      minLength={3}
                      autoFocus
                      placeholder="Enter reason (min 3 characters)…"
                      value={removeReason}
                      onChange={e => setRemoveReason(e.target.value)}
                    />
                  </label>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        setRemovingOpen(false);
                        setRemoveReason("");
                      }}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn sm danger" disabled={removing}>
                      {removing ? "Removing…" : "Confirm remove"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Home Card
export function AttendanceHomeCard() {
  const { toast } = useApp();
  const { data, refresh } = usePoll<AttMeResp>("/api/att/me", 60000);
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
      if (e instanceof ApiError && e.status === 429) {
        toast(msg);
      } else {
        toast(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const todaySummary = tod
    ? tod.status || CODE_LABEL[tod.code] || "Recorded"
    : checkedIn
      ? "Checked in"
      : "Not checked in";

  return (
    <Card title="Attendance" icon="clock" to="/attendance" action="Open">
      <div className="att-home-grid">
        <Link to="/attendance" className="att-home-stat">
          <b>{tod?.first || (checkedIn ? fmtTimeIso(data?.today?.last_punch?.at) : "—")}</b>
          <span>
            {todaySummary}
            {tod?.last ? ` · out ${tod.last}` : ""}
          </span>
        </Link>
        <Link to="/attendance" className="att-home-stat">
          <b>{rate != null ? `${rate}%` : "—"}</b>
          <span>This month&apos;s rate</span>
        </Link>
      </div>

      {err && (
        <div className="att-err-box" style={{ marginBottom: 8, fontSize: 12 }}>
          {err}
        </div>
      )}

      <div className="att-home-foot">
        <span className="faint" style={{ fontSize: 12 }}>
          {tod?.hours ? `${tod.hours} h today` : data?.hours ? `${data.hours.start}–${data.hours.end}` : "Today"}
        </span>
        <button
          type="button"
          className={`att-home-btn ${checkedIn ? "out" : "in"}`}
          disabled={busy || !data}
          onClick={onPunch}
        >
          <Icon name="clock" size={14} />
          <span>{busy ? "Sending…" : checkedIn ? "Check out" : "Check in"}</span>
        </button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Page
export default function Attendance() {
  const { me: appMe, toast } = useApp();
  const [sp, setSp] = useSearchParams();

  // Me tab state
  const [month, setMonth] = useState(currentYm);
  const [meData, setMeData] = useState<AttMeResp | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [meErr, setMeErr] = useState("");
  const [todaySnap, setTodaySnap] = useState<AttMeResp["today"] | null>(null);
  const [punchBusy, setPunchBusy] = useState(false);
  const [punchErr, setPunchErr] = useState("");

  // Team tab state
  const [teamMonth, setTeamMonth] = useState(currentYm);
  const [scope, setScope] = useState<"auto" | "reports" | "all">("auto");
  const [division, setDivision] = useState("");
  const [teamQ, setTeamQ] = useState("");
  const [sheetData, setSheetData] = useState<AttSheetResp | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetErr, setSheetErr] = useState("");

  // Corrections tab state
  const [corrUser, setCorrUser] = useState("");
  const [corrUserName, setCorrUserName] = useState("");
  const [corrFrom, setCorrFrom] = useState(localDateIso);
  const [corrTo, setCorrTo] = useState(localDateIso);
  const [corrCode, setCorrCode] = useState("present");
  const [corrIn, setCorrIn] = useState("");
  const [corrOut, setCorrOut] = useState("");
  const [corrWorkdays, setCorrWorkdays] = useState(true);
  const [corrReason, setCorrReason] = useState("");
  const [corrErr, setCorrErr] = useState("");
  const [corrDoneMsg, setCorrDoneMsg] = useState("");
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const [recentCorrs, setRecentCorrs] = useState<RecentCorrectionItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentErr, setRecentErr] = useState("");

  const [editors, setEditors] = useState<EditorUser[]>([]);
  const [savedEditorsKey, setSavedEditorsKey] = useState("");
  const [editorsLoading, setEditorsLoading] = useState(false);
  const [editorsErr, setEditorsErr] = useState("");
  const [editorAddPick, setEditorAddPick] = useState("");
  const [editorsConfirmOpen, setEditorsConfirmOpen] = useState(false);

  // Day sheet state
  const [daySheet, setDaySheet] = useState<{
    user: string;
    name?: string;
    date: string;
    rec?: DayRecord | null;
  } | null>(null);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const canTeam = Boolean(meData?.can_team);
  const isEditor = Boolean(meData?.is_editor);

  const rawTab = sp.get("tab") || "";
  const tab: TabKey =
    (rawTab === "sheet" || rawTab === "team") && canTeam
      ? "sheet"
      : rawTab === "corrections" && isEditor
        ? "corrections"
        : "me";

  const setTab = (next: TabKey) => {
    if (next === "me") setSp({});
    else setSp({ tab: next });
  };

  // Load Me
  const loadMe = useCallback(async (targetMonth = month) => {
    setMeLoading(true);
    setMeErr("");
    try {
      const res = await api.get<AttMeResp>(`/api/att/me?month=${encodeURIComponent(targetMonth)}`);
      if (!aliveRef.current) return;
      setMeData(res);
      if (res.month === currentYm() || !todaySnap) {
        setTodaySnap(res.today);
      }
    } catch (e) {
      if (!aliveRef.current) return;
      setMeErr((e as Error).message || "Could not load attendance.");
    } finally {
      if (aliveRef.current) setMeLoading(false);
    }
  }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadMe(month);
  }, [loadMe, month]);

  // Refresh todaySnap cleanly if viewing another month after punch
  const refreshTodayAndMe = useCallback(async () => {
    await loadMe(month);
    if (month !== currentYm()) {
      try {
        const cur = await api.get<AttMeResp>("/api/att/me");
        if (aliveRef.current) setTodaySnap(cur.today);
      } catch {
        /* ignore */
      }
    }
  }, [loadMe, month]);

  // Load Team sheet
  const loadSheet = useCallback(async () => {
    if (!canTeam) return;
    setSheetLoading(true);
    setSheetErr("");
    try {
      const qs = new URLSearchParams({
        month: teamMonth,
        scope,
        division,
      });
      const res = await api.get<AttSheetResp>(`/api/att/sheet?${qs.toString()}`);
      if (!aliveRef.current) return;
      setSheetData(res);
    } catch (e) {
      if (!aliveRef.current) return;
      setSheetErr((e as Error).message || "Could not load team attendance sheet.");
    } finally {
      if (aliveRef.current) setSheetLoading(false);
    }
  }, [canTeam, teamMonth, scope, division]);

  useEffect(() => {
    if (tab === "sheet" && canTeam) {
      void loadSheet();
    }
  }, [tab, canTeam, loadSheet]);

  // Load Corrections tab data
  const loadCorrectionsList = useCallback(async () => {
    if (!isEditor) return;
    setRecentLoading(true);
    setRecentErr("");
    try {
      const res = await api.get<{ items?: RecentCorrectionItem[] }>("/api/att/corrections?days=31");
      if (!aliveRef.current) return;
      setRecentCorrs(Array.isArray(res?.items) ? res.items : []);
    } catch (e) {
      if (!aliveRef.current) return;
      setRecentErr((e as Error).message || "Could not load recent corrections.");
    } finally {
      if (aliveRef.current) setRecentLoading(false);
    }
  }, [isEditor]);

  const loadEditors = useCallback(async () => {
    if (!isEditor) return;
    setEditorsLoading(true);
    setEditorsErr("");
    try {
      const res = await api.get<{ editors?: EditorUser[] }>("/api/att/editors");
      if (!aliveRef.current) return;
      const list = Array.isArray(res?.editors) ? res.editors : [];
      setEditors(list);
      setSavedEditorsKey(list.map(x => x.username).sort().join(","));
    } catch (e) {
      if (!aliveRef.current) return;
      setEditorsErr((e as Error).message || "Could not load attendance editors.");
    } finally {
      if (aliveRef.current) setEditorsLoading(false);
    }
  }, [isEditor]);

  useEffect(() => {
    if (tab === "corrections" && isEditor) {
      void loadCorrectionsList();
      void loadEditors();
    }
  }, [tab, isEditor, loadCorrectionsList, loadEditors]);

  const handlePunch = async () => {
    if (punchBusy) return;
    setPunchBusy(true);
    setPunchErr("");
    const activeToday = todaySnap || meData?.today;
    const kind = activeToday?.checked_in ? "out" : "in";
    try {
      await performPunch(kind);
      toast(kind === "in" ? "Checked in" : "Checked out");
      await refreshTodayAndMe();
    } catch (e) {
      const msg = (e as Error).message || "Could not record punch.";
      setPunchErr(msg);
      toast(msg);
    } finally {
      setPunchBusy(false);
    }
  };

  const handleDayChanged = () => {
    void refreshTodayAndMe();
    if (tab === "sheet" || sheetData) void loadSheet();
    if (tab === "corrections" || isEditor) void loadCorrectionsList();
  };

  // Me calendar map
  const meDayMap = useMemo(() => {
    const m = new Map<string, DayRecord>();
    for (const r of meData?.days || []) {
      m.set(r.date, r);
    }
    return m;
  }, [meData?.days]);

  const calGrid = useMemo(() => monthCalendarDays(meData?.month || month), [meData?.month, month]);
  const todayIso = localDateIso();

  // Filtered team people
  const filteredPeople = useMemo(() => {
    const list = sheetData?.people || [];
    const q = teamQ.trim().toLowerCase();
    if (!q) return list;
    return list.filter(p =>
      `${p.name} ${p.username} ${p.division || ""} ${p.title || ""}`.toLowerCase().includes(q),
    );
  }, [sheetData?.people, teamQ]);

  const teamTotals = useMemo(() => {
    let worked = 0;
    let late = 0;
    let absent = 0;
    let leave = 0;
    let hours = 0;
    for (const p of filteredPeople) {
      worked += p.summary?.worked || 0;
      late += p.summary?.late || 0;
      absent += p.summary?.absent || 0;
      leave += p.summary?.leave || 0;
      hours += p.summary?.hours || 0;
    }
    return {
      worked: Math.round(worked * 10) / 10,
      late,
      absent,
      leave,
      hours: Math.round(hours * 10) / 10,
    };
  }, [filteredPeople]);

  const sheetHolidaySet = useMemo(() => new Set(sheetData?.holidays || []), [sheetData?.holidays]);
  const sheetWorkdays = useMemo(
    () => new Set(sheetData?.workdays ?? [0, 1, 2, 3, 4, 5]),
    [sheetData?.workdays],
  );

  // Bulk correction validation & confirm
  const openBulkConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setCorrErr("");
    setCorrDoneMsg("");
    if (!corrUser.trim()) {
      setCorrErr("Please select a person.");
      return;
    }
    if (!corrFrom) {
      setCorrErr("Please choose a start date.");
      return;
    }
    const end = corrTo || corrFrom;
    if (end < corrFrom) {
      setCorrErr("End date cannot be before start date.");
      return;
    }
    const fi = corrIn ? corrIn.slice(0, 5) : "";
    const lo = corrOut ? corrOut.slice(0, 5) : "";
    if (fi && lo && lo <= fi) {
      setCorrErr("Last out must be after first in.");
      return;
    }
    if (corrReason.trim().length < 3) {
      setCorrErr("Please enter a reason (at least 3 characters).");
      return;
    }
    setBulkConfirmOpen(true);
  };

  const runBulkCorrection = async () => {
    const fi = corrIn ? corrIn.slice(0, 5) : "";
    const lo = corrOut ? corrOut.slice(0, 5) : "";
    const res = await api.put<{ ok: boolean; days: number }>("/api/att/corrections", {
      username: corrUser,
      date_from: corrFrom,
      date_to: corrTo || corrFrom,
      code: corrCode,
      first_in: fi,
      last_out: lo,
      workdays_only: corrWorkdays,
      reason: corrReason.trim(),
    });
    const count = res?.days ?? 0;
    const msg = `Corrected ${count} day${count === 1 ? "" : "s"}.`;
    setCorrDoneMsg(msg);
    toast(msg);
    setCorrReason("");
    void loadCorrectionsList();
    void refreshTodayAndMe();
    if (sheetData) void loadSheet();
  };

  const saveEditors = async () => {
    await api.put("/api/att/editors", {
      users: editors.map(e => e.username),
    });
    toast("Attendance editors updated");
    await loadEditors();
    await refreshTodayAndMe();
  };

  if (meLoading && !meData) {
    return (
      <div className="page att-page">
        <PageHeader title="Attendance" icon="clock" />
        <Skeleton cards={4} />
      </div>
    );
  }

  if (meErr && !meData) {
    return (
      <div className="page att-page">
        <PageHeader title="Attendance" icon="clock" />
        <div className="glass empty err">{meErr}</div>
      </div>
    );
  }

  const activeToday = todaySnap || meData?.today;
  const todayRec = activeToday?.record || null;
  const checkedIn = Boolean(activeToday?.checked_in);
  const sum = meData?.summary;
  const hrs = meData?.hours;
  const holidays = meData?.holidays || [];
  const effectiveScope =
    scope === "auto"
      ? isEditor || appMe.user.role === "viewer" || Boolean((appMe.user as { hr?: boolean }).hr)
        ? "all"
        : "reports"
      : scope;
  const editorsDirty = editors.map(e => e.username).sort().join(",") !== savedEditorsKey;

  return (
    <div className="page att-page">
      <PageHeader
        title="Attendance"
        sub="Daily check-ins, monthly records and team attendance."
        icon="clock"
        actions={
          <Link to="/requests?new=attendance_fix" className="btn sm">
            <Icon name="clipboard-check" size={14} />
            <span>Ask for a correction</span>
          </Link>
        }
      />

      {/* Tabs */}
      <div className="att-tabs" role="tablist" aria-label="Attendance views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "me"}
          className={`att-tab${tab === "me" ? " on" : ""}`}
          onClick={() => setTab("me")}
        >
          <Icon name="user" size={15} />
          <span>Me</span>
        </button>
        {canTeam && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sheet"}
            className={`att-tab${tab === "sheet" ? " on" : ""}`}
            onClick={() => setTab("sheet")}
          >
            <Icon name="clipboard-list" size={15} />
            <span>Team</span>
          </button>
        )}
        {isEditor && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "corrections"}
            className={`att-tab${tab === "corrections" ? " on" : ""}`}
            onClick={() => setTab("corrections")}
          >
            <Icon name="sliders" size={15} />
            <span>Corrections</span>
          </button>
        )}
      </div>

      {/* ============================================================ TAB: ME */}
      {tab === "me" && meData && (
        <>
          {/* Big Check in / Check out card */}
          <section className="att-punch-card">
            <div className="att-punch-info">
              <div className="att-punch-head">
                <h2>Today</h2>
                {todayRec ? (
                  <span className={`att-pill ${codeClass(todayRec.code)}`}>
                    {todayRec.status || CODE_LABEL[todayRec.code] || todayRec.code}
                  </span>
                ) : (
                  <span className="att-pill att-c-none">
                    {checkedIn ? "Checked in" : "Not checked in yet"}
                  </span>
                )}
              </div>
              <div className="att-punch-stats">
                <div className="att-punch-stat">
                  <small>First in</small>
                  <b>{todayRec?.first || (checkedIn ? fmtTimeIso(activeToday?.last_punch?.at) : "—")}</b>
                </div>
                <div className="att-punch-stat">
                  <small>Last out</small>
                  <b>{todayRec?.last || "—"}</b>
                </div>
                <div className="att-punch-stat">
                  <small>Hours</small>
                  <b>{todayRec?.hours ? `${todayRec.hours} h` : "—"}</b>
                </div>
              </div>
              {activeToday?.last_punch && (
                <small className="faint">
                  Last punch: {activeToday.last_punch.kind === "out" ? "Check out" : "Check in"} at{" "}
                  {fmtTimeIso(activeToday.last_punch.at)} ({fmtDateShort(activeToday.last_punch.at)})
                </small>
              )}
              {punchErr && <div className="att-err-box">{punchErr}</div>}
            </div>

            <div className="att-punch-act">
              <button
                type="button"
                className={`att-punch-btn ${checkedIn ? "out" : "in"}`}
                disabled={punchBusy}
                onClick={handlePunch}
              >
                <Icon name="clock" size={18} />
                <span>{punchBusy ? "Sending…" : checkedIn ? "Check out" : "Check in"}</span>
              </button>
              <Link to="/requests?new=attendance_fix" className="btn sm">
                <Icon name="clipboard-check" size={14} />
                <span>Ask for a correction</span>
              </Link>
            </div>
          </section>

          {/* Month picker & Summary chips */}
          <section className="panel glass">
            <div className="att-toolbar" style={{ marginBottom: 12 }}>
              <div className="att-month-pick">
                <button
                  type="button"
                  className="ib"
                  aria-label="Previous month"
                  title="Previous month"
                  onClick={() => setMonth(m => shiftMonth(m, -1))}
                >
                  <Icon name="chevron-left" size={16} />
                </button>
                <input
                  type="month"
                  value={month}
                  aria-label="Select month"
                  onChange={e => setMonth(e.target.value || currentYm())}
                />
                <button
                  type="button"
                  className="ib"
                  aria-label="Next month"
                  title="Next month"
                  onClick={() => setMonth(m => shiftMonth(m, 1))}
                >
                  <Icon name="chevron" size={16} />
                </button>
              </div>
              <small className="faint">
                {fmtMonthTitle(meData.month || month)}
                {meLoading ? " · Refreshing…" : ""}
              </small>
            </div>

            {sum && (
              <div className="att-chips" style={{ marginBottom: 14 }}>
                <span className="att-chip ok">
                  Rate <b>{sum.rate != null ? `${sum.rate}%` : "—"}</b>
                </span>
                <span className="att-chip">
                  Worked <b>{sum.worked}</b>
                </span>
                <span className="att-chip warn">
                  Late <b>{sum.late}</b>
                </span>
                <span className="att-chip crit">
                  Absent <b>{sum.absent}</b>
                </span>
                <span className="att-chip purple">
                  Leave <b>{sum.leave}</b>
                </span>
                <span className="att-chip">
                  Hours <b>{sum.hours} h</b>
                </span>
                {sum.corrected > 0 && (
                  <span className="att-chip blue">
                    Corrected <b>{sum.corrected}</b>
                  </span>
                )}
              </div>
            )}

            {/* Calendar grid (Mon-first) */}
            <div className="att-cal-dow" aria-hidden="true">
              {WEEKDAYS_MON.map(d => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="att-cal-grid">
              {Array.from({ length: calGrid.leading }, (_, i) => (
                <div key={`pad-${i}`} className="att-cal-pad" aria-hidden="true" />
              ))}
              {calGrid.days.map(d => {
                const rec = meDayMap.get(d.date);
                const c = rec?.code || "none";
                const isToday = d.date === todayIso;
                return (
                  <button
                    key={d.date}
                    type="button"
                    className={`att-cal-day ${codeClass(c)}${isToday ? " today" : ""}`}
                    onClick={() =>
                      setDaySheet({
                        user: appMe.user.username,
                        name: appMe.user.name,
                        date: d.date,
                        rec: rec || null,
                      })
                    }
                    title={`${fmtDateShort(d.date)} · ${rec?.status || CODE_LABEL[c] || "No record"}`}
                  >
                    {rec?.corrected && <span className="att-corr-dot" title="Corrected" />}
                    <span className="att-cal-num">{d.day}</span>
                    <span className="att-cal-code">{CODE_SHORT[c] || ""}</span>
                    {rec && rec.hours ? (
                      <span className="att-cal-hours">{rec.hours}h</span>
                    ) : (
                      <span className="att-cal-hours" aria-hidden="true">&nbsp;</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="att-legend">
              <span><i className="att-legend-sw att-c-present" /> Present</span>
              <span><i className="att-legend-sw att-c-late" /> Late</span>
              <span><i className="att-legend-sw att-c-remote" /> Remote / Trip</span>
              <span><i className="att-legend-sw att-c-half_day" /> Half day</span>
              <span><i className="att-legend-sw att-c-absent" /> Absent</span>
              <span><i className="att-legend-sw att-c-leave" /> Leave</span>
              <span><i className="att-legend-sw att-c-off" /> Off</span>
            </div>
          </section>

          {/* List view of days */}
          <section className="panel glass">
            <header>
              <div>
                <h2>Daily log</h2>
                <small>Tap any day for check-in locations, times and correction details</small>
              </div>
            </header>
            {meData.days.length === 0 ? (
              <div className="faint">No attendance days recorded for {fmtMonthTitle(meData.month || month)}.</div>
            ) : (
              <div className="att-list">
                {meData.days.map(r => (
                  <button
                    key={r.date}
                    type="button"
                    className="att-list-row"
                    onClick={() =>
                      setDaySheet({
                        user: r.username || appMe.user.username,
                        name: r.name || appMe.user.name,
                        date: r.date,
                        rec: r,
                      })
                    }
                  >
                    <span className="att-list-date">{fmtDateShort(r.date)}</span>
                    <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span className={`att-pill ${codeClass(r.code)}`}>
                        {r.status || CODE_LABEL[r.code] || r.code}
                      </span>
                      {r.corrected && (
                        <span className="att-pill att-c-remote" title="Corrected">
                          Corrected
                        </span>
                      )}
                    </span>
                    <span className="att-list-time">{r.first || "—"}</span>
                    <span className="att-list-time">{r.last || "—"}</span>
                    <span className="att-list-time">{r.hours ? `${r.hours} h` : "—"}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Working hours & upcoming holidays */}
          <div className="att-meta-grid">
            <div className="att-info-card">
              <h3>
                <Icon name="clock" size={15} />
                <span>Schedule</span>
              </h3>
              <div style={{ fontSize: 13.5 }}>
                Working hours {hrs?.start || "10:30"}–{hrs?.end || "19:30"}, grace{" "}
                {hrs?.grace_min ?? 10} min, {formatWorkdays(hrs?.workdays)}
              </div>
            </div>
            <div className="att-info-card">
              <h3>
                <Icon name="calendar" size={15} />
                <span>Upcoming holidays</span>
              </h3>
              {holidays.length === 0 ? (
                <div className="faint" style={{ fontSize: 13 }}>
                  No upcoming holidays listed.
                </div>
              ) : (
                <div className="att-hol-list">
                  {holidays.map(h => (
                    <span key={h} className="att-hol-chip">
                      {fmtDateShort(h)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ============================================================ TAB: TEAM */}
      {tab === "sheet" && canTeam && (
        <section className="panel glass">
          <header style={{ flexWrap: "wrap", gap: 10 }}>
            <div>
              <h2>Team attendance sheet</h2>
              <small>
                {fmtMonthTitle(sheetData?.month || teamMonth)} · {filteredPeople.length}{" "}
                {filteredPeople.length === 1 ? "person" : "people"}
              </small>
            </div>
            <a
              href={`/app/api/att/export.csv?month=${encodeURIComponent(teamMonth)}&scope=${encodeURIComponent(scope)}`}
              className="btn sm"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="download" size={14} />
              <span>Export CSV</span>
            </a>
          </header>

          <div className="att-sheet-controls" style={{ marginBottom: 12 }}>
            <div className="att-month-pick">
              <button
                type="button"
                className="ib"
                aria-label="Previous month"
                onClick={() => setTeamMonth(m => shiftMonth(m, -1))}
              >
                <Icon name="chevron-left" size={16} />
              </button>
              <input
                type="month"
                value={teamMonth}
                aria-label="Select team month"
                onChange={e => setTeamMonth(e.target.value || currentYm())}
              />
              <button
                type="button"
                className="ib"
                aria-label="Next month"
                onClick={() => setTeamMonth(m => shiftMonth(m, 1))}
              >
                <Icon name="chevron" size={16} />
              </button>
            </div>

            <div className="wf-chips" role="group" aria-label="Team scope">
              <button
                type="button"
                className={`wf-chip${effectiveScope === "reports" ? " on" : ""}`}
                onClick={() => setScope("reports")}
              >
                Direct reports
              </button>
              <button
                type="button"
                className={`wf-chip${effectiveScope === "all" ? " on" : ""}`}
                onClick={() => setScope("all")}
              >
                Everyone I can see
              </button>
            </div>

            <select
              className="input"
              style={{ width: "auto", minWidth: 150 }}
              aria-label="Division"
              value={division}
              onChange={e => setDivision(e.target.value)}
            >
              <option value="">All divisions</option>
              {(sheetData?.divisions || []).map(div => (
                <option key={div} value={div}>
                  {div}
                </option>
              ))}
            </select>

            <label className="wf-search" style={{ maxWidth: 260 }}>
              <Icon name="search" size={15} />
              <input
                value={teamQ}
                onChange={e => setTeamQ(e.target.value)}
                placeholder="Search person…"
                aria-label="Search team"
              />
              {teamQ && (
                <button type="button" className="ib sm" aria-label="Clear search" onClick={() => setTeamQ("")}>
                  <Icon name="x" size={13} />
                </button>
              )}
            </label>
          </div>

          {sheetErr && <div className="att-err-box" style={{ marginBottom: 12 }}>{sheetErr}</div>}

          {sheetLoading && !sheetData ? (
            <Skeleton rows={6} />
          ) : filteredPeople.length === 0 ? (
            <div className="faint">No attendance rows match your filters.</div>
          ) : (
            <div className="att-sheet-wrap">
              <table className="att-sheet">
                <thead>
                  <tr>
                    <th className="att-col-person">Person</th>
                    {(sheetData?.days || []).map(d => {
                      const isHol = sheetHolidaySet.has(d.date);
                      const isWknd = !sheetWorkdays.has(pyWeekdayOf(d.date));
                      return (
                        <th
                          key={d.date}
                          className={isHol ? "is-hol" : isWknd ? "is-wknd" : undefined}
                          title={d.date}
                        >
                          <div>{d.day}</div>
                          <div style={{ fontSize: 9.5, fontWeight: 500 }}>{d.dow.slice(0, 2)}</div>
                        </th>
                      );
                    })}
                    <th className="att-tot" title="Worked days">Work</th>
                    <th className="att-tot">Late</th>
                    <th className="att-tot">Abs</th>
                    <th className="att-tot">Lv</th>
                    <th className="att-tot">Hrs</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPeople.map(p => (
                    <tr key={p.username}>
                      <td className="att-col-person">
                        <div className="att-person-cell" title={`${p.name}${p.title ? ` · ${p.title}` : ""}`}>
                          <span className="att-person-name">{p.name}</span>
                          <span className="att-person-rate">
                            {p.summary?.rate != null ? `${p.summary.rate}%` : "—"}
                          </span>
                        </div>
                      </td>
                      {(sheetData?.days || []).map(d => {
                        const cell = p.cells?.[d.date];
                        const c = cell?.code || "none";
                        const isHol = sheetHolidaySet.has(d.date);
                        const isWknd = !sheetWorkdays.has(pyWeekdayOf(d.date));
                        return (
                          <td
                            key={d.date}
                            className={isHol ? "is-hol" : isWknd ? "is-wknd" : undefined}
                          >
                            <button
                              type="button"
                              className={`att-cell-btn ${codeClass(c)}`}
                              title={`${p.name} · ${d.date} · ${CODE_LABEL[c] || c}${cell?.first ? ` (${cell.first}–${cell.last || ""})` : ""}`}
                              onClick={() =>
                                setDaySheet({
                                  user: p.username,
                                  name: p.name,
                                  date: d.date,
                                })
                              }
                            >
                              {cell?.corrected && <span className="att-cell-dot" />}
                              {CODE_SHORT[c] || ""}
                            </button>
                          </td>
                        );
                      })}
                      <td className="att-tot">{p.summary?.worked ?? 0}</td>
                      <td className="att-tot">{p.summary?.late ?? 0}</td>
                      <td className="att-tot">{p.summary?.absent ?? 0}</td>
                      <td className="att-tot">{p.summary?.leave ?? 0}</td>
                      <td className="att-tot">{p.summary?.hours ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="att-col-person">Totals ({filteredPeople.length})</td>
                    {(sheetData?.days || []).map(d => (
                      <td key={d.date} />
                    ))}
                    <td className="att-tot">{teamTotals.worked}</td>
                    <td className="att-tot">{teamTotals.late}</td>
                    <td className="att-tot">{teamTotals.absent}</td>
                    <td className="att-tot">{teamTotals.leave}</td>
                    <td className="att-tot">{teamTotals.hours}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          <div className="att-legend">
            <span><b className="att-pill att-c-present">P</b> Present</span>
            <span><b className="att-pill att-c-late">L</b> Late</span>
            <span><b className="att-pill att-c-remote">R</b> Remote</span>
            <span><b className="att-pill att-c-trip">T</b> Trip</span>
            <span><b className="att-pill att-c-half_day">½</b> Half day</span>
            <span><b className="att-pill att-c-absent">A</b> Absent</span>
            <span><b className="att-pill att-c-leave">Lv</b> Leave</span>
            <span><b className="att-pill att-c-off">–</b> Off</span>
          </div>
        </section>
      )}

      {/* ============================================================ TAB: CORRECTIONS */}
      {tab === "corrections" && isEditor && (
        <>
          {/* Bulk correction form */}
          <section className="panel glass">
            <header>
              <div>
                <h2>Bulk attendance correction</h2>
                <small>Apply a correction to one day or a date range (up to 3 months)</small>
              </div>
            </header>

            <form onSubmit={openBulkConfirm} style={{ display: "grid", gap: 12 }}>
              <div className="att-form-grid">
                <div className="wf-field">
                  <span className="wf-field-lbl">
                    Person <span className="wf-req">*</span>
                  </span>
                  <WfPersonPicker
                    value={corrUser}
                    onChange={(u, n) => {
                      setCorrUser(u);
                      setCorrUserName(n || u);
                    }}
                  />
                </div>
                <label className="wf-field">
                  <span className="wf-field-lbl">
                    From date <span className="wf-req">*</span>
                  </span>
                  <input
                    type="date"
                    className="input"
                    required
                    value={corrFrom}
                    onChange={e => setCorrFrom(e.target.value)}
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">To date</span>
                  <input
                    type="date"
                    className="input"
                    value={corrTo}
                    onChange={e => setCorrTo(e.target.value)}
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">Status</span>
                  <select className="input" value={corrCode} onChange={e => setCorrCode(e.target.value)}>
                    {CORR_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">First in</span>
                  <input
                    type="time"
                    className="input"
                    value={corrIn}
                    onChange={e => setCorrIn(e.target.value)}
                  />
                </label>
                <label className="wf-field">
                  <span className="wf-field-lbl">Last out</span>
                  <input
                    type="time"
                    className="input"
                    value={corrOut}
                    onChange={e => setCorrOut(e.target.value)}
                  />
                </label>
              </div>

              <label className="wf-check">
                <input
                  type="checkbox"
                  checked={corrWorkdays}
                  onChange={e => setCorrWorkdays(e.target.checked)}
                />
                <span>Working days only (skip weekly days off and holidays)</span>
              </label>

              <label className="wf-field">
                <span className="wf-field-lbl">
                  Reason <span className="wf-req">*</span>
                </span>
                <textarea
                  className="input"
                  required
                  minLength={3}
                  placeholder="Reason for this correction…"
                  value={corrReason}
                  onChange={e => setCorrReason(e.target.value)}
                />
              </label>

              {corrErr && <div className="att-err-box">{corrErr}</div>}
              {corrDoneMsg && <div className="att-ok-box">{corrDoneMsg}</div>}

              <div>
                <button type="submit" className="btn primary">
                  <Icon name="check" size={15} />
                  <span>Apply correction</span>
                </button>
              </div>
            </form>
          </section>

          {/* Recent corrections */}
          <section className="panel glass">
            <header>
              <div>
                <h2>Recent corrections (last 31 days)</h2>
                <small>{recentCorrs.length} item{recentCorrs.length === 1 ? "" : "s"}</small>
              </div>
              <button type="button" className="btn sm" onClick={() => void loadCorrectionsList()}>
                <Icon name="refresh" size={14} />
                <span>Refresh</span>
              </button>
            </header>

            {recentErr && <div className="att-err-box">{recentErr}</div>}
            {recentLoading && recentCorrs.length === 0 ? (
              <Skeleton rows={4} />
            ) : recentCorrs.length === 0 ? (
              <div className="faint">No corrections recorded in the last 31 days.</div>
            ) : (
              <div className="wf-table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Date</th>
                      <th>New status</th>
                      <th>Was</th>
                      <th>By</th>
                      <th>Reason</th>
                      <th>Ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentCorrs.map((c, idx) => (
                      <tr
                        key={`${c.username}-${c.date}-${idx}`}
                        className="att-clickable"
                        onClick={() =>
                          setDaySheet({
                            user: c.username,
                            name: c.name,
                            date: c.date,
                          })
                        }
                      >
                        <td>
                          <b>{c.name || c.username}</b>
                          <div className="faint" style={{ fontSize: 11.5 }}>{c.username}</div>
                        </td>
                        <td className="mono">{c.date}</td>
                        <td>
                          <span className={`att-pill ${codeClass(c.code)}`}>
                            {c.label || CODE_LABEL[c.code] || c.code}
                          </span>
                          {(c.first_in || c.last_out) && (
                            <div className="faint mono" style={{ fontSize: 11.5, marginTop: 2 }}>
                              {c.first_in || "—"} – {c.last_out || "—"}
                            </div>
                          )}
                        </td>
                        <td>{c.was || "—"}</td>
                        <td>{c.by}</td>
                        <td style={{ maxWidth: 260 }}>{c.reason}</td>
                        <td className="mono">{c.ref || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Attendance editors */}
          <section className="panel glass">
            <header>
              <div>
                <h2>Attendance editors</h2>
                <small>Only these people can change or remove attendance records</small>
              </div>
            </header>

            {editorsErr && <div className="att-err-box" style={{ marginBottom: 10 }}>{editorsErr}</div>}

            {editorsLoading && editors.length === 0 ? (
              <Skeleton rows={2} />
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                <div className="att-ed-chips">
                  {editors.map(ed => (
                    <span key={ed.username} className="att-ed-chip">
                      <span>{ed.name || ed.username}</span>
                      <small>({ed.username})</small>
                      <button
                        type="button"
                        className="ib sm"
                        aria-label={`Remove ${ed.name || ed.username}`}
                        title={editors.length <= 1 ? "Keep at least one editor" : "Remove editor"}
                        disabled={editors.length <= 1}
                        onClick={() =>
                          setEditors(prev => prev.filter(x => x.username !== ed.username))
                        }
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </span>
                  ))}
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                  <div style={{ flex: "1 1 260px", maxWidth: 340 }}>
                    <WfPersonPicker
                      value={editorAddPick}
                      placeholder="Add an attendance editor…"
                      onChange={(u, n) => {
                        setEditorAddPick("");
                        const key = u.trim().toLowerCase();
                        if (!key) return;
                        setEditors(prev =>
                          prev.some(x => x.username.toLowerCase() === key)
                            ? prev
                            : [...prev, { username: key, name: n || key }],
                        );
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!editorsDirty || editors.length === 0}
                    onClick={() => setEditorsConfirmOpen(true)}
                  >
                    <Icon name="check" size={14} />
                    <span>Save editors</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {/* Day bottom sheet */}
      {daySheet && (
        <DayBottomSheet
          user={daySheet.user}
          personName={daySheet.name}
          date={daySheet.date}
          initialRecord={daySheet.rec}
          isEditor={isEditor}
          onClose={() => setDaySheet(null)}
          onChanged={handleDayChanged}
        />
      )}

      {/* Bulk correction confirm dialog */}
      {bulkConfirmOpen && (
        <Confirm
          title="Save attendance correction"
          text={
            <div style={{ display: "grid", gap: 6 }}>
              <div>
                Apply <b>{CODE_LABEL[corrCode] || corrCode}</b> for{" "}
                <b>{corrUserName ? `${corrUserName} (${corrUser})` : corrUser}</b>?
              </div>
              <div>
                Range:{" "}
                <b>
                  {corrFrom}
                  {corrTo && corrTo !== corrFrom ? ` to ${corrTo}` : ""}
                </b>
                {corrWorkdays ? " (working days only)" : " (all days)"}
              </div>
              {(corrIn || corrOut) && (
                <div>
                  Times: <b>{corrIn || "—"} – {corrOut || "—"}</b>
                </div>
              )}
            </div>
          }
          onYes={runBulkCorrection}
          onClose={() => setBulkConfirmOpen(false)}
        />
      )}

      {/* Save editors confirm dialog */}
      {editorsConfirmOpen && (
        <Confirm
          title="Update attendance editors"
          text={
            <div style={{ display: "grid", gap: 6 }}>
              <div>Set the attendance editors to:</div>
              <div>
                <b>{editors.map(e => `${e.name || e.username} (${e.username})`).join(", ")}</b>
              </div>
            </div>
          }
          onYes={saveEditors}
          onClose={() => setEditorsConfirmOpen(false)}
        />
      )}
    </div>
  );
}
