import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authSessions, users } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { createRecoveryCode, hashPassword, hashRecoveryCode, isValidPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; displayName?: string; password?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const displayName = body.displayName?.trim().replace(/\s+/g, " ").slice(0, 80) ?? "";
    const password = body.password ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
    if (displayName.length < 2) return Response.json({ error: "Enter your name." }, { status: 400 });
    if (!isValidPassword(password)) return Response.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });

    const db = getDb();
    const [existing] = await db.select({ email: users.email }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) return Response.json({ error: "An account already exists for this email. Please log in." }, { status: 409 });

    const now = new Date().toISOString();
    const recoveryCode = createRecoveryCode();
    await db.insert(users).values({
      email,
      displayName,
      passwordHash: await hashPassword(password),
      recoveryCodeHash: await hashRecoveryCode(email, recoveryCode),
      updatedAt: now,
    });

    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({
      id: crypto.randomUUID(),
      email,
      tokenHash: await sha256(token),
      expiresAt: expiresAt.toISOString(),
    });

    return new Response(JSON.stringify({ ok: true, user: { email, displayName }, recoveryCode }), {
      status: 201,
      headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, expiresAt) },
    });
  } catch (error) {
    return routeError(error);
  }
}
