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
    const [credential] = await db.select({ passwordHash: authCredentials.passwordHash }).from(authCredentials).where(eq(authCredentials.email, currentUser.email)).limit(1);
    if (credential?.passwordHash) return Response.json({ error: "Your account already has a password. Use Forgot password if you need to change it." }, { status: 409 });

    const recoveryCode = createRecoveryCode();
    const values = {
      email: currentUser.email,
      passwordHash: await hashPassword(password),
      recoveryCodeHash: await hashRecoveryCode(currentUser.email, recoveryCode),
      updatedAt: new Date().toISOString(),
    };
    if (credential) {
      await db.update(authCredentials).set(values).where(eq(authCredentials.email, currentUser.email));
    } else {
      await db.insert(authCredentials).values(values);
    }
    return Response.json({ ok: true, recoveryCode });
  } catch (error) {
    return routeError(error);
  }
}
