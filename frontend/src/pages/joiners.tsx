import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, BASE } from "../api";
import { Avatar } from "../components/Avatar";
import { EmptyState, Icon } from "../components/bits";
import { Badge, Drawer, Modal, Skeleton } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { useApp } from "../store";
import "./joiners.css";

export type StepState = "done" | "waiting" | "todo" | "unknown";
export type StepGroup = "Account" | "Equipment" | "People";
export type AskItemKey = "laptop" | "sim" | "phone";

export type StepAction =
  | null
  | { label: string; to: string }
  | { label: string; do: "request"; item: string }
  | { label: string; do: "code" }
  | { label: string; do: "tick" };

export interface JoinerStep {
  key: string;
  label: string;
  group: StepGroup;
  state: StepState;
  detail: string;
  action: StepAction;
}

export interface Joiner {
  username: string;
  name: string;
  title: string;
  division: string;
  department: string;
  manager: string;
  since?: string | null;
  steps: JoinerStep[];
  done: number;
  total: number;
  complete: boolean;
}

export interface JoinersResponse {
  items: Joiner[];
  it: boolean;
  hr: boolean;
  can_create: boolean;
  items_to_ask: { key: AskItemKey; name: string }[];
}

interface PhoneProfile {
  name: string;
  description: string;
}

interface PhoneCodeResult {
  id: number | string;
  qr: string;
  how: string;
  expires: string | null;
  wifi_ssid: string;
}

const GROUPS: StepGroup[] = ["Account", "Equipment", "People"];
const DAY_OPTIONS = [30, 60, 180] as const;
const STATE_META: Record<StepState, { label: string; icon: string; tone: string }> = {
  done: { label: "done", icon: "circle-check", tone: "ok" },
  waiting: { label: "waiting for approval", icon: "clock", tone: "warn" },
  todo: { label: "to do", icon: "circle-alert", tone: "info" },
  unknown: { label: "not known", icon: "help", tone: "" },
};

function startedLabel(since?: string | null): string {
  if (!since) return "—";
  const ts = Date.parse(since);
  if (!Number.isFinite(ts)) return since;
  const days = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
  if (days === 0) return "started today";
  if (days === 1) return "started 1 day ago";
  return `started ${days} days ago`;
}

