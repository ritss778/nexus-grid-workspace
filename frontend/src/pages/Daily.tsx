import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { PageHeader, Skeleton } from "../components/ui";
import { SearchBar, ViewModeToggle, useViewMode } from "../components/ViewMode";
import { phone } from "../lib/phone";
import { usePhone } from "../lib/usePhone";
import { useApp } from "../store";
import { CostsTab, type CostsData, PhoneLinesAdmin, SafetyTab } from "./daily-parts";
import "./daily.css";

type PhoneState = "free" | "busy" | "ringing" | "offline";
type TabKey = "phones" | "safety" | "costs";

interface PhoneItem {
  ext: string;
  name: string;
  username: string;
  title: string;
  department: string;
  state: PhoneState;
  mine: boolean;
}

interface PhonesData {
  items: PhoneItem[];
  my_ext: string | null;
  can_call: boolean;
  why: string;
  counts: { free: number; busy: number; ringing: number; offline: number };
}

const STATE_LABEL: Record<PhoneState, string> = {
  free: "Free",
  busy: "Busy",
  ringing: "Ringing",
  offline: "Not signed in",
};

function phoneNotReadyWhy(status: string, why: string): string {
  if (status === "ready") return "";
  if (status === "off") return "Phone is off in this browser.";
  if (status === "connecting") return why || "Connecting to the phone system…";
  if (status === "none") return why || "You do not have a phone line assigned yet.";
  return why || "Phone is not ready right now.";
}

