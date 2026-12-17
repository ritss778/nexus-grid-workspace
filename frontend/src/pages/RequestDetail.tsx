import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { isSafeImageMime } from "../lib/safe";
import { fmt, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton } from "../components/ui";
import {
  fmtBytes,
  fmtWfTime,
  StatusPill,
  validateWfFields,
  WfFileInput,
  WfForm,
  type WfAction,
  type WfField,
  type WfFileUpload,
  type WfRequestDetail,
} from "../components/WfForm";
import "../next/requests.css";
import { useApp } from "../store";

function StockLinesTable({ raw }: { raw: unknown }) {
  const rows = Array.isArray(raw)
    ? raw.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    : [];
  if (rows.length === 0) return <span>—</span>;
  return (
    <div className="wf-table-wrap">
      <table className="t st-req-lines">
        <thead>
          <tr>
            <th style={{ width: 84 }}>Qty</th>
            <th style={{ width: 84 }}>Unit</th>
            <th>Item</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((ln, idx) => (
            <tr key={`${String(ln.item_id ?? idx)}-${idx}`}>
              <td className="mono">{String(ln.qty ?? "—")}</td>
              <td className="faint">{String(ln.unit || "—")}</td>
              <td><b>{String(ln.label || ln.name || (ln.item_id ? `#${ln.item_id}` : "—"))}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatFieldVal(f: WfField, raw: unknown, data: Record<string, unknown>, reqCurrency: string): string {
  if (raw === undefined || raw === null || raw === "") return "—";
  const t = f.type || "text";
  if (t === "checkbox") return raw ? "Yes" : "No";
  if (Array.isArray(raw)) return raw.length ? raw.map(String).join(", ") : "—";
  if (t === "money") {
    const n = Number(raw);
    const cur = String(data.currency || reqCurrency || "").trim();
    const numStr = Number.isFinite(n) ? fmt(n, n % 1 === 0 ? 0 : 2) : String(raw);
    return cur ? `${numStr} ${cur}` : numStr;
  }
  if (t === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? fmt(n, n % 1 === 0 ? 0 : 2) : String(raw);
  }
  if (t === "datetime") return fmtWfTime(String(raw));
  return String(raw);
}

const STEP_STATE_LABEL: Record<string, string> = {
  done: "Done",
  current: "Current",
  waiting: "Waiting",
  skipped: "Skipped",
};

export default function RequestDetail() {
  const { id } = useParams();
  const { me, toast } = useApp();

  const [req, setReq] = useState<WfRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Action panel state
  const [actData, setActData] = useState<Record<string, unknown>>({});
  const [actComment, setActComment] = useState("");
  const [actFiles, setActFiles] = useState<WfFileUpload[]>([]);
  const [actBusy, setActBusy] = useState(false);

  // Standalone comment state
  const [noteText, setNoteText] = useState("");
  const [noteFiles, setNoteFiles] = useState<WfFileUpload[]>([]);
  const [noteBusy, setNoteBusy] = useState(false);

  // Cancel modal state
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);

  const [watchBusy, setWatchBusy] = useState(false);
  const aliveRef = useRef(true);
  const reqSeqRef = useRef(0);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const d = await api.get<WfRequestDetail>(`/api/wf/requests/${encodeURIComponent(id)}`);
      if (!aliveRef.current || seq !== reqSeqRef.current) return;
      setReq(d);
      setErr("");
      setActData(d.status === "returned" ? { ...(d.data || {}) } : {});
      setActComment("");
      setActFiles([]);
    } catch (e) {
      if (!aliveRef.current || seq !== reqSeqRef.current) return;
      setErr((e as Error).message);
    } finally {
      if (aliveRef.current && seq === reqSeqRef.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const fields = useMemo(() => (Array.isArray(req?.fields) ? req.fields : []), [req]);
  const steps = useMemo(() => (Array.isArray(req?.steps) ? req.steps : []), [req]);
  const events = useMemo(() => (Array.isArray(req?.events) ? req.events : []), [req]);
  const files = useMemo(() => (Array.isArray(req?.files) ? req.files : []), [req]);
  const actions = useMemo(() => (Array.isArray(req?.actions) ? req.actions : []), [req]);
  const actionFields = useMemo(() => (Array.isArray(req?.action_fields) ? req.action_fields : []), [req]);
  const watchers = useMemo(() => (Array.isArray(req?.watchers) ? req.watchers : []), [req]);

  const myUser = me.user.username.toLowerCase();
  const isWatching = watchers.map(w => w.toLowerCase()).includes(myUser);

  const extraDataEntries = useMemo(() => {
    const data = req?.data || {};
    const known = new Set(fields.map(f => f.key));
    return Object.entries(data).filter(([k, v]) => !known.has(k) && v !== undefined && v !== null && v !== "");
  }, [req, fields]);

  const runAction = async (a: WfAction) => {
    if (!req || actBusy) return;
    if (a.comment === "required" && !actComment.trim()) {
      toast("Please add a comment before continuing.");
      return;
    }
    const partial = a.outcome === "reject" || a.outcome === "back";
    const fErr = validateWfFields(actionFields, actData, actFiles, partial);
    if (fErr) {
      toast(fErr);
      return;
    }
    setActBusy(true);
    try {
      await api.post(`/api/wf/requests/${req.id}/act`, {
        action: a.key,
        comment: actComment.trim(),
        data: actData,
        files: actFiles,
      });
      toast(`${a.label} saved`);
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setActBusy(false);
    }
  };

  const toggleWatch = async () => {
    if (!req || watchBusy) return;
    setWatchBusy(true);
    try {
      await api.post(`/api/wf/requests/${req.id}/watch`, { off: isWatching });
      toast(isWatching ? "Stopped watching" : "Watching this request");
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setWatchBusy(false);
    }
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!req || noteBusy) return;
    if (!noteText.trim() && noteFiles.length === 0) {
      toast("Write a comment or attach a file.");
      return;
    }
    setNoteBusy(true);
    try {
      await api.post(`/api/wf/requests/${req.id}/comment`, {
        comment: noteText.trim(),
        files: noteFiles,
      });
      setNoteText("");
      setNoteFiles([]);
      toast("Comment added");
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setNoteBusy(false);
    }
  };

  const confirmCancel = async () => {
    if (!req || cancelBusy) return;
    setCancelBusy(true);
    try {
      await api.post(`/api/wf/requests/${req.id}/cancel`, { comment: cancelReason.trim() });
      setCancelOpen(false);
      setCancelReason("");
      toast("Request cancelled");
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setCancelBusy(false);
    }
  };

  if (loading && !req) {
    return (
      <div className="page">
        <Skeleton rows={8} />
      </div>
    );
  }

  if (err && !req) {
    return (
      <div className="page">
        <PageHeader title="Request" icon="clipboard-check" />
        <div className="glass empty err">{err} <button type="button" className="btn sm" onClick={() => void load()}>Retry</button></div>
        <div>
          <Link to="/requests" className="btn">Back to requests</Link>
        </div>
      </div>
    );
  }

  if (!req) return null;

  const anyCommentRequired = actions.some(a => a.comment === "required");
  const hasActionFileField = actionFields.some(f => f.type === "file");

  return (
    <div className="page wf-page">
      <PageHeader
        title={
          <span className="row-flex" style={{ gap: 10 }}>
            <span className="mono" style={{ fontSize: "0.72em", color: "var(--st-muted)" }}>{req.ref}</span>
            <span>{req.title || req.name}</span>
          </span>
        }
        sub={
          <span className="row-flex" style={{ gap: 8, marginTop: 4 }}>
            <span>{req.name}</span>
            <span>·</span>
            <span>Raised by {req.requester_name || req.requester}</span>
            {req.division && (
              <>
                <span>·</span>
                <span>{req.division}</span>
              </>
            )}
            <span>·</span>
            <span>{fmtWfTime(req.created_at)}</span>
            <StatusPill status={req.status} overdue={req.overdue} />
            {req.amount != null && (
              <span className="wf-pill">
                {fmt(req.amount, req.amount % 1 === 0 ? 0 : 2)} {req.currency || ""}
              </span>
            )}
          </span>
        }
        icon={req.icon || "file-text"}
        actions={
          <div className="row-flex">
            <button type="button" className="btn sm" disabled={watchBusy} onClick={toggleWatch}>
              <Icon name="eye" size={14} />
              <span>{isWatching ? "Unwatch" : "Watch"}</span>
            </button>
            {req.can_cancel && (
              <button type="button" className="btn sm danger" onClick={() => setCancelOpen(true)}>
                <Icon name="x" size={14} />
                <span>Cancel request</span>
              </button>
            )}
          </div>
        }
      />

      {/* Stepper */}
      {steps.length > 0 && (
        <section className="panel glass">
          <header>
            <h2>Approval progress</h2>
            <small>
              {steps.filter(s => !s.skipped && s.state === "done").length} of {steps.filter(s => !s.skipped).length} completed
            </small>
          </header>
          <div className="wf-stepper">
            {steps.map(s => {
              const st = s.skipped ? "skipped" : s.state;
              return (
                <div key={s.index} className={`wf-step ${st}`}>
                  <div className="wf-step-top">
                    <span>Step {s.index + 1}</span>
                    <span>{STEP_STATE_LABEL[st] || st}</span>
                  </div>
                  <b title={s.name || ""}>{s.name || `Step ${s.index + 1}`}</b>
                  <small title={s.who}>{s.who}</small>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Action panel (when waiting on current user) */}
      {actions.length > 0 && (
        <section className="panel glass" style={{ borderColor: "var(--st-accent)" }}>
          <header>
            <h2>{req.status === "returned" ? "Changes requested — update & resubmit" : "Your action required"}</h2>
            {req.step?.name && <small>{req.step.name}</small>}
          </header>

          <div className="wf-form" style={{ maxWidth: 700 }}>
            {actionFields.length > 0 && (
              <WfForm
                fields={actionFields}
                value={actData}
                onChange={setActData}
                files={actFiles}
                onFilesChange={setActFiles}
              />
            )}

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="wf-act-comment">
                <span>Comment</span>
                {anyCommentRequired && (
                  <small className="faint" style={{ fontWeight: 400 }}>
                    (required for {actions.filter(a => a.comment === "required").map(a => a.label).join(" / ")})
                  </small>
                )}
              </label>
              <textarea
                id="wf-act-comment"
                className="input"
                rows={3}
                placeholder="Add a note or reason…"
                value={actComment}
                onChange={e => setActComment(e.target.value)}
              />
            </div>

            {!hasActionFileField && (
              <div className="wf-field">
                <label className="wf-field-lbl">Attach files (optional)</label>
                <WfFileInput files={actFiles} onChange={setActFiles} />
              </div>
            )}

            <div className="row-flex">
              {actions.map(a => (
                <button
                  key={a.key}
                  type="button"
                  disabled={actBusy}
                  className={`btn${a.style === "primary" ? " primary" : a.style === "danger" ? " danger" : ""}`}
                  onClick={() => runAction(a)}
                >
                  {actBusy ? "Working…" : a.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      <div className="wf-detail-grid">
        {/* Left column: Submitted data + Files */}
        <div className="wf-col">
          <section className="panel glass">
            <header>
              <h2>Request details</h2>
              <small>{req.category}</small>
            </header>
            {fields.length === 0 && extraDataEntries.length === 0 ? (
              <div className="faint">No form fields on this request.</div>
            ) : (
              <div className="wf-kv">
                {fields.map(f => {
                  if (!f.key || f.type === "file") return null;
                  if (f.key === "currency" && fields.some(x => x.type === "money")) return null;
                  if (f.type === "stock_lines") {
                    return (
                      <div key={f.key} className="wf-kv-item" style={{ gridColumn: "1 / -1" }}>
                        <small>{f.label || f.key}</small>
                        <StockLinesTable raw={req.data?.[f.key]} />
                      </div>
                    );
                  }
                  return (
                    <div key={f.key} className="wf-kv-item">
                      <small>{f.label || f.key}</small>
                      <div>{formatFieldVal(f, req.data?.[f.key], req.data || {}, req.currency)}</div>
                    </div>
                  );
                })}
                {extraDataEntries.map(([k, v]) => {
                  const isLines =
                    k === "lines" &&
                    Array.isArray(v) &&
                    v.some(x => x && typeof x === "object" && "item_id" in x);
                  if (isLines) {
                    return (
                      <div key={k} className="wf-kv-item" style={{ gridColumn: "1 / -1" }}>
                        <small>Items</small>
                        <StockLinesTable raw={v} />
                      </div>
                    );
                  }
                  return (
                    <div key={k} className="wf-kv-item">
                      <small>{k}</small>
                      <div>{Array.isArray(v) ? v.join(", ") : String(v)}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel glass">
            <header>
              <h2>Files</h2>
              <small>{files.length}</small>
            </header>
            {files.length === 0 ? (
              <div className="faint">No files attached.</div>
            ) : (
              <div className="wf-file-list" style={{ marginTop: 0 }}>
                {files.map(f => {
                  const href = `/app/api/wf/files/${f.id}`;
                  const isImg = isSafeImageMime(f.mime);
                  return (
                    <div key={f.id} className="wf-file-item">
                      {isImg ? (
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          <img className="wf-file-thumb" src={href} alt={f.name} width={44} height={44} loading="lazy" decoding="async" />
                        </a>
                      ) : (
                        <span className="wf-file-ic">
                          <Icon name="file-text" size={18} />
                        </span>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <a
                          href={href}
                          download={f.name}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ fontWeight: 600, fontSize: 13.5, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {f.name}
                        </a>
                        <small className="faint">
                          {fmtBytes(f.size)} · {f.by || "unknown"} · {fmtWfTime(f.at)}
                        </small>
                      </div>
                      <a className="btn sm" href={href} download={f.name} target="_blank" rel="noopener noreferrer">
                        <Icon name="download" size={13} />
                        <span>Download</span>
                      </a>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right column: Timeline + Comment + Watchers */}
        <div className="wf-col">
          <section className="panel glass">
            <header>
              <h2>Timeline</h2>
              <small>{events.length} event(s)</small>
            </header>
            {events.length === 0 ? (
              <div className="faint">No activity yet.</div>
            ) : (
              <div className="wf-timeline">
                {events.map((ev, i) => {
                  const extraPairs = Object.entries(ev.data || {}).filter(
                    ([, v]) => v !== undefined && v !== null && v !== "",
                  );
                  return (
                    <div key={i} className="wf-ev">
                      <div className="wf-ev-head">
                        <b>{ev.label || ev.action}</b>
                        <span className="faint" style={{ fontSize: 12.5 }}>
                          by {ev.actor_name || ev.actor || "System"}
                        </span>
                        {ev.step && <span className="wf-pill">{ev.step}</span>}
                        <span className="wf-ev-time">{fmtWfTime(ev.at)}</span>
                      </div>
                      {ev.comment && <div className="wf-ev-comment">{ev.comment}</div>}
                      {extraPairs.length > 0 && (
                        <div className="wf-help">
                          {extraPairs
                            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
                            .join(" · ")}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel glass">
            <header>
              <h2>Add a comment</h2>
              {watchers.length > 0 && <small>Watchers: {watchers.join(", ")}</small>}
            </header>
            <form onSubmit={submitComment} className="wf-form">
              <textarea
                className="input"
                rows={3}
                placeholder="Write an update or question…"
                value={noteText}
                onChange={e => setNoteText(e.target.value)}
              />
              <WfFileInput files={noteFiles} onChange={setNoteFiles} />
              <div>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={noteBusy || (!noteText.trim() && noteFiles.length === 0)}
                >
                  <Icon name="message" size={14} />
                  <span>{noteBusy ? "Sending…" : "Post comment"}</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {cancelOpen && (
        <Modal
          title={`Cancel ${req.ref}`}
          onClose={() => setCancelOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCancelOpen(false)} disabled={cancelBusy}>
                Keep request
              </button>
              <button type="button" className="btn danger" onClick={confirmCancel} disabled={cancelBusy}>
                {cancelBusy ? "Cancelling…" : "Confirm cancel"}
              </button>
            </>
          }
        >
          <div className="wf-form">
            <p style={{ margin: 0 }}>Cancel this request? Pending approvers will no longer be able to act on it.</p>
            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="wf-cancel-why">Reason (optional)</label>
              <input
                id="wf-cancel-why"
                className="input"
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                placeholder="No longer needed…"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
