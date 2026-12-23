import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { useApp } from "../../store";
import { EmptyState, Icon } from "../bits";
import { Badge, Modal, Skeleton, uiConfirm } from "../ui";
import { SearchBar } from "../ViewMode";
import "./linkwizard.css";

type Confidence = "strong" | "likely" | "weak" | "conflict" | "none";
type Kind = "windows" | "android";
type FilterKey = "ready" | "check" | "none" | "problem" | "hidden";

interface Reason { company: string; why: string }
interface Company { id: number; name: string }
interface Batch { id: string; at: string; by: string; count: number }
interface Item {
  kind: Kind;
  key: string;
  name: string;
  serial: string;
  model: string;
  online: boolean;
  seen: string | number | null;
  user: string;
  reasons: Reason[];
  suggest: number | null;
  confidence: Confidence;
  problem: string;
  ignored: boolean;
  virtual: boolean;
}
interface UnlinkedRes {
  items: Item[];
  companies: Company[];
  errors: Record<string, string>;
  batches: Batch[];
}
interface LinkRes {
  results: { kind: Kind; key: string; ok: boolean; error?: string; tag?: string; company?: string }[];
  batch: string | null;
}
interface UndoRes {
  removed: number;
  kept: (string | number)[];
}

const idOf = (it: { kind: Kind; key: string }) => `${it.kind}:${it.key}`;

const CONF_META: Record<Confidence, { tone?: string; label: string }> = {
  strong: { tone: "ok", label: "Strong match" },
  likely: { tone: "info", label: "Likely" },
  weak: { tone: "warn", label: "Weak" },
  conflict: { tone: "crit", label: "Conflicting" },
  none: { label: "No suggestion" },
};

const bucketOf = (it: Item): FilterKey => {
  if (it.ignored) return "hidden";
  if (it.problem) return "problem";
  if (it.confidence === "strong" || it.confidence === "likely") return "ready";
  if (it.confidence === "weak" || it.confidence === "conflict") return "check";
  return "none";
};

function fmtSeen(v: string | number | null): string {
  if (v == null || v === "") return "—";
  const ms = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString();
}

