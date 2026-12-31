import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { authCredentials, authSessions, meetings, users } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { createRecoveryCode, hashPassword, hashRecoveryCode, isValidPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { email?: string; displayName?: string; password?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const displayName = body.displayName?.trim().replace(/\\s+/g, " ").slice(0, 80) ?? "";
    const password = body.password ?? "";
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
    if (displayName.length < 2) return Response.json({ error: "Enter your name." }, { status: 400 });
    if (!isValidPassword(password)) return Response.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });

    // Derive the password hash before writing any account rows. A crypto failure
    // must never leave an email-only account that blocks a retry.
    const passwordHash = await hashPassword(password);
    const db = getDb();
    const [existing] = await db.select({ email: users.email, createdAt: users.createdAt }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      const [credential] = await db.select({ email: authCredentials.email }).from(authCredentials).where(eq(authCredentials.email, email)).limit(1);
      const [session] = await db.select({ id: authSessions.id }).from(authSessions).where(eq(authSessions.email, email)).limit(1);
      const [meeting] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.ownerEmail, email)).limit(1);
      const createdAt = Date.parse(existing.createdAt);
      const isRecentEmptyOrphan = !credential && !session && !meeting && Number.isFinite(createdAt) && Date.now() - createdAt <= 30 * 60_000;
      if (!isRecentEmptyOrphan) {
        return Response.json({ error: "An account already exists for this email. Please log in or use account recovery." }, { status: 409 });
      }
      // A failed signup from the last 30 minutes can leave only a bare users
      // row. Remove that empty orphan so the same person can retry registration.
      await db.delete(users).where(and(eq(users.email, email), gt(users.createdAt, new Date(Date.now() - 30 * 60_000).toISOString())));
    }

    const recoveryCode = createRecoveryCode();
    const now = new Date().toISOString();
    await db.insert(users).values({ email, displayName, createdAt: now, updatedAt: now });
    await db.insert(authCredentials).values({
      email,
      passwordHash,
      recoveryCodeHash: await hashRecoveryCode(email, recoveryCode),
      updatedAt: now,
    });
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({ id: crypto.randomUUID(), email, tokenHash: await sha256(token), expiresAt: expiresAt.toISOString() });
    return new Response(JSON.stringify({ ok: true, user: { email, displayName }, recoveryCode }), {
      status: 201, headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, expiresAt) },
    });
  } catch (error) { return routeError(error); }
}
