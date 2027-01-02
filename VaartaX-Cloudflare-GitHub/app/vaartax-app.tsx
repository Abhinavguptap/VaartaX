"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import VaartaXBrand from "./vaartax-brand";
import { PwaInstallButton } from "./pwa-client";
import {
  ArrowRight, Bot, CalendarClock, CalendarDays, Check, CheckCircle2, CheckSquare2, ChevronRight,
  Clock3, Copy, Gavel, LayoutDashboard, Link2, LoaderCircle, LogOut, Menu, Plus, Radio,
  RefreshCw, Settings, ShieldCheck, Sparkles, UserRound, Video, X, UploadCloud, FileVideo,
  ChevronLeft, Hash, Mail, Sun, Moon, ImageUp, Puzzle, ExternalLink, Play, ListChecks, Send,
  Pencil, AlertTriangle, Building2, GraduationCap, Award, BriefcaseBusiness, Trash2, Users, Search,
  FileText, Download, Laptop,
} from "lucide-react";

type View = "Overview" | "Meetings" | "Tasks" | "Brain" | "Passport" | "People" | "Settings";
type User = { email: string; displayName: string; accountType: "individual" | "organisation" };
type Meeting = {
  id: string; title: string; scheduledAt: string | null; startedAt: string | null; endedAt: string | null;
  status: string; inviteToken: string; roomCode: string; createdAt: string; role: "host" | "participant";
};
type Task = {
  id: string; meetingId: string; title: string; assignee: string; assigneeEmail: string | null;
  deadline: string | null; priority: string; status: string; emailStatus: string; createdAt: string;
  createdByName?: string; sourceTimestamp?: string | null; updatedAt?: string;
};
type Decision = { id: string; meetingId: string; title: string; decisionOwner: string; createdAt: string; createdByName?: string; sourceTimestamp?: string | null };
type Recording = { id: string; meetingId: string | null; fileName: string; contentType: string; sizeBytes: number; status: string; platform: string; errorMessage: string | null; createdAt: string };
type Bootstrap = { actor: User; meetings: Meeting[]; tasks: Task[]; decisions: Decision[]; recordings: Recording[] };

const nav: Array<{ label: View; icon: typeof LayoutDashboard }> = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Meetings", icon: Video },
  { label: "Tasks", icon: CheckSquare2 },
  { label: "Brain", icon: Bot },
  { label: "Passport", icon: ShieldCheck },
  { label: "People", icon: Users },
  { label: "Settings", icon: Settings },
];

export default function VaartaXApp({ user, signOutPath }: { user: User; signOutPath: string | null }) {
  const [view, setView] = useState<View>(user.accountType === "organisation" ? "Passport" : "Overview");
  const [data, setData] = useState<Bootstrap>({ actor: user, meetings: [], tasks: [], decisions: [], recordings: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [created, setCreated] = useState<{ meeting: Meeting; inviteUrl: string } | null>(null);
  const [toast, setToast] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [profileVersion, setProfileVersion] = useState(0);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "dark";
    const saved = window.localStorage.getItem("vaartax-theme");
    return saved === "light" || saved === "dark" ? saved : window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  });

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const toggleTheme = () => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); document.documentElement.dataset.theme = next; window.localStorage.setItem("vaartax-theme", next); };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/bootstrap", { cache: "no-store" });
      const body = await response.json() as Bootstrap & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not load your workspace");
      setData(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load your workspace");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const assignedOpenTasks = data.tasks.filter((task) => task.status !== "completed" && isTaskAssignedToUser(task, data.actor));
  const liveMeetings = data.meetings.filter((meeting) => meeting.status === "live");
  const nextMeeting = [...data.meetings].filter((meeting) => meeting.status !== "ended").sort((a, b) => meetingTime(a) - meetingTime(b))[0];
  const meetingName = useMemo(() => new Map(data.meetings.map((meeting) => [meeting.id, meeting.title])), [data.meetings]);

  const toggleTask = async (task: Task) => {
    const completed = task.status !== "completed";
    setData((current) => ({ ...current, tasks: current.tasks.map((row) => row.id === task.id ? { ...row, status: completed ? "completed" : "open" } : row) }));
    const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ completed }) });
    if (!response.ok) { setToast("Task update failed"); void load(); }
  };

  const copyInvite = async (meeting: Meeting) => {
    const url = `${window.location.origin}/join/${meeting.inviteToken}`;
    await navigator.clipboard?.writeText(url);
    setToast("Secure invite link copied");
  };

  const openRoom = (meeting: Meeting) => { window.location.href = `/join/${meeting.inviteToken}`; };

  return (
    <main className="vx-shell">
      <div className="vx-ambient ambient-left" /><div className="vx-ambient ambient-right" />
      <aside className={`vx-sidebar ${mobileNav ? "is-open" : ""}`}>
        <div className="vx-side-head"><VaartaXBrand priority /><button className="vx-icon mobile-only" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={19} /></button></div>
        <nav className="vx-nav" aria-label="Workspace navigation">
          {nav.filter(({ label }) => user.accountType === "organisation" ? ["Brain", "Passport", "People", "Settings"].includes(label) : label !== "People").map(({ label, icon: Icon }) => <button key={label} className={view === label ? "active" : ""} onClick={() => { setView(label); setMobileNav(false); }}><Icon size={19} /><span>{label}</span></button>)}
        </nav>
        <div className="vx-profile">
          <ProfileAvatar key={profileVersion} name={data.actor.displayName} version={profileVersion} />
          <div><strong>{data.actor.displayName}</strong><small>{data.actor.email}</small></div>
          {signOutPath ? <a href={signOutPath} aria-label="Sign out"><LogOut size={17} /></a> : null}
        </div>
      </aside>
      {mobileNav ? <button className="vx-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" /> : null}

      <section className="vx-workspace">
        <header className="vx-topbar">
          <div><button className="vx-icon mobile-only" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={20} /></button><div><small>VaartaX workspace</small><strong>{view}</strong></div></div>
          <div className="top-actions">{user.accountType === "individual" ? <><PwaInstallButton /><button className="theme-toggle" onClick={toggleTheme} aria-label={`Use ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</button><button className="btn btn-glass" onClick={() => setJoinCodeOpen(true)}><Hash size={17} /> Join with code</button><button className="btn btn-glass" onClick={() => setCreateOpen(true)}><Plus size={17} /> New meeting</button></> : <button className="theme-toggle" onClick={toggleTheme} aria-label={`Use ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</button>}<button className="vx-icon" onClick={() => void load()} aria-label="Refresh workspace"><RefreshCw size={18} /></button></div>
        </header>

        <div className="vx-content">
          {loading ? <LoadingState /> : error ? <ErrorState message={error} retry={load} /> : view === "Overview" ? (
            <Overview
              name={data.actor.displayName}
              meetings={data.meetings}
              tasks={assignedOpenTasks}
              liveCount={liveMeetings.length}
              nextMeeting={nextMeeting}
              onCreate={() => setCreateOpen(true)}
              onUpload={() => setUploadOpen(true)}
              onJoin={openRoom}
              onCopy={copyInvite}
              onNavigate={setView}
            />
          ) : view === "Meetings" ? (
            <MeetingsView actor={data.actor} meetings={data.meetings} tasks={data.tasks} decisions={data.decisions} recordings={data.recordings} onCreate={() => setCreateOpen(true)} onJoin={openRoom} onCopy={copyInvite} />
          ) : view === "Tasks" ? (
            <TasksView tasks={assignedOpenTasks} onToggle={toggleTask} meetingName={meetingName} emptyAction={() => setCreateOpen(true)} />
          ) : view === "Brain" ? <BrainView user={data.actor} /> : view === "Passport" ? <PassportView user={user} accountType={user.accountType} /> : view === "People" ? <PeopleView user={data.actor} /> : <SettingsView user={data.actor} accountType={user.accountType} signOutPath={signOutPath} onProfileChanged={() => setProfileVersion((value) => value + 1)} />}
        </div>
      </section>

      {createOpen ? <CreateMeetingModal onClose={() => setCreateOpen(false)} onCreated={(result) => { setCreateOpen(false); setCreated(result); setData((current) => ({ ...current, meetings: [result.meeting, ...current.meetings] })); }} /> : null}
      {joinCodeOpen ? <JoinByCodeModal onClose={() => setJoinCodeOpen(false)} /> : null}
      {created ? <ShareModal result={created} onClose={() => setCreated(null)} onEnter={() => openRoom(created.meeting)} onToast={setToast} /> : null}
      {uploadOpen ? <UploadRecordingModal onClose={() => setUploadOpen(false)} onComplete={(message) => { setUploadOpen(false); setToast(message); void load(); }} /> : null}
      {toast ? <div className="vx-toast"><CheckCircle2 size={17} /> {toast}</div> : null}
    </main>
  );
}

function Overview(props: {
  name: string; meetings: Meeting[]; tasks: Task[]; liveCount: number; nextMeeting?: Meeting;
  onCreate: () => void; onUpload: () => void; onJoin: (meeting: Meeting) => void; onCopy: (meeting: Meeting) => void;
  onNavigate: (view: View) => void;
}) {
  const nextMeeting = props.nextMeeting;
  return <div className="vx-page page-in">
    <section className="vx-page-title"><div><span className="eyebrow"><Sparkles size={14} /> Live accountability</span><h1>Welcome, {firstName(props.name)}</h1><p>Your workspace only shows meetings and outcomes created by your signed-in account.</p></div><div className="page-title-actions"><button className="btn btn-glass" onClick={props.onUpload}><UploadCloud size={18} /> Upload recording</button><button className="btn btn-primary" onClick={props.onCreate}><Video size={18} /> Start or schedule</button></div></section>
    <div className="vx-stats">
      <Stat icon={Radio} label="Live now" value={String(props.liveCount)} note="Active meeting rooms" tone="purple" onClick={() => props.onNavigate("Meetings")} />
      <Stat icon={CheckSquare2} label="Open tasks" value={String(props.tasks.length)} note="Assigned to you" tone="coral" onClick={() => props.onNavigate("Tasks")} />
    </div>
    <div className="overview-grid">
      <section className="vx-panel next-panel">
        <PanelHead icon={CalendarClock} title="Next meeting" />
        {nextMeeting ? <div className="next-meeting"><span className={`status ${nextMeeting.status}`}>{nextMeeting.status}</span><h2>{nextMeeting.title}</h2><p><Clock3 size={15} /> {formatMeetingTime(nextMeeting)}</p><code>{nextMeeting.roomCode}</code><div><button className="btn btn-primary" onClick={() => props.onJoin(nextMeeting)}><Video size={16} /> Join room</button><button className="btn btn-glass" onClick={() => props.onCopy(nextMeeting)}><Copy size={16} /> Copy link</button></div></div> : <Empty icon={CalendarDays} title="No meetings yet" text="Start an instant room or schedule your first meeting." action="Create meeting" onAction={props.onCreate} />}
      </section>
      <section className="vx-panel flow-panel">
        <PanelHead icon={Bot} title="Meeting intelligence" />
        <div className="flow-steps"><span><Radio />Live transcript</span><i /><span><CheckSquare2 />Action items</span><i /><span><Gavel />Decisions</span><i /><span><Bot />AI answers</span></div>
        <p>Open any meeting room to capture the discussion and ask the meeting chatbot about the live record.</p>
      </section>
    </div>
    <MeetingCalendar meetings={props.meetings} onOpen={props.onJoin} />
  </div>;
}