function formatDateTime(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function nextOpenStep(j: Joiner): JoinerStep | null {
  return j.steps.find(s => s.state === "todo") || j.steps.find(s => s.state === "waiting") || j.steps.find(s => s.state === "unknown") || null;
}

function splitHowTo(how: string): string[] {
  return how
    .replace(/, then /, ", ")
    .split(",")
    .map(p => p.trim())
    .filter(Boolean);
}

function matchItemKey(step: JoinerStep): AskItemKey | null {
  if (step.action && "do" in step.action && step.action.do === "request") {
    const it = step.action.item;
    if (it === "laptop" || it === "sim" || it === "phone") return it;
  }
  const k = step.key.toLowerCase();
  if (k.includes("laptop")) return "laptop";
  if (k.includes("sim")) return "sim";
  if (k.includes("phone")) return "phone";
  return null;
}

export function NewJoiners({
  onOpenAccounts,
  onDenied,
}: {
  onOpenAccounts: () => void;
  onDenied: () => void;
}) {
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState<number>(60);
  const [filter, setFilter] = useState<"open" | "finished" | "all">("open");
  const [q, setQ] = useState("");
  const [data, setData] = useState<JoinersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [doneExpanded, setDoneExpanded] = useState(false);

  const [activeJoiner, setActiveJoiner] = useState<Joiner | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [tickBusy, setTickBusy] = useState<Record<string, boolean>>({});

  const [askModal, setAskModal] = useState<{ joiner: Joiner; preselect: AskItemKey | null } | null>(null);
  const [codeModal, setCodeModal] = useState<Joiner | null>(null);
  const [profiles, setProfiles] = useState<PhoneProfile[]>([]);

  const lastLoadRef = useRef<number>(0);
  const profilesLoadedRef = useRef(false);
  const selectedUsername = params.get("joiner") || "";

  const loadList = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      setErr("");
      try {
        const res = await api.get<JoinersResponse>(`/api/joiners?days=${days}`);
        lastLoadRef.current = Date.now();
        setData(res);
        setActiveJoiner(prev => {
          if (!prev) return null;
          const updated = res.items.find(x => x.username === prev.username);
          return updated ? { ...updated, since: updated.since ?? prev.since } : prev;
        });
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) {
          onDenied();
          return;
        }
        setErr(e instanceof Error ? e.message : "Could not load new joiners.");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [days, onDenied],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!data?.it || profilesLoadedRef.current) return;
    profilesLoadedRef.current = true;
    api
      .get<{ items?: PhoneProfile[] }>("/api/launcher/profiles")
      .then(res => {
        if (Array.isArray(res.items)) setProfiles(res.items);
      })
      .catch(() => {
        // Ignore profile lookup errors per spec
      });
  }, [data?.it]);

  // Refresh when window regains focus, at most every 30 s
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastLoadRef.current < 30_000) return;
      void loadList({ silent: true });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadList]);

  // Open drawer when ?joiner=<username> is present
  useEffect(() => {
    if (!selectedUsername) {
      setActiveJoiner(null);
      return;
    }
    const existing = data?.items.find(x => x.username === selectedUsername);
    if (existing) {
      setActiveJoiner(existing);
    }
    let alive = true;
    setDrawerLoading(!existing);
    api
      .get<Joiner>(`/api/joiners/${encodeURIComponent(selectedUsername)}`)
      .then(j => {
        if (!alive) return;
        setActiveJoiner(prev => ({ ...j, since: prev?.username === j.username ? prev.since : existing?.since }));
      })
      .catch(e => {
        if (!alive) return;
        toast(e instanceof Error ? e.message : "Could not load colleague details.");
      })
      .finally(() => {
        if (alive) setDrawerLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedUsername, data?.items, toast]);

  const openDrawer = useCallback(
    (username: string) => {
      const next = new URLSearchParams(params);
      next.set("joiner", username);
      setParams(next);
    },
    [params, setParams],
  );

  const closeDrawer = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete("joiner");
    setParams(next);
    setActiveJoiner(null);
  }, [params, setParams]);

  const handleTick = useCallback(
    async (joiner: Joiner, step: JoinerStep, nextDone: boolean) => {
      const busyKey = `${joiner.username}:${step.key}`;
      setTickBusy(prev => ({ ...prev, [busyKey]: true }));

      const prevJoiner = joiner;
      const optimisticSteps = joiner.steps.map(s => (s.key === step.key ? { ...s, state: (nextDone ? "done" : "todo") as StepState } : s));
      const optimisticDone = optimisticSteps.filter(s => s.state === "done").length;
      const optimistic: Joiner = {
        ...joiner,
        steps: optimisticSteps,
        done: optimisticDone,
        complete: optimisticSteps.length > 0 && optimisticDone === optimisticSteps.length,
      };

      setActiveJoiner(cur => (cur?.username === joiner.username ? optimistic : cur));
      setData(cur =>
        cur
          ? {
              ...cur,
              items: cur.items.map(it => (it.username === joiner.username ? optimistic : it)),
            }
          : cur,
      );

      try {
        const updated = await api.post<Joiner>(`/api/joiners/${encodeURIComponent(joiner.username)}/tick`, {
          key: step.key,
          done: nextDone,
        });
        const merged: Joiner = { ...updated, since: prevJoiner.since ?? updated.since };
        setActiveJoiner(cur => (cur?.username === joiner.username ? merged : cur));
        setData(cur =>
          cur
            ? {
                ...cur,
                items: cur.items.map(it => (it.username === joiner.username ? merged : it)),
              }
            : cur,
        );
      } catch (e) {
        // Rollback optimistic change
        setActiveJoiner(cur => (cur?.username === joiner.username ? prevJoiner : cur));
        setData(cur =>
          cur
            ? {
                ...cur,
                items: cur.items.map(it => (it.username === joiner.username ? prevJoiner : it)),
              }
            : cur,
        );
        toast(e instanceof Error ? e.message : "Could not save that step.");
      } finally {
        setTickBusy(prev => {
          const copy = { ...prev };
          delete copy[busyKey];
          return copy;
        });
      }
    },
    [toast],
  );

  const openAskModal = useCallback((joiner: Joiner, preselect: AskItemKey | null) => {
    setAskModal({ joiner, preselect });
  }, []);

  const closeAskModal = useCallback(() => {
    setAskModal(null);
  }, []);

  const openCodeModal = useCallback((joiner: Joiner) => {
    setCodeModal(joiner);
  }, []);

  const closeCodeModal = useCallback(() => {
    setCodeModal(null);
  }, []);

  const allItems = useMemo(() => data?.items || [], [data?.items]);
  const counts = useMemo(() => {
    const open = allItems.filter(j => !j.complete).length;
    const finished = allItems.filter(j => j.complete).length;
    return { open, finished, all: allItems.length };
  }, [allItems]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return allItems.filter(j => {
      if (filter === "open" && j.complete) return false;
      if (filter === "finished" && !j.complete) return false;
      if (!term) return true;
      const hay = [j.name, j.username, j.title, j.division, j.department, j.manager].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(term);
    });
  }, [allItems, filter, q]);

  const openList = useMemo(() => filtered.filter(j => !j.complete), [filtered]);
  const doneList = useMemo(() => filtered.filter(j => j.complete), [filtered]);

  if (err) {
    return (
      <div className="nj-root">
        <div className="glass empty">
          <p className="nj-err">{err}</p>
          <button type="button" className="nj-btn" style={{ marginTop: 10 }} onClick={() => void loadList()}>
            <Icon name="refresh" size={14} />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="nj-root">
        <Skeleton cards={6} />
      </div>
    );
  }

  const showSearch = allItems.length > 6;

  return (
    <div className="nj-root">
      <div className="nj-bar">
        <div>
          <h2 className="nj-summary">{counts.open} {counts.open === 1 ? "person is" : "people are"} settling in</h2>
          <span className="nj-summary-sub">
            {counts.finished} finished in the last {days} days
          </span>
        </div>

        <div className="nj-controls">
          <div className="nj-group-chips" role="group" aria-label="Filter joiners">
            {(
              [
                ["open", "Open", counts.open],
                ["finished", "Finished", counts.finished],
                ["all", "All", counts.all],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                className={`nj-chip${filter === key ? " is-active" : ""}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                <span>{label}</span>
                <span className="nj-chip-count">{count}</span>
              </button>
            ))}
          </div>

          <div className="nj-group-chips" role="group" aria-label="Time period">
            {DAY_OPTIONS.map(d => (
              <button
                key={d}
                type="button"
                className={`nj-chip${days === d ? " is-active" : ""}`}
                aria-pressed={days === d}
                onClick={() => setDays(d)}
              >
                {d} d
              </button>
            ))}
          </div>

          {data?.can_create && (
            <button type="button" className="nj-btn is-primary" onClick={onOpenAccounts}>
              <Icon name="user-plus" size={14} />
              Add a new colleague
            </button>
          )}
        </div>
      </div>

      {showSearch && (
        <div className="nj-search-wrap">
          <SearchBar value={q} onChange={setQ} placeholder="Search new joiners…" debounce={100} />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="glass empty">
          <EmptyState icon="users" title="Nobody new in this period." />
        </div>
      ) : (
        <>
          {openList.length > 0 && (
            <div className="nj-grid">
              {openList.map((j, idx) => (
                <JoinerCard key={j.username} joiner={j} index={idx} onOpen={openDrawer} />
              ))}
            </div>
          )}

          {doneList.length > 0 && filter === "finished" && (
            <div className="nj-grid">
              {doneList.map((j, idx) => (
                <JoinerCard key={j.username} joiner={j} index={idx} onOpen={openDrawer} />
              ))}
            </div>
          )}

          {doneList.length > 0 && filter !== "finished" && (
            <section className="nj-done-section" aria-label="Finished joiners">
              <button
                type="button"
                className="nj-done-toggle"
                aria-expanded={doneExpanded}
                onClick={() => setDoneExpanded(v => !v)}
              >
                <span className="nj-done-toggle-left">
                  <Icon name="circle-check" size={18} />
                  Finished ({doneList.length})
                </span>
                <Icon name={doneExpanded ? "chevron-down" : "chevron"} size={16} />
              </button>
              {doneExpanded && (
                <div className="nj-done-body">
                  <div className="nj-grid">
                    {doneList.map((j, idx) => (
                      <JoinerCard key={j.username} joiner={j} index={idx} onOpen={openDrawer} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {selectedUsername && (
        <JoinerDrawer
          joiner={activeJoiner}
          loading={drawerLoading}
          tickBusy={tickBusy}
          onClose={closeDrawer}
          onTick={handleTick}
          onAsk={openAskModal}
          onMakeCode={openCodeModal}
        />
      )}

      {askModal && (
        <AskEquipmentModal
          joiner={askModal.joiner}
          preselect={askModal.preselect}
          itemsToAsk={data?.items_to_ask || []}
          onClose={closeAskModal}
          onSaved={ref => {
            closeAskModal();
            toast(`Request saved (${ref}).`);
            void loadList({ silent: true });
          }}
        />
      )}

      {codeModal && (
        <PhoneCodeModal
          joiner={codeModal}
          profiles={profiles}
          onClose={closeCodeModal}
        />
      )}
    </div>
  );
}

function JoinerCard({
  joiner,
  index,
  onOpen,
}: {
  joiner: Joiner;
  index: number;
  onOpen: (username: string) => void;
}) {
  const ratio = joiner.total > 0 ? Math.min(1, Math.max(0, joiner.done / joiner.total)) : 0;
  const next = joiner.complete ? null : nextOpenStep(joiner);
  const subParts = [joiner.title, joiner.division].filter(Boolean);

  return (
    <button
      type="button"
      className={`nj-card${joiner.complete ? " is-complete" : ""}`}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
      onClick={() => onOpen(joiner.username)}
    >
      <div className="nj-card-head">
        <Avatar name={joiner.name || joiner.username} username={joiner.username} size={46} round />
        <div className="nj-card-id">
          <h3 className="nj-card-name">{joiner.name || "—"}</h3>
          <p className="nj-card-meta">{subParts.length ? subParts.join(" · ") : "—"}</p>
          <p className="nj-card-since">{startedLabel(joiner.since)}</p>
        </div>
      </div>

      <div className="nj-progress-row">
        <div className="nj-bar-track" role="progressbar" aria-valuenow={joiner.done} aria-valuemin={0} aria-valuemax={joiner.total || 0} aria-label={`${joiner.done} of ${joiner.total} steps done`}>
          <div className={`nj-bar-fill${joiner.complete ? " is-ok" : ""}`} style={{ transform: `scaleX(${ratio})` }} />
        </div>
        <span className="nj-progress-text">
          {joiner.done} of {joiner.total}
        </span>
      </div>

      {joiner.complete ? (
        <div className="nj-next-ok">
          <Icon name="circle-check" size={16} />
          <span>All steps done</span>
        </div>
      ) : next ? (
        <div className={`nj-next${next.state === "waiting" ? " is-wait" : ""}`}>
          <div className="nj-next-txt">
            <span className="nj-next-kicker">{next.state === "waiting" ? "Waiting" : "Next step"}</span>
            <span className="nj-next-label">{next.label || "—"}</span>
          </div>
          <Badge tone={STATE_META[next.state].tone}>{STATE_META[next.state].label}</Badge>
        </div>
      ) : (
        <div className="nj-next">
          <div className="nj-next-txt">
            <span className="nj-next-kicker">Status</span>
            <span className="nj-next-label">—</span>
          </div>
        </div>
      )}
    </button>
  );
}

function JoinerDrawer({
  joiner,
  loading,
  tickBusy,
  onClose,
  onTick,
  onAsk,
  onMakeCode,
}: {
  joiner: Joiner | null;
  loading: boolean;
  tickBusy: Record<string, boolean>;
  onClose: () => void;
  onTick: (j: Joiner, s: JoinerStep, done: boolean) => Promise<void>;
  onAsk: (j: Joiner, preselect: AskItemKey | null) => void;
  onMakeCode: (j: Joiner) => void;
}) {
  const navigate = useNavigate();

  return (
    <Drawer
      title={joiner?.name || "Loading…"}
      sub={joiner ? [joiner.title, joiner.division].filter(Boolean).join(" · ") || joiner.username : undefined}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="nj-btn" onClick={onClose}>
          Close
        </button>
      }
    >
      {loading && !joiner ? (
        <Skeleton rows={6} />
      ) : !joiner ? (
        <EmptyState icon="user" title="Could not load details." />
      ) : (
        <>
          <div className="nj-drawer-head">
            <div className="nj-drawer-meta">
              <div className="nj-kv">
                <span>Username</span>
                <b>{joiner.username || "—"}</b>
              </div>
              <div className="nj-kv">
                <span>Department</span>
                <b>{joiner.department || "—"}</b>
              </div>
              <div className="nj-kv">
                <span>Manager</span>
                <b>{joiner.manager || "—"}</b>
              </div>
              <div className="nj-kv">
                <span>Started</span>
                <b>{startedLabel(joiner.since)}</b>
              </div>
            </div>
            <div className="nj-progress-row">
              <div className="nj-bar-track" role="progressbar" aria-valuenow={joiner.done} aria-valuemin={0} aria-valuemax={joiner.total || 0}>
                <div
                  className={`nj-bar-fill${joiner.complete ? " is-ok" : ""}`}
                  style={{ transform: `scaleX(${joiner.total > 0 ? Math.min(1, joiner.done / joiner.total) : 0})` }}
                />
              </div>
              <span className="nj-progress-text">
                {joiner.done} of {joiner.total}
              </span>
            </div>
          </div>

          {GROUPS.map(group => {
            const steps = joiner.steps.filter(s => s.group === group);
            if (!steps.length) return null;
            return (
              <section key={group} className="nj-step-group" aria-label={group}>
                <h3 className="nj-step-group-title">{group}</h3>
                <div className="nj-step-list">
                  {steps.map(step => {
                    const meta = STATE_META[step.state] || STATE_META.unknown;
                    const busy = !!tickBusy[`${joiner.username}:${step.key}`];
                    const action = step.action;
                    const isTick = !!action && "do" in action && action.do === "tick";
                    return (
                      <div key={step.key} className={`nj-step is-${step.state}`}>
                        <div className="nj-step-top">
                          <div className="nj-step-main">
                            <span className={`nj-step-ic is-${step.state}`} aria-hidden="true">
                              <Icon name={meta.icon} size={15} />
                            </span>
                            <div className="nj-step-text">
                              <span className="nj-step-label">{step.label || "—"}</span>
                              <span className={`nj-step-state is-${step.state}`}>{meta.label}</span>
                              {step.detail && <p className="nj-step-detail">{step.detail}</p>}
                            </div>
                          </div>
                        </div>

                        {action && (
                          <div className="nj-step-act">
                            {isTick ? (
                              <label className="nj-check-wrap">
                                <input
                                  type="checkbox"
                                  className="nj-check"
                                  checked={step.state === "done"}
                                  disabled={busy}
                                  onChange={e => void onTick(joiner, step, e.target.checked)}
                                />
                                <span>{step.state === "done" ? "Done" : action.label || "Mark done"}</span>
                              </label>
                            ) : "to" in action ? (
                              <button
                                type="button"
                                className="nj-btn"
                                onClick={() => navigate(action.to)}
                              >
                                {action.label}
                                <Icon name="arrow-right" size={14} />
                              </button>
                            ) : action.do === "request" ? (
                              <button
                                type="button"
                                className="nj-btn is-primary"
                                onClick={() => {
                                  const it = action.item;
                                  onAsk(joiner, it === "laptop" || it === "sim" || it === "phone" ? it : null);
                                }}
                              >
                                {action.label || "Ask for equipment"}
                              </button>
                            ) : action.do === "code" ? (
                              <button
                                type="button"
                                className="nj-btn is-primary"
                                onClick={() => onMakeCode(joiner)}
                              >
                                <Icon name="qr" size={14} />
                                {action.label || "Make the code"}
                              </button>
                            ) : null}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </>
      )}
    </Drawer>
  );
}

function AskEquipmentModal({
  joiner,
  preselect,
  itemsToAsk,
  onClose,
  onSaved,
}: {
  joiner: Joiner;
  preselect: AskItemKey | null;
  itemsToAsk: { key: AskItemKey; name: string }[];
  onClose: () => void;
  onSaved: (ref: string) => void;
}) {
  const options = itemsToAsk.length
    ? itemsToAsk
    : ([
        { key: "laptop", name: "Laptop" },
        { key: "sim", name: "SIM card" },
        { key: "phone", name: "Phone" },
      ] as { key: AskItemKey; name: string }[]);

  const statusByKey = useMemo(() => {
    const out: Partial<Record<AskItemKey, { disabled: boolean; reason: string }>> = {};
    for (const step of joiner.steps) {
      const k = matchItemKey(step);
      if (!k) continue;
      if (step.state === "done") out[k] = { disabled: true, reason: "Already done" };
      else if (step.state === "waiting") out[k] = { disabled: true, reason: "Waiting for approval" };
    }
    return out;
  }, [joiner.steps]);

  const [selected, setSelected] = useState<AskItemKey[]>(() => {
    if (preselect && !statusByKey[preselect]?.disabled) return [preselect];
    return [];
  });
  const [neededBy, setNeededBy] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const toggle = (key: AskItemKey) => {
    if (statusByKey[key]?.disabled) return;
    setSelected(prev => (prev.includes(key) ? prev.filter(x => x !== key) : [...prev, key]));
  };

  const submit = async () => {
    if (!selected.length || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await api.post<{ ok: boolean; id: number | string; ref: string }>(
        `/api/joiners/${encodeURIComponent(joiner.username)}/request`,
        {
          items: selected,
          note: note.trim(),
          needed_by: neededBy || "",
        },
      );
      onSaved(res.ref || String(res.id || "saved"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send request.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Ask for equipment"
      onClose={onClose}
      width={500}
      footer={
        <>
          <button type="button" className="nj-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="nj-btn is-primary"
            disabled={!selected.length || busy}
            onClick={() => void submit()}
          >
            {busy ? "Sending…" : "Send request"}
          </button>
        </>
      }
    >
      <div className="nj-form">
        <p className="nj-hint">For <b>{joiner.name || joiner.username}</b></p>

        <div className="nj-item-list" role="group" aria-label="Equipment items">
          {options.map(opt => {
            const dis = !!statusByKey[opt.key]?.disabled;
            const reason = statusByKey[opt.key]?.reason;
            return (
              <label key={opt.key} className={`nj-item-opt${dis ? " is-disabled" : ""}`}>
                <input
                  type="checkbox"
                  className="nj-check"
                  disabled={dis}
                  checked={selected.includes(opt.key)}
                  onChange={() => toggle(opt.key)}
                />
                <span className="nj-item-opt-txt">
                  <b>{opt.name}</b>
                  {reason && <small>{reason}</small>}
                </span>
              </label>
            );
          })}
        </div>

        <label className="nj-field">
          <span className="nj-field-label">Needed by</span>
          <input
            type="date"
            className="nj-input"
            value={neededBy}
            onChange={e => setNeededBy(e.target.value)}
          />
        </label>

        <label className="nj-field">
          <span className="nj-field-label">Note</span>
          <textarea
            className="nj-textarea"
            rows={3}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Any extra detail for the manager or IT"
          />
        </label>

        <p className="nj-hint">Their manager approves it first, then IT hands it over.</p>
        {err && <p className="nj-err" role="alert">{err}</p>}
      </div>
    </Modal>
  );
}

function PhoneCodeModal({
  joiner,
  profiles,
  onClose,
}: {
  joiner: Joiner;
  profiles: PhoneProfile[];
  onClose: () => void;
}) {
  const [policy, setPolicy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<PhoneCodeResult | null>(null);

  const make = async () => {
    setBusy(true);
    setErr("");
    try {
      const res = await api.post<PhoneCodeResult>(
        `/api/joiners/${encodeURIComponent(joiner.username)}/phone-code`,
        { policy },
      );
      setResult(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not make the code.");
    } finally {
      setBusy(false);
    }
  };

  const howSteps = result?.how ? splitHowTo(result.how) : [];

  return (
    <Modal
      title="Make the code"
      onClose={onClose}
      width={500}
      footer={
        <>
          {result && (
            <button type="button" className="nj-btn nj-no-print" onClick={() => window.print()}>
              <Icon name="printer" size={14} />
              Print
            </button>
          )}
          <button type="button" className="nj-btn nj-no-print" onClick={onClose}>
            Close
          </button>
          {!result && (
            <button type="button" className="nj-btn is-primary nj-no-print" disabled={busy} onClick={() => void make()}>
              <Icon name="qr" size={14} />
              {busy ? "Making…" : "Make the code"}
            </button>
          )}
        </>
      }
    >
      {!result ? (
        <div className="nj-form">
          <p className="nj-hint">Phone setup code for <b>{joiner.name || joiner.username}</b>.</p>
          <label className="nj-field">
            <span className="nj-field-label">Phone profile (optional)</span>
            <select className="nj-select" value={policy} onChange={e => setPolicy(e.target.value)}>
              <option value="">None</option>
              {profiles.map(p => (
                <option key={p.name} value={p.name}>
                  {p.description ? `${p.name} — ${p.description}` : p.name}
                </option>
              ))}
            </select>
          </label>
          {err && <p className="nj-err" role="alert">{err}</p>}
        </div>
      ) : (
        <div className="nj-qr-wrap">
          <div className="nj-qr-frame">
            <img
              className="nj-qr-img"
              src={result.qr.startsWith("http") ? result.qr : `${BASE}${result.qr}`}
              alt={`Phone setup QR code for ${joiner.name || joiner.username}`}
            />
          </div>

          {howSteps.length > 0 && (
            <ol className="nj-qr-steps">
              {howSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          )}

          <div className="nj-qr-meta">
            <span>Valid until: <b>{formatDateTime(result.expires)}</b></span>
            {result.wifi_ssid && <span>Wi-Fi: <b>{result.wifi_ssid}</b></span>}
          </div>

          <p className="nj-qr-note">This code works once, for this person only.</p>
        </div>
      )}
    </Modal>
  );
}
