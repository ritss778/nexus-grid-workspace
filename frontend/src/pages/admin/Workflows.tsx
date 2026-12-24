import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../api";
import { Icon, ICON_NAMES } from "../../components/bits";
import { PageHeader, Skeleton, uiConfirm } from "../../components/ui";
import {
  DelegateCard,
  type WfDefItem,
  type WfField,
  type WfSpec,
  type WfStepSpec,
} from "../../components/WfForm";
import "../../next/requests.css";
import { useApp } from "../../store";

const FALLBACK_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "money",
  "date",
  "datetime",
  "time",
  "select",
  "multiselect",
  "checkbox",
  "person",
  "file",
  "vehicle",
  "driver",
];

interface FieldDraft {
  _uid: string;
  key: string;
  label: string;
  type: string;
  required: boolean;
  optionsStr: string;
  help?: string;
  min?: number;
  max?: number;
  placeholder?: string;
}

interface StepDraft {
  _uid: string;
  key: string;
  name: string;
  kind: string;
  whoJson: string;
  whenJson: string;
  sla_hours: string;
  notify: string;
  actionsJson: string;
  fields?: WfField[];
  escalate?: Record<string, unknown>;
}

let draftUidSeq = 0;
function nextDraftUid(prefix: string): string {
  draftUidSeq += 1;
  return `${prefix}-${draftUidSeq}`;
}

function toFieldDraft(f: WfField): FieldDraft {
  return {
    _uid: nextDraftUid("f"),
    key: f.key || "",
    label: f.label || "",
    type: f.type || "text",
    required: Boolean(f.required),
    optionsStr: Array.isArray(f.options) ? f.options.join(", ") : "",
    help: f.help,
    min: f.min,
    max: f.max,
    placeholder: f.placeholder,
  };
}

function fromFieldDraft(d: FieldDraft): WfField {
  const out: WfField = {
    key: d.key.trim(),
    label: d.label.trim() || d.key.trim(),
    type: d.type || "text",
  };
  if (d.required) out.required = true;
  const opts = d.optionsStr
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  if (opts.length > 0 || d.type === "select" || d.type === "multiselect") {
    out.options = opts;
  }
  if (d.help) out.help = d.help;
  if (d.min !== undefined) out.min = d.min;
  if (d.max !== undefined) out.max = d.max;
  if (d.placeholder) out.placeholder = d.placeholder;
  return out;
}

function toStepDraft(s: WfStepSpec): StepDraft {
  return {
    _uid: nextDraftUid("s"),
    key: s.key || "",
    name: s.name || "",
    kind: s.kind || "approve",
    whoJson: s.who ? JSON.stringify(s.who) : "{}",
    whenJson: s.when ? JSON.stringify(s.when) : "",
    sla_hours: s.sla_hours !== undefined && s.sla_hours !== null ? String(s.sla_hours) : "",
    notify: s.notify || "",
    actionsJson: Array.isArray(s.actions) && s.actions.length > 0 ? JSON.stringify(s.actions, null, 2) : "",
    fields: s.fields,
    escalate: s.escalate,
  };
}

function parseJsonOpt(raw: string, label: string): unknown {
  const t = raw.trim();
  if (!t) return undefined;
  try {
    return JSON.parse(t);
  } catch (e) {
    throw new Error(`${label} is invalid JSON: ${(e as Error).message}`);
  }
}

function fromStepDraft(s: StepDraft, idx: number): WfStepSpec {
  const out: WfStepSpec = {
    name: s.name.trim() || `Step ${idx + 1}`,
    kind: (s.kind || "approve") as WfStepSpec["kind"],
  };
  if (s.key.trim()) out.key = s.key.trim();
  const who = parseJsonOpt(s.whoJson, `Step "${out.name}" who`);
  if (who !== undefined) out.who = who as Record<string, unknown>;
  const when = parseJsonOpt(s.whenJson, `Step "${out.name}" when`);
  if (when !== undefined) out.when = when as Record<string, unknown>;
  if (s.sla_hours.trim() !== "") {
    const n = Number(s.sla_hours);
    if (!Number.isFinite(n) || n < 0) throw new Error(`Step "${out.name}" SLA hours must be a positive number.`);
    out.sla_hours = n;
  }
  if (s.notify.trim()) out.notify = s.notify.trim();
  const actions = parseJsonOpt(s.actionsJson, `Step "${out.name}" actions`);
  if (actions !== undefined) {
    if (!Array.isArray(actions)) throw new Error(`Step "${out.name}" actions must be a JSON array.`);
    out.actions = actions;
  }
  if (Array.isArray(s.fields) && s.fields.length > 0) out.fields = s.fields;
  if (s.escalate) out.escalate = s.escalate;
  return out;
}

