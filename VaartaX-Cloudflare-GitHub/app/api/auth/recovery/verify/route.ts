import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authCredentials, passwordResets } from "@/db/schema";
import { randomToken, sha256 } from "@/app/auth";
import { hashRecoveryCode } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

const RESET_COOKIE = "vaartax_password_reset";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; recoveryCode?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const recoveryCode = body.recoveryCode?.trim() ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !recoveryCode) {
      return Response.json({ error: "Enter your registered email and recovery code." }, { status: 400 });
    }
    const db = getDb();
    const [user] = await db.select({ recoveryCodeHash: authCredentials.recoveryCodeHash }).from(authCredentials).where(eq(authCredentials.email, email)).limit(1);
    const submitted = await hashRecoveryCode(email, recoveryCode);
    const [recentReset] = await db.select({ createdAt: passwordResets.createdAt }).from(passwordResets)
      .where(eq(passwordResets.email, email)).orderBy(desc(passwordResets.createdAt)).limit(1);
    if (recentReset && Date.now() - new Date(recentReset.createdAt).getTime() < 60_000) {
      return Response.json({ error: "Please wait one minute before trying account recovery again." }, { status: 429 });
    }
    if (!user?.recoveryCodeHash || user.recoveryCodeHash !== submitted) {
      return Response.json({ error: "Email or recovery code is incorrect." }, { status: 400 });
    }

    await db.delete(passwordResets).where(eq(passwordResets.email, email));
    const resetToken = randomToken();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    await db.insert(passwordResets).values({
      id: crypto.randomUUID(),
      email,
      tokenHash: await sha256(resetToken),
      expiresAt: expiresAt.toISOString(),
    });
    return Response.json({ ok: true }, {
      headers: { "set-cookie": `${RESET_COOKIE}=${resetToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600; Expires=${expiresAt.toUTCString()}` },
    });
  } catch (error) {
    return routeError(error);
  }
}
