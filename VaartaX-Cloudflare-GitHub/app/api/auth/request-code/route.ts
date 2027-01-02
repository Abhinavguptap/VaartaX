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

    if (!mode || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
      return Response.json({ error: "Enter a valid email address" }, { status: 400 });
    }
    if (mode === "signup" && displayName.length < 2) {
      return Response.json({ error: "Enter your name" }, { status: 400 });
    }

    const db = getDb();
    const [existingUser] = await db.select({ email: users.email }).from(users).where(eq(users.email, email)).limit(1);
    const accountModeMatches = mode === "login" ? Boolean(existingUser) : !existingUser;

    // Keep the response shape/status identical for existing and non-existing
    // accounts. The actual challenge is sent only when the requested flow is valid.
    if (!accountModeMatches) return Response.json({ ok: true });

    const [previous] = await db.select({ createdAt: authCodes.createdAt }).from(authCodes)
      .where(eq(authCodes.email, email)).orderBy(desc(authCodes.createdAt)).limit(1);
    if (previous && Date.now() - new Date(previous.createdAt).getTime() < 60_000) {
      return Response.json({ ok: true });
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

    const status = await sendAuthCode({ to: email, code, mode });
    if (status !== "sent") {
      await db.delete(authCodes).where(eq(authCodes.id, id));
      const error = status === "not_configured"
        ? "Email login is temporarily unavailable."
        : "The verification email could not be sent. Please try again.";
      return Response.json({ error }, { status: 503 });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return routeError(error);
  }
}

function clean(value: string | undefined, max: number) {
  return value?.trim().replace(/\\s+/g, " ").slice(0, max) ?? "";
}

function makeCode() {
  // Rejection sampling avoids modulo bias in the six-digit code space.
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  let value: number;
  do { value = crypto.getRandomValues(new Uint32Array(1))[0]; } while (value >= limit);
  return (value % 1_000_000).toString().padStart(6, "0");
}
