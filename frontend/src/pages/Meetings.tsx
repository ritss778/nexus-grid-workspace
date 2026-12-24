import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { EmptyState, Icon } from "../components/bits";
import { SearchBar } from "../components/ViewMode";
import { Confirm, Drawer, KpiStrip, PageHeader, Skeleton } from "../components/ui";
import { WfPersonPicker } from "../components/WfForm";
import "../next/requests.css";
import "../next/fleet.css";
import { useApp } from "../store";

export type ActionStatus = "open" | "done" | "dropped";

export interface Act {
  id: number;
  meeting_id: number | null;
  meeting: string;
  title: string;
  owner: string;
  owner_name: string;
  due: string | null;
  status: ActionStatus | string;
  overdue: boolean;
  note: string;
  created_by: string;
  done_at: string | null;
}

export interface MeetingBrief {
  id: number;
  title: string;
  starts: string;
  location: string;
  organiser: string;
  organiser_name: string;
  attendees: string[];
  status: "draft" | "published";
  published_at: string | null;
  mine: boolean;
  actions_open: number;
  actions_total: number;
}

export interface MeetingDetail extends MeetingBrief {
  attendee_names: { username: string; name: string }[];
  guests: string;
  agenda: string;
  minutes: string;
  decisions: string;
  actions: Act[];
}

interface ActionsResp {
  items: Act[];
  open: number;
  overdue: number;
}

interface MeetingsResp {
  items: MeetingBrief[];
}

interface DraftActionRow {
  clientKey: string;
  id?: number;
  title: string;
  owner: string;
  due: string;
  status: ActionStatus;
  note: string;
}

let draftActSeq = 0;
const nextDraftActKey = () => `ma-${++draftActSeq}`;

function fmtMeetingTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(val: string): string {
  if (!val.trim()) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toISOString();
}

function defaultMeetingStartLocal(): string {
  const d = new Date(Math.ceil(Date.now() / 1800000) * 1800000);
  return toLocalInputValue(d.toISOString());
}

