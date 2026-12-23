// People 360: one person across every service — the hub that ties the dashboard's apps together.
// Each service is its own card (modular: a service that is down shows "unavailable" in its card only), and every card
// links into the console that owns the data, so you can act on what you see.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { ago, Icon } from "../components/bits";
import { Orbit } from "../components/fx";
import { CountUp } from "../next/motion";
import { SERIES } from "../components/charts";
import { Avatar, PhotoDialog } from "../components/Avatar";
import { Badge, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { AssetSuggestInput, itemIcon } from "../components/AssetHelpers";
import { PersonLink } from "../components/PersonLink";
import { ChatButtons } from "../components/ChatButtons";
import { SearchBar, useViewMode, ViewModeToggle } from "../components/ViewMode";
import { OrgChart, ReportingLine, type OrgCard } from "../components/OrgChart";
import { EmpUpdates, EmployeeDetails } from "../components/EmpUpdates";
export { PersonLink };

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Src { ok: boolean; error?: string; items?: Item[]; [k: string]: unknown }
interface P360 { user: Item; sources: Record<string, Src>; ms: number; is_me: boolean; org?: { chain: OrgCard[]; reports: OrgCard[] } }

const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const initials = (n: string) => { const w = n.split(/\s+/).filter(Boolean); return ((w[0]?.[0] || "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
const fmtNum = (n: string) => n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : n;
const money = (v?: number | null) => v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DIV_PALETTE = ["#64d2ff", "#ff6ad5", "#30d158", "#ff9f0a", "#5e5ce6", "#ff453a"];
const DIVC: Record<string, string> = new Proxy({ company: "#bf5af2" } as Record<string, string>, { get: (t, k: string) => t[k] ?? DIV_PALETTE[[...k].reduce((a, c) => a + c.charCodeAt(0), 0) % DIV_PALETTE.length] });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function People() {
  const { username } = useParams();
  return username ? <Person username={username} /> : <Directory />;
}

function Directory() {
  const [vm, setVm] = useViewMode("people", "cards");
  const { me } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState(""), [div, setDiv] = useState("all");
  const [sp, setSp] = useSearchParams(), tab = sp.get("v") === "org" ? "org" : sp.get("v") === "updates" && me.user.superadmin ? "updates" : "people", org = tab === "org";
  const setTab = (t: string) => setSp(p => { const n = new URLSearchParams(p); if (t !== "people") n.set("v", t); else n.delete("v"); n.delete("link"); return n; }, { replace: true });
  const [d, setD] = useState<{ people: Item[]; me: string } | null>(null), [pic, setPic] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => api.get<{ people: Item[]; me: string }>(`/api/people?q=${encodeURIComponent(q)}`).then(res => { if (alive) setD(res); }).catch(() => { if (alive) setD({ people: [], me: "" }); }), 160);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  useEffect(() => { if (d && !(d.people || []).length && !q) nav(`/people/${me.user.username}`, { replace: true }); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const divs = useMemo(() => ["all", ...Array.from(new Set((d?.people || []).map(p => p.division || "company")))], [d]);
  const shown = (d?.people || []).filter(p => div === "all" || (p.division || "company") === div);
  return (
    <div className="page">
      <PageHeader title="People" sub="Everyone in the company · open a person to see their account, devices, equipment, phone, SIM, tickets and forms in one place" icon="users" color={["#64d2ff", "#b45ae8"]} actions={<button className="btn" onClick={() => setPic(true)}><Icon name="camera" size={14} />My photo</button>} />
      <div className="seg org-switch" role="tablist" aria-label="Directory view">
        <button role="tab" aria-selected={tab === "people"} className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}><Icon name="users" size={14} />People</button>
        <button role="tab" aria-selected={org} className={org ? "on" : ""} onClick={() => setTab("org")}><Icon name="network" size={14} />Org chart</button>
        {me.user.superadmin && <button role="tab" aria-selected={tab === "updates"} className={tab === "updates" ? "on" : ""} onClick={() => setTab("updates")}><Icon name="clipboard-check" size={14} />Data updates</button>}
      </div>
      {tab === "updates" ? <EmpUpdates openLink={Number(sp.get("link")) || undefined} /> : org ? <OrgChart start={sp.get("focus") || undefined} /> : <>
      <section className="glass bill-bar">
        <SearchBar value={q} onChange={setQ} placeholder="Search name, login, title, department…" debounce={0} autoFocus className="grow" />
        <div className="seg">{divs.map(x => <button key={x} className={div === x ? "on" : ""} onClick={() => setDiv(x)}>{x === "all" ? `All ${d?.people?.length || ""}` : x[0].toUpperCase() + x.slice(1)}</button>)}</div>
        <ViewModeToggle mode={vm} onChange={setVm} />
      </section>
      {!d ? <Skeleton cards={8} /> : (
        <div className={`pgrid anim-stagger vm-${vm}`}>
          {shown.map(p => (
            <Link key={p.username} to={`/people/${p.username}`} className="pcard glass pc2" style={{ ["--dc" as string]: DIVC[p.division || "company"] || DIVC.company }}>
              <Avatar name={p.name} username={p.username} photo={p.photo} size={54} dot={!!p.last_login} />
              <span className="grow"><b>{p.name}</b><small>{p.title || p.department || p.ou || p.username}</small>
                <span className="chips sm">{p.division && <Badge>{p.division}</Badge>}{p.sim && <Badge tone="info">SIM</Badge>}{p.last_login && <Badge tone="ok">uses NEXUS-GRID</Badge>}</span></span>
            </Link>
          ))}
          {shown.length === 0 && <div className="empty">Nobody matches.</div>}
        </div>
      )}
      </>}
      {pic && <PhotoDialog username={me.user.username} name={me.user.name} photo={(d?.people || []).find(x => x.username === me.user.username)?.photo} mine onClose={() => setPic(false)} onChanged={() => { api.get<{ people: Item[]; me: string }>(`/api/people?q=${encodeURIComponent(q)}`).then(res => { if (aliveRef.current) setD(res); }).catch(() => undefined); }} />}
    </div>
  );
}

const SVC: { key: string; label: string; icon: string; color: string; count: (s: Src) => number; go?: (u: Item) => string }[] = [
  { key: "assets", label: "Equipment", icon: "box", color: "#ffd60a", count: s => s.items?.length || 0, go: () => "/consoles/assets?tab=people" },
  { key: "pcs", label: "Computers", icon: "laptop", color: "#64d2ff", count: s => s.items?.length || 0, go: () => "/consoles/mdm" },
  { key: "tablets", label: "Tablets", icon: "smartphone", color: "#30d158", count: s => s.items?.length || 0, go: () => "/consoles/android" },
  { key: "vpn", label: "VPN", icon: "shield", color: "#5e5ce6", count: s => s.items?.length || 0, go: () => "/consoles/vpn" },
  { key: "phone", label: "Extension", icon: "phone", color: "#ff9f0a", count: s => s.items?.length || 0, go: () => "/consoles/pbx" },
  { key: "sim", label: "SIM", icon: "sim", color: "#1797c8", count: s => s.items?.length || 0, go: () => "/billing" },
  { key: "tickets", label: "Tickets", icon: "ticket", color: "#ff6ad5", count: s => (s.open as number) ?? (s.items?.length || 0), go: () => "/tickets?scope=all" },
  { key: "forms", label: "Forms", icon: "clipboard-check", color: "#22a86a", count: s => s.items?.length || 0, go: () => "/asset-confirm" },
];

function Person({ username }: { username: string }) {
  const { can, me, toast } = useApp();
  const [photo, setPhoto] = useState<string | null | undefined>(undefined), [pic, setPic] = useState(false);
  const [d, setD] = useState<P360 | null>(null), [err, setErr] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [itemReqs, setItemReqs] = useState<{ requests: Item[]; can_approve: boolean }>({ requests: [], can_approve: false });
  const [deciding, setDeciding] = useState(0), [rev, setRev] = useState(0);
  const reload = () => setRev(v => v + 1);
  const [editItem, setEditItem] = useState<{ action: "add" | "modify"; category: string; item_id?: string; title?: string; make_model?: string; serial?: string; tag?: string; number?: string; license?: string; original?: string; snipe_id?: number } | null>(null);
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  const loadReqs = useCallback(() => {
    api.get<{ requests: Item[]; can_approve: boolean }>(`/api/people/${encodeURIComponent(username)}/item-requests`).then(setItemReqs).catch(() => setItemReqs({ requests: [], can_approve: false }));
  }, [username]);
  useEffect(() => {
    let alive = true;
    setD(null); setErr("");
    api.get<P360>(`/api/people/${encodeURIComponent(username)}`).then(res => { if (alive) setD(res); }).catch(e => { if (alive) setErr((e as Error).message); });
    loadReqs();
    return () => { alive = false; };
  }, [username, loadReqs, rev]);
  if (err) return <div className="page"><PageHeader title="Person" icon="user" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={reload}>Retry</button></div></div>;
  if (!d) return <div className="page"><PageHeader title="Loading…" icon="user" /><Skeleton cards={6} /></div>;
  if (!d.user) return <div className="page"><PageHeader title="Person" icon="user" /><div className="glass empty">Person not found.</div></div>;
  const u = d.user, s = d.sources || {};
  const nodes = SVC.map(x => ({ ...x, n: s[x.key]?.ok ? x.count(s[x.key]) : -1 }));
  const jump = (k: string) => { setFocus(k); document.getElementById("p360-" + k)?.scrollIntoView({ behavior: "smooth", block: "center" }); window.clearTimeout(focusTimer.current); focusTimer.current = window.setTimeout(() => setFocus(null), 1600); };
  const sim = s.sim?.items?.[0];
  const lastBill = sim?.bills?.[sim.bills.length - 1];
  return (
    <div className="page p360">
      <PageHeader title={u.name} sub={[u.title, u.department, u.ou].filter(Boolean).join(" · ")} icon="user" color={[`hsl(${hue(u.name)} 80% 60%)`, `hsl(${(hue(u.name) + 60) % 360} 80% 55%)`]} />
      <section className="p360-hero glass">
        <div className="p360-id">
          <Avatar name={u.name} username={u.username} photo={photo === undefined ? u.photo : photo} size={112} onEdit={(d.is_me || (me.user as unknown as { hr?: boolean }).hr) ? () => setPic(true) : undefined} />
          {pic && <PhotoDialog username={u.username} name={u.name} photo={photo === undefined ? u.photo : photo} mine={d.is_me} onClose={() => setPic(false)} onChanged={v => setPhoto(v)} />}
          <div className="p360-who">
            <h2>{u.name}</h2>
            <p>{u.title || "—"}{u.department ? ` · ${u.department}` : ""}</p>
            <div className="chips sm">
              <Badge tone={u.enabled ? "ok" : "crit"}>{u.enabled ? "account active" : "account disabled"}</Badge>
              {u.role && <Badge tone="info">{u.role}</Badge>}{u.division && <Badge>{u.division}</Badge>}
              <Badge>{u.last_login ? `last in NEXUS-GRID ${ago(new Date(u.last_login).getTime() / 1000)}` : "never signed in to NEXUS-GRID"}</Badge>
            </div>
            {u.enabled && !d.is_me && <ChatButtons username={u.username} name={u.name} />}
            <dl className="p360-facts">
              <div><dt>Reports to</dt><dd>{d.org?.chain?.[0] ? <Link to={`/people/${d.org.chain[0].username}`}>{d.org.chain[0].name}</Link> : "—"}</dd></div>
              <div><dt>Direct reports</dt><dd>{d.org?.reports?.length || 0}</dd></div>
              <div><dt>Login</dt><dd className="mono">{u.username}</dd></div>
              <div><dt>E-mail</dt><dd>{u.email ? <a href={`mailto:${u.email}`}>{u.email}</a> : "—"}</dd></div>
              <div><dt>Extension</dt><dd>{s.phone?.items?.[0]?.ext || "—"}</dd></div>
              <div><dt>Mobile</dt><dd className="mono">{sim ? fmtNum(sim.number) : "—"}</dd></div>
            </dl>
            <div className="row-flex p360-acts">
              {can("tab:tickets") && <Link className="btn sm primary" to={`/tickets?v=tasks&new=task&to=${u.username}`}><Icon name="send" size={14} />Send a task</Link>}
              {can("console:ad") && <Link className="btn sm" to={`/consoles/ad?q=${encodeURIComponent(u.username)}`}><Icon name="key" size={14} />AD account</Link>}
              {can("feature:asset_confirm", "full") && <Link className="btn sm" to={`/asset-confirm?to=${u.username}`}><Icon name="clipboard-check" size={14} />Ask to confirm equipment</Link>}
              {(d.is_me || can("feature:asset_confirm", "full")) && <button className="btn sm" onClick={() => setEditItem({ action: "add", category: "equipment" })}><Icon name="plus" size={14} />Add / report item</button>}
              {s.assets?.ok && s.assets.snipe_id && can("console:assets") ? <Link className="btn sm" to={`/consoles/assets?person=${s.assets.snipe_id}`}><Icon name="box" size={14} />Assets console</Link> : null}
              {s.assets?.ok && s.assets.snipe_id && s.assets.can_edit ? <Link className="btn sm" to={`/consoles/assets?give=${s.assets.snipe_id}`}><Icon name="plus" size={14} />Give equipment</Link> : null}
              {me.user.superadmin && !d.is_me && <Link className="btn sm ghost" to={`/lockout?user=${encodeURIComponent(u.username)}`}><Icon name="lock" size={14} />Lock out…</Link>}
            </div>
          </div>
        </div>
        <Orbit center={initials(u.name)} hue={hue(u.name)} nodes={nodes.map(n => ({ key: n.key, label: n.label, icon: n.icon, color: n.color, value: n.n }))} onPick={jump} />
      </section>

      <EmployeeDetails username={u.username} />
      {d.org && (
        <section className="panel glass org-wrap">
          <header><h2><Icon name="network" size={16} /> Reporting line</h2><Link className="btn sm" to={`/people?v=org&focus=${u.username}`}>Open org chart</Link></header>
          <ReportingLine person={{ username: u.username, name: u.name, title: u.title, department: u.department, photo: photo === undefined ? u.photo : photo }} chain={d.org.chain} reports={d.org.reports} />
        </section>
      )}

      <section className="tiles bill-tiles anim-stagger">
        <div className="kpi-tile glass"><small><Icon name="box" size={13} />Equipment</small><b><CountUp value={s.assets?.items?.length || 0} /></b><em>items in Snipe-IT</em></div>
        <div className="kpi-tile glass"><small><Icon name="laptop" size={13} />Devices</small><b><CountUp value={(s.pcs?.items?.length || 0) + (s.tablets?.items?.length || 0) + (s.vpn?.items?.length || 0)} /></b><em>PCs, tablets and VPN</em></div>
        <div className="kpi-tile glass"><small><Icon name="ticket" size={13} />Open tickets</small><b><CountUp value={(s.tickets?.open as number) || 0} /></b><em>{s.tickets?.items?.length || 0} in total</em></div>
        <div className="kpi-tile glass"><small><Icon name="sim" size={13} />Last phone bill</small><b>{lastBill ? <>AED <CountUp value={lastBill.amount || 0} decimals={2} /></> : "—"}</b><em>{lastBill ? `${MON[+lastBill.month.slice(5) - 1]} ${lastBill.month.slice(0, 4)}` : "no SIM bill"}</em></div>
        <div className="kpi-tile glass"><small><Icon name="users" size={13} />Groups</small><b><CountUp value={u.groups.length} /></b><em>AD security groups</em></div>
      </section>

      {itemReqs.requests.some(r => r.status === "pending") && (
        <section className="glass p360-card" style={{ padding: 16 }}>
          <h3 style={{ margin: "0 0 10px" }}><span className="ic3d" style={{ ["--c" as string]: "#ff9f0a" }}><Icon name="clipboard-check" size={15} /></span>Pending approvals &amp; changes <Badge tone="warn">{itemReqs.requests.filter(r => r.status === "pending").length} pending</Badge></h3>
          <div className="p360-rows">
            {itemReqs.requests.filter(r => r.status === "pending").map(ir => {
              const p = ir.payload || {};
              const title = p.title || p.make_model || p.number || p.license || p.tag || ir.category;
              const sub = [ir.category, ir.action, p.serial && `S/N ${p.serial}`, p.tag && `Tag ${p.tag}`, p.number, p.license, p.note, p.snipe && `Snipe-IT record: ${[p.snipe.tag, p.snipe.name, p.snipe.serial && `S/N ${p.snipe.serial}`].filter(Boolean).join(" ")} — ${p.snipe.assigned ? `with ${p.snipe.assigned}` : "free"}`].filter(Boolean).join(" · ");
              const decide = async (decision: "approved" | "rejected", checkout = false) => {
                if (deciding) return;
                setDeciding(ir.id);
                try { await api.post(`/api/item-requests/${ir.id}/decide`, { decision, checkout_snipe: checkout }); toast(`Request ${decision}`); loadReqs(); if (checkout) reload(); }
                catch (e) { toast((e as Error).message); loadReqs(); } finally { setDeciding(0); }
              };
              return (
                <div key={ir.id} className="p360-row" style={{ justifyContent: "space-between", gap: 10 }}>
                  <span className="grow"><b>{title}</b><small>{sub} · {ago(new Date(ir.created_at).getTime() / 1000)}</small></span>
                  {itemReqs.can_approve ? (
                    <span className="row-flex">
                      {p.snipe_id ? <button className="btn xs primary" disabled={!!deciding} onClick={() => decide("approved", true)}>Approve &amp; assign</button> : null}
                      <button className="btn xs primary" disabled={!!deciding} onClick={() => decide("approved", false)}>Approve</button>
                      <button className="btn xs danger" disabled={!!deciding} onClick={() => decide("rejected", false)}>Decline</button>
                    </span>
                  ) : <Badge tone="warn">awaiting IT</Badge>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="p360-grid">
        <Card k="assets" title="Equipment" icon="box" color="#ffd60a" s={s.assets} focus={focus} go={s.assets?.snipe_id && can("console:assets") ? `/consoles/assets?person=${s.assets.snipe_id}` : SVC[0].go!(u)}
          extra={s.assets?.can_edit && s.assets?.snipe_id ? <Link className="ib sm" title="Give equipment from the Assets console" aria-label="Give equipment" to={`/consoles/assets?give=${s.assets.snipe_id}`}><Icon name="plus" size={14} /></Link> : (d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Add or report equipment" aria-label="Add or report equipment" onClick={() => setEditItem({ action: "add", category: "equipment" })}><Icon name="plus" size={14} /></button>}>
          {(s.assets?.items || []).map((x, i) => (
            <div key={i} className="row-flex" style={{ gap: 6, alignItems: "center" }}>
              <div style={{ flex: 1, minWidth: 0 }}><Row icon={itemIcon(x)} title={x.name} sub={[x.tag, x.model !== x.name && x.model, x.serial && `S/N ${x.serial}`, x.category, x.status, x.since && `since ${String(x.since).slice(0, 10)}`].filter(Boolean).join(" · ")} {...(x.url && can("console:assets") ? { to: x.url } : x.kind === "asset" ? { to: `/devices/${encodeURIComponent("s:" + x.id)}` } : {})} /></div>
              {(d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Request modification" aria-label={`Request modification for ${x.name}`} onClick={() => setEditItem({ action: "modify", category: "equipment", item_id: String(x.id || ""), snipe_id: x.kind === "asset" ? Number(x.id) : undefined, title: x.name || "", make_model: [x.manufacturer, x.model].filter(Boolean).join(" ") || x.name || "", serial: x.serial || "", tag: x.tag || "", original: `${x.name} (${x.tag || x.serial || ""})` })}><Icon name="pencil" size={13} /></button>}
            </div>
          ))}
        </Card>
        <Card k="pcs" title="Computers they sign in to" icon="laptop" color="#64d2ff" s={s.pcs} focus={focus} go="/consoles/mdm">
          {(s.pcs?.items || []).map((x, i) => <Row key={i} icon={x.kind === "server" ? "server" : "monitor"} title={x.name} sub={[x.kind === "server" ? "shared server" : x.model, x.os, x.ip, x.as].filter(Boolean).join(" · ")} live={x.online}
            meter={x.disk_free_pct != null ? 100 - x.disk_free_pct : undefined} to={`/devices/${encodeURIComponent("w:" + x.key)}`} />)}
        </Card>
        <Card k="sim" title="Company SIM" icon="sim" color="#1797c8" s={s.sim} focus={focus} go={can("console:assets") ? "/consoles/assets?tab=sims" : "/billing"}
          extra={(d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Add or update SIM" aria-label="Add or update SIM" onClick={() => setEditItem({ action: "add", category: "sim" })}><Icon name="plus" size={14} /></button>}>
          {(s.sim?.items || []).map((l, i) => (
            <div key={i} className="p360-sim">
              <Row icon="sim" title={fmtNum(l.number)} sub={`${l.operator} · ${l.plan} · plan AED ${money(l.price_vat)}`} to="/billing" />
              <span className="minibars lg" role="img" aria-label="Monthly bills">{(l.bills as Item[]).map((b, j) => { const mx = Math.max(...(l.bills as Item[]).map(z => z.amount || 0), 1); return <i key={j} title={`${b.month}: AED ${money(b.amount)}`} style={{ height: `${Math.max(8, ((b.amount || 0) / mx) * 100)}%`, background: (b.amount || 0) > l.price_vat + 0.01 ? SERIES[1] : SERIES[0] }} />; })}</span>
              {(d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Request SIM change" aria-label={`Request change for SIM ${l.number}`} onClick={() => setEditItem({ action: "modify", category: "sim", item_id: String(l.number || ""), number: String(l.number || ""), title: `${l.operator || ""} ${l.plan || ""}`.trim(), original: String(l.number || "") })}><Icon name="pencil" size={13} /></button>}
            </div>))}
        </Card>
        <section className="glass p360-card" style={{ ["--c" as string]: "#a855f7" }}>
          <h3><span className="ic3d"><Icon name="key" size={15} /></span>Software &amp; self-reported items <small>{itemReqs.requests.filter(r => r.status === "approved" && !(r.payload || {}).snipe_id).length}</small>
            {(d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Add software or item" aria-label="Add software or item" onClick={() => setEditItem({ action: "add", category: "software" })}><Icon name="plus" size={14} /></button>}
          </h3>
          {itemReqs.requests.filter(r => r.status === "approved" && !(r.payload || {}).snipe_id).length === 0
            ? <div className="p360-na faint">No approved self-reported software or items yet.</div>
            : <div className="p360-rows">{itemReqs.requests.filter(r => r.status === "approved" && !(r.payload || {}).snipe_id).map(ir => {
                const p = ir.payload || {};
                const title = p.title || p.make_model || p.number || p.license || ir.category;
                const sub = [ir.category, p.serial && `S/N ${p.serial}`, p.tag && `Tag ${p.tag}`, p.license, p.number].filter(Boolean).join(" · ");
                return (
                  <div key={ir.id} className="row-flex" style={{ gap: 6, alignItems: "center" }}>
                    <div style={{ flex: 1, minWidth: 0 }}><Row icon={ir.category === "software" ? "key" : ir.category === "sim" ? "sim" : "box"} title={title} sub={sub} badge="approved" /></div>
                    {(d.is_me || can("feature:asset_confirm", "full")) && <button className="ib sm" title="Modify" aria-label={`Modify ${title}`} onClick={() => setEditItem({ action: "modify", category: ir.category, item_id: String(ir.id), title: p.title || "", make_model: p.make_model || "", serial: p.serial || "", tag: p.tag || "", number: p.number || "", license: p.license || "", original: title })}><Icon name="pencil" size={13} /></button>}
                  </div>
                );
              })}</div>}
        </section>
        <Card k="tickets" title="Tickets" icon="ticket" color="#ff6ad5" s={s.tickets} focus={focus} go="/tickets">
          {(s.tickets?.items || []).slice(0, 8).map(t => <Row key={t.id} icon={t.state === "closed" ? "circle-check" : "message"} title={t.title} sub={`#${t.number} · ${t.group || ""} · ${t.updated ? ago(new Date(t.updated).getTime() / 1000) : ""}`} badge={t.state} to={`/tickets?t=${t.id}`} />)}
        </Card>
        <Card k="phone" title="Desk phone" icon="phone" color="#ff9f0a" s={s.phone} focus={focus} go="/consoles/pbx">
          {(s.phone?.items || []).map((x, i) => <Row key={i} icon="phone-call" title={`Extension ${x.ext}`} sub={[x.name, x.type, x.voicemail ? `${x.voicemail} new voicemail` : ""].filter(Boolean).join(" · ")} live={x.online} to="/consoles/pbx" />)}
        </Card>
        <Card k="tablets" title="Tablets" icon="smartphone" color="#30d158" s={s.tablets} focus={focus} go="/consoles/android">
          {(s.tablets?.items || []).map((x, i) => <Row key={i} icon="smartphone" title={x.name} sub={[x.model, x.android && `Android ${x.android}`, x.battery != null && `${x.battery}% battery`].filter(Boolean).join(" · ")} live={x.online} to={`/devices/${encodeURIComponent("a:" + x.number)}`} />)}
        </Card>
        <Card k="vpn" title="VPN devices" icon="shield" color="#5e5ce6" s={s.vpn} focus={focus} go="/consoles/vpn">
          {(s.vpn?.items || []).map((x, i) => <Row key={i} icon="shield" title={x.name} sub={[(x.ips || [])[0], x.expired ? "expired" : "", x.kind].filter(Boolean).join(" · ")} live={x.online} to={x.id ? `/devices/${encodeURIComponent("v:" + x.id)}` : "/consoles/vpn"} />)}
        </Card>
        <Card k="forms" title="Equipment forms" icon="clipboard-check" color="#22a86a" s={s.forms} focus={focus} go="/asset-confirm">
          {(s.forms?.items || []).map(x => <Row key={x.id} icon="clipboard-check" title={`Form #${x.id} · ${x.count} item(s)`} sub={`${ago(new Date(x.created_at).getTime() / 1000)}${x.issues ? ` · ${x.issues} change(s)` : ""}`} badge={x.status} to={d.is_me ? `/my-assets?r=${x.id}` : `/asset-confirm?review=${x.id}`} />)}
        </Card>
        <section className="glass p360-card span2">
          <h3><span className="ic3d" style={{ ["--c" as string]: "#b45ae8" }}><Icon name="users" size={15} /></span>Groups & access <small>{u.groups.length}</small></h3>
          <div className="chips">{u.groups.map((g: string) => <span key={g} className="chip">{g}</span>)}{!u.groups.length && <span className="faint">No groups.</span>}</div>
          <p className="faint small" style={{ marginTop: 8 }}>OU: {u.ou || "—"} · gathered from {Object.keys(s).length} services in {d.ms} ms</p>
        </section>
      </div>
      {editItem && <ProfileItemModal username={u.username} init={editItem} onClose={() => setEditItem(null)} onDone={() => { setEditItem(null); loadReqs(); }} />}
    </div>
  );
}

function ProfileItemModal({ username, init, onClose, onDone }: { username: string; init: { action: "add" | "modify"; category: string; item_id?: string; title?: string; make_model?: string; serial?: string; tag?: string; number?: string; license?: string; original?: string; snipe_id?: number }; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [f, setF] = useState({ category: init.category || "equipment", title: init.title || "", make_model: init.make_model || "", serial: init.serial || "", tag: init.tag || "", number: init.number || "", license: init.license || "", note: "", snipe_id: init.snipe_id });
  const [busy, setBusy] = useState(false);
  const fillAsset = (a: Item) => setF(x => String(a.id).startsWith("sim:")
    // a company SIM line: its "serial" is the phone number, and it is not a Snipe-IT asset
    ? { ...x, category: "sim", snipe_id: undefined, title: a.name || x.title, make_model: [a.manufacturer, a.model].filter(Boolean).join(" ") || x.make_model, number: a.serial || x.number, serial: "", tag: "" }
    : { ...x, snipe_id: Number(a.id) || undefined, title: a.name || x.title, make_model: [a.manufacturer, a.model].filter(Boolean).join(" ") || a.name || x.make_model, serial: a.serial || x.serial, tag: a.tag || x.tag });
  const submit = async () => {
    if (busy || ![f.title, f.make_model, f.serial, f.tag, f.number, f.license].some(v => v.trim())) return;
    setBusy(true);
    try {
      // only send the fields that belong to the chosen category (hidden leftovers would end up in the request)
      const body = { ...f, number: f.category === "sim" ? f.number : "", license: f.category === "sim" ? "" : f.license };
      await api.post(`/api/people/${encodeURIComponent(username)}/item-requests`, { ...body, action: init.action, item_id: init.item_id || "", original: init.original || "" });
      toast("Submitted for IT approval");
      onDone();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={init.action === "modify" ? "Request item modification" : "Add or report equipment / SIM / software"} onClose={onClose} width={600}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" form="ga-profile-item-form" className="btn primary" disabled={busy || ![f.title, f.make_model, f.serial, f.tag, f.number, f.license].some(v => v.trim())}>{busy ? "Submitting…" : "Submit for approval"}</button></>}>
      <form id="ga-profile-item-form" onSubmit={e => { e.preventDefault(); void submit(); }} style={{ display: "grid", gap: 12 }}>
        <div className="field"><label>Category</label>
          <select className="input" value={f.category} onChange={e => setF(x => ({ ...x, category: e.target.value }))}>
            <option value="equipment">Equipment / Hardware</option>
            <option value="sim">Company SIM</option>
            <option value="software">Software / License</option>
            <option value="phone">Desk phone</option>
            <option value="tablet">Tablet</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="field"><label>Item / Software name</label><AssetSuggestInput placeholder="Type name, model, serial, or tag…" value={f.title} onChange={v => setF(x => ({ ...x, title: v }))} onPick={fillAsset} /></div>
        <div className="form2">
          <div className="field"><label>Make &amp; model</label><AssetSuggestInput placeholder="e.g. Lenovo ThinkPad" value={f.make_model} onChange={v => setF(x => ({ ...x, make_model: v }))} onPick={fillAsset} /></div>
          <div className="field"><label>Serial number</label><AssetSuggestInput placeholder="Serial no." noSuggest={f.category === "software"} value={f.serial} onChange={v => setF(x => ({ ...x, serial: v, snipe_id: undefined }))} onPick={fillAsset} /></div>
          <div className="field"><label>Asset tag</label><AssetSuggestInput placeholder="e.g. GA-0123" value={f.tag} onChange={v => setF(x => ({ ...x, tag: v, snipe_id: undefined }))} onPick={fillAsset} /></div>
          <div className="field"><label>{f.category === "sim" ? "SIM / Mobile number" : "License key / Plan"}</label><input className="input" type={f.category === "sim" ? "tel" : "text"} value={f.category === "sim" ? f.number : f.license} onChange={e => setF(x => f.category === "sim" ? { ...x, number: e.target.value } : { ...x, license: e.target.value })} placeholder={f.category === "sim" ? "050…" : "Optional"} /></div>
        </div>
        <div className="field"><label>Note / reason for change</label><textarea className="input" rows={2} value={f.note} onChange={e => setF(x => ({ ...x, note: e.target.value }))} placeholder="Details for IT approval…" /></div>
      </form>
    </Modal>
  );
}

function Card({ k, title, icon, color, s, focus, go, extra, children }: { k: string; title: string; icon: string; color: string; s?: Src; focus: string | null; go?: string; extra?: React.ReactNode; children: React.ReactNode }) {
  const n = s?.items?.length || 0;
  return (
    <section id={"p360-" + k} className={"glass p360-card" + (focus === k ? " focus" : "")} style={{ ["--c" as string]: color }}>
      <h3><span className="ic3d"><Icon name={icon} size={15} /></span>{title} <small>{s?.ok ? n : ""}</small>{extra}{go && <Link className="ib sm" to={go} title={`Open in ${title}`} aria-label={`Open in ${title}`}><Icon name="arrow-right" size={14} /></Link>}</h3>
      {!s ? null : !s.ok ? <div className="p360-na"><Icon name="circle-alert" size={14} />Unavailable right now — {s.error}</div> : n === 0 ? <div className="p360-na faint">Nothing here.</div> : <div className="p360-rows">{children}</div>}
    </section>
  );
}

function Row({ icon, title, sub, live, badge, meter, to, href }: { icon: string; title: string; sub?: string; live?: boolean; badge?: string; meter?: number; to?: string; href?: string }) {
  const body = <><span className="ic3d sm"><Icon name={icon} size={14} /></span><span className="grow"><b>{title}</b>{sub && <small>{sub}</small>}{meter != null && <i className="ct-meter"><i style={{ width: `${meter}%` }} /></i>}</span>
    {live != null && <span className={"live-dot" + (live ? " on" : "")} title={live ? "online" : "offline"} />}{badge && <Badge>{badge}</Badge>}</>;
  const safeExt = href ? safeHref(href) : "";
  if (to) return <Link className="p360-row" to={to}>{body}</Link>;
  if (safeExt) return <a className="p360-row" href={safeExt} target="_blank" rel="noopener noreferrer">{body}</a>;
  return <div className="p360-row">{body}</div>;
}
