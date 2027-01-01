import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainDocuments, decisions, meetingChat, meetingInvites, meetings, participants, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { askMeetingAI } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const actor = await requireActor();
    const { token } = await context.params;
    const payload = (await request.json()) as { question?: string };
    const question = payload.question?.trim().slice(0, 800);
    if (!question) return Response.json({ error: "Question is required" }, { status: 400 });

    const db = getDb();
    const [meeting] = await db.select().from(meetings).where(eq(meetings.inviteToken, token)).limit(1);
    if (!meeting) return Response.json({ error: "Meeting not found" }, { status: 404 });
    if (meeting.ownerEmail !== actor.email) {
      const [invited] = await db.select({ id: meetingInvites.id }).from(meetingInvites).where(and(eq(meetingInvites.meetingId, meeting.id), eq(meetingInvites.email, actor.email))).limit(1);
      const [joined] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.meetingId, meeting.id), eq(participants.email, actor.email))).limit(1);
      if (!invited && !joined) return Response.json({ error: "You do not have access to this meeting chatbot" }, { status: 403 });
    }

    const [transcript, taskRows, decisionRows] = await Promise.all([
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id)).orderBy(asc(transcriptSegments.createdAt)).limit(200),
      db.select().from(tasks).where(eq(tasks.meetingId, meeting.id)).orderBy(asc(tasks.createdAt)).limit(100),
      db.select().from(decisions).where(eq(decisions.meetingId, meeting.id)).orderBy(asc(decisions.createdAt)).limit(100),
    ]);
    const participant = await db.select({ displayName: participants.displayName }).from(participants).where(and(eq(participants.meetingId, meeting.id), eq(participants.email, actor.email))).limit(1);
    // Company Brain retrieval is tenant-scoped to the meeting owner. Documents are
    // never searched across unrelated organisations.
    const knowledgeRows = await db.select({
      fileName: companyBrainDocuments.fileName,
      extractedText: companyBrainDocuments.extractedText,
    }).from(companyBrainDocuments)
      .where(eq(companyBrainDocuments.ownerEmail, meeting.ownerEmail))
      .orderBy(asc(companyBrainDocuments.createdAt))
      .limit(40);
    const queryTerms = question.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter((term) => term.length > 2);
    const rankedKnowledge = knowledgeRows
      .map((document) => {
        const text = document.extractedText.slice(0, 16000);
        const lower = text.toLowerCase();
        const score = queryTerms.reduce((total, term) => total + (lower.includes(term) ? 1 : 0), 0);
        return { fileName: document.fileName, excerpt: text.slice(0, 7000), score };
      })
      .filter((document) => document.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ fileName, excerpt }) => ({ fileName, excerpt }));
    const answer = await askMeetingAI({
      question,
      title: meeting.title,
      transcript,
      tasks: taskRows,
      decisions: decisionRows,
      companyKnowledge: rankedKnowledge,
      participantName: participant[0]?.displayName ?? actor.displayName,
    });
    await db.insert(meetingChat).values([
      { id: crypto.randomUUID(), meetingId: meeting.id, ownerEmail: actor.email, role: "user", content: question },
      { id: crypto.randomUUID(), meetingId: meeting.id, ownerEmail: actor.email, role: "assistant", content: answer },
    ]);
    return Response.json({ answer });
  } catch (error) {
    return routeError(error);
  }
}
