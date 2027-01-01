import { and, asc, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetings, meetingTranscriptEmbeddings, participants, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { sendTaskEmail } from "@/lib/email";
import { cosineSimilarity, embedMeetingText, extractMeetingUpdates } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

const MIN_AUTOMATION_CONFIDENCE = 0.78;
const MIN_SUGGESTION_CONFIDENCE = 0.62;
const MIN_DECISION_CONFIDENCE = 0.72;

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

    // Embed only transcript segments not yet indexed. D1 stores the vectors so
    // later extraction batches can retrieve related context across the meeting.
    let semanticTranscript = transcript;
    try {
      const indexedRows = await db.select({ segmentId: meetingTranscriptEmbeddings.segmentId })
        .from(meetingTranscriptEmbeddings)
        .where(eq(meetingTranscriptEmbeddings.meetingId, meeting.id));
      const indexedIds = new Set(indexedRows.map((row) => row.segmentId));
      const unindexed = transcript.filter((segment) => !indexedIds.has(segment.id));
      if (unindexed.length) {
        const vectors = await embedMeetingText(unindexed.map((segment) => segment.content));
        for (let index = 0; index < unindexed.length; index += 1) {
          const segment = unindexed[index];
          await db.insert(meetingTranscriptEmbeddings).values({
            segmentId: segment.id,
            meetingId: meeting.id,
            ownerEmail: meeting.ownerEmail,
            speakerName: segment.speakerName,
            content: segment.content,
            embeddingJson: JSON.stringify(vectors[index]),
          }).onConflictDoNothing();
        }
      }
      const stored = await db.select().from(meetingTranscriptEmbeddings)
        .where(eq(meetingTranscriptEmbeddings.meetingId, meeting.id))
        .orderBy(desc(meetingTranscriptEmbeddings.createdAt)).limit(240);
      const latestVector = (await embedMeetingText([transcript.slice(-1)[0]?.content ?? ""]))[0];
      if (latestVector && stored.length) {
        const ranked = stored.map((row) => {
          let vector: number[] = [];
          try { vector = JSON.parse(row.embeddingJson) as number[]; } catch { vector = []; }
          return { row, score: cosineSimilarity(latestVector, vector) };
        }).filter((item) => item.score >= 0.48)
          .sort((a, b) => b.score - a.score).slice(0, 24);
        const byId = new Map(transcript.map((segment) => [segment.id, segment]));
        for (const item of ranked) {
          if (!byId.has(item.row.segmentId)) {
            byId.set(item.row.segmentId, {
              id: item.row.segmentId,
              meetingId: item.row.meetingId,
              participantId: "",
              speakerName: item.row.speakerName,
              content: item.row.content,
              isFinal: true,
              createdAt: item.row.createdAt,
            });
          }
        }
        semanticTranscript = [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-64);
      }
    } catch (error) {
      console.error("Semantic meeting retrieval unavailable; using recent transcript context:", error);
    }

    // Deterministic extraction must not depend on the LLM being available.
    const explicit = extractExplicitOutcomes(transcript, participantRows);
    let extracted: Awaited<ReturnType<typeof extractMeetingUpdates>> = { tasks: [], decisions: [] };
    let semanticExtractionSucceeded = false;
    try {
      extracted = await extractMeetingUpdates({
        title: meeting.title,
        transcript: semanticTranscript,
        participants: participantRows.map((participant) => ({ displayName: participant.displayName, email: participant.email })),
        existingTasks: taskRows,
        existingDecisions: decisionRows,
      });
      semanticExtractionSucceeded = true;
    } catch (error) {
      console.error("AI semantic extraction failed; using explicit command extraction:", error);
    }
    extracted.tasks = [...explicit.tasks, ...extracted.tasks];
    extracted.decisions = [...explicit.decisions, ...extracted.decisions];

    const taskTitles = taskRows.map((task) => task.title);
    const decisionTitles = decisionRows.map((decision) => decision.title);
    const createdTasks: Array<typeof tasks.$inferSelect> = [];
    const createdDecisions: Array<typeof decisions.$inferSelect> = [];
    const now = new Date().toISOString();

    for (const candidate of extracted.tasks) {
      const title = clean(candidate.title, 300);
      const evidenceText = clean(candidate.evidence, 1000);
      if (isDecisionStatement(evidenceText) || extracted.decisions.some((decision) => substantiallySameOutcome(title, decision.title))) continue;
      const evidenceSegment = matchingEvidenceSegment(candidate.evidence, semanticTranscript)
        ?? semanticTranscript.find((segment) => normalize(segment.content) === normalize(candidate.evidence))
        ?? semanticTranscript.find((segment) => normalize(segment.content).includes(normalize(title)) || normalize(title).includes(normalize(segment.content)));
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
      if (candidate.confidence < MIN_DECISION_CONFIDENCE || !isDecisionStatement(candidate.evidence)) continue;
      const evidenceSegment = matchingEvidenceSegment(candidate.evidence, semanticTranscript)
        ?? semanticTranscript.find((segment) => normalize(segment.content) === normalize(candidate.evidence))
        ?? semanticTranscript.find((segment) => normalize(segment.content).includes(normalize(title)) || normalize(title).includes(normalize(segment.content)));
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

    // Keep the batch pending if both semantic and deterministic extraction failed.
    if (semanticExtractionSucceeded || explicit.tasks.length > 0 || explicit.decisions.length > 0) {
      await db.update(meetings).set({ aiProcessedSegmentCount: segmentCount, updatedAt: now }).where(eq(meetings.id, meeting.id));
    } else {
      return Response.json({ error: "Meeting outcome extraction is temporarily unavailable; this transcript batch will be retried.", code: "EXTRACTION_RETRY" }, { status: 503 });
    }
    return Response.json({ createdTasks, createdDecisions, processedCount: segmentCount });
  } catch (error) {
    return routeError(error);
  }
}

