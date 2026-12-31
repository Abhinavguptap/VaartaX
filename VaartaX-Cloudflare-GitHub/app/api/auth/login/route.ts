import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authSessions, users } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { verifyPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; password?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const password = body.password ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
      return Response.json({ error: "Enter your email and password." }, { status: 400 });
    }

    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    if (!user.passwordHash) {
      return Response.json({ error: "This account was created before password login. If you are still signed in on a device, open /auth/upgrade there to set a password." }, { status: 409 });
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    }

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
      headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, expiresAt) },
    });
  } catch (error) {
    return routeError(error);
  }
}