function MeetingsView({ actor, meetings, tasks, decisions, recordings, onCreate, onJoin, onCopy }: { actor: User; meetings: Meeting[]; tasks: Task[]; decisions: Decision[]; recordings: Recording[]; onCreate: () => void; onJoin: (meeting: Meeting) => void; onCopy: (meeting: Meeting) => void }) {
  const [actionsMeeting, setActionsMeeting] = useState<Meeting | null>(null);
  const [chatMeeting, setChatMeeting] = useState<Meeting | null>(null);
  const [playerRecording, setPlayerRecording] = useState<Recording | null>(null);
  const recordingFor = (meeting: Meeting) => recordings.find((recording) => recording.meetingId === meeting.id);
  const openRecording = (meeting: Meeting) => {
    const recording = recordingFor(meeting);
    if (recording) setPlayerRecording(recording);
    else window.location.href = `/join/${meeting.inviteToken}?tab=chat&recordingRequest=1`;
  };

  return <div className="vx-page page-in">
    <section className="vx-page-title"><div><span className="eyebrow">Your rooms & recordings</span><h1>Meetings</h1><p>Open a room, review its actions, play its recording, or ask its chatbot.</p></div><div className="page-title-actions"><button className="btn btn-primary" onClick={onCreate}><Plus size={17} /> New meeting</button></div></section>
    {meetings.length ? <div className="meeting-cards">{meetings.map((meeting) => {
      const recording = recordingFor(meeting);
      return <article className="meeting-tile vx-panel" key={meeting.id}>
        <div><span className={`status ${meeting.status}`}><i /> {meeting.status}</span><span className={`role-badge ${meeting.role}`}>{meeting.role}</span><code>{meeting.roomCode}</code></div>
        <span className="meeting-symbol"><Video size={23} /></span><h2>{meeting.title}</h2><p><Clock3 size={15} /> {formatMeetingTime(meeting)}</p>
        <div className="meeting-primary-action"><button className="btn btn-primary" onClick={() => onJoin(meeting)}>Open room <ArrowRight size={15} /></button></div>
        <div className="meeting-quick-actions">
          <button className="meeting-action-label" onClick={() => setActionsMeeting(meeting)}><ListChecks size={16} /> Actions</button>
          <button className="vx-icon" onClick={() => openRecording(meeting)} aria-label={recording ? `Play recording for ${meeting.title}` : `Request recording for ${meeting.title}`} title={recording ? "Play recording" : "Request recording from host"}><Play size={17} /></button>
          <button className="vx-icon" onClick={() => setChatMeeting(meeting)} aria-label={`Ask the chatbot about ${meeting.title}`} title="Meeting chatbot"><Bot size={17} /></button>
          <button className="vx-icon" onClick={() => onCopy(meeting)} aria-label={`Copy invite for ${meeting.title}`} title="Copy invite"><Link2 size={17} /></button>
        </div>
      </article>;
    })}</div> : <section className="vx-panel"><Empty icon={Video} title="Your meeting list is empty" text="Create an instant room or schedule one." action="Create meeting" onAction={onCreate} /></section>}
    <section className="vx-panel recordings-panel"><PanelHead icon={FileVideo} title="Uploaded recordings" />{recordings.length ? <div className="recording-list">{recordings.map((recording) => <article key={recording.id}><span><FileVideo size={18} /></span><div><strong>{recording.fileName}</strong><small>{recording.platform} · {formatBytes(recording.sizeBytes)} · {formatDate(recording.createdAt)}</small>{recording.errorMessage ? <p>{recording.errorMessage}</p> : null}</div><em className={`processing-state ${recording.status}`}>{recording.status.replaceAll("_", " ")}</em><button className="recording-play-button" onClick={() => setPlayerRecording(recording)}><Play size={15} /> Play</button></article>)}</div> : <Empty icon={FileVideo} title="No recordings uploaded" text="Use Upload recording on Overview to import and process a meeting recording." />}</section>
    {actionsMeeting ? <MeetingActionsModal actor={actor} meeting={actionsMeeting} fallbackTasks={tasks.filter((task) => task.meetingId === actionsMeeting.id)} fallbackDecisions={decisions.filter((decision) => decision.meetingId === actionsMeeting.id)} onClose={() => setActionsMeeting(null)} /> : null}
    {chatMeeting ? <MeetingChatbotModal meeting={chatMeeting} onClose={() => setChatMeeting(null)} /> : null}
    {playerRecording ? <RecordingPlayerModal recording={playerRecording} meeting={meetings.find((meeting) => meeting.id === playerRecording.meetingId)} onClose={() => setPlayerRecording(null)} /> : null}
  </div>;
}

function RecordingPlayerModal({ recording, meeting, onClose }: { recording: Recording; meeting?: Meeting; onClose: () => void }) {
  const source = `/api/recordings/${encodeURIComponent(recording.id)}`;
  const isAudio = recording.contentType.startsWith("audio/");
  return <Modal title="Meeting recording" subtitle={meeting?.title ?? recording.fileName} onClose={onClose} className="recording-player-modal"><div className="recording-player"><div className="recording-player-heading"><span><Play size={18} /></span><div><strong>{recording.fileName}</strong><small>{formatBytes(recording.sizeBytes)} · {formatDate(recording.createdAt)}</small></div></div>{isAudio ? <audio src={source} controls autoPlay preload="metadata" /> : <video src={source} controls autoPlay playsInline preload="metadata" />}<p><ShieldCheck size={14} /> Only authorized meeting participants can stream this recording.</p></div></Modal>;
}

type MeetingActionData = {
  meeting: { id: string; inviteToken: string; startedAt: string | null; title: string };
  viewer: { displayName: string; email: string; isHost: boolean; isOutcomeManager: boolean; canManageOutcomes: boolean };
  tasks: Task[];
  participantTasks: Task[];
  decisions: Decision[];
};

function MeetingActionsModal({ actor, meeting, fallbackTasks, fallbackDecisions, onClose }: { actor: User; meeting: Meeting; fallbackTasks: Task[]; fallbackDecisions: Decision[]; onClose: () => void }) {
  const participantFallback = fallbackTasks.filter((task) => isTaskAssignedToUser(task, actor));
  const [data, setData] = useState<MeetingActionData>(() => ({
    meeting: { id: meeting.id, inviteToken: meeting.inviteToken, startedAt: meeting.startedAt, title: meeting.title },
    viewer: { displayName: actor.displayName, email: actor.email, isHost: meeting.role === "host", isOutcomeManager: false, canManageOutcomes: meeting.role === "host" },
    tasks: meeting.role === "host" ? fallbackTasks : participantFallback,
    participantTasks: participantFallback,
    decisions: fallbackDecisions,
  }));
  const [role, setRole] = useState<"manager" | "participant">("participant");
  const [category, setCategory] = useState<"tasks" | "decisions">("tasks");
  const [taskGroup, setTaskGroup] = useState<"confirmed" | "review" | "create" | "suggested">("confirmed");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyTaskId, setBusyTaskId] = useState("");
  const [editing, setEditing] = useState<Task | null>(null);

  const loadActions = async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/actions`, { cache: "no-store" });
      const body = await response.json() as MeetingActionData & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not load meeting actions");
      setData(body);
      setRole(body.viewer.canManageOutcomes ? "manager" : "participant");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load meeting actions"); }
    finally { setLoading(false); }
  };

  useEffect(() => { void loadActions(); }, [meeting.id]);

  const updateTask = async (payload: Record<string, unknown>) => {
    const taskId = String(payload.taskId ?? ""); setBusyTaskId(taskId); setError("");
    try {
      const response = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/actions`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json() as { task?: Task; error?: string };
      if (!response.ok || !body.task) throw new Error(body.error ?? "Task update failed");
      const updatedTask = body.task;
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((task) => task.id === updatedTask.id ? updatedTask : task),
        participantTasks: current.participantTasks.map((task) => task.id === updatedTask.id ? updatedTask : task),
      }));
      setEditing(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Task update failed"); }
    finally { setBusyTaskId(""); }
  };

  const createTask = async (draft: { title: string; assignee: string; assigneeEmail: string; deadline: string }) => {
    setBusyTaskId("new"); setError("");
    try {
      const response = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) });
      const body = await response.json() as { task?: Task; error?: string };
      if (!response.ok || !body.task) throw new Error(body.error ?? "Task creation failed");
      const createdTask = body.task;
      setData((current) => ({
        ...current,
        tasks: [...current.tasks, createdTask],
        participantTasks: isTaskAssignedToUser(createdTask, actor) ? [...current.participantTasks, createdTask] : current.participantTasks,
      }));
      setTaskGroup("review");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Task creation failed"); }
    finally { setBusyTaskId(""); }
  };

  const allTasks = data.tasks;
  const shownTasks = taskGroup === "suggested"
    ? allTasks.filter((task) => task.status === "suggested")
    : taskGroup === "review"
      ? allTasks.filter((task) => ["pending_acceptance", "changes_requested", "declined"].includes(task.status))
      : allTasks.filter((task) => !["suggested", "pending_acceptance", "changes_requested", "declined", "dismissed"].includes(task.status));

  return <Modal title="Actions" subtitle={meeting.title} onClose={onClose} className="actions-modal">
    <div className="meeting-actions-workspace">
      <>
        {loading ? <div className="actions-refreshing"><LoaderCircle className="spin" size={13} /> Refreshing actions…</div> : null}
        <div className="actions-category-switch">
          <button className={category === "tasks" ? "active" : ""} onClick={() => setCategory("tasks")}><CheckSquare2 size={16} /> Tasks</button>
          <button className={category === "decisions" ? "active" : ""} onClick={() => setCategory("decisions")}><Gavel size={16} /> Decisions</button>
        </div>

        {category === "tasks" ? <div className="actions-role-switch" aria-label="Task view">
          {data.viewer.canManageOutcomes ? <button className={role === "manager" ? "active" : ""} onClick={() => setRole("manager")}><ShieldCheck size={16} /> Outcome Manager</button> : null}
          <button className={role === "participant" ? "active" : ""} onClick={() => setRole("participant")}><UserRound size={16} /> Participant</button>
        </div> : null}

        {role === "manager" && category === "tasks" ? <>
          <div className="actions-task-tabs">
            <button className={taskGroup === "confirmed" ? "active" : ""} onClick={() => setTaskGroup("confirmed")}>Confirmed <span>{allTasks.filter((task) => !["suggested", "pending_acceptance", "changes_requested", "declined", "dismissed"].includes(task.status)).length}</span></button>
            <button className={taskGroup === "review" ? "active" : ""} onClick={() => setTaskGroup("review")}>Review <span>{allTasks.filter((task) => ["pending_acceptance", "changes_requested", "declined"].includes(task.status)).length}</span></button>
            <button className={taskGroup === "create" ? "active" : ""} onClick={() => setTaskGroup("create")}><Plus size={14} /> Create new task</button>
            <button className={taskGroup === "suggested" ? "active" : ""} onClick={() => setTaskGroup("suggested")}>AI suggestions <span>{allTasks.filter((task) => task.status === "suggested").length}</span></button>
          </div>
          <div className="actions-list">{taskGroup === "create" ? <NewTaskForm busy={busyTaskId === "new"} onCancel={() => setTaskGroup("confirmed")} onSave={(draft) => void createTask(draft)} /> : shownTasks.length ? shownTasks.map((task) => editing?.id === task.id ? <TaskEditor key={task.id} task={editing} busy={busyTaskId === task.id} onCancel={() => setEditing(null)} onSave={(draft) => void updateTask({ action: "edit_task", taskId: task.id, ...draft })} /> : <ManagerTaskCard key={task.id} task={task} meeting={data.meeting} busy={busyTaskId === task.id} suggested={taskGroup === "suggested"} onEdit={() => setEditing(task)} onResend={() => void updateTask({ action: "resend_task", taskId: task.id })} onDismiss={() => void updateTask({ action: "dismiss_task", taskId: task.id })} />) : <ActionsEmpty icon={taskGroup === "suggested" ? Sparkles : CheckSquare2} title={taskGroup === "suggested" ? "No AI suggestions" : taskGroup === "review" ? "Nothing needs review" : "No confirmed tasks"} text={taskGroup === "suggested" ? "Possible tasks without enough ownership details will appear here." : taskGroup === "review" ? "Pending, declined, and change-requested tasks will appear here." : "Accepted and active meeting tasks will appear here."} />}</div>
        </> : category === "tasks" ? <div className="actions-list">{data.participantTasks.filter((task) => task.status !== "dismissed").length ? data.participantTasks.filter((task) => task.status !== "dismissed").map((task) => <ParticipantTaskCard key={task.id} task={task} meeting={data.meeting} busy={busyTaskId === task.id} onRespond={(response) => void updateTask({ action: "task_response", taskId: task.id, response })} />) : <ActionsEmpty icon={CheckSquare2} title="No tasks assigned to you" text="Tasks assigned to your verified account will appear here." />}</div> : <div className="actions-list">{data.decisions.length ? data.decisions.map((decision) => <DecisionCard key={decision.id} decision={decision} meeting={data.meeting} />) : <ActionsEmpty icon={Gavel} title="No decisions recorded" text="Confirmed meeting decisions will appear here." />}</div>}
        {error ? <div className="actions-inline-error"><span><AlertTriangle size={14} /> Live refresh failed. Showing saved meeting actions.</span><button onClick={() => void loadActions()}>Retry</button></div> : null}
      </>
    </div>
  </Modal>;
}

function ManagerTaskCard({ task, meeting, busy, suggested, onEdit, onResend, onDismiss }: { task: Task; meeting: MeetingActionData["meeting"]; busy: boolean; suggested: boolean; onEdit: () => void; onResend: () => void; onDismiss: () => void }) {
  return <article className="action-record"><div className="action-record-head"><strong>{task.title}</strong><span className={`action-status ${task.status}`}>{statusLabel(task.status)}</span></div><div className="action-record-details"><span><UserRound size={14} /> {task.assignee || "Owner needed"}</span><span><CalendarClock size={14} /> {formatActionDeadline(task.deadline)}</span><SourceTime meeting={meeting} source={task.sourceTimestamp} createdAt={task.createdAt} /></div><small>Created by {task.createdByName || "Meeting participant"}</small><div className="action-record-buttons"><button onClick={onEdit} disabled={busy}><Pencil size={14} /> {suggested ? "Complete & assign" : "Edit / reassign"}</button>{!suggested && task.status !== "accepted" ? <button onClick={onResend} disabled={busy}><RefreshCw size={14} /> Resend</button> : null}<button className="danger" onClick={onDismiss} disabled={busy}><X size={14} /> Dismiss</button></div></article>;
}

