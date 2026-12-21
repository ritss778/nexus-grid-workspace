// Active Directory: the step-by-step new-user wizard and the Group Policy manager.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import type { Item } from "./types";

type Call = <T>(m: "GET" | "POST", r: string, b?: Item) => Promise<T>;
interface Node { dn: string; name: string; kind: string; parent: string }
const ouPath = (dn: string) => dn.replace(/(^|,)DC=.*$/i, "").split(",").filter(Boolean).map(p => p.split("=")[1]).reverse().join(" / ") || "Domain root";

// ------------------------------------------------------------------ pickers with suggestions as you type
function useAnchorPos(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number }>({ left: 0, top: 0, width: 320, maxH: 280 });
  const update = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const goUp = below < 180 && above > below;
    const maxH = Math.max(140, Math.min(340, goUp ? above : below));
    setPos(goUp ? { left: r.left, bottom: innerHeight - r.top + 4, width: r.width, maxH } : { left: r.left, top: r.bottom + 4, width: r.width, maxH });
  }, []);
  useEffect(() => {
    if (!open) return;
    update();
    addEventListener("resize", update);
    addEventListener("scroll", update, true);
    return () => { removeEventListener("resize", update); removeEventListener("scroll", update, true); };
  }, [open, update]);
  return { ref, pos, update };
}

export function OuPicker({ call, value, onChange, label = "Folder (OU)" }: { call: Call; value: string; onChange: (dn: string) => void; label?: string }) {
  const [nodes, setNodes] = useState<Node[]>([]), [q, setQ] = useState(""), [open, setOpen] = useState(false);
  const { ref, pos, update } = useAnchorPos(open);
  useEffect(() => { call<{ root: string; nodes: Node[] }>("GET", "tree").then(t => setNodes([{ dn: t.root, name: "Domain root", kind: "domain", parent: "" }, ...t.nodes.filter(n => n.kind === "ou" || n.kind === "container")])).catch(() => undefined); }, [call]);
  const hits = useMemo(() => nodes.filter(n => !q || ouPath(n.dn).toLowerCase().includes(q.toLowerCase())).slice(0, 100), [nodes, q]);
  return (
    <div className="field ac" ref={ref}>
      <label>{label}</label>
      <input className="input" value={open ? q : value ? ouPath(value) : ""} placeholder="Type to search folders…" onFocus={() => { setOpen(true); setQ(""); update(); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={e => setQ(e.target.value)} />
      {open && createPortal(
        <div className="ac-list glass portal" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }} onMouseDown={e => e.preventDefault()}>
          {hits.map(n => <button key={n.dn} type="button" onMouseDown={() => { onChange(n.dn); setOpen(false); }}><Icon name="folder" size={14} /><span>{ouPath(n.dn)}</span></button>)}
          {!hits.length && <span className="faint">No folder matches.</span>}
        </div>,
        document.body,
      )}
    </div>
  );
}

function GroupPicker({ call, value, onChange }: { call: Call; value: Item[]; onChange: (g: Item[]) => void }) {
  const [all, setAll] = useState<Item[]>([]), [q, setQ] = useState(""), [open, setOpen] = useState(false);
  useEffect(() => { call<{ items: Item[] }>("GET", "list?kind=group&sub=1").then(r => setAll(r.items || [])).catch(() => undefined); }, [call]);
  const hits = useMemo(() => (q ? all.filter(g => !value.some(v => v.dn === g.dn) && `${g.name} ${g.description || ""}`.toLowerCase().includes(q.toLowerCase())).slice(0, 16) : []), [all, q, value]);
  const shown = open && hits.length > 0;
  const { ref, pos, update } = useAnchorPos(shown);
  return (
    <div className="field ac" ref={ref}>
      <label>Groups</label>
      <div className="chips">{value.map(g => <span key={g.dn} className="chip-x">{g.name}<button type="button" onClick={() => onChange(value.filter(x => x.dn !== g.dn))} aria-label={`Remove ${g.name}`}><Icon name="x" size={12} /></button></span>)}</div>
      <input className="input" placeholder="Type a group name — suggestions appear" value={q} onFocus={() => { setOpen(true); update(); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => { if (e.key === "Escape" && shown) { e.stopPropagation(); setOpen(false); } }} onChange={e => { setQ(e.target.value); setOpen(true); update(); }} />
      {shown && createPortal(
        <div className="ac-list glass portal" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }} onMouseDown={e => e.preventDefault()}>
          {hits.map(g => <button key={g.dn} type="button" onMouseDown={() => { onChange([...value, g]); setQ(""); }}><Icon name="users" size={14} /><span><b>{g.name}</b> <small className="faint">{g.description || ouPath(g.dn)}</small></span></button>)}
        </div>,
        document.body,
      )}
    </div>
  );
}

const genPw = () => {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ", b = "abcdefghijkmnpqrstuvwxyz", c = "23456789", d = "!@#$%*-_+?";
  const r = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  const base = [r(a), r(a), r(b), r(b), r(b), r(b), r(c), r(c), r(d), r(b), r(a), r(c), r(b), r(d)];
  return base.sort(() => crypto.getRandomValues(new Uint8Array(1))[0] - 128).join("");
};
const strength = (p: string) => { let s = 0; if (p.length >= 8) s++; if (p.length >= 12) s++; if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++; if (/\d/.test(p)) s++; if (/[^A-Za-z0-9]/.test(p)) s++; return s; };

