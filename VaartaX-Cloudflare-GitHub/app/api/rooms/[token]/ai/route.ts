import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainChunks, companyBrainDocumentMeetings, companyBrainDocumentUsers, companyBrainDocuments, passportOrganizationMembers, decisions, meetingChat, meetingInvites, meetings, participants, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { askMeetingAI } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const actor = await requireActor();
    const { token } = await context.params;
    const db = getDb();
    const [meeting] = await db.select({ id: meetings.id, ownerEmail: meetings.ownerEmail }).from(meetings).where(eq(meetings.inviteToken, token)).limit(1);
    if (!meeting) return Response.json({ error: "Meeting not found" }, { status: 404 });
    if (meeting.ownerEmail !== actor.email) {
      const [invited] = await db.select({ id: meetingInvites.id }).from(meetingInvites).where(and(eq(meetingInvites.meetingId, meeting.id), eq(meetingInvites.email, actor.email))).limit(1);
      const [joined] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.meetingId, meeting.id), eq(participants.email, actor.email))).limit(1);
      if (!invited && !joined) return Response.json({ error: "You do not have access to this private copilot history" }, { status: 403 });
    }
    const history = await db.select({ id: meetingChat.id, role: meetingChat.role, content: meetingChat.content, createdAt: meetingChat.createdAt })
      .from(meetingChat)
      .where(and(eq(meetingChat.meetingId, meeting.id), eq(meetingChat.ownerEmail, actor.email)))
      .orderBy(asc(meetingChat.createdAt))
      .limit(100);
    return Response.json({ messages: history });
  } catch (error) {
    return routeError(error);
  }
}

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
      extractedText: companyBrainChunks.content,
      documentId: companyBrainDocuments.id,
      ownerEmail: companyBrainDocuments.ownerEmail,
      organizationId: companyBrainDocuments.organizationId,
      visibility: companyBrainDocuments.visibility,
    }).from(companyBrainChunks)
      .innerJoin(companyBrainDocuments, eq(companyBrainChunks.documentId, companyBrainDocuments.id))
      .where(and(eq(companyBrainChunks.ownerEmail, meeting.ownerEmail), eq(companyBrainDocuments.ownerEmail, meeting.ownerEmail)))
      .limit(1200);
    const orgMemberships = await db.select({ organizationId: passportOrganizationMembers.organizationId })
      .from(passportOrganizationMembers)
      .where(and(eq(passportOrganizationMembers.email, actor.email), eq(passportOrganizationMembers.status, "active")));
    const orgIds = new Set(orgMemberships.map(row => row.organizationId));
    const selectedDocs = await db.select({ documentId: companyBrainDocumentUsers.documentId }).from(companyBrainDocumentUsers).where(eq(companyBrainDocumentUsers.userEmail, actor.email));
    const allowedMeetings = await db.select({ documentId: companyBrainDocumentMeetings.documentId }).from(companyBrainDocumentMeetings).where(eq(companyBrainDocumentMeetings.meetingId, meeting.id));
    const selectedDocIds = new Set(selectedDocs.map(row => row.documentId));
    const meetingDocIds = new Set(allowedMeetings.map(row => row.documentId));
    const authorisedKnowledge = knowledgeRows.filter(row =>
      row.ownerEmail === actor.email ||
      (row.visibility === "workspace" && Boolean(row.organizationId && orgIds.has(row.organizationId))) ||
      selectedDocIds.has(row.documentId) ||
      (row.visibility === "selected_meetings" && meetingDocIds.has(row.documentId))
    );
    const queryTerms = [...new Set(question.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 32);
    const rankedKnowledge = authorisedKnowledge
      .map((chunk) => {
        const lower = chunk.extractedText.toLocaleLowerCase();
        const matches = queryTerms.map((term) => {
          let count = 0;
          let offset = 0;
          while ((offset = lower.indexOf(term, offset)) !== -1 && count < 5) { count += 1; offset += term.length; }
          return { term, count };
        }).filter((item) => item.count > 0);
        const score = matches.reduce((total, item) => total + Math.min(item.count, 3) * Math.min(item.term.length, 12), 0);
        return { fileName: chunk.fileName, excerpt: chunk.extractedText.slice(0, 6500), score };
      })
      .filter((chunk) => chunk.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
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
