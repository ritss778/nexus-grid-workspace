// Manage → Access groups: one AD group per access level for every control centre, page and feature.
// Creating groups and changing members runs through the AD console with the manager's OWN AD rights (unlock with their
// password); the dashboard's own AD account is read-only. The backend (access_groups.py) keeps one permission rule per group.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError } from "../../api";
import { Icon } from "../../components/bits";
import { SearchBar } from "../../components/ViewMode";
import { PageHeader, Skeleton, UnlockPrompt, uiConfirm, useDialogFocus } from "../../components/ui";
import { useApp } from "../../store";
import "./access.css";

type Member = { username: string; name: string; title: string; enabled: boolean };
type G = { name: string; level: "read" | "modify" | "full"; description: string; exists: boolean; dn: string; members: Member[] };
type Item = { area: string; label: string; section: string; groups: G[] };
type Data = { ou: string; parent: string; ou_name: string; total: number; existing: number; can_write_ad: boolean; items: Item[]; superadmin_only: string[] };
type Person = { username: string; name: string; title: string; dn: string; enabled: boolean };

const TIER: Record<G["level"], [string, string]> = {
  read: ["Read only", "Open and look — no changes"],
  modify: ["Interact", "Everyday actions and changes — delete, wipe, reboot and power-off blocked"],
  full: ["Modify", "Everything, including delete, wipe, reboot and power off"],
};
const tierName = (g: G, n: number) => n === 1 ? (g.level === "full" ? "Access (full)" : "Access") : TIER[g.level][0];