// ------------------------------------------------------------------ new-user wizard
export function UserWizard({ call, onClose, onDone, base }: { call: Call; onClose: () => void; onDone: () => void; base?: string }) {
  const { toast } = useApp();
  const [step, setStep] = useState(0), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [f, setF] = useState<Item>({ givenName: "", sn: "", displayName: "", sam: "", mail: "", title: "", department: "", company: "your organisation", physicalDeliveryOfficeName: "", telephoneNumber: "", employeeID: "", description: "",
    ou: base || "", password: genPw(), mustChange: true, neverExpires: false, enabled: true, groups: [] as Item[], linux: { enabled: false, uid: "", gid: "", home: "", shell: "/bin/bash" } });
  const [taken, setTaken] = useState<boolean | null>(null), [lgroups, setLgroups] = useState<Item[]>([]), [showPw, setShowPw] = useState(true);
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }));
  const autoSam = (g: string, s: string) => (g && s ? `${g[0]}${s}` : g || s).toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 20);
  useEffect(() => {
    if (!f.sam) { setTaken(null); return; }
    let alive = true;
    const t = setTimeout(() => call<{ items: Item[] }>("GET", `list?q=${encodeURIComponent(f.sam)}&kind=user&sub=1`).then(r => { if (alive) setTaken((r.items || []).some(u => (u.sam || "").toLowerCase() === f.sam.toLowerCase())); }).catch(() => { if (alive) setTaken(null); }), 350);
    return () => { alive = false; clearTimeout(t); };
  }, [f.sam, call]);
  useEffect(() => { if (step === 3 && !lgroups.length) { call<Item[]>("GET", "linuxgroups").then(setLgroups).catch(() => undefined); call<Item>("GET", "nextids").then(n => setF(x => ({ ...x, linux: { ...x.linux, uid: x.linux.uid || n.uid, home: x.linux.home || `/home/${x.sam}` } }))).catch(() => undefined); } }, [step]); // eslint-disable-line
  const STEPS = ["Person", "Organisation", "Account", "Groups & Linux", "Review"];
  const ok = [f.givenName && f.sn && f.sam && taken === false, !!f.ou, f.password.length >= 8, true, true][step];
  const create = async () => {
    setBusy(true); setErr("");
    try {
      const body: Item = { ...f, displayName: f.displayName || `${f.givenName} ${f.sn}`, groups: f.groups.map((g: Item) => g.dn) };
      if (!f.linux.enabled) delete body.linux; else body.linux = { ...f.linux, uid: +f.linux.uid, gid: +f.linux.gid };
      for (const k of Object.keys(body)) if (body[k] === "") delete body[k];
      await call("POST", "user/create", body);
      toast(`${body.displayName} created`); onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const inp = (k: string, label: string, extra: Item = {}) => <div className="field"><label>{label}</label><input className="input" value={f[k]} onChange={e => set(k, e.target.value)} {...extra} /></div>;
  const s = strength(f.password);
  return (
    <Modal title="New user" onClose={onClose} width={720} footer={<>
      <button className="btn" onClick={() => (step ? setStep(step - 1) : onClose())}>{step ? "Back" : "Cancel"}</button>
      {step < 4 ? <button className="btn primary" disabled={!ok} onClick={() => setStep(step + 1)}>Next</button> : <button className="btn primary" disabled={busy} onClick={create}><Icon name="user-plus" size={14} />{busy ? "Creating…" : "Create user"}</button>}</>}>
      <div className="wiz-steps">{STEPS.map((l, i) => <button key={l} className={i === step ? "on" : i < step ? "done" : ""} onClick={() => i < step && setStep(i)}><span>{i < step ? "✓" : i + 1}</span>{l}</button>)}</div>
      {step === 0 && <div className="form2">
        <div className="field"><label>First name *</label><input className="input" autoFocus value={f.givenName} onChange={e => setF(x => ({ ...x, givenName: e.target.value, sam: x.sam === autoSam(x.givenName, x.sn) ? autoSam(e.target.value, x.sn) : x.sam }))} /></div>
        <div className="field"><label>Last name *</label><input className="input" value={f.sn} onChange={e => setF(x => ({ ...x, sn: e.target.value, sam: x.sam === autoSam(x.givenName, x.sn) ? autoSam(x.givenName, e.target.value) : x.sam }))} /></div>
        <div className="field"><label>Display name</label><input className="input" placeholder={`${f.givenName} ${f.sn}`.trim()} value={f.displayName} onChange={e => set("displayName", e.target.value)} /></div>
        <div className="field"><label>Username (sign-in) *</label><input className="input" value={f.sam} maxLength={20} onChange={e => set("sam", e.target.value.toLowerCase())} />
          <small className={taken ? "t-crit" : taken === false ? "t-ok" : "faint"}>{taken ? "Already taken" : taken === false ? `Available · ${f.sam}@corp.example.com` : "Letters, digits, . _ -"}</small></div>
        {inp("mail", "E-mail", { type: "email", placeholder: f.sam ? `${f.sam}@example.com` : "" })}
        {inp("telephoneNumber", "Phone")}
      </div>}
      {step === 1 && <div className="form2">
        <div style={{ gridColumn: "1/-1" }}><OuPicker call={call} value={f.ou} onChange={dn => setF(x => ({ ...x, ou: dn, department: x.department || (dn.match(/^OU=([^,]+)/)?.[1] ?? "") }))} label="Folder (OU) *" /></div>
        {inp("title", "Job title")}{inp("department", "Department")}{inp("company", "Company")}{inp("physicalDeliveryOfficeName", "Office")}{inp("employeeID", "Employee ID")}{inp("description", "Description")}
      </div>}
      {step === 2 && <div className="form2">
        <div className="field" style={{ gridColumn: "1/-1" }}><label>First password *</label>
          <div className="row-flex" style={{ flexWrap: "nowrap" }}><input className="input mono" type={showPw ? "text" : "password"} value={f.password} onChange={e => set("password", e.target.value)} />
            <button type="button" className="ib" title={showPw ? "Hide" : "Show"} aria-label={showPw ? "Hide password" : "Show password"} onClick={() => setShowPw(x => !x)}><Icon name="eye" /></button>
            <button type="button" className="btn sm" onClick={() => set("password", genPw())}><Icon name="refresh" size={14} />Generate</button>
            <button type="button" className="btn sm" onClick={() => navigator.clipboard?.writeText(f.password).then(() => toast("Copied")).catch(() => toast("Copy failed"))}><Icon name="copy" size={14} />Copy</button></div>
          <div className="pw-meter"><i style={{ width: `${s * 20}%`, background: s < 3 ? "var(--crit)" : s < 4 ? "var(--warn)" : "var(--ok)" }} /></div>
          <small className="faint">The domain policy decides what's accepted (Policy → Password policy).</small></div>
        <label className="sw"><input type="checkbox" checked={f.enabled} onChange={e => set("enabled", e.target.checked)} /><i />Account enabled</label>
        <label className="sw"><input type="checkbox" checked={f.mustChange} disabled={f.neverExpires} onChange={e => set("mustChange", e.target.checked)} /><i />Must change password at first sign-in</label>
        <label className="sw"><input type="checkbox" checked={f.neverExpires} onChange={e => set("neverExpires", e.target.checked)} /><i />Password never expires (service accounts)</label>
      </div>}
      {step === 3 && <div className="form2">
        <div style={{ gridColumn: "1/-1" }}><GroupPicker call={call} value={f.groups} onChange={g => set("groups", g)} /></div>
        <label className="sw" style={{ gridColumn: "1/-1" }}><input type="checkbox" checked={f.linux.enabled} onChange={e => set("linux", { ...f.linux, enabled: e.target.checked })} /><i />Linux sign-in (POSIX attributes for servers and NAS)</label>
        {f.linux.enabled && <>
          <div className="field"><label>UID</label><input className="input" type="number" value={f.linux.uid} onChange={e => set("linux", { ...f.linux, uid: e.target.value })} /></div>
          <div className="field"><label>Primary group</label><select className="input" value={f.linux.gid} onChange={e => set("linux", { ...f.linux, gid: e.target.value })}><option value="">— pick —</option>{lgroups.map(g => <option key={g.dn} value={g.gid}>{g.name} ({g.gid})</option>)}</select></div>
          <div className="field"><label>Home folder</label><input className="input" value={f.linux.home} onChange={e => set("linux", { ...f.linux, home: e.target.value })} /></div>
          <div className="field"><label>Shell</label><select className="input" value={f.linux.shell} onChange={e => set("linux", { ...f.linux, shell: e.target.value })}>{["/bin/bash", "/bin/sh", "/usr/bin/zsh", "/usr/sbin/nologin"].map(x => <option key={x}>{x}</option>)}</select></div>
        </>}
      </div>}
      {step === 4 && <div className="kvs big">
        {[["Name", f.displayName || `${f.givenName} ${f.sn}`], ["Sign-in", `${f.sam}@corp.example.com`], ["E-mail", f.mail], ["Folder", ouPath(f.ou)], ["Title", f.title], ["Department", f.department], ["Office", f.physicalDeliveryOfficeName], ["Phone", f.telephoneNumber],
          ["Account", `${f.enabled ? "Enabled" : "Disabled"}${f.mustChange && !f.neverExpires ? " · changes password at first sign-in" : ""}${f.neverExpires ? " · never expires" : ""}`], ["Groups", f.groups.map((g: Item) => g.name).join(", ") || "—"], ["Linux", f.linux.enabled ? `uid ${f.linux.uid} · gid ${f.linux.gid} · ${f.linux.shell}` : "No"]]
          .map(([k, v]) => <div key={k}><span>{k}</span><b>{v || "—"}</b></div>)}
      </div>}
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

// ------------------------------------------------------------------ Group Policy manager
export function GpoManager({ call, level }: { call: Call; level: string }) {
  const { toast } = useApp();
  const [list, setList] = useState<{ gpos: Item[]; quick: Item[] } | null>(null), [err, setErr] = useState("");
  const [sel, setSel] = useState(""), [d, setD] = useState<Item | null>(null), [tab, setTab] = useState("settings"), [q, setQ] = useState("");
  const [n, setN] = useState(0), [dlg, setDlg] = useState<string | null>(null), [form, setForm] = useState<Item>({});
  const can = level === "modify" || level === "full";
  useEffect(() => { call<{ gpos: Item[]; quick: Item[] }>("GET", "gpo/list").then(r => { setList(r); if (!sel && r.gpos[0]) setSel(r.gpos[0].guid); }).catch(e => setErr(e.message)); }, [call, n]); // eslint-disable-line
  useEffect(() => { if (!sel) return; setD(null); call<Item>("GET", `gpo/detail?guid=${encodeURIComponent(sel)}`).then(setD).catch(e => setD({ error: e.message })); }, [sel, call, n]);
  const [busy, setBusy] = useState(false);
  const run = async (route: string, body: Item, msg: string) => {
    if (busy) return false;
    setBusy(true);
    try { await call("POST", route, body); toast(msg); setN(x => x + 1); return true; } catch (e) { toast((e as Error).message); return false; } finally { setBusy(false); }
  };
  if (err) return <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={() => { setErr(""); setN(x => x + 1); }}>Retry</button></div>;
  if (!list) return <Skeleton cards={6} />;
  const g = list.gpos.find(x => x.guid === sel);
  const all = [...(d?.settings?.machine || []).map((s: Item) => ({ ...s, scope: "machine" })), ...(d?.settings?.user || []).map((s: Item) => ({ ...s, scope: "user" }))];
  const has = (qk: Item) => (qk.keys || []).length > 0 && (qk.keys as string[][]).every(([k, nm]) => all.some(s => s.scope === qk.scope && String(s.key).toLowerCase() === k.toLowerCase() && String(s.name).toLowerCase() === nm.toLowerCase()));
  const shown = list.gpos.filter(x => !q || x.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="gpo">
      <aside className="gpo-list glass">
        <div className="search2"><Icon name="search" size={15} /><input placeholder="Find a policy…" value={q} onChange={e => setQ(e.target.value)} /></div>
        {can && <button className="btn sm primary" style={{ margin: "8px 0" }} onClick={() => { setForm({ name: "" }); setDlg("create"); }}><Icon name="plus" size={14} />New policy</button>}
        {shown.map(x => (
          <button key={x.guid} className={"gpo-item" + (x.guid === sel ? " on" : "")} onClick={() => { setSel(x.guid); setTab("settings"); }}>
            <b>{x.name}</b><small>{x.links.length ? `Linked to ${x.links.length}` : "Not linked"} · v{x.version?.computer ?? x.version}{x.default ? " · built-in" : ""}</small>
            <span className="gpo-dots"><i className={x.computer_on ? "on" : ""} title="Computer settings" /><i className={x.user_on ? "on" : ""} title="User settings" /></span>
          </button>
        ))}
      </aside>
      <section className="gpo-main">
        {!g ? <div className="glass empty">Pick a policy.</div> : <>
          <div className="panel glass gpo-head">
            <div><h2>{g.name}</h2><small className="faint">{g.guid} · changed {g.changed?.replace("T", " ")}</small></div>
            <span className="spacer" />
            <label className="sw" title="Apply the computer half of this policy"><input type="checkbox" disabled={!can} checked={g.computer_on} onChange={e => run("gpo/status", { guid: g.guid, computer_on: e.target.checked, user_on: g.user_on }, `Computer settings ${e.target.checked ? "on" : "off"}`)} /><i />Computer</label>
            <label className="sw" title="Apply the user half of this policy"><input type="checkbox" disabled={!can} checked={g.user_on} onChange={e => run("gpo/status", { guid: g.guid, user_on: e.target.checked, computer_on: g.computer_on }, `User settings ${e.target.checked ? "on" : "off"}`)} /><i />User</label>
            {can && <button className="btn sm" title="New policy with the same settings (not linked)" onClick={() => { setForm({ name: `${g.name} (copy)` }); setDlg("copy"); }}><Icon name="copy" size={14} />Duplicate</button>}
            {can && !g.default && <><button className="btn sm" onClick={() => { setForm({ name: g.name }); setDlg("rename"); }}><Icon name="pencil" size={14} />Rename</button>
              <button className="btn sm danger" onClick={() => { setForm({ confirm: "" }); setDlg("delete"); }}><Icon name="trash" size={14} />Delete</button></>}
          </div>
          <div className="tabs2">{[["settings", "Settings", all.length], ["quick", "Quick settings", list.quick.filter(has).length], ["links", "Where it applies", g.links.length], ["filter", "Applies to (who)", ""], ["effective", "Effective at an OU", ""], ["rsop", "For a person / PC", ""], ["raw", "Other files", (d?.prefs?.length || 0) + (d?.other?.length || 0)]].map(([k, l, c]) =>
            <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(String(k))}>{l}{c !== "" && <small>{c}</small>}</button>)}</div>
          {!d ? <Skeleton rows={5} /> : d.error ? <div className="glass empty err">{d.error}</div> : <>
            {tab === "settings" && <div className="panel glass">
              <header><h2>Registry settings</h2>{can && <button className="btn sm" onClick={() => { setForm({ scope: "machine", key: "", name: "", type: "REG_DWORD", data: "" }); setDlg("custom"); }}><Icon name="plus" size={14} />Add a setting</button>}</header>
              {!all.length ? <div className="faint">No registry settings yet — try Quick settings.</div> :
                <div className="fl-table-wrap"><table className="t"><thead><tr><th>Applies to</th><th>Key</th><th>Value</th><th>Data</th><th /></tr></thead><tbody>{all.map((s, i) => <tr key={i}>
                  <td><Badge tone={s.scope === "machine" ? "info" : ""}>{s.scope === "machine" ? "Computer" : "User"}</Badge></td><td className="mono small">{s.key}</td><td><b>{s.name}</b></td><td className="mono small">{s.type} · {String(s.data ?? s.value ?? "")}</td>
                  <td>{can && <button className="ib" title="Remove" aria-label={`Remove ${s.name}`} disabled={busy} onClick={async () => { if (await uiConfirm({ title: "Remove setting", text: `Remove setting “${s.name}”?`, danger: true, confirmLabel: "Remove" })) await run("gpo/setting/remove", { guid: g.guid, scope: s.scope, key: s.key, name: s.name }, "Setting removed"); }}><Icon name="trash" size={14} /></button>}</td></tr>)}</tbody></table></div>}
            </div>}
            {tab === "quick" && <div className="cards anim-stagger">{list.quick.map(qk => { const on = has(qk); return (
              <article key={qk.id} className={"card xcard qcard" + (on ? " picked" : "")}>
                <div className="row"><span className="mdi" style={{ background: on ? "linear-gradient(135deg,#30d158,#00a86b)" : "var(--glass-2)" }}><Icon name={qk.scope === "user" ? "users" : "laptop"} size={18} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><b>{qk.title}</b><small>{qk.desc}</small></div>
                  <label className="sw" onClick={e => e.stopPropagation()}><input type="checkbox" disabled={!can || busy} checked={on} onChange={async e => {
                    if (e.target.checked) { if (qk.param) { setForm({ quick: qk.id, param: qk.param.default, label: qk.param.label, title: qk.title }); setDlg("quick"); } else run("gpo/setting", { guid: g.guid, quick: qk.id }, `${qk.title} — on`); }
                    else { setBusy(true); try { for (const [k, nm] of qk.keys) await call("POST", "gpo/setting/remove", { guid: g.guid, scope: qk.scope, key: k, name: nm }); toast(`${qk.title} — off`); setN(x => x + 1); } catch (err) { toast((err as Error).message || "Could not turn off setting"); } finally { setBusy(false); } }
                  }} /><i /></label></div>
                <div className="chips sm"><Badge>{qk.scope === "user" ? "User" : "Computer"}</Badge>{qk.param && <Badge>{qk.param.label}</Badge>}</div>
              </article>); })}</div>}
            {tab === "links" && <div className="panel glass">
              <header><h2>Linked to</h2>{can && <button className="btn sm" onClick={() => { setForm({ dn: "" }); setDlg("link"); }}><Icon name="plus" size={14} />Link to a folder</button>}</header>
              {!g.links.length ? <div className="faint">Not linked anywhere — it does nothing until it is linked to an OU or the domain.</div> :
                <div className="rows">{g.links.map((l: Item) => <LinkRow key={l.dn} l={l} g={g} can={can} busy={busy} run={run} />)}</div>}
            </div>}
            {tab === "effective" && <Effective call={call} can={can} run={run} />}
            {tab === "filter" && <Filtering call={call} guid={g.guid} can={can} />}
            {tab === "rsop" && <Rsop call={call} />}
            {tab === "raw" && <div className="panel glass">
              {(d.prefs || []).length > 0 && <><h3 className="dh">Preferences</h3><div className="fl-table-wrap"><table className="t"><tbody>{d.prefs.map((p: Item, i: number) => <tr key={i}><td><Badge>{p.scope}</Badge></td><td>{p.kind}</td><td><b>{p.name}</b></td><td className="small faint">{p.detail}</td></tr>)}</tbody></table></div></>}
              {(d.other || []).map((o: string, i: number) => <pre key={i} className="code">{o}</pre>)}
              {!(d.prefs || []).length && !(d.other || []).length && <div className="faint">Nothing else in this policy.</div>}
              <small className="faint">{(d.files || []).length} files in SYSVOL.</small>
            </div>}
          </>}
        </>}
      </section>
      {dlg && <Modal title={{ create: "New policy", copy: "Duplicate policy", rename: "Rename policy", delete: "Delete policy", custom: "Add a registry setting", quick: form.title, link: "Link to a folder" }[dlg] as string} onClose={() => setDlg(null)} width={600}
        footer={<><button type="button" className="btn" onClick={() => setDlg(null)}>Cancel</button><button type="submit" form="ga-gpo-modal-form" className={"btn " + (dlg === "delete" ? "danger" : "primary")} disabled={busy || (dlg === "delete" ? form.confirm !== g?.name : dlg === "link" ? !form.dn : false)}>{busy ? "Working…" : dlg === "delete" ? "Delete" : "Save"}</button></>}>
        <form id="ga-gpo-modal-form" onSubmit={async e => {
          e.preventDefault();
          const okd = dlg === "create" ? await run("gpo/create", { name: form.name, link: form.link || undefined }, "Policy created")
            : dlg === "copy" ? await run("gpo/copy", { guid: g!.guid, name: form.name }, "Duplicated — settings copied; link it where it should apply")
            : dlg === "rename" ? await run("gpo/rename", { guid: g!.guid, name: form.name }, "Renamed")
              : dlg === "delete" ? await run("gpo/delete", { guid: g!.guid, confirm: form.confirm }, "Policy deleted")
                : dlg === "custom" ? await run("gpo/setting", { guid: g!.guid, scope: form.scope, key: form.key, name: form.name, type: form.type, data: form.data }, "Setting added")
                  : dlg === "quick" ? await run("gpo/setting", { guid: g!.guid, quick: form.quick, param: form.param }, `${form.title} — on`)
                    : await run("gpo/link", { guid: g!.guid, dn: form.dn }, "Linked");
          if (okd) setDlg(null);
        }} style={{ display: "grid", gap: 12 }}>
          {dlg === "copy" && <p className="faint" style={{ margin: 0 }}>Copies the registry (Administrative Template) settings and the on/off state. The copy isn't linked anywhere until you link it.</p>}
          {(dlg === "create" || dlg === "rename" || dlg === "copy") && <div className="field"><label>Name</label><input className="input" autoFocus value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>}
          {dlg === "create" && <OuPicker call={call} value={form.link || ""} onChange={dn => setForm({ ...form, link: dn })} label="Link it to (optional)" />}
          {dlg === "delete" && <><p>Deleting removes <b>{g?.name}</b> and all its links. Type its name to confirm.</p><input className="input" value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} /></>}
          {dlg === "quick" && <div className="field"><label>{form.label}</label><input className="input" value={form.param} onChange={e => setForm({ ...form, param: e.target.value })} /></div>}
          {dlg === "link" && <OuPicker call={call} value={form.dn} onChange={dn => setForm({ ...form, dn })} />}
          {dlg === "custom" && <>
            <div className="seg">{[["machine", "Computer"], ["user", "User"]].map(([v, l]) => <button key={v} type="button" className={form.scope === v ? "on" : ""} onClick={() => setForm({ ...form, scope: v })}>{l}</button>)}</div>
            <div className="field"><label>Key</label><input className="input mono" placeholder="Software\Policies\Microsoft\Windows\…" value={form.key} onChange={e => setForm({ ...form, key: e.target.value })} /></div>
            <div className="form2"><div className="field"><label>Value name</label><input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field"><label>Type</label><select className="input" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>{["REG_DWORD", "REG_SZ", "REG_EXPAND_SZ", "REG_QWORD", "REG_MULTI_SZ"].map(t => <option key={t}>{t}</option>)}</select></div></div>
            <div className="field"><label>Data</label><input className="input mono" value={form.data} onChange={e => setForm({ ...form, data: e.target.value })} /></div>
          </>}
        </form>
      </Modal>}
    </div>
  );
}

function LinkRow({ l, g, can, busy, run }: { l: Item; g: Item; can: boolean; busy?: boolean; run: (r: string, b: Item, m: string) => Promise<boolean> }) {
  return (
    <div className="row2 gpo-link">
      <span><Icon name="folder" size={14} /> <b>{ouPath(l.dn)}</b></span>
      <span className="row-flex">
        <label className="sw sm"><input type="checkbox" disabled={!can || busy} checked={l.enabled !== false} onChange={e => run("gpo/linkopts", { guid: g.guid, dn: l.dn, enabled: e.target.checked }, `Link ${e.target.checked ? "enabled" : "disabled"}`)} /><i />Enabled</label>
        <label className="sw sm"><input type="checkbox" disabled={!can || busy} checked={!!l.enforced} onChange={e => run("gpo/linkopts", { guid: g.guid, dn: l.dn, enforced: e.target.checked }, `Enforced ${e.target.checked ? "on" : "off"}`)} /><i />Enforced</label>
        {can && <button className="btn sm" disabled={busy} onClick={async () => { if (await uiConfirm({ title: "Unlink policy", text: `Unlink “${g.name}” from ${ouPath(l.dn)}?`, danger: true, confirmLabel: "Unlink" })) await run("gpo/unlink", { guid: g.guid, dn: l.dn }, "Unlinked"); }}><Icon name="x" size={14} />Unlink</button>}
      </span>
    </div>
  );
}

// security filtering: which users / groups / computers a policy is applied to
function Filtering({ call, guid, can }: { call: Call; guid: string; can: boolean }) {
  const { toast } = useApp();
  const [r, setR] = useState<Item | null>(null), [who, setWho] = useState(""), [busy, setBusy] = useState(false), [sug, setSug] = useState<Item[]>([]);
  const pickedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    setR(null);
    call<Item>("GET", `gpo/filter?guid=${encodeURIComponent(guid)}`).then(d => { if (alive) setR(d); }).catch(e => { if (alive) setR({ error: e.message }); });
    return () => { alive = false; };
  }, [guid, call]);
  useEffect(() => {
    if (pickedRef.current) { pickedRef.current = false; return; }
    let alive = true;
    const t = setTimeout(() => { if (who.trim().length < 2) { if (alive) setSug([]); return; } call<Item>("GET", `list?q=${encodeURIComponent(who.trim())}&sub=1`).then(d => { if (alive) setSug((d.items || []).filter((x: Item) => ["group", "user", "computer"].includes(x.kind)).slice(0, 8)); }).catch(() => { if (alive) setSug([]); }); }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [who, call]);
  const change = async (body: Item, msg: string) => { setBusy(true); try { const x = await call<Item>("POST", "gpo/filter", { guid, ...body }); setR(x); toast(msg); setWho(""); setSug([]); } catch (e) { toast((e as Error).message); } setBusy(false); };
  if (!r) return <Skeleton rows={3} />;
  if (r.error) return <div className="glass empty err">{r.error}</div>;
  const list = (r.applies_to || []) as Item[];
  return (
    <div className="panel glass">
      <header><h2>Applies to</h2><small className="faint">Security filtering — only these users, groups and computers receive the policy (where it's linked)</small></header>
      {!list.length && <div className="err">Nobody receives this policy right now.</div>}
      <div className="rows">{list.map(x => <div key={x.sid} className="row2"><span><Icon name={x.kind === "group" ? "users" : x.kind === "computer" ? "laptop" : "user"} size={14} /> <b>{x.name}</b> <small className="faint">{x.sid}</small></span>
        {can && <button className="btn sm" disabled={busy} onClick={() => change({ remove: x.sid }, `${x.name} removed`)}><Icon name="x" size={14} />Remove</button>}</div>)}</div>
      {can && <div style={{ marginTop: 12, position: "relative" }}>
        <div className="row-flex"><input className="input" placeholder="Add a group, user or computer…" value={who} onChange={e => setWho(e.target.value)} />
          <button className="btn primary" disabled={busy || !who.trim()} onClick={() => change({ add: who.trim() }, `Now applies to ${who.trim()}`)}><Icon name="plus" size={14} />Add</button></div>
        {sug.length > 0 && <div className="pick-list">{sug.map(x => <button key={x.dn} type="button" onClick={() => { pickedRef.current = true; setWho(x.dn); setSug([]); }}><Icon name={x.kind === "group" ? "users" : x.kind === "computer" ? "laptop" : "user"} size={14} />{x.display || x.name}<small className="faint">{x.kind} · {x.sam}</small></button>)}</div>}
        <small className="faint">Tip: to aim a policy at one group only, add that group, then remove Authenticated Users (it keeps read access, as Windows requires).</small>
      </div>}
    </div>
  );
}

// "which policies apply to this person / computer" (OU chain, enforced, blocked, switched off, security filtering)
function Rsop({ call }: { call: Call }) {
  const [q, setQ] = useState(""), [sug, setSug] = useState<Item[]>([]), [r, setR] = useState<Item | null>(null), [who, setWho] = useState<Item | null>(null);
  const seqRef = useRef(0);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => { if (q.trim().length < 2) { if (alive) setSug([]); return; } call<Item>("GET", `list?q=${encodeURIComponent(q.trim())}&sub=1`).then(d => { if (alive) setSug((d.items || []).filter((x: Item) => x.kind === "user" || x.kind === "computer").slice(0, 8)); }).catch(() => { if (alive) setSug([]); }); }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q, call]);
  const pick = (x: Item) => { const s = ++seqRef.current; setWho(x); setSug([]); setQ(""); setR(null); call<Item>("GET", `gpo/rsop?dn=${encodeURIComponent(x.dn)}`).then(d => { if (s === seqRef.current) setR(d); }).catch(e => { if (s === seqRef.current) setR({ error: e.message }); }); };
  return (
    <div className="panel glass">
      <header><h2>Which policies apply to…</h2></header>
      <input className="input" placeholder="Type a person's or computer's name" value={q} onChange={e => setQ(e.target.value)} />
      {sug.length > 0 && <div className="pick-list">{sug.map(x => <button key={x.dn} onClick={() => pick(x)}><Icon name={x.kind === "computer" ? "laptop" : "user"} size={14} />{x.display || x.name}<small className="faint">{x.sam} · {ouPath(x.dn.split(",").slice(1).join(","))}</small></button>)}</div>}
      {who && <h3 className="dh">{who.display || who.name} <small className="faint">in {ouPath(who.dn.split(",").slice(1).join(","))}</small></h3>}
      {who && !r ? <Skeleton rows={3} /> : r?.error ? <div className="err">{r.error}</div> : r && <div className="rows">{(r.policies || []).map((x: Item, i: number) => <div key={i} className="row2">
        <span><span className="pb-n">{i + 1}</span><b>{x.name}</b> <small className="faint">linked at {x.from}</small></span>
        <span className="chips sm">{x.enforced && <Badge tone="warn">Enforced</Badge>}<Badge tone={String(x.result).startsWith("applies") ? "ok" : ""}>{x.result}</Badge></span></div>)}
        {!(r.policies || []).length && <div className="faint">No policies reach this object.</div>}</div>}
    </div>
  );
}

function Effective({ call, can, run }: { call: Call; can: boolean; run: (r: string, b: Item, m: string) => Promise<boolean> }) {
  const [dn, setDn] = useState(""), [r, setR] = useState<Item | null>(null), [n, setN] = useState(0);
  useEffect(() => {
    if (!dn) return;
    let alive = true;
    setR(null);
    call<Item>("GET", `gpo/ou?dn=${encodeURIComponent(dn)}`).then(d => { if (alive) setR(d); }).catch(e => { if (alive) setR({ error: e.message }); });
    return () => { alive = false; };
  }, [dn, call, n]);
  return (
    <div className="panel glass">
      <OuPicker call={call} value={dn} onChange={setDn} label="Show what applies at" />
      {!dn ? <div className="faint">Pick a folder to see which policies apply there — the one that wins is listed first.</div> : !r ? <Skeleton rows={4} /> : r.error ? <div className="err">{r.error}</div> : <>
        <label className="sw" style={{ margin: "10px 0" }}><input type="checkbox" disabled={!can} checked={!!r.block} onChange={async e => { if (await run("gpo/block", { dn, block: e.target.checked }, e.target.checked ? "Inheritance blocked" : "Inheritance restored")) setN(x => x + 1); }} /><i />Block inheritance here</label>
        <h3 className="dh">Applied here · highest priority first</h3>
        <div className="rows">{(r.effective || []).map((x: Item, i: number) => <div key={i} className="row2"><span><span className="pb-n">{i + 1}</span><b>{x.name}</b> <small className="faint">from {ouPath(x.from || x.dn || "")}</small></span><span className="chips sm">{x.enforced && <Badge tone="warn">Enforced</Badge>}{x.enabled === false && <Badge>Link off</Badge>}</span></div>)}
          {!(r.effective || []).length && <div className="faint">No policies apply here.</div>}</div>
        {r.blocked_at && <small className="faint">Inheritance is blocked at {ouPath(r.blocked_at)}.</small>}
      </>}
    </div>
  );
}

// ------------------------------------------------------------------ reset password (like the old dashboard: visible, generate, copy, unlock)
export function PasswordReset({ call, user, onClose, onDone }: { call: Call; user: Item; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [pw, setPw] = useState(genPw()), [must, setMust] = useState(true), [unlock, setUnlock] = useState(true), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [done, setDone] = useState(false);
  const s = strength(pw), name = user.display || user.name;
  const copy = () => navigator.clipboard?.writeText(pw).then(() => toast("Password copied")).catch(() => toast("Copy failed — select it instead"));
  const go = async () => {
    setBusy(true); setErr("");
    try { await call("POST", "user/password", { dn: user.dn, password: pw, mustChange: must, unlock }); setDone(true); onDone(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Reset password · ${name}`} onClose={onClose} width={600} footer={done ? <><button className="btn" onClick={copy}><Icon name="copy" size={14} />Copy password</button><button className="btn primary" onClick={onClose}>Done</button></>
      : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || pw.length < 8} onClick={go}><Icon name="key" size={14} />{busy ? "Resetting…" : "Reset password"}</button></>}>
      {done ? <div style={{ display: "grid", gap: 12 }}>
        <div className="pw-what"><Icon name="circle-check" size={18} /><span>The password of <b>{name}</b> ({user.sam}) was reset{unlock ? " and the account unlocked" : ""}.{must ? " They must choose a new one at their next sign-in." : ""}</span></div>
        <div className="pw-show mono">{pw}</div>
        <small className="faint">Give it to them in person or by phone — not by e-mail. It isn't stored anywhere.</small>
      </div> : <div style={{ display: "grid", gap: 12 }}>
        <div className="kvs big"><div><span>User</span><b>{name}</b></div><div><span>Sign-in</span><b>{user.sam}</b></div><div><span>Status</span><b>{user.locked ? "Locked" : user.disabled ? "Disabled" : "Active"}</b></div></div>
        <div className="field"><label>New password</label>
          <div className="row-flex" style={{ flexWrap: "nowrap" }}><input className="input mono" style={{ flex: 1, fontSize: 15 }} autoFocus spellCheck={false} autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} />
            <button className="btn sm" onClick={() => setPw(genPw())}><Icon name="refresh" size={14} />Generate</button><button className="btn sm" onClick={copy}><Icon name="copy" size={14} />Copy</button></div>
          <div className="pw-meter"><i style={{ width: `${s * 20}%`, background: s < 3 ? "var(--crit)" : s < 4 ? "var(--warn)" : "var(--ok)" }} /></div>
          <small className="faint">Domain policy: at least 12 characters with upper case, lower case, a digit and a symbol; not one of the last 24.</small></div>
        <label className="sw"><input type="checkbox" checked={must} onChange={e => setMust(e.target.checked)} /><i />User must change the password at next sign-in</label>
        <label className="sw"><input type="checkbox" checked={unlock} onChange={e => setUnlock(e.target.checked)} /><i />Unlock the account{user.locked ? " (it is locked now)" : ""}</label>
        {err && <div className="err">{err}</div>}
      </div>}
    </Modal>
  );
}

// ------------------------------------------------------------------ Advanced: LDAP query + attribute editor (like ADSI Edit)
// Any read-only LDAP filter under any base; open a result to see every attribute and (superadmin, full access) set, add,
// remove or clear values. Passwords, permissions, SIDs and object classes are refused by the server (portal/ad_more.py).
export function AdAdvanced({ call, level }: { call: Call; level: string }) {
  const { toast, me } = useApp();
  const [flt, setFlt] = useState("(&(objectCategory=person)(objectClass=user))"), [base, setBase] = useState(""), [attrs, setAttrs] = useState("sAMAccountName, title, manager");
  const [scope, setScope] = useState("sub"), [res, setRes] = useState<Item | null>(null), [busy, setBusy] = useState(false), [open, setOpen] = useState("");
  const run = async () => {
    setBusy(true);
    try { setRes(await call<Item>("GET", `query?filter=${encodeURIComponent(flt)}&base=${encodeURIComponent(base)}&attrs=${encodeURIComponent(attrs)}&scope=${scope}`)); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const can = level === "full" && !!me.user.superadmin;
  const PRESETS: [string, string, string][] = [
    ["All users", "(&(objectCategory=person)(objectClass=user))", "sAMAccountName, title, department, manager"],
    ["People without a manager", "(&(objectCategory=person)(objectClass=user)(!(manager=*))(!(userAccountControl:1.2.840.113556.1.4.803:=2)))", "sAMAccountName, title, department"],
    ["Disabled accounts", "(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=2))", "sAMAccountName, whenChanged"],
    ["Password never expires", "(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=65536))", "sAMAccountName, pwdLastSet"],
    ["Admin-protected (adminCount=1)", "(adminCount=1)", "sAMAccountName, objectClass"],
    ["Computers", "(objectClass=computer)", "dNSHostName, operatingSystem, lastLogonTimestamp"],
    ["Contacts", "(objectClass=contact)", "mail, telephoneNumber"],
  ];
  return (
    <div className="adv">
      <section className="panel glass">
        <header><h2><Icon name="search" size={16} /> LDAP query</h2><small>read-only · max 500 results</small></header>
        <div className="chips sm" style={{ marginBottom: 8 }}>{PRESETS.map(([l, f, a]) => <button key={l} type="button" className="chip" onClick={() => { setFlt(f); setAttrs(a); }}>{l}</button>)}</div>
        <div className="adv-form">
          <label className="grow">Filter<input className="mono" value={flt} onChange={e => setFlt(e.target.value)} onKeyDown={e => e.key === "Enter" && run()} spellCheck={false} /></label>
          <label>Base (empty = whole domain)<OuPicker call={call} value={base} onChange={setBase} label="" /></label>
          <label>Attributes to show<input value={attrs} onChange={e => setAttrs(e.target.value)} spellCheck={false} /></label>
          <label>Scope<select value={scope} onChange={e => setScope(e.target.value)}><option value="sub">Whole subtree</option><option value="one">One level</option><option value="base">This object only</option></select></label>
          <button className="btn primary" disabled={busy} onClick={run}><Icon name="search" size={14} />{busy ? "Searching…" : "Run"}</button>
        </div>
      </section>
      {res && (
        <section className="panel glass">
          <header><h2>{res.count} result{res.count === 1 ? "" : "s"}{res.truncated ? " (first 500)" : ""}</h2></header>
          <div className="adv-rows">{(res.rows as Item[]).map(r => (
            <button key={r.dn} type="button" className="adv-row" onClick={() => setOpen(r.dn)}>
              <b>{r.name}</b>{r.kind && <Badge>{r.kind}</Badge>}<small className="mono">{r.dn}</small>
              <span className="adv-kv">{Object.entries(r.attrs as Record<string, string>).filter(([k]) => k !== "objectClass").map(([k, v]) => <span key={k}><i>{k}</i> {v}</span>)}</span>
            </button>))}
            {!res.rows.length && <p className="faint">Nothing matches.</p>}
          </div>
        </section>
      )}
      {open && <AttrEditor call={call} dn={open} can={can} onClose={() => setOpen("")} />}
    </div>
  );
}

export function AttrEditor({ call, dn, can, onClose }: { call: Call; dn: string; can: boolean; onClose: () => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [q, setQ] = useState(""), [edit, setEdit] = useState<{ attr: string; op: string; values: string } | null>(null), [busy, setBusy] = useState(false);
  const load = useCallback(() => { call<Item>("GET", `attrs?dn=${encodeURIComponent(dn)}`).then(setD).catch(e => toast((e as Error).message)); }, [call, dn, toast]);
  useEffect(load, [load]);
  const save = async () => {
    if (!edit) return;
    if (!(await uiConfirm(`${edit.op === "clear" ? "Clear" : edit.op === "remove" ? "Remove values from" : edit.op === "add" ? "Add values to" : "Replace"} ${edit.attr} on this object?`))) return;
    setBusy(true);
    try { const r = await call<Item>("POST", "attr/set", { dn, attr: edit.attr, op: edit.op, values: edit.values.split("\n") }); toast(r.message || "Saved"); setEdit(null); load(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const rows = ((d?.attrs || []) as Item[]).filter(a => !q || a.name.toLowerCase().includes(q.toLowerCase()) || a.values.join(" ").toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Attribute editor" onClose={onClose} width={780}>
      <p className="mono faint" style={{ wordBreak: "break-all", marginTop: 0 }}>{dn}</p>
      <div className="row-flex" style={{ gap: 8, marginBottom: 8 }}>
        <input className="grow" placeholder="Filter attributes…" value={q} onChange={e => setQ(e.target.value)} />
        {can && <button className="btn sm" onClick={() => setEdit({ attr: "", op: "replace", values: "" })}><Icon name="plus" size={14} />Set any attribute</button>}
      </div>
      {!d ? <Skeleton cards={2} /> : (
        <div className="adv-attrs">{rows.map(a => (
          <div key={a.name} className="adv-attr">
            <b className="mono">{a.name}</b>
            <span>{(a.values as string[]).map((v, i) => <span key={i} className="mono">{v}</span>)}</span>
            {can && a.editable && <button className="ib" title={`Edit ${a.name}`} aria-label={`Edit ${a.name}`} onClick={() => setEdit({ attr: a.name, op: "replace", values: (a.values as string[]).join("\n") })}><Icon name="pencil" size={14} /></button>}
          </div>))}
        </div>
      )}
      {!can && <p className="faint">Viewing only. Changing raw attributes is for the superadmin with full access to this console.</p>}
      {edit && (
        <div className="adv-edit glass">
          <label>Attribute<input className="mono" value={edit.attr} onChange={e => setEdit({ ...edit, attr: e.target.value })} placeholder="e.g. extensionAttribute1" /></label>
          <label>Operation<select value={edit.op} onChange={e => setEdit({ ...edit, op: e.target.value })}><option value="replace">Replace all values</option><option value="add">Add values</option><option value="remove">Remove these values</option><option value="clear">Clear (remove every value)</option></select></label>
          {edit.op !== "clear" && <label>Values (one per line)<textarea className="mono" rows={4} value={edit.values} onChange={e => setEdit({ ...edit, values: e.target.value })} /></label>}
          <div className="row-flex" style={{ gap: 8, justifyContent: "flex-end" }}><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" disabled={busy || !edit.attr} onClick={save}>{busy ? "Saving…" : "Save"}</button></div>
        </div>
      )}
    </Modal>
  );
}
