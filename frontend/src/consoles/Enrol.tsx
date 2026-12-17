// Device enrolment — Windows (Fleet + Windows MDM + MeshCentral agent), Android (Headwind QR codes) and VPN (Headscale keys).
import { useEffect, useState } from "react";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton } from "../components/ui";
import { useApp } from "../store";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
const viaHome = (u: string) => u;   // MeshCentral links are shown as configured

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const { toast } = useApp();
  return <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(text).then(() => toast("Copied")).catch(() => toast("Copy failed — select the text instead")); }}><Icon name="copy" size={14} />{label}</button>;
}
function Steps({ items }: { items: React.ReactNode[] }) {
  return <ol className="en-steps">{items.map((x, i) => <li key={i}><span>{i + 1}</span><div>{x}</div></li>)}</ol>;
}

export default function Enrol({ kind, call, level }: { kind: "windows" | "android" | "vpn"; call: Call; level: string }) {
  if (kind === "android") return <AndroidEnrol call={call} />;
  if (kind === "vpn") return <VpnEnrol call={call} level={level} />;
  return <WindowsEnrol call={call} />;
}

function WindowsEnrol({ call }: { call: Call }) {
  const [e, setE] = useState<Item | null>(null), [groups, setGroups] = useState<Item[]>([]), [devs, setDevs] = useState<Item[]>([]), [err, setErr] = useState("");
  const [show, setShow] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    setErr("");
    call<Item>("GET", "list?kind=enroll").then(setE).catch(x => setErr(x.message));
    call<Item>("GET", "mesh/groups").then(async g => {
      const gs = (Array.isArray(g) ? g : g.groups || []) as Item[];
      setGroups(await Promise.all(gs.map(x => call<Item>("GET", `list?kind=mesh_agent&group=${encodeURIComponent(x.id)}`).then(a => ({ ...x, ...a })).catch(() => x))));
    }).catch(() => undefined);
    call<Item>("GET", "devices").then(d => setDevs((d.devices || d) as Item[])).catch(() => undefined);
  }, [call, n]);
  if (err) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setN(x => x + 1)}>Retry</button></div>;
  if (!e) return <Skeleton cards={4} />;
  const secret = (e.secrets?.[0] || {}).secret || "";
  const cmd = `fleetctl package --type=msi --fleet-desktop --enable-scripts --fleet-url=${e.fleet_url} --enroll-secret=${secret}`;
  const noMesh = devs.filter(d => d.fleet && !d.mesh), noFleet = devs.filter(d => d.mesh && !d.fleet);
  return (
    <div className="en-grid anim-stagger">
      <section className="panel glass en-card">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#64d2ff,#0a84ff)" }}><Icon name="shield-check" size={20} /></span><div><h2>Fleet agent</h2><small>Inventory, scripts, policies, vulnerabilities</small></div></header>
        <Steps items={[<>On any PC with <b>fleetctl</b>, build the installer:</>, <pre className="code">fleetctl package --type=msi --fleet-desktop --enable-scripts ^{"\n"}  --fleet-url={e.fleet_url} ^{"\n"}  --enroll-secret={show ? secret : "••••••••••••••••"}</pre>,
          <>Deploy the MSI by Group Policy, by hand, or with Fleet itself. The PC appears under <b>Devices</b> within a few minutes.</>]} />
        <div className="row-flex"><button className="btn sm" onClick={() => setShow(s => !s)}><Icon name="eye" size={14} />{show ? "Hide" : "Show"} secret</button><Copy text={cmd} label="Copy command" />{(e.secrets || []).length > 1 && <span className="faint">{e.secrets.length} enrol secrets</span>}</div>
      </section>
      <section className="panel glass en-card">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#5cf08a,#00b37e)" }}><Icon name="laptop" size={20} /></span><div><h2>Windows MDM</h2><small>Free, built into Windows — needs the Fleet agent first</small></div></header>
        <Steps items={[<>On the PC open <b>Settings → Accounts → Access work or school</b>.</>, <>Choose <b>Enroll only in device management</b>.</>, <>Server address:<pre className="code">{e.mdm_url}</pre></>]} />
        <Copy text={e.mdm_url} label="Copy server address" />
      </section>
      {groups.map(g => (
        <section key={g.id} className="panel glass en-card">
          <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#5ef0e0,#0a9fd8)" }}><Icon name="monitor" size={20} /></span><div><h2>Remote control agent · {g.name}</h2><small>MeshCentral — remote desktop, terminal, files</small></div></header>
          <Steps items={[<>Download the agent on the PC.</>, <>Run it <b>as administrator</b> and choose Install.</>, <>It joins the <b>{g.name}</b> group and shows as <i>Remote ready</i>.</>]} />
          {g.windows_x64 ? <div className="row-flex"><a className="btn sm primary" href={viaHome(g.windows_x64)}><Icon name="download" size={14} />Windows 64-bit</a><a className="btn sm" href={viaHome(g.windows_x86)}><Icon name="download" size={14} />32-bit</a><Copy text={viaHome(g.windows_x64)} label="Copy link" /></div> : <span className="faint">Agent links unavailable.</span>}
        </section>
      ))}
      <section className="panel glass en-card">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#ff9f0a,#ff453a)" }}><Icon name="circle-alert" size={20} /></span><div><h2>Missing an agent</h2><small>Matched by computer name</small></div></header>
        <h4>No remote-control agent · {noMesh.length}</h4>
        <div className="chips">{noMesh.map(d => <Badge key={d.key || d.name} tone={d.online ? "ok" : ""}>{d.name}</Badge>)}{!noMesh.length && <span className="faint">Every Fleet PC has it.</span>}</div>
        {noMesh.length > 0 && <small className="faint">Tip: Devices → select these PCs → Run script → <b>install-meshagent.ps1</b>.</small>}
        <h4>No Fleet agent · {noFleet.length}</h4>
        <div className="chips">{noFleet.map(d => <Badge key={d.key || d.name} tone={d.online ? "ok" : ""}>{d.name}</Badge>)}{!noFleet.length && <span className="faint">Every MeshCentral PC has it.</span>}</div>
      </section>
    </div>
  );
}

