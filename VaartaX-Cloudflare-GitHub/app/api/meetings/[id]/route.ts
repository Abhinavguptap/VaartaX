import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetings } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const payload = (await request.json()) as { status?: "live" | "ended" };
    if (payload.status !== "live" && payload.status !== "ended") {
      return Response.json({ error: "Invalid meeting status" }, { status: 400 });
    }
    const now = new Date().toISOString();
    const [meeting] = await getDb().update(meetings).set({
      status: payload.status,
      startedAt: payload.status === "live" ? now : undefined,
      endedAt: payload.status === "ended" ? now : undefined,
      updatedAt: now,
    }).where(and(eq(meetings.id, id), eq(meetings.ownerEmail, actor.email))).returning();
    if (!meeting) return Response.json({ error: "Meeting not found" }, { status: 404 });
    return Response.json({ meeting });
  } catch (error) {
    return routeError(error);
  }
}
