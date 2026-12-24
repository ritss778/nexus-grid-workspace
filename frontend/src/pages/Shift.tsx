import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { fmt, Icon } from "../components/bits";
import { KpiStrip, PageHeader, Skeleton } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import "../next/fleet.css";
import { useApp } from "../store";

type SafetyLevel = "ok" | "near_miss" | "incident";

interface ShiftLogItem {
  id: number;
  day: string | null;
  site: string;
  area: string;
  shift: string;
  author: string;
  author_name: string;
  summary: string;
  issues: string;
  safety: SafetyLevel | string;
  safety_note: string;
  numbers: Record<string, string | number>;
  staff_present: number | null;
  handed_to: string;
  acked_at: string | null;
  at: string | null;
}

interface ShiftLogsResp {
  items: ShiftLogItem[];
  sites: string[];
  areas: string[];
  to_ack: ShiftLogItem[];
}

interface ShiftSummarySite {
  site: string;
  logs: number;
  near_miss: number;
  incident: number;
  numbers: Record<string, number>;
}

interface ShiftSummaryResp {
  days: number;
  safety: { ok: number; near_miss: number; incident: number; [k: string]: number };
  sites: ShiftSummarySite[];
  days_without_incident: number;
}

interface NumberRow {
  id: string;
  key: string;
  value: string;
}

let numRowSeq = 0;
const makeNumRow = (key = "", value = ""): NumberRow => ({
  id: `nr-${++numRowSeq}`,
  key,
  value,
});

const SHIFTS = ["A", "B", "C", "Day", "Night"];
const STORAGE_KEYS = "nexus-shift-number-keys";

const SAFETY_LABEL: Record<string, string> = {
  ok: "Safe / OK",
  near_miss: "Near miss",
  incident: "Incident",
};

function fmtShiftTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function siteAreaKey(site: string, area: string): string {
  return `${site.trim().toLowerCase()}::${area.trim().toLowerCase()}`;
}

