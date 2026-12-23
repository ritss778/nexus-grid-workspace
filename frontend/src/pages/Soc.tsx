import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import "./soc.css";

interface SocRule {
  name: string;
  kind: string;
  severity: 1 | 2 | 3;
  stopped: boolean;
  count: number;
}

interface SocData {
  at: string | number | null;
  missing: string[];
  verdict: {
    state: "calm" | "look" | "act";
    reasons: string[];
  };
  attacks: null | {
    total: number;
    stopped: number;
    serious: number;
    noticed: number;
    rules: SocRule[];
    sources: { ip: string; count: number }[];
  };
  blocked: null | {
    addresses: number;
    alerts_24h: number | null;
  };
  signins: null | {
    good_24h: number;
    failed_24h: number;
    recent: { at: string; who: string; what: string; from: string }[];
    repeated: { who: string; count: number }[];
  };
  devices: null | {
    online: number;
    known: number;
    unknown_online: number;
    unrecorded: number;
    newest: { name: string; ip: string; mac: string; vendor: string; first: string; online: boolean }[];
  };
  certs: null | {
    total: number;
    soon: number;
    items: { name: string; days: number; auto: boolean }[];
  };
  software: null | {
    vulnerable: number;
    computers: number;
    issues: number;
  };
  virus: null | {
    running: boolean;
    signatures: number | null;
    found_30d: number;
    suspicious_30d: number;
    last: number | null;
    items: string[];
  };
  posture: null | {
    total: number;
    pass: number;
    fail: number;
    accepted: number;
    score: number;
    failed: { title: string; why: string }[];
  };
  lockouts: null | {
    active: number;
    names: string[];
  };
}

interface AuditBreak {
  seq: number;
  id: string;
  why: string;
  at: string | null;
  what: string;
}

interface AuditChainData {
  ok: boolean;
  sealed: number;
  waiting: number;
  head: string;
  breaks: AuditBreak[];
  copy: { seq?: number; seal?: string; at?: string };
  copy_matches?: boolean;
}

const VERDICT_TEXT: Record<"calm" | "look" | "act", { title: string; icon: string }> = {
  calm: { title: "Nothing needs you now", icon: "shield-check" },
  look: { title: "Worth a look", icon: "alert" },
  act: { title: "Act now", icon: "danger" },
};

const SEV_META: Record<1 | 2 | 3, { label: string; icon: string; cls: "crit" | "warn" | "" }> = {
  1: { label: "Serious", icon: "danger", cls: "crit" },
  2: { label: "Noticed", icon: "alert", cls: "warn" },
  3: { label: "Routine", icon: "info", cls: "" },
};

function fmtNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString();
}

function fmtTime(v: string | number | null | undefined): string {
  if (v == null || v === "") return "—";
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function reasonAnchor(reason: string): string {
  const r = reason.toLowerCase();
  if (/attack|rule|source|firewall|ids|ips/.test(r)) return "#soc-attacks";
  if (/block|crowdsec|ban/.test(r)) return "#soc-blocked";
  if (/sign-?in|login|password|fail/.test(r)) return "#soc-signins";
  if (/device|lan|mac|network|unrecorded|unknown/.test(r)) return "#soc-devices";
  if (/program|software|vulnerab|patch|mdm/.test(r)) return "#soc-software";
  if (/cert|tls|ssl|expir/.test(r)) return "#soc-certs";
  if (/virus|antivirus|nas|truenas|malware|clam/.test(r)) return "#soc-virus";
  if (/harden|posture|check|score/.test(r)) return "#soc-posture";
  if (/lockout|locked/.test(r)) return "#soc-lockouts";
  return "#soc-overview";
}

function shortSeal(seal: string | undefined): string {
  if (!seal) return "—";
  if (seal.length <= 18) return seal;
  return `${seal.slice(0, 10)}…${seal.slice(-8)}`;
}

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const r = 34;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const stroke = clamped >= 80 ? "var(--st-ok)" : clamped >= 60 ? "var(--st-warn)" : "var(--st-crit)";
  return (
    <svg className="soc-ring" viewBox="0 0 84 84" role="img" aria-label={`Hardening score ${clamped} percent`}>
      <circle cx="42" cy="42" r={r} fill="none" stroke="var(--st-line)" strokeWidth="8" />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        transform="rotate(-90 42 42)"
      />
      <text x="42" y="47" textAnchor="middle" fill="var(--st-text)" fontSize="18" fontWeight="700">
        {clamped}%
      </text>
    </svg>
  );
}