export default function Daily() {
  const { me } = useApp();
  const softphone = usePhone();
  const isAdmin = me.user.role === "admin" || me.user.superadmin;
  const [sp, setSp] = useSearchParams();
  const [vm, setVm] = useViewMode("daily-phones", "cards");

  const [costsAllowed, setCostsAllowed] = useState(true);
  const [costsData, setCostsData] = useState<CostsData | null>(null);
  const [costsLoading, setCostsLoading] = useState(false);
  const [costsErr, setCostsErr] = useState("");

  const rawTab = sp.get("tab") || "phones";
  const tab: TabKey = rawTab === "safety" ? "safety" : rawTab === "costs" && costsAllowed ? "costs" : "phones";

  const [phones, setPhones] = useState<PhonesData | null>(null);
  const [phonesLoading, setPhonesLoading] = useState(true);
  const [phonesErr, setPhonesErr] = useState("");
  const [q, setQ] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | PhoneState>("all");

  const loadPhones = useCallback(async (quiet = false) => {
    if (!quiet) setPhonesLoading(true);
    try {
      const d = await api.get<PhonesData>("/api/daily/phones");
      setPhones(d);
      setPhonesErr("");
      phone.learn(d.items.map(x => ({ ext: x.ext, name: x.name })));
    } catch (e) {
      setPhonesErr((e as Error).message || "Could not load phones.");
    } finally {
      if (!quiet) setPhonesLoading(false);
    }
  }, []);

  const loadCosts = useCallback(async () => {
    setCostsLoading(true);
    try {
      const d = await api.get<CostsData>("/api/daily/costs?months=6");
      setCostsData(d);
      setCostsAllowed(true);
      setCostsErr("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setCostsAllowed(false);
        setCostsData(null);
      } else {
        setCostsErr((e as Error).message || "Could not load costs.");
      }
    } finally {
      setCostsLoading(false);
    }
  }, []);

  // Probe costs tab permission once so we hide the tab cleanly on 403
  useEffect(() => {
    void loadCosts();
  }, [loadCosts]);

  // Poll phones every 30 s while visible on the phones tab
  useEffect(() => {
    if (tab !== "phones") return;
    void loadPhones(!!phones);
    const id = window.setInterval(() => {
      if (!document.hidden) void loadPhones(true);
    }, 30_000);
    const onVis = () => {
      if (!document.hidden) void loadPhones(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tab, loadPhones]); // eslint-disable-line react-hooks/exhaustive-deps

  const setTab = (next: TabKey) => {
    const n = new URLSearchParams(sp);
    n.set("tab", next);
    setSp(n, { replace: true });
  };

  const canCallHere = softphone.status === "ready";
  const callWhy = phoneNotReadyWhy(softphone.status, softphone.why);

  const filteredPhones = useMemo(() => {
    if (!phones) return [];
    const term = q.trim().toLowerCase();
    return phones.items.filter(p => {
      if (stateFilter !== "all" && p.state !== stateFilter) return false;
      if (!term) return true;
      return `${p.name} ${p.ext} ${p.username} ${p.title} ${p.department}`.toLowerCase().includes(term);
    });
  }, [phones, q, stateFilter]);

  const allOffline = !!phones && phones.items.length > 0 && phones.items.every(p => p.state === "offline");

  return (
    <div className="page do-page">
      <PageHeader
        title="Daily operations"
        sub="Phones, safety reports and running costs."
        icon="activity"
      />

      <div className="do-tabs" role="tablist" aria-label="Daily operations views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "phones"}
          className={`do-tab${tab === "phones" ? " on" : ""}`}
          onClick={() => setTab("phones")}
        >
          <Icon name="phone" size={15} />
          <span>Phones</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "safety"}
          className={`do-tab${tab === "safety" ? " on" : ""}`}
          onClick={() => setTab("safety")}
        >
          <Icon name="hardhat" size={15} />
          <span>Safety</span>
        </button>
        {costsAllowed && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "costs"}
            className={`do-tab${tab === "costs" ? " on" : ""}`}
            onClick={() => setTab("costs")}
          >
            <Icon name="coins" size={15} />
            <span>Costs</span>
          </button>
        )}
      </div>

      {tab === "phones" && (
        phonesLoading && !phones ? (
          <Skeleton cards={6} />
        ) : phonesErr && !phones ? (
          <EmptyState
            icon="alert"
            title="Could not load phones"
            hint={phonesErr}
            action={<button type="button" className="do-btn primary" onClick={() => void loadPhones(false)}>Try again</button>}
          />
        ) : phones ? (
          <div className="do-page">
            {!canCallHere && callWhy && (
              <div className="do-banner warn" role="status">
                <div className="do-banner-msg">
                  <Icon name="info" size={16} />
                  <span>{callWhy}</span>
                </div>
              </div>
            )}

            {allOffline && (
              <div className="do-banner quiet" role="status">
                <div className="do-banner-msg">
                  <Icon name="phone-off" size={16} />
                  <span>No phone is signed in to the phone system right now.</span>
                </div>
              </div>
            )}

            <div className="do-toolbar">
              <SearchBar value={q} onChange={setQ} placeholder="Search name, ext, department…" className="do-search" />
              <div className="do-actions">
                <div className="do-chips" role="group" aria-label="Filter by phone state">
                  {(["all", "free", "busy", "ringing", "offline"] as const).map(st => {
                    const count = st === "all" ? phones.items.length : phones.counts[st];
                    return (
                      <button
                        key={st}
                        type="button"
                        className={`do-chip${stateFilter === st ? " on" : ""}`}
                        onClick={() => setStateFilter(st)}
                      >
                        <span>{st === "all" ? "All" : STATE_LABEL[st]}</span>
                        <span className="do-chip-n">{count}</span>
                      </button>
                    );
                  })}
                </div>
                <ViewModeToggle mode={vm} onChange={setVm} />
              </div>
            </div>

            {filteredPhones.length === 0 ? (
              <EmptyState icon="phone" title="No phones match your filter." />
            ) : vm === "cards" ? (
              <div className="do-phone-grid">
                {filteredPhones.map(p => (
                  <article key={`${p.ext}-${p.username}`} className="do-phone-card">
                    <div className="do-phone-head">
                      <div className="do-phone-who">
                        <b>{p.name || p.username || `Ext ${p.ext}`}</b>
                        <small>{[p.title, p.department].filter(Boolean).join(" · ") || "—"}</small>
                      </div>
                      <span className={`do-state ${p.state}`}>
                        <i className="do-dot" aria-hidden="true" />
                        <span>{STATE_LABEL[p.state]}</span>
                      </span>
                    </div>
                    <div className="do-phone-foot">
                      <span className="do-ext">Ext {p.ext}</span>
                      {p.mine ? (
                        <span className="do-pill">You</span>
                      ) : (
                        <button
                          type="button"
                          className="do-btn primary"
                          disabled={!canCallHere}
                          onClick={() => phone.call(p.ext, p.name)}
                        >
                          <Icon name="phone-call" size={14} />
                          <span>Call</span>
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="do-phone-list">
                {filteredPhones.map(p => (
                  <div key={`${p.ext}-${p.username}`} className="do-phone-row">
                    <div className="do-phone-row-main">
                      <span className="do-ext">{p.ext}</span>
                      <div className="do-phone-who">
                        <b>{p.name || p.username || `Ext ${p.ext}`}</b>
                        <small>{[p.title, p.department].filter(Boolean).join(" · ") || "—"}</small>
                      </div>
                    </div>
                    <div className="do-phone-row-end">
                      <span className={`do-state ${p.state}`}>
                        <i className="do-dot" aria-hidden="true" />
                        <span>{STATE_LABEL[p.state]}</span>
                      </span>
                      {p.mine ? (
                        <span className="do-pill">You</span>
                      ) : (
                        <button
                          type="button"
                          className="do-btn primary"
                          disabled={!canCallHere}
                          onClick={() => phone.call(p.ext, p.name)}
                        >
                          <Icon name="phone-call" size={14} />
                          <span>Call</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {isAdmin && <PhoneLinesAdmin onChanged={() => void loadPhones(true)} />}
          </div>
        ) : null
      )}

      {tab === "safety" && <SafetyTab />}

      {tab === "costs" && costsAllowed && (
        <CostsTab data={costsData} loading={costsLoading} err={costsErr} onReload={() => void loadCosts()} />
      )}
    </div>
  );
}
