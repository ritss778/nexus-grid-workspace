import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Skeleton } from "../components/ui";
import { SearchBar } from "../components/ViewMode";

export interface NetworkPrefix {
  prefix: string;
  description: string;
  vlan: string | number | null;
  size: number;
  recorded: number;
  seen: number;
  pct: number | null;
  depth: number;
}

export interface NetworkLanHost {
  name: string;
  ip: string;
  mac: string;
  vendor: string;
  online: boolean;
  known: boolean;
  first: string;
}

export interface NetworkVpnNode {
  name: string;
  ip: string;
  kind: string;
  online: boolean;
  seen: number | null;
  routes: string[];
}

export interface NetworkData {
  prefixes: null | NetworkPrefix[];
  address_plan: null | {
    addresses: number;
    unrecorded: number;
    unrecorded_up: number;
    stale: number;
    dup_mac: number;
  };
  lan: null | {
    counts: { hosts: number; online: number; offline: number; new: number };
    hosts: null | NetworkLanHost[];
  };
  vpn: null | {
    counts: { all: number; online: number; routers: number };
    nodes: null | NetworkVpnNode[];
  };
  trends: {
    internet_down: number[] | null;
    internet_up: number[] | null;
    cpu: number[] | null;
    memory: number[] | null;
    firewall_states: number[] | null;
  };
  names: boolean;
  terminal: boolean;
  missing: string[];
}

function fmtNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString();
}

function lastVal(pts: number[] | null | undefined): number | null {
  if (!Array.isArray(pts) || pts.length === 0) return null;
  for (let i = pts.length - 1; i >= 0; i--) {
    if (typeof pts[i] === "number" && Number.isFinite(pts[i])) return pts[i];
  }
  return null;
}

