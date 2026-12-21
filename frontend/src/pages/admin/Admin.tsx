import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
const Permissions = lazy(() => import("./Permissions"));
const AccessGroups = lazy(() => import("./AccessGroups"));
const LauncherDevices = lazy(() => import("./LauncherDevices"));
const LauncherMap = lazy(() => import("./LauncherMdm").then(m => ({ default: m.MapPage })));
const LauncherScreen = lazy(() => import("./LauncherMdm").then(m => ({ default: m.ScreenPage })));
const LauncherEnrol = lazy(() => import("./LauncherMdm").then(m => ({ default: m.EnrolPage })));
import { Link, useParams } from "react-router-dom";
import { api } from "../../api";
import { Icon } from "../../components/bits";
import { PageHeader, Skeleton, uiConfirm } from "../../components/ui";
import { ProgressButton } from "../../motion";
import { useApp } from "../../store";
import type { Layout, Tab, Theme } from "../../types";

interface Area { label: string; section: string; levels: string[]; locked?: boolean }
interface Catalog {
  areas: Record<string, Area>; levels: string[]; roles: Record<string, string>;
  departments: { key: string; name: string; ad_group: string; members: number }[]; divisions: { key: string; name: string }[]; groups: string[];
  sync: { at: number; users: number; groups: number; error: string };
}
interface Rule { id: number; subject_kind: string; subject: string; area: string; level: string; note: string; created_by: string; created_at: string }
interface UserRow { username: string; name: string; title: string; enabled: boolean; division: string; department: string; ou: string; role: string; last_login: string | null }
interface LayoutRow { scope_kind: string; scope: string; name: string; data: Partial<Layout> & { priority?: number }; updated_by: string; updated_at: string }

function useCatalog() {
  const [c, setC] = useState<Catalog | null>(null);
  useEffect(() => { let alive = true; api.get<Catalog>("/api/admin/catalog").then(d => alive && setC(d)).catch(() => undefined); return () => { alive = false; }; }, []);
  return c;
}

const Lv = ({ l }: { l: string }) => <span className={`pill lv-${l}`}>{l}</span>;

// ================================================================ people
function Users() {
  const cat = useCatalog();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<UserRow[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => api.get<UserRow[]>(`/api/admin/users?q=${encodeURIComponent(q)}`).then(d => alive && setRows(Array.isArray(d) ? d : [])).catch(() => { if (alive) setRows([]); }), 200);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  return (
    <div className="page">
      <PageHeader title="People & access" icon="settings" sub={<>Everyone comes from Samba AD (synced every 5 minutes{cat?.sync?.at ? ` · last sync ${new Date(cat.sync.at * 1000).toLocaleTimeString()} · ${cat.sync.users} people, ${cat.sync.groups} groups` : ""}). Pick someone to see exactly what they get and why.</>} />
      <div className="grid2" style={{ alignItems: "start" }}>
        <section className="panel glass">
          <header><h2>Directory</h2><small>{rows.length} shown</small></header>
          <input className="input" style={{ width: "100%", marginBottom: 10 }} placeholder="Search by name or user name" value={q} onChange={e => setQ(e.target.value)} />
          <div style={{ maxHeight: "calc(var(--vh1, 100vh) * 0.65)", overflow: "auto" }}>
            <table className="t"><thead><tr><th>Name</th><th>Division · department</th><th>Role</th></tr></thead>
              <tbody>{rows.map(u => (
                <tr key={u.username} onClick={() => setSel(u.username)} style={{ cursor: "pointer", opacity: u.enabled ? 1 : .45 }}>
                  <td><b>{u.name}</b><div className="faint">{u.username}{u.title ? ` · ${u.title}` : ""}</div></td>
                  <td>{u.division || "company"}{u.department ? ` · ${u.department}` : ""}<div className="faint" style={{ fontSize: 11 }}>{u.ou}</div></td>
                  <td>{cat?.roles?.[u.role] || u.role}{!u.enabled && <div className="err" style={{ fontSize: 11 }}>disabled</div>}</td>
                </tr>))}</tbody></table>
          </div>
        </section>
        {sel ? <UserDetail username={sel} /> : <section className="panel glass empty">Select a person.</section>}
      </div>
    </div>
  );
}

