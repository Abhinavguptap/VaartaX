import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authSessions } from "@/db/schema";
import { expiredSessionCookie, SESSION_COOKIE, sha256 } from "@/app/auth";

export async function GET(request: Request) {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) await getDb().delete(authSessions).where(eq(authSessions.tokenHash, await sha256(token)));

  const response = Response.redirect(new URL("/", request.url), 303);
  response.headers.set("set-cookie", expiredSessionCookie());
  return response;
}
