// People 360: one person across every service — the hub that ties the dashboard's apps together.
// Each service is its own card (modular: a service that is down shows "unavailable" in its card only), and every card
// links into the console that owns the data, so you can act on what you see.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { ago, Icon } from "../components/bits";
import { CountUp, Orbit } from "../components/fx";
import { SERIES } from "../components/charts";
import { Avatar, PhotoDialog } from "../components/Avatar";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { itemIcon } from "./AssetConfirm";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Src { ok: boolean; error?: string; items?: Item[]; [k: string]: unknown }
interface P360 { user: Item; sources: Record<string, Src>; ms: number; is_me: boolean }

const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const initials = (n: string) => { const w = n.split(/\s+/).filter(Boolean); return ((w[0]?.[0] || "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
const fmtNum = (n: string) => n.length === 10 ? `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}` : n;
const money = (v?: number | null) => v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DIV_PALETTE = ["#64d2ff", "#ff6ad5", "#30d158", "#ff9f0a", "#5e5ce6", "#ff453a"];
const DIVC: Record<string, string> = new Proxy({ company: "#bf5af2" } as Record<string, string>, { get: (t, k: string) => t[k] ?? DIV_PALETTE[[...k].reduce((a, c) => a + c.charCodeAt(0), 0) % DIV_PALETTE.length] });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A name anywhere in the app that opens the person's 360 page. */
export function PersonLink({ username, name, sub }: { username: string; name?: string; sub?: string }) {
  if (!username) return <>{name}</>;
  return <Link className="plink" to={`/people/${encodeURIComponent(username)}`} onClick={e => e.stopPropagation()} title={`Open ${name || username} — everything about them`}><b>{name || username}</b>{sub && <small>{sub}</small>}</Link>;
}

export default function People() {
  const { username } = useParams();
  return username ? <Person username={username} /> : <Directory />;
}

function Directory() {
  const { me } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState(""), [div, setDiv] = useState("all");
  const [d, setD] = useState<{ people: Item[]; me: string } | null>(null), [pic, setPic] = useState(false);
  useEffect(() => { const t = setTimeout(() => api.get<{ people: Item[]; me: string }>(`/api/people?q=${encodeURIComponent(q)}`).then(setD).catch(() => setD({ people: [], me: "" })), 160); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (d && !(d.people || []).length && !q) nav(`/people/${me.user.username}`, { replace: true }); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const divs = useMemo(() => ["all", ...Array.from(new Set((d?.people || []).map(p => p.division || "company")))], [d]);
  const shown = (d?.people || []).filter(p => div === "all" || (p.division || "company") === div);
  return (
    <div className="page">
      <PageHeader title="People" sub="Everyone in the company · open a person to see their account, devices, equipment, phone, SIM, tickets and forms in one place" icon="users" color={["#64d2ff", "#b45ae8"]} actions={<button className="btn" onClick={() => setPic(true)}><Icon name="camera" size={14} />My photo</button>} />
      <section className="glass bill-bar">
        <div className="search2" style={{ flex: 1, minWidth: 200 }}><Icon name="search" size={15} /><input autoFocus placeholder="Search name, login, title, department…" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="seg">{divs.map(x => <button key={x} className={div === x ? "on" : ""} onClick={() => setDiv(x)}>{x === "all" ? `All ${d?.people?.length || ""}` : x[0].toUpperCase() + x.slice(1)}</button>)}</div>
      </section>
      {!d ? <Skeleton cards={8} /> : (
        <div className="pgrid anim-stagger">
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
      {pic && <PhotoDialog username={me.user.username} name={me.user.name} photo={(d?.people || []).find(x => x.username === me.user.username)?.photo} mine onClose={() => setPic(false)} onChanged={() => { api.get<{ people: Item[]; me: string }>(`/api/people?q=${encodeURIComponent(q)}`).then(setD).catch(() => undefined); }} />}
    </div>
  );
}

const SVC: { key: string; label: string; icon: string; color: string; count: (s: Src) => number; go?: (u: Item) => string }[] = [
  { key: "assets", label: "Equipment", icon: "box", color: "#ffd60a", count: s => s.items?.length || 0, go: () => "/consoles/assets?v=people" },
  { key: "pcs", label: "Computers", icon: "laptop", color: "#64d2ff", count: s => s.items?.length || 0, go: () => "/consoles/mdm" },
  { key: "tablets", label: "Tablets", icon: "smartphone", color: "#30d158", count: s => s.items?.length || 0, go: () => "/consoles/android" },
  { key: "vpn", label: "VPN", icon: "shield", color: "#5e5ce6", count: s => s.items?.length || 0, go: () => "/consoles/vpn" },
  { key: "phone", label: "Extension", icon: "phone", color: "#ff9f0a", count: s => s.items?.length || 0, go: () => "/consoles/pbx" },
  { key: "sim", label: "SIM", icon: "sim", color: "#1797c8", count: s => s.items?.length || 0, go: () => "/billing" },
  { key: "tickets", label: "Tickets", icon: "ticket", color: "#ff6ad5", count: s => (s.open as number) ?? (s.items?.length || 0), go: () => "/tickets?scope=all" },
  { key: "forms", label: "Forms", icon: "clipboard-check", color: "#22a86a", count: s => s.items?.length || 0, go: () => "/asset-confirm" },
];

function Person({ username }: { username: string }) {
  const { can, me } = useApp();
  const [photo, setPhoto] = useState<string | null | undefined>(undefined), [pic, setPic] = useState(false);
  const [d, setD] = useState<P360 | null>(null), [err, setErr] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  useEffect(() => {
    let alive = true;
    setD(null); setErr("");
    api.get<P360>(`/api/people/${encodeURIComponent(username)}`).then(res => { if (alive) setD(res); }).catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [username]);
  if (err) return <div className="page"><PageHeader title="Person" icon="user" /><div className="glass empty err">{err}</div></div>;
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
            <dl className="p360-facts">
              <div><dt>Login</dt><dd className="mono">{u.username}</dd></div>
              <div><dt>E-mail</dt><dd>{u.email ? <a href={`mailto:${u.email}`}>{u.email}</a> : "—"}</dd></div>
              <div><dt>Extension</dt><dd>{s.phone?.items?.[0]?.ext || "—"}</dd></div>
              <div><dt>Mobile</dt><dd className="mono">{sim ? fmtNum(sim.number) : "—"}</dd></div>
            </dl>
            <div className="row-flex p360-acts">
              {can("tab:tickets") && <Link className="btn sm primary" to={`/tickets?v=tasks&new=task&to=${u.username}`}><Icon name="send" size={14} />Send a task</Link>}
              {can("console:ad") && <Link className="btn sm" to={`/consoles/ad?q=${encodeURIComponent(u.username)}`}><Icon name="key" size={14} />AD account</Link>}
              {can("feature:asset_confirm", "full") && <Link className="btn sm" to={`/asset-confirm?to=${u.username}`}><Icon name="clipboard-check" size={14} />Ask to confirm equipment</Link>}
              {s.assets?.ok && s.assets.web && s.assets.snipe_id ? <a className="btn sm" href={`${s.assets.web}/users/${s.assets.snipe_id}`} target="_blank" rel="noreferrer"><Icon name="external" size={14} />Snipe-IT</a> : null}
            </div>
          </div>
        </div>
        <Orbit center={initials(u.name)} hue={hue(u.name)} nodes={nodes.map(n => ({ key: n.key, label: n.label, icon: n.icon, color: n.color, value: n.n }))} onPick={jump} />
      </section>

      <section className="tiles bill-tiles anim-stagger">
        <div className="kpi-tile glass"><small><Icon name="box" size={13} />Equipment</small><b><CountUp v={s.assets?.items?.length || 0} /></b><em>items in Snipe-IT</em></div>
        <div className="kpi-tile glass"><small><Icon name="laptop" size={13} />Devices</small><b><CountUp v={(s.pcs?.items?.length || 0) + (s.tablets?.items?.length || 0) + (s.vpn?.items?.length || 0)} /></b><em>PCs, tablets and VPN</em></div>
        <div className="kpi-tile glass"><small><Icon name="ticket" size={13} />Open tickets</small><b><CountUp v={(s.tickets?.open as number) || 0} /></b><em>{s.tickets?.items?.length || 0} in total</em></div>
        <div className="kpi-tile glass"><small><Icon name="sim" size={13} />Last phone bill</small><b>{lastBill ? <>AED <CountUp v={lastBill.amount || 0} d={2} /></> : "—"}</b><em>{lastBill ? `${MON[+lastBill.month.slice(5) - 1]} ${lastBill.month.slice(0, 4)}` : "no SIM bill"}</em></div>
        <div className="kpi-tile glass"><small><Icon name="users" size={13} />Groups</small><b><CountUp v={u.groups.length} /></b><em>AD security groups</em></div>
      </section>

      <div className="p360-grid">
        <Card k="assets" title="Equipment" icon="box" color="#ffd60a" s={s.assets} focus={focus} go={SVC[0].go!(u)}>
          {(s.assets?.items || []).map((x, i) => <Row key={i} icon={itemIcon(x)} title={x.name} sub={[x.tag, x.serial && `S/N ${x.serial}`, x.category].filter(Boolean).join(" · ")} {...(x.kind === "asset" ? { to: `/devices/${encodeURIComponent("s:" + x.id)}` } : { href: x.url })} />)}
        </Card>
        <Card k="pcs" title="Computers they sign in to" icon="laptop" color="#64d2ff" s={s.pcs} focus={focus} go="/consoles/mdm">
          {(s.pcs?.items || []).map((x, i) => <Row key={i} icon={x.kind === "server" ? "server" : "monitor"} title={x.name} sub={[x.kind === "server" ? "shared server" : x.model, x.os, x.ip, x.as].filter(Boolean).join(" · ")} live={x.online}
            meter={x.disk_free_pct != null ? 100 - x.disk_free_pct : undefined} to={`/devices/${encodeURIComponent("w:" + x.key)}`} />)}
        </Card>
        <Card k="sim" title="Company SIM" icon="sim" color="#1797c8" s={s.sim} focus={focus} go="/billing">
          {(s.sim?.items || []).map((l, i) => (
            <div key={i} className="p360-sim">
              <Row icon="sim" title={fmtNum(l.number)} sub={`${l.operator} · ${l.plan} · plan AED ${money(l.price_vat)}`} to="/billing" />
              <span className="minibars lg" aria-label="Monthly bills">{(l.bills as Item[]).map((b, j) => { const mx = Math.max(...(l.bills as Item[]).map(z => z.amount || 0), 1); return <i key={j} title={`${b.month}: AED ${money(b.amount)}`} style={{ height: `${Math.max(8, ((b.amount || 0) / mx) * 100)}%`, background: (b.amount || 0) > l.price_vat + 0.01 ? SERIES[1] : SERIES[0] }} />; })}</span>
            </div>))}
        </Card>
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
    </div>
  );
}

function Card({ k, title, icon, color, s, focus, go, children }: { k: string; title: string; icon: string; color: string; s?: Src; focus: string | null; go?: string; children: React.ReactNode }) {
  const n = s?.items?.length || 0;
  return (
    <section id={"p360-" + k} className={"glass p360-card" + (focus === k ? " focus" : "")} style={{ ["--c" as string]: color }}>
      <h3><span className="ic3d"><Icon name={icon} size={15} /></span>{title} <small>{s?.ok ? n : ""}</small>{go && <Link className="ib sm" to={go} title={`Open in ${title}`}><Icon name="arrow-right" size={14} /></Link>}</h3>
      {!s ? null : !s.ok ? <div className="p360-na"><Icon name="circle-alert" size={14} />Unavailable right now — {s.error}</div> : n === 0 ? <div className="p360-na faint">Nothing here.</div> : <div className="p360-rows">{children}</div>}
    </section>
  );
}

function Row({ icon, title, sub, live, badge, meter, to, href }: { icon: string; title: string; sub?: string; live?: boolean; badge?: string; meter?: number; to?: string; href?: string }) {
  const body = <><span className="ic3d sm"><Icon name={icon} size={14} /></span><span className="grow"><b>{title}</b>{sub && <small>{sub}</small>}{meter != null && <i className="ct-meter"><i style={{ width: `${meter}%` }} /></i>}</span>
    {live != null && <span className={"live-dot" + (live ? " on" : "")} title={live ? "online" : "offline"} />}{badge && <Badge>{badge}</Badge>}</>;
  if (to) return <Link className="p360-row" to={to}>{body}</Link>;
  if (href) return <a className="p360-row" href={href} target="_blank" rel="noreferrer">{body}</a>;
  return <div className="p360-row">{body}</div>;
}
