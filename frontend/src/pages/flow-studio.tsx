import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Badge, Drawer, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar, ViewModeToggle, useViewMode } from "../components/ViewMode";
import { useApp } from "../store";
import "./flow-studio.css";

type TemplateKey = "reminder" | "alert" | "report" | "followup" | "inbound";
type FieldKey =
  | "schedule"
  | "title"
  | "text"
  | "severity"
  | "categories"
  | "wait"
  | "report"
  | "hours"
  | "audience";
type Every = "hour" | "day" | "workday" | "week" | "month";
type Severity = "critical" | "warning" | "info";
type ReportKey = "it" | "requests" | "expiry";

interface Option {
  key: string;
  name: string;
}

interface Template {
  key: TemplateKey;
  name: string;
  icon: string;
  text: string;
  trigger: "schedule" | "alert" | "webhook";
  fields: FieldKey[];
}

interface ScheduleCfg {
  every: Every;
  time: string;
  weekday: number;
  day: number;
}

interface AudienceCfg {
  people: string[];
  roles: string[];
  divisions: string[];
  departments: string[];
}

interface FlowConfig {
  schedule: ScheduleCfg;
  title: string;
  text: string;
  severity: Severity;
  categories: string[];
  wait: number;
  report: ReportKey;
  hours: number;
  audience: AudienceCfg;
}

interface Run {
  at: string | number | null;
  ok: boolean;
  test: boolean;
  sent: number;
  detail: string;
}

interface Flow {
  id: string;
  name: string;
  template: TemplateKey;
  config: FlowConfig;
  active: boolean;
  n8n_id: string | null;
  created_by: string;
  updated_at: string | number | null;
  people: number | null;
  url: string;
  last: Run | null;
}

interface FlowsPayload {
  items: Flow[];
  templates: Template[];
  engine: { ok: boolean; error: string };
  editor: string;
  options: {
    reports: Option[];
    divisions: Option[];
    departments: Option[];
    roles: Option[];
    categories: Option[];
  };
}

interface EngineLogItem {
  id: string;
  status: string;
  at: string | number | null;
}

interface RunsPayload {
  items: Run[];
  engine: EngineLogItem[];
}

interface PersonItem {
  key: string;
  label: string;
  sub: string;
}

type ErrorsMap = Partial<Record<string, string>>;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EVERY_OPTIONS: { key: Every; label: string }[] = [
  { key: "hour", label: "Every hour" },
  { key: "day", label: "Every day" },
  { key: "workday", label: "Every working day" },
  { key: "week", label: "Every week" },
  { key: "month", label: "Every month" },
];
const SEVERITY_OPTIONS: { key: Severity; label: string; desc: string; icon: string; tone: string }[] = [
  { key: "critical", label: "Critical", desc: "Outages and urgent issues", icon: "danger", tone: "crit" },
  { key: "warning", label: "Warning", desc: "Problems to watch closely", icon: "circle-alert", tone: "warn" },
  { key: "info", label: "Info", desc: "Good-to-know notices", icon: "info", tone: "" },
];
const ICON_MAP: Record<string, string> = {
  bell: "bell",
  alert: "danger",
  danger: "danger",
  clock: "clock",
  report: "file-text",
  file: "file-text",
  "file-text": "file-text",
  chart: "chart",
  calendar: "calendar",
  followup: "clock",
  webhook: "link",
  inbound: "inbox",
  inbox: "inbox",
  mail: "mail",
  send: "send",
  zap: "zap",
  settings: "settings",
  sparkles: "sparkles",
};

function resolveIcon(name: string): string {
  return ICON_MAP[name] || name || "zap";
}

function emptyConfig(): FlowConfig {
  return {
    schedule: { every: "week", time: "09:00", weekday: 4, day: 1 },
    title: "",
    text: "",
    severity: "critical",
    categories: [],
    wait: 5,
    report: "it",
    hours: 48,
    audience: { people: [], roles: [], divisions: [], departments: [] },
  };
}

function normalizeConfig(raw?: Partial<FlowConfig> | null): FlowConfig {
  const base = emptyConfig();
  if (!raw) return base;
  return {
    schedule: {
      every: raw.schedule?.every || base.schedule.every,
      time: raw.schedule?.time || base.schedule.time,
      weekday: typeof raw.schedule?.weekday === "number" ? raw.schedule.weekday : base.schedule.weekday,
      day: typeof raw.schedule?.day === "number" ? raw.schedule.day : base.schedule.day,
    },
    title: raw.title ?? "",
    text: raw.text ?? "",
    severity: raw.severity || base.severity,
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    wait: typeof raw.wait === "number" && Number.isFinite(raw.wait) ? raw.wait : base.wait,
    report: raw.report || base.report,
    hours: typeof raw.hours === "number" && Number.isFinite(raw.hours) ? raw.hours : base.hours,
    audience: {
      people: Array.isArray(raw.audience?.people) ? raw.audience.people : [],
      roles: Array.isArray(raw.audience?.roles) ? raw.audience.roles : [],
      divisions: Array.isArray(raw.audience?.divisions) ? raw.audience.divisions : [],
      departments: Array.isArray(raw.audience?.departments) ? raw.audience.departments : [],
    },
  };
}

function cloneConfig(c: FlowConfig): FlowConfig {
  return {
    ...c,
    schedule: { ...c.schedule },
    categories: [...c.categories],
    audience: {
      people: [...c.audience.people],
      roles: [...c.audience.roles],
      divisions: [...c.audience.divisions],
      departments: [...c.audience.departments],
    },
  };
}

function toMs(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    return v > 1e12 ? v : v * 1000;
  }
  const num = Number(v);
  if (Number.isFinite(num) && v.trim() !== "") return num > 1e12 ? num : num * 1000;
  const parsed = Date.parse(v);
  return Number.isNaN(parsed) ? null : parsed;
}

