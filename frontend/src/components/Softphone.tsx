import { useAnnounce } from "../lib/useAnnounce";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { NUMBER, phone, type CallInfo } from "../lib/phone";
import { useTone } from "../lib/tone";
import { callTime, usePhone } from "../lib/usePhone";
import { EmptyState, Icon } from "./bits";
import { Drawer, Skeleton } from "./ui";
import { SearchBar } from "./ViewMode";
import "./Softphone.css";

interface Peer {
  ext: string;
  name: string;
  username: string;
  title: string;
  department: string;
  division?: string;
  state: "free" | "busy" | "ringing" | "offline";
  mine: boolean;
}

interface HistoryItem {
  at: string | number;
  out: boolean;
  peer: string;
  name: string;
  answered: boolean;
  seconds: number;
}

const KEYS: { k: string; l: string }[] = [
  { k: "1", l: "" },
  { k: "2", l: "ABC" },
  { k: "3", l: "DEF" },
  { k: "4", l: "GHI" },
  { k: "5", l: "JKL" },
  { k: "6", l: "MNO" },
  { k: "7", l: "PQRS" },
  { k: "8", l: "TUV" },
  { k: "9", l: "WXYZ" },
  { k: "*", l: "" },
  { k: "0", l: "+" },
  { k: "#", l: "" },
];

const PEER_LABEL: Record<Peer["state"], string> = {
  free: "Free",
  busy: "Busy",
  ringing: "Ringing",
  offline: "Not signed in",
};

function cleanNum(raw: string): string {
  return raw.replace(/[\s()./-]/g, "");
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const s = Math.floor(sec);
  const p = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}