export default function AccessGroups() {
  const { toast } = useApp();
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(""), [q, setQ] = useState(""), [sec, setSec] = useState("all");
  const [open, setOpen] = useState<string | null>(null);                 // group name whose members are shown
  const [busy, setBusy] = useState<{ done: number; total: number; what: string } | null>(null);
  const [unlock, setUnlock] = useState<null | ((ok?: boolean) => void)>(null);
  const unlockRef = useRef<HTMLDivElement>(null);
  const cancelUnlock = useCallback(() => { unlock?.(false); }, [unlock]);
  useDialogFocus(unlockRef, cancelUnlock, !!unlock);
  const load = () => {
    setErr("");
    return api.get<Data>("/api/access-groups").then(setD).catch(e => { const msg = (e as Error).message || "Failed to load access groups"; setErr(msg); toast(msg); });
  };
  useEffect(() => { load(); }, []);                                      // eslint-disable-line react-hooks/exhaustive-deps

  /** an AD console call; asks for the unlock password once and retries */
  const ad = async <T,>(route: string, body: unknown): Promise<T> => {
    try { return await api.post<T>(`/api/console/ad/${route}`, body); }
    catch (e) {
      if (e instanceof ApiError && e.status === 423) { await new Promise<void>((res, rej) => setUnlock(() => (ok?: boolean) => { setUnlock(null); ok === false ? rej(new Error("Cancelled")) : res(); })); return api.post<T>(`/api/console/ad/${route}`, body); }
      throw e;
    }
  };
  const resync = async () => { await api.post("/api/admin/sync", {}).catch(() => { }); await api.post("/api/access-groups/rules", {}).catch(() => { }); await load(); };

  const createMissing = async () => {
    if (!d) return;
    const todo = d.items.flatMap(i => i.groups.filter(g => !g.exists).map(g => g));
    if (!todo.length) return;
    if (!(await uiConfirm({ title: "Create AD security groups", text: `Create ${todo.length} security groups in Active Directory under ${d.ou}? They start empty, so nobody's access changes until you add people.`, confirmLabel: "Create groups" }))) return;
    setBusy({ done: 0, total: todo.length + 1, what: `OU ${d.ou_name}` });
    try {
      try { await ad("ou/create", { parent: d.parent, name: d.ou_name, description: "NEXUS-GRID dashboard access groups — add people to grant access (managed from Manage → Access groups)" }); }
      catch (e) { if (!/already exists/i.test((e as Error).message)) throw e; }
      let made = 0, skipped = 0;
      for (const [i, g] of todo.entries()) {
        setBusy({ done: i + 1, total: todo.length + 1, what: g.name });
        try { await ad("group/create", { ou: d.ou, name: g.name, sam: g.name, scope: "global", type: "security", description: g.description }); made++; }
        catch (e) { if (/already exists/i.test((e as Error).message)) skipped++; else throw e; }
      }
      toast(`${made} groups created${skipped ? `, ${skipped} already existed` : ""}`);
    } catch (e) { toast((e as Error).message); }
    finally { setBusy({ done: 1, total: 1, what: "Reading AD again…" }); await resync(); setBusy(null); }
  };

  const changeMembers = async (g: G, add: string[], remove: string[]) => {
    try { await ad("group/members", { dn: g.dn, add, remove }); toast(add.length ? "Added — access applies within a minute" : "Removed"); await resync(); }
    catch (e) { toast((e as Error).message); }
  };

  const f = q.trim().toLowerCase();
  const items = useMemo(() => (d?.items || []).filter(i => (sec === "all" || i.section === sec) &&
    (!f || i.label.toLowerCase().includes(f) || i.area.includes(f) || i.groups.some(g => g.name.toLowerCase().includes(f) || g.members.some(m => m.name.toLowerCase().includes(f) || m.username.includes(f))))), [d, sec, f]);
  const sections = useMemo(() => [...new Set((d?.items || []).map(i => i.section))], [d]);
  const missing = d ? d.total - d.existing : 0;

  return (
    <div className="page ag">
      <PageHeader title="Access groups" icon="key" sub="One AD group per access level for every control centre, page and feature. Add someone to a group and they get exactly that — nothing else changes." />
      {err && !d ? <div className="glass empty err"><p>{err}</p><button className="btn sm" onClick={load}>Retry</button></div> : !d ? <Skeleton cards={6} /> : <>
        <section className="glass ag-top">
          <div className="ag-status">
            <b>{d.existing} of {d.total} groups exist in AD</b>
            <small>In <code>{d.ou}</code>. Groups only ever add access; a rule for one person still overrides, and {d.superadmin_only.join(", ")} stay superadmin-only (no group can grant them).</small>
            {busy && <div className="ag-prog"><i style={{ width: `${Math.round(busy.done / busy.total * 100)}%` }} /><span>{busy.what} · {busy.done}/{busy.total}</span></div>}
          </div>
          {missing > 0 && <button className="btn primary" disabled={!!busy || !d.can_write_ad} onClick={createMissing} title={d.can_write_ad ? "" : "Needs change access to AD Manager"}>
            <Icon name="plus" size={15} />Create {missing} missing group{missing > 1 ? "s" : ""}</button>}
        </section>
        <div className="ag-legend">{(["read", "modify", "full"] as const).map(l => <span key={l} className={`ag-chip l-${l}`} title={TIER[l][1]}><b>{TIER[l][0]}</b>{TIER[l][1]}</span>)}</div>
        <div className="toolbar ag-bar">
          <SearchBar className="grow" value={q} onChange={setQ} placeholder="Find a console, page, group or person…" debounce={0} />
          <div className="seg">{["all", ...sections].map(s => <button key={s} type="button" className={sec === s ? "on" : ""} onClick={() => setSec(s)}>{s === "all" ? "All" : s}</button>)}</div>
        </div>
        {sections.filter(s => sec === "all" || s === sec).map(s => {
          const list = items.filter(i => i.section === s); if (!list.length) return null;
          return <section key={s} className="ag-sec"><h2>{s} <small>{list.length}</small></h2>
            <div className="ag-list">{list.map(i => <div key={i.area} className="ag-row glass">
              <div className="ag-name"><b>{i.label}</b><small>{i.area}</small></div>
              <div className="ag-tiers">{i.groups.map(g => <button key={g.name} type="button" className={`ag-chip l-${g.level} ${g.exists ? "" : "missing"} ${open === g.name ? "on" : ""}`}
                onClick={() => setOpen(open === g.name ? null : g.name)} title={`${g.name}\n${g.description}`}>
                <b>{tierName(g, i.groups.length)}</b>{g.exists ? <em>{g.members.length} {g.members.length === 1 ? "person" : "people"}</em> : <em>not created</em>}</button>)}</div>
              {i.groups.filter(g => g.name === open).map(g => <Members key={g.name} g={g} tier={tierName(g, i.groups.length)} label={i.label} busy={!!busy} onChange={changeMembers} />)}
            </div>)}</div></section>;
        })}
      </>}
      {unlock && createPortal(<div className="scrim center" style={{ zIndex: 9900 }} onClick={cancelUnlock}><div ref={unlockRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Unlock Active Directory" onClick={e => e.stopPropagation()}><UnlockPrompt label="AD changes" onDone={() => unlock(true)} onCancel={cancelUnlock} /></div></div>, document.body)}
    </div>
  );
}

function Members({ g, tier, label, busy, onChange }: { g: G; tier: string; label: string; busy: boolean; onChange: (g: G, add: string[], remove: string[]) => Promise<void> }) {
  const { toast } = useApp();
  const [q, setQ] = useState(""), [hits, setHits] = useState<Person[]>([]), [work, setWork] = useState(false);
  const t = useRef(0);
  useEffect(() => {
    window.clearTimeout(t.current);
    if (q.trim().length < 2) { setHits([]); return; }
    let alive = true;
    t.current = window.setTimeout(() => api.get<Person[]>(`/api/access-groups/people?q=${encodeURIComponent(q)}`).then(res => { if (alive) setHits(res); }).catch(() => { if (alive) setHits([]); }), 220);
    return () => { alive = false; window.clearTimeout(t.current); };
  }, [q]);
  const run = async (add: string[], remove: string[]) => { setWork(true); try { await onChange(g, add, remove); setQ(""); setHits([]); } finally { setWork(false); } };
  const have = new Set(g.members.map(m => m.username));
  return (
    <div className="ag-members">
      <header><div><b>{label} · {tier}</b><small><code>{g.name}</code> — {g.description.replace(/^NEXUS-GRID dashboard: [^—]+— /, "")}</small></div>
        <button type="button" className="ib sm" title="Copy group name" aria-label="Copy group name" onClick={() => navigator.clipboard?.writeText(g.name).then(() => toast("Group name copied")).catch(() => toast("Copy failed"))}><Icon name="copy" size={14} /></button></header>
      {!g.exists ? <p className="faint">This group isn't in AD yet — use “Create missing groups” above.</p> : <>
        <div className="ag-add"><Icon name="user-plus" size={15} /><input placeholder="Add a person — type a name or login…" value={q} onChange={e => setQ(e.target.value)} disabled={busy || work} />
          {hits.length > 0 && <ul className="ag-hits">{hits.map(h => <li key={h.username}><button type="button" disabled={have.has(h.username) || work} onClick={() => run([h.dn], [])}>
            <b>{h.name}</b><small>{h.username}{h.title ? ` · ${h.title}` : ""}{!h.enabled ? " · disabled" : ""}{have.has(h.username) ? " · already in" : ""}</small></button></li>)}</ul>}</div>
        {g.members.length ? <ul className="ag-mlist">{g.members.map(m => <li key={m.username}><span><b>{m.name}</b><small>{m.username}{m.title ? ` · ${m.title}` : ""}{!m.enabled ? " · disabled" : ""}</small></span>
          <button type="button" className="btn sm" disabled={busy || work} onClick={async () => {
            if (!(await uiConfirm({ title: "Remove member", text: `Remove ${m.name} (${m.username}) from ${g.name}?`, danger: true, confirmLabel: "Remove" }))) return;
            try { const r = await api.get<{ dn: string }>(`/api/access-groups/dn/${encodeURIComponent(m.username)}`); if (r) await run([], [r.dn]); }
            catch (e) { toast((e as Error).message || "Could not look up user DN"); }
          }}>Remove</button></li>)}</ul>
          : <p className="faint">Nobody yet. People added here get “{tier}” on {label}.</p>}
        <p className="faint ag-note">Includes people who are members through another group (nested). Changes are made in AD with your own account and apply within a minute.</p>
      </>}
    </div>
  );
}
