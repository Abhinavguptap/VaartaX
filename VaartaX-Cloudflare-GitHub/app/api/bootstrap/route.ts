import { asc, desc, eq, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetingInvites, meetings, participants, recordings, tasks, users } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireActor();
    const db = getDb();
    const now = new Date().toISOString();

    await db.insert(users).values({
      email: actor.email,
      displayName: actor.displayName,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: users.email,
      set: { displayName: actor.displayName, updatedAt: now },
    });

    const [inviteRows, joinedRows] = await Promise.all([
      db.select({ meetingId: meetingInvites.meetingId }).from(meetingInvites).where(eq(meetingInvites.email, actor.email)),
      db.select({ meetingId: participants.meetingId }).from(participants).where(eq(participants.email, actor.email)),
    ]);
    const participantMeetingIds = [...new Set([...inviteRows, ...joinedRows].map((row) => row.meetingId))];
    const meetingWhere = participantMeetingIds.length
      ? or(eq(meetings.ownerEmail, actor.email), inArray(meetings.id, participantMeetingIds))
      : eq(meetings.ownerEmail, actor.email);

    const taskWhere = participantMeetingIds.length
      ? or(eq(tasks.ownerEmail, actor.email), eq(tasks.assigneeEmail, actor.email), inArray(tasks.meetingId, participantMeetingIds))
      : or(eq(tasks.ownerEmail, actor.email), eq(tasks.assigneeEmail, actor.email));

    const [meetingRows, taskCandidates, decisionRows, recordingRows] = await Promise.all([
      db.select().from(meetings).where(meetingWhere).orderBy(desc(meetings.createdAt)).limit(100),
      db.select().from(tasks).where(taskWhere).orderBy(asc(tasks.createdAt)).limit(200),
      db.select().from(decisions).where(eq(decisions.ownerEmail, actor.email)).orderBy(desc(decisions.createdAt)).limit(200),
      db.select().from(recordings).where(eq(recordings.ownerEmail, actor.email)).orderBy(desc(recordings.createdAt)).limit(100),
    ]);

    const actorName = normalizeIdentity(actor.displayName);
    const actorFirstName = actorName.split(" ")[0] ?? "";
    const actorEmail = normalizeIdentity(actor.email);
    const taskRows = taskCandidates.filter((task) => {
      const assigneeEmail = normalizeIdentity(task.assigneeEmail ?? "");
      if (assigneeEmail) return assigneeEmail === actorEmail;
      const assignee = normalizeIdentity(task.assignee);
      return Boolean(assignee && (assignee === actorName || assignee === actorFirstName));
    });

    return Response.json({
      actor,
      meetings: meetingRows.map((meeting) => ({ ...meeting, role: meeting.ownerEmail === actor.email ? "host" : "participant" })),
      tasks: taskRows,
      decisions: decisionRows,
      recordings: recordingRows.map(({ objectKey, ownerEmail, ...recording }) => { void objectKey; void ownerEmail; return recording; }),
    });
  } catch (error) {
    return routeError(error);
  }
}

function normalizeIdentity(value: string) {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}
