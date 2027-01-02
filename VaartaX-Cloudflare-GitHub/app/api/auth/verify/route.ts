import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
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
    if (!mode || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || !/^\\d{6}$/.test(code)) {
      return Response.json({ error: "Enter a valid email and 6-digit code." }, { status: 400 });
    }

    const db = getDb();
    const [challenge] = await db.select().from(authCodes).where(and(
      eq(authCodes.email, email),
      eq(authCodes.mode, mode),
      isNull(authCodes.usedAt),
    )).orderBy(desc(authCodes.createdAt)).limit(1);

    if (!challenge || new Date(challenge.expiresAt).getTime() <= Date.now() || challenge.attempts >= 5) {
      return Response.json({ error: "This code is invalid or expired. Request a new one." }, { status: 400 });
    }

    const submittedHash = await sha256(`${email}:${code}`);
    if (!constantTimeEqual(submittedHash, challenge.codeHash)) {
      // Atomic increment prevents concurrent incorrect attempts from overwriting
      // one another and enforces the five-attempt ceiling in the database.
      await db.update(authCodes)
        .set({ attempts: sql`${authCodes.attempts} + 1` })
        .where(and(eq(authCodes.id, challenge.id), isNull(authCodes.usedAt), lt(authCodes.attempts, 5)));
      return Response.json({ error: "That code is incorrect." }, { status: 400 });
    }

    const now = new Date().toISOString();
    if (mode === "signup") {
      await db.insert(users).values({
        email,
        displayName: challenge.displayName ?? email,
        updatedAt: now,
      }).onConflictDoNothing();
    }
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) return Response.json({ error: "This code is invalid or expired. Request a new one." }, { status: 400 });

    // Claim the challenge atomically before issuing a session. Only one
    // concurrent request can consume a challenge successfully.
    const claimed = await db.update(authCodes).set({ usedAt: now }).where(and(
      eq(authCodes.id, challenge.id),
      isNull(authCodes.usedAt),
      lt(authCodes.attempts, 5),
    )).returning({ id: authCodes.id });
    if (!claimed.length) return Response.json({ error: "This code has already been used. Request a new one." }, { status: 409 });

    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({
      id: crypto.randomUUID(),
      email,
      tokenHash: await sha256(token),
      expiresAt: expiresAt.toISOString(),
    });

    return new Response(JSON.stringify({ ok: true, user: { email, displayName: user.displayName } }), {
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

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