function makeEmptySpec(): WfSpec {
  return {
    name: "New workflow",
    category: "General",
    icon: "file-text",
    description: "",
    prefix: "REQ",
    title: "",
    amount: "",
    start: { all: true },
    fields: [{ key: "details", label: "Details", type: "textarea", required: true }],
    steps: [{ key: "approve", name: "Manager approval", kind: "approve", who: { managers: true }, sla_hours: 24 }],
  };
}

export default function Workflows() {
  const { toast } = useApp();

  const [defs, setDefs] = useState<WfDefItem[]>([]);
  const [fieldTypes, setFieldTypes] = useState<string[]>(FALLBACK_FIELD_TYPES);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [err, setErr] = useState("");

  // Selected / edited definition
  const [isNew, setIsNew] = useState(false);
  const [editKey, setEditKey] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [baseSpec, setBaseSpec] = useState<WfSpec>(makeEmptySpec());
  const [fieldDrafts, setFieldDrafts] = useState<FieldDraft[]>([]);
  const [stepDrafts, setStepDrafts] = useState<StepDraft[]>([]);
  const [editorMode, setEditorMode] = useState<"structured" | "raw">("structured");
  const [rawJson, setRawJson] = useState("");
  const [rawErr, setRawErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Webhook settings
  const [webhook, setWebhook] = useState("");
  const [webhookSaving, setWebhookSaving] = useState(false);
  const [togglingKeys, setTogglingKeys] = useState<Set<string>>(() => new Set());
  const aliveRef = useRef(true);
  const reqIdRef = useRef(0);
  const editKeyRef = useRef(editKey);
  const isNewRef = useRef(isNew);
  editKeyRef.current = editKey;
  isNewRef.current = isNew;
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const loadIntoEditor = useCallback((key: string, spec: WfSpec, en: boolean, fresh: boolean) => {
    setIsNew(fresh);
    setEditKey(key);
    setEnabled(en);
    setBaseSpec({ ...spec });
    setFieldDrafts((Array.isArray(spec.fields) ? spec.fields : []).map(toFieldDraft));
    setStepDrafts((Array.isArray(spec.steps) ? spec.steps : []).map(toStepDraft));
    setRawJson(JSON.stringify(spec, null, 2));
    setRawErr("");
    setEditorMode("structured");
  }, []);

  const loadAll = useCallback(async (selectKey?: string) => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    try {
      const [dRes, sRes] = await Promise.all([
        api.get<{ items?: WfDefItem[]; field_types?: string[] }>("/api/wf/definitions"),
        api.get<{ webhook?: string }>("/api/wf/settings").catch(() => null),
      ]);
      if (!aliveRef.current || reqId !== reqIdRef.current) return;
      const items = Array.isArray(dRes?.items) ? dRes.items : [];
      setDefs(items);
      if (Array.isArray(dRes?.field_types) && dRes.field_types.length > 0) {
        setFieldTypes(dRes.field_types);
      }
      if (sRes !== null) {
        setWebhook(sRes?.webhook || "");
      } else {
        toast("Could not load webhook settings.");
      }
      setForbidden(false);
      setErr("");

      const target = (selectKey && items.find(x => x.key === selectKey)) || items[0] || null;
      if (target) {
        loadIntoEditor(target.key, target.spec || {}, target.enabled, false);
      } else {
        loadIntoEditor("new_workflow", makeEmptySpec(), true, true);
      }
    } catch (e) {
      if (!aliveRef.current || reqId !== reqIdRef.current) return;
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true);
      } else {
        setErr((e as Error).message);
      }
    } finally {
      if (aliveRef.current && reqId === reqIdRef.current) setLoading(false);
    }
  }, [loadIntoEditor, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const groupedDefs = useMemo(() => {
    const map = new Map<string, WfDefItem[]>();
    for (const d of defs) {
      const cat = d.spec?.category || "Other";
      const list = map.get(cat) || [];
      list.push(d);
      map.set(cat, list);
    }
    return Array.from(map.entries());
  }, [defs]);

  const buildSpecFromStructured = (): WfSpec => {
    const fields = fieldDrafts.filter(f => f.key.trim()).map(fromFieldDraft);
    const steps = stepDrafts.map(fromStepDraft);
    const next: WfSpec = {
      ...baseSpec,
      name: (baseSpec.name || "").trim(),
      category: (baseSpec.category || "").trim() || "Other",
      icon: (baseSpec.icon || "").trim() || "file-text",
      description: (baseSpec.description || "").trim(),
      prefix: (baseSpec.prefix || "").trim().toUpperCase(),
      title: (baseSpec.title || "").trim(),
      fields,
      steps,
    };
    if (baseSpec.amount && String(baseSpec.amount).trim()) {
      next.amount = String(baseSpec.amount).trim();
    } else {
      delete next.amount;
    }
    return next;
  };

  const switchMode = (next: "structured" | "raw") => {
    if (next === editorMode) return;
    if (next === "raw") {
      try {
        const spec = buildSpecFromStructured();
        setRawJson(JSON.stringify(spec, null, 2));
        setRawErr("");
        setEditorMode("raw");
      } catch (e) {
        toast((e as Error).message);
      }
    } else {
      try {
        const parsed = JSON.parse(rawJson) as WfSpec;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setRawErr("JSON root must be an object.");
          return;
        }
        setBaseSpec(parsed);
        setFieldDrafts((Array.isArray(parsed.fields) ? parsed.fields : []).map(toFieldDraft));
        setStepDrafts((Array.isArray(parsed.steps) ? parsed.steps : []).map(toStepDraft));
        setRawErr("");
        setEditorMode("structured");
      } catch (e) {
        setRawErr((e as Error).message);
      }
    }
  };

  const saveDefinition = async () => {
    if (saving || deleting) return;
    const key = editKey.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,47}$/.test(key)) {
      toast("Key must be 2–48 lowercase letters, digits, or _ (starting with a letter).");
      return;
    }
    let spec: WfSpec;
    try {
      if (editorMode === "raw") {
        spec = JSON.parse(rawJson) as WfSpec;
        if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
          throw new Error("Spec JSON must be an object.");
        }
      } else {
        spec = buildSpecFromStructured();
      }
    } catch (e) {
      toast((e as Error).message);
      return;
    }

    setSaving(true);
    try {
      await api.put("/api/wf/definitions", { key, spec, enabled });
      toast(`Saved workflow "${spec.name || key}"`);
      await loadAll(key);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  };

  const toggleDefEnabled = async (d: WfDefItem) => {
    if (togglingKeys.has(d.key)) return;
    const nextEnabled = !d.enabled;
    setTogglingKeys(prev => {
      const next = new Set(prev);
      next.add(d.key);
      return next;
    });
    try {
      await api.put("/api/wf/definitions", { key: d.key, spec: d.spec, enabled: nextEnabled });
      if (!aliveRef.current) return;
      toast(`${d.spec?.name || d.key} ${nextEnabled ? "enabled" : "disabled"}`);
      setDefs(prev => prev.map(x => (x.key === d.key ? { ...x, enabled: nextEnabled } : x)));
      if (d.key === editKeyRef.current && !isNewRef.current) setEnabled(nextEnabled);
    } catch (e) {
      if (aliveRef.current) toast((e as Error).message);
    } finally {
      if (aliveRef.current) {
        setTogglingKeys(prev => {
          const next = new Set(prev);
          next.delete(d.key);
          return next;
        });
      }
    }
  };

  const duplicateCurrent = () => {
    let spec: WfSpec;
    try {
      if (editorMode === "raw") {
        const parsed = JSON.parse(rawJson) as WfSpec;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Spec JSON must be an object.");
        }
        spec = parsed;
      } else {
        spec = buildSpecFromStructured();
      }
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    const base = (editKey || "workflow").replace(/_copy\d*$/, "");
    let n = 1;
    let candidate = `${base.slice(0, 48 - "_copy".length)}_copy`;
    while (defs.some(d => d.key === candidate)) {
      n += 1;
      const suffix = `_copy${n}`;
      candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    }
    loadIntoEditor(
      candidate,
      { ...spec, name: `${spec.name || editKey} (Copy)` },
      true,
      true,
    );
    toast("Duplicated — adjust the key and press Save.");
  };

  const deleteCurrent = async () => {
    if (isNew || !editKey || deleting || saving) return;
    if (!(await uiConfirm({ title: "Delete workflow", text: `Delete workflow "${editKey}"? (If it already has requests, it will be disabled instead to keep history.)`, danger: true, confirmLabel: "Delete" }))) {
      return;
    }
    if (!aliveRef.current) return;
    setDeleting(true);
    try {
      await api.del(`/api/wf/definitions/${encodeURIComponent(editKey)}`);
      toast(`Removed ${editKey}`);
      await loadAll();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      if (aliveRef.current) setDeleting(false);
    }
  };

  const saveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (webhookSaving) return;
    setWebhookSaving(true);
    try {
      await api.put("/api/wf/settings", { webhook: webhook.trim() });
      toast(webhook.trim() ? "Webhook saved" : "Webhook cleared");
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setWebhookSaving(false);
    }
  };

  const moveItem = <T,>(arr: T[], idx: number, dir: -1 | 1): T[] => {
    const next = [...arr];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return next;
    [next[idx], next[target]] = [next[target], next[idx]];
    return next;
  };

  if (loading && defs.length === 0 && !forbidden) {
    return (
      <div className="page">
        <Skeleton rows={8} />
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="page">
        <PageHeader title="Workflows" icon="clipboard-check" />
        <div className="glass empty" style={{ padding: 32, textAlign: "center" }}>
          <b style={{ fontSize: 17 }}>Not allowed</b>
          <p className="faint" style={{ margin: "8px 0 14px" }}>
            Only workflow admins can view or edit workflow definitions.
          </p>
          <div className="row-flex" style={{ justifyContent: "center" }}>
            <Link className="btn" to="/requests">Go to Requests</Link>
            <Link className="btn" to="/">Back to Home</Link>
          </div>
        </div>
      </div>
    );
  }

  if (err && defs.length === 0) {
    return (
      <div className="page">
        <PageHeader title="Workflows" icon="clipboard-check" />
        <div className="glass empty err"><p>{err}</p><button type="button" className="btn sm" onClick={() => void loadAll()}>Retry</button></div>
      </div>
    );
  }

  return (
    <div className="page wf-page">
      <PageHeader
        title="Manage workflows"
        sub="Define request forms, approval chains, SLAs, webhook automation and out-of-office delegation."
        icon="clipboard-check"
        actions={
          <div className="row-flex">
            <Link to="/requests" className="btn sm">
              <Icon name="arrow-left" size={14} />
              <span>Requests</span>
            </Link>
            <button
              type="button"
              className="btn sm primary"
              onClick={() => loadIntoEditor("new_workflow", makeEmptySpec(), true, true)}
            >
              <Icon name="plus" size={14} />
              <span>New workflow</span>
            </button>
          </div>
        }
      />

      <div className="wf-admin-grid">
        {/* Left sidebar: definitions list */}
        <div className="wf-col">
          <section className="panel glass">
            <header>
              <h2>Workflows</h2>
              <small>{defs.length}</small>
            </header>
            {groupedDefs.length === 0 ? (
              <div className="faint">No workflow definitions yet.</div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                {groupedDefs.map(([category, items]) => (
                  <div key={category} style={{ display: "grid", gap: 6 }}>
                    <div className="wf-cat-h">{category}</div>
                    {items.map(d => (
                      <div
                        key={d.key}
                        role="button"
                        tabIndex={0}
                        className={`wf-def-item${!isNew && editKey === d.key ? " on" : ""}`}
                        onClick={() => loadIntoEditor(d.key, d.spec || {}, d.enabled, false)}
                        onKeyDown={e => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            loadIntoEditor(d.key, d.spec || {}, d.enabled, false);
                          }
                        }}
                      >
                        <Icon name={d.spec?.icon || "file-text"} size={16} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {d.spec?.name || d.key}
                          </div>
                          <small className="faint mono">
                            {d.key}{d.open > 0 ? ` · ${d.open} open` : ""}
                          </small>
                        </div>
                        <label
                          className="wf-check"
                          style={{ minHeight: 0 }}
                          title={d.enabled ? "Enabled" : "Disabled"}
                          onClick={e => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`${d.enabled ? "Disable" : "Enable"} ${d.spec?.name || d.key}`}
                            checked={d.enabled}
                            disabled={togglingKeys.has(d.key)}
                            onChange={() => void toggleDefEnabled(d)}
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="panel glass">
            <header>
              <h2>Automation webhook (n8n)</h2>
            </header>
            <form onSubmit={saveWebhook} className="wf-form">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="wf-webhook">Webhook URL</label>
                <input
                  id="wf-webhook"
                  type="url"
                  className="input"
                  placeholder="https://n8n.example.com/webhook/…"
                  value={webhook}
                  onChange={e => setWebhook(e.target.value)}
                />
                <span className="wf-help">Receives created, step, completed, rejected, returned, cancelled and escalated events.</span>
              </div>
              <div className="row-flex">
                <button type="submit" className="btn sm primary" disabled={webhookSaving}>
                  {webhookSaving ? "Saving…" : "Save webhook"}
                </button>
                {webhook && (
                  <button
                    type="button"
                    className="btn sm"
                    disabled={webhookSaving}
                    onClick={async () => {
                      if (webhookSaving) return;
                      setWebhookSaving(true);
                      try {
                        await api.put("/api/wf/settings", { webhook: "" });
                        setWebhook("");
                        toast("Webhook cleared");
                      } catch (e) {
                        toast((e as Error).message);
                      } finally {
                        if (aliveRef.current) setWebhookSaving(false);
                      }
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </form>
          </section>

          <DelegateCard />
        </div>

        {/* Right main: editor */}
        <section className="panel glass">
          <header style={{ flexWrap: "wrap", gap: 8 }}>
            <h2 style={{ minWidth: 0, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" }}>{isNew ? "New workflow" : `Edit: ${baseSpec.name || editKey}`}</h2>
            <div className="seg" style={{ marginLeft: "auto" }}>
              <button
                type="button"
                className={editorMode === "structured" ? "on" : ""}
                onClick={() => switchMode("structured")}
              >
                Structured
              </button>
              <button
                type="button"
                className={editorMode === "raw" ? "on" : ""}
                onClick={() => switchMode("raw")}
              >
                Raw JSON
              </button>
            </div>
          </header>

          <div className="wf-form">
            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="wf-edit-key">Key (lowercase_id)</label>
                <input
                  id="wf-edit-key"
                  className="input mono"
                  value={editKey}
                  disabled={!isNew}
                  placeholder="e.g. cash_advance"
                  onChange={e => setEditKey(e.target.value.toLowerCase())}
                />
              </div>
              <div className="wf-field" style={{ alignContent: "end" }}>
                <label className="wf-check">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={e => setEnabled(e.target.checked)}
                  />
                  <span>Enabled (users can raise this request)</span>
                </label>
              </div>
            </div>

            {editorMode === "raw" ? (
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="wf-raw-json">Workflow spec (JSON)</label>
                <textarea
                  id="wf-raw-json"
                  className="input mono"
                  rows={24}
                  style={{ fontSize: 12.5, lineHeight: 1.45 }}
                  value={rawJson}
                  onChange={e => {
                    setRawJson(e.target.value);
                    setRawErr("");
                  }}
                />
                {rawErr && <div className="err" style={{ fontSize: 12.5 }}>{rawErr}</div>}
              </div>
            ) : (
              <>
                <div className="wf-form-2">
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-name">Name *</label>
                    <input
                      id="wf-spec-name"
                      className="input"
                      value={baseSpec.name || ""}
                      onChange={e => setBaseSpec({ ...baseSpec, name: e.target.value })}
                    />
                  </div>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-category">Category</label>
                    <input
                      id="wf-spec-category"
                      className="input"
                      value={baseSpec.category || ""}
                      placeholder="Finance, HR, Fleet…"
                      onChange={e => setBaseSpec({ ...baseSpec, category: e.target.value })}
                    />
                  </div>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-icon">
                      <span>Icon</span>
                      <Icon name={baseSpec.icon || "file-text"} size={14} />
                    </label>
                    <input
                      id="wf-spec-icon"
                      className="input"
                      list="wf-icon-list"
                      value={baseSpec.icon || ""}
                      placeholder="file-text"
                      onChange={e => setBaseSpec({ ...baseSpec, icon: e.target.value })}
                    />
                    <datalist id="wf-icon-list">
                      {ICON_NAMES.map(n => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </div>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-prefix">Reference prefix</label>
                    <input
                      id="wf-spec-prefix"
                      className="input mono"
                      value={baseSpec.prefix || ""}
                      placeholder="CASH"
                      onChange={e => setBaseSpec({ ...baseSpec, prefix: e.target.value.toUpperCase() })}
                    />
                  </div>
                </div>

                <div className="wf-field">
                  <label className="wf-field-lbl" htmlFor="wf-spec-desc">Description</label>
                  <input
                    id="wf-spec-desc"
                    className="input"
                    value={baseSpec.description || ""}
                    onChange={e => setBaseSpec({ ...baseSpec, description: e.target.value })}
                  />
                </div>

                <div className="wf-form-2">
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-title">Title template</label>
                    <input
                      id="wf-spec-title"
                      className="input"
                      placeholder="{amount} {currency} — {purpose}"
                      value={baseSpec.title || ""}
                      onChange={e => setBaseSpec({ ...baseSpec, title: e.target.value })}
                    />
                  </div>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="wf-spec-amount">Amount field key</label>
                    <input
                      id="wf-spec-amount"
                      className="input mono"
                      placeholder="amount"
                      value={String(baseSpec.amount || "")}
                      onChange={e => setBaseSpec({ ...baseSpec, amount: e.target.value })}
                    />
                  </div>
                </div>

                {/* Fields table */}
                <div className="wf-field" style={{ marginTop: 6 }}>
                  <div className="row-flex" style={{ justifyContent: "space-between" }}>
                    <label className="wf-field-lbl">Form fields ({fieldDrafts.length})</label>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() =>
                        setFieldDrafts([
                          ...fieldDrafts,
                          { _uid: nextDraftUid("f"), key: `field_${fieldDrafts.length + 1}`, label: "", type: "text", required: false, optionsStr: "" },
                        ])
                      }
                    >
                      <Icon name="plus" size={13} />
                      <span>Add field</span>
                    </button>
                  </div>

                  <div className="wf-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Label</th>
                          <th>Type</th>
                          <th>Req</th>
                          <th>Options (comma-separated)</th>
                          <th>Order / Del</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fieldDrafts.map((f, i) => (
                          <tr key={f._uid}>
                            <td>
                              <input
                                className="input mono"
                                aria-label={`Field ${i + 1} key`}
                                style={{ minWidth: 100 }}
                                value={f.key}
                                onChange={e =>
                                  setFieldDrafts(fieldDrafts.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                className="input"
                                aria-label={`Field ${i + 1} label`}
                                style={{ minWidth: 120 }}
                                value={f.label}
                                onChange={e =>
                                  setFieldDrafts(fieldDrafts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <select
                                className="input"
                                aria-label={`Field ${i + 1} type`}
                                value={f.type}
                                onChange={e =>
                                  setFieldDrafts(fieldDrafts.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))
                                }
                              >
                                {fieldTypes.map(t => (
                                  <option key={t} value={t}>{t}</option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Field ${i + 1} required`}
                                checked={f.required}
                                onChange={e =>
                                  setFieldDrafts(fieldDrafts.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                className="input"
                                aria-label={`Field ${i + 1} options`}
                                style={{ minWidth: 140 }}
                                placeholder={f.type === "select" || f.type === "multiselect" ? "Opt 1, Opt 2" : ""}
                                value={f.optionsStr}
                                onChange={e =>
                                  setFieldDrafts(fieldDrafts.map((x, j) => (j === i ? { ...x, optionsStr: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <button
                                type="button"
                                className="ib sm"
                                title="Move up"
                                aria-label="Move field up"
                                disabled={i === 0}
                                onClick={() => setFieldDrafts(moveItem(fieldDrafts, i, -1))}
                              >
                                <Icon name="arrow-up" size={13} />
                              </button>
                              <button
                                type="button"
                                className="ib sm"
                                title="Move down"
                                aria-label="Move field down"
                                disabled={i === fieldDrafts.length - 1}
                                onClick={() => setFieldDrafts(moveItem(fieldDrafts, i, 1))}
                              >
                                <Icon name="arrow-down" size={13} />
                              </button>
                              <button
                                type="button"
                                className="ib sm"
                                title="Remove field"
                                aria-label="Remove field"
                                onClick={() => setFieldDrafts(fieldDrafts.filter((_, j) => j !== i))}
                              >
                                <Icon name="trash" size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Steps list */}
                <div className="wf-field" style={{ marginTop: 8 }}>
                  <div className="row-flex" style={{ justifyContent: "space-between" }}>
                    <label className="wf-field-lbl">Steps ({stepDrafts.length})</label>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() =>
                        setStepDrafts([
                          ...stepDrafts,
                          {
                            _uid: nextDraftUid("s"),
                            key: `step_${stepDrafts.length + 1}`,
                            name: "Approval",
                            kind: "approve",
                            whoJson: '{"managers": true}',
                            whenJson: "",
                            sla_hours: "24",
                            notify: "",
                            actionsJson: "",
                          },
                        ])
                      }
                    >
                      <Icon name="plus" size={13} />
                      <span>Add step</span>
                    </button>
                  </div>

                  <div style={{ display: "grid", gap: 10 }}>
                    {stepDrafts.map((s, i) => (
                      <div key={s._uid} className="wf-step-card">
                        <div className="row-flex" style={{ justifyContent: "space-between" }}>
                          <b>Step {i + 1}</b>
                          <div className="row-flex" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="ib sm"
                              title="Move step up"
                              aria-label="Move step up"
                              disabled={i === 0}
                              onClick={() => setStepDrafts(moveItem(stepDrafts, i, -1))}
                            >
                              <Icon name="arrow-up" size={13} />
                            </button>
                            <button
                              type="button"
                              className="ib sm"
                              title="Move step down"
                              aria-label="Move step down"
                              disabled={i === stepDrafts.length - 1}
                              onClick={() => setStepDrafts(moveItem(stepDrafts, i, 1))}
                            >
                              <Icon name="arrow-down" size={13} />
                            </button>
                            <button
                              type="button"
                              className="ib sm"
                              title="Remove step"
                              aria-label="Remove step"
                              onClick={() => setStepDrafts(stepDrafts.filter((_, j) => j !== i))}
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        </div>

                        <div className="wf-form-2">
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-name`}>Name</label>
                            <input
                              id={`${s._uid}-name`}
                              className="input"
                              value={s.name}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                              }
                            />
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-kind`}>Kind</label>
                            <select
                              id={`${s._uid}-kind`}
                              className="input"
                              value={s.kind}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))
                              }
                            >
                              <option value="approve">approve</option>
                              <option value="act">act</option>
                              <option value="confirm">confirm</option>
                            </select>
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-sla`}>SLA hours</label>
                            <input
                              id={`${s._uid}-sla`}
                              type="number"
                              min={0}
                              className="input"
                              value={s.sla_hours}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, sla_hours: e.target.value } : x)))
                              }
                            />
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-notify`}>Notify requester text</label>
                            <input
                              id={`${s._uid}-notify`}
                              className="input"
                              value={s.notify}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, notify: e.target.value } : x)))
                              }
                            />
                          </div>
                        </div>

                        <div className="wf-form-2">
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-who`}>Who (JSON)</label>
                            <textarea
                              id={`${s._uid}-who`}
                              className="input mono"
                              rows={2}
                              style={{ fontSize: 12 }}
                              value={s.whoJson}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, whoJson: e.target.value } : x)))
                              }
                            />
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`${s._uid}-when`}>When rule (JSON, optional)</label>
                            <textarea
                              id={`${s._uid}-when`}
                              className="input mono"
                              rows={2}
                              style={{ fontSize: 12 }}
                              placeholder='{"field": "amount", "op": ">", "value": 500}'
                              value={s.whenJson}
                              onChange={e =>
                                setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, whenJson: e.target.value } : x)))
                              }
                            />
                          </div>
                        </div>

                        <div className="wf-field">
                          <label className="wf-field-lbl" htmlFor={`${s._uid}-actions`}>Actions (JSON array, optional)</label>
                          <textarea
                            id={`${s._uid}-actions`}
                            className="input mono"
                            rows={2}
                            style={{ fontSize: 12 }}
                            placeholder='[{"key":"approve","label":"Approve","outcome":"next","style":"primary"}]'
                            value={s.actionsJson}
                            onChange={e =>
                              setStepDrafts(stepDrafts.map((x, j) => (j === i ? { ...x, actionsJson: e.target.value } : x)))
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            <div className="row-flex" style={{ paddingTop: 8 }}>
              <button type="button" className="btn primary" disabled={saving || deleting} onClick={saveDefinition}>
                <Icon name="check" size={14} />
                <span>{saving ? "Saving…" : "Save workflow"}</span>
              </button>
              <button type="button" className="btn" onClick={duplicateCurrent} disabled={saving || deleting}>
                <Icon name="copy" size={14} />
                <span>Duplicate</span>
              </button>
              {!isNew && (
                <button type="button" className="btn danger" onClick={deleteCurrent} disabled={deleting || saving}>
                  <Icon name="trash" size={14} />
                  <span>{deleting ? "Deleting…" : "Delete"}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