function ParticipantTaskCard({ task, meeting, busy, onRespond }: { task: Task; meeting: MeetingActionData["meeting"]; busy: boolean; onRespond: (response: string) => void }) {
  const awaiting = ["pending_acceptance", "changes_requested", "declined"].includes(task.status);
  return <article className="action-record"><div className="action-record-head"><strong>{task.title}</strong><span className={`action-status ${task.status}`}>{statusLabel(task.status)}</span></div><div className="action-record-details"><span><CalendarClock size={14} /> {formatActionDeadline(task.deadline)}</span><SourceTime meeting={meeting} source={task.sourceTimestamp} createdAt={task.createdAt} /></div><small>Assigned to {task.assignee || "you"} · Created by {task.createdByName || "meeting participant"}</small>{awaiting ? <div className="action-record-buttons participant-responses"><button className="accept" onClick={() => onRespond("accepted")} disabled={busy}><Check size={14} /> Accept</button><button onClick={() => onRespond("changes_requested")} disabled={busy}><Pencil size={14} /> Request changes</button><button className="danger" onClick={() => onRespond("declined")} disabled={busy}><X size={14} /> Decline</button></div> : null}</article>;
}

function DecisionCard({ decision, meeting }: { decision: Decision; meeting: MeetingActionData["meeting"] }) {
  return <article className="action-record decision-record"><div className="action-record-head"><strong>{decision.title}</strong><Gavel size={17} /></div><div className="action-record-details"><span><UserRound size={14} /> Finalized by {decision.decisionOwner || decision.createdByName || "Meeting participants"}</span><SourceTime meeting={meeting} source={decision.sourceTimestamp} createdAt={decision.createdAt} /></div></article>;
}

function NewTaskForm({ busy, onCancel, onSave }: { busy: boolean; onCancel: () => void; onSave: (draft: { title: string; assignee: string; assigneeEmail: string; deadline: string }) => void }) {
  const [title, setTitle] = useState(""); const [assignee, setAssignee] = useState(""); const [assigneeEmail, setAssigneeEmail] = useState(""); const [deadline, setDeadline] = useState("");
  return <form className="action-task-editor new-task-form" onSubmit={(event) => { event.preventDefault(); onSave({ title, assignee, assigneeEmail, deadline }); }}><div className="new-task-heading"><span><Plus size={17} /></span><div><strong>Create a meeting task</strong><small>The participant will be asked to accept it.</small></div></div><label>Task<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={300} placeholder="What needs to be done?" /></label><div><label>Owner<input value={assignee} onChange={(event) => setAssignee(event.target.value)} required placeholder="Participant name" maxLength={80} /></label><label>Owner email (optional)<input type="email" value={assigneeEmail} onChange={(event) => setAssigneeEmail(event.target.value)} placeholder="name@example.com" /></label></div><FlexibleDeadlineField value={deadline} onChange={setDeadline} /><div className="action-record-buttons"><button className="accept" type="submit" disabled={busy || !title.trim() || !assignee.trim()}>{busy ? <LoaderCircle className="spin" size={14} /> : <Plus size={14} />} Create and send for acceptance</button><button type="button" onClick={onCancel} disabled={busy}>Cancel</button></div></form>;
}

function TaskEditor({ task, busy, onCancel, onSave }: { task: Task; busy: boolean; onCancel: () => void; onSave: (draft: { title: string; assignee: string; assigneeEmail: string; deadline: string }) => void }) {
  const [title, setTitle] = useState(task.title); const [assignee, setAssignee] = useState(task.assignee); const [assigneeEmail, setAssigneeEmail] = useState(task.assigneeEmail ?? ""); const [deadline, setDeadline] = useState(task.deadline ?? "");
  return <form className="action-task-editor" onSubmit={(event) => { event.preventDefault(); onSave({ title, assignee, assigneeEmail, deadline }); }}><label>Task<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={300} /></label><div><label>Owner<input value={assignee} onChange={(event) => setAssignee(event.target.value)} placeholder="Participant name" maxLength={80} /></label><label>Owner email<input type="email" value={assigneeEmail} onChange={(event) => setAssigneeEmail(event.target.value)} placeholder="name@example.com" /></label></div><FlexibleDeadlineField value={deadline} onChange={setDeadline} /><div className="action-record-buttons"><button className="accept" type="submit" disabled={busy || !title.trim()}><Check size={14} /> Save and send for acceptance</button><button type="button" onClick={onCancel} disabled={busy}>Cancel</button></div></form>;
}

function FlexibleDeadlineField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [mode, setMode] = useState<"picker" | "manual">(() => value && Number.isNaN(Date.parse(value)) ? "manual" : "picker");
  const initial = deadlinePickerParts(value);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const updatePicker = (nextDate: string, nextTime: string) => {
    setDate(nextDate); setTime(nextTime);
    if (!nextDate || !nextTime) { onChange(""); return; }
    const parsed = new Date(`${nextDate}T${nextTime}:00`);
    onChange(Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString());
  };
  return <fieldset className="flexible-deadline"><legend>Deadline (date and time)</legend><div className="deadline-mode-switch"><button type="button" className={mode === "picker" ? "active" : ""} onClick={() => setMode("picker")}><CalendarClock size={13} /> Calendar</button><button type="button" className={mode === "manual" ? "active" : ""} onClick={() => setMode("manual")}><Pencil size={13} /> Type manually</button></div>{mode === "picker" ? <ScheduleDateTimeChart label="Deadline" date={date} time={time} onDate={(nextDate) => updatePicker(nextDate, time)} onTime={(nextTime) => updatePicker(date, nextTime)} /> : <input aria-label="Deadline written manually" value={value} onChange={(event) => onChange(event.target.value)} placeholder="e.g. Next Friday at 5 PM" maxLength={100} />}</fieldset>;
}

function deadlinePickerParts(value: string) {
  if (!value || Number.isNaN(Date.parse(value))) return { date: "", time: "" };
  const parsed = new Date(value);
  return { date: localDateValue(parsed), time: `${String(parsed.getHours()).padStart(2, "0")}:${String(parsed.getMinutes()).padStart(2, "0")}` };
}

function SourceTime({ meeting, source, createdAt }: { meeting: MeetingActionData["meeting"]; source?: string | null; createdAt: string }) {
  const label = formatSourceTime(source, createdAt, meeting.startedAt);
  const target = source && !Number.isNaN(Date.parse(source)) ? source : createdAt;
  return <a className="source-time" href={`/join/${meeting.inviteToken}?tab=transcript&at=${encodeURIComponent(target)}`} title="Open the supporting moment in the transcript"><Clock3 size={14} /> {label}</a>;
}

