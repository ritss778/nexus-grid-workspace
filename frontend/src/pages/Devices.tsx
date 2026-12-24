// Device 360: every computer, tablet, VPN device and inventory item, each joined across Windows/Android MDM, VPN,
// Snipe-IT, the IP scanner, its owner and its tickets. One card per service (modular); each links to the console that owns it.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { safeHref } from "../lib/safe";
import { ago, Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { Orbit } from "../components/fx";
import { CountUp } from "../next/motion";
import { Badge, PageHeader, Skeleton } from "../components/ui";
import { itemIcon } from "../components/AssetHelpers";
import { PersonLink } from "../components/PersonLink";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const KIND: Record<string, [string, string, string]> = { windows: ["monitor", "#64d2ff", "Windows PC"], android: ["smartphone", "#30d158", "Android tablet"], vpn: ["shield", "#5e5ce6", "VPN device"], asset: ["box", "#ffd60a", "Inventory item"] };
const gb = (b?: number) => (b ? `${Math.round(b / 2 ** 30)} GB` : "—");
const dur = (s?: number) => (!s ? "—" : s > 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
const toEpochSec = (v: unknown): number => {
  if (!v) return NaN;
  if (typeof v === "number") return v > 1e12 ? v / 1000 : v;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) { const n = Number(s); return n > 1e12 ? n / 1000 : n; }
  const dm = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dm) return new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3])).getTime() / 1000;
  return new Date(s).getTime() / 1000;
};
const when = (v: unknown) => { const t = toEpochSec(v); return isNaN(t) ? "" : ago(t); };
const iconOf = (x: Item) => x.kind === "asset" ? itemIcon({ category: x.category || x.os, name: x.name, model: x.model }) : x.kind === "windows" && x.server ? "server" : KIND[x.kind]?.[0] || "box";

export default function Devices() {
  const { id } = useParams();
  return id ? <Device id={decodeURIComponent(id)} /> : <Directory />;
}

