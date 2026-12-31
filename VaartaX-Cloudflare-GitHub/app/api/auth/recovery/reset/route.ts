import { and, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import { authCredentials, authSessions, passwordResets } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { createRecoveryCode, hashPassword, hashRecoveryCode, isValidPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

const RESET_COOKIE = "vaartax_password_reset";

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const resetToken = cookieStore.get(RESET_COOKIE)?.value;
    if (!resetToken) return Response.json({ error: "Your reset session has expired. Start again." }, { status: 401 });
    const body = (await request.json()) as { password?: string };
    const password = body.password ?? "";
    if (!isValidPassword(password)) return Response.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });

    const db = getDb();
    const tokenHash = await sha256(resetToken);
    const [reset] = await db.select().from(passwordResets).where(and(
      eq(passwordResets.tokenHash, tokenHash),
      isNull(passwordResets.usedAt),
    )).limit(1);
    if (!reset || new Date(reset.expiresAt).getTime() <= Date.now()) {
      return Response.json({ error: "Your reset session has expired. Start again." }, { status: 401 });
    }

    const recoveryCode = createRecoveryCode();
    const now = new Date().toISOString();
    await db.update(authCredentials).set({
      passwordHash: await hashPassword(password),
      recoveryCodeHash: await hashRecoveryCode(reset.email, recoveryCode),
      updatedAt: now,
    }).where(eq(authCredentials.email, reset.email));
    await db.update(passwordResets).set({ usedAt: now }).where(eq(passwordResets.id, reset.id));
    await db.delete(authSessions).where(eq(authSessions.email, reset.email));

    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({
      id: crypto.randomUUID(),
      email: reset.email,
      tokenHash: await sha256(token),
      expiresAt: expiresAt.toISOString(),
    });
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", sessionCookie(token, expiresAt));
    headers.append("set-cookie", `${RESET_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
    return new Response(JSON.stringify({ ok: true, recoveryCode }), { headers });
  } catch (error) {
    return routeError(error);
  }
}
