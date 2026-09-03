import { requireActor } from "@/lib/actor";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

const MAX_PROFILE_BYTES = 5 * 1024 * 1024;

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
    if (!file.size || file.size > MAX_PROFILE_BYTES) return Response.json({ error: "Profile pictures must be smaller than 5 MB" }, { status: 413 });
    const bytes = await file.arrayBuffer();
    const contentType = detectImageType(new Uint8Array(bytes));
    if (!contentType) return Response.json({ error: "Use a valid JPG, PNG, or WebP image" }, { status: 415 });
    await BUCKET.put(await profileKey(actor.email), bytes, {
      httpMetadata: { contentType },
      customMetadata: { owner: "account-profile", updatedAt: new Date().toISOString() },
    });
    return Response.json({ ok: true, contentType });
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

function detectImageType(bytes: Uint8Array) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return "";
}