function Directory() {
  const [d, setD] = useState<{ devices: Item[]; unplaced?: number; errors: Record<string, string> } | null>(null), [err, setErr] = useState("");
  const [q, setQ] = useState(""), [k, setK] = useState("all"), [f, setF] = useState("all"), [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    setErr("");
    api.get<{ devices: Item[]; unplaced?: number; errors: Record<string, string> }>("/api/devices")
      .then(res => { if (alive) setD(res); })
      .catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [rev]);
  const n = (kind: string) => (d?.devices || []).filter(x => kind === "all" || x.kind === kind).length;
  const shown = useMemo(() => (d?.devices || []).filter(x => (k === "all" || x.kind === k)
    && (f === "all" || (f === "online" ? x.online : f === "offline" ? x.online === false : f === "nosnipe" ? x.kind !== "asset" && x.kind !== "vpn" && !x.links?.asset : f === "issues" ? (x.issues || 0) > 0 || (x.disk_free_pct != null && x.disk_free_pct < 15) || (x.battery != null && x.battery < 20) : true))
    && (!q || `${x.name} ${x.model} ${x.serial} ${x.user} ${x.ip} ${x.asset_tag || ""} ${x.os}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(b.online === true) - Number(a.online === true) || String(a.name).localeCompare(String(b.name))), [d, q, k, f]);
  return (
    <div className="page">
      <PageHeader title="Devices" sub="Every computer, tablet, VPN device and inventory item · open one to see it across MDM, VPN, Snipe-IT, the network, its owner and tickets" icon="laptop" color={["#64d2ff", "#ffd60a"]} />
      {err ? <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setRev(v => v + 1)}>Retry</button></div> : !d ? <Skeleton cards={8} /> : <>
        <section className="tiles bill-tiles anim-stagger">
          {(["windows", "android", "vpn", "asset"] as const).map(x => <button key={x} className={"kpi-tile glass" + (k === x ? " on" : "")} onClick={() => setK(k === x ? "all" : x)}>
            <small><span className="ic3d sm" style={{ ["--c" as string]: KIND[x][1] }}><Icon name={KIND[x][0]} size={13} /></span>{KIND[x][2]}s</small><b><CountUp value={n(x)} /></b>
            <em>{x === "asset" ? "not managed by MDM" : `${((d.devices || []).filter(y => y.kind === x && y.online).length)} online`}</em></button>)}
          <div className="kpi-tile glass"><small><Icon name="link" size={13} />Linked to Snipe-IT</small><b><CountUp value={(d.devices || []).filter(x => x.kind !== "asset" && x.links?.asset).length} /></b><em>of {(d.devices || []).filter(x => x.kind === "windows" || x.kind === "android").length} managed devices</em></div>
        </section>
        {!!d.unplaced && <p className="faint small" style={{ margin: "0 0 10px" }}>You see your own companies' devices. {d.unplaced} more aren't linked to a company yet; an admin can link them in Assets.</p>}
        {Object.keys(d.errors || {}).length > 0 && <div className="p360-na" style={{ marginBottom: 10 }}><Icon name="circle-alert" size={14} />Some services didn't answer: {Object.entries(d.errors || {}).map(([a, b]) => `${a} (${b})`).join(" · ")}</div>}
        <section className="glass bill-bar">
          <SearchBar className="grow" value={q} onChange={setQ} placeholder="Search name, serial, tag, user, IP, model…" autoFocus debounce={0} />
          <div className="seg">{[["all", "All"], ["online", "Online"], ["offline", "Offline"], ["issues", "Needs attention"], ["nosnipe", "Not in Snipe-IT"]].map(([a, b]) => <button key={a} className={f === a ? "on" : ""} onClick={() => setF(a)}>{b}</button>)}</div>
          <span className="faint small">{shown.length} shown</span>
        </section>
        <div className="pgrid anim-stagger">
          {shown.slice(0, 300).map(x => (
            <Link key={x.id} to={`/devices/${encodeURIComponent(x.id)}`} className="pcard glass dcard" style={{ ["--c" as string]: (KIND[x.kind] || KIND.asset)[1] }}>
              <span className="dev3d"><Icon name={iconOf(x)} size={22} />{x.online != null && <i className={"live-dot" + (x.online ? " on" : "")} />}</span>
              <span className="grow"><b>{x.name}</b><small>{[x.model, x.os].filter(Boolean).join(" · ") || (KIND[x.kind] || KIND.asset)[2]}</small>
                <span className="chips sm">
                  {x.user && <Badge>{x.user}</Badge>}{x.asset_tag && <Badge tone="info">{x.asset_tag}</Badge>}
                  {x.links?.vpn && x.kind !== "vpn" && <Badge>VPN</Badge>}{x.disk_free_pct != null && x.disk_free_pct < 15 && <Badge tone="crit">disk {x.disk_free_pct}% free</Badge>}
                  {x.battery != null && <Badge tone={x.battery < 20 ? "crit" : ""}>{x.battery}%</Badge>}{(x.issues || 0) > 0 && <Badge tone="warn">{x.issues} issue(s)</Badge>}
                </span></span>
            </Link>
          ))}
          {shown.length > 300 && <div className="empty">{shown.length - 300} more — narrow the search.</div>}
          {shown.length === 0 && <div className="empty">Nothing matches.</div>}
        </div>
      </>}
    </div>
  );
}

function Device({ id }: { id: string }) {
  const [d, setD] = useState<Item | null>(null), [err, setErr] = useState(""), [focus, setFocus] = useState<string | null>(null), [swq, setSwq] = useState(""), [rev, setRev] = useState(0);
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  useEffect(() => {
    let alive = true;
    setD(null); setErr("");
    api.get<Item>(`/api/devices/${encodeURIComponent(id)}`).then(res => { if (alive) setD(res); }).catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [id, rev]);
  if (err) return <div className="page"><PageHeader title="Device" icon="laptop" /><div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setRev(v => v + 1)}>Retry</button></div></div>;
  if (!d) return <div className="page"><PageHeader title="Loading…" icon="laptop" /><Skeleton cards={6} /></div>;
  if (!d.device) return <div className="page"><PageHeader title="Device" icon="laptop" /><div className="glass empty">Device not found.</div></div>;
  const v = d.device, a = d.asset, s = d.sources || {}, fl = s.fleet?.data || {}, k = KIND[v.kind] || KIND.asset, owners = d.owners || [];
  const nodes = [
    { key: "mdm", label: v.kind === "android" ? "Android MDM" : "Windows MDM", icon: v.kind === "android" ? "smartphone" : "monitor", color: "#64d2ff", value: v.kind === "windows" || v.kind === "android" ? 1 : 0 },
    { key: "inv", label: "Snipe-IT", icon: "box", color: "#ffd60a", value: a ? 1 : 0 },
    { key: "owner", label: "Owner", icon: "user", color: "#ff9f0a", value: owners.length },
    { key: "vpn", label: "VPN", icon: "shield", color: "#5e5ce6", value: d.vpn ? 1 : 0 },
    { key: "net", label: "Network", icon: "network", color: "#30d158", value: d.network ? 1 : 0 },
    { key: "tickets", label: "Tickets", icon: "ticket", color: "#ff6ad5", value: s.tickets?.ok ? (s.tickets.data?.length ?? 0) : -1 },
    { key: "soft", label: "Software", icon: "layers", color: "#b45ae8", value: fl.software_count ?? (v.kind === "windows" ? -1 : 0) },
  ];
  const jump = (x: string) => { setFocus(x); document.getElementById("d360-" + x)?.scrollIntoView({ behavior: "smooth", block: "center" }); window.clearTimeout(focusTimer.current); focusTimer.current = window.setTimeout(() => setFocus(null), 1600); };
  const timeline = [
    ...((s.history?.data || []) as Item[]).map(h => ({ at: h.at, what: `${h.action}${h.target ? ` → ${h.target}` : ""}`, by: h.by, note: h.note, src: "Snipe-IT", icon: "box" })),
    ...((fl.activities || []) as Item[]).map(h => ({ at: h.at, what: String(h.type || "").replace(/_/g, " "), by: h.actor, note: "", src: "Fleet", icon: "monitor" })),
    ...((s.maint?.data || []) as Item[]).map(h => ({ at: h.start, what: `Maintenance: ${h.title}`, by: h.supplier, note: h.notes, src: "Maintenance", icon: "wrench" })),
  ].filter(x => x.at).sort((x, y) => (toEpochSec(y.at) || 0) - (toEpochSec(x.at) || 0)).slice(0, 30);
  const failing = ((fl.policies || []) as Item[]).filter(p => p.response === "fail");
  const sw = ((fl.software || []) as Item[]).filter(x => !swq || String(x.name).toLowerCase().includes(swq.toLowerCase()));
  return (
    <div className="page p360">
      <PageHeader title={v.name} sub={[k[2], v.model, v.os].filter(Boolean).join(" · ")} icon={iconOf({ ...v, category: a?.category })} color={[k[1], "#5e5ce6"]} />
      <section className="p360-hero glass">
        <div className="p360-id">
          <span className="dev3d xl" style={{ ["--c" as string]: k[1] }}><Icon name={iconOf({ ...v, category: a?.category })} size={46} />{v.online != null && <i className={"live-dot" + (v.online ? " on" : "")} />}</span>
          <div className="p360-who">
            <h2>{v.name}</h2>
            <p>{[v.model, v.os].filter(Boolean).join(" · ") || k[2]}</p>
            <div className="chips sm">
              {v.online != null && <Badge tone={v.online ? "ok" : ""}>{v.online ? "online" : `offline${v.seen ? ` · seen ${when(v.seen)}` : ""}`}</Badge>}
              {a && <Badge tone="info">{a.tag} · {a.status}</Badge>}{v.group && <Badge>{v.group}</Badge>}{v.mdm && <Badge>MDM {v.mdm}</Badge>}
              {failing.length > 0 && <Badge tone="warn">{failing.length} failing polic{failing.length > 1 ? "ies" : "y"}</Badge>}
              {fl.vuln_count > 0 && <Badge tone="crit">{fl.vuln_count} known vulnerabilit{fl.vuln_count > 1 ? "ies" : "y"}</Badge>}
            </div>
            <dl className="p360-facts">
              <div><dt>Serial</dt><dd className="mono">{v.serial || a?.serial || "—"}</dd></div>
              <div><dt>IP</dt><dd className="mono">{v.ip || "—"}{v.public_ip ? <small className="faint"> · {v.public_ip}</small> : null}</dd></div>
              <div><dt>Used by</dt><dd>{owners.length ? owners.map((o: Item) => <PersonLink key={o.username} username={o.username} name={o.name} />) : a?.assigned || "—"}</dd></div>
              <div><dt>{v.kind === "android" ? "Battery" : "Disk free"}</dt><dd>{v.kind === "android" ? `${v.battery ?? "—"}%` : v.disk_free_pct != null ? `${v.disk_free_pct}% · ${v.disk_free_gb} GB` : "—"}</dd></div>
            </dl>
            <div className="row-flex p360-acts">
              {safeHref(v.links?.desktop) && <a className="btn sm primary" href={safeHref(v.links?.desktop)} target="_blank" rel="noopener noreferrer"><Icon name="monitor" size={14} />Remote desktop</a>}
              {safeHref(v.links?.terminal) && <a className="btn sm" href={safeHref(v.links?.terminal)} target="_blank" rel="noopener noreferrer"><Icon name="terminal" size={14} />Terminal</a>}
              {v.kind === "windows" && <Link className="btn sm" to={`/consoles/mdm?q=${encodeURIComponent(v.name)}`}><Icon name="arrow-right" size={14} />Windows MDM</Link>}
              {v.kind === "android" && <Link className="btn sm" to={`/consoles/android?q=${encodeURIComponent(v.name)}`}><Icon name="arrow-right" size={14} />Android MDM</Link>}
              {a && safeHref(a.url) && <a className="btn sm" href={safeHref(a.url)} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} />Snipe-IT</a>}
              {!a && (v.kind === "windows" || v.kind === "android") && <Link className="btn sm" to="/consoles/assets?v=unregistered"><Icon name="plus" size={14} />Register in Snipe-IT</Link>}
              <Link className="btn sm" to={`/tickets?new=ticket`}><Icon name="ticket" size={14} />New ticket</Link>
            </div>
          </div>
        </div>
        <Orbit center={v.kind === "windows" ? "PC" : v.kind === "android" ? "TAB" : v.kind === "vpn" ? "VPN" : "IT"} hue={v.kind === "windows" ? 200 : v.kind === "android" ? 140 : v.kind === "vpn" ? 245 : 50} nodes={nodes} onPick={jump} />
      </section>

      {v.kind === "windows" && <section className="tiles bill-tiles anim-stagger">
        <div className="kpi-tile glass"><small><Icon name="hard-drive" size={13} />Disk free</small><b><CountUp value={v.disk_free_pct ?? 0} />%</b><em>{v.disk_free_gb ?? "—"} GB of {fl.disk_total ? Math.round(fl.disk_total) : "—"} GB</em></div>
        <div className="kpi-tile glass"><small><Icon name="cpu" size={13} />Memory</small><b>{gb(v.memory)}</b><em>{fl.cores ? `${fl.cores} cores` : v.cpu || ""}</em></div>
        <div className="kpi-tile glass"><small><Icon name="clock" size={13} />Up for</small><b>{dur(v.uptime_s)}</b><em>{fl.restarted ? `restarted ${when(fl.restarted)}` : ""}</em></div>
        <div className="kpi-tile glass"><small><Icon name="layers" size={13} />Software</small><b><CountUp value={fl.software_count || 0} /></b><em>{fl.vuln_count || 0} known vulnerabilities</em></div>
        <div className="kpi-tile glass"><small><Icon name="shield-check" size={13} />Policies</small><b><CountUp value={((fl.policies || []) as Item[]).filter(p => p.response === "pass").length} />/{(fl.policies || []).length}</b><em>{!(fl.policies || []).length ? "no policies assigned" : failing.length ? `${failing.length} failing` : "all passing"}</em></div>
      </section>}

      <div className="p360-grid">
        <DCard k="inv" title="Inventory (Snipe-IT)" icon="box" color="#ffd60a" focus={focus} go="/consoles/assets">
          {a ? <dl className="kv2">{[["Asset tag", a.tag], ["Status", a.status], ["Category", a.category], ["Model", `${a.manufacturer || ""} ${a.model || ""}`], ["Assigned to", a.assigned || "—"], ["Location", a.location],
            ["Purchased", a.purchase_date], ["Cost", a.purchase_cost], ["Book value", a.book_value], ["Warranty until", a.warranty_expires], ["Next audit", a.next_audit], ["Linked by", a.device?.matched_by]].filter(x => x[1]).map(([x, y]) => <div key={x}><dt>{x}</dt><dd>{String(y)}</dd></div>)}</dl>
            : <div className="p360-na faint">Not in Snipe-IT{v.kind === "windows" || v.kind === "android" ? " — register it from Assets → Not registered." : "."}</div>}
        </DCard>
        <DCard k="owner" title="People" icon="user" color="#ff9f0a" focus={focus}>
          {owners.length ? owners.map((o: Item) => <div key={o.username} className="p360-row"><span className="ic3d sm"><Icon name="user" size={14} /></span><span className="grow"><PersonLink username={o.username} name={o.name} sub={[o.title, o.seen_as !== o.username ? `seen as ${o.seen_as}` : ""].filter(Boolean).join(" · ")} /></span></div>)
            : <div className="p360-na faint">No person linked{v.users?.length ? ` (signs in: ${v.users.join(", ")})` : ""}.</div>}
          {v.users?.length > 1 && <small className="faint">Windows sign-ins: {v.users.slice(0, 12).join(", ")}{v.users.length > 12 ? ` +${v.users.length - 12}` : ""}</small>}
        </DCard>
        <DCard k="timeline" title="History" icon="history" color="#64d2ff" focus={focus}>
          {timeline.length ? <ol className="tl">{timeline.map((t, i) => <li key={i}><span className="ic3d sm" style={{ ["--c" as string]: t.src === "Snipe-IT" ? "#ffd60a" : t.src === "Fleet" ? "#64d2ff" : "#ff9f0a" }}><Icon name={t.icon} size={12} /></span>
            <div><b>{t.what}</b><small>{[t.src, t.by, when(t.at)].filter(Boolean).join(" · ")}</small>{t.note && <small className="said">{t.note}</small>}</div></li>)}</ol> : <div className="p360-na faint">No history yet.</div>}
        </DCard>
        <DCard k="tickets" title="Tickets mentioning it" icon="ticket" color="#ff6ad5" focus={focus} go="/tickets" src={s.tickets}>
          {((s.tickets?.data || []) as Item[]).map(t => <Link key={t.id} className="p360-row" to={`/tickets?t=${t.id}`}><span className="ic3d sm"><Icon name="message" size={13} /></span><span className="grow"><b>{t.title}</b><small>#{t.number} · {t.customer} · {when(t.updated)}</small></span><Badge>{t.state}</Badge></Link>)}
          {s.tickets?.ok && !(s.tickets.data || []).length && <div className="p360-na faint">No tickets mention it.</div>}
        </DCard>
        <DCard k="net" title="Network" icon="network" color="#30d158" focus={focus} go="/consoles/netscan">
          <dl className="kv2">{[["IP", v.ip], ["Public IP", v.public_ip], ["MAC", fl.mac || d.network?.mac], ["Vendor", d.network?.vendor], ["DNS name", d.network?.dns], ["Seen by scanner", d.network ? `${when(d.network.first)} → ${when(d.network.last)}` : ""],
            ["VPN", d.vpn ? `${d.vpn.name} · ${(d.vpn.ips || [])[0] || ""} · ${d.vpn.online ? "online" : "offline"}` : ""], ["Time zone", fl.timezone]].filter(x => x[1]).map(([x, y]) => <div key={x}><dt>{x}</dt><dd className="mono">{String(y)}</dd></div>)}</dl>
        </DCard>
        {v.kind === "windows" && <DCard k="policies" title="Security & policies" icon="shield-check" color="#30d158" focus={focus} src={s.fleet}>
          {((v.av || []) as Item[]).map((x, i) => <div key={"av" + i} className="p360-row"><span className="ic3d sm"><Icon name="shield" size={13} /></span><span className="grow"><b>{x.name}</b><small>{x.on ? "on" : "OFF"} · {x.updated ? "up to date" : "out of date"}</small></span><Badge tone={x.on && x.updated ? "ok" : "crit"}>{x.on && x.updated ? "ok" : "check"}</Badge></div>)}
          {((fl.policies || []) as Item[]).map(p => <div key={p.id} className="p360-row"><span className="ic3d sm"><Icon name={p.response === "pass" ? "circle-check" : "circle-alert"} size={13} /></span><span className="grow"><b>{p.name}</b>{p.response === "fail" && p.resolution && <small>{p.resolution}</small>}</span><Badge tone={p.response === "pass" ? "ok" : p.response === "fail" ? "crit" : ""}>{p.response || "—"}</Badge></div>)}
          {fl.vulns?.length > 0 && <small className="faint">CVEs: {fl.vulns.slice(0, 12).join(", ")}{fl.vuln_count > 12 ? ` +${fl.vuln_count - 12}` : ""}</small>}
        </DCard>}
        {v.kind === "windows" && <DCard k="soft" title="Software" icon="layers" color="#b45ae8" focus={focus} src={s.fleet}>
          <SearchBar value={swq} onChange={setSwq} placeholder={`Search ${fl.software_count || 0} programs…`} hint="" debounce={0} />
          {sw.slice(0, 40).map((x, i) => <div key={`${x.id ?? x.name}-${x.version || ""}-${i}`} className="p360-row"><span className="grow"><b>{x.name}</b><small>{x.version}</small></span>{x.vulns > 0 && <Badge tone="crit">{x.vulns} CVE</Badge>}</div>)}
        </DCard>}
        {v.kind === "android" && <DCard k="mdm" title="Tablet" icon="smartphone" color="#30d158" focus={focus} go="/consoles/android">
          <dl className="kv2">{[["Phone", v.phone], ["IMEI", v.imei], ["Configuration", v.config], ["Kiosk", v.kiosk ? "yes" : "no"], ["Apps", v.apps], ["Public IP", v.public_ip], ["Last contact", when(v.seen)]].filter(x => x[1] != null && x[1] !== "").map(([x, y]) => <div key={x}><dt>{x}</dt><dd className="mono">{String(y)}</dd></div>)}</dl>
        </DCard>}
      </div>
      <p className="faint small" style={{ marginTop: 10 }}>Joined from {Object.keys(s).length + 4} services in {d.ms} ms{Object.keys(d.service_errors || {}).length ? ` · unavailable: ${Object.keys(d.service_errors).join(", ")}` : ""}</p>
    </div>
  );
}

function DCard({ k, title, icon, color, focus, go, src, children }: { k: string; title: string; icon: string; color: string; focus: string | null; go?: string; src?: Item; children: React.ReactNode }) {
  return (
    <section id={"d360-" + k} className={"glass p360-card" + (focus === k ? " focus" : "")} style={{ ["--c" as string]: color }}>
      <h3><span className="ic3d"><Icon name={icon} size={15} /></span>{title}{go && <Link className="ib sm" to={go} title="Open the console" aria-label={`Open ${title} console`}><Icon name="arrow-right" size={14} /></Link>}</h3>
      {src && !src.ok ? <div className="p360-na"><Icon name="circle-alert" size={14} />Unavailable right now — {src.error}</div> : <div className="p360-rows">{children}</div>}
    </section>
  );
}
