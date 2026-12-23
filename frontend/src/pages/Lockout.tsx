import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, UnlockPrompt } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { useApp } from "../store";
import "./lockout.css";

interface Step {
  name: string;
  ok: boolean;
  detail: string;
}

interface OtherState {
  status: "queued" | "running" | "done" | "issues" | "failed";
  steps: Step[];
}

interface DevicesState {
  status: "" | "working" | "done";
  steps: Step[];
}

interface Lockout {
  id: number;
  username: string;
  name: string;
  reason: string;
  status: "active" | "undone";
  by: string;
  at: string;
  steps: Step[];
  other: OtherState | null;
  devices: DevicesState;
  undone_by: string;
  undone_at: string;
  undo_steps: Step[];
  undo_other: OtherState | null;
  by_hand: string[];
}

interface PreviewVpn {
  id: string;
  name: string;
  kind: string;
  online: boolean;
  suggested: boolean;
}

interface PreviewMachine {
  id: string;
  name: string;
  kind: "pc" | "phone";
  online: boolean;
  suggested: boolean;
}

interface PreviewEquipment {
  tag: string;
  name: string;
  category: string;
  serial: string;
}

interface Preview {
  username: string;
  name: string;
  title: string;
  division: string;
  department: string;
  enabled: boolean;
  refusal: string;
  active: number | null;
  is_admin: boolean;
  will: string[];
  vpn: PreviewVpn[];
  machines: PreviewMachine[];
  equipment: PreviewEquipment[];
  problems: string[];
  by_hand: string[];
}

interface PersonHit {
  username: string;
  name?: string;
  title?: string;
  department?: string;
  division?: string;
}

const POLL_MS = 3000;
const POLL_MAX_MS = 5 * 60 * 1000;

function normalizeConfirm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function firstName(full: string): string {
  const part = (full || "").trim().split(/\s+/)[0];
  return part || "person";
}

