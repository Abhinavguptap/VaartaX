import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { authCodes, authSessions, users } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; code?: string; mode?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const code = body.code?.trim() ?? "";
    const mode = body.mode === "signup" ? "signup" : body.mode === "login" ? "login" : null;
    if (!mode || !/^\d{6}$/.test(code)) {
      return Response.json({ error: "Enter the 6-digit code" }, { status: 400 });
    }

    const db = getDb();
    const [challenge] = await db.select().from(authCodes).where(and(
      eq(authCodes.email, email),
      eq(authCodes.mode, mode),
      isNull(authCodes.usedAt),
    )).orderBy(desc(authCodes.createdAt)).limit(1);

    if (!challenge || new Date(challenge.expiresAt).getTime() <= Date.now() || challenge.attempts >= 5) {
      return Response.json({ error: "This code has expired. Request a new one." }, { status: 400 });
    }

    const submittedHash = await sha256(`${email}:${code}`);
    if (submittedHash !== challenge.codeHash) {
      await db.update(authCodes).set({ attempts: challenge.attempts + 1 }).where(eq(authCodes.id, challenge.id));
      return Response.json({ error: "That code is incorrect" }, { status: 400 });
    }

    const now = new Date().toISOString();
    let displayName = challenge.displayName ?? email;
    if (mode === "signup") {
      await db.insert(users).values({ email, displayName, updatedAt: now }).onConflictDoNothing();
    }
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) return Response.json({ error: "Account not found" }, { status: 404 });
    displayName = user.displayName;

    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({
      id: crypto.randomUUID(),
      email,
      tokenHash: await sha256(token),
      expiresAt: expiresAt.toISOString(),
    });
    await db.update(authCodes).set({ usedAt: now }).where(eq(authCodes.id, challenge.id));

    return new Response(JSON.stringify({ ok: true, user: { email, displayName } }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "set-cookie": sessionCookie(token, expiresAt),
      },
    });
  } catch (error) {
    return routeError(error);
  }
}