function UserDetail({ username }: { username: string }) {
  const [d, setD] = useState<{ name: string; groups: string[]; role: string; division: string; department: string; ou: string; access: Record<string, { level: string; why: string }>; layout_source: Record<string, unknown> } | null>(null);
  const [pv, setPv] = useState<{ layout: Layout; consoles: Record<string, { label: string; level: string }> } | null>(null);
  const [err, setErr] = useState("");
  const cat = useCatalog();
  useEffect(() => {
    let alive = true;
    setD(null); setPv(null); setErr("");
    api.get<typeof d>(`/api/admin/users/${encodeURIComponent(username)}`).then(x => alive && setD(x)).catch(e => alive && setErr((e as Error).message));
    api.get<typeof pv>(`/api/admin/preview/${encodeURIComponent(username)}`).then(x => alive && setPv(x)).catch(() => undefined);
    return () => { alive = false; };
  }, [username]);
  if (err) return <section className="panel glass empty err">{err}</section>;
  if (!d || !cat) return <section className="panel glass"><Skeleton rows={6} /></section>;
  const sections: Record<string, string[]> = {};
  for (const [a, info] of Object.entries(cat.areas)) (sections[info.section] ||= []).push(a);
  return (
    <section className="panel glass">
      <header><h2>{d.name}</h2><small>{cat.roles[d.role]} · {d.division || "company"}{d.department ? ` · ${d.department}` : ""}</small></header>
      <div className="faint" style={{ fontSize: 12 }}>{d.ou}</div>
      <details style={{ margin: "8px 0" }}><summary className="muted" style={{ cursor: "pointer" }}>{d.groups.length} AD groups (nested included)</summary><div className="chips" style={{ marginTop: 6 }}>{d.groups.map(g => <span key={g} className="chip">{g}</span>)}</div></details>
      {pv && <div style={{ margin: "8px 0" }}><b style={{ fontSize: 13 }}>Sees these tabs</b><div className="chips" style={{ marginTop: 6 }}>{(pv.layout?.tabs || []).map(t => <span key={t.key} className="chip">{t.label}</span>)}</div>
        <div className="faint" style={{ fontSize: 12 }}>Layout from {Object.entries(d.layout_source).map(([k, v]) => `${k}: ${typeof v === "string" ? v : Object.values(v as object)[0]}`).join(" · ")}</div></div>}
      <div style={{ maxHeight: "calc(var(--vh1, 100vh) * 0.48)", overflow: "auto" }}>
        {Object.entries(sections).map(([s, areas]) => (
          <table key={s} className="t" style={{ marginBottom: 10 }}><thead><tr><th>{s}</th><th>Level</th><th>Why</th></tr></thead>
            <tbody>{areas.map(a => <tr key={a}><td>{cat.areas[a].label}</td><td><Lv l={d.access[a]?.level || "none"} /></td><td className="faint">{d.access[a]?.why || ""}</td></tr>)}</tbody></table>
        ))}
      </div>
    </section>
  );
}

