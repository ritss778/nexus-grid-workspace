// Windows MDM → Run scripts: write PowerShell or batch (cmd), or pick one from the library (ready-made, the team's saved
// scripts, Fleet's script library), choose any number of PCs, and run it.
//   Instant  — MeshCentral, online PCs only, output back in seconds (PowerShell or batch)
//   Queued   — Fleet, PowerShell; waits for PCs that are offline and keeps the result
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton, uiConfirm } from "../components/ui";
import { ProgressButton } from "../motion";
import { useApp } from "../store";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
type Lang = "powershell" | "batch";
interface Snip { id: string; name: string; lang: Lang; code: string; note?: string; by?: string; at?: number; builtin?: boolean; fleet?: number }
interface Res { name: string; key: string; state: "running" | "ok" | "err" | "queued"; out?: string; code?: number | null; via: string; exec?: string }

const T = (name: string, lang: Lang, code: string, note: string): Snip => ({ id: "t:" + name, name, lang, code, note, builtin: true });
export const TEMPLATES: Snip[] = [
  T("Install Grandstream Wave Desktop", "powershell", "# Grandstream Wave Desktop — silent install for every user on this PC.\n# Downloads the official MSI from Grandstream (fw.gdms.cloud), checks it is signed by Grandstream Networks, Inc., then installs.\n$ErrorActionPreference = 'Stop'\n$ver = '1.35.8'                                   # latest from fw.gdms.cloud/wave/download — change here to roll out a newer one\n$major = $ver.Split('.')[1]\nif ([Environment]::Is64BitOperatingSystem) { $url = \"https://fw.gdms.cloud/wave/desktop/download/ucm/1.0.$major.x/win64/Wave-$ver-win-x64.msi\" }\nelse { $url = \"https://fw.gdms.cloud/wave/desktop/download/ucm/1.0.$major.x/win/Wave-$ver-win-x86.msi\" }\n$have = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue |\n  Where-Object { $_.DisplayName -like 'Wave*' -and $_.Publisher -like 'Grandstream*' } | Select-Object -First 1\nif ($have -and [version]$have.DisplayVersion -ge [version]$ver) { \"Grandstream Wave $($have.DisplayVersion) is already installed - nothing to do.\"; exit 0 }\n[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12\n$msi = Join-Path $env:TEMP \"Wave-$ver.msi\"\n\"Downloading $url\"\n$ProgressPreference = 'SilentlyContinue'\nInvoke-WebRequest -Uri $url -OutFile $msi -UseBasicParsing\n$sig = Get-AuthenticodeSignature $msi\nif ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike '*Grandstream Networks*') {\n  Remove-Item $msi -Force; throw \"Signature check failed ($($sig.Status); $($sig.SignerCertificate.Subject)) - not installing.\" }\n\"Signature OK: $($sig.SignerCertificate.Subject)\"\n$log = Join-Path $env:TEMP \"Wave-$ver-install.log\"\n$p = Start-Process msiexec.exe -ArgumentList \"/i `\"$msi`\" /qn /norestart ALLUSERS=1 /l*v `\"$log`\"\" -Wait -PassThru\nRemove-Item $msi -Force -ErrorAction SilentlyContinue\nif ($p.ExitCode -in 0, 3010) { \"Grandstream Wave $ver installed (exit $($p.ExitCode)). People sign in with their extension and Wave password.\" }\nelse { \"Install failed - msiexec exit $($p.ExitCode). Log: $log\"; exit $p.ExitCode }", "Softphone & chat for the UCM — official signed MSI, silent, all users"),
  T("Uninstall Grandstream Wave Desktop", "powershell", "# Grandstream Wave Desktop — remove it from this PC (all users).\n$apps = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue |\n  Where-Object { $_.DisplayName -like 'Wave*' -and $_.Publisher -like 'Grandstream*' }\nif (-not $apps) { \"Grandstream Wave isn't installed.\"; exit 0 }\nforeach ($a in $apps) {\n  Get-Process -Name 'Wave*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue\n  if ($a.PSChildName -match '^\\{') { $p = Start-Process msiexec.exe -ArgumentList \"/x $($a.PSChildName) /qn /norestart\" -Wait -PassThru; \"Removed $($a.DisplayName) $($a.DisplayVersion) (exit $($p.ExitCode))\" }\n  else { \"$($a.DisplayName): not an MSI install - uninstall string: $($a.UninstallString)\" }\n}", "Removes Wave Desktop"),
  T("Who is signed in", "powershell", "query user 2>&1; Get-CimInstance Win32_ComputerSystem | Select-Object UserName, Manufacturer, Model", "Current sessions and the console user"),
  T("Uptime & last boot", "powershell", "$o = Get-CimInstance Win32_OperatingSystem\n\"Last boot: $($o.LastBootUpTime)\"\n\"Up: $((Get-Date) - $o.LastBootUpTime)\"", "When the PC last restarted"),
  T("Disk space", "powershell", "Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='Used GB';e={[math]::Round($_.Used/1GB,1)}}, @{n='Free GB';e={[math]::Round($_.Free/1GB,1)}} | Format-Table -AutoSize", "Used and free space per drive"),
  T("Clean temp files", "powershell", "$b = (Get-ChildItem $env:TEMP,C:\\Windows\\Temp -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum\nRemove-Item $env:TEMP\\*,C:\\Windows\\Temp\\* -Recurse -Force -ErrorAction SilentlyContinue\n\"Freed about $([math]::Round($b/1MB)) MB\"", "Deletes Windows and user temp files"),
  T("Group Policy update", "batch", "gpupdate /force", "Applies new Group Policy now"),
  T("Flush DNS & renew IP", "batch", "ipconfig /flushdns\nipconfig /renew", "Fixes many 'site not found' problems"),
  T("Restart print spooler", "powershell", "Restart-Service Spooler -Force\nGet-Service Spooler | Select-Object Status, Name", "Unsticks stuck print jobs"),
  T("Clear print queue", "batch", "net stop spooler\ndel /q /f /s %systemroot%\\System32\\spool\\PRINTERS\\*\nnet start spooler", "Deletes every waiting print job"),
  T("Windows Update scan", "batch", "UsoClient StartScan\necho Scan started", "Asks Windows Update to look for updates"),
  T("Pending restart?", "powershell", "$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'\nif (Test-Path $k) { 'Restart needed (Windows Update)' } else { 'No restart pending' }", "Checks whether updates wait for a restart"),
  T("BitLocker status", "powershell", "Get-BitLockerVolume | Select-Object MountPoint, VolumeStatus, ProtectionStatus, EncryptionPercentage | Format-Table -AutoSize", "Encryption state of every drive"),
  T("Defender quick scan", "powershell", "Start-MpScan -ScanType QuickScan\nGet-MpComputerStatus | Select-Object AntivirusEnabled, RealTimeProtectionEnabled, QuickScanEndTime", "Runs a Defender quick scan"),
  T("Installed apps", "powershell", "Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*, HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object DisplayName | Select-Object DisplayName, DisplayVersion | Sort-Object DisplayName | Format-Table -AutoSize", "Every installed program with its version"),
  T("Network info", "batch", "ipconfig /all | findstr /i \"IPv4 Gateway DNS Physical Description\"", "IP, gateway, DNS and MAC"),
  T("Test internet", "powershell", "foreach ($h in '1.1.1.1','8.8.8.8') { $r = Test-Connection $h -Count 2 -Quiet; \"$h  $(if ($r) {'OK'} else {'NO REPLY'})\" }", "Pings the internet and the ERP servers"),
  T("Sync time", "batch", "w32tm /resync /force", "Fixes clock drift (sign-in errors)"),
  T("Battery report", "powershell", "Get-CimInstance Win32_Battery | Select-Object Name, EstimatedChargeRemaining, BatteryStatus", "Laptop battery charge"),
  T("Show a message", "batch", "msg * /time:300 \"Please save your work - IT will restart this PC in 10 minutes.\"", "Pop-up for everyone signed in"),
];

