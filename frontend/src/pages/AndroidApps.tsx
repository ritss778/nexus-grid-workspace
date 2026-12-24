// Android apps on this phone/tablet (only inside the KILO-Workspace app): the installed apps the device policy allows, in the dashboard's own look.
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { PageHeader, Skeleton } from "../components/ui";
import { inLauncher, inPlainApp, launcher, levelOf, type DeviceApp, type LauncherInfo, type RequiredApp } from "../lib/launcher";
import { useApp } from "../store";

export default function AndroidApps() {
  const { toast } = useApp();
  const [apps, setApps] = useState<DeviceApp[] | null>(null);
  const [req, setReq] = useState<RequiredApp[]>([]);
  const [info, setInfo] = useState<LauncherInfo | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const load = () => {
    launcher<{ apps: DeviceApp[]; required: RequiredApp[] }>("apps").then(d => { setApps(Array.isArray(d.apps) ? d.apps : []); setReq(Array.isArray(d.required) ? d.required : []); }).catch(e => setErr((e as Error).message));
    launcher<LauncherInfo>("info").then(setInfo).catch(() => undefined);
  };
  useEffect(() => {
    if (!inLauncher() || inPlainApp()) return;
    load();
    const on = (e: Event) => { if ((e as CustomEvent).detail?.event === "apps-changed") load(); };
    window.addEventListener("nexus-launcher", on);
    return () => window.removeEventListener("nexus-launcher", on);
  }, []); // eslint-disable-line
  const shown = useMemo(() => (apps || []).filter(a => a.state !== "hide" && a.state !== "remove" && (!q || a.label.toLowerCase().includes(q.toLowerCase()))), [apps, q]);
  const removeAsked = (apps || []).filter(a => a.state === "remove");
  const missing = req.filter(r => !r.installed);

  if (!inLauncher() || inPlainApp()) return (
    <div className="page"><PageHeader title="Android apps" icon="smartphone" />
      <div className="glass empty" style={{ padding: 28, textAlign: "center" }}>This page shows the apps on a company phone or tablet that runs the <b>NEXUS-GRID launcher</b>.</div></div>
  );
  const pageLevel = levelOf(info?.controls, "apps_page");
  const canRequest = levelOf(info?.controls, "app_requests") !== "hide";
  if (pageLevel === "hide") return (
    <div className="page"><PageHeader title="Android apps" icon="smartphone" />
      <div className="glass empty" style={{ padding: 28, textAlign: "center" }}>The apps list is not available on this device (set by IT).</div></div>
  );
  const open = (a: DeviceApp) => {
    if (pageLevel === "view") { toast("Apps can only be viewed on this device (set by IT)."); return; }
    if (a.state === "block") { toast(`${a.label} is blocked on this device by IT.`); return; }
    launcher("open", { pkg: a.pkg }).catch(e => toast((e as Error).message));
  };
  return (
    <div className="page">
      <PageHeader title="Android apps" icon="smartphone" color={["#34c759", "#0a84ff"]}
        sub={info ? `${info.label || info.model} · NEXUS-GRID ${info.version}${info.headwind ? " · Headwind MDM" : info.deviceOwner ? " · managed" : ""}${info.tracking ? " · location shared with IT" : ""}` : "Apps on this device"}
        actions={<>
          <button className="btn sm" onClick={() => launcher("control").catch(() => undefined)}><Icon name="settings" size={14} />Quick settings</button>
          <button className="btn sm" onClick={() => launcher("exit").catch(() => undefined)}><Icon name="leave" size={14} />Exit launcher</button>
        </>} />
      {canRequest && (missing.length > 0 || removeAsked.length > 0) && (
        <section className="panel glass" style={{ marginBottom: 14 }}>
          <header><h2>Requested by IT</h2></header>
          <div className="chips">
            {missing.map(r => <button key={r.pkg} className="btn sm" onClick={() => launcher("install", { pkg: r.pkg, url: r.url || "" }).catch(e => toast((e as Error).message))}><Icon name="download" size={14} />Install {r.name || r.pkg}</button>)}
            {removeAsked.map(a => <button key={a.pkg} className="btn sm" onClick={() => launcher("uninstall", { pkg: a.pkg }).catch(e => toast((e as Error).message))}><Icon name="trash" size={14} />Remove {a.label}</button>)}
          </div>
        </section>
      )}
      <div style={{ marginBottom: 14 }}><SearchBar value={q} onChange={setQ} placeholder="Search apps…" debounce={0} /></div>
      {err && <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div>}
      {!apps && !err ? <Skeleton cards={8} /> : (
        <div className="aa-grid">
          {shown.map(a => (
            <div key={a.pkg} className="aa-card">
              <button type="button" className={"aa-app glass" + (a.state === "block" ? " blocked" : "")} onClick={() => open(a)}
                onContextMenu={e => { e.preventDefault(); launcher("details", { pkg: a.pkg }).catch(() => undefined); }} title={a.state === "block" ? "Blocked by IT" : a.label}>
                {a.icon ? <img src={a.icon} alt="" width={52} height={52} loading="lazy" decoding="async" /> : <span className="aa-ph"><Icon name="smartphone" size={24} /></span>}
                <span className="aa-l">{a.label}</span>
                {a.state === "block" && <span className="aa-lock"><Icon name="lock" size={12} /></span>}
              </button>
              <button type="button" className="aa-more" aria-label={`App details for ${a.label}`} title="App info"
                onClick={() => launcher("details", { pkg: a.pkg }).catch(() => undefined)}>⋯</button>
            </div>
          ))}
          {apps && !shown.length && <div className="faint">No apps match.</div>}
        </div>
      )}
    </div>
  );
}