// ================================================================ permission rules
function Rules() {
  const cat = useCatalog();
  const { me, can, toast } = useApp();
  const canEdit = can("feature:permissions", "full") || me.user.manager;
  const [rules, setRules] = useState<Rule[]>([]);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ subject_kind: "department", subject: "", area: "", level: "read", note: "" });
  const load = () => api.get<Rule[]>("/api/admin/rules").then(r => setRules(Array.isArray(r) ? r : [])).catch(() => undefined);
  useEffect(() => { load(); }, []);
  if (!cat) return <div className="page"><Skeleton cards={3} /></div>;
  const subjects = f.subject_kind === "department" ? (cat.departments || []).map(d => [d.key, d.name]) : f.subject_kind === "division" ? (cat.divisions || []).map(d => [d.key, d.name])
    : f.subject_kind === "role" ? Object.entries(cat.roles || {}) : f.subject_kind === "group" ? (cat.groups || []).map(g => [g.toLowerCase(), g]) : [];
  const levels = (cat.areas || {})[f.area]?.levels || cat.levels || [];
  const add = async () => {
    if (busy || !f.subject || !f.area) return;
    setBusy(true);
    try { await api.post("/api/admin/rules", f); toast("Rule saved — applies on everyone's next click"); setF({ ...f, subject: "", note: "" }); load(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const label = (r: Rule) => r.subject_kind === "department" ? (cat.departments || []).find(d => d.key === r.subject)?.name || r.subject : r.subject;
  return (
    <div className="page">
      <PageHeader title="Permissions" icon="settings" sub={<>Order of precedence: a rule for the person → the highest of their group / department / division rules → a rule for their role → the role's default. Superadmins always have complete access. Every rule is enforced on the server.</>} />
      {canEdit && <section className="panel glass">
        <header><h2>Add or change a rule</h2></header>
        <div className="row-flex" style={{ alignItems: "end" }}>
          <div className="field"><label>Applies to</label>
            <select className="input" value={f.subject_kind} onChange={e => setF({ ...f, subject_kind: e.target.value, subject: "" })}>
              {["department", "division", "group", "role", "user"].map(k => <option key={k}>{k}</option>)}</select></div>
          <div className="field" style={{ minWidth: 220 }}><label>Who</label>
            {subjects.length ? <select className="input" value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })}><option value="">— pick —</option>{subjects.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              : <input className="input" placeholder="user name, e.g. amorgan" value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} />}</div>
          <div className="field" style={{ minWidth: 240 }}><label>Area</label>
            <select className="input" value={f.area} onChange={e => setF({ ...f, area: e.target.value, level: cat.areas[e.target.value]?.levels.includes(f.level) ? f.level : cat.areas[e.target.value]?.levels[0] || "none" })}>
              <option value="">— pick —</option>
              {["Tabs", "Admin consoles", "Features"].map(s => <optgroup key={s} label={s}>{Object.entries(cat.areas || {}).filter(([, a]) => a.section === s && !a.locked).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}</optgroup>)}
            </select></div>
          <div className="field"><label>Level</label><select className="input" value={f.level} onChange={e => setF({ ...f, level: e.target.value })}>{levels.map(l => <option key={l}>{l}</option>)}</select></div>
          <div className="field" style={{ flex: 1, minWidth: 160 }}><label>Note (why)</label><input className="input" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></div>
          <button className="btn primary" disabled={busy || !f.subject || !f.area} onClick={add}>{busy ? "Saving…" : "Save rule"}</button>
        </div>
      </section>}
      <section className="panel glass">
        <header><h2>Rules</h2><small>{rules.length}</small></header>
        <div className="fl-table-wrap">
        <table className="t"><thead><tr><th>Who</th><th>Area</th><th>Level</th><th>Note</th><th>By</th>{canEdit && <th />}</tr></thead>
          <tbody>{rules.map(r => (
            <tr key={r.id}><td><span className="faint">{r.subject_kind}</span> {label(r)}</td><td>{cat.areas[r.area]?.label || r.area}</td><td><Lv l={r.level} /></td>
              <td className="faint">{r.note}</td><td className="faint">{r.created_by}</td>
              {canEdit && <td><button className="btn sm danger" disabled={busy} onClick={async () => { if (!(await uiConfirm({ title: "Remove permission rule", text: `Remove ${cat.areas[r.area]?.label || r.area} rule for ${label(r)}?`, danger: true, confirmLabel: "Remove" }))) return; setBusy(true); try { await api.del(`/api/admin/rules/${r.id}`); load(); toast("Rule removed"); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } }}>Remove</button></td>}</tr>))}</tbody></table>
        </div>
      </section>
    </div>
  );
}

// ================================================================ department designs
const ALL_PANELS: [string, string][] = [["for-you", "For you"], ["tasks", "My tasks"], ["cctv", "CCTV motion"], ["health", "Estate health"], ["guests", "Busiest guests"], ["traffic", "Internet traffic"], ["speedtest", "Speed test"], ["kpis", "Key numbers"]];
const COLOURS: [string, string][] = [["#64d2ff", "#5e5ce6"], ["#30d158", "#00a86b"], ["#ff9f0a", "#ff6a3d"], ["#bf5af2", "#5e5ce6"], ["#ff6ad5", "#bf5af2"], ["#ff6961", "#ff9f0a"], ["#ffd60a", "#30d158"], ["#5ef0e0", "#0a84ff"]];

