// Wallboard (/wallboard) — always-dark TV status display readable from 4 m.
// Slides rotate every 20 s, polling /api/ops/wallboard every 30 s, skipping empty slides,
// stale banner after 2 min, burn-in 1-2 px drift every minute, Wake Lock, idle-hiding controls.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import "./wallboard.css";

type ErpItem = {
  key: string;
  name: string;
  up: boolean | null;
  memory: number | null;
  disk: number | null;
  backup_hours: number | null;
  cloud_ok: boolean | null;
};

type ServerInfo = {
  cpu: number;
  memory: number;
  spark: number[];
};

type StorageItem = {
  name: string;
  used: number;
  free_tb: number | null;
};

type ServicesInfo = {
  up: number;
  total: number;
  down: string[];
};

type AlertsInfo = {
  critical: number;
  warning: number;
  kinds: { name: string; count: number }[];
};

type InternetInfo = {
  down: number;
  up: number;
  spark: number[];
};

type SecurityInfo = {
  blocked: number;
  attacks_24h: number;
};

type WallboardResp = {
  at: number | string;
  clocks?: Clock[];
  erp: ErpItem[];
  server: ServerInfo | null;
  storage: StorageItem[] | null;
  services: ServicesInfo | null;
  alerts: AlertsInfo | null;
  internet: InternetInfo | null;
  security: SecurityInfo | null;
  requests: { open: number };
};

type Clock = { label: string; tz: string };

const SLIDE_SECONDS = 20;
const POLL_MS = 30000;
const STALE_MS = 120000;

