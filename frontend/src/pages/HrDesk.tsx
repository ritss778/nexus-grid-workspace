import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api";
import { csvCell } from "../lib/safe";
import { Icon, initials } from "../components/bits";
import { Drawer, Modal, PageHeader, Skeleton } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import { useApp } from "../store";
import { fmtDateShort, type HrProfile } from "./MyHr";
import "../next/requests.css";
import "../next/fleet.css";
import "../next/hr.css";

type HrTab = "analytics" | "profiles" | "payslips";
const VALID_TABS = new Set<string>(["analytics", "profiles", "payslips"]);

const SLIP_KINDS = ["Payslip", "Bonus", "Final settlement", "Tax statement"];
const LEAVE_LABELS: Record<string, string> = {
  annual: "Annual leave",
  sick: "Sick leave",
  unpaid: "Unpaid leave",
  other: "Other",
};

interface AnalyticsResp {
  headcount: number;
  by_division: { division: string; department: string; count: number }[];
  attendance: {
    days: number;
    present: number;
    late: number;
    absent: number;
    left_early: number;
    hours: number;
    late_min: number;
    rate: number | null;
    most_late: { username: string; name: string; late: number; absent: number; present: number }[];
    most_absent: { username: string; name: string; late: number; absent: number; present: number }[];
  };
  leave_days_this_year: Record<string, number>;
  probation_ending: { username: string; name: string; ends: string }[];
  hr_requests_open: number;
  payslips_last_month: { month: string; sent: number; opened: number };
  records_missing: { line_manager: number; join_date: number; emergency_contact: number };
}

interface HrProfileFull extends HrProfile {
  annual_days?: number;
  carry_over?: number;
  probation_months?: number;
  notes?: string;
}

interface ProfileEditForm {
  username: string;
  emp_no: string;
  line_manager: string;
  join_date: string;
  nationality: string;
  site: string;
  annual_days: number;
  carry_over: number;
  probation_months: number;
  bank_name: string;
  iban: string;
  notes: string;
}

interface StagedSlipFile {
  name: string;
  data: string;
  size: number;
  username?: string;
}

interface SlipUploadResp {
  matched: { file: string; username: string; name: string }[];
  unmatched: string[];
  dry_run: boolean;
}