function ActionsEmpty({ icon: Icon, title, text }: { icon: typeof CheckSquare2; title: string; text: string }) { return <div className="actions-empty"><span><Icon size={21} /></span><strong>{title}</strong><p>{text}</p></div>; }
function statusLabel(status: string) { return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function formatActionDeadline(deadline: string | null) { if (!deadline) return "Deadline needed"; const date = new Date(deadline); return Number.isNaN(date.getTime()) ? deadline : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }
function formatSourceTime(source: string | null | undefined, createdAt: string, startedAt: string | null) { if (source && Number.isNaN(Date.parse(source))) return source; const sourceDate = new Date(source || createdAt); const startDate = startedAt ? new Date(startedAt) : null; if (startDate && !Number.isNaN(sourceDate.getTime()) && !Number.isNaN(startDate.getTime())) { const elapsed = Math.max(0, Math.floor((sourceDate.getTime() - startDate.getTime()) / 1000)); const hours = Math.floor(elapsed / 3600); const minutes = Math.floor((elapsed % 3600) / 60); const seconds = elapsed % 60; return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`; } return formatDate(createdAt); }

function MeetingChatbotModal({ meeting, onClose }: { meeting: Meeting; onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const ask = async (event: FormEvent) => {
    event.preventDefault();
    const value = question.trim(); if (!value || loading) return;
    setQuestion(""); setMessages((current) => [...current, { role: "user", text: value }]); setLoading(true); setError("");
    try { const response = await fetch(`/api/rooms/${encodeURIComponent(meeting.inviteToken)}/ai`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: value }) }); const body = await response.json() as { answer?: string; error?: string }; if (!response.ok) throw new Error(body.error ?? "Meeting chatbot is unavailable"); setMessages((current) => [...current, { role: "assistant", text: body.answer ?? "" }]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Meeting chatbot is unavailable"); }
    finally { setLoading(false); }
  };
  return <Modal title="Meeting chatbot" subtitle={meeting.title} onClose={onClose}><div className="meeting-ai-chat"><div>{messages.length ? messages.map((message, index) => <article className={message.role} key={`${message.role}-${index}`}><span>{message.role === "assistant" ? <Bot size={15} /> : <UserRound size={15} />}</span><p>{message.text}</p></article>) : <div className="meeting-ai-empty"><Bot size={27} /><strong>Ask about this meeting</strong><p>Tasks, decisions, owners, deadlines, and transcript details are kept in context.</p></div>}{loading ? <article className="assistant"><span><LoaderCircle className="spin" size={15} /></span><p>Reading the meeting record…</p></article> : null}</div>{error ? <p className="form-error">{error}</p> : null}<form onSubmit={ask}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about this meeting…" maxLength={800} /><button disabled={loading || !question.trim()} aria-label="Ask meeting chatbot"><Send size={17} /></button></form></div></Modal>;
}

function TasksView({ tasks, onToggle, meetingName, emptyAction }: { tasks: Task[]; onToggle: (task: Task) => void; meetingName: Map<string, string>; emptyAction: () => void }) {
  return <div className="vx-page page-in"><section className="vx-page-title"><div><span className="eyebrow">My accountability</span><h1>Open tasks</h1><p>Only incomplete tasks assigned to your signed-in account.</p></div></section><section className="vx-panel">{tasks.length ? <TaskList tasks={tasks} onToggle={onToggle} meetingName={meetingName} /> : <Empty icon={CheckSquare2} title="No open tasks assigned to you" text="Tasks assigned to your name or verified email will appear here." action="Start a meeting" onAction={emptyAction} />}</section></div>;
}

function DecisionsView({ decisions, meetingName, emptyAction }: { decisions: Decision[]; meetingName: Map<string, string>; emptyAction: () => void }) {
  return <div className="vx-page page-in"><section className="vx-page-title"><div><span className="eyebrow">Decision record</span><h1>Decisions</h1><p>A clean log of decisions entered during your meetings.</p></div></section>{decisions.length ? <div className="decision-list">{decisions.map((decision) => <article className="decision-row vx-panel" key={decision.id}><span><Gavel size={19} /></span><div><small>{meetingName.get(decision.meetingId) ?? "Meeting"}</small><h2>{decision.title}</h2><p>Recorded by {decision.decisionOwner} · {formatDate(decision.createdAt)}</p></div></article>)}</div> : <section className="vx-panel"><Empty icon={Gavel} title="No decisions recorded" text="Participants can log decisions live in a meeting room." action="Start a meeting" onAction={emptyAction} /></section>}</div>;
}



type PassportOrganization = { id: string; name: string; type: string; publicCode: string; role: string; status: string };
type PassportRecord = { id: string; organizationId: string; organizationName: string; recordType: string; title: string; description: string; startDate: string | null; endDate: string | null; status: string; issuedByEmail: string; createdAt: string };
type PassportCertification = { id: string; name: string; issuer: string; issueDate: string | null; expiryDate: string | null; credentialUrl: string; notes: string; createdAt: string };
type PassportRequest = { id: string; organizationId: string; organizationName?: string; organizationCode?: string; requesterEmail?: string; requesterName?: string; existingPassportId?: string | null; message: string; status: string; createdAt: string };
type PassportMember = { id:string; organizationId:string; email:string; organizationUsername:string; memberStatus:string; joinedAt:string; endedAt:string|null; passportId:string|null; passportCode:string|null; displayName:string|null; employmentStartDate:string|null; employmentEndDate:string|null };
type PassportPayload = { members: PassportMember[]; passport: null | { id: string; passportCode: string; displayName: string; email: string; createdAt: string }; organizations: PassportOrganization[]; records: PassportRecord[]; certifications: PassportCertification[]; requests: PassportRequest[]; myRequests: PassportRequest[] };


async function openManagedDeviceKeyStore() {
  return await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open("vaartax-managed-device-keys",1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("keys"))request.result.createObjectStore("keys",{keyPath:"deviceId"});};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??new Error("Could not open device key storage"));
  });
}

async function createManagedDeviceKey() {
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const publicKeyJwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
  const privateJwk=await crypto.subtle.exportKey("jwk",pair.privateKey);
  const privateKey=await crypto.subtle.importKey("jwk",privateJwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  return {publicKeyJwk,privateKey};
}

async function storeManagedDevicePrivateKey(deviceId:string,privateKey:CryptoKey) {
  const db=await openManagedDeviceKeyStore();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction("keys","readwrite");
    tx.objectStore("keys").put({deviceId,privateKey});
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error??new Error("Could not save device key"));
  });
  db.close();
}

async function removeManagedDevicePrivateKey(deviceId:string) {
  const db=await openManagedDeviceKeyStore();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction("keys","readwrite");
    tx.objectStore("keys").delete(deviceId);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error??new Error("Could not remove device key"));
  });
  db.close();
}

async function signManagedDeviceRequest(deviceId:string,documentId:string) {
  const db=await openManagedDeviceKeyStore();
  const record=await new Promise<{privateKey:CryptoKey}|undefined>((resolve,reject)=>{
    const tx=db.transaction("keys","readonly");
    const request=tx.objectStore("keys").get(deviceId);
    request.onsuccess=()=>resolve(request.result as {privateKey:CryptoKey}|undefined);
    request.onerror=()=>reject(request.error??new Error("Could not read device key"));
  });
  db.close();
  if(!record?.privateKey)throw new Error("This browser is not enrolled by your organisation for this download.");
  const timestamp=Date.now().toString();
  const nonce=crypto.randomUUID();
  const payload=deviceId+"|"+documentId+"|"+timestamp+"|"+nonce;
  const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},record.privateKey,new TextEncoder().encode(payload)));
  let binary="";for(const byte of signature)binary+=String.fromCharCode(byte);
  const signatureBase64=btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
  return {
    "x-vaartax-device-id":deviceId,
    "x-vaartax-device-timestamp":timestamp,
    "x-vaartax-device-nonce":nonce,
    "x-vaartax-device-signature":signatureBase64,
  };
}

function BrainView({ user }: { user: User }) {
  type Doc = { id:string; fileName:string; contentType:string; status:string; createdAt:string; organizationId:string|null; visibility:string; isOwner:boolean; isAdmin:boolean; canDownload:boolean; assignedDeviceId:string|null };
  const [docs,setDocs]=useState<Doc[]>([]);
  const [orgs,setOrgs]=useState<PassportPayload["organizations"]>([]);
  const [members,setMembers]=useState<PassportMember[]>([]);
  const [orgId,setOrgId]=useState("");
  const [visibility,setVisibility]=useState<"private"|"selected_people">("private");
  const [selectedEmails,setSelectedEmails]=useState<string[]>([]);
  const [peopleSearch,setPeopleSearch]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [linkUrl,setLinkUrl]=useState("");
  const [query,setQuery]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const refresh=async()=>{
    setLoading(true);setError("");
    try{
      const [docResponse,passportResponse]=await Promise.all([
        fetch("/api/company-brain",{cache:"no-store"}),
        fetch("/api/passport",{cache:"no-store"})
      ]);
      const d=await docResponse.json() as {documents?:Doc[];error?:string};
      const p=await passportResponse.json() as PassportPayload & {error?:string};
      if(!docResponse.ok)throw new Error(d.error??"Could not load Brain");
      if(!passportResponse.ok)throw new Error(p.error??"Could not load organisations");
      setDocs(d.documents??[]);setOrgs(p.organizations??[]);setMembers(p.members??[]);
      setOrgId(current=>current||p.organizations?.[0]?.id||"");
    }catch(e){setError(e instanceof Error?e.message:"Could not load Brain");}
    finally{setLoading(false);}
  };
  useEffect(()=>{void refresh();},[]);
  const activeOrg=orgs.find(o=>o.id===orgId);
  const orgMembers=members.filter(m=>m.organizationId===orgId&&m.memberStatus==="active"&&m.email.toLowerCase()!==user.email.toLowerCase());
  const visiblePeople=orgMembers.filter(m=>[m.displayName,m.email,m.passportCode,m.organizationUsername].some(v=>(v??"").toLowerCase().includes(peopleSearch.toLowerCase())));
  const filtered=docs.filter(d=>(orgId?d.organizationId===orgId:!d.organizationId)&&d.fileName.toLowerCase().includes(query.toLowerCase()));
  const togglePerson=(email:string)=>{
    setSelectedEmails(current=>current.includes(email)?current.filter(v=>v!==email):[...current,email]);
  };
  const upload=async(e:FormEvent)=>{
    e.preventDefault();
    if(!file&&!linkUrl.trim()){setError("Choose a file or add a link.");return;}
    if(visibility==="selected_people"&&!selectedEmails.length){setError("Select at least one person by their Passport ID.");return;}
    setBusy(true);setError("");setMessage("");
    try{
      const form=new FormData();
      if(file)form.append("file",file);
      if(linkUrl.trim())form.append("linkUrl",linkUrl.trim());
      form.append("organizationId",orgId);form.append("visibility",visibility);
      form.append("userEmails",selectedEmails.join(","));
      const response=await fetch("/api/company-brain",{method:"POST",body:form});
      const body=await response.json() as {error?:string};
      if(!response.ok)throw new Error(body.error??"Upload failed");
      setFile(null);setLinkUrl("");setSelectedEmails([]);setVisibility("private");
      setMessage("Saved to Brain. Organisation administrators can manage access from People.");
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Upload failed");}
    finally{setBusy(false);}
  };
  const download=async(doc:Doc)=>{
    try{
      const headers:Record<string,string>={};
      if(!doc.isAdmin){
        if(!doc.assignedDeviceId)throw new Error("Your organisation has not assigned a download device.");
        Object.assign(headers,await signManagedDeviceRequest(doc.assignedDeviceId,doc.id));
      }
      const response=await fetch("/api/company-brain?id="+encodeURIComponent(doc.id)+"&action=download",{method:"DELETE",headers});
      if(!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error??"Download denied");}
      const blob=await response.blob();const url=URL.createObjectURL(blob);const anchor=document.createElement("a");
      anchor.href=url;anchor.download=doc.fileName;anchor.click();URL.revokeObjectURL(url);
    }catch(e){setError(e instanceof Error?e.message:"Download failed");}
  };
  const remove=async(doc:Doc)=>{
    if(!window.confirm("Delete this Brain item permanently?"))return;
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/company-brain?id="+encodeURIComponent(doc.id),{method:"DELETE"});
      const body=await response.json() as {error?:string};
      if(!response.ok)throw new Error(body.error??"Delete failed");
      setMessage("Brain item deleted.");await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Delete failed");}
    finally{setBusy(false);}
  };
  if(loading)return <div className="vx-page"><LoadingState/></div>;
  return <div className="vx-page page-in brain-page">
    <section className="vx-page-title"><div><span className="eyebrow"><Bot size={14}/> Knowledge workspace</span><h1>Brain</h1><p>Keep files and useful links organised by the school, employer or workspace they belong to.</p></div><button className="btn btn-glass" onClick={()=>void refresh()}><RefreshCw size={16}/> Refresh</button></section>
    {error?<p className="form-error passport-alert">{error}</p>:null}{message?<p className="passport-success">{message}</p>:null}
    <section className="vx-panel passport-card brain-upload-panel">
      <div className="panel-head"><span><UploadCloud size={18}/></span><h2>Add to Brain</h2></div>
      <p className="passport-help">Choose the organisation this content belongs to. Its administrators can see organisation content and manage individual access.</p>
      <form className="brain-upload-form" onSubmit={upload}>
        <label>Organisation<select value={orgId} onChange={e=>{setOrgId(e.target.value);setSelectedEmails([]);}}><option value="">Personal Brain (no organisation)</option>{orgs.map(o=><option key={o.id} value={o.id}>{o.name} · {o.publicCode}</option>)}</select></label>
        <label>Who can view this?<select value={visibility} onChange={e=>{setVisibility(e.target.value as "private"|"selected_people");setSelectedEmails([]);}}><option value="private">Private to me</option><option value="selected_people">Selected people</option></select></label>
        {visibility==="selected_people"?<div className="brain-people-picker">
          <div className="brain-picker-head"><strong>Select people</strong><small>Search by Passport ID or Organisation ID</small></div>
          <div className="brain-search"><Search size={16}/><input value={peopleSearch} onChange={e=>setPeopleSearch(e.target.value)} placeholder="Search ID, name or email…"/></div>
          <div className="brain-picker-list">{visiblePeople.map(member=><label key={member.id} className="brain-picker-person"><input type="checkbox" checked={selectedEmails.includes(member.email)} onChange={()=>togglePerson(member.email)}/><span><strong>{member.displayName||member.email}</strong><small>{member.passportCode||"Passport pending"} · {member.organizationUsername||"Organisation ID pending"}</small></span></label>)}{visiblePeople.length===0?<p className="passport-muted">No active organisation members match this search.</p>:null}</div>
          <small className="brain-selected-count">{selectedEmails.length} people selected</small>
        </div>:null}
        <div className="brain-file-drop"><FileText size={19}/><div><strong>{file?file.name:"Choose any file to store"}</strong><small>{file?(file.size/1024/1024).toFixed(2)+" MB · "+(file.type||"Unknown file type"):"PDF, Word, Excel, PowerPoint, images, audio, video, archives and more · up to 25 MB"}</small></div><label className="btn btn-glass compact">Browse<input type="file" onChange={e=>setFile(e.target.files?.[0]??null)}/></label></div>
        <label>Or save a link<input type="url" value={linkUrl} onChange={e=>setLinkUrl(e.target.value)} placeholder="https://…"/></label>
        <button className="btn btn-primary" disabled={busy||(!file&&!linkUrl.trim())}>{busy?"Saving…":<><UploadCloud size={16}/> Save to Brain</>}</button>
      </form>
    </section>
    <section className="vx-panel passport-card brain-library-panel">
      <div className="panel-head"><span><FileText size={18}/></span><h2>{activeOrg?.role==="admin"||activeOrg?.role==="issuer"?"Organisation Brain library":"My Brain library"}</h2></div>
      <div className="brain-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search file names and links…"/></div>
      <div className="brain-document-list">{filtered.map(doc=><article key={doc.id}>
        <span><FileText size={18}/></span><div><strong>{doc.fileName}</strong><small>{orgs.find(o=>o.id===doc.organizationId)?.name??(doc.organizationId?"Organisation":"Personal Brain")} · {doc.visibility==="selected_people"?"Selected people":"Private to me"} · {formatDate(doc.createdAt)}</small><small>{doc.contentType} · {doc.status}</small></div>
        <div className="brain-document-actions">{doc.isAdmin||doc.canDownload?<button className="btn btn-glass compact" onClick={()=>void download(doc)}><Download size={14}/> Download</button>:<small className="brain-download-locked"><ShieldCheck size={13}/> Download not authorised</small>}{doc.isOwner||doc.isAdmin?<button className="vx-icon" disabled={busy} onClick={()=>void remove(doc)} aria-label="Delete item"><Trash2 size={15}/></button>:null}</div>
      </article>)}{filtered.length===0?<p className="passport-muted">No Brain items found for this account and organisation.</p>:null}</div>
    </section>
  </div>;
}

function PassportView({ user, accountType }: { user: User; accountType: "individual" | "organisation" }) {
  const [data, setData] = useState<PassportPayload>({ passport: null, organizations: [], members: [], records: [], certifications: [], requests: [], myRequests: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const mode = accountType === "organisation" ? "organisation" : "individual";
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState("employer");
  const [selectedOrg, setSelectedOrg] = useState("");
  const [orgCode, setOrgCode] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [lookupCode, setLookupCode] = useState("");
  const [lookup, setLookup] = useState<{ passport: { passportCode: string; displayName: string; email: string; createdAt: string }; records: PassportRecord[] } | null>(null);
  const [recordType, setRecordType] = useState("employment");
  const [recordTitle, setRecordTitle] = useState("");
  const [recordDescription, setRecordDescription] = useState("");
  const [recordStartDate, setRecordStartDate] = useState("");
  const [recordEndDate, setRecordEndDate] = useState("");
  const [certName, setCertName] = useState("");
  const [certIssuer, setCertIssuer] = useState("");
  const [certDate, setCertDate] = useState("");
  const [certExpiry, setCertExpiry] = useState("");
  const [certUrl, setCertUrl] = useState("");
  const [editingCert, setEditingCert] = useState<string | null>(null);

  const load = async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/passport", { cache: "no-store" });
      const body = await response.json() as PassportPayload & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not load Passport");
      setData(body);
      if (!selectedOrg && body.organizations[0]) setSelectedOrg(body.organizations[0].id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load Passport"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const post = async (payload: Record<string, unknown>) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/passport", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json() as { error?: string; status?: string };
      if (!response.ok) throw new Error(body.error ?? "Request failed");
      await load(); setMessage("Request completed successfully.");
      return body;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); return null; }
    finally { setBusy(false); }
  };
  const requestPassport = async (event: FormEvent) => {
    event.preventDefault();
    const result = await post({ action: "request_passport", organizationCode: orgCode, message: requestMessage });
    if (result) { setOrgCode(""); setRequestMessage(""); }
  };
  const reviewRequest = async (requestId: string, decision: "approve" | "reject") => {
    if (!selectedOrg) return;
    await post({ action: "review_request", organizationId: selectedOrg, requestId, decision });
  };
  const lookupMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedOrg) return;
    setBusy(true); setError(""); setLookup(null);
    try {
      const response = await fetch("/api/passport", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "lookup_passport", organizationId: selectedOrg, passportCode: lookupCode }) });
      const body = await response.json() as { error?: string; passport?: { id: string; passportCode: string; displayName: string; email: string; createdAt: string }; records?: PassportRecord[]; certifications?: PassportCertification[] };
      if (!response.ok || !body.passport) throw new Error(body.error ?? "Member not found");
      setLookup({ passport: body.passport, records: body.records ?? [], certifications: body.certifications ?? [] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lookup failed"); }
    finally { setBusy(false); }
  };
  const addRecord = async (event: FormEvent) => {
    event.preventDefault();
    if (!lookup || !selectedOrg) return;
    const result = await post({ action: "add_organisation_record", organizationId: selectedOrg, passportId: lookup.passport.id, recordType, title: recordTitle, description: recordDescription, startDate: recordStartDate, endDate: recordEndDate });
    if (result) { setRecordTitle(""); setRecordDescription(""); setRecordStartDate(""); setRecordEndDate(""); await lookupMember({ preventDefault: () => {} } as FormEvent); }
  };
  const saveCertification = async (event: FormEvent) => {
    event.preventDefault();
    if (!certName.trim()) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = { name: certName, issuer: certIssuer, issueDate: certDate, expiryDate: certExpiry, credentialUrl: certUrl, notes: "" };
      const response = await fetch("/api/passport", { method: editingCert ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(editingCert ? { ...payload, id: editingCert } : { ...payload, action: "add_certification" }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save certification");
      setCertName(""); setCertIssuer(""); setCertDate(""); setCertExpiry(""); setCertUrl(""); setEditingCert(null);
      await load(); setMessage("Certification saved as a self-declared record.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save certification"); }
    finally { setBusy(false); }
  };
  const editCertification = (item: PassportCertification) => { setEditingCert(item.id); setCertName(item.name); setCertIssuer(item.issuer); setCertDate(item.issueDate ?? ""); setCertExpiry(item.expiryDate ?? ""); setCertUrl(item.credentialUrl); };
  const deleteCertification = async (id: string) => {
    if (!window.confirm("Delete this self-added certification?")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/passport?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not delete certification");
      await load(); setMessage("Certification deleted.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete certification"); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="vx-page"><LoadingState /></div>;
  const pendingRequests = data.requests.filter(item => item.organizationId === selectedOrg && item.status === "pending");
  return <div className="vx-page page-in passport-page">
    <section className="vx-page-title"><div><span className="eyebrow"><ShieldCheck size={14} /> Organisation-issued identity</span><h1>VaartaX Passport</h1><p>Separate portals for individuals and participating organisations. Organisations issue Passport IDs; individuals manage only their own certifications.</p></div><button className="btn btn-glass" onClick={() => void load()}><RefreshCw size={16} /> Refresh</button></section>
    <div className="passport-account-context"><span>{mode === "organisation" ? <Building2 size={17}/> : <UserRound size={17}/>}</span><div><strong>{mode === "organisation" ? "Organisation administration" : "Individual Passport"}</strong><small>{mode === "organisation" ? "Manage membership requests, Passport issuance and organisation access." : "Manage your Passport, membership requests and self-added certifications."}</small></div></div>
    {error ? <p className="form-error passport-alert">{error}</p> : null}{message ? <p className="passport-success">{message}</p> : null}

    {mode === "individual" ? <>
      {data.passport ? <section className="passport-hero vx-panel"><div className="passport-emblem"><ShieldCheck size={29} /></div><div className="passport-identity"><small>ORGANISATION-ISSUED PASSPORT ID</small><h2>{data.passport.passportCode}</h2><p>{data.passport.displayName} · {data.passport.email}</p><span>Issued through a participating organisation · {formatDate(data.passport.createdAt)}</span></div><div className="passport-disclaimer"><ShieldCheck size={17} /><span>Organisation records are controlled by their issuing organisation. VaartaX does not independently verify their factual accuracy.</span></div></section> : <section className="passport-empty vx-panel"><span><ShieldCheck size={28} /></span><h2>You don't have a Passport ID yet</h2><p>Request one from your employer, university, educational institution or NGO. The organisation reviews your request and creates your permanent Passport ID after approval.</p></section>}
      <section className="vx-panel passport-card"><div className="panel-head"><span><Building2 size={18} /></span><h2>Request a Passport from an organisation</h2></div><p className="passport-help">Ask the organisation for its unique VaartaX Organisation ID. Your request will appear in its organisation portal. Your Passport is created only after approval.</p><form className="passport-form passport-request-form" onSubmit={requestPassport}><label>Organisation ID<input value={orgCode} onChange={e => setOrgCode(e.target.value.toUpperCase())} placeholder="VTX-ORG-XXXXXXXXXX" required maxLength={40} /></label><label>Message (optional)<textarea value={requestMessage} onChange={e => setRequestMessage(e.target.value)} placeholder="Your department, course, employee number or context (avoid sensitive details)" maxLength={500} /></label><button className="btn btn-primary" disabled={busy || !orgCode.trim()}><Send size={15} /> Send Passport request</button></form>
        <div className="passport-record-list">{data.myRequests.map(item => <article key={item.id}><span><Building2 size={18} /></span><div><strong>{item.organizationName}</strong><small>{item.organizationCode} · Requested {formatDate(item.createdAt)}</small></div><em className={item.status === "approved" ? "passport-status-approved" : ""}>{item.status}</em></article>)}</div>
      </section>
      {data.passport ? <section className="vx-panel passport-card"><div className="panel-head"><span><BriefcaseBusiness size={18} /></span><h2>Organisation-issued profile records</h2></div><p className="passport-help">These records are maintained by the organisation that issued them. You cannot edit or delete organisation-issued information.</p><div className="passport-record-list">{data.records.map(record => <article key={record.id}><span>{record.recordType === "education" ? <GraduationCap size={19} /> : <BriefcaseBusiness size={19} />}</span><div><strong>{record.title}</strong><small>{record.organizationName} · {record.recordType}</small>{record.description ? <p>{record.description}</p> : null}</div><em>Organisation-issued</em></article>)}</div></section> : null}
      <section className="vx-panel passport-card"><div className="panel-head"><span><Award size={18} /></span><h2>My certifications</h2></div><p className="passport-help">Only certifications can be added, edited or removed by you. These are self-declared and are not verified by VaartaX.</p>
        {data.passport ? <form className="passport-cert-form" onSubmit={saveCertification}><label>Certification name<input value={certName} onChange={e => setCertName(e.target.value)} placeholder="e.g. AWS Certified Cloud Practitioner" required maxLength={180} /></label><label>Issuer<input value={certIssuer} onChange={e => setCertIssuer(e.target.value)} placeholder="Certification provider" maxLength={180} /></label><label>Issue date<input type="date" value={certDate} onChange={e => setCertDate(e.target.value)} /></label><label>Expiry date<input type="date" value={certExpiry} onChange={e => setCertExpiry(e.target.value)} /></label><label className="passport-cert-url">Credential URL<input type="url" value={certUrl} onChange={e => setCertUrl(e.target.value)} placeholder="https://..." maxLength={500} /></label><button className="btn btn-primary" disabled={busy || !certName.trim()}>{editingCert ? <Pencil size={15} /> : <Plus size={15} />}{editingCert ? "Update certification" : "Add certification"}</button>{editingCert ? <button type="button" className="btn btn-glass" onClick={() => { setEditingCert(null); setCertName(""); setCertIssuer(""); setCertDate(""); setCertExpiry(""); setCertUrl(""); }}>Cancel edit</button> : null}</form> : <p className="passport-muted">Certifications become available after an organisation issues your Passport ID.</p>}
        <div className="passport-cert-list">{data.certifications.map(item => <article key={item.id}><span><Award size={19} /></span><div><strong>{item.name}</strong><small>{item.issuer || "Issuer not specified"} · {item.issueDate || "Date not specified"}{item.expiryDate ? ` · Expires ${item.expiryDate}` : ""}</small>{item.credentialUrl ? <a href={item.credentialUrl} target="_blank" rel="noreferrer">Open credential <ExternalLink size={12} /></a> : null}</div><em>Self-added</em><button className="vx-icon" disabled={busy} onClick={() => editCertification(item)} aria-label={`Edit ${item.name}`}><Pencil size={15} /></button><button className="vx-icon" disabled={busy} onClick={() => void deleteCertification(item.id)} aria-label={`Delete ${item.name}`}><Trash2 size={15} /></button></article>)}</div>
      </section>
    </> : <>
      {data.organizations.length ? <section className="vx-panel passport-card"><div className="panel-head"><span><Users size={18} /></span><h2>Organisation dashboard</h2></div><label className="passport-org-select">Select organisation<select value={selectedOrg} onChange={e => { setSelectedOrg(e.target.value); setLookup(null); }} >{data.organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
        {data.organizations.find(org => org.id === selectedOrg) ? <div className="passport-org-code"><div><small>YOUR ORGANISATION ID</small><strong>{data.organizations.find(org => org.id === selectedOrg)?.publicCode}</strong><span>Share this ID with employees, students or members so they can request a Passport.</span></div><button className="btn btn-glass" onClick={() => { const code = data.organizations.find(org => org.id === selectedOrg)?.publicCode ?? ""; void navigator.clipboard?.writeText(code); setMessage("Organisation ID copied."); }}><Copy size={15} /> Copy ID</button></div> : null}
        <div className="passport-section-heading"><h3>Incoming Passport requests</h3><span>{pendingRequests.length} pending</span></div>
        {pendingRequests.length ? <div className="passport-request-list">{pendingRequests.map(item => <article key={item.id}><div><strong>{item.requesterName}</strong><small>{item.requesterEmail}</small>{item.message ? <p>{item.message}</p> : null}<small>Received {formatDate(item.createdAt)}{item.existingPassportId ? " · Existing Passport will be linked" : " · New Passport will be issued on approval"}</small></div><div className="passport-request-actions"><button className="btn btn-primary" disabled={busy} onClick={() => void reviewRequest(item.id,"approve")}><Check size={14} /> Approve & issue ID</button><button className="btn btn-glass" disabled={busy} onClick={() => void reviewRequest(item.id,"reject")}><X size={14} /> Reject</button></div></article>)}</div> : <p className="passport-muted">No pending requests for this organisation.</p>}
                <div className="passport-section-heading"><h3>Find an existing member</h3></div>
        <p className="passport-help">Look up a member by their Passport ID to review their profile and add an organisation-issued employment, education or membership record.</p>
        <form className="passport-lookup-form" onSubmit={lookupMember}><input value={lookupCode} onChange={e => setLookupCode(e.target.value.toUpperCase())} placeholder="Enter member Passport ID (VTX-...)" required/><button className="btn btn-primary" disabled={busy || !lookupCode.trim()}><Search size={15}/> Find member</button></form>
        {lookup ? <div className="passport-member-result"><div className="passport-member-head"><div><small>APPROVED MEMBER</small><h3>{lookup.passport.displayName}</h3><p>{lookup.passport.email} · {lookup.passport.passportCode}</p></div><span className="passport-access-label">Organisation access</span></div>
          <div className="passport-record-list">{lookup.records.map(record => <article key={record.id}><span><BriefcaseBusiness size={18}/></span><div><strong>{record.title}</strong><small>{record.organizationName} · {record.recordType} · {record.startDate || "Start date not set"}{record.endDate ? " · Ended "+record.endDate : " · Present"}</small>{record.description ? <p>{record.description}</p> : null}</div><em>Organisation-issued</em></article>)}</div>
          <form className="passport-form passport-add-record" onSubmit={addRecord}><h3>Add an organisation-issued record</h3><label>Record type<select value={recordType} onChange={e => setRecordType(e.target.value)}><option value="employment">Employment</option><option value="education">Education</option><option value="membership">Membership</option></select></label><label>Title<input value={recordTitle} onChange={e => setRecordTitle(e.target.value)} placeholder="Job title, course or membership" required/></label><div className="passport-date-fields"><label>Started on<input type="date" value={recordStartDate} onChange={e => setRecordStartDate(e.target.value)}/></label><label>Ended on (leave blank if current)<input type="date" value={recordEndDate} onChange={e => setRecordEndDate(e.target.value)}/></label></div><label>Description<textarea value={recordDescription} onChange={e => setRecordDescription(e.target.value)}/></label><button className="btn btn-primary" disabled={busy || !recordTitle.trim()}><Plus size={15}/> Add organisation record</button></form>
        </div> : null}
      </section> : <p className="passport-muted">Create an organisation portal to receive requests.</p>}
    </>}
  </div>;
}



function PeopleView({ user }: { user: User }) {
  type BrainDoc = {id:string;fileName:string;contentType:string;visibility:string;status:string;ownerEmail:string;createdAt:string};
  type BrainGrant = {id:string;documentId:string;userEmail:string;canView:boolean;canDownload:boolean;deviceId:string|null};
  type BrainDevice = {id:string;deviceName:string;status:string;lastSeenAt:string|null};
  type Draft = {canView:boolean;canDownload:boolean;deviceId:string};
  const [data,setData]=useState<PassportPayload>({passport:null,organizations:[],members:[],records:[],certifications:[],requests:[],myRequests:[]});
  const [selectedOrg,setSelectedOrg]=useState("");
  const [searchBy,setSearchBy]=useState<"passport"|"organisation">("passport");
  const [query,setQuery]=useState("");
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [brainMember,setBrainMember]=useState<PassportMember|null>(null);
  const [brainDocs,setBrainDocs]=useState<BrainDoc[]>([]);
  const [brainGrants,setBrainGrants]=useState<BrainGrant[]>([]);
  const [brainDevices,setBrainDevices]=useState<BrainDevice[]>([]);
  const [drafts,setDrafts]=useState<Record<string,Draft>>({});
  const [brainLoading,setBrainLoading]=useState(false);
  const [brainBusy,setBrainBusy]=useState(false);
  const [deviceName,setDeviceName]=useState("");
  const [tokenNotice,setTokenNotice]=useState("");
  const [brainError,setBrainError]=useState("");
  const load=async()=>{
    setLoading(true);setError("");
    try{
      const response=await fetch("/api/passport",{cache:"no-store"});
      const body=await response.json() as PassportPayload&{error?:string};
      if(!response.ok)throw new Error(body.error??"Could not load organisation people");
      setData(body);setSelectedOrg(current=>current||body.organizations[0]?.id||"");
    }catch(cause){setError(cause instanceof Error?cause.message:"Could not load organisation people");}
    finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[]);
  const organization=data.organizations.find(item=>item.id===selectedOrg);
  const members=data.members.filter(member=>member.organizationId===selectedOrg);
  const normalized=query.trim().toUpperCase();
  const filtered=members.filter(member=>!normalized||(searchBy==="passport"?(member.passportCode??"").toUpperCase().includes(normalized):(member.organizationUsername??"").toUpperCase().includes(normalized)));
  const openBrainAccess=async(member:PassportMember)=>{
    if(!selectedOrg)return;
    setBrainMember(member);setBrainLoading(true);setBrainError("");setTokenNotice("");
    try{
      const response=await fetch("/api/company-brain/permissions?organizationId="+encodeURIComponent(selectedOrg)+"&memberEmail="+encodeURIComponent(member.email),{cache:"no-store"});
      const body=await response.json() as {documents?:BrainDoc[];grants?:BrainGrant[];devices?:BrainDevice[];error?:string};
      if(!response.ok)throw new Error(body.error??"Could not load Brain permissions");
      const grantRows=body.grants??[];
      const next:Record<string,Draft>={};
      for(const doc of body.documents??[]){
        const grant=grantRows.find(item=>item.documentId===doc.id);
        next[doc.id]={canView:Boolean(grant?.canView),canDownload:Boolean(grant?.canDownload),deviceId:grant?.deviceId??""};
      }
      setBrainDocs(body.documents??[]);setBrainGrants(grantRows);setBrainDevices(body.devices??[]);setDrafts(next);
    }catch(cause){setBrainError(cause instanceof Error?cause.message:"Could not load Brain permissions");}
    finally{setBrainLoading(false);}
  };
  const updateDraft=(documentId:string,patch:Partial<Draft>)=>{
    setDrafts(current=>({...current,[documentId]:{canView:false,canDownload:false,deviceId:"",...current[documentId],...patch}}));
  };
  const saveBrainPermission=async(documentId:string)=>{
    if(!brainMember)return;
    const draft=drafts[documentId]??{canView:false,canDownload:false,deviceId:""};
    setBrainBusy(true);setBrainError("");
    try{
      const response=await fetch("/api/company-brain/permissions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
        organizationId:selectedOrg,memberEmail:brainMember.email,documentId,
        canView:draft.canView,canDownload:draft.canView&&draft.canDownload,deviceId:draft.canView&&draft.canDownload?draft.deviceId:null
      })});
      const body=await response.json() as {error?:string};
      if(!response.ok)throw new Error(body.error??"Could not save permission");
      await openBrainAccess(brainMember);
    }catch(cause){setBrainError(cause instanceof Error?cause.message:"Could not save permission");}
    finally{setBrainBusy(false);}
  };
  const enrollDevice=async()=>{
    if(!brainMember||deviceName.trim().length<2){setBrainError("Enter a clear device name.");return;}
    setBrainBusy(true);setBrainError("");setTokenNotice("");
    try{
      const keyPair=await createManagedDeviceKey();
      const response=await fetch("/api/company-brain/devices",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
        organizationId:selectedOrg,userEmail:brainMember.email,deviceName,publicKeyJwk:keyPair.publicKeyJwk
      })});
      const body=await response.json() as {device?:BrainDevice;error?:string};
      if(!response.ok||!body.device)throw new Error(body.error??"Device enrollment failed");
      await storeManagedDevicePrivateKey(body.device.id,keyPair.privateKey);
      setDeviceName("");setTokenNotice("This browser profile is now enrolled for "+brainMember.displayName+". Its non-exportable device key is stored locally; only this enrolled browser can sign download requests.");
      await openBrainAccess(brainMember);
    }catch(cause){setBrainError(cause instanceof Error?cause.message:"Device enrollment failed");}
    finally{setBrainBusy(false);}
  };
  const revokeDevice=async(device:BrainDevice)=>{
    setBrainBusy(true);setBrainError("");
    try{
      const response=await fetch("/api/company-brain/devices",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({deviceId:device.id,status:"revoked"})});
      const body=await response.json() as {error?:string};
      if(!response.ok)throw new Error(body.error??"Could not revoke device");
      await removeManagedDevicePrivateKey(device.id).catch(()=>undefined);
      if(brainMember)await openBrainAccess(brainMember);
    }catch(cause){setBrainError(cause instanceof Error?cause.message:"Could not revoke device");}
    finally{setBrainBusy(false);}
  };
  return <div className="vx-page page-in passport-page people-page">
    <section className="vx-page-title"><div><span className="eyebrow"><Users size={14}/> Organisation directory</span><h1>People</h1><p>Find a member by their permanent Passport ID or organisation ID and manage their Brain access.</p></div><button className="btn btn-glass" onClick={()=>void load()}><RefreshCw size={16}/> Refresh</button></section>
    {error?<p className="form-error passport-alert">{error}</p>:null}
    {loading?<LoadingState/>:!organization?<section className="vx-panel passport-empty"><span><Building2 size={28}/></span><h2>Organisation not found</h2><p>This account does not currently have an active organisation workspace.</p></section>:<>
      <section className="people-context-grid">
        <div className="vx-panel people-context-card"><span><Building2 size={18}/></span><div><small>ORGANISATION</small><strong>{organization.name}</strong><select aria-label="Select organisation" value={selectedOrg} onChange={event=>setSelectedOrg(event.target.value)}>{data.organizations.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></div></div>
        <div className="vx-panel people-context-card"><span><Hash size={18}/></span><div><small>ORGANISATION ID</small><strong className="people-org-code">{organization.publicCode}</strong><button className="btn btn-glass compact" onClick={()=>{void navigator.clipboard?.writeText(organization.publicCode);}}><Copy size={14}/> Copy ID</button></div></div>
      </section>
      <section className="vx-panel people-admin-card"><div className="people-admin-avatar">{initials(user.displayName)}</div><div><small>ORGANISATION ADMINISTRATOR</small><h2>{user.displayName}</h2><p>{user.email} · Managing this organisation</p></div><span className="people-admin-role"><ShieldCheck size={15}/> Organisation admin</span></section>
      <section className="vx-panel passport-card people-directory-card">
        <div className="panel-head"><span><Users size={18}/></span><h2>Organisation members</h2></div>
        <p className="passport-help">Search a person using their Passport ID or organisation-issued member ID. Edit Brain permissions, assign an approved download device or revoke access.</p>
        <div className="people-search-row">
          <label className="people-search-select"><span>Search by</span><select value={searchBy} onChange={event=>setSearchBy(event.target.value as "passport"|"organisation")}><option value="passport">Passport ID</option><option value="organisation">Organisation ID</option></select></label>
          <label className="people-search-input"><span className="sr-only">Search members</span><Search size={17}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder={searchBy==="passport"?"Search by Passport ID…":"Search by Organisation ID…"}/>{query?<button type="button" className="vx-icon" onClick={()=>setQuery("")} aria-label="Clear search"><X size={15}/></button>:null}</label>
        </div>
        <div className="people-results-meta"><span>{filtered.length} of {members.length} people</span>{query?<span>Filtered by {searchBy==="passport"?"Passport ID":"Organisation ID"}</span>:null}</div>
        <div className="org-member-table-wrap"><table className="org-member-table"><thead><tr><th>Person</th><th>Passport ID</th><th>Organisation ID</th><th>Started</th><th>Ended</th><th>Access</th><th>Brain permissions</th></tr></thead><tbody>
          {filtered.map(member=><tr key={member.id}><td><strong>{member.displayName||member.email}</strong><small>{member.email}</small></td><td><code>{member.passportCode||"Pending Passport"}</code></td><td><code>{member.organizationUsername||"—"}</code></td><td>{member.employmentStartDate||formatDate(member.joinedAt)}</td><td>{member.employmentEndDate||member.endedAt?.slice(0,10)||"—"}</td><td><span className={member.memberStatus==="active"?"org-member-active":"org-member-inactive"}>{member.memberStatus==="active"?"Active":member.memberStatus==="pending_activation"?"Pending activation":"Inactive"}</span></td><td><button className="btn btn-glass compact" disabled={member.memberStatus!=="active"} onClick={()=>void openBrainAccess(member)}><Pencil size={13}/> Edit access</button></td></tr>)}
          {filtered.length===0?<tr><td colSpan={7}>{query?"No members match this ID.":"No members have joined this organisation yet."}</td></tr>:null}
        </tbody></table></div>
      </section>
    </>}
    {brainMember?<div className="brain-permission-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setBrainMember(null);}}>
      <section className="brain-permission-modal" role="dialog" aria-modal="true" aria-label="Edit Brain permissions">
        <div className="brain-modal-head"><div><span className="eyebrow"><ShieldCheck size={13}/> Organisation access control</span><h2>Edit Brain permissions</h2><p>{brainMember.displayName||brainMember.email} · {brainMember.passportCode||"Passport pending"} · {brainMember.organizationUsername}</p></div><button className="vx-icon" onClick={()=>setBrainMember(null)} aria-label="Close"><X size={18}/></button></div>
        {brainError?<p className="form-error passport-alert">{brainError}</p>:null}
        {tokenNotice?<p className="passport-success">{tokenNotice}</p>:null}
        {brainLoading?<LoadingState/>:<>
          <div className="brain-admin-devices"><div><h3>Approved devices</h3><p>Only devices enrolled by this organisation can be used for this member's Brain downloads.</p></div>
            <div className="brain-device-create"><input value={deviceName} onChange={e=>setDeviceName(e.target.value)} placeholder="Company laptop name"/><button className="btn btn-primary compact" disabled={brainBusy} onClick={()=>void enrollDevice()}><Laptop size={14}/> Enroll this device</button></div>
            {brainDevices.length?<div className="brain-device-list">{brainDevices.map(device=><article key={device.id}><div><strong>{device.deviceName}</strong><small>{device.status==="active"?"Active": "Revoked"} · {device.lastSeenAt?"Last used "+formatDate(device.lastSeenAt):"Not used yet"}</small></div><span className={device.status==="active"?"org-member-active":"org-member-inactive"}>{device.status}</span>{device.status==="active"?<button className="btn btn-glass compact" disabled={brainBusy} onClick={()=>void revokeDevice(device)}><X size={13}/> Revoke</button>:null}</article>)}</div>:<p className="passport-muted">No devices enrolled for this member.</p>}
          </div>
          <div className="brain-permission-list"><div className="brain-permission-list-head"><h3>Document permissions</h3><small>{brainDocs.length} organisation items</small></div>
            {brainDocs.map(doc=>{
              const draft=drafts[doc.id]??{canView:false,canDownload:false,deviceId:""};
              const activeDevices=brainDevices.filter(device=>device.status==="active");
              return <article key={doc.id} className="brain-permission-row"><div className="brain-permission-doc"><FileText size={17}/><span><strong>{doc.fileName}</strong><small>{doc.visibility==="private"?"Private upload":"Shared with selected people"} · {doc.ownerEmail}</small></span></div>
                <div className="brain-permission-controls">
                  <label><input type="checkbox" checked={draft.canView} onChange={e=>updateDraft(doc.id,{canView:e.target.checked,canDownload:e.target.checked?draft.canDownload:false,deviceId:e.target.checked?draft.deviceId:""})}/> Can view</label>
                  <label><input type="checkbox" checked={draft.canDownload} disabled={!draft.canView} onChange={e=>updateDraft(doc.id,{canDownload:e.target.checked})}/> Can download</label>
                  <select value={draft.deviceId} disabled={!draft.canDownload} onChange={e=>updateDraft(doc.id,{deviceId:e.target.value})}><option value="">Select enrolled device</option>{activeDevices.map(device=><option key={device.id} value={device.id}>{device.deviceName}</option>)}</select>
                  <button className="btn btn-glass compact" disabled={brainBusy||(draft.canDownload&&!draft.deviceId)} onClick={()=>void saveBrainPermission(doc.id)}>Save</button>
                </div>
              </article>;
            })}
            {brainDocs.length===0?<p className="passport-muted">No documents have been uploaded to this organisation's Brain yet.</p>:null}
          </div>
        </>}
      </section>
    </div>:null}
  </div>;
}

function SettingsView({ user, accountType, signOutPath, onProfileChanged }: { user: User; accountType: "individual" | "organisation"; signOutPath: string | null; onProfileChanged: () => void }) {
  if (accountType === "organisation") return <OrganisationSettings user={user} signOutPath={signOutPath} />;
  return <div className="vx-page page-in"><section className="vx-page-title"><div><span className="eyebrow">Account & security</span><h1>Settings</h1><p>Identity, integrations, and data controls for your VaartaX account.</p></div></section><div className="settings-grid"><ProfilePictureSettings user={user} onChanged={onProfileChanged} /><section className="vx-panel settings-card"><div className="setting-icon"><UserRound size={21} /></div><div><small>Signed-in account</small><h2>{user.displayName}</h2><p>{user.email}</p></div>{signOutPath ? <a className="btn btn-glass" href={signOutPath}>Sign out</a> : null}</section><section className="vx-panel integration-card"><div className="setting-icon"><Puzzle size={21} /></div><div><small>Plugin and app integrations</small><h2>Use VaartaX with your existing meeting platform</h2><p>Import recordings from Microsoft Teams, Google Meet, Zoom, Webex, or any other platform now. Live in-meeting plugins require provider OAuth credentials and marketplace approval.</p><div className="integration-platforms"><span>Microsoft Teams</span><span>Google Meet</span><span>Zoom</span><span>Other apps</span></div></div><a className="btn btn-glass" href="#integration-roadmap" onClick={(event) => { event.preventDefault(); window.alert("The VaartaX integration layer is ready for provider registration. Next: create Microsoft, Google, and Zoom developer apps, add OAuth credentials, then submit each plugin for marketplace review."); }}><ExternalLink size={15} /> Integration requirements</a></section><section className="vx-panel settings-card"><div className="setting-icon"><ShieldCheck size={21} /></div><div><small>Private application storage</small><h2>Account-scoped records</h2><p>Meeting records and AI outputs are kept in the private database. Recording files use private object storage with non-identifying paths.</p></div><span className="secure-badge"><Check size={14} /> Active</span></section><section className="vx-panel settings-card"><div className="setting-icon"><ShieldCheck size={21} /></div><div><small>Live-room protection</small><h2>Signed participant sessions</h2><p>Invite links are high-entropy and each joined participant receives a separate secret session credential for meeting controls.</p></div><span className="secure-badge"><Check size={14} /> Active</span></section><section className="vx-panel settings-card"><div className="setting-icon"><Bot size={21} /></div><div><small>AI processing disclosure</small><h2>Self-hosted Ollama and Whisper</h2><p>Core meeting context and recordings are sent through your protected local AI gateway. The optional live translated-voice preview uses Gemini only when explicitly enabled.</p></div></section></div></div>;
}

function OrganisationSettings({ user, signOutPath }: { user: User; signOutPath: string | null }) {
  const [organization, setOrganization] = useState<{id:string;name:string;type:string;description:string;officialEmail:string;website:string;contactName:string;status:string;publicCode:string}|null>(null);
  const [loading,setLoading]=useState(true); const [error,setError]=useState(""); const [busy,setBusy]=useState(false); const [confirm,setConfirm]=useState(false);
  useEffect(()=>{ let live=true; fetch("/api/passport").then(async response=>{const body=await response.json() as {organizations?:Array<{id:string;name:string;type:string;description:string;officialEmail:string;website:string;contactName:string;status:string;publicCode:string}>;error?:string};if(!response.ok)throw new Error(body.error??"Could not load organisation profile");if(live)setOrganization(body.organizations?.[0]??null);}).catch(cause=>{if(live)setError(cause instanceof Error?cause.message:"Could not load organisation profile");}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[]);
  const close=async()=>{if(!organization)return;setBusy(true);setError("");try{const response=await fetch("/api/passport",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"close_organization",organizationId:organization.id})});const body=await response.json() as {error?:string};if(!response.ok)throw new Error(body.error??"Could not close organisation workspace");window.location.href=signOutPath??"/";}catch(cause){setError(cause instanceof Error?cause.message:"Could not close organisation workspace");setBusy(false);}};
  return <div className="vx-page page-in"><section className="vx-page-title"><div><span className="eyebrow"><Building2 size={14}/> Organisation administration</span><h1>Organisation settings</h1><p>Manage your organisation profile, administrator account and workspace lifecycle.</p></div></section>
    <div className="settings-grid">
      <section className="vx-panel settings-card"><div className="setting-icon"><Building2 size={21}/></div><div><small>Organisation profile</small><h2>{loading?"Loading…":organization?.name??"Organisation not found"}</h2><p>{organization?.description||"No organisation description available."}</p><p>{organization?.type??""} {organization?.website? " · "+organization.website:""}</p></div>{organization?<span className="secure-badge">{organization.status==="active"?"Active":"Closed"}</span>:null}</section>
      <section className="vx-panel settings-card"><div className="setting-icon"><Hash size={21}/></div><div><small>Public organisation ID</small><h2>{organization?.publicCode??"—"}</h2><p>Share this ID with people who want to request membership. It is not a personal Passport ID.</p></div>{organization?<button className="btn btn-glass compact" onClick={()=>void navigator.clipboard?.writeText(organization.publicCode)}><Copy size={15}/> Copy ID</button>:null}</section>
      <section className="vx-panel settings-card"><div className="setting-icon"><UserRound size={21}/></div><div><small>Administrator account</small><h2>{user.displayName}</h2><p>{user.email}</p></div>{signOutPath?<a className="btn btn-glass" href={signOutPath}>Sign out</a>:null}</section>
      <section className="vx-panel settings-card"><div className="setting-icon"><ShieldCheck size={21}/></div><div><small>Organisation access</small><h2>Membership and Passport records</h2><p>Closing this workspace disables its organisation memberships and stops new requests. Individual Passport identities and records are retained; they are not deleted with the organisation workspace.</p></div></section>
      <section className="vx-panel settings-card danger-zone"><div className="setting-icon"><Trash2 size={21}/></div><div><small>Danger zone</small><h2>Delete organisation account</h2><p>Close this organisation workspace and deactivate all its organisation-specific member access. This action cannot be undone from the portal. Audit history and issued identity records are retained for integrity.</p>{error?<p className="form-error">{error}</p>:null}{confirm?<div className="org-delete-confirm"><strong>Are you sure you want to close {organization?.name}?</strong><p>Members will lose access to this organisation. Their VaartaX personal accounts and other organisation memberships remain untouched.</p><button className="btn org-danger-action" disabled={busy||!organization||organization.status!=="active"} onClick={()=>void close()}>{busy?"Closing…":"Confirm close organisation"}</button><button className="btn btn-glass" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button></div>:<button className="btn org-danger-action" disabled={loading||!organization||organization.status!=="active"} onClick={()=>setConfirm(true)}>Delete organisation account</button>}</div></section>
    </div>
  </div>;
}

function ProfileAvatar({ name, version = 0 }: { name: string; version?: number }) {
  const [failed, setFailed] = useState(false);
  return <span className="profile-initials profile-avatar">{!failed ? <img src={`/api/profile-picture?v=${version}`} alt={`${name} profile`} onError={() => setFailed(true)} /> : initials(name)}</span>;
}

function ProfilePictureSettings({ user, onChanged }: { user: User; onChanged: () => void }) {
  const [version, setVersion] = useState(0); const [saving, setSaving] = useState(false); const [message, setMessage] = useState(""); const [messageType, setMessageType] = useState<"success" | "error">("success");
  const upload = async (file: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setMessageType("error"); setMessage("Choose an image smaller than 5 MB."); return; }
    if (!new Set(["image/jpeg", "image/png", "image/webp"]).has(file.type.toLowerCase())) { setMessageType("error"); setMessage("Choose a valid JPG, PNG, or WebP image."); return; }
    setSaving(true); setMessage("");
    try { const form = new FormData(); form.append("picture", file); const response = await fetch("/api/profile-picture", { method: "POST", body: form }); const body = await response.json() as { error?: string }; if (!response.ok) throw new Error(body.error ?? "Upload failed"); setVersion((value) => value + 1); onChanged(); setMessageType("success"); setMessage("Profile picture updated."); }
    catch (cause) { setMessageType("error"); setMessage(cause instanceof Error ? cause.message : "Profile picture could not be uploaded."); }
    finally { setSaving(false); }
  };
  const remove = async () => { setSaving(true); setMessage(""); try { const response = await fetch("/api/profile-picture", { method: "DELETE" }); if (!response.ok) throw new Error("Profile picture could not be removed."); setVersion((value) => value + 1); onChanged(); setMessageType("success"); setMessage("Profile picture removed."); } catch (cause) { setMessageType("error"); setMessage(cause instanceof Error ? cause.message : "Profile picture could not be removed."); } finally { setSaving(false); } };
  return <section className="vx-panel settings-card profile-picture-card"><ProfileAvatar key={version} name={user.displayName} version={version} /><div><small>Profile picture</small><h2>{user.displayName}</h2><p>JPG, PNG, or WebP · maximum 5 MB</p>{message ? <em className={messageType}>{message}</em> : null}</div><div className="profile-picture-actions"><label className="btn btn-primary compact"><ImageUp size={15} /> {saving ? "Saving…" : "Upload picture"}<input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" disabled={saving} onChange={(event) => { const input = event.currentTarget; const file = input.files?.[0] ?? null; void upload(file); input.value = ""; }} /></label><button className="btn btn-glass compact" disabled={saving} onClick={() => void remove()}>Remove</button></div></section>;
}

function TaskList({ tasks, onToggle, meetingName }: { tasks: Task[]; onToggle: (task: Task) => void; meetingName: Map<string, string> }) {
  return <div className="task-list">{tasks.map((task) => <article className={task.status === "completed" ? "completed" : ""} key={task.id}><button className="task-check" onClick={() => onToggle(task)} aria-label={`${task.status === "completed" ? "Reopen" : "Complete"} ${task.title}`}>{task.status === "completed" ? <Check size={13} /> : null}</button><div><strong>{task.title}</strong><small>{meetingName.get(task.meetingId) ?? "Meeting"}</small></div><span className="task-assignee">{task.assignee}</span><span className="task-deadline">{task.deadline || "No deadline"}</span><span className={`email-state ${task.emailStatus}`}>{task.emailStatus === "sent" ? "Emailed" : task.assigneeEmail ? "Email pending" : "No email"}</span></article>)}</div>;
}

function JoinByCodeModal({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    setSubmitting(true); setError("");
    try {
      const response = await fetch(`/api/meetings/lookup?code=${encodeURIComponent(code.trim())}`);
      const raw = await response.text();
      const body = raw ? JSON.parse(raw) as { inviteToken?: string; error?: string } : {};
      if (!response.ok || !body.inviteToken) throw new Error(body.error ?? "No meeting found with that code");
      window.location.href = `/join/${body.inviteToken}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No meeting found with that code");
      setSubmitting(false);
    }
  };
  return <Modal title="Join with a meeting code" subtitle="Enter the room code shown to the host, e.g. VTX-425078." onClose={onClose}>
    <form className="create-form" onSubmit={submit}>
      <label>Meeting code
        <input
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          placeholder="VTX-425078"
          autoFocus
          maxLength={12}
        />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
      <button className="btn btn-primary full" disabled={submitting || !code.trim()}>
        {submitting ? <LoaderCircle className="spin" size={17} /> : <Hash size={17} />}
        {submitting ? "Looking up room…" : "Join meeting"}
      </button>
    </form>
  </Modal>;
}

