import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

const MAX_PROFILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Profile storage is unavailable" }, { status: 503 });
    const object = await BUCKET.get(await profileKey(actor.email));
    if (!object) return Response.json({ error: "No profile picture uploaded" }, { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("content-type", object.httpMetadata?.contentType ?? "image/webp");
    headers.set("cache-control", "private, max-age=300");
    headers.set("etag", object.httpEtag);
    return new Response(object.body, { headers });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Profile storage is unavailable" }, { status: 503 });
    const form = await request.formData();
    const file = form.get("picture");
    if (!(file instanceof File)) return Response.json({ error: "Choose a profile picture" }, { status: 400 });
    if (!ALLOWED_TYPES.has(file.type.toLowerCase())) return Response.json({ error: "Use a JPG, PNG, or WebP image" }, { status: 415 });
    if (!file.size || file.size > MAX_PROFILE_BYTES) return Response.json({ error: "Profile pictures must be smaller than 5 MB" }, { status: 413 });
    await BUCKET.put(await profileKey(actor.email), file.stream(), {
      httpMetadata: { contentType: file.type },
      customMetadata: { owner: "account-profile", updatedAt: new Date().toISOString() },
    });
    return Response.json({ ok: true });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE() {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Profile storage is unavailable" }, { status: 503 });
    await BUCKET.delete(await profileKey(actor.email));
    return Response.json({ ok: true });
  } catch (error) {
    return routeError(error);
  }
}

async function profileKey(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
  const namespace = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `profiles/${namespace}/avatar`;
}
