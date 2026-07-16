import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetingInvites, meetings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { scheduleMeetingReminder } from "@/lib/email";
import { routeError } from "@/lib/route-response";

export async function GET() {
  try {
    const actor = await requireActor();
    const rows = await getDb().select().from(meetings).where(eq(meetings.ownerEmail, actor.email)).orderBy(desc(meetings.createdAt));
    return Response.json({ meetings: rows });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const payload = (await request.json()) as { title?: string; mode?: "instant" | "scheduled"; scheduledAt?: string | null; participantEmails?: string[] };
    const title = clean(payload.title, 140);
    const mode = payload.mode === "scheduled" ? "scheduled" : "instant";
    if (!title) return Response.json({ error: "Meeting title is required" }, { status: 400 });

    let scheduledAt: string | null = null;
    if (mode === "scheduled") {
      const parsed = payload.scheduledAt ? new Date(payload.scheduledAt) : null;
      if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() < Date.now() + 30 * 60_000) {
        return Response.json({ error: "Schedule the meeting at least 30 minutes from now so the reminder can be sent" }, { status: 400 });
      }
      scheduledAt = parsed.toISOString();
    }

    const inviteToken = randomToken();
    const now = new Date().toISOString();
    const [meeting] = await getDb().insert(meetings).values({
      id: crypto.randomUUID(),
      ownerEmail: actor.email,
      title,
      scheduledAt,
      startedAt: mode === "instant" ? now : null,
      status: mode === "instant" ? "live" : "scheduled",
      inviteToken,
      roomCode: makeRoomCode(),
      transcriptStatus: "ready",
      updatedAt: now,
    }).returning();

    const origin = new URL(request.url).origin;
    const inviteUrl = `${origin}/join/${inviteToken}`;
    const emails = [...new Set((payload.participantEmails ?? []).map((email) => email.trim().toLowerCase()).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))].slice(0, 50);
    if (emails.length) {
      await getDb().insert(meetingInvites).values(emails.map((email) => ({
        id: crypto.randomUUID(), meetingId: meeting.id, email, role: "participant",
      }))).onConflictDoNothing();
    }
    const reminderStatuses = mode === "scheduled" && scheduledAt ? await Promise.all(emails.map(async (to) => ({ to, status: await scheduleMeetingReminder({ to, meetingTitle: title, meetingTime: scheduledAt!, inviteUrl }) }))) : [];
    return Response.json({ meeting, inviteUrl, reminderStatuses }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

function clean(value: string | undefined, max: number) {
  return value?.trim().replace(/\s+/g, " ").slice(0, max) ?? "";
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function makeRoomCode() {
  const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return `VTX-${value.toString().padStart(6, "0")}`;
}
