import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetingInvites, meetingSignals, meetings, participants, tasks } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { sendTaskEmail } from "@/lib/email";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const access = await meetingAccess(id, actor.email);
    if (!access) return Response.json({ error: "This meeting is not available to your account" }, { status: 404 });

    const db = getDb();
    const [taskRows, decisionRows] = await Promise.all([
      db.select().from(tasks).where(eq(tasks.meetingId, id)).orderBy(asc(tasks.createdAt)).limit(250),
      db.select().from(decisions).where(eq(decisions.meetingId, id)).orderBy(asc(decisions.createdAt)).limit(250),
    ]);
    const isOutcomeManager = await actorIsOutcomeManager(id, actor.email);
    const isHost = access.meeting.ownerEmail.toLowerCase() === actor.email.toLowerCase();
    const participantTasks = taskRows.filter((task) => isAssignedTo(task, actor));

    return Response.json({
      meeting: {
        id: access.meeting.id,
        inviteToken: access.meeting.inviteToken,
        startedAt: access.meeting.startedAt,
        title: access.meeting.title,
      },
      viewer: { displayName: actor.displayName, email: actor.email, isHost, isOutcomeManager, canManageOutcomes: isHost || isOutcomeManager },
      tasks: (isHost || isOutcomeManager ? taskRows : participantTasks).map(publicTask),
      participantTasks: participantTasks.map(publicTask),
      decisions: decisionRows.map(publicDecision),
    });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const access = await meetingAccess(id, actor.email);
    if (!access) return Response.json({ error: "This meeting is not available to your account" }, { status: 404 });
    if (Number(request.headers.get("content-length") ?? 0) > 32 * 1024) return Response.json({ error: "Request is too large" }, { status: 413 });

    const isHost = access.meeting.ownerEmail.toLowerCase() === actor.email.toLowerCase();
    const canManage = isHost || await actorIsOutcomeManager(id, actor.email);
    if (!canManage) return Response.json({ error: "Only the host or current Outcome Manager can create meeting tasks" }, { status: 403 });

    const payload = await request.json() as Record<string, unknown>;
    const title = clean(payload.title, 300);
    const assignee = clean(payload.assignee, 80);
    const assigneeEmail = optionalEmail(payload.assigneeEmail);
    const deadline = clean(payload.deadline, 100) || null;
    if (!title) return Response.json({ error: "Task title is required" }, { status: 400 });
    if (!assignee) return Response.json({ error: "Choose an owner for the new task" }, { status: 400 });
    if (assigneeEmail === "invalid") return Response.json({ error: "Enter a valid assignee email" }, { status: 400 });

    const db = getDb();
    const existing = await db.select({ id: tasks.id, title: tasks.title, status: tasks.status }).from(tasks).where(eq(tasks.meetingId, id)).limit(250);
    const duplicate = existing.find((task) => task.status !== "dismissed" && normalize(task.title) === normalize(title));
    if (duplicate) return Response.json({ error: "This task already exists in the meeting" }, { status: 409 });

    const now = new Date().toISOString();
    const taskId = crypto.randomUUID();
    const [created] = await db.insert(tasks).values({
      id: taskId,
      meetingId: id,
      ownerEmail: access.meeting.ownerEmail,
      title,
      assignee,
      assigneeEmail: assigneeEmail || null,
      deadline,
      priority: "normal",
      status: "pending_acceptance",
      createdByName: actor.displayName,
      sourceTimestamp: null,
      emailStatus: assigneeEmail ? "pending" : "not_requested",
      createdAt: now,
      updatedAt: now,
    }).returning();

    let emailStatus = created.emailStatus;
    if (assigneeEmail) {
      emailStatus = await sendTaskEmail({ to: assigneeEmail, assignee, task: title, deadline, meetingTitle: access.meeting.title, createdBy: actor.displayName });
      await db.update(tasks).set({ emailStatus, updatedAt: now }).where(eq(tasks.id, taskId));
    }
    return Response.json({ task: publicTask({ ...created, emailStatus }) }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const access = await meetingAccess(id, actor.email);
    if (!access) return Response.json({ error: "This meeting is not available to your account" }, { status: 404 });
    if (Number(request.headers.get("content-length") ?? 0) > 32 * 1024) return Response.json({ error: "Request is too large" }, { status: 413 });

    const payload = await request.json() as Record<string, unknown>;
    const action = clean(payload.action, 40);
    const taskId = clean(payload.taskId, 80);
    const db = getDb();
    const [task] = taskId ? await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.meetingId, id))).limit(1) : [];
    if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
    const now = new Date().toISOString();

    if (action === "task_response") {
      if (!isAssignedTo(task, actor)) return Response.json({ error: "Only the assigned participant can respond to this task" }, { status: 403 });
      const response = clean(payload.response, 30);
      if (!["accepted", "changes_requested", "declined"].includes(response)) return Response.json({ error: "Choose a valid response" }, { status: 400 });
      const [updated] = await db.update(tasks).set({ status: response, updatedAt: now }).where(eq(tasks.id, task.id)).returning();
      return Response.json({ task: publicTask(updated) });
    }

    const isHost = access.meeting.ownerEmail.toLowerCase() === actor.email.toLowerCase();
    const canManage = isHost || await actorIsOutcomeManager(id, actor.email);
    if (!canManage) return Response.json({ error: "Only the host or current Outcome Manager can manage meeting actions" }, { status: 403 });

    if (action === "dismiss_task") {
      const [updated] = await db.update(tasks).set({ status: "dismissed", updatedAt: now }).where(eq(tasks.id, task.id)).returning();
      return Response.json({ task: publicTask(updated) });
    }

    if (action !== "edit_task" && action !== "resend_task") return Response.json({ error: "Unsupported task action" }, { status: 400 });
    const title = action === "edit_task" ? clean(payload.title, 300) : task.title;
    const assignee = action === "edit_task" ? clean(payload.assignee, 80) : task.assignee;
    const assigneeEmail = action === "edit_task" ? optionalEmail(payload.assigneeEmail) : task.assigneeEmail;
    const deadline = action === "edit_task" ? clean(payload.deadline, 100) || null : task.deadline;
    if (!title) return Response.json({ error: "Task title is required" }, { status: 400 });
    if (assigneeEmail === "invalid") return Response.json({ error: "Enter a valid assignee email" }, { status: 400 });
    if (assigneeEmail && !assignee) return Response.json({ error: "Assignee name is required when an email is provided" }, { status: 400 });

    const nextStatus = assignee ? "pending_acceptance" : "suggested";
    const [updated] = await db.update(tasks).set({
      title,
      assignee,
      assigneeEmail: assigneeEmail || null,
      deadline,
      status: nextStatus,
      emailStatus: assigneeEmail ? "pending" : "not_requested",
      updatedAt: now,
    }).where(eq(tasks.id, task.id)).returning();

    let emailStatus = updated.emailStatus;
    if (assigneeEmail) {
      emailStatus = await sendTaskEmail({
        to: assigneeEmail,
        assignee,
        task: title,
        deadline,
        meetingTitle: access.meeting.title,
        createdBy: actor.displayName,
      });
      await db.update(tasks).set({ emailStatus, updatedAt: now }).where(eq(tasks.id, task.id));
    }
    return Response.json({ task: publicTask({ ...updated, emailStatus }) });
  } catch (error) {
    return routeError(error);
  }
}

