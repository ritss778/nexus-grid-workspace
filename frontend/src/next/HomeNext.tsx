// Home for the redesigned dashboard. Same panels, data and permissions as the classic Home (HomeStudio) — nothing dropped —
// in a calmer composition: an editorial greeting, a living status tile, one indexed row of actions, one ruled KPI strip,
// then an asymmetric 8/4 grid. Design read: internal operations workspace for IT, managers and accountants —
// corporate-trust restraint (white/ink, one deep-blue accent, mono labels, hairlines), motion only where it explains.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { openKilo } from "../components/kilo/bus";
import { Link } from "react-router-dom";
import { api } from "../api";
import { safeInternalPath } from "../lib/safe";
import { uiConfirm, useEsc } from "../components/ui";
import { Icon } from "../components/bits";
import DeskStrip from "../components/DeskStrip";
import { isMusicAllowedUser } from "../lib/musicAllow";
import { getVisibleAlerts } from "../lib/notifyState";
import Overnight from "../components/Overnight";
import QuickLinks from "../components/QuickLinks";
import { CONSOLE_META } from "../consoles/meta";
import { ForYou, KpiCards, SpeedTest } from "../components/HomeWidgets";
import { AlertTriageCard, Card, CompanyPulseCard, FocusAndNotesCard, greet, MyTasksCard, RequestsCard, YourDayCard, type Alerts, type Estate, type Today } from "../components/HomeCards";
import { AttendanceHomeCard, ExpiryHomeCard, MyHrHomeCard, MyTripsHomeCard, StoresHomeCard, WfHomeCard } from "../components/HomeFeatureCards";
import { useApp, usePoll } from "../store";
import { Avatar } from "../components/Avatar";
import { CountUp, PulseTile, UnderlineTabs, useTilt } from "./motion";
import HeroStack from "./HeroStack";
import { applyPreset, ArrangeGrid, builtin, normalise, PRESETS, sameLayout, showCard, type Slot } from "./HomeArrange";
import type { HomeLayout } from "../types";

const EstatePanelLazy = lazy(() => import("../components/EstatePanel"));
const NowPlayingHomeCardLazy = lazy(() => import("../components/MusicPlayer").then(m => ({ default: m.NowPlayingHomeCard })));
const PrivateCardsLazy = lazy(() => import("../components/PrivateCards"));
type View = "all" | "focus" | "estate" | "ops";

