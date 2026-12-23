// Management register: risks (with a heat map) and decisions, per division, for owners and management. Backend: govern.py.
import { useMemo, useState } from "react";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { Modal, PageHeader, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import { divName, errText, fmtDay, today, useLoad } from "./night2lib";
import "./night1.css";
import "./night2.css";

type Risk = { id: number; division: string; title: string; detail: string; likelihood: number; impact: number; score: number; owner: string; mitigation: string; status: "open" | "watch" | "closed"; review: string | null; by: string; at: string };
type Dec = { id: number; division: string; title: string; context: string; decision: string; decided_by: string; day: string; by: string };
type Data = { risks: Risk[]; decisions: Dec[]; divisions: string[]; statuses: string[] };
type RiskF = Omit<Risk, "id" | "score" | "by" | "at"> & { id?: number };
type DecF = Omit<Dec, "id" | "by"> & { id?: number };

const band = (s: number) => (s >= 15 ? "crit" : s >= 6 ? "warn" : "ok");
const STATUS: Record<string, string> = { open: "Open", watch: "Watching", closed: "Closed" };
const LV = ["", "Very low", "Low", "Medium", "High", "Very high"];

export default function Governance() {
  const { toast } = useApp();
  const d = useLoad<Data>("/api/govern");
  const [tab, setTab] = useState<"risks" | "decisions">("risks"), [div, setDiv] = useState<string | null>(null), [cell, setCell] = useState<[number, number] | null>(null), [showClosed, setShowClosed] = useState(false);
  const [rf, setRf] = useState<RiskF | null>(null), [df, setDf] = useState<DecF | null>(null), [busy, setBusy] = useState(false);
  const data = d.data;
  const risks = useMemo(() => (data?.risks || []).filter(r => (div === null || r.division === div) && (showClosed || r.status !== "closed")), [data, div, showClosed]);
  const shown = cell ? risks.filter(r => r.likelihood === cell[0] && r.impact === cell[1]) : risks;
  const decs = (data?.decisions || []).filter(x => div === null || x.division === div);
  const firstDiv = () => (div !== null ? div : data?.divisions.find(x => x) ?? data?.divisions[0] ?? "");

  const saveRisk = async () => {
    if (!rf) return;
    setBusy(true);
    const { id, ...body } = rf;
    try { await (id ? api.put(`/api/govern/risks/${id}`, { ...body, review: body.review || null }) : api.post("/api/govern/risks", { ...body, review: body.review || null })); toast(id ? "Risk updated." : "Risk added."); setRf(null); d.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const saveDec = async () => {
    if (!df) return;
    setBusy(true);
    const { id, ...body } = df;
    try { await (id ? api.put(`/api/govern/decisions/${id}`, body) : api.post("/api/govern/decisions", body)); toast(id ? "Decision updated." : "Decision recorded."); setDf(null); d.reload(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  const del = async (kind: "risks" | "decisions", id: number, title: string) => {
    if (!(await uiConfirm({ title: kind === "risks" ? "Delete risk" : "Delete decision", text: `Delete “${title}”? This can't be undone.`, confirmLabel: "Delete", danger: true }))) return;
    try { await api.del(`/api/govern/${kind}/${id}`); toast("Deleted."); setRf(null); setDf(null); d.reload(); } catch (e) { toast(errText(e)); }
  };

  if (d.status === 403) return (
    <div className="page"><PageHeader title="Management register" icon="briefcase" sub="Risks and decisions, per division." />
      <EmptyState icon="lock" title="For owners and management" hint="Ask IT if you need access to your division's register." /></div>);
  return (
    <div className="page">
      <PageHeader title="Management register" sub="What could go wrong and what's being done, and what was decided, by whom and why." icon="briefcase"
        actions={data ? <button type="button" className="btn primary sm" onClick={() => tab === "risks"
          ? setRf({ division: firstDiv(), title: "", detail: "", likelihood: 3, impact: 3, owner: "", mitigation: "", status: "open", review: null })
          : setDf({ division: firstDiv(), title: "", context: "", decision: "", decided_by: "", day: today() })}><Icon name="plus" size={14} /> {tab === "risks" ? "Add risk" : "Record decision"}</button> : undefined} />
      {!data ? (d.error ? <p className="n1-err">{d.error} <button type="button" className="btn sm" onClick={d.reload}>Try again</button></p> : <Skeleton cards={3} />) : <>
        <div className="n1-bar">
          <div className="seg" role="tablist" aria-label="Register">{([["risks", `Risks · ${data.risks.filter(r => r.status !== "closed").length}`], ["decisions", `Decisions · ${data.decisions.length}`]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>))}</div>
          {data.divisions.length > 1 && <div className="n1-chips" role="group" aria-label="Division">
            <button type="button" className={`n1-chip${div === null ? " on" : ""}`} aria-pressed={div === null} onClick={() => setDiv(null)}>All</button>
            {data.divisions.map(x => <button key={x || "group"} type="button" className={`n1-chip${div === x ? " on" : ""}`} aria-pressed={div === x} onClick={() => setDiv(x)}>{divName(x)}</button>)}</div>}
        </div>
        {tab === "risks" ? (
          <div className="n2-stack">
            <section className="panel glass n1-card">
              <div className="n1-row"><h3>Heat map</h3><label className="n2-note"><input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Show closed</label></div>
              <div className="n2-heat" role="grid" aria-label="Risks by likelihood (across) and impact (down)">
                {[5, 4, 3, 2, 1].map(imp => [
                  <span key={`a${imp}`} className="ax" title={`Impact ${LV[imp]}`}>{imp}</span>,
                  ...[1, 2, 3, 4, 5].map(lik => {
                    const n = risks.filter(r => r.likelihood === lik && r.impact === imp).length, on = cell?.[0] === lik && cell?.[1] === imp;
                    return <button key={`${lik}-${imp}`} type="button" className={`${band(lik * imp)}${on ? " sel" : ""}`} disabled={!n && !on} aria-pressed={on}
                      aria-label={`Likelihood ${LV[lik]}, impact ${LV[imp]}: ${n} risk${n === 1 ? "" : "s"}`} onClick={() => setCell(on ? null : [lik, imp])}>{n || ""}</button>;
                  })])}
                <span className="ax" />{[1, 2, 3, 4, 5].map(l => <span key={`l${l}`} className="ax">{l}</span>)}
              </div>
              <p className="n2-note" style={{ margin: 0 }}>Across: how likely. Down: how bad. {cell && <button type="button" className="btn xs" onClick={() => setCell(null)}>Show all</button>}</p>
            </section>
            {!shown.length ? <EmptyState icon="shield" title={data.risks.length ? "No risks match" : "No risks recorded yet"} hint="Add what could hurt the business: supply, safety, money, people, systems." />
              : <section className="panel glass n1-card" style={{ padding: 6 }}>{shown.map(r => (
                  <button key={r.id} type="button" className="n2-item" onClick={() => setRf({ ...r })}>
                    <span className="n1-row"><b style={{ display: "flex", gap: 8, alignItems: "center" }}><span className={`n2-score ${band(r.score)}`} aria-label={`Score ${r.score} of 25`}>{r.score}</span>{r.title}</b>
                      <span className="n1-chips"><span className="n1-chip">{divName(r.division)}</span><span className={`n1-chip${r.status === "open" ? " on" : ""}`}>{STATUS[r.status]}</span></span></span>
                    <span className="n1-muted">{[r.owner && `Owner: ${r.owner}`, r.review && `Look again ${fmtDay(r.review)}`, r.mitigation && `Doing: ${r.mitigation.slice(0, 90)}${r.mitigation.length > 90 ? "…" : ""}`].filter(Boolean).join(" · ") || "No owner or plan yet"}</span>
                  </button>))}</section>}
          </div>
        ) : !decs.length ? <EmptyState icon="briefcase" title="No decisions recorded yet" hint="Write down what was decided, why and by whom, so nobody has to remember." />
          : <section className="panel glass n1-card"><ol className="n2-timeline">{decs.map(x => (
              <li key={x.id}><button type="button" className="n2-item" onClick={() => setDf({ ...x })}>
                <span className="n1-row"><b>{x.title}</b><span className="n1-chips"><span className="n1-chip">{fmtDay(x.day)}</span><span className="n1-chip">{divName(x.division)}</span></span></span>
                <span className="n1-body n1-clamp">{x.decision}</span>
                {x.decided_by && <span className="n1-muted">Decided by {x.decided_by}</span>}
              </button></li>))}</ol></section>}
      </>}
      {rf && data && (
        <Modal title={rf.id ? "Risk" : "Add risk"} onClose={() => setRf(null)} width={620}
          footer={<>{rf.id && <button type="button" className="btn" style={{ marginRight: "auto" }} onClick={() => void del("risks", rf.id as number, rf.title)}>Delete</button>}<button type="button" className="btn" onClick={() => setRf(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void saveRisk()} disabled={busy || rf.title.trim().length < 3}>{busy ? "Saving…" : "Save"}</button></>}>
          <div className="n2-form">
            <label className="field"><span>What could go wrong?</span><input className="input" maxLength={160} value={rf.title} onChange={e => setRf({ ...rf, title: e.target.value })} placeholder="e.g. Furnace lining fails before the planned stop" /></label>
            <label className="field"><span>Details</span><textarea className="input" rows={3} maxLength={4000} value={rf.detail} onChange={e => setRf({ ...rf, detail: e.target.value })} /></label>
            <div className="n2-two">
              <label className="field"><span>How likely</span><select className="input" value={rf.likelihood} onChange={e => setRf({ ...rf, likelihood: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} · {LV[n]}</option>)}</select></label>
              <label className="field"><span>How bad</span><select className="input" value={rf.impact} onChange={e => setRf({ ...rf, impact: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} · {LV[n]}</option>)}</select></label>
              <div className="field"><span>Score</span><span className={`n2-score ${band(rf.likelihood * rf.impact)}`} style={{ height: 40, minWidth: 48 }}>{rf.likelihood * rf.impact}</span></div>
            </div>
            <div className="n2-two">
              <label className="field"><span>Owner</span><input className="input" maxLength={160} value={rf.owner} onChange={e => setRf({ ...rf, owner: e.target.value })} placeholder="Who watches it" /></label>
              <label className="field"><span>Status</span><select className="input" value={rf.status} onChange={e => setRf({ ...rf, status: e.target.value as Risk["status"] })}>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label className="field"><span>Look again on</span><input className="input" type="date" value={rf.review || ""} onChange={e => setRf({ ...rf, review: e.target.value || null })} /></label>
            </div>
            <label className="field"><span>What's being done about it</span><textarea className="input" rows={3} maxLength={4000} value={rf.mitigation} onChange={e => setRf({ ...rf, mitigation: e.target.value })} /></label>
            {data.divisions.length > 1 && <label className="field"><span>Division</span><select className="input" value={rf.division} onChange={e => setRf({ ...rf, division: e.target.value })}>{data.divisions.map(x => <option key={x} value={x}>{divName(x)}</option>)}</select></label>}
          </div>
        </Modal>)}
      {df && data && (
        <Modal title={df.id ? "Decision" : "Record a decision"} onClose={() => setDf(null)} width={620}
          footer={<>{df.id && <button type="button" className="btn" style={{ marginRight: "auto" }} onClick={() => void del("decisions", df.id as number, df.title)}>Delete</button>}<button type="button" className="btn" onClick={() => setDf(null)} disabled={busy}>Cancel</button><button type="button" className="btn primary" onClick={() => void saveDec()} disabled={busy || df.title.trim().length < 3 || df.decision.trim().length < 3 || !df.day}>{busy ? "Saving…" : "Save"}</button></>}>
          <div className="n2-form">
            <label className="field"><span>Title</span><input className="input" maxLength={160} value={df.title} onChange={e => setDf({ ...df, title: e.target.value })} placeholder="e.g. Move the warehouse to the new site" /></label>
            <label className="field"><span>Why it came up</span><textarea className="input" rows={3} maxLength={4000} value={df.context} onChange={e => setDf({ ...df, context: e.target.value })} /></label>
            <label className="field"><span>What was decided</span><textarea className="input" rows={4} maxLength={4000} value={df.decision} onChange={e => setDf({ ...df, decision: e.target.value })} /></label>
            <div className="n2-two">
              <label className="field"><span>Decided by</span><input className="input" maxLength={200} value={df.decided_by} onChange={e => setDf({ ...df, decided_by: e.target.value })} placeholder="Names or the meeting" /></label>
              <label className="field"><span>Date</span><input className="input" type="date" value={df.day} onChange={e => setDf({ ...df, day: e.target.value })} /></label>
              {data.divisions.length > 1 && <label className="field"><span>Division</span><select className="input" value={df.division} onChange={e => setDf({ ...df, division: e.target.value })}>{data.divisions.map(x => <option key={x} value={x}>{divName(x)}</option>)}</select></label>}
            </div>
          </div>
        </Modal>)}
    </div>
  );
}
