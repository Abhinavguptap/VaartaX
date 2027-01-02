import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authCredentials, authSessions, meetings, users, passportOrganizations, passportOrganizationMembers, passportAuditEvents } from "@/db/schema";
import { randomToken, sessionCookie, sha256 } from "@/app/auth";
import { createRecoveryCode, hashPassword, hashRecoveryCode, isValidPassword } from "@/app/password-security";
import { routeError } from "@/lib/route-response";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { email?: string; displayName?: string; password?: string; accountType?: string; organizationName?: string; organizationCategory?: string; organizationDescription?: string; organizationWebsite?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    const displayName = body.displayName?.trim().replace(/\s+/g, " ").slice(0, 80) ?? "";
    const password = body.password ?? "";
    const accountType = body.accountType === "organisation" ? "organisation" : "individual";
    const organizationName = body.organizationName?.trim().slice(0, 160) ?? "";
    const organizationCategory = body.organizationCategory ?? "employer";
    const organizationDescription = body.organizationDescription?.trim().slice(0, 1200) ?? "";
    const organizationWebsite = body.organizationWebsite?.trim().slice(0, 300) ?? "";
    if (accountType === "organisation" && (organizationName.length < 2 || organizationDescription.length < 10 || !["employer", "education", "ngo", "professional"].includes(organizationCategory))) return Response.json({ error: "Enter the organisation name, type and a meaningful description." }, { status: 400 });
    if (organizationWebsite && !(organizationWebsite.startsWith("https://") || organizationWebsite.startsWith("http://"))) return Response.json({ error: "Enter a valid organisation website URL." }, { status: 400 });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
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
      // A user row with no password credentials, no active session and no
      // meetings is an incomplete signup, not a usable account. Permit retry.
      const isIncompleteSignup = !credential && !session && !meeting;
      if (!isIncompleteSignup) {
        return Response.json({ error: "An account already exists for this email. Please log in or use account recovery." }, { status: 409 });
      }
      await db.delete(users).where(eq(users.email, email));
    }

    const recoveryCode = createRecoveryCode();
    const now = new Date().toISOString();
    await db.insert(users).values({ email, displayName, accountType, createdAt: now, updatedAt: now });
    await db.insert(authCredentials).values({
      email,
      passwordHash,
      recoveryCodeHash: await hashRecoveryCode(email, recoveryCode),
      updatedAt: now,
    });
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    await db.insert(authSessions).values({ id: crypto.randomUUID(), email, tokenHash: await sha256(token), expiresAt: expiresAt.toISOString() });
    let organization: { id: string; publicCode: string } | null = null;
    if (accountType === "organisation") {
      const organizationId = crypto.randomUUID();
      const publicCode = "VTX-ORG-" + Array.from(crypto.getRandomValues(new Uint8Array(5)), value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
      await db.insert(passportOrganizations).values({ id: organizationId, name: organizationName, type: organizationCategory, description: organizationDescription, officialEmail: email, website: organizationWebsite, contactName: displayName, publicCode, createdByEmail: email, createdAt: now, updatedAt: now });
      await db.insert(passportOrganizationMembers).values({ id: crypto.randomUUID(), organizationId, email, role: "admin", status: "active", organizationUsername: "admin", createdAt: now });
      await db.insert(passportAuditEvents).values({ id: crypto.randomUUID(), organizationId, actorEmail: email, action: "organisation_registered", details: JSON.stringify({ organizationName, organizationCategory }), createdAt: now });
      organization = { id: organizationId, publicCode };
    }
    return new Response(JSON.stringify({ ok: true, user: { email, displayName, accountType }, organization, recoveryCode }), {
      status: 201, headers: { "content-type": "application/json", "set-cookie": sessionCookie(token, expiresAt) },
    });
  } catch (error) { return routeError(error); }
}
