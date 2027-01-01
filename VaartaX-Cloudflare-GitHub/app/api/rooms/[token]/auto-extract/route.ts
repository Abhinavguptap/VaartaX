import { and, asc, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetings, participants, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { sendTaskEmail } from "@/lib/email";
import { extractMeetingUpdates } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

const MIN_AUTOMATION_CONFIDENCE = 0.68;
const MIN_SUGGESTION_CONFIDENCE = 0.38;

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
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id)).orderBy(desc(transcriptSegments.createdAt)).limit(64),
      db.select().from(participants).where(eq(participants.meetingId, meeting.id)).orderBy(asc(participants.joinedAt)).limit(100),
      db.select().from(tasks).where(eq(tasks.meetingId, meeting.id)).orderBy(asc(tasks.createdAt)).limit(100),
      db.select().from(decisions).where(eq(decisions.meetingId, meeting.id)).orderBy(asc(decisions.createdAt)).limit(100),
    ]);
    const newSegmentCount = Math.max(1, segmentCount - meeting.aiProcessedSegmentCount);
    const transcript = recentTranscript.reverse().slice(-Math.min(64, newSegmentCount + 8));
    const extracted = await extractMeetingUpdates({
      title: meeting.title,
      transcript,
      participants: participantRows.map((participant) => ({ displayName: participant.displayName, email: participant.email })),
      existingTasks: taskRows,
      existingDecisions: decisionRows,
    });

    const taskTitles = taskRows.map((task) => task.title);
    const decisionTitles = decisionRows.map((decision) => decision.title);
    const createdTasks: Array<typeof tasks.$inferSelect> = [];
    const createdDecisions: Array<typeof decisions.$inferSelect> = [];
    const now = new Date().toISOString();

    for (const candidate of extracted.tasks) {
      const title = clean(candidate.title, 300);
      const evidenceSegment = matchingEvidenceSegment(candidate.evidence, transcript);
      const matchedAssignee = resolveAssignee(candidate.assignee, participantRows) ?? (evidenceSegment ? resolveAssignee(evidenceSegment.speakerName, participantRows) : null);
      const assignee = matchedAssignee?.displayName ?? "Unassigned";
      if (!title || !evidenceSegment || candidate.confidence < MIN_SUGGESTION_CONFIDENCE || isNearDuplicate(title, taskTitles)) continue;
      taskTitles.push(title);
      const assigneeEmail = matchedAssignee?.email ?? null;
      const proposedDeadline = clean(candidate.deadline, 80) || null;
      const deadline = proposedDeadline && transcript.some((segment) => normalize(segment.content).includes(normalize(proposedDeadline))) ? proposedDeadline : null;
      const readyForAcceptance = Boolean(matchedAssignee && candidate.confidence >= MIN_AUTOMATION_CONFIDENCE);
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
        status: readyForAcceptance ? "pending_acceptance" : "suggested",
        createdByName: "VaartaX AI",
        sourceTimestamp: evidenceSegment.createdAt,
        emailStatus: readyForAcceptance && assigneeEmail ? "pending" : "not_requested",
      }).returning();

      let emailStatus = task.emailStatus;
      if (readyForAcceptance && assigneeEmail) {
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
      const evidenceSegment = matchingEvidenceSegment(candidate.evidence, transcript);
      if (!title || !evidenceSegment || candidate.confidence < 0.48 || isNearDuplicate(title, decisionTitles)) continue;
      decisionTitles.push(title);
      const [decision] = await db.insert(decisions).values({
        id: crypto.randomUUID(),
        meetingId: meeting.id,
        ownerEmail: meeting.ownerEmail,
        title,
        decisionOwner: owner,
        createdByName: "VaartaX AI",
        sourceTimestamp: evidenceSegment.createdAt,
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

type EvidenceSegment = { content: string; createdAt: string };

function matchingEvidenceSegment(evidence: string, transcript: EvidenceSegment[]): EvidenceSegment | null {
  const normalizedEvidence = normalize(clean(evidence, 500));
  if (!normalizedEvidence) return null;
  const evidenceWords = new Set(normalizedEvidence.split(" ").filter((word) => word.length > 2));
  let bestSegment: EvidenceSegment | null = null;
  let bestScore = 0;
  for (let index = 0; index < transcript.length; index += 1) {
    for (const size of [1, 2, 3]) {
      const content = transcript.slice(index, index + size).map((row) => row.content).join(" ");
      const normalizedSegment = normalize(content);
      const segmentWords = new Set(normalizedSegment.split(" ").filter((word) => word.length > 2));
      const overlap = [...evidenceWords].filter((word) => segmentWords.has(word)).length;
      const score = normalizedSegment.includes(normalizedEvidence) || normalizedEvidence.includes(normalizedSegment) ? 1 : evidenceWords.size ? overlap / evidenceWords.size : 0;
      if (score >= 0.35 && score > bestScore) {
        bestSegment = transcript[index];
        bestScore = score;
      }
    }
  }
  return bestSegment;
}

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function normalize(value: string) {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function isNearDuplicate(candidate: string, existing: string[]) {
  const candidateWords = meaningfulWords(candidate);
  if (!candidateWords.size) return false;
  return existing.some((title) => {
    const existingWords = meaningfulWords(title);
    if (!existingWords.size) return false;
    const overlap = [...candidateWords].filter((word) => existingWords.has(word)).length;
    const union = new Set([...candidateWords, ...existingWords]).size;
    const jaccard = overlap / union;
    const containment = overlap / Math.min(candidateWords.size, existingWords.size);
    return jaccard >= 0.62 || containment >= 0.78;
  });
}

function meaningfulWords(value: string) {
  const ignored = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "the", "to", "with", "will"]);
  return new Set(normalize(value).split(" ").filter((word) => word.length > 1 && !ignored.has(word)));
}