function CreateMeetingModal({ onClose, onCreated }: { onClose: () => void; onCreated: (result: { meeting: Meeting; inviteUrl: string }) => void }) {
  const [mode, setMode] = useState<"instant" | "scheduled">("instant");
  const [title, setTitle] = useState("");
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [participantEmails, setParticipantEmails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSubmitting(true); setError("");
    try {
      const participantEmailsList = participantEmails.split(/[\n,;]/).map((email) => email.trim()).filter(Boolean);
      const localScheduledAt = mode === "scheduled" ? new Date(`${scheduledDate}T${scheduledTime}`) : null;
      if (localScheduledAt && Number.isNaN(localScheduledAt.getTime())) throw new Error("Choose a valid local date and time");
      const response = await fetch("/api/meetings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, mode, scheduledAt: localScheduledAt?.toISOString() ?? null, participantEmails: participantEmailsList }) });
      const body = await response.json() as { meeting: Meeting; inviteUrl: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Meeting could not be created");
      onCreated({ ...body, meeting: { ...body.meeting, role: "host" } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Meeting could not be created"); } finally { setSubmitting(false); }
  };
  return <Modal title="Create a meeting" subtitle="Start now or reserve a secure room for later." onClose={onClose}><form className="create-form" onSubmit={submit}><div className="mode-switch"><button type="button" className={mode === "instant" ? "active" : ""} onClick={() => setMode("instant")}><Radio size={18} /><span><strong>Instant</strong><small>Open the room now</small></span></button><button type="button" className={mode === "scheduled" ? "active" : ""} onClick={() => setMode("scheduled")}><CalendarClock size={18} /><span><strong>Scheduled</strong><small>Choose date and time</small></span></button></div><label>Meeting title<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Weekly planning" autoFocus required maxLength={140} /></label>{mode === "scheduled" ? <><ScheduleDateTimeChart date={scheduledDate} time={scheduledTime} onDate={setScheduledDate} onTime={setScheduledTime} /><label>Participant emails <small>one per line or comma-separated</small><textarea value={participantEmails} onChange={(event) => setParticipantEmails(event.target.value)} placeholder="person@company.com, another@company.com" /></label><p className="field-note">VaartaX schedules each reminder email for 30 minutes before the meeting.</p></> : null}<div className="security-callout"><ShieldCheck size={18} /><span><strong>Secure room link</strong><small>A high-entropy invite link will be created for participants.</small></span></div>{error ? <p className="form-error">{error}</p> : null}<button className="btn btn-primary full" disabled={submitting || (mode === "scheduled" && (!scheduledDate || !scheduledTime))}>{submitting ? <LoaderCircle className="spin" size={17} /> : <Video size={17} />}{submitting ? "Creating…" : mode === "instant" ? "Create and enter" : "Schedule meeting"}</button></form></Modal>;
}

function ScheduleDateTimeChart({ date, time, onDate, onTime, label = "Meeting" }: { date: string; time: string; onDate: (value: string) => void; onTime: (value: string) => void; label?: "Meeting" | "Deadline" }) {
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const year = month.getFullYear(); const monthIndex = month.getMonth(); const offset = new Date(year, monthIndex, 1).getDay(); const dayCount = new Date(year, monthIndex + 1, 0).getDate();
  const today = localDateValue(new Date());
  const days = Array.from({ length: 42 }, (_, index) => { const day = index - offset + 1; return day >= 1 && day <= dayCount ? day : null; });
  const selectedLabel = date ? new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${date}T12:00:00`)) : "Choose a date";
  const slots = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"];
  return <section className="schedule-chart"><div className="schedule-row"><div className="schedule-row-title"><CalendarDays size={17} /><span><strong>{label} date</strong><small>{selectedLabel}</small></span></div><div className="date-chart"><header><button type="button" className="vx-icon" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))} aria-label={`Previous ${label.toLowerCase()} month`}><ChevronLeft size={16} /></button><strong>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month)}</strong><button type="button" className="vx-icon" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))} aria-label={`Next ${label.toLowerCase()} month`}><ChevronRight size={16} /></button></header><div>{["S", "M", "T", "W", "T", "F", "S"].map((dayLabel, index) => <small key={`${dayLabel}-${index}`}>{dayLabel}</small>)}{days.map((day, index) => { const value = day ? `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : ""; const disabled = !day || value < today; return <button type="button" key={index} disabled={disabled} className={value === date ? "selected" : ""} onClick={() => onDate(value)}>{day ?? ""}</button>; })}</div></div><label className="custom-date">Enter date manually<input type="date" min={today} value={date} onChange={(event) => onDate(event.target.value)} /></label></div><div className="schedule-row time-row"><div className="schedule-row-title"><Clock3 size={17} /><span><strong>{label} time</strong><small>{time ? formatTimeChoice(time) : "Choose a time"}</small></span></div><div className="time-chart">{slots.map((slot) => <button type="button" key={slot} className={time === slot ? "selected" : ""} onClick={() => onTime(slot)}>{formatTimeChoice(slot)}</button>)}</div><label className="custom-time">Enter time manually<input type="time" value={time} onChange={(event) => onTime(event.target.value)} step="300" /></label></div></section>;
}

function MeetingCalendar({ meetings, onOpen }: { meetings: Meeting[]; onOpen: (meeting: Meeting) => void }) {
  const [cursor, setCursor] = useState(() => { const value = new Date(); return new Date(value.getFullYear(), value.getMonth(), 1); });
  const year = cursor.getFullYear(); const month = cursor.getMonth();
  const firstOffset = new Date(year, month, 1).getDay(); const days = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: 42 }, (_, index) => { const day = index - firstOffset + 1; return day >= 1 && day <= days ? day : null; });
  const scheduled = meetings.filter((meeting) => meeting.scheduledAt && meeting.status !== "ended");
  const onDate = (day: number) => scheduled.filter((meeting) => { const date = new Date(meeting.scheduledAt!); return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day; });
  return <section className="vx-panel meeting-calendar"><div className="calendar-head"><PanelHead icon={CalendarDays} title="Upcoming meetings" /><div><button className="vx-icon" onClick={() => setCursor(new Date(year, month - 1, 1))} aria-label="Previous month"><ChevronLeft size={17} /></button><strong>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(cursor)}</strong><button className="vx-icon" onClick={() => setCursor(new Date(year, month + 1, 1))} aria-label="Next month"><ChevronRight size={17} /></button></div></div><div className="calendar-legend"><span className="host"><i /> Hosting</span><span className="participant"><i /> Participating</span></div><div className="calendar-grid">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => <small className="weekday" key={label}>{label}</small>)}{cells.map((day, index) => <div className={`calendar-day ${day ? "" : "empty"}`} key={index}>{day ? <><b>{day}</b>{onDate(day).map((meeting) => <button className={meeting.role} key={meeting.id} onClick={() => onOpen(meeting)} title={`${meeting.title} · ${formatMeetingTime(meeting)}`}><i />{meeting.title}</button>)}</> : null}</div>)}</div></section>;
}