function fmtWhen(raw?: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function isRunning(lo: Lockout): boolean {
  const busy = (x: OtherState | null) => x?.status === "queued" || x?.status === "running";
  return busy(lo.other) || busy(lo.undo_other) || lo.devices?.status === "working";
}

function hasFailure(lo: Lockout): boolean {
  if (lo.steps.some(s => !s.ok)) return true;
  if (lo.devices?.steps?.some(s => !s.ok)) return true;
  if (lo.other?.steps?.some(s => !s.ok)) return true;
  return lo.other?.status === "failed" || lo.other?.status === "issues";
}

function stepSummary(lo: Lockout): string {
  const all = [...lo.steps, ...(lo.devices?.steps || []), ...(lo.other?.steps || [])];
  const ok = all.filter(s => s.ok).length;
  const bad = all.filter(s => !s.ok).length;
  if (isRunning(lo)) return `${ok} ok · working`;
  if (bad > 0) return `${ok} ok · ${bad} failed`;
  return all.length ? `${ok} ok` : "No steps yet";
}

function handKey(id: number): string {
  return `ga-lockout-hand-${id}`;
}

function loadHandTicks(id: number): Set<string> {
  try {
    const raw = localStorage.getItem(handKey(id));
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function saveHandTicks(id: number, ticks: Set<string>) {
  try {
    localStorage.setItem(handKey(id), JSON.stringify([...ticks]));
  } catch {
    /* ignore quota/private mode */
  }
}

function otherLabel(status: OtherState["status"]): string {
  switch (status) {
    case "queued": return "Waiting to start";
    case "running": return "Working…";
    case "done": return "Done";
    case "issues": return "Finished with issues";
    case "failed": return "Failed";
  }
}

export default function LockoutPage() {
  const { me } = useApp();
  if (!me.user.superadmin) {
    return (
      <div className="page lo-page">
        <PageHeader
          title="Emergency lockout"
          sub="Block one person everywhere at once. You can undo it."
          icon="lock"
        />
        <section className="lo-section">
          <EmptyState icon="lock" title="Only the owner can use this page." />
        </section>
      </div>
    );
  }
  return <LockoutWorkspace />;
}

function LockoutWorkspace() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const viewIdRaw = sp.get("id");
  const viewId = viewIdRaw && /^\d+$/.test(viewIdRaw) ? Number(viewIdRaw) : null;
  const wantUndo = sp.get("undo") === "1";
  const preUser = sp.get("user") || "";

  const [items, setItems] = useState<Lockout[] | null>(null);
  const [listErr, setListErr] = useState("");
  const [unlockAction, setUnlockAction] = useState<null | { label: string; retry: () => void }>(null);
  const [justLockedId, setJustLockedId] = useState<number | null>(null);

  const loadList = useCallback(async () => {
    try {
      const r = await api.get<{ items: Lockout[] }>("/api/lockout");
      setItems(r.items || []);
      setListErr("");
    } catch (e) {
      setListErr((e as Error).message || "Could not load lockouts.");
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const askUnlock = useCallback((label: string, retry: () => void) => {
    setUnlockAction({ label, retry });
  }, []);

  const activeItems = useMemo(() => (items || []).filter(x => x.status === "active"), [items]);
  const historyItems = useMemo(
    () =>
      (items || [])
        .filter(x => x.status === "undone")
        .sort((a, b) => (b.undone_at || b.at || "").localeCompare(a.undone_at || a.at || "")),
    [items],
  );

  const openReport = useCallback(
    (id: number, undo = false) => {
      const next = new URLSearchParams();
      next.set("id", String(id));
      if (undo) next.set("undo", "1");
      setSp(next);
    },
    [setSp],
  );

  // Stable on purpose: the report loads again whenever these change.
  const onFocusHandled = useCallback(() => setJustLockedId(null), []);
  const onChanged = useCallback((updated: Lockout) => {
    setItems(prev => {
      if (!prev) return [updated];
      return prev.some(x => x.id === updated.id) ? prev.map(x => (x.id === updated.id ? updated : x)) : [updated, ...prev];
    });
  }, []);

  const onLocked = useCallback(
    (created: Lockout) => {
      toast(`Locked out ${created.name || created.username}.`);
      setJustLockedId(created.id);
      setItems(prev => [created, ...(prev || []).filter(x => x.id !== created.id)]);
      nav(`/lockout?id=${created.id}`);
    },
    [nav, toast],
  );

  return (
    <div className="page lo-page">
      <PageHeader
        title="Emergency lockout"
        sub="Block one person everywhere at once. You can undo it."
        icon="lock"
      />

      {viewId != null ? (
        <ReportView
          id={viewId}
          focusUndo={wantUndo}
          focusHeading={justLockedId === viewId}
          onFocusHandled={onFocusHandled}
          onChanged={onChanged}
          onBack={() => {
            void loadList();
            setSp({});
          }}
          askUnlock={askUnlock}
        />
      ) : (
        <>
          {listErr && (
            <div className="lo-note crit" role="alert">
              <Icon name="circle-alert" size={16} />
              <div className="lo-note-body">
                <span>{listErr}</span>
              </div>
            </div>
          )}

          {activeItems.length > 0 && (
            <section className="lo-section" aria-labelledby="lo-active-h">
              <div className="lo-section-h">
                <h2 id="lo-active-h">
                  <Icon name="shield" size={16} />
                  Active lockouts
                  <span className="lo-count">{activeItems.length}</span>
                </h2>
              </div>
              <div className="lo-grid two">
                {activeItems.map(lo => {
                  const running = isRunning(lo);
                  const bad = hasFailure(lo);
                  return (
                    <article key={lo.id} className="lo-active-card">
                      <div className="lo-active-top">
                        <div className="lo-active-who">
                          <b>{lo.name || lo.username || "—"}</b>
                          <small>
                            {lo.username || "—"} · Since {fmtWhen(lo.at)}
                          </small>
                        </div>
                        <Badge tone={bad ? "crit" : running ? "warn" : "ok"}>
                          {stepSummary(lo)}
                        </Badge>
                      </div>
                      <p className="lo-reason">{lo.reason || "—"}</p>
                      <div className="lo-row-actions">
                        <button type="button" className="lo-btn sm primary" onClick={() => openReport(lo.id)}>
                          <Icon name="file-text" size={14} />
                          Report
                        </button>
                        <button type="button" className="lo-btn sm" onClick={() => openReport(lo.id, true)}>
                          <Icon name="undo" size={14} />
                          Undo
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          <NewLockoutSection
            initialUser={preUser}
            onOpenReport={id => openReport(id)}
            onLocked={onLocked}
            askUnlock={askUnlock}
          />

          <section className="lo-section" aria-labelledby="lo-history-h">
            <div className="lo-section-h">
              <h2 id="lo-history-h">
                <Icon name="history" size={16} />
                History
              </h2>
            </div>
            {!items ? (
              <Skeleton rows={3} />
            ) : historyItems.length === 0 ? (
              <p className="lo-sub">No undone lockouts yet.</p>
            ) : (
              <div className="lo-history">
                {historyItems.map(lo => (
                  <div key={lo.id} className="lo-hist-row">
                    <div className="lo-hist-main">
                      <b>{lo.name || lo.username || "—"}</b>
                      <small>
                        {lo.username || "—"} · Undone {fmtWhen(lo.undone_at)} by {lo.undone_by || "—"} · Locked {fmtWhen(lo.at)}
                      </small>
                      <small>{lo.reason || "—"}</small>
                    </div>
                    <button type="button" className="lo-btn sm" onClick={() => openReport(lo.id)}>
                      <Icon name="file-text" size={14} />
                      Report
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {unlockAction && (
        <Modal
          title="Confirm your password"
          onClose={() => setUnlockAction(null)}
          width={460}
        >
          <UnlockPrompt
            label={unlockAction.label}
            onCancel={() => setUnlockAction(null)}
            onDone={() => {
              const fn = unlockAction.retry;
              setUnlockAction(null);
              fn();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function NewLockoutSection({
  initialUser,
  onOpenReport,
  onLocked,
  askUnlock,
}: {
  initialUser: string;
  onOpenReport: (id: number) => void;
  onLocked: (lo: Lockout) => void;
  askUnlock: (label: string, retry: () => void) => void;
}) {
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<PersonHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedUser, setSelectedUser] = useState(initialUser);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState("");

  const [pickedMachines, setPickedMachines] = useState<Set<string>>(new Set());
  const [pickedVpn, setPickedVpn] = useState<Set<string>>(new Set());
  const [showOtherVpn, setShowOtherVpn] = useState(false);

  const [reason, setReason] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState("");

  useEffect(() => {
    if (initialUser && initialUser !== selectedUser) {
      setSelectedUser(initialUser);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialUser]);

  // People search
  useEffect(() => {
    if (selectedUser) return;
    let alive = true;
    const trimmed = q.trim();
    if (!trimmed) {
      setPeople([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = window.setTimeout(() => {
      api
        .get<{ people: PersonHit[]; me: string }>(`/api/people?q=${encodeURIComponent(trimmed)}`)
        .then(r => {
          if (alive) setPeople((r.people || []).slice(0, 12));
        })
        .catch(() => {
          if (alive) setPeople([]);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q, selectedUser]);

  // Load preview for selected person
  const loadPreview = useCallback(async (username: string) => {
    setPreviewLoading(true);
    setPreviewErr("");
    setPreview(null);
    setSubmitErr("");
    setShowOtherVpn(false);
    try {
      const p = await api.get<Preview>(`/api/lockout/preview/${encodeURIComponent(username)}`);
      setPreview(p);
      setPickedMachines(new Set((p.machines || []).filter(m => m.suggested).map(m => m.id)));
      setPickedVpn(new Set((p.vpn || []).filter(v => v.suggested).map(v => v.id)));
    } catch (e) {
      setPreviewErr((e as Error).message || "Could not load details for this person.");
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedUser) {
      setPreview(null);
      setPreviewErr("");
      return;
    }
    void loadPreview(selectedUser);
  }, [selectedUser, loadPreview]);

  const suggestedVpn = useMemo(() => (preview?.vpn || []).filter(v => v.suggested), [preview]);
  const otherVpn = useMemo(() => (preview?.vpn || []).filter(v => !v.suggested), [preview]);

  const toggleMachine = (id: string) => {
    setPickedMachines(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleVpn = (id: string) => {
    setPickedVpn(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearPerson = () => {
    setSelectedUser("");
    setPreview(null);
    setPreviewErr("");
    setReason("");
    setConfirmName("");
    setSubmitErr("");
    setShowOtherVpn(false);
  };

  const reasonOk = reason.trim().length >= 3;
  const nameMatches = !!preview && normalizeConfirm(confirmName) === normalizeConfirm(preview.name || preview.username);
  const canSubmit = !!preview && !preview.refusal && preview.active == null && reasonOk && nameMatches && !submitting;

  const submit = useCallback(async () => {
    if (!preview || preview.refusal || preview.active != null) return;
    setSubmitting(true);
    setSubmitErr("");
    const payload = {
      username: preview.username,
      confirm: confirmName.trim(),
      reason: reason.trim(),
      vpn: [...pickedVpn],
      machines: [...pickedMachines],
    };
    try {
      const created = await api.post<Lockout>("/api/lockout", payload);
      onLocked(created);
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) {
        askUnlock("Emergency lockout", () => {
          void submit();
        });
      } else {
        setSubmitErr((e as Error).message || "Could not complete the lockout.");
      }
    } finally {
      setSubmitting(false);
    }
  }, [askUnlock, confirmName, onLocked, pickedMachines, pickedVpn, preview, reason]);

  const blocked = !!preview && (!!preview.refusal || preview.active != null);

  return (
    <section className="lo-section" aria-labelledby="lo-new-h">
      <div className="lo-section-h">
        <h2 id="lo-new-h">
          <Icon name="lock" size={16} />
          Lock someone out
        </h2>
      </div>

      {/* Step 1: Find the person */}
      <div className="lo-step-block">
        <div className="lo-step-head">
          <span className="lo-step-num" aria-hidden="true">1</span>
          <h3>Find the person</h3>
        </div>

        {!selectedUser ? (
          <>
            <SearchBar
              value={q}
              onChange={setQ}
              placeholder="Search name or login…"
              hint=""
              debounce={0}
            />
            <div aria-live="polite">
              {searching ? (
                <Skeleton rows={2} />
              ) : q.trim() && people.length === 0 ? (
                <p className="lo-sub">No matching person found.</p>
              ) : people.length > 0 ? (
                <div className="lo-results" role="list">
                  {people.map(p => (
                    <button
                      key={p.username}
                      type="button"
                      className="lo-person-opt"
                      onClick={() => setSelectedUser(p.username)}
                    >
                      <span className="lo-p-main">
                        <b>{p.name || p.username}</b>
                        <small>{[p.username, p.title, p.department, p.division].filter(Boolean).join(" · ") || "—"}</small>
                      </span>
                      <Icon name="chevron" size={15} />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="lo-sub">Type a name or username to choose someone.</p>
              )}
            </div>
          </>
        ) : (
          <div className="lo-person-card">
            <div className="lo-person-card-info">
              <b>{preview?.name || selectedUser}</b>
              <small>
                {[
                  selectedUser,
                  preview?.title,
                  preview?.division,
                  preview?.department,
                ]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </small>
            </div>
            <button type="button" className="lo-btn sm" onClick={clearPerson} disabled={submitting}>
              Change person
            </button>
          </div>
        )}
      </div>

      {/* Step 2: Check what will happen */}
      {selectedUser && (
        <div className="lo-step-block">
          <div className="lo-step-head">
            <span className="lo-step-num" aria-hidden="true">2</span>
            <h3>Check what will happen</h3>
          </div>

          {previewLoading && <Skeleton rows={5} />}

          {previewErr && (
            <div className="lo-note crit" role="alert">
              <Icon name="circle-alert" size={16} />
              <div className="lo-note-body">
                <span>{previewErr}</span>
                <div className="lo-row-actions">
                  <button type="button" className="lo-btn sm" onClick={() => void loadPreview(selectedUser)}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}

          {preview && (
            <>
              {preview.refusal && (
                <div className="lo-note crit" role="alert">
                  <Icon name="circle-alert" size={16} />
                  <div className="lo-note-body">
                    <b>Cannot lock out this account</b>
                    <span>{preview.refusal}</span>
                  </div>
                </div>
              )}

              {!preview.refusal && preview.active != null && (
                <div className="lo-note warn" role="status">
                  <Icon name="info" size={16} />
                  <div className="lo-note-body">
                    <b>Already locked out</b>
                    <span>This person already has an active lockout.</span>
                    <div className="lo-row-actions">
                      <button type="button" className="lo-btn sm primary" onClick={() => onOpenReport(preview.active!)}>
                        <Icon name="file-text" size={14} />
                        Open report
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {!blocked && (
                <>
                  {preview.is_admin && (
                    <div className="lo-note warn" role="alert">
                      <Icon name="danger" size={16} />
                      <div className="lo-note-body">
                        <b>This person is an administrator.</b>
                      </div>
                    </div>
                  )}

                  {!preview.enabled && (
                    <div className="lo-note">
                      <Icon name="info" size={16} />
                      <div className="lo-note-body">
                        <span>The account is already disabled in AD.</span>
                      </div>
                    </div>
                  )}

                  {preview.problems && preview.problems.length > 0 && (
                    <div className="lo-note warn" role="alert">
                      <Icon name="danger" size={16} />
                      <div className="lo-note-body">
                        <b>Heads up</b>
                        <ul className="lo-list">
                          {preview.problems.map((p, i) => (
                            <li key={i}>{p}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  <div>
                    <p className="lo-subhead">What will happen</p>
                    {preview.will && preview.will.length > 0 ? (
                      <ul className="lo-list" style={{ marginTop: 6 }}>
                        {preview.will.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="lo-sub" style={{ marginTop: 4 }}>—</p>
                    )}
                  </div>

                  {/* Computers and phones */}
                  <div style={{ display: "grid", gap: 8 }}>
                    <p className="lo-subhead">Computers and phones to lock</p>
                    {preview.machines && preview.machines.length > 0 ? (
                      <div className="lo-checks">
                        {preview.machines.map(m => (
                          <label key={m.id} className="lo-check">
                            <input
                              type="checkbox"
                              checked={pickedMachines.has(m.id)}
                              onChange={() => toggleMachine(m.id)}
                            />
                            <span className="lo-check-body">
                              <span className="lo-check-top">
                                <Icon name={m.kind === "phone" ? "smartphone" : "laptop"} size={14} />
                                <b>{m.name || m.id || "—"}</b>
                                {m.suggested && <span className="lo-tag">looks like theirs</span>}
                              </span>
                              <span className="lo-check-meta">
                                {m.kind === "phone" ? "Phone" : "Computer"} · {m.online ? "Online" : "Offline"}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="lo-sub">No computers or phones listed.</p>
                    )}
                  </div>

                  {/* VPN devices */}
                  <div style={{ display: "grid", gap: 8 }}>
                    <p className="lo-subhead">VPN devices to sign out</p>
                    {suggestedVpn.length === 0 && otherVpn.length === 0 ? (
                      <p className="lo-sub">No VPN devices listed.</p>
                    ) : (
                      <div className="lo-checks">
                        {suggestedVpn.map(v => (
                          <label key={v.id} className="lo-check">
                            <input
                              type="checkbox"
                              checked={pickedVpn.has(v.id)}
                              onChange={() => toggleVpn(v.id)}
                            />
                            <span className="lo-check-body">
                              <span className="lo-check-top">
                                <Icon name="shield" size={14} />
                                <b>{v.name || v.id || "—"}</b>
                                <span className="lo-tag">looks like theirs</span>
                              </span>
                              <span className="lo-check-meta">
                                {v.kind || "—"} · {v.online ? "Online" : "Offline"}
                              </span>
                            </span>
                          </label>
                        ))}

                        {showOtherVpn &&
                          otherVpn.map(v => (
                            <label key={v.id} className="lo-check">
                              <input
                                type="checkbox"
                                checked={pickedVpn.has(v.id)}
                                onChange={() => toggleVpn(v.id)}
                              />
                              <span className="lo-check-body">
                                <span className="lo-check-top">
                                  <Icon name="shield" size={14} />
                                  <b>{v.name || v.id || "—"}</b>
                                </span>
                                <span className="lo-check-meta">
                                  {v.kind || "—"} · {v.online ? "Online" : "Offline"}
                                </span>
                              </span>
                            </label>
                          ))}
                      </div>
                    )}

                    {otherVpn.length > 0 && (
                      <div>
                        <button
                          type="button"
                          className="lo-btn sm"
                          aria-expanded={showOtherVpn}
                          onClick={() => setShowOtherVpn(x => !x)}
                        >
                          <Icon name={showOtherVpn ? "chevron-down" : "chevron"} size={14} />
                          {showOtherVpn
                            ? "Hide other VPN devices"
                            : `Show ${otherVpn.length} other VPN device${otherVpn.length === 1 ? "" : "s"}`}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Equipment to collect (read-only) */}
                  <div style={{ display: "grid", gap: 8 }}>
                    <p className="lo-subhead">Equipment to collect</p>
                    {preview.equipment && preview.equipment.length > 0 ? (
                      <div className="lo-equip">
                        {preview.equipment.map((eq, i) => (
                          <div key={`${eq.tag || eq.serial || i}`} className="lo-equip-row">
                            <b>{eq.name || "—"}</b>
                            <small>
                              {[
                                eq.tag ? `Tag ${eq.tag}` : "Tag —",
                                eq.category || "—",
                                eq.serial ? `S/N ${eq.serial}` : "S/N —",
                              ].join(" · ")}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="lo-sub">No assigned equipment.</p>
                    )}
                  </div>

                  {/* By hand */}
                  {preview.by_hand && preview.by_hand.length > 0 && (
                    <div className="lo-quiet">
                      <p className="lo-subhead" style={{ margin: 0 }}>By hand</p>
                      <ul className="lo-list">
                        {preview.by_hand.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Step 3: Confirm */}
      {preview && !blocked && (
        <div className="lo-step-block">
          <div className="lo-step-head">
            <span className="lo-step-num" aria-hidden="true">3</span>
            <h3>Confirm</h3>
          </div>

          <form
            className="lo-form"
            onSubmit={e => {
              e.preventDefault();
              if (canSubmit) void submit();
            }}
          >
            <div className="lo-field">
              <label htmlFor="lo-reason">Reason</label>
              <textarea
                id="lo-reason"
                rows={2}
                required
                minLength={3}
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="For example: stolen laptop, immediate offboarding…"
                disabled={submitting}
              />
              <span className="lo-hint">At least 3 characters.</span>
            </div>

            <div className="lo-field">
              <label htmlFor="lo-confirm-name">
                Type <b>{preview.name || preview.username}</b> to confirm
              </label>
              <input
                id="lo-confirm-name"
                type="text"
                autoComplete="off"
                value={confirmName}
                onChange={e => setConfirmName(e.target.value)}
                placeholder={preview.name || preview.username}
                disabled={submitting}
              />
            </div>

            {submitErr && (
              <div className="lo-note crit" role="alert">
                <Icon name="circle-alert" size={16} />
                <div className="lo-note-body">
                  <span>{submitErr}</span>
                </div>
              </div>
            )}

            <div className="lo-row-actions">
              <button type="submit" className="lo-btn danger-solid" disabled={!canSubmit}>
                <Icon name="lock" size={16} />
                {submitting ? "Locking out…" : `Lock out ${firstName(preview.name || preview.username)}`}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function StepList({ steps, emptyLabel = "No steps." }: { steps: Step[]; emptyLabel?: string }) {
  if (!steps || steps.length === 0) return <p className="lo-sub">{emptyLabel}</p>;
  return (
    <div className="lo-steps">
      {steps.map((s, i) => (
        <div key={`${s.name}-${i}`} className={`lo-step-row${s.ok ? "" : " fail"}`}>
          <span className={`lo-step-icon ${s.ok ? "ok" : "fail"}`} aria-hidden="true">
            <Icon name={s.ok ? "circle-check" : "circle-alert"} size={16} />
          </span>
          <div className="lo-step-main">
            <b>{s.name || "—"}</b>
            <small>{s.detail || "—"}</small>
          </div>
          <span className={`lo-step-state ${s.ok ? "ok" : "fail"}`}>{s.ok ? "OK" : "Failed"}</span>
        </div>
      ))}
    </div>
  );
}

function ReportView({
  id,
  focusUndo,
  focusHeading,
  onFocusHandled,
  onChanged,
  onBack,
  askUnlock,
}: {
  id: number;
  focusUndo: boolean;
  focusHeading: boolean;
  onFocusHandled: () => void;
  onChanged: (lo: Lockout) => void;
  onBack: () => void;
  askUnlock: (label: string, retry: () => void) => void;
}) {
  const { toast } = useApp();
  const [lo, setLo] = useState<Lockout | null>(null);
  const [err, setErr] = useState("");
  const [timedOut, setTimedOut] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [undoConfirm, setUndoConfirm] = useState("");
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoErr, setUndoErr] = useState("");
  const [handTicks, setHandTicks] = useState<Set<string>>(() => loadHandTicks(id));

  const headingRef = useRef<HTMLHeadingElement>(null);
  const undoInputRef = useRef<HTMLInputElement>(null);
  const pollStartRef = useRef<number>(Date.now());

  useEffect(() => {
    setHandTicks(loadHandTicks(id));
  }, [id]);

  const fetchOne = useCallback(async () => {
    try {
      const r = await api.get<Lockout>(`/api/lockout/${id}`);
      setLo(r);
      setErr("");
      onChanged(r);
      return r;
    } catch (e) {
      setErr((e as Error).message || "Could not load report.");
      return null;
    }
  }, [id, onChanged]);

  useEffect(() => {
    pollStartRef.current = Date.now();
    setTimedOut(false);
    setLo(null);
    setUndoConfirm("");
    setUndoErr("");
    void fetchOne();
  }, [id, fetchOne]);

  // Focus heading after locking
  useEffect(() => {
    if (focusHeading && lo && headingRef.current) {
      headingRef.current.focus();
      onFocusHandled();
    }
  }, [focusHeading, lo, onFocusHandled]);

  // Focus undo input if navigated from "Undo" button
  const undoShown = useRef(0);
  useEffect(() => {
    if (focusUndo && lo && lo.status === "active" && undoInputRef.current && undoShown.current !== lo.id) {
      undoShown.current = lo.id;                       // once, not at every progress update
      undoInputRef.current.scrollIntoView({ block: "center" });
      undoInputRef.current.focus();
    }
  }, [focusUndo, lo]);

  const running = lo ? isRunning(lo) : false;

  // Poll every 3 s while running, only when visible, stop after 5 minutes
  useEffect(() => {
    if (!lo || !running || timedOut) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - pollStartRef.current >= POLL_MAX_MS) {
        setTimedOut(true);
        return;
      }
      void fetchOne();
    };
    const timer = window.setInterval(tick, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [lo, running, timedOut, fetchOne]);

  const doRetry = useCallback(async () => {
    setRetrying(true);
    setErr("");
    try {
      const r = await api.post<Lockout>(`/api/lockout/${id}/retry`, {});
      setLo(r);
      onChanged(r);
      pollStartRef.current = Date.now();
      setTimedOut(false);
      toast("Trying every step again.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) {
        askUnlock("Emergency lockout", () => {
          void doRetry();
        });
      } else {
        setErr((e as Error).message || "Could not retry.");
      }
    } finally {
      setRetrying(false);
    }
  }, [askUnlock, id, onChanged, toast]);

  const doUndo = useCallback(async () => {
    if (!lo) return;
    setUndoBusy(true);
    setUndoErr("");
    try {
      const r = await api.post<Lockout>(`/api/lockout/${id}/undo`, { confirm: undoConfirm.trim() });
      setLo(r);
      onChanged(r);
      setUndoConfirm("");
      pollStartRef.current = Date.now();
      setTimedOut(false);
      toast(`Undid lockout for ${r.name || r.username}.`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) {
        askUnlock("Emergency lockout", () => {
          void doUndo();
        });
      } else {
        setUndoErr((e as Error).message || "Could not undo lockout.");
      }
    } finally {
      setUndoBusy(false);
    }
  }, [askUnlock, id, lo, onChanged, toast, undoConfirm]);

  const toggleHand = (item: string) => {
    setHandTicks(prev => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      saveHandTicks(id, next);
      return next;
    });
  };

  if (err && !lo) {
    return (
      <section className="lo-section">
        <div className="lo-row-actions lo-no-print">
          <Link to="/lockout" className="lo-btn sm" onClick={e => { e.preventDefault(); onBack(); }}>
            <Icon name="arrow-left" size={14} />
            All lockouts
          </Link>
        </div>
        <div className="lo-note crit" role="alert">
          <Icon name="circle-alert" size={16} />
          <div className="lo-note-body">
            <span>{err}</span>
          </div>
        </div>
      </section>
    );
  }

  if (!lo) {
    return (
      <section className="lo-section">
        <Skeleton rows={6} />
      </section>
    );
  }

  const bad = hasFailure(lo);
  const canUndo = lo.status === "active" && normalizeConfirm(undoConfirm) === normalizeConfirm(lo.name || lo.username) && !undoBusy;
  const liveMessage = running
    ? "Still working."
    : timedOut
      ? "This takes longer than usual."
      : bad
        ? "Finished with some failed steps."
        : lo.status === "undone"
          ? "Lockout has been undone."
          : "All steps finished.";

  return (
    <>
      <section className="lo-section">
        <div className="lo-section-h">
          <div className="lo-row-actions lo-no-print">
            <Link to="/lockout" className="lo-btn sm" onClick={e => { e.preventDefault(); onBack(); }}>
              <Icon name="arrow-left" size={14} />
              All lockouts
            </Link>
          </div>
          <div className="lo-row-actions lo-no-print">
            {bad && !running && lo.status === "active" && (
              <button type="button" className="lo-btn sm primary" disabled={retrying} onClick={() => void doRetry()}>
                <Icon name="refresh" size={14} />
                {retrying ? "Retrying…" : "Try again"}
              </button>
            )}
            <button type="button" className="lo-btn sm" onClick={() => window.print()}>
              <Icon name="printer" size={14} />
              Print report
            </button>
          </div>
        </div>

        <div className="lo-section-h">
          <h2 ref={headingRef} tabIndex={-1}>
            <Icon name={lo.status === "undone" ? "unlock" : "lock"} size={18} />
            {lo.name || lo.username || "—"}
          </h2>
          <Badge tone={lo.status === "undone" ? "ok" : bad ? "crit" : running ? "warn" : "ok"}>
            {lo.status === "undone" ? "Undone" : running ? "Working…" : bad ? "Active · issues" : "Active"}
          </Badge>
        </div>

        <div className="lo-sr-only" aria-live="polite">{liveMessage}</div>

        <dl className="lo-facts">
          <div>
            <dt>Login</dt>
            <dd className="lo-mono">{lo.username || "—"}</dd>
          </div>
          <div>
            <dt>Locked by</dt>
            <dd>{lo.by || "—"}</dd>
          </div>
          <div>
            <dt>When</dt>
            <dd>{fmtWhen(lo.at)}</dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>{lo.reason || "—"}</dd>
          </div>
        </dl>

        {timedOut && running && (
          <div className="lo-note warn" role="status">
            <Icon name="clock" size={16} />
            <div className="lo-note-body">
              <b>This takes longer than usual</b>
              <span>Automatic refresh has stopped after 5 minutes. You can refresh manually.</span>
              <div className="lo-row-actions lo-no-print">
                <button
                  type="button"
                  className="lo-btn sm"
                  onClick={() => {
                    pollStartRef.current = Date.now();
                    setTimedOut(false);
                    void fetchOne();
                  }}
                >
                  <Icon name="refresh" size={14} />
                  Refresh now
                </button>
              </div>
            </div>
          </div>
        )}

        {err && (
          <div className="lo-note crit" role="alert">
            <Icon name="circle-alert" size={16} />
            <div className="lo-note-body">
              <span>{err}</span>
            </div>
          </div>
        )}

        {/* Main steps */}
        <div style={{ display: "grid", gap: 8 }}>
          <p className="lo-subhead">Steps</p>
          <StepList steps={lo.steps} />
        </div>

        {/* Computers and phones */}
        <div style={{ display: "grid", gap: 8 }}>
          <div className="lo-section-h">
            <p className="lo-subhead" style={{ margin: 0 }}>Computers and phones</p>
            {lo.devices?.status === "working" && (
              <span className="lo-step-state work">
                <span className="lo-spin" aria-hidden="true"><Icon name="refresh" size={12} /></span> Working…
              </span>
            )}
          </div>
          <StepList
            steps={lo.devices?.steps || []}
            emptyLabel={lo.devices?.status === "working" ? "Still working on computers and phones…" : "No computer or phone steps."}
          />
        </div>

        {/* Other systems */}
        {lo.other && (
          <div style={{ display: "grid", gap: 8 }}>
            <div className="lo-section-h">
              <p className="lo-subhead" style={{ margin: 0 }}>Other systems</p>
              <span
                className={`lo-step-state ${
                  lo.other.status === "done"
                    ? "ok"
                    : lo.other.status === "failed" || lo.other.status === "issues"
                      ? "fail"
                      : "work"
                }`}
              >
                {otherLabel(lo.other.status)}
              </span>
            </div>
            <StepList
              steps={lo.other.steps || []}
              emptyLabel={
                lo.other.status === "queued" || lo.other.status === "running"
                  ? "Still working on other systems…"
                  : "No steps recorded."
              }
            />
          </div>
        )}
      </section>

      {/* By hand checklist */}
      {lo.by_hand && lo.by_hand.length > 0 && (
        <section className="lo-section" aria-labelledby="lo-hand-h">
          <div className="lo-section-h">
            <h2 id="lo-hand-h">
              <Icon name="clipboard-check" size={16} />
              By hand
            </h2>
            <span className="lo-tag-quiet">
              {lo.by_hand.filter(x => handTicks.has(x)).length} of {lo.by_hand.length} done
            </span>
          </div>
          <p className="lo-sub">Saved in this browser for this lockout.</p>
          <div className="lo-checks">
            {lo.by_hand.map((item, i) => {
              const checked = handTicks.has(item);
              return (
                <label key={`${item}-${i}`} className={`lo-check${checked ? " done" : ""}`}>
                  <input type="checkbox" checked={checked} onChange={() => toggleHand(item)} />
                  <span className="lo-check-body">
                    <span className="lo-check-top">{item}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {/* Undo section */}
      <section className="lo-section" aria-labelledby="lo-undo-h">
        <div className="lo-section-h">
          <h2 id="lo-undo-h">
            <Icon name="undo" size={16} />
            Undo
          </h2>
        </div>

        {lo.status === "active" ? (
          <form
            className="lo-form lo-no-print"
            onSubmit={e => {
              e.preventDefault();
              if (canUndo) void doUndo();
            }}
          >
            <p className="lo-sub">
              Restores access for <b>{lo.name || lo.username}</b>.
            </p>
            <div className="lo-field">
              <label htmlFor="lo-undo-confirm">
                Type <b>{lo.name || lo.username}</b> to confirm
              </label>
              <input
                ref={undoInputRef}
                id="lo-undo-confirm"
                type="text"
                autoComplete="off"
                value={undoConfirm}
                onChange={e => setUndoConfirm(e.target.value)}
                placeholder={lo.name || lo.username}
                disabled={undoBusy}
              />
            </div>

            {undoErr && (
              <div className="lo-note crit" role="alert">
                <Icon name="circle-alert" size={16} />
                <div className="lo-note-body">
                  <span>{undoErr}</span>
                </div>
              </div>
            )}

            <div className="lo-row-actions">
              <button type="submit" className="lo-btn primary" disabled={!canUndo}>
                <Icon name="undo" size={15} />
                {undoBusy ? "Undoing…" : "Undo the lockout"}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div className="lo-note ok">
              <Icon name="circle-check" size={16} />
              <div className="lo-note-body">
                <b>Undone</b>
                <span>
                  By {lo.undone_by || "—"} on {fmtWhen(lo.undone_at)}.
                </span>
              </div>
            </div>

            <div style={{ display: "grid", gap: 8 }}>
              <p className="lo-subhead">Undo steps</p>
              <StepList steps={lo.undo_steps || []} emptyLabel="No undo steps recorded." />
            </div>

            {lo.undo_other && (
              <div style={{ display: "grid", gap: 8 }}>
                <div className="lo-section-h">
                  <p className="lo-subhead" style={{ margin: 0 }}>Other systems</p>
                  <span
                    className={`lo-step-state ${
                      lo.undo_other.status === "done"
                        ? "ok"
                        : lo.undo_other.status === "failed" || lo.undo_other.status === "issues"
                          ? "fail"
                          : "work"
                    }`}
                  >
                    {otherLabel(lo.undo_other.status)}
                  </span>
                </div>
                <StepList steps={lo.undo_other.steps || []} emptyLabel="No steps recorded." />
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
