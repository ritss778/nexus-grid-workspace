import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { EmptyState, fmt, Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { Confirm, Drawer, KpiStrip, Modal, PageHeader, Skeleton } from "../components/ui";
import { WfFileInput, WfPersonPicker, type WfFileUpload } from "../components/WfForm";
import { localDateIso, safeHref } from "../lib/safe";
import "../next/requests.css";
import "../next/fleet.css";
import { useApp } from "../store";

export type RecStatus = "assigned" | "completed" | "waived";
export type RecState = "due" | "overdue" | "unverified" | "done" | "expiring" | "expired" | "waived";

export interface TrainingAudience {
  groups?: string[];
  titles?: string[];
  users?: string[];
  all?: boolean;
}

export interface Course {
  id: number;
  title: string;
  category: string;
  description: string;
  provider: string;
  hours: number;
  mandatory: boolean;
  self_enrol: boolean;
  valid_months: number;
  due_days: number;
  audience: TrainingAudience;
  audience_text: string;
  material_url: string;
  active: boolean;
}

export interface AdminCourse extends Course {
  assigned: number;
  done: number;
  overdue: number;
}

export interface Rec {
  id: number;
  course_id: number;
  course: string;
  category: string;
  username: string;
  name: string;
  division: string;
  status: RecStatus;
  state: RecState;
  due: string | null;
  completed_on: string | null;
  expires: string | null;
  score: string;
  notes: string;
  verified_by: string;
  certificate: string | null;
  mandatory: boolean;
  material_url: string;
}

interface MyTrainingResp {
  items: Rec[];
  catalogue: Course[];
  admin: boolean;
  hours: number;
}

interface CoursesResp {
  items: AdminCourse[];
  categories: string[];
}

interface RecordsResp {
  items: Rec[];
}

interface MatrixCourse {
  id: number;
  title: string;
  category: string;
}

interface MatrixPerson {
  username: string;
  name: string;
  division: string;
  states: Record<string, RecState | string>;
  compliant: boolean;
  score: number;
}

interface MatrixResp {
  courses: MatrixCourse[];
  people: MatrixPerson[];
  compliance: number;
}

interface CourseIn {
  id?: number;
  title: string;
  category: string;
  description: string;
  provider: string;
  hours: number;
  mandatory: boolean;
  self_enrol: boolean;
  valid_months: number;
  due_days: number;
  audience: TrainingAudience;
  material_url: string;
  active: boolean;
}

const ALL_STATES: RecState[] = ["due", "overdue", "unverified", "done", "expiring", "expired", "waived"];

const STATE_LABEL: Record<string, string> = {
  due: "Due",
  overdue: "Overdue",
  unverified: "Awaiting HR check",
  done: "Done",
  expiring: "Expiring",
  expired: "Expired",
  waived: "Waived",
};

function statePillClass(state: string): string {
  if (state === "overdue" || state === "expired") return "exp-pill expired";
  if (state === "due" || state === "expiring") return "exp-pill due";
  if (state === "done") return "exp-pill ok";
  if (state === "unverified") return "wf-pill";
  if (state === "waived") return "wf-pill cancelled";
  return "wf-pill";
}

function rowToneClass(state: string): string {
  if (state === "overdue" || state === "expired") return "expired";
  if (state === "due" || state === "expiring") return "due";
  if (state === "done") return "ok";
  return "";
}

function parseCommaList(raw: string): string[] {
  return raw
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
}

function MultiUserChips({
  users,
  onChange,
  placeholder = "Add person…",
}: {
  users: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [pickerVal, setPickerVal] = useState("");
  const [nameMap, setNameMap] = useState<Record<string, string>>({});

  return (
    <div style={{ display: "grid", gap: 8 }}>
      {users.length > 0 && (
        <div className="wf-chips">
          {users.map(u => (
            <span key={u} className="wf-chip on">
              <span>{nameMap[u] ? `${nameMap[u]} (${u})` : u}</span>
              <button
                type="button"
                className="ib sm"
                aria-label={`Remove ${u}`}
                onClick={() => onChange(users.filter(x => x !== u))}
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <WfPersonPicker
        value={pickerVal}
        onChange={(username, name) => {
          if (username && !users.includes(username)) {
            if (name) setNameMap(prev => ({ ...prev, [username]: name }));
            onChange([...users, username]);
          }
          setPickerVal("");
        }}
        placeholder={placeholder}
      />
    </div>
  );
}

export default function Training() {
  const { toast } = useApp();
  const [sp, setSp] = useSearchParams();

  // My training state
  const [my, setMy] = useState<MyTrainingResp | null>(null);
  const [myLoading, setMyLoading] = useState(true);
  const [myErr, setMyErr] = useState("");
  const [enrolBusyId, setEnrolBusyId] = useState<number | null>(null);

  // Mark done drawer state
  const [completeRec, setCompleteRec] = useState<Rec | null>(null);
  const [compDate, setCompDate] = useState(localDateIso());
  const [compScore, setCompScore] = useState("");
  const [compNotes, setCompNotes] = useState("");
  const [compFiles, setCompFiles] = useState<WfFileUpload[]>([]);
  const [compBusy, setCompBusy] = useState(false);

  // Admin state
  const [adminView, setAdminView] = useState<"courses" | "records" | "matrix">("courses");
  const [courses, setCourses] = useState<AdminCourse[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [coursesErr, setCoursesErr] = useState("");

  // Course editor drawer
  const [courseDrawerOpen, setCourseDrawerOpen] = useState(false);
  const [editCourseId, setEditCourseId] = useState<number | null>(null);
  const [cTitle, setCTitle] = useState("");
  const [cCategory, setCCategory] = useState("");
  const [cDescription, setCDescription] = useState("");
  const [cProvider, setCProvider] = useState("");
  const [cHours, setCHours] = useState("1");
  const [cMandatory, setCMandatory] = useState(false);
  const [cSelfEnrol, setCSelfEnrol] = useState(true);
  const [cValidMonths, setCValidMonths] = useState("0");
  const [cDueDays, setCDueDays] = useState("30");
  const [cMaterialUrl, setCMaterialUrl] = useState("");
  const [cActive, setCActive] = useState(true);
  const [cAudAll, setCAudAll] = useState(false);
  const [cAudGroups, setCAudGroups] = useState("");
  const [cAudTitles, setCAudTitles] = useState("");
  const [cAudUsers, setCAudUsers] = useState<string[]>([]);
  const [cSaving, setCSaving] = useState(false);

  // Assign drawer
  const [assignCourse, setAssignCourse] = useState<AdminCourse | null>(null);
  const [assignUsers, setAssignUsers] = useState<string[]>([]);
  const [assignAudience, setAssignAudience] = useState(false);
  const [assignDue, setAssignDue] = useState("");
  const [assignBusy, setAssignBusy] = useState(false);

  // Admin records state
  const [recCourseFilter, setRecCourseFilter] = useState("");
  const [recStateFilter, setRecStateFilter] = useState("");
  const [recQ, setRecQ] = useState("");
  const [adminRecs, setAdminRecs] = useState<Rec[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);
  const [recsErr, setRecsErr] = useState("");
  const [recActionBusyId, setRecActionBusyId] = useState<number | null>(null);

  // Waive modal & remove confirm
  const [waiveTarget, setWaiveTarget] = useState<Rec | null>(null);
  const [waiveReason, setWaiveReason] = useState("");
  const [waiveBusy, setWaiveBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Rec | null>(null);

  // Admin matrix state
  const [matDivision, setMatDivision] = useState("");
  const [matrix, setMatrix] = useState<MatrixResp | null>(null);
  const [matLoading, setMatLoading] = useState(false);
  const [matErr, setMatErr] = useState("");
  const recsReqRef = useRef(0);
  const matReqRef = useRef(0);
  const coursesLoadedRef = useRef(false);

  const isAdmin = Boolean(my?.admin);
  const requestedTab = sp.get("tab") === "admin" ? "admin" : "my";
  const tab: "my" | "admin" = requestedTab === "admin" && isAdmin ? "admin" : "my";

  const switchTab = (next: "my" | "admin") => {
    setSp(prev => {
      const p = new URLSearchParams(prev);
      if (next === "my") p.delete("tab");
      else p.set("tab", "admin");
      return p;
    }, { replace: true });
  };

  const loadMy = useCallback(async () => {
    setMyLoading(true);
    try {
      const res = await api.get<MyTrainingResp>("/api/training/my");
      setMy(res);
      setMyErr("");
    } catch (ex) {
      setMyErr((ex as Error).message || "Failed to load training.");
    } finally {
      setMyLoading(false);
    }
  }, []);

  const loadCourses = useCallback(async () => {
    setCoursesLoading(true);
    try {
      const res = await api.get<CoursesResp>("/api/training/courses");
      coursesLoadedRef.current = true;
      setCourses(Array.isArray(res?.items) ? res.items : []);
      setCategories(Array.isArray(res?.categories) ? res.categories : []);
      setCoursesErr("");
    } catch (ex) {
      setCoursesErr((ex as Error).message || "Failed to load courses.");
    } finally {
      setCoursesLoading(false);
    }
  }, []);

  const loadRecords = useCallback(async () => {
    const req = ++recsReqRef.current;
    setRecsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (recCourseFilter) qs.set("course", recCourseFilter);
      if (recStateFilter) qs.set("state", recStateFilter);
      if (recQ.trim()) qs.set("q", recQ.trim());
      const res = await api.get<RecordsResp>(`/api/training/records?${qs.toString()}`);
      if (req !== recsReqRef.current) return;
      setAdminRecs(Array.isArray(res?.items) ? res.items : []);
      setRecsErr("");
    } catch (ex) {
      if (req !== recsReqRef.current) return;
      setRecsErr((ex as Error).message || "Failed to load training records.");
    } finally {
      if (req === recsReqRef.current) setRecsLoading(false);
    }
  }, [recCourseFilter, recStateFilter, recQ]);

  const loadMatrix = useCallback(async () => {
    const req = ++matReqRef.current;
    setMatLoading(true);
    try {
      const qs = new URLSearchParams();
      if (matDivision) qs.set("division", matDivision);
      const res = await api.get<MatrixResp>(`/api/training/matrix?${qs.toString()}`);
      if (req !== matReqRef.current) return;
      setMatrix(res);
      setMatErr("");
    } catch (ex) {
      if (req !== matReqRef.current) return;
      setMatErr((ex as Error).message || "Failed to load compliance matrix.");
    } finally {
      if (req === matReqRef.current) setMatLoading(false);
    }
  }, [matDivision]);

  useEffect(() => {
    void loadMy();
  }, [loadMy]);

  useEffect(() => {
    if (tab !== "admin") return;
    if (adminView === "courses") void loadCourses();
    else if (adminView === "records" && !coursesLoadedRef.current) void loadCourses();
  }, [tab, adminView, loadCourses]);

  useEffect(() => {
    if (tab !== "admin") return;
    if (adminView === "records") void loadRecords();
  }, [tab, adminView, loadRecords]);

  useEffect(() => {
    if (tab !== "admin") return;
    if (adminView === "matrix") void loadMatrix();
  }, [tab, adminView, loadMatrix]);

  const myItems = useMemo(() => my?.items || [], [my]);
  const myCatalogue = useMemo(() => my?.catalogue || [], [my]);

  const myCounts = useMemo(() => {
    let todo = 0;
    let overdue = 0;
    let completed = 0;
    for (const r of myItems) {
      if (r.state === "overdue" || r.state === "expired") {
        overdue += 1;
        todo += 1;
      } else if (r.state === "due" || r.state === "expiring") {
        todo += 1;
      } else if (r.state === "done" || r.state === "waived") {
        completed += 1;
      }
    }
    return { todo, overdue, completed, hours: my?.hours ?? 0 };
  }, [myItems, my]);

  const divisions = useMemo(() => {
    const set = new Set<string>();
    for (const p of matrix?.people || []) {
      if (p.division) set.add(p.division);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [matrix]);

  const openMarkDone = (r: Rec) => {
    setCompleteRec(r);
    setCompDate(localDateIso());
    setCompScore(r.score || "");
    setCompNotes(r.notes || "");
    setCompFiles([]);
  };

  const submitMarkDone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeRec || compBusy) return;
    if (!compDate) {
      toast("Completion date is required.");
      return;
    }
    setCompBusy(true);
    try {
      const up = compFiles[0];
      await api.post(`/api/training/records/${completeRec.id}/complete`, {
        completed_on: compDate,
        score: compScore.trim(),
        notes: compNotes.trim(),
        file: up ? { name: up.name, mime: up.mime, data: up.data } : undefined,
      });
      toast("Training marked as completed");
      setCompleteRec(null);
      await loadMy();
    } catch (ex) {
      toast((ex as Error).message || "Could not update training record.");
    } finally {
      setCompBusy(false);
    }
  };

  const handleEnrol = async (course: Course) => {
    if (enrolBusyId !== null) return;
    setEnrolBusyId(course.id);
    try {
      const res = await api.post<{ ok: boolean; added: number }>(`/api/training/courses/${course.id}/enrol`, {});
      toast(res.added ? `Enrolled in ${course.title}` : `Already enrolled in ${course.title}`);
      await loadMy();
    } catch (ex) {
      toast((ex as Error).message || "Could not enrol.");
    } finally {
      setEnrolBusyId(null);
    }
  };

  const openNewCourse = () => {
    setEditCourseId(null);
    setCTitle("");
    setCCategory(categories[0] || "General");
    setCDescription("");
    setCProvider("");
    setCHours("1");
    setCMandatory(false);
    setCSelfEnrol(true);
    setCValidMonths("0");
    setCDueDays("30");
    setCMaterialUrl("");
    setCActive(true);
    setCAudAll(false);
    setCAudGroups("");
    setCAudTitles("");
    setCAudUsers([]);
    setCourseDrawerOpen(true);
  };

  const openEditCourse = (c: AdminCourse) => {
    setEditCourseId(c.id);
    setCTitle(c.title || "");
    setCCategory(c.category || "General");
    setCDescription(c.description || "");
    setCProvider(c.provider || "");
    setCHours(String(c.hours ?? 1));
    setCMandatory(Boolean(c.mandatory));
    setCSelfEnrol(Boolean(c.self_enrol));
    setCValidMonths(String(c.valid_months ?? 0));
    setCDueDays(String(c.due_days ?? 30));
    setCMaterialUrl(c.material_url || "");
    setCActive(Boolean(c.active));
    setCAudAll(Boolean(c.audience?.all));
    setCAudGroups((c.audience?.groups || []).join(", "));
    setCAudTitles((c.audience?.titles || []).join(", "));
    setCAudUsers(Array.isArray(c.audience?.users) ? c.audience.users : []);
    setCourseDrawerOpen(true);
  };

  const saveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cSaving) return;
    if (!cTitle.trim()) {
      toast("Course title is required.");
      return;
    }
    const hours = Number(cHours);
    const validMonths = Number(cValidMonths);
    const dueDays = Number(cDueDays);
    const payload: CourseIn = {
      ...(editCourseId ? { id: editCourseId } : {}),
      title: cTitle.trim(),
      category: cCategory.trim() || "General",
      description: cDescription.trim(),
      provider: cProvider.trim(),
      hours: Number.isFinite(hours) && hours >= 0 ? hours : 0,
      mandatory: cMandatory,
      self_enrol: cSelfEnrol,
      valid_months: Number.isFinite(validMonths) && validMonths >= 0 ? Math.round(validMonths) : 0,
      due_days: Number.isFinite(dueDays) && dueDays >= 0 ? Math.round(dueDays) : 0,
      audience: cAudAll
        ? { all: true }
        : {
            all: false,
            groups: parseCommaList(cAudGroups),
            titles: parseCommaList(cAudTitles),
            users: cAudUsers,
          },
      material_url: cMaterialUrl.trim(),
      active: cActive,
    };
    setCSaving(true);
    try {
      await api.put("/api/training/courses", payload);
      toast(editCourseId ? "Course updated" : "Course created");
      setCourseDrawerOpen(false);
      await Promise.all([loadCourses(), loadMy()]);
    } catch (ex) {
      toast((ex as Error).message || "Could not save course.");
    } finally {
      setCSaving(false);
    }
  };

  const openAssignDrawer = (c: AdminCourse) => {
    setAssignCourse(c);
    setAssignUsers([]);
    setAssignAudience(false);
    setAssignDue("");
  };

  const submitAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignCourse || assignBusy) return;
    if (!assignAudience && assignUsers.length === 0) {
      toast("Pick at least one person or check Everyone in the audience.");
      return;
    }
    setAssignBusy(true);
    try {
      const res = await api.post<{ ok: boolean; added: number }>(
        `/api/training/courses/${assignCourse.id}/assign`,
        {
          users: assignUsers,
          audience: assignAudience,
          ...(assignDue ? { due: assignDue } : {}),
        },
      );
      toast(`Assigned to ${res.added} ${res.added === 1 ? "person" : "people"}`);
      setAssignCourse(null);
      await Promise.all([loadCourses(), loadMy()]);
    } catch (ex) {
      toast((ex as Error).message || "Could not assign course.");
    } finally {
      setAssignBusy(false);
    }
  };

  const verifyRecord = async (r: Rec) => {
    if (recActionBusyId !== null) return;
    setRecActionBusyId(r.id);
    try {
      await api.post(`/api/training/records/${r.id}/verify`, {});
      toast("Record verified");
      await Promise.all([loadRecords(), loadMy()]);
    } catch (ex) {
      toast((ex as Error).message || "Could not verify record.");
    } finally {
      setRecActionBusyId(null);
    }
  };

  const submitWaive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waiveTarget || waiveBusy) return;
    if (!waiveReason.trim()) {
      toast("Enter a reason for waiving.");
      return;
    }
    setWaiveBusy(true);
    try {
      await api.post(`/api/training/records/${waiveTarget.id}/waive`, { reason: waiveReason.trim() });
      toast("Requirement waived");
      setWaiveTarget(null);
      setWaiveReason("");
      await Promise.all([loadRecords(), loadMy()]);
    } catch (ex) {
      toast((ex as Error).message || "Could not waive record.");
    } finally {
      setWaiveBusy(false);
    }
  };

  const removeRecord = async (r: Rec) => {
    await api.del(`/api/training/records/${r.id}`);
    toast("Record removed");
    await Promise.all([loadRecords(), loadMy()]);
  };

  return (
    <div className="page fl-page">
      <PageHeader
        title="Training"
        sub="Assigned courses, certificates, renewals and compliance tracking."
        icon="book-open"
        actions={
          tab === "admin" ? (
            <div className="row-flex" style={{ gap: 8 }}>
              <a
                className="btn sm"
                href="/app/api/training/export.csv"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="download" size={14} />
                <span>Export CSV</span>
              </a>
              <button type="button" className="btn primary sm" onClick={openNewCourse}>
                <Icon name="plus" size={14} />
                <span>New course</span>
              </button>
            </div>
          ) : (
            <button type="button" className="btn sm" onClick={() => void loadMy()}>
              <Icon name="refresh" size={14} />
              <span>Refresh</span>
            </button>
          )
        }
      />

      <div className="wf-tabs" role="tablist" aria-label="Training views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "my"}
          className={`wf-tab${tab === "my" ? " on" : ""}`}
          onClick={() => switchTab("my")}
        >
          <Icon name="book-open" size={15} />
          <span>My training</span>
        </button>
        {isAdmin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "admin"}
            className={`wf-tab${tab === "admin" ? " on" : ""}`}
            onClick={() => switchTab("admin")}
          >
            <Icon name="sliders" size={15} />
            <span>Admin</span>
          </button>
        )}
      </div>

      {tab === "my" && (
        <div className="fl-page">
          <div className="exp-kpis" aria-label="My training summary">
            <div className={`exp-kpi${myCounts.todo > 0 ? " due" : ""}`}>
              <small>To do</small>
              <b>{myCounts.todo}</b>
              <span>pending or due</span>
            </div>
            <div className={`exp-kpi${myCounts.overdue > 0 ? " expired" : ""}`}>
              <small>Overdue</small>
              <b>{myCounts.overdue}</b>
              <span>past due date</span>
            </div>
            <div className="exp-kpi ok">
              <small>Completed</small>
              <b>{myCounts.completed}</b>
              <span>current &amp; verified</span>
            </div>
            <div className="exp-kpi">
              <small>Training hours</small>
              <b>{fmt(myCounts.hours, myCounts.hours % 1 === 0 ? 0 : 1)}</b>
              <span>logged hours</span>
            </div>
          </div>

          {myLoading && !my ? (
            <Skeleton rows={5} />
          ) : myErr ? (
            <div className="glass empty err">{myErr} <button type="button" className="btn sm" onClick={() => void loadMy()}>Retry</button></div>
          ) : (
            <>
              <section style={{ display: "grid", gap: 10 }}>
                <div className="wf-cat-h">My courses</div>
                {myItems.length === 0 ? (
                  <div className="glass"><EmptyState icon="graduation" title="No training assigned right now" hint="Assigned mandatory courses and certifications will show up here." /></div>
                ) : (
                  <div className="exp-list">
                    {myItems.map(r => {
                      const matUrl = safeHref(r.material_url);
                      const canComplete = r.status !== "waived";
                      return (
                        <article key={r.id} className={`exp-row ${rowToneClass(r.state)}`}>
                          <div className="exp-row-main">
                            <div className="exp-row-head">
                              <span className={statePillClass(r.state)}>
                                {STATE_LABEL[r.state] || r.state}
                              </span>
                              {r.category && <span className="wf-pill">{r.category}</span>}
                              {r.mandatory && <span className="wf-pill open">Mandatory</span>}
                            </div>
                            <div className="exp-row-title">{r.course}</div>
                            <div className="exp-row-meta">
                              {r.due && <span>Due: <b>{r.due}</b></span>}
                              {r.completed_on && <span>Completed: {r.completed_on}</span>}
                              {r.expires && <span>Expires: <b>{r.expires}</b></span>}
                              {r.score && <span>Score: {r.score}</span>}
                              {r.verified_by && <span>Verified by {r.verified_by}</span>}
                            </div>
                            {r.notes && (
                              <div className="faint" style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>
                                {r.notes}
                              </div>
                            )}
                          </div>

                          <div className="exp-row-acts">
                            {matUrl && (
                              <a
                                className="btn sm"
                                href={matUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Icon name="external" size={14} />
                                <span>Material</span>
                              </a>
                            )}
                            {r.certificate && (
                              <a
                                className="btn sm"
                                href={`/app/api/training/records/${r.id}/certificate`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Icon name="file-text" size={14} />
                                <span>Certificate</span>
                              </a>
                            )}
                            {canComplete && (
                              <button
                                type="button"
                                className="btn sm primary"
                                onClick={() => openMarkDone(r)}
                              >
                                <Icon name="check" size={14} />
                                <span>{r.status === "completed" ? "Update" : "Mark done"}</span>
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              <section style={{ display: "grid", gap: 10 }}>
                <div className="wf-cat-h">Available courses</div>
                {myCatalogue.length === 0 ? (
                  <div className="glass"><EmptyState icon="book-open" title="No self-enrolment courses available" hint="Check back later when new optional courses are published." /></div>
                ) : (
                  <div className="wf-cat-grid">
                    {myCatalogue.map(c => {
                      const matUrl = safeHref(c.material_url);
                      return (
                        <div key={c.id} className="wf-cat-card" style={{ cursor: "default" }}>
                          <div className="wf-cat-top">
                            <span className="wf-cat-ic">
                              <Icon name="book-open" size={18} />
                            </span>
                            <div className="wf-cat-t">
                              <b>{c.title}</b>
                              <p>{c.description || c.provider || "Self-enrol course"}</p>
                            </div>
                          </div>
                          <div className="wf-row-meta">
                            {c.category && <span className="wf-pill">{c.category}</span>}
                            {c.mandatory && <span className="wf-pill open">Mandatory</span>}
                            {c.provider && <span>{c.provider}</span>}
                            {c.hours > 0 && <span>{c.hours} h</span>}
                            <span>{c.valid_months > 0 ? `Valid ${c.valid_months} mo` : "No expiry"}</span>
                          </div>
                          <div className="wf-chain" style={{ justifyContent: "space-between" }}>
                            <div>
                              {matUrl && (
                                <a
                                  className="btn sm"
                                  href={matUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <Icon name="external" size={14} />
                                  <span>Material</span>
                                </a>
                              )}
                            </div>
                            {c.self_enrol && (
                              <button
                                type="button"
                                className="btn sm primary"
                                disabled={enrolBusyId === c.id}
                                onClick={() => void handleEnrol(c)}
                              >
                                <Icon name="plus" size={14} />
                                <span>{enrolBusyId === c.id ? "Enrolling…" : "Enrol"}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {tab === "admin" && isAdmin && (
        <div className="fl-page">
          <div className="fl-seg" role="tablist" aria-label="Training admin sections">
            <button
              type="button"
              role="tab"
              aria-selected={adminView === "courses"}
              className={`fl-seg-btn${adminView === "courses" ? " on accent" : ""}`}
              onClick={() => setAdminView("courses")}
            >
              <Icon name="book-open" size={16} />
              <span>Courses</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={adminView === "records"}
              className={`fl-seg-btn${adminView === "records" ? " on accent" : ""}`}
              onClick={() => setAdminView("records")}
            >
              <Icon name="clipboard-list" size={16} />
              <span>Records</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={adminView === "matrix"}
              className={`fl-seg-btn${adminView === "matrix" ? " on accent" : ""}`}
              onClick={() => setAdminView("matrix")}
            >
              <Icon name="grid" size={16} />
              <span>Matrix</span>
            </button>
          </div>

          {adminView === "courses" && (
            <section className="panel glass">
              <header>
                <h2>Courses</h2>
                <small>{courses.length} configured</small>
                <span style={{ flex: 1 }} />
                <button type="button" className="btn sm" onClick={() => void loadCourses()} title="Refresh courses" aria-label="Refresh courses">
                  <Icon name="refresh" size={14} />
                </button>
              </header>

              {coursesLoading && courses.length === 0 ? (
                <Skeleton rows={5} />
              ) : coursesErr ? (
                <div className="glass empty err">{coursesErr} <button type="button" className="btn sm" onClick={() => void loadCourses()}>Retry</button></div>
              ) : courses.length === 0 ? (
                <EmptyState icon="graduation" title="No courses yet" hint='Create your first course with "New course" to start assigning training.' />
              ) : (
                <div className="fl-table-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Course</th>
                        <th>Category</th>
                        <th>Audience</th>
                        <th>Valid</th>
                        <th>Assigned</th>
                        <th>Done</th>
                        <th>Overdue</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {courses.map(c => (
                        <tr key={c.id} style={c.active ? undefined : { opacity: 0.6 }}>
                          <td>
                            <div style={{ display: "grid", gap: 2 }}>
                              <b>{c.title}</b>
                              <small className="faint">
                                {[c.provider, c.hours ? `${c.hours} h` : "", c.mandatory ? "Mandatory" : "", c.self_enrol ? "Self-enrol" : "", !c.active ? "Inactive" : ""]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                            </div>
                          </td>
                          <td>{c.category || "—"}</td>
                          <td style={{ whiteSpace: "normal", minWidth: 140 }}>{c.audience_text || "Manual"}</td>
                          <td className="mono">{c.valid_months > 0 ? `${c.valid_months} mo` : "Never"}</td>
                          <td className="mono">{c.assigned}</td>
                          <td className="mono" style={{ color: "var(--st-ok)" }}>{c.done}</td>
                          <td className="mono" style={{ color: c.overdue > 0 ? "var(--st-crit)" : undefined }}>{c.overdue}</td>
                          <td>
                            <div className="row-flex" style={{ gap: 6 }}>
                              <button type="button" className="btn sm primary" onClick={() => openAssignDrawer(c)}>
                                <Icon name="user-plus" size={14} />
                                <span>Assign</span>
                              </button>
                              <button type="button" className="btn sm" onClick={() => openEditCourse(c)}>
                                <Icon name="pencil" size={14} />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {adminView === "records" && (
            <div className="fl-page">
              <div className="wf-toolbar">
                <select
                  className="input"
                  aria-label="Filter by course"
                  value={recCourseFilter}
                  onChange={e => setRecCourseFilter(e.target.value)}
                >
                  <option value="">All courses</option>
                  {courses.map(c => (
                    <option key={c.id} value={String(c.id)}>{c.title}</option>
                  ))}
                </select>

                <select
                  className="input"
                  aria-label="Filter by state"
                  value={recStateFilter}
                  onChange={e => setRecStateFilter(e.target.value)}
                >
                  <option value="">All states</option>
                  {ALL_STATES.map(s => (
                    <option key={s} value={s}>{STATE_LABEL[s]}</option>
                  ))}
                </select>

                <SearchBar value={recQ} onChange={setRecQ} placeholder="Search person or course…" />

                <button type="button" className="btn sm" onClick={() => void loadRecords()} title="Refresh" aria-label="Refresh training records">
                  <Icon name="refresh" size={14} />
                </button>
              </div>

              {recsLoading && adminRecs.length === 0 ? (
                <Skeleton rows={6} />
              ) : recsErr ? (
                <div className="glass empty err">{recsErr} <button type="button" className="btn sm" onClick={() => void loadRecords()}>Retry</button></div>
              ) : adminRecs.length === 0 ? (
                <div className="glass"><EmptyState icon="search" title="No training records match" hint="Adjust the course, state, or search filter to see more records." /></div>
              ) : (
                <div className="exp-list">
                  {adminRecs.map(r => (
                    <article key={r.id} className={`exp-row ${rowToneClass(r.state)}`}>
                      <div className="exp-row-main">
                        <div className="exp-row-head">
                          <span className={statePillClass(r.state)}>
                            {STATE_LABEL[r.state] || r.state}
                          </span>
                          {r.category && <span className="wf-pill">{r.category}</span>}
                          {r.mandatory && <span className="wf-pill open">Mandatory</span>}
                        </div>
                        <div className="exp-row-title">
                          {r.name || r.username} · {r.course}
                        </div>
                        <div className="exp-row-meta">
                          <span>@{r.username}{r.division ? ` (${r.division})` : ""}</span>
                          {r.due && <span>Due: <b>{r.due}</b></span>}
                          {r.completed_on && <span>Completed: {r.completed_on}</span>}
                          {r.expires && <span>Expires: {r.expires}</span>}
                          {r.score && <span>Score: {r.score}</span>}
                          {r.verified_by && <span>Verified by {r.verified_by}</span>}
                        </div>
                        {r.notes && (
                          <div className="faint" style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>
                            {r.notes}
                          </div>
                        )}
                      </div>

                      <div className="exp-row-acts">
                        {r.certificate && (
                          <a
                            className="btn sm"
                            href={`/app/api/training/records/${r.id}/certificate`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Icon name="file-text" size={14} />
                            <span>Certificate</span>
                          </a>
                        )}
                        {(r.state === "unverified" || (r.status === "completed" && !r.verified_by)) && (
                          <button
                            type="button"
                            className="btn sm primary"
                            disabled={recActionBusyId === r.id}
                            onClick={() => void verifyRecord(r)}
                          >
                            <Icon name="check" size={14} />
                            <span>Verify</span>
                          </button>
                        )}
                        {r.status !== "waived" && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => {
                              setWaiveTarget(r);
                              setWaiveReason("");
                            }}
                          >
                            <span>Waive</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn sm danger"
                          onClick={() => setRemoveTarget(r)}
                        >
                          <Icon name="trash" size={14} />
                          <span>Remove</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {adminView === "matrix" && (
            <div className="fl-page">
              <div className="wf-toolbar">
                <select
                  className="input"
                  aria-label="Filter by division"
                  value={matDivision}
                  onChange={e => setMatDivision(e.target.value)}
                >
                  <option value="">All divisions</option>
                  {divisions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>

                <button type="button" className="btn sm" onClick={() => void loadMatrix()} title="Refresh" aria-label="Refresh compliance matrix">
                  <Icon name="refresh" size={14} />
                </button>
              </div>

              {matLoading && !matrix ? (
                <Skeleton rows={6} />
              ) : matErr ? (
                <div className="glass empty err">{matErr} <button type="button" className="btn sm" onClick={() => void loadMatrix()}>Retry</button></div>
              ) : matrix ? (
                <>
                  <KpiStrip
                    items={[
                      {
                        label: "Compliance",
                        value: `${Math.round(matrix.compliance)}%`,
                        sub: "mandatory courses",
                        tone: matrix.compliance >= 85 ? "ok" : matrix.compliance >= 65 ? "warn" : "crit",
                      },
                      { label: "People", value: matrix.people.length, sub: `${matrix.people.filter(p => p.compliant).length} compliant` },
                      { label: "Mandatory courses", value: matrix.courses.length, sub: "tracked" },
                    ]}
                  />

                  {matrix.people.length === 0 || matrix.courses.length === 0 ? (
                    <div className="glass"><EmptyState icon="users" title="No mandatory courses in this view" hint="Choose another division or mark courses as mandatory to track compliance." /></div>
                  ) : (
                    <section className="panel glass">
                      <div className="fl-table-wrap">
                        <table className="t">
                          <thead>
                            <tr>
                              <th>Person</th>
                              <th>Division</th>
                              <th>Score</th>
                              {matrix.courses.map(c => (
                                <th key={c.id} title={c.category}>{c.title}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {matrix.people.map(p => (
                              <tr key={p.username}>
                                <td>
                                  <b>{p.name || p.username}</b>
                                </td>
                                <td className="faint">{p.division || "—"}</td>
                                <td className="mono" style={{ color: p.compliant ? "var(--st-ok)" : "var(--st-warn)" }}>
                                  {Math.round(p.score)}%
                                </td>
                                {matrix.courses.map(c => {
                                  const st = p.states?.[String(c.id)] || "";
                                  return (
                                    <td key={c.id}>
                                      {st ? (
                                        <span className={statePillClass(st)}>
                                          {STATE_LABEL[st] || st}
                                        </span>
                                      ) : (
                                        <span className="faint">—</span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}
                </>
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* Mark done drawer */}
      {completeRec && (
        <Drawer
          title="Mark training done"
          sub={completeRec.course}
          onClose={() => setCompleteRec(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCompleteRec(null)} disabled={compBusy}>
                Cancel
              </button>
              <button type="submit" form="tr-complete-form" className="btn primary" disabled={compBusy}>
                <Icon name="check" size={14} />
                <span>{compBusy ? "Saving…" : "Save"}</span>
              </button>
            </>
          }
        >
          <form id="tr-complete-form" className="wf-form" onSubmit={e => void submitMarkDone(e)}>
            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-comp-date">
                  <span>Completed on</span>
                  <span className="wf-req" aria-label="required">*</span>
                </label>
                <input
                  id="tr-comp-date"
                  type="date"
                  className="input"
                  required
                  value={compDate}
                  onChange={e => setCompDate(e.target.value)}
                />
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-comp-score">Score / result</label>
                <input
                  id="tr-comp-score"
                  type="text"
                  className="input"
                  maxLength={64}
                  placeholder="e.g. 95% or Pass"
                  value={compScore}
                  onChange={e => setCompScore(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-comp-notes">Notes</label>
              <textarea
                id="tr-comp-notes"
                className="input"
                rows={3}
                maxLength={2000}
                placeholder="Trainer, reference number or remarks…"
                value={compNotes}
                onChange={e => setCompNotes(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl">Certificate (optional)</label>
              <WfFileInput
                files={compFiles}
                onChange={next => setCompFiles(next.slice(-1))}
              />
            </div>
          </form>
        </Drawer>
      )}

      {/* Course editor drawer */}
      {courseDrawerOpen && (
        <Drawer
          title={editCourseId ? "Edit course" : "New course"}
          sub="Set course details, validity and target audience."
          onClose={() => setCourseDrawerOpen(false)}
          wide
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCourseDrawerOpen(false)} disabled={cSaving}>
                Cancel
              </button>
              <button type="submit" form="tr-course-form" className="btn primary" disabled={cSaving}>
                <Icon name="check" size={14} />
                <span>{cSaving ? "Saving…" : "Save course"}</span>
              </button>
            </>
          }
        >
          <form id="tr-course-form" className="wf-form" onSubmit={e => void saveCourse(e)}>
            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-c-title">
                <span>Title</span>
                <span className="wf-req" aria-label="required">*</span>
              </label>
              <input
                id="tr-c-title"
                type="text"
                className="input"
                required
                maxLength={200}
                placeholder="e.g. Fire Safety & Evacuation"
                value={cTitle}
                onChange={e => setCTitle(e.target.value)}
              />
            </div>

            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-c-cat">Category</label>
                <input
                  id="tr-c-cat"
                  type="text"
                  className="input"
                  list="tr-cat-list"
                  placeholder="e.g. Safety, HR, IT"
                  value={cCategory}
                  onChange={e => setCCategory(e.target.value)}
                />
                <datalist id="tr-cat-list">
                  {categories.map(cat => <option key={cat} value={cat} />)}
                </datalist>
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-c-prov">Provider</label>
                <input
                  id="tr-c-prov"
                  type="text"
                  className="input"
                  maxLength={160}
                  placeholder="Internal / external trainer"
                  value={cProvider}
                  onChange={e => setCProvider(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-c-desc">Description</label>
              <textarea
                id="tr-c-desc"
                className="input"
                rows={3}
                maxLength={4000}
                placeholder="What staff learn and what certificate is needed…"
                value={cDescription}
                onChange={e => setCDescription(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-c-url">Material URL</label>
              <input
                id="tr-c-url"
                type="url"
                className="input"
                placeholder="https://…"
                value={cMaterialUrl}
                onChange={e => setCMaterialUrl(e.target.value)}
              />
            </div>

            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-c-hrs">Hours</label>
                <input
                  id="tr-c-hrs"
                  type="number"
                  step="0.5"
                  min="0"
                  className="input"
                  value={cHours}
                  onChange={e => setCHours(e.target.value)}
                />
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-c-val">Valid months (0 = never)</label>
                <input
                  id="tr-c-val"
                  type="number"
                  min="0"
                  className="input"
                  value={cValidMonths}
                  onChange={e => setCValidMonths(e.target.value)}
                />
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="tr-c-due">Due days after assign</label>
                <input
                  id="tr-c-due"
                  type="number"
                  min="0"
                  className="input"
                  value={cDueDays}
                  onChange={e => setCDueDays(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-chips">
              <label className="wf-check">
                <input type="checkbox" checked={cMandatory} onChange={e => setCMandatory(e.target.checked)} />
                <span>Mandatory</span>
              </label>
              <label className="wf-check">
                <input type="checkbox" checked={cSelfEnrol} onChange={e => setCSelfEnrol(e.target.checked)} />
                <span>Allow self-enrol</span>
              </label>
              <label className="wf-check">
                <input type="checkbox" checked={cActive} onChange={e => setCActive(e.target.checked)} />
                <span>Active</span>
              </label>
            </div>

            <div className="wf-field" style={{ paddingTop: 6, borderTop: "1px solid var(--st-line)" }}>
              <label className="wf-field-lbl">Audience</label>
              <label className="wf-check">
                <input type="checkbox" checked={cAudAll} onChange={e => setCAudAll(e.target.checked)} />
                <span>Everyone</span>
              </label>

              {!cAudAll && (
                <div className="wf-form" style={{ marginTop: 4 }}>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="tr-c-grps">Groups (comma-separated)</label>
                    <input
                      id="tr-c-grps"
                      type="text"
                      className="input"
                      placeholder="e.g. Drivers, Plant Operators, HR"
                      value={cAudGroups}
                      onChange={e => setCAudGroups(e.target.value)}
                    />
                  </div>
                  <div className="wf-field">
                    <label className="wf-field-lbl" htmlFor="tr-c-titles">Job titles (comma-separated)</label>
                    <input
                      id="tr-c-titles"
                      type="text"
                      className="input"
                      placeholder="e.g. Driver, Supervisor"
                      value={cAudTitles}
                      onChange={e => setCAudTitles(e.target.value)}
                    />
                  </div>
                  <div className="wf-field">
                    <span className="wf-field-lbl">Specific people</span>
                    <MultiUserChips
                      users={cAudUsers}
                      onChange={setCAudUsers}
                      placeholder="Search person to add to audience…"
                    />
                  </div>
                </div>
              )}
            </div>
          </form>
        </Drawer>
      )}

      {/* Assign drawer */}
      {assignCourse && (
        <Drawer
          title="Assign course"
          sub={assignCourse.title}
          onClose={() => setAssignCourse(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setAssignCourse(null)} disabled={assignBusy}>
                Cancel
              </button>
              <button type="submit" form="tr-assign-form" className="btn primary" disabled={assignBusy}>
                <Icon name="user-plus" size={14} />
                <span>{assignBusy ? "Assigning…" : "Assign"}</span>
              </button>
            </>
          }
        >
          <form id="tr-assign-form" className="wf-form" onSubmit={e => void submitAssign(e)}>
            <label className="wf-check">
              <input
                type="checkbox"
                checked={assignAudience}
                onChange={e => setAssignAudience(e.target.checked)}
              />
              <span>Everyone in the audience ({assignCourse.audience_text || "configured audience"})</span>
            </label>

            <div className="wf-field">
              <span className="wf-field-lbl">People</span>
              <MultiUserChips
                users={assignUsers}
                onChange={setAssignUsers}
                placeholder="Search person to assign…"
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-assign-due">Due date (optional)</label>
              <input
                id="tr-assign-due"
                type="date"
                className="input"
                value={assignDue}
                onChange={e => setAssignDue(e.target.value)}
              />
            </div>
          </form>
        </Drawer>
      )}

      {/* Waive reason modal */}
      {waiveTarget && (
        <Modal
          title="Waive training"
          onClose={() => setWaiveTarget(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setWaiveTarget(null)} disabled={waiveBusy}>
                Cancel
              </button>
              <button type="submit" form="tr-waive-form" className="btn primary" disabled={waiveBusy}>
                <span>{waiveBusy ? "Saving…" : "Waive"}</span>
              </button>
            </>
          }
        >
          <form id="tr-waive-form" className="wf-form" onSubmit={e => void submitWaive(e)}>
            <div>
              Waive <b>{waiveTarget.course}</b> for <b>{waiveTarget.name || waiveTarget.username}</b>.
            </div>
            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="tr-waive-reason">
                <span>Reason</span>
                <span className="wf-req" aria-label="required">*</span>
              </label>
              <textarea
                id="tr-waive-reason"
                className="input"
                rows={3}
                required
                autoFocus
                placeholder="e.g. Equivalent external certificate provided"
                value={waiveReason}
                onChange={e => setWaiveReason(e.target.value)}
              />
            </div>
          </form>
        </Modal>
      )}

      {/* Remove record confirm */}
      {removeTarget && (
        <Confirm
          title="Remove record"
          danger
          text={
            <>
              Remove <b>{removeTarget.course}</b> for <b>{removeTarget.name || removeTarget.username}</b>? This cannot be undone.
            </>
          }
          onClose={() => setRemoveTarget(null)}
          onYes={() => removeRecord(removeTarget)}
        />
      )}
    </div>
  );
}
