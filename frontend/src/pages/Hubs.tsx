import AppIcon from "../icons/AppIcon";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, BASE, inApp } from "../api";
import { Icon } from "../components/bits";
import { Badge, PageHeader, Skeleton, useWindow } from "../components/ui";
import { CONSOLE_GROUPS, SPECS } from "../consoles/specs";
import { useApp } from "../store";
import { safeHref } from "../lib/safe";
import { LiquidHeart } from "../motion";
import { SearchBar } from "../components/ViewMode";
import { CCToolbar, QuickActions, StatusStrip, useCCPrefs } from "../components/CCExtras";

type Vals = Record<string, { label: string; value: string }[] | null>;

// ---------------------------------------------------------------- Control centre: every console, grouped, with live numbers
export function ControlHub() {
  const { me } = useApp();
  const consoles = Object.entries(me.consoles).filter(([k]) => SPECS[k]);
  const nav = useNavigate();
  // live numbers come from the matching Control Center card (Prometheus), so this page never needs the password
  const cardFor = useMemo(() => {
    const m: Record<string, string> = {};
    for (const [k, c] of Object.entries(me.cards)) { const h = inApp(c.href); const x = h.match(/\/consoles\/([a-z]+)/); if (x && c.live && !m[x[1]]) m[x[1]] = k; }
    return m;
  }, [me.cards]);
  const [vals, setVals] = useState<Vals>({});
  // the group can come from the address (/control?cat=network — the Consoles tabs and the app use this), else the last one picked here
  const loc = useLocation(), urlCat = new URLSearchParams(loc.search).get("cat");
  const [q, setQ] = useState(""), cat = urlCat || "all";
  const setCat = (g: string) => nav(g === "all" ? "/control" : `/control?cat=${g}`, { replace: true });
  const match = (k: string) => { if (!q) return true; const s = SPECS[k], t = q.toLowerCase(); return (s.title + " " + s.sub + " " + s.views.map(v => v.label).join(" ")).toLowerCase().includes(t); };
  const P = useCCPrefs();
  const shown = consoles.filter(([k]) => match(k) && (cat === "all" || q || SPECS[k].group === cat))
    .sort((a, b) => (P.sort === "az" ? SPECS[a[0]].title.localeCompare(SPECS[b[0]].title) : P.sort === "used" ? (P.usage[b[0]] || 0) - (P.usage[a[0]] || 0) : 0));
  useEffect(() => {   // "/" jumps to search, 1-9 opens a pinned console
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); document.querySelector<HTMLInputElement>(".cc-search input")?.focus(); }
      else if (/^[1-9]$/.test(e.key)) { const k = P.pins.filter(x => me.consoles[x] && SPECS[x])[Number(e.key) - 1]; if (k) { e.preventDefault(); P.bump(k); nav(`/consoles/${k}`); } }
    };
    addEventListener("keydown", on); return () => removeEventListener("keydown", on);
  }, [P, me.consoles, nav]);
  useEffect(() => {
    const keys = Object.values(cardFor).join(",");
    if (keys) api.get<Vals>(`/api/live/cards?keys=${encodeURIComponent(keys)}`).then(setVals).catch(() => undefined);
  }, [cardFor]);
  return (
    <div className="page">
      <PageHeader title="Control centre" sub={`${consoles.length} control centres you can open · each one asks for your password once every 30 minutes`} icon="layout-grid" color={["#64d2ff", "#5e5ce6"]}
      />
      <form className="cc-search" role="search" onSubmit={e => { e.preventDefault(); if (shown[0]) nav(`/consoles/${shown[0][0]}`); }}>
        <SearchBar value={q} onChange={setQ} placeholder="Find a console or view…" debounce={0} hint="" />
      </form>
      <div className="cc-cats" role="tablist" aria-label="Categories">
        <button role="tab" aria-selected={cat === "all"} className={cat === "all" ? "on" : ""} onClick={() => setCat("all")}>All <i>{consoles.length}</i></button>
        {CONSOLE_GROUPS.map(([g, label]) => { const n = consoles.filter(([k]) => SPECS[k].group === g).length; return n ? <button key={g} role="tab" aria-selected={cat === g} className={cat === g ? "on" : ""} onClick={() => setCat(g)}>{label} <i>{n}</i></button> : null; })}
      </div>
      {!q && <StatusStrip />}
      {!q && <QuickActions />}
      <CCToolbar P={P} groups={CONSOLE_GROUPS.map(g => g[0]).filter(g => shown.some(([k]) => SPECS[k].group === g))} />
      {(() => {
        const pin = P.pins.filter(k => me.consoles[k] && SPECS[k]);
        if (!pin.length || q) return null;
        return <section className="cc-pinned"><div className="group-title">Pinned <small>{pin.length}</small><span className="cc-gd">press 1-{Math.min(9, pin.length)} to open</span></div><div className="recent-row">{pin.map((k, i) => { const s = SPECS[k]; return (
          <Link key={k} to={`/consoles/${k}`} className="recent-pill" onClick={() => P.bump(k)} style={{ ["--c1" as string]: s.color[0], ["--c2" as string]: s.color[1] }}><AppIcon className="rp-ic" id={`/consoles/${k}`} label={s.title} icon={s.icon} hue={s.color[0]} size={24} />{s.title}{i < 9 && <kbd className="cc-k">{i + 1}</kbd>}</Link>); })}</div></section>;
      })()}
      {(() => {
        let rec: string[] = []; try { rec = JSON.parse(localStorage.getItem("nexus-recent-consoles") || "[]"); } catch { /* private */ }
        const list = rec.filter(k => me.consoles[k] && SPECS[k] && !P.pins.includes(k)).slice(0, 6);
        if (!list.length) return null;
        return <section className="recent-c"><div className="group-title">Recently opened</div><div className="recent-row">{list.map(k => { const s = SPECS[k]; return (
          <Link key={k} to={`/consoles/${k}`} className="recent-pill" style={{ ["--c1" as string]: s.color[0], ["--c2" as string]: s.color[1] }}><AppIcon className="rp-ic" id={`/consoles/${k}`} label={s.title} icon={s.icon} hue={s.color[0]} size={24} />{s.title}</Link>); })}</div></section>;
      })()}
      {CONSOLE_GROUPS.map(([g, label]) => {
        const list = shown.filter(([k]) => SPECS[k].group === g);
        if (!list.length) return null;
        return (
          <section key={g} className="cc-group-sec" style={{ display: "grid", gap: 10 }}>
            <div className={"group-title cc-gt" + (P.collapsed[g] ? " shut" : "")} role="button" tabIndex={0} aria-expanded={!P.collapsed[g]} onClick={() => P.toggleCollapse(g)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); P.toggleCollapse(g); } }}><span className="cc-chev"><Icon name="chevron-down" size={14} /></span>{label} <small>{list.length}</small><span className="cc-gd">{GROUP_DESC[g]}</span></div>
            {!P.collapsed[g] && <div className={"cards anim-stagger cc-" + P.mode}>
              {list.map(([k, c]) => {
                const s = SPECS[k], v = vals[cardFor[k]];
                return (
                  <Link key={k} to={`/consoles/${k}`} className="card xcard hub a17-hub" style={{ ["--c1" as string]: s.color[0], ["--c2" as string]: s.color[1] }} onClick={() => P.bump(k)}>
                    <LiquidHeart
                      variant="star"
                      size={15}
                      className="cc-pin"
                      active={P.pins.includes(k)}
                      label={P.pins.includes(k) ? `Unpin ${s.title}` : `Pin ${s.title} to the top`}
                      title={P.pins.includes(k) ? "Unpin" : "Pin to the top"}
                      stopPropagation
                      onToggle={() => P.togglePin(k)}
                    />
                    <div className="row"><AppIcon id={`/consoles/${k}`} label={s.title} icon={s.icon} hue={s.color[0]} size={42} />
                      <div style={{ minWidth: 0, flex: 1 }}><b>{s.title}</b><small>{s.sub}</small>{P.usage[k] ? <span className="cc-used">opened {P.usage[k]}×</span> : null}</div>{c.level !== "full" && <Badge>{c.level}</Badge>}</div>
                    {v && <div className="metrics">{joinOf(v).slice(0, 4).map((m, i) => <div className="metric" key={i}><b>{m.value}</b><span>{m.label}</span></div>)}</div>}
                    <div className="chips sm">{s.views.map(x => <span key={x.key} className="chip hubchip" role="link" tabIndex={0} title={`Open ${x.label}`}
                      onClick={e => { e.preventDefault(); e.stopPropagation(); nav(`/consoles/${k}?v=${x.key}`); }}
                      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); nav(`/consoles/${k}?v=${x.key}`); } }}>{x.label}</span>)}</div>
                  </Link>
                );
              })}
            </div>}
          </section>
        );
      })}
      {!shown.length && <div className="glass empty">No console matches “{q}” — try a shorter word.</div>}
      {me.consoles.cctv && <section style={{ display: "grid", gap: 10 }}><div className="group-title">Cameras</div><div className="cards"><Link to="/cctv" className="card xcard hub"><div className="row"><AppIcon id="/cctv" label="CCTV" icon="camera" size={42} /><div><b>CCTV</b><small>Live cameras and movement</small></div></div></Link></div></section>}
    </div>
  );
}

