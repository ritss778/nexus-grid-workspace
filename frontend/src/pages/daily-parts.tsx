import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { useApp } from "../store";

export interface SafetyItem {
  id: string | number;
  source: "shift" | "form";
  day: string;
  kind: "near_miss" | "incident";
  place: string;
  text: string;
  by: string;
  status: string;
  to: string;
}

export interface SafetyData {
  items: SafetyItem[];
  months: { month: string; near_miss: number; incident: number }[];
  counts: { near_miss: number; incident: number };
  days_without_incident: number | null;
  has_reports: boolean;
  days: number;
}

export interface CostsData {
  base: string;
  fleet: boolean;
  travel: boolean;
  months: { month: string; fuel: number; repairs: number; travel: number }[];
  vehicles: {
    plate: string;
    name: string;
    cost: number;
    km: number;
    litres: number;
    per_km: number | null;
    per_100km: number | null;
  }[];
  missing_rates: { currency: string; amount: number }[];
}

interface RateCurrency {
  fixed?: boolean;
  code: string;
  name: string;
  rate: number | null;
}

interface RatesResponse {
  base: string;
  currencies: RateCurrency[];
  live_at?: string;
  set_by: string | null;
  set_at: string | null;
  can_edit: boolean;
}

const INVERT_CODES = new Set(["GNF", "XOF", "INR"]);