function extractExplicitOutcomes(
  transcript: Array<{ speakerName: string; content: string; createdAt: string }>,
  participantRows: Array<typeof participants.$inferSelect>,
) {
  const tasks: Array<{ title: string; assignee: string; assigneeEmail: string | null; deadline: string | null; confidence: number; evidence: string }> = [];
  const decisions: Array<{ title: string; owner: string; confidence: number; evidence: string }> = [];
  for (const segment of transcript) {
    const evidence = clean(segment.content, 2000);
    const speaker = participantRows.find((person) => normalize(person.displayName) === normalize(segment.speakerName));
    const taskPatterns = [
      /\b(?:please\s+)?(?:create|add|make|record)\s+(?:a\s+)?(?:new\s+)?task\s+(?:for\s+me\s+)?(?:to\s+)?(.+)/i,
      /\b(?:i will|i'll|i am going to|i'm going to|let me)\s+(.+)/i,
      /\b(?:remind me to|my action item is to|i am responsible for)\s+(.+)/i,
    ];
    for (const pattern of taskPatterns) {
      if (isDecisionStatement(evidence)) break;
      const match = evidence.match(pattern);
      const title = clean(match?.[1], 300).replace(/[.!?]+$/, "");
      if (title.length >= 8) {
        tasks.push({ title, assignee: speaker?.displayName ?? segment.speakerName, assigneeEmail: speaker?.email ?? null, deadline: null, confidence: 0.99, evidence });
        break;
      }
    }
    const match = evidence.match(/\b(?:we have decided to|we decided to|we agreed to|we've agreed to|we have agreed that|we agreed that|the decision is to|the decision is|let's go with|we'll go with|we will use|we'll use|we selected|we choose|we chose|approved|confirmed that)\s+(.+)/i);
    const title = clean(match?.[1], 400).replace(/[.!?]+$/, "");
    if (title.length >= 6) decisions.push({ title, owner: segment.speakerName, confidence: 0.98, evidence });
  }
  return { tasks, decisions };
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
      if (score >= 0.65 && score > bestScore) {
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

function isDecisionStatement(value: string) {
  return /\\b(?:we(?:'ve| have)?\\s+(?:decided|agreed|approved|selected|confirmed)|the decision is|let's go with|we(?:'ll| will) use|we chose|we choose|approved that|confirmed that)\\b/i.test(value);
}

function substantiallySameOutcome(left: string, right: string) {
  const a = meaningfulWords(left), b = meaningfulWords(right);
  if (!a.size || !b.size) return false;
  const overlap = [...a].filter((word) => b.has(word)).length;
  return overlap / Math.min(a.size, b.size) >= 0.8;
}

function meaningfulWords(value: string) {
  const ignored = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "the", "to", "with", "will"]);
  return new Set(normalize(value).split(" ").filter((word) => word.length > 1 && !ignored.has(word)));
}