function fmtWhen(at: string | number): string {
  if (at == null || at === "") return "—";
  const d = typeof at === "number" ? new Date(at > 1e12 ? at : at * 1000) : new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function statusText(status: string, why: string): string {
  if (status === "ready") return "Ready";
  if (status === "connecting") return why || "Connecting…";
  if (status === "off") return "Phone is off in this browser";
  if (status === "none") return why || "No phone line assigned";
  return why || "Problem connecting";
}

function CallRow({
  call,
  now,
  peers,
  onMute,
  onHold,
  onDtmf,
  onTransfer,
  onHangup,
}: {
  call: CallInfo;
  now: number;
  peers: Peer[];
  onMute: (id: string, on: boolean) => void;
  onHold: (id: string, on: boolean) => void;
  onDtmf: (id: string, key: string) => void;
  onTransfer: (id: string, to: string) => void;
  onHangup: (id: string) => void;
}) {
  const [padOpen, setPadOpen] = useState(false);
  const [xferOpen, setXferOpen] = useState(false);
  const [xferTo, setXferTo] = useState("");
  const isEnded = call.state === "ended";
  const isActive = call.state === "active";

  const stateLabel = isEnded
    ? "Ended"
    : call.held
      ? "On hold"
      : isActive
        ? callTime(call.since, now)
        : call.state === "ringing"
          ? "Ringing…"
          : "Connecting…";

  const stateTone = isEnded ? "muted" : call.held ? "warn" : isActive ? "" : "muted";
  const cleanXfer = cleanNum(xferTo);
  const xferMatches = useMemo(() => {
    const t = xferTo.trim().toLowerCase();
    return peers
      .filter(p => !p.mine)
      .filter(p => !t || `${p.name} ${p.ext} ${p.department}`.toLowerCase().includes(t))
      .slice(0, 8);
  }, [peers, xferTo]);

  return (
    <div className={`sp-call${isEnded ? " ended" : ""}`} role="region" aria-label={`Call with ${call.name || call.peer || "unknown"}`}>
      <div className="sp-call-top">
        <div className="sp-call-info">
          <div className="sp-call-name">{call.name || call.peer || "—"}</div>
          <div className="sp-call-sub">
            <span className="sp-mono">{call.peer || "—"}</span>
            {call.muted && !isEnded && <span>Muted</span>}
          </div>
        </div>
        <span className={`sp-call-state ${stateTone}`}>{stateLabel}</span>
      </div>

      {call.note && <p className="sp-call-note">{call.note}</p>}

      {!isEnded && (
        <>
          <div className="sp-call-ctrls">
            <button
              type="button"
              className="sp-ctrl"
              aria-label={call.muted ? "Unmute" : "Mute"}
              aria-pressed={call.muted}
              onClick={() => onMute(call.id, !call.muted)}
            >
              <Icon name={call.muted ? "mic-off" : "mic"} size={16} />
            </button>
            <button
              type="button"
              className="sp-ctrl"
              aria-label={call.held ? "Resume" : "Hold"}
              aria-pressed={call.held}
              onClick={() => onHold(call.id, !call.held)}
            >
              <Icon name={call.held ? "play" : "pause"} size={16} />
            </button>
            <button
              type="button"
              className="sp-ctrl"
              aria-label="Keypad"
              aria-pressed={padOpen}
              onClick={() => {
                setPadOpen(v => !v);
                setXferOpen(false);
              }}
            >
              <Icon name="grid" size={16} />
            </button>
            <button
              type="button"
              className="sp-ctrl"
              aria-label="Transfer"
              aria-pressed={xferOpen}
              onClick={() => {
                setXferOpen(v => !v);
                setPadOpen(false);
              }}
            >
              <Icon name="forward" size={16} />
            </button>
            <button
              type="button"
              className="sp-ctrl hangup"
              aria-label="Hang up"
              onClick={() => onHangup(call.id)}
            >
              <Icon name="phone-off" size={16} />
            </button>
          </div>

          {padOpen && (
            <div className="sp-pop" aria-label="In-call keypad">
              <div className="sp-dtmf-grid">
                {KEYS.map(({ k }) => (
                  <button
                    key={k}
                    type="button"
                    className="sp-dtmf-key"
                    onClick={() => onDtmf(call.id, k)}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
          )}

          {xferOpen && (
            <div className="sp-pop" aria-label="Transfer call">
              <div className="sp-xfer-row">
                <input
                  type="tel"
                  inputMode="tel"
                  className="sp-input"
                  placeholder="Colleague or number"
                  aria-label="Transfer to number"
                  value={xferTo}
                  onChange={e => setXferTo(e.target.value)}
                />
                <button
                  type="button"
                  className="sp-btn primary"
                  disabled={!NUMBER.test(cleanXfer)}
                  onClick={() => {
                    onTransfer(call.id, cleanXfer);
                    setXferOpen(false);
                    setXferTo("");
                  }}
                >
                  Transfer
                </button>
              </div>
              {xferMatches.length > 0 && (
                <div className="sp-xfer-list">
                  {xferMatches.map(p => (
                    <button
                      key={`${p.ext}-${p.username}`}
                      type="button"
                      className="sp-xfer-item"
                      onClick={() => {
                        onTransfer(call.id, p.ext);
                        setXferOpen(false);
                        setXferTo("");
                      }}
                    >
                      <span>{p.name || p.username || `Ext ${p.ext}`}</span>
                      <span className="sp-mono">{p.ext}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Softphone({ open, onClose }: { open: boolean; onClose: () => void }) {
  const st = usePhone();
  const [tab, setTab] = useState<"keypad" | "colleagues" | "recent">("keypad");
  const [dial, setDial] = useState("");
  const [search, setSearch] = useState("");
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peersLoading, setPeersLoading] = useState(false);
  const [peersErr, setPeersErr] = useState("");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histErr, setHistErr] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const peersLoadedRef = useRef(false);
  const answerRef = useRef<HTMLButtonElement>(null);

  const incomingCalls = useMemo(
    () => st.calls.filter(c => c.dir === "in" && c.state === "ringing"),
    [st.calls]
  );
  const barCalls = useMemo(
    () => st.calls.filter(c => !(c.dir === "in" && c.state === "ringing")),
    [st.calls]
  );
  const hasActive = useMemo(() => st.calls.some(c => c.state === "active"), [st.calls]);
  const hasLiveCall = useMemo(
    () => st.calls.some(c => c.state === "active" || c.state === "ringing" || c.state === "connecting"),
    [st.calls]
  );
  const toneKind: "ring" | "back" | null = incomingCalls.length > 0
    ? "ring"
    : st.calls.some(c => c.dir === "out" && c.state === "ringing")
      ? "back"
      : null;

  useTone(toneKind);
  const caller = incomingCalls[0];
  useAnnounce(caller ? `${caller.name || caller.peer} is calling you` : "");

  // Single 1-second timer only while at least one call is active
  useEffect(() => {
    if (!hasActive) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActive]);

  // Warn before closing tab while a call is active or ringing
  useEffect(() => {
    if (!hasLiveCall) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasLiveCall]);

  // Move focus to Answer when the incoming call alert appears
  const firstIncomingId = incomingCalls[0]?.id || "";
  useEffect(() => {
    if (!firstIncomingId) return;
    const raf = requestAnimationFrame(() => {
      const a = document.activeElement as HTMLElement | null;       // somebody typing must not answer a call with Enter
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(a.tagName))) return;
      answerRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [firstIncomingId]);

  const loadPeers = useCallback(async () => {
    setPeersLoading(true);
    try {
      const d = await api.get<{ items: Peer[] }>("/api/daily/phones");
      const items = Array.isArray(d.items) ? d.items : [];
      setPeers(items);
      setPeersErr("");
      phone.learn(items.map(x => ({ ext: x.ext, name: x.name })));
      peersLoadedRef.current = true;
    } catch (e) {
      setPeersErr((e as Error).message || "Could not load colleagues.");
    } finally {
      setPeersLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistLoading(true);
    try {
      const d = await api.get<{ line: string; items: HistoryItem[] }>("/api/phone/history?days=14");
      setHistory(Array.isArray(d.items) ? d.items : []);
      setHistErr("");
    } catch (e) {
      setHistErr((e as Error).message || "Could not load recent calls.");
    } finally {
      setHistLoading(false);
    }
  }, []);

  // Load /api/daily/phones once when the panel opens or a call starts
  useEffect(() => {
    if ((open || hasLiveCall) && !peersLoadedRef.current) {
      void loadPeers();
    }
  }, [open, hasLiveCall, loadPeers]);

  // Load recent history when the Recent tab is opened
  useEffect(() => {
    if (open && tab === "recent" && st.status !== "none") {
      void loadHistory();
    }
  }, [open, tab, st.status, loadHistory]);

  const handleMute = useCallback((id: string, on: boolean) => phone.mute(id, on), []);
  const handleHold = useCallback((id: string, on: boolean) => phone.hold(id, on), []);
  const handleDtmf = useCallback((id: string, key: string) => phone.dtmf(id, key), []);
  const handleTransfer = useCallback((id: string, to: string) => phone.transfer(id, to), []);
  const handleHangup = useCallback((id: string) => phone.hangup(id), []);

  const cleanedDial = cleanNum(dial);
  const canCall = st.status === "ready";
  const dialReady = canCall && NUMBER.test(cleanedDial);

  const filteredPeers = useMemo(() => {
    const t = search.trim().toLowerCase();
    return peers.filter(p => !t || `${p.name} ${p.ext} ${p.username} ${p.title} ${p.department}`.toLowerCase().includes(t));
  }, [peers, search]);

  const subText = st.line
    ? `Your number is ${st.line} · ${statusText(st.status, st.why)}`
    : statusText(st.status, st.why);

  const dotTone = st.status === "ready" ? "ok" : st.status === "problem" ? "crit" : st.status === "connecting" ? "warn" : "";

  const go = (number: string, name = "") => { phone.call(number, name); onClose(); };       // the running call has its own controls
  const startDial = () => { if (dialReady) go(cleanedDial); };

  return (
    <>
      {incomingCalls.length > 0 && createPortal(
        <div className="sp-ring-wrap">
          {incomingCalls.map((c, idx) => {
            const isSecond = c.note === "Second call" || st.calls.some(x => x.id !== c.id && x.state !== "ended" && idx > 0) || (st.calls.some(x => x.id !== c.id && x.state !== "ended" && !(x.dir === "in" && x.state === "ringing")));
            return (
              <div
                key={c.id}
                className={`sp-ring${isSecond ? " sp-ring-second" : ""}`}
                role="alertdialog"
                aria-modal="false"
                aria-labelledby={`sp-ring-title-${c.id}`}
                aria-describedby={`sp-ring-desc-${c.id}`}
              >
                <div className="sp-ring-head">
                  <span className="sp-ring-ic" aria-hidden="true">
                    <Icon name="phone-call" size={isSecond ? 18 : 22} />
                  </span>
                  <div className="sp-ring-meta">
                    <span className="sp-ring-kicker">{isSecond ? "Second incoming call" : "Incoming call"}</span>
                    <h2 id={`sp-ring-title-${c.id}`} className="sp-ring-name">{c.name || c.peer || "—"}</h2>
                    <span id={`sp-ring-desc-${c.id}`} className="sp-ring-num">{c.peer || "—"}</span>
                  </div>
                </div>
                {isSecond && <p className="sp-ring-note">Answering puts your current call on hold</p>}
                <div className="sp-ring-actions">
                  <button
                    ref={idx === 0 ? answerRef : undefined}
                    type="button"
                    className="sp-btn-answer"
                    onClick={() => phone.answer(c.id)}
                  >
                    <Icon name="phone" size={18} />
                    <span>Answer</span>
                  </button>
                  <button
                    type="button"
                    className="sp-btn-decline"
                    onClick={() => phone.hangup(c.id)}
                  >
                    <Icon name="phone-off" size={18} />
                    <span>Decline</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>,
        document.body
      )}

      {barCalls.length > 0 && createPortal(
        <div className="sp-bar-wrap" aria-live="polite">
          {barCalls.map(c => (
            <CallRow
              key={c.id}
              call={c}
              now={now}
              peers={peers}
              onMute={handleMute}
              onHold={handleHold}
              onDtmf={handleDtmf}
              onTransfer={handleTransfer}
              onHangup={handleHangup}
            />
          ))}
        </div>,
        document.body
      )}

      {open && (
        <Drawer title="Phone" sub={subText} onClose={onClose}>
          <div className="sp-drawer">
            <div className="sp-status-bar">
              <div className="sp-status-text">
                <i className={`sp-dot ${dotTone}`} aria-hidden="true" />
                <span>{subText}</span>
              </div>
              <label className="sp-switch-row">
                <input
                  type="checkbox"
                  role="switch"
                  className="sp-switch-input"
                  checked={st.status !== "off"}
                  onChange={e => void phone.power(e.target.checked)}
                />
                <span>Ring in this browser</span>
              </label>
            </div>

            {st.status === "none" ? (
              <div className="sp-none">
                <p style={{ margin: 0 }}>
                  {st.why || "You do not have a phone line yet. Ask an administrator to assign one to you."}
                </p>
              </div>
            ) : (
              <>
                {st.status === "problem" && (
                  <button type="button" className="sp-btn" onClick={() => phone.reconnect()}>
                    <Icon name="refresh" size={15} />
                    <span>Try again</span>
                  </button>
                )}

                <div className="sp-tabs" role="tablist" aria-label="Phone views">
                  {(["keypad", "colleagues", "recent"] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={tab === t}
                      className={`sp-tab${tab === t ? " on" : ""}`}
                      onClick={() => setTab(t)}
                    >
                      {t === "keypad" ? "Keypad" : t === "colleagues" ? "Colleagues" : "Recent"}
                    </button>
                  ))}
                </div>

                {tab === "keypad" && (
                  <div className="sp-dial-box" role="tabpanel" aria-label="Keypad">
                    <div className="sp-dial-input-row">
                      <input
                        type="tel"
                        inputMode="tel"
                        className="sp-input sp-dial-input"
                        placeholder="Enter number"
                        aria-label="Number to call"
                        value={dial}
                        onChange={e => setDial(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === "Enter" && dialReady) {
                            e.preventDefault();
                            startDial();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="sp-btn"
                        aria-label="Backspace"
                        disabled={!dial}
                        onClick={() => setDial(v => v.slice(0, -1))}
                      >
                        <Icon name="arrow-left" size={16} />
                      </button>
                    </div>

                    <div className="sp-pad">
                      {KEYS.map(({ k, l }) => (
                        <button
                          key={k}
                          type="button"
                          className="sp-pad-key"
                          onClick={() => setDial(v => v + k)}
                        >
                          <b>{k}</b>
                          <span>{l}</span>
                        </button>
                      ))}
                    </div>

                    <div className="sp-dial-actions">
                      <button
                        type="button"
                        className="sp-btn call"
                        disabled={!dialReady}
                        onClick={startDial}
                      >
                        <Icon name="phone-call" size={18} />
                        <span>Call</span>
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        disabled={!canCall}
                        onClick={() => go("*97", "Voicemail")}
                      >
                        <Icon name="inbox" size={16} />
                        <span>Voicemail</span>
                      </button>
                      {!canCall && (
                        <p className="sp-hint warn">{statusText(st.status, st.why)}</p>
                      )}
                    </div>
                  </div>
                )}

                {tab === "colleagues" && (
                  <div className="sp-list" role="tabpanel" aria-label="Colleagues">
                    <SearchBar value={search} onChange={setSearch} placeholder="Search name or number…" hint="" />
                    {!canCall && (
                      <p className="sp-hint warn">{statusText(st.status, st.why)}</p>
                    )}
                    {peersLoading && peers.length === 0 ? (
                      <Skeleton rows={5} />
                    ) : peersErr && peers.length === 0 ? (
                      <EmptyState
                        icon="alert"
                        title="Could not load colleagues"
                        hint={peersErr}
                        action={<button type="button" className="sp-btn primary" onClick={() => void loadPeers()}>Try again</button>}
                      />
                    ) : filteredPeers.length === 0 ? (
                      <EmptyState icon="phone" title="No colleagues match your search." />
                    ) : (
                      filteredPeers.map(p => (
                        <div key={`${p.ext}-${p.username}`} className="sp-row">
                          <div className="sp-row-main">
                            <div className="sp-row-title">
                              <span>{p.name || p.username || `Ext ${p.ext}`}</span>
                            </div>
                            <div className="sp-row-sub">
                              <span className="sp-mono">{p.ext || "—"}</span>
                              <span className={`sp-state ${p.state}`}>
                                <i className={`sp-dot ${p.state === "free" ? "ok" : p.state === "busy" ? "crit" : p.state === "ringing" ? "warn" : ""}`} aria-hidden="true" />
                                <span>{PEER_LABEL[p.state]}</span>
                              </span>
                            </div>
                          </div>
                          {p.mine ? (
                            <span className="sp-hint">You</span>
                          ) : (
                            <button
                              type="button"
                              className="sp-btn primary"
                              disabled={!canCall}
                              onClick={() => go(p.ext, p.name)}
                            >
                              <Icon name="phone-call" size={14} />
                              <span>Call</span>
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {tab === "recent" && (
                  <div className="sp-list" role="tabpanel" aria-label="Recent calls">
                    {!canCall && (
                      <p className="sp-hint warn">{statusText(st.status, st.why)}</p>
                    )}
                    {histLoading && history.length === 0 ? (
                      <Skeleton rows={5} />
                    ) : histErr && history.length === 0 ? (
                      <EmptyState
                        icon="alert"
                        title="Could not load recent calls"
                        hint={histErr}
                        action={<button type="button" className="sp-btn primary" onClick={() => void loadHistory()}>Try again</button>}
                      />
                    ) : history.length === 0 ? (
                      <EmptyState icon="history" title="No recent calls yet." />
                    ) : (
                      history.map((h, i) => {
                        const missed = !h.out && !h.answered;
                        const cleanPeer = cleanNum(h.peer || "");
                        return (
                          <div key={`${h.at}-${h.peer}-${i}`} className="sp-row">
                            <div className="sp-row-main">
                              <div className="sp-row-title">
                                <span aria-label={h.out ? "Outgoing" : missed ? "Missed incoming" : "Incoming"}>
                                  <Icon name={h.out ? "arrow-up" : "arrow-down"} size={14} />
                                </span>
                                <span className={missed ? "sp-missed" : undefined}>{h.name || h.peer || "—"}</span>
                              </div>
                              <div className="sp-row-sub">
                                {missed && <span className="sp-missed">Missed</span>}
                                {h.name && h.peer && <span className="sp-mono">{h.peer}</span>}
                                <span>{fmtWhen(h.at)}</span>
                                <span className="sp-mono">{h.answered ? fmtDuration(h.seconds) : "—"}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="sp-btn"
                              disabled={!canCall || !NUMBER.test(cleanPeer)}
                              onClick={() => go(cleanPeer, h.name || "")}
                            >
                              <Icon name="phone-call" size={14} />
                              <span>Call back</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </Drawer>
      )}
    </>
  );
}