function fmtSeen(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function TrendTile({ label, pts, unit }: { label: string; pts: number[] | null | undefined; unit: string }) {
  const latest = lastVal(pts);
  const valid = Array.isArray(pts) ? pts.filter(v => typeof v === "number" && Number.isFinite(v)) : [];
  const textVal = latest == null ? "—" : unit === "%" ? `${Math.round(latest)}%` : unit ? `${latest.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}` : latest.toLocaleString(undefined, { maximumFractionDigits: 0 });
  let pathD = "";
  if (valid.length >= 2) {
    const max = Math.max(...valid);
    const min = Math.min(...valid);
    const span = max - min || 1;
    pathD = valid
      .map((v, i) => `${i ? "L" : "M"}${((i / (valid.length - 1)) * 120).toFixed(1)} ${(28 - ((v - min) / span) * 24).toFixed(1)}`)
      .join("");
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: 6,
        padding: "12px 14px",
        borderRadius: 12,
        border: "1px solid var(--st-line)",
        background: "var(--st-card)",
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 12.5, color: "var(--st-muted)" }}>{label}</span>
        <b style={{ fontSize: 16, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{textVal}</b>
      </div>
      {valid.length >= 2 ? (
        <svg viewBox="0 0 120 30" width="100%" height="30" role="img" aria-label={`${label} over 6 hours, latest ${textVal}`} preserveAspectRatio="none">
          <path d={`${pathD}L120 30L0 30Z`} fill="var(--st-accent)" opacity="0.14" />
          <path d={pathD} fill="none" stroke="var(--st-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <span style={{ fontSize: 12, color: "var(--st-muted)" }}>No answer</span>
      )}
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  gap: 12,
  padding: "16px 18px",
  borderRadius: 16,
  border: "1px solid var(--st-line)",
  background: "var(--st-card)",
  minWidth: 0,
};

const statBoxStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "10px 12px",
  borderRadius: 12,
  border: "1px solid var(--st-line)",
  background: "color-mix(in srgb, var(--st-text) 3%, var(--st-card))",
  minWidth: 0,
};

export default function InfraNetwork({ onTerminal }: { onTerminal?: (enabled: boolean) => void }) {
  const [data, setData] = useState<NetworkData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const [lanQ, setLanQ] = useState("");
  const [lanLimit, setLanLimit] = useState(50);
  const [vpnQ, setVpnQ] = useState("");
  const [vpnLimit, setVpnLimit] = useState(50);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const d = await api.get<NetworkData>("/api/daily/network");
      setData(d);
      setErr("");
      if (onTerminal) onTerminal(Boolean(d.terminal));
    } catch (e) {
      setErr((e as Error).message || "Could not load network status.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [onTerminal]);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 60_000);
    const onVis = () => {
      if (!document.hidden) void load(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  const lanFiltered = useMemo(() => {
    if (!data?.lan?.hosts) return [];
    const term = lanQ.trim().toLowerCase();
    return [...data.lan.hosts]
      .filter(h => !term || `${h.name} ${h.ip} ${h.mac} ${h.vendor}`.toLowerCase().includes(term))
      .sort((a, b) => Number(b.online) - Number(a.online));
  }, [data?.lan?.hosts, lanQ]);

  const vpnFiltered = useMemo(() => {
    if (!data?.vpn?.nodes) return [];
    const term = vpnQ.trim().toLowerCase();
    return [...data.vpn.nodes]
      .filter(n => !term || `${n.name} ${n.ip} ${n.kind} ${(n.routes || []).join(" ")}`.toLowerCase().includes(term))
      .sort((a, b) => Number(b.online) - Number(a.online));
  }, [data?.vpn?.nodes, vpnQ]);

  return (
    <section
      aria-label="Network"
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: 14,
        marginTop: 22,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="network" size={18} />
          <h2 style={{ margin: 0, fontSize: 19, color: "var(--st-text)" }}>Network</h2>
        </div>
        <span style={{ fontSize: 12.5, color: "var(--st-muted)" }}>Last 6 hours · refreshes every 60 s</span>
      </div>

      {loading && !data ? (
        <Skeleton cards={4} />
      ) : err && !data ? (
        <div style={{ ...cardStyle, color: "var(--st-muted)" }}>
          <p style={{ margin: 0 }}>{err}</p>
          <button type="button" className="btn sm" style={{ width: "fit-content" }} onClick={() => void load(false)}>
            Try again
          </button>
        </div>
      ) : data ? (
        <>
          {Array.isArray(data.missing) && data.missing.length > 0 && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 14px",
                borderRadius: 12,
                border: "1px solid color-mix(in srgb, var(--st-warn) 45%, var(--st-line))",
                background: "color-mix(in srgb, var(--st-warn) 9%, var(--st-card))",
                color: "var(--st-text)",
                fontSize: 13.5,
              }}
            >
              <Icon name="alert" size={15} />
              <span><b>No answer from:</b> {data.missing.join(", ")}</span>
            </div>
          )}

          {/* Trend tiles (6 hours) */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
            }}
          >
            <TrendTile label="Internet down" pts={data.trends?.internet_down} unit="Mbit/s" />
            <TrendTile label="Internet up" pts={data.trends?.internet_up} unit="Mbit/s" />
            <TrendTile label="CPU" pts={data.trends?.cpu} unit="%" />
            <TrendTile label="Memory" pts={data.trends?.memory} unit="%" />
            <TrendTile label="Firewall states" pts={data.trends?.firewall_states} unit="" />
          </div>

          {/* Address plan */}
          <div style={cardStyle}>
            <h3 style={{ margin: 0, fontSize: 15.5, color: "var(--st-text)" }}>Address plan</h3>
            {!data.address_plan && !data.prefixes ? (
              <p style={{ margin: 0, fontSize: 13.5, color: "var(--st-muted)" }}>No answer</p>
            ) : (
              <>
                {data.address_plan && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 20, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.address_plan.addresses)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Addresses</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 20, color: data.address_plan.unrecorded_up > 0 ? "var(--st-warn)" : "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.address_plan.unrecorded_up)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Unrecorded online</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 20, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.address_plan.unrecorded)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Unrecorded total</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 20, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.address_plan.stale)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Stale</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 20, color: data.address_plan.dup_mac > 0 ? "var(--st-warn)" : "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.address_plan.dup_mac)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Duplicate MAC</small>
                    </div>
                  </div>
                )}

                {Array.isArray(data.prefixes) && data.prefixes.length > 0 && (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
                    {data.prefixes.map((pf, i) => {
                      const used = Math.max(pf.recorded, pf.seen);
                      const pctVal = pf.pct != null ? Math.max(0, Math.min(100, pf.pct)) : pf.size > 0 ? Math.min(100, (used / pf.size) * 100) : 0;
                      const barColor = pctVal >= 90 ? "var(--st-crit)" : pctVal >= 75 ? "var(--st-warn)" : "var(--st-accent)";
                      return (
                        <div
                          key={`${pf.prefix}-${i}`}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "minmax(0, 1fr)",
                            gap: 5,
                            paddingLeft: Math.min(pf.depth || 0, 3) * 14,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
                            <span style={{ color: "var(--st-text)", minWidth: 0, overflowWrap: "anywhere" }}>
                              <b style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" }}>{pf.prefix}</b>
                              {pf.vlan != null && <span style={{ color: "var(--st-muted)" }}> · VLAN {pf.vlan}</span>}
                              {pf.description && <span style={{ color: "var(--st-muted)" }}> · {pf.description}</span>}
                            </span>
                            <span style={{ color: "var(--st-muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                              {fmtNum(used)} / {fmtNum(pf.size)}
                            </span>
                          </div>
                          <div
                            role="img"
                            aria-label={`${pf.prefix}: ${fmtNum(used)} used of ${fmtNum(pf.size)}`}
                            style={{
                              height: 8,
                              borderRadius: 999,
                              background: "var(--st-line)",
                              overflow: "hidden",
                            }}
                          >
                            <div style={{ width: `${pctVal}%`, height: "100%", borderRadius: 999, background: barColor }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Office network (LAN) and VPN */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 14 }}>
            {/* Office network */}
            <div style={cardStyle}>
              <h3 style={{ margin: 0, fontSize: 15.5, color: "var(--st-text)" }}>Office network</h3>
              {!data.lan ? (
                <p style={{ margin: 0, fontSize: 13.5, color: "var(--st-muted)" }}>No answer</p>
              ) : (
                <>
                  {(() => {
                    const noBaseline = data.lan.counts.hosts > 0 && data.lan.counts.new === data.lan.counts.hosts;
                    return (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(72px, 1fr))", gap: 8 }}>
                        <div style={statBoxStyle}>
                          <b style={{ fontSize: 18, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.lan.counts.hosts)}</b>
                          <small style={{ color: "var(--st-muted)" }}>Hosts</small>
                        </div>
                        <div style={statBoxStyle}>
                          <b style={{ fontSize: 18, color: "var(--st-ok)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.lan.counts.online)}</b>
                          <small style={{ color: "var(--st-muted)" }}>Online</small>
                        </div>
                        <div style={statBoxStyle}>
                          <b style={{ fontSize: 18, color: "var(--st-muted)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.lan.counts.offline)}</b>
                          <small style={{ color: "var(--st-muted)" }}>Offline</small>
                        </div>
                        <div style={statBoxStyle} title={noBaseline ? "No baseline yet" : undefined}>
                          <b style={{ fontSize: 18, color: !noBaseline && data.lan.counts.new > 0 ? "var(--st-warn)" : "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>
                            {noBaseline ? "—" : fmtNum(data.lan.counts.new)}
                          </b>
                          <small style={{ color: "var(--st-muted)" }}>New{noBaseline ? " · No baseline yet" : ""}</small>
                        </div>
                      </div>
                    );
                  })()}
                  {data.lan.hosts == null ? (
                    <p style={{ margin: 0, fontSize: 13, color: "var(--st-muted)" }}>Device names are shown to administrators only.</p>
                  ) : (
                    <>
                      <SearchBar value={lanQ} onChange={v => { setLanQ(v); setLanLimit(50); }} placeholder="Search office devices…" hint="" />
                      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
                        {lanFiltered.slice(0, lanLimit).map((h, i) => (
                          <li
                            key={`${h.mac}-${h.ip}-${i}`}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 10,
                              padding: "8px 10px",
                              borderRadius: 10,
                              border: "1px solid var(--st-line)",
                              fontSize: 13,
                              flexWrap: "wrap",
                            }}
                          >
                            <div style={{ minWidth: 0, flex: "1 1 160px", overflowWrap: "anywhere" }}>
                              <b style={{ color: "var(--st-text)" }}>{h.name || h.ip || h.mac || "—"}</b>
                              <div style={{ fontSize: 12, color: "var(--st-muted)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" }}>
                                {h.ip || "—"} · {h.mac || "—"}{h.vendor ? ` · ${h.vendor}` : ""}
                              </div>
                            </div>
                            <span style={{ fontSize: 12, fontWeight: 600, color: h.online ? "var(--st-ok)" : "var(--st-muted)" }}>
                              {h.online ? "Online" : "Offline"}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {lanFiltered.length > lanLimit && (
                        <button type="button" className="btn sm" style={{ width: "fit-content" }} onClick={() => setLanLimit(n => n + 50)}>
                          Show more ({lanFiltered.length - lanLimit} left)
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {/* VPN */}
            <div style={cardStyle}>
              <h3 style={{ margin: 0, fontSize: 15.5, color: "var(--st-text)" }}>VPN</h3>
              {!data.vpn ? (
                <p style={{ margin: 0, fontSize: 13.5, color: "var(--st-muted)" }}>No answer</p>
              ) : (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 18, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.vpn.counts.all)}</b>
                      <small style={{ color: "var(--st-muted)" }}>All</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 18, color: "var(--st-ok)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.vpn.counts.online)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Online</small>
                    </div>
                    <div style={statBoxStyle}>
                      <b style={{ fontSize: 18, color: "var(--st-text)", fontVariantNumeric: "tabular-nums" }}>{fmtNum(data.vpn.counts.routers)}</b>
                      <small style={{ color: "var(--st-muted)" }}>Routers</small>
                    </div>
                  </div>
                  {data.vpn.nodes == null ? (
                    <p style={{ margin: 0, fontSize: 13, color: "var(--st-muted)" }}>Device names are shown to administrators only.</p>
                  ) : (
                    <>
                      <SearchBar value={vpnQ} onChange={v => { setVpnQ(v); setVpnLimit(50); }} placeholder="Search VPN nodes…" hint="" />
                      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
                        {vpnFiltered.slice(0, vpnLimit).map((n, i) => (
                          <li
                            key={`${n.name}-${n.ip}-${i}`}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 10,
                              padding: "8px 10px",
                              borderRadius: 10,
                              border: "1px solid var(--st-line)",
                              fontSize: 13,
                              flexWrap: "wrap",
                            }}
                          >
                            <div style={{ minWidth: 0, flex: "1 1 160px", overflowWrap: "anywhere" }}>
                              <b style={{ color: "var(--st-text)" }}>{n.name || n.ip || "—"}</b>
                              <div style={{ fontSize: 12, color: "var(--st-muted)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" }}>
                                {n.ip || "—"}{n.kind ? ` · ${n.kind}` : ""}{n.routes?.length ? ` · ${n.routes.join(", ")}` : ""}
                              </div>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: n.online ? "var(--st-ok)" : "var(--st-muted)" }}>
                                {n.online ? "Online" : "Offline"}
                              </div>
                              <div style={{ fontSize: 11.5, color: "var(--st-muted)" }}>{fmtSeen(n.seen)}</div>
                            </div>
                          </li>
                        ))}
                      </ul>
                      {vpnFiltered.length > vpnLimit && (
                        <button type="button" className="btn sm" style={{ width: "fit-content" }} onClick={() => setVpnLimit(n => n + 50)}>
                          Show more ({vpnFiltered.length - vpnLimit} left)
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
