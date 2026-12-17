import AppIcon from "../icons/AppIcon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, BASE, inApp, svc } from "../api";
import { ago, Icon } from "../components/bits";
import { Badge, Modal, PageHeader, Skeleton, useDialogFocus, useWindow } from "../components/ui";
import { CONSOLE_GROUPS, SPECS } from "../consoles/specs";
import { useApp, usePoll } from "../store";
import { safeHref } from "../lib/safe";
import { LiquidHeart, SearchExpand } from "../motion";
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
  const P = useCCPrefs(), findRef = useRef<HTMLInputElement>(null);
  const shown = consoles.filter(([k]) => match(k) && (cat === "all" || q || SPECS[k].group === cat))
    .sort((a, b) => (P.sort === "az" ? SPECS[a[0]].title.localeCompare(SPECS[b[0]].title) : P.sort === "used" ? (P.usage[b[0]] || 0) - (P.usage[a[0]] || 0) : 0));
  useEffect(() => {   // "/" jumps to search, 1-9 opens a pinned console
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") { e.preventDefault(); findRef.current?.focus(); }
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
        actions={
          <SearchExpand
            inputRef={findRef}
            value={q}
            onChange={setQ}
            placeholder="Find a console or view…"
            ariaLabel="Find a console or view"
            hint="/"
            onSubmit={() => { if (shown[0]) nav(`/consoles/${shown[0][0]}`); }}
            onEscape={() => { if (q) setQ(""); else findRef.current?.blur(); }}
          />
        } />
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

// ---------------------------------------------------------------- CCTV: live grid + movement
interface Cam { ch: number; name: string }
interface Ev { id: string; ch: number; name: string; start: number; hits: number; armed: boolean }

function CamTile({
  cam,
  index,
  live,
  paused,
  onOpen,
}: {
  cam: Cam;
  index: number;
  live: boolean;
  paused: boolean;
  onOpen: (c: Cam) => void;
}) {
  const [armed, setArmed] = useState(index < 4);
  const [status, setStatus] = useState<"loading" | "ok" | "err">("loading");
  const [nonce, setNonce] = useState(() => Date.now());
  const retryRef = useRef(0);
  const errTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(errTimer.current), []);

  // Stagger stream start so the NVR & mobile browser aren't slammed with all channels in 1ms
  useEffect(() => {
    if (!live) {
      window.clearTimeout(errTimer.current);
      setArmed(false);
      return;
    }
    const t = window.setTimeout(() => {
      setArmed(true);
      setStatus("loading");
      setNonce(Date.now());
    }, Math.min(index * 90, 900));
    return () => clearTimeout(t);
  }, [live, index]);

  // Low-data mode: refresh static snapshots every 4 seconds when visible
  useEffect(() => {
    if (live || paused) return;
    const t = window.setInterval(() => setNonce(Date.now()), 4000);
    return () => clearInterval(t);
  }, [live, paused]);

  // Safety timeout: if initial frame stalls > 9s, trigger a fresh cache-busted reconnect
  useEffect(() => {
    if (!armed || status === "ok") return;
    const t = window.setTimeout(() => {
      if (retryRef.current < 3) {
        retryRef.current++;
        setNonce(Date.now());
      } else {
        setStatus("err");
      }
    }, 9000);
    return () => clearTimeout(t);
  }, [armed, status, nonce]);

  return (
    <button type="button" className={`cam live st-${status}`} onClick={() => onOpen(cam)}>
      {armed ? (
        <img
          key={nonce}
          src={svc("cctv", `mjpeg/${cam.ch}?q=sub&t=${nonce}`)}
          alt={cam.name}
          loading="lazy"
          decoding="async"
          onLoad={() => {
            retryRef.current = 0;
            window.clearTimeout(errTimer.current);
            setStatus("ok");
          }}
          onError={() => {
            setStatus("err");
            window.clearTimeout(errTimer.current);
            errTimer.current = window.setTimeout(() => {
              retryRef.current++;
              setNonce(Date.now());
            }, Math.min(10000, 2000 * retryRef.current || 2000));
          }}
        />
      ) : (
        <img src={svc("cctv", `snap/${cam.ch}?t=${nonce}`)} alt={cam.name} loading="lazy" decoding="async" />
      )}
      {armed && status !== "ok" && (
        <span className="cam-wait">
          {status === "err" ? "Reconnecting…" : "Connecting…"}
        </span>
      )}
      <div className="lbl">
        <b>{cam.name}</b>
        <small>
          <span className={`livedot ${status === "ok" || !live ? "ok" : ""}`} />
          {live ? (status === "ok" ? `live · ch ${cam.ch}` : `ch ${cam.ch}`) : paused ? `paused · ch ${cam.ch}` : `snap · ch ${cam.ch}`}
        </small>
      </div>
    </button>
  );
}

export function Cctv() {
  const [cams, setCams] = useState<Cam[] | null>(null);
  const [cols, setCols] = useState(() => (typeof window !== "undefined" && window.innerWidth < 760 ? 2 : 3));
  const [gridMode, setGridMode] = useState<"live" | "snap">("live");
  const [big, setBig] = useState<Cam | null>(null);
  const [qual, setQual] = useState<"sub" | "main">(() =>
    typeof window !== "undefined" && window.innerWidth < 860 ? "sub" : "main"
  );
  const [zoomStatus, setZoomStatus] = useState<"loading" | "ok" | "err">("loading");
  const [zoomNonce, setZoomNonce] = useState(() => Date.now());
  const zoomErrTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(zoomErrTimer.current), [big]);
  const [canRename, setCanRename] = useState(false);
  const [ren, setRen] = useState<Record<string, string> | null>(null);
  const [renBusy, setRenBusy] = useState(false);
  const [camErr, setCamErr] = useState("");
  const zoomRef = useRef<HTMLDivElement>(null);
  const closeZoom = useCallback(() => setBig(null), []);
  useDialogFocus(zoomRef, closeZoom, !!big);
  const { toast } = useApp();
  const ev = usePoll<{ events: Ev[] }>("/api/live/cctv/events", 20000).data?.events || [];
  const loadCams = () => {
    setCamErr("");
    return api
      .get<{ cameras: Cam[]; can_rename?: boolean }>("/api/live/cctv/cameras")
      .then(d => {
        setCams(d.cameras);
        setCanRename(!!d.can_rename);
      })
      .catch((e: Error) => { setCamErr(e.message || "Could not load cameras"); setCams([]); });
  };
  useEffect(() => {
    loadCams();
  }, []); // eslint-disable-line

  // Pause background streams when tab is hidden, or while HD zoom / rename modal is open
  const [vis, setVis] = useState(!document.hidden);
  useEffect(() => {
    const f = () => setVis(!document.hidden);
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);

  const openCam = (c: Cam) => {
    setBig(c);
    setZoomStatus("loading");
    setZoomNonce(Date.now());
  };

  const stepCam = (delta: number) => {
    if (!cams?.length || !big) return;
    const i = cams.findIndex(c => c.ch === big.ch);
    const next = cams[(i + delta + cams.length) % cams.length];
    if (next) openCam(next);
  };

  // Auto-recover if HD stream stalls > 10s (fall back once to Fast SD or cache-bust retry)
  useEffect(() => {
    if (!big || zoomStatus === "ok") return;
    const t = window.setTimeout(() => {
      if (qual === "main") {
        setQual("sub");
        setZoomNonce(Date.now());
        toast("HD stream timed out — switched to Fast SD");
      } else {
        setZoomNonce(Date.now());
      }
    }, 10000);
    return () => clearTimeout(t);
  }, [big, qual, zoomStatus, zoomNonce, toast]);

  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") stepCam(-1);
      else if (e.key === "ArrowRight") stepCam(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [big, cams]);

  const gridLive = vis && gridMode === "live" && !big && !ren;

  return (
    <div className="page">
      <PageHeader
        title="CCTV"
        sub="TVT NVR · click any camera to open live view · after-hours movement appears below"
        icon="camera"
        color={["#ff6ad5", "#bf5af2"]}
        actions={
          <div className="row-flex" style={{ flexWrap: "wrap" }}>
            <div className="seg" title="Stream mode">
              <button type="button" className={gridMode === "live" ? "on" : ""} onClick={() => setGridMode("live")}>Live</button>
              <button type="button" className={gridMode === "snap" ? "on" : ""} onClick={() => setGridMode("snap")}>Low-data</button>
            </div>
            <div className="seg">
              {[2, 3, 4].map(n => (
                <button key={n} type="button" className={cols === n ? "on" : ""} onClick={() => setCols(n)}>{n}×</button>
              ))}
            </div>
            {canRename && cams && (
              <button type="button" className="btn sm" onClick={() => setRen(Object.fromEntries(cams.map(c => [String(c.ch), c.name])))}>
                <Icon name="pencil" size={14} /> Rename
              </button>
            )}
            <a className="btn sm" href="/cctv/" target="_blank" rel="noopener noreferrer" title="Open full-screen TV wall">
              <Icon name="external" size={14} /> TV Wall
            </a>
          </div>
        }
      />

      {ren && cams && (
        <Modal
          title="Camera names"
          onClose={() => setRen(null)}
          width={560}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRen(null)}>Cancel</button>
              <button
                type="button"
                className="btn primary"
                disabled={renBusy}
                onClick={async () => {
                  if (renBusy) return;
                  setRenBusy(true);
                  try {
                    await api.put("/api/live/cctv/names", { names: ren });
                    toast("Camera names saved");
                    setRen(null);
                    loadCams();
                  } catch (e) {
                    toast((e as Error).message);
                  } finally {
                    setRenBusy(false);
                  }
                }}
              >
                {renBusy ? "Saving…" : "Save"}
              </button>
            </>
          }
        >
          <p className="faint" style={{ marginTop: 0 }}>Shown everywhere in the dashboard. Leave empty to use the recorder's default name.</p>
          <div style={{ display: "grid", gap: 8 }}>
            {cams.map(c => (
              <div key={c.ch} className="row-flex" style={{ flexWrap: "nowrap" }}>
                <img src={svc("cctv", `snap/${c.ch}`)} alt="" width={96} height={54} loading="lazy" decoding="async" style={{ width: 96, height: 54, objectFit: "cover", borderRadius: 10, background: "#000", flex: "none" }} />
                <span className="chip2" style={{ flex: "none" }}>ch {c.ch}</span>
                <input className="input" style={{ flex: 1 }} value={ren[String(c.ch)] ?? ""} placeholder={(c as Cam & { nvr_name?: string }).nvr_name} onChange={e => setRen({ ...ren, [String(c.ch)]: e.target.value })} />
              </div>
            ))}
          </div>
        </Modal>
      )}

      {camErr ? (
        <div className="glass empty err"><p>{camErr}</p><button className="btn sm" onClick={loadCams}>Retry</button></div>
      ) : !cams ? (
        <Skeleton cards={6} />
      ) : (
        <div className="camgrid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {cams.map((c, idx) => (
            <CamTile key={c.ch} cam={c} index={idx} live={gridLive} paused={!vis || !!big || !!ren} onOpen={openCam} />
          ))}
        </div>
      )}

      <section className="panel glass">
        <header><h2>Movement · last 24 h</h2><small>{ev.length} events</small></header>
        <div className="cams">
          {ev.slice(0, 24).map(e => (
            <div key={e.id} className="cam">
              <img loading="lazy" decoding="async" src={svc("cctv", `event/${e.id}.jpg`)} alt="" />
              <div className="lbl"><b>{e.name}</b><small>{ago(e.start)} · {e.hits}×{e.armed ? " · after hours" : ""}</small></div>
            </div>
          ))}
        </div>
      </section>

      {big && (
        <div className="scrim center cctv-scrim" onClick={closeZoom}>
          <div ref={zoomRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={big.name} className="window glass cctv-win" onClick={e => e.stopPropagation()}>
            <header className="window-h">
              <button type="button" className="ib" onClick={closeZoom} title="Back" aria-label="Back"><Icon name="arrow-left" /></button>
              <b className="window-t">{big.name}</b>
              <div className="seg sm" style={{ marginLeft: 4 }}>
                <button
                  type="button"
                  className={qual === "sub" ? "on" : ""}
                  onClick={() => {
                    setQual("sub");
                    setZoomStatus("loading");
                    setZoomNonce(Date.now());
                  }}
                >
                  SD
                </button>
                <button
                  type="button"
                  className={qual === "main" ? "on" : ""}
                  onClick={() => {
                    setQual("main");
                    setZoomStatus("loading");
                    setZoomNonce(Date.now());
                  }}
                >
                  HD
                </button>
              </div>
              <span className="spacer" />
              <button type="button" className="ib sm" onClick={() => stepCam(-1)} title="Previous camera (←)" aria-label="Previous camera"><Icon name="chevron-left" /></button>
              <button type="button" className="ib sm" onClick={() => stepCam(1)} title="Next camera (→)" aria-label="Next camera"><Icon name="chevron" /></button>
              <button
                type="button"
                className="ib sm"
                onClick={() => {
                  setZoomStatus("loading");
                  setZoomNonce(Date.now());
                }}
                title="Reload stream"
                aria-label="Reload stream"
              >
                <Icon name="refresh" />
              </button>
              <button type="button" className="ib sm" onClick={closeZoom} title="Close (Esc)" aria-label="Close"><Icon name="x" /></button>
            </header>
            <div className="cctv-stage">
              {/* Instant snapshot poster behind live stream so screen is never blank */}
              <img className="cctv-poster" src={svc("cctv", `snap/${big.ch}`)} alt="" decoding="async" />
              <img
                key={`${big.ch}-${qual}-${zoomNonce}`}
                className={`cctv-live ${zoomStatus === "ok" ? "ready" : ""}`}
                src={svc("cctv", `mjpeg/${big.ch}?q=${qual}&t=${zoomNonce}`)}
                alt={big.name}
                decoding="async"
                onLoad={() => { window.clearTimeout(zoomErrTimer.current); setZoomStatus("ok"); }}
                onError={() => {
                  setZoomStatus("err");
                  window.clearTimeout(zoomErrTimer.current);
                  zoomErrTimer.current = window.setTimeout(() => setZoomNonce(Date.now()), 2000);
                }}
              />
              {zoomStatus !== "ok" && (
                <div className="cctv-badge">
                  {zoomStatus === "err" ? "Reconnecting live feed…" : `Connecting ${qual === "main" ? "HD" : "SD"} live feed…`}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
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
      <div className="toolbar glass"><div className="search2"><Icon name="search" size={15} /><input placeholder="Search downloads…" value={q} onChange={e => setQ(e.target.value)} /></div></div>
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