// Headwind's QR address is often plain http on the office network: show it through the app instead
const qrSrc = (u: string) => { const m = String(u || "").match(/\/rest\/public\/qr\/([A-Za-z0-9]+)/); return m ? `/app/api/live/mdm-qr/${m[1]}` : u; };

function AndroidEnrol({ call }: { call: Call }) {
  const [c, setC] = useState<Item[] | null>(null), [err, setErr] = useState(""), [big, setBig] = useState<Item | null>(null), [n, setN] = useState(0);
  useEffect(() => { setErr(""); call<Item>("GET", "configs").then(r => setC(r.configs || [])).catch(x => setErr(x.message)); }, [call, n]);
  if (err) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setN(x => x + 1)}>Retry</button></div>;
  if (!c) return <Skeleton cards={3} />;
  const qr = c.filter(x => x.qr);
  return (
    <>
      <section className="panel glass en-card anim-in">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#d4ff5a,#32d74b)" }}><Icon name="smartphone" size={20} /></span><div><h2>Enrol a tablet or phone</h2><small>Headwind MDM — the device becomes fully managed (device owner)</small></div></header>
        <Steps items={[<>Optional: add the device first (Devices → <b>Add device</b>) to choose its name. Otherwise it registers with its own ID.</>,
          <><b>Factory-reset</b> the device. On the first welcome screen, <b>tap six times</b> on the same spot to open the QR scanner.</>,
          <>Connect to Wi-Fi when asked, then scan the QR code of the configuration it should get (below).</>,
          <>The device downloads the NEXUS-GRID launcher and shows under <b>Devices</b> within a few minutes. Messages, sync, location and configuration changes work from then on.</>]} />
      </section>
      <div className="en-grid anim-stagger">
        {qr.map(x => (
          <section key={x.id} className="panel glass en-card en-qr">
            <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#5cf08a,#00a86b)" }}><Icon name="qr" size={20} /></span><div><h2>{x.name}</h2><small>{x.devices ?? 0} device(s) · {[x.kioskMode && "kiosk", x.gps && "GPS", x.autoUpdate && "auto-update"].filter(Boolean).join(" · ") || x.description}</small></div></header>
            <button className="qrbox" onClick={() => setBig(x)} title="Show large"><img src={qrSrc(x.qr)} alt={`QR code for ${x.name}`} loading="lazy" onError={e => { (e.target as HTMLImageElement).replaceWith(Object.assign(document.createElement("span"), { className: "faint", textContent: "The QR code needs the office network — open the link instead." })); }} /></button>
            <div className="row-flex"><button className="btn sm primary" onClick={() => setBig(x)}><Icon name="maximize" size={14} />Full screen</button><Copy text={x.qr} label="Copy link" /></div>
          </section>
        ))}
        {!qr.length && <div className="glass empty">No configuration has an enrolment QR code yet. Create one in the Headwind web console (Overview → Open the original web console).</div>}
      </div>
      {big && <Modal title={big.name} onClose={() => setBig(null)} width={460} footer={<button className="btn" onClick={() => setBig(null)}><Icon name="x" size={14} />Close</button>}><div className="en-big"><img src={qrSrc(big.qr)} alt={`QR code for ${big.name}`} /><p className="faint">Factory-reset → tap the welcome screen six times → scan.</p></div></Modal>}
    </>
  );
}

