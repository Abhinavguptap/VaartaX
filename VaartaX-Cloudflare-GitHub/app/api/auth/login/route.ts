import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authCredentials, authSessions, users } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { verifyPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { email?: string; password?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const password = body.password ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) return Response.json({ error: "Enter your email and password." }, { status: 400 });
    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const [credential] = await db.select().from(authCredentials).where(eq(authCredentials.email, email)).limit(1);
    if (!user || !credential || !(await verifyPassword(password, credential.passwordHash))) {
      return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({ id: crypto.randomUUID(), email, tokenHash: await sha256(token), expiresAt: expiresAt.toISOString() });
    return new Response(JSON.stringify({ ok: true, user: { email, displayName: user.displayName } }), {
      headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, expiresAt) },
    });
  } catch (error) { return routeError(error); }
}
