// Home for the redesigned dashboard. Same panels, data and permissions as the classic Home (HomeStudio) — nothing dropped —
// in a calmer composition: an editorial greeting, a living status tile, one indexed row of actions, one ruled KPI strip,
// then an asymmetric 8/4 grid. Design read: internal operations workspace for IT, managers and accountants —
// corporate-trust restraint (white/ink, one deep-blue accent, mono labels, hairlines), motion only where it explains.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { Icon } from "../components/bits";
import DeskStrip from "../components/DeskStrip";
import Interactive3DStudio from "../components/Interactive3DStudio";
import { isMusicAllowedUser, NowPlayingHomeCard } from "../components/MusicPlayer";
import { getVisibleAlerts } from "../components/Notifications";
import Overnight from "../components/Overnight";
import QuickLinks from "../components/QuickLinks";
import { SPECS } from "../consoles/specs";
import { ForYou, KpiCards, SpeedTest } from "../pages/Home";
import { AlertTriageCard, Card, CompanyPulseCard, FocusAndNotesCard, greet, MyTasksCard, RequestsCard, YourDayCard, type Alerts, type Estate, type Today } from "../pages/HomeStudio";
import { useApp, usePoll } from "../store";
import { CountUp, PulseTile, UnderlineTabs, useTilt } from "./motion";
import HeroStack from "./HeroStack";

const LegacyHomeLazy = lazy(() => import("../pages/HomeInsights"));
type View = "all" | "focus" | "3d" | "ops";