function VpnEnrol({ call, level }: { call: Call; level: string }) {
  const { toast } = useApp();
  const [users, setUsers] = useState<Item[] | null>(null), [server, setServer] = useState("https://vpn.example.com"), [err, setErr] = useState("");
  const [uid, setUid] = useState(""), [days, setDays] = useState(7), [reusable, setReusable] = useState(false), [ephemeral, setEphemeral] = useState(false), [tags, setTags] = useState("");
  const [key, setKey] = useState<Item | null>(null), [busy, setBusy] = useState(false), [os, setOs] = useState("windows"), [n, setN] = useState(0);
  useEffect(() => {
    setErr("");
    call<Item>("GET", "users").then(r => { setUsers(r.users || []); if (r.users?.[0]) setUid(String(r.users[0].id)); }).catch(x => setErr(x.message));
    call<Item>("GET", "overview").then(r => r.server && setServer(r.server)).catch(() => undefined);
  }, [call, n]);
  if (err) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => setN(x => x + 1)}>Retry</button></div>;
  if (!users) return <Skeleton cards={3} />;
  const can = level === "modify" || level === "full";
  const make = async () => {
    setBusy(true);
    try { const r = await call<Item>("POST", "key/add", { user_id: uid, days, reusable, ephemeral, tags: tags.split(/[\s,]+/).filter(Boolean) }); setKey(r); toast("Enrolment key created"); }
    catch (x) { toast((x as Error).message); } finally { setBusy(false); }
  };
  const k = key?.key || "<key>";
  const CMD: Record<string, [string, React.ReactNode[]]> = {
    windows: [`tailscale up --login-server ${server} --authkey ${k}`, [<>Install <b>Tailscale</b> for Windows from tailscale.com/download.</>, <>Open <b>PowerShell as administrator</b> and run the command below.</>, <>The PC appears under <b>Machines</b>.</>]],
    linux: [`curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --login-server ${server} --authkey ${k}`, [<>Run on the server or PC as a user with sudo.</>, <>It appears under <b>Machines</b>.</>]],
    android: [`${server}`, [<>Install <b>Tailscale</b> from the Play Store.</>, <>Open it → ⋮ → <b>Change server</b> → enter the address below.</>, <>Sign in with the key when asked, or approve the device here.</>]],
    mac: [`tailscale up --login-server ${server} --authkey ${k}`, [<>Install Tailscale (standalone, not App Store) and open Terminal.</>, <>Run the command below.</>]],
  };
  return (
    <div className="en-grid anim-stagger">
      <section className="panel glass en-card">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#5e5ce6,#bf5af2)" }}><Icon name="key" size={20} /></span><div><h2>1 · Create an enrolment key</h2><small>Headscale pre-auth key — the device joins without a sign-in</small></div></header>
        {!can ? <div className="faint">You have read access — ask an admin for a key.</div> : <div className="en-form">
          <label>For user<select className="input" value={uid} onChange={e => setUid(e.target.value)}>{users.map(u => <option key={u.id} value={u.id}>{u.display || u.name} · {u.nodes} machine(s)</option>)}</select></label>
          <label>Valid for<select className="input" value={days} onChange={e => setDays(+e.target.value)}>{[1, 7, 30, 90, 365].map(d => <option key={d} value={d}>{d} day{d > 1 ? "s" : ""}</option>)}</select></label>
          <label>Tags<input className="input" placeholder="e.g. server, reception" value={tags} onChange={e => setTags(e.target.value)} /></label>
          <label className="sw"><input type="checkbox" checked={reusable} onChange={e => setReusable(e.target.checked)} /><i />Reusable (many devices)</label>
          <label className="sw"><input type="checkbox" checked={ephemeral} onChange={e => setEphemeral(e.target.checked)} /><i />Ephemeral (removed when offline)</label>
          <button className="btn primary" disabled={!uid || busy} onClick={make}><Icon name="plus" size={14} />{busy ? "Creating…" : "Create key"}</button>
        </div>}
        {key && <div className="en-key"><b>Key — shown once</b><pre className="code">{key.key}</pre><div className="row-flex"><Copy text={key.key} label="Copy key" /><span className="faint">expires {new Date(key.expiry).toLocaleDateString()}</span></div></div>}
      </section>
      <section className="panel glass en-card">
        <header><span className="en-ic" style={{ background: "linear-gradient(135deg,#64d2ff,#5e5ce6)" }}><Icon name="network" size={20} /></span><div><h2>2 · Connect the device</h2><small>Server {server}</small></div></header>
        <div className="seg" style={{ marginBottom: 10 }}>{[["windows", "Windows"], ["android", "Android"], ["linux", "Linux"], ["mac", "macOS"]].map(([v, l]) => <button key={v} className={os === v ? "on" : ""} onClick={() => setOs(v)}>{l}</button>)}</div>
        <Steps items={CMD[os][1]} />
        <pre className="code">{CMD[os][0]}</pre>
        <Copy text={CMD[os][0]} label="Copy" />
        {!key && os !== "android" && <small className="faint">Create a key first — it fills in the command.</small>}
      </section>
    </div>
  );
}
