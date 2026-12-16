import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { csvCell } from "../lib/safe";
import { Icon } from "../components/bits";
import { Drawer, PageHeader, Skeleton } from "../components/ui";
import { WfFileInput, WfPersonPicker, type WfFileUpload } from "../components/WfForm";
import "../next/requests.css";
import "../next/fleet.css";
import { Card } from "./HomeStudio";
import { useApp, usePoll } from "../store";

export type ExpiryState = "expired" | "due" | "soon" | "ok";

export interface ExpiryItem {
  id: number;
  kind: string;
  title: string;
  number: string;
  owner: string;
  owner_name: string;
  division: string;
  team: string;
  issued: string | null;
  expires: string;
  days_left: number;
  state: ExpiryState;
  notes: string;
  file: string | null;
  archived: boolean;
}

interface ExpiryCounts {
  expired: number;
  due: number;
  soon: number;
  ok: number;
}

interface ExpiryResp {
  items: ExpiryItem[];
  kinds: string[];
  teams: string[];
  manager: boolean;
  counts: ExpiryCounts;
}

const TEN_MINUTES_MS = 10 * 60 * 1000;

function fmtDaysLeft(days: number): string {
  if (days < 0) {
    const abs = Math.abs(days);
    return `expired ${abs} day${abs === 1 ? "" : "s"} ago`;
  }
  return `${days} day${days === 1 ? "" : "s"} left`;
}

// csvCell imported from ../lib/safe