// a desktop notification when a run finishes while you are looking at another tab (only if notifications are allowed)
const ping = (body: string) => { try { if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification("NEXUS-GRID · Windows scripts", { body, icon: "/app/favicon.svg" }); } catch { /* not supported */ } };

export default function Scripts({ call, level }: { call: Call; level: string }) {
  const { toast, me } = useApp();
  const [devs, setDevs] = useState<Item[] | null>(null), [fleet, setFleet] = useState<Snip[]>([]), [mine, setMine] = useState<Snip[]>([]);
  const [lang, setLang] = useState<Lang>("powershell"), [code, setCode] = useState(""), [name, setName] = useState("");
  const [via, setVia] = useState<"mesh" | "fleet">("mesh"), [lib, setLib] = useState("templates"), [lq, setLq] = useState("");
  const [sel, setSel] = useState<Set<string>>(() => new Set(new URLSearchParams(location.search).getAll("pc"))), [dq, setDq] = useState(""), [dflt, setDflt] = useState("online");
  const [confirm, setConfirm] = useState(false), [results, setResults] = useState<Res[] | null>(null), [running, setRunning] = useState(false), [savingSnip, setSavingSnip] = useState(false), [open, setOpen] = useState<string | null>(null);
  const [hist, setHist] = useState<Item[]>(() => { try { return JSON.parse(localStorage.getItem("nexus-script-runs") || "[]"); } catch { return []; } });
  const can = level === "full";
  const aliveRef = useRef(true);
  const pollTimer = useRef(0);
  const pickSeq = useRef(0);
  useEffect(() => () => { aliveRef.current = false; window.clearTimeout(pollTimer.current); }, []);
  useEffect(() => {
    call<Item>("GET", "devices").then(d => { if (aliveRef.current) setDevs((d.devices || d) as Item[]); }).catch(() => { if (aliveRef.current) setDevs([]); });
    call<Item[]>("GET", "list?kind=scripts").then(r => { if (aliveRef.current) setFleet((r || []).map(s => ({ id: "f:" + s.id, name: s.name, lang: "powershell" as Lang, code: "", fleet: s.id, note: `Fleet library · updated ${new Date(s.updated).toLocaleDateString()}` }))); }).catch(() => undefined);
    api.get<{ snippets: Snip[] }>("/api/live/snippets").then(r => { if (aliveRef.current) setMine(r.snippets); }).catch(() => undefined);
  }, [call]);
  const fleetScript = async (s: Snip) => { const r = await call<Item>("GET", `list?kind=script&id=${s.fleet}`); return String(r.contents || ""); };
  const pick = async (s: Snip) => {
    const seq = ++pickSeq.current;
    setLang(s.lang); setName(s.name);
    if (s.fleet) {
      setCode("Loading…");
      try { const txt = await fleetScript(s); if (aliveRef.current && seq === pickSeq.current) setCode(txt); }
      catch (e) { if (aliveRef.current && seq === pickSeq.current) { setCode(""); toast((e as Error).message); } }
    } else setCode(s.code);
    if (s.lang === "batch") setVia("mesh");
  };
  const saveSnip = async (list: Snip[]) => {
    if (savingSnip) return false;
    setSavingSnip(true);
    try { const r = await api.put<{ snippets: Snip[] }>("/api/live/snippets", { snippets: list }); if (aliveRef.current) setMine(r.snippets); return true; }
    catch (e) { toast((e as Error).message); return false; }
    finally { if (aliveRef.current) setSavingSnip(false); }
  };
  const libList = (lib === "templates" ? TEMPLATES : lib === "team" ? mine : fleet).filter(s => !lq || `${s.name} ${s.note || ""}`.toLowerCase().includes(lq.toLowerCase()));
  const pcs = useMemo(() => (devs || []).filter(d => (via === "mesh" ? d.mesh : d.fleet)), [devs, via]);
  const shown = pcs.filter(d => (dflt === "all" || (dflt === "online" ? d.online : dflt === "offline" ? !d.online : dflt === "selected" ? sel.has(d.key) : true)) && (!dq || `${d.name} ${d.mesh?.users || ""} ${d.fleet?.os || ""} ${d.mesh?.group || ""}`.toLowerCase().includes(dq.toLowerCase())));
  const chosen = pcs.filter(d => sel.has(d.key));
  const toggle = (k: string) => setSel(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const run = async () => {
    setConfirm(false); setRunning(true);
    const rs: Res[] = chosen.map(d => ({ name: d.name, key: d.key, state: "running", via }));
    setResults(rs);
    const upd = (key: string, p: Partial<Res>) => setResults(r => (r || []).map(x => (x.key === key ? { ...x, ...p } : x)));
    try {
      if (via === "mesh") {
        const chunks: Item[][] = []; for (let i = 0; i < chosen.length; i += 20) chunks.push(chosen.slice(i, i + 20));
        await Promise.all(chunks.map(async ch => {
          try {
            const r = await call<{ results: Record<string, Item> }>("POST", "mesh/run", { nodeids: ch.map(d => d.mesh.id), shell: lang === "batch" ? "cmd" : "powershell", cmds: lang === "batch" && !/^\s*@echo off/i.test(code) ? "@echo off\r\n" + code : code });
            for (const d of ch) { const tail = d.mesh.id.split("/").pop() || d.mesh.id; const x = r.results[d.mesh.id] || Object.entries(r.results).find(([k]) => k.endsWith(tail))?.[1]; upd(d.key, x?.error ? { state: "err", out: x.error } : { state: "ok", out: String(x?.output ?? "") }); }
          } catch (e) { ch.forEach(d => upd(d.key, { state: "err", out: (e as Error).message })); }
        }));
        ping(`“${name || "Script"}” finished on ${chosen.length} PC${chosen.length > 1 ? "s" : ""}`);
      } else {
        const body: Item = { host_ids: chosen.map(d => d.fleet.id) };
        const fl = fleet.find(f => f.name === name && f.fleet); if (fl && code && !code.startsWith("Loading")) body.contents = code; else if (fl) body.script_id = fl.fleet; else body.contents = code;
        const r = await call<{ runs: Item[] }>("POST", "fleet/script/run", body);
        for (const x of r.runs) { const d = chosen.find(c => c.fleet.id === x.host_id); if (d) upd(d.key, x.error ? { state: "err", out: x.error } : { state: "queued", exec: x.exec, out: "Waiting for the PC…" }); }
        // poll the queued runs for up to 10 minutes
        window.clearTimeout(pollTimer.current);
        const t0 = Date.now();
        const poll = async () => {
          if (!aliveRef.current) return;
          let left = false;
          for (const x of r.runs.filter(x => x.exec)) {
            if (!aliveRef.current) return;
            const d = chosen.find(c => c.fleet.id === x.host_id); if (!d) continue;
            try { const s = await call<Item>("GET", `list?kind=script_result&exec=${x.exec}`); if (!aliveRef.current) return; if (s.pending) left = true; else upd(d.key, { state: s.exit_code === 0 ? "ok" : "err", code: s.exit_code, out: String(s.output || s.message || "") }); } catch { left = true; }
          }
          if (!aliveRef.current) return;
          if (left && Date.now() - t0 < 600000) pollTimer.current = window.setTimeout(poll, 4000); else ping(`Queued “${name || "script"}” — every PC has reported back`);
        };
        pollTimer.current = window.setTimeout(poll, 3000);
      }
    } finally {
      setRunning(false);
      const h = [{ at: Date.now(), name: name || "Ad-hoc script", lang, via, n: chosen.length, by: me.user.username }, ...hist].slice(0, 30);
      setHist(h); try { localStorage.setItem("nexus-script-runs", JSON.stringify(h)); } catch { /* private */ }
    }
  };

  if (!devs) return <Skeleton cards={6} />;
  const okN = (results || []).filter(r => r.state === "ok").length, errN = (results || []).filter(r => r.state === "err").length, waitN = (results || []).filter(r => r.state === "running" || r.state === "queued").length;
  return (
    <div className="sr">
      <aside className="sr-lib glass">
        <div className="seg sr-tabs">{[["templates", "Ready-made"], ["team", `Team · ${mine.length}`], ["fleet", `Fleet · ${fleet.length}`]].map(([k, l]) => <button key={k} className={lib === k ? "on" : ""} onClick={() => setLib(k)}>{l}</button>)}</div>
        <div className="search2"><Icon name="search" size={14} /><input placeholder="Find a script…" value={lq} onChange={e => setLq(e.target.value)} /></div>
        <div className="sr-list">{libList.map(s => <div key={s.id} className={"sr-item " + s.lang + (name === s.name ? " on" : "")}>
          <button onClick={() => pick(s)}><span className="sr-lang">{s.lang === "batch" ? "BAT" : "PS"}</span><span><b>{s.name}</b><small>{s.note || (s.by ? `by ${s.by}` : "")}</small></span></button>
          {lib === "team" && can && <button className="ib sm" disabled={savingSnip} title="Delete" aria-label={`Delete ${s.name}`} onClick={async () => { if (await uiConfirm({ title: "Delete saved script", text: `Delete “${s.name}” from the team library?`, danger: true, confirmLabel: "Delete" })) { const ok = await saveSnip(mine.filter(x => x.id !== s.id)); if (ok) toast("Deleted"); } }}><Icon name="trash" size={13} /></button>}
        </div>)}{!libList.length && <div className="faint" style={{ padding: 10 }}>{lib === "team" ? "Nothing saved yet — write a script and press Save to library." : "No script matches."}</div>}</div>
        {hist.length > 0 && <><h4>Recent runs</h4><div className="sr-hist">{hist.slice(0, 6).map((h, i) => <div key={i}><b>{h.name}</b><small>{new Date(h.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {h.n} PC{h.n > 1 ? "s" : ""} · {h.via === "mesh" ? "instant" : "queued"}</small></div>)}</div></>}
      </aside>

      <section className="sr-main">
        <div className="panel glass sr-editor">
          <div className="sr-bar">
            <div className="seg">{([["powershell", "PowerShell"], ["batch", "Batch (cmd)"]] as [Lang, string][]).map(([k, l]) => <button key={k} className={lang === k ? "on" : ""} onClick={() => { setLang(k); if (k === "batch") setVia("mesh"); }}>{l}</button>)}</div>
            <input className="input sr-name" placeholder="Script name (to save it)" value={name} onChange={e => setName(e.target.value)} />
            <span className="spacer" style={{ flex: 1 }} />
            {can && <button className="btn sm" disabled={savingSnip || !name.trim() || !code.trim()} onClick={() => { const ex = mine.find(m => m.name === name.trim()); const n: Snip = { id: ex?.id || "", name: name.trim(), lang, code, by: me.user.username, at: Math.floor(Date.now() / 1000) }; saveSnip(ex ? mine.map(m => (m.id === ex.id ? { ...n, id: ex.id } : m)) : [...mine, n]).then(ok => ok && toast(ex ? "Updated in the team library" : "Saved to the team library")); }}><Icon name="star" size={14} />{savingSnip ? "Saving…" : "Save to library"}</button>}
            {can && lang === "powershell" && <ProgressButton className="btn sm" disabled={savingSnip || !name.trim() || !code.trim()} title="Add to Fleet's script library (.ps1)" onAction={async () => { if (savingSnip) return false; setSavingSnip(true); try { await call("POST", "fleet/script/upload", { name: name.trim().replace(/[^\w.-]+/g, "-").replace(/(\.ps1)?$/i, ".ps1"), contents: code }); toast("Uploaded to Fleet"); return true; } catch (e) { toast((e as Error).message); return false; } finally { if (aliveRef.current) setSavingSnip(false); } }} doneLabel="Uploaded"><Icon name="upload" size={14} />To Fleet</ProgressButton>}
          </div>
          <textarea className="sr-code mono" spellCheck={false} placeholder={lang === "batch" ? "REM batch commands, one per line\nipconfig /flushdns" : "# PowerShell\nGet-Service | Where-Object Status -eq 'Running'"} value={code} onChange={e => setCode(e.target.value)}
            onKeyDown={e => { if (e.key === "Tab") { e.preventDefault(); const t = e.currentTarget, s = t.selectionStart; setCode(code.slice(0, s) + "    " + code.slice(t.selectionEnd)); requestAnimationFrame(() => { if (t.isConnected) t.setSelectionRange(s + 4, s + 4); }); } }} />
          <div className="sr-bar">
            <div className="seg" title="How to run it">
              <button className={via === "mesh" ? "on" : ""} onClick={() => setVia("mesh")}><Icon name="zap" size={13} /> Instant</button>
              <button className={via === "fleet" ? "on" : ""} disabled={lang === "batch"} title={lang === "batch" ? "Fleet runs PowerShell only" : ""} onClick={() => setVia("fleet")}><Icon name="clock" size={13} /> Queued</button>
            </div>
            <small className="faint">{via === "mesh" ? "MeshCentral · online PCs · output in seconds (60 s max) · runs as SYSTEM" : "Fleet · PowerShell · waits for offline PCs · result kept"}</small>
            <span className="spacer" style={{ flex: 1 }} />
            <span className="chip2">{chosen.length} PC{chosen.length === 1 ? "" : "s"} chosen</span>
            <ProgressButton className="btn primary" state={running ? "running" : "idle"} disabled={!can || !code.trim() || code.startsWith("Loading") || !chosen.length || running} onClick={() => setConfirm(true)}><Icon name="play" size={14} />Run</ProgressButton>
          </div>
          {!can && <small className="faint">Running scripts needs full access to Windows MDM.</small>}
        </div>

        {results && <div className="panel glass sr-res">
          <header><h2>Results</h2><span className="chips sm"><Badge tone="ok">{okN} done</Badge>{errN > 0 && <Badge tone="crit">{errN} failed</Badge>}{waitN > 0 && <Badge tone="info">{waitN} waiting</Badge>}</span><span className="spacer" style={{ flex: 1 }} />
            <button className="btn xs" onClick={() => navigator.clipboard?.writeText((results || []).map(r => `=== ${r.name} (${r.state})\n${r.out || ""}`).join("\n\n")).then(() => toast("Copied")).catch(() => toast("Copy failed"))}><Icon name="copy" size={13} /><span>Copy all</span></button>
            <button className="btn xs" onClick={() => setSel(new Set((results || []).filter(r => r.state === "err").map(r => r.key)))}><Icon name="refresh" size={13} /><span>Select failed</span></button>
            <button className="ib sm" aria-label="Close results" onClick={() => setResults(null)}><Icon name="x" size={14} /></button></header>
          <div className="sr-rows">{results.map(r => <div key={r.key} className={"sr-row " + r.state}>
            <button onClick={() => setOpen(open === r.key ? null : r.key)}><span className={"sr-dot " + r.state} /><b>{r.name}</b><small>{r.state === "running" ? "running…" : r.state === "queued" ? "queued — runs when the PC is online" : r.state === "ok" ? `done${r.code != null ? ` · exit ${r.code}` : ""}` : `failed${r.code != null ? ` · exit ${r.code}` : ""}`}</small><Icon name="chevron-down" size={14} /></button>
            {(open === r.key || results.length === 1) && <pre className="code">{r.out || "(no output)"}</pre>}</div>)}</div>
        </div>}
      </section>

      <aside className="sr-pcs glass">
        <div className="sr-pcs-h"><b>Target PCs</b><small>{pcs.length} with {via === "mesh" ? "the remote agent" : "Fleet"}</small></div>
        <div className="search2"><Icon name="search" size={14} /><input placeholder="Name, user, group, Windows…" value={dq} onChange={e => setDq(e.target.value)} /></div>
        <div className="seg sr-flt">{[["online", "Online"], ["all", "All"], ["offline", "Offline"], ["selected", `Chosen ${sel.size}`]].map(([k, l]) => <button key={k} className={dflt === k ? "on" : ""} onClick={() => setDflt(k)}>{l}</button>)}</div>
        <div className="row-flex" style={{ gap: 6 }}><button className="btn xs" onClick={() => setSel(s => new Set([...s, ...shown.map(d => d.key)]))}><Icon name="check-square" size={13} /><span>Choose shown</span></button><button className="btn xs" onClick={() => setSel(new Set())}><Icon name="x" size={13} /><span>Clear</span></button></div>
        <div className="sr-pclist">{shown.map(d => <label key={d.key} className={"sr-pc" + (sel.has(d.key) ? " on" : "")}><input type="checkbox" checked={sel.has(d.key)} onChange={() => toggle(d.key)} />
          <span className={"sr-dot " + (d.online ? "ok" : "off")} /><span><b>{d.name}</b><small>{[(d.mesh?.users || []).join(", "), d.mesh?.group || d.fleet?.os].filter(Boolean).join(" · ") || "—"}</small></span></label>)}
          {!shown.length && <div className="faint" style={{ padding: 10 }}>No PC matches.</div>}</div>
      </aside>

      {confirm && <Modal title={`Run “${name || "script"}” on ${chosen.length} PC${chosen.length > 1 ? "s" : ""}?`} onClose={() => setConfirm(false)} width={620}
        footer={<><button className="btn" onClick={() => setConfirm(false)}>Cancel</button><button className="btn primary" onClick={run}><Icon name="play" size={14} />Run now</button></>}>
        <div className="kvs big"><div><span>Language</span><b>{lang === "batch" ? "Batch (cmd)" : "PowerShell"}</b></div><div><span>How</span><b>{via === "mesh" ? "Instant (MeshCentral)" : "Queued (Fleet)"}</b></div><div><span>Runs as</span><b>SYSTEM (full rights)</b></div></div>
        <p className="faint">{chosen.slice(0, 20).map(d => d.name).join(", ")}{chosen.length > 20 ? ` and ${chosen.length - 20} more` : ""}{via === "mesh" && chosen.some(d => !d.online) ? ` · ${chosen.filter(d => !d.online).length} offline PC(s) will be skipped` : ""}</p>
        <pre className="code" style={{ maxHeight: 240, overflow: "auto" }}>{code}</pre>
      </Modal>}
    </div>
  );
}