function Layouts() {
  const cat = useCatalog();
  const { me, can, toast, reload } = useApp();
  const canEdit = can("feature:layout_edit", "full") || me.user.manager;
  const [rows, setRows] = useState<LayoutRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<{ kind: string; scope: string }>({ kind: "department", scope: "management" });
  const [draft, setDraft] = useState<Partial<Layout> & { priority?: number }>({});
  const load = () => api.get<LayoutRow[]>("/api/admin/layouts").then(r => setRows(Array.isArray(r) ? r : [])).catch(e => toast((e as Error).message));
  useEffect(() => { load(); }, []);
  const cur = rows.find(r => r.scope_kind === scope.kind && r.scope === scope.scope);
  useEffect(() => { setDraft(JSON.parse(JSON.stringify(cur?.data || {}))); }, [cur?.updated_at, scope.kind, scope.scope]); // eslint-disable-line
  // templates: every saved layout's tabs, to start a department from
  const templates = rows.filter(r => r.data.tabs?.length);
  const allTabs = useMemo(() => {
    const m = new Map<string, Tab>();
    for (const r of templates) for (const t of r.data.tabs || []) if (!m.has(t.key)) m.set(t.key, t);
    return [...m.values()];
  }, [rows]); // eslint-disable-line
  if (!cat) return <div className="page"><Skeleton cards={3} /></div>;
  const opts = scope.kind === "department" ? (cat.departments || []).map(d => [d.key, `${d.name} (${d.members})`]) : scope.kind === "division" ? (cat.divisions || []).map(d => [d.key, d.name])
    : scope.kind === "role" ? Object.entries(cat.roles || {}) : scope.kind === "group" ? (cat.groups || []).map(g => [g.toLowerCase(), g]) : [];
  const theme: Theme = draft.theme || {};
  const setTheme = (t: Partial<Theme>) => setDraft({ ...draft, theme: { ...theme, ...t } });
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try { await api.put(`/api/admin/layouts/${scope.kind}/${scope.kind === "default" ? "-" : encodeURIComponent(scope.scope)}`, { name: "", data: draft }); toast("Saved — people see it on their next page load"); load(); reload(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const tabs = draft.tabs;
  const toggleTab = (t: Tab) => setDraft({ ...draft, tabs: tabs?.some(x => x.key === t.key) ? tabs.filter(x => x.key !== t.key) : [...(tabs || []), t] });
  const moveTab = (i: number, d: number) => { if (!tabs) return; const a = [...tabs]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setDraft({ ...draft, tabs: a }); };
  const toggleGroup = (tk: string, g: { name: string; cards: string[] }) => setDraft({
    ...draft, tabs: tabs?.map(t => t.key !== tk ? t : { ...t, groups: t.groups.some(x => x.name === g.name) ? t.groups.filter(x => x.name !== g.name) : [...t.groups, g] }),
  });
  const panels = draft.home_panels;
  return (
    <div className="page">
      <PageHeader title="Department designs" icon="settings" sub={<>What each department, division, role, group or person sees: tabs and card groups, Home panels and the look. The most specific design wins, field by field (person → group → department → division → role → everyone). IT staff roles keep the master dashboard over their division. Fields left on “inherit” come from the next level. Permissions still apply on top.</>} />
      <section className="panel glass">
        <div className="row-flex" style={{ alignItems: "end" }}>
          <div className="field"><label>Design for</label>
            <select className="input" value={scope.kind} onChange={e => setScope({ kind: e.target.value, scope: e.target.value === "default" ? "" : "" })}>
              {["department", "division", "role", "group", "user", "default"].map(k => <option key={k} value={k}>{k === "default" ? "everyone (default)" : k}</option>)}</select></div>
          {scope.kind !== "default" && <div className="field" style={{ minWidth: 260 }}><label>Which</label>
            {opts.length ? <select className="input" value={scope.scope} onChange={e => setScope({ ...scope, scope: e.target.value })}><option value="">— pick —</option>{opts.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              : <input className="input" placeholder="user name" value={scope.scope} onChange={e => setScope({ ...scope, scope: e.target.value.toLowerCase() })} />}</div>}
          <span className="faint" style={{ fontSize: 12 }}>{cur ? `Saved by ${cur.updated_by} · ${new Date(cur.updated_at).toLocaleString()}` : "No design yet — everything inherits."}</span>
          <span className="spacer" />
          {canEdit && cur && scope.kind !== "default" && <button className="btn danger" disabled={busy} onClick={async () => { if (!(await uiConfirm({ title: "Remove design", text: `Remove custom design for ${scope.kind} “${scope.scope}”? It will inherit again.`, danger: true, confirmLabel: "Remove" }))) return; setBusy(true); try { await api.del(`/api/admin/layouts/${scope.kind}/${encodeURIComponent(scope.scope)}`); load(); toast("Removed — inherits again"); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } }}>Remove design</button>}
          {canEdit ? <button className="btn primary" disabled={busy || (scope.kind !== "default" && !scope.scope)} onClick={save}>{busy ? "Saving…" : "Save design"}</button> : <span className="pill lv-read">Read-only</span>}
        </div>
        <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>Existing designs: {rows.map(r => <button key={r.scope_kind + r.scope} className="chip" style={{ margin: 2 }} onClick={() => setScope({ kind: r.scope_kind, scope: r.scope })}>{r.scope_kind}{r.scope ? `: ${r.scope}` : ""}</button>)}</div>
      </section>

      {(scope.kind === "default" || scope.scope) && <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><div className="grid2" style={{ alignItems: "start" }}>
        <section className="panel glass">
          <header><h2>Look</h2><label className="chk" style={{ marginLeft: "auto" }}><input type="checkbox" checked={!!draft.theme} onChange={e => setDraft({ ...draft, theme: e.target.checked ? { style: "android" } : undefined })} />Set a look here</label></header>
          {draft.theme ? <div style={{ display: "grid", gap: 12 }}>
            <div className="row-flex"><button className={"stylecard" + (theme.style === "ios" ? " on" : "")} onClick={() => setTheme({ style: "ios" })}><b>iOS</b><small>Liquid Glass</small></button>
              <button className={"stylecard" + (theme.style !== "ios" ? " on" : "")} onClick={() => setTheme({ style: "android" })}><b>Android 17</b><small>Material 3 Expressive</small></button></div>
            <div className="swatches">{COLOURS.map(([a, b]) => <button key={a} className={"swatch" + (theme.accent === a ? " on" : "")} style={{ ["--a" as string]: a, ["--b" as string]: b }} onClick={() => setTheme({ accent: a, accent2: b })} />)}
              <input type="color" value={theme.accent || "#64d2ff"} onChange={e => setTheme({ accent: e.target.value })} title="Own colour" /><input type="color" value={theme.accent2 || "#5e5ce6"} onChange={e => setTheme({ accent2: e.target.value })} title="Second colour" /></div>
            <div className="field"><label>Wallpaper (living, or url:https://… picture)</label><input className="input" value={theme.wallpaper || ""} placeholder="living" onChange={e => setTheme({ wallpaper: e.target.value || undefined })} /></div>
            <label className="chk"><input type="checkbox" checked={!!theme.lock} onChange={e => setTheme({ lock: e.target.checked })} />Lock it — people in this {scope.kind} cannot change their theme</label>
            <div style={{ height: 60, borderRadius: 14, background: `linear-gradient(135deg, ${theme.accent2 || "#5e5ce6"}, ${theme.accent || "#64d2ff"})` }} />
          </div> : <div className="faint">Inherits the look.</div>}
          <header style={{ marginTop: 18 }}><h2>Home</h2><label className="chk" style={{ marginLeft: "auto" }}><input type="checkbox" checked={!!panels} onChange={e => setDraft({ ...draft, home_panels: e.target.checked ? ["for-you", "tasks"] : undefined })} />Set Home panels here</label></header>
          {panels ? <div style={{ display: "grid", gap: 6 }}>{ALL_PANELS.map(([k, l]) => <label key={k} className="chk"><input type="checkbox" checked={panels.includes(k)} onChange={() => setDraft({ ...draft, home_panels: panels.includes(k) ? panels.filter(x => x !== k) : [...panels, k] })} />{l}</label>)}
            <div className="faint" style={{ fontSize: 12 }}>Panels that need a permission (CCTV, estate numbers, alerts) only show to people who have it.</div></div> : <div className="faint">Inherits Home panels.</div>}
          <div className="field" style={{ marginTop: 14 }}><label>Greeting line (empty = inherit)</label><input className="input" value={draft.greeting || ""} onChange={e => setDraft({ ...draft, greeting: e.target.value || undefined })} /></div>
        </section>
        <section className="panel glass">
          <header><h2>Tabs & cards</h2>
            <label className="chk" style={{ marginLeft: "auto" }}><input type="checkbox" checked={!!tabs} onChange={e => setDraft({ ...draft, tabs: e.target.checked ? [] : undefined })} />Set tabs here</label></header>
          {tabs ? <>
            <div className="row-flex" style={{ marginBottom: 10 }}><span className="muted" style={{ fontSize: 12 }}>Start from:</span>
              {templates.map(r => <button key={r.scope_kind + r.scope} className="btn sm" onClick={() => setDraft({ ...draft, tabs: JSON.parse(JSON.stringify(r.data.tabs)) })}>{r.name || `${r.scope_kind} ${r.scope}`}</button>)}</div>
            {tabs.map((t, i) => (
              <div key={t.key} className="rcard" style={{ marginBottom: 8 }}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}><b>{t.label}</b>
                  <span className="row-flex"><button className="btn sm" aria-label={`Move ${t.label} up`} title="Move up" onClick={() => moveTab(i, -1)}>▲</button><button className="btn sm" aria-label={`Move ${t.label} down`} title="Move down" onClick={() => moveTab(i, 1)}>▼</button><button className="btn sm danger" onClick={() => toggleTab(t)}>Remove</button></span></div>
                <div className="chips" style={{ marginTop: 6 }}>
                  {(allTabs.find(x => x.key === t.key)?.groups || t.groups).map(g => <label key={g.name} className="chk" style={{ padding: "3px 8px" }}><input type="checkbox" checked={t.groups.some(x => x.name === g.name)} onChange={() => toggleGroup(t.key, g)} />{g.name} <span className="faint">{g.cards.length}</span></label>)}
                </div>
              </div>
            ))}
            <div className="row-flex">{allTabs.filter(t => !tabs.some(x => x.key === t.key)).map(t => <button key={t.key} className="btn sm" onClick={() => toggleTab(t)}>+ {t.label}</button>)}</div>
          </> : <div className="faint">Inherits tabs.</div>}
        </section>
      </div></fieldset>}
    </div>
  );
}

// ================================================================ sessions, audit, switches
function System() {
  const { me, can, toast } = useApp();
  const canEdit = can("feature:permissions", "full") || me.user.manager;
  const [s, setS] = useState<{ id: string; user: string; name: string; ip: string; method: string; created: string; last_seen: string; agent: string }[]>([]);
  const [a, setA] = useState<{ at: string; actor: string; action: string; target: string; ip: string; detail: object }[]>([]);
  const [sw, setSw] = useState<{ pwlogin: boolean } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = () => {
    api.get<typeof s>("/api/admin/sessions").then(r => setS(Array.isArray(r) ? r : [])).catch(e => toast((e as Error).message));
    api.get<typeof a>("/api/admin/audit").then(r => setA(Array.isArray(r) ? r : [])).catch(() => undefined);
    api.get<{ pwlogin: boolean }>("/api/admin/switches").then(setSw).catch(() => undefined);
  };
  useEffect(load, []); // eslint-disable-line
  return (
    <div className="page">
      <PageHeader title="Sessions & audit" icon="settings" sub={<>Sessions live in the database: restarting the app no longer signs anybody out. Every change is in the audit log.</>} />
      {canEdit && <section className="panel glass">
        <header><h2>Switches</h2></header>
        <div className="row-flex">
          <label className="sw"><input type="checkbox" checked={!!sw?.pwlogin} onChange={async e => { try { const r = await api.put<{ pwlogin: boolean }>("/api/admin/switches/pwlogin", { on: e.target.checked }); setSw(r); toast(r.pwlogin ? "Password sign-in is ON (break-glass)" : "Password sign-in is off"); } catch (err) { toast((err as Error).message); } }} /><i />Password sign-in (break-glass, for when single sign-on is down)</label>
          <ProgressButton className="btn sm" onAction={async () => { try { const r = await api.post<{ users: number }>("/api/admin/sync"); toast(`AD synced: ${r.users} people`); return true; } catch (err) { toast((err as Error).message); return false; } }} doneLabel="Synced">Sync AD now</ProgressButton>
        </div>
      </section>}
      <section className="panel glass">
        <header><h2>Signed in now</h2><small>{s.length}</small></header>
        <div className="fl-table-wrap">
        <table className="t"><thead><tr><th>Person</th><th>From</th><th>How</th><th>Since</th><th>Last seen</th>{canEdit && <th />}</tr></thead>
          <tbody>{s.map(x => <tr key={x.id}><td><b>{x.name}</b> <span className="faint">{x.user}</span></td><td>{x.ip}<div className="faint" style={{ fontSize: 11 }}>{x.agent}</div></td><td>{x.method}</td>
            <td>{new Date(x.created).toLocaleString()}</td><td>{new Date(x.last_seen).toLocaleTimeString()}</td>
            {canEdit && <td><button className="btn sm danger" disabled={busyId === x.id} onClick={async () => { if (!(await uiConfirm({ title: "Sign out session", text: `End active session for ${x.name} (${x.user}) from ${x.ip}?`, danger: true, confirmLabel: "Sign out" }))) return; setBusyId(x.id); try { await api.del(`/api/admin/sessions/${x.id}`); load(); toast("Session ended"); } catch (err) { toast((err as Error).message); } finally { setBusyId(null); } }}>{busyId === x.id ? "Signing out…" : "Sign out"}</button></td>}</tr>)}</tbody></table>
        </div>
      </section>
      <section className="panel glass">
        <header><h2>Audit log</h2><small>latest 200</small></header>
        <div style={{ maxHeight: "calc(var(--vh1, 100vh) * 0.5)", overflow: "auto" }}>
          <table className="t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Target</th><th>Detail</th></tr></thead>
            <tbody>{a.map((x, i) => <tr key={i}><td>{new Date(x.at).toLocaleString()}</td><td>{x.actor}</td><td>{x.action}</td><td>{x.target}</td><td className="faint">{JSON.stringify(x.detail)}</td></tr>)}</tbody></table>
        </div>
      </section>
    </div>
  );
}

// One Access & permissions hub: the five admin pages share this tab bar and the precedence strip.
const ACCESS_TABS: [string, string, string][] = [["users", "People & effective access", "users"], ["rules", "Rules", "lock"], ["access", "Groups & roles", "key"], ["layouts", "Department templates", "layout-grid"], ["system", "Sessions & audit", "clock"]];
function AccessHub({ page, children }: { page: string; children: ReactNode }) {
  return (
    <div className="acc-hub">
      <nav className="acc-tabs" role="tablist" aria-label="Access & permissions">
        {ACCESS_TABS.map(([k, l, ic]) => <Link key={k} role="tab" aria-selected={page === k} className={page === k ? "on" : ""} to={`/manage/${k}`}><Icon name={ic} size={14} />{l}</Link>)}
      </nav>
      <div className="acc-prec" aria-label="Which rule wins">
        <span className="faint">Which rule wins:</span><b>Person</b><i>›</i><b>Group / Department / Division</b><small className="faint">(highest of these)</small><i>›</i><b>Role</b><i>›</i><b>Default</b>
      </div>
      {children}
    </div>
  );
}

export default function Admin() {
  const { page = "users" } = useParams();
  const inner = <AdminPage />;
  return ACCESS_TABS.some(t => t[0] === page) ? <AccessHub page={page}>{inner}</AccessHub> : inner;
}

function AdminPage() {
  const { page } = useParams();
  const { me, can } = useApp();
  const canLayouts = can("feature:layout_edit") || me.user.manager;
  const canPerms = can("feature:permissions") || me.user.manager;
  if (page === "layouts") return canLayouts ? <Layouts /> : <div className="glass empty">Department designs are not part of your access.</div>;
  if (!canPerms) return <div className="glass empty">Only the dashboard managers or viewers can open this.</div>;
  if (page === "access") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><AccessGroups /></Suspense>;
  if (page === "rules") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><Permissions /></Suspense>;
  if (page === "launcher") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><LauncherDevices /></Suspense>;
  if (page === "launcher-map") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><LauncherMap /></Suspense>;
  if (page === "launcher-screen") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><LauncherScreen /></Suspense>;
  if (page === "launcher-enrol") return <Suspense fallback={<div className="page"><Skeleton cards={4} /></div>}><LauncherEnrol /></Suspense>;
  if (page === "rules-classic") return <ClassicPermissions />;
  if (page === "rules-table") return <Rules />;
  if (page === "system") return <System />;
  return <Users />;
}


// The original Permissions page (embed mode), now backed by the new permission engine.
function ClassicPermissions() {
  return (
    <div className="page" style={{ height: "100%" }}>
      <PageHeader title="Permissions" icon="lock" sub="Raise or lower one person's, group's, department's, division's or role's access to a tab, console or feature. Managers always keep full access."
        actions={<Link className="btn sm" to="/manage/users">Who has what, and why</Link>} />
      <iframe title="Permissions" src="/app/api/compat/permissions-page?embed=1" style={{ width: "100%", minHeight: "calc(var(--vh1, 100vh) - 220px)", border: 0, borderRadius: "var(--radius)", background: "transparent" }} />
    </div>
  );
}
