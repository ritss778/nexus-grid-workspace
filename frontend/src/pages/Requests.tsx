import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ago, EmptyState, fmt, Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { PageHeader, Skeleton, uiConfirm } from "../components/ui";
import {
  DelegateCard,
  fmtWfTime,
  StatusPill,
  validateWfFields,
  WfFileInput,
  WfForm,
  WfPersonPicker,
  type WfCatalogItem,
  type WfFileUpload,
  type WfRequestBrief,
} from "../components/WfForm";
import "../next/requests.css";
import { useApp, usePoll } from "../store";
import { useViewMode, ViewModeToggle } from "../components/ViewMode";

type TabKey = "new" | "todo" | "mine" | "watching" | "all" | "repeating" | "reports";

interface WfScheduleItem {
  id: number;
  def_key: string;
  name: string;
  requester: string;
  data: Record<string, unknown>;
  every: string;
  hour: number;
  next_at: string | null;
  active: boolean;
  last_ref: string;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHDAYS = Array.from({ length: 28 }, (_, i) => i + 1);
const HOURS = Array.from({ length: 24 }, (_, i) => i);

function fmtEveryWords(every: string, hour: number): string {
  const hh = `${String(hour).padStart(2, "0")}:00 local time`;
  if (every === "daily") return `Daily at ${hh}`;
  if (every === "weekdays") return `Weekdays (Mon–Fri) at ${hh}`;
  if (every.startsWith("weekly:")) {
    const idx = Number(every.slice(7));
    return `Weekly on ${WEEKDAYS[idx] || "Monday"} at ${hh}`;
  }
  if (every.startsWith("monthly:")) {
    return `Monthly on day ${every.slice(8)} at ${hh}`;
  }
  return `${every} at ${hh}`;
}

interface WfCounts { todo: number; mine_open: number }
interface StatRow { key: string; name: string; total: number; open: number; approved: number; rejected: number; cancelled: number; amount: number; overdue: number; median_hours: number | null }
interface StatsResp { days: number; items: StatRow[]; money_by_month: Record<string, Record<string, number>> }

const VALID_TABS = new Set<string>(["new", "todo", "mine", "watching", "all", "repeating", "reports"]);

function RequestRow({ r }: { r: WfRequestBrief }) {
  const createdMs = r.created_at ? Date.parse(r.created_at) : NaN;
  const when = Number.isFinite(createdMs) ? ago(createdMs / 1000) : fmtWfTime(r.created_at);

  return (
    <Link to={`/requests/${r.id}`} className="wf-row">
      <span className="wf-row-ic">
        <Icon name={r.icon || "file-text"} size={17} />
      </span>
      <div className="wf-row-main">
        <div className="wf-row-head">
          <span className="wf-ref">{r.ref}</span>
          <StatusPill status={r.status} overdue={r.overdue} />
          {r.can_act && <span className="wf-pill open">Your turn</span>}
        </div>
        <div className="wf-row-title">{r.title || r.name || r.def}</div>
        <div className="wf-row-meta">
          <span>{r.name}</span>
          <span>·</span>
          <span>{r.requester_name || r.requester}</span>
          {r.division && (
            <>
              <span>·</span>
              <span>{r.division}</span>
            </>
          )}
          {r.step && (
            <>
              <span>·</span>
              <span>
                Step {r.step.index + 1}/{r.steps_total}: {r.step.name} ({r.step.who})
              </span>
            </>
          )}
        </div>
      </div>
      <div className="wf-row-right">
        {r.amount != null && (
          <span className="wf-amount">
            {fmt(r.amount, r.amount % 1 === 0 ? 0 : 2)} {r.currency || ""}
          </span>
        )}
        <small className="faint">{when}</small>
      </div>
    </Link>
  );
}

export default function Requests() {
  const [vm, setVm] = useViewMode("requests", "list");
  const { me, can, toast } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();

  const rawBox = sp.get("box") || "";
  const newKey = sp.get("new") || "";

  const tab: TabKey = newKey
    ? "new"
    : rawBox === "done_by_me"
      ? "all"
      : VALID_TABS.has(rawBox)
        ? (rawBox as TabKey)
        : "new";

  const [catQ, setCatQ] = useState("");
  const [catalog, setCatalog] = useState<WfCatalogItem[]>([]);
  const [catLoading, setCatLoading] = useState(true);
  const [catErr, setCatErr] = useState("");

  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [formFiles, setFormFiles] = useState<WfFileUpload[]>([]);
  const [kiloPrefilled, setKiloPrefilled] = useState(false);
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [repeatOn, setRepeatOn] = useState(false);
  const [repeatFreq, setRepeatFreq] = useState<"daily" | "weekdays" | "weekly" | "monthly">("monthly");
  const [repeatWeekday, setRepeatWeekday] = useState(0);
  const [repeatMonthday, setRepeatMonthday] = useState(1);
  const [repeatHour, setRepeatHour] = useState(8);
  const [submitting, setSubmitting] = useState(false);

  // Repeating schedules tab
  const [schedules, setSchedules] = useState<WfScheduleItem[]>([]);
  const [schedLoading, setSchedLoading] = useState(false);
  const [schedErr, setSchedErr] = useState("");
  const [schedBusyId, setSchedBusyId] = useState<number | null>(null);

  // List filters
  const [fStatus, setFStatus] = useState("");
  const [fDef, setFDef] = useState("");
  const [fQ, setFQ] = useState("");
  const [doneByMe, setDoneByMe] = useState(rawBox === "done_by_me");
  const [listItems, setListItems] = useState<WfRequestBrief[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listErr, setListErr] = useState("");

  // Counts & stats
  const { data: counts, refresh: refreshCounts } = usePoll<WfCounts>("/api/wf/counts", 60000);
  const [stats, setStats] = useState<StatsResp | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const canBehalf = Boolean(me.user.manager || (me.user as { hr?: boolean }).hr);
  const isWfAdmin = Boolean(me.user.superadmin || can("feature:workflows_admin", "full"));

  // Load catalogue
  const [catRetry, setCatRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setCatLoading(true);
    setCatErr("");
    api
      .get<{ items?: WfCatalogItem[] }>("/api/wf/catalog")
      .then(d => {
        if (!alive) return;
        setCatalog(Array.isArray(d?.items) ? d.items : []);
        setCatErr("");
      })
      .catch(e => {
        if (alive) setCatErr((e as Error).message);
      })
      .finally(() => {
        if (alive) setCatLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [catRetry]);

  // Load stats once (to decide if Reports tab should show)
  useEffect(() => {
    let alive = true;
    setStatsLoading(true);
    api
      .get<StatsResp>("/api/wf/stats")
      .then(d => {
        if (alive) setStats(d);
      })
      .catch(() => {
        if (alive) setStats(null);
      })
      .finally(() => {
        if (alive) setStatsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Reset form state when ?new= changes
  useEffect(() => {
    setFormData({});
    setFormFiles([]);
    setKiloPrefilled(false);
    setOnBehalfOf("");
    setRepeatOn(false);
  }, [newKey]);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const loadSchedules = useCallback(async () => {
    setSchedLoading(true);
    try {
      const d = await api.get<{ items?: WfScheduleItem[] }>("/api/wf/schedules");
      if (!aliveRef.current) return;
      setSchedules(Array.isArray(d?.items) ? d.items : []);
      setSchedErr("");
    } catch (e) {
      if (!aliveRef.current) return;
      setSchedErr((e as Error).message || "Failed to load repeating requests.");
    } finally {
      if (aliveRef.current) setSchedLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "repeating") void loadSchedules();
  }, [tab, loadSchedules]);

  useEffect(() => {
    if (rawBox === "done_by_me") setDoneByMe(true);
  }, [rawBox]);

  // Load requests list for active list tab
  const [reloadSeq, setReloadSeq] = useState(0);
  useEffect(() => {
    if (tab === "new" || tab === "reports" || tab === "repeating") return;
    let alive = true;
    const box = tab === "all" && doneByMe ? "done_by_me" : tab;
    const qs = new URLSearchParams({ box });
    if (tab === "all") {
      if (fStatus) qs.set("status", fStatus);
      if (fDef) qs.set("def_key", fDef);
      if (fQ.trim()) qs.set("q", fQ.trim());
    }
    setListLoading(true);
    const t = window.setTimeout(() => {
      api
        .get<{ items?: WfRequestBrief[] }>(`/api/wf/requests?${qs.toString()}`)
        .then(d => {
          if (!alive) return;
          setListItems(Array.isArray(d?.items) ? d.items : []);
          setListErr("");
        })
        .catch(e => {
          if (alive) {
            setListItems([]);
            setListErr((e as Error).message);
          }
        })
        .finally(() => {
          if (alive) setListLoading(false);
        });
    }, tab === "all" && fQ ? 200 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [tab, fStatus, fDef, fQ, doneByMe, reloadSeq]);

  const setTab = (next: TabKey) => {
    if (next !== "all") setDoneByMe(false);
    setSp(next === "new" ? {} : { box: next });
  };

  const openNewForm = (key: string) => {
    setSp({ new: key });
  };

  const closeNewForm = () => {
    setSp({});
  };

  const activeDef = useMemo(
    () => (newKey ? catalog.find(c => c.key === newKey) || null : null),
    [catalog, newKey],
  );

  // Apply KILO prefill once when the matching request form opens.
  useEffect(() => {
    if (!activeDef || !newKey) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem("wf-prefill"); } catch { return; }
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { key?: string; data?: Record<string, unknown> };
      if (!parsed || parsed.key !== newKey || !parsed.data || typeof parsed.data !== "object") return;
      const validKeys = new Set((activeDef.fields || []).map(f => f.key).filter(Boolean));
      const merged: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(parsed.data)) {
        if (validKeys.has(k)) merged[k] = v;
      }
      sessionStorage.removeItem("wf-prefill");
      if (Object.keys(merged).length > 0) {
        setFormData(prev => ({ ...prev, ...merged }));
        setKiloPrefilled(true);
      }
    } catch {
      /* ignore malformed prefill */
    }
  }, [activeDef, newKey]);

  const groupedCatalog = useMemo(() => {
    const q = catQ.trim().toLowerCase();
    const filtered = catalog.filter(
      c =>
        !q ||
        `${c.name} ${c.category} ${c.description}`.toLowerCase().includes(q),
    );
    const map = new Map<string, WfCatalogItem[]>();
    for (const item of filtered) {
      const cat = item.category || "Other";
      const list = map.get(cat) || [];
      list.push(item);
      map.set(cat, list);
    }
    return Array.from(map.entries());
  }, [catalog, catQ]);

  const submitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDef || submitting) return;
    const rawFields = Array.isArray(activeDef.fields) ? activeDef.fields : [];
    const fieldsToCheck = repeatOn ? rawFields.filter(f => f.type !== "file") : rawFields;
    const err = validateWfFields(fieldsToCheck, formData, formFiles, false);
    if (err) {
      toast(err);
      return;
    }
    setSubmitting(true);
    try {
      if (repeatOn) {
        const every =
          repeatFreq === "daily"
            ? "daily"
            : repeatFreq === "weekdays"
              ? "weekdays"
              : repeatFreq === "weekly"
                ? `weekly:${repeatWeekday}`
                : `monthly:${repeatMonthday}`;
        const res = await api.put<{ ok: boolean; id: number; next_at: string }>("/api/wf/schedules", {
          def_key: activeDef.key,
          data: formData,
          every,
          hour: repeatHour,
        });
        toast(`Repeating request saved — next run: ${fmtWfTime(res.next_at)}`);
        setRepeatOn(false);
        setTab("repeating");
        void loadSchedules();
      } else {
        const res = await api.post<{ ok: boolean; id: number; ref: string }>("/api/wf/requests", {
          def_key: activeDef.key,
          data: formData,
          files: formFiles,
          on_behalf_of: canBehalf ? onBehalfOf : "",
        });
        toast(`Submitted ${res.ref}`);
        refreshCounts();
        nav(`/requests/${res.id}`);
      }
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleScheduleActive = async (s: WfScheduleItem) => {
    if (schedBusyId !== null) return;
    setSchedBusyId(s.id);
    try {
      const res = await api.put<{ ok: boolean; id: number; next_at: string }>("/api/wf/schedules", {
        id: s.id,
        def_key: s.def_key,
        data: s.data || {},
        every: s.every,
        hour: s.hour,
        active: !s.active,
      });
      toast(!s.active ? `Resumed — next run: ${fmtWfTime(res.next_at)}` : "Schedule paused");
      await loadSchedules();
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setSchedBusyId(null);
    }
  };

  const deleteSchedule = async (s: WfScheduleItem) => {
    if (schedBusyId !== null) return;
    if (!(await uiConfirm({ title: "Delete repeating request", text: `Delete repeating request "${s.name || s.def_key}"?`, danger: true, confirmLabel: "Delete" }))) return;
    setSchedBusyId(s.id);
    try {
      await api.del(`/api/wf/schedules/${s.id}`);
      toast("Repeating request deleted");
      await loadSchedules();
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setSchedBusyId(null);
    }
  };

  const statsItems = Array.isArray(stats?.items) ? stats.items : [];
  const showReports = statsItems.length > 0;

  const monthlyTotals = useMemo(() => {
    const raw = stats?.money_by_month || {};
    const rows = Object.entries(raw)
      .map(([month, byDef]) => {
        const total = Object.values(byDef || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
        const parts = Object.entries(byDef || {})
          .filter(([, v]) => Number(v) > 0)
          .map(([k, v]) => `${statsItems.find(s => s.key === k)?.name || k}: ${fmt(Number(v))}`);
        return { month, total, detail: parts.join(" · ") };
      })
      .sort((a, b) => a.month.localeCompare(b.month));
    const max = rows.reduce((m, r) => Math.max(m, r.total), 0) || 1;
    return { rows, max };
  }, [stats, statsItems]);

  const hasFileField = Boolean(activeDef && (activeDef.fields || []).some(f => f.type === "file"));
  const csvHref = `/app/api/wf/export.csv${fDef ? `?def_key=${encodeURIComponent(fDef)}` : ""}`;

  return (
    <div className={`page wf-page vm-${vm}`}>
      <PageHeader
        title="Requests & approvals"
        sub="Submit company requests, approve what is waiting for you, and track every step."
        icon="clipboard-check"
        actions={
          <>
            <ViewModeToggle mode={vm} onChange={setVm} />
            {isWfAdmin && (
              <Link to="/manage/workflows" className="btn sm">
                <Icon name="settings" size={14} />
                <span>Manage workflows</span>
              </Link>
            )}
          </>
        }
      />

      <div className="wf-tabs" role="tablist" aria-label="Requests views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "new"}
          className={`wf-tab${tab === "new" ? " on" : ""}`}
          onClick={() => setTab("new")}
        >
          <Icon name="plus" size={15} />
          <span>New request</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "todo"}
          className={`wf-tab${tab === "todo" ? " on" : ""}`}
          onClick={() => setTab("todo")}
        >
          <span>Waiting for me</span>
          <span className={`wf-tab-badge${(counts?.todo ?? 0) === 0 ? " zero" : ""}`}>
            {counts?.todo ?? 0}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "mine"}
          className={`wf-tab${tab === "mine" ? " on" : ""}`}
          onClick={() => setTab("mine")}
        >
          <span>My requests</span>
          {(counts?.mine_open ?? 0) > 0 && (
            <span className="wf-tab-badge zero">{counts?.mine_open}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "watching"}
          className={`wf-tab${tab === "watching" ? " on" : ""}`}
          onClick={() => setTab("watching")}
        >
          <span>Watching</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "all"}
          className={`wf-tab${tab === "all" ? " on" : ""}`}
          onClick={() => setTab("all")}
        >
          <span>Everything I can see</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "repeating"}
          className={`wf-tab${tab === "repeating" ? " on" : ""}`}
          onClick={() => setTab("repeating")}
        >
          <Icon name="calendar-clock" size={15} />
          <span>Repeating</span>
        </button>
        {showReports && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "reports"}
            className={`wf-tab${tab === "reports" ? " on" : ""}`}
            onClick={() => setTab("reports")}
          >
            <Icon name="chart" size={15} />
            <span>Reports</span>
          </button>
        )}
      </div>

      {/* ── Tab: New request ── */}
      {tab === "new" && (
        activeDef ? (
          <section className="panel glass">
            <header style={{ flexWrap: "wrap", gap: 10 }}>
              <button type="button" className="btn sm" onClick={closeNewForm}>
                <Icon name="arrow-left" size={14} />
                <span>All request types</span>
              </button>
              <span className="wf-cat-ic" style={{ width: 32, height: 32 }}>
                <Icon name={activeDef.icon || "file-text"} size={16} />
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 style={{ whiteSpace: "normal" }}>{activeDef.name}</h2>
                {activeDef.description && (
                  <small style={{ whiteSpace: "normal" }}>{activeDef.description}</small>
                )}
              </div>
            </header>

            {Array.isArray(activeDef.steps) && activeDef.steps.length > 0 && (
              <div className="wf-chain" style={{ marginBottom: 14, paddingTop: 0, borderTop: 0 }}>
                <span>Approval chain:</span>
                {activeDef.steps.map((s, idx) => (
                  <span key={idx} className={`wf-chain-step${s.conditional ? " cond" : ""}`}>
                    <b>{idx + 1}. {s.name}</b>
                    <small>({s.who}{s.conditional ? " · if applicable" : ""})</small>
                  </span>
                ))}
              </div>
            )}

            <form onSubmit={submitNew} className="wf-form" style={{ maxWidth: 680 }}>
              {canBehalf && !repeatOn && (
                <div className="wf-field">
                  <label className="wf-field-lbl">On behalf of (optional — managers &amp; HR)</label>
                  <WfPersonPicker
                    value={onBehalfOf}
                    onChange={u => setOnBehalfOf(u)}
                    placeholder="Leave empty if raising for yourself…"
                  />
                </div>
              )}

              {kiloPrefilled && (
                <p className="wf-note" role="status">
                  KILO filled in what you told it. Check it before you submit.
                </p>
              )}

              <WfForm
                fields={activeDef.fields || []}
                value={formData}
                onChange={setFormData}
                files={formFiles}
                onFilesChange={setFormFiles}
              />

              {!hasFileField && !repeatOn && (
                <div className="wf-field">
                  <label className="wf-field-lbl">Attachments (optional)</label>
                  <WfFileInput files={formFiles} onChange={setFormFiles} />
                </div>
              )}

              <div className="wf-repeat-box">
                <label className="wf-check">
                  <input
                    type="checkbox"
                    checked={repeatOn}
                    onChange={e => setRepeatOn(e.target.checked)}
                  />
                  <span>Repeat automatically</span>
                </label>

                {repeatOn && (
                  <>
                    <div className="wf-repeat-grid">
                      <div className="wf-field">
                        <label className="wf-field-lbl" htmlFor="wf-rep-freq">Repeat</label>
                        <select
                          id="wf-rep-freq"
                          className="input"
                          value={repeatFreq}
                          onChange={e => setRepeatFreq(e.target.value as "daily" | "weekdays" | "weekly" | "monthly")}
                        >
                          <option value="daily">Daily</option>
                          <option value="weekdays">Weekdays</option>
                          <option value="weekly">Weekly on…</option>
                          <option value="monthly">Monthly on day…</option>
                        </select>
                      </div>

                      {repeatFreq === "weekly" && (
                        <div className="wf-field">
                          <label className="wf-field-lbl" htmlFor="wf-rep-wday">Day of week</label>
                          <select
                            id="wf-rep-wday"
                            className="input"
                            value={repeatWeekday}
                            onChange={e => setRepeatWeekday(Number(e.target.value))}
                          >
                            {WEEKDAYS.map((d, i) => (
                              <option key={d} value={i}>{d}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {repeatFreq === "monthly" && (
                        <div className="wf-field">
                          <label className="wf-field-lbl" htmlFor="wf-rep-mday">Day of month</label>
                          <select
                            id="wf-rep-mday"
                            className="input"
                            value={repeatMonthday}
                            onChange={e => setRepeatMonthday(Number(e.target.value))}
                          >
                            {MONTHDAYS.map(d => (
                              <option key={d} value={d}>Day {d}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="wf-field">
                        <label className="wf-field-lbl" htmlFor="wf-rep-hour">Hour (local time)</label>
                        <select
                          id="wf-rep-hour"
                          className="input"
                          value={repeatHour}
                          onChange={e => setRepeatHour(Number(e.target.value))}
                        >
                          {HOURS.map(h => (
                            <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <small className="wf-help">
                      Saves a repeating schedule instead of raising a single request now.
                    </small>
                  </>
                )}
              </div>

              <div className="row-flex" style={{ paddingTop: 6 }}>
                <button type="submit" className="btn primary" disabled={submitting}>
                  <Icon name={repeatOn ? "calendar-clock" : "send"} size={14} />
                  <span>
                    {repeatOn
                      ? submitting
                        ? "Saving…"
                        : "Save repeating request"
                      : submitting
                        ? "Submitting…"
                        : "Submit request"}
                  </span>
                </button>
                <button type="button" className="btn" onClick={closeNewForm} disabled={submitting}>
                  Cancel
                </button>
              </div>
            </form>
          </section>
        ) : (
          <div className="wf-page">
            {newKey && !catLoading && (
              <div className="glass empty err">
                Request type “{newKey}” was not found or is not available for your account.
              </div>
            )}
            <div className="wf-toolbar">
              <SearchBar value={catQ} onChange={setCatQ} placeholder="Search request types (cash, expense, vehicle, HR letter…)" debounce={0} />
            </div>

            {catLoading ? (
              <Skeleton cards={6} />
            ) : catErr ? (
              <div className="glass empty err">{catErr} <button type="button" className="btn sm" onClick={() => setCatRetry(n => n + 1)}>Retry</button></div>
            ) : groupedCatalog.length === 0 ? (
              <div className="glass"><EmptyState icon="search" title="No matching request types" hint="Try a different keyword or clear your search to browse everything." /></div>
            ) : (
              groupedCatalog.map(([category, items]) => (
                <section key={category} className="wf-cat-sec">
                  <h2 className="wf-cat-h">{category}</h2>
                  <div className="wf-cat-grid">
                    {items.map(item => (
                      <button
                        key={item.key}
                        type="button"
                        className="wf-cat-card"
                        onClick={() => openNewForm(item.key)}
                      >
                        <div className="wf-cat-top">
                          <span className="wf-cat-ic">
                            <Icon name={item.icon || "file-text"} size={18} />
                          </span>
                          <div className="wf-cat-t">
                            <b>{item.name}</b>
                            {item.description && <p>{item.description}</p>}
                          </div>
                        </div>
                        {Array.isArray(item.steps) && item.steps.length > 0 && (
                          <div className="wf-chain">
                            {item.steps.map((s, idx) => (
                              <span key={idx} className={`wf-chain-step${s.conditional ? " cond" : ""}`}>
                                {s.name}
                                <small>({s.who})</small>
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        )
      )}

      {/* ── Tab: Waiting for me ── */}
      {tab === "todo" && (
        <div className="wf-page">
          <DelegateCard />
          {listLoading ? (
            <Skeleton rows={5} />
          ) : listErr ? (
            <div className="glass empty err">{listErr} <button type="button" className="btn sm" onClick={() => setReloadSeq(n => n + 1)}>Retry</button></div>
          ) : listItems.length === 0 ? (
            <div className="glass"><EmptyState icon="clipboard-check" title="You're all caught up" hint="Nothing is waiting for your approval or action right now." /></div>
          ) : (
            <div className="wf-list">
              {listItems.map(r => (
                <RequestRow key={r.id} r={r} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: My requests / Watching ── */}
      {(tab === "mine" || tab === "watching") && (
        <div className="wf-page">
          {listLoading ? (
            <Skeleton rows={5} />
          ) : listErr ? (
            <div className="glass empty err">{listErr} <button type="button" className="btn sm" onClick={() => setReloadSeq(n => n + 1)}>Retry</button></div>
          ) : listItems.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="clipboard-list"
                title={tab === "mine" ? "No requests raised yet" : "Nothing on your watch list"}
                hint={tab === "mine" ? "Open the New request tab whenever you need an approval or form." : "Requests you follow or are copied on will appear here."}
              />
            </div>
          ) : (
            <div className="wf-list">
              {listItems.map(r => (
                <RequestRow key={r.id} r={r} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Everything I can see ── */}
      {tab === "all" && (
        <div className="wf-page">
          <div className="wf-toolbar">
            <SearchBar value={fQ} onChange={setFQ} placeholder="Search by ref, title or requester…" debounce={0} />
            <select
              className="input"
              aria-label="Filter by status"
              value={fStatus}
              onChange={e => setFStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="returned">Needs changes</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              className="input"
              aria-label="Filter by workflow"
              value={fDef}
              onChange={e => setFDef(e.target.value)}
            >
              <option value="">All workflows</option>
              {catalog.map(c => (
                <option key={c.key} value={c.key}>{c.name}</option>
              ))}
            </select>
            <button
              type="button"
              className={`wf-chip${doneByMe ? " on" : ""}`}
              aria-pressed={doneByMe}
              onClick={() => setDoneByMe(v => !v)}
            >
              {doneByMe && <Icon name="check" size={13} />}
              <span>Acted on by me</span>
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => setReloadSeq(n => n + 1)}
              title="Refresh"
            >
              <Icon name="refresh" size={14} />
            </button>
            <a className="btn sm" href={csvHref} download="requests.csv">
              <Icon name="download" size={14} />
              <span>Download CSV</span>
            </a>
          </div>

          {listLoading ? (
            <Skeleton rows={6} />
          ) : listErr ? (
            <div className="glass empty err">{listErr} <button type="button" className="btn sm" onClick={() => setReloadSeq(n => n + 1)}>Retry</button></div>
          ) : listItems.length === 0 ? (
            <div className="glass"><EmptyState icon="search" title="No requests match these filters" hint="Try clearing a status or workflow filter to see more." /></div>
          ) : (
            <div className="wf-list">
              {listItems.map(r => (
                <RequestRow key={r.id} r={r} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Repeating ── */}
      {tab === "repeating" && (
        <div className="wf-page">
          <div className="wf-toolbar" style={{ justifyContent: "space-between" }}>
            <small className="faint">
              Automatically raised on your schedule (the organisation's local time).
            </small>
            <button type="button" className="btn sm" onClick={() => void loadSchedules()}>
              <Icon name="refresh" size={14} />
              <span>Refresh</span>
            </button>
          </div>

          {schedLoading && schedules.length === 0 ? (
            <Skeleton rows={4} />
          ) : schedErr ? (
            <div className="glass empty err">{schedErr} <button type="button" className="btn sm" onClick={() => void loadSchedules()}>Retry</button></div>
          ) : schedules.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="calendar-clock"
                title="No repeating requests yet"
                hint='Open a request type in "New request" and turn on "Repeat automatically".'
              />
            </div>
          ) : (
            <div className="wf-list">
              {schedules.map(s => (
                <div key={s.id} className={`wf-sched-row${s.active ? "" : " paused"}`}>
                  <span className="wf-row-ic">
                    <Icon name="calendar-clock" size={17} />
                  </span>
                  <div className="wf-row-main">
                    <div className="wf-row-head">
                      <b style={{ fontSize: 14.5 }}>{s.name || s.def_key}</b>
                      <span className={`wf-pill ${s.active ? "approved" : "cancelled"}`}>
                        {s.active ? "Active" : "Paused"}
                      </span>
                      {s.last_ref && <span className="wf-ref">Last: {s.last_ref}</span>}
                    </div>
                    <div className="wf-row-meta">
                      <span>{fmtEveryWords(s.every, s.hour)}</span>
                      <span>·</span>
                      <span>Next run: {s.active ? fmtWfTime(s.next_at) : "Paused"}</span>
                      {s.requester && s.requester !== me.user.username.toLowerCase() && (
                        <>
                          <span>·</span>
                          <span>By {s.requester}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="wf-sched-acts">
                    <label className="wf-check" style={{ minHeight: 32 }}>
                      <input
                        type="checkbox"
                        checked={s.active}
                        disabled={schedBusyId === s.id}
                        onChange={() => void toggleScheduleActive(s)}
                      />
                      <span>Active</span>
                    </label>
                    <button
                      type="button"
                      className="btn sm danger"
                      disabled={schedBusyId === s.id}
                      onClick={() => void deleteSchedule(s)}
                    >
                      <Icon name="trash" size={14} />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Tab: Reports ── */}
      {tab === "reports" && (
        <div className="wf-page">
          {statsLoading && !stats ? (
            <Skeleton rows={5} />
          ) : statsItems.length === 0 ? (
            <div className="glass"><EmptyState icon="clipboard" title="No report data yet" hint="Volume and turnaround figures will appear here once requests are submitted." /></div>
          ) : (
            <>
              <section className="panel glass">
                <header>
                  <h2>Volume &amp; turnaround by workflow</h2>
                  <small>Last {stats?.days ?? 90} days</small>
                </header>
                <div className="wf-table-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Workflow</th>
                        <th>Total</th>
                        <th>Open</th>
                        <th>Approved</th>
                        <th>Rejected</th>
                        <th>Median hours</th>
                        <th>Overdue</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {statsItems.map(row => (
                        <tr key={row.key}>
                          <td><b>{row.name || row.key}</b></td>
                          <td>{row.total}</td>
                          <td>{row.open}</td>
                          <td>{row.approved}</td>
                          <td>{row.rejected}</td>
                          <td>{row.median_hours != null ? `${row.median_hours} h` : "—"}</td>
                          <td style={{ color: row.overdue > 0 ? "var(--st-crit)" : undefined }}>
                            {row.overdue}
                          </td>
                          <td>{row.amount ? fmt(row.amount, row.amount % 1 === 0 ? 0 : 2) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {monthlyTotals.rows.length > 0 && (
                <section className="panel glass">
                  <header>
                    <h2>Approved amount by month</h2>
                    <small>{monthlyTotals.rows.length} month(s)</small>
                  </header>
                  <div className="wf-chart">
                    {monthlyTotals.rows.map(m => (
                      <div key={m.month} className="wf-bar-row" title={m.detail}>
                        <span className="mono">{m.month}</span>
                        <div className="wf-bar-track">
                          <div
                            className="wf-bar-fill"
                            style={{ width: `${Math.max(2, (m.total / monthlyTotals.max) * 100)}%` }}
                          />
                        </div>
                        <span className="mono" style={{ fontWeight: 650 }}>
                          {fmt(m.total, m.total % 1 === 0 ? 0 : 2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
