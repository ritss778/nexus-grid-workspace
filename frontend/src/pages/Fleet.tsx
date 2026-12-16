import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";
import { fmt, Icon } from "../components/bits";
import { Drawer, Modal, PageHeader, Skeleton } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import "../next/fleet.css";
import { Card } from "./HomeStudio";
import { useApp, usePoll } from "../store";

type CheckVal = "ok" | "fail" | "na";

interface Vehicle {
  id: number;
  plate: string;
  name: string;
  kind: string;
  seats: number;
  site: string;
  division: string;
  status: string;
  odometer?: number;
  fuel?: string;
  insurance_until?: string | null;
  registration_until?: string | null;
  permit_until?: string | null;
  service_every_km?: number;
  last_service_km?: number;
  last_service_on?: string | null;
  service_due_km?: number | null;
  service_overdue?: boolean;
  default_driver?: string;
  traccar_id?: string;
  notes?: string;
}

interface Driver {
  username: string;
  name: string;
  phone?: string;
  licence_no?: string;
  licence_class?: string;
  licence_until?: string | null;
  site: string;
  active: boolean;
  notes?: string;
}

interface Trip {
  id: number;
  request_id: number | null;
  vehicle_id: number | null;
  vehicle: string;
  driver: string;
  purpose: string;
  origin: string;
  destination: string;
  passengers: string[];
  pax: number;
  requested_by: string;
  start_at: string | null;
  end_at: string | null;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  odo_start: number | null;
  odo_end: number | null;
  km: number | null;
  recurring: string;
  notes: string;
}

interface FuelLog {
  id: number;
  vehicle_id: number;
  vehicle: string;
  at: string | null;
  by: string;
  litres: number;
  cost: number;
  currency: string;
  odometer: number | null;
  station: string;
  full_tank: boolean;
  request_id: number | null;
}

interface VehicleCheck {
  id: number;
  vehicle: string;
  vehicle_id: number;
  at: string | null;
  by: string;
  ok: boolean;
  items: Record<string, string>;
  odometer: number | null;
  notes: string;
}

interface Defect {
  id: number;
  vehicle_id: number;
  vehicle: string;
  at: string | null;
  by: string;
  title: string;
  detail: string;
  severity: string;
  status: string;
  cost: number | null;
  fixed_at: string | null;
  request_id: number | null;
}

interface ExpiringItem {
  what: string;
  until: string | null;
  days: number | null;
  km_left?: number;
  vehicle_id?: number;
  driver?: string;
}

interface FuelMonthRow {
  vehicle: string;
  litres: number;
  cost: number;
  km: number;
  km_per_litre: number | null;
}

interface FleetOverview {
  admin: boolean;
  is_driver: boolean;
  my_trips?: Trip[];
  vehicles?: number;
  by_status?: Record<string, number>;
  drivers?: number;
  trips_today?: Trip[];
  unassigned?: number;
  open_defects?: number;
  expiring?: ExpiringItem[];
  fuel_month?: FuelMonthRow[];
}

type DeskTab = "today" | "trips" | "vehicles" | "drivers" | "fuel" | "defects" | "driver";

const CURRENCIES = ["AED", "USD", "EUR", "GNF", "XOF", "INR"];
const VEHICLE_KINDS = ["car", "bus", "van", "truck", "pickup", "motorbike", "other"];
const VEHICLE_STATUSES = ["available", "on_trip", "off_road", "retired"];
const FUEL_TYPES = ["diesel", "petrol", "hybrid", "electric", "other"];

const STATUS_LABEL: Record<string, string> = {
  available: "Available",
  on_trip: "On trip",
  off_road: "Off road",
  retired: "Retired",
  scheduled: "Scheduled",
  started: "In progress",
  done: "Done",
  cancelled: "Cancelled",
  open: "Open",
  in_repair: "In repair",
  fixed: "Fixed",
  minor: "Minor",
  major: "Major",
  critical: "Critical",
};

