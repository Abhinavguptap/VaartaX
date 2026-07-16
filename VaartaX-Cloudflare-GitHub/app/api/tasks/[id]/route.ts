import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { tasks } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const payload = (await request.json()) as { completed?: boolean };
    if (typeof payload.completed !== "boolean") {
      return Response.json({ error: "completed must be a boolean" }, { status: 400 });
    }

    const [task] = await getDb()
      .update(tasks)
      .set({ status: payload.completed ? "completed" : "open", updatedAt: new Date().toISOString() })
      .where(and(eq(tasks.id, id), eq(tasks.ownerEmail, actor.email)))
      .returning();

    if (!task) return Response.json({ error: "Task not found" }, { status: 404 });
    return Response.json({ task });
  } catch (error) {
    return routeError(error);
  }
}