export function LinkWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [batches, setBatches] = useState<Batch[]>([]);

  const [bucket, setBucket] = useState<FilterKey>("ready");
  const [osFilter, setOsFilter] = useState<"all" | Kind>("all");
  const [q, setQ] = useState("");
  useEffect(() => { setPicked({}); }, [bucket, osFilter, q]);      // never link a row that is ticked but no longer on screen

  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [rowErrs, setRowErrs] = useState<Record<string, string>>({});
  const [bulkCo, setBulkCo] = useState("");

  const [linking, setLinking] = useState(false);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);

  const load = useCallback(async (resetChoices = false) => {
    setLoading(true);
    setLoadErr("");
    try {
      const r = await api.get<UnlinkedRes>("/api/assets/unlinked");
      const list = r.items || [];
      setItems(list);
      setCompanies(r.companies || []);
      setErrors(r.errors || {});
      setBatches(r.batches || []);
      setChosen(prev => {
        const next: Record<string, string> = resetChoices ? {} : { ...prev };
        for (const it of list) {
          const id = idOf(it);
          if (next[id] === undefined && (it.confidence === "strong" || it.confidence === "likely") && it.suggest != null) {
            next[id] = String(it.suggest);
          }
        }
        return next;
      });
      if (resetChoices) {
        setPicked({});
        setRowErrs({});
      }
    } catch (e) {
      setLoadErr((e as Error).message || "Couldn't load unlinked devices.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const companyName = useCallback(
    (id: number | string | null | undefined) => {
      if (id == null || id === "") return "";
      const found = companies.find(c => String(c.id) === String(id));
      return found ? found.name : "";
    },
    [companies],
  );

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = { ready: 0, check: 0, none: 0, problem: 0, hidden: 0 };
    for (const it of items) c[bucketOf(it)] += 1;
    return c;
  }, [items]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter(it => {
      if (bucketOf(it) !== bucket) return false;
      if (osFilter !== "all" && it.kind !== osFilter) return false;
      if (s) {
        const hay = `${it.name} ${it.serial} ${it.model} ${it.user}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    });
  }, [items, bucket, osFilter, q]);

  const tickedItems = useMemo(
    () => items.filter(it => !it.ignored && !it.problem && picked[idOf(it)]),
    [items, picked],
  );
  const missingCompany = useMemo(
    () => tickedItems.some(it => !chosen[idOf(it)]),
    [tickedItems, chosen],
  );
  const strongSelectable = useMemo(
    () => items.filter(it => !it.ignored && !it.problem && it.confidence === "strong"),
    [items],
  );

  const togglePick = (it: Item) => {
    if (it.problem || it.ignored) return;
    const id = idOf(it);
    setPicked(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const selectAllStrong = () => {
    setPicked(prev => {
      const next = { ...prev };
      for (const it of strongSelectable) next[idOf(it)] = true;
      return next;
    });
  };

  const applyBulkCompany = (val: string) => {
    setBulkCo(val);
    if (!val || tickedItems.length === 0) return;
    setChosen(prev => {
      const next = { ...prev };
      for (const it of tickedItems) next[idOf(it)] = val;
      return next;
    });
    setBulkCo("");
  };

  const toggleIgnore = async (it: Item) => {
    const id = idOf(it);
    const nextOn = !it.ignored;
    setBusyKey(id);
    try {
      await api.post("/api/assets/unlinked/ignore", { kind: it.kind, key: it.key, on: nextOn });
      setItems(prev => prev.map(x => (idOf(x) === id ? { ...x, ignored: nextOn } : x)));
      if (nextOn) setPicked(prev => ({ ...prev, [id]: false }));
      toast(nextOn ? "Device hidden." : "Device shown again.");
    } catch (e) {
      toast((e as Error).message || "Couldn't update device.");
    } finally {
      setBusyKey(null);
    }
  };

  const runLink = async () => {
    if (linking || tickedItems.length === 0 || missingCompany) return;
    const perCompany = new Map<string, number>();
    for (const it of tickedItems) {
      const name = companyName(chosen[idOf(it)]) || `Company ${chosen[idOf(it)]}`;
      perCompany.set(name, (perCompany.get(name) || 0) + 1);
    }
    const ok = await uiConfirm({
      title: `Link ${tickedItems.length} device${tickedItems.length === 1 ? "" : "s"}?`,
      text: (
        <div style={{ display: "grid", gap: 8 }}>
          <p style={{ margin: 0 }}>This decides which division can see them.</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {[...perCompany.entries()].map(([name, n]) => (
              <li key={name}>
                <b>{name}</b>: {n}
              </li>
            ))}
          </ul>
        </div>
      ),
      confirmLabel: "Link devices",
    });
    if (!ok) return;

    setLinking(true);
    setRowErrs(prev => {
      const next = { ...prev };
      for (const it of tickedItems) delete next[idOf(it)];
      return next;
    });
    const queue = tickedItems.map(it => ({
      kind: it.kind,
      key: it.key,
      company_id: Number(chosen[idOf(it)]),
    }));
    const total = queue.length;
    setProg({ done: 0, total });

    let succeeded = 0;
    let failed = 0;
    const okIds = new Set<string>();
    const newErrs: Record<string, string> = {};

    for (let i = 0; i < queue.length; i += 15) {
      const chunk = queue.slice(i, i + 15);
      try {
        const res = await api.post<LinkRes>("/api/assets/unlinked/link", { items: chunk });
        for (const r of res.results || []) {
          const rid = idOf(r);
          if (r.ok) {
            succeeded += 1;
            okIds.add(rid);
          } else {
            failed += 1;
            newErrs[rid] = r.error || "Failed to link device.";
          }
        }
      } catch (e) {
        const msg = (e as Error).message || "Request failed.";
        for (const c of chunk) {
          failed += 1;
          newErrs[idOf(c)] = msg;
        }
      }
      setProg({ done: Math.min(total, i + chunk.length), total });
    }

    if (okIds.size > 0) {
      setItems(prev => prev.filter(it => !okIds.has(idOf(it))));
      setPicked(prev => {
        const next = { ...prev };
        for (const id of okIds) delete next[id];
        return next;
      });
    }
    if (Object.keys(newErrs).length > 0) {
      setRowErrs(prev => ({ ...prev, ...newErrs }));
    }

    setLinking(false);
    setProg(null);

    if (succeeded > 0) {
      toast(failed > 0 ? `Linked ${succeeded}. ${failed} failed.` : `Linked ${succeeded} device${succeeded === 1 ? "" : "s"}.`);
      onDone();
      // Refresh recent batches without wiping unsaved choices
      try {
        const latest = await api.get<UnlinkedRes>("/api/assets/unlinked");
        setBatches(latest.batches || []);
      } catch {
        // Keep current state if refresh fails
      }
    } else if (failed > 0) {
      toast(`Couldn't link ${failed} device${failed === 1 ? "" : "s"}.`);
    }
  };

  const undoBatch = async (b: Batch) => {
    const ok = await uiConfirm({
      title: "Undo this batch?",
      text: `Undo ${b.count} device${b.count === 1 ? "" : "s"} linked by ${b.by || "—"}? Devices already assigned to someone will be kept.`,
      danger: true,
      confirmLabel: "Undo",
    });
    if (!ok) return;
    setUndoing(b.id);
    try {
      const r = await api.post<UndoRes>("/api/assets/unlinked/undo", { batch: b.id });
      const keptCount = Array.isArray(r.kept) ? r.kept.length : 0;
      toast(`Removed ${r.removed}, kept ${keptCount}. Kept devices are already assigned.`);
      await load(false);
      onDone();
    } catch (e) {
      toast((e as Error).message || "Couldn't undo batch.");
    } finally {
      setUndoing(null);
    }
  };

  const errEntries = Object.entries(errors || {});
  const filterChips: { key: FilterKey; label: string }[] = [
    { key: "ready", label: "Ready" },
    { key: "check", label: "Check" },
    { key: "none", label: "No suggestion" },
    { key: "problem", label: "Can't link" },
    { key: "hidden", label: "Hidden" },
  ];

  const footer = (
    <div className="lw-foot">
      {prog ? (
        <div className="lw-progress-wrap">
          <div className="lw-foot-info" aria-live="polite">
            Linking {prog.done} of {prog.total}…
          </div>
          <div className="lw-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done}>
            <div className="lw-progress-fill" style={{ transform: `scaleX(${prog.total ? prog.done / prog.total : 0})` }} />
          </div>
        </div>
      ) : (
        <div className="lw-foot-info" aria-live="polite">
          {tickedItems.length > 0
            ? missingCompany
              ? `${tickedItems.length} selected — choose a company for every selected device.`
              : `${tickedItems.length} selected.`
            : "Select devices to link."}
        </div>
      )}
      <div className="lw-foot-btns">
        <button type="button" className="btn" onClick={onClose} disabled={linking}>Close</button>
        <button
          type="button"
          className="btn primary"
          disabled={linking || tickedItems.length === 0 || missingCompany}
          onClick={() => void runLink()}
        >
          {linking ? "Linking…" : `Link ${tickedItems.length} device${tickedItems.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </div>
  );

  return (
    <Modal title="Link devices" onClose={onClose} width={1120} footer={footer}>
      <div className="lw-root">
        <p className="lw-intro">
          These devices are managed but not in the asset register, so only admins see them. Choose the company each one belongs to.
        </p>

        {errEntries.length > 0 && (
          <div className="lw-errbox" role="alert">
            {errEntries.map(([src, msg]) => (
              <div key={src}><b>{src}:</b> {msg}</div>
            ))}
          </div>
        )}

        {loading ? (
          <Skeleton rows={6} />
        ) : loadErr ? (
          <EmptyState
            icon="danger"
            title="Couldn't load devices"
            hint={loadErr}
            action={<button type="button" className="btn sm" onClick={() => void load(true)}>Retry</button>}
          />
        ) : (
          <>
            <div className="lw-chips" role="tablist" aria-label="Filter devices">
              {filterChips.map(ch => (
                <button
                  key={ch.key}
                  type="button"
                  role="tab"
                  aria-selected={bucket === ch.key}
                  className={`lw-chip${bucket === ch.key ? " on" : ""}`}
                  onClick={() => setBucket(ch.key)}
                >
                  <span>{ch.label}</span>
                  <small>{counts[ch.key]}</small>
                </button>
              ))}
            </div>

            <div className="lw-controls">
              <SearchBar
                value={q}
                onChange={setQ}
                placeholder="Search name, serial, model, user…"
                debounce={0}
              />
              <div className="lw-osseg" role="radiogroup" aria-label="Platform">
                {(["all", "windows", "android"] as const).map(k => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={osFilter === k}
                    className={osFilter === k ? "on" : ""}
                    onClick={() => setOsFilter(k)}
                  >
                    {k === "all" ? "All" : k === "windows" ? "Windows" : "Android"}
                  </button>
                ))}
              </div>
              <button type="button" className="btn sm" onClick={() => void load(false)} aria-label="Refresh list">
                <Icon name="refresh" size={14} /> Refresh
              </button>
            </div>

            {bucket !== "hidden" && bucket !== "problem" && (
              <div className="lw-bulk">
                <button
                  type="button"
                  className="btn sm"
                  disabled={strongSelectable.length === 0 || linking}
                  onClick={selectAllStrong}
                >
                  Select all strong ({strongSelectable.length})
                </button>
                <select
                  className="input lw-bulk-sel"
                  aria-label="Set company for selected"
                  disabled={tickedItems.length === 0 || linking}
                  value={bulkCo}
                  onChange={e => applyBulkCompany(e.target.value)}
                >
                  <option value="">Set company for selected…</option>
                  {companies.map(c => (
                    <option key={c.id} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
                {tickedItems.length > 0 && (
                  <button
                    type="button"
                    className="btn sm ghost"
                    disabled={linking}
                    onClick={() => setPicked({})}
                  >
                    Clear selection
                  </button>
                )}
              </div>
            )}

            {filtered.length === 0 ? (
              <EmptyState icon="inbox" title="No devices in this view." />
            ) : (
              <div className="lw-list">
                {filtered.map(it => {
                  const id = idOf(it);
                  const isTicked = !!picked[id] && !it.problem && !it.ignored;
                  const conf = CONF_META[it.confidence] || CONF_META.none;
                  const sugName = companyName(it.suggest);
                  const val = chosen[id] ?? "";
                  const rErr = rowErrs[id];
                  return (
                    <div
                      key={id}
                      className={`lw-row${isTicked ? " lw-ticked" : ""}${it.problem ? " lw-problem" : ""}`}
                    >
                      <label className="lw-check">
                        <input
                          type="checkbox"
                          checked={isTicked}
                          disabled={!!it.problem || it.ignored || linking}
                          aria-label={`Select ${it.name || it.serial || it.key}`}
                          onChange={() => togglePick(it)}
                        />
                      </label>

                      <div className="lw-main">
                        <div className="lw-title">
                          <span className={`lw-dot${it.online ? " on" : ""}`} aria-hidden="true" />
                          <span className="lw-sr">{it.online ? "Online" : "Offline"}</span>
                          <b>{it.name || "—"}</b>
                          <Badge tone={conf.tone}>{conf.label}</Badge>
                          <Badge>{it.kind === "windows" ? "Windows" : "Android"}</Badge>
                          {it.virtual && <Badge>Virtual</Badge>}
                        </div>
                        <div className="lw-meta">
                          <span>Model: {it.model || "—"}</span>
                          <span>Serial: {it.serial || "—"}</span>
                          {it.user && <span>User: {it.user}</span>}
                          <span>Seen: {fmtSeen(it.seen)}</span>
                        </div>
                        {it.reasons && it.reasons.length > 0 && (
                          <ul className="lw-reasons">
                            {it.reasons.map((r, idx) => (
                              <li key={idx}>
                                {r.why} → {r.company}
                              </li>
                            ))}
                          </ul>
                        )}
                        {it.problem && <p className="lw-prob">{it.problem}</p>}
                        {rErr && <p className="lw-rowerr" role="alert">{rErr}</p>}
                      </div>

                      <div className="lw-assign">
                        {!it.ignored && !it.problem ? (
                          <>
                            <select
                              aria-label={`Company for ${it.name || it.key}`}
                              value={val}
                              disabled={linking}
                              onChange={e => setChosen(prev => ({ ...prev, [id]: e.target.value }))}
                            >
                              <option value="">Choose company…</option>
                              {companies.map(c => (
                                <option key={c.id} value={String(c.id)}>{c.name}</option>
                              ))}
                            </select>
                            {it.confidence === "weak" && it.suggest != null && sugName && val !== String(it.suggest) && (
                              <button
                                type="button"
                                className="btn sm lw-suggest-btn"
                                disabled={linking}
                                onClick={() => setChosen(prev => ({ ...prev, [id]: String(it.suggest) }))}
                              >
                                Use suggestion: {sugName}
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="muted" style={{ fontSize: 12.5 }}>—</span>
                        )}
                      </div>

                      <div className="lw-row-act">
                        <button
                          type="button"
                          className="btn sm ghost"
                          disabled={busyKey === id || linking}
                          onClick={() => void toggleIgnore(it)}
                        >
                          {it.ignored ? "Show again" : "Hide"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {batches.length > 0 && (
              <section className="lw-recent" aria-label="Recent batches">
                <h3>Recent</h3>
                {batches.map(b => (
                  <div key={b.id} className="lw-recent-row">
                    <div>
                      <b>{b.count} device{b.count === 1 ? "" : "s"} linked</b>
                      <small>{fmtSeen(b.at)} · {b.by || "—"}</small>
                    </div>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={undoing === b.id || linking}
                      onClick={() => void undoBatch(b)}
                    >
                      {undoing === b.id ? "Undoing…" : "Undo"}
                    </button>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