export default function Soc() {
  const { me, toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") === "audit" ? "audit" : "overview";

  const [data, setData] = useState<SocData | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [err, setErr] = useState("");

  const [audit, setAudit] = useState<AuditChainData | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditErr, setAuditErr] = useState("");

  const loadSoc = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const d = await api.get<SocData>("/api/soc");
      setData(d);
      setForbidden(false);
      setErr("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true);
        setErr("");
      } else {
        setErr((e as Error).message || "Could not load security status.");
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditErr("");
    try {
      const d = await api.get<AuditChainData>("/api/audit-chain");
      setAudit(d);
      setForbidden(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true);
      } else {
        setAuditErr((e as Error).message || "Could not check the audit chain.");
      }
    } finally {
      setAuditLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "overview") return;
    void loadSoc(!!data);
    const id = window.setInterval(() => {
      if (!document.hidden) void loadSoc(true);
    }, 120_000);
    const onVis = () => {
      if (!document.hidden) void loadSoc(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tab, loadSoc]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === "audit") void loadAudit();
  }, [tab, loadAudit]);

  const setTab = (next: "overview" | "audit") => {
    const n = new URLSearchParams(sp);
    n.set("tab", next);
    setSp(n, { replace: true });
  };

  const copySeal = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Seal copied.");
    } catch {
      toast("Could not copy seal.");
    }
  };

  if (forbidden) {
    return (
      <div className="page soc-page">
        <PageHeader title="Security centre" icon="shield-check" />
        <EmptyState icon="lock" title="This page is for administrators." />
      </div>
    );
  }

  const vState = data?.verdict?.state || "calm";
  const vMeta = VERDICT_TEXT[vState];
  const routineCount = data?.attacks ? Math.max(0, data.attacks.total - data.attacks.serious - data.attacks.noticed) : null;
  const certsSorted = data?.certs?.items ? [...data.certs.items].sort((a, b) => a.days - b.days) : [];
  const newestSorted = data?.devices?.newest
    ? [...data.devices.newest].sort((a, b) => Number(b.online) - Number(a.online))
    : [];

  return (
    <div className="page soc-page" id="soc-overview">
      <PageHeader
        title="Security centre"
        sub="Attacks, sign-ins, devices, certificates and audit record."
        icon="shield-check"
        actions={
          <button
            type="button"
            className="soc-btn"
            onClick={() => (tab === "audit" ? void loadAudit() : void loadSoc(false))}
            aria-label="Refresh security centre"
          >
            <Icon name="refresh" size={14} />
            <span>{tab === "audit" ? "Check again" : "Refresh"}</span>
          </button>
        }
      />

      <div className="soc-tabs" role="tablist" aria-label="Security centre views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "overview"}
          className={`soc-tab${tab === "overview" ? " on" : ""}`}
          onClick={() => setTab("overview")}
        >
          <Icon name="shield" size={15} />
          <span>Overview</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          className={`soc-tab${tab === "audit" ? " on" : ""}`}
          onClick={() => setTab("audit")}
        >
          <Icon name="link" size={15} />
          <span>Audit record</span>
        </button>
      </div>

      {tab === "overview" ? (
        loading && !data ? (
          <Skeleton cards={6} />
        ) : err && !data ? (
          <EmptyState
            icon="alert"
            title="Could not load security centre"
            hint={err}
            action={<button type="button" className="soc-btn primary" onClick={() => void loadSoc(false)}>Try again</button>}
          />
        ) : data ? (
          <>
            {Array.isArray(data.missing) && data.missing.length > 0 && (
              <div className="soc-missing" role="status">
                <Icon name="alert" size={16} />
                <div><b>No answer from:</b> {data.missing.join(", ")}</div>
              </div>
            )}

            <section className={`soc-verdict ${vState}`} aria-label="Overall security status">
              <div className="soc-verdict-head">
                <span className="soc-verdict-ic" aria-hidden="true">
                  <Icon name={vMeta.icon} size={22} />
                </span>
                <h2 className="soc-verdict-title">{vMeta.title}</h2>
                <span className="soc-verdict-sub">Updated {fmtTime(data.at)}</span>
              </div>
              {Array.isArray(data.verdict?.reasons) && data.verdict.reasons.length > 0 && (
                <ul className="soc-reasons">
                  {data.verdict.reasons.map((r, i) => (
                    <li key={`${i}-${r}`}>
                      <a className="soc-reason-link" href={reasonAnchor(r)}>
                        <Icon name="arrow-right" size={14} />
                        <span>{r}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="soc-grid">
              {/* 1. Attacks from outside */}
              <section className="soc-card wide" id="soc-attacks">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="shield" size={17} />
                    <h2>Attacks and suspicious traffic</h2>
                  </div>
                  {data.attacks && (
                    <span className="soc-pill">
                      <Icon name="check" size={12} />
                      <span>{data.attacks.stopped ? `${fmtNum(data.attacks.stopped)} blocked by the sensor` : "Watching only"}</span>
                    </span>
                  )}
                </div>
                {!data.attacks ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats">
                      <div className={`soc-stat${data.attacks.serious > 0 ? " crit" : ""}`}>
                        <b>{fmtNum(data.attacks.serious)}</b>
                        <small>Serious</small>
                      </div>
                      <div className={`soc-stat${data.attacks.noticed > 0 ? " warn" : ""}`}>
                        <b>{fmtNum(data.attacks.noticed)}</b>
                        <small>Noticed</small>
                      </div>
                      <div className="soc-stat">
                        <b>{fmtNum(routineCount)}</b>
                        <small>Routine</small>
                      </div>
                    </div>
                    <p className="soc-note">An attempt is not a break-in.</p>
                    <div className="soc-split">
                      <div>
                        <h3 className="soc-subh">Rules triggered</h3>
                        {data.attacks.rules.length === 0 ? (
                          <p className="soc-note">None recorded.</p>
                        ) : (
                          <ul className="soc-list">
                            {data.attacks.rules.slice(0, 8).map((rule, i) => {
                              const sev = SEV_META[rule.severity] || SEV_META[3];
                              return (
                                <li key={`${rule.name}-${i}`} className="soc-row">
                                  <span className="soc-row-main">
                                    <b>{rule.name}</b>
                                    <small>{rule.kind || "—"}{rule.stopped ? " · Stopped" : ""}</small>
                                  </span>
                                  <span className="soc-row-end">
                                    <span className={`soc-pill ${sev.cls}`}>
                                      <Icon name={sev.icon} size={12} />
                                      <span>{sev.label}</span>
                                    </span>
                                    <span className="soc-mono">{fmtNum(rule.count)}</span>
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                      <div>
                        <h3 className="soc-subh">Most active addresses</h3>
                        <small className="faint">10.x addresses are inside the company. The firewall's own address means the traffic came from the internet.</small>
                        {data.attacks.sources.length === 0 ? (
                          <p className="soc-note">None recorded.</p>
                        ) : (
                          <ul className="soc-list">
                            {data.attacks.sources.slice(0, 8).map((src, i) => (
                              <li key={`${src.ip}-${i}`} className="soc-row">
                                <span className="soc-mono">{src.ip}</span>
                                <span className="soc-mono">{fmtNum(src.count)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </section>

              {/* 2. Blocked addresses */}
              <section className="soc-card" id="soc-blocked">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="lock" size={17} />
                    <h2>Blocked addresses</h2>
                  </div>
                </div>
                {!data.blocked ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <div className="soc-stats two">
                    <div className="soc-stat">
                      <b>{fmtNum(data.blocked.addresses)}</b>
                      <small>Addresses blocked</small>
                    </div>
                    <div className="soc-stat">
                      <b>{fmtNum(data.blocked.alerts_24h)}</b>
                      <small>Alerts (24 h)</small>
                    </div>
                  </div>
                )}
              </section>

              {/* 3. Sign-ins */}
              <section className="soc-card wide" id="soc-signins">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="key" size={17} />
                    <h2>Sign-ins</h2>
                  </div>
                </div>
                {!data.signins ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats two">
                      <div className="soc-stat ok">
                        <b>{fmtNum(data.signins.good_24h)}</b>
                        <small>Good (24 h)</small>
                      </div>
                      <div className={`soc-stat${data.signins.failed_24h > 0 ? " warn" : ""}`}>
                        <b>{fmtNum(data.signins.failed_24h)}</b>
                        <small>Failed (24 h)</small>
                      </div>
                    </div>
                    <div className="soc-split">
                      <div>
                        <h3 className="soc-subh">Recent</h3>
                        {data.signins.recent.length === 0 ? (
                          <p className="soc-note">No recent sign-ins.</p>
                        ) : (
                          <ul className="soc-list">
                            {data.signins.recent.slice(0, 8).map((item, i) => (
                              <li key={`${item.at}-${item.who}-${i}`} className="soc-row">
                                <span className="soc-row-main">
                                  <b>{item.who || "—"}</b>
                                  <small>{item.what || "—"}{item.from ? ` · ${item.from}` : ""}</small>
                                </span>
                                <small className="soc-mono">{fmtTime(item.at)}</small>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <h3 className="soc-subh">Repeated failures</h3>
                        {data.signins.repeated.length === 0 ? (
                          <p className="soc-note">None.</p>
                        ) : (
                          <ul className="soc-list">
                            {data.signins.repeated.slice(0, 8).map((rep, i) => (
                              <li key={`${rep.who}-${i}`} className="soc-row">
                                <span className="soc-row-main"><b>{rep.who || "—"}</b></span>
                                <span className="soc-pill warn">{fmtNum(rep.count)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </section>

              {/* 4. Devices on the network */}
              <section className="soc-card wide" id="soc-devices">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="network" size={17} />
                    <h2>Devices on the network</h2>
                  </div>
                </div>
                {!data.devices ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats four">
                      <div className="soc-stat ok">
                        <b>{fmtNum(data.devices.online)}</b>
                        <small>Online</small>
                      </div>
                      <div className="soc-stat">
                        <b>{fmtNum(data.devices.known)}</b>
                        <small>Known</small>
                      </div>
                      <div className={`soc-stat${data.devices.unknown_online > 0 ? " warn" : ""}`}>
                        <b>{fmtNum(data.devices.unknown_online)}</b>
                        <small>Unknown online</small>
                      </div>
                      <div className={`soc-stat${data.devices.unrecorded > 0 ? " warn" : ""}`}>
                        <b>{fmtNum(data.devices.unrecorded)}</b>
                        <small>Unrecorded</small>
                      </div>
                    </div>
                    <h3 className="soc-subh">Newest devices</h3>
                    {newestSorted.length === 0 ? (
                      <p className="soc-note">No new devices recorded.</p>
                    ) : (
                      <ul className="soc-list">
                        {newestSorted.slice(0, 8).map((dev, i) => (
                          <li key={`${dev.mac}-${i}`} className="soc-row">
                            <span className="soc-row-main">
                              <b>{dev.name || dev.ip || dev.mac || "—"}</b>
                              <small className="soc-mono">
                                {dev.ip || "—"} · {dev.mac || "—"}{dev.vendor ? ` · ${dev.vendor}` : ""}
                              </small>
                            </span>
                            <span className="soc-row-end">
                              <span className={`soc-pill ${dev.online ? "ok" : ""}`}>
                                {dev.online ? "Online" : "Offline"}
                              </span>
                              <small className="soc-mono">{fmtTime(dev.first)}</small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link className="soc-link" to="/consoles/lanwatch">
                      <span>Open network watch</span>
                      <Icon name="arrow-right" size={14} />
                    </Link>
                  </>
                )}
              </section>

              {/* 5. Weak programs */}
              <section className="soc-card" id="soc-software">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="laptop" size={17} />
                    <h2>Weak programs</h2>
                  </div>
                </div>
                {!data.software ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats two">
                      <div className={`soc-stat${data.software.vulnerable > 0 ? " warn" : " ok"}`}>
                        <b>{fmtNum(data.software.vulnerable)}</b>
                        <small>Vulnerable on {fmtNum(data.software.computers)} computers</small>
                      </div>
                      <div className="soc-stat">
                        <b>{fmtNum(data.software.issues)}</b>
                        <small>Total issues</small>
                      </div>
                    </div>
                    <Link className="soc-link" to="/consoles/mdm">
                      <span>Open device management</span>
                      <Icon name="arrow-right" size={14} />
                    </Link>
                  </>
                )}
              </section>

              {/* 6. Certificates */}
              <section className="soc-card" id="soc-certs">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="badge" size={17} />
                    <h2>Certificates</h2>
                  </div>
                </div>
                {!data.certs ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats two">
                      <div className="soc-stat">
                        <b>{fmtNum(data.certs.total)}</b>
                        <small>Total</small>
                      </div>
                      <div className={`soc-stat${data.certs.soon > 0 ? " warn" : " ok"}`}>
                        <b>{fmtNum(data.certs.soon)}</b>
                        <small>Expiring soon</small>
                      </div>
                    </div>
                    {certsSorted.length > 0 && (
                      <ul className="soc-list">
                        {certsSorted.slice(0, 6).map((cert, i) => {
                          const cls = cert.days <= 7 ? "crit" : cert.days <= 30 ? "warn" : "ok";
                          return (
                            <li key={`${cert.name}-${i}`} className="soc-row">
                              <span className="soc-row-main">
                                <b>{cert.name}</b>
                                <small>{cert.auto ? "Auto-renews" : "Manual renewal"}</small>
                              </span>
                              <span className={`soc-pill ${cls}`}>{fmtNum(cert.days)} d</span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <Link className="soc-link" to="/consoles/certs">
                      <span>Open certificates</span>
                      <Icon name="arrow-right" size={14} />
                    </Link>
                  </>
                )}
              </section>

              {/* 7. NAS antivirus */}
              <section className="soc-card" id="soc-virus">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="hard-drive" size={17} />
                    <h2>NAS antivirus</h2>
                  </div>
                  {data.virus && (
                    <span className={`soc-pill ${data.virus.running ? "ok" : "crit"}`}>
                      {data.virus.running ? "Running" : "Stopped"}
                    </span>
                  )}
                </div>
                {!data.virus ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-stats">
                      <div className={`soc-stat${data.virus.found_30d > 0 ? " crit" : " ok"}`}>
                        <b>{fmtNum(data.virus.found_30d)}</b>
                        <small>Found (30 d)</small>
                      </div>
                      <div className={`soc-stat${data.virus.suspicious_30d > 0 ? " warn" : ""}`}>
                        <b>{fmtNum(data.virus.suspicious_30d)}</b>
                        <small>Suspicious (30 d)</small>
                      </div>
                      <div className="soc-stat">
                        <b>{data.virus.signatures ? new Date(data.virus.signatures * 1000).toLocaleDateString([], { day: "numeric", month: "short" }) : "—"}</b>
                        <small>Virus list from</small>
                      </div>
                    </div>
                    <p className="soc-note">Last scan: {fmtTime(data.virus.last)}</p>
                    {data.virus.items.length > 0 && (
                      <ul className="soc-list">
                        {data.virus.items.slice(0, 5).map((item, i) => (
                          <li key={`${item}-${i}`} className="soc-row">
                            <span className="soc-row-main">{item}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link className="soc-link" to="/consoles/truenas">
                      <span>Open NAS console</span>
                      <Icon name="arrow-right" size={14} />
                    </Link>
                  </>
                )}
              </section>

              {/* 8. Hardening checks */}
              <section className="soc-card" id="soc-posture">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="clipboard-check" size={17} />
                    <h2>Hardening checks</h2>
                  </div>
                </div>
                {!data.posture ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className="soc-ring-wrap">
                      <ScoreRing score={data.posture.score} />
                      <div className="soc-ring-meta">
                        <span>{fmtNum(data.posture.pass)} passed · {fmtNum(data.posture.fail)} failed</span>
                        <span>{fmtNum(data.posture.accepted)} accepted · {fmtNum(data.posture.total)} total</span>
                      </div>
                    </div>
                    {data.posture.failed.length > 0 && (
                      <ul className="soc-list">
                        {data.posture.failed.slice(0, 5).map((f, i) => (
                          <li key={`${f.title}-${i}`} className="soc-row">
                            <span className="soc-row-main">
                              <b>{f.title}</b>
                              <small>{f.why}</small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link className="soc-link" to="/consoles/posture">
                      <span>Open hardening checks</span>
                      <Icon name="arrow-right" size={14} />
                    </Link>
                  </>
                )}
              </section>

              {/* 9. Lockouts (superadmin only link) */}
              <section className="soc-card" id="soc-lockouts">
                <div className="soc-card-h">
                  <div className="soc-card-t">
                    <Icon name="power" size={17} />
                    <h2>Lockouts</h2>
                  </div>
                </div>
                {!data.lockouts ? (
                  <div className="soc-no-ans">No answer</div>
                ) : (
                  <>
                    <div className={`soc-stat${data.lockouts.active > 0 ? " crit" : " ok"}`}>
                      <b>{fmtNum(data.lockouts.active)}</b>
                      <small>Active lockouts</small>
                    </div>
                    {data.lockouts.names.length > 0 && (
                      <ul className="soc-list">
                        {data.lockouts.names.map((name, i) => (
                          <li key={`${name}-${i}`} className="soc-row">
                            <span className="soc-row-main"><b>{name}</b></span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {me.user.superadmin && (
                      <Link className="soc-link" to="/lockout">
                        <span>Open lockouts</span>
                        <Icon name="arrow-right" size={14} />
                      </Link>
                    )}
                  </>
                )}
              </section>
            </div>
          </>
        ) : null
      ) : (
        /* Audit record tab */
        <div className="soc-page">
          <p className="soc-audit-intro">
            Every entry is sealed to the one before it, so nobody can change or delete one without it showing.
            A second copy is kept on the log server.
          </p>

          {auditLoading && !audit ? (
            <Skeleton rows={4} />
          ) : auditErr && !audit ? (
            <EmptyState
              icon="alert"
              title="Could not check the audit chain"
              hint={auditErr}
              action={<button type="button" className="soc-btn primary" onClick={() => void loadAudit()}>Check again</button>}
            />
          ) : audit ? (
            <>
              <section className={`soc-audit-banner ${audit.ok ? "ok" : "bad"}`} aria-live="polite">
                <div className="soc-verdict-head">
                  <span className="soc-verdict-ic" style={{
                    background: audit.ok
                      ? "color-mix(in srgb, var(--st-ok) 18%, transparent)"
                      : "color-mix(in srgb, var(--st-crit) 18%, transparent)",
                    color: audit.ok ? "var(--st-ok)" : "var(--st-crit)",
                  }}>
                    <Icon name={audit.ok ? "circle-check" : "danger"} size={22} />
                  </span>
                  <h2 className="soc-verdict-title">{audit.ok ? "Untouched" : "Changed"}</h2>
                </div>
                <button type="button" className="soc-btn primary" onClick={() => void loadAudit()} disabled={auditLoading}>
                  <Icon name="refresh" size={14} />
                  <span>{auditLoading ? "Checking…" : "Check again"}</span>
                </button>
              </section>

              <div className="soc-grid">
                <section className="soc-card">
                  <div className="soc-stats two">
                    <div className="soc-stat ok">
                      <b>{fmtNum(audit.sealed)}</b>
                      <small>Sealed entries</small>
                    </div>
                    <div className="soc-stat">
                      <b>{fmtNum(audit.waiting)}</b>
                      <small>Waiting</small>
                    </div>
                  </div>
                  <p className="soc-note">New entries are sealed within two minutes.</p>
                </section>

                <section className="soc-card">
                  <h3 className="soc-subh" style={{ marginTop: 0 }}>Latest seal</h3>
                  <div className="soc-audit-seal">
                    <code className="soc-mono">{shortSeal(audit.head)}</code>
                    {audit.head && (
                      <button type="button" className="soc-btn" onClick={() => void copySeal(audit.head)}>
                        <Icon name="copy" size={13} />
                        <span>Copy</span>
                      </button>
                    )}
                  </div>
                </section>

                <section className="soc-card">
                  <h3 className="soc-subh" style={{ marginTop: 0 }}>Log server copy</h3>
                  <div className="soc-row-main">
                    <b>Last copy: {fmtTime(audit.copy?.at)}</b>
                    {audit.copy_matches != null && (
                      <span className={`soc-pill ${audit.copy_matches ? "ok" : "crit"}`} style={{ width: "fit-content", marginTop: 4 }}>
                        <Icon name={audit.copy_matches ? "check" : "danger"} size={12} />
                        <span>{audit.copy_matches ? "Matches" : "Does not match"}</span>
                      </span>
                    )}
                  </div>
                </section>
              </div>

              {!audit.ok && audit.breaks.length > 0 && (
                <section className="soc-card">
                  <div className="soc-card-t">
                    <Icon name="danger" size={17} />
                    <h2>Breaks found</h2>
                  </div>
                  <ul className="soc-list">
                    {audit.breaks.map((b, i) => (
                      <li key={`${b.id}-${b.seq}-${i}`} className="soc-row">
                        <span className="soc-row-main">
                          <b>#{b.seq} · {b.what || b.id}</b>
                          <small>{b.why}</small>
                        </span>
                        <small className="soc-mono">{fmtTime(b.at)}</small>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