interface UploadedSlipItem {
  id: number;
  username: string;
  name: string;
  month: string;
  kind: string;
  file: string;
  at: string;
  viewed: boolean;
  by: string;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

function currentYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function HrOnlyBox() {
  return (
    <div className="glass empty" style={{ padding: 32, textAlign: "center" }}>
      <b style={{ fontSize: 17 }}>HR only</b>
      <p className="faint" style={{ margin: "8px 0 14px" }}>
        This section is available only to HR team members.
      </p>
      <Link className="btn" to="/my-hr">Open My HR</Link>
    </div>
  );
}

export default function HrDesk() {
  const { toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const rawTab = sp.get("tab") || "";
  const tab: HrTab = VALID_TABS.has(rawTab) ? (rawTab as HrTab) : "analytics";

  // Analytics state
  const [days, setDays] = useState(30);
  const [analytics, setAnalytics] = useState<AnalyticsResp | null>(null);
  const [anLoading, setAnLoading] = useState(false);
  const [anErr, setAnErr] = useState("");
  const [anForbidden, setAnForbidden] = useState(false);

  // Profiles state
  const [profiles, setProfiles] = useState<HrProfileFull[]>([]);
  const [profLoading, setProfLoading] = useState(false);
  const [profErr, setProfErr] = useState("");
  const [profForbidden, setProfForbidden] = useState(false);
  const [profQ, setProfQ] = useState("");
  const [editing, setEditing] = useState<HrProfileFull | null>(null);
  const [editForm, setEditForm] = useState<ProfileEditForm | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // CSV Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importRes, setImportRes] = useState<{ ok: number; errors: string[] } | null>(null);

  // Payslips state
  const [slipMonth, setSlipMonth] = useState(currentYm);
  const [slipKind, setSlipKind] = useState("Payslip");
  const [slipNotify, setSlipNotify] = useState(true);
  const [stagedFiles, setStagedFiles] = useState<StagedSlipFile[]>([]);
  const [preview, setPreview] = useState<SlipUploadResp | null>(null);
  const [slipBusy, setSlipBusy] = useState(false);
  const [slipListMonth, setSlipListMonth] = useState("");
  const [slipMonths, setSlipMonths] = useState<string[]>([]);
  const [slipItems, setSlipItems] = useState<UploadedSlipItem[]>([]);
  const [slipListLoading, setSlipListLoading] = useState(false);
  const [slipErr, setSlipErr] = useState("");
  const [slipForbidden, setSlipForbidden] = useState(false);
  const [slipQ, setSlipQ] = useState("");
  const [deletingSlipId, setDeletingSlipId] = useState<number | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const setTab = (next: HrTab) => {
    setSp(next === "analytics" ? {} : { tab: next });
  };

  // Load Analytics
  const loadAnalytics = useCallback(async () => {
    setAnLoading(true);
    setAnErr("");
    try {
      const res = await api.get<AnalyticsResp>(`/api/hr/analytics?days=${days}`);
      if (!aliveRef.current) return;
      setAnalytics(res);
      setAnForbidden(false);
    } catch (e) {
      if (!aliveRef.current) return;
      if (e instanceof ApiError && e.status === 403) {
        setAnForbidden(true);
      } else {
        setAnErr((e as Error).message || "Failed to load analytics.");
      }
    } finally {
      if (aliveRef.current) setAnLoading(false);
    }
  }, [days]);

  useEffect(() => {
    if (tab === "analytics") void loadAnalytics();
  }, [tab, loadAnalytics]);

  // Load Profiles
  const loadProfiles = useCallback(async () => {
    setProfLoading(true);
    setProfErr("");
    try {
      const res = await api.get<{ items?: HrProfileFull[] }>("/api/hr/profiles");
      if (!aliveRef.current) return;
      setProfiles(Array.isArray(res?.items) ? res.items : []);
      setProfForbidden(false);
    } catch (e) {
      if (!aliveRef.current) return;
      if (e instanceof ApiError && e.status === 403) {
        setProfForbidden(true);
      } else {
        setProfErr((e as Error).message || "Failed to load profiles.");
      }
    } finally {
      if (aliveRef.current) setProfLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "profiles") void loadProfiles();
  }, [tab, loadProfiles]);

  // Load Payslips list
  const loadPayslips = useCallback(async () => {
    setSlipListLoading(true);
    setSlipErr("");
    try {
      const qs = slipListMonth ? `?month=${encodeURIComponent(slipListMonth)}` : "";
      const res = await api.get<{ months?: string[]; items?: UploadedSlipItem[] }>(`/api/hr/payslips${qs}`);
      if (!aliveRef.current) return;
      setSlipMonths(Array.isArray(res?.months) ? res.months : []);
      setSlipItems(Array.isArray(res?.items) ? res.items : []);
      setSlipForbidden(false);
    } catch (e) {
      if (!aliveRef.current) return;
      if (e instanceof ApiError && e.status === 403) {
        setSlipForbidden(true);
      } else {
        setSlipErr((e as Error).message || "Failed to load payslips.");
      }
    } finally {
      if (aliveRef.current) setSlipListLoading(false);
    }
  }, [slipListMonth]);

  useEffect(() => {
    if (tab === "payslips") void loadPayslips();
  }, [tab, loadPayslips]);

  // Filtered profiles
  const filteredProfiles = useMemo(() => {
    const q = profQ.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter(p =>
      `${p.name} ${p.username} ${p.emp_no || ""} ${p.division || ""} ${p.department || ""} ${p.site || ""} ${p.line_manager_name || ""} ${p.line_manager || ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [profiles, profQ]);

  const openEditProfile = (p: HrProfileFull) => {
    setEditing(p);
    setEditForm({
      username: p.username,
      emp_no: p.emp_no || "",
      line_manager: p.line_manager || "",
      join_date: p.join_date || "",
      nationality: p.nationality || "",
      site: p.site || "",
      annual_days: p.annual_days ?? 30,
      carry_over: p.carry_over ?? 0,
      probation_months: p.probation_months ?? 6,
      bank_name: p.bank_name || "",
      iban: p.iban || "",
      notes: p.notes || "",
    });
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm || editSaving) return;
    setEditSaving(true);
    try {
      const nonNeg = (val: unknown) => {
        const n = Number(val);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      };
      await api.put("/api/hr/profiles", {
        ...editForm,
        join_date: editForm.join_date || null,
        annual_days: nonNeg(editForm.annual_days),
        carry_over: nonNeg(editForm.carry_over),
        probation_months: Math.round(nonNeg(editForm.probation_months)),
      });
      toast(`Saved ${editing?.name || editForm.username}`);
      setEditing(null);
      setEditForm(null);
      await loadProfiles();
    } catch (ex) {
      toast((ex as Error).message);
    } finally {
      setEditSaving(false);
    }
  };

  const downloadTemplate = () => {
    const header = [
      "username",
      "emp_no",
      "line_manager",
      "join_date",
      "nationality",
      "site",
      "annual_days",
      "carry_over",
      "probation_months",
    ].join(",");
    const lines = profiles.map(p =>
      [
        p.username,
        p.emp_no || "",
        p.line_manager || "",
        p.join_date || "",
        p.nationality || "",
        p.site || "",
        p.annual_days ?? 30,
        p.carry_over ?? 0,
        p.probation_months ?? 6,
      ]
        .map(csvCell)
        .join(","),
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "hr-profiles-template.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast("CSV file is too large (max 10 MB).");
      return;
    }
    try {
      const text = await file.text();
      setCsvText(text);
      setImportRes(null);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const runImport = async () => {
    if (!csvText.trim() || importing) return;
    setImporting(true);
    setImportRes(null);
    try {
      const res = await api.post<{ ok: number; errors: string[] }>("/api/hr/profiles/import", { csv: csvText });
      setImportRes({ ok: res.ok ?? 0, errors: Array.isArray(res.errors) ? res.errors : [] });
      if ((res.ok ?? 0) > 0) {
        toast(`Updated ${res.ok} profile${res.ok === 1 ? "" : "s"}`);
        void loadProfiles();
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  // Payslip upload dry-run & publish
  const runSlipUpload = useCallback(
    async (filesToSend: StagedSlipFile[], dryRun: boolean) => {
      if (filesToSend.length === 0) {
        setPreview(null);
        return;
      }
      setSlipBusy(true);
      try {
        const res = await api.post<SlipUploadResp>("/api/hr/payslips", {
          month: slipMonth,
          kind: slipKind,
          notify: slipNotify,
          dry_run: dryRun,
          files: filesToSend.map(f => ({
            name: f.name,
            data: f.data,
            ...(f.username ? { username: f.username } : {}),
          })),
        });
        if (dryRun) {
          setPreview(res);
        } else {
          toast(`Published ${res.matched?.length ?? 0} payslip${res.matched?.length === 1 ? "" : "s"}`);
          setStagedFiles([]);
          setPreview(null);
          void loadPayslips();
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) setSlipForbidden(true);
        else toast((e as Error).message);
      } finally {
        setSlipBusy(false);
      }
    },
    [slipMonth, slipKind, slipNotify, toast, loadPayslips],
  );

  const onPickSlipFiles = async (list: FileList | null) => {
    if (!list || list.length === 0 || slipBusy) return;
    const next: StagedSlipFile[] = [];
    for (const f of Array.from(list)) {
      if (f.size > 8 * 1024 * 1024) {
        toast(`${f.name} is too large (max 8 MB per payslip).`);
        continue;
      }
      try {
        const data = await readDataUrl(f);
        next.push({ name: f.name, data, size: f.size });
      } catch (e) {
        toast((e as Error).message);
      }
    }
    setStagedFiles(next);
    if (next.length > 0) {
      await runSlipUpload(next, true);
    }
  };

  const assignSlipUser = async (fileName: string, username: string) => {
    if (slipBusy) return;
    const next = stagedFiles.map(f => (f.name === fileName ? { ...f, username: username || undefined } : f));
    setStagedFiles(next);
    await runSlipUpload(next, true);
  };

  const deletePayslip = async (s: UploadedSlipItem) => {
    if (deletingSlipId === s.id) return;
    if (!window.confirm(`Delete ${s.kind} (${s.month}) for ${s.name}?`)) return;
    setDeletingSlipId(s.id);
    try {
      await api.del(`/api/hr/payslips/${s.id}`);
      toast("Payslip deleted");
      void loadPayslips();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      if (aliveRef.current) setDeletingSlipId(null);
    }
  };

  const filteredSlips = useMemo(() => {
    const q = slipQ.trim().toLowerCase();
    if (!q) return slipItems;
    return slipItems.filter(s =>
      `${s.name} ${s.username} ${s.file} ${s.kind} ${s.month}`.toLowerCase().includes(q),
    );
  }, [slipItems, slipQ]);

  // If primary analytics tab returned 403, the user has no HR/viewer access at all
  if (tab === "analytics" && anForbidden) {
    return (
      <div className="page hr-page">
        <PageHeader title="HR desk" icon="badge" />
        <HrOnlyBox />
      </div>
    );
  }

  return (
    <div className="page hr-page">
      <PageHeader
        title="HR desk"
        sub="Workforce analytics, employee HR records and monthly payslips."
        icon="badge"
        actions={
          <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
            <Link to="/team" className="btn sm">
              <Icon name="users" size={14} />
              <span>My team</span>
            </Link>
            <Link to="/my-hr" className="btn sm">
              <Icon name="user" size={14} />
              <span>My HR</span>
            </Link>
          </div>
        }
      />

      <div className="wf-tabs" role="tablist" aria-label="HR desk sections">
        <button type="button" role="tab" aria-selected={tab === "analytics"} className={`wf-tab${tab === "analytics" ? " on" : ""}`} onClick={() => setTab("analytics")}>
          <Icon name="chart" size={15} />
          <span>Analytics</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "profiles"} className={`wf-tab${tab === "profiles" ? " on" : ""}`} onClick={() => setTab("profiles")}>
          <Icon name="users" size={15} />
          <span>People records</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "payslips"} className={`wf-tab${tab === "payslips" ? " on" : ""}`} onClick={() => setTab("payslips")}>
          <Icon name="receipt" size={15} />
          <span>Payslips</span>
        </button>
      </div>

      {/* ── Tab: Analytics ── */}
      {tab === "analytics" && (
        anLoading && !analytics ? (
          <Skeleton cards={4} />
        ) : anErr ? (
          <div className="glass empty err">{anErr}</div>
        ) : !analytics ? (
          <Skeleton rows={4} />
        ) : (
          <div style={{ display: "grid", gap: 16 }}>
            <div className="wf-toolbar" style={{ justifyContent: "space-between" }}>
              <div className="fl-chips">
                {[30, 60, 90].map(d => (
                  <button
                    key={d}
                    type="button"
                    className={`wf-chip${days === d ? " on" : ""}`}
                    onClick={() => setDays(d)}
                  >
                    Last {d} days
                  </button>
                ))}
              </div>
            </div>

            <div className="fl-kpis">
              <div className="fl-kpi">
                <small>Headcount</small>
                <b>{analytics.headcount ?? 0}</b>
                <span>active staff</span>
              </div>
              <div className="fl-kpi ok">
                <small>Attendance rate</small>
                <b>{analytics.attendance?.rate != null ? `${analytics.attendance.rate}%` : "—"}</b>
                <span>
                  {analytics.attendance?.present ?? 0} present · {analytics.attendance?.late ?? 0} late · {analytics.attendance?.absent ?? 0} absent
                </span>
              </div>
              <Link to="/requests" className="fl-kpi" style={{ textDecoration: "none" }}>
                <small>Open HR requests</small>
                <b>{analytics.hr_requests_open ?? 0}</b>
                <span>open or returned →</span>
              </Link>
              <div className="fl-kpi">
                <small>Payslips opened ({analytics.payslips_last_month?.month || "last month"})</small>
                <b>
                  {analytics.payslips_last_month?.opened ?? 0} / {analytics.payslips_last_month?.sent ?? 0}
                </b>
                <span>last month&apos;s batch</span>
              </div>
            </div>

            {/* Records to complete */}
            <section className="panel glass">
              <header style={{ flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2>Records to complete</h2>
                  <small>Use the CSV import in People records to fill missing fields quickly</small>
                </div>
                <button type="button" className="btn sm primary" onClick={() => setTab("profiles")}>
                  <Icon name="upload" size={14} />
                  <span>Open People records</span>
                </button>
              </header>
              <div className="hr-att-strip">
                <span className={`hr-stat-chip${(analytics.records_missing?.line_manager ?? 0) > 0 ? " warn" : " ok"}`}>
                  Missing line manager <b>{analytics.records_missing?.line_manager ?? 0}</b>
                </span>
                <span className={`hr-stat-chip${(analytics.records_missing?.join_date ?? 0) > 0 ? " warn" : " ok"}`}>
                  Missing join date <b>{analytics.records_missing?.join_date ?? 0}</b>
                </span>
                <span className={`hr-stat-chip${(analytics.records_missing?.emergency_contact ?? 0) > 0 ? " warn" : " ok"}`}>
                  Missing emergency contact <b>{analytics.records_missing?.emergency_contact ?? 0}</b>
                </span>
              </div>
            </section>

            <div className="hr-grid-2">
              {/* Headcount by division / department */}
              <section className="panel glass">
                <header>
                  <div>
                    <h2>Headcount by division &amp; department</h2>
                    <small>{(analytics.by_division || []).length} groups</small>
                  </div>
                </header>
                {(analytics.by_division || []).length === 0 ? (
                  <div className="faint">No staff records found.</div>
                ) : (
                  <div className="fl-table-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Division</th>
                          <th>Department</th>
                          <th style={{ textAlign: "right" }}>Staff</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(analytics.by_division || []).map((row, idx) => (
                          <tr key={`${row.division}-${row.department}-${idx}`}>
                            <td>{row.division}</td>
                            <td>{row.department}</td>
                            <td style={{ textAlign: "right", fontWeight: 700, fontFamily: "var(--nx-mono, monospace)" }}>
                              {row.count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Leave days this year & Probation ending */}
              <div style={{ display: "grid", gap: 16 }}>
                <section className="panel glass">
                  <header>
                    <div>
                      <h2>Leave days this year</h2>
                      <small>Approved leave in {new Date().getFullYear()}</small>
                    </div>
                  </header>
                  {Object.keys(analytics.leave_days_this_year || {}).length === 0 ? (
                    <div className="faint">No approved leave recorded this year.</div>
                  ) : (
                    <div className="hr-list">
                      {Object.entries(analytics.leave_days_this_year || {}).map(([k, v]) => (
                        <div key={k} className="hr-row">
                          <div className="hr-row-main">
                            <b>{LEAVE_LABELS[k] || k}</b>
                          </div>
                          <span className="hr-pill info">{v} d</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="panel glass">
                  <header>
                    <div>
                      <h2>Probation ending</h2>
                      <small>Within the next 45 days</small>
                    </div>
                  </header>
                  {(analytics.probation_ending || []).length === 0 ? (
                    <div className="faint">No probation periods ending soon.</div>
                  ) : (
                    <div className="hr-list">
                      {(analytics.probation_ending || []).map(p => (
                        <Link key={p.username} to={`/people/${encodeURIComponent(p.username)}`} className="hr-row">
                          <div className="hr-row-main">
                            <b>{p.name || p.username}</b>
                            <small>{p.username}</small>
                          </div>
                          <span className="hr-pill warn">{fmtDateShort(p.ends)}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>

            <div className="hr-grid-2">
              <section className="panel glass">
                <header>
                  <div>
                    <h2>Most late ({analytics.attendance?.days ?? days} days)</h2>
                    <small>Top 10 by late arrivals</small>
                  </div>
                </header>
                {(analytics.attendance?.most_late || []).filter(x => x.late > 0).length === 0 ? (
                  <div className="faint">No late arrivals recorded in this window.</div>
                ) : (
                  <div className="hr-list">
                    {(analytics.attendance?.most_late || [])
                      .filter(x => x.late > 0)
                      .map(x => (
                        <Link key={x.username} to={`/people/${encodeURIComponent(x.username)}`} className="hr-row">
                          <div className="hr-row-main">
                            <b>{x.name || x.username}</b>
                            <small>{x.present} present · {x.absent} absent</small>
                          </div>
                          <span className="hr-pill warn">{x.late} late</span>
                        </Link>
                      ))}
                  </div>
                )}
              </section>

              <section className="panel glass">
                <header>
                  <div>
                    <h2>Most absent ({analytics.attendance?.days ?? days} days)</h2>
                    <small>Top 10 by absences</small>
                  </div>
                </header>
                {(analytics.attendance?.most_absent || []).filter(x => x.absent > 0).length === 0 ? (
                  <div className="faint">No absences recorded in this window.</div>
                ) : (
                  <div className="hr-list">
                    {(analytics.attendance?.most_absent || [])
                      .filter(x => x.absent > 0)
                      .map(x => (
                        <Link key={x.username} to={`/people/${encodeURIComponent(x.username)}`} className="hr-row">
                          <div className="hr-row-main">
                            <b>{x.name || x.username}</b>
                            <small>{x.present} present · {x.late} late</small>
                          </div>
                          <span className="hr-pill crit">{x.absent} absent</span>
                        </Link>
                      ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )
      )}

      {/* ── Tab: People records ── */}
      {tab === "profiles" && (
        profForbidden ? (
          <HrOnlyBox />
        ) : profLoading && profiles.length === 0 ? (
          <Skeleton rows={8} />
        ) : profErr ? (
          <div className="glass empty err">{profErr}</div>
        ) : (
          <section className="panel glass">
            <header style={{ flexWrap: "wrap", gap: 10 }}>
              <div>
                <h2>People records</h2>
                <small>{filteredProfiles.length} of {profiles.length} employees · click a row to edit</small>
              </div>
              <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
                <button type="button" className="btn sm" onClick={downloadTemplate}>
                  <Icon name="download" size={14} />
                  <span>Download template</span>
                </button>
                <button
                  type="button"
                  className="btn sm primary"
                  onClick={() => {
                    setImportRes(null);
                    setImportOpen(true);
                  }}
                >
                  <Icon name="upload" size={14} />
                  <span>Import CSV</span>
                </button>
              </div>
            </header>

            <div className="wf-toolbar" style={{ marginBottom: 12 }}>
              <label className="wf-search">
                <Icon name="search" size={15} />
                <input
                  value={profQ}
                  onChange={e => setProfQ(e.target.value)}
                  placeholder="Search by name, username, emp no, division, site, manager…"
                  aria-label="Search people records"
                />
                {profQ && (
                  <button type="button" className="ib sm" aria-label="Clear search" onClick={() => setProfQ("")}>
                    <Icon name="x" size={13} />
                  </button>
                )}
              </label>
            </div>

            {filteredProfiles.length === 0 ? (
              <div className="faint">No matching employee records.</div>
            ) : (
              <div className="fl-table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Emp no</th>
                      <th>Division / Dept</th>
                      <th>Line manager</th>
                      <th>Join date</th>
                      <th>Site</th>
                      <th>Leave</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProfiles.map(p => (
                      <tr key={p.username} className="fl-clickable" onClick={() => openEditProfile(p)}>
                        <td>
                          <div className="row-flex" style={{ gap: 9 }}>
                            <span className="wf-person-av">{initials(p.name || p.username)}</span>
                            <div>
                              <div style={{ fontWeight: 650 }}>{p.name || p.username}</div>
                              <small className="faint">{p.username}{p.title ? ` · ${p.title}` : ""}</small>
                            </div>
                          </div>
                        </td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{p.emp_no || "—"}</td>
                        <td>{[p.division, p.department].filter(Boolean).join(" · ") || "—"}</td>
                        <td>{p.line_manager_name || p.line_manager || <span className="faint">—</span>}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{p.join_date || "—"}</td>
                        <td>{p.site || "—"}</td>
                        <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>
                          {p.annual_days ?? 30}
                          {(p.carry_over ?? 0) !== 0 ? ` (${(p.carry_over ?? 0) > 0 ? "+" : ""}${p.carry_over})` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )
      )}

      {/* ── Tab: Payslips ── */}
      {tab === "payslips" && (
        slipForbidden ? (
          <HrOnlyBox />
        ) : (
          <div style={{ display: "grid", gap: 16 }}>
            <section className="panel glass">
              <header>
                <div>
                  <h2>Upload payslips</h2>
                  <small>Name PDFs with username or employee number (e.g. krokaya_2026-11.pdf, 1043.pdf)</small>
                </div>
              </header>

              <div className="wf-form">
                <div className="wf-form-2">
                  <label className="wf-field">
                    <span className="wf-field-lbl">Month (YYYY-MM)</span>
                    <input
                      type="month"
                      className="input"
                      value={slipMonth}
                      onChange={e => {
                        if (e.target.value) setSlipMonth(e.target.value);
                      }}
                    />
                  </label>

                  <label className="wf-field">
                    <span className="wf-field-lbl">Document kind</span>
                    <select className="input" value={slipKind} onChange={e => setSlipKind(e.target.value)}>
                      {SLIP_KINDS.map(k => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="wf-check">
                  <input
                    type="checkbox"
                    checked={slipNotify}
                    onChange={e => setSlipNotify(e.target.checked)}
                  />
                  <span>Notify employees when published</span>
                </label>

                <div className="wf-file-acts">
                  <label className="wf-file-btn">
                    <Icon name="file-up" size={15} />
                    <span>{stagedFiles.length ? `Selected ${stagedFiles.length} PDF(s) — choose again` : "Select PDF files"}</span>
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      multiple
                      onChange={e => {
                        void onPickSlipFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {stagedFiles.length > 0 && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={slipBusy}
                      onClick={() => void runSlipUpload(stagedFiles, true)}
                    >
                      <Icon name="refresh" size={14} />
                      <span>Re-check matches</span>
                    </button>
                  )}
                  {stagedFiles.length > 0 && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={slipBusy}
                      onClick={() => {
                        setStagedFiles([]);
                        setPreview(null);
                      }}
                    >
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                {preview && (
                  <div className="hr-slip-match">
                    {(preview.unmatched || []).length > 0 && (
                      <div style={{ display: "grid", gap: 8 }}>
                        <b style={{ fontSize: 13, color: "var(--st-warn)" }}>
                          Unmatched ({preview.unmatched.length}) — assign an employee manually
                        </b>
                        {preview.unmatched.map(u => {
                          const isInvalid = u.endsWith(" (not a PDF)") || u.endsWith(" (over 8 MB)");
                          const staged = stagedFiles.find(f => f.name === u);
                          return (
                            <div key={u} className="hr-slip-unmatched">
                              <div>
                                <b style={{ fontSize: 13.5 }}>{u}</b>
                                <div className="faint" style={{ fontSize: 12 }}>
                                  {isInvalid ? "Cannot upload this file" : "Could not match filename automatically"}
                                </div>
                              </div>
                              {!isInvalid && staged && (
                                <WfPersonPicker
                                  value={staged.username || ""}
                                  onChange={uname => void assignSlipUser(staged.name, uname)}
                                  placeholder="Assign employee…"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {(preview.matched || []).length > 0 && (
                      <div style={{ display: "grid", gap: 8 }}>
                        <b style={{ fontSize: 13, color: "var(--st-ok)" }}>
                          Matched ({preview.matched.length})
                        </b>
                        <div className="hr-list">
                          {preview.matched.map(m => (
                            <div key={`${m.file}-${m.username}`} className="hr-row">
                              <div className="hr-row-main">
                                <b>{m.name} ({m.username})</b>
                                <small>{m.file}</small>
                              </div>
                              <span className="hr-pill ok">Ready</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="row-flex" style={{ paddingTop: 4 }}>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={slipBusy || (preview.matched || []).length === 0}
                        onClick={() => void runSlipUpload(stagedFiles, false)}
                      >
                        <Icon name="check" size={14} />
                        <span>
                          {slipBusy ? "Publishing…" : `Publish ${preview.matched?.length ?? 0} payslip${preview.matched?.length === 1 ? "" : "s"}`}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Uploaded payslips list */}
            <section className="panel glass">
              <header style={{ flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2>Published payslips</h2>
                  <small>{filteredSlips.length} item{filteredSlips.length === 1 ? "" : "s"}</small>
                </div>
                <div className="row-flex" style={{ flexWrap: "wrap", gap: 8 }}>
                  <select
                    className="input"
                    value={slipListMonth}
                    onChange={e => setSlipListMonth(e.target.value)}
                    aria-label="Filter payslips by month"
                  >
                    <option value="">All months</option>
                    {slipMonths.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </header>

              <div className="wf-toolbar" style={{ marginBottom: 12 }}>
                <label className="wf-search">
                  <Icon name="search" size={15} />
                  <input
                    value={slipQ}
                    onChange={e => setSlipQ(e.target.value)}
                    placeholder="Filter by employee, username, file…"
                    aria-label="Filter uploaded payslips"
                  />
                  {slipQ && (
                    <button type="button" className="ib sm" aria-label="Clear search" onClick={() => setSlipQ("")}>
                      <Icon name="x" size={13} />
                    </button>
                  )}
                </label>
              </div>

              {slipListLoading ? (
                <Skeleton rows={6} />
              ) : slipErr ? (
                <div className="empty err">{slipErr}</div>
              ) : filteredSlips.length === 0 ? (
                <div className="faint">No payslips found.</div>
              ) : (
                <div className="fl-table-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Month</th>
                        <th>Kind</th>
                        <th>File</th>
                        <th>Opened</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSlips.map(s => (
                        <tr key={s.id}>
                          <td>
                            <div style={{ fontWeight: 650 }}>{s.name}</div>
                            <small className="faint">{s.username}</small>
                          </td>
                          <td style={{ fontFamily: "var(--nx-mono, monospace)" }}>{s.month}</td>
                          <td>{s.kind}</td>
                          <td>
                            <a
                              href={`/app/api/hr/payslips/${s.id}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: "var(--st-accent-ink, var(--st-accent))" }}
                            >
                              {s.file || `${s.kind}_${s.month}.pdf`}
                            </a>
                          </td>
                          <td>
                            <span className={`hr-pill ${s.viewed ? "ok" : ""}`}>
                              {s.viewed ? "✓ Opened" : "✗ Unopened"}
                            </span>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="ib sm"
                              title="Delete payslip"
                              aria-label="Delete payslip"
                              disabled={deletingSlipId === s.id}
                              onClick={() => void deletePayslip(s)}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )
      )}