function UploadRecordingModal({ onClose, onComplete }: { onClose: () => void; onComplete: (message: string) => void }) {
  const [title, setTitle] = useState(""); const [platform, setPlatform] = useState("zoom"); const [file, setFile] = useState<File | null>(null); const [submitting, setSubmitting] = useState(false); const [error, setError] = useState("");
  const submit = async (event: FormEvent) => { event.preventDefault(); if (!file) return; setSubmitting(true); setError(""); try { const form = new FormData(); form.append("file", file); form.append("title", title); form.append("platform", platform); const response = await fetch("/api/recordings", { method: "POST", body: form }); const body = await response.json() as { counts?: { transcript: number; tasks: number; decisions: number }; warning?: string; error?: string }; if (!response.ok) throw new Error(body.error ?? "Recording upload failed"); onComplete(body.counts ? `AI created ${body.counts.transcript} transcript segments, ${body.counts.tasks} tasks and ${body.counts.decisions} decisions.` : body.warning ?? "Recording uploaded and queued for AI processing."); } catch (cause) { setError(cause instanceof Error ? cause.message : "Recording upload failed"); setSubmitting(false); } };
  return <Modal title="Upload a meeting recording" subtitle="VaartaX uses local Whisper and Ollama to create the transcript, tasks, and decisions automatically." onClose={onClose}><form className="create-form upload-form" onSubmit={submit}><label>Meeting title<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={140} placeholder="Defaults to the recording filename" /></label><label>Recording platform<select value={platform} onChange={(event) => setPlatform(event.target.value)}><option value="zoom">Zoom</option><option value="microsoft teams">Microsoft Teams</option><option value="google meet">Google Meet</option><option value="webex">Cisco Webex</option><option value="nic vc">NIC VC</option><option value="other">Other platform</option></select></label><label className="file-drop"><UploadCloud size={25} /><strong>{file ? file.name : "Choose an audio or video recording"}</strong><small>{file ? formatBytes(file.size) : "MP4, WebM, MP3, WAV, M4A and common formats · up to 100 MB"}</small><input type="file" accept="audio/*,video/*,.mp4,.webm,.mp3,.wav,.m4a,.mov" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required /></label>{error ? <p className="form-error">{error}</p> : null}<div className="security-callout"><Sparkles size={17} /><div><strong>Automatic AI processing</strong><small>The upload is stored privately, then local Whisper transcribes it and Ollama extracts only explicit tasks and confirmed decisions.</small></div></div><button className="btn btn-primary full" disabled={submitting || !file}>{submitting ? <><LoaderCircle className="spin" size={17} /> Uploading and processing…</> : <><UploadCloud size={17} /> Upload & process with AI</>}</button></form></Modal>;
}