function formatAgo(v: string | number | null | undefined): string {
  const ms = toMs(v);
  if (ms == null) return "—";
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return "just now";
  if (sec < 3600) {
    const m = Math.round(sec / 60);
    return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  }
  if (sec < 86400) {
    const h = Math.round(sec / 3600);
    return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  }
  const d = Math.round(sec / 86400);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

function formatDateTime(v: string | number | null | undefined): string {
  const ms = toMs(v);
  if (ms == null) return "—";
  try {
    return new Date(ms).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function lookupNames(keys: string[], options: Option[]): string[] {
  const map = new Map(options.map(o => [o.key, o.name]));
  return keys.map(k => map.get(k) || k);
}

function describeSchedule(s: ScheduleCfg): string {
  const time = s.time || "09:00";
  switch (s.every) {
    case "hour":
      return "Every hour";
    case "day":
      return `Every day at ${time}`;
    case "workday":
      return `Every working day at ${time}`;
    case "week":
      return `Every ${WEEKDAYS[s.weekday] || "Monday"} at ${time}`;
    case "month":
      return `On day ${s.day || 1} of every month at ${time}`;
    default:
      return "On schedule";
  }
}

function describeAudience(
  aud: AudienceCfg,
  options: FlowsPayload["options"],
  peopleCount: number | null | undefined,
  personLabels?: Record<string, string>
): string {
  const parts: string[] = [];
  const divNames = lookupNames(aud.divisions, options.divisions);
  const deptNames = lookupNames(aud.departments, options.departments);
  const roleNames = lookupNames(aud.roles, options.roles);
  const peopleNames = aud.people.map(k => personLabels?.[k] || k);

  if (divNames.length && deptNames.length) {
    parts.push(`${deptNames.join(", ")} in ${divNames.join(", ")}`);
  } else if (divNames.length) {
    parts.push(divNames.join(", "));
  } else if (deptNames.length) {
    parts.push(deptNames.join(", "));
  }

  if (roleNames.length) parts.push(roleNames.join(", "));
  if (peopleNames.length) {
    parts.push(peopleNames.length <= 2 ? peopleNames.join(", ") : `${peopleNames.length} people`);
  }

  if (!parts.length) return "";
  const base = parts.join(", ");
  if (typeof peopleCount === "number" && Number.isFinite(peopleCount)) {
    return `${base} (${peopleCount} ${peopleCount === 1 ? "person" : "people"})`;
  }
  return base;
}

/** Shared pure sentence generator used on both workflow cards and the builder live preview. */
export function describeFlow(
  templateKey: TemplateKey,
  cfg: FlowConfig,
  options: FlowsPayload["options"],
  peopleCount?: number | null,
  personLabels?: Record<string, string>
): string {
  const who = describeAudience(cfg.audience, options, peopleCount, personLabels);
  const whoText = who || "nobody yet";

  if (templateKey === "reminder") {
    const label = cfg.title.trim() ? `“${cfg.title.trim()}”` : "a reminder";
    return `${describeSchedule(cfg.schedule)}, send ${label} to ${whoText}`;
  }

  if (templateKey === "alert") {
    const sev = cfg.severity || "critical";
    const cats = cfg.categories.length
      ? ` (${lookupNames(cfg.categories, options.categories).join(", ")})`
      : "";
    const wait = Number(cfg.wait) || 0;
    if (wait <= 0) {
      return `When a ${sev} alert${cats} appears, tell ${whoText}`;
    }
    return `When a ${sev} alert${cats} stays open for ${wait} ${wait === 1 ? "minute" : "minutes"}, tell ${whoText}`;
  }

  if (templateKey === "report") {
    const rep = (options.reports.find(r => r.key === cfg.report)?.name || cfg.report || "report").split(":")[0];
    return `${describeSchedule(cfg.schedule)}, send “${rep}” to ${whoText}`;
  }

  if (templateKey === "followup") {
    const hrs = Number(cfg.hours) || 48;
    const extra = who ? ` and ${who}` : "";
    return `Requests waiting longer than ${hrs} ${hrs === 1 ? "hour" : "hours"}: remind the person who decides${extra}`;
  }

  return `When another system sends a message, deliver it to ${whoText}`;
}

function hasAudience(aud: AudienceCfg): boolean {
  return aud.people.length > 0 || aud.roles.length > 0 || aud.divisions.length > 0 || aud.departments.length > 0;
}

function toggleKey(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter(x => x !== key) : [...list, key];
}

function formatLastRun(last: Run | null): { text: string; tone: "ok" | "fail" | "none" } {
  if (!last) return { text: "Not run yet", tone: "none" };
  const when = formatAgo(last.at);
  if (!last.ok) return { text: `failed, ${when}`, tone: "fail" };
  const sentText = `sent to ${last.sent} ${last.sent === 1 ? "person" : "people"}`;
  return { text: `${sentText}, ${when}`, tone: "ok" };
}

function validateFlow(template: Template, name: string, cfg: FlowConfig): ErrorsMap {
  const e: ErrorsMap = {};
  const fields = new Set(template.fields);

  if (!name.trim()) e.name = "Give this workflow a name.";

  if (fields.has("schedule")) {
    if (cfg.schedule.every !== "hour" && !/^\d{2}:\d{2}$/.test(cfg.schedule.time)) {
      e.time = "Choose a time (HH:MM).";
    }
    if (cfg.schedule.every === "month" && (cfg.schedule.day < 1 || cfg.schedule.day > 28)) {
      e.day = "Pick a day between 1 and 28.";
    }
  }

  if (fields.has("wait")) {
    if (!Number.isFinite(cfg.wait) || cfg.wait < 0 || cfg.wait > 240) {
      e.wait = "Enter minutes from 0 to 240.";
    }
  }

  if (fields.has("title") && !cfg.title.trim()) {
    e.title = "Add a short title.";
  }

  if (fields.has("text") && cfg.text.length > 1000) {
    e.text = "Keep the message under 1000 characters.";
  }

  if (fields.has("report") && !cfg.report) {
    e.report = "Pick a report.";
  }

  if (fields.has("hours")) {
    if (!Number.isFinite(cfg.hours) || cfg.hours < 1 || cfg.hours > 720) {
      e.hours = "Enter hours from 1 to 720.";
    }
  }

  if (fields.has("audience") && template.key !== "followup" && !hasAudience(cfg.audience)) {
    e.audience = "Choose at least one person, role, division, or department.";
  }

  return e;
}

const FIRST_ERROR_ORDER = ["name", "time", "day", "wait", "title", "text", "report", "hours", "audience"];

interface BuilderDrawerProps {
  template: Template;
  editing: Flow | null;
  options: FlowsPayload["options"];
  onClose: () => void;
  onSaved: (flow: Flow, keepOpenForInbound: boolean) => void;
}

function BuilderDrawer({ template, editing, options, onClose, onSaved }: BuilderDrawerProps) {
  const { toast } = useApp();
  const initialName = editing?.name ?? "";
  const initialCfg = useMemo(() => normalizeConfig(editing?.config), [editing]);

  const [name, setName] = useState(initialName);
  const [cfg, setCfg] = useState<FlowConfig>(() => cloneConfig(initialCfg));
  const [errors, setErrors] = useState<ErrorsMap>({});
  const [serverErr, setServerErr] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "on">("");
  const [savedInbound, setSavedInbound] = useState<Flow | null>(null);
  const [copied, setCopied] = useState(false);

  // People picker state
  const [pq, setPq] = useState("");
  const [pRes, setPRes] = useState<PersonItem[]>([]);
  const [pBusy, setPBusy] = useState(false);
  const [personLabels, setPersonLabels] = useState<Record<string, string>>({});

  const initialSnap = useMemo(
    () => JSON.stringify({ name: initialName, cfg: initialCfg }),
    [initialName, initialCfg]
  );
  const isDirty = useMemo(
    () => !savedInbound && JSON.stringify({ name, cfg }) !== initialSnap,
    [savedInbound, name, cfg, initialSnap]
  );

  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const copyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  // Debounced people search
  useEffect(() => {
    const q = pq.trim();
    if (q.length < 2) {
      setPRes([]);
      setPBusy(false);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      setPBusy(true);
      try {
        const res = await api.get<{ items: PersonItem[] }>(
          `/api/directory/search?kind=user&q=${encodeURIComponent(q)}`
        );
        if (alive) setPRes(res.items || []);
      } catch {
        if (alive) setPRes([]);
      } finally {
        if (alive) setPBusy(false);
      }
    }, 220);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [pq]);

  const requestClose = useCallback(async () => {
    if (busy) return;
    if (isDirty) {
      const ok = await uiConfirm({
        title: "Discard unsaved changes?",
        text: "You have changes that have not been saved yet.",
        confirmLabel: "Discard",
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  }, [busy, isDirty, onClose]);

  const fields = useMemo(() => new Set(template.fields), [template.fields]);

  const previewText = useMemo(
    () => describeFlow(template.key, cfg, options, editing?.people, personLabels),
    [template.key, cfg, options, editing?.people, personLabels]
  );

  const clearErr = (k: string) => {
    setErrors(prev => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const focusFirstError = (errs: ErrorsMap) => {
    const first = FIRST_ERROR_ORDER.find(k => errs[k]);
    if (!first) return;
    const el = fieldRefs.current[first];
    if (el) {
      el.focus({ preventScroll: false });
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  const submit = async (switchOn: boolean) => {
    setServerErr("");
    const errs = validateFlow(template, name, cfg);
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      focusFirstError(errs);
      return;
    }

    setBusy(switchOn ? "on" : "save");
    try {
      const payload = {
        template: template.key,
        name: name.trim(),
        config: cfg,
      };
      let saved: Flow;
      if (editing) {
        try {
          saved = await api.put<Flow>(`/api/flows/${encodeURIComponent(editing.id)}`, payload);
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            const ok = await uiConfirm({
              title: "Changed in n8n",
              text: "Replace the changes made in n8n?",
              confirmLabel: "Replace",
              danger: true,
            });
            if (!ok) {
              setBusy("");
              return;
            }
            saved = await api.put<Flow>(`/api/flows/${encodeURIComponent(editing.id)}`, {
              ...payload,
              overwrite: true,
            });
          } else {
            throw err;
          }
        }
      } else {
        saved = await api.post<Flow>("/api/flows", payload);
      }

      let note = switchOn ? "Workflow saved and switched on." : "Workflow saved.";
      if (switchOn && !saved.active) {
        try {
          saved = await api.post<Flow>(`/api/flows/${encodeURIComponent(saved.id)}/switch`, { on: true });
        } catch (err) {
          // It exists now: say so and close, or a second press would make a copy.
          note = `Saved, but not switched on: ${err instanceof Error ? err.message : "try the switch again."}`;
        }
      }

      toast(note);
      if (template.key === "inbound") {
        setSavedInbound(saved);
        onSaved(saved, true);
      } else {
        onSaved(saved, false);
      }
    } catch (err) {
      setServerErr(err instanceof Error ? err.message : "Could not save workflow.");
    } finally {
      setBusy("");
    }
  };

  const copyUrl = (url: string) => {
    if (!url) return;
    navigator.clipboard
      ?.writeText(url)
      .then(() => {
        setCopied(true);
        window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => toast("Could not copy address."));
  };

  const showWhen =
    fields.has("schedule") || fields.has("severity") || fields.has("categories") || fields.has("wait");
  const showWhat =
    fields.has("title") || fields.has("text") || fields.has("report") || fields.has("hours");
  const showWho = fields.has("audience");

  const drawerFooter = savedInbound ? (
    <div className="fs-drawer-foot">
      <button type="button" className="fs-btn primary" onClick={onClose}>
        Done
      </button>
    </div>
  ) : (
    <div className="fs-drawer-foot">
      <button type="button" className="fs-btn" onClick={requestClose} disabled={!!busy}>
        Cancel
      </button>
      <button type="button" className="fs-btn" onClick={() => void submit(false)} disabled={!!busy}>
        {busy === "save" ? "Saving…" : "Save"}
      </button>
      <button type="button" className="fs-btn primary" onClick={() => void submit(true)} disabled={!!busy}>
        {busy === "on" ? "Saving…" : "Save and switch on"}
      </button>
    </div>
  );

  if (savedInbound) {
    return (
      <Drawer
        wide
        title={`${savedInbound.name} is ready`}
        sub={template.name}
        onClose={onClose}
        footer={drawerFooter}
      >
        <div className="fs-webhook-box">
          <b>Web address</b>
          <p className="fs-hint">
            Send a message here from another system. Anyone on the office network who knows the address can use it.
          </p>
          <div className="fs-url-row">
            <code className="fs-url-code">{savedInbound.url || "—"}</code>
            <button
              type="button"
              className="fs-btn"
              onClick={() => copyUrl(savedInbound.url)}
              disabled={!savedInbound.url}
            >
              <Icon name={copied ? "check" : "copy"} size={15} />
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <small className="fs-hint">Example request (POST, JSON):</small>
          <pre className="fs-code">{`{ "title": "Server backup finished", "text": "All files copied." }`}</pre>
        </div>
      </Drawer>
    );
  }

  return (
    <Drawer
      wide
      title={editing ? `Edit ${editing.name}` : template.name}
      sub={template.text}
      onClose={requestClose}
      footer={drawerFooter}
    >
      <div className="fs-preview" aria-live="polite">
        <small>What this workflow will do</small>
        <p>{previewText}</p>
      </div>

      {serverErr && (
        <div className="fs-banner err" role="alert" style={{ marginBottom: 14 }}>
          <span className="fs-banner-ic">
            <Icon name="danger" size={18} />
          </span>
          <div className="fs-banner-body">
            <b>Could not save</b>
            <small>{serverErr}</small>
          </div>
        </div>
      )}

      <form
        className="fs-form"
        onSubmit={e => {
          e.preventDefault();
          void submit(false);
        }}
        noValidate
      >
        {/* NAME */}
        <div className="fs-group">
          <div className="fs-field">
            <label className="fs-label" htmlFor="fs-name">
              Name
            </label>
            <input
              id="fs-name"
              ref={el => {
                fieldRefs.current.name = el;
              }}
              className="fs-input"
              value={name}
              onChange={e => {
                setName(e.target.value);
                clearErr("name");
              }}
              placeholder="e.g. Friday timesheet reminder"
              aria-invalid={!!errors.name}
              aria-describedby={errors.name ? "fs-name-err" : undefined}
              maxLength={120}
            />
            {errors.name && (
              <span id="fs-name-err" className="fs-err-msg" role="alert">
                <Icon name="danger" size={14} /> {errors.name}
              </span>
            )}
          </div>
        </div>

        {/* WHEN */}
        {showWhen && (
          <div className="fs-group">
            <h3 className="fs-group-title">When</h3>

            {fields.has("schedule") && (
              <>
                <div className="fs-field">
                  <span className="fs-label">How often</span>
                  <div className="fs-chips" role="radiogroup" aria-label="How often">
                    {EVERY_OPTIONS.map(opt => (
                      <button
                        key={opt.key}
                        type="button"
                        role="radio"
                        aria-checked={cfg.schedule.every === opt.key}
                        className={`fs-chip${cfg.schedule.every === opt.key ? " on" : ""}`}
                        onClick={() =>
                          setCfg(prev => ({ ...prev, schedule: { ...prev.schedule, every: opt.key } }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {cfg.schedule.every !== "hour" && (
                  <div className="fs-row-2">
                    {cfg.schedule.every === "week" && (
                      <div className="fs-field">
                        <label className="fs-label" htmlFor="fs-weekday">
                          Day of the week
                        </label>
                        <select
                          id="fs-weekday"
                          className="fs-select"
                          value={cfg.schedule.weekday}
                          onChange={e =>
                            setCfg(prev => ({
                              ...prev,
                              schedule: { ...prev.schedule, weekday: Number(e.target.value) },
                            }))
                          }
                        >
                          {WEEKDAYS.map((d, i) => (
                            <option key={d} value={i}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {cfg.schedule.every === "month" && (
                      <div className="fs-field">
                        <label className="fs-label" htmlFor="fs-monthday">
                          Day of the month
                        </label>
                        <input
                          id="fs-monthday"
                          ref={el => {
                            fieldRefs.current.day = el;
                          }}
                          className="fs-input"
                          type="number"
                          min={1}
                          max={28}
                          value={cfg.schedule.day}
                          aria-invalid={!!errors.day}
                          aria-describedby={errors.day ? "fs-day-err" : undefined}
                          onChange={e => {
                            setCfg(prev => ({
                              ...prev,
                              schedule: { ...prev.schedule, day: Number(e.target.value) },
                            }));
                            clearErr("day");
                          }}
                        />
                        {errors.day && (
                          <span id="fs-day-err" className="fs-err-msg" role="alert">
                            <Icon name="danger" size={14} /> {errors.day}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="fs-field">
                      <label className="fs-label" htmlFor="fs-time">
                        Time
                      </label>
                      <input
                        id="fs-time"
                        ref={el => {
                          fieldRefs.current.time = el;
                        }}
                        className="fs-input"
                        type="time"
                        value={cfg.schedule.time}
                        aria-invalid={!!errors.time}
                        aria-describedby={errors.time ? "fs-time-err" : undefined}
                        onChange={e => {
                          setCfg(prev => ({
                            ...prev,
                            schedule: { ...prev.schedule, time: e.target.value },
                          }));
                          clearErr("time");
                        }}
                      />
                      {errors.time && (
                        <span id="fs-time-err" className="fs-err-msg" role="alert">
                          <Icon name="danger" size={14} /> {errors.time}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {fields.has("severity") && (
              <div className="fs-field">
                <span className="fs-label">Severity</span>
                <div className="fs-radio-grid" role="radiogroup" aria-label="Alert severity">
                  {SEVERITY_OPTIONS.map(s => {
                    const active = cfg.severity === s.key;
                    return (
                      <label
                        key={s.key}
                        className={`fs-radio-card${active ? ` on ${s.tone}` : ""}`}
                      >
                        <input
                          type="radio"
                          name="fs-severity"
                          checked={active}
                          onChange={() => setCfg(prev => ({ ...prev, severity: s.key }))}
                        />
                        <b>
                          <Icon name={s.icon} size={15} /> {s.label}
                        </b>
                        <small>{s.desc}</small>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {fields.has("categories") && (
              <div className="fs-field">
                <span className="fs-label">Alert kinds</span>
                <div className="fs-chips" role="group" aria-label="Alert kinds">
                  <button
                    type="button"
                    aria-pressed={cfg.categories.length === 0}
                    className={`fs-chip${cfg.categories.length === 0 ? " on" : ""}`}
                    onClick={() => setCfg(prev => ({ ...prev, categories: [] }))}
                  >
                    All kinds
                  </button>
                  {options.categories.map(c => {
                    const on = cfg.categories.includes(c.key);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        aria-pressed={on}
                        className={`fs-chip${on ? " on" : ""}`}
                        onClick={() =>
                          setCfg(prev => ({ ...prev, categories: toggleKey(prev.categories, c.key) }))
                        }
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {fields.has("wait") && (
              <div className="fs-field">
                <label className="fs-label" htmlFor="fs-wait">
                  Wait before telling (minutes)
                </label>
                <input
                  id="fs-wait"
                  ref={el => {
                    fieldRefs.current.wait = el;
                  }}
                  className="fs-input"
                  type="number"
                  min={0}
                  max={240}
                  value={cfg.wait}
                  aria-invalid={!!errors.wait}
                  aria-describedby={errors.wait ? "fs-wait-err" : "fs-wait-hint"}
                  onChange={e => {
                    setCfg(prev => ({ ...prev, wait: Number(e.target.value) }));
                    clearErr("wait");
                  }}
                />
                <small id="fs-wait-hint" className="fs-hint">
                  0 sends right away. Maximum 240 minutes.
                </small>
                {errors.wait && (
                  <span id="fs-wait-err" className="fs-err-msg" role="alert">
                    <Icon name="danger" size={14} /> {errors.wait}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* WHAT */}
        {showWhat && (
          <div className="fs-group">
            <h3 className="fs-group-title">What</h3>

            {fields.has("title") && (
              <div className="fs-field">
                <label className="fs-label" htmlFor="fs-title">
                  Title
                </label>
                <input
                  id="fs-title"
                  ref={el => {
                    fieldRefs.current.title = el;
                  }}
                  className="fs-input"
                  value={cfg.title}
                  placeholder="e.g. Hand in timesheets"
                  aria-invalid={!!errors.title}
                  aria-describedby={errors.title ? "fs-title-err" : undefined}
                  maxLength={140}
                  onChange={e => {
                    setCfg(prev => ({ ...prev, title: e.target.value }));
                    clearErr("title");
                  }}
                />
                {errors.title && (
                  <span id="fs-title-err" className="fs-err-msg" role="alert">
                    <Icon name="danger" size={14} /> {errors.title}
                  </span>
                )}
              </div>
            )}

            {fields.has("text") && (
              <div className="fs-field">
                <div className="fs-label-row">
                  <label className="fs-label" htmlFor="fs-text">
                    Message
                  </label>
                  <small className="fs-hint">{cfg.text.length} / 1000</small>
                </div>
                <textarea
                  id="fs-text"
                  ref={el => {
                    fieldRefs.current.text = el;
                  }}
                  className="fs-textarea"
                  value={cfg.text}
                  placeholder="Short message to send"
                  maxLength={1000}
                  aria-invalid={!!errors.text}
                  aria-describedby={errors.text ? "fs-text-err" : undefined}
                  onChange={e => {
                    setCfg(prev => ({ ...prev, text: e.target.value }));
                    clearErr("text");
                  }}
                />
                {errors.text && (
                  <span id="fs-text-err" className="fs-err-msg" role="alert">
                    <Icon name="danger" size={14} /> {errors.text}
                  </span>
                )}
              </div>
            )}

            {fields.has("report") && (
              <div className="fs-field">
                <span className="fs-label">Report</span>
                <div
                  className="fs-radio-grid"
                  role="radiogroup"
                  aria-label="Report"
                  tabIndex={-1}
                  ref={el => {
                    fieldRefs.current.report = el;
                  }}
                >
                  {options.reports.map(r => {
                    const active = cfg.report === r.key;
                    return (
                      <label key={r.key} className={`fs-radio-card${active ? " on" : ""}`}>
                        <input
                          type="radio"
                          name="fs-report"
                          checked={active}
                          onChange={() => {
                            setCfg(prev => ({ ...prev, report: r.key as ReportKey }));
                            clearErr("report");
                          }}
                        />
                        <b>
                          <Icon name="file-text" size={15} /> {r.name}
                        </b>
                      </label>
                    );
                  })}
                </div>
                {errors.report && (
                  <span className="fs-err-msg" role="alert">
                    <Icon name="danger" size={14} /> {errors.report}
                  </span>
                )}
              </div>
            )}

            {fields.has("hours") && (
              <div className="fs-field">
                <label className="fs-label" htmlFor="fs-hours">
                  Waiting longer than (hours)
                </label>
                <input
                  id="fs-hours"
                  ref={el => {
                    fieldRefs.current.hours = el;
                  }}
                  className="fs-input"
                  type="number"
                  min={1}
                  max={720}
                  value={cfg.hours}
                  aria-invalid={!!errors.hours}
                  aria-describedby={errors.hours ? "fs-hours-err" : "fs-hours-hint"}
                  onChange={e => {
                    setCfg(prev => ({ ...prev, hours: Number(e.target.value) }));
                    clearErr("hours");
                  }}
                />
                <small id="fs-hours-hint" className="fs-hint">
                  Between 1 and 720 hours (30 days).
                </small>
                {errors.hours && (
                  <span id="fs-hours-err" className="fs-err-msg" role="alert">
                    <Icon name="danger" size={14} /> {errors.hours}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* WHO */}
        {showWho && (
          <div className="fs-group">
            <h3 className="fs-group-title">Who</h3>

            {template.key === "followup" && (
              <p className="fs-hint">
                The person who has to decide always gets it. Add others only if they should be reminded about their own requests too.
              </p>
            )}

            <div className="fs-field">
              <label className="fs-label" htmlFor="fs-people-q">
                People
              </label>
              <div className="fs-picker">
                <input
                  id="fs-people-q"
                  ref={el => {
                    fieldRefs.current.audience = el;
                  }}
                  className="fs-input"
                  type="search"
                  value={pq}
                  onChange={e => setPq(e.target.value)}
                  placeholder="Type a name to add…"
                  aria-invalid={!!errors.audience}
                  aria-describedby={errors.audience ? "fs-aud-err" : undefined}
                />
                {pBusy && <small className="fs-hint">Searching…</small>}
                {pRes.length > 0 && (
                  <div className="fs-picker-results" role="listbox" aria-label="Matching people">
                    {pRes.map(p => (
                      <button
                        key={p.key}
                        type="button"
                        role="option"
                        aria-selected={cfg.audience.people.includes(p.key)}
                        className="fs-picker-item"
                        onClick={() => {
                          setPersonLabels(prev => ({ ...prev, [p.key]: p.label }));
                          setCfg(prev => ({
                            ...prev,
                            audience: {
                              ...prev.audience,
                              people: prev.audience.people.includes(p.key)
                                ? prev.audience.people
                                : [...prev.audience.people, p.key],
                            },
                          }));
                          setPq("");
                          setPRes([]);
                          clearErr("audience");
                        }}
                      >
                        <b>{p.label}</b>
                        {p.sub && <small>{p.sub}</small>}
                      </button>
                    ))}
                  </div>
                )}
                {cfg.audience.people.length > 0 && (
                  <div className="fs-chips" aria-label="Selected people">
                    {cfg.audience.people.map(k => {
                      const label = personLabels[k] || k;
                      return (
                        <span key={k} className="fs-chip on">
                          {label}
                          <button
                            type="button"
                            className="fs-chip-x"
                            aria-label={`Remove ${label}`}
                            onClick={() =>
                              setCfg(prev => ({
                                ...prev,
                                audience: {
                                  ...prev.audience,
                                  people: prev.audience.people.filter(x => x !== k),
                                },
                              }))
                            }
                          >
                            <Icon name="x" size={13} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {options.roles.length > 0 && (
              <div className="fs-field">
                <span className="fs-label">Roles</span>
                <div className="fs-chips" role="group" aria-label="Roles">
                  {options.roles.map(r => {
                    const on = cfg.audience.roles.includes(r.key);
                    return (
                      <button
                        key={r.key}
                        type="button"
                        aria-pressed={on}
                        className={`fs-chip${on ? " on" : ""}`}
                        onClick={() => {
                          setCfg(prev => ({
                            ...prev,
                            audience: { ...prev.audience, roles: toggleKey(prev.audience.roles, r.key) },
                          }));
                          clearErr("audience");
                        }}
                      >
                        {r.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {options.divisions.length > 0 && (
              <div className="fs-field">
                <span className="fs-label">Divisions</span>
                <div className="fs-chips" role="group" aria-label="Divisions">
                  {options.divisions.map(d => {
                    const on = cfg.audience.divisions.includes(d.key);
                    return (
                      <button
                        key={d.key}
                        type="button"
                        aria-pressed={on}
                        className={`fs-chip${on ? " on" : ""}`}
                        onClick={() => {
                          setCfg(prev => ({
                            ...prev,
                            audience: {
                              ...prev.audience,
                              divisions: toggleKey(prev.audience.divisions, d.key),
                            },
                          }));
                          clearErr("audience");
                        }}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {options.departments.length > 0 && (
              <div className="fs-field">
                <span className="fs-label">Departments</span>
                <div className="fs-chips" role="group" aria-label="Departments">
                  {options.departments.map(d => {
                    const on = cfg.audience.departments.includes(d.key);
                    return (
                      <button
                        key={d.key}
                        type="button"
                        aria-pressed={on}
                        className={`fs-chip${on ? " on" : ""}`}
                        onClick={() => {
                          setCfg(prev => ({
                            ...prev,
                            audience: {
                              ...prev.audience,
                              departments: toggleKey(prev.audience.departments, d.key),
                            },
                          }));
                          clearErr("audience");
                        }}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="fs-hint">
              Divisions and departments together mean &ldquo;this department in these divisions&rdquo;.
            </p>

            {(template.key === "report" || template.key === "alert") && (
              <p className="fs-hint">Everyone gets only what they may see.</p>
            )}

            {errors.audience && (
              <span id="fs-aud-err" className="fs-err-msg" role="alert">
                <Icon name="danger" size={14} /> {errors.audience}
              </span>
            )}
          </div>
        )}
      </form>
    </Drawer>
  );
}

function HistoryDrawer({ flow, onClose }: { flow: Flow; onClose: () => void }) {
  const [data, setData] = useState<RunsPayload | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .get<RunsPayload>(`/api/flows/${encodeURIComponent(flow.id)}/runs`)
      .then(res => {
        if (alive) setData(res);
      })
      .catch(e => {
        if (alive) setErr(e instanceof Error ? e.message : "Could not load history.");
      });
    return () => {
      alive = false;
    };
  }, [flow.id]);

  return (
    <Drawer title="History" sub={flow.name} onClose={onClose}>
      {err && (
        <div className="fs-banner err" role="alert">
          <span className="fs-banner-ic">
            <Icon name="danger" size={18} />
          </span>
          <div className="fs-banner-body">
            <b>Could not load runs</b>
            <small>{err}</small>
          </div>
        </div>
      )}

      {!data && !err && <Skeleton rows={4} />}

      {data && (
        <>
          {data.items.length === 0 ? (
            <EmptyState icon="clock" title="No runs yet." />
          ) : (
            <div className="fs-runs">
              {data.items.map((r, idx) => (
                <article key={idx} className={`fs-run${r.ok ? "" : " fail"}`}>
                  <div className="fs-run-top">
                    <span className={`fs-run-status ${r.ok ? "ok" : "fail"}`}>
                      <Icon name={r.ok ? "circle-check" : "danger"} size={15} />
                      {r.ok
                        ? `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}`
                        : "Failed"}
                    </span>
                    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      {r.test && <Badge tone="info">Test</Badge>}
                      <span className="fs-run-time">{formatDateTime(r.at)}</span>
                    </span>
                  </div>
                  {r.detail && <p className="fs-run-detail">{r.detail}</p>}
                </article>
              ))}
            </div>
          )}

          <details className="fs-engine-log">
            <summary>Engine log ({data.engine.length})</summary>
            {data.engine.length === 0 ? (
              <p className="fs-hint">No engine entries.</p>
            ) : (
              <div className="fs-engine-rows">
                {data.engine.map(item => (
                  <div key={item.id} className="fs-engine-row">
                    <code>{item.id}</code>
                    <Badge tone={item.status === "success" ? "ok" : item.status === "error" ? "crit" : undefined}>
                      {item.status || "—"}
                    </Badge>
                    <span className="fs-run-time">{formatDateTime(item.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </details>
        </>
      )}
    </Drawer>
  );
}

export default function FlowStudio() {
  const { toast } = useApp();
  const [data, setData] = useState<FlowsPayload | null>(null);
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "on" | "off">("all");
  const [viewMode, setViewMode] = useViewMode("flow-studio", "cards");
  const [busyId, setBusyId] = useState("");
  const [testingId, setTestingId] = useState("");

  const [builder, setBuilder] = useState<{ template: Template; editing: Flow | null } | null>(null);
  const [historyFlow, setHistoryFlow] = useState<Flow | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<FlowsPayload>("/api/flows");
      setData(res);
      setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load workflows.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = useCallback(
    async (flow: Flow) => {
      if (busyId === flow.id) return;
      const nextOn = !flow.active;
      setBusyId(flow.id);
      setData(prev =>
        prev
          ? {
              ...prev,
              items: prev.items.map(f => (f.id === flow.id ? { ...f, active: nextOn } : f)),
            }
          : prev
      );
      try {
        const updated = await api.post<Flow>(`/api/flows/${encodeURIComponent(flow.id)}/switch`, {
          on: nextOn,
        });
        setData(prev =>
          prev ? { ...prev, items: prev.items.map(f => (f.id === flow.id ? updated : f)) } : prev
        );
        toast(nextOn ? `${flow.name} switched on.` : `${flow.name} switched off.`);
      } catch (e) {
        setData(prev =>
          prev
            ? {
                ...prev,
                items: prev.items.map(f => (f.id === flow.id ? { ...f, active: flow.active } : f)),
              }
            : prev
        );
        toast(e instanceof Error ? e.message : "Could not switch workflow.");
      } finally {
        setBusyId("");
      }
    },
    [busyId, toast]
  );

  const handleTest = useCallback(
    async (flow: Flow) => {
      if (testingId) return;
      setTestingId(flow.id);
      try {
        const res = await api.post<{ ok: boolean; sent: number; message: string }>(
          `/api/flows/${encodeURIComponent(flow.id)}/test`
        );
        toast(res.message || (res.ok ? `Test sent (${res.sent}).` : "Test failed."));
        void load();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Test failed.");
      } finally {
        setTestingId("");
      }
    },
    [testingId, toast, load]
  );

  const handleRemove = useCallback(
    async (flow: Flow) => {
      const ok = await uiConfirm({
        title: `Remove “${flow.name}”?`,
        text: "It is switched off and disappears from this list.",
        confirmLabel: "Remove",
        danger: true,
      });
      if (!ok) return;
      setBusyId(flow.id);
      try {
        await api.del(`/api/flows/${encodeURIComponent(flow.id)}`);
        setData(prev => (prev ? { ...prev, items: prev.items.filter(f => f.id !== flow.id) } : prev));
        toast(`${flow.name} removed.`);
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not remove workflow.");
      } finally {
        setBusyId("");
      }
    },
    [toast]
  );

  const closeBuilder = useCallback(() => setBuilder(null), []);
  const handleSaved = useCallback(
    (saved: Flow, keepOpen: boolean) => {
      setData(prev => {
        if (!prev) return prev;
        const exists = prev.items.some(f => f.id === saved.id);
        return {
          ...prev,
          items: exists
            ? prev.items.map(f => (f.id === saved.id ? saved : f))
            : [saved, ...prev.items],
        };
      });
      if (!keepOpen) setBuilder(null);
      void load();
    },
    [load]
  );

  const closeHistory = useCallback(() => setHistoryFlow(null), []);
  const handleSearch = useCallback((v: string) => setQuery(v), []);

  const flows = useMemo(() => data?.items ?? [], [data]);
  const templates = useMemo(() => data?.templates ?? [], [data]);
  const tplMap = useMemo(() => new Map(templates.map(t => [t.key, t])), [templates]);

  const showControls = flows.length > 6;
  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flows.filter(f => {
      if (filter === "on" && !f.active) return false;
      if (filter === "off" && f.active) return false;
      if (q && !f.name.toLowerCase().includes(q) && !f.template.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [flows, filter, query]);

  if (err && !data) {
    return (
      <div className="fs-root">
        <div className="fs-banner err" role="alert">
          <span className="fs-banner-ic">
            <Icon name="danger" size={18} />
          </span>
          <div className="fs-banner-body">
            <b>Could not load workflows</b>
            <small>{err}</small>
          </div>
          <button type="button" className="fs-btn" onClick={() => void load()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="fs-root">
        <Skeleton cards={4} />
      </div>
    );
  }

  const onCount = flows.filter(f => f.active).length;
  const offCount = flows.length - onCount;

  return (
    <div className="fs-root">
      {!data.engine.ok && (
        <div className="fs-banner" role="status">
          <span className="fs-banner-ic">
            <Icon name="danger" size={18} />
          </span>
          <div className="fs-banner-body">
            <b>The workflow engine is not answering. Existing workflows are paused until it is back.</b>
            {data.engine.error && <small>{data.engine.error}</small>}
          </div>
        </div>
      )}

      {/* Start from a template */}
      <section className="fs-section" aria-labelledby="fs-tpl-heading">
        <div className="fs-section-head">
          <h2 id="fs-tpl-heading">Start from a template</h2>
        </div>
        <div className="fs-tpl-grid">
          {templates.map(t => (
            <button
              key={t.key}
              type="button"
              className="fs-tpl-card"
              onClick={() => setBuilder({ template: t, editing: null })}
            >
              <span className="fs-tpl-ic">
                <Icon name={resolveIcon(t.icon)} size={20} />
              </span>
              <b>{t.name}</b>
              <span>{t.text}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Your workflows */}
      <section className="fs-section" aria-labelledby="fs-list-heading">
        <div className="fs-section-head">
          <h2 id="fs-list-heading">
            Your workflows <span className="fs-count">{flows.length}</span>
          </h2>
          {showControls && (
            <div className="fs-toolbar">
              <SearchBar value={query} onChange={handleSearch} placeholder="Search workflows…" hint="" />
              <div className="fs-chips" role="group" aria-label="Filter by state">
                <button
                  type="button"
                  aria-pressed={filter === "all"}
                  className={`fs-chip${filter === "all" ? " on" : ""}`}
                  onClick={() => setFilter("all")}
                >
                  All <span className="fs-chip-count">{flows.length}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={filter === "on"}
                  className={`fs-chip${filter === "on" ? " on" : ""}`}
                  onClick={() => setFilter("on")}
                >
                  On <span className="fs-chip-count">{onCount}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={filter === "off"}
                  className={`fs-chip${filter === "off" ? " on" : ""}`}
                  onClick={() => setFilter("off")}
                >
                  Off <span className="fs-chip-count">{offCount}</span>
                </button>
              </div>
              <ViewModeToggle mode={viewMode} onChange={setViewMode} />
            </div>
          )}
        </div>

        {flows.length === 0 ? (
          <EmptyState icon="inbox" title="Nothing yet. Pick a template above." />
        ) : filteredFlows.length === 0 ? (
          <EmptyState
            icon="search"
            title="No workflows match your filter."
            action={
              <button
                type="button"
                className="fs-btn"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                Clear filter
              </button>
            }
          />
        ) : (
          <div className={viewMode === "list" ? "fs-flow-list" : "fs-flow-grid"}>
            {filteredFlows.map(flow => {
              const tpl = tplMap.get(flow.template);
              const sentence = describeFlow(
                flow.template,
                normalizeConfig(flow.config),
                data.options,
                flow.people
              );
              const lastRun = formatLastRun(flow.last);

              return (
                <article
                  key={flow.id}
                  className={`fs-flow-card${flow.active ? " active" : ""}${viewMode === "list" ? " row" : ""}`}
                >
                  <div className="fs-flow-top">
                    <span className="fs-flow-ic">
                      <Icon name={resolveIcon(tpl?.icon || flow.template)} size={20} />
                    </span>
                    <div className="fs-flow-head">
                      <div className="fs-flow-title">
                        <h3>{flow.name}</h3>
                        <Badge tone={flow.active ? "ok" : undefined}>{flow.active ? "On" : "Off"}</Badge>
                      </div>
                      <p className="fs-sentence">{sentence}</p>
                      <div className="fs-meta">
                        <span
                          className={
                            lastRun.tone === "ok"
                              ? "fs-meta-ok"
                              : lastRun.tone === "fail"
                                ? "fs-meta-bad"
                                : undefined
                          }
                        >
                          <Icon
                            name={
                              lastRun.tone === "ok"
                                ? "circle-check"
                                : lastRun.tone === "fail"
                                  ? "danger"
                                  : "clock"
                            }
                            size={13}
                          />
                          {lastRun.text}
                        </span>
                        {flow.last?.test && <Badge tone="info">Test</Badge>}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={flow.active}
                      aria-label={`${flow.name} on or off`}
                      className="fs-switch"
                      disabled={busyId === flow.id}
                      onClick={() => void handleToggle(flow)}
                    />
                  </div>

                  <div className="fs-actions">
                    <button
                      type="button"
                      className="fs-btn"
                      onClick={() => {
                        if (tpl) setBuilder({ template: tpl, editing: flow });
                      }}
                    >
                      <Icon name="pencil" size={14} /> Edit
                    </button>
                    <button
                      type="button"
                      className="fs-btn"
                      disabled={testingId === flow.id}
                      onClick={() => void handleTest(flow)}
                    >
                      <Icon name="play" size={14} /> {testingId === flow.id ? "Testing…" : "Test"}
                    </button>
                    {flow.url && (
                      <button
                        type="button"
                        className="fs-btn"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(flow.url)
                            .then(() => toast("Web address copied."))
                            .catch(() => toast(flow.url))
                        }
                      >
                        <Icon name="copy" size={14} /> Copy address
                      </button>
                    )}
                    <button type="button" className="fs-btn" onClick={() => setHistoryFlow(flow)}>
                      <Icon name="history" size={14} /> History
                    </button>
                    <button
                      type="button"
                      className="fs-btn danger"
                      disabled={busyId === flow.id}
                      onClick={() => void handleRemove(flow)}
                    >
                      <Icon name="trash" size={14} /> Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {data.editor && (
        <footer className="fs-footer">
          <a
            href={data.editor}
            target="_blank"
            rel="noopener noreferrer"
            className="fs-editor-link"
          >
            Open the n8n editor <Icon name="external" size={13} />
          </a>
          <span>For experts. Changes made there are kept until you save the workflow here.</span>
        </footer>
      )}

      {builder && (
        <BuilderDrawer
          template={builder.template}
          editing={builder.editing}
          options={data.options}
          onClose={closeBuilder}
          onSaved={handleSaved}
        />
      )}

      {historyFlow && <HistoryDrawer flow={historyFlow} onClose={closeHistory} />}
    </div>
  );
}