export default function Meetings() {
  const { me, toast } = useApp();
  const [sp, setSp] = useSearchParams();

  const tab: "actions" | "meetings" = sp.get("tab") === "meetings" ? "meetings" : "actions";

  const switchTab = (next: "actions" | "meetings") => {
    setSp(prev => {
      const p = new URLSearchParams(prev);
      if (next === "actions") p.delete("tab");
      else p.set("tab", "meetings");
      return p;
    }, { replace: true });
  };

  // Actions tab state
  const [box, setBox] = useState<"mine" | "given">("mine");
  const [showDone, setShowDone] = useState(false);
  const [actsResp, setActsResp] = useState<ActionsResp | null>(null);
  const [actsLoading, setActsLoading] = useState(true);
  const [actsErr, setActsErr] = useState("");
  const [toggleBusyId, setToggleBusyId] = useState<number | null>(null);

  // New stand-alone action drawer
  const [newActOpen, setNewActOpen] = useState(false);
  const [naTitle, setNaTitle] = useState("");
  const [naOwner, setNaOwner] = useState("");
  const [naDue, setNaDue] = useState("");
  const [naNote, setNaNote] = useState("");
  const [naBusy, setNaBusy] = useState(false);

  // Edit action drawer (note / due / status)
  const [editAct, setEditAct] = useState<Act | null>(null);
  const [eaStatus, setEaStatus] = useState<ActionStatus>("open");
  const [eaDue, setEaDue] = useState("");
  const [eaNote, setEaNote] = useState("");
  const [eaBusy, setEaBusy] = useState(false);

  // Meetings tab state
  const [mQuery, setMQuery] = useState("");
  const [mDays, setMDays] = useState("");
  const [meetings, setMeetings] = useState<MeetingBrief[]>([]);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [meetingsErr, setMeetingsErr] = useState("");

  // Meeting drawer (new / edit / read-only view)
  const [mDrawerOpen, setMDrawerOpen] = useState(false);
  const [mLoading, setMLoading] = useState(false);
  const [mDetail, setMDetail] = useState<MeetingDetail | null>(null);
  const [mEditId, setMEditId] = useState<number | null>(null);
  const [mTitle, setMTitle] = useState("");
  const [mStarts, setMStarts] = useState("");
  const [mLocation, setMLocation] = useState("");
  const [mAttendees, setMAttendees] = useState<string[]>([]);
  const [mAttendeeNames, setMAttendeeNames] = useState<Record<string, string>>({});
  const [mAttendeePick, setMAttendeePick] = useState("");
  const [mGuests, setMGuests] = useState("");
  const [mAgenda, setMAgenda] = useState("");
  const [mMinutes, setMMinutes] = useState("");
  const [mDecisions, setMDecisions] = useState("");
  const [mActions, setMActions] = useState<DraftActionRow[]>([]);
  const [mSaving, setMSaving] = useState(false);
  const [mPublishing, setMPublishing] = useState(false);
  const [mDeleteConfirm, setMDeleteConfirm] = useState(false);
  const actsReqRef = useRef(0);
  const meetingsReqRef = useRef(0);
  const mOpenReqRef = useRef(0);

  const loadActions = useCallback(async () => {
    const req = ++actsReqRef.current;
    setActsLoading(true);
    try {
      const qs = new URLSearchParams({
        box,
        done: showDone ? "true" : "false",
      });
      const res = await api.get<ActionsResp>(`/api/meetings/actions?${qs.toString()}`);
      if (req !== actsReqRef.current) return;
      setActsResp(res);
      setActsErr("");
    } catch (ex) {
      if (req !== actsReqRef.current) return;
      setActsErr((ex as Error).message || "Failed to load actions.");
    } finally {
      if (req === actsReqRef.current) setActsLoading(false);
    }
  }, [box, showDone]);

  const loadMeetings = useCallback(async () => {
    const req = ++meetingsReqRef.current;
    setMeetingsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (mQuery.trim()) qs.set("q", mQuery.trim());
      if (mDays) qs.set("days", mDays);
      const res = await api.get<MeetingsResp>(`/api/meetings?${qs.toString()}`);
      if (req !== meetingsReqRef.current) return;
      setMeetings(Array.isArray(res?.items) ? res.items : []);
      setMeetingsErr("");
    } catch (ex) {
      if (req !== meetingsReqRef.current) return;
      setMeetingsErr((ex as Error).message || "Failed to load meetings.");
    } finally {
      if (req === meetingsReqRef.current) setMeetingsLoading(false);
    }
  }, [mQuery, mDays]);

  useEffect(() => {
    if (tab === "actions") void loadActions();
  }, [tab, loadActions]);

  useEffect(() => {
    if (tab === "meetings") void loadMeetings();
  }, [tab, loadMeetings]);

  const actionsList = useMemo(() => actsResp?.items || [], [actsResp]);
  const openCount = actsResp?.open ?? 0;
  const overdueCount = actsResp?.overdue ?? 0;

  const toggleActionDone = async (a: Act) => {
    if (toggleBusyId !== null) return;
    const nextStatus: ActionStatus = a.status === "done" ? "open" : "done";
    const openDelta = (nextStatus === "open" ? 1 : 0) - (a.status === "open" ? 1 : 0);
    setToggleBusyId(a.id);
    setActsResp(cur => cur ? {
      ...cur,
      items: cur.items.map(x => (x.id === a.id ? { ...x, status: nextStatus } : x)),
      open: Math.max(0, cur.open + openDelta),
    } : cur);
    try {
      await api.patch(`/api/meetings/actions/${a.id}`, { status: nextStatus });
      toast(nextStatus === "done" ? "Action completed" : "Action reopened");
      await loadActions();
    } catch (ex) {
      setActsResp(cur => cur ? {
        ...cur,
        items: cur.items.map(x => (x.id === a.id ? { ...x, status: a.status } : x)),
        open: Math.max(0, cur.open - openDelta),
      } : cur);
      toast((ex as Error).message || "Could not update action.");
    } finally {
      setToggleBusyId(null);
    }
  };

  const openNewAction = () => {
    setNaTitle("");
    setNaOwner(me.user.username || "");
    setNaDue("");
    setNaNote("");
    setNewActOpen(true);
  };

  const submitNewAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (naBusy) return;
    if (!naTitle.trim()) {
      toast("Action title is required.");
      return;
    }
    if (!naOwner.trim()) {
      toast("Pick a person responsible.");
      return;
    }
    setNaBusy(true);
    try {
      await api.post("/api/meetings/actions", {
        title: naTitle.trim(),
        owner: naOwner.trim(),
        ...(naDue ? { due: naDue } : {}),
        note: naNote.trim(),
      });
      toast("Action added");
      setNewActOpen(false);
      await loadActions();
    } catch (ex) {
      toast((ex as Error).message || "Could not create action.");
    } finally {
      setNaBusy(false);
    }
  };

  const openEditAction = (a: Act) => {
    setEditAct(a);
    setEaStatus((a.status as ActionStatus) || "open");
    setEaDue(a.due || "");
    setEaNote(a.note || "");
  };

  const submitEditAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAct || eaBusy) return;
    setEaBusy(true);
    try {
      await api.patch(`/api/meetings/actions/${editAct.id}`, {
        status: eaStatus,
        due: eaDue || null,
        note: eaNote.trim(),
      });
      toast("Action updated");
      setEditAct(null);
      await loadActions();
    } catch (ex) {
      toast((ex as Error).message || "Could not update action.");
    } finally {
      setEaBusy(false);
    }
  };

  const populateMeetingForm = (d: MeetingDetail) => {
    setMDetail(d);
    setMEditId(d.id);
    setMTitle(d.title || "");
    setMStarts(toLocalInputValue(d.starts));
    setMLocation(d.location || "");
    setMAttendees(Array.isArray(d.attendees) ? d.attendees : []);
    const map: Record<string, string> = {};
    for (const p of d.attendee_names || []) {
      if (p.username) map[p.username] = p.name || p.username;
    }
    setMAttendeeNames(map);
    setMAttendeePick("");
    setMGuests(d.guests || "");
    setMAgenda(d.agenda || "");
    setMMinutes(d.minutes || "");
    setMDecisions(d.decisions || "");
    setMActions(
      (d.actions || []).map(a => ({
        clientKey: a.id ? `id-${a.id}` : nextDraftActKey(),
        id: a.id,
        title: a.title || "",
        owner: a.owner || "",
        due: a.due || "",
        status: (a.status as ActionStatus) || "open",
        note: a.note || "",
      })),
    );
  };

  const openNewMeeting = () => {
    mOpenReqRef.current += 1;
    setMDetail(null);
    setMEditId(null);
    setMTitle("");
    setMStarts(defaultMeetingStartLocal());
    setMLocation("");
    setMAttendees(me.user.username ? [me.user.username] : []);
    setMAttendeeNames(me.user.username ? { [me.user.username]: me.user.name || me.user.username } : {});
    setMAttendeePick("");
    setMGuests("");
    setMAgenda("");
    setMMinutes("");
    setMDecisions("");
    setMActions([]);
    setMLoading(false);
    setMDrawerOpen(true);
  };

  const openMeetingById = async (id: number) => {
    const req = ++mOpenReqRef.current;
    setMDrawerOpen(true);
    setMLoading(true);
    setMDetail(null);
    setMEditId(id);
    try {
      const res = await api.get<MeetingDetail>(`/api/meetings/${id}`);
      if (req !== mOpenReqRef.current) return;
      populateMeetingForm(res);
    } catch (ex) {
      if (req !== mOpenReqRef.current) return;
      toast((ex as Error).message || "Could not load meeting.");
      setMDrawerOpen(false);
    } finally {
      if (req === mOpenReqRef.current) setMLoading(false);
    }
  };

  const isMeetingEditable = mEditId === null || Boolean(mDetail?.mine);

  const saveMeeting = async (): Promise<number | null> => {
    if (!mTitle.trim()) {
      toast("Meeting title is required.");
      return null;
    }
    if (!mStarts) {
      toast("Date & time is required.");
      return null;
    }
    const cleanActions = mActions
      .filter(a => a.title.trim())
      .map(a => ({
        ...(a.id ? { id: a.id } : {}),
        title: a.title.trim(),
        owner: a.owner.trim(),
        ...(a.due ? { due: a.due } : {}),
        status: a.status,
        note: a.note.trim(),
      }));
    for (const a of cleanActions) {
      if (!a.owner) {
        toast(`Choose an owner for action "${a.title}".`);
        return null;
      }
    }

    setMSaving(true);
    try {
      const res = await api.put<{ ok: boolean; id: number }>("/api/meetings", {
        ...(mEditId ? { id: mEditId } : {}),
        title: mTitle.trim(),
        starts: fromLocalInputValue(mStarts),
        location: mLocation.trim(),
        attendees: mAttendees,
        guests: mGuests.trim(),
        agenda: mAgenda,
        minutes: mMinutes,
        decisions: mDecisions,
        actions: cleanActions,
      });
      toast("Meeting saved");
      const fresh = await api.get<MeetingDetail>(`/api/meetings/${res.id}`);
      populateMeetingForm(fresh);
      if (tab === "meetings") void loadMeetings();
      return res.id;
    } catch (ex) {
      toast((ex as Error).message || "Could not save meeting.");
      return null;
    } finally {
      setMSaving(false);
    }
  };

  const publishMeeting = async () => {
    if (mPublishing || mSaving) return;
    setMPublishing(true);
    try {
      const id = await saveMeeting();
      if (!id) return;
      await api.post(`/api/meetings/${id}/publish`, {});
      toast("Minutes published");
      const fresh = await api.get<MeetingDetail>(`/api/meetings/${id}`);
      populateMeetingForm(fresh);
      if (tab === "meetings") void loadMeetings();
    } catch (ex) {
      toast((ex as Error).message || "Could not publish meeting.");
    } finally {
      setMPublishing(false);
    }
  };

  const deleteDraftMeeting = async () => {
    if (!mEditId) return;
    await api.del(`/api/meetings/${mEditId}`);
    toast("Draft deleted");
    setMDrawerOpen(false);
    await loadMeetings();
  };

  return (
    <div className="page fl-page">
      <PageHeader
        title="Meetings & actions"
        sub="Action items you owe or assigned, plus meeting agendas, minutes and decisions."
        icon="clipboard-list"
        actions={
          tab === "actions" ? (
            <button type="button" className="btn primary sm" onClick={openNewAction}>
              <Icon name="plus" size={14} />
              <span>New action</span>
            </button>
          ) : (
            <button type="button" className="btn primary sm" onClick={openNewMeeting}>
              <Icon name="plus" size={14} />
              <span>New meeting</span>
            </button>
          )
        }
      />

      <div className="wf-tabs" role="tablist" aria-label="Meetings and actions views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "actions"}
          className={`wf-tab${tab === "actions" ? " on" : ""}`}
          onClick={() => switchTab("actions")}
        >
          <Icon name="check-square" size={15} />
          <span>Actions</span>
          {openCount > 0 && <span className="wf-tab-badge">{openCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "meetings"}
          className={`wf-tab${tab === "meetings" ? " on" : ""}`}
          onClick={() => switchTab("meetings")}
        >
          <Icon name="clipboard-list" size={15} />
          <span>Meetings</span>
        </button>
      </div>

      {tab === "actions" && (
        <div className="fl-page">
          <KpiStrip
            label="Actions summary"
            items={[
              { label: "Open", value: openCount, sub: box === "mine" ? "assigned to you" : "you assigned" },
              { label: "Overdue", value: overdueCount, sub: "past due date", tone: overdueCount > 0 ? "crit" : "ok" },
            ]}
          />

          <div className="wf-toolbar">
            <div className="fl-seg" role="group" aria-label="Action box" style={{ flex: "1 1 200px", maxWidth: 280 }}>
              <button
                type="button"
                className={`fl-seg-btn${box === "mine" ? " on accent" : ""}`}
                aria-pressed={box === "mine"}
                onClick={() => setBox("mine")}
              >
                Mine
              </button>
              <button
                type="button"
                className={`fl-seg-btn${box === "given" ? " on accent" : ""}`}
                aria-pressed={box === "given"}
                onClick={() => setBox("given")}
              >
                I gave
              </button>
            </div>

            <div className="fl-seg" role="group" aria-label="Action status" style={{ flex: "1 1 180px", maxWidth: 240 }}>
              <button
                type="button"
                className={`fl-seg-btn${!showDone ? " on accent" : ""}`}
                aria-pressed={!showDone}
                onClick={() => setShowDone(false)}
              >
                Open
              </button>
              <button
                type="button"
                className={`fl-seg-btn${showDone ? " on ok" : ""}`}
                aria-pressed={showDone}
                onClick={() => setShowDone(true)}
              >
                Done
              </button>
            </div>

            <button type="button" className="btn sm" onClick={() => void loadActions()} title="Refresh" aria-label="Refresh actions">
              <Icon name="refresh" size={14} />
            </button>
          </div>

          {actsLoading && !actsResp ? (
            <Skeleton rows={5} />
          ) : actsErr ? (
            <div className="glass empty err">{actsErr} <button type="button" className="btn sm" onClick={() => void loadActions()}>Retry</button></div>
          ) : actionsList.length === 0 ? (
            <div className="glass">
              <EmptyState
                icon="clipboard-check"
                title={showDone ? "No completed actions here" : "Nothing open here"}
                hint={showDone ? "Completed follow-ups from your meetings will appear here." : "Open action items assigned to or created by you will appear here."}
              />
            </div>
          ) : (
            <div className="exp-list">
              {actionsList.map(a => {
                const isDone = a.status === "done";
                const isDropped = a.status === "dropped";
                const isOverdue = Boolean(a.overdue) && !isDone && !isDropped;
                return (
                  <article
                    key={a.id}
                    className={`exp-row ${isOverdue ? "expired" : isDone ? "ok" : ""}`}
                  >
                    <div className="row-flex" style={{ gap: 12, alignItems: "flex-start", minWidth: 0 }}>
                      <button
                        type="button"
                        className={`ib${isDone ? " primary" : ""}`}
                        style={{
                          minWidth: 44,
                          minHeight: 44,
                          borderRadius: 10,
                          border: "1.5px solid var(--st-line-hi, var(--st-line))",
                          background: isDone ? "var(--st-ok)" : "var(--st-bg-2)",
                          color: isDone ? "var(--st-on-ok, #0b1020)" : "var(--st-text-2)",
                          flex: "none",
                        }}
                        aria-label={isDone ? `Reopen ${a.title}` : `Complete ${a.title}`}
                        title={isDone ? "Reopen" : "Mark done"}
                        disabled={toggleBusyId === a.id}
                        onClick={() => void toggleActionDone(a)}
                      >
                        <Icon name="check" size={18} />
                      </button>

                      <div className="exp-row-main" style={{ flex: 1 }}>
                        <div className="exp-row-head">
                          {isOverdue && <span className="exp-pill expired">Overdue</span>}
                          {isDone && <span className="exp-pill ok">Done</span>}
                          {isDropped && <span className="wf-pill cancelled">Dropped</span>}
                          {a.meeting && (
                            a.meeting_id ? (
                              <button
                                type="button"
                                className="wf-pill"
                                style={{ cursor: "pointer" }}
                                onClick={() => void openMeetingById(a.meeting_id!)}
                              >
                                <Icon name="clipboard-list" size={11} />
                                <span>{a.meeting}</span>
                              </button>
                            ) : (
                              <span className="wf-pill">{a.meeting}</span>
                            )
                          )}
                        </div>

                        <div
                          className="exp-row-title"
                          style={isDone ? { textDecoration: "line-through", opacity: 0.7 } : undefined}
                        >
                          {a.title}
                        </div>

                        <div className="exp-row-meta">
                          <span>
                            <Icon name="user" size={13} />{" "}
                            {box === "given"
                              ? `Owner: ${a.owner_name || a.owner}`
                              : `From: ${a.created_by || a.owner_name || a.owner}`}
                          </span>
                          {a.due && (
                            <span style={isOverdue ? { color: "var(--st-crit)", fontWeight: 700 } : undefined}>
                              Due: <b>{a.due}</b>
                            </span>
                          )}
                          {a.done_at && <span>Done: {fmtMeetingTime(a.done_at)}</span>}
                        </div>

                        {a.note && (
                          <div className="faint" style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>
                            {a.note}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="exp-row-acts">
                      <button type="button" className="btn sm" onClick={() => openEditAction(a)}>
                        <Icon name="pencil" size={14} />
                        <span>Edit note</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "meetings" && (
        <div className="fl-page">
          <div className="wf-toolbar">
            <SearchBar value={mQuery} onChange={setMQuery} placeholder="Search meetings, minutes or attendees…" />

            <select
              className="input"
              aria-label="Date range"
              value={mDays}
              onChange={e => setMDays(e.target.value)}
            >
              <option value="">All dates</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="365">Last 365 days</option>
            </select>

            <button type="button" className="btn sm" onClick={() => void loadMeetings()} title="Refresh" aria-label="Refresh meetings">
              <Icon name="refresh" size={14} />
            </button>
          </div>

          {meetingsLoading && meetings.length === 0 ? (
            <Skeleton rows={5} />
          ) : meetingsErr ? (
            <div className="glass empty err">{meetingsErr} <button type="button" className="btn sm" onClick={() => void loadMeetings()}>Retry</button></div>
          ) : meetings.length === 0 ? (
            <div className="glass"><EmptyState icon="calendar" title="No meetings match your search" hint="Try a different keyword or widen the date range." /></div>
          ) : (
            <div className="exp-list">
              {meetings.map(m => (
                <article
                  key={m.id}
                  role="button"
                  tabIndex={0}
                  className="fl-trip-card"
                  style={{ cursor: "pointer" }}
                  onClick={() => void openMeetingById(m.id)}
                  onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void openMeetingById(m.id); } }}
                >
                  <div className="fl-trip-top">
                    <div className="row-flex" style={{ gap: 7, flexWrap: "wrap" }}>
                      <span className={`fl-pill ${m.status === "published" ? "ok" : "warn"}`}>
                        {m.status === "published" ? "Published" : "Draft"}
                      </span>
                      {m.actions_total > 0 && (
                        <span className={`fl-pill ${m.actions_open > 0 ? "info" : "muted"}`}>
                          {m.actions_open} / {m.actions_total} open actions
                        </span>
                      )}
                    </div>
                    <span className="fl-trip-time">{fmtMeetingTime(m.starts)}</span>
                  </div>

                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--st-text)" }}>
                    {m.title}
                  </div>

                  <div className="fl-trip-meta">
                    <span>
                      <Icon name="user" size={14} />
                      Organiser: {m.organiser_name || m.organiser}
                    </span>
                    {m.location && (
                      <span>
                        <Icon name="pin" size={14} />
                        {m.location}
                      </span>
                    )}
                    <span>
                      <Icon name="users" size={14} />
                      {m.attendees?.length || 0} attendees
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* New action drawer */}
      {newActOpen && (
        <Drawer
          title="New action"
          sub="Assign a follow-up action to yourself or a colleague."
          onClose={() => setNewActOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setNewActOpen(false)} disabled={naBusy}>
                Cancel
              </button>
              <button type="submit" form="mt-new-act-form" className="btn primary" disabled={naBusy}>
                <Icon name="check" size={14} />
                <span>{naBusy ? "Saving…" : "Create action"}</span>
              </button>
            </>
          }
        >
          <form id="mt-new-act-form" className="wf-form" onSubmit={e => void submitNewAction(e)}>
            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="mt-na-title">
                <span>Action</span>
                <span className="wf-req" aria-label="required">*</span>
              </label>
              <input
                id="mt-na-title"
                type="text"
                className="input"
                required
                maxLength={300}
                placeholder="What needs to be done?"
                value={naTitle}
                onChange={e => setNaTitle(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <span className="wf-field-lbl">
                <span>Owner</span>
                <span className="wf-req" aria-label="required">*</span>
              </span>
              <WfPersonPicker
                value={naOwner}
                onChange={u => setNaOwner(u)}
                placeholder="Search person…"
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="mt-na-due">Due date</label>
              <input
                id="mt-na-due"
                type="date"
                className="input"
                value={naDue}
                onChange={e => setNaDue(e.target.value)}
              />
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="mt-na-note">Note</label>
              <textarea
                id="mt-na-note"
                className="input"
                rows={3}
                maxLength={2000}
                placeholder="Context or instructions…"
                value={naNote}
                onChange={e => setNaNote(e.target.value)}
              />
            </div>
          </form>
        </Drawer>
      )}

      {/* Edit action note / status drawer */}
      {editAct && (
        <Drawer
          title="Update action"
          sub={editAct.title}
          onClose={() => setEditAct(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditAct(null)} disabled={eaBusy}>
                Cancel
              </button>
              <button type="submit" form="mt-edit-act-form" className="btn primary" disabled={eaBusy}>
                <Icon name="check" size={14} />
                <span>{eaBusy ? "Saving…" : "Save"}</span>
              </button>
            </>
          }
        >
          <form id="mt-edit-act-form" className="wf-form" onSubmit={e => void submitEditAction(e)}>
            <div className="wf-form-2">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-ea-status">Status</label>
                <select
                  id="mt-ea-status"
                  className="input"
                  value={eaStatus}
                  onChange={e => setEaStatus(e.target.value as ActionStatus)}
                >
                  <option value="open">Open</option>
                  <option value="done">Done</option>
                  <option value="dropped">Dropped</option>
                </select>
              </div>
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-ea-due">Due date</label>
                <input
                  id="mt-ea-due"
                  type="date"
                  className="input"
                  value={eaDue}
                  onChange={e => setEaDue(e.target.value)}
                />
              </div>
            </div>

            <div className="wf-field">
              <label className="wf-field-lbl" htmlFor="mt-ea-note">Note</label>
              <textarea
                id="mt-ea-note"
                className="input"
                rows={4}
                maxLength={2000}
                placeholder="Progress update or remarks…"
                value={eaNote}
                onChange={e => setEaNote(e.target.value)}
              />
            </div>
          </form>
        </Drawer>
      )}

      {/* Meeting editor / viewer drawer */}
      {mDrawerOpen && (
        <Drawer
          title={
            mEditId === null
              ? "New meeting"
              : isMeetingEditable
                ? mTitle || "Edit meeting"
                : mDetail?.title || "Meeting minutes"
          }
          sub={
            mDetail
              ? `${mDetail.status === "published" ? "Published" : "Draft"} · Organiser: ${mDetail.organiser_name || mDetail.organiser}`
              : "Agenda, minutes, decisions and action items"
          }
          onClose={() => setMDrawerOpen(false)}
          wide
          footer={
            isMeetingEditable && !mLoading ? (
              <>
                {mEditId !== null && mDetail?.status === "draft" && (
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => setMDeleteConfirm(true)}
                    disabled={mSaving || mPublishing}
                  >
                    <Icon name="trash" size={14} />
                    <span>Delete</span>
                  </button>
                )}
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="btn"
                  onClick={() => setMDrawerOpen(false)}
                  disabled={mSaving || mPublishing}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void saveMeeting()}
                  disabled={mSaving || mPublishing}
                >
                  <Icon name="check" size={14} />
                  <span>{mSaving ? "Saving…" : "Save"}</span>
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void publishMeeting()}
                  disabled={mSaving || mPublishing}
                >
                  <Icon name="send" size={14} />
                  <span>{mPublishing ? "Publishing…" : mDetail?.status === "published" ? "Re-publish" : "Publish"}</span>
                </button>
              </>
            ) : (
              <button type="button" className="btn" onClick={() => setMDrawerOpen(false)}>
                Close
              </button>
            )
          }
        >
          {mLoading ? (
            <Skeleton rows={8} />
          ) : isMeetingEditable ? (
            <div className="wf-form">
              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-m-title">
                  <span>Title</span>
                  <span className="wf-req" aria-label="required">*</span>
                </label>
                <input
                  id="mt-m-title"
                  type="text"
                  className="input"
                  maxLength={200}
                  placeholder="e.g. Weekly Operations Review"
                  value={mTitle}
                  onChange={e => setMTitle(e.target.value)}
                />
              </div>

              <div className="wf-form-2">
                <div className="wf-field">
                  <label className="wf-field-lbl" htmlFor="mt-m-starts">
                    <span>Date &amp; time</span>
                    <span className="wf-req" aria-label="required">*</span>
                  </label>
                  <input
                    id="mt-m-starts"
                    type="datetime-local"
                    className="input"
                    value={mStarts}
                    onChange={e => setMStarts(e.target.value)}
                  />
                </div>
                <div className="wf-field">
                  <label className="wf-field-lbl" htmlFor="mt-m-loc">Location / room</label>
                  <input
                    id="mt-m-loc"
                    type="text"
                    className="input"
                    maxLength={160}
                    placeholder="Boardroom, site office or online"
                    value={mLocation}
                    onChange={e => setMLocation(e.target.value)}
                  />
                </div>
              </div>

              <div className="wf-field">
                <span className="wf-field-lbl">Attendees</span>
                {mAttendees.length > 0 && (
                  <div className="wf-chips">
                    {mAttendees.map(u => (
                      <span key={u} className="wf-chip on">
                        <span>{mAttendeeNames[u] ? `${mAttendeeNames[u]} (${u})` : u}</span>
                        <button
                          type="button"
                          className="ib sm"
                          aria-label={`Remove ${u}`}
                          onClick={() => setMAttendees(prev => prev.filter(x => x !== u))}
                        >
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <WfPersonPicker
                  value={mAttendeePick}
                  onChange={(u, name) => {
                    if (u && !mAttendees.includes(u)) {
                      if (name) setMAttendeeNames(prev => ({ ...prev, [u]: name }));
                      setMAttendees(prev => [...prev, u]);
                    }
                    setMAttendeePick("");
                  }}
                  placeholder="Add attendee…"
                />
              </div>

              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-m-guests">External guests</label>
                <input
                  id="mt-m-guests"
                  type="text"
                  className="input"
                  maxLength={500}
                  placeholder="Names or companies of external participants"
                  value={mGuests}
                  onChange={e => setMGuests(e.target.value)}
                />
              </div>

              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-m-agenda">Agenda</label>
                <textarea
                  id="mt-m-agenda"
                  className="input"
                  rows={3}
                  placeholder="Topics to cover…"
                  value={mAgenda}
                  onChange={e => setMAgenda(e.target.value)}
                />
              </div>

              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-m-minutes">Minutes / notes</label>
                <textarea
                  id="mt-m-minutes"
                  className="input"
                  rows={5}
                  placeholder="Key discussion points…"
                  value={mMinutes}
                  onChange={e => setMMinutes(e.target.value)}
                />
              </div>

              <div className="wf-field">
                <label className="wf-field-lbl" htmlFor="mt-m-decisions">Decisions</label>
                <textarea
                  id="mt-m-decisions"
                  className="input"
                  rows={3}
                  placeholder="What was agreed…"
                  value={mDecisions}
                  onChange={e => setMDecisions(e.target.value)}
                />
              </div>

              <div className="wf-field" style={{ paddingTop: 8, borderTop: "1px solid var(--st-line)" }}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}>
                  <span className="wf-field-lbl">Action items ({mActions.length})</span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      setMActions(prev => [
                        ...prev,
                        { clientKey: nextDraftActKey(), title: "", owner: "", due: "", status: "open", note: "" },
                      ])
                    }
                  >
                    <Icon name="plus" size={14} />
                    <span>Add action</span>
                  </button>
                </div>

                {mActions.length === 0 ? (
                  <small className="wf-help">No action items yet. Add one to assign follow-ups.</small>
                ) : (
                  <div style={{ display: "grid", gap: 10 }}>
                    {mActions.map((row, idx) => (
                      <div key={row.clientKey} className="wf-step-card">
                        <div className="row-flex" style={{ gap: 8 }}>
                          <input
                            type="text"
                            className="input"
                            style={{ flex: 1 }}
                            aria-label={`Action ${idx + 1} title`}
                            placeholder="Action item…"
                            value={row.title}
                            onChange={e =>
                              setMActions(prev =>
                                prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)),
                              )
                            }
                          />
                          <button
                            type="button"
                            className="ib"
                            aria-label="Remove action row"
                            onClick={() => setMActions(prev => prev.filter((_, i) => i !== idx))}
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        </div>

                        <div className="wf-form-2">
                          <div className="wf-field">
                            <span className="wf-field-lbl">Owner</span>
                            <WfPersonPicker
                              value={row.owner}
                              onChange={u =>
                                setMActions(prev =>
                                  prev.map((x, i) => (i === idx ? { ...x, owner: u } : x)),
                                )
                              }
                              placeholder="Owner…"
                            />
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`mt-act-due-${row.clientKey}`}>Due date</label>
                            <input
                              id={`mt-act-due-${row.clientKey}`}
                              type="date"
                              className="input"
                              value={row.due}
                              onChange={e =>
                                setMActions(prev =>
                                  prev.map((x, i) => (i === idx ? { ...x, due: e.target.value } : x)),
                                )
                              }
                            />
                          </div>
                          <div className="wf-field">
                            <label className="wf-field-lbl" htmlFor={`mt-act-st-${row.clientKey}`}>Status</label>
                            <select
                              id={`mt-act-st-${row.clientKey}`}
                              className="input"
                              value={row.status}
                              onChange={e =>
                                setMActions(prev =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, status: e.target.value as ActionStatus } : x,
                                  ),
                                )
                              }
                            >
                              <option value="open">Open</option>
                              <option value="done">Done</option>
                              <option value="dropped">Dropped</option>
                            </select>
                          </div>
                        </div>

                        <input
                          type="text"
                          className="input"
                          aria-label={`Action ${idx + 1} note`}
                          placeholder="Optional note…"
                          value={row.note}
                          onChange={e =>
                            setMActions(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, note: e.target.value } : x)),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : mDetail ? (
            <div className="wf-form">
              <div className="wf-kv">
                <div className="wf-kv-item">
                  <small>Date &amp; time</small>
                  <div>{fmtMeetingTime(mDetail.starts)}</div>
                </div>
                <div className="wf-kv-item">
                  <small>Location</small>
                  <div>{mDetail.location || "—"}</div>
                </div>
                <div className="wf-kv-item">
                  <small>Organiser</small>
                  <div>{mDetail.organiser_name || mDetail.organiser}</div>
                </div>
                <div className="wf-kv-item">
                  <small>Status</small>
                  <div>
                    <span className={`fl-pill ${mDetail.status === "published" ? "ok" : "warn"}`}>
                      {mDetail.status === "published" ? "Published" : "Draft"}
                    </span>
                  </div>
                </div>
              </div>

              {(mDetail.attendee_names?.length > 0 || mDetail.attendees?.length > 0) && (
                <div className="wf-field">
                  <span className="wf-field-lbl">Attendees</span>
                  <div className="wf-chips">
                    {(mDetail.attendee_names?.length
                      ? mDetail.attendee_names
                      : mDetail.attendees.map(u => ({ username: u, name: u }))
                    ).map(p => (
                      <span key={p.username} className="wf-chip">
                        {p.name || p.username}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <MeetingChat m={mDetail} />

              {mDetail.guests && (
                <div className="wf-field">
                  <span className="wf-field-lbl">External guests</span>
                  <div style={{ whiteSpace: "pre-wrap" }}>{mDetail.guests}</div>
                </div>
              )}

              {mDetail.agenda && (
                <div className="wf-field">
                  <span className="wf-field-lbl">Agenda</span>
                  <div className="wf-ev-comment">{mDetail.agenda}</div>
                </div>
              )}

              {mDetail.minutes && (
                <div className="wf-field">
                  <span className="wf-field-lbl">Minutes</span>
                  <div className="wf-ev-comment">{mDetail.minutes}</div>
                </div>
              )}

              {mDetail.decisions && (
                <div className="wf-field">
                  <span className="wf-field-lbl">Decisions</span>
                  <div className="wf-ev-comment">{mDetail.decisions}</div>
                </div>
              )}

              <div className="wf-field" style={{ paddingTop: 8, borderTop: "1px solid var(--st-line)" }}>
                <span className="wf-field-lbl">Action items ({mDetail.actions?.length || 0})</span>
                {!mDetail.actions?.length ? (
                  <small className="wf-help">No action items recorded.</small>
                ) : (
                  <div className="exp-list">
                    {mDetail.actions.map(a => (
                      <div key={a.id} className={`exp-row ${a.overdue && a.status === "open" ? "expired" : a.status === "done" ? "ok" : ""}`}>
                        <div className="exp-row-main">
                          <div className="exp-row-head">
                            <span className={`fl-pill ${a.status === "done" ? "ok" : a.overdue ? "crit" : a.status === "dropped" ? "muted" : "info"}`}>
                              {a.status}
                            </span>
                          </div>
                          <div className="exp-row-title">{a.title}</div>
                          <div className="exp-row-meta">
                            <span>Owner: {a.owner_name || a.owner}</span>
                            {a.due && <span>Due: <b>{a.due}</b></span>}
                          </div>
                          {a.note && <div className="faint" style={{ fontSize: 12.5 }}>{a.note}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </Drawer>
      )}

      {mDeleteConfirm && mEditId && (
        <Confirm
          title="Delete draft meeting"
          danger
          text={
            <>
              Delete draft meeting <b>{mTitle || "Untitled"}</b>? This cannot be undone.
            </>
          }
          onClose={() => setMDeleteConfirm(false)}
          onYes={deleteDraftMeeting}
        />
      )}
    </div>
  );
}


/** "Meeting chat" / "Start video meeting": one chat group per meeting (its attendees), remembered on this device. */
function MeetingChat({ m }: { m: MeetingDetail }) {
  const { toast, me } = useApp();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const key = `nexus-mtg-room:${m.id}`;
  const open = async (video: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      let rid = "";
      try { rid = localStorage.getItem(key) || ""; } catch { /* private mode */ }
      if (!rid) {
        const mine = (me?.user?.username || "").toLowerCase();
        const members = (m.attendees || []).map(u => u.toLowerCase()).filter(u => u && u !== mine);
        const r = await api.post<{ room: string }>("/api/im/group", { name: (m.title || "Meeting").slice(0, 80), members });
        rid = r.room;
        try { localStorage.setItem(key, rid); } catch { /* */ }
      }
      nav(`/chat?room=${encodeURIComponent(rid)}${video ? "&start=video" : ""}`);
    } catch (e) { toast((e as Error).message || "Could not open the meeting chat."); }
    finally { setBusy(false); }
  };
  return (
    <div className="wf-field">
      <span className="wf-field-lbl">Chat &amp; video</span>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => open(false)}><Icon name="message" size={14} /><span>Meeting chat</span></button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => open(true)}><Icon name="video" size={14} /><span>Start video meeting</span></button>
      </div>
      <small className="faint">Makes a chat group with the attendees (people from another division can't be added).</small>
    </div>
  );
}