function ShareModal({ result, onClose, onEnter, onToast }: { result: { meeting: Meeting; inviteUrl: string }; onClose: () => void; onEnter: () => void; onToast: (message: string) => void }) {
  const copy = async () => { await navigator.clipboard?.writeText(result.inviteUrl); onToast("Secure invite link copied"); };
  const copyCode = async () => { await navigator.clipboard?.writeText(result.meeting.roomCode); onToast("Meeting code copied"); };
  const subject = `Join my VaartaX meeting: ${result.meeting.title}`;
  const body = `You're invited to join "${result.meeting.title}" on VaartaX.\n\nJoin link: ${result.inviteUrl}\nMeeting code: ${result.meeting.roomCode}`;
  const mailtoHref = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const gmailHref = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return <Modal title={result.meeting.status === "live" ? "Your room is live" : "Meeting scheduled"} subtitle="Share this link with anyone you want in the meeting." onClose={onClose}><div className="share-room"><span className="room-ready-icon"><CheckCircle2 size={28} /></span><h3>{result.meeting.title}</h3><div className="room-code-row"><code>{result.meeting.roomCode}</code><button className="vx-icon" onClick={copyCode} aria-label="Copy meeting code"><Copy size={16} /></button></div><label>Public invite link<div><input readOnly value={result.inviteUrl} /><button className="vx-icon" onClick={copy}><Copy size={17} /></button></div></label><div className="invite-email-row"><a className="btn btn-glass" href={mailtoHref}><Mail size={16} /> Email invite</a><a className="btn btn-glass" href={gmailHref} target="_blank" rel="noreferrer"><Mail size={16} /> Open in Gmail</a></div><p><ShieldCheck size={15} /> Anyone with this unguessable link can join. Your dashboard remains account-protected.</p><button className="btn btn-primary full" onClick={onEnter}><Video size={17} /> Enter meeting room</button></div></Modal>;
}

