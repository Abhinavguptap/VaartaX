import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetingInvites, meetings, participants, recordings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

type ChunkManifest = { format: "vaartax-chunked-v1"; contentType: string; size: number; parts: Array<{ key: string; size: number; etag: string }> };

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
    const isChunked = metadata.customMetadata?.format === "vaartax-chunked-v1";
    const totalSize = isChunked ? recording.sizeBytes : metadata.size;
    const range = parseRange(request.headers.get("range"), totalSize);
    const headers = playbackHeaders(recording.contentType, recording.fileName, range ? range.end - range.start + 1 : totalSize);
    if (range) headers.set("content-range", `bytes ${range.start}-${range.end}/${totalSize}`);

    if (isChunked) {
      const manifestObject = await bucket.get(recording.objectKey);
      if (!manifestObject) return Response.json({ error: "Recording manifest is unavailable" }, { status: 404 });
      const manifest = await manifestObject.json<ChunkManifest>();
      if (manifest.format !== "vaartax-chunked-v1" || !Array.isArray(manifest.parts)) return Response.json({ error: "Recording manifest is invalid" }, { status: 500 });
      const start = range?.start ?? 0;
      const end = range?.end ?? totalSize - 1;
      return new Response(streamParts(bucket, manifest.parts, start, end), { status: range ? 206 : 200, headers });
    }

    const object = range ? await bucket.get(recording.objectKey, { range: { offset: range.start, length: range.end - range.start + 1 } }) : await bucket.get(recording.objectKey);
    if (!object?.body) return Response.json({ error: "Recording file is unavailable" }, { status: 404 });
    return new Response(object.body, { status: range ? 206 : 200, headers });
  } catch (error) { return routeError(error); }
}

function streamParts(bucket: R2Bucket, parts: ChunkManifest["parts"], requestedStart: number, requestedEnd: number) {
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let partStart = 0;
      try {
        for (const part of parts) {
          if (cancelled) return;
          const partEnd = partStart + part.size - 1;
          if (partEnd >= requestedStart && partStart <= requestedEnd) {
            const offset = Math.max(0, requestedStart - partStart);
            const length = Math.min(partEnd, requestedEnd) - (partStart + offset) + 1;
            const object = await bucket.get(part.key, { range: { offset, length } });
            if (!object?.body) throw new Error("A recording part is unavailable");
            const reader = object.body.getReader();
            while (!cancelled) {
              const result = await reader.read();
              if (result.done) break;
              controller.enqueue(result.value);
            }
          }
          partStart += part.size;
          if (partStart > requestedEnd) break;
        }
        if (!cancelled) controller.close();
      } catch (error) { if (!cancelled) controller.error(error); }
    },
    cancel() { cancelled = true; },
  });
}

function playbackHeaders(contentType: string, fileName: string, length: number) {
  const headers = new Headers();
  headers.set("content-type", contentType);
  headers.set("content-disposition", `inline; filename="${safeFileName(fileName)}"`);
  headers.set("cache-control", "private, max-age=300");
  headers.set("accept-ranges", "bytes");
  headers.set("content-length", String(length));
  return headers;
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