async function meetingAccess(meetingId: string, email: string) {
  const db = getDb();
  const [meeting] = await db.select().from(meetings).where(eq(meetings.id, meetingId)).limit(1);
  if (!meeting) return null;
  if (meeting.ownerEmail.toLowerCase() === email.toLowerCase()) return { meeting };
  const [invite] = await db.select({ id: meetingInvites.id }).from(meetingInvites).where(and(eq(meetingInvites.meetingId, meetingId), eq(meetingInvites.email, email))).limit(1);
  const [participant] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.meetingId, meetingId), eq(participants.email, email))).limit(1);
  return invite || participant ? { meeting } : null;
}

async function actorIsOutcomeManager(meetingId: string, email: string) {
  const db = getDb();
  const [signal] = await db.select({ signalType: meetingSignals.signalType, payload: meetingSignals.payload }).from(meetingSignals).where(and(eq(meetingSignals.meetingId, meetingId), eq(meetingSignals.toParticipantId, "room_outcome_manager"))).orderBy(desc(meetingSignals.createdAt)).limit(1);
  if (!signal || signal.signalType !== "outcome_manager_assigned") return false;
  let claim: { participantId?: string; email?: string } = {};
  try { claim = JSON.parse(signal.payload) as typeof claim; } catch { return false; }
  if (claim.email) return claim.email.toLowerCase() === email.toLowerCase();
  if (!claim.participantId) return false;
  const [participant] = await db.select({ email: participants.email }).from(participants).where(and(eq(participants.id, claim.participantId), eq(participants.meetingId, meetingId))).limit(1);
  return participant?.email?.toLowerCase() === email.toLowerCase();
}

function isAssignedTo(task: typeof tasks.$inferSelect, actor: { email: string; displayName: string }) {
  if (task.assigneeEmail) return task.assigneeEmail.toLowerCase() === actor.email.toLowerCase();
  return normalize(task.assignee) === normalize(actor.displayName);
}

function publicTask({ ownerEmail, ...task }: typeof tasks.$inferSelect) { void ownerEmail; return task; }
function publicDecision({ ownerEmail, ...decision }: typeof decisions.$inferSelect) { void ownerEmail; return decision; }
function clean(value: unknown, max: number) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
function normalize(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function optionalEmail(value: unknown) {
  const email = clean(value, 254).toLowerCase();
  if (!email) return "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "invalid";
}
