import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetingChat, meetings, tasks, transcriptSegments } from "@/db/schema";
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
    const [meeting] = await db.select().from(meetings).where(and(eq(meetings.inviteToken, token), eq(meetings.ownerEmail, actor.email))).limit(1);
    if (!meeting) return Response.json({ error: "Only the meeting owner can use the AI chatbot" }, { status: 403 });

    const [transcript, taskRows, decisionRows] = await Promise.all([
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, meeting.id)).orderBy(asc(transcriptSegments.createdAt)).limit(200),
      db.select().from(tasks).where(eq(tasks.meetingId, meeting.id)).orderBy(asc(tasks.createdAt)).limit(100),
      db.select().from(decisions).where(eq(decisions.meetingId, meeting.id)).orderBy(asc(decisions.createdAt)).limit(100),
    ]);
    const answer = await askMeetingAI({ question, title: meeting.title, transcript, tasks: taskRows, decisions: decisionRows });
    await db.insert(meetingChat).values([
      { id: crypto.randomUUID(), meetingId: meeting.id, ownerEmail: actor.email, role: "user", content: question },
      { id: crypto.randomUUID(), meetingId: meeting.id, ownerEmail: actor.email, role: "assistant", content: answer },
    ]);
    return Response.json({ answer });
  } catch (error) {
    return routeError(error);
  }
}
