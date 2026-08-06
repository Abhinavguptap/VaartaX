import { and, asc, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetings, participants, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { sendTaskEmail } from "@/lib/email";
import { extractMeetingUpdates } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

const MIN_AUTOMATION_CONFIDENCE = 0.78;

export async function POST(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const actor = await requireActor();
    const { token } = await context.params;
    const db = getDb();
    const [meeting] = await db.select().from(meetings).where(and(eq(meetings.inviteToken, token), eq(meetings.ownerEmail, actor.email))).limit(1);
    if (!meeting) return Response.json({ error: "Only the meeting owner can run AI automation" }, { status: 403 });

    const [{ segmentCount }] = await db.select({ segmentCount: count() }).from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id));
    if (segmentCount <= meeting.aiProcessedSegmentCount) {
      return Response.json({ createdTasks: [], createdDecisions: [], processedCount: segmentCount });
    }

    const [recentTranscript, participantRows, taskRows, decisionRows] = await Promise.all([
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id)).orderBy(desc(transcriptSegments.createdAt)).limit(220),
      db.select().from(participants).where(eq(participants.meetingId, meeting.id)).orderBy(asc(participants.joinedAt)).limit(100),
      db.select().from(tasks).where(eq(tasks.meetingId, meeting.id)).orderBy(asc(tasks.createdAt)).limit(200),
      db.select().from(decisions).where(eq(decisions.meetingId, meeting.id)).orderBy(asc(decisions.createdAt)).limit(200),
    ]);
    const transcript = recentTranscript.reverse();
    const extracted = await extractMeetingUpdates({
      title: meeting.title,
      transcript,
      participants: participantRows.map((participant) => ({ displayName: participant.displayName, email: participant.email })),
      existingTasks: taskRows,
      existingDecisions: decisionRows,
    });

    const taskKeys = new Set(taskRows.map((task) => normalize(task.title)));
    const decisionKeys = new Set(decisionRows.map((decision) => normalize(decision.title)));
    const createdTasks: Array<typeof tasks.$inferSelect> = [];
    const createdDecisions: Array<typeof decisions.$inferSelect> = [];
    const now = new Date().toISOString();

    for (const candidate of extracted.tasks) {
      const title = clean(candidate.title, 300);
      const matchedAssignee = resolveAssignee(candidate.assignee, participantRows);
      const assignee = matchedAssignee?.displayName ?? "";
      const key = normalize(title);
      if (!title || !assignee || !evidenceSupported(candidate.evidence, transcript) || candidate.confidence < MIN_AUTOMATION_CONFIDENCE || taskKeys.has(key)) continue;
      taskKeys.add(key);
      const assigneeEmail = matchedAssignee?.email ?? null;
      const proposedDeadline = clean(candidate.deadline, 80) || null;
      const deadline = proposedDeadline && transcript.some((segment) => normalize(segment.content).includes(normalize(proposedDeadline))) ? proposedDeadline : null;
      const taskId = crypto.randomUUID();
      const [task] = await db.insert(tasks).values({
        id: taskId,
        meetingId: meeting.id,
        ownerEmail: meeting.ownerEmail,
        title,
        assignee,
        assigneeEmail,
        deadline,
        priority: "normal",
        status: "open",
        createdByName: "VaartaX AI",
        sourceTimestamp: "AI live",
        emailStatus: assigneeEmail ? "pending" : "not_requested",
      }).returning();

      let emailStatus = task.emailStatus;
      if (assigneeEmail) {
        emailStatus = await sendTaskEmail({
          to: assigneeEmail,
          assignee,
          task: title,
          deadline: task.deadline,
          meetingTitle: meeting.title,
          createdBy: "VaartaX AI",
        });
        await db.update(tasks).set({ emailStatus, updatedAt: now }).where(eq(tasks.id, taskId));
      }
      createdTasks.push({ ...task, emailStatus });
    }

    for (const candidate of extracted.decisions) {
      const title = clean(candidate.title, 400);
      const owner = clean(candidate.owner, 80) || "Meeting participants";
      const key = normalize(title);
      if (!title || !evidenceSupported(candidate.evidence, transcript) || candidate.confidence < MIN_AUTOMATION_CONFIDENCE || decisionKeys.has(key)) continue;
      decisionKeys.add(key);
      const [decision] = await db.insert(decisions).values({
        id: crypto.randomUUID(),
        meetingId: meeting.id,
        ownerEmail: meeting.ownerEmail,
        title,
        decisionOwner: owner,
        createdByName: "VaartaX AI",
        sourceTimestamp: "AI live",
      }).returning();
      createdDecisions.push(decision);
    }

    await db.update(meetings).set({ aiProcessedSegmentCount: segmentCount, updatedAt: now }).where(eq(meetings.id, meeting.id));
    return Response.json({ createdTasks, createdDecisions, processedCount: segmentCount });
  } catch (error) {
    return routeError(error);
  }
}

function resolveAssignee(assignee: string, participantRows: Array<typeof participants.$inferSelect>) {
  const wanted = normalize(assignee);
  const exact = participantRows.filter((participant) => normalize(participant.displayName) === wanted);
  if (exact.length === 1) return exact[0];
  const firstNameMatches = participantRows.filter((participant) => normalize(participant.displayName).split(" ")[0] === wanted);
  return firstNameMatches.length === 1 ? firstNameMatches[0] : null;
}

function evidenceSupported(evidence: string, transcript: Array<{ content: string }>) {
  const normalizedEvidence = normalize(clean(evidence, 500));
  if (!normalizedEvidence) return false;
  const evidenceWords = new Set(normalizedEvidence.split(" ").filter((word) => word.length > 2));
  const evidenceWindows = transcript.flatMap((_, index) => [1, 2, 3].map((size) => transcript.slice(index, index + size).map((segment) => segment.content).join(" ")));
  return evidenceWindows.some((content) => {
    const normalizedSegment = normalize(content);
    if (normalizedSegment.includes(normalizedEvidence) || normalizedEvidence.includes(normalizedSegment)) return true;
    const segmentWords = new Set(normalizedSegment.split(" ").filter((word) => word.length > 2));
    const overlap = [...evidenceWords].filter((word) => segmentWords.has(word)).length;
    return evidenceWords.size > 0 && overlap / evidenceWords.size >= 0.6;
  });
}

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
