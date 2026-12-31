import { eq } from "drizzle-orm";
import { getVaartaXUser } from "@/app/auth";
import { createRecoveryCode, hashPassword, hashRecoveryCode, isValidPassword } from "@/app/password-security";
import { getDb } from "@/db";
import { authCredentials } from "@/db/schema";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const currentUser = await getVaartaXUser();
    if (!currentUser) return Response.json({ error: "Please log in again." }, { status: 401 });
    const body = (await request.json()) as { password?: string };
    const password = body.password ?? "";
    if (!isValidPassword(password)) return Response.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });

    const db = getDb();
    const [user] = await db.select({ passwordHash: authCredentials.passwordHash }).from(authCredentials).where(eq(authCredentials.email, currentUser.email)).limit(1);
    if (!user) return Response.json({ error: "Account not found." }, { status: 404 });
    if (user.passwordHash) return Response.json({ error: "Your account already has a password. Use Forgot password if you need to change it." }, { status: 409 });

    const recoveryCode = createRecoveryCode();
    await db.update(authCredentials).set({
      passwordHash: await hashPassword(password),
      recoveryCodeHash: await hashRecoveryCode(currentUser.email, recoveryCode),
      updatedAt: new Date().toISOString(),
    }).where(eq(users.email, currentUser.email));
    return Response.json({ ok: true, recoveryCode });
  } catch (error) {
    return routeError(error);
  }
}