function loadRememberedKeys(site: string, area: string): string[] {
  if (!site.trim()) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS) || "{}");
    const list = raw?.[siteAreaKey(site, area)];
    return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function saveRememberedKeys(site: string, area: string, keys: string[]) {
  if (!site.trim()) return;
  const clean = keys.map(k => k.trim()).filter(Boolean);
  if (clean.length === 0) return;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS) || "{}");
    const next = raw && typeof raw === "object" ? raw : {};
    next[siteAreaKey(site, area)] = clean;
    localStorage.setItem(STORAGE_KEYS, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

export default function Shift() {
  const { toast } = useApp();

  const [tab, setTab] = useState<"logs" | "summary">("logs");

  // Logs & filter state
  const [fSite, setFSite] = useState("");
  const [fArea, setFArea] = useState("");
  const [fDays, setFDays] = useState(14);
  const [fMine, setFMine] = useState(false);

  const [logs, setLogs] = useState<ShiftLogItem[]>([]);
  const [sites, setSites] = useState<string[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [toAck, setToAck] = useState<ShiftLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsErr, setLogsErr] = useState("");
  const [ackBusyId, setAckBusyId] = useState<number | null>(null);

  // Summary state
  const [sumDays, setSumDays] = useState(30);
  const [summary, setSummary] = useState<ShiftSummaryResp | null>(null);
  const [sumLoading, setSumLoading] = useState(false);
  const [sumErr, setSumErr] = useState("");

  // Handover form state
  const [siteSelect, setSiteSelect] = useState("");
  const [customSite, setCustomSite] = useState("");
  const [area, setArea] = useState("");
  const [shift, setShift] = useState("Day");
  const [summaryText, setSummaryText] = useState("");
  const [issues, setIssues] = useState("");
  const [safety, setSafety] = useState<SafetyLevel>("ok");
  const [safetyNote, setSafetyNote] = useState("");
  const [numRows, setNumRows] = useState<NumberRow[]>(() => [makeNumRow()]);
  const logsReqRef = useRef(0);
  const sumReqRef = useRef(0);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const [staffPresent, setStaffPresent] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [formErr, setFormErr] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(true);

  const activeSite = useMemo(() => {
    if (sites.length === 0 || siteSelect === "__custom__") return customSite.trim();
    return siteSelect.trim();
  }, [sites.length, siteSelect, customSite]);

  // Remembered production number keys per site + area
  useEffect(() => {
    if (!activeSite) return;
    const saved = loadRememberedKeys(activeSite, area);
    setNumRows(prev => {
      const hasAnyValue = prev.some(r => r.value.trim() !== "");
      if (hasAnyValue) return prev;
      if (saved.length > 0) return saved.map(k => makeNumRow(k, ""));
      return prev.some(r => r.key.trim() !== "") ? prev : [makeNumRow()];
    });
  }, [activeSite, area]);

  const loadLogs = useCallback(async () => {
    const req = ++logsReqRef.current;
    setLogsLoading(true);
    try {
      const qs = new URLSearchParams({ days: String(fDays) });
      if (fSite) qs.set("site", fSite);
      if (fArea) qs.set("area", fArea);
      if (fMine) qs.set("mine", "true");
      const res = await api.get<ShiftLogsResp>(`/api/shift/logs?${qs.toString()}`);
      if (!aliveRef.current || req !== logsReqRef.current) return;
      const nextSites = Array.isArray(res?.sites) ? res.sites : [];
      setLogs(Array.isArray(res?.items) ? res.items : []);
      setSites(nextSites);
      setAreas(Array.isArray(res?.areas) ? res.areas : []);
      setToAck(Array.isArray(res?.to_ack) ? res.to_ack : []);
      setSiteSelect(prev => {
        if (prev) return prev;
        return nextSites.length > 0 ? nextSites[0] : "__custom__";
      });
      setLogsErr("");
    } catch (ex) {
      if (!aliveRef.current || req !== logsReqRef.current) return;
      setLogsErr((ex as Error).message || "Could not load shift logs.");
    } finally {
      if (aliveRef.current && req === logsReqRef.current) setLogsLoading(false);
    }
  }, [fSite, fArea, fDays, fMine]);

  const loadSummary = useCallback(async () => {
    const req = ++sumReqRef.current;
    setSumLoading(true);
    try {
      const res = await api.get<ShiftSummaryResp>(`/api/shift/summary?days=${sumDays}`);
      if (!aliveRef.current || req !== sumReqRef.current) return;
      setSummary(res);
      setSumErr("");
    } catch (ex) {
      if (!aliveRef.current || req !== sumReqRef.current) return;
      setSumErr((ex as Error).message || "Could not load summary.");
    } finally {
      if (aliveRef.current && req === sumReqRef.current) setSumLoading(false);
    }
  }, [sumDays]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (tab === "summary") void loadSummary();
  }, [tab, loadSummary]);

  const ackLog = async (id: number) => {
    if (ackBusyId !== null) return;
    const prevLogs = logs;
    const prevToAck = toAck;
    const nowIso = new Date().toISOString();
    setAckBusyId(id);
    setLogs(cur => cur.map(x => (x.id === id ? { ...x, acked_at: nowIso } : x)));
    setToAck(cur => cur.filter(x => x.id !== id));
    try {
      await api.post(`/api/shift/logs/${id}/ack`, {});
      toast("Marked as read");
      await loadLogs();
    } catch (ex) {
      setLogs(prevLogs);
      setToAck(prevToAck);
      toast((ex as Error).message || "Could not mark shift handover as read");
    } finally {
      setAckBusyId(null);
    }
  };

  const submitHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formBusy) return;
    if (!activeSite) {
      setFormErr("Enter or choose a site.");
      return;
    }
    if (summaryText.trim().length < 2) {
      setFormErr("Write a brief summary of the shift.");
      return;
    }
    if (safety !== "ok" && !safetyNote.trim()) {
      setFormErr("Describe the near miss or incident.");
      return;
    }

    const staffNum = staffPresent.trim() === "" ? null : Number(staffPresent);
    if (staffNum !== null && (!Number.isFinite(staffNum) || staffNum < 0 || staffNum > 5000)) {
      setFormErr("Staff present must be a valid number (0–5000).");
      return;
    }

    const numbers: Record<string, string | number> = {};
    const keysUsed: string[] = [];
    for (const r of numRows) {
      const k = r.key.trim();
      const v = r.value.trim();
      if (!k) continue;
      keysUsed.push(k);
      if (v === "") continue;
      const num = Number(v);
      numbers[k] = Number.isFinite(num) ? num : v;
    }

    setFormBusy(true);
    setFormErr("");
    try {
      await api.post("/api/shift/logs", {
        site: activeSite,
        area: area.trim(),
        shift,
        summary: summaryText.trim(),
        issues: issues.trim(),
        safety,
        safety_note: safetyNote.trim(),
        numbers,
        staff_present: staffNum !== null ? Math.round(staffNum) : null,
        handed_to: handedTo.trim(),
      });
      saveRememberedKeys(activeSite, area, keysUsed);
      toast("Shift handover saved");
      setSummaryText("");
      setIssues("");
      setSafety("ok");
      setSafetyNote("");
      setStaffPresent("");
      setHandedTo("");
      setNumRows(keysUsed.length > 0 ? keysUsed.map(k => makeNumRow(k, "")) : [makeNumRow()]);
      await loadLogs();
      if (tab === "summary") await loadSummary();
    } catch (ex) {
      const msg = (ex as Error).message || "Could not save shift handover.";
      setFormErr(msg);
      toast(msg);
    } finally {
      setFormBusy(false);
    }
  };

  const summaryNumberKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const s of summary?.sites || []) {
      for (const k of Object.keys(s.numbers || {})) keys.add(k);
    }
    return Array.from(keys);
  }, [summary]);

  return (
    <div className="page fl-page">
      <PageHeader
        title="Shift handover"
        sub="Hand over your shift, acknowledge incoming notes, and review safety & production"
        icon="clipboard-list"
        actions={
          <button
            type="button"
            className="btn fl-btn-md"
            onClick={() => (tab === "summary" ? void loadSummary() : void loadLogs())}
          >
            <Icon name="refresh" size={15} />
            <span>Refresh</span>
          </button>
        }
      />

      {/* Pending acknowledgements banner */}
      {toAck.length > 0 && (
        <section className="fl-ack-banner" aria-label="Handovers waiting for your acknowledgement">
          <div className="row-flex" style={{ justifyContent: "space-between" }}>
            <b style={{ fontSize: 15 }}>
              Waiting for your acknowledgement ({toAck.length})
            </b>
            <span className="fl-pill warn">Action needed</span>
          </div>
          {toAck.map(item => (
            <div key={item.id} className="fl-ack-item">
              <div style={{ flex: "1 1 260px", display: "grid", gap: 4 }}>
                <div className="row-flex" style={{ gap: 6 }}>
                  <b>{item.site}{item.area ? ` · ${item.area}` : ""}</b>
                  {item.shift && <span className="fl-pill muted">Shift {item.shift}</span>}
                  <span className={`fl-pill ${item.safety}`}>{SAFETY_LABEL[item.safety] || item.safety}</span>
                  <small className="faint">from {item.author_name || item.author} · {fmtShiftTime(item.at)}</small>
                </div>
                <div style={{ fontSize: 14 }}>{item.summary}</div>
                {item.issues && (
                  <div style={{ fontSize: 13, color: "var(--st-warn)", fontWeight: 600 }}>
                    Open issues: {item.issues}
                  </div>
                )}
                {item.safety !== "ok" && item.safety_note && (
                  <div style={{ fontSize: 13, color: "var(--st-crit)", fontWeight: 600 }}>
                    Safety: {item.safety_note}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn primary fl-btn-lg"
                disabled={ackBusyId === item.id}
                onClick={() => void ackLog(item.id)}
              >
                <Icon name="check" size={17} />
                <span>{ackBusyId === item.id ? "Saving…" : "I've read it"}</span>
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Tabs */}
      <div className="fl-tabs" role="tablist" aria-label="Shift handover views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "logs"}
          className={`fl-tab${tab === "logs" ? " on" : ""}`}
          onClick={() => setTab("logs")}
        >
          <Icon name="clipboard-list" size={16} />
          <span>Handover &amp; logs</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "summary"}
          className={`fl-tab${tab === "summary" ? " on" : ""}`}
          onClick={() => setTab("summary")}
        >
          <Icon name="chart" size={16} />
          <span>Summary</span>
        </button>
      </div>

      {tab === "logs" && (
        <div className="fl-page">
          {/* Hand over my shift form */}
          <section className="panel glass">
            <header style={{ cursor: "pointer" }} onClick={() => setFormOpen(o => !o)}>
              <h2>Hand over my shift</h2>
              <small>Site, safety, production numbers &amp; person taking over</small>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="btn sm"
                aria-expanded={formOpen}
                onClick={e => { e.stopPropagation(); setFormOpen(o => !o); }}
              >
                <Icon name={formOpen ? "chevron-down" : "chevron"} size={14} />
                <span>{formOpen ? "Hide" : "Open form"}</span>
              </button>
            </header>

            {formOpen && (
              <form onSubmit={submitHandover} className="fl-form">
                {formErr && (
                  <div className="fl-alert" role="alert">
                    <Icon name="danger" size={18} />
                    <span>{formErr}</span>
                  </div>
                )}

                <div className="fl-form-2">
                  <div className="fl-field">
                    <label className="fl-field-lbl" htmlFor="sh-site">Site *</label>
                    {sites.length > 0 ? (
                      <>
                        <select
                          id="sh-site"
                          className="input"
                          value={siteSelect}
                          onChange={e => setSiteSelect(e.target.value)}
                        >
                          {sites.map(s => <option key={s} value={s}>{s}</option>)}
                          <option value="__custom__">+ Other / new site…</option>
                        </select>
                        {siteSelect === "__custom__" && (
                          <input
                            className="input"
                            aria-label="New site name"
                            placeholder="Type site name (e.g. Plant 1)"
                            value={customSite}
                            onChange={e => setCustomSite(e.target.value)}
                          />
                        )}
                      </>
                    ) : (
                      <input
                        id="sh-site"
                        className="input"
                        placeholder="Site name (e.g. Plant 1)"
                        value={customSite}
                        onChange={e => setCustomSite(e.target.value)}
                      />
                    )}
                  </div>

                  <div className="fl-field">
                    <label className="fl-field-lbl" htmlFor="sh-area">Area / line</label>
                    <input
                      id="sh-area"
                      className="input"
                      list="sh-areas-list"
                      placeholder="e.g. Rolling mill, Packaging, Gate"
                      value={area}
                      onChange={e => setArea(e.target.value)}
                    />
                    <datalist id="sh-areas-list">
                      {areas.map(a => <option key={a} value={a} />)}
                    </datalist>
                  </div>
                </div>

                <div className="fl-field">
                  <span className="fl-field-lbl">Shift</span>
                  <div className="fl-seg" role="group" aria-label="Shift">
                    {SHIFTS.map(s => (
                      <button
                        key={s}
                        type="button"
                        className={`fl-seg-btn${shift === s ? " on accent" : ""}`}
                        aria-pressed={shift === s}
                        onClick={() => setShift(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="sh-summary">What happened on this shift *</label>
                  <textarea
                    id="sh-summary"
                    className="input"
                    rows={3}
                    placeholder="Output, work completed, status of equipment…"
                    value={summaryText}
                    onChange={e => setSummaryText(e.target.value)}
                  />
                </div>

                <div className="fl-field">
                  <label className="fl-field-lbl" htmlFor="sh-issues">Open problems / follow-ups</label>
                  <textarea
                    id="sh-issues"
                    className="input"
                    rows={2}
                    placeholder="Anything the next shift must watch or finish…"
                    value={issues}
                    onChange={e => setIssues(e.target.value)}
                  />
                </div>

                <div className="fl-field">
                  <span className="fl-field-lbl">Safety</span>
                  <div className="fl-seg" role="group" aria-label="Safety status">
                    <button
                      type="button"
                      className={`fl-seg-btn${safety === "ok" ? " on ok" : ""}`}
                      aria-pressed={safety === "ok"}
                      onClick={() => setSafety("ok")}
                    >
                      <Icon name="check" size={16} />
                      <span>OK</span>
                    </button>
                    <button
                      type="button"
                      className={`fl-seg-btn${safety === "near_miss" ? " on warn" : ""}`}
                      aria-pressed={safety === "near_miss"}
                      onClick={() => setSafety("near_miss")}
                    >
                      <Icon name="danger" size={16} />
                      <span>Near miss</span>
                    </button>
                    <button
                      type="button"
                      className={`fl-seg-btn${safety === "incident" ? " on crit" : ""}`}
                      aria-pressed={safety === "incident"}
                      onClick={() => setSafety("incident")}
                    >
                      <Icon name="danger" size={16} />
                      <span>Incident</span>
                    </button>
                  </div>
                </div>

                {safety !== "ok" && (
                  <div className="fl-field">
                    <label className="fl-field-lbl" htmlFor="sh-snote">
                      Describe the {safety === "incident" ? "incident" : "near miss"} *
                    </label>
                    <textarea
                      id="sh-snote"
                      className="input"
                      rows={3}
                      placeholder="What happened, where, who was involved, immediate action taken…"
                      value={safetyNote}
                      onChange={e => setSafetyNote(e.target.value)}
                    />
                    <div>
                      <Link to="/requests?new=safety_incident" className="btn danger fl-btn-md">
                        <Icon name="file-text" size={15} />
                        <span>File a full incident report</span>
                      </Link>
                    </div>
                  </div>
                )}

                <div className="fl-field">
                  <div className="row-flex" style={{ justifyContent: "space-between" }}>
                    <span className="fl-field-lbl">Production &amp; shift numbers</span>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => setNumRows(r => [...r, makeNumRow()])}
                    >
                      <Icon name="plus" size={14} />
                      <span>Add number</span>
                    </button>
                  </div>
                  <div className="fl-kv-rows">
                    {numRows.map((row, i) => (
                      <div key={row.id} className="fl-kv-row">
                        <input
                          className="input"
                          aria-label={`Metric name ${i + 1}`}
                          placeholder="e.g. Billets (t)"
                          value={row.key}
                          onChange={e =>
                            setNumRows(prev => prev.map(x => (x.id === row.id ? { ...x, key: e.target.value } : x)))
                          }
                        />
                        <input
                          className="input"
                          aria-label={`Metric value ${i + 1}`}
                          inputMode="decimal"
                          placeholder="Value"
                          value={row.value}
                          onChange={e =>
                            setNumRows(prev => prev.map(x => (x.id === row.id ? { ...x, value: e.target.value } : x)))
                          }
                        />
                        <button
                          type="button"
                          className="ib"
                          style={{ minWidth: 44, minHeight: 44 }}
                          aria-label="Remove row"
                          onClick={() =>
                            setNumRows(prev => (prev.length > 1 ? prev.filter(x => x.id !== row.id) : [makeNumRow()]))
                          }
                        >
                          <Icon name="x" size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="fl-form-2">
                  <div className="fl-field">
                    <label className="fl-field-lbl" htmlFor="sh-staff">Staff present</label>
                    <input
                      id="sh-staff"
                      className="input"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="5000"
                      placeholder="Optional headcount"
                      value={staffPresent}
                      onChange={e => setStaffPresent(e.target.value)}
                    />
                  </div>
                  <div className="fl-field">
                    <span className="fl-field-lbl">Handed over to</span>
                    <WfPersonPicker
                      value={handedTo}
                      onChange={u => setHandedTo(u)}
                      placeholder="Person taking over the next shift…"
                    />
                  </div>
                </div>

                <div>
                  <button type="submit" className="btn primary fl-btn-lg" disabled={formBusy}>
                    <Icon name="send" size={17} />
                    <span>{formBusy ? "Saving handover…" : "Submit shift handover"}</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Filters */}
          <div className="row-flex">
            <select aria-label="Filter by site" className="input" style={{ maxWidth: 190 }} value={fSite} onChange={e => setFSite(e.target.value)}>
              <option value="">All sites</option>
              {sites.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select aria-label="Filter by area" className="input" style={{ maxWidth: 190 }} value={fArea} onChange={e => setFArea(e.target.value)}>
              <option value="">All areas</option>
              {areas.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
            <select aria-label="Time range" className="input" style={{ width: 150 }} value={fDays} onChange={e => setFDays(Number(e.target.value))}>
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              type="button"
              className={`fl-chip${fMine ? " on" : ""}`}
              aria-pressed={fMine}
              onClick={() => setFMine(v => !v)}
            >
              {fMine && <Icon name="check" size={14} />}
              <span>Only mine</span>
            </button>
          </div>

          {/* Log cards */}
          {logsLoading && logs.length === 0 ? (
            <Skeleton rows={4} />
          ) : logsErr ? (
            <div className="glass empty err">{logsErr} <button type="button" className="btn sm" onClick={() => void loadLogs()}>Retry</button></div>
          ) : logs.length === 0 ? (
            <div className="glass empty">No shift handovers match these filters.</div>
          ) : (
            <div className="fl-shift-list">
              {logs.map(item => {
                const nums = Object.entries(item.numbers || {});
                const isSafetyAlert = item.safety === "near_miss" || item.safety === "incident";
                return (
                  <article key={item.id} className={`fl-shift-card ${item.safety}`}>
                    <div className="fl-trip-top">
                      <div className="row-flex" style={{ gap: 6 }}>
                        <b style={{ fontSize: 15.5 }}>{item.site}</b>
                        {item.area && <span className="fl-pill muted">{item.area}</span>}
                        {item.shift && <span className="fl-pill info">Shift {item.shift}</span>}
                        <span className={`fl-pill ${item.safety}`}>{SAFETY_LABEL[item.safety] || item.safety}</span>
                      </div>
                      <small className="faint">{item.day} · {fmtShiftTime(item.at)}</small>
                    </div>

                    <div style={{ fontSize: 14.5, whiteSpace: "pre-wrap", lineHeight: 1.45 }}>{item.summary}</div>

                    {item.issues && (
                      <div style={{ fontSize: 13.5, color: "var(--st-warn)", fontWeight: 600, whiteSpace: "pre-wrap" }}>
                        Open problems: {item.issues}
                      </div>
                    )}

                    {item.safety !== "ok" && item.safety_note && (
                      <div className={`fl-alert${item.safety === "near_miss" ? " warn" : ""}`}>
                        <Icon name="danger" size={17} />
                        <div style={{ display: "grid", gap: 6 }}>
                          <span>{item.safety_note}</span>
                          {isSafetyAlert && (
                            <Link to="/requests?new=safety_incident" className="btn sm danger" style={{ justifySelf: "start" }}>
                              <Icon name="file-text" size={14} />
                              <span>File a full incident report</span>
                            </Link>
                          )}
                        </div>
                      </div>
                    )}

                    {isSafetyAlert && !item.safety_note && (
                      <div>
                        <Link to="/requests?new=safety_incident" className="btn sm danger">
                          <Icon name="file-text" size={14} />
                          <span>File a full incident report</span>
                        </Link>
                      </div>
                    )}

                    {nums.length > 0 && (
                      <div className="fl-num-pills">
                        {nums.map(([k, v]) => (
                          <span key={k} className="fl-num-pill">
                            <span className="faint">{k}:</span>
                            <b>{String(v)}</b>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="fl-trip-meta">
                      <span><Icon name="user" size={14} />By {item.author_name || item.author}</span>
                      {item.staff_present != null && <span><Icon name="users" size={14} />{item.staff_present} staff</span>}
                      {item.handed_to && (
                        <span>
                          <Icon name="arrow-right" size={14} />
                          To {item.handed_to}
                          {item.acked_at ? ` · Read ${fmtShiftTime(item.acked_at)}` : " · Waiting ack"}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "summary" && (
        <div className="fl-page">
          <div className="row-flex">
            <select aria-label="Summary period" className="input" style={{ width: 170 }} value={sumDays} onChange={e => setSumDays(Number(e.target.value))}>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last 365 days</option>
            </select>
          </div>

          {sumLoading && !summary ? (
            <Skeleton cards={4} />
          ) : sumErr ? (
            <div className="glass empty err">{sumErr} <button type="button" className="btn sm" onClick={() => void loadSummary()}>Retry</button></div>
          ) : summary ? (
            <>
              <KpiStrip
                items={[
                  { label: "Days without incident", value: summary.days_without_incident, sub: `in last ${summary.days} days`, tone: summary.days_without_incident >= 14 ? "ok" : "warn", big: true },
                  { label: "Shifts OK", value: summary.safety?.ok ?? 0, sub: "no safety issues", tone: "ok" },
                  { label: "Near misses", value: summary.safety?.near_miss ?? 0, sub: "reported", tone: (summary.safety?.near_miss ?? 0) > 0 ? "warn" : "" },
                  { label: "Incidents", value: summary.safety?.incident ?? 0, sub: "reported", tone: (summary.safety?.incident ?? 0) > 0 ? "crit" : "" },
                ]}
              />

              <section className="panel glass">
                <header>
                  <h2>By site</h2>
                  <small>Last {summary.days} days</small>
                </header>
                {!summary.sites?.length ? (
                  <div className="glass empty">No shift logs in this period.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Site</th>
                          <th>Logs</th>
                          <th>Near misses</th>
                          <th>Incidents</th>
                          {summaryNumberKeys.map(k => <th key={k}>{k}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {summary.sites.map(s => (
                          <tr key={s.site}>
                            <td><b>{s.site}</b></td>
                            <td className="mono">{s.logs}</td>
                            <td className="mono" style={{ color: s.near_miss > 0 ? "var(--st-warn)" : undefined }}>{s.near_miss}</td>
                            <td className="mono" style={{ color: s.incident > 0 ? "var(--st-crit)" : undefined }}>{s.incident}</td>
                            {summaryNumberKeys.map(k => (
                              <td key={k} className="mono">
                                {s.numbers?.[k] != null ? fmt(s.numbers[k], s.numbers[k] % 1 === 0 ? 0 : 2) : "—"}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
