import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetings, recordings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

const CLIENT_PART_BYTES = 5 * 1024 * 1024;
const MAX_PART_BYTES = 6 * 1024 * 1024;
const MAX_RECORDING_BYTES = 1024 * 1024 * 1024;
const MANIFEST_FORMAT = "vaartax-chunked-v1";
const ALLOWED_RECORDING_TYPES = new Set([
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/x-m4a",
  "video/mp4", "video/webm", "video/quicktime", "video/x-m4v",
]);

type StartBody = { action: "start"; meetingId?: string; fileName?: string; contentType?: string; sizeBytes?: number; platform?: string };
type FinishBody = { action: "finish" | "abort"; recordingId?: string; uploadId?: string; parts?: Array<{ partNumber: number; etag: string }> };

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Recording storage is unavailable" }, { status: 503 });
    const body = await request.json() as StartBody | FinishBody;

    if (body.action === "start") {
      const meetingId = clean(body.meetingId, 80);
      const fileName = clean(body.fileName, 180) || `vaartax-recording-${Date.now()}.webm`;
      const contentType = clean(body.contentType, 120) || "video/webm";
      const baseContentType = contentType.toLowerCase().split(";", 1)[0];
      const sizeBytes = Number(body.sizeBytes);
      if (!meetingId || !/^[A-Za-z0-9_-]{8,80}$/.test(meetingId)) return Response.json({ error: "A valid meeting is required" }, { status: 400 });
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) return Response.json({ error: "The recording is empty" }, { status: 400 });
      if (sizeBytes > MAX_RECORDING_BYTES) return Response.json({ error: "Live recordings are limited to 1 GB" }, { status: 413 });
      if (!ALLOWED_RECORDING_TYPES.has(baseContentType)) return Response.json({ error: "This recording format is not supported" }, { status: 415 });

      const db = getDb();
      const meeting = (await db.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.id, meetingId), eq(meetings.ownerEmail, actor.email))).limit(1))[0];
      if (!meeting) return Response.json({ error: "Only the meeting host can save this recording" }, { status: 403 });
      const recordingId = crypto.randomUUID();
      const objectKey = `recordings/${await ownerStorageNamespace(actor.email)}/${recordingId}/manifest.json`;
      await db.insert(recordings).values({
        id: recordingId, meetingId, ownerEmail: actor.email, objectKey, fileName, contentType, sizeBytes,
        status: "uploading", platform: clean(body.platform, 40) || "VaartaX live room",
      });
      return Response.json({ recordingId, uploadId: recordingId, partSize: CLIENT_PART_BYTES }, { status: 201 });
    }

    if (body.action === "finish" || body.action === "abort") {
      const recordingId = clean(body.recordingId, 80);
      const uploadId = clean(body.uploadId, 180);
      if (!recordingId || uploadId !== recordingId) return Response.json({ error: "Recording upload details are invalid" }, { status: 400 });
      const db = getDb();
      const recording = (await db.select().from(recordings).where(and(eq(recordings.id, recordingId), eq(recordings.ownerEmail, actor.email))).limit(1))[0];
      if (!recording) return Response.json({ error: "Recording upload not found" }, { status: 404 });
      const prefix = partPrefix(recording.objectKey);

      if (body.action === "abort") {
        const listed = await BUCKET.list({ prefix, limit: 1_000 });
        if (listed.objects.length) await BUCKET.delete(listed.objects.map((object) => object.key));
        await db.update(recordings).set({ status: "failed", errorMessage: "Upload was interrupted" }).where(eq(recordings.id, recordingId));
        return Response.json({ aborted: true });
      }

      const requestedParts = Array.isArray(body.parts)
        ? body.parts.filter((part) => Number.isInteger(part.partNumber) && part.partNumber > 0 && part.partNumber <= 10_000 && typeof part.etag === "string" && part.etag.length > 0).sort((a, b) => a.partNumber - b.partNumber)
        : [];
      if (!requestedParts.length) return Response.json({ error: "No recording parts were received" }, { status: 400 });
      const expectedPartCount = Math.ceil(recording.sizeBytes / CLIENT_PART_BYTES);
      if (requestedParts.length !== expectedPartCount || requestedParts.some((part, index) => part.partNumber !== index + 1)) {
        return Response.json({ error: "The saved recording is missing one or more parts; please retry" }, { status: 409 });
      }
      const manifestParts: Array<{ key: string; size: number; etag: string }> = [];
      let totalSize = 0;
      for (const part of requestedParts) {
        const key = partKey(recording.objectKey, part.partNumber);
        const stored = await BUCKET.head(key);
        if (!stored || stored.etag !== part.etag) return Response.json({ error: `Recording part ${part.partNumber} is missing; please retry the save` }, { status: 409 });
        manifestParts.push({ key, size: stored.size, etag: stored.etag });
        totalSize += stored.size;
      }
      if (totalSize !== recording.sizeBytes) return Response.json({ error: "The saved recording is incomplete; please retry" }, { status: 409 });
      await BUCKET.put(recording.objectKey, JSON.stringify({ format: MANIFEST_FORMAT, contentType: recording.contentType, size: totalSize, parts: manifestParts }), {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { format: MANIFEST_FORMAT, recordingId, meetingId: recording.meetingId ?? "" },
      });
      await db.update(recordings).set({ status: "saved", errorMessage: null }).where(eq(recordings.id, recordingId));
      return Response.json({ recording: { ...recording, status: "saved", errorMessage: null } });
    }
    return Response.json({ error: "Unsupported upload action" }, { status: 400 });
  } catch (error) { return routeError(error); }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Recording storage is unavailable" }, { status: 503 });
    const recordingId = clean(request.headers.get("x-recording-id"), 80);
    const uploadId = clean(request.headers.get("x-upload-id"), 180);
    const partNumber = Number(request.headers.get("x-part-number"));
    if (!recordingId || uploadId !== recordingId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) return Response.json({ error: "Invalid recording part" }, { status: 400 });
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_PART_BYTES) return Response.json({ error: "Recording part must be between 1 byte and 6 MB" }, { status: 413 });
    const db = getDb();
    const recording = (await db.select().from(recordings).where(and(eq(recordings.id, recordingId), eq(recordings.ownerEmail, actor.email))).limit(1))[0];
    if (!recording || recording.status !== "uploading") return Response.json({ error: "Recording upload is no longer active" }, { status: 404 });
    const stored = await BUCKET.put(partKey(recording.objectKey, partNumber), bytes, {
      httpMetadata: { contentType: "application/octet-stream" }, customMetadata: { recordingId, partNumber: String(partNumber) },
    });
    return Response.json({ partNumber, etag: stored.etag });
  } catch (error) { return routeError(error); }
}

function partPrefix(objectKey: string) { return `${objectKey}.parts/`; }
function partKey(objectKey: string, partNumber: number) { return `${partPrefix(objectKey)}${String(partNumber).padStart(5, "0")}`; }
function clean(value: unknown, max: number) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
async function ownerStorageNamespace(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
