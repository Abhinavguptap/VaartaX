import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetingInvites, meetings, participants, recordings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const db = getDb();
    const [recording] = await db.select().from(recordings).where(eq(recordings.id, id)).limit(1);
    if (!recording?.meetingId) return Response.json({ error: "Recording not found" }, { status: 404 });
    const [meeting] = await db.select().from(meetings).where(eq(meetings.id, recording.meetingId)).limit(1);
    if (!meeting) return Response.json({ error: "Meeting not found" }, { status: 404 });

    if (meeting.ownerEmail.toLowerCase() !== actor.email.toLowerCase()) {
      const [invited] = await db.select({ id: meetingInvites.id }).from(meetingInvites).where(and(eq(meetingInvites.meetingId, meeting.id), eq(meetingInvites.email, actor.email))).limit(1);
      const [joined] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.meetingId, meeting.id), eq(participants.email, actor.email))).limit(1);
      if (!invited && !joined) return Response.json({ error: "You do not have access to this recording" }, { status: 403 });
    }

    const bucket = getRuntimeEnv().BUCKET;
    if (!bucket) return Response.json({ error: "Recording storage is unavailable" }, { status: 503 });
    const metadata = await bucket.head(recording.objectKey);
    if (!metadata) return Response.json({ error: "Recording file is unavailable" }, { status: 404 });
    const range = parseRange(request.headers.get("range"), metadata.size);
    const object = range ? await bucket.get(recording.objectKey, { range: { offset: range.start, length: range.end - range.start + 1 } }) : await bucket.get(recording.objectKey);
    if (!object?.body) return Response.json({ error: "Recording file is unavailable" }, { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("content-type", recording.contentType);
    headers.set("content-disposition", `inline; filename="${safeFileName(recording.fileName)}"`);
    headers.set("cache-control", "private, max-age=300");
    headers.set("accept-ranges", "bytes");
    if (range) {
      headers.set("content-range", `bytes ${range.start}-${range.end}/${metadata.size}`);
      headers.set("content-length", String(range.end - range.start + 1));
      return new Response(object.body, { status: 206, headers });
    }
    headers.set("content-length", String(metadata.size));
    return new Response(object.body, { headers });
  } catch (error) {
    return routeError(error);
  }
}

function safeFileName(value: string) { return value.replace(/["\\\r\n]/g, "_").slice(0, 140) || "meeting-recording"; }
function parseRange(value: string | null, size: number) {
  const match = value?.match(/^bytes=(\d+)-(\d*)$/);
  if (!match) return null;
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start < 0 || start >= size || requestedEnd < start) return null;
  return { start, end: Math.min(requestedEnd, size - 1) };
}
