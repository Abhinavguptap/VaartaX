import { GoogleGenAI, Modality } from "@google/genai";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { meetings, participants } from "@/db/schema";
import { isLiveTranslationLanguage, LIVE_TRANSLATION_MODEL } from "@/lib/live-translation";
import { routeError } from "@/lib/route-response";
import { getRuntimeEnv } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 8 * 1024) {
      return Response.json({ error: "Translation request is too large" }, { status: 413 });
    }

    const { token } = await context.params;
    const safeToken = token.trim().slice(0, 80);
    if (!/^[A-Za-z0-9_-]{24,80}$/.test(safeToken)) {
      return Response.json({ error: "Invalid meeting room" }, { status: 404 });
    }

    const payload = await request.json() as Record<string, unknown>;
    const participantId = safeId(payload.participantId);
    const participantSecret = safeSecret(payload.participantSecret);
    const targetLanguage = payload.targetLanguage;
    if (!participantId || !participantSecret || !isLiveTranslationLanguage(targetLanguage)) {
      return Response.json({ error: "Join the room and choose a supported language" }, { status: 400 });
    }

    const db = getDb();
    const meeting = (await db.select().from(meetings).where(eq(meetings.inviteToken, safeToken)).limit(1))[0];
    if (!meeting || meeting.status === "ended") {
      return Response.json({ error: "This meeting is no longer active" }, { status: 410 });
    }

    const participant = (await db.select({ sessionSecretHash: participants.sessionSecretHash }).from(participants)
      .where(and(eq(participants.id, participantId), eq(participants.meetingId, meeting.id), gt(participants.lastSeenAt, new Date(Date.now() - 35_000).toISOString()))).limit(1))[0];
    if (!participant || !(await secretMatches(participantSecret, participant.sessionSecretHash))) {
      return Response.json({ error: "Join the room before enabling translation" }, { status: 403 });
    }

    const runtime = getRuntimeEnv();
    const apiKey = runtime.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json({ error: "Live translation needs the Gemini API key", code: "AI_NOT_CONFIGURED" }, { status: 503 });
    }

    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1alpha" } });
    const authToken = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(Date.now() + 60 * 1000).toISOString(),
        liveConnectConstraints: {
          model: LIVE_TRANSLATION_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: { targetLanguageCode: targetLanguage, echoTargetLanguage: true },
          },
        },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    if (!authToken.name) throw new Error("Gemini did not issue a live translation token");
    return Response.json({ token: authToken.name, model: LIVE_TRANSLATION_MODEL, targetLanguage }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return routeError(error);
  }
}

function safeId(value: unknown) {
  const id = typeof value === "string" ? value.slice(0, 80) : "";
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? id : "";
}

function safeSecret(value: unknown) {
  const secret = typeof value === "string" ? value : "";
  return /^[A-Fa-f0-9]{64}$/.test(secret) ? secret.toLowerCase() : "";
}

async function hashSecret(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function secretMatches(secret: string, expectedHash: string) {
  const actual = await hashSecret(secret);
  if (!expectedHash || actual.length !== expectedHash.length) return false;
  let mismatch = 0;
  for (let index = 0; index < actual.length; index += 1) {
    mismatch |= actual.charCodeAt(index) ^ expectedHash.charCodeAt(index);
  }
  return mismatch === 0;
}
