// Permission manager: 1) pick who (type a name — people, groups, departments, divisions and roles are suggested),
// 2) set each tab, console and feature with one tap (Default = no rule; the person's role, department and groups decide).
// Every change is saved at once and applies on their next click. Managers always keep full access.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { Icon } from "../../components/bits";
import { Badge, Modal, PageHeader, Skeleton, uiConfirm, useWide } from "../../components/ui";
import { useApp } from "../../store";

interface Area { label: string; section: string; levels: string[]; locked?: boolean }
interface Catalog { areas: Record<string, Area>; levels: string[]; roles: Record<string, string>; departments: { key: string; name: string; ad_group: string; members: number }[]; divisions: { key: string; name: string }[]; groups: string[] }
interface Rule { id: number; subject_kind: string; subject: string; area: string; level: string; note: string; created_by: string; created_at: string }
interface Subject { kind: "user" | "group" | "department" | "division" | "role"; key: string; label: string; sub?: string }
const KIND: Record<string, [string, string]> = { user: ["Person", "users"], group: ["AD group", "shield"], department: ["Department", "building"], division: ["Division", "layers"], role: ["Role", "key"] };
const LV_LABEL: Record<string, string> = { none: "No access", read: "View", modify: "Change", full: "Full" };

export default function Permissions() {
  useWide();
  const { me, can, toast } = useApp();
  const canEdit = can("feature:permissions", "full") || me.user.manager;
  const [cat, setCat] = useState<Catalog | null>(null), [catErr, setCatErr] = useState(""), [rules, setRules] = useState<Rule[]>([]);
  const [subj, setSubj] = useState<Subject | null>(() => { try { return JSON.parse(sessionStorage.getItem("nexus-perm-subj") || "null"); } catch { return null; } });
  const [eff, setEff] = useState<Record<string, { level: string; why: string }> | null>(null);
  const [cloneOpen, setCloneOpen] = useState(false);
  const cloneFrom = async (src: Subject) => {
    if (!subj) return;
    const n = rules.filter(r => r.subject_kind === src.kind && r.subject === src.key.toLowerCase()).length;
    if (!n) { toast(`${src.label} has no rules of its own (only defaults), so there is nothing to copy.`); return; }
    if (!(await uiConfirm({ title: "Copy permissions", text: `Copy ${n} rule${n === 1 ? "" : "s"} from ${src.label} to ${subj.label}? Rules for the same tabs or consoles are overwritten; their other rules stay.`, confirmLabel: "Copy" }))) return;
    try { const r = await api.post<{ copied: number }>("/api/admin/rules/clone", { from_kind: src.kind, from_subject: src.key, to_kind: subj.kind, to_subject: subj.key }); toast(`Copied ${r.copied} rules`); setCloneOpen(false); load(); setSubj({ ...subj }); }
    catch (e) { toast((e as Error).message); }
  };
  const [sec, setSec] = useState("All"), [aq, setAq] = useState(""), [rq, setRq] = useState(""), [busy, setBusy] = useState("");
  const load = () => api.get<Rule[]>("/api/admin/rules").then(r => setRules(Array.isArray(r) ? r : [])).catch(e => toast((e as Error).message));
  const loadCat = () => { setCatErr(""); api.get<Catalog>("/api/admin/catalog").then(setCat).catch(e => { const msg = (e as Error).message || "Failed to load catalog"; setCatErr(msg); toast(msg); }); };
  useEffect(() => { loadCat(); load(); }, []); // eslint-disable-line
  useEffect(() => {
    try { sessionStorage.setItem("nexus-perm-subj", JSON.stringify(subj)); } catch { /* private */ }
    setEff(null);
    if (subj?.kind !== "user") return;
    let alive = true;
    api.get<{ access: Record<string, { level: string; why: string }> }>(`/api/admin/users/${encodeURIComponent(subj.key)}`)
      .then(d => { if (alive) setEff(d.access); })
      .catch(() => { if (alive) setEff({}); });
    return () => { alive = false; };
  }, [subj, rules]);
  const sections = useMemo(() => (cat?.areas ? ["All", ...new Set(Object.values(cat.areas).map(a => a.section))] : []), [cat]);
  if (catErr && !cat) return <div className="page"><PageHeader title="Permissions" icon="lock" /><div className="glass empty err" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}><span>{catErr}</span><button className="btn sm" onClick={() => { loadCat(); load(); }}>Retry</button></div></div>;
  if (!cat) return <div className="page"><PageHeader title="Permissions" icon="lock" /><Skeleton cards={6} /></div>;
  const areaMap = cat.areas || {};
  const mine = (k: string) => rules.find(r => subj && r.subject_kind === subj.kind && r.subject === subj.key.toLowerCase() && r.area === k);
  const saveRule = async (area: string, level: string | null) => {
    if (!subj) return;
    const r = mine(area);
    if (level === null) { if (r) await api.del(`/api/admin/rules/${r.id}`); }
    else await api.post("/api/admin/rules", { subject_kind: subj.kind, subject: subj.key, area, level, note: "" });
  };
  const set = async (area: string, level: string | null) => {
    if (!subj) return;
    setBusy(area);
    try {
      await saveRule(area, level);
      await load();
      toast(`${subj.label} · ${areaMap[area]?.label || area}: ${level === null ? "back to default" : LV_LABEL[level] || level}`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  };
  const setSection = async (s: string, level: string | null) => {
    if (!subj) return;
    const targets = Object.entries(areaMap).filter(([, a]) => a.section === s && !a.locked && (level === null || a.levels.includes(level)));
    if (!targets.length) return;
    setBusy(s);
    try {
      await Promise.all(targets.map(([k]) => saveRule(k, level)));
      await load();
      toast(`${subj.label} · ${s}: ${level === null ? "back to default" : LV_LABEL[level] || level}`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  };
  const areas = Object.entries(areaMap).filter(([k, a]) => (sec === "All" || a.section === sec) && (!aq || `${a.label} ${k} ${a.section}`.toLowerCase().includes(aq.toLowerCase())));
  const bySec = areas.reduce<Record<string, [string, Area][]>>((m, x) => ((m[x[1].section] ||= []).push(x), m), {});
  const subjLabel = (r: Rule) => (r.subject_kind === "department" ? (cat.departments || []).find(d => d.key === r.subject)?.name : r.subject_kind === "division" ? (cat.divisions || []).find(d => d.key === r.subject)?.name : r.subject_kind === "role" ? cat.roles?.[r.subject] : null) || r.subject;
  const grouped = rules.filter(r => !rq || `${r.subject} ${subjLabel(r)} ${areaMap[r.area]?.label || r.area}`.toLowerCase().includes(rq.toLowerCase()))
    .reduce<Record<string, Rule[]>>((m, r) => ((m[`${r.subject_kind}\n${r.subject}`] ||= []).push(r), m), {});
  const nRules = subj ? rules.filter(r => r.subject_kind === subj.kind && r.subject === subj.key.toLowerCase()).length : 0;
  return (
    <div className="page">
      <PageHeader title="Permissions" icon="lock" color={["#ff9f0a", "#ff375f"]} sub="Pick who, then tap the access they should have. Changes save at once. Managers always keep full access."
        actions={<>{!canEdit && <span className="pill lv-read">Read-only</span>}<Link className="btn sm" to="/manage/users"><Icon name="users" size={14} />Who has what, and why</Link></>} />
      <div className="pm">
        <div className="pm-main">
          <section className="panel glass pm-who">
            <header><h2><span className="pb-n">1</span>Who</h2>{subj && <button className="btn sm" onClick={() => setSubj(null)}><Icon name="x" size={14} />Change</button>}</header>
            {subj ? (
              <div className="pm-subj"><span className="en-ic" style={{ background: "linear-gradient(135deg,#ff9f0a,#ff375f)" }}><Icon name={KIND[subj.kind][1]} size={20} /></span>
                <div style={{ flex: 1 }}><b>{subj.label}</b><small>{KIND[subj.kind][0]}{subj.sub ? ` · ${subj.sub}` : ""} · {nRules} rule{nRules === 1 ? "" : "s"}</small></div>
                {canEdit && <button className="btn sm" onClick={() => setCloneOpen(true)} title="Copy every rule of another person, group or role to this one"><Icon name="copy" size={14} />Copy rules from…</button>}</div>
            ) : <WhoPicker cat={cat} onPick={setSubj} />}
          </section>
          {cloneOpen && cat && <Modal title={`Copy rules to ${subj?.label || ""}`} onClose={() => setCloneOpen(false)}><WhoPicker cat={cat} onPick={cloneFrom} /></Modal>}
          {subj && <section className="panel glass">
            <header><h2><span className="pb-n">2</span>What {subj.label} can use</h2><small>{subj.kind === "user" ? "“Now” shows what they get today and why." : "Default = this rule doesn't exist; the person's own role, department and groups decide."}</small></header>
            <div className="toolbar flat" style={{ padding: "0 0 10px" }}>
              <div className="search2" style={{ flex: "1 1 200px" }}><Icon name="search" size={15} /><input placeholder="Find a tab, console or feature…" value={aq} onChange={e => setAq(e.target.value)} /></div>
            </div>
            <nav className="ctabs2" style={{ margin: "0 0 12px" }}>{sections.map(s => <button key={s} className={sec === s ? "on" : ""} onClick={() => setSec(s)}>{s}</button>)}</nav>
            {Object.entries(bySec).map(([s, list]) => (
              <div key={s} className="pm-sec">
                <h3 className="cgroup-h">{s}<small>{list.length}</small><span className="spacer" style={{ flex: 1 }} />
                  {canEdit && <span className="pm-bulk">Whole section: <button onClick={() => setSection(s, "none")}>No access</button><button onClick={() => setSection(s, "read")}>View</button><button onClick={() => setSection(s, "full")}>Full</button><button onClick={() => setSection(s, null)}>Default</button></span>}</h3>
                <div className="pm-rows">{list.map(([k, a]) => {
                  const r = mine(k), cur = r?.level ?? null, e = eff?.[k];
                  return (
                    <div key={k} className={"pm-row" + (r ? " set" : "") + (busy === k ? " busy" : "")}>
                      <div className="pm-name"><b>{a.label}</b><small>{k}{e ? <> · now <span className={`pill lv-${e.level}`}>{LV_LABEL[e.level] || e.level}</span> <i title={e.why}>{e.why}</i></> : ""}</small></div>
                      {a.locked ? <span className="pill lv-none" title="Rules cannot grant this to anyone else">Superadmins only</span> : canEdit ? <div className="pm-seg" role="radiogroup" aria-label={a.label}>
                        <button className={cur === null ? "on def" : "def"} onClick={() => set(k, null)} title="No rule — inherited">Default</button>
                        {a.levels.map(l => <button key={l} className={(cur === l ? "on " : "") + `l-${l}`} onClick={() => cur !== l && set(k, l)}>{LV_LABEL[l] || l}</button>)}
                      </div> : <span className={`pill lv-${cur || e?.level || "none"}`}>{cur ? (LV_LABEL[cur] || cur) : "Default"}</span>}
                    </div>
                  );
                })}</div>
              </div>
            ))}
            {!areas.length && <div className="faint">Nothing matches.</div>}
          </section>}
        </div>
        <aside className="panel glass pm-rules">
          <header><h2>All rules</h2><small>{rules.length}</small></header>
          <div className="search2" style={{ marginBottom: 10 }}><Icon name="search" size={15} /><input placeholder="Search rules…" value={rq} onChange={e => setRq(e.target.value)} /></div>
          <div className="pm-list">{Object.entries(grouped).map(([key, rs]) => { const [kind, s] = key.split("\n"); return (
            <div key={key} className="pm-g">
              <button className="pm-gh" onClick={() => setSubj({ kind: kind as Subject["kind"], key: s, label: subjLabel(rs[0]) })}><Icon name={KIND[kind]?.[1] || "users"} size={14} /><b>{subjLabel(rs[0])}</b><small>{KIND[kind]?.[0]}</small><Icon name="chevron" size={14} /></button>
              {rs.map(r => <div key={r.id} className="pm-r"><span>{cat.areas[r.area]?.label || r.area}</span><span className={`pill lv-${r.level}`}>{LV_LABEL[r.level] || r.level}</span>
                {canEdit && <button className="ib sm" title="Remove this rule" aria-label={`Remove ${cat.areas[r.area]?.label || r.area} rule`} disabled={busy === `del:${r.id}`} onClick={async () => { if (!(await uiConfirm({ title: "Remove permission rule", text: `Remove rule for ${cat.areas[r.area]?.label || r.area}?`, danger: true, confirmLabel: "Remove" }))) return; setBusy(`del:${r.id}`); try { await api.del(`/api/admin/rules/${r.id}`); load(); toast("Rule removed"); } catch (e) { toast((e as Error).message); } finally { setBusy(""); } }}><Icon name="x" size={13} /></button>}</div>)}
            </div>); })}
            {!rules.length && <div className="faint">No rules yet — everyone has their role's defaults.</div>}</div>
        </aside>
      </div>
    </div>
  );
}

function WhoPicker({ cat, onPick }: { cat: Catalog; onPick: (s: Subject) => void }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<Subject[]>([]), [hi, setHi] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { inp.current?.focus(); }, []);
  useEffect(() => {
    const ql = q.toLowerCase();
    const local: Subject[] = [
      ...(cat.divisions || []).filter(d => !ql || `${d.name} ${d.key}`.toLowerCase().includes(ql)).map(d => ({ kind: "division" as const, key: d.key, label: d.name, sub: "everyone in it" })),
      ...Object.entries(cat.roles || {}).filter(([k, v]) => !ql || `${k} ${v}`.toLowerCase().includes(ql)).map(([k, v]) => ({ kind: "role" as const, key: k, label: v, sub: "role" })),
    ];
    let alive = true;
    const t = setTimeout(() => api.get<{ items: { kind: string; key: string; label: string; sub: string }[] }>(`/api/directory/search?q=${encodeURIComponent(q)}&limit=10`)
      .then(r => { if (alive) setHits([...(r.items || []).map(x => ({ ...x, kind: x.kind as Subject["kind"] })), ...local].slice(0, 40)); }).catch(() => { if (alive) setHits(local); }), q ? 160 : 0);
    setHi(0);
    return () => { alive = false; clearTimeout(t); };
  }, [q, cat]);
  const by = (k: string) => hits.filter(h => h.kind === k);
  const flat = ["user", "group", "department", "division", "role"].flatMap(by);
  return (
    <div className="pm-pick">
      <div className="search2 big"><Icon name="search" size={18} /><input ref={inp} placeholder="Type a name, user name, group, department, division or role…" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setHi(h => Math.min(h + 1, flat.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi(h => Math.max(0, h - 1)); } else if (e.key === "Enter" && flat[hi]) onPick(flat[hi]); }} /></div>
      <div className="pm-hits">{["user", "group", "department", "division", "role"].map(k => by(k).length > 0 && <div key={k}><h4><Icon name={KIND[k][1]} size={13} />{KIND[k][0]}s</h4>
        {by(k).map(h => <button key={k + h.key} className={flat[hi] === h ? "hi" : ""} onClick={() => onPick(h)} onMouseEnter={() => setHi(flat.indexOf(h))}><b>{h.label}</b><small>{h.sub}</small></button>)}</div>)}
        {!flat.length && <div className="faint">No match.</div>}</div>
      <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>Tip: a rule for the <b>person</b> wins; otherwise the highest of their <b>group, department and division</b> rules applies; then their <b>role</b>; then the default. <Badge>↑ ↓ Enter</Badge> to pick.</div>
    </div>
  );
}