export default function HomeNext({ staff }: { staff: boolean }) {
  const { me, can, toast } = useApp();
  const nav = useNavigate();
  const { data: today } = usePoll<Today>("/api/today", 90000);
  const alerts = usePoll<Alerts>(staff && can("feature:alerts") ? "/api/live/alerts" : null, 45000).data;
  const estate = usePoll<Estate>(staff ? "/api/live/estate" : null, 45000).data;
  const isSuper = !!me.user.superadmin;
  const { data: sw, refresh: reloadSw } = usePoll<{ switches?: { key: string; label: string; on: boolean; text?: string }[] }>(isSuper ? "/api/switches" : null, 90000);
  const actsRef = useRef<HTMLElement>(null), kpiRef = useRef<HTMLElement>(null);
  useTilt(actsRef); useTilt(kpiRef);
  const [view, setView] = useState<View>("all"), [q, setQ] = useState(""), [ins, setIns] = useState(false), [nSync, setNSync] = useState(0);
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
  const lineTone = !staff ? "calm" : svcDown > 0 || (estate?.backup_age_h ?? 0) > 8 ? "warn" : "ok";
  const statusLine = staff
    ? estate
      ? [estate.services_total != null ? `${estate.services_up} of ${estate.services_total} services online` : "",
         estate.backup_age_h != null ? `newest SQL backup ${estate.backup_age_h < 1 ? "under an hour" : `${Math.round(estate.backup_age_h)} h`} ago` : ""].filter(Boolean).join(" · ") || "Live numbers for the whole estate"
      : "Checking live infrastructure…"
    : today
      ? [meetings ? `${meetings} meeting${meetings > 1 ? "s" : ""} today` : "", today.announcements_unread ? `${today.announcements_unread} unread announcement${today.announcements_unread > 1 ? "s" : ""}` : "", today.notices ? `${today.notices} inbox item${today.notices > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") || "Nothing urgent today"
      : "";

  const go = (mode: "ask" | "web" | "find") => {
    const t = q.trim();
    if (mode === "web") window.open("https://www.google.com/search?q=" + encodeURIComponent(t), "_blank", "noopener");
    else if (mode === "ask") nav("/ask" + (t ? "?q=" + encodeURIComponent(t.replace(/^\?\s*/, "")) : ""));
    else (window as unknown as { GA_PAL?: (o?: boolean) => void }).GA_PAL?.(true);
  };
  const flip = async (s: { key: string; label: string; on: boolean; text?: string }) => {
    try { await api.post("/api/switches", { key: s.key, on: !s.on, text: s.text }); reloadSw(); toast(`${s.label} ${!s.on ? "on" : "off"}`); } catch (e) { toast((e as Error).message); }
  };

  const acts: [string, string, string][] = [
    ...(can("tab:tickets") ? [["ticket", "Raise a ticket", "/tickets?new=ticket"] as [string, string, string]] : []),
    ["calendar", "Book a room", "/bookings"], ["clock", "Request leave", "/leave"], ["pencil", "Write a note", "/notes"], ["file-text", "Start a document", "/documents"],
  ];
  let pins: string[] = [], rec: string[] = [];
  try { pins = JSON.parse(localStorage.getItem("nexus-cc-pins") || "[]"); rec = JSON.parse(localStorage.getItem("nexus-recent-consoles") || "[]"); } catch { /* private */ }
  const jump = [...pins, ...rec.filter(k => !pins.includes(k))].filter(k => me.consoles[k] && SPECS[k]).slice(0, 8);
  const dateStr = new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  const show = (...v: View[]) => v.includes(view);

  // the status story beside the greeting: in a live 3D estate (staff) or the living status tile
  const statusBody = (<>
    {staff ? <>
      <div className="nxp-h"><span>Estate</span>{estate && <span>Health <CountUp value={estate.score ?? 0} />/100</span>}</div>
      <b className="nxp-state">{!(estate || alerts) ? "Checking…" : c ? `${c} critical alert${c > 1 ? "s" : ""}` : w ? `${w} warning${w > 1 ? "s" : ""} to review` : muted ? `Nothing new · ${muted} muted` : "All systems working"}</b>
      {topIssues.length > 0 && <ul className="nxp-list">{topIssues.map(a => <li key={a.key}><Link to={a.link && a.link.startsWith("/") ? a.link : "/alerts"}><i className={a.sev} />{a.title}</Link></li>)}</ul>}
      <Link className="nxp-go" to="/alerts">Open alerts<Icon name="arrow-right" size={13} /></Link>
    </> : <>
      <div className="nxp-h"><span>Today</span><span>{dateStr.split(",")[0]}</span></div>
      <b className="nxp-state">{meetings ? `${meetings} meeting${meetings > 1 ? "s" : ""}` : "No meetings"}</b>
      {meetings > 0 && <ul className="nxp-list">{(today?.bookings || []).slice(0, 2).map(b => <li key={b.id}><Link to="/bookings"><i className="info" />{new Date(b.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {b.title}</Link></li>)}</ul>}
      <Link className="nxp-go" to="/today">Open Today<Icon name="arrow-right" size={13} /></Link>
    </>}
  </>);

  return (
    <div className="nx-home">
      <section className="nxh-head" data-tour="welcome">
        <div className="nxh-intro">
          <h1>{greet()}, {me.user.first_name || me.user.name}</h1>
          <p className={`nxh-status ${lineTone}`}><i />{statusLine}</p>
          <p className="nxh-note">{dateStr}{me.user.department_name ? ` · ${me.user.department_name}` : ""}{me.layout.greeting ? ` · ${me.layout.greeting}` : ""}</p>
        </div>
        {staff && can("feature:estate") ? <HeroStack tone={tone}>{statusBody}</HeroStack> : <PulseTile tone={tone}>{statusBody}</PulseTile>}
      </section>

      <form className="nxh-cmd" data-tour="home-search" onSubmit={e => { e.preventDefault(); go(q.trim().startsWith("?") ? "ask" : "find"); }}>
        <Icon name="search" size={17} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search pages, people and tickets — start with ? to ask NEXUS-GRID AI" aria-label="Search or ask" />
        <button type="button" className="nx-btn ghost" onClick={() => go("ask")}><Icon name="sparkles" size={14} />Ask AI</button>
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
          {estate?.backup_age_h != null && <Link to="/reliability" className={estate.backup_age_h <= 8 ? "" : "warn"}><small>Newest SQL backup</small><b>{estate.backup_age_h < 1 ? "<1" : <CountUp value={Math.round(estate.backup_age_h)} />}<span className="u"> h ago</span></b><em>{estate.backup_age_h <= 8 ? "On schedule" : "Check the backup job"}</em></Link>}
        </section>
      )}

      <div data-tour="home-views">
        <UnderlineTabs label="Home view" value={view} onChange={setView}
          tabs={[{ k: "all", name: "Overview" }, { k: "focus", name: "My day" }, ...(staff ? [{ k: "ops" as View, name: "Live operations" }] : []), { k: "3d", name: "3D explorer" }]} />
      </div>

      {view === "3d" ? <Interactive3DStudio staff={staff} /> : (
        <div className="nxh-grid">
          <div className="nxh-col">
            {staff && show("ops") && <Interactive3DStudio staff={staff} />}
            {staff && show("all", "ops") && can("feature:alerts") && <AlertTriageCard alerts={alerts || null} />}
            {staff && show("all", "ops") && <RequestsCard />}
            {show("all", "focus") && <YourDayCard d={today || null} />}
            {show("all", "focus") && can("tab:tickets") && <MyTasksCard />}
            {staff && show("all", "ops") && <><DeskStrip /><Overnight /></>}
          </div>
          <div className="nxh-col">
            {show("all", "focus") && isMusicAllowedUser(me.user.username) && <NowPlayingHomeCard />}
            {show("all", "focus") && <FocusAndNotesCard />}
            {show("all", "focus") && <CompanyPulseCard d={today || null} />}
            {staff && jump.length > 0 && (
              <Card title="Pinned & recent consoles" icon="layout-grid" to="/control" action="All consoles">
                <ul className="nx-list">{jump.map(k => <li key={k}><Link to={`/consoles/${k}`}><Icon name={SPECS[k].icon} size={15} /><span>{SPECS[k].title}</span>{pins.includes(k) && <Icon name="star" size={12} />}</Link></li>)}</ul>
              </Card>
            )}
            {deptTabs.length > 0 && (
              <Card title="Department workspaces" icon="layers" extra={<small className="faint">{me.layout.name}</small>}>
                <ul className="nx-list">{deptTabs.map(t => <li key={t.key}><Link to={`/t/${t.key}`}><Icon name={t.icon || "layers"} size={15} /><span>{t.label}</span></Link></li>)}</ul>
              </Card>
            )}
            {isSuper && sw?.switches && sw.switches.length > 0 && (
              <Card title="Company switches" icon="shield">
                <div className="st-sw-mini">{sw.switches.map(s => <label key={s.key} className="st-sw-row"><span>{s.label}</span><input type="checkbox" checked={s.on} onChange={() => flip(s)} /></label>)}</div>
              </Card>
            )}
            {(!staff || me.layout.home_panels.includes("for-you")) && <Card title="Workplace tools" icon="sparkles"><ForYou /></Card>}
            <QuickLinks />
            {!staff && <Card title="Key numbers" icon="activity"><KpiCards /></Card>}
            {!staff && <Card title="Connection speed" icon="zap"><SpeedTest /></Card>}
          </div>
        </div>
      )}

      {staff && (
        <section className="nxh-more">
          <button type="button" className="nx-btn ghost" onClick={() => setIns(x => !x)} aria-expanded={ins}><Icon name={ins ? "chevron-down" : "chevron"} size={14} />{ins ? "Hide" : "Show"} detailed estate metrics and speed test</button>
          {ins && <div style={{ marginTop: 12 }}><Suspense fallback={<div className="skel" style={{ height: 220 }} />}><LegacyHomeLazy /></Suspense></div>}
        </section>
      )}
    </div>
  );
}
