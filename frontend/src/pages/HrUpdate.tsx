// HR fills in every employee's details through a time-limited link (/hr-update/<token>), then sends them for approval.
// Backend: app/empdata.py. Drafts save as you type; nothing reaches AD or the directory until the superadmin approves.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { api, BASE } from "../api";
import { Icon } from "../components/bits";
import { Avatar } from "../components/Avatar";
import { Badge, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { SearchBar } from "../components/ViewMode";
import { useApp } from "../store";

type F = { key: string; label: string; group: string; kind: string; required: boolean };
type Row = { username: string; name: string; ou: string; current: Record<string, string>; values: Record<string, string>; photo_draft: boolean; missing: string[]; new?: boolean };

// Company suggestions (21 Dec 2026): the names already used, one spelling each, so HR clicks instead of typing.
// Variants that differ only in accents, case, "&"/"and" or punctuation count as one name; the accented, then
// mixed-case, then most used spelling is shown. Names used by the person's own team folder come first.
const normCo = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const CO_SPELLING: Record<string, string> = {};   // folded name -> the spelling to use, for names people keep typing differently
function companySuggestions(people: Row[], row: Row, current: string): string[] {
  const variants = new Map<string, Map<string, number>>(), byTeam = new Map<string, number>();
  const team = (row.new ? row.values["new:ou"] : row.ou) || "", top = team.split(" / ").slice(0, 3).join(" / ");
  for (const p of people) {
    const c = (p.values["ad:company"] || "").trim();
    if (!c || p.username === row.username) continue;
    const k = normCo(c), m = variants.get(k) || new Map<string, number>();
    m.set(c, (m.get(c) || 0) + 1); variants.set(k, m);
    const pt = (p.new ? p.values["new:ou"] : p.ou) || "";
    if (top && (pt === team || pt.startsWith(top))) byTeam.set(k, (byTeam.get(k) || 0) + (pt === team ? 3 : 1));
  }
  const best = (m: Map<string, number>) => [...m.entries()].sort((a, b) =>
    (Number(/[^\x00-\x7f]/.test(b[0])) - Number(/[^\x00-\x7f]/.test(a[0]))) || (Number(b[0] !== b[0].toUpperCase()) - Number(a[0] !== a[0].toUpperCase())) || b[1] - a[1])[0][0];
  const total = (k: string) => [...(variants.get(k)?.values() || [])].reduce((a, b) => a + b, 0);
  const keys = [...variants.keys()].sort((a, b) => (byTeam.get(b) || 0) - (byTeam.get(a) || 0) || total(b) - total(a));
  const cur = normCo(current);
  return keys.map(k => CO_SPELLING[k] || best(variants.get(k)!)).filter(n => !(cur && normCo(n) === cur && n === current.trim())).slice(0, 6);
}
type Form = { fields: F[]; people: Row[]; ous: string[]; status: string; expires_at: string; note: string; editable: boolean };

export default function HrUpdate() {
  const { token = "" } = useParams();
  const { toast } = useApp();
  const [d, setD] = useState<Form | null>(null), [err, setErr] = useState("");
  const [sel, setSel] = useState(""), [q, setQ] = useState(""), [show, setShow] = useState<"all" | "missing" | "changed">("missing");
  const [saving, setSaving] = useState<"" | "saving" | "saved">(""), [busy, setBusy] = useState(false), [photoV, setPhotoV] = useState<Record<string, number>>({});
  const pend = useRef<Record<string, Record<string, string>>>({}), timer = useRef<number>();
  const base = `/api/emp-update/form/${encodeURIComponent(token)}`;
  useEffect(() => { api.get<Form>(base).then(setD).catch(e => setErr((e as Error).message)); }, [base]);

  const flush = useCallback(async () => {
    const p = pend.current; pend.current = {};
    const us = Object.keys(p);
    if (!us.length) return;
    setSaving("saving");
    try { for (const u of us) await api.put(`${base}/draft`, { username: u, values: p[u] }); setSaving("saved"); }
    catch (e) { toast((e as Error).message); for (const u of us) pend.current[u] = { ...p[u], ...(pend.current[u] || {}) }; setSaving(""); }
  }, [base, toast]);
  useEffect(() => () => { window.clearTimeout(timer.current); void flush(); }, [flush]);

  const req = useMemo(() => new Set((d?.fields || []).filter(f => f.required).map(f => f.key)), [d]);
  const missingOf = (r: Row) => [...req].filter(k => !(k === "photo" ? (r.values.photo || r.photo_draft) : (r.values[k] || "").trim()));
  const changedOf = (r: Row) => r.new ? 1 : Object.keys(r.values).filter(k => k !== "photo" && (r.values[k] || "") !== (r.current[k] || "")).length + (r.photo_draft ? 1 : 0);
  const setVal = (u: string, k: string, v: string) => {
    setD(x => x && { ...x, people: x.people.map(r => r.username !== u ? r : { ...r, values: { ...r.values, [k]: v },
      name: r.new ? ((k === "ad:displayName" ? v : r.values["ad:displayName"]) || `${k === "ad:givenName" ? v : r.values["ad:givenName"] || ""} ${k === "ad:sn" ? v : r.values["ad:sn"] || ""}`.trim() || "New employee") : r.name,
      ou: r.new && k === "new:ou" ? v : r.ou }) });
    pend.current[u] = { ...(pend.current[u] || {}), [k]: v };
    setSaving("saving"); window.clearTimeout(timer.current); timer.current = window.setTimeout(flush, 1200);
  };
  const upload = async (u: string, f: File | undefined) => {
    if (!f) return;
    if (f.size > 12_000_000) { toast("That picture is over 12 MB."); return; }
    const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(f); });
    try { await api.put(`${base}/photo/${encodeURIComponent(u)}`, { data }); setD(x => x && { ...x, people: x.people.map(r => r.username === u ? { ...r, photo_draft: true } : r) }); setPhotoV(v => ({ ...v, [u]: Date.now() })); toast("Photo added — it goes for approval with the rest."); }
    catch (e) { toast((e as Error).message); }
  };
  const addNew = async () => {
    const id = "new:" + Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, "0")).join("");
    try {
      await api.put(`${base}/draft`, { username: id, values: { "new:ou": "" } });
      setD(x => x && { ...x, people: [{ username: id, name: "New employee", ou: "", current: {}, values: { "new:ou": "" }, photo_draft: false, missing: [], new: true }, ...x.people] });
      setShow("all"); setQ(""); setSel(id);
    } catch (e) { toast((e as Error).message); }
  };
  const removeNew = async (id: string) => {
    if (!(await uiConfirm("Remove this new employee from the form?"))) return;
    try { await flush(); await api.put(`${base}/draft`, { username: id, values: { __remove: 1 } }); setD(x => x && { ...x, people: x.people.filter(r => r.username !== id) }); setSel(""); }
    catch (e) { toast((e as Error).message); }
  };
  const submit = async () => {
    if (!d) return;
    const n = d.people.reduce((a, r) => a + changedOf(r), 0);
    if (!n) { toast("Nothing changed yet."); return; }
    if (!(await uiConfirm(`Send ${n} change(s) for approval? You can't edit this link after sending.`))) return;
    setBusy(true);
    try { await flush(); const r = await api.post<{ changes: number }>(`${base}/submit`, {}); toast(`Sent ${r.changes} change(s) for approval.`); setD(x => x && { ...x, status: "submitted", editable: false }); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  if (err) return <div className="page"><PageHeader title="Employee details" icon="users" /><div className="glass empty err"><p>{err}</p></div></div>;
  if (!d) return <div className="page"><PageHeader title="Employee details" icon="users" /><Skeleton cards={6} /></div>;
  const ql = q.trim().toLowerCase();
  const list = d.people.filter(r => (!ql || (r.name + " " + r.username + " " + (r.values["ad:title"] || "") + " " + r.ou).toLowerCase().includes(ql))
    && (show === "all" || (show === "missing" ? missingOf(r).length > 0 : changedOf(r) > 0)));
  const cur = d.people.find(r => r.username === sel);
  const done = d.people.filter(r => !missingOf(r).length).length, changes = d.people.reduce((a, r) => a + changedOf(r), 0);
  const groups = [...new Set(d.fields.map(f => f.group))];
  const people = d.people.filter(r => !r.new).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="page hru">
      <PageHeader title="Employee details" sub={d.editable ? `Fill in the blanks and correct anything wrong. Drafts save as you type. Link open until ${new Date(d.expires_at).toLocaleDateString()}.` : d.status === "submitted" ? "Sent for approval — thank you." : "This link is closed."} icon="users"
        actions={d.editable ? <button className="btn primary" disabled={busy} onClick={submit}><Icon name="send" size={14} />Send {changes || ""} for approval</button> : undefined} />
      {d.note && <section className="panel glass"><p style={{ margin: 0 }}>{d.note}</p></section>}
      <div className="hru-prog glass"><b>{done} / {d.people.length}</b> people complete<span className="hru-bar"><i style={{ width: `${(done / Math.max(1, d.people.length)) * 100}%` }} /></span><small>{changes} change(s){saving === "saving" ? " · saving…" : saving === "saved" ? " · saved" : ""}</small></div>
      <div className={"hru-grid" + (cur ? " open" : "")}>
        <section className="panel glass hru-list">
          <SearchBar value={q} onChange={setQ} placeholder="Find a person…" debounce={0} className="grow" />
          {d.editable && <button type="button" className="btn sm hru-add" onClick={addNew}><Icon name="plus" size={14} />Add a missing employee</button>}
          <div className="seg" style={{ margin: "8px 0" }}>{(["missing", "changed", "all"] as const).map(s => <button key={s} className={show === s ? "on" : ""} onClick={() => setShow(s)}>{s === "missing" ? "Missing details" : s === "changed" ? "Changed" : "Everyone"}</button>)}</div>
          <div className="hru-people">{list.map(r => { const m = missingOf(r).length, c = changedOf(r); return (
            <button key={r.username} type="button" className={"hru-p" + (sel === r.username ? " on" : "")} onClick={() => setSel(r.username)}>
              <Avatar name={r.name} username={r.username} photo={r.current.photo || null} size={34} round />
              <span className="hru-pt"><b>{r.name}</b><small>{r.new ? "new — not in AD yet" : r.values["ad:title"] || r.username}</small></span>
              <span className="hru-pb">{m ? <Badge tone="warn">{m} missing</Badge> : <Badge tone="ok">complete</Badge>}{c > 0 && <Badge tone="info">{c} edited</Badge>}</span>
            </button>); })}
            {!list.length && <p className="faint">Nobody here.</p>}
          </div>
        </section>
        {cur ? (
          <section className="panel glass hru-edit">
            <header><button className="btn sm hru-back" onClick={() => setSel("")}><Icon name="arrow-left" size={14} />List</button><h2>{cur.name}</h2><small className="faint">{cur.new ? "New employee" : cur.username}{cur.ou ? ` · ${cur.ou}` : ""}</small>
              {cur.new && d.editable && <button className="btn sm danger" onClick={() => removeNew(cur.username)}><Icon name="x" size={14} />Remove</button>}</header>
            {cur.new && (
              <fieldset className="hru-set"><legend>New account</legend>
                <label className={"hru-f" + (cur.values["new:ou"] ? "" : " miss")}><span className="hru-lbl">Team (AD folder)<em>*</em></span>
                  <select className="input" value={cur.values["new:ou"] || ""} disabled={!d.editable} onChange={e => setVal(cur.username, "new:ou", e.target.value)}><option value="">— pick —</option>{(d.ous || []).map(o => <option key={o}>{o}</option>)}</select></label>
                <label className="hru-f"><span className="hru-lbl">Sign-in name (optional)</span>
                  <input className="input" value={cur.values["new:sam"] || ""} placeholder="made from the name, e.g. jsmith" disabled={!d.editable} onChange={e => setVal(cur.username, "new:sam", e.target.value.toLowerCase())} /></label>
                <p className="faint hru-note">The account is created only after approval, switched off, with a password the admin sets when it's handed over.</p>
              </fieldset>
            )}
            {groups.map(g => (
              <fieldset key={g} className="hru-set"><legend>{g}</legend>
                {d.fields.filter(f => f.group === g).map(f => {
                  const v = cur.values[f.key] || "", miss = f.required && !(f.key === "photo" ? (v || cur.photo_draft) : v.trim()), changed = !cur.new && f.key !== "photo" && v !== (cur.current[f.key] || "");
                  const dis = !d.editable;
                  return (
                    <label key={f.key} className={"hru-f" + (f.kind === "photo" ? " hru-f-photo" : "") + (miss ? " miss" : "") + (changed ? " chg" : "")}>
                      <span className="hru-lbl">{f.label}{f.required && <em>*</em>}</span>
                      {f.kind === "photo" ? (
                        <span className="hru-photo">
                          {cur.photo_draft ? <img src={`${BASE}${base}/photo/${encodeURIComponent(cur.username)}?v=${photoV[cur.username] || 0}`} alt="" width={56} height={56} /> : <Avatar name={cur.name} username={cur.username} photo={cur.current.photo || null} size={56} round />}
                          {!dis && <span className="btn sm hru-file"><Icon name="camera" size={14} />{cur.photo_draft ? "Change photo" : "Add photo"}<input type="file" accept="image/*" onChange={e => { upload(cur.username, e.target.files?.[0]); e.target.value = ""; }} /></span>}
                        </span>
                      ) : f.kind.startsWith("select:") ? (
                        <select className="input" value={v} disabled={dis} onChange={e => setVal(cur.username, f.key, e.target.value)}><option value="">—</option>{f.kind.slice(7).split("|").map(o => <option key={o}>{o}</option>)}</select>
                      ) : f.kind === "person" ? (
                        <select className="input" value={v} disabled={dis} onChange={e => setVal(cur.username, f.key, e.target.value)}><option value="">— nobody —</option>{people.filter(p => p.username !== cur.username).map(p => <option key={p.username} value={p.username}>{p.name}{p.values["ad:title"] ? ` — ${p.values["ad:title"]}` : ""}</option>)}</select>
                      ) : (
                        <>
                        <input className="input" type={f.kind === "date" ? "date" : f.kind === "email" ? "email" : f.kind === "phone" ? "tel" : "text"} value={v} disabled={dis} onChange={e => setVal(cur.username, f.key, e.target.value)} />
                        {f.key === "ad:company" && !dis && (() => { const sug = companySuggestions(d.people, cur, v); return sug.length ? (
                          <span className="hru-sug" aria-label="Suggestions">{sug.map(n => <button key={n} type="button" className={"hru-chip" + (n === v ? " on" : "")} onClick={e => { e.preventDefault(); setVal(cur.username, f.key, n); }}>{n}</button>)}</span>) : null; })()}
                        </>
                      )}
                      {changed && <small className="hru-was">was: {f.kind === "person" ? (d.people.find(p => p.username === cur.current[f.key])?.name || cur.current[f.key] || "empty") : (cur.current[f.key] || "empty")}</small>}
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </section>
        ) : <section className="panel glass hru-edit hru-empty"><Icon name="users" size={28} /><p>Pick a person on the left to fill in their details.</p></section>}
      </div>
    </div>
  );
}
