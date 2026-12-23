// Internal jobs: open positions inside the group. Staff apply or refer someone; HR of that division posts, closes and sees applicants. Backend: jobs.py.
import { useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp, usePoll } from "../store";
import "./night1.css";
import { DIVS, divName } from "../core/divisions";

type Applicant = { name: string; username: string; refer: string; note: string; at: string };
type Vac = { id: number; division: string; title: string; site: string; kind: string; body: string; open: boolean; at: string; applied: boolean; can_manage: boolean; applicants?: Applicant[] };
type Data = { items: Vac[]; can_post: boolean };
const KINDS = ["Full time", "Part time", "Contract", "Internship"];

export default function Jobs() {
  const { toast } = useApp();
  const { data, error, refresh } = usePoll<Data>("/api/jobs", 120000);
  const [apply, setApply] = useState<{ v: Vac; refer: boolean } | null>(null), [note, setNote] = useState(""), [refName, setRefName] = useState("");
  const [post, setPost] = useState<{ division: string; title: string; site: string; kind: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false), [open, setOpen] = useState<number | null>(null);

  const send = async () => {
    if (!apply) return;
    setBusy(true);
    try { await api.post(`/api/jobs/${apply.v.id}/apply`, apply.refer ? { refer_name: refName.trim(), note } : { note }); toast(apply.refer ? "Thanks for the referral." : "Applied. HR will be in touch."); setApply(null); refresh(); }
    catch (e) { const m = (e as Error).message; toast(/already/i.test(m) ? "You already did this." : m); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!post) return;
    setBusy(true);
    try { await api.post("/api/jobs", post); toast("Vacancy posted."); setPost(null); refresh(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const close = async (v: Vac) => {
    if (!(await uiConfirm({ title: "Close vacancy", text: `Close “${v.title}”? Nobody can apply after this.`, confirmLabel: "Close" }))) return;
    try { await api.post(`/api/jobs/${v.id}/close`, {}); toast("Closed."); refresh(); } catch (e) { toast((e as Error).message); }
  };

  return (
    <div className="page">
      <PageHeader title="Internal jobs" sub="Open positions inside the group. Apply, or refer someone you know." icon="briefcase"
        actions={data?.can_post ? <button type="button" className="btn primary sm" onClick={() => setPost({ division: "", title: "", site: "", kind: "Full time", body: "" })}><Icon name="plus" size={14} /> Post a vacancy</button> : undefined} />
      {error && !data ? <p className="n1-err">{error} <button type="button" className="btn sm" onClick={refresh}>Try again</button></p>
        : !data ? <Skeleton cards={3} />
        : !data.items.length ? <EmptyState icon="briefcase" title="No open positions right now" hint="New vacancies appear here first, before they are advertised outside." />
        : <div className="n1-grid">{data.items.map(v => (
            <section key={v.id} className="panel glass n1-card">
              <div className="n1-row"><span className="n1-chip">{divName(v.division)}</span>{!v.open && <span className="n1-chip">Closed</span>}</div>
              <h3>{v.title}</h3>
              <p className="n1-muted" style={{ margin: 0 }}>{[v.site, v.kind, `posted ${new Date(v.at).toLocaleDateString([], { day: "numeric", month: "short" })}`].filter(Boolean).join(" · ")}</p>
              {v.body && <p className={`n1-body${open === v.id ? "" : " n1-clamp"}`}>{v.body}</p>}
              {v.body.length > 220 && <button type="button" className="btn xs" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? "Less" : "More"}</button>}
              {v.open && <div className="n1-row" style={{ justifyContent: "flex-start", gap: 6 }}>
                {v.applied ? <span className="n1-chip on">Applied ✓</span> : <button type="button" className="btn sm primary" onClick={() => { setApply({ v, refer: false }); setNote(""); }}>Apply</button>}
                <button type="button" className="btn sm" onClick={() => { setApply({ v, refer: true }); setNote(""); setRefName(""); }}>Refer someone</button>
                {v.can_manage && <button type="button" className="btn sm" onClick={() => void close(v)}>Close</button>}
              </div>}
              {v.can_manage && v.applicants && (
                <details><summary>Applicants ({v.applicants.length})</summary>
                  {v.applicants.length ? <ul className="n1-list">{v.applicants.map((a, i) => (
                    <li key={i}><b>{a.refer || a.name}</b>{a.refer && <span className="n1-muted"> · referred by {a.name}</span>}<span className="n1-muted"> · {new Date(a.at).toLocaleDateString()}</span>{a.note && <p className="n1-body n1-muted">{a.note}</p>}</li>))}</ul>
                    : <p className="n1-muted">Nobody yet.</p>}
                </details>)}
            </section>))}</div>}
      {apply && (
        <Modal title={apply.refer ? `Refer someone · ${apply.v.title}` : `Apply · ${apply.v.title}`} onClose={() => setApply(null)}
          footer={<><button type="button" className="btn" onClick={() => setApply(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void send()} disabled={busy || (apply.refer && refName.trim().length < 2)}>{busy ? "Sending…" : apply.refer ? "Send referral" : "Apply"}</button></>}>
          {apply.refer && <label className="field"><span>Their name</span><input className="input" maxLength={160} value={refName} onChange={e => setRefName(e.target.value)} /></label>}
          <label className="field"><span>{apply.refer ? "Why they'd be good (optional)" : "A short note for HR (optional)"}</span><textarea className="input" rows={4} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label>
        </Modal>)}
      {post && (
        <Modal title="Post a vacancy" onClose={() => setPost(null)}
          footer={<><button type="button" className="btn" onClick={() => setPost(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void create()} disabled={busy || post.title.trim().length < 3}>{busy ? "Posting…" : "Post"}</button></>}>
          <label className="field"><span>Job title</span><input className="input" maxLength={160} value={post.title} onChange={e => setPost({ ...post, title: e.target.value })} /></label>
          <label className="field"><span>Division</span><select className="input" value={post.division} onChange={e => setPost({ ...post, division: e.target.value })}>{DIVS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>Site</span><input className="input" maxLength={80} value={post.site} onChange={e => setPost({ ...post, site: e.target.value })} placeholder="e.g. North plant" /></label>
          <label className="field"><span>Type</span><select className="input" value={post.kind} onChange={e => setPost({ ...post, kind: e.target.value })}>{KINDS.map(k => <option key={k}>{k}</option>)}</select></label>
          <label className="field"><span>Description</span><textarea className="input" rows={6} maxLength={4000} value={post.body} onChange={e => setPost({ ...post, body: e.target.value })} /></label>
        </Modal>)}
    </div>
  );
}
