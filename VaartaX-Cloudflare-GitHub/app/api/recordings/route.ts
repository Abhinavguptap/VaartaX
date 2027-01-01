import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { decisions, meetings, recordings, tasks, transcriptSegments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";
import { AiNotConfiguredError, processRecordingFile } from "@/lib/openai";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const ALLOWED_RECORDING_TYPES = new Set([
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/x-m4a",
  "video/mp4", "video/webm", "video/quicktime", "video/x-m4v",
]);

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    const formData = await request.formData();
    const file = formData.get("file");
    const rawMeetingId = formData.get("meetingId");
    let meetingId = typeof rawMeetingId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(rawMeetingId) ? rawMeetingId : null;
    const title = clean(formData.get("title"), 140) || fileNameWithoutExtension(file instanceof File ? file.name : "") || "Uploaded meeting";
    const platform = clean(formData.get("platform"), 40).toLowerCase() || "other";
    if (!(file instanceof File)) return Response.json({ error: "Recording file is required" }, { status: 400 });
    if (file.size === 0) return Response.json({ error: "The recording file is empty" }, { status: 400 });
    if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "Recording uploads are limited to 100 MB" }, { status: 413 });
    const baseContentType = file.type.toLowerCase().split(";", 1)[0];
    if (!ALLOWED_RECORDING_TYPES.has(baseContentType)) return Response.json({ error: "Only supported audio or video recordings can be uploaded" }, { status: 415 });
    if (!BUCKET) return Response.json({ error: "Recording storage is unavailable" }, { status: 503 });

    const db = getDb();
    if (meetingId) {
      const meeting = (await db.select().from(meetings).where(and(eq(meetings.id, meetingId), eq(meetings.ownerEmail, actor.email))).limit(1))[0];
      if (!meeting) return Response.json({ error: "Only the meeting host can save this recording" }, { status: 403 });
    } else {
      const now = new Date().toISOString();
      meetingId = crypto.randomUUID();
      await db.insert(meetings).values({
        id: meetingId, ownerEmail: actor.email, title, startedAt: now, endedAt: now, status: "ended",
        inviteToken: randomToken(), roomCode: makeRoomCode(), transcriptStatus: "processing", updatedAt: now,
      });
    }

    const recordingId = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || `recording-${recordingId}.webm`;
    const objectKey = `recordings/${await ownerStorageNamespace(actor.email)}/${recordingId}/${safeName}`;
    await BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType: file.type || "application/octet-stream" },
      customMetadata: { recordingId, meetingId },
    });

    const [recording] = await db.insert(recordings).values({
      id: recordingId, meetingId, ownerEmail: actor.email, objectKey, fileName: file.name,
      contentType: file.type || "application/octet-stream", sizeBytes: file.size, status: "processing", platform,
    }).returning();

    try {
      const processed = await processRecordingFile({ file, title, platform });
      const now = new Date().toISOString();
      if (processed.transcript.length) {
        await db.insert(transcriptSegments).values(processed.transcript.slice(0, 500).map((segment) => ({
          id: crypto.randomUUID(), meetingId: meetingId!, participantId: "uploaded_recording",
          speakerName: clean(segment.speaker, 80) || "Speaker", content: clean(segment.content, 2_000), isFinal: true, createdAt: now,
        })).filter((segment) => segment.content));
      }
      if (processed.tasks.length) {
        await db.insert(tasks).values(processed.tasks.slice(0, 100).map((task) => ({
          id: crypto.randomUUID(), meetingId: meetingId!, ownerEmail: actor.email, title: clean(task.title, 300),
          assignee: clean(task.assignee, 80) || "Unassigned", deadline: clean(task.deadline, 80) || null,
          sourceTimestamp: clean(task.evidenceTimestamp, 30) || "Uploaded recording", createdByName: "VaartaX AI", emailStatus: "not_requested",
        })).filter((task) => task.title));
      }
      if (processed.decisions.length) {
        await db.insert(decisions).values(processed.decisions.slice(0, 100).map((decision) => ({
          id: crypto.randomUUID(), meetingId: meetingId!, ownerEmail: actor.email, title: clean(decision.title, 400),
          decisionOwner: clean(decision.owner, 80) || "Meeting participants", createdByName: "VaartaX AI",
          sourceTimestamp: clean(decision.evidenceTimestamp, 30) || "Uploaded recording",
        })).filter((decision) => decision.title));
      }
      await Promise.all([
        db.update(recordings).set({ status: "processed", errorMessage: null }).where(eq(recordings.id, recordingId)),
        db.update(meetings).set({ transcriptStatus: "ready", updatedAt: now }).where(eq(meetings.id, meetingId!)),
      ]);
      return Response.json({ recording: { ...recording, status: "processed" }, meetingId, counts: { transcript: processed.transcript.length, tasks: processed.tasks.length, decisions: processed.decisions.length } }, { status: 201 });
    } catch (processingError) {
      const needsKey = processingError instanceof AiNotConfiguredError;
      const message = needsKey ? "Cloudflare Workers AI is not configured. Enable the AI binding for the VaartaX Worker to process recordings." : processingError instanceof Error ? processingError.message.slice(0, 300) : "Recording processing failed";
      await Promise.all([
        db.update(recordings).set({ status: needsKey ? "needs_configuration" : "failed", errorMessage: message }).where(eq(recordings.id, recordingId)),
        db.update(meetings).set({ transcriptStatus: needsKey ? "needs_configuration" : "failed", updatedAt: new Date().toISOString() }).where(eq(meetings.id, meetingId!)),
      ]);
      return Response.json({ recording: { ...recording, status: needsKey ? "needs_configuration" : "failed", errorMessage: message }, meetingId, warning: message }, { status: 201 });
    }
  } catch (error) {
    return routeError(error);
  }
}

function clean(value: FormDataEntryValue | string | null | undefined, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function fileNameWithoutExtension(value: string) { return value.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim().slice(0, 140); }
function randomToken() { const bytes = crypto.getRandomValues(new Uint8Array(24)); return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); }
function makeRoomCode() { const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000; return `VTX-${value.toString().padStart(6, "0")}`; }
async function ownerStorageNamespace(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