const GROUP_DESC: Record<string, string> = {
  people: "Active Directory, SSO identity, passwords, and VPN access",
  security: "firewall rules, TLS certificates, posture hardening, and LAN watch",
  network: "Wi-Fi, switches, IPAM, network scanner, and Cloudflare edge",
  devices: "Windows Fleet, Android MDM, Snipe-IT assets, and PXE imaging",
  infra: "ERP servers, Linux hosts, TrueNAS storage, jobs, power, and terminal",
  platform: "local AI models, n8n workflows, Kasm workspaces, documents, print, and PBX",
};

// "3" + "of" + "3" from a card's numbers reads better as one "3 / 3"
function joinOf<T extends { value: unknown; label: string }>(v: T[]): T[] {
  const out: T[] = [];
  for (const m of v) { const last = out[out.length - 1]; if (last && /^of$/i.test(String(m.label).trim())) out[out.length - 1] = { ...last, value: `${last.value} / ${m.value}` }; else out.push(m); }
  return out;
}

// ---------------------------------------------------------------- Remote desktops (ERP)
interface Site { key: string; label: string; host: string; conn: string; apps: { key: string; label: string; alias: string }[] }
export function Erp() {
  const [d, setD] = useState<{ sites: Site[] } | null>(null), [err, setErr] = useState("");
  const { open } = useWindow();
  const load = () => { setErr(""); api.get<{ sites: Site[] }>("/api/erp/catalog").then(setD).catch(e => setErr(e.message)); };
  useEffect(() => { load(); }, []);
  return (
    <div className="page">
      <PageHeader title="Remote desktops" sub="Your ERP in the browser, or as a file for Windows Remote Desktop · each one asks for your ERP Windows password" icon="monitor" color={["#30d158", "#00a86b"]} />
      {err && <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div>}
      {!d && !err && <Skeleton cards={4} />}
      {d && (d.sites || []).length === 0 && <div className="glass empty">No ERP server is assigned to your account. Ask IT if you need one.</div>}
      <div className="erp-grid">{(d?.sites || []).map(s => (
        <section key={s.key} className="panel glass anim-in erp-site">
          <header><h2>{s.label}</h2><small>{s.conn} · {s.host}</small></header>
          <div className="cards">
            {((s.apps || []).length ? s.apps : [{ key: "", label: `${s.conn} desktop`, alias: "Full desktop" }]).map(a => (
              <div key={a.key} className="card xcard">
                <div className="row"><AppIcon id={`erp:${s.key}:${a.key || ""}`} label={`${a.label} ERP`} icon="monitor" hue="#00a86b" size={42} /><div><b>{a.label}</b><small>{a.alias}</small></div></div>
                <div className="row-flex">
                  <button className="btn sm primary" onClick={() => open(`${BASE}/api/erp/web?site=${s.key}${a.key ? `&app=${a.key}` : ""}`, a.label)}><Icon name="play" size={14} />Open in the browser</button>
                  {a.key ? <>
                    <a className="btn sm" href={`${BASE}/api/erp/rdp?site=${s.key}&app=${a.key}&variant=office`}><Icon name="download" size={14} />.rdp — office</a>
                    <a className="btn sm" href={`${BASE}/api/erp/rdp?site=${s.key}&app=${a.key}&variant=remote`}><Icon name="download" size={14} />.rdp — outside</a>
                  </> : <a className="btn sm" href={`${BASE}/api/erp/rdp?site=${s.key}`}><Icon name="download" size={14} />.rdp file</a>}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}</div>
      <div className="faint" style={{ fontSize: 12 }}>Printers, drives, USB and the clipboard work in the .rdp files. In the browser, files go through the "Transfer" drive and printing makes a PDF.</div>
    </div>
  );
}

// ---------------------------------------------------------------- Downloads: files IT shared with you, and your ERP app files
interface DFile { id: string; title: string; filename: string; description: string; category: string; size: number; uploaded?: number; builtin?: boolean; url: string }
export function Downloads() {
  const [d, setD] = useState<DFile[] | null>(null), [err, setErr] = useState(""), [q, setQ] = useState("");
  const load = () => { setErr(""); api.get<{ files: DFile[] }>("/api/erp/downloads").then(r => setD(r.files)).catch(e => setErr(e.message)); };
  useEffect(() => { load(); }, []);
  const cats: Record<string, DFile[]> = {};
  for (const f of (d || []).filter(f => !q || `${f.title} ${f.filename} ${f.description}`.toLowerCase().includes(q.toLowerCase()))) (cats[f.category || "Other"] ||= []).push(f);
  const size = (n: number) => (!n ? "" : n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
  return (
    <div className="page">
      <PageHeader title="Downloads" sub="Files IT shared with you — installers, forms, VPN profiles and your ERP apps" icon="download" color={["#ffe066", "#ff9f0a"]} />
      <div className="toolbar glass"><SearchBar className="grow" value={q} onChange={setQ} placeholder="Search downloads…" debounce={0} /></div>
      {err && <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div>}
      {!d && !err && <Skeleton cards={6} />}
      {d && d.length === 0 && <div className="glass empty">Nothing has been shared with you yet.</div>}
      {Object.entries(cats).map(([c, list]) => (
        <section key={c} style={{ display: "grid", gap: 10 }}>
          <div className="group-title">{c} <small>{list.length}</small></div>
          <div className="cards anim-stagger">
            {list.map(f => (
              <a key={f.id} className="card xcard" href={safeHref(f.url) || undefined} download>
                <div className="row"><AppIcon id={`dl:${f.id}`} label={`${f.title} ${f.filename}`} icon={c === "Remote desktop" ? "monitor" : "download"} hue="#f59e0b" size={42} />
                  <div style={{ minWidth: 0, flex: 1 }}><b>{f.title}</b><small>{f.description}</small></div></div>
                <div className="chips sm"><Badge>{f.filename}</Badge>{f.size > 0 && <Badge>{size(f.size)}</Badge>}{f.builtin && <Badge tone="info">made for you</Badge>}</div>
              </a>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}


// Task Manager (dash-taskmgr) as a page of the app: same header, back and close, the app's theme; the app itself is the original one
