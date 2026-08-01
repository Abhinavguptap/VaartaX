import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export async function GET(request: Request) {
  try {
    await requireActor();
    const url = new URL(request.url);
    const normalized = normalizeCode(url.searchParams.get("code") ?? "");
    if (!normalized) return Response.json({ error: "Enter a meeting code" }, { status: 400 });

    const [meeting] = await getDb().select().from(meetings).where(eq(meetings.roomCode, normalized)).limit(1);
    if (!meeting) return Response.json({ error: "No meeting found with that code" }, { status: 404 });
    if (meeting.status === "ended") return Response.json({ error: "This meeting has already ended" }, { status: 410 });

    return Response.json({ inviteToken: meeting.inviteToken, title: meeting.title, status: meeting.status });
  } catch (error) {
    return routeError(error);
  }
}

function normalizeCode(raw: string) {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!cleaned) return "";
  const digits = cleaned.startsWith("VTX") ? cleaned.slice(3) : cleaned;
  if (!/^\d{1,6}$/.test(digits)) return "";
  return `VTX-${digits.padStart(6, "0")}`;
}
