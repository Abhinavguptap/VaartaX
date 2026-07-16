import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetings, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { askMeetingAI } from "@/lib/openai";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const payload = (await request.json()) as { query?: string; meetingId?: string };
    const query = payload.query?.trim().slice(0, 800);
    if (!query) return Response.json({ error: "Question is required" }, { status: 400 });

    const db = getDb();
    const ownedMeetings = await db.select().from(meetings).where(eq(meetings.ownerEmail, actor.email)).orderBy(desc(meetings.createdAt)).limit(30);
    const selected = payload.meetingId ? ownedMeetings.find((meeting) => meeting.id === payload.meetingId) : ownedMeetings[0];
    if (!selected) return Response.json({ error: "Create a meeting before asking the chatbot" }, { status: 404 });

    const [transcript, taskRows, decisionRows] = await Promise.all([
      db.select().from(transcriptSegments).where(eq(transcriptSegments.meetingId, selected.id)).orderBy(desc(transcriptSegments.createdAt)).limit(160),
      db.select().from(tasks).where(eq(tasks.meetingId, selected.id)).orderBy(desc(tasks.createdAt)).limit(80),
      db.select().from(decisions).where(eq(decisions.meetingId, selected.id)).orderBy(desc(decisions.createdAt)).limit(80),
    ]);
    const answer = await askMeetingAI({ question: query, title: selected.title, transcript: transcript.reverse(), tasks: taskRows, decisions: decisionRows });
    return Response.json({ answer, source: { label: selected.title, timestamp: "Live record" } });
  } catch (error) {
    return routeError(error);
  }
}