      {/* Edit Employee HR Profile Drawer */}
      {editing && editForm && (
        <Drawer
          title={editing.name || editing.username}
          sub={[editing.username, editing.title, editing.division, editing.department].filter(Boolean).join(" · ")}
          onClose={() => {
            setEditing(null);
            setEditForm(null);
          }}
          wide
          footer={
            <div className="row-flex" style={{ justifyContent: "space-between", width: "100%" }}>
              <Link to={`/people/${encodeURIComponent(editing.username)}`} className="btn sm">
                <Icon name="user" size={14} />
                <span>Directory profile</span>
              </Link>
              <div className="row-flex" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setEditing(null);
                    setEditForm(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" form="hr-prof-edit-form" className="btn primary" disabled={editSaving}>
                  <Icon name="check" size={14} />
                  <span>{editSaving ? "Saving…" : "Save record"}</span>
                </button>
              </div>
            </div>
          }
        >
          <form id="hr-prof-edit-form" onSubmit={saveProfile} className="wf-form">
            <div className="wf-form-2">
              <label className="wf-field">
                <span className="wf-field-lbl">Employee number</span>
                <input
                  className="input"
                  maxLength={32}
                  value={editForm.emp_no}
                  onChange={e => setEditForm(f => f && ({ ...f, emp_no: e.target.value }))}
                />
              </label>

              <label className="wf-field">
                <span className="wf-field-lbl">Join date</span>
                <input
                  type="date"
                  className="input"
                  value={editForm.join_date}
                  onChange={e => setEditForm(f => f && ({ ...f, join_date: e.target.value }))}
                />
              </label>
            </div>

            <div className="wf-field">
              <span className="wf-field-lbl">Line manager</span>
              <WfPersonPicker
                value={editForm.line_manager}
                onChange={u => setEditForm(f => f && ({ ...f, line_manager: u }))}
                placeholder="Search manager…"
              />
            </div>

            <div className="wf-form-2">
              <label className="wf-field">
                <span className="wf-field-lbl">Nationality</span>
                <input
                  className="input"
                  maxLength={64}
                  value={editForm.nationality}
                  onChange={e => setEditForm(f => f && ({ ...f, nationality: e.target.value }))}
                />
              </label>
              <label className="wf-field">
                <span className="wf-field-lbl">Site</span>
                <input
                  className="input"
                  maxLength={32}
                  value={editForm.site}
                  onChange={e => setEditForm(f => f && ({ ...f, site: e.target.value }))}
                  placeholder="Head office, Plant 1, Warehouse…"
                />
              </label>
            </div>

            <div className="wf-form-2">
              <label className="wf-field">
                <span className="wf-field-lbl">Annual leave days</span>
                <input
                  type="number"
                  className="input"
                  min={0}
                  max={60}
                  step={0.5}
                  value={editForm.annual_days}
                  onChange={e => setEditForm(f => f && ({ ...f, annual_days: Number(e.target.value) }))}
                />
              </label>
              <label className="wf-field">
                <span className="wf-field-lbl">Carry over days</span>
                <input
                  type="number"
                  className="input"
                  min={-30}
                  max={60}
                  step={0.5}
                  value={editForm.carry_over}
                  onChange={e => setEditForm(f => f && ({ ...f, carry_over: Number(e.target.value) }))}
                />
              </label>
            </div>

            <div className="wf-form-2">
              <label className="wf-field">
                <span className="wf-field-lbl">Probation (months)</span>
                <input
                  type="number"
                  className="input"
                  min={0}
                  max={12}
                  step={1}
                  value={editForm.probation_months}
                  onChange={e => setEditForm(f => f && ({ ...f, probation_months: Number(e.target.value) }))}
                />
              </label>
              <label className="wf-field">
                <span className="wf-field-lbl">Bank name</span>
                <input
                  className="input"
                  maxLength={128}
                  value={editForm.bank_name}
                  onChange={e => setEditForm(f => f && ({ ...f, bank_name: e.target.value }))}
                />
              </label>
            </div>

            <label className="wf-field">
              <span className="wf-field-lbl">IBAN / account number</span>
              <input
                className="input"
                maxLength={64}
                value={editForm.iban}
                onChange={e => setEditForm(f => f && ({ ...f, iban: e.target.value }))}
              />
            </label>

            <label className="wf-field">
              <span className="wf-field-lbl">HR notes</span>
              <textarea
                className="input"
                rows={3}
                maxLength={4000}
                value={editForm.notes}
                onChange={e => setEditForm(f => f && ({ ...f, notes: e.target.value }))}
              />
            </label>
          </form>
        </Drawer>
      )}

      {/* CSV Import Modal */}
      {importOpen && (
        <Modal
          title="Import people records (CSV)"
          width={640}
          onClose={() => setImportOpen(false)}
          footer={
            <div className="row-flex" style={{ justifyContent: "space-between", width: "100%", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="btn sm" onClick={downloadTemplate}>
                <Icon name="download" size={14} />
                <span>Download template</span>
              </button>
              <div className="row-flex" style={{ gap: 8 }}>
                <button type="button" className="btn" onClick={() => setImportOpen(false)}>Close</button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={importing || !csvText.trim()}
                  onClick={() => void runImport()}
                >
                  <Icon name="upload" size={14} />
                  <span>{importing ? "Importing…" : "Import CSV"}</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="wf-form">
            <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>
              Columns: <code>username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months</code>.
              Blank cells keep existing values.
            </p>
            <div className="wf-file-acts">
              <label className="wf-file-btn">
                <Icon name="file-text" size={14} />
                <span>Choose .csv file</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={e => {
                    void handleImportFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <textarea
              className="input"
              rows={9}
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              placeholder={"username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months\njdoe,1042,asmith,2024-03-01,Indian,Head office,30,2,6"}
              style={{ fontFamily: "var(--nx-mono, monospace)", fontSize: 12 }}
            />
            {importRes && (
              <div style={{ display: "grid", gap: 8 }}>
                <div className={`hr-pill ${importRes.errors.length === 0 ? "ok" : "warn"}`} style={{ width: "fit-content" }}>
                  Imported {importRes.ok} row{importRes.ok === 1 ? "" : "s"} · {importRes.errors.length} error{importRes.errors.length === 1 ? "" : "s"}
                </div>
                {importRes.errors.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--st-crit)" }}>
                    {importRes.errors.map((er, i) => (
                      <li key={i}>{er}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