function Modal({ title, subtitle, onClose, children, className = "" }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode; className?: string }) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", closeOnEscape); };
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className={`vx-modal ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header><div><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div><button className="vx-icon" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        {children}
      </section>
    </div>,
    document.body,
  );
}
function Stat({ icon: Icon, label, value, note, tone, onClick }: { icon: typeof Radio; label: string; value: string; note: string; tone: string; onClick: () => void }) { return <button className={`stat-tile vx-panel ${tone}`} onClick={onClick}><span><Icon size={20} /></span><div><small>{label}</small><strong>{value}</strong><p>{note}</p></div><ChevronRight size={17} /></button>; }
function PanelHead({ icon: Icon, title }: { icon: typeof Radio; title: string }) { return <div className="panel-head"><span><Icon size={18} /></span><h2>{title}</h2></div>; }
function Empty({ icon: Icon, title, text, action, onAction }: { icon: typeof Radio; title: string; text: string; action?: string; onAction?: () => void }) { return <div className="empty-state"><span><Icon size={24} /></span><h3>{title}</h3><p>{text}</p>{action && onAction ? <button className="btn btn-glass" onClick={onAction}>{action} <ArrowRight size={15} /></button> : null}</div>; }
function LoadingState() { return <div className="loading-state"><LoaderCircle className="spin" size={28} /><p>Opening your secure workspace…</p></div>; }
function ErrorState({ message, retry }: { message: string; retry: () => void }) { return <div className="loading-state error"><ShieldCheck size={28} /><h2>Workspace unavailable</h2><p>{message}</p><button className="btn btn-primary" onClick={retry}>Try again</button></div>; }
function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "VX"; }
function firstName(name: string) { return name.includes("@") ? "there" : name.split(/\s+/)[0] || "there"; }
function meetingTime(meeting: Meeting) { return new Date(meeting.scheduledAt ?? meeting.startedAt ?? meeting.createdAt).getTime(); }
function formatMeetingTime(meeting: Meeting) { const value = meeting.scheduledAt ?? meeting.startedAt ?? meeting.createdAt; return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)); }
function formatBytes(value: number) { if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`; return `${(value / (1024 * 1024)).toFixed(1)} MB`; }
function normalizeIdentity(value: string) { return value.trim().toLocaleLowerCase().replace(/\s+/g, " "); }
function isTaskAssignedToUser(task: Task, user: User) {
  const userEmail = normalizeIdentity(user.email);
  const taskEmail = normalizeIdentity(task.assigneeEmail ?? "");
  if (taskEmail) return taskEmail === userEmail;
  const userName = normalizeIdentity(user.displayName);
  const assignee = normalizeIdentity(task.assignee);
  const firstName = userName.split(" ")[0] ?? "";
  return Boolean(assignee && (assignee === userName || assignee === firstName));
}
function localDateValue(value: Date) { const offset = value.getTimezoneOffset() * 60_000; return new Date(value.getTime() - offset).toISOString().slice(0, 10); }
function formatTimeChoice(value: string) { const [hours, minutes] = value.split(":").map(Number); if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value; const suffix = hours >= 12 ? "PM" : "AM"; const hour = hours % 12 || 12; return `${hour}:${String(minutes).padStart(2, "0")} ${suffix}`; }