function fmtMoney(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function fmtRateNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return "—";
  if (v >= 100) return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (v >= 1) return v.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return v.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function shortMonth(m: string): string {
  const parts = m.split("-");
  if (parts.length !== 2) return m;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  if (Number.isNaN(d.getTime())) return m;
  return d.toLocaleDateString(undefined, { month: "short" });
}

// ------------------------------------------------------------------ Safety tab
export function SafetyTab() {
  const [data, setData] = useState<SafetyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "incident" | "near_miss">("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.get<SafetyData>("/api/daily/safety?days=180");
      setData(d);
      setErr("");
    } catch (e) {
      setErr((e as Error).message || "Could not load safety reports.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) return <Skeleton cards={3} />;
  if (err && !data) {
    return (
      <EmptyState
        icon="alert"
        title="Could not load safety"
        hint={err}
        action={<button type="button" className="do-btn primary" onClick={() => void load()}>Try again</button>}
      />
    );
  }
  if (!data) return null;

  const filtered = data.items.filter(it => kindFilter === "all" || it.kind === kindFilter);
  const maxMonth = Math.max(1, ...data.months.map(m => m.near_miss + m.incident));
  const summaryText = data.months.length
    ? `Safety by month: ${data.months.map(m => `${shortMonth(m.month)} ${m.incident} incidents, ${m.near_miss} near misses`).join("; ")}.`
    : "No monthly safety data.";

  let heroHeadline = "";
  let heroSub = "";
  if (!data.has_reports) {
    heroHeadline = "—";
    heroSub = "No shift reports yet, so nothing can be said.";
  } else if (data.days_without_incident == null) {
    heroHeadline = `No incident in the last ${data.days || 180} days`;
    heroSub = `${data.counts.near_miss} near miss${data.counts.near_miss === 1 ? "" : "es"} recorded.`;
  } else {
    heroHeadline = `${data.days_without_incident} day${data.days_without_incident === 1 ? "" : "s"} without an incident`;
    heroSub = `${data.counts.incident} incident${data.counts.incident === 1 ? "" : "s"} · ${data.counts.near_miss} near miss${data.counts.near_miss === 1 ? "" : "es"} in the last ${data.days || 180} days.`;
  }

  return (
    <div className="do-page">
      <section className="do-hero" aria-label="Safety summary">
        <div>
          <p className="do-hero-num">{heroHeadline}</p>
          <p className="do-hero-sub">{heroSub}</p>
        </div>
        <div className="do-actions">
          <Link to="/requests?new=safety_incident" className="do-link-btn crit">
            <Icon name="alert" size={14} />
            <span>Report an incident</span>
          </Link>
          <Link to="/shift" className="do-link-btn">
            <Icon name="clipboard" size={14} />
            <span>Shift reports</span>
          </Link>
        </div>
      </section>

      {data.months.length > 0 && (
        <section className="do-card">
          <div className="do-card-h">
            <h2>By month</h2>
            <div className="do-legend">
              <span className="do-legend-item">
                <i className="do-swatch" style={{ background: "var(--st-crit)" }} aria-hidden="true" />
                <span>Incidents ({data.counts.incident})</span>
              </span>
              <span className="do-legend-item">
                <i className="do-swatch" style={{ background: "var(--st-warn)" }} aria-hidden="true" />
                <span>Near misses ({data.counts.near_miss})</span>
              </span>
            </div>
          </div>
          <div className="do-chart-wrap">
            <svg
              className="do-chart-svg"
              viewBox={`0 0 ${Math.max(320, data.months.length * 64)} 150`}
              role="img"
              aria-label={summaryText}
            >
              {data.months.map((m, i) => {
                const slot = Math.max(320, data.months.length * 64) / data.months.length;
                const bw = Math.min(34, slot * 0.56);
                const x = i * slot + (slot - bw) / 2;
                const hInc = (m.incident / maxMonth) * 96;
                const hNear = (m.near_miss / maxMonth) * 96;
                const baseY = 118;
                const total = m.incident + m.near_miss;
                return (
                  <g key={m.month}>
                    <rect x={x} y={baseY - hInc} width={bw} height={hInc} rx="3" fill="var(--st-crit)" />
                    <rect x={x} y={baseY - hInc - hNear} width={bw} height={hNear} rx="3" fill="var(--st-warn)" />
                    <text x={x + bw / 2} y={baseY - hInc - hNear - 6} textAnchor="middle" fill="var(--st-muted)" fontSize="11">
                      {total}
                    </text>
                    <text x={x + bw / 2} y="138" textAnchor="middle" fill="var(--st-muted)" fontSize="11.5">
                      {shortMonth(m.month)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>
      )}

      <section className="do-card">
        <div className="do-card-h">
          <h2>Reports</h2>
          <div className="do-chips" role="group" aria-label="Filter safety reports">
            <button type="button" className={`do-chip${kindFilter === "all" ? " on" : ""}`} onClick={() => setKindFilter("all")}>
              All <span className="do-chip-n">{data.items.length}</span>
            </button>
            <button type="button" className={`do-chip${kindFilter === "incident" ? " on" : ""}`} onClick={() => setKindFilter("incident")}>
              Incidents <span className="do-chip-n">{data.counts.incident}</span>
            </button>
            <button type="button" className={`do-chip${kindFilter === "near_miss" ? " on" : ""}`} onClick={() => setKindFilter("near_miss")}>
              Near misses <span className="do-chip-n">{data.counts.near_miss}</span>
            </button>
          </div>
        </div>
        {filtered.length === 0 ? (
          <EmptyState icon="circle-check" title="Nothing to show here." />
        ) : (
          <ul className="do-list">
            {filtered.map(it => (
              <li key={`${it.source}-${it.id}`} className="do-item">
                <div className="do-item-top">
                  <span className={`do-pill ${it.kind === "incident" ? "crit" : "warn"}`}>
                    <Icon name={it.kind === "incident" ? "danger" : "alert"} size={12} />
                    <span>{it.kind === "incident" ? "Incident" : "Near miss"}</span>
                  </span>
                  <span className="do-item-meta">
                    <span>{it.day || "—"}</span>
                    <span>{it.source === "shift" ? "Shift report" : "Form"}</span>
                    {it.status && <span className="do-pill">{it.status}</span>}
                  </span>
                </div>
                <p className="do-item-text">{it.text || "—"}</p>
                <div className="do-item-meta">
                  <span>{it.place || "—"}</span>
                  <span>By {it.by || "—"}</span>
                  {it.to && (
                    <Link to={it.to} style={{ color: "var(--st-accent)", fontWeight: 600 }}>
                      Open
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Rates modal
function RatesModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp();
  const [info, setInfo] = useState<RatesResponse | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    api.get<RatesResponse>("/api/daily/rates")
      .then(d => {
        if (!alive) return;
        setInfo(d);
        const init: Record<string, string> = {};
        for (const c of d.currencies || []) {
          if (c.rate == null || c.rate <= 0) {
            init[c.code] = "";
          } else if (INVERT_CODES.has(c.code)) {
            init[c.code] = String(Number((1 / c.rate).toFixed(4)));
          } else {
            init[c.code] = String(Number(c.rate.toFixed(6)));
          }
        }
        setInputs(init);
        setErr("");
      })
      .catch(e => {
        if (!alive) return;
        setErr((e as Error).message || "Could not load exchange rates.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, []);

  const save = async () => {
    if (!info) return;
    setSaving(true);
    setErr("");
    try {
      const rates: Record<string, number | null> = {};
      for (const c of info.currencies) {
        if (c.code === info.base) continue;
        const raw = (inputs[c.code] || "").trim();
        if (!raw) {
          rates[c.code] = null;
          continue;
        }
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) {
          setErr(`Enter a valid rate for ${c.code}.`);
          setSaving(false);
          return;
        }
        rates[c.code] = INVERT_CODES.has(c.code) ? 1 / n : n;
      }
      await api.put("/api/daily/rates", { rates });
      toast("Exchange rates saved.");
      onSaved();
      onClose();
    } catch (e) {
      setErr((e as Error).message || "Could not save exchange rates.");
    } finally {
      setSaving(false);
    }
  };

  const base = info?.base || "AED";

  return (
    <Modal
      title="Exchange rates"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="do-btn" onClick={onClose} disabled={saving}>Close</button>
          {info?.can_edit && (
            <button type="button" className="do-btn primary" onClick={() => void save()} disabled={saving || loading}>
              {saving ? "Saving…" : "Save rates"}
            </button>
          )}
        </>
      }
    >
      {loading ? (
        <Skeleton rows={4} />
      ) : err && !info ? (
        <p className="do-muted" style={{ color: "var(--st-crit)" }}>{err}</p>
      ) : info ? (
        <div className="do-rate-list">
          {!info.can_edit && (
            <p className="do-muted" style={{ margin: 0 }}>Read-only. Ask an administrator to update exchange rates.</p>
          )}
          {info.live_at && (
            <p className="do-muted" style={{ margin: 0 }}>
              Live rates, checked twice a day. Last update {new Date(info.live_at).toLocaleString()}.
              {info.can_edit && " Type your own value to fix a rate; clear the field to follow the market again."}
            </p>
          )}
          {err && <p className="do-muted" style={{ margin: 0, color: "var(--st-crit)" }}>{err}</p>}
          {info.currencies.filter(c => c.code !== base).map(c => {
            const inverted = INVERT_CODES.has(c.code);
            const raw = (inputs[c.code] || "").trim();
            const n = raw ? Number(raw) : NaN;
            const valid = Number.isFinite(n) && n > 0;
            const directRate = valid ? (inverted ? 1 / n : n) : null;
            const perBase = valid ? (inverted ? n : 1 / n) : null;
            return (
              <div key={c.code} className="do-rate-row">
                <div className="do-rate-line">
                  <label htmlFor={`rate-${c.code}`} style={{ fontWeight: 600 }}>
                    {inverted ? `1 ${base} =` : `1 ${c.code} =`}
                  </label>
                  <input
                    id={`rate-${c.code}`}
                    className="do-rate-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    disabled={!info.can_edit}
                    value={inputs[c.code] ?? ""}
                    onChange={e => setInputs(prev => ({ ...prev, [c.code]: e.target.value }))}
                    placeholder="—"
                  />
                  <span>{inverted ? c.code : base}</span>
                </div>
                <div className="do-rate-equiv">
                  {c.name || c.code}{info.live_at ? (c.fixed ? " · fixed by an administrator" : " · live") : ""}
                  {directRate != null && perBase != null && (
                    <> · 1 {c.code} = {fmtRateNum(directRate)} {base} · 1 {base} = {fmtRateNum(perBase)} {c.code}</>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </Modal>
  );
}

// ------------------------------------------------------------------ Costs tab
export function CostsTab({ data, loading, err, onReload }: { data: CostsData | null; loading: boolean; err: string; onReload: () => void }) {
  const [ratesOpen, setRatesOpen] = useState(false);

  if (loading && !data) return <Skeleton cards={3} />;
  if (err && !data) {
    return (
      <EmptyState
        icon="alert"
        title="Could not load costs"
        hint={err}
        action={<button type="button" className="do-btn primary" onClick={onReload}>Try again</button>}
      />
    );
  }
  if (!data) return null;

  const base = data.base || "AED";
  const maxTotal = Math.max(1, ...data.months.map(m => m.fuel + m.repairs + m.travel));
  const summaryText = data.months.length
    ? `Costs in ${base} by month: ${data.months.map(m => `${shortMonth(m.month)} fuel ${fmtMoney(m.fuel)}, repairs ${fmtMoney(m.repairs)}, travel ${fmtMoney(m.travel)}`).join("; ")}.`
    : "No monthly cost data.";

  const missingText = data.missing_rates.length > 0
    ? data.missing_rates.map(mr => `${fmtMoney(mr.amount)} ${mr.currency}`).join(", ")
    : "";

  return (
    <div className="do-page">
      {missingText && (
        <div className="do-banner warn" role="status">
          <div className="do-banner-msg">
            <Icon name="alert" size={16} />
            <span>Not included, because no exchange rate is set: {missingText}.</span>
          </div>
          <button type="button" className="do-btn primary" onClick={() => setRatesOpen(true)}>
            Set rates
          </button>
        </div>
      )}

      <section className="do-card">
        <div className="do-card-h">
          <h2>Monthly costs ({base})</h2>
          <div className="do-actions">
            <div className="do-legend">
              <span className="do-legend-item">
                <i className="do-swatch" style={{ background: "var(--st-accent)" }} aria-hidden="true" />
                <span>Fuel</span>
              </span>
              <span className="do-legend-item">
                <i className="do-swatch" style={{ background: "var(--st-warn)" }} aria-hidden="true" />
                <span>Repairs</span>
              </span>
              <span className="do-legend-item">
                <i className="do-swatch" style={{ background: "var(--st-ok)" }} aria-hidden="true" />
                <span>Travel</span>
              </span>
            </div>
            {!missingText && (
              <button type="button" className="do-btn" onClick={() => setRatesOpen(true)}>
                Exchange rates
              </button>
            )}
          </div>
        </div>

        {data.months.length === 0 ? (
          <EmptyState icon="chart" title="No cost records yet." />
        ) : (
          <>
            <div className="do-chart-wrap">
              <svg
                className="do-chart-svg"
                viewBox={`0 0 ${Math.max(320, data.months.length * 72)} 170`}
                role="img"
                aria-label={summaryText}
              >
                {data.months.map((m, i) => {
                  const slot = Math.max(320, data.months.length * 72) / data.months.length;
                  const bw = Math.min(38, slot * 0.56);
                  const x = i * slot + (slot - bw) / 2;
                  const hFuel = (m.fuel / maxTotal) * 112;
                  const hRep = (m.repairs / maxTotal) * 112;
                  const hTrav = (m.travel / maxTotal) * 112;
                  const baseY = 136;
                  const total = m.fuel + m.repairs + m.travel;
                  return (
                    <g key={m.month}>
                      <rect x={x} y={baseY - hFuel} width={bw} height={hFuel} fill="var(--st-accent)" />
                      <rect x={x} y={baseY - hFuel - hRep} width={bw} height={hRep} fill="var(--st-warn)" />
                      <rect x={x} y={baseY - hFuel - hRep - hTrav} width={bw} height={hTrav} rx="3" fill="var(--st-ok)" />
                      <text x={x + bw / 2} y={baseY - hFuel - hRep - hTrav - 6} textAnchor="middle" fill="var(--st-muted)" fontSize="10.5">
                        {total > 0 ? Math.round(total).toLocaleString() : "0"}
                      </text>
                      <text x={x + bw / 2} y="156" textAnchor="middle" fill="var(--st-muted)" fontSize="11.5">
                        {shortMonth(m.month)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="do-table-wrap">
              <table className="do-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="num">Fuel ({base})</th>
                    <th className="num">Repairs ({base})</th>
                    <th className="num">Travel ({base})</th>
                    <th className="num">Total ({base})</th>
                  </tr>
                </thead>
                <tbody>
                  {data.months.map(m => (
                    <tr key={m.month}>
                      <td>{m.month}</td>
                      <td className="num">{fmtMoney(m.fuel)}</td>
                      <td className="num">{fmtMoney(m.repairs)}</td>
                      <td className="num">{fmtMoney(m.travel)}</td>
                      <td className="num"><b>{fmtMoney(m.fuel + m.repairs + m.travel)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {data.vehicles.length > 0 && (
        <section className="do-card">
          <div className="do-card-h">
            <h2>Vehicles</h2>
          </div>
          <div className="do-table-wrap do-veh-table-wrap">
            <table className="do-table">
              <thead>
                <tr>
                  <th>Vehicle</th>
                  <th className="num">Cost ({base})</th>
                  <th className="num">Distance (km)</th>
                  <th className="num">Fuel (L)</th>
                  <th className="num">Per km ({base})</th>
                  <th className="num">L / 100 km</th>
                </tr>
              </thead>
              <tbody>
                {data.vehicles.map(v => (
                  <tr key={v.plate}>
                    <td>
                      <b>{v.plate}</b>
                      {v.name && <div className="do-muted">{v.name}</div>}
                    </td>
                    <td className="num">{fmtMoney(v.cost)}</td>
                    <td className="num">{fmtMoney(v.km)}</td>
                    <td className="num">{fmtMoney(v.litres)}</td>
                    <td className="num">{v.per_km == null ? "—" : fmtMoney(v.per_km)}</td>
                    <td className="num">{v.per_100km == null ? "—" : fmtMoney(v.per_100km)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="do-veh-cards">
            {data.vehicles.map(v => (
              <div key={v.plate} className="do-item">
                <div className="do-item-top">
                  <b>{v.plate}</b>
                  <b className="do-ext">{fmtMoney(v.cost)} {base}</b>
                </div>
                {v.name && <div className="do-muted">{v.name}</div>}
                <div className="do-item-meta">
                  <span>{fmtMoney(v.km)} km</span>
                  <span>{fmtMoney(v.litres)} L</span>
                  <span>{v.per_km == null ? "—" : `${fmtMoney(v.per_km)} ${base}/km`}</span>
                  <span>{v.per_100km == null ? "—" : `${fmtMoney(v.per_100km)} L/100km`}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {ratesOpen && <RatesModal onClose={() => setRatesOpen(false)} onSaved={onReload} />}
    </div>
  );
}

// ------------------------------------------------------------------ Admin: Phone lines
interface AdminLineItem {
  ext: string;
  label: string;
  online: boolean;
  username: string;
  name: string;
  division: string;
  suggestion?: string;
}

interface AdminLinesData {
  items: AdminLineItem[];
  given: number;
  suggested: number;
}

interface LineFailure {
  ext: string;
  error: string;
}

export function PhoneLinesAdmin({ onChanged }: { onChanged: () => void }) {
  const { toast } = useApp();
  const [data, setData] = useState<AdminLinesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<AdminLineItem | null>(null);
  const [editUser, setEditUser] = useState("");
  const [saving, setSaving] = useState(false);
  const [editErr, setEditErr] = useState("");
  const [creating, setCreating] = useState(false);
  const [writingAd, setWritingAd] = useState(false);
  const [failures, setFailures] = useState<LineFailure[]>([]);
  const [adLocked, setAdLocked] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.get<AdminLinesData>("/api/phone/lines");
      setData(d);
      setErr("");
    } catch (e) {
      setErr((e as Error).message || "Could not load phone lines.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const term = q.trim().toLowerCase();
    return data.items.filter(it =>
      !term || `${it.ext} ${it.label} ${it.name} ${it.username} ${it.division}`.toLowerCase().includes(term)
    );
  }, [data, q]);

  const openEdit = (it: AdminLineItem) => {
    setEditing(it);
    setEditUser(it.username || "");
    setEditErr("");
  };

  const saveEdit = async (usernameOverride?: string) => {
    if (!editing) return;
    setSaving(true);
    setEditErr("");
    const username = usernameOverride !== undefined ? usernameOverride : editUser.trim();
    try {
      await api.put("/api/phone/lines", { ext: editing.ext, username });
      toast(username ? `Line ${editing.ext} assigned to ${username}.` : `Line ${editing.ext} unassigned.`);
      setEditing(null);
      await load();
      onChanged();
    } catch (e) {
      setEditErr((e as Error).message || "Could not update phone line.");
    } finally {
      setSaving(false);
    }
  };

  const createMissing = async () => {
    setCreating(true);
    setFailures([]);
    try {
      const res = await api.post<{ made: number; failed: LineFailure[]; off?: number; running?: boolean }>("/api/phone/lines/create");
      if (res.running) {
        toast("Creating lines is already running.");
      } else {
        toast(`Created ${res.made ?? 0} line${res.made === 1 ? "" : "s"}${res.failed?.length ? `, ${res.failed.length} failed` : ""}.`);
      }
      if (Array.isArray(res.failed) && res.failed.length > 0) setFailures(res.failed);
      await load();
      onChanged();
    } catch (e) {
      toast((e as Error).message || "Could not create missing lines.");
    } finally {
      setCreating(false);
    }
  };

  const writeAd = async () => {
    const ok = await uiConfirm({
      title: "Write numbers to Active Directory",
      text: "This writes each person's number into the IP phone field in Active Directory. Nothing else is changed.",
      confirmLabel: "Write numbers",
    });
    if (!ok) return;
    setWritingAd(true);
    setAdLocked(false);
    setFailures([]);
    try {
      const res = await api.post<{ done: number; failed: LineFailure[] }>("/api/phone/lines/ad");
      toast(`Updated ${res.done ?? 0} account${res.done === 1 ? "" : "s"}${res.failed?.length ? `, ${res.failed.length} failed` : ""}.`);
      if (Array.isArray(res.failed) && res.failed.length > 0) setFailures(res.failed);
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) {
        setAdLocked(true);
        toast("Unlock the consoles first, then try again.");
      } else {
        toast((e as Error).message || "Could not write numbers to Active Directory.");
      }
    } finally {
      setWritingAd(false);
    }
  };

  return (
    <section className="do-card" aria-label="Phone lines">
      <div className="do-card-h">
        <div>
          <h2>Phone lines</h2>
          {data && (
            <p className="do-muted" style={{ margin: "2px 0 0" }}>
              {data.items.length} line{data.items.length === 1 ? "" : "s"} · {data.given} assigned
            </p>
          )}
        </div>
        <div className="do-actions">
          <button type="button" className="do-btn" disabled={creating} onClick={() => void createMissing()}>
            <Icon name="plus" size={14} />
            <span>{creating ? "Creating…" : "Create missing lines"}</span>
          </button>
          <button type="button" className="do-btn primary" disabled={writingAd} onClick={() => void writeAd()}>
            <Icon name="upload" size={14} />
            <span>{writingAd ? "Writing…" : "Write numbers to Active Directory"}</span>
          </button>
        </div>
      </div>

      {adLocked && (
        <div className="do-banner warn" role="status">
          <div className="do-banner-msg">
            <Icon name="lock" size={16} />
            <span>
              Unlock the consoles first, then try again.{" "}
              <Link to="/consoles" style={{ color: "var(--st-accent)", fontWeight: 700 }}>Open consoles</Link>
            </span>
          </div>
        </div>
      )}

      {failures.length > 0 && (
        <div className="do-banner warn" role="alert">
          <div className="do-fail-list">
            <b>Some items failed:</b>
            <ul>
              {failures.map((f, i) => (
                <li key={`${f.ext}-${i}`}>
                  <span className="do-ext">{f.ext || "—"}</span>: {f.error || "Unknown error"}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <SearchBar value={q} onChange={setQ} placeholder="Search line, person, division…" hint="" className="do-search" />

      {loading && !data ? (
        <Skeleton rows={5} />
      ) : err && !data ? (
        <EmptyState
          icon="alert"
          title="Could not load phone lines"
          hint={err}
          action={<button type="button" className="do-btn primary" onClick={() => void load()}>Try again</button>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState icon="phone" title="No phone lines match your search." />
      ) : (
        <>
          <div className="do-table-wrap do-lines-table-wrap">
            <table className="do-table">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Person</th>
                  <th>Division</th>
                  <th>Status</th>
                  <th className="num">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(it => (
                  <tr key={it.ext}>
                    <td className="do-ext">{it.ext}</td>
                    <td>
                      {it.name || it.username || "—"}
                      {it.name && it.username && <div className="do-muted">{it.username}</div>}
                    </td>
                    <td>{it.division || "—"}</td>
                    <td>
                      <span className={`do-state ${it.online ? "free" : "offline"}`}>
                        <i className="do-dot" aria-hidden="true" />
                        <span>{it.online ? "Signed in" : "Not signed in"}</span>
                      </span>
                    </td>
                    <td className="num">
                      <button type="button" className="do-btn" onClick={() => openEdit(it)}>
                        Change
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="do-lines-cards">
            {filtered.map(it => (
              <div key={it.ext} className="do-item">
                <div className="do-item-top">
                  <span className="do-ext">{it.ext}</span>
                  <span className={`do-state ${it.online ? "free" : "offline"}`}>
                    <i className="do-dot" aria-hidden="true" />
                    <span>{it.online ? "Signed in" : "Not signed in"}</span>
                  </span>
                </div>
                <div className="do-phone-who">
                  <b>{it.name || it.username || "—"}</b>
                  <small>{it.division || "—"}</small>
                </div>
                <div>
                  <button type="button" className="do-btn" onClick={() => openEdit(it)}>
                    Change
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {editing && (
        <Modal
          title={`Line ${editing.ext}`}
          onClose={() => setEditing(null)}
          width={440}
          footer={
            <>
              <button type="button" className="do-btn" disabled={saving} onClick={() => void saveEdit("")}>
                No one
              </button>
              <button type="button" className="do-btn" disabled={saving} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="button" className="do-btn primary" disabled={saving} onClick={() => void saveEdit()}>
                {saving ? "Saving…" : "Save"}
              </button>
            </>
          }
        >
          <form
            className="do-rate-list"
            onSubmit={e => {
              e.preventDefault();
              void saveEdit();
            }}
          >
            <label htmlFor="do-line-user" className="do-muted">
              Username (leave empty or choose &ldquo;No one&rdquo; to remove)
            </label>
            <input
              id="do-line-user"
              className="do-rate-input"
              style={{ width: "100%" }}
              type="text"
              autoFocus
              value={editUser}
              onChange={e => setEditUser(e.target.value)}
              placeholder="e.g. jsmith"
            />
            {editErr && <p className="do-muted" style={{ margin: 0, color: "var(--st-crit)" }}>{editErr}</p>}
          </form>
        </Modal>
      )}
    </section>
  );
}