function formatClock(tz: string, now: Date): string {
  try {
    return now.toLocaleTimeString([], { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    return "—";
  }
}

function formatHHMM(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    return "—";
  }
}

function pct(v: number | null | undefined): string {
  return v == null || !isFinite(v) ? "—" : `${Math.round(v)}%`;
}

function formatBackup(h: number | null | undefined): string {
  if (h == null || !isFinite(h)) return "—";
  if (h < 1) return "< 1 h ago";
  if (h < 48) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function storageState(used: number): { cls: "ok" | "warn" | "crit"; label: string } {
  if (used > 95) return { cls: "crit", label: "Critical" };
  if (used > 85) return { cls: "warn", label: "High" };
  return { cls: "ok", label: "OK" };
}

function computeOverallState(d: WallboardResp | null): { word: string; cls: "ok" | "warn" | "crit" | "none" } {
  if (!d) return { word: "No data", cls: "none" };
  const hasAny =
    (d.erp && d.erp.some(e => e.up !== null)) ||
    d.server !== null ||
    (d.storage !== null && d.storage.length > 0) ||
    d.services !== null ||
    d.alerts !== null;
  if (!hasAny) return { word: "No data", cls: "none" };

  const erpDown = (d.erp || []).some(e => e.up === false);
  const critAlerts = (d.alerts?.critical ?? 0) > 0;
  const storCrit = (d.storage || []).some(s => s.used > 95);
  if (erpDown || critAlerts || storCrit) return { word: "Problem", cls: "crit" };

  const warnAlerts = (d.alerts?.warning ?? 0) > 0;
  const svcDown = d.services !== null && (d.services.down.length > 0 || d.services.up < d.services.total);
  const oldBackup = (d.erp || []).some(e => e.backup_hours != null && e.backup_hours > 24);
  const storWarn = (d.storage || []).some(s => s.used > 85);
  if (warnAlerts || svcDown || oldBackup || storWarn) return { word: "Attention", cls: "warn" };

  return { word: "All good", cls: "ok" };
}

function WbSpark({ pts, color }: { pts: number[]; color: string }) {
  if (!pts || pts.length < 2) return null;
  const max = Math.max(...pts);
  const min = Math.min(...pts);
  const range = max - min || 1;
  const path = pts
    .map((v, i) => `${i === 0 ? "M" : "L"}${((i / (pts.length - 1)) * 100).toFixed(2)} ${(28 - ((v - min) / range) * 24).toFixed(2)}`)
    .join(" ");
  return (
    <div className="wb-spark-wrap" aria-hidden="true">
      <svg className="wb-spark" viewBox="0 0 100 32" preserveAspectRatio="none">
        <path d={`${path} L100 32 L0 32 Z`} fill={color} opacity="0.18" />
        <path d={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

type SlideId = "overview" | "erp" | "server" | "network";

const SLIDE_TITLES: Record<SlideId, string> = {
  overview: "Overview",
  erp: "ERP servers",
  server: "Server and storage",
  network: "Internet and security",
};

export default function Wallboard() {
  const nav = useNavigate();
  const [data, setData] = useState<WallboardResp | null>(null);
  const [lastGoodMs, setLastGoodMs] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [slideIdx, setSlideIdx] = useState(0);
  const [countdown, setCountdown] = useState(SLIDE_SECONDS);
  const [paused, setPaused] = useState(false);
  const [showCtl, setShowCtl] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [drift, setDrift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const hideTimer = useRef<number | null>(null);
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const reduced = useMemo(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  // Add class on <html> to hide KILO and scroll buttons while open
  useEffect(() => {
    document.documentElement.classList.add("wb-open");
    const prevTitle = document.title;
    document.title = "Wallboard · NEXUS-GRID";
    return () => {
      document.documentElement.classList.remove("wb-open");
      document.title = prevTitle;
    };
  }, []);

  const clocks = data?.clocks || [];

  // Poll API every 30 s
  const load = useCallback(async () => {
    try {
      const res = await api.get<WallboardResp>("/api/ops/wallboard");
      setData(res);
      setLastGoodMs(Date.now());
      setError("");
    } catch (e) {
      setError((e as Error).message || "Could not load wallboard data.");
    }
  }, []);

  useEffect(() => {
    load();
    const poll = window.setInterval(load, POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  // Burn-in drift: shift 1-2 px every minute (skip under reduced motion)
  useEffect(() => {
    if (reduced) return;
    const offsets = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
      { x: -1, y: 1 },
      { x: -1, y: -1 },
      { x: 1, y: -1 },
    ];
    let i = 0;
    const t = window.setInterval(() => {
      i = (i + 1) % offsets.length;
      setDrift(offsets[i]);
    }, 60000);
    return () => clearInterval(t);
  }, [reduced]);

  // Screen Wake Lock
  useEffect(() => {
    let active = true;
    const requestLock = async () => {
      try {
        const navWithWake = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (navWithWake.wakeLock && !document.hidden && active) {
          wakeRef.current = await navWithWake.wakeLock.request("screen");
        }
      } catch {
        // Ignore if unsupported or blocked
      }
    };
    requestLock();
    const onVis = () => {
      if (!document.hidden) requestLock();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVis);
      wakeRef.current?.release().catch(() => undefined);
      wakeRef.current = null;
    };
  }, []);

  // Available slides (skip slides without any data for this viewer)
  const slides: SlideId[] = useMemo(() => {
    if (!data) return ["overview"];
    const list: SlideId[] = ["overview"];
    if (data.erp && data.erp.length > 0) list.push("erp");
    if (data.server !== null || (data.storage !== null && data.storage.length > 0)) list.push("server");
    if (data.internet !== null || data.security !== null || (data.alerts?.kinds?.length ?? 0) > 0) list.push("network");
    return list;
  }, [data]);

  const safeIdx = slides.length ? slideIdx % slides.length : 0;
  const activeSlide = slides[safeIdx];

  // Auto-rotate every 20 s when > 1 slide and not paused
  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const t = window.setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          setSlideIdx(idx => (idx + 1) % slides.length);
          return SLIDE_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [slides.length, paused]);

  const goSlide = useCallback((nextIdx: number) => {
    if (!slides.length) return;
    const wrapped = ((nextIdx % slides.length) + slides.length) % slides.length;
    setSlideIdx(wrapped);
    setCountdown(SLIDE_SECONDS);
  }, [slides.length]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined);
    } else {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const closeWallboard = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined);
    }
    if (window.history.length > 1) nav(-1);
    else nav("/");
  }, [nav]);

  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Show controls on mouse move/touch and fade after 4 s
  const bumpControls = useCallback(() => {
    setShowCtl(true);
    if (hideTimer.current != null) clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setShowCtl(false), 4000);
  }, []);

  useEffect(() => {
    bumpControls();
    window.addEventListener("mousemove", bumpControls);
    window.addEventListener("touchstart", bumpControls);
    return () => {
      window.removeEventListener("mousemove", bumpControls);
      window.removeEventListener("touchstart", bumpControls);
      if (hideTimer.current != null) clearTimeout(hideTimer.current);
    };
  }, [bumpControls]);

  // Keyboard shortcuts: arrows, space, F, Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goSlide(safeIdx + 1);
        bumpControls();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goSlide(safeIdx - 1);
        bumpControls();
      } else if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        setPaused(p => !p);
        bumpControls();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeWallboard();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goSlide, safeIdx, toggleFullscreen, closeWallboard, bumpControls]);

  const nowDate = new Date(now);
  const ageSec = lastGoodMs != null ? Math.max(0, Math.round((now - lastGoodMs) / 1000)) : null;
  const isStale = lastGoodMs != null && now - lastGoodMs > STALE_MS;
  const state = computeOverallState(data);
  const sortedStorage = useMemo(
    () => [...(data?.storage || [])].sort((a, b) => b.used - a.used),
    [data?.storage],
  );

  return (
    <div className={`wb-root${!showCtl ? " wb-idle" : ""}`} role="region" aria-label="Operations wallboard">
      <div className={`wb-ctl${showCtl ? "" : " hidden"}`} role="toolbar" aria-label="Wallboard controls">
        <button
          type="button"
          className="wb-ctl-btn"
          aria-label={paused ? "Resume rotation" : "Pause rotation"}
          onClick={() => setPaused(p => !p)}
        >
          <Icon name={paused ? "play" : "pause"} size={20} />
        </button>
        {slides.length > 1 && (
          <>
            <button
              type="button"
              className="wb-ctl-btn"
              aria-label="Previous slide"
              onClick={() => goSlide(safeIdx - 1)}
            >
              <Icon name="chevron-left" size={20} />
            </button>
            <button
              type="button"
              className="wb-ctl-btn"
              aria-label="Next slide"
              onClick={() => goSlide(safeIdx + 1)}
            >
              <Icon name="chevron" size={20} />
            </button>
          </>
        )}
        <button
          type="button"
          className="wb-ctl-btn"
          aria-label={isFs ? "Exit full screen" : "Full screen"}
          onClick={toggleFullscreen}
        >
          <Icon name={isFs ? "minimize" : "maximize"} size={20} />
        </button>
        <button
          type="button"
          className="wb-ctl-btn"
          aria-label="Close wallboard"
          onClick={closeWallboard}
        >
          <Icon name="x" size={20} />
        </button>
      </div>

      <div
        className="wb-shift"
        style={reduced ? undefined : { transform: `translate(${drift.x}px, ${drift.y}px)` }}
      >
        <header className="wb-top">
          <h1 className="wb-title">{SLIDE_TITLES[activeSlide]}</h1>
          <div className="wb-top-right">
            <span>{formatClock(clocks[0]?.tz || "UTC", nowDate)}</span>
            <span>{paused ? "Paused" : slides.length > 1 ? `Next in ${countdown} s` : "Live"}</span>
          </div>
        </header>

        {isStale && lastGoodMs != null && (
          <div className="wb-stale-banner" role="alert">
            Not updated since {formatHHMM(lastGoodMs)}
          </div>
        )}

        {!data && error && (
          <div className="wb-center">
            <p>Could not load wallboard</p>
            <small>{error}</small>
          </div>
        )}

        {!data && !error && (
          <div className="wb-center">
            <p>Loading…</p>
          </div>
        )}

        {data && (
          <main className={`wb-stage${isStale ? " is-stale" : ""}`} key={activeSlide}>
            {activeSlide === "overview" && (
              <section className="wb-slide" aria-label="Overview">
                <div className="wb-hero">
                  <div>
                    <p className={`wb-state-word ${state.cls}`}>{state.word}</p>
                    <div className="wb-state-sub">
                      {state.cls === "crit"
                        ? "Immediate attention needed"
                        : state.cls === "warn"
                          ? "Check items below"
                          : state.cls === "ok"
                            ? "All monitored systems running"
                            : "Waiting for data"}
                    </div>
                  </div>
                </div>

                <div className="wb-ov-grid">
                  <div className="wb-card">
                    <span className="wb-card-lbl">Services</span>
                    <b className={`wb-card-val${data.services && data.services.up < data.services.total ? " warn" : data.services ? " ok" : ""}`}>
                      {data.services ? `${data.services.up} / ${data.services.total}` : "No data"}
                    </b>
                    <span className="wb-card-sub">
                      {data.services
                        ? data.services.down.length > 0
                          ? `Down: ${data.services.down.slice(0, 3).join(", ")}`
                          : "All up"
                        : "—"}
                    </span>
                  </div>

                  <div className="wb-card">
                    <span className="wb-card-lbl">Critical alerts</span>
                    <b className={`wb-card-val${data.alerts ? (data.alerts.critical > 0 ? " crit" : " ok") : ""}`}>
                      {data.alerts ? data.alerts.critical : "No data"}
                    </b>
                    <span className="wb-card-sub">active now</span>
                  </div>

                  <div className="wb-card">
                    <span className="wb-card-lbl">Warnings</span>
                    <b className={`wb-card-val${data.alerts ? (data.alerts.warning > 0 ? " warn" : " ok") : ""}`}>
                      {data.alerts ? data.alerts.warning : "No data"}
                    </b>
                    <span className="wb-card-sub">active now</span>
                  </div>

                  <div className="wb-card">
                    <span className="wb-card-lbl">Open requests</span>
                    <b className="wb-card-val">{data.requests ? data.requests.open : "No data"}</b>
                    <span className="wb-card-sub">waiting</span>
                  </div>
                </div>

                <div className="wb-clocks" aria-label="Site clocks">
                  {clocks.map(c => (
                    <div className="wb-clock" key={c.tz}>
                      <b>{formatClock(c.tz, nowDate)}</b>
                      <span>{c.label}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {activeSlide === "erp" && (
              <section className="wb-slide" aria-label="ERP servers">
                <div className="wb-erp-grid">
                  {data.erp.map(e => {
                    const isUp = e.up === true;
                    const isDown = e.up === false;
                    const backupOld = e.backup_hours != null && e.backup_hours > 24;
                    return (
                      <article className={`wb-erp-card${isUp ? " up" : isDown ? " down" : ""}`} key={e.key}>
                        <div className="wb-erp-head">
                          <span className="wb-erp-name">{e.name}</span>
                          <span className={`wb-badge ${isUp ? "ok" : isDown ? "crit" : "none"}`}>
                            {isUp ? "Up" : isDown ? "Down" : "No data"}
                          </span>
                        </div>
                        <div className="wb-erp-metrics">
                          <div className="wb-kv">
                            <span>Memory</span>
                            <b className={e.memory != null && e.memory > 90 ? "crit" : e.memory != null && e.memory > 80 ? "warn" : ""}>
                              {pct(e.memory)}
                            </b>
                          </div>
                          <div className="wb-kv">
                            <span>Disk</span>
                            <b className={e.disk != null && e.disk > 95 ? "crit" : e.disk != null && e.disk > 85 ? "warn" : ""}>
                              {pct(e.disk)}
                            </b>
                          </div>
                          <div className="wb-kv">
                            <span>Last backup</span>
                            <b className={backupOld ? "warn" : ""}>{formatBackup(e.backup_hours)}</b>
                          </div>
                          <div className="wb-kv">
                            <span>Cloud copy</span>
                            <b className={e.cloud_ok === true ? "ok" : e.cloud_ok === false ? "crit" : ""}>
                              {e.cloud_ok === true ? "OK" : e.cloud_ok === false ? "Failed" : "—"}
                            </b>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {activeSlide === "server" && (
              <section className="wb-slide" aria-label="Server and storage">
                <div className="wb-ss-grid">
                  <div style={{ display: "flex", flexDirection: "column", gap: "clamp(12px, 1.8vh, 24px)" }}>
                    {data.server ? (
                      <>
                        <div className="wb-card" style={{ flex: 1 }}>
                          <span className="wb-card-lbl">CPU</span>
                          <b className={`wb-card-val${data.server.cpu > 90 ? " crit" : data.server.cpu > 75 ? " warn" : ""}`}>
                            {pct(data.server.cpu)}
                          </b>
                          <WbSpark pts={data.server.spark} color="#58a6ff" />
                        </div>
                        <div className="wb-card" style={{ flex: 1 }}>
                          <span className="wb-card-lbl">Memory</span>
                          <b className={`wb-card-val${data.server.memory > 90 ? " crit" : data.server.memory > 80 ? " warn" : ""}`}>
                            {pct(data.server.memory)}
                          </b>
                          <span className="wb-card-sub">current usage</span>
                        </div>
                      </>
                    ) : (
                      <div className="wb-card">
                        <span className="wb-card-lbl">Server</span>
                        <b className="wb-card-val">No data</b>
                      </div>
                    )}
                  </div>

                  <div className="wb-storage-list">
                    <span className="wb-card-lbl">Storage</span>
                    {sortedStorage.length === 0 ? (
                      <b className="wb-card-val">No data</b>
                    ) : (
                      sortedStorage.map(st => {
                        const s = storageState(st.used);
                        return (
                          <div className="wb-bar-row" key={st.name}>
                            <div className="wb-bar-top">
                              <span>
                                {st.name}
                                <span className={`wb-bar-tag ${s.cls}`}>{s.label}</span>
                              </span>
                              <b>
                                {pct(st.used)}
                                {st.free_tb != null ? ` · ${st.free_tb.toFixed(1)} TB free` : ""}
                              </b>
                            </div>
                            <div className="wb-bar-track" aria-hidden="true">
                              <div
                                className={`wb-bar-fill ${s.cls}`}
                                style={{ width: `${Math.max(0, Math.min(100, st.used))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </section>
            )}

            {activeSlide === "network" && (
              <section className="wb-slide" aria-label="Internet and security">
                <div className="wb-net-grid">
                  <div className="wb-card">
                    <span className="wb-card-lbl">Internet throughput</span>
                    {data.internet ? (
                      <>
                        <div className="wb-erp-metrics" style={{ marginTop: 8 }}>
                          <div className="wb-kv">
                            <span>Download</span>
                            <b>{Math.round(data.internet.down)} Mbit/s</b>
                          </div>
                          <div className="wb-kv">
                            <span>Upload</span>
                            <b>{Math.round(data.internet.up)} Mbit/s</b>
                          </div>
                        </div>
                        <WbSpark pts={data.internet.spark} color="#34d399" />
                      </>
                    ) : (
                      <b className="wb-card-val">No data</b>
                    )}
                  </div>

                  <div className="wb-card">
                    <span className="wb-card-lbl">Security</span>
                    {data.security ? (
                      <div className="wb-erp-metrics" style={{ marginTop: 8 }}>
                        <div className="wb-kv">
                          <span>Blocked addresses</span>
                          <b>{data.security.blocked.toLocaleString()}</b>
                        </div>
                        <div className="wb-kv">
                          <span>Attacks (24 h)</span>
                          <b className={data.security.attacks_24h > 0 ? "warn" : "ok"}>
                            {data.security.attacks_24h.toLocaleString()}
                          </b>
                        </div>
                      </div>
                    ) : (
                      <b className="wb-card-val">No data</b>
                    )}

                    {(data.alerts?.kinds?.length ?? 0) > 0 && (
                      <div className="wb-kinds-list">
                        <span className="wb-card-lbl" style={{ marginTop: 8 }}>Alert kinds</span>
                        {data.alerts!.kinds.slice(0, 6).map(k => (
                          <div className="wb-kind-row" key={k.name}>
                            <span>{k.name}</span>
                            <b>{k.count}</b>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
          </main>
        )}

        <footer className="wb-foot">
          <div className="wb-dots" role="tablist" aria-label="Wallboard slides">
            {slides.map((id, i) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={i === safeIdx}
                aria-label={SLIDE_TITLES[id]}
                className={`wb-dot${i === safeIdx ? " on" : ""}`}
                onClick={() => goSlide(i)}
              />
            ))}
          </div>
          <span>
            {ageSec != null ? `Updated ${ageSec} s ago` : "Waiting for update"}
            {slides.length > 1 && !paused ? ` · Next slide in ${countdown} s` : ""}
          </span>
        </footer>
      </div>
    </div>
  );
}
