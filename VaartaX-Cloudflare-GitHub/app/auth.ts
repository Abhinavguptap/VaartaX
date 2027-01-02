import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authSessions, users } from "@/db/schema";

export type VaartaXUser = {
  displayName: string;
  email: string;
  accountType: "individual" | "organisation";
};

export const SESSION_COOKIE = "vaartax_session";
const SESSION_AGE_SECONDS = 60 * 60 * 24 * 30;

export async function getVaartaXUser(): Promise<VaartaXUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const tokenHash = await sha256(token);
  const [row] = await getDb()
    .select({
      email: users.email,
      displayName: users.displayName,
      accountType: users.accountType,
      expiresAt: authSessions.expiresAt,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.email, users.email))
    .where(eq(authSessions.tokenHash, tokenHash))
    .limit(1);

  if (!row || new Date(row.expiresAt).getTime() <= Date.now()) return null;
  return { email: row.email, displayName: row.displayName, accountType: row.accountType === "organisation" ? "organisation" : "individual" };
}

export function sessionCookie(token: string, expiresAt: Date): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    `Max-Age=${SESSION_AGE_SECONDS}`,
    `Expires=${expiresAt.toUTCString()}`,
  ].join("; ");
}

export function expiredSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base64Url(bytes);
}

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return base64Url(new Uint8Array(digest));
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