export function ExpiryHomeCard() {
  const { data: mine } = usePoll<ExpiryResp>("/api/expiry/items?scope=mine&within=60", TEN_MINUTES_MS);
  const { data: allDue } = usePoll<ExpiryResp>(
    mine?.manager ? "/api/expiry/items?scope=all&within=30" : null,
    TEN_MINUTES_MS,
  );

  const urgent = useMemo(() => {
    const map = new Map<number, ExpiryItem>();
    for (const it of mine?.items || []) map.set(it.id, it);
    if (mine?.manager) {
      for (const it of allDue?.items || []) map.set(it.id, it);
    }
    return Array.from(map.values()).sort((a, b) => a.days_left - b.days_left);
  }, [mine, allDue]);

  if (urgent.length === 0) return null;

  const top3 = urgent.slice(0, 3);

  return (
    <Card
      title="Expiring documents"
      icon="calendar-clock"
      to="/expiry"
      action={urgent.length > 3 ? `All ${urgent.length}` : "Open"}
    >
      <div className="exp-home-list">
        {top3.map(item => (
          <Link key={item.id} to="/expiry" className={`exp-home-item ${item.state}`}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13.5, fontWeight: 650, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.title || item.kind}
              </div>
              <div className="faint" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.kind}
                {item.owner_name ? ` · ${item.owner_name}` : ""}
                {item.team ? ` · ${item.team}` : ""}
              </div>
            </div>
            <span className={`exp-pill ${item.state}`}>{fmtDaysLeft(item.days_left)}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

export default function Expiry() {
  const { toast } = useApp();
  const nav = useNavigate();

  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [fKind, setFKind] = useState("");
  const [fTeam, setFTeam] = useState("");
  const [fWithin, setFWithin] = useState<string>("0");
  const [fArchived, setFArchived] = useState(false);

  const [data, setData] = useState<ExpiryResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [renewBusyId, setRenewBusyId] = useState<number | null>(null);

  // Manager add/edit sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [fEditKind, setFEditKind] = useState("Other");
  const [fTitle, setFTitle] = useState("");
  const [fNumber, setFNumber] = useState("");
  const [fCompany, setFCompany] = useState(false);
  const [fOwner, setFOwner] = useState("");
  const [fEditTeam, setFEditTeam] = useState("HR");
  const [fIssued, setFIssued] = useState("");
  const [fExpires, setFExpires] = useState("");
  const [fNotes, setFNotes] = useState("");
  const [fEditArchived, setFEditArchived] = useState(false);
  const [fFiles, setFFiles] = useState<WfFileUpload[]>([]);
  const [existingFileName, setExistingFileName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        scope,
        archived: fArchived ? "true" : "false",
      });
      if (fKind) qs.set("kind", fKind);
      if (fWithin && fWithin !== "0") qs.set("within", fWithin);
      const res = await api.get<ExpiryResp>(`/api/expiry/items?${qs.toString()}`);
      setData(res);
      setErr("");
      if (!res.manager && scope === "all") setScope("mine");
    } catch (e) {
      setErr((e as Error).message || "Failed to load expiry register.");
    } finally {
      setLoading(false);
    }
  }, [scope, fKind, fWithin, fArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const isManager = Boolean(data?.manager);
  const kinds = useMemo(() => data?.kinds || [], [data]);
  const teams = useMemo(() => data?.teams || [], [data]);
  const counts: ExpiryCounts = data?.counts || { expired: 0, due: 0, soon: 0, ok: 0 };

  const visibleItems = useMemo(() => {
    const raw = data?.items || [];
    if (!fTeam) return raw;
    return raw.filter(it => it.team === fTeam);
  }, [data, fTeam]);

  const openAddSheet = () => {
    setEditId(null);
    setFEditKind(kinds[0] || "Other");
    setFTitle("");
    setFNumber("");
    setFCompany(false);
    setFOwner("");
    setFEditTeam(teams[0] || "HR");
    setFIssued("");
    setFExpires("");
    setFNotes("");
    setFEditArchived(false);
    setFFiles([]);
    setExistingFileName(null);
    setSheetOpen(true);
  };

  const openEditSheet = (item: ExpiryItem) => {
    setEditId(item.id);
    setFEditKind(item.kind || kinds[0] || "Other");
    setFTitle(item.title || "");
    setFNumber(item.number || "");
    const company = !item.owner;
    setFCompany(company);
    setFOwner(item.owner || "");
    setFEditTeam(item.team || teams[0] || "HR");
    setFIssued(item.issued || "");
    setFExpires(item.expires || "");
    setFNotes(item.notes || "");
    setFEditArchived(Boolean(item.archived));
    setFFiles([]);
    setExistingFileName(item.file || null);
    setSheetOpen(true);
  };

  const saveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!fExpires) {
      toast("Expiry date is required.");
      return;
    }
    if (!fCompany && !fOwner.trim()) {
      toast("Choose an owner or mark as Company document.");
      return;
    }
    setSaving(true);
    try {
      const up = fFiles[0];
      await api.put<{ ok: boolean; id: number }>("/api/expiry/items", {
        id: editId,
        kind: fEditKind,
        title: fTitle.trim(),
        number: fNumber.trim(),
        owner: fCompany ? "" : fOwner.trim(),
        team: fEditTeam,
        issued: fIssued || null,
        expires: fExpires,
        notes: fNotes.trim(),
        archived: fEditArchived,
        file: up ? { name: up.name, mime: up.mime, data: up.data } : null,
      });
      toast(editId ? "Document updated" : "Document added");
      setSheetOpen(false);
      await load();
    } catch (ex) {
      toast((ex as Error).message || "Could not save document.");
    } finally {
      setSaving(false);
    }
  };

  const startRenewal = async (item: ExpiryItem) => {
    if (renewBusyId !== null) return;
    setRenewBusyId(item.id);
    try {
      const res = await api.post<{ ok: boolean; id: number; ref?: string }>(`/api/expiry/items/${item.id}/renew`, {});
      toast(res.ref ? `Renewal started (${res.ref})` : "Renewal started");
      nav(`/requests/${res.id}`);
    } catch (ex) {
      toast((ex as Error).message || "Could not start renewal.");
    } finally {
      setRenewBusyId(null);
    }
  };

  const downloadCsv = () => {
    const header = [
      "ID",
      "Kind",
      "Title",
      "Number",
      "Owner",
      "Username",
      "Division",
      "Team",
      "Issued",
      "Expires",
      "Days left",
      "Status",
      "File",
      "Archived",
      "Notes",
    ];
    const rows = [
      header,
      ...visibleItems.map(it => [
        it.id,
        it.kind,
        it.title,
        it.number,
        it.owner_name || (it.owner ? it.owner : "Company"),
        it.owner,
        it.division,
        it.team,
        it.issued || "",
        it.expires,
        it.days_left,
        fmtDaysLeft(it.days_left),
        it.file || "",
        it.archived ? "Yes" : "No",
        it.notes,
      ]),
    ];
    const csv = "\ufeff" + rows.map(r => r.map(csvCell).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `expiry-register-${scope}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <div className="page fl-page">
      <PageHeader
        title="Expiry register"
        sub="Passports, visas, work permits, licences, insurance, contracts and renewal reminders."
        icon="calendar-clock"
        actions={
          isManager ? (
            <button type="button" className="btn primary sm" onClick={openAddSheet}>
              <Icon name="plus" size={14} />
              <span>Add document</span>
            </button>
          ) : undefined
        }
      />

      <div className="wf-tabs" role="tablist" aria-label="Expiry scope">
        <button
          type="button"
          role="tab"
          aria-selected={scope === "mine"}
          className={`wf-tab${scope === "mine" ? " on" : ""}`}
          onClick={() => setScope("mine")}
        >
          <Icon name="user" size={15} />
          <span>Mine</span>
        </button>
        {isManager && (
          <button
            type="button"
            role="tab"
            aria-selected={scope === "all"}
            className={`wf-tab${scope === "all" ? " on" : ""}`}
            onClick={() => setScope("all")}
          >
            <Icon name="layers" size={15} />
            <span>Everything</span>
          </button>
        )}
      </div>

      <div className="exp-kpis" aria-label="Expiry summary">
        <div className="exp-kpi expired">
          <small>Expired</small>
          <b>{counts.expired}</b>
          <span>past expiry date</span>
        </div>
        <div className="exp-kpi due">
          <small>Due ≤ 30 days</small>
          <b>{counts.due}</b>
          <span>urgent renewal</span>
        </div>
        <div className="exp-kpi soon">
          <small>Soon ≤ 60 days</small>
          <b>{counts.soon}</b>
          <span>plan ahead</span>
        </div>
        <div className="exp-kpi ok">
          <small>OK</small>
          <b>{counts.ok}</b>
          <span>over 60 days left</span>
        </div>
      </div>

      <div className="wf-toolbar">
        <select
          className="input"
          aria-label="Filter by kind"
          value={fKind}
          onChange={e => setFKind(e.target.value)}
        >
          <option value="">All kinds</option>
          {kinds.map(k => (
            <option key={k} value={k}>{k}</option>
          ))}
        </select>

        <select
          className="input"
          aria-label="Filter by team"
          value={fTeam}
          onChange={e => setFTeam(e.target.value)}
        >
          <option value="">All teams</option>
          {teams.map(t => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>

        <select
          className="input"
          aria-label="Filter by days remaining"
          value={fWithin}
          onChange={e => setFWithin(e.target.value)}
        >
          <option value="0">All dates</option>
          <option value="30">Within 30 days</option>
          <option value="60">Within 60 days</option>
          <option value="90">Within 90 days</option>
        </select>

        <button
          type="button"
          className={`wf-chip${fArchived ? " on" : ""}`}
          aria-pressed={fArchived}
          onClick={() => setFArchived(v => !v)}
        >
          {fArchived && <Icon name="check" size={13} />}
          <span>Archived</span>
        </button>

        <button type="button" className="btn sm" onClick={() => void load()} title="Refresh">
          <Icon name="refresh" size={14} />
        </button>

        <button
          type="button"
          className="btn sm"
          onClick={downloadCsv}
          disabled={visibleItems.length === 0}
        >
          <Icon name="download" size={14} />
          <span>Download CSV</span>
        </button>
      </div>

      {loading && !data ? (
        <Skeleton rows={6} />
      ) : err ? (
        <div className="glass empty err">{err}</div>
      ) : visibleItems.length === 0 ? (
        <div className="glass empty">No documents match these filters.</div>
      ) : (
        <div className="exp-list">
          {visibleItems.map(item => (
            <article key={item.id} className={`exp-row ${item.state}`}>
              <div className="exp-row-main">
                <div className="exp-row-head">
                  <span className={`exp-pill ${item.state}`}>{fmtDaysLeft(item.days_left)}</span>
                  <span className="wf-pill">{item.kind}</span>
                  {item.number && <span className="wf-ref">#{item.number}</span>}
                  {item.archived && <span className="wf-pill cancelled">Archived</span>}
                </div>
                <div className="exp-row-title">{item.title || item.kind}</div>
                <div className="exp-row-meta">
                  <span>
                    <Icon name={item.owner ? "user" : "building"} size={13} />{" "}
                    {item.owner_name || (item.owner ? item.owner : "Company")}
                    {item.division ? ` (${item.division})` : ""}
                  </span>
                  <span>·</span>
                  <span>Team: {item.team}</span>
                  <span>·</span>
                  <span>Expires: <b>{item.expires}</b></span>
                  {item.issued && (
                    <>
                      <span>·</span>
                      <span>Issued: {item.issued}</span>
                    </>
                  )}
                </div>
                {item.notes && (
                  <div className="faint" style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>
                    {item.notes}
                  </div>
                )}
              </div>

              <div className="exp-row-acts">
                {item.file && (
                  <a
                    className="btn sm"
                    href={`/app/api/expiry/items/${item.id}/file`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Icon name="eye" size={14} />
                    <span>View file</span>
                  </a>
                )}
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={renewBusyId === item.id}
                  onClick={() => void startRenewal(item)}
                >
                  <Icon name="refresh" size={14} />
                  <span>{renewBusyId === item.id ? "Starting…" : "Start renewal"}</span>
                </button>
                {isManager && (
                  <button type="button" className="btn sm" onClick={() => openEditSheet(item)}>
                    <Icon name="pencil" size={14} />
                    <span>Edit</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {sheetOpen && (
        <Drawer
          title={editId ? "Edit document" : "Add document"}
          sub="Track expiry dates and schedule automatic reminders."
          onClose={() => setSheetOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setSheetOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="submit" form="exp-item-form" className="btn primary" disabled={saving}>
                <Icon name="check" size={14} />
                <span>{saving ? "Saving…" : "Save"}</span>
              </button>
            </>
          }
        >
          <form id="exp-item-form" className="wf-form" onSubmit={e => void saveItem(e)}>
            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="exp-f-kind">Kind</label>
                <select
                  id="exp-f-kind"
                  className="input"
                  value={fEditKind}
                  onChange={e => setFEditKind(e.target.value)}
                >
                  {kinds.map(k => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="exp-f-team">Team</label>
                <select
                  id="exp-f-team"
                  className="input"
                  value={fEditTeam}
                  onChange={e => setFEditTeam(e.target.value)}
                >
                  {teams.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="exp-f-title">Title</label>
              <input
                id="exp-f-title"
                type="text"
                className="input"
                maxLength={300}
                placeholder="e.g. UAE Residence Visa, Trade Licence"
                value={fTitle}
                onChange={e => setFTitle(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="exp-f-number">Document number</label>
              <input
                id="exp-f-number"
                type="text"
                className="input"
                maxLength={128}
                placeholder="Passport / licence / policy number"
                value={fNumber}
                onChange={e => setFNumber(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl">Owner</label>
              <label className="wf-check">
                <input
                  type="checkbox"
                  checked={fCompany}
                  onChange={e => {
                    const checked = e.target.checked;
                    setFCompany(checked);
                    if (checked) setFOwner("");
                  }}
                />
                <span>Company document</span>
              </label>
              {!fCompany && (
                <WfPersonPicker
                  value={fOwner}
                  onChange={u => setFOwner(u)}
                  placeholder="Search document holder…"
                />
              )}
            </div>

            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="exp-f-issued">Issued</label>
                <input
                  id="exp-f-issued"
                  type="date"
                  className="input"
                  value={fIssued}
                  onChange={e => setFIssued(e.target.value)}
                />
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="exp-f-expires">
                  <span>Expires</span>
                  <span className="wf-req" aria-label="required">*</span>
                </label>
                <input
                  id="exp-f-expires"
                  type="date"
                  className="input"
                  required
                  value={fExpires}
                  onChange={e => setFExpires(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="exp-f-notes">Notes</label>
              <textarea
                id="exp-f-notes"
                className="input"
                rows={3}
                maxLength={4000}
                placeholder="Renewal instructions, sponsor, insurer…"
                value={fNotes}
                onChange={e => setFNotes(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl">Document copy (optional)</label>
              {existingFileName && fFiles.length === 0 && (
                <small className="wf-help">
                  Current file: <b>{existingFileName}</b> (uploading a new file replaces it)
                </small>
              )}
              <WfFileInput
                files={fFiles}
                onChange={next => setFFiles(next.slice(-1))}
              />
            </div>

            <div className="wf-field">
              <label className="wf-check">
                <input
                  type="checkbox"
                  checked={fEditArchived}
                  onChange={e => setFEditArchived(e.target.checked)}
                />
                <span>Archive this document (stop reminders)</span>
              </label>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}