export default function HomeNext({ staff }: { staff: boolean }) {
  const { me, can, toast, prefs, savePrefs, reload } = useApp();
  const { data: today } = usePoll<Today>("/api/today", 90000);
  const bday = usePoll<{ today: string; me: { month: number | null; day: number | null } }>("/api/birthdays", 3600000).data;
  const isBday = !!bday?.me?.month && !!bday?.today && `${bday.today.slice(5, 7)}-${bday.today.slice(8, 10)}` === `${String(bday.me.month).padStart(2, "0")}-${String(bday.me.day).padStart(2, "0")}`;
  const priv = usePoll<{ items: import("../components/PrivateCards").PrivateCardSpec[] }>("/api/me/cards", 600000).data?.items || [];
  const alerts = usePoll<Alerts>(staff && can("feature:alerts") ? "/api/live/alerts" : null, 45000).data;
  const estate = usePoll<Estate>(staff ? "/api/live/estate" : null, 45000).data;
  const isSuper = !!me.user.superadmin;
  const { data: sw, refresh: reloadSw } = usePoll<{ switches?: { key: string; label: string; on: boolean; text?: string }[] }>(isSuper ? "/api/switches" : null, 90000);
  const actsRef = useRef<HTMLElement>(null), kpiRef = useRef<HTMLElement>(null);
  useTilt(actsRef); useTilt(kpiRef);
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState<HomeLayout | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  useEsc(() => { if (hiddenOpen) { setHiddenOpen(false); return; } if (editing) { setDraft(null); setEditing(false); } }, editing);
  const [view, setView] = useState<View>("all"), [q, setQ] = useState(""), [nSync, setNSync] = useState(0);
  useEffect(() => { const f = () => setNSync(v => v + 1); addEventListener("ga-notify-sync", f); return () => removeEventListener("ga-notify-sync", f); }, []);

  const SKIP = new Set(["home", "for-you", "control-center", "tickets", "taskmgr", "howto", "files", "remote-desktops", "help", "vault"]);
  const deptTabs = useMemo(() => me.layout.tabs.filter(t => !SKIP.has(t.key) && t.groups.length > 0), [me.layout.tabs]); // eslint-disable-line react-hooks/exhaustive-deps
  const vis = useMemo(() => { void nSync; return getVisibleAlerts(alerts as never); }, [alerts, nSync]);
  const c = vis.critical, w = vis.warning;
  const tone: "ok" | "warn" | "crit" | "calm" = !staff ? "calm" : c ? "crit" : w ? "warn" : "ok";
  const meetings = (today?.bookings || []).length;
  const topIssues = useMemo(() => { void nSync; const rank = (x: string) => (x === "critical" ? 0 : x === "warning" ? 1 : 2);
    return [...vis.items].filter(a => a.sev === "critical" || a.sev === "warning").sort((a, b) => rank(a.sev) - rank(b.sev)).slice(0, 2); }, [vis, nSync]);
  // alerts this device has muted (bell → mute / Do not disturb): counted separately so the panel never says "all working" over them
  const muted = Math.max(0, (alerts?.items || []).filter(a => a.sev === "critical" || a.sev === "warning").length - (c + w));
  // staff: the alert story lives in the status panel beside the greeting, so this line carries the other two facts people check
  const svcDown = estate?.services_total != null ? estate.services_total - (estate.services_up ?? 0) : 0;
  const lineTone = !staff ? "calm" : svcDown > 0 || (estate?.backup_age_h ?? 0) > 3 ? "warn" : "ok";
  const statusLine = staff
    ? estate
      ? [estate.services_total != null ? `${estate.services_up} of ${estate.services_total} services online` : "",
         estate.backup_age_h != null ? `newest SQL backup ${estate.backup_age_h < 1 ? "under an hour" : `${Math.round(estate.backup_age_h)} h`} ago` : ""].filter(Boolean).join(" · ") || "Live numbers for the whole estate"
      : "Checking live infrastructure…"
    : today
      ? [meetings ? `${meetings} meeting${meetings > 1 ? "s" : ""} today` : "", today.announcements_unread ? `${today.announcements_unread} unread announcement${today.announcements_unread > 1 ? "s" : ""}` : "", today.notices ? `${today.notices} inbox item${today.notices > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") || "Nothing urgent today"
      : "";

  const [swBusy, setSwBusy] = useState<Set<string>>(() => new Set());
  const [savingAll, setSavingAll] = useState(false);
  const go = (mode: "ask" | "web" | "find") => {
    const t = q.trim();
    if (mode === "web") window.open("https://www.google.com/search?q=" + encodeURIComponent(t), "_blank", "noopener,noreferrer");
    else if (mode === "ask") openKilo("chat", t ? t.replace(/^\?\s*/, "") : undefined);
    else (window as unknown as { GA_PAL?: (o?: boolean) => void }).GA_PAL?.(true);
  };
  const flip = async (s: { key: string; label: string; on: boolean; text?: string }) => {
    if (swBusy.has(s.key)) return;
    setSwBusy(prev => { const n = new Set(prev); n.add(s.key); return n; });
    try { await api.post("/api/switches", { key: s.key, on: !s.on, text: s.text }); reloadSw(); toast(`${s.label} ${!s.on ? "on" : "off"}`); }
    catch (e) { toast((e as Error).message); }
    finally { setSwBusy(prev => { const n = new Set(prev); n.delete(s.key); return n; }); }
  };

  const acts: [string, string, string][] = [
    ...(can("tab:tickets") ? [["ticket", "Raise a ticket", "/tickets?new=ticket"] as [string, string, string]] : []),
    ["calendar", "Book a room", "/bookings"], ["clock", "Request leave", "/leave"], ["pencil", "Write a note", "/notes"], ["file-text", "Start a document", "/documents"],
  ];
  let pins: string[] = [], rec: string[] = [];
  try {
    const pRaw = JSON.parse(localStorage.getItem("nexus-cc-pins") || "[]");
    const rRaw = JSON.parse(localStorage.getItem("nexus-recent-consoles") || "[]");
    pins = Array.isArray(pRaw) ? pRaw.filter((x): x is string => typeof x === "string") : [];
    rec = Array.isArray(rRaw) ? rRaw.filter((x): x is string => typeof x === "string") : [];
  } catch { /* private */ }
  const jump = [...pins, ...rec.filter(k => !pins.includes(k))].filter(k => me.consoles[k] && CONSOLE_META[k]).slice(0, 8);
  const dateStr = new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  const show = (...v: View[]) => v.includes(view);

  // the status story beside the greeting: in a live 3D estate (staff) or the living status tile
  const statusBody = (<>
    {staff ? <>
      <div className="nxp-h"><span>Estate</span>{estate && <span>Health <CountUp value={estate.score ?? 0} />/100</span>}</div>
      <b className="nxp-state">{!(estate || alerts) ? "Checking…" : c ? `${c} critical alert${c > 1 ? "s" : ""}` : w ? `${w} warning${w > 1 ? "s" : ""} to review` : muted ? `Nothing new · ${muted} muted` : "All systems working"}</b>
      {topIssues.length > 0 && <ul className="nxp-list">{topIssues.map(a => <li key={a.key}><Link to={safeInternalPath(a.link, "/alerts")}><i className={a.sev} />{a.title}</Link></li>)}</ul>}
      <Link className="nxp-go" to="/alerts">Open alerts<Icon name="arrow-right" size={13} /></Link>
    </> : <>
      <div className="nxp-h"><span>Today</span><span>{dateStr.split(",")[0]}</span></div>
      <b className="nxp-state">{meetings ? `${meetings} meeting${meetings > 1 ? "s" : ""}` : "No meetings"}</b>
      {meetings > 0 && <ul className="nxp-list">{(today?.bookings || []).slice(0, 2).map(b => <li key={b.id}><Link to="/bookings"><i className="info" />{new Date(b.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {b.title}</Link></li>)}</ul>}
      <Link className="nxp-go" to="/today">Open Today<Icon name="arrow-right" size={13} /></Link>
    </>}
  </>);

  // every Home card, in its built-in place; `show` keeps today's permission and view rules, the order comes from the layout
  const slots: Slot[] = [
    { id: "wf", label: "Requests & approvals", col: "left", show: show("all", "focus"), node: <WfHomeCard /> },
    { id: "my-hr", label: "My HR", col: "right", show: show("all", "focus"), node: <MyHrHomeCard /> },
    { id: "attendance", label: "Attendance", col: "right", show: show("all", "focus"), node: <AttendanceHomeCard /> },
    { id: "trips", label: "My trips", col: "left", show: show("all", "focus"), node: <MyTripsHomeCard /> },
    { id: "stores", label: "Stores", col: "right", show: show("all", "focus"), node: <StoresHomeCard /> },
    { id: "expiry", label: "Expiring documents", col: "right", show: show("all", "focus"), node: <ExpiryHomeCard /> },
    { id: "alerts", label: "Alert triage", col: "left", show: staff && show("all", "ops") && can("feature:alerts"), node: <AlertTriageCard alerts={alerts || null} /> },
    { id: "requests", label: "Requests", col: "left", show: staff && show("all", "ops"), node: <RequestsCard /> },
    { id: "your-day", label: "Your day", col: "left", show: show("all", "focus"), node: <YourDayCard d={today || null} /> },
    { id: "my-tasks", label: "My tasks", col: "left", show: show("all", "focus") && can("tab:tickets"), node: <MyTasksCard /> },
    { id: "desk", label: "Desk and overnight", col: "left", show: staff && show("all", "ops"), node: <><DeskStrip /><Overnight /></> },
    { id: "now-playing", label: "Now playing", col: "right", show: show("all", "focus") && isMusicAllowedUser(me.user.username), node: <Suspense fallback={null}><NowPlayingHomeCardLazy /></Suspense> },
    { id: "focus-notes", label: "Focus and notes", col: "right", show: show("all", "focus"), node: <FocusAndNotesCard /> },
    { id: "pulse", label: "Company Pulse", col: "right", show: show("all", "focus"), node: <CompanyPulseCard d={today || null} /> },
    { id: "consoles", label: "Pinned & recent consoles", col: "right", show: staff && jump.length > 0, node: (
      <Card title="Pinned & recent consoles" icon="layout-grid" to="/control" action="All consoles">
        <ul className="nx-list">{jump.map(k => <li key={k}><Link to={`/consoles/${k}`}><Icon name={CONSOLE_META[k].icon} size={15} /><span>{CONSOLE_META[k].title}</span>{pins.includes(k) && <Icon name="star" size={12} />}</Link></li>)}</ul>
      </Card>) },
    { id: "dept", label: "Department workspaces", col: "right", show: deptTabs.length > 0, node: (
      <Card title="Department workspaces" icon="layers" extra={<small className="faint">{me.layout.name}</small>}>
        <ul className="nx-list">{deptTabs.map(t => <li key={t.key}><Link to={`/t/${t.key}`}><Icon name={t.icon || "layers"} size={15} /><span>{t.label}</span></Link></li>)}</ul>
      </Card>) },
    { id: "personal", label: "Personal", col: "right", show: priv.length > 0, node: <Suspense fallback={null}><PrivateCardsLazy items={priv} /></Suspense> },
    { id: "switches", label: "Company switches", col: "right", show: isSuper && !!sw?.switches && sw.switches.length > 0, node: (
      <Card title="Company switches" icon="shield">
        <div className="st-sw-mini">{(sw?.switches || []).map(s => <label key={s.key} className="st-sw-row"><span>{s.label}</span><input type="checkbox" checked={s.on} disabled={swBusy.has(s.key)} onChange={() => flip(s)} /></label>)}</div>
      </Card>) },
    { id: "tools", label: "Workplace tools", col: "right", show: !staff || me.layout.home_panels.includes("for-you"), node: <Card title="Workplace tools" icon="sparkles"><ForYou /></Card> },
    { id: "quick-links", label: "Quick links", col: "right", show: true, node: <QuickLinks /> },
    { id: "kpi", label: "Key numbers", col: "right", show: !staff, node: <Card title="Key numbers" icon="activity"><KpiCards /></Card> },
    { id: "speed", label: "Connection speed", col: "right", show: !staff, node: <Card title="Connection speed" icon="zap"><SpeedTest /></Card> },
  ];
  const companyDefault = normalise(me.home_layout_default || builtin(slots), slots);
  const saved = normalise(prefs.home_layout || me.home_layout_default || builtin(slots), slots);
  const shown = editing && draft ? normalise(draft, slots) : saved;
  const bySlotId = new Map(slots.map(s => [s.id, s]));
  const hiddenSlots = (shown.hidden || []).map(id => bySlotId.get(id)).filter((s): s is Slot => !!s && s.show);
  const visiblePresets = PRESETS.filter(p => !p.staffOnly || staff);
  function beginEdit() { setDraft(saved); setHiddenOpen(false); setEditing(true); }
  function cancelEdit() { setDraft(null); setHiddenOpen(false); setEditing(false); }
  function saveMine() {
    if (draft) savePrefs({ home_layout: sameLayout(normalise(draft, slots), companyDefault) ? null : normalise(draft, slots) });
    setDraft(null); setHiddenOpen(false); setEditing(false); toast("Home layout saved");
  }
  function resetMine() {
    savePrefs({ home_layout: null }); setDraft(null); setHiddenOpen(false); setEditing(false);
    toast(me.home_layout_default ? "Back to the company layout" : "Back to the standard layout");
  }
  async function saveForAll() {
    if (!draft || savingAll) return;
    if (!(await uiConfirm({ title: "Save Home layout for everyone?", text: "People who arranged their own Home keep theirs until they press Reset.", confirmLabel: "Save for everyone" }))) return;
    setSavingAll(true);
    try {
      await api.put("/api/admin/home-layout-default", normalise(draft, slots));
      await api.put("/api/me/prefs", { data: { ...prefs, home_layout: null } });
      savePrefs({ home_layout: null }); setDraft(null); setHiddenOpen(false); setEditing(false);
      await reload(); toast("Saved as everyone's Home layout");
    } catch (e) { toast((e as Error).message); } finally { setSavingAll(false); }
  }

  return (
    <div className={`nx-home${editing ? " nxa-on" : ""}`}>
      <section className="nxh-head" data-tour="welcome">
        <div className="nxh-intro">
          <div className="nxh-me">
            <span className="nxh-me-pic"><Avatar name={me.user.name} username={me.user.username} photo={me.user.photo || null} size={72} round eager />{isBday && <i className="nxh-cake" aria-hidden="true"><Icon name="cake" size={16} /></i>}</span>
            <span className="nxh-me-txt"><b>{me.user.title || me.user.role_label}</b>{me.user.department_name && <small>{me.user.department_name}</small>}</span>
          </div>
          <h1>{greet()}, {me.user.first_name || me.user.name}</h1>
          {isBday && <p className="nxh-bday"><Icon name="cake" size={18} />Happy birthday, {me.user.first_name || me.user.name}! Have a wonderful day.</p>}
          <p className={`nxh-status ${lineTone}`}><i />{statusLine}</p>
          <p className="nxh-note">{dateStr}{me.layout.greeting ? ` · ${me.layout.greeting}` : ""}</p>
        </div>
        {staff && can("feature:estate") ? <HeroStack tone={tone}>{statusBody}</HeroStack> : <PulseTile tone={tone}>{statusBody}</PulseTile>}
      </section>

      <form className="nxh-cmd" data-tour="home-search" onSubmit={e => { e.preventDefault(); go(q.trim().startsWith("?") ? "ask" : "find"); }}>
        <Icon name="search" size={17} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search pages, people and tickets — start with ? to ask KILO" aria-label="Search or ask" />
        <button type="button" className="nx-btn ghost" onClick={() => go("ask")}><Icon name="sparkles" size={14} />Ask KILO</button>
        <button type="button" className="nx-btn ghost" onClick={() => go("web")}>Web</button>
        <button type="submit" className="nx-btn primary">Find<kbd>Ctrl K</kbd></button>
      </form>

      <nav ref={actsRef} className="nxh-acts" aria-label="Quick actions" data-tour="quick-actions">
        {acts.map(([ic, label, to]) => (
          <Link key={to} to={to}><Icon name={ic} size={16} /><b>{label}</b><Icon name="arrow-right" size={14} /></Link>
        ))}
      </nav>

      {staff && show("all", "ops") && (
        <section ref={kpiRef} className="nxh-kpis" data-tour="kpis" aria-label="Live health">
          {estate && <Link to="/reliability"><small>Estate SLA</small><b><CountUp value={estate.score ?? 0} /><span className="u">%</span></b><em>{(estate.parts || []).slice(0, 2).map(p => `${p.label} ${p.pct}%`).join(" · ") || "Composite score"}</em></Link>}
          {can("feature:alerts") && <Link to="/alerts" className={c ? "crit" : w ? "warn" : ""}><small>Active alerts</small><b><CountUp value={c + w} /></b><em>{c ? `${c} critical · ${w} warning${w === 1 ? "" : "s"}` : w ? `${w} warning${w === 1 ? "" : "s"}` : muted ? `${muted} muted on this device` : "All clear"}</em></Link>}
          {estate?.services_total != null && <Link to="/infrastructure" className={estate.services_up === estate.services_total ? "" : "warn"}><small>Services online</small><b><CountUp value={estate.services_up ?? 0} /><span className="u">/{estate.services_total}</span></b><em>{estate.targets_down ? `${estate.targets_down} target${estate.targets_down > 1 ? "s" : ""} down` : "All targets reachable"}</em></Link>}
          {estate?.backup_age_h != null && <Link to="/reliability" className={estate.backup_age_h <= 3 ? "" : "warn"}><small>Newest SQL backup</small><b>{estate.backup_age_h < 1 ? "<1" : <CountUp value={Math.round(estate.backup_age_h)} />}<span className="u"> h ago</span></b><em>{estate.backup_age_h <= 3 ? "On schedule" : "Check the backup job"}</em></Link>}
        </section>
      )}

      <div className="nxa-tabsrow" data-tour="home-views">
        <UnderlineTabs label="Home view" value={view} onChange={v => { if (editing) cancelEdit(); setView(v); }}
          tabs={[{ k: "all", name: "Overview" }, { k: "focus", name: "My day" }, ...(staff ? [{ k: "ops" as View, name: "Live operations" }] : []), ...(staff ? [{ k: "estate" as View, name: "Estate" }] : [])]} />
        {view !== "estate" && (
          <button type="button" className={`nxa-pencil${editing ? " on" : ""}`} aria-label={editing ? "Stop arranging cards" : "Edit layout"} aria-pressed={editing}
            title={editing ? "Stop arranging (changes are not saved)" : "Move cards"} onClick={() => (editing ? cancelEdit() : beginEdit())}>
            <Icon name="pencil" size={16} />
          </button>
        )}
      </div>

      {editing && view !== "estate" && (
        <div className="nxa-toolbar" role="toolbar" aria-label="Arrange Home cards">
          <div className="nxa-toolbar-top">
            <span className="nxa-hint"><Icon name="grip" size={14} />Drag a card by its bar, or use the arrows</span>
            <span className="nxa-acts">
              <button
                type="button"
                className={`nx-btn ghost nxa-hidden-btn${hiddenOpen ? " on" : ""}`}
                aria-expanded={hiddenOpen}
                onClick={() => setHiddenOpen(v => !v)}
              >
                <Icon name="eye" size={14} />Hidden cards ({hiddenSlots.length})
              </button>
              <button type="button" className="nx-btn ghost" onClick={cancelEdit}>Cancel</button>
              <button type="button" className="nx-btn ghost" onClick={resetMine}>Reset</button>
              {me.user.manager && <button type="button" className="nx-btn ghost" disabled={savingAll} onClick={saveForAll}>{savingAll ? "Saving…" : "Save for everyone"}</button>}
              <button type="button" className="nx-btn primary" onClick={saveMine}><Icon name="check" size={14} />Done</button>
            </span>
          </div>
          <div className="nxa-presets" role="group" aria-label="Layout presets">
            <span className="nxa-presets-lbl">Start from:</span>
            {visiblePresets.map(p => (
              <button
                key={p.key}
                type="button"
                className="nx-btn ghost nxa-preset-btn"
                onClick={() => { setDraft(applyPreset(p.key, slots)); setHiddenOpen(false); }}
              >
                {p.label}
              </button>
            ))}
          </div>
          {hiddenOpen && (
            <div className="nxa-hidden-list" role="region" aria-label="Hidden cards">
              {hiddenSlots.length === 0 ? (
                <p className="nxa-hidden-empty">No hidden cards.</p>
              ) : (
                <ul>
                  {hiddenSlots.map(s => (
                    <li key={s.id}>
                      <span>{s.label}</span>
                      <button
                        type="button"
                        className="nx-btn ghost"
                        onClick={() => setDraft(showCard(shown, s.id, s.col))}
                      >
                        Show
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {view === "estate" ? <Suspense fallback={<div className="skel" style={{ height: 320 }} />}><EstatePanelLazy /></Suspense> : <ArrangeGrid slots={slots} layout={shown} editing={editing} onChange={setDraft} />}

    </div>
  );
}
