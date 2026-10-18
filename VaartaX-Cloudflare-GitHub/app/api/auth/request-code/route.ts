import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authCodes, users } from "@/db/schema";
import { sha256 } from "@/app/auth";
import { sendAuthCode } from "@/lib/email";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; displayName?: string; mode?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const displayName = clean(body.displayName, 80);
    const mode = body.mode === "signup" ? "signup" : body.mode === "login" ? "login" : null;

    if (!mode || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: "Enter a valid email address" }, { status: 400 });
    }
    if (mode === "signup" && displayName.length < 2) {
      return Response.json({ error: "Enter your name" }, { status: 400 });
    }

    const db = getDb();
    const [existingUser] = await db.select({ email: users.email }).from(users).where(eq(users.email, email)).limit(1);
    if (mode === "login" && !existingUser) {
      return Response.json({ error: "No VaartaX account exists for this email. Choose Create new account." }, { status: 404 });
    }
    if (mode === "signup" && existingUser) {
      return Response.json({ error: "An account already exists for this email. Choose Existing user login." }, { status: 409 });
    }

    const [previous] = await db.select({ createdAt: authCodes.createdAt }).from(authCodes)
      .where(eq(authCodes.email, email)).orderBy(desc(authCodes.createdAt)).limit(1);
    if (previous && Date.now() - new Date(previous.createdAt).getTime() < 60_000) {
      return Response.json({ error: "Please wait one minute before requesting another code" }, { status: 429 });
    }

    const code = makeCode();
    const id = crypto.randomUUID();
    await db.insert(authCodes).values({
      id,
      email,
      displayName: mode === "signup" ? displayName : null,
      mode,
      codeHash: await sha256(`${email}:${code}`),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    });

    let status: Awaited<ReturnType<typeof sendAuthCode>>;
    try {
      status = await sendAuthCode({ to: email, code, mode });
    } catch {
      // A transport exception must use the same cleanup as a returned failure.
      // Never retain an unsent challenge that would block the next request.
      status = "failed";
    }
    if (status !== "sent") {
      await db.delete(authCodes).where(eq(authCodes.id, id));
      const error = status === "not_configured"
        ? "Email login is not configured yet. Add RESEND_API_KEY and EMAIL_FROM in Cloudflare."
        : "The verification email could not be sent. Please try again.";
      return Response.json({ error }, { status: 503 });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return routeError(error);
  }
}

function clean(value: string | undefined, max: number) {
  return value?.trim().replace(/\s+/g, " ").slice(0, max) ?? "";
}

function makeCode() {
  const value = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return value.toString().padStart(6, "0");
}