function fmtDt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function fmtDateOnly(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function fmtElapsed(startedAt: string | null | undefined, nowMs: number): string {
  if (!startedAt) return "";
  const ms = Date.parse(startedAt);
  if (!Number.isFinite(ms)) return "";
  const mins = Math.max(0, Math.floor((nowMs - ms) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const target = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function expiryTone(days: number | null): "" | "warn" | "crit" {
  if (days === null) return "";
  if (days <= 7) return "crit";
  if (days <= 30) return "warn";
  return "";
}

function defaultChecks(items: string[]): Record<string, CheckVal> {
  const out: Record<string, CheckVal> = {};
  for (const it of items) out[it] = "ok";
  return out;
}

// ------------------------------------------------------------------ Home card
export function MyTripsHomeCard() {
  const { data } = usePoll<FleetOverview>("/api/fleet/overview", 120000);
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
            <span className="fl-trip-time">{fmtDt(nextTrip.start_at)}</span>
            <span className={`fl-pill ${nextTrip.status}`}>{STATUS_LABEL[nextTrip.status] || nextTrip.status}</span>
          </div>
          <b style={{ fontSize: 14.5 }}>{route}</b>
          <div className="faint" style={{ fontSize: 12.5 }}>
            {nextTrip.vehicle || "Vehicle to be assigned"}
            {nextTrip.pax > 0 ? ` · ${nextTrip.pax} pax` : ""}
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
  const urgentTone = urgent ? (urgent.days !== null ? expiryTone(urgent.days) : "warn") : "";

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
            {urgent.days !== null
              ? urgent.days < 0
                ? `${Math.abs(urgent.days)}d overdue`
                : urgent.days === 0
                  ? "Today"
                  : `${urgent.days}d left`
              : `${urgent.km_left ?? 0} km`}
          </span>
        </Link>
      ) : (
        <div className="faint" style={{ fontSize: 12.5, marginTop: 8 }}>No documents expiring in the next 30 days.</div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Checklist component
function ChecklistRows({
  items,
  values,
  onChange,
}: {
  items: string[];
  values: Record<string, CheckVal>;
  onChange: (item: string, val: CheckVal) => void;
}) {
  return (
    <div className="fl-check-list">
      {items.map(item => {
        const cur = values[item] || "ok";
        return (
          <div key={item} className={`fl-check-row${cur === "fail" ? " fail" : ""}`}>
            <span className="fl-check-lbl">{item}</span>
            <div className="fl-check-btns" role="group" aria-label={item}>
              <button
                type="button"
                className={`fl-chk-btn${cur === "ok" ? " on-ok" : ""}`}
                aria-pressed={cur === "ok"}
                onClick={() => onChange(item, "ok")}
              >
                OK
              </button>
              <button
                type="button"
                className={`fl-chk-btn${cur === "fail" ? " on-fail" : ""}`}
                aria-pressed={cur === "fail"}
                onClick={() => onChange(item, "fail")}
              >
                Problem
              </button>
              <button
                type="button"
                className={`fl-chk-btn${cur === "na" ? " on-na" : ""}`}
                aria-pressed={cur === "na"}
                onClick={() => onChange(item, "na")}
              >
                N/A
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ Driver tools section (for drivers & admins)
function DriverView({
  vehicles,
  checklist,
  myTrips,
  tripsLoading,
  onRefresh,
  onStartTrip,
  onEndTrip,
}: {
  vehicles: Vehicle[];
  checklist: string[];
  myTrips: Trip[];
  tripsLoading: boolean;
  onRefresh: () => void;
  onStartTrip: (t: Trip) => void;
  onEndTrip: (t: Trip) => void;
}) {
  const { toast } = useApp();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const usableVehicles = useMemo(() => vehicles.filter(v => v.status !== "retired"), [vehicles]);

  // Log fuel form
  const [fuelVeh, setFuelVeh] = useState("");
  const [fuelLitres, setFuelLitres] = useState("");
  const [fuelCost, setFuelCost] = useState("");
  const [fuelCur, setFuelCur] = useState("AED");
  const [fuelOdo, setFuelOdo] = useState("");
  const [fuelStation, setFuelStation] = useState("");
  const [fuelFull, setFuelFull] = useState(true);
  const [fuelErr, setFuelErr] = useState("");
  const [fuelBusy, setFuelBusy] = useState(false);

  const submitFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fuelBusy) return;
    const vid = Number(fuelVeh);
    const litres = Number(fuelLitres);
    if (!vid) { setFuelErr("Choose a vehicle."); return; }
    if (!Number.isFinite(litres) || litres <= 0) { setFuelErr("Enter litres greater than 0."); return; }
    const cost = fuelCost.trim() === "" ? 0 : Number(fuelCost);
    if (!Number.isFinite(cost) || cost < 0) { setFuelErr("Enter a valid cost."); return; }
    const odo = fuelOdo.trim() === "" ? null : Number(fuelOdo);
    if (odo !== null && (!Number.isFinite(odo) || odo < 0)) { setFuelErr("Enter a valid odometer reading."); return; }

    setFuelBusy(true);
    setFuelErr("");
    try {
      await api.post("/api/fleet/fuel", {
        vehicle_id: vid,
        litres,
        cost,
        currency: fuelCur,
        odometer: odo !== null ? Math.round(odo) : null,
        station: fuelStation.trim(),
        full_tank: fuelFull,
      });
      toast("Fuel logged");
      setFuelLitres("");
      setFuelCost("");
      setFuelOdo("");
      setFuelStation("");
      setFuelFull(true);
      onRefresh();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not log fuel.";
      setFuelErr(msg);
      toast(msg);
    } finally {
      setFuelBusy(false);
    }
  };

  // Report a defect form
  const [defVeh, setDefVeh] = useState("");
  const [defTitle, setDefTitle] = useState("");
  const [defSev, setDefSev] = useState<"minor" | "major" | "critical">("minor");
  const [defDetail, setDefDetail] = useState("");
  const [defErr, setDefErr] = useState("");
  const [defBusy, setDefBusy] = useState(false);

  const submitDefect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (defBusy) return;
    const vid = Number(defVeh);
    if (!vid) { setDefErr("Choose a vehicle."); return; }
    if (defTitle.trim().length < 2) { setDefErr("Enter a short defect title."); return; }

    setDefBusy(true);
    setDefErr("");
    try {
      await api.post("/api/fleet/defects", {
        vehicle_id: vid,
        title: defTitle.trim(),
        severity: defSev,
        detail: defDetail.trim(),
      });
      toast(defSev === "critical" ? "Defect reported — vehicle marked off road" : "Defect reported");
      setDefTitle("");
      setDefDetail("");
      setDefSev("minor");
      onRefresh();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not report defect.";
      setDefErr(msg);
      toast(msg);
    } finally {
      setDefBusy(false);
    }
  };

  // Daily vehicle check form
  const [chkVeh, setChkVeh] = useState("");
  const [chkOdo, setChkOdo] = useState("");
  const [chkNotes, setChkNotes] = useState("");
  const [chkItems, setChkItems] = useState<Record<string, CheckVal>>(() => defaultChecks(checklist));
  const [chkErr, setChkErr] = useState("");
  const [chkMsg, setChkMsg] = useState("");
  const [chkBusy, setChkBusy] = useState(false);

  useEffect(() => {
    setChkItems(prev => {
      const next: Record<string, CheckVal> = {};
      for (const it of checklist) next[it] = prev[it] || "ok";
      return next;
    });
  }, [checklist]);

  const submitDailyCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chkBusy) return;
    const vid = Number(chkVeh);
    if (!vid) { setChkErr("Choose a vehicle."); return; }
    const odo = chkOdo.trim() === "" ? null : Number(chkOdo);
    if (odo !== null && (!Number.isFinite(odo) || odo < 0)) { setChkErr("Enter a valid odometer reading."); return; }

    setChkBusy(true);
    setChkErr("");
    setChkMsg("");
    try {
      const res = await api.post<{ ok: boolean; failed?: string[]; off_road?: boolean }>("/api/fleet/checks", {
        vehicle_id: vid,
        items: chkItems,
        odometer: odo !== null ? Math.round(odo) : null,
        notes: chkNotes.trim(),
      });
      const failed = Array.isArray(res?.failed) ? res.failed : [];
      if (res?.off_road) {
        setChkMsg(`Saved. Safety problem (${failed.join(", ")}) — vehicle is now off road and the desk was notified.`);
      } else if (failed.length > 0) {
        setChkMsg(`Saved with ${failed.length} issue(s): ${failed.join(", ")}.`);
      } else {
        toast("Daily check saved — all OK");
      }
      setChkOdo("");
      setChkNotes("");
      setChkItems(defaultChecks(checklist));
      onRefresh();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not save check.";
      setChkErr(msg);
      toast(msg);
    } finally {
      setChkBusy(false);
    }
  };

  return (
    <div className="fl-page">
      {/* My trips */}
      <section className="panel glass">
        <header style={{ flexWrap: "wrap", gap: 10 }}>
          <h2>My trips</h2>
          <small>{myTrips.length} {myTrips.length === 1 ? "trip" : "trips"}</small>
          <span style={{ flex: 1 }} />
          <Link to="/requests?new=vehicle_trip" className="btn fl-btn-md primary">
            <Icon name="plus" size={16} />
            <span>Request a vehicle</span>
          </Link>
        </header>

        {tripsLoading && myTrips.length === 0 ? (
          <Skeleton rows={3} />
        ) : myTrips.length === 0 ? (
          <div className="glass empty">
            <div>No active or recent trips assigned to you.</div>
            <Link to="/requests?new=vehicle_trip" className="btn fl-btn-md">
              <Icon name="car" size={16} />
              <span>Request a vehicle</span>
            </Link>
          </div>
        ) : (
          <div className="fl-trips">
            {myTrips.map(t => {
              const route = [t.origin, t.destination].filter(Boolean).join(" → ") || t.purpose || `Trip #${t.id}`;
              const paxNames = Array.isArray(t.passengers) ? t.passengers.filter(Boolean) : [];
              return (
                <article key={t.id} className={`fl-trip-card ${t.status}`}>
                  <div className="fl-trip-top">
                    <span className="fl-trip-time">
                      {fmtDt(t.start_at)}
                      {t.end_at ? ` – ${new Date(t.end_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </span>
                    <div className="row-flex" style={{ gap: 6 }}>
                      {t.status === "started" && t.started_at && (
                        <span className="fl-elapsed">
                          <Icon name="clock" size={14} />
                          <span>{fmtElapsed(t.started_at, nowMs)}</span>
                        </span>
                      )}
                      <span className={`fl-pill ${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                    </div>
                  </div>

                  <div className="fl-trip-route">{route}</div>
                  {t.purpose && (t.origin || t.destination) && (
                    <div style={{ fontSize: 13.5, color: "var(--st-text-2)" }}>{t.purpose}</div>
                  )}

                  <div className="fl-trip-meta">
                    <span>
                      <Icon name="car" size={15} />
                      <b>{t.vehicle || "Vehicle pending"}</b>
                    </span>
                    <span>
                      <Icon name="users" size={15} />
                      <span>
                        {t.pax} pax{paxNames.length > 0 ? `: ${paxNames.join(", ")}` : ""}
                      </span>
                    </span>
                    {t.odo_start != null && (
                      <span>
                        <Icon name="gauge" size={15} />
                        <span>
                          {fmt(t.odo_start)} km
                          {t.odo_end != null ? ` → ${fmt(t.odo_end)} km (${fmt(t.km)} km)` : ""}
                        </span>
                      </span>
                    )}
                  </div>

                  {t.notes && (
                    <div className="faint" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{t.notes}</div>
                  )}

                  {(t.status === "scheduled" || t.status === "started") && (
                    <div className="fl-trip-acts">
                      {t.status === "scheduled" && (
                        <button
                          type="button"
                          className="btn primary fl-btn-lg"
                          style={{ flex: "1 1 180px" }}
                          onClick={() => onStartTrip(t)}
                        >
                          <Icon name="play" size={17} />
                          <span>Start trip</span>
                        </button>
                      )}
                      {t.status === "started" && (
                        <button
                          type="button"
                          className="btn danger fl-btn-lg"
                          style={{ flex: "1 1 180px" }}
                          onClick={() => onEndTrip(t)}
                        >
                          <Icon name="square" size={17} />
                          <span>End trip</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Fuel & Defect forms side by side */}
      <div className="fl-driver-grid">
        {/* Log fuel */}
        <section className="panel glass">
          <header>
            <h2>Log fuel</h2>
            <small>Refill &amp; odometer</small>
          </header>
          <form onSubmit={submitFuel} className="fl-form">
            {fuelErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{fuelErr}</span>
              </div>
            )}
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-fuel-veh">Vehicle</label>
              <select id="fl-fuel-veh" className="input" value={fuelVeh} onChange={e => setFuelVeh(e.target.value)}>
                <option value="">— Choose vehicle —</option>
                {usableVehicles.map(v => (
                  <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}</option>
                ))}
              </select>
            </div>
            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-fuel-l">Litres</label>
                <input
                  id="fl-fuel-l"
                  className="input"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.1"
                  placeholder="e.g. 45.5"
                  value={fuelLitres}
                  onChange={e => setFuelLitres(e.target.value)}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-fuel-cost">Cost &amp; currency</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id="fl-fuel-cost"
                    className="input"
                    style={{ flex: 1, minWidth: 0 }}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={fuelCost}
                    onChange={e => setFuelCost(e.target.value)}
                  />
                  <select
                    aria-label="Currency"
                    className="input"
                    style={{ width: 96, flex: "none" }}
                    value={fuelCur}
                    onChange={e => setFuelCur(e.target.value)}
                  >
                    {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-fuel-odo">Odometer (km)</label>
                <input
                  id="fl-fuel-odo"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  placeholder="Optional"
                  value={fuelOdo}
                  onChange={e => setFuelOdo(e.target.value)}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-fuel-st">Station</label>
                <input
                  id="fl-fuel-st"
                  className="input"
                  placeholder="e.g. ADNOC / Total"
                  value={fuelStation}
                  onChange={e => setFuelStation(e.target.value)}
                />
              </div>
            </div>
            <label className="wf-check" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={fuelFull} onChange={e => setFuelFull(e.target.checked)} />
              <span>Full tank</span>
            </label>
            <button type="submit" className="btn primary fl-btn-lg" disabled={fuelBusy}>
              <Icon name="fuel" size={17} />
              <span>{fuelBusy ? "Saving…" : "Save fuel"}</span>
            </button>
          </form>
        </section>

        {/* Report a defect */}
        <section className="panel glass">
          <header>
            <h2>Report a defect</h2>
            <small>Critical defects take the vehicle off road</small>
          </header>
          <form onSubmit={submitDefect} className="fl-form">
            {defErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{defErr}</span>
              </div>
            )}
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-def-veh">Vehicle</label>
              <select id="fl-def-veh" className="input" value={defVeh} onChange={e => setDefVeh(e.target.value)}>
                <option value="">— Choose vehicle —</option>
                {usableVehicles.map(v => (
                  <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}</option>
                ))}
              </select>
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-def-title">What is wrong?</label>
              <input
                id="fl-def-title"
                className="input"
                placeholder="e.g. Left brake squealing"
                value={defTitle}
                onChange={e => setDefTitle(e.target.value)}
              />
            </div>
            <div className="fl-field">
              <span className="fl-field-lbl">Severity</span>
              <div className="fl-seg" role="group" aria-label="Defect severity">
                <button
                  type="button"
                  className={`fl-seg-btn${defSev === "minor" ? " on ok" : ""}`}
                  aria-pressed={defSev === "minor"}
                  onClick={() => setDefSev("minor")}
                >
                  Minor
                </button>
                <button
                  type="button"
                  className={`fl-seg-btn${defSev === "major" ? " on warn" : ""}`}
                  aria-pressed={defSev === "major"}
                  onClick={() => setDefSev("major")}
                >
                  Major
                </button>
                <button
                  type="button"
                  className={`fl-seg-btn${defSev === "critical" ? " on crit" : ""}`}
                  aria-pressed={defSev === "critical"}
                  onClick={() => setDefSev("critical")}
                >
                  Critical
                </button>
              </div>
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-def-det">Details</label>
              <textarea
                id="fl-def-det"
                className="input"
                rows={3}
                placeholder="Describe what happened or where the damage is…"
                value={defDetail}
                onChange={e => setDefDetail(e.target.value)}
              />
            </div>
            <button type="submit" className="btn primary fl-btn-lg" disabled={defBusy}>
              <Icon name="danger" size={17} />
              <span>{defBusy ? "Sending…" : "Submit defect"}</span>
            </button>
          </form>
        </section>
      </div>

      {/* Daily vehicle check */}
      <section className="panel glass">
        <header>
          <h2>Daily vehicle check</h2>
          <small>All items default to OK — tap Problem if something is wrong</small>
        </header>
        <form onSubmit={submitDailyCheck} className="fl-form">
          {chkErr && (
            <div className="fl-alert" role="alert">
              <Icon name="danger" size={18} />
              <span>{chkErr}</span>
            </div>
          )}
          {chkMsg && (
            <div className="fl-alert warn" role="status">
              <Icon name="info" size={18} />
              <span>{chkMsg}</span>
            </div>
          )}
          <div className="fl-form-2">
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-chk-veh">Vehicle</label>
              <select id="fl-chk-veh" className="input" value={chkVeh} onChange={e => setChkVeh(e.target.value)}>
                <option value="">— Choose vehicle —</option>
                {usableVehicles.map(v => (
                  <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}</option>
                ))}
              </select>
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-chk-odo">Odometer (km)</label>
              <input
                id="fl-chk-odo"
                className="input"
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                placeholder="Optional"
                value={chkOdo}
                onChange={e => setChkOdo(e.target.value)}
              />
            </div>
          </div>

          <ChecklistRows
            items={checklist}
            values={chkItems}
            onChange={(item, val) => setChkItems(prev => ({ ...prev, [item]: val }))}
          />

          <div className="fl-field">
            <label className="fl-field-lbl" htmlFor="fl-chk-notes">Notes</label>
            <textarea
              id="fl-chk-notes"
              className="input"
              rows={2}
              placeholder="Any observations…"
              value={chkNotes}
              onChange={e => setChkNotes(e.target.value)}
            />
          </div>
          <div>
            <button type="submit" className="btn primary fl-btn-lg" disabled={chkBusy}>
              <Icon name="check" size={17} />
              <span>{chkBusy ? "Saving…" : "Save daily check"}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Main Fleet page
export default function Fleet() {
  const { toast } = useApp();

  const [overview, setOverview] = useState<FleetOverview | null>(null);
  const [ovLoading, setOvLoading] = useState(true);
  const [ovErr, setOvErr] = useState("");

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [myTrips, setMyTrips] = useState<Trip[]>([]);
  const [myTripsLoading, setMyTripsLoading] = useState(false);

  const [deskTab, setDeskTab] = useState<DeskTab>("today");

  // Desk lists
  const [tripScope, setTripScope] = useState<"upcoming" | "all">("upcoming");
  const [deskTrips, setDeskTrips] = useState<Trip[]>([]);
  const [deskTripsLoading, setDeskTripsLoading] = useState(false);

  const [vehFilter, setVehFilter] = useState<string>("all");
  const [selectedVeh, setSelectedVeh] = useState<Vehicle | null>(null);
  const [vehSubTab, setVehSubTab] = useState<"trips" | "fuel" | "checks">("trips");
  const [vehTrips, setVehTrips] = useState<Trip[]>([]);
  const [vehFuel, setVehFuel] = useState<FuelLog[]>([]);
  const [vehChecks, setVehChecks] = useState<VehicleCheck[]>([]);
  const [vehDetailLoading, setVehDetailLoading] = useState(false);

  const [fuelList, setFuelList] = useState<FuelLog[]>([]);
  const [fuelFilterVeh, setFuelFilterVeh] = useState("");
  const [fuelDays, setFuelDays] = useState(90);
  const [fuelLoading, setFuelLoading] = useState(false);

  const [defectStatus, setDefectStatus] = useState<"open,in_repair" | "fixed">("open,in_repair");
  const [defectList, setDefectList] = useState<Defect[]>([]);
  const [defectsLoading, setDefectsLoading] = useState(false);

  // Driver start / end trip modals
  const [startTrip, setStartTrip] = useState<Trip | null>(null);
  const [startOdo, setStartOdo] = useState("");
  const [startChecks, setStartChecks] = useState<Record<string, CheckVal>>({});
  const [startNotes, setStartNotes] = useState("");
  const [startErr, setStartErr] = useState("");
  const [startBusy, setStartBusy] = useState(false);

  const [endTrip, setEndTrip] = useState<Trip | null>(null);
  const [endOdo, setEndOdo] = useState("");
  const [endNotes, setEndNotes] = useState("");
  const [endErr, setEndErr] = useState("");
  const [endBusy, setEndBusy] = useState(false);

  // Desk modals: Trip create/edit + Cancel
  const [tripModal, setTripModal] = useState<{
    open: boolean;
    id: number | null;
    vehicle_id: string;
    driver: string;
    purpose: string;
    origin: string;
    destination: string;
    pax: string;
    passengers: string;
    start_at: string;
    end_at: string;
    recurring: string;
    notes: string;
  } | null>(null);
  const [tripClashErr, setTripClashErr] = useState("");
  const [tripFormErr, setTripFormErr] = useState("");
  const [tripBusy, setTripBusy] = useState(false);

  const [cancelTrip, setCancelTrip] = useState<Trip | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);

  // Desk modal: Vehicle create/edit
  const [vehModal, setVehModal] = useState<{
    id: number | null;
    plate: string;
    name: string;
    kind: string;
    seats: string;
    site: string;
    division: string;
    status: string;
    odometer: string;
    fuel: string;
    insurance_until: string;
    registration_until: string;
    permit_until: string;
    service_every_km: string;
    last_service_km: string;
    last_service_on: string;
    default_driver: string;
    traccar_id: string;
    notes: string;
  } | null>(null);
  const [vehFormErr, setVehFormErr] = useState("");
  const [vehBusy, setVehBusy] = useState(false);

  // Desk modal: Driver create/edit
  const [drvModal, setDrvModal] = useState<{
    isNew: boolean;
    username: string;
    name: string;
    phone: string;
    licence_no: string;
    licence_class: string;
    licence_until: string;
    site: string;
    active: boolean;
    notes: string;
  } | null>(null);
  const [drvFormErr, setDrvFormErr] = useState("");
  const [drvBusy, setDrvBusy] = useState(false);

  // Desk modal: Defect update
  const [defModal, setDefModal] = useState<{
    item: Defect;
    status: string;
    cost: string;
    service: boolean;
  } | null>(null);
  const [defModalErr, setDefModalErr] = useState("");
  const [defModalBusy, setDefModalBusy] = useState(false);

  const loadBase = useCallback(async () => {
    try {
      const [ov, vh, dr, cl] = await Promise.all([
        api.get<FleetOverview>("/api/fleet/overview"),
        api.get<{ items?: Vehicle[] }>("/api/fleet/vehicles").catch(() => ({ items: [] })),
        api.get<{ items?: Driver[] }>("/api/fleet/drivers").catch(() => ({ items: [] })),
        api.get<{ items?: string[] }>("/api/fleet/checklist").catch(() => ({ items: [] })),
      ]);
      setOverview(ov);
      setVehicles(Array.isArray(vh?.items) ? vh.items : []);
      setDrivers(Array.isArray(dr?.items) ? dr.items : []);
      setChecklist(Array.isArray(cl?.items) ? cl.items : []);
      setOvErr("");
    } catch (ex) {
      setOvErr((ex as Error).message || "Failed to load fleet data.");
    } finally {
      setOvLoading(false);
    }
  }, []);

  const loadMyTrips = useCallback(async () => {
    setMyTripsLoading(true);
    try {
      const res = await api.get<{ items?: Trip[] }>("/api/fleet/trips?scope=mine");
      setMyTrips(Array.isArray(res?.items) ? res.items : []);
    } catch {
      setMyTrips([]);
    } finally {
      setMyTripsLoading(false);
    }
  }, []);

  const loadDeskTrips = useCallback(async (scope: "upcoming" | "all") => {
    setDeskTripsLoading(true);
    try {
      const res = await api.get<{ items?: Trip[] }>(`/api/fleet/trips?scope=${scope}`);
      setDeskTrips(Array.isArray(res?.items) ? res.items : []);
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setDeskTripsLoading(false);
    }
  }, [toast]);

  const loadFuel = useCallback(async (vehId: string, days: number) => {
    setFuelLoading(true);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      if (vehId) qs.set("vehicle_id", vehId);
      const res = await api.get<{ items?: FuelLog[] }>(`/api/fleet/fuel?${qs.toString()}`);
      setFuelList(Array.isArray(res?.items) ? res.items : []);
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setFuelLoading(false);
    }
  }, [toast]);

  const loadDefects = useCallback(async (st: "open,in_repair" | "fixed") => {
    setDefectsLoading(true);
    try {
      const res = await api.get<{ items?: Defect[] }>(`/api/fleet/defects?status=${encodeURIComponent(st)}`);
      setDefectList(Array.isArray(res?.items) ? res.items : []);
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setDefectsLoading(false);
    }
  }, [toast]);

  const loadVehicleDetail = useCallback(async (v: Vehicle) => {
    setSelectedVeh(v);
    setVehDetailLoading(true);
    try {
      const [tr, fu, ch] = await Promise.all([
        api.get<{ items?: Trip[] }>(`/api/fleet/trips?scope=vehicle&vehicle_id=${v.id}`).catch(() => ({ items: [] })),
        api.get<{ items?: FuelLog[] }>(`/api/fleet/fuel?vehicle_id=${v.id}`).catch(() => ({ items: [] })),
        api.get<{ items?: VehicleCheck[] }>(`/api/fleet/checks?vehicle_id=${v.id}`).catch(() => ({ items: [] })),
      ]);
      setVehTrips(Array.isArray(tr?.items) ? tr.items : []);
      setVehFuel(Array.isArray(fu?.items) ? fu.items : []);
      setVehChecks(Array.isArray(ch?.items) ? ch.items : []);
    } finally {
      setVehDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBase();
    void loadMyTrips();
  }, [loadBase, loadMyTrips]);

  const isAdmin = Boolean(overview?.admin);

  useEffect(() => {
    if (!isAdmin) return;
    if (deskTab === "trips") void loadDeskTrips(tripScope);
    else if (deskTab === "fuel") void loadFuel(fuelFilterVeh, fuelDays);
    else if (deskTab === "defects") void loadDefects(defectStatus);
  }, [isAdmin, deskTab, tripScope, fuelFilterVeh, fuelDays, defectStatus, loadDeskTrips, loadFuel, loadDefects]);

  const refreshAll = useCallback(() => {
    void loadBase();
    void loadMyTrips();
    if (isAdmin) {
      if (deskTab === "trips") void loadDeskTrips(tripScope);
      if (deskTab === "fuel") void loadFuel(fuelFilterVeh, fuelDays);
      if (deskTab === "defects") void loadDefects(defectStatus);
      if (selectedVeh) void loadVehicleDetail(selectedVeh);
    }
  }, [isAdmin, deskTab, tripScope, fuelFilterVeh, fuelDays, defectStatus, selectedVeh, loadBase, loadMyTrips, loadDeskTrips, loadFuel, loadDefects, loadVehicleDetail]);

  // ── Start trip flow
  const openStartTrip = (t: Trip) => {
    setStartTrip(t);
    setStartOdo("");
    setStartChecks(defaultChecks(checklist));
    setStartNotes("");
    setStartErr("");
  };

  const submitStartTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startTrip || startBusy) return;
    if (startOdo.trim() === "" || !Number.isFinite(Number(startOdo)) || Number(startOdo) < 0) {
      setStartErr("Enter the current odometer reading.");
      return;
    }
    setStartBusy(true);
    setStartErr("");
    try {
      await api.post(`/api/fleet/trips/${startTrip.id}/start`, {
        odometer: Math.round(Number(startOdo)),
        checks: startChecks,
        notes: startNotes.trim(),
      });
      toast("Trip started");
      setStartTrip(null);
      refreshAll();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not start trip.";
      setStartErr(msg);
      toast(msg);
      refreshAll();
    } finally {
      setStartBusy(false);
    }
  };

  // ── End trip flow
  const openEndTrip = (t: Trip) => {
    setEndTrip(t);
    setEndOdo("");
    setEndNotes("");
    setEndErr("");
  };

  const submitEndTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!endTrip || endBusy) return;
    if (endOdo.trim() === "" || !Number.isFinite(Number(endOdo)) || Number(endOdo) < 0) {
      setEndErr("Enter the ending odometer reading.");
      return;
    }
    setEndBusy(true);
    setEndErr("");
    try {
      await api.post(`/api/fleet/trips/${endTrip.id}/end`, {
        odometer: Math.round(Number(endOdo)),
        notes: endNotes.trim(),
      });
      toast("Trip ended");
      setEndTrip(null);
      refreshAll();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not end trip.";
      setEndErr(msg);
      toast(msg);
    } finally {
      setEndBusy(false);
    }
  };

  // ── Desk: Create / Edit Trip
  const openTripModal = (t?: Trip) => {
    setTripClashErr("");
    setTripFormErr("");
    setTripModal({
      open: true,
      id: t?.id ?? null,
      vehicle_id: t?.vehicle_id ? String(t.vehicle_id) : "",
      driver: t?.driver || "",
      purpose: t?.purpose || "",
      origin: t?.origin || "",
      destination: t?.destination || "",
      pax: String(t?.pax ?? 1),
      passengers: Array.isArray(t?.passengers) ? t.passengers.join(", ") : "",
      start_at: toLocalInputValue(t?.start_at),
      end_at: toLocalInputValue(t?.end_at),
      recurring: t?.recurring || "",
      notes: t?.notes || "",
    });
  };

  const saveTripModal = async (force: boolean) => {
    if (!tripModal || tripBusy) return;
    const pax = Number(tripModal.pax || 1);
    if (!Number.isFinite(pax) || pax < 0 || pax > 90) {
      setTripFormErr("Passengers count must be between 0 and 90.");
      return;
    }
    setTripBusy(true);
    setTripFormErr("");
    if (!force) setTripClashErr("");
    try {
      await api.put("/api/fleet/trips", {
        id: tripModal.id,
        vehicle_id: tripModal.vehicle_id ? Number(tripModal.vehicle_id) : null,
        driver: tripModal.driver.trim(),
        purpose: tripModal.purpose.trim(),
        origin: tripModal.origin.trim(),
        destination: tripModal.destination.trim(),
        pax: Math.round(pax),
        passengers: tripModal.passengers.split(/[\n,]+/).map(x => x.trim()).filter(Boolean),
        start_at: fromLocalInputValue(tripModal.start_at),
        end_at: fromLocalInputValue(tripModal.end_at),
        recurring: tripModal.recurring.trim(),
        notes: tripModal.notes.trim(),
        force,
      });
      toast(tripModal.id ? "Trip updated" : "Trip created");
      setTripModal(null);
      refreshAll();
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 409) {
        setTripClashErr(ex.message);
      } else {
        setTripFormErr((ex as Error).message || "Could not save trip.");
      }
    } finally {
      setTripBusy(false);
    }
  };

  const confirmCancelTrip = async () => {
    if (!cancelTrip || cancelBusy) return;
    setCancelBusy(true);
    try {
      await api.post(`/api/fleet/trips/${cancelTrip.id}/cancel`, { reason: cancelReason.trim() });
      toast("Trip cancelled");
      setCancelTrip(null);
      setCancelReason("");
      refreshAll();
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setCancelBusy(false);
    }
  };

  // ── Desk: Create / Edit Vehicle
  const openVehModal = (v?: Vehicle) => {
    setVehFormErr("");
    setVehModal({
      id: v?.id ?? null,
      plate: v?.plate || "",
      name: v?.name || "",
      kind: v?.kind || "car",
      seats: String(v?.seats ?? 4),
      site: v?.site || "",
      division: v?.division || "",
      status: v?.status || "available",
      odometer: String(v?.odometer ?? 0),
      fuel: v?.fuel || "diesel",
      insurance_until: v?.insurance_until ? String(v.insurance_until).slice(0, 10) : "",
      registration_until: v?.registration_until ? String(v.registration_until).slice(0, 10) : "",
      permit_until: v?.permit_until ? String(v.permit_until).slice(0, 10) : "",
      service_every_km: String(v?.service_every_km ?? 10000),
      last_service_km: String(v?.last_service_km ?? 0),
      last_service_on: v?.last_service_on ? String(v.last_service_on).slice(0, 10) : "",
      default_driver: v?.default_driver || "",
      traccar_id: v?.traccar_id || "",
      notes: v?.notes || "",
    });
  };

  const saveVehModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehModal || vehBusy) return;
    if (!vehModal.plate.trim()) {
      setVehFormErr("Plate is required.");
      return;
    }
    setVehBusy(true);
    setVehFormErr("");
    try {
      const fin = (val: unknown, def: number) => {
        const n = Number(val);
        return Number.isFinite(n) ? n : def;
      };
      await api.put("/api/fleet/vehicles", {
        id: vehModal.id,
        plate: vehModal.plate.trim(),
        name: vehModal.name.trim(),
        kind: vehModal.kind,
        seats: Math.max(1, Math.min(90, Math.round(fin(vehModal.seats || 4, 4)))),
        site: vehModal.site.trim(),
        division: vehModal.division.trim(),
        status: vehModal.status,
        odometer: Math.max(0, Math.round(fin(vehModal.odometer || 0, 0))),
        fuel: vehModal.fuel,
        insurance_until: vehModal.insurance_until || null,
        registration_until: vehModal.registration_until || null,
        permit_until: vehModal.permit_until || null,
        service_every_km: Math.max(0, Math.round(fin(vehModal.service_every_km || 0, 0))),
        last_service_km: Math.max(0, Math.round(fin(vehModal.last_service_km || 0, 0))),
        last_service_on: vehModal.last_service_on || null,
        default_driver: vehModal.default_driver.trim(),
        traccar_id: vehModal.traccar_id.trim(),
        notes: vehModal.notes.trim(),
      });
      toast(vehModal.id ? "Vehicle updated" : "Vehicle added");
      setVehModal(null);
      refreshAll();
    } catch (ex) {
      setVehFormErr((ex as Error).message || "Could not save vehicle.");
    } finally {
      setVehBusy(false);
    }
  };

  // ── Desk: Create / Edit Driver
  const openDrvModal = (d?: Driver) => {
    setDrvFormErr("");
    setDrvModal({
      isNew: !d,
      username: d?.username || "",
      name: d?.name || "",
      phone: d?.phone || "",
      licence_no: d?.licence_no || "",
      licence_class: d?.licence_class || "",
      licence_until: d?.licence_until ? String(d.licence_until).slice(0, 10) : "",
      site: d?.site || "",
      active: d ? Boolean(d.active) : true,
      notes: d?.notes || "",
    });
  };

  const saveDrvModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drvModal || drvBusy) return;
    if (!drvModal.username.trim()) {
      setDrvFormErr("Pick an employee account for this driver.");
      return;
    }
    setDrvBusy(true);
    setDrvFormErr("");
    try {
      await api.put("/api/fleet/drivers", {
        username: drvModal.username.trim(),
        name: drvModal.name.trim(),
        phone: drvModal.phone.trim(),
        licence_no: drvModal.licence_no.trim(),
        licence_class: drvModal.licence_class.trim(),
        licence_until: drvModal.licence_until || null,
        site: drvModal.site.trim(),
        active: drvModal.active,
        notes: drvModal.notes.trim(),
      });
      toast(drvModal.isNew ? "Driver saved" : "Driver updated");
      setDrvModal(null);
      refreshAll();
    } catch (ex) {
      setDrvFormErr((ex as Error).message || "Could not save driver.");
    } finally {
      setDrvBusy(false);
    }
  };

  // ── Desk: Update defect
  const openDefModal = (d: Defect) => {
    setDefModalErr("");
    setDefModal({
      item: d,
      status: d.status || "open",
      cost: d.cost != null ? String(d.cost) : "",
      service: false,
    });
  };

  const saveDefModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defModal || defModalBusy) return;
    const costVal = defModal.cost.trim() === "" ? null : Number(defModal.cost);
    if (costVal !== null && (!Number.isFinite(costVal) || costVal < 0)) {
      setDefModalErr("Enter a valid repair cost.");
      return;
    }
    setDefModalBusy(true);
    setDefModalErr("");
    try {
      await api.put(`/api/fleet/defects/${defModal.item.id}`, {
        status: defModal.status,
        cost: costVal,
        service: defModal.status === "fixed" && defModal.service,
      });
      toast("Defect updated");
      setDefModal(null);
      refreshAll();
    } catch (ex) {
      setDefModalErr((ex as Error).message || "Could not update defect.");
    } finally {
      setDefModalBusy(false);
    }
  };

  // Derived data for Vehicles & Fuel tabs
  const filteredVehicles = useMemo(() => {
    if (vehFilter === "all") return vehicles;
    return vehicles.filter(v => v.status === vehFilter);
  }, [vehicles, vehFilter]);

  const vehStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: vehicles.length, available: 0, on_trip: 0, off_road: 0, retired: 0 };
    for (const v of vehicles) counts[v.status] = (counts[v.status] || 0) + 1;
    return counts;
  }, [vehicles]);

  const fuelTotals = useMemo(() => {
    let litres = 0;
    const byCurrency: Record<string, number> = {};
    for (const f of fuelList) {
      litres += Number(f.litres || 0);
      const cur = (f.currency || "—").toUpperCase();
      byCurrency[cur] = (byCurrency[cur] || 0) + Number(f.cost || 0);
    }
    return { count: fuelList.length, litres, byCurrency };
  }, [fuelList]);

  const activeDriverMineCount = useMemo(
    () => myTrips.filter(t => t.status === "scheduled" || t.status === "started").length,
    [myTrips],
  );

  if (ovLoading && !overview) {
    return (
      <div className="page fl-page">
        <PageHeader title="Fleet & drivers" icon="car" />
        <Skeleton cards={6} />
      </div>
    );
  }

  if (ovErr && !overview) {
    return (
      <div className="page fl-page">
        <PageHeader title="Fleet & drivers" icon="car" />
        <div className="glass empty err">{ovErr}</div>
      </div>
    );
  }

  return (
    <div className="page fl-page">
      <PageHeader
        title="Fleet & drivers"
        sub={isAdmin ? "Transport desk — vehicles, drivers, trips, fuel and defects" : "My trips, pre-trip checks, fuel logs and defects"}
        icon="car"
        actions={
          <div className="row-flex">
            <button type="button" className="btn fl-btn-md" onClick={refreshAll}>
              <Icon name="refresh" size={15} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {!isAdmin ? (
        <DriverView
          vehicles={vehicles}
          checklist={checklist}
          myTrips={myTrips}
          tripsLoading={myTripsLoading}
          onRefresh={refreshAll}
          onStartTrip={openStartTrip}
          onEndTrip={openEndTrip}
        />
      ) : (
        <>
          <div className="fl-tabs" role="tablist" aria-label="Transport desk sections">
            <button type="button" role="tab" aria-selected={deskTab === "today"} className={`fl-tab${deskTab === "today" ? " on" : ""}`} onClick={() => setDeskTab("today")}>
              <Icon name="gauge" size={16} />
              <span>Today</span>
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "trips"} className={`fl-tab${deskTab === "trips" ? " on" : ""}`} onClick={() => setDeskTab("trips")}>
              <Icon name="route" size={16} />
              <span>Trips</span>
              {(overview?.unassigned ?? 0) > 0 && <span className="fl-badge warn">{overview?.unassigned}</span>}
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "vehicles"} className={`fl-tab${deskTab === "vehicles" ? " on" : ""}`} onClick={() => setDeskTab("vehicles")}>
              <Icon name="car" size={16} />
              <span>Vehicles</span>
              <span className="fl-badge muted">{vehicles.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "drivers"} className={`fl-tab${deskTab === "drivers" ? " on" : ""}`} onClick={() => setDeskTab("drivers")}>
              <Icon name="users" size={16} />
              <span>Drivers</span>
              <span className="fl-badge muted">{overview?.drivers ?? drivers.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "fuel"} className={`fl-tab${deskTab === "fuel" ? " on" : ""}`} onClick={() => setDeskTab("fuel")}>
              <Icon name="fuel" size={16} />
              <span>Fuel</span>
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "defects"} className={`fl-tab${deskTab === "defects" ? " on" : ""}`} onClick={() => setDeskTab("defects")}>
              <Icon name="danger" size={16} />
              <span>Defects</span>
              {(overview?.open_defects ?? 0) > 0 && <span className="fl-badge crit">{overview?.open_defects}</span>}
            </button>
            <button type="button" role="tab" aria-selected={deskTab === "driver"} className={`fl-tab${deskTab === "driver" ? " on" : ""}`} onClick={() => setDeskTab("driver")}>
              <Icon name="play" size={16} />
              <span>Driver tools</span>
              {activeDriverMineCount > 0 && <span className="fl-badge">{activeDriverMineCount}</span>}
            </button>
          </div>

          {/* ── Desk Tab: Today ── */}
          {deskTab === "today" && (
            <div className="fl-page">
              <div className="fl-kpis">
                <div className="fl-kpi ok">
                  <small>Available</small>
                  <b>{overview?.by_status?.available ?? 0}</b>
                  <span>of {overview?.vehicles ?? 0} vehicles</span>
                </div>
                <div className="fl-kpi">
                  <small>On trip</small>
                  <b>{overview?.by_status?.on_trip ?? 0}</b>
                  <span>active now</span>
                </div>
                <div className={`fl-kpi${(overview?.by_status?.off_road ?? 0) > 0 ? " crit" : ""}`}>
                  <small>Off road</small>
                  <b>{overview?.by_status?.off_road ?? 0}</b>
                  <span>needs repair</span>
                </div>
                <div className="fl-kpi">
                  <small>Drivers</small>
                  <b>{overview?.drivers ?? 0}</b>
                  <span>active</span>
                </div>
                <div className={`fl-kpi${(overview?.unassigned ?? 0) > 0 ? " warn" : ""}`}>
                  <small>Unassigned trips</small>
                  <b>{overview?.unassigned ?? 0}</b>
                  <span>need vehicle/driver</span>
                </div>
                <div className={`fl-kpi${(overview?.open_defects ?? 0) > 0 ? " crit" : ""}`}>
                  <small>Open defects</small>
                  <b>{overview?.open_defects ?? 0}</b>
                  <span>open / in repair</span>
                </div>
              </div>

              <div className="fl-desk-grid">
                {/* Today's trips timeline */}
                <section className="panel glass">
                  <header>
                    <h2>Today&apos;s trips</h2>
                    <small>{(overview?.trips_today || []).length}</small>
                    <span style={{ flex: 1 }} />
                    <button type="button" className="btn fl-btn-md primary" onClick={() => openTripModal()}>
                      <Icon name="plus" size={15} />
                      <span>New trip</span>
                    </button>
                  </header>
                  {!overview?.trips_today?.length ? (
                    <div className="glass empty">No trips scheduled for today.</div>
                  ) : (
                    <div className="fl-trips">
                      {overview.trips_today.map(t => (
                        <div key={t.id} className={`fl-trip-card ${t.status}`}>
                          <div className="fl-trip-top">
                            <span className="fl-trip-time">{fmtDt(t.start_at)}</span>
                            <span className={`fl-pill ${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                          </div>
                          <div className="fl-trip-route" style={{ fontSize: 15.5 }}>
                            {[t.origin, t.destination].filter(Boolean).join(" → ") || t.purpose || `Trip #${t.id}`}
                          </div>
                          <div className="fl-trip-meta">
                            <span><Icon name="car" size={14} />{t.vehicle || "Unassigned"}</span>
                            <span><Icon name="user" size={14} />{t.driver || "No driver"}</span>
                            <span><Icon name="users" size={14} />{t.pax} pax</span>
                          </div>
                          {(t.status === "scheduled" || t.status === "started") && (
                            <div className="fl-trip-acts">
                              <button type="button" className="btn fl-btn-md" onClick={() => openTripModal(t)}>
                                <Icon name="pencil" size={14} />
                                <span>Edit</span>
                              </button>
                              {t.status === "scheduled" && t.vehicle_id && (
                                <button type="button" className="btn primary fl-btn-md" onClick={() => openStartTrip(t)}>
                                  <Icon name="play" size={14} />
                                  <span>Start</span>
                                </button>
                              )}
                              {t.status === "started" && (
                                <button type="button" className="btn danger fl-btn-md" onClick={() => openEndTrip(t)}>
                                  <Icon name="square" size={14} />
                                  <span>End</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Expiring documents & services */}
                <section className="panel glass">
                  <header>
                    <h2>Expiring soon</h2>
                    <small>Next 30 days &amp; services due</small>
                  </header>
                  {!overview?.expiring?.length ? (
                    <div className="glass empty">Nothing expiring in the next 30 days.</div>
                  ) : (
                    <div className="fl-exp-list">
                      {overview.expiring.map((ex, i) => {
                        const tone = ex.days !== null ? expiryTone(ex.days) : "warn";
                        return (
                          <div key={`${ex.what}-${i}`} className={`fl-exp-row ${tone}`}>
                            <div>
                              <div style={{ fontWeight: 650, fontSize: 13.5 }}>{ex.what}</div>
                              {ex.until && <small className="faint">Until {fmtDateOnly(ex.until)}</small>}
                            </div>
                            <span className={`fl-pill ${tone || "warn"}`}>
                              {ex.days !== null
                                ? ex.days < 0
                                  ? `${Math.abs(ex.days)}d expired`
                                  : ex.days === 0
                                    ? "Expires today"
                                    : `${ex.days}d left`
                                : (ex.km_left ?? 0) <= 0
                                  ? `${Math.abs(ex.km_left ?? 0)} km overdue`
                                  : `${ex.km_left} km left`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Fuel this month */}
              <section className="panel glass">
                <header>
                  <h2>Fuel this month</h2>
                  <small>{(overview?.fuel_month || []).length} vehicles</small>
                </header>
                {!overview?.fuel_month?.length ? (
                  <div className="glass empty">No fuel logged this month yet.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Vehicle</th>
                          <th>Litres</th>
                          <th>Cost</th>
                          <th>Distance</th>
                          <th>Efficiency</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.fuel_month.map((r, i) => (
                          <tr key={`${r.vehicle}-${i}`}>
                            <td><b>{r.vehicle || "—"}</b></td>
                            <td className="mono">{fmt(r.litres, 1)} L</td>
                            <td className="mono">{fmt(r.cost, 2)}</td>
                            <td className="mono">{r.km ? `${fmt(r.km)} km` : "—"}</td>
                            <td className="mono">{r.km_per_litre != null ? `${r.km_per_litre} km/L` : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── Desk Tab: Trips ── */}
          {deskTab === "trips" && (
            <div className="fl-page">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <div className="fl-chips">
                  <button type="button" className={`fl-chip${tripScope === "upcoming" ? " on" : ""}`} onClick={() => setTripScope("upcoming")}>
                    Upcoming &amp; active
                  </button>
                  <button type="button" className={`fl-chip${tripScope === "all" ? " on" : ""}`} onClick={() => setTripScope("all")}>
                    All (last 30 days)
                  </button>
                </div>
                <button type="button" className="btn primary fl-btn-md" onClick={() => openTripModal()}>
                  <Icon name="plus" size={16} />
                  <span>New trip</span>
                </button>
              </div>

              {deskTripsLoading && deskTrips.length === 0 ? (
                <Skeleton rows={5} />
              ) : deskTrips.length === 0 ? (
                <div className="glass empty">No trips in this view.</div>
              ) : (
                <div className="fl-trips">
                  {deskTrips.map(t => (
                    <article key={t.id} className={`fl-trip-card ${t.status}`}>
                      <div className="fl-trip-top">
                        <span className="fl-trip-time">
                          #{t.id} · {fmtDt(t.start_at)}
                          {t.end_at ? ` – ${new Date(t.end_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                        </span>
                        <div className="row-flex" style={{ gap: 6 }}>
                          {t.recurring && <span className="fl-pill muted">{t.recurring}</span>}
                          <span className={`fl-pill ${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                        </div>
                      </div>
                      <div className="fl-trip-route" style={{ fontSize: 16 }}>
                        {[t.origin, t.destination].filter(Boolean).join(" → ") || t.purpose || `Trip #${t.id}`}
                      </div>
                      {t.purpose && (t.origin || t.destination) && (
                        <div style={{ fontSize: 13.5, color: "var(--st-text-2)" }}>{t.purpose}</div>
                      )}
                      <div className="fl-trip-meta">
                        <span><Icon name="car" size={14} /><b>{t.vehicle || "Unassigned"}</b></span>
                        <span><Icon name="user" size={14} /><b>{t.driver || "No driver"}</b></span>
                        <span>
                          <Icon name="users" size={14} />
                          {t.pax} pax{Array.isArray(t.passengers) && t.passengers.length > 0 ? `: ${t.passengers.join(", ")}` : ""}
                        </span>
                        {t.requested_by && <span>Req by {t.requested_by}</span>}
                        {t.odo_start != null && (
                          <span>
                            {fmt(t.odo_start)} km{t.odo_end != null ? ` → ${fmt(t.odo_end)} km (${fmt(t.km)} km)` : ""}
                          </span>
                        )}
                      </div>
                      {t.notes && <div className="faint" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{t.notes}</div>}
                      {(t.status === "scheduled" || t.status === "started") && (
                        <div className="fl-trip-acts">
                          <button type="button" className="btn fl-btn-md" onClick={() => openTripModal(t)}>
                            <Icon name="pencil" size={14} />
                            <span>Edit</span>
                          </button>
                          {t.status === "scheduled" && t.vehicle_id && (
                            <button type="button" className="btn primary fl-btn-md" onClick={() => openStartTrip(t)}>
                              <Icon name="play" size={14} />
                              <span>Start</span>
                            </button>
                          )}
                          {t.status === "started" && (
                            <button type="button" className="btn fl-btn-md" onClick={() => openEndTrip(t)}>
                              <Icon name="square" size={14} />
                              <span>End</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn danger fl-btn-md"
                            onClick={() => { setCancelTrip(t); setCancelReason(""); }}
                          >
                            <Icon name="x" size={14} />
                            <span>Cancel trip</span>
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Desk Tab: Vehicles ── */}
          {deskTab === "vehicles" && (
            <div className="fl-page">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <div className="fl-chips">
                  {(["all", ...VEHICLE_STATUSES] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      className={`fl-chip${vehFilter === st ? " on" : ""}`}
                      onClick={() => setVehFilter(st)}
                    >
                      <span>{st === "all" ? "All" : STATUS_LABEL[st]}</span>
                      <span className="fl-badge muted">{vehStatusCounts[st] ?? 0}</span>
                    </button>
                  ))}
                </div>
                <button type="button" className="btn primary fl-btn-md" onClick={() => openVehModal()}>
                  <Icon name="plus" size={16} />
                  <span>Add vehicle</span>
                </button>
              </div>

              <section className="panel glass">
                {filteredVehicles.length === 0 ? (
                  <div className="glass empty">No vehicles match this filter.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Plate</th>
                          <th>Vehicle</th>
                          <th>Type</th>
                          <th>Site</th>
                          <th>Odometer</th>
                          <th>Service</th>
                          <th>Status</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredVehicles.map(v => (
                          <tr key={v.id} className="fl-clickable" onClick={() => void loadVehicleDetail(v)}>
                            <td><b>{v.plate}</b></td>
                            <td>{v.name || "—"}</td>
                            <td>{v.kind} · {v.seats} seats</td>
                            <td>{v.site || "—"}</td>
                            <td className="mono">{fmt(v.odometer)} km</td>
                            <td className="mono">
                              {v.service_due_km ? (
                                <span style={{ color: v.service_overdue ? "var(--st-crit)" : undefined, fontWeight: v.service_overdue ? 700 : undefined }}>
                                  {v.service_overdue ? "Overdue · " : ""}{fmt(v.service_due_km)} km
                                </span>
                              ) : "—"}
                            </td>
                            <td><span className={`fl-pill ${v.status}`}>{STATUS_LABEL[v.status] || v.status}</span></td>
                            <td onClick={e => e.stopPropagation()}>
                              <button type="button" className="btn sm" onClick={() => openVehModal(v)}>
                                <Icon name="pencil" size={13} />
                                <span>Edit</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── Desk Tab: Drivers ── */}
          {deskTab === "drivers" && (
            <div className="fl-page">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <div className="faint" style={{ fontSize: 13 }}>{drivers.length} registered drivers</div>
                <button type="button" className="btn primary fl-btn-md" onClick={() => openDrvModal()}>
                  <Icon name="plus" size={16} />
                  <span>Add driver</span>
                </button>
              </div>

              <section className="panel glass">
                {drivers.length === 0 ? (
                  <div className="glass empty">No drivers registered yet.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Phone</th>
                          <th>Site</th>
                          <th>Licence</th>
                          <th>Licence expiry</th>
                          <th>Status</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {drivers.map(d => {
                          const dLeft = daysUntil(d.licence_until);
                          const tone = expiryTone(dLeft);
                          return (
                            <tr key={d.username}>
                              <td>
                                <b>{d.name || d.username}</b>
                                <div className="faint" style={{ fontSize: 12 }}>{d.username}</div>
                              </td>
                              <td className="mono">{d.phone || "—"}</td>
                              <td>{d.site || "—"}</td>
                              <td>{d.licence_no || "—"}{d.licence_class ? ` (${d.licence_class})` : ""}</td>
                              <td>
                                {d.licence_until ? (
                                  <span className={`fl-pill ${tone || "ok"}`}>
                                    {fmtDateOnly(d.licence_until)}
                                    {dLeft !== null && dLeft <= 30 && ` (${dLeft < 0 ? `${Math.abs(dLeft)}d ago` : `${dLeft}d`})`}
                                  </span>
                                ) : "—"}
                              </td>
                              <td>
                                <span className={`fl-pill ${d.active ? "ok" : "muted"}`}>
                                  {d.active ? "Active" : "Inactive"}
                                </span>
                              </td>
                              <td>
                                <button type="button" className="btn sm" onClick={() => openDrvModal(d)}>
                                  <Icon name="pencil" size={13} />
                                  <span>Edit</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── Desk Tab: Fuel ── */}
          {deskTab === "fuel" && (
            <div className="fl-page">
              <div className="row-flex">
                <select
                  aria-label="Filter by vehicle"
                  className="input"
                  style={{ maxWidth: 260 }}
                  value={fuelFilterVeh}
                  onChange={e => setFuelFilterVeh(e.target.value)}
                >
                  <option value="">All vehicles</option>
                  {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate}{v.name ? ` · ${v.name}` : ""}</option>)}
                </select>
                <select
                  aria-label="Days"
                  className="input"
                  style={{ width: 150 }}
                  value={fuelDays}
                  onChange={e => setFuelDays(Number(e.target.value))}
                >
                  <option value={30}>Last 30 days</option>
                  <option value={90}>Last 90 days</option>
                  <option value={365}>Last 12 months</option>
                </select>
              </div>

              <div className="fl-kpis">
                <div className="fl-kpi">
                  <small>Entries</small>
                  <b>{fuelTotals.count}</b>
                  <span>last {fuelDays} days</span>
                </div>
                <div className="fl-kpi">
                  <small>Total litres</small>
                  <b>{fmt(fuelTotals.litres, 1)} L</b>
                  <span>all vehicles</span>
                </div>
                {Object.entries(fuelTotals.byCurrency).map(([cur, amt]) => (
                  <div key={cur} className="fl-kpi">
                    <small>Spend ({cur})</small>
                    <b>{fmt(amt, 2)}</b>
                    <span>{cur}</span>
                  </div>
                ))}
              </div>

              <section className="panel glass">
                {fuelLoading && fuelList.length === 0 ? (
                  <Skeleton rows={5} />
                ) : fuelList.length === 0 ? (
                  <div className="glass empty">No fuel entries in this period.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Vehicle</th>
                          <th>By</th>
                          <th>Litres</th>
                          <th>Cost</th>
                          <th>Odometer</th>
                          <th>Station</th>
                          <th>Tank</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fuelList.map(f => (
                          <tr key={f.id}>
                            <td>{fmtDt(f.at)}</td>
                            <td><b>{f.vehicle || `#${f.vehicle_id}`}</b></td>
                            <td>{f.by}</td>
                            <td className="mono">{fmt(f.litres, 1)} L</td>
                            <td className="mono">{fmt(f.cost, 2)} {f.currency}</td>
                            <td className="mono">{f.odometer != null ? `${fmt(f.odometer)} km` : "—"}</td>
                            <td>{f.station || "—"}</td>
                            <td>{f.full_tank ? "Full" : "Partial"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── Desk Tab: Defects ── */}
          {deskTab === "defects" && (
            <div className="fl-page">
              <div className="fl-chips">
                <button
                  type="button"
                  className={`fl-chip${defectStatus === "open,in_repair" ? " on" : ""}`}
                  onClick={() => setDefectStatus("open,in_repair")}
                >
                  Open &amp; in repair
                </button>
                <button
                  type="button"
                  className={`fl-chip${defectStatus === "fixed" ? " on" : ""}`}
                  onClick={() => setDefectStatus("fixed")}
                >
                  Fixed
                </button>
              </div>

              {defectsLoading && defectList.length === 0 ? (
                <Skeleton rows={4} />
              ) : defectList.length === 0 ? (
                <div className="glass empty">No defects in this list.</div>
              ) : (
                <div className="fl-trips">
                  {defectList.map(d => (
                    <article key={d.id} className="fl-trip-card">
                      <div className="fl-trip-top">
                        <div className="row-flex" style={{ gap: 6 }}>
                          <b>{d.vehicle || `Vehicle #${d.vehicle_id}`}</b>
                          <span className={`fl-pill ${d.severity}`}>{STATUS_LABEL[d.severity] || d.severity}</span>
                          <span className={`fl-pill ${d.status}`}>{STATUS_LABEL[d.status] || d.status}</span>
                        </div>
                        <small className="faint">{fmtDt(d.at)}</small>
                      </div>
                      <div style={{ fontSize: 15.5, fontWeight: 700 }}>{d.title}</div>
                      {d.detail && <div style={{ fontSize: 13.5, color: "var(--st-text-2)", whiteSpace: "pre-wrap" }}>{d.detail}</div>}
                      <div className="fl-trip-meta">
                        <span>Reported by {d.by}</span>
                        {d.cost != null && <span className="mono">Cost: {fmt(d.cost, 2)}</span>}
                        {d.fixed_at && <span>Fixed: {fmtDt(d.fixed_at)}</span>}
                      </div>
                      <div className="fl-trip-acts">
                        <button type="button" className="btn fl-btn-md" onClick={() => openDefModal(d)}>
                          <Icon name="pencil" size={14} />
                          <span>Update status / cost</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Desk Tab: Driver tools ── */}
          {deskTab === "driver" && (
            <DriverView
              vehicles={vehicles}
              checklist={checklist}
              myTrips={myTrips}
              tripsLoading={myTripsLoading}
              onRefresh={refreshAll}
              onStartTrip={openStartTrip}
              onEndTrip={openEndTrip}
            />
          )}
        </>
      )}

      {/* ── Modal: Start Trip (odometer + pre-trip checklist + notes) ── */}
      {startTrip && (
        <Modal
          title={`Start trip · ${[startTrip.origin, startTrip.destination].filter(Boolean).join(" → ") || startTrip.purpose || `#${startTrip.id}`}`}
          width={680}
          onClose={() => !startBusy && setStartTrip(null)}
        >
          <form onSubmit={submitStartTrip} className="fl-form">
            {startErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{startErr}</span>
              </div>
            )}
            <div className="faint" style={{ fontSize: 13 }}>
              {startTrip.vehicle || "Vehicle"} · If any safety item is marked Problem, the vehicle goes off road immediately.
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-start-odo">Current odometer (km)</label>
              <input
                id="fl-start-odo"
                className="input fl-odo-input"
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                autoFocus
                placeholder="Enter km reading"
                value={startOdo}
                onChange={e => setStartOdo(e.target.value)}
              />
            </div>

            <div className="fl-field">
              <span className="fl-field-lbl">Pre-trip check</span>
              <ChecklistRows
                items={checklist}
                values={startChecks}
                onChange={(item, val) => setStartChecks(prev => ({ ...prev, [item]: val }))}
              />
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-start-notes">Notes</label>
              <textarea
                id="fl-start-notes"
                className="input"
                rows={2}
                placeholder="Optional note…"
                value={startNotes}
                onChange={e => setStartNotes(e.target.value)}
              />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setStartTrip(null)} disabled={startBusy}>
                Cancel
              </button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={startBusy}>
                <Icon name="play" size={16} />
                <span>{startBusy ? "Starting…" : "Start trip"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Modal: End Trip ── */}
      {endTrip && (
        <Modal
          title={`End trip · ${[endTrip.origin, endTrip.destination].filter(Boolean).join(" → ") || endTrip.purpose || `#${endTrip.id}`}`}
          width={520}
          onClose={() => !endBusy && setEndTrip(null)}
        >
          <form onSubmit={submitEndTrip} className="fl-form">
            {endErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{endErr}</span>
              </div>
            )}
            <div className="faint" style={{ fontSize: 13 }}>
              {endTrip.vehicle}
              {endTrip.odo_start != null ? ` · Started at ${fmt(endTrip.odo_start)} km` : ""}
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-end-odo">Ending odometer (km)</label>
              <input
                id="fl-end-odo"
                className="input fl-odo-input"
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                autoFocus
                placeholder="Enter km reading"
                value={endOdo}
                onChange={e => setEndOdo(e.target.value)}
              />
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-end-notes">Notes</label>
              <textarea
                id="fl-end-notes"
                className="input"
                rows={3}
                placeholder="Any issues or trip notes…"
                value={endNotes}
                onChange={e => setEndNotes(e.target.value)}
              />
            </div>
            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setEndTrip(null)} disabled={endBusy}>
                Cancel
              </button>
              <button type="submit" className="btn danger fl-btn-lg" disabled={endBusy}>
                <Icon name="square" size={16} />
                <span>{endBusy ? "Ending…" : "End trip"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Desk Modal: Create / Edit Trip ── */}
      {tripModal && (
        <Modal
          title={tripModal.id ? `Edit trip #${tripModal.id}` : "New trip"}
          width={640}
          onClose={() => !tripBusy && setTripModal(null)}
        >
          <form
            onSubmit={e => {
              e.preventDefault();
              void saveTripModal(false);
            }}
            className="fl-form"
          >
            {tripFormErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{tripFormErr}</span>
              </div>
            )}
            {tripClashErr && (
              <div className="fl-alert warn" role="alert" style={{ flexDirection: "column" }}>
                <div className="row-flex" style={{ alignItems: "flex-start" }}>
                  <Icon name="danger" size={18} />
                  <span>{tripClashErr}</span>
                </div>
                <button
                  type="button"
                  className="btn primary fl-btn-md"
                  disabled={tripBusy}
                  onClick={() => void saveTripModal(true)}
                >
                  {tripBusy ? "Saving…" : "Save anyway"}
                </button>
              </div>
            )}

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-veh">Vehicle</label>
                <select
                  id="fl-tr-veh"
                  className="input"
                  value={tripModal.vehicle_id}
                  onChange={e => setTripModal({ ...tripModal, vehicle_id: e.target.value })}
                >
                  <option value="">— Unassigned —</option>
                  {vehicles.filter(v => v.status !== "retired").map(v => (
                    <option key={v.id} value={v.id}>
                      {v.plate}{v.name ? ` · ${v.name}` : ""} ({v.seats} seats · {STATUS_LABEL[v.status] || v.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-drv">Driver</label>
                <select
                  id="fl-tr-drv"
                  className="input"
                  value={tripModal.driver}
                  onChange={e => setTripModal({ ...tripModal, driver: e.target.value })}
                >
                  <option value="">— Unassigned —</option>
                  {drivers.filter(d => d.active).map(d => (
                    <option key={d.username} value={d.username}>{d.name || d.username}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-tr-purpose">Purpose</label>
              <input
                id="fl-tr-purpose"
                className="input"
                placeholder="e.g. Airport pickup / Plant visit"
                value={tripModal.purpose}
                onChange={e => setTripModal({ ...tripModal, purpose: e.target.value })}
              />
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-orig">Origin</label>
                <input
                  id="fl-tr-orig"
                  className="input"
                  placeholder="From"
                  value={tripModal.origin}
                  onChange={e => setTripModal({ ...tripModal, origin: e.target.value })}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-dest">Destination</label>
                <input
                  id="fl-tr-dest"
                  className="input"
                  placeholder="To"
                  value={tripModal.destination}
                  onChange={e => setTripModal({ ...tripModal, destination: e.target.value })}
                />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-start">Start date &amp; time</label>
                <input
                  id="fl-tr-start"
                  className="input"
                  type="datetime-local"
                  value={tripModal.start_at}
                  onChange={e => setTripModal({ ...tripModal, start_at: e.target.value })}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-end">End date &amp; time</label>
                <input
                  id="fl-tr-end"
                  className="input"
                  type="datetime-local"
                  value={tripModal.end_at}
                  onChange={e => setTripModal({ ...tripModal, end_at: e.target.value })}
                />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-pax">Number of passengers</label>
                <input
                  id="fl-tr-pax"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="90"
                  value={tripModal.pax}
                  onChange={e => setTripModal({ ...tripModal, pax: e.target.value })}
                />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-tr-rec">Recurring</label>
                <input
                  id="fl-tr-rec"
                  className="input"
                  placeholder="e.g. staff bus Mon-Sat 06:30"
                  value={tripModal.recurring}
                  onChange={e => setTripModal({ ...tripModal, recurring: e.target.value })}
                />
              </div>
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-tr-pnames">Passengers</label>
              <input
                id="fl-tr-pnames"
                className="input"
                placeholder="Names separated by commas"
                value={tripModal.passengers}
                onChange={e => setTripModal({ ...tripModal, passengers: e.target.value })}
              />
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-tr-notes">Notes</label>
              <textarea
                id="fl-tr-notes"
                className="input"
                rows={2}
                value={tripModal.notes}
                onChange={e => setTripModal({ ...tripModal, notes: e.target.value })}
              />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setTripModal(null)} disabled={tripBusy}>
                Close
              </button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={tripBusy}>
                <Icon name="check" size={16} />
                <span>{tripBusy ? "Saving…" : "Save trip"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Desk Modal: Cancel Trip ── */}
      {cancelTrip && (
        <Modal
          title={`Cancel trip #${cancelTrip.id}`}
          width={480}
          onClose={() => !cancelBusy && setCancelTrip(null)}
          footer={
            <>
              <button type="button" className="btn fl-btn-md" onClick={() => setCancelTrip(null)} disabled={cancelBusy}>
                Keep trip
              </button>
              <button type="button" className="btn danger fl-btn-md" onClick={confirmCancelTrip} disabled={cancelBusy}>
                {cancelBusy ? "Cancelling…" : "Confirm cancel"}
              </button>
            </>
          }
        >
          <div className="fl-form">
            <p style={{ margin: 0 }}>
              Cancel {[cancelTrip.origin, cancelTrip.destination].filter(Boolean).join(" → ") || cancelTrip.purpose || `trip #${cancelTrip.id}`}?
            </p>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-cancel-why">Reason</label>
              <input
                id="fl-cancel-why"
                className="input"
                placeholder="Why is it cancelled?"
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* ── Desk Drawer: Vehicle Detail (trips, fuel, checks) ── */}
      {selectedVeh && (
        <Drawer
          title={`${selectedVeh.plate}${selectedVeh.name ? ` · ${selectedVeh.name}` : ""}`}
          sub={`${selectedVeh.kind} · ${selectedVeh.seats} seats · ${fmt(selectedVeh.odometer)} km`}
          wide
          onClose={() => setSelectedVeh(null)}
          footer={
            <button type="button" className="btn primary fl-btn-md" onClick={() => openVehModal(selectedVeh)}>
              <Icon name="pencil" size={15} />
              <span>Edit vehicle</span>
            </button>
          }
        >
          <div className="fl-page">
            <div className="row-flex">
              <span className={`fl-pill ${selectedVeh.status}`}>{STATUS_LABEL[selectedVeh.status] || selectedVeh.status}</span>
              {selectedVeh.site && <span className="fl-pill muted">{selectedVeh.site}</span>}
              {selectedVeh.fuel && <span className="fl-pill muted">{selectedVeh.fuel}</span>}
              {selectedVeh.default_driver && <span className="fl-pill muted">Driver: {selectedVeh.default_driver}</span>}
            </div>

            <div className="fl-tabs">
              <button type="button" className={`fl-tab${vehSubTab === "trips" ? " on" : ""}`} onClick={() => setVehSubTab("trips")}>
                Trips ({vehTrips.length})
              </button>
              <button type="button" className={`fl-tab${vehSubTab === "fuel" ? " on" : ""}`} onClick={() => setVehSubTab("fuel")}>
                Fuel ({vehFuel.length})
              </button>
              <button type="button" className={`fl-tab${vehSubTab === "checks" ? " on" : ""}`} onClick={() => setVehSubTab("checks")}>
                Checks ({vehChecks.length})
              </button>
            </div>

            {vehDetailLoading ? (
              <Skeleton rows={4} />
            ) : vehSubTab === "trips" ? (
              vehTrips.length === 0 ? (
                <div className="glass empty">No trips for this vehicle yet.</div>
              ) : (
                <div className="fl-trips">
                  {vehTrips.map(t => (
                    <div key={t.id} className="fl-trip-card">
                      <div className="fl-trip-top">
                        <span className="fl-trip-time">{fmtDt(t.start_at)}</span>
                        <span className={`fl-pill ${t.status}`}>{STATUS_LABEL[t.status] || t.status}</span>
                      </div>
                      <b style={{ fontSize: 14.5 }}>{[t.origin, t.destination].filter(Boolean).join(" → ") || t.purpose || `Trip #${t.id}`}</b>
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        Driver: {t.driver || "—"} · {t.pax} pax{t.km != null ? ` · ${fmt(t.km)} km` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : vehSubTab === "fuel" ? (
              vehFuel.length === 0 ? (
                <div className="glass empty">No fuel entries for this vehicle.</div>
              ) : (
                <div className="fl-table-wrap">
                  <table className="t">
                    <thead>
                      <tr><th>Date</th><th>Litres</th><th>Cost</th><th>Odometer</th><th>By</th></tr>
                    </thead>
                    <tbody>
                      {vehFuel.map(f => (
                        <tr key={f.id}>
                          <td>{fmtDt(f.at)}</td>
                          <td className="mono">{fmt(f.litres, 1)} L</td>
                          <td className="mono">{fmt(f.cost, 2)} {f.currency}</td>
                          <td className="mono">{f.odometer != null ? `${fmt(f.odometer)} km` : "—"}</td>
                          <td>{f.by}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : vehChecks.length === 0 ? (
              <div className="glass empty">No checks recorded for this vehicle.</div>
            ) : (
              <div className="fl-trips">
                {vehChecks.map(c => {
                  const fails = Object.entries(c.items || {}).filter(([, val]) => val === "fail").map(([k]) => k);
                  return (
                    <div key={c.id} className="fl-trip-card">
                      <div className="fl-trip-top">
                        <span className="fl-trip-time">{fmtDt(c.at)}</span>
                        <span className={`fl-pill ${c.ok ? "ok" : "crit"}`}>{c.ok ? "All OK" : `${fails.length} failed`}</span>
                      </div>
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        By {c.by}{c.odometer != null ? ` · ${fmt(c.odometer)} km` : ""}
                      </div>
                      {fails.length > 0 && (
                        <div style={{ fontSize: 13, color: "var(--st-crit)", fontWeight: 600 }}>Failed: {fails.join(", ")}</div>
                      )}
                      {c.notes && <div className="faint" style={{ fontSize: 12.5 }}>{c.notes}</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Drawer>
      )}

      {/* ── Desk Modal: Create / Edit Vehicle ── */}
      {vehModal && (
        <Modal
          title={vehModal.id ? `Edit ${vehModal.plate}` : "Add vehicle"}
          width={680}
          onClose={() => !vehBusy && setVehModal(null)}
        >
          <form onSubmit={saveVehModal} className="fl-form">
            {vehFormErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{vehFormErr}</span>
              </div>
            )}
            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-plate">Plate *</label>
                <input id="fl-v-plate" className="input" value={vehModal.plate} onChange={e => setVehModal({ ...vehModal, plate: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-name">Name / model</label>
                <input id="fl-v-name" className="input" placeholder="e.g. Toyota Hiace 2021" value={vehModal.name} onChange={e => setVehModal({ ...vehModal, name: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-kind">Type</label>
                <select id="fl-v-kind" className="input" value={vehModal.kind} onChange={e => setVehModal({ ...vehModal, kind: e.target.value })}>
                  {VEHICLE_KINDS.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-seats">Seats</label>
                <input id="fl-v-seats" className="input" type="number" min="1" max="90" value={vehModal.seats} onChange={e => setVehModal({ ...vehModal, seats: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-status">Status</label>
                <select id="fl-v-status" className="input" value={vehModal.status} onChange={e => setVehModal({ ...vehModal, status: e.target.value })}>
                  {VEHICLE_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s] || s}</option>)}
                </select>
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-site">Site</label>
                <input id="fl-v-site" className="input" placeholder="head office / plant 1 / warehouse" value={vehModal.site} onChange={e => setVehModal({ ...vehModal, site: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-div">Division</label>
                <input id="fl-v-div" className="input" value={vehModal.division} onChange={e => setVehModal({ ...vehModal, division: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-odo">Odometer (km)</label>
                <input id="fl-v-odo" className="input" type="number" min="0" value={vehModal.odometer} onChange={e => setVehModal({ ...vehModal, odometer: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-fuel">Fuel type</label>
                <select id="fl-v-fuel" className="input" value={vehModal.fuel} onChange={e => setVehModal({ ...vehModal, fuel: e.target.value })}>
                  {FUEL_TYPES.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-ins">Insurance until</label>
                <input id="fl-v-ins" className="input" type="date" value={vehModal.insurance_until} onChange={e => setVehModal({ ...vehModal, insurance_until: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-reg">Registration until</label>
                <input id="fl-v-reg" className="input" type="date" value={vehModal.registration_until} onChange={e => setVehModal({ ...vehModal, registration_until: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-perm">Permit until</label>
                <input id="fl-v-perm" className="input" type="date" value={vehModal.permit_until} onChange={e => setVehModal({ ...vehModal, permit_until: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-severy">Service every (km)</label>
                <input id="fl-v-severy" className="input" type="number" min="0" value={vehModal.service_every_km} onChange={e => setVehModal({ ...vehModal, service_every_km: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-slastkm">Last service (km)</label>
                <input id="fl-v-slastkm" className="input" type="number" min="0" value={vehModal.last_service_km} onChange={e => setVehModal({ ...vehModal, last_service_km: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-slaston">Last service date</label>
                <input id="fl-v-slaston" className="input" type="date" value={vehModal.last_service_on} onChange={e => setVehModal({ ...vehModal, last_service_on: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-ddrv">Default driver</label>
                <select id="fl-v-ddrv" className="input" value={vehModal.default_driver} onChange={e => setVehModal({ ...vehModal, default_driver: e.target.value })}>
                  <option value="">— None —</option>
                  {drivers.map(d => <option key={d.username} value={d.username}>{d.name || d.username}</option>)}
                </select>
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-v-trac">Traccar GPS ID</label>
                <input id="fl-v-trac" className="input" value={vehModal.traccar_id} onChange={e => setVehModal({ ...vehModal, traccar_id: e.target.value })} />
              </div>
            </div>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-v-notes">Notes</label>
              <textarea id="fl-v-notes" className="input" rows={2} value={vehModal.notes} onChange={e => setVehModal({ ...vehModal, notes: e.target.value })} />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setVehModal(null)} disabled={vehBusy}>Cancel</button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={vehBusy}>
                <Icon name="check" size={16} />
                <span>{vehBusy ? "Saving…" : "Save vehicle"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Desk Modal: Create / Edit Driver ── */}
      {drvModal && (
        <Modal
          title={drvModal.isNew ? "Add driver" : `Edit driver · ${drvModal.name || drvModal.username}`}
          width={560}
          onClose={() => !drvBusy && setDrvModal(null)}
        >
          <form onSubmit={saveDrvModal} className="fl-form">
            {drvFormErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{drvFormErr}</span>
              </div>
            )}
            <div className="fl-field">
              <span className="fl-field-lbl">Account (username) *</span>
              <WfPersonPicker
                value={drvModal.username}
                placeholder="Search AD account…"
                onChange={(u, n) =>
                  setDrvModal(prev =>
                    prev
                      ? { ...prev, username: u, name: prev.name || n || "" }
                      : prev,
                  )
                }
              />
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-name">Full name</label>
                <input id="fl-d-name" className="input" value={drvModal.name} onChange={e => setDrvModal({ ...drvModal, name: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-phone">Phone</label>
                <input id="fl-d-phone" className="input" type="tel" value={drvModal.phone} onChange={e => setDrvModal({ ...drvModal, phone: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-lic">Licence no</label>
                <input id="fl-d-lic" className="input" value={drvModal.licence_no} onChange={e => setDrvModal({ ...drvModal, licence_no: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-cls">Licence class</label>
                <input id="fl-d-cls" className="input" placeholder="e.g. Light / Heavy / Bus" value={drvModal.licence_class} onChange={e => setDrvModal({ ...drvModal, licence_class: e.target.value })} />
              </div>
            </div>

            <div className="fl-form-2">
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-exp">Licence expiry</label>
                <input id="fl-d-exp" className="input" type="date" value={drvModal.licence_until} onChange={e => setDrvModal({ ...drvModal, licence_until: e.target.value })} />
              </div>
              <div className="fl-field">
                <label className="fl-field-lbl" htmlFor="fl-d-site">Site</label>
                <input id="fl-d-site" className="input" value={drvModal.site} onChange={e => setDrvModal({ ...drvModal, site: e.target.value })} />
              </div>
            </div>

            <label className="wf-check" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={drvModal.active} onChange={e => setDrvModal({ ...drvModal, active: e.target.checked })} />
              <span>Active driver</span>
            </label>

            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-d-notes">Notes</label>
              <textarea id="fl-d-notes" className="input" rows={2} value={drvModal.notes} onChange={e => setDrvModal({ ...drvModal, notes: e.target.value })} />
            </div>

            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setDrvModal(null)} disabled={drvBusy}>Cancel</button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={drvBusy}>
                <Icon name="check" size={16} />
                <span>{drvBusy ? "Saving…" : "Save driver"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Desk Modal: Update Defect ── */}
      {defModal && (
        <Modal
          title={`Update defect · ${defModal.item.vehicle || `#${defModal.item.vehicle_id}`}`}
          width={500}
          onClose={() => !defModalBusy && setDefModal(null)}
        >
          <form onSubmit={saveDefModal} className="fl-form">
            {defModalErr && (
              <div className="fl-alert" role="alert">
                <Icon name="danger" size={18} />
                <span>{defModalErr}</span>
              </div>
            )}
            <div style={{ fontWeight: 650 }}>{defModal.item.title}</div>
            <div className="fl-field">
              <span className="fl-field-lbl">Status</span>
              <div className="fl-seg" role="group" aria-label="Defect status">
                {(["open", "in_repair", "fixed"] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    className={`fl-seg-btn${defModal.status === st ? ` on ${st === "fixed" ? "ok" : st === "in_repair" ? "warn" : "crit"}` : ""}`}
                    onClick={() => setDefModal({ ...defModal, status: st })}
                  >
                    {STATUS_LABEL[st]}
                  </button>
                ))}
              </div>
            </div>
            <div className="fl-field">
              <label className="fl-field-lbl" htmlFor="fl-dm-cost">Repair cost</label>
              <input
                id="fl-dm-cost"
                className="input"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="Optional"
                value={defModal.cost}
                onChange={e => setDefModal({ ...defModal, cost: e.target.value })}
              />
            </div>
            {defModal.status === "fixed" && (
              <label className="wf-check" style={{ minHeight: 44 }}>
                <input
                  type="checkbox"
                  checked={defModal.service}
                  onChange={e => setDefModal({ ...defModal, service: e.target.checked })}
                />
                <span>Repair included a full vehicle service (resets service km &amp; date)</span>
              </label>
            )}
            <div className="row-flex" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn fl-btn-md" onClick={() => setDefModal(null)} disabled={defModalBusy}>Cancel</button>
              <button type="submit" className="btn primary fl-btn-lg" disabled={defModalBusy}>
                <Icon name="check" size={16} />
                <span>{defModalBusy ? "Saving…" : "Save update"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
